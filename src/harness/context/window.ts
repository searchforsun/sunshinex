import * as crypto from 'crypto';
import { ContextItem } from '../../types';

/** checksum 校验三态结论：first=首次注册基线；replay=幂等重放；new=检测到新一轮压缩 */
type ChecksumVerdict = 'first' | 'replay' | 'new';

/** 真实 token 近似：CJK（中文/全角区）×1 + 其余 ÷4（spec §2.1，零依赖近似口径） */
export function estimateTokens(content: string): number {
  const cjk = (content.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) ?? []).length;
  return cjk + Math.ceil((content.length - cjk) / 4);
}

interface ContextBudget {
  total: number;
  used: number;
  reserve: number;
}

interface ContextItemEstimate {
  id: string;
}

export interface ContextChunk {
  id: string;
  summary: string;
  type: string;
  priority: number;
}

/** 权重表：compact 丢弃序优先级（T2 起消费）；kind 联合只含有生产者的四类（S8①） */
const KIND_WEIGHT: Record<ContextItem['kind'], number> = {
  system: 1.0,
  instruction: 1.2,
  memory: 0.8,
  history: 0.5,
};

/** 上下文窗口：加权 token 估算 + 分块 compaction + checksum 重注入（Claude Code 稳定性增强） */
export class ContextWindow {
  private lastChecksum: string | null = null;

  /** 估算：used = Σ estimateTokens(content)（真实 token 近似，无 kind 权重） */
  estimate(items: ContextItem[]): { used: number; items: ContextItemEstimate[] } {
    const out: ContextItemEstimate[] = [];
    let used = 0;
    for (const it of items) {
      used += estimateTokens(it.content);
      out.push({ id: this.chunkId(it.content) });
    }
    return { used, items: out };
  }

  shouldCompact(b: ContextBudget): boolean {
    return b.used > b.total - b.reserve;
  }

