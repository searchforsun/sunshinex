/**
 * Sunx 群聊页（2026-11-26 群组规格 §7；2026-11-27 样式重做）：主区覆盖层、无右侧页签栏。
 * 消息面完全复用会话件——主人=UserEntryView 用户气泡右对齐，Sunx=同一件左对齐变体
 * （来源行/发送给/时间/复制/回复/送达动作全走会话样式）；输入面=chat-dock + ComposerCard；
 * 查询侧栏=sx-sidebar + sx-resizer + sx-search-*（可拖宽）。房间数据靠 seq 游标轮询。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { ArrowDown, CornerUpLeft, Users, X } from 'lucide-react';
import type { NavControls } from '../../nav-history';
import type { Connection } from '../../connection';
import type { SunxGroupMemberRow, SunxRoomMessage, SunxRoomTarget } from '../../connection-types';
import type { GuiAskReq } from '../../connection-types';
import type { AskPick } from '../chat/PendingCards';
import { t, useLanguage } from '../../i18n';
import { useAskCursor } from '../chat/AskPager';
import { groupTokenKeydownPrologue, useGroupTokenGuards } from './use-group-token-guards';
import { useGroupInputPalette } from './use-group-input-palette';
import { ALL_MENTION_TOKENS, GroupMessageRow, groupRailEntries, renderGroupHighlightOn } from './group-message-view';
import { groupScrolls } from './use-group-room';
import { sliceRange, estLines } from '../chat/transcript-units';
import { DESTRUCTIVE, SUNX_EXCLUDED_COMMANDS, SUNX_GROUP_COMMANDS } from './group-commands';
import { SunxIcon } from '../../sunx-icon';
import { ChatRail } from '../chat/ChatRail';
import { ComposerPlusPanel } from '../../composer/ComposerPlusPanel';
import { ComposerCard } from '../../composer/ComposerCard';
import { CommandPalette } from '../../CommandPalette';
import {
  RefPalette, expandRefContents,
  refContentConsume, refContentRegister,
} from '../chat/mention';
import { expandRefNames, unknownRefTokens } from '../chat/ref-palette';
import { SelActionsOverlay } from '../chat/SelActionsOverlay';
import { chaseScrollBottom } from '../../ui-util';
import { MAX_IMAGES, loadImages } from '../../images';
import { chatMaxFor } from '../../thread-width';
import { GroupSearchPanel, GroupSunxPanel } from './group-side-panels';
import { GroupAskDock, GroupComposerPills, GroupDialogs, GroupMessagesEmpty, GroupTopbar } from './group-page-parts';
import { capGroupCache, groupDrafts, useGroupRoom } from './use-group-room';

/** 群三缓存（房间/滚动/草稿）+缓存帽+测试复位缝随 D114 批5 迁 use-group-room——此处再导出保
 *  既有导入面（group-chat-page.test 消费 resetGroupChatCachesForTests）。 */
export { resetGroupChatCachesForTests } from './use-group-room';
const GROUPS_CHANGED_EVENT = 'sunx-groups-changed';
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
type AskAnswer = Parameters<Connection['replyAsk']>[1];
/** jsdom 旁路闸(主对话 MessageList 同口径):无布局面整窗直渲,测试面语义不变 */
const LAYOUT_FREE_GROUP = typeof window !== 'undefined' && typeof window.navigator !== 'undefined' && /jsdom/i.test(window.navigator.userAgent);

interface GroupChatPageProps {
  conn: Connection;
  groupId: string;
  onClose: () => void;
  /** 跳成员会话（2026-11-28 九轮「点击 sunx 含用户气泡,跳转后定位到发/收消息位置」）：runSeq=
   *  接收侧该轮定位（成员回复所属 run）;text=投递正文定位（主人气泡 @成员 / 成员消息的发送给目标
   *  ——目标会话里按正文命中那条用户气泡）。两者皆缺=只打开会话。 */
  onOpenMember: (journalId: string, runSeq?: number, text?: string) => void;
  onOpenSession: (sessionId: string, root: string) => void;
  onError: (message: string) => void;
  searchOpen: boolean;
  onSearchClose: () => void;
  /** 群聊顶栏查询入口（⋯ 右侧，避开顶栏覆盖窗控簇的点击区） */
  onToggleSearch?: () => void;
  /** 菜单关闭态呼出簇（2026-11-28 五轮裁定「群组[页开]左侧菜单关闭没有《》【|】」）：群页盖住
   *  会话顶栏的导航/菜单钮,页内自备同簇——nav=导航钮对,onToggleMenu=【|】重开菜单 */
  menuClosed?: boolean;
  onToggleMenu?: () => void;
  nav?: NavControls;
}

