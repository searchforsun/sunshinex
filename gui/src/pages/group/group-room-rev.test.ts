// 4B-3 群详情 rev 判等轮测试（use-group-room 成员状态刷新 effect）：daemon 详情响应带单调
// `rev`——轮询先比 rev,相等 ⇒ 零 setState 零 JSON.stringify（旧签名轮每拍全量 stringify 整 detail
// 是群聊页 1.5s 恒定开销病根）;document.hidden 暂停 interval,visibilitychange 回可见立即拉一次并恢复。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useGroupRoom, resetGroupChatCachesForTests } from './use-group-room';
import type { Connection } from '../../connection';
import type { SunxGroupDetail } from '../../connection-types';

/** 构造 detail（每次调用产全新对象——引用判等无法假过,rev 判等是真判据） */
function detailOf(rev: number, name = '研发群'): SunxGroupDetail {
  return {
    rev,
    group: { id: 'grp_x', name, createdAt: 1000 },
    members: [
      { id: 'jid_a', name: 'A', live: true, running: false, awaiting: false, updatedAt: 1, root: 'D:/w' },
      { id: 'jid_b', name: 'B', live: false, running: false, awaiting: false, updatedAt: 2, root: 'D:/w' },
    ],
    owner: { id: 'grp_x', name: '群主', kind: 'group' },
  };
}

function makeMessagesConn(detail: () => SunxGroupDetail): Connection {
  return {
    sunxGroupDetail: vi.fn(async () => detail()),
    sunxGroupMessages: vi.fn(async () => ({ group: { id: 'grp_x', name: '研发群' }, messages: [], cursor: 0, hasMore: false })),
  } as unknown as Connection;
}

/** hook 装配面（refs 必须跨渲染稳定——真实页面是 useRef;每渲染新建对象会让 mount effect
 *  [scrollRef,nodeBySeq] deps 永变 → loadInitial 无限重跑 → setState 死循环）。每用例构造一次。 */
function hookOpts(conn: Connection) {
  return {
    conn,
    groupId: 'grp_x',
    searchOpen: false,
    scrollRef: { current: null } as React.MutableRefObject<HTMLDivElement | null>,
    nodeBySeq: { current: new Map<number, HTMLDivElement>() } as React.MutableRefObject<Map<number, HTMLDivElement>>,
  };
}

/** document.hidden 可控覆写（jsdom 默认 visible;逐案覆写,afterEach 还原原描述符） */
let hiddenState = false;
let savedHidden: PropertyDescriptor | undefined;
function setHidden(v: boolean): void {
  hiddenState = v;
}
Object.defineProperty(document, 'hidden', {
  configurable: true,
  get: () => hiddenState,
});

async function flushMount(): Promise<void> {
  // 装载 effect loadInitial（Promise.all 两 GET）微任务落定
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** 微任务落定 + 计时推进一拍轮询 */
async function tickPoll(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('use-group-room 详情 rev 判等轮(4B-3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hiddenState = false;
    savedHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    resetGroupChatCachesForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetGroupChatCachesForTests();
    // 还原 document.hidden 覆写
    if (savedHidden !== undefined) Object.defineProperty(document, 'hidden', savedHidden);
    else delete (document as { hidden?: boolean }).hidden;
  });

  it('rev 相同 ⇒ 轮询 N 拍零 setState（detail 引用恒定）零 JSON.stringify', async () => {
    const conn = makeMessagesConn(() => detailOf(1));
    const opts = hookOpts(conn); // 装配面每用例一次（refs 跨渲染稳定）
    const { result } = renderHook(() => useGroupRoom(opts));
    await flushMount();
    const loaded = result.current.detail;
    expect(loaded).not.toBeNull();
    const detailMock = vi.mocked(conn.sunxGroupDetail);
    const callsBefore = detailMock.mock.calls.length;
    const stringifySpy = vi.spyOn(JSON, 'stringify');
    const stringifyBefore = stringifySpy.mock.calls.length;
    await tickPoll(1500 * 4); // 4 拍轮询（rev 恒 1）
    expect(detailMock.mock.calls.length).toBeGreaterThan(callsBefore + 1); // 轮询确实在跑
    expect(result.current.detail).toBe(loaded); // rev 相同 ⇒ 不 setState（detail 引用不变）
    expect(stringifySpy.mock.calls.length).toBe(stringifyBefore); // rev 判等路径零 JSON.stringify
  });

  it('rev 变化 ⇒ 立即刷新（detail 换新引用）', async () => {
    let rev = 1;
    const conn = makeMessagesConn(() => detailOf(++rev));
    const opts = hookOpts(conn);
    const { result } = renderHook(() => useGroupRoom(opts));
    await flushMount();
    const loaded = result.current.detail;
    await tickPoll(1500);
    expect(result.current.detail).not.toBe(loaded); // rev 已变 ⇒ 换新 detail
    expect(result.current.detail?.members[0]?.name).toBe('A');
  });

  it('载荷漂移但 rev 未变 ⇒ 仍不 setState（rev 是唯一判据,不做字段级/字符串级 diff）', async () => {
    const conn = makeMessagesConn(() => detailOf(1, `研发群-${Math.random()}`));
    const opts = hookOpts(conn);
    const { result } = renderHook(() => useGroupRoom(opts));
    await flushMount();
    const loaded = result.current.detail;
    await tickPoll(1500 * 3);
    expect(result.current.detail).toBe(loaded); // rev 相同即短路
  });

  it('document.hidden ⇒ interval 暂停（零拉取）;visibilitychange 回可见 ⇒ 立即拉一次并恢复轮询', async () => {
    const conn = makeMessagesConn(() => detailOf(1));
    const opts = hookOpts(conn);
    const { result } = renderHook(() => useGroupRoom(opts));
    await flushMount();
    const detailMock = vi.mocked(conn.sunxGroupDetail);
    const callsAtLoad = detailMock.mock.calls.length;
    // 隐藏：连拍多轮轮询间隔——零拉取
    setHidden(true);
    await tickPoll(1500 * 4);
    expect(detailMock.mock.calls.length).toBe(callsAtLoad); // 隐藏期零拉取（暂停）
    // 回可见：立即一次（不等下一拍）
    setHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(detailMock.mock.calls.length).toBe(callsAtLoad + 1); // 回可见立即拉一次
    // 恢复轮询：下一拍照常
    await tickPoll(1500);
    expect(detailMock.mock.calls.length).toBe(callsAtLoad + 2); // 回可见后轮询恢复
    expect(result.current.detail).not.toBeNull();
  });
});
