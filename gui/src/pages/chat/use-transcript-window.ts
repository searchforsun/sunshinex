import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { zoomScale } from '../../ui-zoom';
import type { ChatEntry } from '../../chat-reducer';
import type { MessageListProps } from './message-list-types';

/** MessageList 拆分渐进回放窗叶（D73 留观出叶批二）：D48 尾部窗口计数（visibleCount）/
 *  窗口目标/扩窗视口锚/空闲分批回放 pump/窗口变更上抛,逐字平迁。调用位=宿主原簇位:
 *  扩窗锚回钉 layout effect 仍先于宿主 pendingReveal 落点 effect(扩窗提交同拍两者都动
 *  scrollTop——先回钉再落点,顺序有语义)。hiddenCount 消费面(滚顶自动回放闸
 *  maybeReplayEarlier)留宿主——cut 走 hiddenKeys 回退,当拍值宿主侧可得;windowed 闸
 *  =LAYOUT_FREE 模块常量单点(宿主虚拟核同参消费,RENDER_WINDOW_MAX 经宿主再导出保
 *  Chat.tsx 消费面 import 零改动) */

/** D48 尾部窗口:会话流只全量渲染尾部窗口条目,更早条目折叠为头部「显示更早」行渐进回放
 *  (对齐主仓 TUI tail-rewrite 上限口径;立项与切点回退设计见 docs/superpowers/plans/
 *  2026-10-23-messagelist-tail-window.md) */
export const RENDER_WINDOW_DEFAULT = 80; // 「切会话不要卡,先进视口再平滑补齐」:入口窗口缩到视口级
// (原 600 条整表同步渲染=重会话进入即长帧),余量由下方空闲分批回放逐批补齐,上限不变
export const RENDER_WINDOW_STEP = 300; // 手动回放步进(「显示更早」钮/滚顶回放,用户显式动作取大批)
// 空闲回放步进(批小让主线程,交互可抢占;上限仍 600)。
// 「回放速度快一些,跨度小一些」:60→24 缩跨度(单批挂载量≈1/2.5),调度 timeout 500→150、
// setTimeout 兜底 64→32 提频——总填速反升(24 行/150ms≈160 行/s > 60 行/500ms),视觉由
// 大块跳变变平滑渐进
export const RENDER_WINDOW_IDLE_STEP = 24;
export const RENDER_WINDOW_MAX = 600; // 空闲回放天花板(沿旧入口窗口预算);超出部分仍走手动/滚顶回放

/** 虚拟窗口旁路闸(结构性改造):jsdom 无布局(clientHeight=0 / gBCR 全零),切片模型
 *  无从测量——整窗逐块直渲(测试面语义不变);真浏览器(Chromium/Electron)走虚拟窗口。
 *  双面消费:本叶(windowed=pump 闸)与宿主虚拟核(windowed 声明/视口测量/阅读锚旁路) */
export const LAYOUT_FREE = typeof window !== 'undefined' && typeof window.navigator !== 'undefined' && /jsdom/i.test(window.navigator.userAgent);

/** 回吐面:宿主 cut 派生/daySkeleton memo 依赖/restore·reveal 扩窗路径/滚动接线
 *  (滚动时刻镜像)/「显示更早」钮消费席位 */
export interface TranscriptWindow {
  /** 尾部窗口计数(D48):宿主 cut 派生与骨架 memo 依赖 */
  visibleCount: number;
  setVisibleCount: Dispatch<SetStateAction<number>>;
  /** 窗口目标(pump 上限):restore/reveal 扩窗路径抬升消费 */
  windowTargetRef: MutableRefObject<number>;
  /** 最近一次用户滚动时刻:空闲回放让路判据+宿主滚动 RO 停手判据消费 */
  lastScrollAtRef: MutableRefObject<number>;
  /** 扩窗前视口锚捕获:reveal 簇扩窗路径(revealEntry)与回放族共用 */
  captureAnchor: () => void;
  /** 手动回放步进(缺省 300):「显示更早」钮/滚顶回放/宿主滚顶自动回放消费 */
  showEarlier: (step?: number) => void;
}

