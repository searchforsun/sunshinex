import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { WEB_TAB_POOL_MAX, WebTabPool, planGuestEviction, poolKey, type WebPoolItem } from './tabs/WebTabPool';
import type { Connection } from './connection';

/**
 * 4C-1 WebTabPool LRU 治理结构不变量:
 * ① 挂载 guest 数 ≤ WEB_TAB_POOL_MAX=6,超帽按 lastTouch 旧→新驱逐(只卸 guest 实例,
 *    池项占位与页签元数据不动);
 * ② 豁免:活跃座位可见/活动 web 页签(activeKey/visibleKey)永不驱逐;会话在 runningSeats
 *    (runningIds)或有 60s 内 CDP/agent 驱动信号的 guest 永不驱逐;
 * ③ 全部超帽项受保护 → 临时超帽,下一次激活/关闭事件再回收;
 * ④ 被驱逐页签再次激活 → 经既有池挂载路径重挂并回航原 URL(页签列表不变)。
 * jsdom `<webview>` 即原生未知元素(免桩;方法面缺失由 WebTab try/catch 容忍)。
 */

let clock = 1_000_000;

function stubConn(): Connection {
  return { fetchWebMeta: () => Promise.resolve({ title: '', icon: '' }) } as unknown as Connection;
}

function mkItems(n: number, from = 1): WebPoolItem[] {
  return Array.from({ length: n }, (_, i) => ({ seat: 's1', uid: `w${from + i}`, params: { url: `https://ex.com/p${from + i}` } }));
}

/** 组件测试统一经 poolKey 组键(visibleKey/activeKey 语义=poolKey=seat|uid) */
const key = (uid: string): string => poolKey('s1', uid);

interface PoolOpts {
  items: WebPoolItem[];
  visible: string | null;
  active?: string | null;
  running?: readonly string[];
  /** 缺省 no-op;驱动信号记账测试注入 spy */
  onActivate?: (seat: string, uid: string) => void;
}

function poolJsx(opts: PoolOpts): JSX.Element {
  return (
    <WebTabPool
      conn={stubConn()}
      items={opts.items}
      visibleKey={opts.visible}
      activeKey={opts.active === undefined ? opts.visible : opts.active}
      runningSeats={new Set(opts.running ?? [])}
      anchorRef={{ current: null }}
      root="/r"
      draftSeat="s1"
      onMeta={() => {}}
      onClose={() => {}}
      onActivate={opts.onActivate ?? (() => {})}
    />
  );
}

function renderPool(opts: PoolOpts) {
  return render(poolJsx(opts));
}

type Rerender = ReturnType<typeof renderPool>['rerender'];
function rerenderPool(rerender: Rerender, opts: PoolOpts): void {
  rerender(poolJsx(opts));
}

function guest(container: HTMLElement, uid: string): Element | null {
  return container.querySelector(`[data-uid="${uid}"] webview`);
}
function items(container: HTMLElement): Element[] {
  return [...container.querySelectorAll('.sx-webpool-item')];
}
function mountedUids(container: HTMLElement): string[] {
  return items(container).filter((el) => el.querySelector('webview') !== null).map((el) => (el as HTMLElement).dataset.uid ?? '');
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** 阶段一:6 页签(恰满帽)依次访问,记 distinct lastTouch;base 可携 onActivate 等覆盖面 */
function visitSix(rerender: Rerender, base: Partial<PoolOpts> = {}): void {
  for (let k = 1; k <= 6; k += 1) {
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(6), visible: key(`w${k}`), ...base });
  }
}

