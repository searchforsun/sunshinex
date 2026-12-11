import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { Connection } from '../connection';
import { zoomScale } from '../ui-zoom';
import { seatKey, type TabParams } from './tab-state';
import { WebTab } from './WebTab';

/** 浏览器页签常驻池(2026-11-03 浏览器状态按会话隔离):全部会话座位的 web 页签统一挂在应用根下,
 *  切会话/收起侧栏/进设置都不卸载——webview 卸载=页面状态丢失,且后台会话的 agent 失去可驱动页。
 *  可见项=当前座位活动的 web 页签,按侧栏页签体占位框(anchorRef)逐帧对位;其余离屏(不 display:none
 *  ——隐藏的 guest 停止出帧,agent 截图黑屏)。
 *  分区:会话座位 persist:sx-<浏览器键>(daemon /browser-key,=journalId,重启保留登录态,与浏览器插件
 *  MCP 连接同键);欢迎页草稿座位用内存分区(发送后迁入会话座位即换分区重挂)。
 *  4C-1 LRU 上限:挂载 guest(webview 实例)数 ≤ WEB_TAB_POOL_MAX=6,超帽按 lastTouch 旧→新驱逐
 *  (只卸 guest 实例;tabState 元数据 URL/标题/位置由宿主管,池项占位不动)——被驱逐页签再次激活时
 *  经既有挂载路径重挂并以 params.url 回航。保护豁免(硬红线,驱逐候选剔除):
 *  ① 可见 guest(visibleKey)与活跃座位的活动 web 页签(activeKey——侧栏收起/设置页时仍保护);
 *  ② CDP/agent 租约信号:所在会话座在 runningSeats(=App runningIds,model-start..done)或
 *     最近 WEB_TAB_DRIVER_LEASE_MS 内有驱动信号(onActivate——壳面 builtin:activate-webcontents,
 *     即 facade 导航/输入/截图对该页签的 CDP 目标激活)。**信号选型说明**:CDP facade(src/serve/
 *     cdp-facade.ts)按 targetId 在主进程跟踪,GUI 侧无逐页签租务档;最近 60s 驱动信号经既有
 *     onActivate 回调即达本池,runningSeats 经 app-shell-panes 下发——两者并取(会话在跑但思考
 *     间隙>60s 时仍由 runningIds 兜底)。全部超帽项均受保护 → 临时超帽不驱逐,下一次激活/关闭
 *     事件(治理 effect 随 items/visibleKey/activeKey/runningSeats 重跑)再回收。 */
export interface WebPoolItem {
  readonly seat: string;
  readonly uid: string;
  readonly params: TabParams;
}

const DRAFT_PARTITION = 'sx-draft';

/** 池项身份=座位+uid(tab-state seatKey 单点;2026-11-08 用户报障「切会话还能看到上一个会话的浏览器页签」) */
export const poolKey = seatKey;

/** 挂载 guest(webview 实例)上限(4C-1;池项条数不受此限——驱逐只卸实例) */
export const WEB_TAB_POOL_MAX = 6;

/** CDP/agent 驱动租约窗:onActivate(builtin:activate-webcontents)在此窗内视为活跃租约 */
export const WEB_TAB_DRIVER_LEASE_MS = 60_000;

/** 4C-1 驱逐计划纯面(单测锚):挂载 guest 键集按 lastTouch 旧→新出,数量=溢出数;
 *  visibleKey/activeKey/runningSeats 会话座/驱动租约窗内者全数豁免;全受保护 → 返回空
 *  (临时超帽)。 */
export function planGuestEviction(inp: {
  /** 在挂(未驱逐)guest 键,池序 */
  keys: readonly string[];
  visibleKey: string | null;
  /** 活跃座位的活动 web 页签键(与 visibleKey 独立——隐藏态仍保护) */
  activeKey: string | null;
  runningSeats: ReadonlySet<string>;
  /** guest 键 → 会话座(runningSeats 判定用) */
  seatsByKey: ReadonlyMap<string, string>;
  lastTouch: ReadonlyMap<string, number>;
  /** 最近一次驱动信号时间(onActivate 记账) */
  driverAt: ReadonlyMap<string, number>;
  now: number;
}): string[] {
  const overflow = inp.keys.length - WEB_TAB_POOL_MAX;
  if (overflow <= 0) return [];
  const exempt = new Set<string>();
  if (inp.visibleKey !== null) exempt.add(inp.visibleKey);
  if (inp.activeKey !== null) exempt.add(inp.activeKey);
  for (const [key, seat] of inp.seatsByKey) {
    if (inp.runningSeats.has(seat)) exempt.add(key);
  }
  for (const [key, at] of inp.driverAt) {
    if (inp.now - at < WEB_TAB_DRIVER_LEASE_MS) exempt.add(key);
  }
  return inp.keys
    .filter((k) => !exempt.has(k))
    .sort((a, b) => (inp.lastTouch.get(a) ?? 0) - (inp.lastTouch.get(b) ?? 0))
    .slice(0, overflow);
}

/** 离屏位置(远离视口但保持真实尺寸,guest 照常布局/出帧) */
const OFFSCREEN_X = -100_000;

