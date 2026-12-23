import type { RewindOps, ToolProgress } from './chat-types';
import type { ComposerEnv } from './edit-composer';
import type { MouseEvent as ReactMouseEvent, MutableRefObject, ReactNode } from 'react';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { t } from '../../i18n';
import { zoomScale } from '../../ui-zoom';
import type { Connection } from '../../connection';
import { fmtTokens as fmtTokensShared, rAFConverge } from '../../ui-util';
import { groupEntriesByDay } from '../../chat-groups';
import type { ChatEntry, ChatRetryNotice } from '../../chat-reducer';
import { retryNoticeText } from './entry-notice';
import { isOfficeHiddenNotice, useUiMode } from '../../ui-mode';
import { useConciseMode } from '../../concise-mode';
import { SunxMark } from '../../sunx-icon';
import { WelcomeLogo } from '../../components/welcome-logo';
import { platformMeta } from '../../channel-platforms';
import { useUsageStats } from '../../usage-stats';
import { dayUnitSpans, firstUnitAt, prefixOffsets, reuseUnchangedSpans, sliceRange, unitEstimate, unitExtent, unitIndexOfEntryOf } from './transcript-units';
import { rememberUnitHeight, unitHeightsFor } from './unit-heights';
import { anchorDelta, markProgBottom, unitAnchorAtTop } from './use-chat-scroll';
import { peekScrollAnchor } from './scroll-mem';
import { fileLabelOf, runningVerbOf } from './tool-entry-data';
import { ToolIcon } from './tool-entry-icon';
import { FileIcon } from '../../file-icon';
import type { UnitSpan } from './transcript-units';
function fmtTokens(n: number): string {
  return fmtTokensShared(n);
}

/** D48 尾部窗口:会话流只全量渲染尾部窗口条目,更早条目折叠为头部「显示更早」行渐进回放
 *  (对齐主仓 TUI tail-rewrite 上限口径;立项与切点回退设计见 docs/superpowers/plans/
 *  2026-10-23-messagelist-tail-window.md) */
const RENDER_WINDOW_DEFAULT = 80; // 「切会话不要卡,先进视口再平滑补齐」:入口窗口缩到视口级
// (原 600 条整表同步渲染=重会话进入即长帧),余量由下方空闲分批回放逐批补齐,上限不变
const RENDER_WINDOW_STEP = 300; // 手动回放步进(「显示更早」钮/滚顶回放,用户显式动作取大批)
// 空闲回放步进(批小让主线程,交互可抢占;上限仍 600)。
// 「回放速度快一些,跨度小一些」:60→24 缩跨度(单批挂载量≈1/2.5),调度 timeout 500→150、
// setTimeout 兜底 64→32 提频——总填速反升(24 行/150ms≈160 行/s > 60 行/500ms),视觉由
// 大块跳变变平滑渐进
const RENDER_WINDOW_IDLE_STEP = 24;
export const RENDER_WINDOW_MAX = 600; // 空闲回放天花板(沿旧入口窗口预算);超出部分仍走手动/滚顶回放
/** 4A-6 空集单点:liveRunSegs 未折叠面恒返本值(引用稳定)——流式逐帧 new Set 会换新 renderUnit,
 *  击穿 UnitView memo(整窗历史块逐帧全量重渲) */
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

/** 4B-1 结构层签名单点:折叠集(hiddenKeys/collapsedRuns)的紧凑签名。两集均为引用稳定的小
 *  Set(useChatFold useMemo/useState)——签名只在引用换新时重算一次(调用面 ref 守卫),流式
 *  期 O(1) 直通;structureKey 由它派生,集内容变化必换签名 */
function setSignature(set: ReadonlySet<string>): string {
  if (set.size === 0) return '';
  return Array.from(set).sort().join(',');
}

/** 结构层数据形态(4B-1 两层模型):结构键翻面时全量构建,纯内容帧(流式 token/thinking)时
 *  仅尾槽补丁;dayGroups/units/三表/前缀和全部可跨帧复用引用 */
interface DayGroup { key: string; label: string; entries: ChatEntry[] }
interface TranscriptModel {
  entries: ChatEntry[]; // 本次构建/补丁所对齐的 visible 快照
  dayGroups: DayGroup[];
  units: UnitSpan[];
}

/** 虚拟窗口旁路闸(结构性改造):jsdom 无布局(clientHeight=0 / gBCR 全零),切片模型
 *  无从测量——整窗逐块直渲(测试面语义不变);真浏览器(Chromium/Electron)走虚拟窗口 */
const LAYOUT_FREE = typeof window !== 'undefined' && typeof window.navigator !== 'undefined' && /jsdom/i.test(window.navigator.userAgent);
/** 视口上下各多挂一屏内容(滚动提前就位,避免白块;估算误差由实测回钉吸收) */
const VIRTUAL_OVERSCAN = 900;
/** 切片滞回安全边:视口离已挂载覆盖区边界还剩这么多 px 时不重算切片 */
const RANGE_EDGE_MARGIN = 240;
import { ChatEntryView, CommandEntryView, isCommandEntry, RunEntryView, ThinkingEntryView, UserEntryView } from './EntryViews';
import { ToolEntryView } from './ToolEntry';
import { ToolSegBlock } from './ToolGroups';
import { useViewScope } from './row-view-memory';
import { ChatRail } from './ChatRail';
import { isMidRunInsert } from './use-chat-fold';

/** 会话流列表:空态/按日分组/段折叠聚合
 *  (ToolSegBlock)/run·user·assistant 行派发/运行状态行。滚动容器 ref 与贴底旁路 ref 留宿主
 *  (归底 effects 消费),onScroll 存档逻辑留宿主经 props 注入;tool 行全走 entry
 *  字段(callIdOf 寻址注入保留)。 */
export interface MessageListProps {
  readonly entries: ChatEntry[];
  /** P1 派生冻结键(chat.structureVersion/seedGen 直穿):日分组骨架 memo 依赖,见组件内 daySkeleton */
  readonly structureVersion: number;
  readonly seedGen: number;
  readonly hiddenKeys: ReadonlySet<string>;
  readonly callIdOf: (entry: ChatEntry) => string | undefined;
  readonly conn: Connection;
  readonly sessionId: string;
  /** 图片落盘引用解析根(images-cache 裁定;缺省=引用原样不解析) */
  readonly root?: string;
  /** 待办行点击定位:打开待办页签+定位对应卡 */
  readonly onOpenTodos?: (todos: Array<{ text: string; status: string }>, title?: string) => void;
  readonly onOpenFile?: (p: string) => void;
  readonly onOpenDiff?: (callId: string, p: string) => void;
  readonly onOpenAgent?: (label: string, agentTitle: string, task?: string, activityKey?: string) => void;
  readonly onOpenTask?: (ref: string) => void;
  readonly taskNameOf: (id: string) => string;
  /** 后台任务 id → 子智能体(办公模式等待行链接转录页;use-chat-derived taskAgentResolverOf) */
  readonly taskAgentOf?: (id: string) => import('./tool-entry-data').TaskAgentRef | undefined;
  readonly teamNameOf?: (ref: string) => string;
  readonly teams?: readonly { teamId: string; name: string }[];
  readonly collapsedRuns: ReadonlySet<string>;
  readonly toggleRun: (key: string) => void;
  /** 编辑卡重发回调(可选,Sunx 置空收编辑入口:undefined=气泡 Edit 钮不渲染) */
  readonly submitText?: (text: string, images?: string[]) => Promise<void>;
  /** 跨 Sunx 来源行跳转:user 气泡来源行点击 → attachSunx 打开该实例并定位发送轮
   *  (runSeq;未配=只读) */
  readonly onOpenSunx?: (journalId: string, runSeq?: number) => void;
  /** 发送方视角目标气泡跳转：send_sunx_messages 行目标名点击 → 目标会话该条气泡 */
  readonly onOpenSunxBubble?: (journalId: string, text: string) => void;
  /** 跨 Sunx 归因定位请求(「和左侧刻度一样,定位到轮次就可以」):key=k<runSeq> 的条目；
   *  落点复用刻度跳转单点(revealEntry 扩窗 + rAFConverge 收敛,无闪光)；消费后 onRevealDone 清信号 */
  readonly revealRequest?: { key: string; nonce: number } | null;
  readonly onRevealDone?: () => void;
  readonly rewindOps?: RewindOps;
  readonly composerEnv?: ComposerEnv;
  readonly runFooterByEntry: ReadonlyMap<string, ChatEntry>;
  /** 会话级操作错误上抛(轮末产物卡 OpenSplit/openInEditor 错误条同通道;可选防测试桩免配) */
  readonly onOpError?: (err: unknown) => void;
  /** 轮末产物卡「产物库」链接通道(spec §4) */
  readonly onOpenArtifacts?: () => void;
  readonly onOpenWeb?: (url: string) => void;
  readonly onRunInTerminal?: (command: string) => void;
  readonly onEntryOpenDiff: (p: string) => void;
  readonly onEntryRestore: (p: string) => void;
  /** 轮次 checkpoint 通道:改动条文件名开本轮 diff 页签 / 前像回写撤销 */
  readonly onOpenTurn?: (run: number, path: string) => void;
  readonly onTurnRestore?: (run: number, paths: string[]) => Promise<Array<{ path: string; ok: boolean; stale?: boolean; noCheckpoint?: boolean }>>;
  readonly onFork?: (runKey: string) => void;
  /** fork 分界横幅回父会话(横幅=合成 notice 条目由 ChatEntryView 专支渲染) */
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onEntryToggleClick: (e: ReactMouseEvent<HTMLDivElement>) => void;
  /** 气泡图片条点击 → lightbox(App 持 src 态) */
  readonly onOpenImage?: (src: string) => void;
  readonly chatScrollRef: MutableRefObject<HTMLElement | null>;
  readonly onScroll: (e: { currentTarget: HTMLElement }) => void;
  readonly onWheel: (e: { deltaY: number }) => void;
  /** G14.2xx 辅助对话空态文案(sidechat 页签) */
  readonly sideChat?: boolean;
  /** sunx 会话显示名:在场=空态欢迎语走 Sunx 分支(编排者口径,无技术细节) */
  readonly sunxName?: string;
  /** 通道域会话(「新会话提示改回欢迎页样式,图标随应用」):true=空态走
   *  通道 hero 分支(平台大图标+「新会话」)——journalId 命中绑定档由 Chat 层钩子判定 */
  readonly channelChat?: boolean;
  /** 通道平台(「不同应用不同图标」):空态大图标随应用;缺席=中性通道形 */
  readonly channelPlatform?: string;
  /** 后台补齐目标(卡顿根修):Chat 自 chatMem 注入上次展开宽度——**不是首帧窗口**
   *  (首帧恒入口窗 80,免同步重建整段历史的长帧),而是空闲 pump 的爬升上限;缺省=600 预暖
   *  (冷会话平滑补齐口径不变)。仅挂载读一次(Memo 比较器不列) */
  readonly initialRenderWindow?: number;
  /** 窗口变更上抛(Chat 收 ref 镜像,卸载随 chatMem 写回缓存):回放/手动步进每拍上报。
   *  Chat 侧 useCallback 恒稳,memo 比较器不列 */
  readonly onRenderWindowChange?: (n: number) => void;
  /** 贴底闩镜像(Chat 持有):false=用户在上方阅读态——窗口顶冻结(见 cut 计算处),流式追加
   *  不再推走正在读的行。缺省=贴底语义(测试桩/降级面) */
  readonly chatStickRef?: MutableRefObject<boolean>;
  /** 前台态(keep-alive):false=隐藏驻留座——空闲补齐 pump 停止(否则后台白挂条目,
   *  与前台滚动抢主线程=「正文滑动卡顿/一会划不动」),切回再续 */
  readonly active?: boolean;
  /** 虚拟窗口锚式恢复位:块 key + 块顶相对视口偏移(负值)。与 Chat 的距底存档互斥
   *  接管(有锚=skipRestore);只读一次,应用后忽略 */
  readonly restoreAnchor?: { key: string; off: number };
  /** 高度表归档作用域(会话档键,同滚动存档):重挂命中上次实测高度,滚动条/恢复一次到位 */
  readonly heightScope?: string;
  readonly running: boolean;
  readonly liveSteps: number;
  readonly liveTokens: number;
  /** 生成期写入进度(tool-args 帧投影):write/edit 在途行数流区进度行,按调用逐条(同轮 N 个
   *  调用即 N 行)——真实工具行出牌即替换(Chat 持态,tool-call/model-end/done 清);缺省=不渲染 */
  readonly toolProgresses?: ToolProgress[];
  /** 模型请求自动重连指示（model-retry 帧投影；瞬态，恢复后清空） */
  readonly retry?: ChatRetryNotice;
}