export function useTranscriptWindow(
  props: MessageListProps,
  propsRef: MutableRefObject<MessageListProps>,
  chatScrollRef: MutableRefObject<HTMLElement | null>,
  entries: ChatEntry[],
): TranscriptWindow {
  /** D48 尾部窗口:窗口外更早条目折叠为头部「显示更早」行;切点回退见下方。
   *  初值恒为入口窗(视口级)——同步整段挂载缓存窗的成本在 DOM 挂载本身(实测 80 条富文本
   *  ≈214ms、500 条≈1075ms,元素树缓存命中也不省),首帧必须轻。「切回不要重分段」由
   *  目标窗+后台补齐兑现:缓存窗仅作 pump 目标(targetRef),首帧只挂入口窗,空闲分批爬到
   *  目标(24/32ms,底部阅读态下上方增长不可见),视觉上无重新分段、首帧恒定轻 */
  const cachedWindow = Math.min(Math.max(props.initialRenderWindow ?? RENDER_WINDOW_MAX, RENDER_WINDOW_DEFAULT), RENDER_WINDOW_MAX);
  const [visibleCount, setVisibleCount] = useState(RENDER_WINDOW_DEFAULT);
  /** 窗口目标(pump 上限):挂载取缓存窗(无缓存=600 预暖,冷会话行为不变);手动/滚顶回放抬升 */
  const windowTargetRef = useRef(cachedWindow);
  /** 最近一次用户滚动时刻(空闲回放让路判据:滚动进行中不挂载更早条目) */
  const lastScrollAtRef = useRef(0);
  /** 渐进回放视口锚定(元素锚):展开前记「视口顶缘压住的第一个内容块」,挂载后
   *  把它顶回原视口位——只补上方生长,下方增量零项(高度差值补偿会把流式在视口下方的生长
   *  错算进去,运行中每拍回放都被往下推)。锚块丢失(流式重排换实例)即弃手动回钉交原生锚定,永不反向拖拽 */
  const expandAnchorRef = useRef<{ node: Element; top: number } | null>(null);
  const captureAnchor = (): void => {
    const el = chatScrollRef.current;
    if (el === null) {
      expandAnchorRef.current = null;
      return;
    }
    const cTop = el.getBoundingClientRect().top;
    let found: { node: Element; top: number } | null = null;
    for (const child of el.children) {
      if (child.classList.contains('sx-rail')) continue; // 左侧刻度条 sticky 悬浮不参与内容流,恒不为锚
      if (child.classList.contains('chat-spacer')) continue; // 虚拟窗口占位条不是内容
      const r = child.getBoundingClientRect();
      if (r.bottom > cTop) {
        found = { node: child, top: (r.top - cTop) / zoomScale() };
        break;
      }
    }
    expandAnchorRef.current = found;
  };
  useLayoutEffect(() => {
    const saved = expandAnchorRef.current;
    if (saved === null) return;
    expandAnchorRef.current = null;
    const el = chatScrollRef.current;
    if (el === null) return;
    // 贴底态(「切回后划不到底/看不到运行行」):后台补齐在上方插条目,元素锚会
    // 把「视图」钉住而让底部越走越远(实测距底 94px 持续增长)——贴底时改为补齐后重新贴底;
    // 阅读态才走元素锚(保用户正在读的那一行不动)
    if (props.chatStickRef === undefined || props.chatStickRef.current) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (!saved.node.isConnected) return;
    const cTop = el.getBoundingClientRect().top;
    const afterTop = (saved.node.getBoundingClientRect().top - cTop) / zoomScale();
    el.scrollTop += afterTop - saved.top;
  }, [visibleCount, chatScrollRef]);
  const showEarlier = (step: number = RENDER_WINDOW_STEP): void => {
    captureAnchor();
    // 手动「显示更早」/滚顶回放不再受 RENDER_WINDOW_MAX 封顶——上万条会话必须能翻到
    // 开头(此前 600 封顶=历史永远不可达);自动(pump)天花板仍是 600,仅控制后台预暖量
    const next = Math.min(entries.length, visibleCount + step);
    windowTargetRef.current = Math.max(windowTargetRef.current, next);
    setVisibleCount(next);
  };
  /** 空闲分批回放(「切会话先进视口,之前的内容再平滑补齐,不要卡」):
   *  入口窗口外的更早条目在空闲时分批挂载(批间让出主线程,单帧不超一批),expandAnchor 回钉
   *  保证每批挂载后用户视口纹丝不动;与手动「显示更早」/滚顶回放共用同一 visibleCount 计数器,
   *  天花板 RENDER_WINDOW_MAX(超出仍走手动/滚顶)。文档不可见(后台页签)暂停;追平即自然停 */
  useEffect(() => {
    if (!LAYOUT_FREE) return; // 全量模型:无可补(浏览器路径)
    if (props.active === false) return; // 隐藏驻留座:零后台工作(切回时 active 变更重跑本 effect 续补)
    if (entries.length <= visibleCount) return;
    // 上限=min(600, 条数, 窗口目标):目标=挂载缓存窗或用户手动/滚顶回放抬升后的值——
    // 缓存窗改成「后台补齐目标」后,重挂不再同步渲染整段历史
    const ceiling = Math.min(RENDER_WINDOW_MAX, entries.length, Math.max(windowTargetRef.current, visibleCount));
    if (visibleCount >= ceiling) return;
    let alive = true;
    const pump = (): void => {
      if (!alive) return;
      // 用户正在滚动的 400ms 窗口内不挂载(「滚动卡」):回放批虽小,穿插在滚动帧里
      // 仍会抢主线程;滚动停顿后再续,视口内内容始终优先
      const scrolledAt = lastScrollAtRef.current;
      if (document.visibilityState !== 'visible' || (scrolledAt > 0 && performance.now() - scrolledAt < 400)) { schedule(); return; }
      captureAnchor();
      setVisibleCount((v) => Math.min(v + RENDER_WINDOW_IDLE_STEP, ceiling));
    };
    const schedule = (): void => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(() => { if (alive) pump(); }, { timeout: 150 });
      else window.setTimeout(() => { if (alive) pump(); }, 32);
    };
    schedule();
    return () => { alive = false; };
  }, [entries.length, visibleCount, chatScrollRef, props.active, LAYOUT_FREE]);
  /** 窗口变更上抛(窗口缓存链尾):回放/手动步进每拍上报,Chat 收 ref 镜像卸载随
   *  chatMem 写回——经 propsRef 取最新回调;挂载首拍也报(同值写回幂等) */
  useEffect(() => {
    propsRef.current.onRenderWindowChange?.(visibleCount);
  }, [visibleCount]);
  return { visibleCount, setVisibleCount, windowTargetRef, lastScrollAtRef, captureAnchor, showEarlier };
}
