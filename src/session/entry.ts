import { artifactKey, type Artifact, type ChangeFile, type I18nSidecar, type SessionEvent, type SurfaceActionPayload, type SunxPeerRef, type ToolUiRef, type TurnFileChange } from '../types';
import { LEADER_RECIPIENT } from '../taskboard/leader';
import { WAKE_NOTICE_TAG, SCHEDULE_WAKE_TAG, SESSION_RESTORED_TAG } from './wake';
import { parseSurfaceActionPayload } from './surface-action';

/**
 * SessionKernel 条目模型与纯 reducer(session-kernel 规格 §3.3)。三份投影的并集语义
 * (tui/session · serve/transcript · gui/chat-reducer),差异处显式裁定:
 * - 段边界 = 非流内事件(token/reasoning/usage/step/ctx 之外的一切)——关闭开启中的 assistant/
 *   thinking 段(collector G14.213 语义);error 例外不封段(G14.51:done 必发,收口让位防裂段)。
 * - streaming 不入模型:开启中即流式中(state.openSeg/openRun 派生,§3.1b 词汇收缩内核侧)。
 * - reasoning 与 assistant 段顺序开闭(不交错)——真实事件流(思考先行)渲染等价,段行更规整。
 * - done 终答 mergeFinal(前缀重叠取长/否则补入,GUI 语义);与开启段同文不重复(collector ①b)。
 * - delegation-*、task-* 不产条目(状态不进转录;board/delegation 另路投影)。agent-message 与 inbox 消息步落 notice。
 * - notice 不做显示面过滤(G14.90/G14.106 是显示裁定,journal 审计面保留——过滤归消费方)。
 * - token 增量只进段聚合,不独立成条(§2 非目标:无 token 级日志)。
 */

/** run 收段统计(runmeta 行/帧对位;本体自 serve/session 上收内核,serve 侧 type re-export) */
export interface RunMeta {
  seconds?: number;
  /** 会话累计步数(done 载荷 steps,含种子链——圆环/侧栏口径) */
  steps?: number;
  /** 本轮自身步数(done 载荷 runSteps;旧档缺场 → 相邻累计差回退) */
  runSteps?: number;
  tokens?: number;
  cacheTokens?: number;
  /** 输出 tokens 累计（completion_tokens；token 速度分子。端点不回传缺场=速度隐藏） */
  completionTokens?: number;
  /** 模型请求时长累计 ms（不含工具执行；decode 窗=genMs−ttftMs，与 completionTokens 同源成对） */
  genMs?: number;
  /** 首字延迟累计 ms（仅流式轮计；平均 TTFT=ttftMs/ttftRounds） */
  ttftMs?: number;
  /** 计得首字延迟的模型轮数（TTFT 平均的分母） */
  ttftRounds?: number;
  endedTs?: number;
  /** 停止态(中断/失败收口)——回放运行条显「已停止」 */
  stopped?: boolean;
  /** 本轮 git 变动增量(轮尾汇总条) */
  changes?: ChangeFile[];
  /** 轮次 checkpoint(每轮精确看到自己的改动、能撤销):路径级前像/后像
   *  blob hash——GUI 本轮 diff 页签(冻结前后像)与 checkpoint 撤销(staleness 闸门)数据面 */
  turn?: TurnFileChange[];
  /** 轮次产物：file/url/command 判别联合,声明+兜底;落档重放同 turn */
  artifacts?: Artifact[];
}

/** 唤醒引用（bg-wake spec §5.1）：id=账本寻址键；name=人读任务名（写入端解析一次，无业务含义缺省——
 *  exec 无 purpose、subagent 回退段、板上无 title）；board=板任务（点击路由团队管理页签，boardRef=板 id）；
 *  kind=账本类（唤醒行区分后台命令/子智能体——显示层前缀按类分型；板任务不带
 *  kind、旧档无 kind 双双回落泛称「后台任务」） */
export interface WakeRef {
  id: string;
  name?: string;
  kind?: 'exec' | 'subagent';
  board?: true;
  boardRef?: string;
}

/** 跨 Sunx 来源净化（user 事件 payload.fromSunx → 条目字段；seg 行读侧同源）：id/name 双非空才收，
 *  否则 undefined（旧档/坏载荷=普通用户条,渲染面零归因行）；runSeq=发送方轮次锚（正整数才收）；
 *  kind 只收 'sunx'|'group'（群组规格；缺席=旧档按 sunx 处理） */
export function parseSunxPeerRef(raw: unknown): SunxPeerRef | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (id === '' || name === '') return undefined;
  const runSeq = typeof r.runSeq === 'number' && Number.isFinite(r.runSeq) && r.runSeq > 0 ? Math.floor(r.runSeq) : undefined;
  const kind = r.kind === 'group' ? 'group' : r.kind === 'sunx' ? 'sunx' : undefined;
  return { id, name, ...(runSeq !== undefined ? { runSeq } : {}), ...(kind !== undefined ? { kind } : {}) };
}

/** i18n 旁车载荷净化（行面/事件面字段不予信任，同 parseWakeRefs 口径）：key 非空串才收；
 *  params 仅收对象形态并逐项收敛为 string|number（缺席=无参数）；整体非法返回 undefined
 *  （旧档/坏载荷=无旁车，条目零 i18n 键） */
export function parseI18nSidecar(raw: unknown): I18nSidecar | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.key !== 'string' || r.key === '') return undefined;
  let params: Record<string, string | number> | undefined;
  if (typeof r.params === 'object' && r.params !== null && !Array.isArray(r.params)) {
    params = {};
    for (const [k, v] of Object.entries(r.params)) {
      if (typeof v === 'string' || typeof v === 'number') params[k] = v;
    }
  }
  return { key: r.key, ...(params !== undefined ? { params } : {}) };
}

/** tool UI 引用净化（tool-result payload.ui / seg 行读侧）：server 非空 + ui:// resourceUri */
export function parseToolUiRef(raw: unknown): ToolUiRef | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const o = raw as { server?: unknown; resourceUri?: unknown };
  if (typeof o.server !== 'string' || o.server === '') return undefined;
  if (typeof o.resourceUri !== 'string' || !o.resourceUri.startsWith('ui://')) return undefined;
  return { server: o.server, resourceUri: o.resourceUri };
}

