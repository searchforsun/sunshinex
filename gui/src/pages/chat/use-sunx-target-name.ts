import { useEffect, useState } from 'react';
import type { Connection } from '../../connection';

/** 跨 Sunx 投递行目标名解析：以工具入参 to 的 ID 为准，由程序按 ID 查会话/群清单补名称，
 *  不解析工具回执文本。缓存按 Connection 实例隔离（WeakMap 跨测试零串态），多行共享一次拉取。 */
interface SunxTargetNameCache {
  names: ReadonlyMap<string, string>;
  loaded: boolean;
  loadedAt: number;
  inflight: Promise<void> | null;
  listeners: Set<() => void>;
}

const cacheByConn = new WeakMap<Connection, SunxTargetNameCache>();

function cacheOf(conn: Connection): SunxTargetNameCache {
  let cache = cacheByConn.get(conn);
  if (cache === undefined) {
    cache = { names: new Map(), loaded: false, loadedAt: 0, inflight: null, listeners: new Set() };
    cacheByConn.set(conn, cache);
  }
  return cache;
}

function refreshNames(conn: Connection, cache: SunxTargetNameCache): Promise<void> {
  if (cache.inflight !== null) return cache.inflight;
  const load = async <T>(fn: (() => Promise<T[]>) | undefined): Promise<T[]> => {
    if (fn === undefined) return [];
    try {
      return await fn();
    } catch {
      return [];
    }
  };
  const p = (async () => {
    try {
      const [sessions, groups] = await Promise.all([
        load(typeof conn.sunxSessions === 'function' ? () => conn.sunxSessions() : undefined),
        load(typeof conn.sunxGroups === 'function' ? () => conn.sunxGroups() : undefined),
      ]);
      const next = new Map<string, string>();
      for (const g of groups) {
        const name = g.name.trim();
        if (name !== '') next.set(g.id, name);
      }
      for (const s of sessions) {
        const name = (s.title ?? '').trim();
        if (name === '') continue;
        next.set(s.id, name);
        if (s.liveSessionId !== undefined && s.liveSessionId !== '') next.set(s.liveSessionId, name);
      }
      cache.names = next;
      cache.loaded = true;
      cache.loadedAt = Date.now();
      for (const fn of cache.listeners) fn();
    } finally {
      cache.inflight = null;
    }
  })();
  cache.inflight = p;
  return p;
}

/** 目标 ID → 显示名（会话标题 / 群名）；未加载或查不到=undefined（调用方回落 ID）。 */
export function useSunxTargetName(conn: Connection, id: string): string | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    if (id === '') return;
    const cache = cacheOf(conn);
    const listener = (): void => bump((v) => v + 1);
    cache.listeners.add(listener);
    if (!cache.loaded || Date.now() - cache.loadedAt > 30_000) void refreshNames(conn, cache);
    return () => { cache.listeners.delete(listener); };
  }, [conn, id]);
  return id === '' ? undefined : cacheOf(conn).names.get(id);
}
