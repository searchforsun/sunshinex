import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Artifact } from '../types';
import { artifactKey } from '../types';
import { sanitizeArtifacts } from '../session/entry';
import { readSessionMeta, sessionsDir } from '../session/journal';
import { listScanDataDirs } from './sessions-list-handlers';
import { readWorkspaceRoot } from './workspace-handlers';

/** 轮次产物并入：唯一来源=report_artifacts 声明面（任意 kind）——自动网退役后
 *  agent 自己判断交付物。本函数=声明按 artifactKey 去重保序+64 帽单点 */
const ARTIFACTS_CAP = 64;

export function mergeRunArtifacts(declared: Artifact[]): Artifact[] {
  // 自动网全部退役,本函数只剩声明去重(artifactKey 保序)+ 64 帽单点
  const seen = new Set<string>();
  const out: Artifact[] = [];
  for (const a of declared) {
    const key = artifactKey(a);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
    if (out.length >= ARTIFACTS_CAP) break;
  }
  return out;
}

/** 产物库聚合行：跨 run 按
 *  artifactKey 去重保留最新 run（库语义），runSeq 倒序 */
export type AggregatedArtifact = Artifact & { runSeq: number; endedTs?: number };

/** 聚合去重单点：「按 artifactKey 去重、runSeq 大者胜、倒序输出」库语义
 *  一处承载——scanArtifactsJsonl（档面）与 session.artifactsAggregated（内存+档面合并）共用 */
export function mergeAggregated(rows: Iterable<AggregatedArtifact>): AggregatedArtifact[] {
  const best = new Map<string, AggregatedArtifact>();
  for (const row of rows) {
    const key = artifactKey(row);
    const prev = best.get(key);
    if (prev !== undefined && prev.runSeq >= row.runSeq) continue;
    best.set(key, row);
  }
  return [...best.values()].sort((x, y) => y.runSeq - x.runSeq);
}

/** journal jsonl 行扫描 → 聚合（纯函数；内存当轮面由 session.artifactsAggregated 在其上合并）：
 *  run-open 行开轮记 seq，runmeta 行 artifacts 绑轮；坏行跳过（撕裂不阻断扫描） */
export function scanArtifactsJsonl(text: string): AggregatedArtifact[] {
  const rows: AggregatedArtifact[] = [];
  let openSeq = -1;
  for (const line of text.split('\n')) {
    if (!line.includes('"run-open"') && !line.includes('"runmeta"')) continue;
    try {
      const e = JSON.parse(line) as { t?: string; seq?: unknown; artifacts?: unknown; endedTs?: unknown };
      if (e.t === 'run-open') {
        openSeq = typeof e.seq === 'number' ? e.seq : openSeq;
        continue;
      }
      if (e.t !== 'runmeta' || e.seq !== undefined || openSeq < 0) continue;
      const artifacts = sanitizeArtifacts(e.artifacts);
      const endedTs = typeof e.endedTs === 'number' ? e.endedTs : undefined;
      if (artifacts === undefined) continue;
      for (const a of artifacts) {
        rows.push({
          ...a,
          runSeq: openSeq,
          ...(endedTs !== undefined ? { endedTs } : {}),
        });
      }
    } catch {
      // 坏行跳过（撕裂不阻断扫描,turnChangeFor 同款）
    }
  }
  return mergeAggregated(rows);
}

/** 全局最近产物行(GET /artifacts/recent):在会话聚合行上补归属/会话上下文,
 *  供全局搜索直接打开(file 路径按 root 解析) */
export type RecentArtifactRow = AggregatedArtifact & {
  root: string;
  journalId: string;
  sessionTitle?: string;
  updatedAt: number;
}

const RECENT_ARTIFACT_DEFAULT_LIMIT = 20;
const RECENT_ARTIFACT_MAX_LIMIT = 50;
/** 单次搜索最多扫描的 journal 数(按 mtime 倒序取最近,避免全盘大目录阻塞搜索开合) */
const RECENT_ARTIFACT_MAX_FILES = 80;

/** limit query 归一(非法/缺省=20;夹到 1..50) */
export function normalizeRecentArtifactLimit(raw: string | null): number {
  const n = raw === null || raw === '' ? NaN : Number(raw);
  if (!Number.isFinite(n)) return RECENT_ARTIFACT_DEFAULT_LIMIT;
  return Math.max(1, Math.min(RECENT_ARTIFACT_MAX_LIMIT, Math.trunc(n)));
}

interface ArtifactJournalCandidate {
  readonly dataDir: string;
  readonly workspaceRoot: string | undefined;
  readonly journalId: string;
  readonly file: string;
  readonly mtimeMs: number;
}

/** 跨域扫描最近产物(projects/sunx/channels 扫描域单点 dataDirs 注入):
 *  会话 journal 按 mtime 倒序取最近上限批,runmeta.artifacts 经 scanArtifactsJsonl 聚合;
 *  全局去重键=root+artifactKey(同工作区同产物保留最新),按产物时刻倒序取 limit。
 *  root 优先会话旁车(worktree 真根),回落 workspace.json 注册根。 */
export function collectRecentArtifacts(
  dataDirs: ReadonlyArray<{ readonly slug: string; readonly dataDir: string }>,
  limit = RECENT_ARTIFACT_DEFAULT_LIMIT,
  maxFiles = RECENT_ARTIFACT_MAX_FILES,
): RecentArtifactRow[] {
  const files: ArtifactJournalCandidate[] = [];
  for (const { dataDir } of dataDirs) {
    const dir = sessionsDir(dataDir);
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    const workspaceRoot = readWorkspaceRoot(dataDir);
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        if (!st.isFile()) continue;
        files.push({ dataDir, workspaceRoot, journalId: name.slice(0, -'.jsonl'.length), file, mtimeMs: st.mtimeMs });
      } catch {
        // 扫描竞态(文件被删)跳过该条
      }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const best = new Map<string, RecentArtifactRow>();
  let scanned = 0;
  for (const cand of files) {
    if (scanned >= maxFiles) break;
    scanned += 1;
    let text = '';
    try {
      text = fs.readFileSync(cand.file, 'utf8');
    } catch {
      continue;
    }
    const rows = scanArtifactsJsonl(text);
    if (rows.length === 0) continue;
    const meta = readSessionMeta(cand.dataDir, cand.journalId);
    const root = meta.root ?? cand.workspaceRoot ?? '';
    for (const a of rows) {
      const row: RecentArtifactRow = {
        ...a,
        root,
        journalId: cand.journalId,
        ...(meta.title !== undefined ? { sessionTitle: meta.title } : {}),
        updatedAt: a.endedTs ?? Math.round(cand.mtimeMs),
      };
      const key = `${root}\u0000${artifactKey(a)}`;
      const prev = best.get(key);
      if (prev === undefined || row.updatedAt > prev.updatedAt || (row.updatedAt === prev.updatedAt && row.runSeq > prev.runSeq)) {
        best.set(key, row);
      }
    }
  }
  return [...best.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt || b.runSeq - a.runSeq)
    .slice(0, limit);
}

export function recentArtifactsAcrossProjects(limit = RECENT_ARTIFACT_DEFAULT_LIMIT): RecentArtifactRow[] {
  return collectRecentArtifacts(listScanDataDirs(), limit);
}
