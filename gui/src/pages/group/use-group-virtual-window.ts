/**
 * 群聊虚拟窗机件（D118 批2 自 GroupChatPage.tsx 逐字平迁,行为零变化）：2026-11-30 群聊卡顿轮的
 * 窗口切片/覆盖补挂/RO 实测落账/前插补偿/跳转桥一条域一个文件（MessageList 同模型简化版）。
 * 群消息是扁平小行(无日分组/流式块/折叠),窗口机件精简:高度=估算(estLines 行数口径)
 * +挂载 RO 实测即时落账(行小,无布局风暴面;流式延迟落账逻辑不适用),视口上方行变化同帧
 * 补偿 scrollTop。贴底语义读 use-group-room 的 atBottomRef——贴底时窗口恒取模型尾部(新消息同帧挂上)。
 * DOM refs（scrollRef/nodeBySeq）留宿主（JSX 直写）经 opts 注入——D114 批5 拆分纪律同款。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { flushSync } from 'react-dom';
import { sliceRange, estLines } from '../chat/transcript-units';
import { capGroupCache, groupScrolls } from './use-group-room';
import type { SunxRoomMessage } from '../../connection-types';

/** 群消息实测高按群持久(2026-11-30 群聊虚拟窗):重进群命中上次实测,首帧 spacer/滚动条比例
 *  一次到位;跨群 LRU 由 capGroupCache 收容量 */
const groupHeights = new Map<string, Map<string, number>>();
const GROUP_VOVERSCAN = 900;
const GROUP_EDGE_MARGIN = 240;
/** 群消息估算高(px):行数口径(transcript-units estLines 同源,勿改口径)——气泡 padding+归因行
 *  基高 76;成员图 220/张(泡限高 480);引用行 +36。误差由挂载实测即时落账吸收 */
function groupMsgEstimate(m: SunxRoomMessage): number {
  const fromMember = m.kind !== 'human' || m.from.kind === 'sunx';
  let h = 76 + estLines(m.text, fromMember ? 88 : 72) * 22;
  const imgs = m.images?.length ?? 0;
  if (imgs > 0) h += Math.min(480, imgs * 220);
  if (m.replyPreview !== undefined) h += 36;
  return Math.max(56, h);
}
/** jsdom 旁路闸(主对话 MessageList 同口径):无布局面整窗直渲,测试面语义不变 */
const LAYOUT_FREE_GROUP = typeof window !== 'undefined' && typeof window.navigator !== 'undefined' && /jsdom/i.test(window.navigator.userAgent);

/** 群聊虚拟窗（房间面 useGroupRoom 之上):窗口态/几何推导/滚动与实测三 effect/切群复位/前插稳定/
 *  跳转桥随 hook;render 切片（firstMsg/lastMsg）与两 spacer 高由宿主消费 */
