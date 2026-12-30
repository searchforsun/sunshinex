import { useEffect, useState } from 'react';
import { msg } from '../i18n';
import { isDefaultWorkspaceRow, pathBasename } from '../ui-util';
import { isRemoteRoot } from '../root-scheme';
import type { SessionRow, SunxGroupRow, WorkspaceRow } from '../connection-types';
import type { BgTaskRow, TaskBoardState } from '../projection';
import { registerSessionMetaHint, type EntityRef } from './entity-ref';

/**
 * 左侧菜单同源会话候选聚合 hook（实体引用共享面）：项目/最近/SUNX/群聊/通道
 * 全域聚合，排除归档与当前会话，按最近活动降序。消费面=＋ 面板「会话」区与 @ 面板实体组——
 * 单点防漂移（此前聚合逻辑内联在 ComposerPlusPanel,@ 扩展时外提）。
 * conn 桩面缺方法（测试）=返回 null（区块不渲染）；行装载时同步回填 sessionMetaHint
 * （自定义容器/协议兜底的精确类型与平台图标数据源）。
 */
export interface SessionPickItem {
  readonly ref: EntityRef;
  readonly source: string;
  readonly updatedAt: number;
}

export interface SessionPicksConn {
  workspaces?(): Promise<Array<Omit<WorkspaceRow, 'mtime'> & { mtime?: number }>>;
  sessionsOf?(root: string): Promise<SessionRow[]>;
  recentSessions?(): Promise<Array<SessionRow & { root: string; slug: string }>>;
  sunxSessions?(): Promise<SessionRow[]>;
  sunxGroups?(): Promise<SunxGroupRow[]>;
  channelSessions?(): Promise<SessionRow[]>;
  settingsChannels?(): Promise<{ channels: Array<{ id: string; name?: string; platform?: string }> }>;
}