export function WebTabPool({
  conn,
  items,
  visibleKey,
  activeKey,
  runningSeats,
  anchorRef,
  root,
  draftSeat,
  onMeta,
  onClose,
  onActivate,
}: {
  conn: Connection;
  items: readonly WebPoolItem[];
  /** 当前应显示的页签 poolKey(座位+uid;null=全部离屏) */
  visibleKey: string | null;
  /** 活跃座位的活动 web 页签 poolKey(4C-1 保护豁免①的隐藏态面;缺省=null) */
  activeKey?: string | null;
  /** 活跃会话座集(=App runningIds;4C-1 保护豁免②会话面;缺省=空集) */
  runningSeats?: ReadonlySet<string>;
  /** 侧栏活动页签体(占位框)——可见项按其视口矩形对位 */
  anchorRef: MutableRefObject<HTMLDivElement | null>;
  root: string;
  draftSeat: string;
  onMeta: (seat: string, uid: string, patch: { url?: string; pageTitle?: string; pageIcon?: string }) => void;
  onClose: (seat: string, uid: string) => void;
  onActivate: (seat: string, uid: string) => void;
}): JSX.Element {
  const [partitions, setPartitions] = useState<Record<string, string>>({});
  const requested = useRef(new Set<string>());
  useEffect(() => {
    for (const { seat } of items) {
      if (requested.current.has(seat)) continue;
      requested.current.add(seat);
      if (seat === draftSeat || conn.browserKey === undefined) {
        setPartitions((p) => ({ ...p, [seat]: DRAFT_PARTITION }));
        continue;
      }
      conn.browserKey(seat).then(
        (key) => setPartitions((p) => ({ ...p, [seat]: `persist:sx-${key}` })),
        // 会话已不在 daemon(过期座位):内存分区兜底,页签仍可用
        () => setPartitions((p) => ({ ...p, [seat]: `sx-tmp-${seat}` })),
      );
    }
  }, [items, conn, draftSeat]);

  /** 4C-1 LRU 记账:lastTouch(可见/激活即刷新)与 driverAt(CDP/agent 驱动信号),键=poolKey。
   *  ref 而非 state:纯记账面,重渲不因账本触发。 */
  const lastTouchRef = useRef(new Map<string, number>());
  const driverAtRef = useRef(new Map<string, number>());
  /** 已驱逐 guest 键(实例卸载;池项占位与宿主 tabState 元数据不动)。 */
  const [evicted, setEvicted] = useState<ReadonlySet<string>>(() => new Set<string>());

  /** 可见/激活即触账(4C-1):首次入池=first-seen 时点;visibleKey/activeKey 每次随渲染刷新 */
  useEffect(() => {
    const now = Date.now();
    const live = new Set<string>();
    for (const it of items) {
      const key = poolKey(it.seat, it.uid);
      live.add(key);
      if (!lastTouchRef.current.has(key)) lastTouchRef.current.set(key, now);
    }
    if (visibleKey !== null) lastTouchRef.current.set(visibleKey, now);
    if (activeKey != null && activeKey !== visibleKey) lastTouchRef.current.set(activeKey, now);
    // 关闭页签的账目回收(items 已不含的键出账:lastTouch/driverAt 与驱逐标记同批 GC)
    for (const book of [lastTouchRef.current, driverAtRef.current]) {
      for (const key of [...book.keys()]) {
        if (!live.has(key)) book.delete(key);
      }
    }
    setEvicted((prev) => {
      let next: Set<string> | null = null;
      for (const key of prev) {
        if (!live.has(key)) {
          if (next === null) next = new Set(prev);
          next.delete(key);
        }
      }
      return next ?? prev;
    });
  }, [items, visibleKey, activeKey]);

  /** CDP/agent 驱动信号记账(壳面 builtin:activate-webcontents → WebTab onActivate):
   *  驱动=使用,同时刷新 lastTouch 与 driverAt(60s 租约窗)。 */
  const recordDriverTouch = useCallback((seat: string, uid: string): void => {
    const key = poolKey(seat, uid);
    const now = Date.now();
    lastTouchRef.current.set(key, now);
    driverAtRef.current.set(key, now);
    // 驱动一个已驱逐页签(guest 已销毁时正常不可达;防御面:信号在场即重挂)
    setEvicted((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);

  /** 4C-1 治理:挂载 guest 超帽 → 按计划驱逐(lastTouch 旧→新,豁免可见/活跃/runningSeats/
   *  驱动租约)。全受保护 → 临时超帽,effect 随 items/visibleKey/activeKey/runningSeats 重跑
   *  (即下一次激活/关闭事件)再回收。 */
  useEffect(() => {
    const seatsByKey = new Map<string, string>();
    const mounted: string[] = [];
    for (const it of items) {
      const key = poolKey(it.seat, it.uid);
      seatsByKey.set(key, it.seat);
      if (!evicted.has(key)) mounted.push(key);
    }
    const kill = planGuestEviction({
      keys: mounted,
      visibleKey,
      activeKey: activeKey ?? null,
      runningSeats: runningSeats ?? new Set<string>(),
      seatsByKey,
      lastTouch: lastTouchRef.current,
      driverAt: driverAtRef.current,
      now: Date.now(),
    });
    if (kill.length === 0) return;
    setEvicted((prev) => {
      const next = new Set(prev);
      for (const key of kill) next.add(key);
      return next;
    });
  }, [items, visibleKey, activeKey, runningSeats, evicted]);

  /** 被驱逐页签再次可见 → 经既有挂载路径重挂(出驱逐集;guest 以 params.url 初航回原址) */
  useEffect(() => {
    if (visibleKey === null) return;
    setEvicted((prev) => {
      if (!prev.has(visibleKey)) return prev;
      const next = new Set(prev);
      next.delete(visibleKey);
      return next;
    });
  }, [visibleKey]);

  /** 池项元素表(直写寻址;回调 ref 挂卸维护;键=poolKey) */
  const itemEls = useRef(new Map<string, HTMLDivElement>());
  const setItemRef = (key: string) => (el: HTMLDivElement | null): void => {
    if (el === null) itemEls.current.delete(key);
    else itemEls.current.set(key, el);
  };
  /** 对位单帧:占位框 gBCR(视觉 px)→ 可见池项样式(本地 px=视觉/zoom,ui-zoom 跨空间契约;
   *  zoom1.25 不除即整体右移 25% 左侧空白+宽度放大 25% 右侧越视口)。**直写 DOM 不经 React
   *  状态**——状态一帧一渲染提交在拖栏这类连续布局变化下必然滞后(WebTab 全子树 reconcile
   *  更重),实测左缘拖影、框溢出侧栏边界;直写与测量同帧落笔,paint 前即锚定占位框 */
  const applyRect = (): void => {
    const anchor = anchorRef.current;
    const item = visibleKey === null ? undefined : itemEls.current.get(visibleKey);
    if (anchor === null || item === undefined) return;
    const r = anchor.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const z = zoomScale();
    const s = item.style;
    s.left = `${r.left / z}px`;
    s.top = `${r.top / z}px`;
    s.width = `${r.width / z}px`;
    s.height = `${r.height / z}px`;
  };
  // 可见项切换(挂载/换签)同步写位:layout effect 在 paint 前生效,无「首帧落旧位」闪面
  useLayoutEffect(() => {
    applyRect();
  }, [visibleKey, anchorRef]);
  // 逐帧跟随(拖栏/收展开/窗口缩放)
  useEffect(() => {
    if (visibleKey === null) return;
    let raf = 0;
    const tick = (): void => {
      applyRect();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visibleKey, anchorRef]);

  return (
    <div className="sx-webpool">
      {items.map((it) => {
        const key = poolKey(it.seat, it.uid);
        const vis = key === visibleKey;
        const part = partitions[it.seat];
        return (
          <div
            key={key}
            ref={setItemRef(key)}
            className="sx-webpool-item"
            data-seat={it.seat}
            data-uid={it.uid}
            /* 动态定位值(left/top/width/height)不入 style prop——React 重渲染会按 prop 复位
             * 内联样式,冲掉直写值造成回跳;prop 只持离屏位(不可见恒离屏),可见项四值全归
             * applyRect 直写管 */
            style={{ position: 'fixed', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--surface)', ...(vis ? {} : { left: OFFSCREEN_X, top: 0 }) }}
            {...(vis ? {} : { inert: '' as unknown as boolean, 'aria-hidden': true })}
          >
            {/* 4C-1:驱逐=只卸 guest 实例(占位 div 保留——身份/对位面不变);再激活由上方
                effect 出驱逐集后走同一挂载路径 */}
            {part !== undefined && !evicted.has(key) && (
              <WebTab
                key={part}
                conn={conn}
                params={it.params}
                uid={it.uid}
                root={root}
                partition={part}
                onMeta={(uid, patch) => onMeta(it.seat, uid, patch)}
                onClose={() => onClose(it.seat, it.uid)}
                onActivate={() => {
                  recordDriverTouch(it.seat, it.uid);
                  onActivate(it.seat, it.uid);
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 浏览器键(=journalId)对应的池项座位:会话按 journalId 删除时据分区反查运行时座位 */
export function seatsOfBrowserKey(key: string): string[] {
  const part = `persist:sx-${key}`;
  return Array.from(document.querySelectorAll('.sx-webpool-item'))
    .filter((el) => el.querySelector('webview')?.getAttribute('partition') === part)
    .map((el) => (el as HTMLElement).dataset.seat ?? '')
    .filter((s) => s !== '');
}

/** 持有某 guest webContents 的池项座位(页内弹窗按开启者归座) */
export function seatOfWebContents(webContentsId: number): string | undefined {
  for (const el of Array.from(document.querySelectorAll('.sx-webpool-item'))) {
    const wv = el.querySelector('webview') as (HTMLElement & { getWebContentsId?: () => number }) | null;
    try {
      if (wv?.getWebContentsId?.() === webContentsId) return (el as HTMLElement).dataset.seat;
    } catch { /* 未 attach */ }
  }
  return undefined;
}
