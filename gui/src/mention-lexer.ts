/**
 * @ 引用 token 词法层单点（自 mention.tsx 中性外提,D122 composer↔pages 消解+四域共用件安家）：
 * 分词器/守卫判定/原子区间/caret 锚定/草稿 ref 规范形——纯文本零 React 零域语义（token 语汇
 * 为 pages/tabs/composer/welcome 四域共用）。呈现层（renderMentionSpans/renderUserMd）与
 * 群聊成员令牌（groupMentionTokenSpans）留 mention.tsx/群域,经此单点取词。
 */

export interface MentionToken {
  text: string;
  kind: 'plain' | 'file' | 'cmd' | 'skill' | 'ref' | 'agent' | 'team' | 'mdlink';
}

/** 上一份输入的分词缓存(2026-11-19 输入粘滞轮):一次按键周期里 keydown 原子性判定/高亮层/
 *  面板活性锚都对同一份 text 各扫一遍全文正则——长草稿下=多份 O(n)。按入参字符串缓存最近
 *  一份(同一帧内引用相同),返回值只读(调用方均遍历/map,无原地修改) */
let splitCacheText: string | null = null;
let splitCacheOut: MentionToken[] = [];

/** G14.95 token 提取:@路径=文件引用;/词(行首/空白后)=命令或技能引用;2026-11-04 §3.1 扩
 *  $智能体/#团队 软引用(词边界起手+小写首字符:#L30/#Title/词中 $var 天然不命中)。
 *  返回分段序列(plain 原样、其余着色)——输入框高亮层与用户气泡共用一套口径 */