export function useGroupVirtualWindow(opts: {
  /** 房间模型行（useGroupRoom 返回的平面数组,前缀和按序推导) */
  messages: SunxRoomMessage[];
  /** 贴底旗 ref(useGroupRoom):贴底窗口恒取模型尾部 */
  atBottomRef: MutableRefObject<boolean>;
  /** 滚动容器(宿主 JSX 直写,经 opts 注入) */
  scrollRef: MutableRefObject<HTMLDivElement | null>;
  /** 行寻址表(key=msg.seq,宿主持有;跳转桥挂载等待与覆盖补挂共用) */
  nodeBySeq: MutableRefObject<Map<number, HTMLDivElement>>;
  /** 群 id(实测高按群持久/切群复位/前插基线的分区键) */
  groupId: string;
  /** 房间面高亮回抛(跳转桥行挂上后交回) */
  revealSeq: (seq: number) => Promise<void>;
}): {
  /** 模型高:实测优先,缺省估算（前插补偿/跳转桥落位消费） */
  modelH(m: SunxRoomMessage): number;
  /** 模型前缀和（spacer/跳转落位消费） */
  offsets: number[];
  totalH: number;
  /** 虚拟窗门(jsdom 旁路/视口未测/空模型=关,整窗直渲) */
  virtualOn: boolean;
  /** 本帧挂载区间（render 切片 messages.slice(firstMsg,lastMsg)) */
  firstMsg: number;
  lastMsg: number;
  /** 已提交区间镜像 ref(恒等身份;ChatRail 反查缓存签名按 .current 即时读) */
  rangeRef: MutableRefObject<{ first: number; last: number } | null>;
  /** 行元素登记(GroupMessageRow ref 回调回抛):覆盖补挂/RO 观测的寻址表 */
  onRowEl(seq: number, el: HTMLDivElement | null): void;
  /** 滚动 → 窗口更新(rAF 合并;与 useGroupRoom.onScroll 并联在容器 onScroll) */
  scheduleViewport(): void;
  /** 跳转桥:已加载未挂载的消息按模型偏移落位,行挂上后交回 hook revealSeq 高亮 */
  revealSeqBridged(seq: number): void;
} {
  const { messages, atBottomRef, scrollRef, nodeBySeq, revealSeq, groupId } = opts;
  const heightsRef = useRef<Map<string, number>>(new Map<string, number>());
  useEffect(() => {
    capGroupCache(groupHeights, groupId);
    const hit = groupHeights.get(groupId);
    if (hit !== undefined) heightsRef.current = hit;
    else {
      heightsRef.current = new Map<string, number>();
      groupHeights.set(groupId, heightsRef.current);
    }
  }, [groupId]);
  const [heightVer, setHeightVer] = useState(0);
  const [range, setRange] = useState<{ first: number; last: number } | null>(null);
  const rangeRef = useRef<{ first: number; last: number } | null>(null);
  rangeRef.current = range;
  const scrollTopRef = useRef(Number.MAX_SAFE_INTEGER); // MAX=贴底语义(切群由存档落位)
  const [viewH, setViewH] = useState(0);
  const viewHRef = useRef(0);
  const rafRef = useRef(0);
  const rowElsRef = useRef(new Map<number, HTMLElement>());
  const unitRoRef = useRef<ResizeObserver | null>(null);
  /** 模型高:实测优先,缺省估算(平面数组直接前缀和,无需块投影) */
  const modelH = useCallback((m: SunxRoomMessage): number => heightsRef.current.get(m.id) ?? groupMsgEstimate(m), []);
  const offsets = useMemo(() => {
    const out = new Array<number>(messages.length + 1);
    out[0] = 0;
    for (let i = 0; i < messages.length; i += 1) out[i + 1] = out[i]! + modelH(messages[i]!);
    return out;
  }, [messages, heightVer, modelH]);
  const totalH = offsets[messages.length] ?? 0;
  const virtualOn = !LAYOUT_FREE_GROUP && viewH > 0 && messages.length > 0;
  /** 本帧挂载区间:贴底恒取模型尾部(新消息同帧挂上,跟随不掉尾行);阅读态取已提交区间 */
  const stickTail = virtualOn && atBottomRef.current
    ? sliceRange(offsets, Math.max(0, totalH - viewH), viewH, GROUP_VOVERSCAN)
    : null;
  const rangeNow = virtualOn
    ? stickTail ?? range ?? sliceRange(offsets, Math.max(0, Math.min(scrollTopRef.current, Math.max(0, totalH - viewH))), viewH, GROUP_VOVERSCAN)
    : null;
  const firstMsg = rangeNow?.first ?? 0;
  const lastMsg = rangeNow?.last ?? messages.length;
  if (rangeNow !== null) rangeRef.current = rangeNow; // 屏上首末行镜像(覆盖补挂量真盒位用)
  /** 换界同帧提交(rAF 内 flushSync 挂载,防白帧);生命周期内走 setRange(React 保证绘制前提交) */
  const applyRange = useCallback((r: { first: number; last: number }): void => {
    rangeRef.current = r;
    flushSync(() => setRange(r));
  }, []);
  /** 视口覆盖补挂:量首末已挂行真实盒位,视口上方缺口(fTop>0)或表尾外下方缺口就按模型扩窗。
   *  只加行不写 scrollTop(与用户滚动零对抗);滚动 rAF 内 flush=true 同帧提交 */
  const ensureCovered = useCallback((flush: boolean): void => {
    const el = scrollRef.current;
    const r = rangeRef.current;
    if (el === null || r === null || messages.length === 0 || r.first >= r.last) return;
    const h = el.clientHeight;
    if (h <= 0) return;
    const fNode = rowElsRef.current.get(messages[r.first]?.seq ?? -1);
    const lNode = rowElsRef.current.get(messages[r.last - 1]?.seq ?? -1);
    if (fNode === undefined || lNode === undefined || !fNode.isConnected || !lNode.isConnected) return;
    const cTop = el.getBoundingClientRect().top;
    const fTop = fNode.getBoundingClientRect().top - cTop;
    const lBot = lNode.getBoundingClientRect().bottom - cTop;
    if (fTop <= 0 && (lBot >= h || r.last >= messages.length)) return;
    let first = r.first;
    let last = r.last;
    if (fTop > 0) {
      const want = fTop + GROUP_VOVERSCAN;
      let k = 2;
      while (first - k > 0 && (offsets[first] ?? 0) - (offsets[first - k] ?? 0) < want) k += 1;
      first = Math.max(0, first - k);
    } else {
      const want = h - lBot + GROUP_VOVERSCAN;
      let k = 2;
      while (last + k < messages.length && (offsets[last + k] ?? 0) - (offsets[last] ?? 0) < want) k += 1;
      last = Math.min(messages.length, last + k);
    }
    if (first === r.first && last === r.last) return;
    const next = { first, last };
    if (flush) applyRange(next);
    else {
      rangeRef.current = next;
      setRange(next);
    }
  }, [messages, offsets, applyRange, scrollRef]);
  /** 滚动 → 窗口更新(rAF 合并;区间不变不重渲)。与 hook 的 onScroll 并联在容器 onScroll */
  const scheduleViewport = useCallback((): void => {
    if (LAYOUT_FREE_GROUP || rafRef.current !== 0) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = scrollRef.current;
      if (el === null) return;
      scrollTopRef.current = el.scrollTop;
      const h = el.clientHeight;
      if (h > 0 && h !== viewHRef.current) {
        viewHRef.current = h;
        setViewH(h);
      }
      const cur = rangeRef.current;
      const viewTop = el.scrollTop;
      const viewBot = viewTop + h;
      const covered = cur !== null && (
        (viewBot >= totalH - 1 && cur.last >= messages.length)
        || (viewTop >= (offsets[cur.first] ?? 0) + GROUP_EDGE_MARGIN && viewBot <= (offsets[cur.last] ?? 0) - GROUP_EDGE_MARGIN)
      );
      if (!covered && !atBottomRef.current) {
        const r = sliceRange(offsets, viewTop, h, GROUP_VOVERSCAN);
        if (cur === null || r.first !== cur.first || r.last !== cur.last) applyRange(r);
      }
      ensureCovered(true);
    });
  }, [offsets, totalH, messages.length, applyRange, ensureCovered, scrollRef]);
  /** 行元素登记(GroupMessageRow ref 回调回抛):覆盖补挂/RO 观测的寻址表(key=msg.seq) */
  const onRowEl = useCallback((seq: number, el: HTMLDivElement | null): void => {
    if (el === null) {
      rowElsRef.current.delete(seq);
      return;
    }
    rowElsRef.current.set(seq, el);
    unitRoRef.current?.observe(el);
  }, []);
  /** 行实测(RO 即时落账):上方行变化同帧补 scrollTop;贴底变化后重钉底。行级 key=msg.seq */
  const messagesRefGroup = useRef(messages);
  messagesRefGroup.current = messages;
  useEffect(() => {
    const el = scrollRef.current;
    if (LAYOUT_FREE_GROUP || el === null || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const [k, n] of rowElsRef.current) {
        if (!n.isConnected) {
          rowElsRef.current.delete(k);
          unitRoRef.current?.unobserve(n);
        }
      }
      const box = scrollRef.current;
      if (box === null) return;
      const cTop = box.getBoundingClientRect().top;
      let above = 0;
      let applied = 0;
      for (const en of entries) {
        const node = en.target as HTMLElement;
        const seq = Number(node.dataset.seq);
        const msg = messagesRefGroup.current.find((m) => m.seq === seq);
        if (msg === undefined) continue;
        const h = en.contentRect.height;
        if (!(h > 0.5)) continue;
        const model = heightsRef.current.get(msg.id) ?? groupMsgEstimate(msg);
        if (Math.abs(model - h) <= 0.5) continue;
        heightsRef.current.set(msg.id, h);
        applied += 1;
        if (node.getBoundingClientRect().bottom <= cTop) above += h - model;
      }
      if (applied > 0) {
        if (above !== 0) box.scrollTop += above;
        if (atBottomRef.current) box.scrollTop = box.scrollHeight;
        setHeightVer((v) => v + 1);
      }
    });
    unitRoRef.current = ro;
    for (const n of rowElsRef.current.values()) ro.observe(n);
    return () => {
      ro.disconnect();
      unitRoRef.current = null;
    };
  }, [scrollRef]);
  /** 容器视口高(挂载+尺寸变化):virtualOn 门控 */
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const measure = (): void => {
      const h = el.clientHeight;
      if (h > 0 && h !== viewHRef.current) {
        viewHRef.current = h;
        setViewH(h);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafRef.current !== 0) cancelAnimationFrame(rafRef.current);
    };
  }, [scrollRef]);
  /** 切群复位:窗口清空,scrollTop 语义按存档落位(有存档=非贴底落位;无=贴底) */
  const prevGroupRef = useRef(''); // 空串哨兵:首挂载也走 prime(重进群按存档落位,不落底)
  useLayoutEffect(() => {
    if (prevGroupRef.current === groupId) return;
    prevGroupRef.current = groupId;
    rangeRef.current = null;
    setRange(null);
    const saved = groupScrolls.get(groupId);
    scrollTopRef.current = saved !== undefined ? saved.top : Number.MAX_SAFE_INTEGER;
  }, [groupId]);
  /** 前插稳定(「加载更早」):模型头插入 Δ 行时 scrollTop += 前插估算高(可视内容不动),
   *  已提交窗口右移 Δ。前插行在视口上方未挂载,其后滚入时由 RO 实测补偿吸收估算误差 */
  const prevHeadRef = useRef<{ group: string; id: string | null }>({ group: groupId, id: null });
  useLayoutEffect(() => {
    const firstId = messages[0]?.id ?? null;
    const prev = prevHeadRef.current;
    prevHeadRef.current = { group: groupId, id: firstId };
    if (prev.group !== groupId || firstId === null || prev.id === null || firstId === prev.id) return;
    let delta = 0;
    let add = 0;
    while (delta < messages.length && messages[delta]!.id !== prev.id) {
      add += modelH(messages[delta]!);
      delta += 1;
    }
    if (delta === 0) return;
    const el = scrollRef.current;
    if (el !== null) {
      el.scrollTop += add;
      scrollTopRef.current = el.scrollTop;
    }
    const r = rangeRef.current;
    if (r !== null) {
      const nr = { first: r.first + delta, last: r.last + delta };
      rangeRef.current = nr;
      setRange(nr);
    }
  }, [messages, groupId, modelH, scrollRef]);
  /** 跳转桥(虚拟窗):已加载但未挂载的消息先按模型偏移落位(滚动事件→切片同帧挂载),
   *  行挂上后交回 hook revealSeq 高亮;未加载(翻页语义)/已挂载直通 hook */
  const revealSeqBridged = useCallback((seq: number): void => {
    const el = scrollRef.current;
    const inLoaded = messages.some((m) => m.seq === seq);
    const node = nodeBySeq.current.get(seq);
    if (el === null || (node !== undefined && node.isConnected) || !inLoaded) {
      void revealSeq(seq);
      return;
    }
    const idx = messages.findIndex((m) => m.seq === seq);
    el.scrollTop = Math.max(0, (offsets[idx] ?? 0) - el.clientHeight / 2);
    scrollTopRef.current = el.scrollTop;
    let tries = 0;
    const wait = (): void => {
      const n2 = nodeBySeq.current.get(seq);
      if (n2 !== undefined && n2.isConnected) {
        void revealSeq(seq);
        return;
      }
      if (++tries < 30) requestAnimationFrame(wait);
    };
    requestAnimationFrame(wait);
  }, [messages, offsets, revealSeq, scrollRef, nodeBySeq]);
  return { modelH, offsets, totalH, virtualOn, firstMsg, lastMsg, rangeRef, onRowEl, scheduleViewport, revealSeqBridged };
}