  /** 摘要预算化压缩（spec §2.3）：超限时按丢弃序丢块（priority 升序 → kind 权重升序 → 位置最旧先；system/instruction 白名单不可丢），
   *  丢尽可丢块仍超限 → 确定性均匀截断（二分最大统一保留长度 L，保 checksum 确定性）。未传 summaryTokenBudget 保持既有行为。 */
  async compact(items: ContextItem[], opts?: { force?: boolean; summaryTokenBudget?: number }): Promise<ContextChunk[]> {
    const chunks = this.chunkByMarkdown(items);
    const merged = this.mergeChunks(chunks);
    const kept = merged.filter((c) => c.priority > 0);
    const budget = opts?.summaryTokenBudget;
    if (budget === undefined) return kept;
    const tokenCount = new Map<ContextChunk, number>();
    let total = 0;
    for (const c of kept) {
      const t = estimateTokens(c.summary);
      tokenCount.set(c, t);
      total += t;
    }
    if (total <= budget) return kept;
    const order = kept
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.type !== 'system' && c.type !== 'instruction')
      .sort(
        (a, b) =>
          a.c.priority - b.c.priority ||
          (KIND_WEIGHT[a.c.type as ContextItem['kind']] ?? 0.5) - (KIND_WEIGHT[b.c.type as ContextItem['kind']] ?? 0.5) ||
          a.i - b.i,
      );
    // 预算丢弃按块计账（每轮重算全量摘要 token 是 O(n²)，大上下文压缩会卡住 daemon 主线程）
    const dropped = new Set<ContextChunk>();
    for (const { c } of order) {
      if (total <= budget) break;
      dropped.add(c);
      total -= tokenCount.get(c) ?? 0;
    }
    let out = dropped.size > 0 ? kept.filter((c) => !dropped.has(c)) : kept;
    if (total > budget) {
      const maxLen = Math.max(...out.map((c) => c.summary.length));
      let lo = 0;
      let hi = maxLen;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const t = out.reduce((s, c) => s + estimateTokens(c.summary.slice(0, mid)), 0);
        if (t <= budget) lo = mid;
        else hi = mid - 1;
      }
      out = out.map((c) => ({ ...c, summary: c.summary.slice(0, lo) }));
    }
    return out;
  }

  /** checksum 门禁（三态）：first=注册基线；replay=同一压缩事件幂等重放；new=新一轮压缩并更新基线 */
  verifyChecksum(chunks: ContextChunk[]): ChecksumVerdict {
    const hash = crypto.createHash('sha256').update(JSON.stringify(chunks)).digest('hex');
    if (this.lastChecksum === null) {
      this.lastChecksum = hash;
      return 'first';
    }
    if (this.lastChecksum === hash) return 'replay';
    this.lastChecksum = hash;
    return 'new';
  }

  /** 当前基线 checksum 前 16 位；未注册时为 null（供压缩事件记忆对账） */
  checksum(): string | null {
    return this.lastChecksum === null ? null : this.lastChecksum.slice(0, 16);
  }

  /** 压缩摘要条目（纯计算）：kept chunks 摘要拼接 + checksum 标记；summaryBody 提供时正文整体替换（模型摘要路径，头不变）；traceLine（归档指针行）提供时追加在正文尾 */
  summarize(chunks: ContextChunk[], summaryBody?: string, traceLine?: string): ContextItem {
    const hash = crypto.createHash('sha256').update(JSON.stringify(chunks)).digest('hex').slice(0, 16);
    const text = summaryBody !== undefined ? summaryBody : chunks.map((c) => `- [${c.type}] ${c.summary}`).join('\n');
    const body = traceLine !== undefined ? `${text}\n${traceLine}` : text;
    return { kind: 'history', content: `[Compacted summary checksum=${hash}]\n${body}` };
  }

  /** reinject 落地：由压缩 chunks 产出重注入条目（摘要；最近文件重读由 ContextManager 协调后追加） */
  reinject(chunks: ContextChunk[], summaryBody?: string, traceLine?: string): ContextItem[] {
    return [this.summarize(chunks, summaryBody, traceLine)];
  }

  private chunkId(content: string): string {
    return crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
  }

  /** 按 ## / ### / --- / > 边界切分 */
  private chunkByMarkdown(items: ContextItem[]): ContextChunk[] {
    const out: ContextChunk[] = [];
    for (const it of items) {
      const lines = it.content.split(/\r?\n/);
      let cur = '';
      const flush = () => {
        if (cur.trim().length === 0) return;
        out.push({ id: this.chunkId(cur), summary: cur.trim().slice(0, 2000), type: it.kind, priority: this.priority(cur) });
        cur = '';
      };
      for (const l of lines) {
        if (/^(#{2,3}\s|---|>)/.test(l)) { flush(); cur = l; }
        else cur += (cur ? '\n' : '') + l;
      }
      flush();
    }
    return out;
  }

  /** priority：极短/高度重复内容判为 0，其余为 1 */
  private priority(content: string): number {
    if (content.trim().length < 4) return 0;
    const words = content.trim().split(/\s+/);
    if (words.length >= 4 && new Set(words).size <= 2) return 0; // 冗余重复
    return 1;
  }

  /** 去重合并：相同 id 或 Jaccard > 0.9 合并。
   *  倒排索引以最稀有词项召回候选（Jaccard > 0.9 ⇒ 双方都只允许缺 <10% 词项，必命中候选超集），
   *  候选再做精确 Jaccard 核验——大上下文 chunk 上千时避免两两全比阻塞 daemon 主线程。 */
  private mergeChunks(chunks: ContextChunk[]): ContextChunk[] {
    const out: ContextChunk[] = [];
    const outSets: Set<string>[] = [];
    const postings = new Map<string, number[]>();
    const byId = new Map<string, number>();
    const hitCounts = new Uint32Array(chunks.length);
    const hitEpoch = new Uint32Array(chunks.length);
    let epoch = 0;
    const addPosting = (tok: string, idx: number): void => {
      let list = postings.get(tok);
      if (list === undefined) {
        list = [];
        postings.set(tok, list);
      }
      list.push(idx);
    };
    const removePosting = (tok: string, idx: number): void => {
      const list = postings.get(tok);
      if (list === undefined) return;
      const pos = list.indexOf(idx);
      if (pos < 0) return;
      list[pos] = list[list.length - 1]!;
      list.pop();
      if (list.length === 0) postings.delete(tok);
    };
    for (const c of chunks) {
      const cs = new Set(c.summary.split(/\s+/).filter(Boolean));
      const size = cs.size;
      const candidates: number[] = [];
      if (size > 0) {
        const ranked: Array<[string, number]> = [];
        for (const tok of cs) {
          const list = postings.get(tok);
          ranked.push([tok, list === undefined ? 0 : list.length]);
        }
        ranked.sort((a, b) => a[1] - b[1]);
        // 匹配项最多缺 ceil(size/10)-1 个词项；取 pick 个最稀有词项，命中至少 needHits 个才是候选超集
        const maxMissing = Math.ceil(size / 10) - 1;
        const pick = Math.min(size, Math.ceil(size / 10) + Math.max(1, Math.ceil(size / 20)));
        const needHits = pick - maxMissing;
        epoch += 1;
        for (let i = 0; i < pick; i += 1) {
          const [tok, len] = ranked[i]!;
          if (len === 0) continue;
          const list = postings.get(tok)!;
          for (let j = 0; j < len; j += 1) {
            const idx = list[j]!;
            if (hitEpoch[idx] !== epoch) {
              hitEpoch[idx] = epoch;
              hitCounts[idx] = 1;
              candidates.push(idx);
            } else {
              hitCounts[idx]! += 1;
            }
          }
        }
        if (candidates.length > 0) {
          const matched = candidates.filter((idx) => hitCounts[idx]! >= needHits);
          candidates.length = 0;
          candidates.push(...matched);
        }
      }
      const idIdx = byId.get(c.id);
      if (idIdx !== undefined) candidates.push(idIdx);
      let dupIdx = -1;
      if (candidates.length > 0) {
        candidates.sort((a, b) => a - b);
        let prev = -1;
        for (const idx of candidates) {
          if (idx === prev) continue;
          prev = idx;
          const o = out[idx]!;
          if (o.id === c.id) {
            dupIdx = idx;
            break;
          }
          const os = outSets[idx]!;
          if (os.size === 0 || cs.size === 0) continue;
          const min = Math.min(os.size, cs.size);
          const max = Math.max(os.size, cs.size);
          if (min * 10 <= max * 9) continue;
          const sum = os.size + cs.size;
          const need = Math.floor((9 * sum) / 19) + 1;
          if (os.size < need || cs.size < need) continue;
          const small = os.size <= cs.size ? os : cs;
          const big = os.size <= cs.size ? cs : os;
          let inter = 0;
          let processed = 0;
          let matched = false;
          for (const w of small) {
            processed += 1;
            if (big.has(w)) inter += 1;
            if (19 * inter > 9 * sum) {
              matched = true;
              break;
            }
            if (inter + (small.size - processed) < need) break;
          }
          if (matched) {
            dupIdx = idx;
            break;
          }
        }
      }
      if (dupIdx >= 0) {
        const dup = out[dupIdx]!;
        if (c.summary.length > dup.summary.length) {
          const old = outSets[dupIdx]!;
          for (const tok of old) if (!cs.has(tok)) removePosting(tok, dupIdx);
          for (const tok of cs) if (!old.has(tok)) addPosting(tok, dupIdx);
          dup.summary = c.summary;
          outSets[dupIdx] = cs;
        }
        dup.priority = Math.max(dup.priority, c.priority);
      } else {
        const idx = out.length;
        out.push({ ...c });
        outSets.push(cs);
        byId.set(c.id, idx);
        for (const tok of cs) addPosting(tok, idx);
      }
    }
    return out;
  }
}
