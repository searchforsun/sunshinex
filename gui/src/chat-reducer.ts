import type { SessionEvent, SurfaceActionPayload, ToolUiRef, TurnFileChange, Artifact, ModelRetryPayload, I18nSidecar } from '../../src/types';
import { artifactKey } from '../../src/types';
import { applySeed, applySubagentEvent, initialKernelState, isQuietNotice, type KernelEntry, type KernelState, type WakeRef } from '../../src/session/entry';
import { localizeNotice } from './i18n-notice';
import { getLanguage, msg } from './i18n';

/**
 * G3 chat 投影 → P4 内核视图层(session-kernel spec §6 P4):本模块=「同一内核 reducer(applyEvent
 * 全仓唯一实现)+ 纯视图映射」——GUI 本地内嵌内核态,喂 WS 原始帧(零 wire 改动);快照装载=内核
 * seed(snapshot.messages 已是内核条目,P2)。
 *
 * 内核承载:token 流式段聚合、reasoning 思考段计秒、tool call/result 双向配对(乱序 FIFO)、
 * done 终稿合并、run 条与 runmeta 对位、子智能体零条目。
 * 视图层保留:status-bar 计数器(tokens/steps/cache 轮水位,会话统计非转录)、run 起点基线
 * (G14.63「本轮」口径减数)、notice 显示过滤(G14.90/G14.106——内核忠实归档,渲染面裁定)、
 * partial-seed 流式派生(G14.51 快照竞态收口)。
 *
 * 裁定记录:
 * - delegation-started/ended 不再产条目(G14.213 状态提示不显示,内核语义;委派可见性归委派徽标/Agents 页)。
 * - entry key 统一 `k<seq>`;callId 直挂条目。
 * - 物化映射以 WeakMap 保持未变条目的引用身份(token 逐 delta 重映射不触发全列重渲)。
 */

/** 对话流条目（md 原文；kind 样式钩子在渲染面，streaming=true 流式光标态；ts 日期分隔投影源）。
 *  P4 起=内核条目的视图形（映射自 KernelEntry,字段语义不变） */
export interface ChatEntry {
  key: string;
  kind: 'user' | 'assistant' | 'tool' | 'notice' | 'error' | 'thinking' | 'run';
  md: string;
  /** 随行图片附件(dataURL):user=气泡附件条;tool=工具结果图片(插件体系图片通道,
   *  tool-result 事件 payload.images 原位落条——ToolEntry 缩略行数据源) */
  images?: string[];
  /** user:跨 Sunx 消息来源(内核条目直映)——气泡上方归因行(SunxIcon+名称+点击跳转
   *  发送方实例)数据源;display 侧剥 `[fromSunx: ...] ` 前缀,归因走本字段渲染。runSeq=发送方轮次锚
   *  (点击归因行定位到发送方会话的该轮;缺席=只打开会话) */
  fromSunx?: { id: string; name: string; runSeq?: number; kind?: 'sunx' | 'group' };
  /** user:A2UI 结构化动作元数据（内核条目直映；旁路元数据，不改变气泡外观） */
  surfaceAction?: SurfaceActionPayload;
  /** user:轮内插入（内核 insert 字段直映；缺省时由 isMidRunInsert 轮序启发式兜底） */
  insert?: true;
  streaming?: boolean;
  /** thinking 专用：段耗时秒（内核封段计首尾 ts 差） */
  seconds?: number;
  /** 条目时间（epoch ms;内核条目 ts 直映） */
  ts?: number;
  /** P4:tool 条 callId 直挂（fetchDiff 寻址） */
  callId?: string;
  /** P11 三态直映（内核条目同语义）:pending/running 在场;undefined=done 终态（内核收段删字段） */
  status?: 'pending' | 'running' | 'done';
  /** tool:MCP Apps UI 引用（_meta.ui.resourceUri；旁路元数据） */
  ui?: ToolUiRef;
  /** tool 条内核字段直映(P4.1 渲染对齐):name/input/result 随快照全量在场——折叠行目标/展开体
   *  全文直读条目字段,不退 md 首行 */
  name?: string;
  input?: Record<string, unknown>;
  result?: { text: string; ok: boolean; full?: string };
  /** tool 条回执旁车(P2 BatchB:/memory 族试点——tool-result 事件与内核条目同携,Task 1 协议
   *  线程;CommandEntryView 完成回执面 localizeNotice 词库渲染数据源;旧档无此字段=模式表兜底) */
  i18n?: I18nSidecar;
  /** G14.63 run 专用:轮起点基线(会话累计 steps/tokens)——运行状态行「本轮」口径的减数 */
  stepsBase?: number;
  tokensBase?: number;
  /** run 专用（G11 状态行）：封段统计——meta 映射(steps=runSteps 优先,「本轮」口径) */
  steps?: number;
  tokens?: number;
  /** run 专用:输出 tokens 累计与模型请求时长 ms(token 速度两元;端点不回 completion_tokens 缺场=速度隐藏) */
  completionTokens?: number;
  genMs?: number;
  /** run 专用:首字延迟累计 ms 与计得轮数(平均 TTFT=ttftMs/ttftRounds;仅流式轮计) */
  ttftMs?: number;
  ttftRounds?: number;
  /** run 专用：收段时刻 */
  endedTs?: number;
  /** G14.209 run 专用:停止态(中断/失败收口——运行条显「已停止」不显时长) */
  stopped?: boolean;
  /** notice:目标迭代起始行标记（/goal 自动轮次）——本条静默不显示，引用转挂后继 run 条
   *  （2026-12-27 用户裁定「目标迭代 {名}，正在运行 合为一行」=bg-wake 唤醒前缀同族：
   *  run 行前缀渲染「目标迭代 {迭代名}」+可点跳目标页签，轮距 wake-start 60px 同口径） */
  goalIteration?: { goalId: string; round: number; startedAt?: number; kind?: 'adjust' | 'resume' };
  /** run 专用(bg-wake 批F spec §6):直接前驱唤醒 notice 的引用——映射期配对挂载
   *  (notice 本身 isQuietNotice 跳过不显示,引用转挂后继 run 行前缀;中间隔未跳过条目即作废) */
  wake?: WakeRef[];
  /** run 专用(sunx P2 Task 3,fix round 2 显示接线):直接前驱定时唤醒 notice 的 schedule
   *  标记——映射期同族挂载(与 wake 并立两词汇零交集;显示前缀「定时唤醒」整行静态无点击) */
  schedule?: true;
  /** run 专用(「重启自动唤醒也要和后台任务唤醒一样显示」):直接前驱 restored
   *  notice 的标记——映射期同族挂载(显示前缀「中断自动唤醒」整行静态无点击,与 schedule 同族) */
  restored?: true;
  /** G14.100 run 专用:本轮 git 变动增量(轮尾汇总条;撤销面按 path 寻址) */
  changes?: Array<{ path: string; status: string; added: number | null; deleted: number | null; newLines?: number }>;
  /** 轮次 checkpoint:run-open 条目 seq(端点寻址键,与 key `k<seq>` 同源)与
   *  路径级前像/后像——本轮 diff 页签(冻结内容)与 checkpoint 撤销(staleness 闸门)数据面 */
  runSeq?: number;
  turn?: TurnFileChange[];
  /** 轮次产物(spec §4):非代码交付物,runmeta.artifacts 直映——轮尾产物卡数据面 */
  artifacts?: Artifact[];
}

