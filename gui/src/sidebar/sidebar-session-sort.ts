import type { SessionRow } from '../connection';

/** 一天窗口：最新活跃落在此窗口内的会话进入「最近活跃」头块 */
const RECENT_ACTIVE_MS = 24 * 60 * 60 * 1000;

type SortableSession = Pick<SessionRow, 'id' | 'updatedAt' | 'createdAt'>;

/** 首次活跃时刻：优先建档 createdAt（journal header，首次活跃/建档即铸），
 *  旧档缺场/坏值回落 updatedAt（无更早信息可用） */
export function firstActiveMs(sr: Pick<SessionRow, 'updatedAt' | 'createdAt'>): number {
  if (sr.createdAt !== undefined && sr.createdAt !== '') {
    const t = Date.parse(sr.createdAt);
    if (Number.isFinite(t) && t > 0) return t;
  }
  return sr.updatedAt;
}

/**
 * 普通项目会话排序（2026-12-23 用户裁定）：
 * - 最新活跃在一天内的会话组成头块（默认可见区），块内按**首次活跃时间**倒序，不随最新活动时间跳序；
 * - 更早会话排在其后，维持按最新活跃倒序（历史档浏览序）。
 * 输入通常已按 updatedAt 倒序；排序本身不依赖输入序（同首次活跃按 id 定序）。
 */
export function sortSidebarSessions<T extends SortableSession>(rows: readonly T[], now: number = Date.now()): T[] {
  const cutoff = now - RECENT_ACTIVE_MS;
  return rows.slice().sort((a, b) => {
    const aRecent = a.updatedAt >= cutoff;
    const bRecent = b.updatedAt >= cutoff;
    if (aRecent !== bRecent) return aRecent ? -1 : 1;
    if (aRecent) {
      const diff = firstActiveMs(b) - firstActiveMs(a);
      if (diff !== 0) return diff;
      return a.id.localeCompare(b.id);
    }
    return b.updatedAt - a.updatedAt;
  });
}
