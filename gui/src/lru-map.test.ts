import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { LruMap } from './lru-map';
import { IMAGES_CACHE_MAX_BYTES, IMAGES_CACHE_MAX_ENTRIES, imagesCacheProbe, useResolvedImages } from './images-cache';
import type { Connection } from './connection';

/**
 * 4C-1 有界内存治理:LruMap 结构不变量(淘汰序/热键保活/onEvict 口径/透传面)+
 * images-cache 双帽探针(条数 80 / 字节 24MB,插入面淘汰最旧)。
 */

describe('LruMap 基本面', () => {
  it('set/get/size/has 透传:命中取值,缺失 undefined', () => {
    const m = new LruMap<string, number>(3);
    expect(m.size).toBe(0);
    m.set('a', 1);
    m.set('b', 2);
    expect(m.size).toBe(2);
    expect(m.get('a')).toBe(1);
    expect(m.get('zz')).toBeUndefined();
    expect(m.has('b')).toBe(true);
    expect(m.has('zz')).toBe(false);
  });

  it('cap < 1 拒绝(契约:容量恒 ≥1)', () => {
    expect(() => new LruMap<string, number>(0)).toThrow(RangeError);
  });

  it('set 既有键:值更新+移尾,size 不涨,不触发 onEvict', () => {
    const onEvict = vi.fn();
    const m = new LruMap<string, number>(2, onEvict);
    m.set('a', 1);
    m.set('b', 2);
    m.set('a', 10); // 更新 a:移尾
    expect(m.size).toBe(2);
    expect(m.get('a')).toBe(10);
    m.set('c', 3); // 满员淘汰最旧=b(a 已移尾)
    expect(onEvict).toHaveBeenCalledTimes(1);
    expect(onEvict).toHaveBeenCalledWith('b', 2);
    expect(m.has('a')).toBe(true);
    expect(m.has('b')).toBe(false);
  });
});

describe('LruMap 淘汰序与热键保活', () => {
  it('get 命中移尾(promote):超帽淘汰首项而非热键', () => {
    const m = new LruMap<string, number>(3);
    m.set('a', 1);
    m.set('b', 2);
    m.set('c', 3);
    m.get('a'); // a 升为最新
    m.set('d', 4); // 淘汰 b
    expect(m.has('a')).toBe(true);
    expect(m.has('b')).toBe(false);
    expect(m.has('c')).toBe(true);
    expect(m.has('d')).toBe(true);
    expect(m.firstKey()).toBe('c'); // 首项=c(a 已移尾)
  });

  it('连续超帽:按插入序从首项逐个淘汰(淘汰序=最旧优先)', () => {
    const evicted: Array<[string, number]> = [];
    const m = new LruMap<string, number>(2, (k, v) => evicted.push([k, v]));
    m.set('a', 1);
    m.set('b', 2);
    m.set('c', 3);
    m.set('d', 4);
    expect(evicted).toEqual([['a', 1], ['b', 2]]);
    expect([...m.keys()]).toEqual(['c', 'd']);
    expect(m.size).toBe(2);
  });

  it('热键保活:反复命中的键不被淘汰', () => {
    const m = new LruMap<string, number>(3);
    m.set('hot', 0);
    m.set('a', 1);
    m.set('b', 2);
    for (let i = 0; i < 10; i += 1) m.get('hot'); // 热键反复命中
    m.set('c', 3);
    m.set('d', 4);
    expect(m.has('hot')).toBe(true);
    expect(m.has('a')).toBe(false);
    expect(m.has('b')).toBe(false);
  });
});

describe('LruMap onEvict 与清出面', () => {
  it('onEvict 收 (k,v);显式 delete 不算淘汰不触发;缺键 delete 不触发', () => {
    const onEvict = vi.fn();
    const m = new LruMap<string, number>(1, onEvict);
    m.set('a', 1);
    m.set('b', 2); // 触发淘汰 a
    expect(onEvict).toHaveBeenCalledTimes(1);
    expect(onEvict).toHaveBeenCalledWith('a', 1);
    m.delete('missing'); // 缺键:无回调
    expect(onEvict).toHaveBeenCalledTimes(1);
    m.delete('b'); // 显式删除:无回调
    expect(onEvict).toHaveBeenCalledTimes(1);
    expect(m.delete('b')).toBe(false);
  });

  it('clear 清空且不触发 onEvict;delete 返回值透传', () => {
    const onEvict = vi.fn();
    const m = new LruMap<string, number>(3, onEvict);
    m.set('a', 1);
    expect(m.delete('a')).toBe(true);
    m.set('b', 2);
    m.clear();
    expect(m.size).toBe(0);
    expect(m.firstKey()).toBeUndefined();
    expect(onEvict).not.toHaveBeenCalled();
  });

  it('entries 透传插入序(LRU 序:首=最旧)', () => {
    const m = new LruMap<string, number>(3);
    m.set('a', 1);
    m.set('b', 2);
    m.get('a');
    m.set('c', 3);
    expect([...m.entries()]).toEqual([['b', 2], ['a', 1], ['c', 3]]);
  });
});