/** 模型请求自动重连指示（瞬态展示态，不入内核/快照/journal；恢复或轮收束即清） */
export interface ChatRetryNotice {
  attempt: number;
  max: number;
  delayMs?: number;
  reason?: string;
}

/** chat 投影状态：内核态 + 物化视图条目 + 状态栏三指标 */
export interface ChatState {
  /** 内核态(P4):事件→转录投影唯一实现(src/session/entry) */
  k: KernelState;
  entries: ChatEntry[];
  status: 'idle' | 'running';
  /** 模型请求重连计数（model-retry 瞬态事件投影；正常/失败/新轮即清） */
  retry?: ChatRetryNotice;
  /** 会话累计 tokens（usage 事件续推；seed 自 run meta 求和） */
  tokens: number;
  steps: number;
  /** 会话累计 prompt 缓存命中 tokens（usage.cacheHitTotal 续推） */
  cacheTokens: number;
  /** 会话累计输出 tokens（completion_tokens 水位；token 速度分子,全局圆环消费） */
  completionTokens: number;
  /** 会话模型请求时长累计 ms（usage.genMsTotal 水位；解码窗=genMs−ttftMs） */
  genMs: number;
  /** 会话首字延迟累计 ms 与计得轮数（usage.ttft*Total 水位；平均 TTFT=ttftMs/ttftRounds） */
  ttftMs: number;
  ttftRounds: number;
/** 内部记账（勿消费）：run-open 基线（seq → 当时累计 steps/tokens）——open run 条「本轮」减数。
 *  P9:usage 水位记账已上收内核统计面(ChatState 不再持) */
  runBases: Record<number, { steps: number; tokens: number }>;
  /** 成员变更计数(派生冻结 memo key,见 P1 spec §3.3):成员集变化(增/删/重播)或尾条目 result
   *  配对(tool-result 原位写入,长度/首键不变但 result 引用 undefined→对象跃迁)时 +1;
   *  纯内容帧(token/thinking delta、状态翻转)恒定;0=未播种(initialChatState),1=新种子 */
  structureVersion: number;
  /** 种子代次(reseed 恒换新值):与 structureVersion 并用作派生 memo 依赖,防 sv 等值碰撞
   *  漏检重置——seed 恒置 1,旧态 sv=1 时 reseed 后原始类型依赖按不等比较不触发重算 */
  seedGen: number;
  /** 三期历史链:尾窗播种元数据——hasMore=true 时后台加载链逐页 prepend 补老;
   *  complete=头部已到;failed=连续重试败(指示器可点重试)。undefined=旧 daemon(无分页) */
  history?: { total: number; oldestSeq: number; hasMore: boolean; complete: boolean; failed?: boolean };
  /** 快照种子指纹(勿消费——reseed 专用):seedChatFromSnapshot 按
   *  消息集算(条数/首尾 seq/流式游标/md 总长)。重挂载走 chatMem 缓存直渲后,reseed 快照
   *  落定与此值同判:同=快照与缓存转录同源,免整替(零重渲零重解析,切回已看过的会话不再白屏);
   *  异=后台确有新内容,换新。仅 seedChatFromSnapshot 写入,live 归约随 spread 透传 */
  seedSig?: string;
  /** chatMem 座别(勿消费):Chat 卸载写回缓存时随写当前 sessionId——
   *  journal 键在 daemon 侧恒同一会话(同 journal=同对话),但 attach 未收编时换座壳 id 会换;
   *  reseed sig-skip 须同座才免整替(同 journal 键+同快照+异座=异常形态,保守换新防跨座串显,
   *  App.test key 隔离锚)。live 归约随 spread 透传,seed 不写(换新即待本座写回) */
  memSeat?: string;
  /** 渲染窗口宽(「已在内存切回不要重分段」,勿消费——纯视图域):Chat 卸载
   *  随 chatMem 写回 MessageList 的 visibleCount 终值,重挂注入 initialRenderWindow——切回驻留
   *  会话窗口原样恢复,免从入口窗重爬。reducer 零读写(live 归约随 spread 透传,seed 不写) */
  renderWindow?: number;
}

export function initialChatState(): ChatState {
  return { k: initialKernelState(), entries: [], status: 'idle', tokens: 0, steps: 0, cacheTokens: 0, completionTokens: 0, genMs: 0, ttftMs: 0, ttftRounds: 0, runBases: {}, structureVersion: 0, seedGen: 0 };
}