/** 虚拟块视图(滑动去重渲):滚动期 unit 对象与 renderUnit 回调恒稳(useCallback),
 *  React.memo 让已挂载块整段 bail-out;模型/折叠/流式换新回调时照常重渲(身份判等) */
const UnitView = memo(function UnitView({ unit, render, unitRef, claimEnter, live }: {
  unit: UnitSpan;
  render: (u: UnitSpan) => ReactNode;
  unitRef: (el: HTMLDivElement | null) => void;
  /** 入场认领:只在**本实例挂载**时问一次,结果存进 state——切片换界重挂的块
   *  已在宿主登记,认领返回 false 不重放动画;同一实例后续重渲沿用初值,属性不掉、动画不被
   *  流式更新打断 */
  claimEnter: (key: string) => boolean;
  /** 在途轮块(「工具思考行运行态时调亮一点,和展开时一个亮度」):
   *  该轮工具/思考/聚合头/折叠行统一 secondary 字档(app.css .chat-unit-live) */
  live: boolean;
}): JSX.Element {
  const [enter] = useState(() => claimEnter(unit.key));
  return (
    <div className={`chat-unit${live ? ' chat-unit-live' : ''}`} data-unit-key={unit.key} data-enter={enter ? '' : undefined} ref={unitRef}>
      {render(unit)}
    </div>
  );
});

/** 通道会话空态(「改回欢迎页样式,图标随应用」):平台大图标占 logo 位,
 *  标语=新会话;首条消息后生成会话名,侧栏标题随之归位 */
function ChannelEmpty({ platform }: { platform?: string }): JSX.Element {
  const ChannelIcon = platformMeta(platform).Icon;
  return (
    <div className="chat-empty chat-empty-welcome chat-empty-channel" aria-label="chat empty">
      <ChannelIcon size={72} strokeWidth={1.25} className="chat-empty-mark" />
      <h1 className="welcome-tagline">{t('New session', '新会话')}</h1>
    </div>
  );
}

/** 虚拟窗探针(默认关;localStorage 'sunshinex.vlist-probe'='1' 开启):白屏/跳动实机排查用——
 *  覆盖补挂触发时打一行(模型总高 vs 真实 scrollHeight、挂载区真实上下缺口、窗口、贴底态),
 *  ≤2 行/秒。关时零成本(一次惰性读) */
let probeOn: boolean | null = null;
let probeAt = 0;
function vlistProbe(o: Record<string, number | boolean | string>): void {
  if (probeOn === null) {
    try {
      probeOn = localStorage.getItem('sunshinex.vlist-probe') === '1';
    } catch {
      probeOn = false;
    }
  }
  if (probeOn !== true) return;
  const now = performance.now();
  if (now - probeAt < 500) return;
  probeAt = now;
  // eslint-disable-next-line no-console
  console.log('[vlist]', o);
}

/** 会话流列表(结构:虚拟窗口)——窗口内条目经 dayUnitSpans 切成「块」,只挂视口
 *  ±overscan 的块,上下 spacer 占位;块高实测表 + 前缀和,阅读位按块坐标锚定。jsdom(无布局)
 *  旁路为整窗逐块直渲(测试面语义不变)。 */