/**
 * images-cache 双帽探针(4C-1):memo=模块级缓存,条数 ≤80 且估算字节(dataURL 字符串长度)
 * ≤24MB,插入面超任一帽循环淘汰最旧。探针经 useResolvedImages 真实消费面驱动(conn.appFile
 * 应答 dataURL),结构断言:条数帽、字节帽、淘汰序(最旧先出)。
 */
describe('images-cache 双帽(4C-1)', () => {
  interface AppFileRsp { type?: string; mime?: string; data?: string }
  function stubConn(data: string): Connection {
    return { appFile: (): Promise<AppFileRsp> => Promise.resolve({ type: 'image', mime: 'image/png', data }) } as unknown as Connection;
  }
  // 微任务冲刷:memo.set/setTick 在 promise then 中,act 内一拍 timer 后落定
  const flush = async (): Promise<void> => {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  };

  it('字节帽:两条 ~13MB dataURL 总量超 24MB → 淘汰最旧,剩 1 条且字节 ≤ 帽', async () => {
    const big = 'A'.repeat(13 * 1024 * 1024);
    const { rerender } = renderHook(({ srcs }) => useResolvedImages(stubConn(big), '/r', srcs), { initialProps: { srcs: ['docs/first.png'] } });
    await flush();
    rerender({ srcs: ['docs/second.png'] });
    await flush();
    const probe = imagesCacheProbe();
    expect(probe.bytes).toBeLessThanOrEqual(IMAGES_CACHE_MAX_BYTES);
    expect(probe.has('/r\ndocs/first.png')).toBe(false); // 最旧先淘汰
    expect(probe.has('/r\ndocs/second.png')).toBe(true);
    expect(probe.entries).toBe(1);
  });

  it('条数帽:81 条小图 → 收敛到 80,首条淘汰、末条在场', async () => {
    const small = 'B'.repeat(64);
    const { rerender } = renderHook(({ srcs }) => useResolvedImages(stubConn(small), '/r2', srcs), { initialProps: { srcs: Array.from({ length: 40 }, (_, i) => `docs/p${i}.png`) } });
    await flush();
    rerender({ srcs: Array.from({ length: 41 }, (_, i) => `docs/q${i}.png`) });
    await flush();
    const probe = imagesCacheProbe();
    expect(probe.entries).toBeLessThanOrEqual(IMAGES_CACHE_MAX_ENTRIES);
    expect(probe.entries).toBe(IMAGES_CACHE_MAX_ENTRIES); // 前测余量已被挤净:恰好=帽
    expect(probe.has('/r2\ndocs/p0.png')).toBe(false); // 最旧(跨批)淘汰
    expect(probe.has('/r2\ndocs/q40.png')).toBe(true);
    expect(probe.bytes).toBeLessThanOrEqual(IMAGES_CACHE_MAX_BYTES);
  });

  it('双帽同时成立:常规小图解析结果原样返回(零回归面)', async () => {
    const small = 'C'.repeat(32);
    const { result } = renderHook(() => useResolvedImages(stubConn(small), '/r3', ['docs/ok.png']));
    await flush();
    expect(result.current).toEqual([`data:image/png;base64,${small}`]);
    const probe = imagesCacheProbe();
    expect(probe.entries).toBeLessThanOrEqual(IMAGES_CACHE_MAX_ENTRIES);
    expect(probe.bytes).toBeLessThanOrEqual(IMAGES_CACHE_MAX_BYTES);
  });

  it('Fix Round 1 回归:淘汰后可重解吸——in-flight settle 即释,miss 重拉重新落定(不再恒 \'\' 破图)', async () => {
    let smallCalls = 0;
    let bigCalls = 0;
    const countingConn = (counter: () => void, data: string): Connection =>
      ({ appFile: (): Promise<AppFileRsp> => { counter(); return Promise.resolve({ type: 'image', mime: 'image/png', data }); } } as unknown as Connection);
    const small = 'D'.repeat(64);
    const { result, rerender } = renderHook(({ srcs }) => useResolvedImages(countingConn(() => { smallCalls += 1; }, small), '/r4', srcs), { initialProps: { srcs: ['docs/one.png'] } });
    await flush();
    expect(result.current).toEqual([`data:image/png;base64,${small}`]); // 首解吸落定
    expect(smallCalls).toBe(1);
    // 双帽淘汰:一条超字节帽巨图入场(>24MB)→ 循环淘汰至空,one.png 出表
    const huge = 'A'.repeat(25 * 1024 * 1024);
    renderHook(() => useResolvedImages(countingConn(() => { bigCalls += 1; }, huge), '/r4', ['docs/big.png']));
    await flush();
    expect(bigCalls).toBe(1);
    expect(imagesCacheProbe().has('/r4\ndocs/one.png')).toBe(false);
    // 重渲同键:memo miss 且 in-flight 幽灵已释 → 重拉(修复前:inflight 永占 → 恒 '' → 消费面裸路径破图)
    rerender({ srcs: ['docs/one.png'] });
    await flush();
    expect(smallCalls).toBe(2);
    expect(result.current).toEqual([`data:image/png;base64,${small}`]); // 重新落定,不再 ''
    expect(imagesCacheProbe().bytes).toBeLessThanOrEqual(IMAGES_CACHE_MAX_BYTES);
  });
});