export function useSessionPicks(conn: SessionPicksConn | null, currentJournalId?: string): SessionPickItem[] | null {
  const enabled =
    conn !== null &&
    (conn.recentSessions !== undefined || conn.workspaces !== undefined || conn.sunxSessions !== undefined || conn.channelSessions !== undefined);
  const [picks, setPicks] = useState<SessionPickItem[] | null>(null);
  useEffect(() => {
    if (conn === null || !enabled) {
      setPicks(null);
      return;
    }
    let alive = true;
    void (async () => {
      const [wsRes, recRes, sunxRes, grpRes, chanRes, chanCfgRes] = await Promise.all([
        conn.workspaces?.().catch(() => [] as Array<Omit<WorkspaceRow, 'mtime'> & { mtime?: number }>) ?? Promise.resolve([] as Array<Omit<WorkspaceRow, 'mtime'> & { mtime?: number }>),
        conn.recentSessions?.().catch(() => [] as Array<SessionRow & { root: string; slug: string }>) ?? Promise.resolve([]),
        conn.sunxSessions?.().catch(() => [] as SessionRow[]) ?? Promise.resolve([]),
        conn.sunxGroups?.().catch(() => [] as SunxGroupRow[]) ?? Promise.resolve([]),
        conn.channelSessions?.().catch(() => [] as SessionRow[]) ?? Promise.resolve([]),
        conn.settingsChannels?.().catch(() => ({ channels: [] as Array<{ id: string; name?: string; platform?: string }> })) ?? Promise.resolve({ channels: [] }),
      ]);
      const wsTargets = wsRes
        .filter((w) => w.hidden !== true && w.sessionCount > 0 && w.root !== undefined && w.root !== '' && !isDefaultWorkspaceRow(w))
        .sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0))
        .slice(0, 16);
      const wsSessions =
        conn.sessionsOf !== undefined
          ? await Promise.all(
              wsTargets.map((w) =>
                conn
                  .sessionsOf!(w.root!)
                  .then((rows) => ({ ws: w, rows }))
                  .catch(() => ({ ws: w, rows: [] as SessionRow[] })),
              ),
            )
          : [];
      if (!alive) return;

      const byKey = new Map<string, SessionPickItem>();
      const push = (item: SessionPickItem): void => {
        if (currentJournalId !== undefined && currentJournalId !== '' && item.ref.id === currentJournalId) return;
        const k = `${item.ref.kind === 'group' ? 'group' : 'sess'}:${item.ref.id}`;
        const prev = byKey.get(k);
        if (prev === undefined || item.updatedAt > prev.updatedAt) {
          byKey.set(k, item);
        }
        registerSessionMetaHint(item.ref.id, {
          kind: item.ref.kind,
          ...(item.ref.platform !== undefined ? { platform: item.ref.platform } : {}),
          title: item.ref.label,
          ...(item.ref.file !== undefined ? { file: item.ref.file } : {}),
        });
      };

      const groupNameById = new Map(grpRes.map((g) => [g.id, g.name]));
      const chanMetaById = new Map(chanCfgRes.channels.map((c) => [c.id, c]));

      for (const { ws, rows } of wsSessions) {
        const wsLabel = ws.name !== undefined && ws.name !== '' ? ws.name : pathBasename(ws.root ?? ws.slug);
        const kind: EntityRef['kind'] = ws.kind === 'remote' || isRemoteRoot(ws.root ?? '') ? 'remote' : 'session';
        for (const r of rows) {
          if (r.archived === true) continue;
          const label = r.title ?? r.firstUser ?? msg('shell.session.untitled');
          push({
            ref: {
              kind,
              id: r.id,
              label,
              ...(r.file !== undefined && r.file !== '' ? { file: r.file } : {}),
              root: r.root ?? ws.root,
            },
            source: ws.hostName !== undefined && ws.hostName !== '' ? `${wsLabel} · ${ws.hostName}` : wsLabel,
            updatedAt: r.updatedAt,
          });
        }
      }
      for (const r of recRes) {
        if (r.archived === true) continue;
        const label = r.title ?? r.firstUser ?? msg('shell.session.untitled');
        const kind: EntityRef['kind'] =
          r.kind === 'sunx' ? 'sunx' : r.kind === 'channel' ? 'channel' : isRemoteRoot(r.root) ? 'remote' : 'session';
        push({
          ref: {
            kind,
            id: r.id,
            label,
            ...(r.file !== undefined && r.file !== '' ? { file: r.file } : {}),
            root: r.root,
          },
          source: msg('sidebar.section.recents'),
          updatedAt: r.updatedAt,
        });
      }
      for (const r of sunxRes) {
        if (r.archived === true) continue;
        const label = r.title ?? r.firstUser ?? msg('shell.session.untitled');
        const gName = r.groupId !== undefined ? groupNameById.get(r.groupId) : undefined;
        push({
          ref: {
            kind: 'sunx',
            id: r.id,
            label,
            ...(r.file !== undefined && r.file !== '' ? { file: r.file } : {}),
            ...(r.root !== undefined ? { root: r.root } : {}),
          },
          source: gName !== undefined && gName !== '' ? `Sunx · ${gName}` : 'Sunx',
          updatedAt: r.updatedAt,
        });
      }
      for (const g of grpRes) {
        if (g.isDefault === true && (g.memberCount ?? 0) === 0) continue;
        push({
          ref: {
            kind: 'group',
            id: g.id,
            label: g.name,
            ...(g.file !== undefined && g.file !== '' ? { file: g.file } : {}),
          },
          source: msg('sidebar.sunx.groupSource'),
          updatedAt: g.lastMessageAt ?? g.updatedAt ?? g.createdAt ?? 0,
        });
      }
      for (const r of chanRes) {
        if (r.archived === true) continue;
        const label = r.title ?? r.firstUser ?? msg('shell.session.untitled');
        const cfg = r.channel !== undefined ? chanMetaById.get(r.channel) : undefined;
        push({
          ref: {
            kind: 'channel',
            id: r.id,
            label,
            ...(r.file !== undefined && r.file !== '' ? { file: r.file } : {}),
            ...(cfg?.platform !== undefined ? { platform: cfg.platform } : {}),
            ...(r.root !== undefined ? { root: r.root } : {}),
          },
          source: cfg?.name ?? r.channel ?? msg('channel.platform.fallback'),
          updatedAt: r.updatedAt,
        });
      }

      setPicks([...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt));
    })();
    return () => {
      alive = false;
    };
  }, [conn, currentJournalId, enabled]);
  return picks;
}

/** 临时分配的子智能体运行实例（sync spawn=转录派生 key；async=后台账本 id；externalAgent=外置产品图标键） */
export interface SubagentRun {
  readonly key: string;
  readonly label: string;
  readonly status?: string;
  readonly ts?: number;
  readonly externalAgent?: string;
}

/** 子智能体运行态本地化单点（+ / @ 两面板同词） */
export function subagentStatusLabel(status: string | undefined): string {
  if (status === 'running' || status === 'pending') return msg('sidebar.subagent.running');
  if (status === 'failed') return msg('sidebar.subagent.failed');
  if (status === 'stopped') return msg('sidebar.subagent.stopped');
  return msg('sidebar.subagent.done');
}

/** 运行实例清单单点（右栏子智能体页签 / + 面板 / @ 面板同源）：
 *  同步 spawn（转录派生：key=entry key,name=label）与后台账本 spawn 行（key=task id,title 优先）
 *  合并去重，按时间倒序（最新在上）。externalAgent 显式带入，供外置智能体产品图标路由。 */