export function MessageList(props: MessageListProps): JSX.Element {
  const usageOn = useUsageStats(); // 用量统计开关:关=运行状态行隐步数+tokens
  // P1 回调稳定化:宿主回调面(callIdOf/onOpen*/taskNameOf/toggleRun/submitText/onEntry*/onFork)
  // 经 propsRef 取用(见下方稳定化块),解构只留渲染直读面
  // onEntryToggleClick 经 propsRef 稳定回调消费(onEntryToggleClickStable),解构面不再直取
  const { entries, structureVersion, seedGen, hiddenKeys, conn, sessionId, root, collapsedRuns, runFooterByEntry, chatScrollRef, onScroll, onWheel, running, liveSteps, liveTokens, toolProgresses, retry, sideChat, sunxName, channelChat, channelPlatform, onOpenImage, onOpenWeb } = props;
  /** 视图展开态记忆作用域(虚拟窗重挂续态;实例隔离) */
  const viewScope = useViewScope(sessionId);
  const concise = useConciseMode();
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
  /** P1 回调稳定化(Task 3):宿主回调 ref 镜像 + 零依赖稳定包装——行组件 memo 判等的回调引用
   *  逐渲染恒定;宿主重装配/会话切换由 ref 取最新(免闭包陈旧,对齐 App.tsx sessionRef 手法)。
   *  opt():可选回调底层缺省时透传 undefined——行组件按「prop 在场」分支渲染(如 spawn 行
   *  onOpenAgent 在场才出链接),包装恒函数会伪造在场;两分支引用各自恒定,memo 判等不破 */
  const propsRef = useRef(props);
  propsRef.current = props;
  const opt = <T,>(wrapper: T, raw: T | undefined): T | undefined => (raw === undefined ? undefined : wrapper);
  const onOpenFileStable = useCallback((p: string) => propsRef.current.onOpenFile?.(p), []);
  const onOpenDiffStable = useCallback((callId: string, p: string) => propsRef.current.onOpenDiff?.(callId, p), []);
  /** 折叠开合点击时间戳(收合动画分流用,见 ToolSegBlock data-instant):捕获层记一次再透传 */
  const lastFoldClickRef = useRef(0);
  const onEntryToggleClickStable = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    lastFoldClickRef.current = performance.now();
    propsRef.current.onEntryToggleClick(e);
  }, []);
  const onOpenAgentStable = useCallback((label: string, agentTitle: string, task?: string, activityKey?: string) => propsRef.current.onOpenAgent?.(label, agentTitle, task, activityKey), []);
  const onOpenTaskStable = useCallback((ref: string) => propsRef.current.onOpenTask?.(ref), []);
  const onForkStable = useCallback((runKey: string) => propsRef.current.onFork?.(runKey), []);
  /** 可选回调在场判定同样走 ref(getter 零依赖稳定;返回值=包装或 undefined,两支引用各自恒定) */
  const onOpenFileOpt = useCallback(() => opt(onOpenFileStable, propsRef.current.onOpenFile), [onOpenFileStable]);
  const onOpenDiffOpt = useCallback(() => opt(onOpenDiffStable, propsRef.current.onOpenDiff), [onOpenDiffStable]);
  const onOpenAgentOpt = useCallback(() => opt(onOpenAgentStable, propsRef.current.onOpenAgent), [onOpenAgentStable]);
  const onOpenTaskOpt = useCallback(() => opt(onOpenTaskStable, propsRef.current.onOpenTask), [onOpenTaskStable]);
  const onForkOpt = useCallback(() => opt(onForkStable, propsRef.current.onFork), [onForkStable]);
  const onOpenSessionStable = useCallback((sid: string) => propsRef.current.onOpenSession?.(sid), []);
  const onOpenSessionOpt = useCallback(() => opt(onOpenSessionStable, propsRef.current.onOpenSession), [onOpenSessionStable]);
  const taskNameOfStable = useCallback((id: string) => propsRef.current.taskNameOf(id), []);
  const taskAgentOfStable = useCallback((id: string) => propsRef.current.taskAgentOf?.(id), []);
  const teamNameOfStable = useCallback((ref: string) => propsRef.current.teamNameOf?.(ref) ?? ref, []);
  const teamNameOfOpt = useCallback(() => opt(teamNameOfStable, propsRef.current.teamNameOf), [teamNameOfStable]);
  const callIdOfStable = useCallback((e: ChatEntry) => propsRef.current.callIdOf(e), []);
  const toggleRunStable = useCallback((key: string) => propsRef.current.toggleRun(key), []);
  // 图片随行二参必须透传(编辑卡重发原图);类型面用 unknown[] 收口——
  // UserEntryView 声明 string[]、ChatEntryView 声明 File[](历史口径),单签名不收则两处不可赋值
  const submitTextStable = useCallback((text: string, ...rest: unknown[]): Promise<void> => {
    const send = propsRef.current.submitText;
    if (send === undefined) return Promise.resolve(); // sunx=编辑链整闭(不可达兜底)
    return send(text, rest[0] as string[] | undefined);
  }, []);
  // 编辑重发面随可选 submitText 缺席收口(Sunx 编辑入口关闭):undefined=气泡 Edit 钮不渲染
  const onSendArg = props.submitText !== undefined ? submitTextStable : undefined;
  // 跨 Sunx 来源行跳转:同可选收口——未配=来源行只读不跳
  const onOpenSunxStable = useCallback((jid: string, runSeq?: number) => propsRef.current.onOpenSunx?.(jid, runSeq), []);
  const onOpenSunxBubbleStable = useCallback((jid: string, text: string) => propsRef.current.onOpenSunxBubble?.(jid, text), []);
  const onOpenSunxArg = props.onOpenSunx !== undefined ? onOpenSunxStable : undefined;
  const onOpenSunxBubbleArg = props.onOpenSunxBubble !== undefined ? onOpenSunxBubbleStable : undefined;
  const onEntryOpenDiffStable = useCallback((p: string) => propsRef.current.onEntryOpenDiff(p), []);
  const onEntryRestoreStable = useCallback((p: string) => propsRef.current.onEntryRestore(p), []);
  const onOpenTurnStable = useCallback((run: number, path: string) => propsRef.current.onOpenTurn?.(run, path), []);
  const onTurnRestoreStable = useCallback((run: number, paths: string[]) => propsRef.current.onTurnRestore?.(run, paths) ?? Promise.resolve([]), []);
  const onOpenTurnOpt = useCallback(() => opt(onOpenTurnStable, propsRef.current.onOpenTurn), [onOpenTurnStable]);
  const onTurnRestoreOpt = useCallback(() => opt(onTurnRestoreStable, propsRef.current.onTurnRestore), [onTurnRestoreStable]);
  /** 单位渲染面(结构性改造):「按块渲染」——
   *  虚拟窗口只对挂载块调 renderUnit;jsdom/无布局回退整窗逐块直渲(测试面语义不变)。
   *  回调全部走稳定化包装,行组件 memo 判等面不破 */
  const onOpenFileArg = onOpenFileOpt();
  const onOpenDiffArg = onOpenDiffOpt();
  const onOpenAgentArg = onOpenAgentOpt();
  const onOpenTaskArg = onOpenTaskOpt();
  const teamNameOfArg = teamNameOfOpt();
  const onOpenTurnArg = onOpenTurnOpt();
  const onTurnRestoreArg = onTurnRestoreOpt();
  const onForkArg = onForkOpt();
  const onOpenSessionArg = onOpenSessionOpt();
  const renderTool = useCallback((e2: ChatEntry) => (
    <ToolEntryView
      key={e2.key}
      entry={e2}
      conn={conn}
      sessionId={sessionId}
      viewScope={viewScope}
      callId={callIdOfStable(e2)}
      root={root}
      onOpenFile={onOpenFileArg}
      onOpenDiff={onOpenDiffArg}
      onOpenAgent={onOpenAgentArg}
      onOpenTask={onOpenTaskArg}
      onOpenTodos={props.onOpenTodos}
      onOpenArtifacts={props.onOpenArtifacts}
      taskNameOf={taskNameOfStable}
      taskAgentOf={taskAgentOfStable}
      teamNameOf={teamNameOfArg}
      teams={props.teams}
      onOpenSunxBubble={onOpenSunxBubbleArg}
    />
  ), [conn, sessionId, viewScope, callIdOfStable, root, onOpenFileArg, onOpenDiffArg, onOpenAgentArg, onOpenTaskArg, props.onOpenTodos, props.onOpenArtifacts, taskNameOfStable, taskAgentOfStable, teamNameOfArg, props.teams, onOpenSunxBubbleArg]);
  const renderThinking = useCallback((e2: ChatEntry) => <ThinkingEntryView key={e2.key} entry={e2} foldScope={viewScope} />, [viewScope]);
  const renderAssistant = useCallback((e2: ChatEntry) => <ChatEntryView key={e2.key} entry={e2} onOpenDiff={onEntryOpenDiffStable} onOpenTurn={onOpenTurnArg} onTurnRestore={onTurnRestoreArg} onOpenAgent={onOpenAgentArg} sideChat={sideChat} viewScope={viewScope} />, [onEntryOpenDiffStable, onOpenTurnArg, onTurnRestoreArg, onOpenAgentArg, sideChat, viewScope]);
  const renderFoldEntry = useCallback((e2: ChatEntry) => {
    if (e2.kind === 'user') {
      return (
        <UserEntryView
          key={e2.key}
          entry={e2}
          insert
          onSend={onSendArg}
          onOpenSunx={onOpenSunxArg}
          rewindOps={props.rewindOps}
          composerEnv={props.composerEnv}
          onOpenFile={onOpenFileArg}
          onOpenImage={onOpenImage}
          conn={conn}
          root={root}
          sideChat={sideChat}
          platform={channelPlatform}
          foldScope={viewScope}
        />
      );
    }
    return (
      <ChatEntryView
        key={e2.key}
        entry={e2}
        onOpenDiff={onEntryOpenDiffStable}
        onOpenTurn={onOpenTurnArg}
        onTurnRestore={onTurnRestoreArg}
        onOpenAgent={onOpenAgentArg}
        onOpenFile={onOpenFileArg}
        sideChat={sideChat}
        conn={conn}
        sessionId={sessionId}
        viewScope={viewScope}
        root={root}
        onOpError={props.onOpError}
        onOpenWeb={onOpenWeb}
        onRunInTerminal={props.onRunInTerminal}
        onOpenArtifacts={props.onOpenArtifacts}
      />
    );
  }, [onSendArg, onOpenSunxArg, props.rewindOps, props.composerEnv, onOpenFileArg, onOpenImage, conn, sessionId, viewScope, root, props.onOpError, onOpenWeb, props.onRunInTerminal, props.onOpenArtifacts, onEntryOpenDiffStable, onOpenTurnArg, onTurnRestoreArg, onOpenAgentArg, sideChat]);
  /** 切点回退:cut 落在 run 折叠隐区(Worked 头后的隐藏行)会劈开折叠组——回退到首个非隐藏边界,
   *  折叠组随头完整保留 */
  /** 窗口顶冻结(「运行中滚到上面时不时跳到底部」根因①):cut=entries.length-
   *  visibleCount 随流式追加前移,正在读的行不断从窗口顶掉出,视口被逐步拽向底部。非贴底(stick
   *  =false)期间冻结窗口顶——追加条目只落在窗口尾内,阅读位纹丝不动;回贴底(发送回显 stick=true)
   *  恢复窗口跟随尾部。冻结值与回放互取 min:空闲回放/手动步进仍向上揭示 */
  const stick = props.chatStickRef !== undefined ? props.chatStickRef.current : true;
  const cutLive = Math.max(0, entries.length - visibleCount);
  const prevStickRef = useRef(true);
  const cutFrozenRef = useRef<number | null>(null);
  if (prevStickRef.current !== stick) {
    prevStickRef.current = stick;
    cutFrozenRef.current = stick || entries.length === 0 ? null : cutLive; // 空态不锁(种子未落),锁 0=窗口全开
  } else if (!stick && cutFrozenRef.current === null && entries.length > 0) {
    cutFrozenRef.current = cutLive; // 挂载即阅读态(存档恢复路径):条目到位当拍锁窗
  }
  const frozen = cutFrozenRef.current;
  let cut = frozen !== null ? Math.min(frozen, cutLive) : cutLive;
  if (cut > 0) {
    while (cut > 0 && hiddenKeys.has(entries[cut]!.key)) cut -= 1;
  }
  /** 尾部窗口只在无布局面(jsdom)保留(测试锚:入口 80/步进/回放/冻结);真浏览器=全量模型——
   *  虚拟窗口只挂视口切片,千条会话无需「显示更早」逐段解锁(结构性改造完全体) */
  const windowed = LAYOUT_FREE;
  const visible = useMemo(() => (windowed && cut > 0 ? entries.slice(cut) : entries), [windowed, entries, cut]);
  const hiddenCount = entries.length - visible.length;
  /** P1 派生冻结:日分组骨架 memo(区间切分随骨架缓存),成员数组 dayGroups 逐渲染按区间
   *  slice 重绑最新条目引用(流式尾行实时)——语义与逐帧全量分组等价,省去逐帧 Intl 构造。
   *  4B-1 起成员切片同样冻结(见 dayGroupsStruct/增量层),本 memo 保持原依赖 */
  const daySkeleton = useMemo(() => {
    const gs = groupEntriesByDay(visible);
    let start = 0;
    return gs.map((g) => {
      const s = { key: g.key, label: g.label, start, end: start + g.entries.length };
      start = s.end;
      return s;
    });
    // 依赖=骨架判据四元组(visible 的切分只随 sv/seedGen/visibleCount/hiddenKeys 变)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureVersion, seedGen, visibleCount, hiddenKeys]);
  /** 4B-1 结构签名(折叠集引用换新才重算签名,流式期 O(1)):structureKey=派生冻结主键 */
  const hiddenKeysSigRef = useRef<{ set: ReadonlySet<string>; sig: string } | null>(null);
  if (hiddenKeysSigRef.current === null || hiddenKeysSigRef.current.set !== hiddenKeys) hiddenKeysSigRef.current = { set: hiddenKeys, sig: setSignature(hiddenKeys) };
  const collapsedRunsSigRef = useRef<{ set: ReadonlySet<string>; sig: string } | null>(null);
  if (collapsedRunsSigRef.current === null || collapsedRunsSigRef.current.set !== collapsedRuns) collapsedRunsSigRef.current = { set: collapsedRuns, sig: setSignature(collapsedRuns) };
  const structureKey = `${structureVersion}|${seedGen}|${hiddenKeysSigRef.current.sig}|${collapsedRunsSigRef.current.sig}|c${concise ? 1 : 0}`;
  /** 结构层日分组(4B-1 冻结面):骨架区间切片只在结构键/骨架变化时重建,visible 经 ref 取
   *  当拍快照(流式帧 visible 换新引用但结构键恒定——memo 不重跑,切片留在补丁链上) */
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  /** 4B-1 fix 全量条目实时镜像(ChatRail 直穿):ref 对象引用恒定、.current 恒为最新 entries——
   *  ChatRail 整段 memo bail-out 期间悬停预览仍读到在途轮最新流式文本 */
  const entriesMirrorRef = useRef(entries);
  entriesMirrorRef.current = entries;
  const dayGroupsStruct = useMemo<DayGroup[]>(() => daySkeleton.map((s) => ({
    key: s.key,
    label: s.label,
    entries: visibleRef.current.slice(s.start, s.end),
  })), [daySkeleton, structureKey]);
  /** 虚拟窗口(结构性改造):窗口内条目按「块」挂载——只挂视口±overscan,上下 spacer
   *  占位;高度表实测优先/估算兜底,视口上方块高度变化同帧回钉 scrollTop(阅读位不动)。
   *  jsdom(无布局)整体旁路:整窗逐块直渲(测试面语义不变)。 */
  const [viewH, setViewH] = useState<number>(() => (LAYOUT_FREE ? 0 : Math.max(320, Math.round((typeof window === 'undefined' ? 800 : window.innerHeight) * 0.6))));
  const [range, setRange] = useState<{ first: number; last: number } | null>(null);
  const [heightVer, setHeightVer] = useState(0);
  const viewHRef = useRef(viewH);
  const rangeRef = useRef<{ first: number; last: number } | null>(range);
  rangeRef.current = range;
  /** 高度表=会话档持久表(重挂命中上次实测值;reference 即持久档,RO 写入直接落档) */
  const [heightsMap] = useState<Map<string, number>>(() => unitHeightsFor(props.heightScope ?? ''));
  const heightsRef = useRef<Map<string, number>>(heightsMap);
  const unitElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const offsetsRef = useRef<number[]>([0]);
  const unitIndexByKeyRef = useRef<Map<string, number>>(new Map());
  const unitIndexOfEntryRef = useRef<Map<string, number>>(new Map());
  const scrollTopRef = useRef(Number.MAX_SAFE_INTEGER); // 首帧贴底语义(恢复位由 Chat 的恢复效果随后写入)
  const unitsRef = useRef<UnitSpan[]>([]);
  /** 阅读态内容锚(虚拟窗口):视口顶所在块 key + 块顶相对视口的偏移。块序列/高度
   *  变化(扩窗上插、上方实测校正)后按新偏移回钉 scrollTop——索引平移不再靠元素锚(块可能未挂) */
  const anchorRef = useRef<{ key: string; off: number } | null>(null);
  /** 高度实测回钉的待应用增量(刻度跳转后回弹):applyPending 只累计、不即时写 scrollTop——
   *  滚动先于 React 提交新 spacer 会露出中间帧(整段可见内容上移)。统一在下方 layout effect
   *  (提交后、绘制前)应用:有阅读锚=按锚块**真实盒位移**回钉(估算校正不算位移);无锚才用本增量兜底 */
  const pendingAboveRef = useRef(0);
  /** 程序化落点代次(0=无落点收敛):落点由 landOnUnit 的实测收敛独占,回钉让路——两边同时
   *  按同一真实位移补差会把内容推两次;新落点递增代次,旧收敛循环见代次不符即自行退出 */
  const landingRef = useRef(0);
  const rafRef = useRef(0);
  const unitRoRef = useRef<ResizeObserver | null>(null);
  /** 滚动期暂存的高度实测(流式增长块停手后批量落账;滚动中改 spacer=每帧 Layout/Layerize。
   *  非流式块挂载即落账,见 RO callback 注) */
  const pendingHeightsRef = useRef<Map<string, number>>(new Map());
  const settleTimerRef = useRef<number | null>(null);
  /** 高度落账调度单点(RO/滚动两路共用;RO effect 挂载时写入) */
  const scheduleHeightsRef = useRef<() => void>(() => undefined);
  /** 立即落账入口(换界前冲刷待办;RO effect 挂载时写入) */
  const flushHeightsRef = useRef<(() => void) | null>(null);
  const office = useUiMode() === 'office';
  /** 日分组(块模型的组边界;结构层冻结——结构键不变时引用恒定,成员更新走增量补丁链) */
  /** 块序列(虚拟列表挂载单位;纯投影,不建 React 元素)。全量模型:千条会话每次渲染
   *  重切全部分组会吃掉流式预算——按组缓存(键=组序号/键/首末条目;折叠态变更整表清空),渲染期
   *  只做扁平化(O(组数)+数组引用拷贝)。
   *  流式/滑动去重渲:缓存命中还要校验成员条目引用逐位未变——span 对象是 UnitView
   *  memo 的身份指纹,末条正文流式增长时条目对象换新但缓存键不变,不重切=块被 memo 判等跳过,
   *  正文冻住。成员引用有变即重切该组(只有变化组付 O(n),其余组仍复用旧 span 对象)
   *  4B-1:重切进一步收敛为「结构层 memo(结构键翻面才全量)+ 增量尾槽补丁(纯内容帧只重切
   *  变更条目所在组)」,组缓存跨两层共用 */
  const spanCacheRef = useRef(new Map<string, UnitSpan[]>());
  const spanEntriesRef = useRef(new Map<string, readonly ChatEntry[]>());
  const spanHiddenRef = useRef(hiddenKeys);
  if (spanHiddenRef.current !== hiddenKeys) {
    spanHiddenRef.current = hiddenKeys;
    spanCacheRef.current.clear();
    spanEntriesRef.current.clear();
  }
  const spanConciseRef = useRef(concise);
  if (spanConciseRef.current !== concise) {
    spanConciseRef.current = concise;
    spanCacheRef.current.clear();
    spanEntriesRef.current.clear();
  }
  /** 单组切片(组缓存命中校验成员引用,未变组零重切):结构层与补丁层共用单点 */
  const spansForGroup = useCallback((gi: number, g: DayGroup): UnitSpan[] => {
    const cache = spanCacheRef.current;
    const entriesCache = spanEntriesRef.current;
    const last = g.entries[g.entries.length - 1];
    // 键只管分组身份(序号/日键/首末):成员集变化由下方条目引用逐位校验兜底——把
    // structureVersion/seedGen 也放进键,会让一次工具落账(结构变更)整表 miss,
    // 未变的组也跟着整组换 span/整组重渲;引用校验已覆盖插入/替换/切种
    const key = `${gi}:${g.key}:${g.entries.length}:${g.entries[0]?.key ?? ''}:${last?.key ?? ''}`;
    const oldSpans = cache.get(key);
    const oldEntries = entriesCache.get(key);
    let spans = oldSpans;
    if (spans !== undefined) {
      if (oldEntries === undefined || oldEntries.length !== g.entries.length) {
        spans = undefined;
      } else {
        for (let k = 0; k < g.entries.length; k += 1) {
          if (oldEntries[k] !== g.entries[k]) { spans = undefined; break; }
        }
      }
    }
    if (spans === undefined || spans.length === 0) {
      const fresh = dayUnitSpans(gi, g.entries, hiddenKeys, office, isCommandEntry, isOfficeHiddenNotice, concise);
      // 组重建但只有尾块变化时,未变块沿用旧 span 对象(UnitView memo bail-out)
      spans = oldSpans === undefined || oldEntries === undefined ? fresh : reuseUnchangedSpans(fresh, oldSpans, oldEntries, g.entries);
      cache.set(key, spans);
      entriesCache.set(key, g.entries);
    }
    return spans;
  }, [hiddenKeys, office, concise]);
  /** 组 → span 序号区间(补丁层定位该组在 units 中的落位;结构层构建时登记,补丁不越界) */
  const groupSpanRangeRef = useRef<Array<{ start: number; end: number }>>([]);
  const buildUnitsOf = useCallback((groups: readonly DayGroup[]): UnitSpan[] => {
    const out: UnitSpan[] = [];
    const ranges: Array<{ start: number; end: number }> = [];
    const live = new Set<string>();
    for (let gi = 0; gi < groups.length; gi += 1) {
      const g = groups[gi]!;
      const spans = spansForGroup(gi, g);
      live.add(`${gi}:${g.key}:${g.entries.length}:${g.entries[0]?.key ?? ''}:${g.entries[g.entries.length - 1]?.key ?? ''}`);
      ranges.push({ start: out.length, end: out.length + spans.length });
      for (let i = 0; i < spans.length; i += 1) out.push(spans[i]!);
    }
    const cache = spanCacheRef.current;
    const entriesCache = spanEntriesRef.current;
    if (cache.size > live.size * 2) {
      for (const k of cache.keys()) if (!live.has(k)) cache.delete(k);
      for (const k of entriesCache.keys()) if (!live.has(k)) entriesCache.delete(k);
    }
    groupSpanRangeRef.current = ranges;
    return out;
  }, [spansForGroup]);
  const unitsStruct = useMemo(() => buildUnitsOf(dayGroupsStruct), [buildUnitsOf, dayGroupsStruct]);
  /** 4B-1 两层模型接线:结构键翻面=整模型换新;纯内容帧(entries 换新引用、结构键恒定)=
   *  尾槽补丁(定位唯一变更槽——回扫比对,非尾槽/多槽=全量回退,零几何差异=零工作直通);
   *  补丁失败回退=按当拍骨架+visible 现算(组缓存共用,span 身份尽量保留)。快照/统计帧
   *  (usage/step:数组换新、元素引用全同)=零工作直通 */
  const modelCacheRef = useRef<TranscriptModel | null>(null);
  const modelKeyRef = useRef('');
  let dayGroups: DayGroup[];
  let units: UnitSpan[];
  let patchedUnitIdx = -1;
  /** 全量回退(结构层 memo 未随内容帧重跑的罕见形态):按当拍骨架+visible 现算(组缓存共用) */
  const fullRebuild = (): { dayGroups: DayGroup[]; units: UnitSpan[] } => {
    const groups = daySkeleton.map((s) => ({ key: s.key, label: s.label, entries: visible.slice(s.start, s.end) }));
    return { dayGroups: groups, units: buildUnitsOf(groups) };
  };
  if (modelKeyRef.current !== structureKey || modelCacheRef.current === null) {
    modelKeyRef.current = structureKey;
    modelCacheRef.current = { entries: visible, dayGroups: dayGroupsStruct, units: unitsStruct };
    dayGroups = dayGroupsStruct;
    units = unitsStruct;
  } else if (visible === modelCacheRef.current.entries) {
    const cached = modelCacheRef.current;
    dayGroups = cached.dayGroups;
    units = cached.units;
  } else {
    const cached = modelCacheRef.current;
    const prev = cached.entries;
    const n = visible.length;
    if (n !== prev.length) {
      // 长度变化(窗口回放切点位移等):全量回退
      const rebuilt = fullRebuild();
      dayGroups = rebuilt.dayGroups;
      units = rebuilt.units;
      modelCacheRef.current = { entries: visible, dayGroups, units };
    } else {
      // 等长:尾部回扫定位变更槽(槽 (i,n) 逐位相等):i<0=零变更统计帧(仅换快照直通);
      // i=n-1=恰尾槽变更(流式常态)→补丁;其余=多槽/中位变更(工具结果原位补图等)→全量回退
      let i = n - 1;
      while (i >= 0 && visible[i] === prev[i]) i -= 1;
      if (i < 0) {
        modelCacheRef.current = { ...cached, entries: visible }; // 零元素变更:仅换快照
        dayGroups = cached.dayGroups;
        units = cached.units;
      } else if (i === n - 1) {
        const patch = patchTailModel(cached, visible[n - 1]!);
        if (patch !== null) {
          dayGroups = patch.dayGroups;
          units = patch.units;
          patchedUnitIdx = patch.unitIdx;
          modelCacheRef.current = { entries: visible, dayGroups, units };
        } else {
          const rebuilt = fullRebuild();
          dayGroups = rebuilt.dayGroups;
          units = rebuilt.units;
          modelCacheRef.current = { entries: visible, dayGroups, units };
        }
      } else {
        const rebuilt = fullRebuild();
        dayGroups = rebuilt.dayGroups;
        units = rebuilt.units;
        modelCacheRef.current = { entries: visible, dayGroups, units };
      }
    }
  }
  /** 尾槽补丁(唯一变更槽=流式尾条):组内条目换新→该组重切(单组,组缓存复用其余 span)→
   *  units 数组槽位替换。三表/前缀和键序不变故上游复用;组块数意外变化即放弃(返回 null 回退) */
  function patchTailModel(cached: TranscriptModel, tail: ChatEntry): { dayGroups: DayGroup[]; units: UnitSpan[]; unitIdx: number } | null {
    const ui = unitIndexOfEntryRef.current.get(tail.key);
    if (ui === undefined) return null; // 不在任何块(office 隐藏等):交由回退分支
    const u = cached.units[ui];
    if (u === undefined) return null;
    const g = cached.dayGroups[u.group];
    const range = groupSpanRangeRef.current[u.group];
    if (g === undefined || range === undefined) return null;
    let idxInGroup = -1;
    for (let k = u.start; k < u.end; k += 1) {
      if (g.entries[k]!.key === tail.key) {
        idxInGroup = k;
        break;
      }
    }
    if (idxInGroup < 0) return null;
    const newGroupEntries = g.entries.slice();
    newGroupEntries[idxInGroup] = tail;
    const newGroups = cached.dayGroups.slice();
    newGroups[u.group] = { ...g, entries: newGroupEntries };
    const spans = spansForGroup(u.group, newGroups[u.group]!);
    if (spans.length !== range.end - range.start) return null; // 块数变化(遮蔽/折叠翻面):回退全量
    const newUnits = cached.units.slice();
    for (let k = 0; k < spans.length; k += 1) newUnits[range.start + k] = spans[k]!;
    if (newUnits[ui] === cached.units[ui]) return null; // span 未换新(内容面意外):回退保等价
    return { dayGroups: newGroups, units: newUnits, unitIdx: ui };
  }
  /** 补丁位镜像(offsets 尾段重算/派生集复用判据) */
  const patchedUnitIdxRef = useRef(patchedUnitIdx);
  patchedUnitIdxRef.current = patchedUnitIdx;
  /** 渲染期取组条目(renderUnit 回调不再以 dayGroups 身份为依赖——流式每帧 dayGroups
   *  换新会让回调换新→UnitView 全量重渲;组内容变化已由上方成员引用校验反映为 span 换新 */
  const dayGroupsRef = useRef(dayGroups);
  dayGroupsRef.current = dayGroups;
  /** 在途轮 key(末个 run 条目且 streaming):简洁模式「运行中折叠」只对该轮生效——折叠态下
   *  该轮段不加折叠层,末条工具/思考行按本来样子显示 */
  const liveRunKey = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const e = entries[i]!;
      if (e.kind === 'run') return e.streaming === true ? e.key : undefined;
    }
    return undefined;
  }, [entries]);
  /** 在途轮已被折叠(用户点了「运行中 …」行):该轮 seg 块走 runFolded 面 */
  const liveRunFolded = liveRunKey !== undefined && collapsedRuns.has(liveRunKey);
  /** 在途轮块集(run 条起、到下个 user 前):行亮度调档作用域(与折叠无关,只随运行态变)。
   *  4B-1 引用稳定化:集合只随「在途轮 key」或块序列结构翻面而变——尾槽补丁(span 换新键序
   *  不变)沿用旧 Set 引用,流式逐帧零重算 */
  const liveRunUnitKeysCacheRef = useRef<{ units: UnitSpan[]; key: string | undefined; set: ReadonlySet<string> } | null>(null);
  const liveRunUnitKeys = (() => {
    const c = liveRunUnitKeysCacheRef.current;
    if (c !== null && c.key === liveRunKey) {
      if (c.units === units) return c.set;
      const i = patchedUnitIdxRef.current;
      if (
        i >= 0 && i < units.length && c.units.length === units.length
        && (i === 0 || c.units[i - 1] === units[i - 1])
        && (i + 1 >= units.length || c.units[i + 1] === units[i + 1])
      ) {
        liveRunUnitKeysCacheRef.current = { ...c, units };
        return c.set;
      }
    }
    const out = new Set<string>();
    if (liveRunKey !== undefined) {
      let inRun = false;
      for (const u of units) {
        if (u.kind === 'run') inRun = u.key === liveRunKey;
        else if (u.kind === 'user') inRun = false;
        if (inRun) out.add(u.key);
      }
    }
    liveRunUnitKeysCacheRef.current = { units, key: liveRunKey, set: out };
    return out;
  })();
  /** 在途轮 seg 块集(4A-6 引用稳定化):未折叠面恒返 EMPTY_STRING_SET;折叠面键集不变沿用旧
   *  Set 引用(prev 逐位校验)——流式逐帧换新 Set 曾让 renderUnit 每帧换新,击穿 UnitView memo
   *  (整窗历史块逐帧全量重渲)。键集真变(折叠中该轮增/减段)才换新引用 */
  const liveRunSegsPrevRef = useRef<ReadonlySet<string>>(EMPTY_STRING_SET);
  const liveRunSegs = useMemo<ReadonlySet<string>>(() => {
    if (liveRunKey === undefined || !liveRunFolded) {
      liveRunSegsPrevRef.current = EMPTY_STRING_SET;
      return EMPTY_STRING_SET;
    }
    const out = new Set<string>();
    let cur: string | undefined;
    for (const u of units) {
      if (u.kind === 'run') cur = u.key;
      else if (u.kind === 'user') cur = undefined;
      else if (u.kind === 'seg' && cur === liveRunKey) out.add(u.key);
    }
    const prev = liveRunSegsPrevRef.current;
    if (prev.size === out.size) {
      let same = true;
      for (const k of out) if (!prev.has(k)) { same = false; break; }
      if (same) return prev;
    }
    liveRunSegsPrevRef.current = out;
    return out;
  }, [units, liveRunKey, liveRunFolded]);

  /** 4B-1 三表缓存(unitIndexByKey/unitIndexOfEntry/userUnitIdx):键=块键集与序——结构翻面
   *  (全量)才重建;尾槽补丁(span 换新、键序不变)沿用旧表引用,仅换缓存数组指纹;
   *  邻位校验(补丁槽前后引用逐位相等)守住复用前提 */
  const mapsCacheRef = useRef<{ units: UnitSpan[]; byKey: Map<string, number>; ofEntry: Map<string, number>; userIdx: number[] } | null>(null);
  let unitIndexByKey: Map<string, number>;
  let unitIndexOfEntry: Map<string, number>;
  let userUnitIdx: number[];
  const mapsCached = mapsCacheRef.current;
  const patchIdx = patchedUnitIdx;
  if (mapsCached !== null && mapsCached.units === units) {
    unitIndexByKey = mapsCached.byKey;
    unitIndexOfEntry = mapsCached.ofEntry;
    userUnitIdx = mapsCached.userIdx;
  } else if (
    mapsCached !== null && patchIdx >= 0 && mapsCached.units.length === units.length
    && mapsCached.units[patchIdx] !== units[patchIdx]
    && (patchIdx === 0 || mapsCached.units[patchIdx - 1] === units[patchIdx - 1])
    && (patchIdx + 1 >= units.length || mapsCached.units[patchIdx + 1] === units[patchIdx + 1])
  ) {
    mapsCacheRef.current = { ...mapsCached, units };
    unitIndexByKey = mapsCached.byKey;
    unitIndexOfEntry = mapsCached.ofEntry;
    userUnitIdx = mapsCached.userIdx;
  } else {
    unitIndexByKey = new Map(units.map((u, i) => [u.key, i] as const));
    unitIndexOfEntry = unitIndexOfEntryOf(units, dayGroups);
    const idxs: number[] = [];
    for (let i = 0; i < units.length; i += 1) if (units[i]!.kind === 'user') idxs.push(i);
    userUnitIdx = idxs;
    mapsCacheRef.current = { units, byKey: unitIndexByKey, ofEntry: unitIndexOfEntry, userIdx: userUnitIdx };
  }
  /** 用户气泡块序号(刻度加亮按模型二分:线所属轮=块顶≤判定线的最后一枚用户块) */
  const userUnitIdxRef = useRef(userUnitIdx);
  userUnitIdxRef.current = userUnitIdx;
  /** 刻度加亮模型反查(线=内容坐标;offsetsRef 同空间):不依赖挂载窗,长正文轮也不断档 */
  const activeUserKeyAt = useCallback((line: number): string | null => {
    const arr = userUnitIdxRef.current;
    const list = unitsRef.current;
    const off = offsetsRef.current;
    if (arr.length === 0) return null;
    let lo = 0;
    let hi = arr.length - 1;
    let hit = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((off[arr[mid]!] ?? 0) <= line) {
        hit = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (hit < 0) return null;
    return list[arr[hit]!]?.key ?? null;
  }, []);
  unitIndexByKeyRef.current = unitIndexByKey;
  unitsRef.current = units;
  unitIndexOfEntryRef.current = unitIndexOfEntry;
  const virtual = !LAYOUT_FREE && viewH > 0 && units.length > 0;
  const virtualRef = useRef(virtual);
  virtualRef.current = virtual;
  /** 前缀和(4B-1 增量层):结构翻面/高度落账=全量重算;尾槽补丁=仅自补丁位起重算尾段
   *  (heightVer 未变 ⇒ 前段高度表快照有效),前段偏移值逐位不变(earlier offsets untouched),
   *  流式尾条恰列尾时重算循环长度 1 */
  const offsetsCacheRef = useRef<{ units: UnitSpan[]; heightVer: number; arr: number[] } | null>(null);
  const offsets = useMemo(() => {
    const c = offsetsCacheRef.current;
    if (c !== null && c.heightVer === heightVer && c.units !== units) {
      const i = patchedUnitIdxRef.current;
      if (
        i >= 0 && i < units.length && c.units.length === units.length && c.units[i] !== units[i]
        && (i === 0 || c.units[i - 1] === units[i - 1])
        && (i + 1 >= units.length || c.units[i + 1] === units[i + 1])
      ) {
        const arr = c.arr.slice();
        let acc = arr[i]!;
        for (let k = i; k < units.length; k += 1) {
          const u = units[k]!;
          acc += unitExtent(u, heightsRef.current.get(u.key) ?? unitEstimate(u.kind, u.entryKind, u.est));
          arr[k + 1] = acc;
        }
        offsetsCacheRef.current = { units, heightVer, arr };
        return arr;
      }
    }
    const arr = prefixOffsets(units, heightsRef.current);
    offsetsCacheRef.current = { units, heightVer, arr };
    return arr;
  }, [units, heightVer]);
  offsetsRef.current = offsets;
  const totalH = offsets[units.length] ?? 0;
  /** 贴底窗向上加宽块数:贴底时渲染窗=模型尾部切片(流式增行
   *  必须同帧挂上,否则尾行晚一帧=原锯齿回归);若已挂块真实高不足一屏,视口上方会露出 spacer,
   *  ensureCovered 把该值 +k 让窗往上游扩几块。模型切片本身不动;离开贴底即复位 */
  const [stickWiden, setStickWiden] = useState(0);
  useEffect(() => {
    if (!stick) setStickWiden(0);
  }, [stick]);
  const stickTail = virtual && stick ? sliceRange(offsets, Math.max(0, totalH - viewH), viewH, VIRTUAL_OVERSCAN) : null;
  /** 本帧挂载区间:贴底=模型尾部切片+覆盖加宽(同帧跟流式);阅读态=已提交区间(滚动事件更新) */
  const rangeNow = virtual
    ? stickTail !== null
      ? { first: Math.max(0, stickTail.first - stickWiden), last: stickTail.last }
      : range ?? sliceRange(offsets, Math.max(0, Math.min(scrollTopRef.current, Math.max(0, totalH - viewH))), viewH, VIRTUAL_OVERSCAN)
    : null;
  const firstUnit = Math.min(rangeNow?.first ?? 0, Math.max(0, units.length - 1));
  const lastUnit = Math.min(rangeNow?.last ?? units.length, units.length);
  /** 贴底窗镜像:ensureCovered 量的是「屏上首末块」,贴底渲染绕过 range 时以本帧区间为准 */
  if (stickTail !== null && rangeNow !== null) rangeRef.current = rangeNow;
  /** 记阅读锚(回弹根修):锚块已挂载时记**真实盒位**——模型偏移含估算,
   *  实测校正只让模型追赶、不产生真实 DOM 位移;以估算坐标为锚会在下一次回钉时把误差再补一遍。
   *  模型所指块未挂载(模型误差:视口顶真实所在块与模型所指不符,或视口落在 spacer)退一级按 DOM
   *  实测记视口顶所在已挂块(回钉才有真实位移可量);已挂块全在视口顶之上才回落模型坐标 */
  const setReadingAnchor = (): void => {
    if (LAYOUT_FREE || !virtualRef.current) return;
    const el = chatScrollRef.current;
    if (el === null) return;
    const off = offsetsRef.current;
    const at = firstUnitAt(off, el.scrollTop);
    const uu = unitsRef.current[at];
    if (uu === undefined) return;
    const node = unitElsRef.current.get(uu.key);
    if (node !== undefined && node.isConnected) {
      anchorRef.current = { key: uu.key, off: (node.getBoundingClientRect().top - el.getBoundingClientRect().top) / zoomScale() };
      return;
    }
    anchorRef.current = unitAnchorAtTop(el) ?? { key: uu.key, off: (off[at] ?? 0) - el.scrollTop };
  };
  /** 阅读位回钉单点(块高实测 RO 回调与提交后 layout effect 共用):按锚块**真实盒位移**校正
   *  scrollTop,锚块未挂载返回 false(调用方走各自兜底)。为何不用「实测−模型」算术补差:挂载使
   *  可滚高度缩短、当前 scrollTop 越界时,浏览器在布局期已把 scrollTop 钳回合法区(视口内容已稳),
   *  再按差值补=二次补差,视口被推进上方 spacer——白屏一帧(实机:模型停在展开高 4000、折叠实测 28,
   *  钳位之后又补 −3972,视口顶露出 395px spacer);块间 flex gap 也不在高度模型内(每挂一块差 8px,
   *  换界即跳)。真实盒位移对两者都精确 */
  const pinReadingAnchor = (el: HTMLElement): boolean => {
    const a = anchorRef.current;
    if (a === null) return false;
    const node = unitElsRef.current.get(a.key);
    if (node === undefined || !node.isConnected) return false;
    const delta = anchorDelta(el, node, a);
    if (delta !== 0) {
      el.scrollTop += delta;
      scrollTopRef.current = el.scrollTop;
    }
    return true;
  };
  /** 视口覆盖补挂单点:量首末已挂块的真实盒位,视口没被
   *  已挂块铺满(上方缺口 fTop>0 / 下方缺口 lBot<clientHeight)就按模型偏移扩窗——只加块,
   *  **不改 scrollTop**(与用户滚动零对抗;内容真实位移由 RO 落账补偿)。补挂块随即实测落账,
   *  模型收敛后切片贴合真实排版,缺口自然消失。flush=true 用于滚动 rAF 内同帧提交;
   *  layout effect 内调用用 false(React 保证提交前绘制,且 flushSync 不得在生命周期内调用) */
  const ensureCovered = (flush: boolean): void => {
    if (LAYOUT_FREE || landingRef.current !== 0) return;
    const el = chatScrollRef.current;
    const rr = rangeRef.current;
    const unitsNow = unitsRef.current;
    const n = unitsNow.length;
    if (el === null || rr === null || n === 0 || rr.first >= rr.last) return;
    const h = el.clientHeight;
    if (h <= 0) return;
    const fU = unitsNow[rr.first];
    const lU = unitsNow[rr.last - 1];
    if (fU === undefined || lU === undefined) return;
    const fNode = unitElsRef.current.get(fU.key);
    const lNode = unitElsRef.current.get(lU.key);
    if (fNode === undefined || lNode === undefined || !fNode.isConnected || !lNode.isConnected) return;
    // 视觉/gBCR px ÷ zoomScale() = 本地布局 px(与 h/offsets/scrollTop 同空间;zoom≠1 防误判)
    const z = zoomScale();
    const cTop = el.getBoundingClientRect().top;
    const fTop = (fNode.getBoundingClientRect().top - cTop) / z;
    const lBot = (lNode.getBoundingClientRect().bottom - cTop) / z;
    // 上方缺口 fTop>0=视口上方有 spacer(白屏真源);下方只在**表尾之外还有块**时才算缺口——
    // 表尾之后的空白是 dock padding/自然尾部(运行行/尾垫),不是白屏,据此不会再无限补挂
    if (fTop <= 0 && (lBot >= h || rr.last >= n)) return;
    const off = offsetsRef.current;
    vlistProbe({
      units: n,
      range: `${rr.first}..${rr.last}`,
      fTop: Math.round(fTop),
      lBot: Math.round(lBot),
      viewH: h,
      modelTotal: Math.round(off[n] ?? 0),
      realScrollH: el.scrollHeight,
      scrollTop: Math.round(el.scrollTop),
      stick: propsRef.current.chatStickRef?.current === true,
    });
    let first = rr.first;
    let last = rr.last;
    if (fTop > 0) {
      const want = fTop + VIRTUAL_OVERSCAN;
      let k = 2;
      while (first - k > 0 && (off[first] ?? 0) - (off[first - k] ?? 0) < want) k += 1;
      first = Math.max(0, first - k);
    } else {
      const want = h - lBot + VIRTUAL_OVERSCAN;
      let k = 2;
      while (last + k < n && (off[last + k] ?? 0) - (off[last] ?? 0) < want) k += 1;
      last = Math.min(n, last + k);
    }
    if (first === rr.first && last === rr.last) return;
    // 贴底:改渲染期加宽量(贴底渲染不读 range);阅读态:直接扩已提交区间
    if (first !== rr.first && propsRef.current.chatStickRef?.current === true) {
      const bump = (): void => setStickWiden((w) => Math.min(120, w + (rr.first - first)));
      if (flush) flushSync(bump);
      else bump();
      return;
    }
    const next = { first, last };
    rangeRef.current = next;
    if (flush) flushSync(() => setRange(next));
    else setRange(next);
  };
  /** 滚动 → 视口高/挂载区间更新(rAF 合并;区间不变不重渲) */
  const scheduleViewport = (): void => {
    if (LAYOUT_FREE || rafRef.current !== 0) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = chatScrollRef.current;
      if (el === null) return;
      scrollTopRef.current = el.scrollTop;
      const h = el.clientHeight;
      if (h > 0 && h !== viewHRef.current) {
        viewHRef.current = h;
        setViewH(h);
      }
      if (!virtualRef.current) return;
      const off = offsetsRef.current;
      setReadingAnchor();
      // 切片滞回——视口仍稳稳落在已挂载覆盖区内(离上/下边界还余
      // RANGE_EDGE_MARGIN)就不重算区间(每帧 setRange=提交期整段可视树重渲+装卸边界单元
      // 的持续 layout 抖动)。覆盖区自带 900px overscan,典型滚速下每滚 ~700px 才更新一次;
      // 贴底(cur.last 覆盖末块)视为已覆盖,避免底部反复重算
      const cur = rangeRef.current;
      const total = off[off.length - 1] ?? 0;
      const viewTop = el.scrollTop;
      const viewBot = viewTop + h;
      const covered = cur !== null && (
        (viewBot >= total - 1 && cur.last >= unitsRef.current.length)
        || (viewTop >= (off[cur.first] ?? 0) + RANGE_EDGE_MARGIN && viewBot <= (off[cur.last] ?? 0) - RANGE_EDGE_MARGIN)
      );
      if (!covered) {
        // 换界前把待落账高度并入模型:换界会卸载上方块,它们的实测高若还躺在
        // 待办里,顶 spacer 就退回估算——估算与实测差多少,视口内容就整段跳多少
        let offSlice = off;
        if (pendingHeightsRef.current.size > 0) {
          flushHeightsRef.current?.();
          offSlice = prefixOffsets(unitsRef.current, heightsRef.current);
        }
        const r = sliceRange(offSlice, viewTop, h, VIRTUAL_OVERSCAN);
        if (cur === null || r.first !== cur.first || r.last !== cur.last) {
          rangeRef.current = r;
          // 挂载窗变更同帧提交:rAF 里的 setState 走调度器任务,可能落到
          // 本帧绘制之后——旧窗已滚出视口、新块还没挂=整屏空白一帧;flushSync 把挂载压进当前帧
          flushSync(() => setRange(r));
        }
      }
      // 视口覆盖补挂:模型与真实排版偏差大时,视口会落在 spacer 里
      // (白屏)。旧兜底把 scrollTop 钳回挂载区——与用户滚动对抗(拖条滚不动/上下闪动)。现改为
      // **补挂块**:视口没被已挂块铺满就扩窗,补挂的块随即实测落账,模型收敛后切片自然贴合
      ensureCovered(true);
      // 待落账高度:滚动中不断顺延(停手 200ms 后批量应用,见 RO effect)
      if (pendingHeightsRef.current.size > 0) scheduleHeightsRef.current();
      schedulePrefetch();
    });
  };
  /** 停顿期向前预挂载(「不改显示效果」方案):用户停手后把视口前方再多挂
   *  2 个块——大正文块(实测单块首次挂载 ~80ms)的 React 提交/布局成本在空闲时付掉,滚动经过时
   *  不再现挂。按「块数」而非像素扩(大块本身上万 px,像素距离盖不住一块);只向前扩、不缩后方;
   *  滚动中定时器被新滚动重置,不会抢当前帧;上限 48 块兜底内存。
   *  「滑动又加重」:300ms 与真实「滑—停—再滑」节奏(300-400ms)重叠,
   *  大块挂载恰好落在用户再次起滑前一帧=反被感知成卡顿——提到 600ms,只在真正读停时预挂 */
  const PREFETCH_IDLE_MS = 600;
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefetchAhead = (): void => {
    if (!virtualRef.current) return;
    if (document.visibilityState !== 'visible') return;
    const el = chatScrollRef.current;
    if (el === null) return;
    const h = el.clientHeight;
    if (h <= 0) return;
    const off = offsetsRef.current;
    const cur = rangeRef.current;
    const viewR = sliceRange(off, el.scrollTop, h, 0);
    const n = unitsRef.current.length;
    const last = Math.min(n, viewR.last + 2);
    const merged = { first: cur === null ? viewR.first : cur.first, last: Math.max(cur?.last ?? 0, last) };
    if (merged.last - merged.first > 48) return;
    if (cur === null || merged.last !== cur.last || merged.first !== cur.first) {
      rangeRef.current = merged;
      setRange(merged);
    }
  };
  const schedulePrefetch = (): void => {
    if (LAYOUT_FREE) return;
    if (prefetchTimerRef.current !== null) clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = setTimeout(() => {
      prefetchTimerRef.current = null;
      prefetchAhead();
    }, PREFETCH_IDLE_MS);
  };
  useEffect(() => () => {
    if (prefetchTimerRef.current !== null) clearTimeout(prefetchTimerRef.current);
  }, []);
  /** 挂载期:量视口高(首帧估算值落地)+ 视口尺寸变化跟随;卸载取消在途帧 */
  useLayoutEffect(() => {
    if (LAYOUT_FREE) return;
    const el = chatScrollRef.current;
    if (el === null) return;
    const measure = (): void => {
      const h = el.clientHeight;
      if (h > 0 && h !== viewHRef.current) {
        viewHRef.current = h;
        setViewH(h);
      }
      scrollTopRef.current = el.scrollTop;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafRef.current !== 0) cancelAnimationFrame(rafRef.current);
    };
  }, [chatScrollRef]);
  /** 块高度实测(ResizeObserver 单点):高度表更新→spacer 重算;视口上方块变化同帧回钉 scrollTop */
  useLayoutEffect(() => {
    if (LAYOUT_FREE || typeof ResizeObserver === 'undefined') return;
    /** 块是否仍在流式增长(末条正文/运行中的工具段):流式块逐帧长高,落账推迟到停手 */
    const isStreamingUnit = (idx: number): boolean => {
      const u = unitsRef.current[idx];
      if (u === undefined || u.kind === 'day') return false;
      const g = dayGroupsRef.current[u.group];
      if (g === undefined) return false;
      for (let k = u.start; k < u.end; k += 1) if (g.entries[k]?.streaming === true) return true;
      return false;
    };
    /** 高度落账(流式块滚动静默后批量应用):逐拍改 spacer 高度=每帧 Layout/Layerize(实测
     *  滚动期 Layerize 703ms/2s),成熟列表的做法都是滚动期零布局、停手后一次校正。
     *  compensate=false=换界前冲刷:spacer 与刚卸载的真实高度精确互换,无需再补 scrollTop */
    const applyPending = (compensate: boolean = true): void => {
      settleTimerRef.current = null;
      const el = chatScrollRef.current;
      const pending = pendingHeightsRef.current;
      if (el === null || pending.size === 0) return;
      let above = 0;
      const off = offsetsRef.current;
      for (const [key, h] of pending) {
        const old = heightsRef.current.get(key);
        if (old !== undefined && Math.abs(old - h) <= 0.5) continue;
        heightsRef.current.set(key, h);
        rememberUnitHeight(props.heightScope ?? '', key, h);
        const idx = unitIndexByKeyRef.current.get(key);
        // 块整体在视口顶之上(底边 ≤ scrollTop)且是**已实测值的再变化**(内容真长高/缩短)才回钉。
        // 首测(旧值缺省=估算占位)不算:浏览器早已按真实高度排版,DOM 位移为 0——把「实测-估算」
        // 也当增量会重复补差(模型追赶≠真实位移)
        if (compensate && old !== undefined && idx !== undefined && off[idx + 1] !== undefined && off[idx + 1]! <= el.scrollTop) above += h - old;
      }
      pending.clear();
      // 增量不在此写 scrollTop(见 pendingAboveRef 注):交下方 layout effect 在提交后统一回钉
      if (above !== 0) pendingAboveRef.current += above;
      setHeightVer((v) => v + 1);
    };
    const deferApply = (): void => {
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      const idleFor = performance.now() - lastScrollAtRef.current;
      settleTimerRef.current = window.setTimeout(() => applyPending(true), Math.max(60, 200 - Math.min(idleFor, 190)));
    };
    scheduleHeightsRef.current = deferApply;
    flushHeightsRef.current = (): void => {
      if (settleTimerRef.current !== null) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      applyPending(false);
    };
    const ro = new ResizeObserver((entries) => {
      // 卸载块剪枝(节点已脱离文档:RO 不再交付,map 不留悬引用)
      for (const [k, n] of unitElsRef.current) {
        if (!n.isConnected) {
          unitElsRef.current.delete(k);
          ro.unobserve(n);
        }
      }
      const pending = pendingHeightsRef.current;
      const el = chatScrollRef.current;
      // 隐藏驻留座(display:none)容器 clientHeight=0:全部块的高度测量归零,不是真实收缩——
      // 整批丢弃,切回可见时 RO 再交付真实高(落账=高度表被清零,回滚换界内容高与模型差几千 px)
      if (el !== null && el.clientHeight <= 0) return;
      const cTop = el !== null ? el.getBoundingClientRect().top : 0;
      let got = false;
      let applied = 0;
      let above = 0;
      for (const en of entries) {
        const node = en.target as HTMLElement;
        const key = node.dataset.unitKey ?? '';
        if (key === '') continue;
        // 已脱离文档的块:RO 卸载收尾会交付一条 height=0 条目,不是真实收缩,丢弃(剪枝已删表);
        // 只有仍挂载在可见容器内的已知块真降到 0(收合瞬时翻零 data-instant)才落账
        if (!node.isConnected) continue;
        const h = en.contentRect.height;
        const old = pending.get(key) ?? heightsRef.current.get(key);
        if (old !== undefined && Math.abs(old - h) <= 0.5) continue;
        // 0 高缺省不落账(空壳噪声);但挂载可见的已知块真降到 0 必须落账——收合瞬时翻零(data-instant)
        // 不落账=模型永停旧高。为何立即落账安全:已挂块的模型高只进 offsets,不改任何 spacer
        // (顶部 spacer=块前缀和、底部=总高−块后缀和,同源同减),滚动中落账零布局抖动;反而
        // 不落账=陈旧高在窗口边界换挂时 ±旧高振荡=「滚动条上下闪」(实机报障),立即落账即根治
        if (!(h > 0.5) && !(old !== undefined && old - h > 0.5)) continue;
        const idx = unitIndexByKeyRef.current.get(key);
        // 贴底时流式块也即时落账:贴底期视口钉在底部,spacer 变化
        // 全在视口外(内容只向下长),不存在滚动期布局风暴;而不落账=模型停在估算,尾部切片
        // 按估算选块——已挂块真实高不足一屏时视口上方露出 spacer(运行轮白屏的直接来源)
        const stickNow = propsRef.current.chatStickRef?.current === true;
        if (idx !== undefined && !stickNow && isStreamingUnit(idx)) {
          pending.set(key, h);
          got = true;
          continue;
        }
        // 非流式块**挂载即落账**(长正文白屏根因之一):推迟落账窗内 offsets 仍是
        // 估算——750px 列宽下长正文/代码块可高估 2-3 倍,slice 按模型算,视口滑进「模型说还有
        // 内容、真实 DOM 已是空白 spacer」的区间就再也补挂不出来(白屏)。落账后
        // 模型与真实排版同步;块在视口上方时同步补偿 scrollTop(内容实测差多少,视口就补多少)
        const u = idx !== undefined ? unitsRef.current[idx] : undefined;
        const modelH = old ?? (u !== undefined ? unitEstimate(u.kind, u.entryKind, u.est) : h);
        heightsRef.current.set(key, h);
        rememberUnitHeight(props.heightScope ?? '', key, h);
        pending.delete(key);
        applied += 1;
        if (el !== null && node.getBoundingClientRect().bottom <= cTop) above += h - modelH;
      }
      if (applied > 0) {
        // 贴底不做视口顶补偿:贴底期 overscan 上方行首次实测,补偿把
        // scrollTop 顶离底缘→距离门脱闩→逐渲染归底又拉回=上下拉扯;贴底锚是**底缘**——重钉底
        // (markProgBottom 登记程序位移,不脱闩)。阅读态照旧顶补偿(锚=视口顶,内容稳定不动)
        const stickNow2 = propsRef.current.chatStickRef?.current === true;
        if (el !== null && stickNow2) {
          el.scrollTop = el.scrollHeight;
          markProgBottom(el);
        } else if (el !== null && landingRef.current === 0) {
          // 阅读位:锚块真实位移回钉(同帧、绘制前;提交后 layout effect 按同一锚复核,幂等);
          // 无可用锚才退回算术增量。落点收敛期让路——scrollTop 由 landOnUnit 独占
          if (!pinReadingAnchor(el) && above !== 0) {
            el.scrollTop += above;
            scrollTopRef.current = el.scrollTop;
          }
        }
        setHeightVer((v) => v + 1);
      }
      if (got) deferApply();
    });
    unitRoRef.current = ro;
    for (const n of unitElsRef.current.values()) ro.observe(n);
    return () => {
      ro.disconnect();
      unitRoRef.current = null;
      flushHeightsRef.current = null;
      if (settleTimerRef.current !== null) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
  }, [chatScrollRef]);
  /** 模型变更后区间重算(折叠展开缺口):折叠/展开/高度实测改块序列时,区间 state
   *  里的旧序号已不对应新块——只等滚动事件会漏(点击展开不产生滚动):视口下侧内容不挂载,
   *  用户看到「展开只有两个轮次」。块/偏移一变即按当前滚动位重算区间,保证视口全覆盖。
   *  贴底窗由渲染期尾部切片(含覆盖加宽)维护,本 effect 不写 range */
  useLayoutEffect(() => {
    if (!virtualRef.current || stick) return;
    const el = chatScrollRef.current;
    if (el === null) return;
    const h = el.clientHeight;
    if (h <= 0) return;
    // 本 effect 只在阅读态跑(stick 在上方已 return)
    const r = sliceRange(offsetsRef.current, el.scrollTop, h, VIRTUAL_OVERSCAN);
    const cur = rangeRef.current;
    // 只扩不缩:覆盖补挂会把窗显著加宽;模型每次校正都按尾部重算
    // 会把它缩回去→补挂/卸载逐批反复(闪动+白屏复发)。模型更新只做并集,缩窗交给滚动路径
    // (用户真滚出覆盖区时按新位重算)
    const next = cur === null ? r : { first: Math.min(cur.first, r.first), last: Math.max(cur.last, r.last) };
    if (cur === null || next.first !== cur.first || next.last !== cur.last) setRange(next);
    // 模型落定(种子/折叠/高度校正/流式停顿)后同样排一次前方预挂载
    schedulePrefetch();
  }, [offsets, units, stick, chatScrollRef]);
  /** 覆盖补挂的提交后回路:贴底流式增长时 scrollTop 写入常常
   *  是 no-op(内容还没长出来),拿不到 scroll 事件→滚动 rAF 不跑;折叠/展开同理。每次提交后
   *  量一次覆盖,缺口就补挂。layout effect 内 setRange 由 React 保证在绘制前提交 */
  useLayoutEffect(() => {
    ensureCovered(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ensureCovered 只读 ref/state 快照
  }, [range, units, offsets, stick, stickWiden]);

  /** 阅读态内容锚回钉(虚拟窗口):块序列/高度/挂载区变→按锚块**真实 DOM 位移**校正 scrollTop
   *  (提交后、绘制前);贴底/无锚不接管。按模型偏移 `offsets[anchor]-a.off` 回钉不可靠——模型对
   *  未实测块用估算值,块挂载实测后模型追赶(实测-估算),但浏览器早已按真实高度排版,DOM 位移为 0;
   *  按模型补差=把误差再推一遍。锚块已挂载时直接量它的盒位移(回钉单点 pinReadingAnchor):只有
   *  真实 DOM 变化(图片/字体/代码高亮把内容撑高)才回钉,模型估算校正不再制造位移。
   *  锚块未挂载(极少)才回退模型坐标。挂载区(range)入依赖:换界把 spacer 与真实排版互换,
   *  重挂**已实测过**的块高度不变、RO 不交付(落账回调不进),只有本 effect 能在绘制前按锚复核 */
  useLayoutEffect(() => {
    const el = chatScrollRef.current;
    const pendingAbove = pendingAboveRef.current;
    pendingAboveRef.current = 0;
    if (!virtualRef.current || stick || el === null) return;
    if (landingRef.current !== 0) return; // 落点收敛接管(见 landingRef 注)
    const a = anchorRef.current;
    if (a !== null) {
      if (pinReadingAnchor(el)) return;
      const idx = unitIndexByKeyRef.current.get(a.key);
      if (idx !== undefined) {
        const want = Math.max(0, (offsetsRef.current[idx] ?? 0) - a.off);
        if (Math.abs(el.scrollTop - want) > 1) {
          el.scrollTop = want;
          scrollTopRef.current = el.scrollTop;
        }
        return;
      }
    }
    if (pendingAbove !== 0) {
      el.scrollTop += pendingAbove;
      scrollTopRef.current = el.scrollTop;
    }
  }, [offsets, range, stick, chatScrollRef]);
  /** 块包装引用(稳定回调:同一节点不重挂则不重 observe) */
  const unitRefCb = useCallback((el: HTMLDivElement | null) => {
    if (el === null) return;
    const key = el.dataset.unitKey ?? '';
    if (key === '') return;
    unitElsRef.current.set(key, el);
    unitRoRef.current?.observe(el);
  }, []);
  /** 按块渲染(分支:日分隔/命令三态/折叠段/run/用户/正文)。
   *  滑动去重渲:回调以 useCallback 封存(滚动期依赖全稳)——配合下方 UnitView 的
   *  memo,切片换界时只渲染新进视口的块,已挂载块整段 bail-out */
  const renderUnit = useCallback((u: UnitSpan): ReactNode => {
    // 日分隔行退役(「去掉主对话日期行的写入」):day 块不再产生,渲染分支同步撤
    const groupEntries = dayGroupsRef.current[u.group]!.entries;
    if (u.kind === 'seg') {
      const segEntries = groupEntries.slice(u.start, u.end);
      return (
        <ToolSegBlock
          key={u.key}
          seg={segEntries}
          closed={hiddenKeys.has(segEntries[0]!.key)}
          taskAgentOf={taskAgentOfStable}
          runFolded={liveRunSegs.has(u.key)}
          userFoldAtRef={lastFoldClickRef}
          foldScope={viewScope}
          renderTool={renderTool}
          renderThinking={renderThinking}
          renderAssistant={renderAssistant}
          renderEntry={renderFoldEntry}
        />
      );
    }
    const entry = groupEntries[u.start]!;
    if (u.kind === 'cmd') return <CommandEntryView key={entry.key} entry={entry} />;
    if (u.kind === 'run') {
      return (
        <RunEntryView
          key={entry.key}
          entry={entry}
          wake={entry.wake}
          scheduled={entry.schedule === true ? true : undefined}
          restored={entry.restored === true ? true : undefined}
          onOpenTask={onOpenTaskArg}
          taskAgentOf={taskAgentOfStable}
          collapsed={collapsedRuns.has(entry.key)}
          onToggle={toggleRunStable}
          retry={entry.streaming === true ? retry : undefined}
        />
      );
    }
    if (u.kind === 'user') {
      const insert = sideChat === true || isMidRunInsert(groupEntries, u.start);
      return (
        <UserEntryView
          key={entry.key}
          entry={entry}
          insert={insert}
          onSend={onSendArg}
          onOpenSunx={onOpenSunxArg}
          rewindOps={props.rewindOps}
          composerEnv={props.composerEnv}
          onOpenFile={onOpenFileArg}
          onOpenImage={onOpenImage}
          conn={conn}
          root={root}
          sideChat={sideChat}
          platform={channelPlatform}
          foldScope={viewScope}
        />
      );
    }
    return (
      <ChatEntryView
        key={entry.key}
        entry={entry}
        footerRun={runFooterByEntry.get(entry.key)}
        onOpenDiff={onEntryOpenDiffStable}
        onRestore={onEntryRestoreStable}
        onFork={onForkArg}
        onOpenFile={onOpenFileArg}
        onOpenAgent={onOpenAgentArg}
        onOpenSession={onOpenSessionArg}
        onOpenTurn={onOpenTurnArg}
        onTurnRestore={onTurnRestoreArg}
        conn={conn}
        sessionId={sessionId}
        viewScope={viewScope}
        root={root}
        onOpError={props.onOpError}
        onOpenWeb={onOpenWeb}
        onRunInTerminal={props.onRunInTerminal}
        onOpenArtifacts={props.onOpenArtifacts}
        sideChat={sideChat}
      />
    );
  }, [hiddenKeys, liveRunSegs, renderTool, renderThinking, renderAssistant, renderFoldEntry, collapsedRuns, onOpenTaskArg, toggleRunStable, retry, sideChat, onSendArg, onOpenSunxArg, props.rewindOps, props.composerEnv, onOpenFileArg, onOpenImage, conn, root, runFooterByEntry, onEntryOpenDiffStable, onEntryRestoreStable, onForkArg, onOpenAgentArg, onOpenSessionArg, onOpenTurnArg, onTurnRestoreArg, sessionId, props.onOpError, onOpenWeb, props.onRunInTerminal, props.onOpenArtifacts, taskAgentOfStable, viewScope]);
  /** 刻度跳到未挂载条目(刻度全量模型):按全量索引扩挂载窗到覆盖该条(含切点
   *  隐藏行回退同口径);返回是否已覆盖(=可立即落点)。虚拟态:覆盖 ≠ 挂载——先落模型坐标
   *  (滚动事件驱动切片),渲染落定后由 landOnUnit 独占实测收敛(返回 true=刻度侧不再另开循环) */
  const pendingRevealRef = useRef<{ key: string; off: number } | null>(null);
  const landOnUnitByEntry = (entryKey: string, off: number, triesMax = 40): void => {
    const ui = unitIndexOfEntryRef.current.get(entryKey);
    if (ui === undefined) return;
    const u = unitsRef.current[ui];
    if (u !== undefined) landOnUnit(u.key, off, triesMax);
  };
  const revealEntry = (key: string): boolean => {
    const idx = entries.findIndex((e) => e.key === key);
    if (idx < 0) return false;
    if (!windowed) {
      // 全量模型:无窗口可扩——直接按块坐标落点(虚拟挂载,滚动事件驱动切片)。
      // 落点/收敛单点(跳动根修):落点由 landOnUnit 独占(off 与已挂载路径一致取 0),
      // ChatRail 见 true 即不再开自己的 rAFConverge(两个收敛循环目标不同会每帧互相推翻);
      // 收敛窗放到 150 帧覆盖大块实测期
      if (virtualRef.current) landOnUnitByEntry(key, 0, 150);
      return true;
    }
    const need = entries.length - idx + 8; // 目标下缘再留 8 条缓冲,避免落点贴窗顶
    if (need > visibleCount) {
      windowTargetRef.current = Math.max(windowTargetRef.current, need);
      captureAnchor();
      pendingRevealRef.current = { key, off: 8 }; // 扩窗后(下一拍块序列就位)落到模型坐标
      setVisibleCount(Math.min(entries.length, need));
      return false; // 本帧尚未挂载,渲染落定后跳转侧重试
    }
    if (virtualRef.current) {
      const ui = unitIndexOfEntryRef.current.get(key);
      const el = chatScrollRef.current;
      if (ui !== undefined && el !== null) {
        el.scrollTop = Math.max(0, (offsetsRef.current[ui] ?? 0) - 8);
        scrollTopRef.current = el.scrollTop;
      }
    }
    return true;
  };
  /** 跨 Sunx 归因定位请求消费（「和左侧刻度一样,定位到轮次就可以」——不闪
   *  高亮）：落点单点复用刻度跳转路径（挂载即 scrollTop+ rAFConverge；未挂载先 revealEntry 扩窗/
   *  虚拟落点，false=扩窗中则 ≤90 帧有界轮询后收敛，与 ChatRail.jump 同口径）。一次性消费：
   *  请求下达即置 handled 防重入，完成后 onRevealDone 清宿主信号（切回不重复跳） */
  const revealEntryRef = useRef(revealEntry);
  revealEntryRef.current = revealEntry;
  /** 4B-1 onReveal 稳定包装(ChatRail memo 判等面):revealEntry 每渲染重建,经 ref 取最新 */
  const onRevealStable = useCallback((key: string): boolean => revealEntryRef.current(key), []);
  const revealDoneRef = useRef<(() => void) | undefined>(props.onRevealDone);
  revealDoneRef.current = props.onRevealDone;
  const revealHandledRef = useRef(0);
  const revealReq = props.revealRequest;
  useEffect(() => {
    if (revealReq === null || revealReq === undefined || revealHandledRef.current === revealReq.nonce) return;
    const el = chatScrollRef.current;
    if (el === null) return;
    revealHandledRef.current = revealReq.nonce;
    const sel = `.entry[data-entry-key="${CSS.escape(revealReq.key)}"]`;
    const land = (node: HTMLElement): void => {
      el.scrollTop += (node.getBoundingClientRect().top - el.getBoundingClientRect().top) / zoomScale();
      rAFConverge(el, () => (node.getBoundingClientRect().top - el.getBoundingClientRect().top) / zoomScale(), (d) => { el.scrollTop += d; }, 2);
    };
    const hit = el.querySelector<HTMLElement>(sel);
    if (hit !== null) {
      land(hit);
      revealDoneRef.current?.();
      return;
    }
    if (revealEntryRef.current(revealReq.key)) {
      // 全量模型：revealEntry 已按块坐标落点并自收敛（刻度跳转同口径）
      revealDoneRef.current?.();
      return;
    }
    // 扩窗中：块序列/切片落定后节点才出现——有界 rAF 轮询（≤90 帧，与刻度跳转同口径）
    let tries = 0;
    const seek = (): void => {
      const n2 = el.querySelector<HTMLElement>(sel);
      if (n2 === null) {
        tries += 1;
        if (tries < 90) requestAnimationFrame(seek);
        return;
      }
      land(n2);
    };
    requestAnimationFrame(seek);
    revealDoneRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revealReq 即信号;refs/单点取现值
  }, [revealReq, chatScrollRef]);
  /** 模型坐标落点 + 实测收敛:目标块可能尚未挂载/高度仍是估算——先按前缀和落位(切片随滚动
   *  事件重算、目标块随后挂载),再按真实盒位置迭代校正(默认 ≤40 帧,eps=2;刻度跳转 150 帧)。
   *  收敛期置 landingRef 代次:阅读锚回钉让路,且新落点会令旧循环自行退出(不互抢 scrollTop) */
  const landOnUnit = (key: string, off: number, triesMax = 40): void => {
    const el = chatScrollRef.current;
    const ui = unitIndexByKeyRef.current.get(key);
    if (el === null || ui === undefined) return;
    const gen = ++landingRef.current;
    el.scrollTop = Math.max(0, (offsetsRef.current[ui] ?? 0) - off);
    scrollTopRef.current = el.scrollTop;
    let tries = 0;
    const finish = (): void => {
      if (landingRef.current !== gen) return;
      landingRef.current = 0;
      setReadingAnchor(); // 收敛落定后以真实盒位重记锚,后续回钉不再补估算差
    };
    const seek = (): void => {
      if (landingRef.current !== gen) return; // 新落点/已收口:旧循环退出
      const el2 = chatScrollRef.current;
      if (el2 === null) { finish(); return; }
      const node = el2.querySelector<HTMLElement>(`[data-unit-key="${CSS.escape(key)}"]`);
      if (node === null) {
        if (++tries < triesMax) requestAnimationFrame(seek);
        else finish();
        return;
      }
      const d = (node.getBoundingClientRect().top - el2.getBoundingClientRect().top) / zoomScale() - off;
      if (Math.abs(d) > 2 && tries < triesMax) {
        tries += 1;
        el2.scrollTop += d;
        scrollTopRef.current = el2.scrollTop;
        requestAnimationFrame(seek);
      } else {
        finish();
      }
    };
    requestAnimationFrame(seek);
  };
  /** 扩窗后的未挂载定位:块序列就位即把目标块滚进视口(切片随滚动/本帧重算,目标块随后挂载) */
  useLayoutEffect(() => {
    const pending = pendingRevealRef.current;
    if (pending === null) return;
    if (unitIndexByKeyRef.current.get(pending.key) === undefined) return; // 块尚未进模型窗,等下一拍
    pendingRevealRef.current = null;
    landOnUnit(pending.key, pending.off);
  }, [unitIndexOfEntry, chatScrollRef]);

  /** 切回驻留座的锚式落点(落点固化):active false→true 且存档有锚时,按块坐标
   *  落点——距底反推受总高实测变化影响(顶部位实测偏 1.5k),锚式与挂载/高度无关 */
  const prevActiveRef = useRef(props.active !== false);
  useLayoutEffect(() => {
    const on = props.active !== false;
    const was = prevActiveRef.current;
    prevActiveRef.current = on;
    if (!on || was) return;
    if (!virtualRef.current) return;
    const scope = props.heightScope ?? '';
    if (scope === '') return;
    const a = peekScrollAnchor(scope);
    if (a === null) return; // 贴底/无锚:距底或贴底路径接管
    if (unitIndexByKeyRef.current.get(a.key) === undefined) return;
    if (props.chatStickRef !== undefined) props.chatStickRef.current = false;
    landOnUnit(a.key, a.off);
  }, [props.active, props.heightScope, props.chatStickRef]);

  /** 锚式恢复(虚拟窗口):按存档块坐标落点——目标在窗口外先扩窗(虚拟挂载下扩窗
   *  不挂 DOM,代价=建块对象),块就位后 landOnUnit 落点并实测收敛。只应用一次 */
  const restoreAppliedRef = useRef(false);
  useLayoutEffect(() => {
    if (restoreAppliedRef.current) return;
    const a = props.restoreAnchor;
    if (a === undefined) {
      restoreAppliedRef.current = true;
      return;
    }
    if (!virtual || entries.length === 0 || units.length === 0) return; // 等布局测量/种子
    restoreAppliedRef.current = true;
    const entryKey = a.key.startsWith('seg:') ? a.key.slice(4) : a.key;
    const idx = entries.findIndex((e) => e.key === entryKey);
    if (idx < 0) return; // 存档条目已不在(rewind/删档):放弃锚,保持贴底语义由上层决定
    const need = entries.length - idx + 8;
    if (need > visibleCount) {
      windowTargetRef.current = Math.max(windowTargetRef.current, need);
      setVisibleCount(Math.min(entries.length, need));
      pendingRevealRef.current = { key: a.key, off: a.off };
      return;
    }
    landOnUnit(a.key, a.off);
  }, [virtual, entries, units, visibleCount, props.restoreAnchor]);
  const showEarlier = (step: number = RENDER_WINDOW_STEP): void => {
    captureAnchor();
    // 手动「显示更早」/滚顶回放不再受 RENDER_WINDOW_MAX 封顶——上万条会话必须能翻到
    // 开头(此前 600 封顶=历史永远不可达);自动(pump)天花板仍是 600,仅控制后台预暖量
    const next = Math.min(entries.length, visibleCount + step);
    windowTargetRef.current = Math.max(windowTargetRef.current, next);
    setVisibleCount(next);
  };
  /** 批2 滚动到顶自动回放:硬顶(scrollTop≤0)即触发步进回放——锚定回钉使展开后 scrollTop=Δ>0,
   *  不再贴顶即天然防循环;继续上滚到顶加载下一批。chat-earlier 按钮保留作显式入口 */
  const maybeReplayEarlier = (): void => {
    if (hiddenCount <= 0) return;
    const el = chatScrollRef.current;
    // 滚顶自动回放用小步:单帧挂载量小=滚动不顿;手动点「显示更早」仍取大步 300
    if (el !== null && el.scrollTop <= 0) showEarlier(RENDER_WINDOW_IDLE_STEP);
  };
  /** 空闲分批回放(「切会话先进视口,之前的内容再平滑补齐,不要卡」):
   *  入口窗口外的更早条目在空闲时分批挂载(批间让出主线程,单帧不超一批),expandAnchor 回钉
   *  保证每批挂载后用户视口纹丝不动;与手动「显示更早」/滚顶回放共用同一 visibleCount 计数器,
   *  天花板 RENDER_WINDOW_MAX(超出仍走手动/滚顶)。文档不可见(后台页签)暂停;追平即自然停 */
  useEffect(() => {
    if (!windowed) return; // 全量模型:无可补(浏览器路径)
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
  }, [entries.length, visibleCount, chatScrollRef, props.active, windowed]);
  /** 窗口变更上抛(窗口缓存链尾):回放/手动步进每拍上报,Chat 收 ref 镜像卸载随
   *  chatMem 写回——经 propsRef 取最新回调;挂载首拍也报(同值写回幂等) */
  useEffect(() => {
    propsRef.current.onRenderWindowChange?.(visibleCount);
  }, [visibleCount]);
  /** 入场动画闸:.chat .entry 的 sx-entry-in(淡入+4px 上滑)原随
   *  .entry 节点全量生效——虚拟窗口切片换界会卸载再重挂块,重挂节点是新 DOM=动画重放,滑动
   *  时视口边上内容反复淡入+上滑=「一闪一闪」。改为只随「真正的新条目」:首渲染批次全部记已见
   *  不播(切会话打开不再整屏淡入),此后首挂才有 data-enter;已见过 key 的任何重挂=不重放 */
  const enteredRef = useRef<Set<string>>(new Set());
  const enteredPrimedRef = useRef(false);
  useEffect(() => { enteredPrimedRef.current = true; }, []);
  /** 窗口外历史块首次滚入挂载不是新条目:整份块模型键记已见(含当前未挂载的虚拟窗外块)——
   *  拖滚动条到顶挂载顶部老块时不再播 opacity:0 淡入(整片正文从透明浮现=白屏一下根因);
   *  真正新增块(流式/新消息)在本渲染挂载时 claimEnter 仍返回 true,照播一次入场 */
  useEffect(() => {
    const seen = enteredRef.current;
    for (const u of units) if (!seen.has(u.key)) seen.add(u.key);
  }, [units]);
  /** 挂载认领(UnitView 每实例问一次):true 仅当过了首帧 priming 且本 key 从未进过列表 */
  const claimEnter = useCallback((key: string): boolean => {
    if (!enteredPrimedRef.current) {
      enteredRef.current.add(key);
      return false;
    }
    if (enteredRef.current.has(key)) return false;
    enteredRef.current.add(key);
    return true;
  }, []);
  return (
    <main
      className="chat"
      aria-label="chat"
      ref={chatScrollRef}
      onClickCapture={onEntryToggleClickStable}
      onWheel={(e) => {
        landingRef.current = 0; // 用户接管滚动:立即终止落点收敛,不与其抢 scrollTop
        onWheel(e);
      }}
      onScroll={(e) => {
        lastScrollAtRef.current = performance.now();
        onScroll(e);
        maybeReplayEarlier();
        setReadingAnchor(); // 同步记锚(事件派发时布局已定):rAF 合并窗内若有高度提交,锚不是旧的
        scheduleViewport();
      }}
    >
        {/* 对话刻度导航条:左侧 sticky 悬浮(不参与内容流),余量自适应显隐 */}
        <ChatRail entries={entries} entriesRef={entriesMirrorRef} structureVersion={structureVersion} seedGen={seedGen} chatScrollRef={chatScrollRef} onReveal={onRevealStable} activeKeyAt={activeUserKeyAt} />
        {/* 空会话=对应欢迎页 hero(「去掉过时空态,空会话直接显示对应欢迎页」:
            标准会话=WelcomeLogo+欢迎标语(与欢迎页同件同尺),Sunx 会话=SunxMark 名片标+目标标语;
            通道会话=平台大图标+「新会话」(「改回欢迎页样式,图标随应用」——
            72px 平台图标占 logo 位,标语=新会话;首条消息后生成会话名,侧栏标题随之归位);
            原居中「给 Sunshinex 一个任务」旧空态(误读为加载态)退役;辅助对话面保留极简标示） */}
        {/* 空会话三态互斥排布(通道分支抽 ChannelEmpty 单件,免 IIFE):标准=欢迎 hero、
            Sunx=名片标、通道=平台大图标、辅助对话=极简标示(见下注) */}
        {entries.length === 0 && sideChat !== true && channelChat === true ? (
          <ChannelEmpty platform={channelPlatform} />
        ) : entries.length === 0 && sideChat !== true ? (
          <div className={`chat-empty chat-empty-welcome${sunxName !== undefined ? ' chat-empty-sunx' : ''}`} aria-label="chat empty">
            {sunxName !== undefined ? <SunxMark size={72} className="chat-empty-mark" /> : <WelcomeLogo />}
            <h1 className="welcome-tagline">
              {sunxName !== undefined ? t(`Give ${sunxName} a goal`, `给 ${sunxName} 一个目标`) : t('What should we do today?', '今天要做些什么？')}
            </h1>
          </div>
        ) : entries.length === 0 && sideChat === true ? (
          <div className="chat-empty" aria-label="chat empty">
            <div className="chat-empty-title">{t('Side chat', '辅助对话')}</div>
            <div className="chat-empty-hint">{t('Questions here do not affect the main task', '提问不影响主任务')}</div>
          </div>
        ) : null}
        {hiddenCount > 0 && (
          <button type="button" className="chat-earlier" onClick={() => showEarlier()}>
            {t(`Show ${hiddenCount} earlier entries`, `显示更早的 ${hiddenCount} 条`)}
          </button>
        )}
        {/* 会话流(结构性改造):窗口内条目按「块」渲染——虚拟窗口只挂视口±overscan,
            上下 spacer 占位;jsdom 回退整窗逐块直渲 */}
        {virtual && <div className="chat-spacer" style={{ height: offsets[firstUnit] ?? 0 }} aria-hidden="true" />}
        {units.slice(firstUnit, lastUnit).map((u) =>
          virtual ? (
            <UnitView key={u.key} unit={u} render={renderUnit} unitRef={unitRefCb} claimEnter={claimEnter} live={liveRunUnitKeys.has(u.key)} />
          ) : (
            <Fragment key={u.key}>{renderUnit(u)}</Fragment>
          ),
        )}
        {virtual && (
          <div className="chat-spacer" style={{ height: Math.max(0, totalH - (offsets[lastUnit] ?? totalH)) }} aria-hidden="true" />
        )}
        {/* G14.52 运行状态行:常驻流区末行(圆圈+步数+tokens),轮次完成/停止即隐;
            原「尾参挂最后一个工具行」只在工具执行期可见且左缘随工具行缩进不齐——独立成行对齐 */}
        {(toolProgresses ?? []).filter((tp) => tp.lines > 0).map((tp) => {
          // 生成期影子工具行（GUI-STYLE 铁律 10 用户裁定「原地动态变化」）：与 write/edit 真实工具行
          // 同形同位（条目流末行=未来出牌位，转圈状态行之上）——图标+流光动词+文件图标+文件名+
          // 「+N -0」原地递增，tool-call 出牌即被同位真实行接棒（行形/左缘/字级全同，视觉只有数字定格）。
          // 按调用逐条出（2026-12-21 用户裁定「立即弹出来 n 行正在编辑，后台发什么就显示什么」）：
          // 每个块 index 一行，首帧=行出生逐条弹，后续帧原地更新；单值行逐块覆盖（=行被反复替换
          // 错觉）与 ×N 计数形态均退役。
          // lines=0 不渲染：端点「首片只有路径+键名、内容整块末片才到」的形态下，+0 卡整窗是假预览。
          // 动词=「正在写入/正在编辑」(runningVerbOf 与真实行同源)：思考段已在边界帧封口,
          // 此行即「参数生成阶段」的正确表述,出牌后被同位真实行接棒
          const label = fileLabelOf(tp.path ?? '');
          const verb = runningVerbOf(tp.tool);
          return (
            <div key={tp.index} className="entry entry-tool write-progress-row" data-tool={tp.tool} role="status" aria-label="write progress">
              <div className="tool-summary tool-summary-static">
                <ToolIcon verb={tp.tool} />
                <span className="tool-verb exec-running">
                  <span className="exec-running-text">{t(verb[0], verb[1])}</span>
                </span>
                {tp.path !== undefined && <FileIcon path={tp.path} />}
                <span className="tool-file-base">{label.base}</span>
                {label.dir !== '' && <span className="tool-file-rel">{' '}{label.dir}</span>}
                <span className="tool-stat tool-stat-add">{' '}+{tp.lines}</span>
                <span className="tool-stat tool-stat-del">{' '}-0</span>
              </div>
            </div>
          );
        })}
        {running && (
          <div className="run-live-line" role="status" aria-label="run status">
            <span className="run-spinner" aria-hidden="true" />
            {retry !== undefined ? (
              <span className="run-retrying">{retryNoticeText(retry)}</span>
            ) : (
              <>
                {usageOn && <span>{t(`${liveSteps} steps`, `${liveSteps} 步`)}</span>}
                {usageOn && <span>{fmtTokens(liveTokens)}</span>}
              </>
            )}
          </div>
        )}
    </main>
  );
}