describe('WebTabPool LRU 治理(4C-1)', () => {
  it(`超帽驱逐:第 7 个页签入场 → 淘汰 lastTouch 最旧者(w1),只卸 guest,池项与元数据原样`, () => {
    clock = 1_000_000;
    const { container, rerender } = renderPool({ items: mkItems(6), visible: key('w1') });
    visitSix(rerender);
    expect(container.querySelectorAll('webview')).toHaveLength(6);
    const w3NodeBefore = guest(container, 'w3');
    expect(w3NodeBefore).not.toBeNull();
    // 第 7 页签入场(clock 已随 visitSix 走到 t6 之后)
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(7), visible: key('w6') });
    // 淘汰序:w1(t1 最旧)出;可见 w6、新入 w7(lastTouch=first-seen 最新)在
    expect(container.querySelectorAll('webview')).toHaveLength(WEB_TAB_POOL_MAX);
    expect(mountedUids(container)).toEqual(['w2', 'w3', 'w4', 'w5', 'w6', 'w7']);
    expect(guest(container, 'w1')).toBeNull();
    // 池项占位与身份不变(元数据面归宿主 tabStates,池只卸 guest)
    expect(items(container)).toHaveLength(7);
    expect(items(container).map((el) => (el as HTMLElement).dataset.uid)).toEqual(['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7']);
    // 留守页签零扰动:webview 节点身份不变(不重挂)
    expect(guest(container, 'w3')).toBe(w3NodeBefore);
  });

  it('热键保活:可见页签即使最旧也不驱逐;超帽 2 → 淘汰次旧两名', () => {
    clock = 2_000_000;
    const { container, rerender } = renderPool({ items: mkItems(6), visible: key('w1') });
    visitSix(rerender);
    clock += 1_000;
    // w1..w8 超 2,但可见恰是最旧 w1:豁免后淘汰 w2、w3
    rerenderPool(rerender, { items: mkItems(8), visible: key('w1') });
    expect(container.querySelectorAll('webview')).toHaveLength(WEB_TAB_POOL_MAX);
    expect(guest(container, 'w1')).not.toBeNull();
    expect(guest(container, 'w2')).toBeNull();
    expect(guest(container, 'w3')).toBeNull();
    expect(guest(container, 'w4')).not.toBeNull();
    expect(guest(container, 'w8')).not.toBeNull();
  });

  it('runningSeats 豁免 → 临时超帽;保护解除后下一次激活事件回收至帽', () => {
    clock = 3_000_000;
    const { container, rerender } = renderPool({ items: mkItems(6), visible: key('w1') });
    visitSix(rerender);
    clock += 1_000;
    // 所在会话 running(runningIds)→ 全员受保护:8 个 guest 临时在场
    rerenderPool(rerender, { items: mkItems(8), visible: key('w6'), running: ['s1'] });
    expect(container.querySelectorAll('webview')).toHaveLength(8);
    // 保护解除+激活事件(visible 换签)→ 回收:淘汰最旧两名,可见 w5 保留
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(8), visible: key('w5'), running: [] });
    expect(container.querySelectorAll('webview')).toHaveLength(WEB_TAB_POOL_MAX);
    expect(guest(container, 'w1')).toBeNull();
    expect(guest(container, 'w2')).toBeNull();
    expect(guest(container, 'w5')).not.toBeNull();
    expect(guest(container, 'w6')).not.toBeNull();
  });

  it('activeKey 豁免:侧栏隐藏(visible=null)时活跃座位的活动 web 页签仍不驱逐', () => {
    clock = 4_000_000;
    const { container, rerender } = renderPool({ items: mkItems(6), visible: key('w1') });
    visitSix(rerender);
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(8), visible: key('w6'), running: ['s1'] });
    expect(container.querySelectorAll('webview')).toHaveLength(8);
    // 回收事件,但页面在设置页(visible=null)而活动页签=activeKey w6:豁免 w6
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(8), visible: null, active: key('w6'), running: [] });
    expect(container.querySelectorAll('webview')).toHaveLength(WEB_TAB_POOL_MAX);
    expect(guest(container, 'w6')).not.toBeNull();
    expect(guest(container, 'w1')).toBeNull();
    expect(guest(container, 'w2')).toBeNull();
  });

  it('驱逐后再切回:guest 重挂并回航原 URL(src=params.url),页签列表不变', () => {
    clock = 5_000_000;
    const { container, rerender } = renderPool({ items: mkItems(6), visible: key('w1') });
    visitSix(rerender);
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(7), visible: key('w6') });
    expect(guest(container, 'w1')).toBeNull();
    // 用户切回 w1:重挂+导航回原 URL
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(7), visible: key('w1') });
    const wv = guest(container, 'w1');
    expect(wv).not.toBeNull();
    expect(wv?.getAttribute('src')).toBe('https://ex.com/p1');
    expect(items(container).map((el) => (el as HTMLElement).dataset.uid)).toEqual(['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7']);
    // 重挂后池仍守帽:溢出 1 让位(此刻最旧且非可见=w2)
    expect(container.querySelectorAll('webview')).toHaveLength(WEB_TAB_POOL_MAX);
    expect(guest(container, 'w2')).toBeNull();
    expect(guest(container, 'w7')).not.toBeNull();
  });

  it('关闭页签(items 收缩):无新驱逐,guest 数随 items 收敛', () => {
    clock = 6_000_000;
    const { container, rerender } = renderPool({ items: mkItems(6), visible: key('w1') });
    visitSix(rerender);
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(7), visible: key('w6') }); // w1 被驱逐
    clock += 1_000;
    rerenderPool(rerender, { items: mkItems(6, 2), visible: key('w6') }); // 关 w1
    expect(container.querySelectorAll('webview')).toHaveLength(6);
    expect(items(container)).toHaveLength(6);
    expect(guest(container, 'w2')).not.toBeNull();
  });

  it('Fix Round 1:onActivate 驱动信号经池记账 → CDP 租约窗内 guest 免驱逐(壳桥 builtin:activate-webcontents 全链)', () => {
    clock = 7_000_000;
    // 壳桥桩:WebTab 挂载即订阅 onActivateWebContents;收集全部回调,按 webContentsId 寻址
    const cbs: Array<(id: number) => void> = [];
    (window as unknown as { sunshinexWindow?: unknown }).sunshinexWindow = {
      onActivateWebContents: (cb: (id: number) => void): (() => void) => {
        cbs.push(cb);
        return () => {
          const i = cbs.indexOf(cb);
          if (i >= 0) cbs.splice(i, 1);
        };
      },
    };
    const onActivate = vi.fn();
    try {
      const { container, rerender } = renderPool({ items: mkItems(6), visible: key('w1'), onActivate });
      visitSix(rerender, { onActivate });
      // 仅给 w1 的 webview 桩 getWebContentsId=42,经壳桥广播 id=42:只有 w1 命中 →
      // 池 recordDriverTouch(w1)(lastTouch+driverAt 记账)+ onActivate 上抛
      const w1wv = guest(container, 'w1') as unknown as { getWebContentsId?: () => number };
      expect(w1wv).not.toBeNull();
      w1wv.getWebContentsId = () => 42;
      act(() => {
        for (const cb of [...cbs]) cb(42);
      });
      expect(onActivate).toHaveBeenCalledTimes(1);
      expect(onActivate).toHaveBeenCalledWith('s1', 'w1');
      // 第 7 页签入场:w1(最旧 lastTouch)本应被逐,但 60s 租约窗内驱动信号豁免 → 次旧 w2 出局
      clock += 1_000;
      rerenderPool(rerender, { items: mkItems(7), visible: key('w6'), onActivate });
      expect(container.querySelectorAll('webview')).toHaveLength(WEB_TAB_POOL_MAX);
      expect(guest(container, 'w1')).not.toBeNull();
      expect(guest(container, 'w2')).toBeNull();
      expect(guest(container, 'w7')).not.toBeNull();
    } finally {
      delete (window as unknown as { sunshinexWindow?: unknown }).sunshinexWindow;
    }
  });
});