/** 唤醒载荷净化（notice 事件 payload.wake → 条目字段）：非法形态整条剔除，全非法返回 undefined */
export function parseWakeRefs(raw: unknown): WakeRef[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: WakeRef[] = [];
  for (const it of raw) {
    if (typeof it !== 'object' || it === null) continue;
    const r = it as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id === '') continue;
    out.push({
      id: r.id,
      ...(typeof r.name === 'string' && r.name !== '' ? { name: r.name } : {}),
      ...(r.board === true ? { board: true as const } : {}),
      ...(typeof r.boardRef === 'string' && r.boardRef !== '' ? { boardRef: r.boardRef } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** 内核转录条目(§3.3):段级、payload 完整随档——渲染端零推导 */
export interface KernelEntry {
  /** 全局单调序号(kernel 分配;truncate 截断后不复用) */
  seq: number;
  /** 源事件 ts(确定性:事件 sourced,不取 Date.now) */
  ts: number;
  kind: 'user' | 'assistant' | 'tool' | 'thinking' | 'run' | 'notice' | 'error';
  md: string;
  /** user:随行图片附件（dataURL 形态，≤8 张）——快照/seg 行/wire 全链原样承载 */
  images?: string[];
  /** user:跨 Sunx 消息来源（send_sunx_messages 投递的 user 轮携带）——seg 行随档、
   *  快照/replay 原样回放，GUI 归因行（SunxIcon+名称+点击跳转）数据源；旧档无此字段=普通用户条 */
  fromSunx?: SunxPeerRef;
  /** user:A2UI 结构化动作元数据（旁路元数据；随 seg 行/快照/replay 原样贯通，不进模型上下文） */
  surfaceAction?: SurfaceActionPayload;
  /** user:轮内插入（事件到达时该 run 仍开启——运行中 steer/追加）——seg 行/快照随档，
   *  渲染面据此走紧凑边距且不给编辑入口；旧档缺省由 GUI 轮序启发式兜底 */
  insert?: true;
  /** tool:调用关联面(input 全量随档——折叠/图标/diff 寻址零推导) */
  callId?: string;
  name?: string;
  input?: Record<string, unknown>;
  /** tool:结果回执(call/result 配对回填;text=观察行截断文本 + ok + full=全量观测——detail 展开与恢复面同源) */
  result?: { text: string; ok: boolean; full?: string };
  /** tool:MCP Apps UI 引用（_meta.ui.resourceUri；旁路元数据，不进模型提示词） */
  ui?: ToolUiRef;
  /** notice:回执级别（D82 批D 命令回执入档——warn/error 随档,恢复面/live 臂同源映射显示级） */
  level?: 'warn' | 'error';
  /** i18n 旁车字段（notice/error/tool-result 归约随行）：daemon 结构化本地化键——写链英文不变，
   *  显示层按词库本地化；无值零字段=旧档形态逐字节不变，永不进模型视图 */
  i18n?: I18nSidecar;
  /** notice:后台任务唤醒引用（bg-wake spec §5.1；仅唤醒通知条携带——显示归 run 行前缀，本条不显示） */
  wake?: WakeRef[];
  /** notice:定时唤醒标记（仅 schedule_wakeup/schedule_task 到点通知条携带——
   *  显示前缀「定时唤醒」走 scheduledWakeOfRun 独立配对推导，与 wake 引用词汇零交集） */
  schedule?: true;
  /** notice:恢复唤醒轮标记（仅 attach 收尾自动重估通知条携带——
   *  显示走普通 run 行,sessionRestoredOfRun 独立配对推导,与 wake/schedule 词汇零交集） */
  restored?: true;
  /** notice:目标迭代起始行标记（/goal 自动轮次 2+）——图形面渲染为类后台唤醒的迭代前缀,
   *  点击跳目标页签对应迭代行；本条不落模型上下文 */
  goalIteration?: { goalId: string; round: number; startedAt?: number; kind?: 'adjust' | 'resume' };
  /** thinking:段耗时秒(封段时首尾 ts 差取整) */
  seconds?: number;
  /** thinking:最近一条思考增量 ts(流式中随增量前移)——封段秒数=首增量→本字段(真实思考时长),
   *  端点攒块的静默参数生成窗不计入;缺省回落封段时刻(旧行为) */
  streamTs?: number;
  /** 三态生命周期(渲染中立 spec §7):pending=已发射未执行/running=执行或流式中;done 以缺省
   *  承载(终态行字段省略——journal 轻量,undefined 即 done)。失败不设第四态:result.ok 承载 ✗ */
  status?: 'pending' | 'running' | 'done';
  /** run:收段统计(done 填基础面,runmeta 帧补全/覆盖) */
  meta?: RunMeta;
}

/** 会话统计面(P9 内核化,spec「数据同源,上层只渲染」):计数器口径唯一权威——
 *  usage.turnTotal 为 run 内单调累计(reactor per-request 全量值叠基线,跨帧覆盖幂等),
 *  水位差值法为正确语义(原 GUI 实现);子智能体 usage 为 per-child run 累计,per-child 水位增量并入;
 *  step 计数排除 done 尾帧;ctx 水位 exact 采信/估算只上。TUI/GUI 只读渲染,不再各自累计 */
export interface SessionStats {
  /** 当前轮(最近 model-start)起点 ts;0=无在途轮 */
  turnStartedAt: number;
  turnTokens: number;
  turnCacheTokens: number;
  turnPromptTokens: number;
  turnChildTokens: number;
  turnCompletionTokens: number;
  /** 当前 run 模型请求时长累计 ms（usage.genMsTotal 水位；decode 窗=genMs−ttftMs） */
  turnGenMs: number;
  turnTtftMs: number;
  /** 当前 run 计得首字延迟的模型轮数（usage.ttftRoundsTotal 水位） */
  turnTtftRounds: number;
  sessionTotalTokens: number;
  sessionCacheTokens: number;
  sessionPromptTokens: number;
  sessionChildTokens: number;
  sessionCompletionTokens: number;
  /** 会话模型请求时长累计 ms（跨 run 求和；种子自 run meta genMs 重建） */
  sessionGenMs: number;
  sessionTtftMs: number;
  /** 会话计得首字延迟的模型轮数（跨 run 求和；TTFT 平均=ttftMs/ttftRounds） */
  sessionTtftRounds: number;
  sessionSteps: number;
  sessionTurns: number;
  ctxUsed: number;
  ctxExact: boolean;
  /** 子智能体 usage 水位(childId → 该 child 最近 turnTotal)——内部记账,渲染面勿消费 */
  childWatermarks: Record<string, number>;
}

function zeroSessionStats(): SessionStats {
  return {
    turnStartedAt: 0, turnTokens: 0, turnCacheTokens: 0, turnPromptTokens: 0, turnChildTokens: 0, turnCompletionTokens: 0, turnGenMs: 0, turnTtftMs: 0, turnTtftRounds: 0,
    sessionTotalTokens: 0, sessionCacheTokens: 0, sessionPromptTokens: 0, sessionChildTokens: 0, sessionCompletionTokens: 0, sessionGenMs: 0, sessionTtftMs: 0, sessionTtftRounds: 0,
    sessionSteps: 0, sessionTurns: 0, ctxUsed: 0, ctxExact: false, childWatermarks: {},
  };
}

/** ctx 占用水位(原 TUI chat-model 单点上收):exact=true 端点真实 usage 直接采信(允许回落);
 *  exact=false 装配面估算,只允许向上预告 */
export function applyCtxWatermark(current: number, incoming: number, exact: boolean): number {
  if (!(incoming > 0)) return current;
  return exact ? incoming : Math.max(current, incoming);
}

/** inbox drain step → 来源/正文。结构化 from/text 优先;旧档只带 `messageLine`（`from: text`）时从该行拆。 */
function inboundMessageOf(payload: Record<string, unknown> | undefined): { from: string; to: string; text: string } | undefined {
  if (payload === undefined) return undefined;
  let from = typeof payload.from === 'string' ? payload.from : '';
  let text = typeof payload.text === 'string' ? payload.text : '';
  const line = typeof payload.messageLine === 'string' ? payload.messageLine : '';
  if (line.length > 0) {
    const idx = line.indexOf(': ');
    if (idx > 0) {
      if (from.length === 0) from = line.slice(0, idx);
      if (text.length === 0) text = line.slice(idx + 2);
    }
  }
  if (from.length === 0) return undefined;
  const to = typeof payload.to === 'string' && payload.to.length > 0 ? payload.to : '?';
  return { from, to, text };
}

/** 安静 notice 判定(P10 显示裁定单点):机制回执行(后台任务唤醒通知/定时唤醒通知/恢复唤醒通知/ask 回执/
 *  记忆索引漂移)对用户零信息量——内核忠实归档(journal 审计面保留),但 TUI/GUI 渲染面统一不显示。
 *  原 GUI 私有实现上收:两端同一裁定,防「同会话两端行数不同」分叉 */
export function isQuietNotice(md: string): boolean {
  return md.startsWith(WAKE_NOTICE_TAG) || md.startsWith(SCHEDULE_WAKE_TAG) || md.startsWith(SESSION_RESTORED_TAG) || /^ask p\S+ answered$/.test(md) || md.startsWith('[memory] index changed');
}

/** 未配对 tool 旁挂记账(条目本体已在列,缺面由迟到者回填;同 collector PendingTool) */
interface PendingTool {
  /** 条目 seq(回填按位寻址) */
  seq: number;
  callId?: string;
  name: string;
}

/** pending 池消费单点（callId 精确配对与无 callId FIFO 兜底）：池中首个 pred 命中条按 seq 回填
 *  主链并出池；未命中/条目缺失原样返回 sealed（调用方以引用不等判定命中短路） */
function consumePending(sealed: KernelState, pred: (p: PendingTool) => boolean, fill: (cur: KernelEntry, name: string) => KernelEntry): KernelState {
  const pi = sealed.pending.findIndex(pred);
  if (pi >= 0) {
    const p = sealed.pending[pi]!;
    const idx = sealed.entries.findIndex((x) => x.seq === p.seq);
    if (idx >= 0) {
      return {
        ...sealed,
        entries: replaceAt(sealed.entries, idx, fill(sealed.entries[idx]!, p.name)),
        pending: sealed.pending.filter((_, i) => i !== pi),
      };
    }
  }
  return sealed;
}

/** reducer 态:条目列 + 流式侧记账。openRun/openSeg = 开启中条目 seq(-1 无):run 跨 run 全程,
 *  正文/思考段轮内轮替——两游标独立,「开启中即流式中」的派生面。stats=会话统计面(P9,
 *  水位/计数唯一权威,变更经 kernel stats 事件外抛;seed 从 run meta 重建) */
export interface KernelState {
  entries: KernelEntry[];
  nextSeq: number;
  openRun: number;
  openSeg: number;
  pending: PendingTool[];
  stats: SessionStats;
}

export function initialKernelState(): KernelState {
  return { entries: [], nextSeq: 1, openRun: -1, openSeg: -1, pending: [], stats: zeroSessionStats() };
}

const CAP = 2000; // 档面上限(collector T5δ 同纪律:丢最老环形)
const PLACEHOLDER = '...';

/** done 终稿合并(GUI 语义):互为前缀(重叠)取长;不重叠补入 */
function mergeFinal(acc: string, fin: string): string {
  if (acc === '') return fin;
  if (fin === '') return acc;
  if (fin.startsWith(acc) || acc.startsWith(fin)) return fin.length >= acc.length ? fin : acc;
  return acc + fin;
}

function replaceAt(entries: readonly KernelEntry[], idx: number, next: KernelEntry): KernelEntry[] {
  const copy = entries.slice();
  copy[idx] = next;
  return copy;
}

/** 入列单点:分配 seq、超限丢最老(被裁 tool 条同步退出 pending——防迟到回填死条目) */
function appendEntry(s: KernelState, entry: Omit<KernelEntry, 'seq'>): KernelState {
  const seq = s.nextSeq;
  let pending = s.pending;
  const entries = [...s.entries, { ...entry, seq }];
  if (entries.length > CAP) {
    const dropped = entries.shift();
    if (dropped !== undefined && dropped.kind === 'tool') pending = pending.filter((p) => p.seq !== dropped.seq);
  }
  return { ...s, entries, pending, nextSeq: seq + 1 };
}

/** 开启新段(已开启段先封;新段 seq 记入游标) */
function openSegEntry(s: KernelState, now: number, entry: Omit<KernelEntry, 'seq'>): KernelState {
  const sealed = sealSeg(s, now);
  const next = appendEntry(sealed, entry);
  return { ...next, openSeg: next.nextSeq - 1 };
}

/** 关闭开启中的 assistant/thinking 段(thinking 计秒;run 不在此封——done 专属) */
function sealSeg(s: KernelState, now: number): KernelState {
  if (s.openSeg < 0) return s;
  const idx = s.entries.findIndex((e) => e.seq === s.openSeg);
  if (idx < 0) return { ...s, openSeg: -1 };
  const cur = s.entries[idx]!;
  if (cur.kind !== 'assistant' && cur.kind !== 'thinking') return { ...s, openSeg: -1 };
  // thinking 计秒=首增量→最近增量(真实思考时长):攒块端点的静默参数生成窗不计入
  // (streamTs 随增量前移);缺省回落封段时刻(旧行为)
  const end = cur.kind === 'thinking' && typeof cur.streamTs === 'number' && cur.streamTs > cur.ts ? cur.streamTs : now;
  const seconds = cur.kind === 'thinking' && end > cur.ts ? Math.max(1, Math.ceil((end - cur.ts) / 1000)) : undefined;
  return { ...s, entries: replaceAt(s.entries, idx, { ...cur, status: undefined, ...(seconds !== undefined ? { seconds } : {}) }), openSeg: -1 };
}

/** runmeta changes 载荷净化(外部 payload 不予信任:面缺省回落、空 path 丢弃;v2 runmeta 行重放同用) */
export function sanitizeChanges(raw: unknown): ChangeFile[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ChangeFile[] = [];
  for (const c of raw) {
    const o = (c ?? {}) as Partial<Record<keyof ChangeFile, unknown>>;
    if (typeof o.path !== 'string' || o.path === '') continue;
    out.push({
      path: o.path,
      status: (typeof o.status === 'string' ? o.status : 'modified') as ChangeFile['status'],
      added: typeof o.added === 'number' ? o.added : null,
      deleted: typeof o.deleted === 'number' ? o.deleted : null,
      ...(typeof o.newLines === 'number' ? { newLines: o.newLines } : {}),
    });
  }
  return out;
}

/** 轮次 checkpoint 行净化(行面/事件面字段不予信任,同 sanitizeChanges 口径):path/after 必带,
 *  before/hash 面严判串、deleted 面严判 true——坏行整条弃(缺前像只是不可撤销,不影响 diff 面) */
export function sanitizeTurn(raw: unknown): TurnFileChange[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: TurnFileChange[] = [];
  for (const c of raw) {
    const o = (c ?? {}) as Partial<Record<keyof TurnFileChange, unknown>>;
    if (typeof o.path !== 'string' || o.path === '' || typeof o.after !== 'string' || o.after === '') continue;
    const before = typeof o.before === 'string' && o.before !== '' ? o.before : undefined;
    const beforeDeleted = o.beforeDeleted === true;
    // 非法组合弃置:既无前像 hash 又非「新建」前像 → before 面不落(降级为不可撤销,diff 后像面保留)
    if (before === undefined && !beforeDeleted && o.beforeDeleted !== undefined) continue;
    out.push({
      path: o.path,
      ...(before !== undefined ? { before } : {}),
      ...(beforeDeleted ? { beforeDeleted: true } : {}),
      after: o.after,
      ...(o.afterDeleted === true ? { afterDeleted: true } : {}),
    });
  }
  return out;
}

/** 轮次产物行净化（行面字段不予信任，同 sanitizeChanges 口径）：kind 判别联合逐类校验——
 *  file=path 必带非空+source 枚举收敛+callId 严判；url=http(s) 形态；command=非空；title/desc
 *  严判非空串截 120；缺/未知 kind 整条丢弃；key 去重保首现——坏行整条弃 */
export function sanitizeArtifacts(raw: unknown): Artifact[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Artifact[] = [];
  const seen = new Set<string>();
  const str = (v: unknown, cap = 120): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const t = v.trim();
    return t === '' ? undefined : t.slice(0, cap);
  };
  const push = (a: Artifact): void => {
    const key = artifactKey(a);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(a);
  };
  for (const a of raw) {
    const o = (a ?? {}) as Partial<Record<string, unknown>>;
    const kind = typeof o.kind === 'string' ? o.kind : '';
    const title = str(o.title);
    const desc = str(o.desc);
    const meta = { ...(title !== undefined ? { title } : {}), ...(desc !== undefined ? { desc } : {}) };
    if (kind === 'url') {
      const url = str(o.url, 2048);
      if (url === undefined || !/^https?:\/\//i.test(url)) continue;
      push({ kind: 'url', url, source: 'tool', ...meta });
      continue;
    }
    if (kind === 'command') {
      const command = str(o.command, 500);
      if (command === undefined) continue;
      push({ kind: 'command', command, source: 'tool', ...meta });
      continue;
    }
    if (kind !== 'file') continue;
    const path = typeof o.path === 'string' && o.path !== '' ? o.path : undefined;
    if (path === undefined || typeof o.source !== 'string') continue;
    if (o.source !== 'write' && o.source !== 'edit' && o.source !== 'bash' && o.source !== 'tool') continue;
    const callId = typeof o.callId === 'string' && o.callId !== '' ? o.callId : undefined;
    push({ kind: 'file', path, source: o.source, ...(callId !== undefined ? { callId } : {}), ...meta });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * 事件 → 转录条目纯归约(state 进出零副作用)。子智能体事件(payload.subagent)另轨——主流零条目
 * (G8d 同口径);usage/step/ctx/route/model-end/approval 系/task 系/gate 系/delegation 系零条目。
 */
/** G14.2xx 子智能体转录投影入口(agents 页签对齐主对话):剥 payload.subagent 标签后走同一
 *  内核归约——tool/token/reasoning 各事件与主对话逐字段同构(主对话排除门不受扰,两投影并存) */
export function applySubagentEvent(state: KernelState, e: SessionEvent): KernelState {
  if (typeof e.payload?.subagent !== 'string') return applyEvent(state, e);
  const payload = { ...(e.payload as Record<string, unknown>) };
  delete payload.subagent;
  return applyEvent(state, { ...e, payload });
}

/** 开启段寻址 O(1) 快路径(4A-3):openSeg 游标几乎恒指向列尾(开启中段=最新条),尾命中即返回;
 *  未命中才倒序线性回扫(段边界事件 sealSeg 后游标=-1,不进此函数)——token/reasoning 增量从
 *  每次 O(N) findIndex 全列扫描降为 O(1) 尾查,长会话流式逐帧成本与档长解耦 */
function findEntryIndexBySeq(entries: ReadonlyArray<KernelEntry>, seq: number): number {
  const lastIdx = entries.length - 1;
  if (lastIdx >= 0 && entries[lastIdx]!.seq === seq) return lastIdx;
  for (let i = lastIdx - 1; i >= 0; i -= 1) {
    if (entries[i]!.seq === seq) return i;
  }
  return -1;
}

export function applyEvent(state: KernelState, e: SessionEvent): KernelState {
  const sub = e.payload?.subagent;
  if (typeof sub === 'string' && sub.length > 0) {
    // 子智能体事件另轨:转录零条目(主链不可见,G8d);usage 例外入统计面(P9 child token per-child 水位)
    if (e.type !== 'usage') return state;
    const total = e.payload?.turnTotal;
    if (typeof total !== 'number') return state;
    const prev = state.stats.childWatermarks[sub] ?? 0;
    const delta = Math.max(0, total - prev);
    if (delta === 0 && total === prev) return state;
    return {
      ...state,
      stats: {
        ...state.stats,
        turnChildTokens: state.stats.turnChildTokens + delta,
        sessionChildTokens: state.stats.sessionChildTokens + delta,
        childWatermarks: { ...state.stats.childWatermarks, [sub]: total },
      },
    };
  }
  switch (e.type) {
    case 'token': {
      const text = e.text ?? '';
      if (text === '') return state;
      if (state.openSeg >= 0) {
        const idx = findEntryIndexBySeq(state.entries, state.openSeg);
        const cur = idx >= 0 ? state.entries[idx]! : undefined;
        if (cur !== undefined && cur.kind === 'assistant') {
          return { ...state, entries: replaceAt(state.entries, idx, { ...cur, md: cur.md + text }) };
        }
      }
      return openSegEntry(state, e.ts, { ts: e.ts, kind: 'assistant', md: text, status: 'running' }); // 思考先行:开启段是 thinking 则先封
    }
    case 'reasoning': {
      const text = e.text ?? '';
      if (text === '') return state;
      if (state.openSeg >= 0) {
        const idx = findEntryIndexBySeq(state.entries, state.openSeg);
        const cur = idx >= 0 ? state.entries[idx]! : undefined;
        if (cur !== undefined && cur.kind === 'thinking') {
          return { ...state, entries: replaceAt(state.entries, idx, { ...cur, md: cur.md + text, streamTs: e.ts }) };
        }
      }
      return openSegEntry(state, e.ts, { ts: e.ts, kind: 'thinking', md: text, status: 'running', streamTs: e.ts });
    }
    case 'tool-call': {
      const sealed = sealSeg(state, e.ts);
      const callId = typeof e.payload?.callId === 'string' && e.payload.callId !== '' ? e.payload.callId : undefined;
      const name = e.text ?? PLACEHOLDER;
      if (callId !== undefined) {
        const pi = sealed.pending.findIndex((p) => p.callId === callId);
        if (pi >= 0) {
          // result 先行的乱序路径:name/input 回填同条(seq/ts 保持 result 到达时刻的入列位)
          const p = sealed.pending[pi]!;
          const idx = sealed.entries.findIndex((x) => x.seq === p.seq);
          if (idx >= 0) {
            const cur = sealed.entries[idx]!;
            const input = e.payload?.input;
            const pending = sealed.pending.slice();
            pending[pi] = { ...p, name };
            return {
              ...sealed,
              entries: replaceAt(sealed.entries, idx, {
                ...cur,
                name,
                // P11 三态:call 回填即生命周期对齐(单调钳制:running 不回退)——占位条(无 result)随载荷升
                // pending/running(执行起点同 callId 二次 call 幂等回填,乱序迟到 pending 帧不降级);
                // result 先行条已终态(result 在场即 done,status 不回填)
                status: cur.result !== undefined ? undefined : e.payload?.status === 'running' ? 'running' : (cur.status ?? 'pending'),
                ...(input !== undefined && typeof input === 'object' ? { input: input as Record<string, unknown> } : {}),
              }),
              pending,
            };
          }
        }
      }
      const input = e.payload?.input;
      const next = appendEntry(sealed, {
        ts: e.ts,
        kind: 'tool',
        md: '',
        status: e.payload?.status === 'running' ? 'running' : 'pending',
        ...(callId !== undefined ? { callId } : {}),
        name,
        ...(input !== undefined && typeof input === 'object' ? { input: input as Record<string, unknown> } : {}),
      });
      return { ...next, pending: [...next.pending, { seq: next.nextSeq - 1, ...(callId !== undefined ? { callId } : {}), name }] };
    }
    case 'tool-result': {
      const sealed = sealSeg(state, e.ts);
      const callId = typeof e.payload?.callId === 'string' && e.payload.callId !== '' ? e.payload.callId : undefined;
      // 工具结果图片随档(截屏的图片要能回显时显示):KernelEntry.images 复用
      // user attachments 同字段(全链 wire/快照原样承载),GUI mapEntries 已透传
      const rawImgs = e.payload?.images;
      const imgs = Array.isArray(rawImgs) ? rawImgs.filter((x): x is string => typeof x === 'string') : undefined;
      const hasImgs = imgs !== undefined && imgs.length > 0;
      const ui = parseToolUiRef(e.payload?.ui);
      const result = {
        text: e.text ?? '',
        ok: typeof e.payload?.ok === 'boolean' ? e.payload.ok : true,
        // 全量观测随档(batch-runner payload.full):detail 展开与恢复面同一来源,live/restore 零推导
        ...(typeof e.payload?.full === 'string' ? { full: e.payload.full } : {}),
      };
      // i18n 旁车随档(事件携带时各配对路径统一透传——配对回填/迟到配对/result 先行/孤儿条同值)
      const i18n = e.i18n;
      // 收 done:status 删字段(终态行字段省略——undefined 即 done,✗ 面由 result.ok 承载)
      const fill = (cur: KernelEntry, name: string): KernelEntry => ({ ...cur, name, result, status: undefined, ...(hasImgs ? { images: imgs } : {}), ...(i18n !== undefined ? { i18n } : {}), ...(ui !== undefined ? { ui } : {}) });
      if (callId !== undefined) {
        const consumed = consumePending(sealed, (p) => p.callId === callId, fill);
        if (consumed !== sealed) return consumed;
        // 迟到配对(等待结果显示在两行、等待行恒运行中的根修):同 callId 的在列
        // 未决条目原位回填——pending 池是内存态,GUI 重连重播种/daemon 重启后快照条(status running)
        // 不在池,迟到 result 走占位新条即裂两行且原行永卡运行中;按 callId 回寻 heals 重连/重启两面
        const li = sealed.entries.findIndex((x) => x.kind === 'tool' && x.callId === callId && x.result === undefined);
        if (li >= 0) {
          const cur = sealed.entries[li]!;
          return { ...sealed, entries: replaceAt(sealed.entries, li, fill(cur, cur.name ?? PLACEHOLDER)) };
        }
        // result 先到:占位条即刻入列(callId 留账,等 call 回填 name/input)——有 result 即终态,无 status;
        // 动词取载荷 tool(拒绝/坏参调用零 call 帧,载荷名即行的唯一动词源;迟到 call 回填同名校验一致)
        const verb = typeof e.payload?.tool === 'string' && e.payload.tool !== '' ? e.payload.tool : PLACEHOLDER;
        const next = appendEntry(sealed, { ts: e.ts, kind: 'tool', md: '', callId, name: verb, result, ...(hasImgs ? { images: imgs } : {}), ...(i18n !== undefined ? { i18n } : {}), ...(ui !== undefined ? { ui } : {}) });
        return { ...next, pending: [...next.pending, { seq: next.nextSeq - 1, callId, name: verb }] };
      }
      // 无 callId:FIFO 兜底配最老的无 callId 未配对条(pendingCalls 同口径)
      const consumed = consumePending(sealed, (p) => p.callId === undefined, fill);
      if (consumed !== sealed) return consumed;
      // 孤儿 result:以 payload.tool 为动词独立成条(完备条,不进 pending)——即刻终态,无 status
      const tool = e.payload?.tool;
      const verb = typeof tool === 'string' && tool.length > 0 ? tool : PLACEHOLDER;
      return appendEntry(sealed, { ts: e.ts, kind: 'tool', md: '', name: verb, result, ...(hasImgs ? { images: imgs } : {}), ...(i18n !== undefined ? { i18n } : {}), ...(ui !== undefined ? { ui } : {}) });
    }
    case 'user': {
      // localEcho=GUI 本地乐观回显(提交/队列续发,恒为新回合):即便 GUI 尚未消费 done、openRun 仍开,
      // 也不得误标轮内插入;真实运行中 user 事件(steer 到达)才由 openRun 判定
      const insert = e.payload?.localEcho !== true && state.openRun >= 0;
      const sealed = sealSeg(state, e.ts);
      const imgs = e.images;
      const peer = parseSunxPeerRef(e.payload?.fromSunx);
      const surfaceAction = parseSurfaceActionPayload(e.surfaceAction);
      return appendEntry(sealed, { ts: e.ts, kind: 'user', md: e.text ?? '', ...(imgs !== undefined && imgs.length > 0 ? { images: imgs } : {}), ...(peer !== undefined ? { fromSunx: peer } : {}), ...(surfaceAction !== undefined ? { surfaceAction } : {}), ...(insert ? { insert: true as const } : {}) });
    }
    case 'notice': {
      const sealed = sealSeg(state, e.ts);
      const wake = parseWakeRefs(e.payload?.wake);
      const scheduled = e.payload?.schedule === true;
      const restored = e.payload?.restored === true;
      // 回执级别严判（D82 批D:行面/载荷面字段不予信任,非 warn/error 缺省=普通 notice）
      const rawLevel = e.payload?.level;
      const level = rawLevel === 'warn' || rawLevel === 'error' ? rawLevel : undefined;
      const giRaw = e.payload?.goalIteration;
      const giStartedAt = giRaw !== null && typeof giRaw === 'object' && typeof (giRaw as { startedAt?: unknown }).startedAt === 'number' ? (giRaw as { startedAt: number }).startedAt : undefined;
      const giKindRaw = giRaw !== null && typeof giRaw === 'object' ? (giRaw as { kind?: unknown }).kind : undefined;
      const giKind = giKindRaw === 'adjust' || giKindRaw === 'resume' ? (giKindRaw as 'adjust' | 'resume') : undefined;
      const goalIteration =
        giRaw !== null && typeof giRaw === 'object' && typeof (giRaw as { goalId?: unknown }).goalId === 'string' && typeof (giRaw as { round?: unknown }).round === 'number'
          ? { goalId: (giRaw as { goalId: string }).goalId, round: (giRaw as { round: number }).round, ...(giStartedAt !== undefined ? { startedAt: giStartedAt } : {}), ...(giKind !== undefined ? { kind: giKind } : {}) }
          : undefined;
      const row: Omit<KernelEntry, 'seq'> = { ts: e.ts, kind: 'notice', md: e.text ?? '', ...(level !== undefined ? { level } : {}), ...(wake !== undefined ? { wake } : {}), ...(scheduled ? { schedule: true as const } : {}), ...(restored ? { restored: true as const } : {}), ...(goalIteration !== undefined ? { goalIteration } : {}), ...(e.i18n !== undefined ? { i18n: e.i18n } : {}) };
      // 模型切换说明先于提交回显（提示应该在上面）：GUI 本地回显 user 条
      // 先行入核（HTTP 提交路径 daemon 不产 user 帧），说明帧后到——切换语义上先于发送，插到
      // 尾随 user 条之前（seq 顺延重排保持单调；重播种后即盘面本序）
      if (e.payload?.modelSwitch === true) {
        const last = sealed.entries[sealed.entries.length - 1];
        if (last !== undefined && last.kind === 'user') {
          const placed = appendEntry({ ...sealed, entries: sealed.entries.slice(0, -1) }, row);
          return { ...placed, entries: [...placed.entries, { ...last, seq: placed.nextSeq }], nextSeq: placed.nextSeq + 1 };
        }
      }
      return appendEntry(sealed, row);
    }
    case 'error':
      // 不封段(G14.51):done 必发,收口让位——运行中旁路错误只入条,开启段留给 done 合并
      return appendEntry(state, { ts: e.ts, kind: 'error', md: e.text ?? 'error', ...(e.i18n !== undefined ? { i18n: e.i18n } : {}) });
    case 'agent-message': {
      // 主会话只投影投递给 leader 的消息(inbox 本就只落 to 档;队友互发不进 leader 转录——可观测面在收件人页)
      const p = e.payload as { from?: unknown; to?: unknown; text?: unknown } | undefined;
      const to = typeof p?.to === 'string' && p.to.length > 0 ? p.to : '';
      if (to !== LEADER_RECIPIENT) return state;
      const from = typeof p?.from === 'string' && p.from.length > 0 ? p.from : '?';
      const sealed = sealSeg(state, e.ts);
      return appendEntry(sealed, { ts: e.ts, kind: 'notice', md: `[${from} → ${to}] ${typeof p?.text === 'string' ? p.text : ''}` });
    }
    case 'model-start': {
      const sealed = sealSeg(state, e.ts);
      if (sealed.openRun >= 0) return sealed; // run 内续轮:不重插 run 条,轮窗计数器不清
      const next = appendEntry(sealed, { ts: e.ts, kind: 'run', md: '', status: 'running' });
      // 轮窗重置与开轮计数(P9):run 即「本轮」窗口——turn 面计数器清零,sessionTurns+1
      return {
        ...next,
        openRun: next.nextSeq - 1,
        stats: { ...next.stats, turnStartedAt: e.ts, turnTokens: 0, turnCacheTokens: 0, turnPromptTokens: 0, turnChildTokens: 0, turnCompletionTokens: 0, turnGenMs: 0, turnTtftMs: 0, turnTtftRounds: 0, sessionTurns: next.stats.sessionTurns + 1 },
      };
    }
    case 'usage': {
      // P9 统计面:水位差值法(reactor turnTotal=run 内单调累计,per-request 全量值叠基线跨帧幂等)。
      // 子智能体 usage 已在前置守卫分流(per-child 水位),此处恒为主链。
      // completion/genMs 同水位(run 内单调累计——输出 tokens 与生成时长,token 速度两元)
      const p = e.payload ?? {};
      if (typeof p.turnTotal !== 'number') return state;
      const turnDelta = Math.max(0, p.turnTotal - state.stats.turnTokens);
      const cacheTotal = typeof p.cacheHitTotal === 'number' ? p.cacheHitTotal : null;
      const promptTotal = typeof p.promptTotal === 'number' ? p.promptTotal : null;
      const completionTotal = typeof p.completionTotal === 'number' ? p.completionTotal : null;
      const genMsTotal = typeof p.genMsTotal === 'number' ? p.genMsTotal : null;
      const ttftMsTotal = typeof p.ttftMsTotal === 'number' ? p.ttftMsTotal : null;
      const ttftRoundsTotal = typeof p.ttftRoundsTotal === 'number' ? p.ttftRoundsTotal : null;
      const cacheDelta = cacheTotal !== null ? Math.max(0, cacheTotal - state.stats.turnCacheTokens) : 0;
      const promptDelta = promptTotal !== null ? Math.max(0, promptTotal - state.stats.turnPromptTokens) : 0;
      const completionDelta = completionTotal !== null ? Math.max(0, completionTotal - state.stats.turnCompletionTokens) : 0;
      const genMsDelta = genMsTotal !== null ? Math.max(0, genMsTotal - state.stats.turnGenMs) : 0;
      const ttftMsDelta = ttftMsTotal !== null ? Math.max(0, ttftMsTotal - state.stats.turnTtftMs) : 0;
      const ttftRoundsDelta = ttftRoundsTotal !== null ? Math.max(0, ttftRoundsTotal - state.stats.turnTtftRounds) : 0;
      if (turnDelta === 0 && cacheDelta === 0 && promptDelta === 0 && completionDelta === 0 && genMsDelta === 0 && ttftMsDelta === 0 && ttftRoundsDelta === 0 && p.turnTotal === state.stats.turnTokens) return state;
      return {
        ...state,
        stats: {
          ...state.stats,
          turnTokens: p.turnTotal,
          sessionTotalTokens: state.stats.sessionTotalTokens + turnDelta,
          ...(cacheTotal !== null ? { turnCacheTokens: cacheTotal, sessionCacheTokens: state.stats.sessionCacheTokens + cacheDelta } : {}),
          ...(promptTotal !== null ? { turnPromptTokens: promptTotal, sessionPromptTokens: state.stats.sessionPromptTokens + promptDelta } : {}),
          ...(completionTotal !== null ? { turnCompletionTokens: completionTotal, sessionCompletionTokens: state.stats.sessionCompletionTokens + completionDelta } : {}),
          ...(genMsTotal !== null ? { turnGenMs: genMsTotal, sessionGenMs: state.stats.sessionGenMs + genMsDelta } : {}),
          ...(ttftMsTotal !== null ? { turnTtftMs: ttftMsTotal, sessionTtftMs: state.stats.sessionTtftMs + ttftMsDelta } : {}),
          ...(ttftRoundsTotal !== null ? { turnTtftRounds: ttftRoundsTotal, sessionTtftRounds: state.stats.sessionTtftRounds + ttftRoundsDelta } : {}),
        },
      };
    }
    case 'ctx': {
      // P9 统计面:ctx 水位(exact 采信/估算只上,applyCtxWatermark 单点)
      const used = applyCtxWatermark(state.stats.ctxUsed, typeof e.payload?.used === 'number' ? e.payload.used : 0, e.payload?.exact === true);
      const exact = e.payload?.exact === true;
      if (used === state.stats.ctxUsed && exact === state.stats.ctxExact) return state;
      return { ...state, stats: { ...state.stats, ctxUsed: used, ctxExact: exact } };
    }
    case 'step': {
      // P9 统计面:步数计账=模型被调用的轮数(终稿轮也计):直答轮=1 步,
      // 每个工具出牌批再+1
      const bumped: KernelState = { ...state, stats: { ...state.stats, sessionSteps: state.stats.sessionSteps + 1 } };
      // inbox drain 的 messageLine 步:转录气泡与 agent-message 同形,来源名在方括号左侧
      const note = inboundMessageOf(e.payload);
      if (note === undefined) return bumped;
      const sealed = sealSeg(bumped, e.ts);
      return appendEntry(sealed, { ts: e.ts, kind: 'notice', md: `[${note.from} → ${note.to}] ${note.text}` });
    }
    case 'done': {
      // ① 思考段先封(thinking 先行);开启 assistant 段合并终稿(同文不重复),无开启段且终稿非空才独立成条
      let st = state;
      const segIdx = st.openSeg >= 0 ? st.entries.findIndex((x) => x.seq === st.openSeg) : -1;
      const seg = segIdx >= 0 ? st.entries[segIdx] : undefined;
      if (seg !== undefined && seg.kind === 'thinking') st = sealSeg(st, e.ts);
      const finalText = e.text ?? '';
      if (seg !== undefined && seg.kind === 'assistant') {
        st = { ...st, entries: replaceAt(st.entries, segIdx, { ...seg, md: mergeFinal(seg.md, finalText), status: undefined }), openSeg: -1 };
      } else if (finalText.trim() !== '') {
        st = appendEntry({ ...st, openSeg: -1 }, { ts: e.ts, kind: 'assistant', md: finalText });
      } else {
        st = { ...st, openSeg: -1 };
      }
      // ② 封 run:meta 基础面(steps/runSteps/tokensUsed/stopped 出自 done 载荷;seconds 首尾 ts 差;
      //    cacheTokens/changes 等 runmeta 帧补全——权威统计晚于 done 到达,帧覆盖语义)
      if (st.openRun >= 0) {
        const ridx = st.entries.findIndex((x) => x.seq === st.openRun);
        const run = ridx >= 0 ? st.entries[ridx] : undefined;
        if (run !== undefined && run.kind === 'run') {
          const seconds = e.ts > run.ts ? Math.round((e.ts - run.ts) / 1000) : undefined;
          const p = e.payload ?? {};
          const stopped = typeof p.stopReason === 'string' && p.stopReason !== 'done';
          // steps/runSteps 不取 done 载荷(1 轮 1 动作误显示多步的根修):载荷=reactor
          // 链全宽步号,与 stats 模型动作轮口径不一致。权威=stats——主链 live 另有 kernel pump
          // 逐变更同步;子智能体投影/影子水合只走 applyEvent,须在 done 落盘 stats,否则重启后
          // RunFooter 仅剩 tokens/时刻、步数蒸发。本轮=会话累计 − 前一收口 run 的累计水位。
          const steps = st.stats.sessionSteps;
          let baseline = 0;
          for (let i = ridx - 1; i >= 0; i -= 1) {
            const prev = st.entries[i]!;
            if (prev.kind === 'run' && typeof prev.meta?.steps === 'number') {
              baseline = prev.meta.steps;
              break;
            }
          }
          const runSteps = Math.max(0, steps - baseline);
          const meta: RunMeta = {
            ...(run.meta ?? {}),
            ...(seconds !== undefined ? { seconds } : {}),
            ...(typeof p.tokensUsed === 'number' ? { tokens: p.tokensUsed } : {}),
            ...(typeof p.completionUsed === 'number' && p.completionUsed > 0 ? { completionTokens: p.completionUsed } : {}),
            ...(typeof p.genMs === 'number' && p.genMs > 0 ? { genMs: p.genMs } : {}),
            ...(typeof p.ttftMs === 'number' && p.ttftMs > 0 ? { ttftMs: p.ttftMs } : {}),
            ...(typeof p.ttftRounds === 'number' && p.ttftRounds > 0 ? { ttftRounds: p.ttftRounds } : {}),
            ...(stopped ? { stopped: true } : {}),
            endedTs: e.ts,
            ...(steps > 0 ? { steps, runSteps } : {}),
          };
          st = { ...st, entries: replaceAt(st.entries, ridx, { ...run, status: undefined, meta }) };
        }
      }
      return { ...st, openRun: -1, openSeg: -1 };
    }
    case 'runmeta': {
      // 收尾元数据帧:末个 run 条补全/覆盖统计(晚于 done 帧——run 条已封;无 run 条不动)
      const p = e.payload ?? {};
      let idx = -1;
      for (let i = state.entries.length - 1; i >= 0; i -= 1) {
        if (state.entries[i]!.kind === 'run') {
          idx = i;
          break;
        }
      }
      if (idx < 0) return state;
      const cur = state.entries[idx]!;
      const changes = sanitizeChanges(p.changes);
      const turn = sanitizeTurn(p.turn);
      const artifacts = sanitizeArtifacts(p.artifacts);
      const meta: RunMeta = {
        ...(cur.meta ?? {}),
        ...(typeof p.seconds === 'number' ? { seconds: p.seconds } : {}),
        ...(typeof p.steps === 'number' ? { steps: p.steps } : {}),
        ...(typeof p.runSteps === 'number' ? { runSteps: p.runSteps } : {}),
        ...(typeof p.tokens === 'number' ? { tokens: p.tokens } : {}),
        ...(typeof p.cacheTokens === 'number' ? { cacheTokens: p.cacheTokens } : {}),
        ...(typeof p.completionTokens === 'number' && p.completionTokens > 0 ? { completionTokens: p.completionTokens } : {}),
        ...(typeof p.genMs === 'number' && p.genMs > 0 ? { genMs: p.genMs } : {}),
        ...(typeof p.ttftMs === 'number' && p.ttftMs > 0 ? { ttftMs: p.ttftMs } : {}),
        ...(typeof p.ttftRounds === 'number' && p.ttftRounds > 0 ? { ttftRounds: p.ttftRounds } : {}),
        ...(typeof p.endedTs === 'number' ? { endedTs: p.endedTs } : {}),
        ...(p.stopped === true ? { stopped: true } : {}),
        ...(changes !== undefined && changes.length > 0 ? { changes } : {}),
        ...(turn !== undefined && turn.length > 0 ? { turn } : {}),
        ...(artifacts !== undefined && artifacts.length > 0 ? { artifacts } : {}),
      };
      return { ...state, entries: replaceAt(state.entries, idx, { ...cur, meta }) };
    }
    case 'bg-task':
    case 'catalog-changed':
    case 'model-retry':
      // GUI 旁路直播(后台账本/清单变点/请求重连计数):不产转录条目、不承担段边界——中途收口不得拆流式正文
      return state;
    case 'tool-args': {
      // 生成期入参进度(write/edit 在途文本/行数):**首片 delta=思考→出牌的相变边界**
      // (对标 Anthropic content_block_stop:OpenAI 兼容流无显式思考结束帧,任一工具首片 delta 即
      // 等价边界——他方 Agent 同款语义)——封开放的 thinking 段,「思考了 Ns」=真实思考时长;
      // 开启段是 assistant 正文时不封(防拆流式正文);后续帧 openSeg=-1 自然免套。
      // 已由生成期 pending tool-call 出生的 write/edit 条目按 callId 原位追加流式字段增量，
      // 展开体直接随增量更新 diff 行；未出生(无 callId/条目不在)则仅走思考封段。
      const tool = typeof e.payload?.tool === 'string' ? e.payload.tool : '';
      const callId = typeof e.payload?.callId === 'string' && e.payload.callId !== '' ? e.payload.callId : undefined;
      let next = state;
      if (callId !== undefined && (tool === 'write' || tool === 'edit')) {
        const idx = next.entries.findIndex((x) => x.kind === 'tool' && x.callId === callId && x.result === undefined);
        if (idx >= 0) {
          const cur = next.entries[idx]!;
          const input: Record<string, unknown> = { ...(cur.input ?? {}) };
          const path = typeof e.payload?.path === 'string' && e.payload.path !== '' ? e.payload.path : undefined;
          if (path !== undefined) input.path = path;
          const textDelta = typeof e.payload?.textDelta === 'string' ? e.payload.textDelta : '';
          const oldDelta = typeof e.payload?.oldTextDelta === 'string' ? e.payload.oldTextDelta : '';
          if (tool === 'write' && textDelta !== '') {
            input.content = `${typeof input.content === 'string' ? input.content : ''}${textDelta}`;
          } else if (tool === 'edit') {
            if (oldDelta !== '') input.oldString = `${typeof input.oldString === 'string' ? input.oldString : ''}${oldDelta}`;
            if (textDelta !== '') input.newString = `${typeof input.newString === 'string' ? input.newString : ''}${textDelta}`;
          }
          if (path !== undefined || textDelta !== '' || oldDelta !== '') {
            next = { ...next, entries: replaceAt(next.entries, idx, { ...cur, name: tool, input }) };
          }
        }
      }
      const openIdx = next.openSeg >= 0 ? next.entries.findIndex((e) => e.seq === next.openSeg) : -1;
      const open = openIdx >= 0 ? next.entries[openIdx] : undefined;
      if (open !== undefined && open.kind === 'thinking') return sealSeg(next, e.ts);
      return next;
    }
    default: {
      // 非流内事件(route/approval 系/task 系/delegation 系)一律先封流式段
      // ——collector G14.213 同构:不产条目的事件也承担段边界职责;model-end 流内
      // 不封(每模型轮收尾即发——封段会把轮内正文与 done 终稿裂成重复两条,实测 TUI 往返抓出);
      // usage/step/ctx 已升级显式统计面分支(P9),不再走流内免封清单
      const inStream = e.type === 'model-end';
      return inStream ? state : sealSeg(state, e.ts);
    }
  }
}

/** 历史播种(v3 档装载/attach 派生):入参 seq>0 原样沿用(seg 行 seq 与 live 同源——truncate 行
 *  upToSeq 对位依赖),缺省/0 才续发(链派生等异源播种);nextSeq = max+1。播种条目一律视为已闭合
 *  (不动流式记账/配对池),不触发 kernel 事件(kernel 侧职责) */
export function applySeed(state: KernelState, entries: ReadonlyArray<Omit<KernelEntry, 'seq'> & { seq?: number }>): KernelState {
  let auto = state.nextSeq;
  let maxSeq = state.nextSeq - 1;
  const seeded: KernelEntry[] = entries.map((e) => {
    const seq = typeof e.seq === 'number' && Number.isInteger(e.seq) && e.seq > 0 ? e.seq : auto++;
    if (seq > maxSeq) maxSeq = seq;
    return { ...e, seq } as KernelEntry;
  });
  let st: KernelState = { ...state, entries: [...state.entries, ...seeded] };
  while (st.entries.length > CAP) {
    const dropped = st.entries.shift();
    if (dropped !== undefined && dropped.kind === 'tool') st = { ...st, pending: st.pending.filter((p) => p.seq !== dropped.seq) };
  }
  // 统计面重建(P9):会话累计自历史 run meta 派生(G14.18 口径——回放会话累计不从零起);
  // tokens/cache/completion/genMs/ttft 逐 run 求和,steps 取末次覆盖值(载荷为累计口径),turns 数 run 条
  let totalTokens = 0;
  let totalCache = 0;
  let totalCompletion = 0;
  let totalGenMs = 0;
  let totalTtftMs = 0;
  let totalTtftRounds = 0;
  let steps = 0;
  let turns = 0;
  for (const e of st.entries) {
    if (e.kind === 'run') {
      turns += 1;
      if (e.meta !== undefined) {
        totalTokens += e.meta.tokens ?? 0;
        totalCache += e.meta.cacheTokens ?? 0;
        totalCompletion += e.meta.completionTokens ?? 0;
        totalGenMs += e.meta.genMs ?? 0;
        totalTtftMs += e.meta.ttftMs ?? 0;
        totalTtftRounds += e.meta.ttftRounds ?? 0;
        steps = Math.max(steps, e.meta.steps ?? 0);
      }
    }
  }
  if (totalTokens > 0 || totalCache > 0 || totalCompletion > 0 || totalGenMs > 0 || totalTtftMs > 0 || totalTtftRounds > 0 || steps > 0 || turns > 0) {
    st = { ...st, stats: { ...st.stats, sessionTotalTokens: totalTokens, sessionCacheTokens: totalCache, sessionCompletionTokens: totalCompletion, sessionGenMs: totalGenMs, sessionTtftMs: totalTtftMs, sessionTtftRounds: totalTtftRounds, sessionSteps: steps, sessionTurns: turns } };
  }
  return { ...st, nextSeq: maxSeq + 1 };
}