export function subagentRunsOf(
  bgTasks: readonly BgTaskRow[] | null | undefined,
  syncRows?: ReadonlyArray<{ key: string; name: string; status?: string; ts?: number; externalAgent?: string }>,
): SubagentRun[] {
  const out: SubagentRun[] = [];
  const seen = new Set<string>();
  for (const r of syncRows ?? []) {
    if (r.key === '' || r.name === '' || seen.has(r.key)) continue;
    seen.add(r.key);
    out.push({
      key: r.key,
      label: r.name,
      ...(r.status !== undefined ? { status: r.status } : {}),
      ...(r.ts !== undefined ? { ts: r.ts } : {}),
      ...(r.externalAgent !== undefined && r.externalAgent !== '' ? { externalAgent: r.externalAgent } : {}),
    });
  }
  for (const r of bgTasks ?? []) {
    if (r.kind !== 'subagent' || r.id === '' || seen.has(r.id)) continue;
    seen.add(r.id);
    const label = r.title !== undefined && r.title !== '' ? r.title : r.label;
    out.push({
      key: r.id,
      label,
      ...(r.status !== undefined ? { status: r.status } : {}),
      ...(r.startedAt !== undefined ? { ts: r.startedAt } : {}),
      ...(r.externalAgent !== undefined && r.externalAgent !== '' ? { externalAgent: r.externalAgent } : {}),
    });
  }
  return out.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
}

/** @ 面板子智能体定义行（agents 目录投影：内置角色+注册条目;externalAgent 随行出产品图标）——
 *  @ 实体组与临时分配实例分列两组（组头=子智能体定义,atEntitiesOf 内置桶） */
export function catalogAgentRowsOf(
  agents: ReadonlyArray<{ id: string; name: string; externalAgent?: string }>,
): { ref: EntityRef; label: string; sub?: string }[] {
  return agents.map((a) => ({
    ref: {
      kind: 'subagent' as const,
      id: a.id,
      label: a.name !== '' ? a.name : a.id,
      ...(a.externalAgent !== undefined && a.externalAgent !== '' ? { externalAgent: a.externalAgent } : {}),
    },
    label: a.name !== '' ? a.name : a.id,
  }));
}

/** @ 面板实体候选桶排单点（Chat 与辅助对话草稿同源,G1 收敛——此前 19 行六桶装配两处逐字双写）:
 *  按组序桶排（项目→远程项目→SUNX[含群聊]→通道→临时分配子智能体→子智能体定义→后台命令→团队任务）,桶内保持最近活动序——
 *  分组断行连续,不因域交错拆成多段。运行实例与目录定义分列两组(运行=子智能体,定义=子智能体定义,显式 head 拆组) */
export function atEntitiesOf(
  sessionPicks: readonly SessionPickItem[] | null,
  bgTasks: readonly BgTaskRow[] | null | undefined,
  board: TaskBoardState | null | undefined,
  subagentRuns: readonly SubagentRun[] = subagentRunsOf(bgTasks),
  catalogAgentRows: readonly { ref: EntityRef; label: string; sub?: string }[] = [],
): { ref: EntityRef; label: string; sub?: string; head?: string }[] {
  const rows: { ref: EntityRef; label: string; sub?: string; head?: string }[][] = [[], [], [], [], [], [], [], []];
  const bucketOf = (k: EntityRef['kind']): number =>
    k === 'session' ? 0 : k === 'remote' ? 1 : k === 'sunx' || k === 'group' ? 2 : k === 'channel' ? 3 : 0;
  for (const it of sessionPicks ?? []) {
    rows[bucketOf(it.ref.kind)].push({ ref: it.ref, label: it.ref.label, ...(it.source !== '' ? { sub: it.source } : {}) });
  }
  for (const r of subagentRuns) {
    rows[4].push({
      ref: { kind: 'subagent', id: r.key, label: r.label, ...(r.externalAgent !== undefined && r.externalAgent !== '' ? { externalAgent: r.externalAgent } : {}) },
      label: r.label,
      sub: subagentStatusLabel(r.status),
    });
  }
  for (const d of catalogAgentRows) {
    rows[5].push({ ...d, head: msg('sidebar.subagent.definitions') });
  }
  for (const r of bgTasks ?? []) {
    if (r.kind === 'subagent') continue;
    rows[6].push({ ref: { kind: 'bg', id: r.id, label: r.title ?? r.label }, label: r.title ?? r.label });
  }
  for (const t of Object.values(board?.tasks ?? {})) {
    rows[7].push({ ref: { kind: 'board', id: t.id, label: t.title }, label: t.title });
  }
  return rows.flat();
}