export function splitMentionTokens(text: string): MentionToken[] {
  if (text === splitCacheText) return splitCacheOut;
  // 2026-11-20 名称支(用户裁定「# $ 后面只跟上名称」):`#`/`$` + 中文起手名(群 5/6)——名称插入后
  // 在输入框/气泡里同样是整枚 token(高亮/整删/跳转);英文小写名已被既有 id 支覆盖,大写/含空格名
  // 插入侧回退 id(refPickLabel),故此处不放大写臂(#Title 行锚仍不误伤)
  // id 词法含下划线（2026-12-10 用户实测「气泡/队列识别不了智能体团队」根修：团队 id 形如
  // `team_<uuid>`，词法不含下划线会在 `_` 处截断成 `#team` → 查名失败、整枚 id 裸文上屏）
  const re = /\[[^\]\n]+\]\([^()\s]+\)|@[\w./:\\-]+|⟦[^⟧]{1,120}⟧|(^|\s|(?<=[⟧】]))(\/[a-zA-Z][\w:-]*)|(^|\s|(?<=[⟧】]))([$][A-Za-z][a-zA-Z0-9_-]*|[#][a-z][a-zA-Z0-9_-]*)|(^|\s|(?<=[⟧】]))([$#][\u4e00-\u9fa5][^\s#@/⟦⟧]{0,40})/g;
  const out: MentionToken[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    const matched = m[0];
    if (idx > last) out.push({ text: text.slice(last, idx), kind: 'plain' });
    if (matched.startsWith('[')) out.push({ text: matched, kind: 'mdlink' });
    else if (matched.startsWith('@')) out.push({ text: matched, kind: 'file' });
    else if (matched.startsWith('⟦')) out.push({ text: matched, kind: 'ref' });
    else if (matched.startsWith('/') || m[2] !== undefined) {
      const lead = m[1] ?? '';
      if (lead !== '') out.push({ text: lead, kind: 'plain' });
      const word = m[2] ?? '';
      const atLineStart = idx === 0;
      // 2026-11-05 用户二次裁定:行中 /word 保 skill 芯片照亮(视觉),「普通文本」仅指派发语义
      //(整条照发、模型软加载,无徽标不碍加载的反面——无芯片才碍用户识别);行首 /词 = cmd
      out.push({ text: word, kind: atLineStart ? 'cmd' : 'skill' });
    } else if (m[6] !== undefined && m[6] !== '') {
      // 名称支($/# + 中文起手名,2026-11-20 名称插入口径):lead 记 plain,名称按 $→agent、#→team
      const lead = m[5] ?? '';
      if (lead !== '') out.push({ text: lead, kind: 'plain' });
      const word = m[6];
      out.push({ text: word, kind: word.startsWith('$') ? 'agent' : 'team' });
    } else {
      // $/# 软引用:lead(行首为空串/空白)记 plain,token 按 $→agent、#→team
      const lead = m[3] ?? '';
      if (lead !== '') out.push({ text: lead, kind: 'plain' });
      const word = m[4] ?? '';
      out.push({ text: word, kind: word.startsWith('$') ? 'agent' : 'team' });
    }
    last = idx + matched.length;
  }
  if (last < text.length) out.push({ text: text.slice(last), kind: 'plain' });
  splitCacheText = text;
  splitCacheOut = out;
  return out;
}

/** 输入框是否需要高亮叠层(2026-11-19 输入粘滞轮):纯文本(无 @文件/命令/skill/⟦引用⟧ token)
 *  不挂叠层——ComposerCard 走原生 textarea 显字(原生字形/光标/IME 候选上下文),免去每键
 *  「透明文字 + React 同步重排叠层」这一层;命中 token 才走高亮层 */
export function hasMentionTokens(text: string): boolean {
  return splitMentionTokens(text).some((tk) => tk.kind !== 'plain');
}

/** token 区间投影（2026-11-28 五轮群聊守卫移植的共用底座）：非明文 token → 有序 {s,e} 区间。
 *  导出给群聊守卫并源（与 groupMentionTokenSpans 合并成双源区间）。 */
export function splitMentionTokenSpans(text: string): Array<{ s: number; e: number }> {
  const out: Array<{ s: number; e: number }> = [];
  let pos = 0;
  for (const tk of splitMentionTokens(text)) {
    if (tk.kind === 'plain') { pos += tk.text.length; continue; }
    out.push({ s: pos, e: pos + tk.text.length });
    pos += tk.text.length;
  }
  return out;
}

/** G14.156 token 整删判定(区间注入版):Backspace 在 token 内(含末位)、Delete 在 token 内(含首位)即整删 */
export function tokenDeleteRangeOver(caret: number, key: 'Backspace' | 'Delete', spans: Array<{ s: number; e: number }>): [number, number] | null {
  for (const span of spans) {
    if (key === 'Backspace' && caret > span.s && caret <= span.e) return [span.s, span.e];
    if (key === 'Delete' && caret >= span.s && caret < span.e) return [span.s, span.e];
  }
  return null;
}

/** G14.156 token 整删判定:Backspace/Delete 与 caret → 应整删的 token 区间(无则 null)。
 *  非明文 token(文件/命令/技能)作为整体:Backspace 在 token 内(含末位)、Delete 在 token 内(含首位)即整删 */
export function tokenDeleteRange(text: string, caret: number, key: 'Backspace' | 'Delete'): [number, number] | null {
  return tokenDeleteRangeOver(caret, key, splitMentionTokenSpans(text));
}

/** G14.212 token 原子区间(区间注入版):编辑区间与 token 部分相交(未整段覆盖)→ 扩为完整 token;
 *  返回与入参相同=无部分相交,编辑放行。整段覆盖(token 全落在区间内)=有意整替,放行 */
export function atomicRangeOver(start: number, end: number, spans: Array<{ s: number; e: number }>): [number, number] {
  let s = start;
  let e = end;
  for (const ts of spans) {
    const covers = start <= ts.s && end >= ts.e;
    if (start < ts.e && end > ts.s && !covers) { s = Math.min(s, ts.s); e = Math.max(e, ts.e); }
  }
  return [s, e];
}

/** G14.212 token 原子区间:编辑区间与非明文 token 部分相交(未整段覆盖)→ 扩为完整 token;
 *  返回与入参相同=无部分相交,编辑放行。整段覆盖(token 全落在区间内)=有意整替,放行 */
export function atomicRange(text: string, start: number, end: number): [number, number] {
  return atomicRangeOver(start, end, splitMentionTokenSpans(text));
}

export type TokenGuardVerdict =
  | { action: 'allow' }
  | { action: 'redirectEnd'; to: number }
  | { action: 'splice'; s: number; e: number };

const INSERT_INPUT_TYPES = new Set(['insertText', 'insertReplacementText', 'insertCompositionText', 'insertParagraph', 'insertLineBreak', 'insertFromPaste', 'insertFromDrop']);
const DELETE_INPUT_TYPES = new Set(['deleteContentBackward', 'deleteContentForward', 'deleteByCut', 'deleteByDrag', 'deleteCompositionText', 'deleteWordBackward', 'deleteWordForward', 'deleteSoftLineBackward', 'deleteSoftLineForward', 'deleteHardLineBackward', 'deleteHardLineForward']);

/** G14.212 beforeinput 判定(区间注入版,群聊守卫复用):插入面部分命中 token → 阻止+光标钉
 *  token 尾(再击落边界);删除面部分命中 → 扩为整 token 删。整段覆盖/边界编辑放行 */
export function tokenGuardVerdictOver(start: number, end: number, inputType: string, spans: Array<{ s: number; e: number }>): TokenGuardVerdict {
  if (INSERT_INPUT_TYPES.has(inputType)) {
    const [s, e] = atomicRangeOver(start, end, spans);
    if (s !== start || e !== end) return { action: 'redirectEnd', to: e };
    return { action: 'allow' };
  }
  if (DELETE_INPUT_TYPES.has(inputType)) {
    const [s, e] = atomicRangeOver(start, end, spans);
    if (s !== start || e !== end) return { action: 'splice', s, e };
    return { action: 'allow' };
  }
  return { action: 'allow' };
}

/** G14.212 beforeinput 判定(token 原子性):插入面部分命中 token → 阻止+光标钉 token 尾(再击
 *  落边界);删除面部分命中 → 扩为整 token 删。整段覆盖/边界编辑放行(:L 行锚续写、有意整替) */
export function tokenGuardVerdict(text: string, start: number, end: number, inputType: string): TokenGuardVerdict {
  return tokenGuardVerdictOver(start, end, inputType, splitMentionTokenSpans(text));
}

/** G14.213 严格包含 caret 的 token 区间(区间注入版,群聊复用;首尾边界不算内);无则 null。 */
export function tokenSpanAtOver(caret: number, spans: Array<{ s: number; e: number }>): [number, number] | null {
  for (const span of spans) {
    if (caret > span.s && caret < span.e) return [span.s, span.e];
  }
  return null;
}

/** G14.213 严格包含 caret 的 token 区间(s < caret < e;首尾边界不算内);无则 null。
 *  「光标不落 token 中间」的归位判据——点击/方向键/原生移动统一钉到边界 */
export function tokenSpanAt(text: string, caret: number): [number, number] | null {
  return tokenSpanAtOver(caret, splitMentionTokenSpans(text));
}

/**
 * 草稿 ref token 规范形(2026-11-07 用户实测「清理后第二次截取,芯片飞/光标错位/图标压字」根修):
 * composer/编辑卡显示层按草稿序重编号,但原文不随之改——「清理后再圈选」铸造的带计数后缀 token 在
 * 单枚草稿里被显示成 文本片段(短 2 字),镜像高亮层宽≠textarea 原文宽=自此芯片起全层错位。
 * 规范化=把草稿内 ref token **原文**重写为草稿序 1..n(无后缀/·n),注册表键随迁(账本键在
 * expandRefContents 有注册表兜底,迁移注册表即可全链生效)——原文恒等显示,镜像恒对齐,
 * 编号一致性(草稿序)在原文层成立。幂等:已规范即原样返回 null。
 * 返回 { text, at, delta, renames }:at=首个差异位,delta=该位起长度变化(调用方据此平移光标);
 * renames=键迁移清单(会话私有账本由调用方真搬;全局注册表仅目标键空缺时补——键空间跨会话共享,
 * 无条件搬移会把其他会话同键内容覆盖/孤立=「辅助会话/欢迎页 chip 相互串扰」根因,2026-11-07)。
 */
export function canonicalizeRefTokens(value: string): { text: string; at: number; delta: number; renames: Array<{ from: string; to: string }> } | null {
  // 2026-11-25 输入根治轮:无 ⟦…⟧ token 的纯文本直接返回——调用面是 ComposerCard 的每渲染
  // effect(每键都跑),须在此短路免去整段 token 扫描。token 全文恒以 ⟦ 起头,此判精确无漏
  if (!value.includes('⟦')) return null;
  const seq = new Map<string, number>();
  let pos = 0;
  let at = -1;
  let delta = 0;
  const renames: Array<{ from: string; to: string }> = [];
  const out: string[] = [];
  for (const tk of splitMentionTokens(value)) {
    if (tk.kind !== 'ref') {
      out.push(tk.text);
      pos += tk.text.length;
      continue;
    }
    const inner = tk.text.slice(1, -1);
    const padM = /^ +/.exec(inner);
    const pad = padM !== null ? padM[0] : '';
    const core = inner.slice(pad.length);
    // 分型正则同显示层重编号(2026-11-07「去掉·」):片段=数字直拼(旧 ·N 形不兼容,不识别),网页# 保留 · 分隔
    const snipM = /^(文本片段|正文片段|终端片段)(\d+)?$/.exec(core);
    const webM = snipM === null ? /^(网页#[^·]*)(?:·(\d+))?$/.exec(core) : null;
    const base = snipM !== null ? snipM[1] : webM !== null ? webM[1] : null;
    if (base === null) {
      out.push(tk.text);
      pos += tk.text.length;
      continue;
    }
    const n = (seq.get(base) ?? 0) + 1;
    seq.set(base, n);
    const next = snipM !== null ? `${base}${n}` : n === 1 ? base : `${base}·${n}`;
    const nt = `⟦${pad}${next}⟧`;
    if (nt !== tk.text && at === -1) {
      at = pos;
      delta = nt.length - tk.text.length;
    }
    if (nt !== tk.text) {
      renames.push({ from: tk.text, to: nt });
      // 2026-11-07 用户裁定「每个会话的 chip 分开处理」:全局注册表跨键拷贝撤——改名只在
      // 调用方私有账本迁移;全局注册表仅截取时刻按铸造唯一键写入,不随任何草稿改名流动
    }
    out.push(nt);
    pos += nt.length;
  }
  if (at === -1) return null;
  return { text: out.join(''), at, delta, renames };
}