/** snapshot.messages 载荷形态（gui 侧契约声明;P2 起即内核条目形,meta 对位 RunMeta） */
export interface SnapshotTranscriptEntry {
  seq: number;
  ts?: number;
  kind: ChatEntry['kind'];
  md: string;
  callId?: string;
  /** P11 三态直映（快照=内核条目直序列化,字段同源） */
  status?: 'pending' | 'running' | 'done';
  name?: string;
  input?: Record<string, unknown>;
  /** tool 条配对结果(内核条目直序列化;文本全量——展开体与折叠 stat 数据源) */
  result?: { text: string; ok: boolean; full?: string };
  /** tool:MCP Apps UI 引用(内核条目直序列化) */
  ui?: ToolUiRef;
  seconds?: number;
  /** notice:后台任务唤醒引用(bg-wake 批F spec §5.1;内核条目原生随档——快照=内核条目直序列化,
   *  显示归 run 行前缀,本条不显示) */
  wake?: WakeRef[];
  /** notice:定时唤醒标记(sunx P2 Task 3;内核条目原生随档,显示归 run 行前缀) */
  schedule?: boolean;
  /** user:跨 Sunx 消息来源(内核条目直序列化——快照/回放同字段;runSeq=发送方轮次锚) */
  fromSunx?: { id: string; name: string; runSeq?: number; kind?: 'sunx' | 'group' };
  /** user:A2UI 结构化动作元数据(内核条目直序列化——快照/回放同字段) */
  surfaceAction?: SurfaceActionPayload;
  /** user:轮内插入标记(内核条目直序列化——快照/回放同字段) */
  insert?: boolean;
  /** notice:目标迭代起始行标记（内核条目直序列化——快照/回放同字段;显示归 run 行前缀,本条不显示） */
  goalIteration?: { goalId: string; round: number; startedAt?: number; kind?: 'adjust' | 'resume' };
  /** notice/error/tool-result:i18n 旁车(内核条目直序列化,P2 Task 1 起随档)——mapOne 委托
   *  localizeNotice 词库渲染的数据源;旧档无此字段=纯模式表兜底 */
  i18n?: I18nSidecar;
  meta?: {
    seconds?: number;
    steps?: number;
    runSteps?: number;
    tokens?: number;
    cacheTokens?: number;
    completionTokens?: number;
    genMs?: number;
    ttftMs?: number;
    ttftRounds?: number;
    endedTs?: number;
    stopped?: boolean;
    changes?: Array<{ path: string; status: string; added: number | null; deleted: number | null; newLines?: number }>;
    turn?: TurnFileChange[];
    /** 轮次产物(spec §4;Task 9 遗留类型面收口——运行时经 cast 透传,声明补齐即类型不滞后) */
    artifacts?: Artifact[];
  };
}

/** 视图映射缓存:内核条目不可变,派生标(流式/基线)不变即复用视图对象——token 逐 delta 重映射
 *  只换变动的末段条目,未变行引用身份保持(渲染面 memo 不破) */
const viewCache = new WeakMap<KernelEntry, { sig: string; view: ChatEntry }>();

/** 映射级缓存(长会话流式主热收口):并行数组逐位复用——全量条目每帧跑
 *  sig 串构造+WeakMap 探测+密集数组分配在长会话下是持续 GC 压力源。三级:①同内核态(纯统计帧)
 *  零重算直返;②引用逐位对比(指针比较,零分配)未变位直取上次产物,仅变更位走单条映射;
 *  ③结构变化(增删/播种)全量。notice 过滤以 null 占位保持 kernel↔mapped 对位。键=KernelState(每会话独立态) */
const mapCache = new WeakMap<KernelState, {
  runBases: Record<number, { steps: number; tokens: number }>;
  kernel: readonly KernelEntry[];
  parallel: Array<ChatEntry | null>;
  mapped: ChatEntry[];
  lang: string;
}>();

/** 种子代次计数:每次 seedChatFromSnapshot 递增,随 ChatState.seedGen 下发——派生 memo 与
 *  structureVersion 并用作依赖,防 reseed 时 sv 等值(旧 1→新 1)漏检整列条目替换 */
let seedGenCounter = 0;

/** G14.90/G14.106 显示过滤:P10 起裁定单点在内核(isQuietNotice),TUI/GUI 同源——本模块只消费 */
/** 记忆/技能收口旁路通知（`[memory] saved|updated: ...` / `[skills] learned|updated: ...`）。
 *  显示位置规则（「不要一直拖到尾部,就原地显示;流式输出最终正文不要隔断
 *  而已」——取代旧「轮尾统一落列」裁定）:只在与正文流相邻时暂存——通知落在正文流末尾
 *  （下一工具行/轮边界前），正文不夹断;其余位置（工具行走廊里 mem/skill 工具旁产生）**原地**落列，
 *  与生成位置一致。链与日志不动 */
function isAmbientSinkNotice(md: string): boolean {
  return /^\[(?:memory|skills)\]\s*(?:saved|updated|learned)\b/.test(md);
}
/** 内核态 → 视图条目(纯映射):key=`k<seq>`;streaming=openSeg/openRun 派生(§3.1b 派生态);
 *  run meta→view 字段(steps=runSteps 优先「本轮」口径)+open run 注入基线;delegation 已被内核滤除 */