describe('planGuestEviction 纯面(驱逐序/豁免/临时超帽)', () => {
  function plan(keys: string[], opts: { visible?: string | null; active?: string | null; running?: readonly string[]; driver?: Readonly<Record<string, number>>; now?: number; touch?: Readonly<Record<string, number>> } = {}): string[] {
    const seatsByKey = new Map(keys.map((k) => [k, 's1']));
    const touch = new Map<string, number>(Object.entries(opts.touch ?? Object.fromEntries(keys.map((k, i) => [k, 1_000 + i]))));
    const driver = new Map<string, number>(Object.entries(opts.driver ?? {}));
    return planGuestEviction({
      keys,
      visibleKey: opts.visible ?? null,
      activeKey: opts.active ?? null,
      runningSeats: new Set(opts.running ?? []),
      seatsByKey,
      lastTouch: touch,
      driverAt: driver,
      now: opts.now ?? 100_000,
    });
  }

  it('未超帽:空计划', () => {
    expect(plan(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual([]);
  });

  it('超帽:按 lastTouch 旧→新出,数量=溢出数', () => {
    const kill = plan(['a', 'b', 'c', 'd', 'e', 'f', 'g'], { visible: 'g', touch: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 } });
    expect(kill).toEqual(['a']);
    const kill2 = plan(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], { visible: 'g', touch: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 } });
    expect(kill2).toEqual(['a', 'b']);
  });

  it('CDP/agent 租约豁免:60s 窗内驱动信号保护最旧 guest;过窗(>60s)失效可驱逐', () => {
    const now = 200_000;
    // 30s 前驱动:受保护 → 淘汰次旧
    const fresh = plan(['a', 'b', 'c', 'd', 'e', 'f', 'g'], { visible: 'g', driver: { a: now - 30_000 }, now });
    expect(fresh).toEqual(['b']);
    // 61s 前驱动:租约已过 → a 可驱逐
    const stale = plan(['a', 'b', 'c', 'd', 'e', 'f', 'g'], { visible: 'g', driver: { a: now - 61_000 }, now });
    expect(stale).toEqual(['a']);
  });

  it('runningSeats 豁免:所在会话 running 的 guest 不入候选', () => {
    const kill = plan(['a', 'b', 'c', 'd', 'e', 'f', 'g'], { visible: 'g', running: ['s1'] });
    expect(kill).toEqual([]); // 全员保护 → 临时超帽
  });

  it('全部超帽项受保护(60s 租约窗内全员驱动):空计划(临时超帽,等下一次激活/关闭回收)', () => {
    const now = 300_000;
    const driver = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => [k, now - 5_000]));
    const kill = plan(['a', 'b', 'c', 'd', 'e', 'f', 'g'], { driver, now });
    expect(kill).toEqual([]);
  });

  it('visible 与 active 双豁免键都在保护集', () => {
    const kill = plan(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], { visible: null, active: 'a', touch: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 } });
    expect(kill).toEqual(['b', 'c']);
  });
});
