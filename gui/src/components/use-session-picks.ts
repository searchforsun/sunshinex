import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { pathBasename } from '../ui-util';
import { isRemoteRoot } from '../root-scheme';
import type { SessionRow, SunxGroupRow, WorkspaceRow } from '../connection-types';
import type { BgTaskRow, TaskBoardState } from '../projection';
import { registerSessionMetaHint, type EntityRef } from './entity-ref';

/**
 * 左侧菜单同源会话候选聚合 hook（2026-12-09 实体引用共享面）：项目/最近/SUNX/群聊/通道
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
        .filter((w) => w.hidden !== true && w.sessionCount > 0 && w.root !== undefined && w.root !== '' && pathBasename(w.root) !== 'sunshinex-default')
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
          const label = r.title ?? r.firstUser ?? t('New session', '新会话');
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
        const label = r.title ?? r.firstUser ?? t('New session', '新会话');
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
          source: t('Recents', '最近会话'),
          updatedAt: r.updatedAt,
        });
      }
      for (const r of sunxRes) {
        if (r.archived === true) continue;
        const label = r.title ?? r.firstUser ?? t('New session', '新会话');
        const gName = r.groupId !== undefined ? groupNameById.get(r.groupId) : undefined;
        push({
          ref: {
            kind: 'sunx',
            id: r.id,
            label,
            ...(r.file !== undefined && r.file !== '' ? { file: r.file } : {}),
            ...(r.root !== undefined ? { root: r.root } : {}),
          },
          source: gName !== undefined && gName !== '' ? `SUNX · ${gName}` : 'SUNX',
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
          source: t('SUNX group', 'SUNX 群聊'),
          updatedAt: g.lastMessageAt ?? g.updatedAt ?? g.createdAt ?? 0,
        });
      }
      for (const r of chanRes) {
        if (r.archived === true) continue;
        const label = r.title ?? r.firstUser ?? t('New session', '新会话');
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
          source: cfg?.name ?? r.channel ?? t('Channel', '通道'),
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

/** @ 面板实体候选桶排单点（Chat 与辅助对话草稿同源,G1 收敛——此前 19 行六桶装配两处逐字双写）:
 *  按组序桶排（项目→远程项目→SUNX[含群聊]→通道→后台命令→团队任务）,桶内保持最近活动序——
 *  分组断行连续,不因域交错拆成多段。子智能体不入桶（$ 承载） */
export function atEntitiesOf(
  sessionPicks: readonly SessionPickItem[] | null,
  bgTasks: readonly BgTaskRow[] | null | undefined,
  board: TaskBoardState | null | undefined,
): { ref: EntityRef; label: string; sub?: string }[] {
  const rows: { ref: EntityRef; label: string; sub?: string }[][] = [[], [], [], [], [], []];
  const bucketOf = (k: EntityRef['kind']): number =>
    k === 'session' ? 0 : k === 'remote' ? 1 : k === 'sunx' || k === 'group' ? 2 : k === 'channel' ? 3 : k === 'bg' ? 4 : 5;
  for (const it of sessionPicks ?? []) {
    rows[bucketOf(it.ref.kind)].push({ ref: it.ref, label: it.ref.label, ...(it.source !== '' ? { sub: it.source } : {}) });
  }
  for (const r of bgTasks ?? []) {
    if (r.kind === 'subagent') continue;
    rows[4].push({ ref: { kind: 'bg', id: r.id, label: r.title ?? r.label }, label: r.title ?? r.label });
  }
  for (const t of Object.values(board?.tasks ?? {})) {
    rows[5].push({ ref: { kind: 'board', id: t.id, label: t.title }, label: t.title });
  }
  return rows.flat();
}