function mapOne(e: KernelEntry, open: boolean, base: { steps: number; tokens: number } | undefined): ChatEntry {
  {
    // 语言入 sig(「固定提示随 GUI 语言渲染」):切语言后 sig 失配即重算 md 翻面
    const sig = `${open ? 'o' : '-'}|${e.kind === 'run' && base !== undefined ? 'b' : '-'}|${getLanguage()}`;
    const hit = viewCache.get(e);
    if (hit !== undefined && hit.sig === sig) {
      return hit.view;
    }
    // P11 渲染中立条目:user md 内核写面恒裸文(v3),直透零归一(与 TUI restore 同向);error 补
    // `Error: ` 前缀(前缀归渲染面——与 TUI live/restore 同形)
    // 固定头渲染面本地化:notice/error 正文走 localizeNotice 单点(i18n-notice——sidecar
    // 优先/模式表兜底,动态内容捕获组透传;e.i18n 旁车随内核条目,live 归约与快照播种两源同达;
    // error 面自 P2 BatchA 起消费 sidecar——如 error.context.overflow 反应式压缩提示);
    // error 固定告警头 `Error: ` 随 GUI 语言
    const md = e.kind === 'notice' ? localizeNotice(e.md, e.i18n) : e.kind === 'error' ? `${msg('chat.transcript.errorHeader')}: ${localizeNotice(e.md, e.i18n)}` : e.md;
    const view: ChatEntry = {
      key: `k${e.seq}`,
      kind: e.kind,
      md,
      ...(e.ts !== undefined && e.ts > 0 ? { ts: e.ts } : {}),
      streaming: open ? true : undefined, // 键恒在场(消费面 toMatchObject/条件渲染两相宜)
      ...(e.seconds !== undefined ? { seconds: e.seconds } : {}),
      ...(e.images !== undefined && e.images.length > 0 ? { images: e.images } : {}),
      ...(e.fromSunx !== undefined ? { fromSunx: e.fromSunx } : {}),
      ...(e.surfaceAction !== undefined ? { surfaceAction: e.surfaceAction } : {}),
      ...(e.insert === true ? { insert: true as const } : {}),
      ...(e.goalIteration !== undefined ? { goalIteration: e.goalIteration } : {}),
      ...(e.callId !== undefined ? { callId: e.callId } : {}),
      ...(e.name !== undefined ? { name: e.name } : {}),
      ...(e.input !== undefined ? { input: e.input } : {}),
      ...(e.result !== undefined ? { result: e.result } : {}),
      ...(e.i18n !== undefined ? { i18n: e.i18n } : {}),
      ...(e.ui !== undefined ? { ui: e.ui } : {}),
      ...(e.status !== undefined ? { status: e.status } : {}),
    };
    if (e.kind === 'run') {
      view.runSeq = e.seq; // checkpoint 寻址键(端点 run 参数)
      const m = e.meta;
      if (m !== undefined) {
        view.steps = m.runSteps ?? m.steps; // G14.56:「本轮」口径优先,旧档回退累计
        if (m.tokens !== undefined) view.tokens = m.tokens;
        if (m.completionTokens !== undefined) view.completionTokens = m.completionTokens;
        if (m.genMs !== undefined) view.genMs = m.genMs;
        if (m.ttftMs !== undefined) view.ttftMs = m.ttftMs;
        if (m.ttftRounds !== undefined) view.ttftRounds = m.ttftRounds;
        if (m.seconds !== undefined) view.seconds = m.seconds;
        if (m.stopped === true) view.stopped = true;
        if (m.endedTs !== undefined && m.endedTs > 0) view.endedTs = m.endedTs;
        if (m.changes !== undefined && m.changes.length > 0) view.changes = m.changes;
        if (m.turn !== undefined && m.turn.length > 0) view.turn = m.turn;
        if (m.artifacts !== undefined && m.artifacts.length > 0) view.artifacts = m.artifacts;
      }
      if (base !== undefined) {
        view.stepsBase = base.steps;
        view.tokensBase = base.tokens;
      }
    }
    viewCache.set(e, { sig, view });
    return view;
  }
}

/** 唤醒前缀挂载缓存(bg-wake 批F spec §6):wake 挂载在映射期生成(run 视图={...view, wake} 换引用),
 *  按内核 run 条目缓存(wake 数组引用+基视图引用双重校验)保持跨帧引用稳定——内核条目不可变 ⇒
 *  键恒有效;基视图校验防 open/seal 态翻转换新视图后仍复用旧挂载面(陈旧 streaming 态复活)。
 *  fix round 2 扩两族:schedule(定时唤醒标记)同槽暂存/挂载/缓存——键={wake,schedule} 双校验;
 *  goalIteration(目标迭代标记)同族第三槽——键={wake,schedule,restored,goalIter} 四重校验 */
const wakeViewCache = new WeakMap<KernelEntry, { wake: WakeRef[] | undefined; schedule: true | undefined; restored: true | undefined; goalIter: { goalId: string; round: number; startedAt?: number } | undefined; base: ChatEntry; view: ChatEntry }>();