export function GroupChatPage(props: GroupChatPageProps): JSX.Element {
  useLanguage();
  const { conn, groupId, onClose, onOpenMember, onOpenSession, onError, searchOpen, onSearchClose, onToggleSearch, menuClosed, onToggleMenu, nav } = props;
  /** 瞬态提示（2026-11-28 五轮移植主对话 showImgHint 同语义）：未知引用等非阻断信息,4s 自隐 */
  const [hint, setHint] = useState('');
  const [input, setInput] = useState('');
  const [mentions, setMentions] = useState<SunxRoomTarget[]>([]);
  const [mentionAll, setMentionAll] = useState(false);
  const [replyTo, setReplyTo] = useState<{ id: string; preview: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [supported, setSupported] = useState<string[]>([]);
  /** Sunx 面板（2026-11-27 用户裁定「群隔离，只保留群聊顶栏这一个入口」）：右侧栏复用
   *  SunxBoardTab（groupId 过滤=本群成员），与查询侧栏互斥。 */
  const [sunxPanelOpen, setSunxPanelOpen] = useState(false);
  const [newSunxOpen, setNewSunxOpen] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | undefined>(undefined);
  /** 「+」面板（2026-11-27 用户裁定「+ 中去掉文件，其他都可以」）：ComposerPlusPanel 无 session/root
   *  → 文件区天然不渲染；图片附件/命令/技能/子智能体/团队保留 */
  const [plusOpen, setPlusOpen] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  /** 模型/权限选择（2026-11-27 用户裁定）：空串=跟随成员；发送时随 body 透传，daemon 逐个 set */
  const [models, setModels] = useState<Array<{ id: string; model: string }>>([]);
  const [model, setModel] = useState('');
  const [mode, setMode] = useState<'' | 'read-only' | 'acceptEdits' | 'full-access'>('');
  /** 模型/权限 pill 弹层（2026-11-27 二轮裁定：换主对话同件——ModeMenu 富行弹层） */
  const [settingsPop, setSettingsPop] = useState<'model' | 'mode' | null>(null);
  /** 思考强度（2026-11-28 三轮裁定「模型选择怎么没有强度选择条」）：''=跟随成员各档（不透传），
   *  具体档随发送 body 逐目标 setEffort；滑条共享主对话 EffortSlider。 */
  const [effort, setEffort] = useState('');
  /** 群内 ask 卡（2026-11-27）：与成员会话同一 pending；选择态按 pid 收 */
  const [askPicks, setAskPicks] = useState<Record<string, AskPick>>({});
  /** ask 分页游标（2026-11-28 九轮）：多条 ask_question 单卡轮显,1/N 切换;集合缩小时钳回末项 */
  /** ask 弹窗高度（2026-11-28 十轮「ask 卡覆盖正文」）：实测高度回填滚动区底部内距,
   *  正文不再被弹窗盖住（量不到=0,不改变原内距） */
  const [askH, setAskH] = useState(0);
  const askDockRef = useRef<HTMLDivElement | null>(null);
  /** 主对话同源动态限宽（2026-11-27 二轮裁定「输入框用主对话动态三级宽度」）：
   *  群主列不在 .sx-main 内，App 的 RO 写不到——本列自挂同一 chatMaxFor 阶梯 RO。 */
  const mainRef = useRef<HTMLDivElement | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  /** 草稿内在场 ⟦token⟧ 集（2026-11-28 八轮「主动删除也从缓存去除」）：差集消费——删除的
   *  token 即从注册表去除;切群恢复时同步基线,不误删其他群草稿的在途 token。 */
  const draftTokensRef = useRef<Set<string>>(new Set());
  /** 片段私有账本（2026-11-28 十一轮「参考普通会话的文本片段选中」）：token→全文,插入即写、
   *  删除即清;芯片 hover/发送展开读它（不再依赖跨面共享的全局注册表,避免与主对话同键串内容） */
  const refLedgerRef = useRef<Map<string, string>>(new Map());
  const nodeBySeq = useRef(new Map<number, HTMLDivElement>());
  // 房间数据面（D114 批5 单点）：装载/轮询/分页/滚动驻留+revealSeq 高亮——态与函数经 hook 返回,
  // 装载期 effect 房间面随 hook、composer 面复位留宿主平行 effect（拆分纪律见 hook 头注）
  const {
    detail, setDetail, messages, hasMore, loading, error, setError,
    activeSeq, atBottom, atBottomRef, poll, loadOlder, revealSeq, onScroll,
  } = useGroupRoom({ conn, groupId, searchOpen, scrollRef, nodeBySeq });
  const members = detail?.members ?? []; // 派生上提（send/palette deps 即时求值——先于两者 useCallback）

  // ===== 虚拟窗(2026-11-30 群聊卡顿轮,MessageList 同模型简化版) =====
  // 群消息是扁平小行(无日分组/流式块/折叠),窗口机件精简:高度=估算(estLines 行数口径)
  // +挂载 RO 实测即时落账(行小,无布局风暴面;流式延迟落账逻辑不适用),视口上方行变化同帧
  // 补偿 scrollTop。贴底语义读 hook 的 atBottomRef——贴底时窗口恒取模型尾部(新消息同帧挂上)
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
  // ===== 虚拟窗结束 =====
  // 三面板键链（@成员/「/」命令/$#引用,D114 批4 单点）：面板态+候选派生+点选/键链/外点收口
  // 全在拆分件 hook,宿主经 opts 注入成员表与 mentions/mentionAll 写面（send 守卫消费）
  const {
    mentionOpen, setMentionOpen, mentionActive, setMentionActive, mentionActiveRef,
    mentionCandidates, addMention, addAll,
    slashItems, slashActive, setCmdActive, slashHidden, pickSlash,
    refPal, refActive, setRefActive, refItems, refEntries, refEntriesLoadedRef, pickRef,
    onInputClick, syncPalettesOnChange, paletteKeyDown, closeInputPops,
  } = useGroupInputPalette({ conn, input, setInput, inputRef, members, setMentions, setMentionAll });

  // 瞬态提示自隐（4s）
  useEffect(() => {
    if (hint === '') return;
    const id = window.setTimeout(() => setHint(''), 4000);
    return () => window.clearTimeout(id);
  }, [hint]);


  // 装载/切群 composer 面（房间面 hydrate+loadInitial+滚动存档随 use-group-room hook,拆分纪律
  // 见其头注——同 deps 两 effect 按声明序执行,与原单 effect 内序语义等价）：
  useEffect(() => {
    setPlusOpen(false);
    setModel('');
    setMode('');
    // 草稿驻留（2026-11-28 五轮）：回群恢复上次的输入与图片（提交通后 effect 落空值）
    const draft = groupDrafts.get(groupId);
    setInput(draft?.input ?? '');
    setImages(draft?.images ?? []);
    refLedgerRef.current = new Map(draft?.contents ?? []); // 账本随草稿回场
    draftTokensRef.current = new Set([...(draft?.input ?? '').matchAll(/⟦[^⟧]{1,120}⟧/g)].map((m) => m[0]));
    void conn.commands().then(
      (r) => setSupported([...new Set([...r.supported, ...SUNX_GROUP_COMMANDS])].filter((c) => c !== '/plan')),
      () => setSupported([...SUNX_GROUP_COMMANDS]),
    );
    void conn.models().then((r) => setModels(r.choices), () => setModels([]));
  }, [conn, groupId]);

  // 草稿保活（与上行恢复配对）：输入/图片变化即落驻留表（切群/关页再回不丢）
  useEffect(() => {
    capGroupCache(groupDrafts, groupId);
    groupDrafts.set(groupId, { input, images, contents: [...refLedgerRef.current] });
  }, [groupId, input, images]);
  // 片段缓存随删随清（2026-11-28 八轮「主动删除也从缓存去除,不单是发出后」）：输入变化差集
  // 比对,消失的 ⟦token⟧ 即从注册表去除（退格整删/圈删/清空全盖）;重命名(registry 迁移)的
  // 旧键同路清出,内容已随新键在册
  useEffect(() => {
    const cur = new Set([...input.matchAll(/⟦[^⟧]{1,120}⟧/g)].map((m) => m[0]));
    const prev = draftTokensRef.current;
    for (const tok of prev) {
      if (!cur.has(tok)) {
        refLedgerRef.current.delete(tok); // 私有账本随删随清（普通会话同口径）
        refContentConsume(tok);
      }
    }
    draftTokensRef.current = cur;
  }, [input]);

  const addImages = useCallback(async (files: File[]): Promise<void> => {
    const loaded = await loadImages(files);
    if (loaded.length === 0) return;
    // 超限提示（2026-11-28 五轮移植主对话）：静默截断改提示行（warn 槽,发信即清）
    if (images.length + loaded.length > MAX_IMAGES) {
      setError(t(`Up to ${MAX_IMAGES} images per message`, `每条消息最多 ${MAX_IMAGES} 张图片`));
    }
    setImages((prev) => [...prev, ...loaded].slice(0, MAX_IMAGES));
  }, [images]);

  // 查询侧栏与 Sunx 面板共用右缘：查询打开即收面板（聚焦定时器随 GroupSearchPanel 挂载自管）
  useEffect(() => {
    if (searchOpen) setSunxPanelOpen(false);
  }, [searchOpen]);

  // 主对话同源动态限宽：群主列实时宽经 chatMaxFor 阶梯落 --chat-max（流区/输入卡同令）
  useEffect(() => {
    const el = mainRef.current;
    if (el === null) return;
    const apply = (w: number): void => { el.style.setProperty('--chat-max', `${Math.round(chatMaxFor(w))}px`); };
    apply(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) apply(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const send = useCallback(async (): Promise<void> => {
    // 发送期展开链（2026-11-28 五轮移植主对话全链尾环）：$/# 名称→id（expandRefNames）+
    // ⟦片段⟧→正文/终端围栏（expandRefContents,注册表兜底）——圈选「添加到会话」的内容随
    // token 送达成员,不再以字面 ⟦文本片段N⟧ 占位符出站
    const expanded = expandRefContents(expandRefNames(input, refEntries), refLedgerRef.current);
    if ((expanded.trim() === '' && images.length === 0) || sending) return;
    const text = expanded;
    // 命令令牌（2026-11-28 八轮「显示不去,@ 真正发出时才去」）：跳过行首 @提及 后的首个令牌,
    // 仅作客户端 UX 预检;真正剥 @ 与命令生效单点在服务端（prepareGroupSend fanoutText）
    const parts = text.trim().split(/\s+/);
    const mentionTokens = new Set([...ALL_MENTION_TOKENS, ...members.map((m) => `@${m.name}`)]);
    let lead = 0;
    while (lead < parts.length && mentionTokens.has(parts[lead] ?? '')) lead += 1;
    const token = parts[lead] ?? '';
    const isCommand = supported.includes(token);
    const effectiveMentions = mentions.length > 0
      ? mentions
      : members.filter((m) => text.includes(`@${m.name}`)).map((m) => ({ id: m.id, name: m.name }));
    if (isCommand && images.length > 0) {
      setError(t('Commands do not accept images', '命令不能附带图片'));
      return;
    }
    if (isCommand && DESTRUCTIVE.has(token) && (mentionAll || effectiveMentions.length !== 1)) {
      setError(t('Destructive commands require exactly one member (not @all)', '破坏性命令只允许单个成员执行（不能 @全体/多选）'));
      return;
    }
    if (isCommand && effectiveMentions.length === 0 && !mentionAll) {
      setError(t('Select at least one member to run a command', '选择至少一个成员执行命令'));
      return;
    }
    const liveMentions = effectiveMentions.filter((m) => text.includes(`@${m.name}`));
    const liveAll = mentionAll && ALL_MENTION_TOKENS.some((tk) => text.includes(tk));
    // 未知引用提示（五轮移植主对话 R5,不拦截不改写原文照发）：目录已拉过且有候选才对照
    if (refEntriesLoadedRef.current && (refEntries.agents.length > 0 || refEntries.teams.length > 0)) {
      const unknown = unknownRefTokens(text, refEntries);
      if (unknown.length > 0) {
        setHint(t('No registered match for {tokens} — sent as-is', '{tokens} 未匹配到在册条目——已按原文发送').replace('{tokens}', unknown.join(' ')));
      }
    }
    setSending(true);
    setError('');
    try {
      await conn.sunxGroupSend(groupId, {
        text,
        ...(images.length > 0 ? { images } : {}),
        ...(liveMentions.length > 0 ? { mentions: liveMentions.map((m) => m.id) } : {}),
        ...(liveAll ? { mentionAll: true } : {}),
        ...(replyTo !== null ? { replyTo: replyTo.id } : {}),
        ...(model !== '' ? { model } : {}),
        ...(effort !== '' ? { effort } : {}),
        ...(mode !== '' ? { mode } : {}),
        clientMsgId: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      });
      setInput('');
      setMentions([]);
      setMentionAll(false);
      setImages([]);
      setReplyTo(null);
      // 片段落地即删（2026-11-28 七轮移植主对话 refContentConsume 口径）：token 已随围栏进消息,
      // 注册表在途条目即清——再次框选重新从 文本片段1 起编,不再命中旧缓存
      for (const m of expanded.matchAll(/⟦[^⟧]{1,120}⟧/g)) refContentConsume(m[0]);
      atBottomRef.current = true;
      window.setTimeout(() => { void poll(); }, 80);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      onError(msg);
    } finally {
      setSending(false);
    }
  }, [conn, groupId, effort, images, input, mentionAll, members, mentions, mode, model, onError, poll, refEntries, replyTo, sending, supported]);

  const rename = useCallback(async (): Promise<void> => {
    const name = nameDraft.trim();
    if (name === '') return;
    try {
      const r = await conn.renameSunxGroup(groupId, name);
      setDetail((d) => (d === null ? d : { ...d, group: { ...d.group, name: r.group.name } }));
      setNameOpen(false);
      window.dispatchEvent(new CustomEvent(GROUPS_CHANGED_EVENT));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }, [conn, groupId, nameDraft, onError]);

  /** 群名显示层本地化（2026-11-28 七轮「重启后群聊名称回到英文」）：daemon 存档默认群名为
   *  英文 'Default group',isDefault 且未自定义改名时显示层直接本地化（侧栏同口径） */
  const groupName = detail === null
    ? t('Group', '群组')
    : detail.group.isDefault === true && (detail.group.name === 'Default group' || detail.group.name === '默认群组')
      ? t('Default group', '默认群组')
      : detail.group.name;
  // token 原子性守卫簇（D114 批3 外提 use-group-token-guards:四闭包+IME 压平+守卫区间双源,逐字平迁）
  const { guardSpans, composingRef, compRange, onCompositionRange: setCompRangeGuarded, onBeforeInputGuard, onPasteGuard, onCompositionGuard, onCompositionEndGuard, onSelectGuard } = useGroupTokenGuards({ input, setInput, inputRef, memberNames: members.map((m) => m.name) });
  /** 三面板（@/「/」/$#）点选/键链/再估/外点收口函数面迁拆分件 use-group-input-palette（D114 批4）。
   *  弹层外点自关（2026-11-28 三轮裁定 + 六轮收紧「+ 点击除了弹窗以外任何地方都关闭,包括权限
   *  和模型弹窗;# $ / @ 保持原样」）：③类弹层分域接管——
   *  · +/权限/模型:弹层本体外任何处一律关(输入框、其他 pill 也算"外"),pill 开关钮 mousedown
   *    放行给 click toggle(防先关后开竞态),点弹层本体不关;
   *  · @ / / 命令 / # $:原语义保持——输入框与弹层内不接管(重开闸/活性锚照旧),页外才关;
   *  · ⋯ 菜单:锚内不接管(toggle 自管)。 */
  const popsOpen = menuOpen || plusOpen || mentionOpen || settingsPop !== null
    || (slashItems !== null && !slashHidden)
    || refPal !== null;
  useEffect(() => {
    if (!popsOpen) return;
    const onDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null;
      if (el === null) return;
      const inInputPal = el.closest('.proj-pop, .cmd-palette, .ref-palette, .sx-composer-inputwrap, .sx-group-more-wrap') !== null;
      const onPillToggle = el.closest('[aria-label="add attachment"], [aria-label="权限"], [aria-label="模型"]') !== null;
      if (inInputPal || onPillToggle) {
        // 输入框/输入类面板内:只收卡片 pill 弹层(+/权限/模型),输入类面板保持原样
        if (!onPillToggle) {
          setPlusOpen(false);
          setSettingsPop(null);
        }
        return;
      }
      if (!el.closest('.sx-plus-panel')) setPlusOpen(false);
      if (!el.closest('.mode-pop, .sx-menu-pop.pill-pop')) setSettingsPop(null);
      setMenuOpen(false);
      closeInputPops();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [popsOpen]);
  /** 输入框高亮层（2026-11-27 二轮 chip + 2026-11-28 三轮补全 + 五轮守卫适配）：群 @成员/
   *  @全体成员 令牌按主对话 file 芯片同手法（原文 @ 透明保字宽,图标绝对定位落 @ 位）；其余段交
   *  主对话 renderMentionSpans(composer 形态)。五轮两处升级——①IME 组字段交叠的 chip 压平为
   *  普通段（textarea 恒透明,组字串由叠层绘制,芯片不再随组字消失）；②成员 chip 可点击跳成员
   *  会话（@全体成员 无跳转面,点击无害）。纯文本段不包 span（层与 textarea 同为逐字排版）。 */
  const renderGroupHighlight = useCallback((text: string): ReactNode => renderGroupHighlightOn(text, { members, compRange, refLedger: refLedgerRef.current, onOpenMember: (jid, txt) => onOpenMember(jid, undefined, txt) }), [members, compRange, onOpenMember]);
  const messageById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  /** 刻度条目（2026-11-28 六轮补正「只要右侧群主气泡;亮色显示群主消息,暗色显示回复的第一条消息」）：
   *  刻度=仅群主消息（entryOf kind='user'）;紧随其后的第一条成员消息转 kind='assistant' 作回复
   *  预览（ChatRail 预览卡:亮行=pv-user 群主,暗行=pv-reply 回复首条）,后续成员消息不入刻度;
   *  DOM 锚 data-entry-key=m.id 同源,回复条锚=该成员气泡自身。 */
  const railEntries = useMemo(() => groupRailEntries(messages), [messages]);

  /** 刻度当前位模型反查（ChatRail activeKeyAt 入参=判定线内容坐标）：视口 y=rect.top+(line−scrollTop),
   *  二分最后一只「群主」气泡——成员气泡也在 DOM 但不入刻度序列,不过滤则反查恒断档。
   *  2026-11-30 群聊卡顿轮:节点集与键集按 (railEntries, messages.length) 缓存——旧实现每滚动帧
   *  querySelectorAll 全量走 DOM + 逐节点 gBCR 二分(数百节点=每帧强制布局风暴) */
  const railNodesCacheRef = useRef<{ rail: unknown; count: number; first: number; last: number; keys: Set<string>; nodes: Element[] }>({ rail: null, count: -1, first: -1, last: -1, keys: new Set(), nodes: [] });
  /** 反查上下文经 ref 取最新(2026-11-30 虚拟窗):ChatRail 的滚动 effect 不以 activeKeyAt 为依赖,
   *  闭包会持旧回调——本回调恒等(读 ref),切片/模型变化经 ref 即时生效,缓存签名含挂载区间 */
  const railCtxRef = useRef({ railEntries, messages, range: rangeRef.current });
  railCtxRef.current = { railEntries, messages, range: rangeRef.current };
  const railActiveKeyAt = useCallback((line: number): string | null => {
    const el = scrollRef.current;
    if (el === null) return null;
    const ctx = railCtxRef.current;
    const cache = railNodesCacheRef.current;
    const first = ctx.range?.first ?? -1;
    const last = ctx.range?.last ?? -1;
    if (cache.rail !== ctx.railEntries || cache.count !== ctx.messages.length || cache.first !== first || cache.last !== last) {
      const keys = new Set(ctx.railEntries.filter((e) => e.kind === 'user').map((e) => e.key));
      const nodes = keys.size > 0
        ? Array.from(el.querySelectorAll('.entry-user[data-entry-key]')).filter((n) => keys.has(n.getAttribute('data-entry-key') ?? ''))
        : [];
      railNodesCacheRef.current = { rail: ctx.railEntries, count: ctx.messages.length, first, last, keys, nodes };
    }
    const keys = cache.keys;
    const nodes = cache.nodes;
    if (keys.size === 0) return null;
    const rect = el.getBoundingClientRect();
    const viewLine = rect.top + (line - el.scrollTop);
    let lo = 0;
    let hi = nodes.length - 1;
    let hit = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((nodes[mid]?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY) <= viewLine) {
        hit = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (hit < 0) return null;
    const key = nodes[hit]?.getAttribute('data-entry-key') ?? '';
    return keys.has(key) ? key : null;
  }, [scrollRef]); // railCtxRef 取最新:回调恒等,ChatRail 旧闭包也读到最新模型
  /** 群页 ask 卡：来源成员 + 与成员会话同一 pid（回答走 /ask/:pid/reply，两边同步） */
  const askItems = useMemo<Array<{ pid: string; req: GuiAskReq; member: SunxGroupMemberRow }>>(
    () => members.flatMap((member) => (member.asks ?? []).map((a) => ({ pid: a.pid, req: a.req, member }))),
    [members],
  );
  const { setIdx: setAskIdx, cur: askCur } = useAskCursor(askItems.length); // D114 批1:游标+钳制单点(集合缩小回写自愈)
  // ask 弹窗高度让位（2026-11-28 十轮）：挂载/内容变化即量高,滚区底部内距=基础+弹窗高
  useEffect(() => {
    const el = askDockRef.current;
    if (el === null) {
      setAskH(0);
      return;
    }
    const apply = (): void => setAskH(Math.ceil(el.getBoundingClientRect().height) + 8);
    apply();
    const ro = new ResizeObserver(apply);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [askItems.length]);

  const setAskPick = useCallback((pid: string, patch: Partial<AskPick>): void => {
    setAskPicks((prev) => ({ ...prev, [pid]: { ...(prev[pid] ?? { labels: [], custom: '' }), ...patch } }));
  }, []);
  const dropAsk = useCallback((pid: string): void => {
    setAskPicks((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setDetail((prev) => prev === null ? prev : {
      ...prev,
      members: prev.members.map((m) => (m.asks?.some((a) => a.pid === pid) === true
        ? { ...m, asks: m.asks!.filter((a) => a.pid !== pid) }
        : m)),
    });
  }, []);
  const answerAsk = useCallback(async (pid: string, answer: AskAnswer): Promise<void> => {
    try {
      await conn.replyAsk(pid, answer);
      dropAsk(pid);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // 404（词边界，防消息正文撞号）=已在成员会话里回答/已过期：撤卡即可；其余真错误保留卡并提示。
      // 与主会话 dock「任意失败移卡」口径有意分立——群页卡以成员快照轮询对账兜底，可重试错误不丢卡
      if (/404/.test(msg)) dropAsk(pid);
      else onError(msg);
    }
  }, [conn, dropAsk, onError]);
  const submitAsk = useCallback((item: { pid: string }): void => {
    const pick = askPicks[item.pid] ?? { labels: [], custom: '' };
    const custom = pick.custom.trim();
    if (custom !== '') { void answerAsk(item.pid, { type: 'custom', text: custom }); return; }
    if (pick.labels.length > 0) void answerAsk(item.pid, { type: 'selected', labels: pick.labels });
  }, [answerAsk, askPicks]);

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
  }, [messages, offsets, revealSeq, scrollRef]);
  /** 刻度点击桥:ChatRail 找不到 DOM 锚(未挂载)时经 onReveal 展开——按消息序号走跳转桥 */
  const railReveal = useCallback((key: string): boolean => {
    const m = messages.find((x) => x.id === key);
    if (m === undefined) return false;
    revealSeqBridged(m.seq);
    return true;
  }, [messages, revealSeqBridged]);
  return (
    <div className={`sx-group-page${searchOpen ? ' searching' : ''}${sunxPanelOpen ? ' paneled' : ''}`} aria-label={t('Group chat', '群聊')}>
      <div className="sx-group-main" ref={mainRef}>
        {/* 顶栏（D114 批6 拆分件）：⋯菜单/运行中速览/右缘钮对——ownerCopied 回执态随件自管,
            menuOpen 入 popsOpen 外点收口计算留宿主 */}
        <GroupTopbar
          groupId={groupId}
          groupName={groupName}
          renameSeed={detail?.group.name ?? ''}
          members={members}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          setNewSunxOpen={setNewSunxOpen}
          setNameDraft={setNameDraft}
          setNameOpen={setNameOpen}
          sunxPanelOpen={sunxPanelOpen}
          setSunxPanelOpen={setSunxPanelOpen}
          searchOpen={searchOpen}
          onSearchClose={onSearchClose}
          onToggleSearch={onToggleSearch}
          onOpenMember={onOpenMember}
          menuClosed={menuClosed}
          onToggleMenu={onToggleMenu}
          nav={nav}
        />

        <div
          className="chat sx-group-chat"
          ref={scrollRef}
          onScroll={() => { onScroll(); scheduleViewport(); }}
          style={askH > 0 ? { paddingBottom: `calc(var(--thread-gutter) + 176px + ${askH}px)` } : undefined}
        >
          {/* 刻度导航条（2026-11-28 六轮「对齐普通会话的样式和逻辑」）：主对话 ChatRail 同件——
              群主消息与成员回复各一枚刻度,hover 预览首行内容;跳转直落 DOM 锚不走 revealSeq=无高亮 */}
          <ChatRail entries={railEntries} chatScrollRef={scrollRef} activeKeyAt={railActiveKeyAt} onReveal={railReveal} />
          {loading && (
            <div className="chat-empty">
              <div className="chat-empty-hint">{t('Loading…', '加载中…')}</div>
            </div>
          )}
          {!loading && messages.length === 0 && <GroupMessagesEmpty groupName={groupName} />}
          {hasMore && (
            <button type="button" className="chat-earlier" onClick={() => { void loadOlder(); }}>
              {t('Load earlier', '加载更早')}
            </button>
          )}
          {virtualOn && firstMsg > 0 && (
            <div className="chat-spacer" style={{ height: offsets[firstMsg] ?? 0 }} aria-hidden="true" />
          )}
          {messages.slice(firstMsg, lastMsg).map((m) => (
            <GroupMessageRow
              key={m.id}
              msg={m}
              quoted={m.replyTo !== undefined ? messageById.get(m.replyTo) : undefined}
              active={activeSeq === m.seq}
              refEntries={refEntries}
              conn={conn}
              nodeBySeq={nodeBySeq}
              onOpenMember={onOpenMember}
              onOpenImage={setLightbox}
              onOpenSunx={(journalId, runSeq) => onOpenMember(journalId, runSeq)}
              revealSeq={(seq) => { revealSeqBridged(seq); return Promise.resolve(); }}
              onRowEl={onRowEl}
            />
          ))}
          {virtualOn && lastMsg < messages.length && (
            <div className="chat-spacer" style={{ height: Math.max(0, totalH - (offsets[lastMsg] ?? totalH)) }} aria-hidden="true" />
          )}
        </div>

        {/* 群聊输入区 = 会话 chat-dock 同款（2026-11-27 用户裁定「输入框样式和动态宽度」):
            卡面/浮层/脚底 pills/发送钮全走会话件，宽度随主列与查询侧栏动态收放。 */}
        <div className="chat-dock sx-group-dock">
          <div className="chat-dock-fade" aria-hidden="true" />
          {/* 回到底部钮（2026-11-28 三轮裁定）：发送钮正上方、输入框上侧，非贴底即显（主对话同件） */}
          {!atBottom && (
            <button
              type="button"
              className="jump-down"
              aria-label="scroll to bottom"
              data-tip={t('Scroll to bottom', '回到底部')}
              onClick={() => { const el = scrollRef.current; if (el !== null) chaseScrollBottom(el); }}
            >
              <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
          {askItems.length > 0 && (
            // ask 弹窗（D114 批6 拆分件）：单卡分页=头行 From+成员 与 1/N 切换,正文限高滚动区,
            // 底部 Skip/Submit 只针对当前条（游标 useAskCursor 钳制宿主持有）
            <GroupAskDock
              askItems={askItems}
              askPicks={askPicks}
              askCur={askCur}
              setAskIdx={setAskIdx}
              setAskPick={setAskPick}
              answerAsk={answerAsk}
              submitAsk={submitAsk}
              askDockRef={askDockRef}
              onOpenMember={onOpenMember}
            />
          )}
          <ComposerCard
            className="chat-composer"
            label={t('Use @ to pick members; @all dispatches to everyone.', '使用 @ 选择成员，@全体成员 进行分派')}
            inputRef={inputRef}
            refLedger={refLedgerRef}
            value={input}
            placeholder={t('Use @ to pick members; @all dispatches to everyone.', '使用 @ 选择成员，@全体成员 进行分派')}
            rows={1}
            images={images}
            onRemoveImage={(i) => setImages((prev) => prev.filter((_, j) => j !== i))}
            onPasteFiles={(files) => { void addImages(files); }}
            highlight={renderGroupHighlight(input)}
            onChange={(v) => {
              setInput(v);
              syncPalettesOnChange(v); // 三面板（@/「/」/$#）开关态机=D114 批4 单点
            }}
            onBeforeInput={onBeforeInputGuard}
            onPasteGuard={onPasteGuard}
            onCompositionGuard={onCompositionGuard}
            onCompositionRange={setCompRangeGuarded}
            onCompositionEndGuard={onCompositionEndGuard}
            onSelectGuard={onSelectGuard}
            onKeyDown={(e) => {
              // token 原子性 keydown 前奏（字符键钉尾/←→ 跨 token/组合复位/退格整删）——D114 批3 单点
              if (groupTokenKeydownPrologue(e, { input, guardSpans, composingRef, setInput, inputRef })) return;
              // 三面板键链（@成员/「/」命令/$#引用,D114 批4 单点）：消费即短路;未消费 Enter=发送（主对话同款）
              if (paletteKeyDown(e)) return;
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            belowInput={
              <>
                {replyTo !== null && (
                  <div className="sx-group-reply">
                    <span className="composer-pill">
                      <CornerUpLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span className="pill-label">{replyTo.preview}</span>
                    </span>
                    <button type="button" className="sx-iconbtn" aria-label="cancel reply" onClick={() => setReplyTo(null)}><X size={14} /></button>
                  </div>
                )}
                {error !== '' && <div className="sx-img-hint warn" role="alert">{error}</div>}
                {hint !== '' && <div className="sx-img-hint" role="status">{hint}</div>}
                {/* @ 用法说明改由占位常驻（2026-11-28 四轮裁定「占位常驻为 使用 @ 选择成员…」）,
                    卡内提示行退役 */}
              </>
            }
            footLeft={
              // pill 簇（D114 批6 拆分件）：权限/模型弹层+发送钮——modeLabel/modelLabel 派生随件,
              // settingsPop 开关态权威留宿主（外点收口 effect 消费）
              <GroupComposerPills
                side="left"
                mode={mode}
                setMode={setMode}
                effort={effort}
                setEffort={setEffort}
                models={models}
                model={model}
                setModel={setModel}
                sending={sending}
                input={input}
                images={images}
                send={send}
                settingsPop={settingsPop}
                setSettingsPop={setSettingsPop}
                setPlusOpen={setPlusOpen}
                setMentionOpen={setMentionOpen}
              />
            }
            footRight={
              <GroupComposerPills
                side="right"
                mode={mode}
                setMode={setMode}
                effort={effort}
                setEffort={setEffort}
                models={models}
                model={model}
                setModel={setModel}
                sending={sending}
                input={input}
                images={images}
                send={send}
                settingsPop={settingsPop}
                setSettingsPop={setSettingsPop}
                setPlusOpen={setPlusOpen}
                setMentionOpen={setMentionOpen}
              />
            }
            overlays={
              <>
                {plusOpen && (
                  <ComposerPlusPanel
                    conn={conn}
                    excludeCommands={SUNX_EXCLUDED_COMMANDS}
                    extraCommands={SUNX_GROUP_COMMANDS}
                    atHint={t('Group members', '群成员')}
                    onInsert={(text) => {
                      setInput((v) => `${v}${v === '' || v.endsWith(' ') ? '' : ' '}${text}`);
                      setPlusOpen(false);
                    }}
                    onAttachImages={(files) => { void addImages(files); setPlusOpen(false); }}
                  />
                )}
                {mentionOpen && (
                  <div className="proj-pop sx-group-palette" role="menu">
                    {/* 筛选行退役（2026-11-28 三轮裁定「去掉筛选成员行,有下侧通过 @ 后自动筛选」）：
                        mentionQuery 已由输入框 @ 令牌派生,行内输入即活滤 */}
                    <div className="proj-rows-scroll">
                      {/* 键盘游标（2026-11-28 六轮「@ 支持上下选择」）：0=全体成员行,1..n=成员;
                          活行高亮+hover 同步+nearest 滚动跟随 */}
                      <button
                        ref={mentionActive === 0 ? mentionActiveRef : undefined}
                        type="button"
                        role="menuitem"
                        className={`sx-menuitem${mentionActive === 0 ? ' sx-menuitem-active' : ''}`}
                        onMouseEnter={() => setMentionActive(0)}
                        onClick={addAll}
                      >
                        <Users size={14} strokeWidth={1.75} aria-hidden="true" /> {t('All members', '全体成员')}
                      </button>
                      {mentionCandidates.map((member, i) => (
                        <button
                          key={member.id}
                          ref={mentionActive === i + 1 ? mentionActiveRef : undefined}
                          type="button"
                          role="menuitem"
                          className={`sx-menuitem${mentionActive === i + 1 ? ' sx-menuitem-active' : ''}`}
                          onMouseEnter={() => setMentionActive(i + 1)}
                          onClick={() => addMention(member)}
                        >
                          <SunxIcon size={14} /> {member.name}
                          <span className="sx-group-muted">
                            {member.awaiting === true ? t('awaiting input', '等待回答') : member.running ? t('running', '运行中') : member.live ? t('idle', '空闲') : t('not open', '未打开')}
                          </span>
                        </button>
                      ))}
                    </div>
                    {mentionCandidates.length === 0 && <div className="proj-empty">{t('No members', '暂无成员')}</div>}
                  </div>
                )}
                {/* $/# 引用面板（2026-11-28 三轮裁定「# $ 也要提示和 chip」）：主对话 RefPalette
                    同件——$ 成员/# 团队,选中插名称 token,输入框 chip 高亮+发送期还原 id */}
                {refPal !== null && refItems !== null && (
                  <RefPalette
                    items={refItems}
                    emptyHint={refEntries.agents.length === 0 && refEntries.teams.length === 0
                      ? t('No registered sub-agents or teams yet — reference here with $ or #', '尚无在册子智能体/团队 — 可在此 $ 引用 / # 拉队')
                      : t('No matching entry', '无匹配条目')}
                    active={Math.max(0, Math.min(refActive, refItems.length - 1))}
                    onHover={setRefActive}
                    onPick={pickRef}
                  />
                )}
                {/* 「/」面板（2026-11-27 二轮裁定）：主对话 CommandPalette 同件——命令/技能
                    分组+双语说明+↑↓/Tab 键链；群控制命令并入、/plan 排除；外点收口闸 slashHidden */}
                {slashItems !== null && !slashHidden && (
                  <CommandPalette items={slashItems} active={slashActive} onHover={setCmdActive} onPick={pickSlash} />
                )}
              </>
            }
            onInputClick={onInputClick}
          />
        </div>
      </div>

      {/* Sunx 面板（2026-11-27 用户裁定）：右侧栏复用 SUNX 总览页（D114 批5 拆分件,
          宽度态/拖宽件随件走）；与查询侧栏互斥由顶栏钮与本页 effect 编排。 */}
      {sunxPanelOpen && (
        <GroupSunxPanel
          conn={conn}
          groupId={groupId}
          onClose={() => setSunxPanelOpen(false)}
          onOpenMember={onOpenMember}
          onOpenSession={onOpenSession}
        />
      )}

      {/* 查询侧栏（D114 批5 拆分件）：关键词活滤/命中列/宽度态随件走,命中定位经 revealSeq
          回宿主（高亮 activeSeq 宿主持有）；聚焦定时器随挂载自管。 */}
      {searchOpen && (
        <GroupSearchPanel
          conn={conn}
          groupId={groupId}
          onClose={onSearchClose}
          onError={onError}
          revealSeq={revealSeq}
          activeSeq={activeSeq}
        />
      )}

      {/* 三对话框（D114 批6 拆分件）：改名 portal/新建 SUNX/灯箱——开关态权威留宿主 */}
      <GroupDialogs
        nameOpen={nameOpen}
        setNameOpen={setNameOpen}
        nameDraft={nameDraft}
        setNameDraft={setNameDraft}
        rename={rename}
        newSunxOpen={newSunxOpen}
        setNewSunxOpen={setNewSunxOpen}
        conn={conn}
        groupId={groupId}
        onClose={onClose}
        onOpenSession={onOpenSession}
        lightbox={lightbox}
        setLightbox={setLightbox}
      />
      {/* 群气泡圈选操作条（2026-11-28 三轮裁定「气泡中也要支持选中文本后显示 添加到会话+复制」）：
          主对话 SelActionsOverlay 同件——选区非空浮出,token 铸 ⟦文本片段⟧ 落群 composer 折芯片 */}
      <SelActionsOverlay
        containerRef={scrollRef}
        insertLabel={t('Add to chat', '添加到会话')}
        onInsert={(token, content) => {
          // 片段入群 composer（2026-11-28 十一轮沿普通会话链路）：token→私有账本,全局注册表
          // 落地即清（内容只存本面账本,跨面同键不再串内容）,再追加进输入
          if (content !== undefined && content !== '') {
            refLedgerRef.current.set(token, content);
            refContentRegister(token, content);
            refContentConsume(token);
          }
          setInput((v) => (v.trim() === '' ? token : `${v.replace(/\s+$/, '')} ${token}`));
          window.setTimeout(() => inputRef.current?.focus(), 0);
        }}
      />
    </div>
  );
}
