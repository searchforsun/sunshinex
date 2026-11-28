import * as fs from 'fs';
import * as path from 'path';
import type { SnapshotEntry } from '../session/journal';
import { sanitizeTurn } from '../session/entry';
import type { TurnFileChange } from '../types';
import { scanArtifactsJsonl, mergeAggregated, type AggregatedArtifact } from './artifacts-handlers';
import type { SessionRuntime } from './session';

// D116 批2 拆分件（docs/TECH-DEBT-LOG.md D116；快照/差异面）：write 快照回退/轮次 checkpoint/产物聚合
// 四读面自 session.ts 迁出——diffPreImageFor（journal snapshots 行末次 pre-image 扫描）、snapshotByCall
// （每刀独立快照 callId 回标）、turnChangeFor（runmeta 行轮次 checkpoint）、artifactsAggregated（产物库
// 聚合）。内存索引三 Map（turnChanges/runArtifacts/callPaths）仍在控制器（pump/submit 写面），本族
// 函数经 rt 单点协调；SessionRuntime 保留同名公开薄委托（daemon 端点调用面零变化）。

/** G14 diff 回退面：callId 不可寻（重放会话帧缓冲无此调用）时按相对路径找 journal snapshots
 *  行的末次 pre-image（写快照 blob 内容寻址落盘，journal 行内 path→hash 即可重建）。
 *  判界：路径必须落会话 root 内。 */
export function diffPreImageForOn(rt: SessionRuntime, relPath: string): { abs: string; entry: SnapshotEntry } | undefined {
  const id = rt.journal?.currentId;
  if (id === undefined) return undefined;
  const abs = path.resolve(rt.root, relPath);
  const rel = path.relative(rt.root, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return undefined;
  const relPosix = rel.split(path.sep).join('/');
  const file = path.join(rt.dataDir, 'sessions', `${id}.jsonl`);
  let last: SnapshotEntry | undefined;
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('"snapshots"')) continue;
      try {
        const e = JSON.parse(line) as { t?: string; files?: SnapshotEntry[] };
        if (e.t !== 'snapshots' || !Array.isArray(e.files)) continue;
        for (const f of e.files) if (f.path === relPosix) last = f;
      } catch {
        // 坏行跳过（快照行撕裂不阻断扫描）
      }
    }
  } catch {
    return undefined;
  }
  if (last === undefined) return undefined;
  return { abs, entry: last };
}

/** 按 callId 直取捕获（2026-11-11 每刀独立快照,/diff 面消费）：先内存清单（在座会话零 IO）,
 *  未命中扫 journal snapshots 行（重启后清单空=唯一可达面;落盘条目自带 callId 回标字段）。
 *  每刀快照互不覆盖——同路径第 N 刀取回的就是第 N 刀自己的前后像 */
export function snapshotByCallOn(rt: SessionRuntime, callId: string): { abs: string; entry: SnapshotEntry } | undefined {
  const inMemory = rt.runtime.harness.writeSnapshot.byCall(callId);
  if (inMemory !== undefined) return { abs: path.resolve(rt.root, inMemory.path), entry: inMemory };
  const id = rt.journal?.currentId;
  if (id === undefined) return undefined;
  const file = path.join(rt.dataDir, 'sessions', `${id}.jsonl`);
  let hit: SnapshotEntry | undefined;
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('"snapshots"') || !line.includes(JSON.stringify(callId))) continue;
      try {
        const e = JSON.parse(line) as { t?: string; files?: SnapshotEntry[] };
        if (e.t !== 'snapshots' || !Array.isArray(e.files)) continue;
        for (const f of e.files) if (f.callId === callId) hit = f;
      } catch {
        // 坏行跳过（快照行撕裂不阻断扫描）
      }
    }
  } catch {
    return undefined;
  }
  if (hit === undefined) return undefined;
  return { abs: path.resolve(rt.root, hit.path), entry: hit };
}

/** 轮次 checkpoint 查询面(turn-diff/turn-restore 端点消费):先内存索引(在座会话零 IO),
 *  未命中扫 journal runmeta 行——对位口径与 reduceSegRows 同构(行绑「末个 run-open seq」),
 *  面字段不予信任(sanitizeTurn 净化)。缺场 undefined */
export function turnChangeForOn(rt: SessionRuntime, run: number, relPath: string): TurnFileChange | undefined {
  const relPosix = relPath.replaceAll('\\', '/');
  const inMemory = rt.turnChanges.get(run)?.find((t) => t.path === relPosix);
  if (inMemory !== undefined) return inMemory;
  const id = rt.journal?.currentId;
  if (id === undefined) return undefined;
  const file = path.join(rt.dataDir, 'sessions', `${id}.jsonl`);
  let openSeq = -1;
  let hit: TurnFileChange | undefined;
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('"run-open"') && !line.includes('"runmeta"')) continue;
      try {
        const e = JSON.parse(line) as { t?: string; seq?: unknown; turn?: unknown };
        if (e.t === 'run-open') {
          openSeq = typeof e.seq === 'number' ? e.seq : openSeq;
          continue;
        }
        if (e.t !== 'runmeta' || e.seq !== undefined || openSeq !== run) continue;
        const turn = sanitizeTurn(e.turn);
        if (turn !== undefined) {
          const found = turn.find((t) => t.path === relPosix);
          if (found !== undefined) hit = found;
        }
      } catch {
        // 坏行跳过（撕裂不阻断扫描）
      }
    }
  } catch {
    return undefined;
  }
  return hit;
}

/** 产物库聚合（2026-11-12 spec §6.2;2026-11-14 kind 化:key=artifactKey）：内存当轮面 + journal 落档面合并，跨 run
 *  去重保留最新 run（库语义），runSeq 倒序；含子 run（journal 全量扫） */
export function artifactsAggregatedOn(rt: SessionRuntime): { items: AggregatedArtifact[] } {
  const rows: AggregatedArtifact[] = [];
  for (const [runSeq, list] of rt.runArtifacts) {
    for (const a of list) rows.push({ ...a, runSeq });
  }
  const id = rt.journal?.currentId;
  if (id !== undefined) {
    try {
      const file = path.join(rt.dataDir, 'sessions', `${id}.jsonl`);
      rows.push(...scanArtifactsJsonl(fs.readFileSync(file, 'utf8')));
    } catch {
      // 无档/读失败=仅内存面
    }
  }
  return { items: mergeAggregated(rows) };
}