function mapEntries(k: KernelState, runBases: Record<number, { steps: number; tokens: number }>): ChatEntry[] {
  // 语言入缓存键域(「固定提示随 GUI 语言渲染」):切语言后 ①② 级复用失效全量
  // 重算翻面——未变位直取上次产物仅在语言不变时成立(否则旧语言视图跨切换复活)
  const lang = getLanguage();
  const hit = mapCache.get(k);
  if (hit !== undefined && hit.runBases === runBases && hit.lang === lang) return hit.mapped; // ①纯统计帧:零重算
  const prev = hit !== undefined && hit.lang === lang ? hit : undefined;
  const out: ChatEntry[] = [];
  const parallel: Array<ChatEntry | null> = new Array(k.entries.length).fill(null);
  // bg-wake 批F:被跳过唤醒 notice 的引用暂存——挂直接后继 run 条(直接后继语义:
  // 任何未被跳过的条目处理完即清,中间隔条即作废);②级复用条已带上次配对的 wake(内核条目
  // 不可变、相邻关系不变),复用时同样清暂存。fix round 2:schedule(定时唤醒)标记同族暂存
  let pendingWake: WakeRef[] | undefined;
  let pendingSchedule: true | undefined;
  let pendingRestored: true | undefined;
  /** 目标迭代标记暂存(同 wake 族):goalIteration notice 静默,引用挂直接后继 run 条 */
  let pendingGoalIter: { goalId: string; round: number; startedAt?: number } | undefined;
  /** 沉淀系统通知缓冲:**只**在贴着正文流时暂存——正文不夹断、通知落到文流末尾;
   *  其余位置(工具行/思考行旁产生的记忆·技能收口)原地落列(「不要一直拖到
   *  尾部,就原地显示;流式输出最终正文不要隔断而已」) */
  let pendingSink: ChatEntry[] = [];
  for (let i = 0; i < k.entries.length; i += 1) {
    const e = k.entries[i]!;
    if (e.kind === 'notice' && isAmbientSinkNotice(e.md)) {
      const prevEntry = k.entries[i - 1];
      const inTextFlow = (prevEntry !== undefined && (prevEntry.kind === 'assistant' || prevEntry.kind === 'thinking')) || pendingSink.length > 0;
      if (!inTextFlow) {
        // 原地:不在正文流中(前一条是工具/通知/边界/无)——直接落列,与生成位置一致
        out.push(mapOne(e, false, runBases[e.seq]));
        continue;
      }
      pendingSink.push(mapOne(e, false, runBases[e.seq]));
      continue;
    }
    // 文流结束(遇工具行)或轮边界:把缓冲的沉淀通知落在本条之前(=正文流最后一段之后)
    if (pendingSink.length > 0 && (e.kind === 'user' || e.kind === 'run' || e.kind === 'tool')) {
      for (const v of pendingSink) out.push(v);
      pendingSink = [];
    }
    if (e.kind === 'notice' && (isQuietNotice(e.md) || e.goalIteration !== undefined)) {
      if (e.wake !== undefined) pendingWake = e.wake; // 唤醒引用暂存(本条照旧不显示)
      if (e.schedule === true) pendingSchedule = true; // 定时唤醒标记暂存(同族)
      if (e.restored === true) pendingRestored = true; // 重启自动唤醒标记暂存(同族)
      if (e.goalIteration !== undefined) pendingGoalIter = e.goalIteration; // 目标迭代标记暂存(同族)
      continue;
    }
    // ②部分变更帧:未变位(内核条目引用相等⇒派生标相等——不可变条目)直取上次产物
    if (prev !== undefined && prev.kernel[i] === e) {
      const reuse = prev.parallel[i];
      if (reuse !== null) {
        parallel[i] = reuse;
        out.push(reuse);
        pendingWake = undefined;
        pendingSchedule = undefined;
        pendingRestored = undefined;
        pendingGoalIter = undefined;
        continue;
      }
    }
    // ③变更位/全量(增删/播种):单条映射
    const open = e.kind === 'run' ? k.openRun === e.seq : k.openSeg === e.seq;
    const base = runBases[e.seq];
    let view = mapOne(e, open, base);
    if (e.kind === 'run' && (pendingWake !== undefined || pendingSchedule === true || pendingRestored === true || pendingGoalIter !== undefined)) {
      const cached = wakeViewCache.get(e);
      if (cached === undefined || cached.wake !== pendingWake || cached.schedule !== pendingSchedule || cached.restored !== pendingRestored || cached.goalIter !== pendingGoalIter || cached.base !== view) {
        const mounted = {
          ...view,
          ...(pendingWake !== undefined ? { wake: pendingWake } : {}),
          ...(pendingSchedule === true ? { schedule: true as const } : {}),
          ...(pendingRestored === true ? { restored: true as const } : {}),
          ...(pendingGoalIter !== undefined ? { goalIteration: pendingGoalIter } : {}),
        };
        wakeViewCache.set(e, { wake: pendingWake, schedule: pendingSchedule, restored: pendingRestored, goalIter: pendingGoalIter, base: view, view: mounted });
        view = mounted;
      } else {
        view = cached.view; // 同 run+同 wake/schedule/restored/goalIter+同基视图:复用挂载面(引用稳定,memo 不破)
      }
    }
    parallel[i] = view;
    out.push(view);
    pendingWake = undefined;
    pendingSchedule = undefined;
    pendingRestored = undefined;
    pendingGoalIter = undefined;
  }
  // 轮末产物跨轮声明遮蔽(「主动注册的应该大于解析出来的」):编排/委派流里
  // 落盘轮(subagent/编排早轮)的自动卡与声明轮的显式卡同 key 并存——内核单轮 drain 遮蔽
  // (collector 声明遮蔽同键推导)管不到跨轮,投影层会话级补遮:同 key 存在任一轮的声明版
  // (source='tool')时,其他轮的同 key 自动卡自卡区隐去,声明版只在声明轮显示;无声明版不动
  // (多轮重写各有改动语境,照旧各显)。滤后数组重赋值(view 可能是缓存复用对象,不原地改);
  // 幂等——reuse 路径复用的视图已滤过,再滤零变化
  const declaredArtifactKeys = new Set<string>();
  for (const en of out) {
    if (en.artifacts === undefined) continue;
    for (const a of en.artifacts) if (a.source === 'tool') declaredArtifactKeys.add(artifactKey(a));
  }
  if (declaredArtifactKeys.size > 0) {
    for (const en of out) {
      if (en.artifacts === undefined) continue;
      const filtered = en.artifacts.filter((a) => a.source === 'tool' || !declaredArtifactKeys.has(artifactKey(a)));
      if (filtered.length !== en.artifacts.length) {
        if (filtered.length === 0) delete en.artifacts; // 全滤空=该轮卡区整体隐去(空数组不落字段口径)
        else en.artifacts = filtered;
      }
    }
  }
  // 轮尾落列:最后一段缓冲的沉淀通知(本轮无后继 user/run 时)接在末尾
  if (pendingSink.length > 0) {
    for (const v of pendingSink) out.push(v);
    pendingSink = [];
  }
  const mapped = mergeSplitThinking(out);
  mapCache.set(k, { runBases, kernel: k.entries, parallel, mapped, lang });
  return mapped;
}

/** 合并视图缓存:首段思考条 → {各段引用, 合并视图}——段引用逐位不变即复用(memo 不破) */
const mergedThinkingCache = new WeakMap<ChatEntry, { parts: readonly ChatEntry[]; view: ChatEntry }>();

/** 被旁白截断的思考流复原:记忆/技能管线异步落 notice,恰逢思考流式中即被内核封段,续流另起一段
 *  ——视图上一段思考被拦腰切成两行。思考段之间只隔旁白(无工具/正文)必属同一思考流(新思考段只在
 *  工具调用之后出现),故合并为一行(正文直接拼接——截断点在句中;秒数相加;键取首段保持稳定),
 *  被夹的旁白顺移到合并行之后。无合并时原数组原样返回 */
/** 无收尾标记的 run(daemon 重启/应用被杀中断)标停止(「第一个被中断的没有
 *  正确显示已中断」「折叠时错误显示复制分叉行」):settlement runmeta 恒带 endedTs,缺 endedTs
 *  即未收口。仅 idle 快照调用(在途轮不标);kernel 条目与本投影视图同改,后续 mapEntries 不复活 */
export function markDanglingRunsStopped(s: ChatState): ChatState {
  let changed = false;
  const kEntries = s.k.entries.map((e) => {
    if (e.kind !== 'run' || e.meta?.endedTs !== undefined || e.meta?.stopped === true) return e;
    changed = true;
    return { ...e, meta: { ...e.meta, stopped: true as const } };
  });
  if (!changed) return s;
  const entries = s.entries.map((v) => (v.kind === 'run' && v.stopped !== true && v.endedTs === undefined ? { ...v, stopped: true as const } : v));
  return { ...s, k: { ...s.k, entries: kEntries }, entries, structureVersion: s.structureVersion + 1 };
}

