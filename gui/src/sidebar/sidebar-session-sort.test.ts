import { describe, expect, it } from 'vitest';
import { firstActiveMs, sortSidebarSessions } from './sidebar-session-sort';

/**
 * 普通项目会话排序（2026-12-23 用户裁定）：
 * 最新活跃在一天内的会话按首次活跃时间的位置展示，不随最新活动时间变化顺序。
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-23T12:00:00.000Z');

function row(id: string, createdIso: string, updatedAt: number) {
  return { id, createdAt: createdIso, updatedAt };
}

describe('sortSidebarSessions（项目会话：24h 活跃按首次活跃定位）', () => {
  it('24h 内活跃会话按首次活跃(createdAt)倒序：刚活跃的旧会话不跳到顶部', () => {
    const olderFirst = row('a', new Date(NOW - 2 * DAY).toISOString(), NOW - 5 * 60 * 1000); // 2天前首活，刚更新
    const newerFirst = row('b', new Date(NOW - 10 * 60 * 1000).toISOString(), NOW - HOUR); // 10分钟前首活
    const between = row('c', new Date(NOW - DAY).toISOString(), NOW - DAY + HOUR);
    const out = sortSidebarSessions([between, olderFirst, newerFirst], NOW);
    expect(out.map((r) => r.id)).toEqual(['b', 'c', 'a']); // 首次活跃新→旧，与 updatedAt 排序无关
  });

  it('24h 活跃头块在前；更早会话仍按最新活跃倒序', () => {
    const oldA = row('old-a', new Date(NOW - 4 * DAY).toISOString(), NOW - 3 * DAY);
    const oldB = row('old-b', new Date(NOW - 5 * DAY).toISOString(), NOW - 2 * DAY);
    const recent = row('recent', new Date(NOW - 3 * DAY).toISOString(), NOW - 10 * 60 * 1000); // 旧会话刚活跃
    const out = sortSidebarSessions([oldA, oldB, recent], NOW);
    expect(out.map((r) => r.id)).toEqual(['recent', 'old-b', 'old-a']);
  });

  it('缺 createdAt 的旧档回落 updatedAt；同首次活跃按 id 定序', () => {
    expect(firstActiveMs({ updatedAt: 123 })).toBe(123);
    expect(firstActiveMs({ createdAt: 'bad', updatedAt: 123 })).toBe(123);
    const a = { id: 'b', createdAt: new Date(NOW - HOUR).toISOString(), updatedAt: NOW };
    const b = { id: 'a', createdAt: new Date(NOW - HOUR).toISOString(), updatedAt: NOW - 1 };
    expect(sortSidebarSessions([a, b], NOW).map((r) => r.id)).toEqual(['a', 'b']);
  });
});