export function mergeSplitThinking(list: ChatEntry[]): ChatEntry[] {
  let out: ChatEntry[] | null = null;
  for (let i = 0; i < list.length; i += 1) {
    const head = list[i]!;
    if (head.kind !== 'thinking') {
      out?.push(head);
      continue;
    }
    const parts = [head];
    const notices: ChatEntry[] = [];
    let j = i + 1;
    for (;;) {
      let k = j;
      while (k < list.length && list[k]!.kind === 'notice') k += 1;
      // 零间隔相邻也算同一思考流：旁白夹缝不再是合并的必要条件（新思考段只在
      // 工具调用后出现，相邻 thinking 间无工具/正文必属同一思考流）；下一条非 thinking 即断
      if (k >= list.length || list[k]!.kind !== 'thinking') break;
      for (let n = j; n < k; n += 1) notices.push(list[n]!);
      parts.push(list[k]!);
      j = k + 1;
    }
    if (parts.length === 1) {
      out?.push(head);
      continue;
    }
    out ??= list.slice(0, i);
    const hit = mergedThinkingCache.get(head);
    let view: ChatEntry;
    if (hit !== undefined && hit.parts.length === parts.length && hit.parts.every((x, n) => x === parts[n])) {
      view = hit.view;
    } else {
      const last = parts[parts.length - 1]!;
      const secs = parts.reduce((n, x) => n + (x.seconds ?? 0), 0);
      view = {
        ...head,
        md: parts.map((x) => x.md).join(''),
        streaming: last.streaming,
        ...(parts.some((x) => x.seconds !== undefined) ? { seconds: secs } : {}),
      };
      mergedThinkingCache.set(head, { parts, view });
    }
    out.push(view, ...notices);
    i = j - 1;
  }
  return out ?? list;
}

/** 用户提交的本地回显条（合成 user 事件入核——HTTP 提交路径 daemon 不产 user 帧,G14.89 同口径;
 *  resync 后由快照条取代） */
export function appendUserMessage(s: ChatState, text: string, ts?: number, images?: string[], surfaceAction?: SurfaceActionPayload): ChatState {
  const imgs = images !== undefined && images.length > 0 ? { images } : {};
  // localEcho=本地乐观回显恒为新回合:即便 GUI 尚未消费 done(openRun 仍开)也不误标轮内插入
  return applyChatEvent(s, { type: 'user', text, ts: ts ?? Date.now(), payload: { localEcho: true }, ...imgs, ...(surfaceAction !== undefined ? { surfaceAction } : {}) });
}

/** onResync 基线：snapshot.messages（内核条目）直 seed——转录投影零推导;计数器自 run meta 求和
 *  （G14.18:回放会话累计不从零起）。流式游标(P4 归位):快照携带内核 openRun/openSeg 直用——
 *  客户端从条目反推的派生块退役(推断只能近似「末 run+尾随部分段」,内核游标是精确权威);
 *  流式态由内核派生(非事后贴标),后续 token 并入部分段、done 合入同条不裂 */
export function seedChatFromSnapshot(
  messages: readonly SnapshotTranscriptEntry[],
  cursors: { openRun: number; openSeg: number },
): ChatState {
  // P10:status 读内核游标(openRun>=0 即 running)——快照 status 参数退役
  const status: ChatState['status'] = cursors.openRun >= 0 ? 'running' : 'idle';
  // 种子指纹(见 ChatState.seedSig 注):条数/首尾 seq/游标/md 总长——
  // 后台追加/清档任一变化均翻指纹;O(n) 单趟字符计数,快照已解码,代价可忽略
  let mdLen = 0;
  for (const m of messages) mdLen += m.md.length;
  const seedSig = `${messages.length}|${messages[0]?.seq ?? -1}|${messages[messages.length - 1]?.seq ?? -1}|${cursors.openRun}|${cursors.openSeg}|${mdLen}`;
  // cast 依据:快照转录档即内核条目的盘面直录(v3 seg 行=kernelEventRows 单点映射),形状契约由装载侧背书
  const s: ChatState = { k: applySeed(initialKernelState(), messages as unknown as ReadonlyArray<KernelEntry & { seq?: number }>), entries: [], status, tokens: 0, steps: 0, cacheTokens: 0, completionTokens: 0, genMs: 0, ttftMs: 0, ttftRounds: 0, runBases: {}, structureVersion: 1, seedGen: ++seedGenCounter, seedSig };
  s.k = { ...s.k, openRun: cursors.openRun, openSeg: cursors.openSeg };
  // P9:计数器自 run meta 在 applySeed 内重建(零推导)——G14.18 回放会话累计不从零起
  const seeded: ChatState = { ...s, tokens: s.k.stats.sessionTotalTokens, steps: s.k.stats.sessionSteps, cacheTokens: s.k.stats.sessionCacheTokens, completionTokens: s.k.stats.sessionCompletionTokens, genMs: s.k.stats.sessionGenMs, ttftMs: s.k.stats.sessionTtftMs, ttftRounds: s.k.stats.sessionTtftRounds };
  // open-run 基线注入:基线=run-open 时刻累计=窗口重建累计 − 在飞回合自身(runmeta.runSteps/tokens
  // 即回合口径),live step/usage 帧自重建值续链「本轮」单调无跳变且不从 0 起(基线取重建累计本身
  // 会把在飞回合进度算进基线,切回即归零)。旧 daemon(无增量 runmeta)在飞 run 无 meta→
  // 减数 0,「本轮」自切换后起算,欠计不摆动(过渡态可接受,重装即精确)
  if (cursors.openRun >= 0) {
    const openMeta = seeded.k.entries.find((e) => e.kind === 'run' && e.seq === cursors.openRun)?.meta;
    seeded.runBases = {
      [cursors.openRun]: {
        steps: Math.max(0, seeded.steps - (openMeta?.runSteps ?? 0)),
        tokens: Math.max(0, seeded.tokens - (openMeta?.tokens ?? 0)),
      },
    };
  }
  return { ...seeded, entries: mapEntries(seeded.k, seeded.runBases) };
}

/** 三期历史链:头部插入更早条目(后台补全页)——seq 游标闭合(页内 seq 均小于现存
 *  最旧),流式尾部(openRun/openSeg 引用尾部 seq)无扰;空页仅更新 history 元数据(引用相等,
 *  加载链以 history 变更驱动)。头部插入走 mapCache 全量重映射路径(页级频率可接受) */
export function prependSeed(
  s: ChatState,
  entries: ReadonlyArray<SnapshotTranscriptEntry>,
  meta: { oldestSeq: number; hasMore: boolean },
): ChatState {
  const history = { total: Math.max(s.history?.total ?? 0, meta.oldestSeq + s.entries.length), oldestSeq: meta.oldestSeq, hasMore: meta.hasMore, complete: !meta.hasMore, failed: false };
  if (entries.length === 0) {
    // 空页:元数据同值即原样返回(引用相等——加载链完成态重复收口不再触发渲染)
    const cur = s.history;
    if (cur !== undefined && cur.oldestSeq === history.oldestSeq && cur.hasMore === history.hasMore && cur.complete === history.complete && cur.failed === history.failed) return s;
    return { ...s, history };
  }
  // 直构头部插入(不用 applySeed——它尾部追加且会重算统计,prepend 两者都不该):
  // 页内 seq 由加载链 before 游标闭合(恒小于现存最旧);old run 条不带基线,mapOne 按 undefined 走缺省
  const seeded: KernelEntry[] = entries.map((e) => ({ ...(e as unknown as KernelEntry) })).sort((a, b) => a.seq - b.seq);
  const merged = [...seeded, ...s.k.entries].slice(-2000); // 对齐内核 CAP 2000 环形口径
  const k: KernelState = { ...s.k, entries: merged };
  const mapped = mapEntries(k, s.runBases);
  return { ...s, k, entries: mapped, history, structureVersion: s.structureVersion + 1 }; // 头部插入=结构变更
}

/** 尾槽快路径(4B-1):token 增量并入开启段的单槽补丁——内核 replaceAt 只换 openSeg 槽位
 *  (token 事件同长度且 openSeg 恒列尾:任何入列路径先 sealSeg,开启段与列尾之间无条目),
 *  上次映射缓存(mapCache)在位时复用并行数组/合并数组、只重映射该槽视图(mapOne 单条),
 *  跳过全列 ②级扫描 + 产物遮蔽过滤 + mergeSplitThinking 全列扫描。
 *  守卫条件(任一不满足即回退全量路径,正确性优先):
 *  - 事件=token(reasoning 落 thinking 段,合并视图边界可能变——不快路径);
 *  - 上下文可缓存(语言/基线与上次一致),新旧内核条目列等长、openSeg/openRun 游标不变;
 *  - 变更槽恰一个(token replaceAt 语义,尾命中 O(1) 直判,未命中全列回扫确认);
 *  - 变更槽为 assistant 段(thinking/run 换旧路径);且旧视图对象在合并数组中恰定位一次
 *    (assistant 视图永不被思考流合并吞并/挪位,从尾回扫定位——流式段恒近列尾)。
 *  命中时返回补丁后的映射数组并写回 mapCache(键=新内核态,后续帧 ②级复用不受扰);
 *  产物遮蔽过滤对复用视图幂等(上一帧已滤,新视图无产物),跳过安全 */
function patchTailTokenEntries(
  prevK: KernelState,
  nextK: KernelState,
  runBases: Record<number, { steps: number; tokens: number }>,
): ChatEntry[] | null {
  if (nextK.entries.length !== prevK.entries.length || nextK.openSeg !== prevK.openSeg || nextK.openRun !== prevK.openRun) return null;
  const hit = mapCache.get(prevK);
  if (hit === undefined || hit.runBases !== runBases || hit.lang !== getLanguage()) return null;
  const prevEntries = prevK.entries;
  const nextEntries = nextK.entries;
  const n = nextEntries.length;
  if (n === 0) return null;
  // 定位变更槽:尾槽引用不同即尾命中(流式常态);否则全列回扫确认恰一(token 事件语义内恒一,防御)
  let idx = -1;
  if (nextEntries[n - 1] !== prevEntries[n - 1]) {
    idx = n - 1;
  } else {
    let diffs = 0;
    for (let i = n - 1; i >= 0; i -= 1) {
      if (nextEntries[i] !== prevEntries[i]) {
        diffs += 1;
        idx = i;
      }
    }
    if (diffs !== 1) return null;
  }
  const ke = nextEntries[idx]!;
  if (ke.kind !== 'assistant') return null; // thinking 合并边界/run 基线翻面走旧路径
  const oldView = hit.parallel[idx];
  if (oldView === null) return null;
  // 旧视图在合并数组中的落位(尾回扫:流式段恒近列尾;定位失败=形态意外,回退全量)
  let pos = -1;
  for (let i = hit.mapped.length - 1; i >= 0; i -= 1) {
    if (hit.mapped[i] === oldView) {
      pos = i;
      break;
    }
  }
  if (pos < 0) return null;
  const view = mapOne(ke, nextK.openSeg === ke.seq, runBases[ke.seq]);
  const mapped = hit.mapped.slice();
  mapped[pos] = view;
  mapCache.set(nextK, { runBases, kernel: nextK.entries, parallel: hit.parallel.slice(0, idx).concat(view, hit.parallel.slice(idx + 1)), mapped, lang: hit.lang });
  return mapped;
}

/** 模型请求恢复/新轮/彻底失败时清掉重连指示的事件集 */
const RETRY_CLEAR_EVENTS: ReadonlySet<SessionEvent['type']> = new Set([
  'model-start', 'token', 'reasoning', 'tool-call', 'model-end', 'done', 'error',
]);

/** 事件面单点：内核归约(转录投影)+ 计数器归约会话统计 → 物化视图重映射。
 *  status: model-start 置 running(水位重置仅在 run 边界——model-start 每模型轮一次,run 内续轮
 *  不重置,否则多轮 run tokens 虚增)、done 回 idle;error 不动(G14.51:done 必发,收口让位) */
export function applyChatEvent(s: ChatState, e: SessionEvent): ChatState {
  if (typeof e.payload?.subagent === 'string') return s; // 子智能体事件另轨(Agents 标签,G8d):主流零条目零计数
  if (e.type === 'queue') return s; // P5 队列面事件(UseSessionEvents 截收 setQueued):不入转录投影(防御——default 分支会把当边界误闭合开启段)
  if (e.type === 'goal') return s; // 目标态旁路帧(UseSessionEvents 截收 setGoals):不入转录投影
  if (e.type === 'model-retry') {
    const p = (e.payload ?? {}) as ModelRetryPayload;
    if (p.recovered === true) return s.retry === undefined ? s : { ...s, retry: undefined };
    const attempt = typeof p.attempt === 'number' ? p.attempt : 0;
    const max = typeof p.max === 'number' ? p.max : 0;
    if (!(attempt > 0 && max > 0)) return s;
    const delayMs = typeof p.delayMs === 'number' ? p.delayMs : undefined;
    const reason = typeof p.reason === 'string' && p.reason !== '' ? p.reason : undefined;
    if (s.retry !== undefined && s.retry.attempt === attempt && s.retry.max === max && s.retry.delayMs === delayMs && s.retry.reason === reason) return s;
    return { ...s, retry: { attempt, max, ...(delayMs !== undefined ? { delayMs } : {}), ...(reason !== undefined ? { reason } : {}) } };
  }
  const base = s.retry !== undefined && RETRY_CLEAR_EVENTS.has(e.type) ? { ...s, retry: undefined } : s;
  // tool-args 不截收:流入内核归约——首片 delta=思考→出牌相变边界,据以封思考段(与 daemon reducer 同语义)
  return applySubagentChatEvent(base, e);
}

/** 工具结果图片附带(插件体系图片通道 GUI 面):daemon tool-result 事件 payload.images
 *  (dataURL 数组,仅非空携带)内核不承载——内核投影全仓同源(TUI/journal/快照回放不随动,工具图
 *  回放属后续范围),落条属 GUI 显示面语义,故在内核归约后认领其本次落位的 tool 条目原位补图。
 *  认领=引用差分:tool-result 一帧恰换/增一个 tool kind 条目(封段只动 thinking/assistant/run;
 *  配对/迟到回填/FIFO/占位追加全在内核单点,此处零重复配对)——替换位唯一/追加位在尾。
 *  pending 槽幂等回填语义下 images 只随最终 result 帧来,原位补图即终态,无二次到达面 */
function withToolResultImages(k: KernelState, prev: KernelState, e: SessionEvent): KernelState {
  if (e.type !== 'tool-result') return k;
  const raw = e.payload?.images;
  if (!Array.isArray(raw) || raw.length === 0) return k;
  const images = raw.filter((x): x is string => typeof x === 'string');
  if (images.length === 0) return k;
  const n = Math.min(prev.entries.length, k.entries.length);
  for (let i = 0; i < n; i += 1) {
    if (prev.entries[i] !== k.entries[i] && k.entries[i]!.kind === 'tool') {
      const entries = k.entries.slice();
      entries[i] = { ...entries[i]!, images };
      return { ...k, entries };
    }
  }
  // result 先行/孤儿:内核尾追加占位/独立条——补图落在尾条
  const last = k.entries[k.entries.length - 1];
  if (k.entries.length > prev.entries.length && last !== undefined && last.kind === 'tool') {
    return { ...k, entries: [...k.entries.slice(0, -1), { ...last, images }] };
  }
  return k;
}

/** G14.2xx 子智能体流同源归约(无 subagent 排除门/无 queue 截收):与主流 applyChatEvent 走
 *  同一内核投影 applyEvent——子智能体转录(agents 页签)由此获得与主对话逐字段同构的条目
 *  (tool 行 name/input/result 全量) */
export function applySubagentChatEvent(s: ChatState, e: SessionEvent): ChatState {
  const k = withToolResultImages(applySubagentEvent(s.k, e), s.k, e); // 剥 subagent 标签走同一内核归约(子智能体转录与主对话同构)+工具结果图片原位落条
  // P9 统计面:计数器唯一权威在内核 stats,此处直投影零记账;P10 status 亦读内核
  // (openRun>=0 即 running——视图层 model-start/done 推导退役)
  let next: ChatState = { ...s, k, status: k.openRun >= 0 ? 'running' : 'idle', tokens: k.stats.sessionTotalTokens, steps: k.stats.sessionSteps, cacheTokens: k.stats.sessionCacheTokens, completionTokens: k.stats.sessionCompletionTokens, genMs: k.stats.sessionGenMs, ttftMs: k.stats.sessionTtftMs, ttftRounds: k.stats.sessionTtftRounds };
  if (e.type === 'model-start' && s.status === 'idle' && k.openRun >= 0) {
    // run-open 基线记账(G14.63「本轮」减数;openRun 即本轮新开 run 条)——基线取事件前累计
    next = { ...next, runBases: { ...s.runBases, [k.openRun]: { steps: s.steps, tokens: s.tokens } } };
  }
  // 零变化透传(内核态与计数器均未动——route/ctx 等空边界事件免重渲染)
  if (
    next.k === s.k &&
    next.status === s.status &&
    next.steps === s.steps &&
    next.tokens === s.tokens &&
    next.cacheTokens === s.cacheTokens &&
    next.completionTokens === s.completionTokens &&
    next.genMs === s.genMs &&
    next.ttftMs === s.ttftMs &&
    next.ttftRounds === s.ttftRounds &&
    next.runBases === s.runBases
  ) {
    return s;
  }
  // 4B-1 尾槽快路径:纯 token 增量并入开启段(同长度、单槽替换、基线未动)→ 单槽补丁直返,
  // structureVersion 恒定(长度/首键/尾条 result 全不变——补丁语义保证)。未命中守卫即回退下方全量路径
  if (e.type === 'token' && next.runBases === s.runBases) {
    const patched = patchTailTokenEntries(s.k, k, next.runBases);
    if (patched !== null) return { ...next, entries: patched, structureVersion: next.structureVersion };
  }
  // P1 structureVersion:成员变更 O(1) 差分——内核 append-only,长度/首键不变即成员集不变;
  // 第三条件:尾条目 result 引用跃迁(tool-result 原位配对——内核换条目对象、视图重映射后
  // result undefined→对象,长度与首键均不变,create_agent_team_task 等标题自 result.text 读出,漏检即
  // taskNameOf 冻结陈旧到下一成员帧)。token replaceAt 只换 md,result 恒 undefined===undefined,
  // 冻结面不受影响(seed 整替不经此路,自身置 1);空→空不算变更。纯内容帧计数恒定,派生冻结 memo key(spec §3.3)
  const entries = mapEntries(next.k, next.runBases);
  const nextLast = entries[entries.length - 1];
  const prevLast = next.entries[next.entries.length - 1];
  const structureVersion = next.structureVersion
    + (entries.length !== next.entries.length
      || entries[0]?.key !== next.entries[0]?.key
      || nextLast?.result !== prevLast?.result
      ? 1
      : 0);
  return { ...next, entries, structureVersion };
}
