/** 会话事件日志（规格 docs/superpowers/specs/2026-09-17-session-persistence-resume-design.md D1/D3/D4/D5）：
 *  每会话一文件 data/sessions/<sessionId>.jsonl 追加只增。
 *  事件词汇封闭枚举 schema v1：新增持久化状态必须先登记新事件类型 + 对应重放动作 + 重放一致性断言，三者同批。
 *  写=事件级即时落盘（逐事件 append，运行中即写，崩溃丢失窗口=在飞一步；生命周期点写 header，
 *  规格 docs/superpowers/specs/2026-09-22-event-level-journal-persistence-design.md）；
 *  读=逐行解析重放（尾行撕裂/中段损坏重放到上一条完整事件、未知版本由调用方拒载）。 */
import * as fs from 'fs';
import * as path from 'path';
import type { ContextItem, GoalRun, HistoryStep, ModelTier, ReasoningEffort, SessionEvent, SurfaceActionPayload } from '../types';
import type { WakeRef } from './entry';
import { newId } from '../ids';
// ChatItem/TodoItem 仍住在 TUI 会话控制器（D80① 外迁留档残留：type-only 边，运行时零依赖；
// 彻底消除待 v1/v2 msg 行淘汰数据格式迁移，独立议题）
// arch-check-allow(R1): type-only 边运行时零依赖（D80① 外迁留档残留；消除待 v1/v2 msg 行淘汰数据格式迁移）
import type { ChatItem, TodoItem } from '../tui/session';
// CtxSnapshot 类型定义在上下文域（src/harness/context/index.ts）——journal 是持久化层，type-only import 防反向依赖；
// 此处 re-export 保 Task 1 消费方零改动
import type { CtxSnapshot } from '../harness/context/index';
export type { CtxSnapshot };

/** 分档血缘（rewind+fork 规格 §5.1）：upToLine=源档 1-based 行号，新档含源档第 1..upToLine 行 */
interface ForkedFrom {
  sourceSessionId: string;
  upToLine: number;
  kind: 'rewind' | 'fork';
}

/** write 影子快照条目：path=相对项目根 POSIX；deleted=true 表示写入时文件不存在（hash 置空串）；
 *  afterHash=本次落盘后的后像 blob hash（「不兼容旧会话，就是读快照」——
 *  每次改动一张冻结快照 before→after，diff 查询不再读现盘） */
export interface SnapshotEntry {
  path: string;
  hash: string;
  deleted?: true;
  afterHash?: string;
  /** 产生本捕获的工具调用 id（`step:N-idx:i`，每刀独立快照）：落盘订阅在 tool-result
   *  回执时回标——callId 是 /diff 面按调用 id 直取的寻址键（重启后 snapshots 行同字段回查） */
  callId?: string;
}

interface JournalHeader {
  t: 'header';
  v: number;
  id: string;
  createdAt: string;
  /** 分档来源（branchFrom 产物；原生会话档无此字段） */
  forkedFrom?: ForkedFrom;
}

/** 封闭事件词汇 schema v1 */
export type JournalEvent =
  | JournalHeader
  | { t: 'user'; text: string; files?: SnapshotEntry[] }
  | { t: 'snapshots'; files: SnapshotEntry[] }
  | { t: 'msg'; item: ChatItem }
  /** 已入档消息的终态覆盖（归档富化回写）：subagent 归档把 detail/subagentMeta 富化进既有 SPAWN 调用行——
   *  归档时该行已以 'msg' 入档，不回写即 resume/rewind 回放退回裸调用行、Ctrl+B 历史归档全消失（真机「6 个只显示 1 个」） */
  | { t: 'msg-update'; item: ChatItem }
  | { t: 'chain'; steps: HistoryStep[] }
  | { t: 'compact'; chainFrom: number; compacted: ContextItem[] }
  | { t: 'todos'; items: TodoItem[] }
  /** 用户级会话参数快照（末值覆盖）：tier=档位、effort=思考强度、modelId=/model 选择（`源/模型`；undefined 字段=该项回缺省） */
  | { t: 'model'; tier?: ModelTier; effort?: ReasoningEffort; modelId?: string }
  | { t: 'view'; expandAll: boolean; latestFull: boolean }
  /** G14.15 run 收尾元数据(GUI Worked 行/统计回放):daemon run 结束时落——秒数/步数/tokens/结束时刻。
   *  G14.100 changes=本轮 git 变动增量(路径/状态/±行数)——GUI 轮尾汇总条(展开逐文件/撤销) */
  | { t: 'runmeta'; seconds?: number; steps?: number; runSteps?: number; tokens?: number; cacheTokens?: number; completionTokens?: number; genMs?: number; ttftMs?: number; ttftRounds?: number; endedTs?: number; stopped?: boolean; changes?: Array<{ path: string; status: string; added: number | null; deleted: number | null }>; turn?: import('../types').TurnFileChange[]; artifacts?: import('../types').Artifact[] }
  // ===== v3 段级行(session-kernel spec §3.2,journal v3 档专用;reduceJournal 忽略——TUI 重放不受扰) =====
  /** 转录段行:即终态条目(user/notice/error/tool)与闭合段(assistant/thinking,seconds=思考秒);seq=live 序号原样随档(truncate 对位依赖)。
   *  v3 写面单形态(P11-T2 渲染中立):user md=裸文、tool md 恒 ''(字段单源,读侧零归一) */
  | { t: 'seg'; kind: 'user' | 'assistant' | 'tool' | 'thinking' | 'notice' | 'error'; md: string; ts: number; seq: number; images?: string[]; callId?: string; name?: string; input?: Record<string, unknown>; seconds?: number; level?: 'warn' | 'error'; wake?: WakeRef[]; schedule?: boolean; restored?: boolean; goalIteration?: { goalId: string; round: number; startedAt?: number; kind?: 'adjust' | 'resume' }; fromSunx?: import('../types').SunxPeerRef; surfaceAction?: SurfaceActionPayload; i18n?: import('../types').I18nSidecar; ui?: import('../types').ToolUiRef; insert?: boolean }
  /** 工具条回填行(重放按 seq upsert:name/input/result 缺面回填——纯字段回填,无 md 重算;i18n 旁车同行回填) */
  | { t: 'seg-update'; seq: number; ts: number; name?: string; input?: Record<string, unknown>; result?: { text: string; ok: boolean }; images?: string[]; i18n?: import('../types').I18nSidecar; ui?: import('../types').ToolUiRef }
  /** run 条开启行(md='' 条目;收尾统计由 runmeta 行对位,悬空 run-open 重放标 stopped) */
  | { t: 'run-open'; ts: number; seq: number }
  /** 视界截断行(rewind/compact/reset;upToSeq=0 即全清;重放在流中位置即时生效) */
  | { t: 'truncate'; upToSeq: number }
  /** 等待队列行(P5 内核化 spec §12;整列重写——每次变更一行全量,重放取末行为准;reduceJournal 忽略) */
  | { t: 'steer'; items: Array<{ seq: number; text: string; front: boolean; images?: string[]; fromSunx?: import('../types').SunxPeerRef; surfaceAction?: SurfaceActionPayload }> }
  /** 板面影子投影行(G14.2xx 内核层落库):task-/gate- 面事件原件落档(内核 shadow 透传)——attach 回种
   *  影子投影时经 boardEventFrom 翻译折叠,重启/重连/换渲染层后板面不再空;reduceJournal 忽略 */
  | { t: 'board'; e: SessionEvent }
  /** 委派影子投影行(同上):delegation 起止事件原件落档(applyDelegation 直接消费),attach 回种委派面 */
  | { t: 'delegation'; e: SessionEvent }
  /** 子智能体流影子投影行(同上):payload.subagent 标签事件原件落档——attach 以帧重放给渲染层,
   *  子智能体活动面(agent 页签)跨重启/换渲染层可重建;reduceJournal 忽略 */
  | { t: 'subagent'; e: SessionEvent }
  /** 定时调度机制行(sunx P2 Task 3):arm 落未触发态行、到点触发/被替换落 firedAt 终态行——
   *  attach 重布防回放(未触发 re-arm,R7 停机跨越=补发一次注明延迟;已触发跳过)。reduceSegRows 读面
   *  (reduceWakeScheduleRows),reduceJournal 忽略(机制行非转录);旧档无此行=行为不变 */
  | { t: 'wake-schedule'; id: string; fireAt: number; note: string; taskSpec?: string; external?: string; firedAt?: number }
  /** 挂起持久化机制行（sunx P2 Task 4）：suspend 入口落 pending-open（pid/kind/req 原件）、
   *  resolve/deny 出口落 pending-resolve（pid+结果摘要）——审计①+attach 回放未决转恢复轮素材②
   *  （reducePendingRows 读面,reduceJournal 忽略——机制行非转录;旧档无此行=行为不变） */
  | { t: 'pending-open'; pid: string; kind: 'ask' | 'approval' | 'plan-approval'; req: unknown }
  | { t: 'pending-resolve'; pid: string; outcome: string }
  /** 会话前缀快照落档行(spec:会话档生命周期快照冻结):items=快照条目,
   *  sig=漂移基线签名;重放末条合法行为准,载荷不合法的行视同不存在(v3 零兼容,未知行双向可忽略) */
  | { t: 'ctx-snap'; items: unknown; sig: unknown };

export interface SessionMeta extends SessionSidecarMeta {
  id: string;
  file: string;
  updatedAt: number;
  firstUser?: string;
  /** 建档时刻（journal header createdAt 直读；旁车不另存创建时间防双源漂移） */
  createdAt?: string;
  forkedFrom?: ForkedFrom;
}

/** 会话级旁车元数据（G14.17：<dataDir>/sessions/<id>.meta.json，单文件读改写合并——
 *  daemon run 收尾与 TUI closeTask 同构写入，rename 写标题；列表/回溯面零重放直读） */
export interface SessionSidecarMeta {
  /** 自定义会话名（G14.16 标题统一流；缺省回落 firstUser 摘要） */
  title?: string;
  /** 末次活动 epoch ms（run 收尾/closeTask；列表排序仍以 journal mtime 为准） */
  updatedAt?: number;
  /** 会话工作区根(worktree 会话=树真实路径;悬浮卡显真实地址/复制钮消费) */
  root?: string;
  /** 累计 run 数（TUI 侧取台账 summary().runs，serve 侧逐 run +1） */
  runs?: number;
  /** 累计链步数 */
  steps?: number;
  /** 累计 tokens（主链口径；TUI 另记子智能体 childTokens） */
  tokens?: number;
  /** 累计运行秒数 */
  seconds?: number;
  /** 累计 prompt 缓存命中 tokens（reactor usage 事件 cacheHitTotal 口径） */
  cacheTokens?: number;
  /** 累计 prompt tokens（真实上下文逐请求消耗） */
  promptTokens?: number;
  /** 累计子智能体 tokens（TUI 口径；serve 暂缺子智能体聚合不写） */
  childTokens?: number;
  /** 末次上文占用（ctx 事件 exact 权威值；快照语义非累计） */
  ctxUsed?: number;
  /** 末次窗口预算（resolveRunWindow 同源） */
  ctxWindow?: number;
  /** 末次模型（id/label/provider 同源字符串） */
  model?: string;
  /** 末次思考强度 */
  effort?: string;
  /** 末次算力档（D82 批A 持久缺口补齐：daemon setTier 此前仅内存,重启回落缺省而 model/effort
   *  经 meta 持久——三选择面持久化机制归一）
   */
  tier?: string;
  /** 权限模式(G14.2xx 运行中切换即刻落,attach 回放——重启不再回落缺省;值域 dontAsk/manual/plan) */
  mode?: string;
  /** 辅助会话标记(G14.29 /btw /side 旁路档)——listSessions 全列表滤除,不进 RECENTS 与 /resume */
  side?: boolean;
  /** 辅助会话编号:父档 sideCount=N 持久化,辅助档题=辅助对话 N */
  sideCount?: number;
  /** 辅助会话回指父档 journalId(重进主会话列其辅助对话) */
  sideOf?: string;
  /** 辅助会话自身序号(fork 建档时落档,标题仅展示不承载语义——nextSideSeq 推导单源;存量档无此键
   *  回退标题正则) */
  sideSeq?: number;
  /** 归档标记:纯标记态——主列表/RECENTS/TUI /resume 滤除,会话本体零行为差异 */
  archived?: boolean;
  /** 归档时刻 epoch ms(归档页排序;撤销即删键) */
  archivedAt?: number;
  /** GUI 编辑重发/回到此轮的旧时间线标记:值=接替它的新档 id。档保留在盘,
   *  listSessions 滤除——否则每回退一次列表多一条同名会话 */
  rewoundTo?: string;
  /** 会话形态(sunx 设计 §17.1 实例身份三元组):出生写一次,不改档。string 而非联合——
   *  旁车 JSON 保持宽容、消费侧收窄(读侧白名单键值校验既有纪律);缺席=standard 不落键 */
  kind?: string;
  /** Sunx 所属群（群组规格 §3.2）：出生写一次；缺席=默认群 `grp_default`（读取兜底，
   *  不批量改写存量）。换群走 PATCH /session/:id/group 覆盖本键；房间历史不迁移 */
  groupId?: string;
  /** 品性替代序次(改品性=尾追替代行,+1/次;缺席=初版未替代)——实例身份三元组的第三面 */
  charterRev?: number;
  /** 品性当前全文(sunx P2 Task 7):POST /charter 编辑时与 charterRev 同拍落盘——
   *  attach reCast 品性读面的事实源(charterLayer 构造即冻结恒出生文,快照 sig.charter 不随编辑动;
   *  缺席=未编辑过,回落快照出生文——旧档/未编辑会话字节不变) */
  charterText?: string;
  /** 定时任务执行会话标记(「定时任务的会话时间左侧显示定时任务图标」):
   *  调度执行建会话时出生写一次;侧栏会话行据此在相对时间左侧挂钟面标记。缺席=普通会话 */
  scheduled?: boolean;
  /** 通道会话标记(channels spec §4):IM 通道建会话时出生写一次,值=通道配置 id;
   *  侧栏「通道」分组据此消费(spec §4 Task 13),缺席=普通会话 */
  channel?: string;
  /** 平台聊天会话标识:飞书 oc_/Telegram chat id 等——悬浮卡显示+复制用;
   *  出生写一次(通道建会话时),绑定档反查缺席(旧会话//new 后解绑)时的权威源 */
  chatId?: string;
  /** 聊天名称(「hover 显示聊天名称,单聊=聊天人名称,群聊=群聊名称」):
   *  出生写一次(通道建会话时,chatTitleOf 铸形),悬浮卡聊天行显示面;绑定档反查缺席时同权威源口径 */
  chatTitle?: string;
  /** 目标运行记录（/goal 目标模式；一目标一卡，最近在后；目标页签/顶栏/侧栏摘要数据源） */
  goals?: GoalRun[];
}

const SIDECAR_KEYS: ReadonlyArray<keyof SessionSidecarMeta> = [
  'title', 'updatedAt', 'runs', 'steps', 'tokens', 'seconds', 'root',
  'cacheTokens', 'promptTokens', 'childTokens', 'ctxUsed', 'ctxWindow', 'model', 'effort', 'tier', 'mode', 'side',
  'archived', 'archivedAt', 'sideCount', 'sideOf', 'sideSeq', 'rewoundTo', 'kind', 'charterRev', 'charterText',
  'scheduled', 'channel', 'chatId', 'chatTitle', 'groupId', 'goals',
];
/** 字符串值键（其余键一律 number 值，类型不合法即弃该键防脏数据回流）。root（根修）：
 *  写侧早已落盘、读侧漏列=按数字键校验被丢——列表行/attach 归位恒读不到真根(树会话重启回主分支/hover 主根真根因) */
const SIDECAR_STR_KEYS: ReadonlySet<string> = new Set(['title', 'model', 'effort', 'tier', 'mode', 'sideOf', 'rewoundTo', 'root', 'kind', 'charterText', 'channel', 'chatId', 'chatTitle', 'groupId']);
/** 布尔值键（G14.29 side 辅助会话标记 / archived 归档标记 / scheduled 定时任务执行会话标记） */
const SIDECAR_BOOL_KEYS: ReadonlySet<string> = new Set(['side', 'archived', 'scheduled']);

/** 读会话旁车元数据：缺失/坏 JSON/未知键一律容错（未知键丢弃防脏数据回流），值类型不合法即弃该键 */
export function readSessionMeta(dataDir: string, id: string): SessionSidecarMeta {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(sessionsDir(dataDir), id + '.meta.json'), 'utf8')) as Record<string, unknown>;
    return sidecarMetaOf(raw);
  } catch {
    return {};
  }
}

/** 旁车 JSON → 会话元数据净化单点（sync/async 两读面共享）：键白名单+值类型校验逐字段同判 */
function sanitizeGoalRun(raw: unknown): GoalRun | null {
  if (raw === null || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'string' || o.id === '' || typeof o.text !== 'string') return null;
  const status = o.status;
  if (status !== 'running' && status !== 'done' && status !== 'failed' && status !== 'paused' && status !== 'ended') return null;
  if (typeof o.startedAt !== 'number' || !Number.isFinite(o.startedAt)) return null;
  const iterations: GoalRun['iterations'] = [];
  if (Array.isArray(o.iterations)) {
    for (const it of o.iterations) {
      if (it === null || typeof it !== 'object') continue;
      const x = it as Record<string, unknown>;
      if (typeof x.round !== 'number' || !Number.isFinite(x.round) || typeof x.startedAt !== 'number' || !Number.isFinite(x.startedAt)) continue;
      const st = x.status;
      if (st !== 'running' && st !== 'verifying' && st !== 'passed' && st !== 'failed' && st !== 'impossible' && st !== 'paused') continue;
      const criteria: NonNullable<GoalRun['iterations'][number]['criteria']> = [];
      if (Array.isArray(x.criteria)) {
        for (const c of x.criteria) {
          if (c === null || typeof c !== 'object') continue;
          const cc = c as Record<string, unknown>;
          if (typeof cc.desc !== 'string') continue;
          criteria.push({ desc: cc.desc, passed: cc.passed === true, ...(typeof cc.evidence === 'string' && cc.evidence !== '' ? { evidence: cc.evidence } : {}) });
        }
      }
      iterations.push({
        round: x.round,
        ...(x.kind === 'adjust' || x.kind === 'iteration' || x.kind === 'resume' ? { kind: x.kind } : {}),
        startedAt: x.startedAt,
        ...(typeof x.endedAt === 'number' && Number.isFinite(x.endedAt) ? { endedAt: x.endedAt } : {}),
        status: st,
        ...(criteria.length > 0 ? { criteria } : {}),
      });
    }
  }
  return {
    id: o.id,
    text: o.text,
    ...(typeof o.name === 'string' && o.name !== '' ? { name: o.name } : {}),
    status,
    startedAt: o.startedAt,
    ...(typeof o.endedAt === 'number' && Number.isFinite(o.endedAt) ? { endedAt: o.endedAt } : {}),
    iterations,
    ...(typeof o.error === 'string' && o.error !== '' ? { error: o.error } : {}),
  };
}

function sidecarMetaOf(raw: Record<string, unknown>): SessionSidecarMeta {
  const out: SessionSidecarMeta = {};
  if (Array.isArray(raw.goals)) {
    const goals: GoalRun[] = [];
    for (const g of raw.goals.slice(-20)) {
      const clean = sanitizeGoalRun(g);
      if (clean !== null) goals.push(clean);
    }
    if (goals.length > 0) out.goals = goals;
  }
  for (const k of SIDECAR_KEYS) {
    if (k === 'goals') continue;
    const v = raw[k];
    if (SIDECAR_STR_KEYS.has(k)) {
      if (typeof v === 'string' && v.trim() !== '') (out as Record<string, unknown>)[k] = v;
    } else if (SIDECAR_BOOL_KEYS.has(k)) {
      if (typeof v === 'boolean') (out as Record<string, unknown>)[k] = v;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

/** 读会话旁车元数据异步版（4B-2 listSessionsAsync 消费）：fs.promises.readFile 直读,净化单点
 *  （sidecarMetaOf）与 sync 版共享——缺失/坏 JSON 同归空表 */
async function readSessionMetaAsync(dataDir: string, id: string): Promise<SessionSidecarMeta> {
  try {
    const raw = JSON.parse(await fs.promises.readFile(path.join(sessionsDir(dataDir), id + '.meta.json'), 'utf8')) as Record<string, unknown>;
    return sidecarMetaOf(raw);
  } catch {
    return {};
  }
}

/** 辅助对话 fork 档视图起点裁剪（「只 fork 继承上下文,不显示之前的时间线」）：
 *  剥转录面行（seg/seg-update/run-open/runmeta/subagent/delegation/board/todos/snapshots/msg 等）,
 *  留 header/ctx-snap/chain/compact/steer——模型侧上下文完整继承(chain 行即主链),GUI 视图从空时间线
 *  开始(辅助对话自己的段行随对话增量落档)。坏行保留(半行撕裂由装载侧容错);handleBranch side 分支
 *  与测试同调此单点 */
export function pruneSideForkArchive(dataDir: string, id: string): void {
  const file = path.join(sessionsDir(dataDir), `${id}.jsonl`);
  flushBufferedJournalForPath(file); // 4A-4 读-your-writes：重写面前同步收口——缓冲窗内的行不因整档重写丢失
  const kept = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => {
      if (line === '') return false;
      try {
        const r = JSON.parse(line) as { t?: unknown };
        return r.t === 'header' || r.t === 'ctx-snap' || r.t === 'chain' || r.t === 'compact' || r.t === 'steer';
      } catch {
        return true;
      }
    });
  fs.writeFileSync(file, `${kept.join('\n')}\n`, 'utf8');
}

/** 写会话旁车元数据（读改写合并单点）：patch 只落已知键且剔除 undefined——调用方自行
 *  读旧值算累计（runs/tokens 等加法语义在调用面，本帮手只管合并与原子性） */
export function writeSessionMeta(dataDir: string, id: string, patch: SessionSidecarMeta): void {
  const merged = { ...readSessionMeta(dataDir, id) };
  for (const k of SIDECAR_KEYS) {
    const v = patch[k];
    if (v !== undefined) (merged as Record<string, unknown>)[k] = v;
  }
  fs.mkdirSync(sessionsDir(dataDir), { recursive: true });
  fs.writeFileSync(path.join(sessionsDir(dataDir), id + '.meta.json'), JSON.stringify(merged), 'utf8');
}

/** 归档打标/撤销(读改写+原子语义同 writeSessionMeta):archived=true 落 archived+archivedAt;
 *  false 两键同删(撤销)——writeSessionMeta 无删键路径,此处自管合并体 */
export function markSessionArchived(dataDir: string, id: string, archived: boolean): void {
  const merged = { ...readSessionMeta(dataDir, id) } as Record<string, unknown>;
  if (archived) {
    merged.archived = true;
    merged.archivedAt = Date.now();
  } else {
    delete merged.archived;
    delete merged.archivedAt;
  }
  fs.mkdirSync(sessionsDir(dataDir), { recursive: true });
  fs.writeFileSync(path.join(sessionsDir(dataDir), id + '.meta.json'), JSON.stringify(merged), 'utf8');
}

/** 会话真清(purge,受控删除唯一落点):sessions 目录内 `<id>.` 前缀全家(journal/meta/transcript 等
 *  伴生档)+ 两面会话私有档(gui/sessions/<id>.json、tui/sessions/<id>.json——后者现状无档,条件清理)。
 *  工作区级档(tui/ui-state.json 等)不触;缺文件静默跳过(幂等) */
export function purgeSession(dataDir: string, id: string): void {
  const dir = sessionsDir(dataDir);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    names = [];
  }
  for (const f of names) {
    if (!f.startsWith(`${id}.`)) continue;
    try {
      fs.rmSync(path.join(dir, f), { force: true, recursive: true });
    } catch {
      /* 单文件失败不阻断全家清理(幂等重试可达) */
    }
  }
  const slugDir = path.dirname(dataDir);
  for (const p of [path.join(slugDir, 'gui', 'sessions', `${id}.json`), path.join(slugDir, 'tui', 'sessions', `${id}.json`)]) {
    try {
      fs.rmSync(p, { force: true });
    } catch {
      /* 幂等 */
    }
  }
  // 会话绑定旁档(「会话删除后一并删除」):任务板账本+会话级团队目录
  // (`<dataDir>/tasks/ledger-<id>.jsonl`、`<dataDir>/teams/<id>/`——均以 journalId 键,缺文件静默幂等)
  try {
    fs.rmSync(path.join(dataDir, 'tasks', `ledger-${id}.jsonl`), { force: true });
  } catch {
    /* 幂等 */
  }
  try {
    fs.rmSync(path.join(dataDir, 'teams', id), { force: true, recursive: true });
  } catch {
    /* 幂等 */
  }
}

/** 主 journal 的辅助会话 journal id 清单(meta.sideOf 回指扫描;目录不可读=空列) */
export function sideJournalsOf(dataDir: string, id: string): string[] {
  const dir = sessionsDir(dataDir);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const f of names) {
    if (!f.endsWith('.meta.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { side?: unknown; sideOf?: unknown };
      if (meta.side !== true || meta.sideOf !== id) continue;
      out.push(f.slice(0, -'.meta.json'.length));
    } catch {
      /* 坏 meta 行跳过 */
    }
  }
  return out;
}

/** 辅助会话连带清理(「只有删除主会话后,才一同删除辅助会话内容」):
 *  side 全家逐个 purgeSession(档+gui/tui 页签态+任务板账本+团队目录),返回被清 journal id
 *  供调用方(删除面)接力清浏览器状态/pty 锚杀 */
export function purgeSideJournals(dataDir: string, id: string): string[] {
  const out: string[] = [];
  for (const jid of sideJournalsOf(dataDir, id)) {
    purgeSession(dataDir, jid);
    out.push(jid);
  }
  return out;
}

interface ParsedJournal {
  events: JournalEvent[];
  /** 与 events 一一对应的原始行（branchFrom 逐字节复制用） */
  lines: string[];
  truncated: boolean;
}

interface JournalReplay {
  version: number | undefined;
  chain: HistoryStep[];
  chainFrom: number;
  compacted: ContextItem[];
  messages: ChatItem[];
  nextSeq: number;
  history: string[];
  todos: TodoItem[];
  tier?: ModelTier;
  effort?: ReasoningEffort;
  /** /model 选择 id（`源/模型`；undefined = 缺省主模型） */
  modelId?: string;
  view: { expandAll: boolean; latestFull: boolean };
  /** 会话前缀快照（ctx-snap 归约；末条合法行为准，载荷不合法视同不存在） */
  snapshot?: CtxSnapshot;
}

/** 会话 id（「所有随机 id 统一 前缀_UUIDv4」）：`sess_` + UUID v4（ids.ts 单点,
 *  文件名安全）。列表排序走 updatedAt（破坏性更新:旧档不迁移不删除,字符集仍过 validSessionId） */
export function newSessionId(): string {
  return newId('sess');
}

/** 会话日志目录：<dataDir>/sessions */
export function sessionsDir(dataDir: string): string {
  return path.join(dataDir, 'sessions');
}

/** 会话索引文件名（派生物，语义对齐 memory/MEMORY.md）：listSessions 每次全量重建 */
export const SESSIONS_INDEX_NAME = 'INDEX.md';

/** 会话索引重建（OKF index 件，模型可读面的定位单点）：listSessions 收尾时由元数据全量重写——
 *  行形态 `- <id> | <updatedAt ISO> | <标题/摘要截断 80 字> | <标记>`（updatedAt 降序 = 列表同序）。
 *  写失败旁路降级不击穿列表（索引是派生物，丢行了下次 listSessions 重建即可）。 */
function writeSessionsIndex(dataDir: string, metas: SessionMeta[]): void {
  const lines = metas.map((m) => {
    const summary = (m.title ?? m.firstUser ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const marks: string[] = [];
    if (m.archived === true) marks.push('archived');
    if (m.sideOf !== undefined) marks.push(`side-of-${m.sideOf}`);
    const stamp = new Date(m.updatedAt).toISOString();
    return `- ${m.id} | ${stamp} | ${summary} | ${marks.join(',')}`;
  });
  const text = `# Session Index\n\n> <id>.transcript.md = readable projection; <id>.jsonl = byte-exact source of record.\n\n${lines.join('\n')}\n`;
  try {
    // 写前比对（审计补：listSessions 是 /workspaces 计数面与侧栏刷新的公共路径——
    // 无变更照写=每次 GET 都动盘；派生物逐字节相同即跳过，churn 归零且新鲜度语义不变）
    const file = path.join(sessionsDir(dataDir), SESSIONS_INDEX_NAME);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
    fs.writeFileSync(file, text, 'utf8');
  } catch {
    /* 旁路：索引是派生物，失败不阻断列表消费 */
  }
}

/** 计划书落盘单点（交稿协议）：`<dataDir>/sessions/<journalId>.plan.md` 覆盖写，
 *  返回绝对路径（GUI 经既有 /session/:id/file 端点打开——数据目录已放行,零新端点）。
 *  命名沿用 `<id>.` 旁车前缀先例（<id>.jsonl/<id>.meta.json 同族）：purgeSession 的前缀全家清理
 *  天然覆盖——删除会话即删除计划文件（删除即无痕纪律,零新增清理面）。每轮修订覆盖写（journal
 *  全量留档不受影响——链 'plan' 行与工具行才是权威事实源,文件是给人看的工件） */
export function writePlanDoc(dataDir: string, journalId: string, name: string, doc: string): string {
  const file = path.join(sessionsDir(dataDir), `${journalId}.plan.md`);
  fs.mkdirSync(sessionsDir(dataDir), { recursive: true });
  // 文件首行=计划名(「计划文件要有计划名」):提示词骨架不含 H1 标题——doc 无前导
  // `# ` 标题时前置 `# <name>`,有则保留原文(模型自拟标题优先,不双标题)
  const firstLine = doc.slice(0, Math.max(0, doc.indexOf('\n') + 1));
  const hasTitle = /^[ \t]*# /.test(firstLine);
  const body = hasTitle ? doc : `# ${name}\n\n${doc}`;
  fs.writeFileSync(file, body, 'utf8');
  return file;
}

/** 档装载规模守卫上限（桌面启动挂死根修防线）：单档字节/事件数超限=档已被异常回写
 *  灌爆——fail-bounded 拒载并给出可读错误（用户侧归档/清理后重开），绝不静默吞掉继续死磕解析投影。
 *  上限取「真实长任务」量级远超合法档：128MB/百万事件,合法档永不可达,异常档早死早报 */
const JOURNAL_MAX_FILE_BYTES = 128 * 1024 * 1024;
const JOURNAL_MAX_EVENTS = 1_000_000;

/** 装载前置守卫（单点,parseJournalFile 消费;测试注入小上限构造边界）。超限抛带档名与实测值的
 *  明确错误——调用面（attach/恢复/TUI resume）各自既有 catch 面承载,无需新增通道 */
export function assertJournalLoadable(file: string, limits?: { maxBytes?: number; maxEvents?: number }): void {
  const maxBytes = limits?.maxBytes ?? JOURNAL_MAX_FILE_BYTES;
  const st = fs.statSync(file);
  if (st.size > maxBytes) {
    throw new Error(`journal too large to load (${st.size} bytes > ${maxBytes} limit): ${file} — the journal was abnormally bloated (e.g. duplicated appends); archive or clean up this session, then reopen it`);
  }
  if ((limits?.maxEvents ?? JOURNAL_MAX_EVENTS) <= 0) throw new Error(`journal event cap must be positive: ${file}`);
}

/** 逐行解析：坏行（尾行撕裂/中段损坏）停在上一条完整事件并标 truncated（fail-bounded）。
 *  4A-4 读-your-writes：读盘前先同步收口该路径的活动缓冲 journal（缓冲窗内的行落盘后才读）。
 *  装载前过规模守卫（assertJournalLoadable）——异常巨档确定失败,不进解析投影拖死宿主 */
export function parseJournalFile(file: string): ParsedJournal {
  flushBufferedJournalForPath(file);
  assertJournalLoadable(file);
  const events: JournalEvent[] = [];
  const lines: string[] = [];
  let truncated = false;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.length === 0) continue;
    try {
      events.push(JSON.parse(line) as JournalEvent);
      lines.push(line);
    } catch {
      truncated = true;
      break;
    }
  }
  return { events, lines, truncated };
}

/** todos 载荷净化：仅收三态 status 条目（text 非字符串回落 ''；缺/非法 status 整条丢弃） */
function normalizeTodoItems(raw: unknown[]): TodoItem[] {
  const out: TodoItem[] = [];
  for (const it of raw) {
    const o = (it ?? {}) as { text?: unknown; status?: unknown };
    if (o.status !== 'pending' && o.status !== 'in_progress' && o.status !== 'completed') continue;
    out.push({ text: typeof o.text === 'string' ? o.text : '', status: o.status });
  }
  return out;
}

/** ctx-snap 行面净化单点（行面字段不予信任——journal 既有口径）：任一字段形态不合法即整行视同不存在。
 *  part 五值闭集（§2.1 扩 agents/teams——旧档三值行原样通过，五段行不再被误判坏档）；
 *  sig 两清单字段可选（在场须为 string，缺省即旧档形态——restore 侧 `?? ''` 容错，归约面不吞不补）；
 *  sig.charter 同法随档（sunx §17.1，string|null 两形在场皆合法，无字段即旧档形态——
 *  不透传则 attach 回种后 charterLayer=null，后续刷新点 rebuild 掉品性层、破坏重建字节稳定）；
 *  sig 两层基线字段名随 AGENTS.md 硬切更名（sunshinex→agentsDoc、globalSunshine→globalAgents，
 *  快照形态演进零兼容——旧键名不在识别集，携旧键行整行视同不存在，零迁移） */
function normalizeCtxSnap(items: unknown, sig: unknown): CtxSnapshot | undefined {
  if (!Array.isArray(items) || typeof sig !== 'object' || sig === null) return undefined;
  const out: CtxSnapshot['items'] = [];
  for (const it of items) {
    const o = (it ?? {}) as { part?: unknown; kind?: unknown; content?: unknown };
    if ((o.part !== 'instructions' && o.part !== 'skills' && o.part !== 'agents' && o.part !== 'teams' && o.part !== 'memory') || typeof o.kind !== 'string' || typeof o.content !== 'string') return undefined;
    out.push({ part: o.part, kind: o.kind, content: o.content });
  }
  const s = sig as Record<string, unknown>;
  if (typeof s.skills !== 'string' || typeof s.memory !== 'string' || !(s.agentsDoc === null || typeof s.agentsDoc === 'string') || !(s.globalAgents === null || typeof s.globalAgents === 'string')) return undefined;
  if (!(s.agents === undefined || typeof s.agents === 'string') || !(s.teams === undefined || typeof s.teams === 'string')) return undefined;
  if (!(s.charter === undefined || s.charter === null || typeof s.charter === 'string')) return undefined;
  if (!(s.strategy === undefined || s.strategy === null || typeof s.strategy === 'string')) return undefined;
  return {
    items: out,
    sig: {
      skills: s.skills,
      memory: s.memory,
      agentsDoc: s.agentsDoc as string | null,
      globalAgents: s.globalAgents as string | null,
      ...(typeof s.agents === 'string' ? { agents: s.agents } : {}),
      ...(typeof s.teams === 'string' ? { teams: s.teams } : {}),
      ...(s.charter !== undefined ? { charter: s.charter as string | null } : {}),
      ...(s.strategy !== undefined ? { strategy: s.strategy as string | null } : {}),
    },
  };
}

/** 重放归约（封闭词汇 v1）：链累积、压缩后态覆盖（末值语义）、消息直汇、user 汇输入历史、todos/model/view 末值覆盖 */
export function reduceJournal(events: JournalEvent[]): JournalReplay {
  const r: JournalReplay = {
    version: undefined,
    chain: [],
    chainFrom: 0,
    compacted: [],
    messages: [],
    nextSeq: 0,
    history: [],
    todos: [],
    view: { expandAll: false, latestFull: false },
    snapshot: undefined,
  };
  for (const e of events) {
    switch (e.t) {
      case 'header':
        r.version = e.v;
        break;
      case 'chain':
        r.chain.push(...e.steps);
        break;
      case 'compact':
        r.chainFrom = e.chainFrom;
        r.compacted = e.compacted;
        break;
      case 'msg':
        r.messages.push(e.item);
        r.nextSeq = Math.max(r.nextSeq, e.item.seq);
        break;
      case 'msg-update': {
        // 消息终态覆盖：同 seq 原位替换（append-only 序不动）；基行缺失（崩溃窗口内 update 先行落盘）防御性追加，内容不蒸发
        const idx = r.messages.findIndex((m) => m.seq === e.item.seq);
        if (idx >= 0) r.messages[idx] = e.item;
        else r.messages.push(e.item);
        r.nextSeq = Math.max(r.nextSeq, e.item.seq);
        break;
      }
      case 'user':
        r.history.push(e.text);
        break;
      case 'todos':
        r.todos = normalizeTodoItems(e.items as unknown[]);
        break;
      case 'model':
        r.tier = e.tier;
        r.effort = e.effort;
        r.modelId = e.modelId;
        break;
      case 'view':
        r.view = { expandAll: e.expandAll, latestFull: e.latestFull };
        break;
      case 'ctx-snap': {
        const snap = normalizeCtxSnap(e.items, e.sig);
        if (snap !== undefined) r.snapshot = snap; // 末行为准；不合法行视同不存在
        break;
      }
      // ===== 显式忽略面（D81 穷尽守卫的裁决登记）：v3 段级行/机制行归 seglog 读面专取（各读面
      // 单点见 journal.ts 行注释）——reduceJournal=上下文/参数面重放（v1/v2+快照行），转录/板影/
      // 调度/挂起各行非本读面,逐个显式 break 保隐式漏网变显式裁决 =====
      case 'snapshots':
      case 'seg':
      case 'seg-update':
      case 'run-open':
      case 'runmeta':
      case 'truncate':
      case 'steer':
      case 'board':
      case 'delegation':
      case 'subagent':
      case 'wake-schedule':
      case 'pending-open':
      case 'pending-resolve':
        break;
      default: {
        // D81 穷尽守卫（D11 describeIncomplete 先例同形）：JournalEvent 新增行类型未在此 switch
        // 显式裁决（处理或登记忽略）即编译红；运行期未知行（parse 盲转保留的未来行）落此忽略
        const _exhaustive: never = e;
        void _exhaustive;
        break;
      }
    }
  }
  return r;
}

const HEAD_READ_INITIAL = 16 * 1024;
const HEAD_READ_CAP = 512 * 1024;
/** 档案头摘要缓存容量（4B-2 提至 5000）：listSessionsAsync 异步扫盘共享本缓存——跨年
 *  长驻 daemon 多工作区多域（projects/sunx/channels）档案键无界增长防線；满额逐最旧插入项
 *  （Map 保序,非 .clear() 整清——热键零雪崩重读） */
const SESSION_HEAD_CACHE_CAP = 5000;

interface CachedSessionHead {
  readonly mtimeMs: number;
  readonly size: number;
  readonly firstUser?: string;
  readonly forked?: ForkedFrom;
  readonly headerCreatedAt?: string;
}

/** 档案头 8 行摘要缓存（按 file → {mtimeMs,size} 验鲜）：避免每次 /workspaces、/sessions/recent、
 *  /sunx/sessions 轮询重复同步 readFileSync 全部 10MB+ 历史 jsonl 阻塞 Electron 主进程事件循环 */
const sessionHeadCache = new Map<string, CachedSessionHead>();

/** 缓存外窥（测试面,journal.listsessions.test 容量治理钉测消费）：现尺寸与键在否的实时视图 */
export function sessionHeadCacheProbeForTest(): { readonly size: number; has(file: string): boolean } {
  return {
    get size(): number {
      return sessionHeadCache.size;
    },
    has: (file: string): boolean => sessionHeadCache.has(file),
  };
}

/** 只读 jsonl 头部前 maxLines 行：先读 16KB，不足 maxLines 行则倍增至 512KB，极端超长首行才兜底全文。
 *  4A-4 读-your-writes：摘要/标题读面（parseSessionHead/journalDisplayTitle 消费）同口径先收口缓冲 */
function readHeadLines(file: string, maxLines = 8): string[] {
  flushBufferedJournalForPath(file);
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    let bytesToRead = HEAD_READ_INITIAL;
    while (true) {
      const buf = Buffer.allocUnsafe(bytesToRead);
      const n = fs.readSync(fd, buf, 0, bytesToRead, 0);
      const lines = buf.toString('utf8', 0, n).split('\n');
      if (n < bytesToRead || lines.length > maxLines) {
        return lines.slice(0, maxLines);
      }
      if (bytesToRead >= HEAD_READ_CAP) {
        return fs.readFileSync(file, 'utf8').split('\n').slice(0, maxLines);
      }
      bytesToRead *= 2;
    }
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      /* ignore */
    }
  }
}

/** 头行解析异步版（4B-2 listSessionsAsync 消费）：fs.promises.FileHandle 读面,倍增/512KB 兜底/
 *  缺档空列语义与 sync 版逐语义一致;4A 读-your-writes 同口径先收口缓冲 */
async function readHeadLinesAsync(file: string, maxLines = 8): Promise<string[]> {
  flushBufferedJournalForPath(file);
  let fh: fs.promises.FileHandle;
  try {
    fh = await fs.promises.open(file, 'r');
  } catch {
    return [];
  }
  try {
    let bytesToRead = HEAD_READ_INITIAL;
    while (true) {
      const buf = Buffer.allocUnsafe(bytesToRead);
      const { bytesRead } = await fh.read(buf, 0, bytesToRead, 0);
      const lines = buf.toString('utf8', 0, bytesRead).split('\n');
      if (bytesRead < bytesToRead || lines.length > maxLines) {
        return lines.slice(0, maxLines);
      }
      if (bytesToRead >= HEAD_READ_CAP) {
        const full = await fs.promises.readFile(file, 'utf8');
        return full.split('\n').slice(0, maxLines);
      }
      bytesToRead *= 2;
    }
  } finally {
    try {
      await fh.close();
    } catch {
      /* ignore */
    }
  }
}

/** 头 8 行 → 摘要字段（parseSessionHead 两路共享单点）：header.createdAt/forkedFrom、首条 user
 *  行/链首 task 观测;坏行截断停止扫描（事件级落盘在飞崩溃窗口,后续行不可信） */
function headFieldsFromLines(lines: string[]): { firstUser?: string; forked?: ForkedFrom; headerCreatedAt?: string } {
  let firstUser: string | undefined;
  let forked: ForkedFrom | undefined;
  let headerCreatedAt: string | undefined;
  try {
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as JournalEvent;
        if (e.t === 'header') {
          headerCreatedAt = e.createdAt;
          if (e.forkedFrom) forked = e.forkedFrom;
          continue;
        }
        if (e.t === 'user') {
          firstUser = e.text;
          break;
        }
        // daemon(GUI)会话不落 user 行——goal 以链首 task 步入档(serve/session.ts appendInstructionLine);
        // 首条链行即取首个 task 观测作摘要,否则侧栏列表恒「无摘要」(TUI 会话有 user 行,先到先取不受扰)
        if (e.t === 'chain') {
          const task = e.steps.find((s) => s.action === 'task' && s.observation.length > 0);
          if (task !== undefined) {
            firstUser = task.observation;
            break;
          }
        }
      } catch {
        // 坏行截断停止摘要扫描：头 8 行内出现撕裂/损坏行（事件级落盘的在飞崩溃窗口）即后续行不可信——
        // 停止取 firstUser/forkedFrom，列表项退化为无摘要形态（不误读错位内容当摘要）
        break;
      }
    }
  } catch {
    /* 读失败：无摘要 */
  }
  return { firstUser, forked, headerCreatedAt };
}

/** 缓存写入单点（LRU）：满额逐最旧插入项（Map 保序,非整清）,命中读 delete+set 移尾 */
function sessionHeadCachePut(file: string, entry: CachedSessionHead): CachedSessionHead {
  if (sessionHeadCache.size >= SESSION_HEAD_CACHE_CAP) {
    const oldest = sessionHeadCache.keys().next().value;
    if (oldest !== undefined) sessionHeadCache.delete(oldest);
  }
  sessionHeadCache.set(file, entry);
  return entry;
}

/** 缓存命中刷新单点（LRU 移尾,parseSessionHead/parseSessionHeadAsync 两读面同消费）：验鲜命中
 *  后 delete+set 移到 Map 尾（真序:热点档不被满额误逐）——移尾动作只写这一份。 */
function sessionHeadCacheTouch(file: string, hit: CachedSessionHead): CachedSessionHead {
  sessionHeadCache.delete(file);
  sessionHeadCache.set(file, hit);
  return hit;
}

function parseSessionHead(file: string, mtimeMs: number, size: number): CachedSessionHead {
  const hit = sessionHeadCache.get(file);
  if (hit !== undefined && hit.mtimeMs === mtimeMs && hit.size === size) {
    return sessionHeadCacheTouch(file, hit);
  }
  // 读失败降级契约（4B-4 修）:try/catch 兜回中读 I/O 错误——sync listSessions 不抛出/
  // async 版不 reject（路由 500）,退化无摘要条目
  let fields: ReturnType<typeof headFieldsFromLines> = {};
  try {
    fields = headFieldsFromLines(readHeadLines(file, 8));
  } catch {
    /* 读失败：无摘要 */
  }
  const { firstUser, forked, headerCreatedAt } = fields;
  const entry: CachedSessionHead = {
    mtimeMs,
    size,
    ...(firstUser !== undefined ? { firstUser } : {}),
    ...(forked !== undefined ? { forked } : {}),
    ...(headerCreatedAt !== undefined ? { headerCreatedAt } : {}),
  };
  return sessionHeadCachePut(file, entry);
}

/** 摘要头解析异步版（4B-2 listSessionsAsync 消费）：共享 sessionHeadCache（验鲜/LRU 同面）,
 *  未命中走 readHeadLinesAsync——事件循环不被 10MB+ 历史档头读阻塞 */
async function parseSessionHeadAsync(file: string, mtimeMs: number, size: number): Promise<CachedSessionHead> {
  const hit = sessionHeadCache.get(file);
  if (hit !== undefined && hit.mtimeMs === mtimeMs && hit.size === size) {
    return sessionHeadCacheTouch(file, hit);
  }
  // 读失败降级契约同 sync 版（4B-4 修）:try/catch 兜回,listSessionsAsync 读失败退化无摘要而非 reject（500）
  let fields: ReturnType<typeof headFieldsFromLines> = {};
  try {
    fields = headFieldsFromLines(await readHeadLinesAsync(file, 8));
  } catch {
    /* 读失败：无摘要 */
  }
  const { firstUser, forked, headerCreatedAt } = fields;
  const entry: CachedSessionHead = {
    mtimeMs,
    size,
    ...(firstUser !== undefined ? { firstUser } : {}),
    ...(forked !== undefined ? { forked } : {}),
    ...(headerCreatedAt !== undefined ? { headerCreatedAt } : {}),
  };
  return sessionHeadCachePut(file, entry);
}

/** 会话显示标题单点（fork 命名/快照血缘面消费）：meta.title 优先；未题名扫档头 8 行取首条
 *  用户输入/链首 task 观测（与 listSessions 摘要同口径）截 60 字；全空回退 fallback（调用方给
 *  root 名等），再退 journalId 短码。fork 子档题=`Fork of ${本值}`——父档已带前缀即递归链接 */
export function journalDisplayTitle(dataDir: string, journalId: string, fallback?: string): string {
  const meta = readSessionMeta(dataDir, journalId);
  if (meta.title !== undefined && meta.title.trim() !== '') return meta.title.trim();
  const file = path.join(sessionsDir(dataDir), `${journalId}.jsonl`);
  try {
    for (const line of readHeadLines(file, 8)) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as JournalEvent;
        if (e.t === 'user' && e.text.trim() !== '') return e.text.trim().slice(0, 60);
        if (e.t === 'chain') {
          const task = e.steps.find((s) => s.action === 'task' && s.observation.length > 0);
          if (task !== undefined) return task.observation.trim().slice(0, 60);
        }
      } catch {
        break; // 坏行截断（事件级落盘在飞崩溃窗口），退 fallback
      }
    }
  } catch {
    /* 读失败退 fallback */
  }
  return fallback ?? journalId.slice(0, 8);
}

/** 档案列表（/resume 无参展示）：mtime 降序；扫文件头 8 行取首条用户输入摘要与分档血缘（零重放成本） */
export function listSessions(dataDir: string): SessionMeta[] {
  const dir = sessionsDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  const metas: SessionMeta[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    const file = path.join(dir, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(file);
    } catch {
      // 扫目录竞态：readdir 与 stat 之间档案被并发删除/轮转清理即 ENOENT——跳过该档案继续列目录，不让单文件消失击穿整个 /resume 列表
      continue;
    }
    const updatedAt = st.mtimeMs;
    const { firstUser, forked, headerCreatedAt } = parseSessionHead(file, st.mtimeMs, st.size);
    // 血缘标注随摘要单点拼接（/resume 列表展示面）
    const labeled = forked
      ? `↳ ${forked.kind} from ${forked.sourceSessionId.slice(0, 8)}${firstUser ? ' · ' + firstUser : ''}`
      : firstUser;
    const sid = name.slice(0, -'.jsonl'.length);
    const side = readSessionMeta(dataDir, sid);
    if (side.rewoundTo !== undefined) continue;
    if (side.side === true) continue; // G14.29:辅助会话不进列表(RECENTS//resume//sessions)——「不要进主菜单」,持久化入口=主会话页签恢复(/session/:id/sides)
    metas.push({
      id: sid,
      file,
      updatedAt,
      ...(labeled !== undefined ? { firstUser: labeled } : {}),
      ...side,
      ...(headerCreatedAt !== undefined ? { createdAt: headerCreatedAt } : {}),
      ...(forked ? { forkedFrom: forked } : {}),
    });
  }
  const sorted = metas.sort((a, b) => b.updatedAt - a.updatedAt);
  writeSessionsIndex(dataDir, sorted);
  return sorted;
}

/** 列表扫描异步并发度（4B-2）：stat/头读/旁车读三段异步 I/O 的在飞上限——大目录（数百档）
 *  扫盘不再整段阻塞事件循环,也不无界开连接 */
const LIST_SESSIONS_CONCURRENCY = 16;

/** 档案列表异步版（4B-2,/sessions 与 /sessions/recent 数据源）：fs.promises.readdir + 有界并发
 *  （16）stat/头读/旁车读——排序与字段与同步 listSessions 完全一致（journal.listsessions.test
 *  deep-equal 锚）;head 摘要复用 sessionHeadCache（5000 LRU 帽）;读-your-writes 由
 *  readHeadLinesAsync 读前 flushBufferedJournalForPath 收口（4A 契约）。sync 版 CLI/既有单测
 *  零改动保留;INDEX.md 重建同拍（派生物,内容相同即跳写）。竞态删档（readdir→stat 间消失）
 *  跳过该档,单文件消失不击穿列表（sync 版同语义）。 */
export async function listSessionsAsync(dataDir: string): Promise<SessionMeta[]> {
  const dir = sessionsDir(dataDir);
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return []; // 无数据目录=零会话（sync 版 existsSync 门同形）
  }
  const jsonl = names.filter((name) => name.endsWith('.jsonl'));
  const metas: SessionMeta[] = [];
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < jsonl.length) {
      const name = jsonl[cursor];
      cursor += 1;
      const file = path.join(dir, name);
      let st: fs.Stats;
      try {
        st = await fs.promises.stat(file);
      } catch {
        // 扫目录竞态：readdir 与 stat 之间档案被并发删除/轮转清理即 ENOENT——跳过该档案继续,
        // 不让单文件消失击穿整个列表（sync 版同语义）
        continue;
      }
      const updatedAt = st.mtimeMs;
      const { firstUser, forked, headerCreatedAt } = await parseSessionHeadAsync(file, st.mtimeMs, st.size);
      // 血缘标注随摘要单点拼接（/resume 列表展示面）
      const labeled = forked
        ? `↳ ${forked.kind} from ${forked.sourceSessionId.slice(0, 8)}${firstUser ? ' · ' + firstUser : ''}`
        : firstUser;
      const sid = name.slice(0, -'.jsonl'.length);
      const side = await readSessionMetaAsync(dataDir, sid);
      if (side.rewoundTo !== undefined) continue;
      if (side.side === true) continue; // G14.29:辅助会话不进列表——「不要进主菜单」
      metas.push({
        id: sid,
        file,
        updatedAt,
        ...(labeled !== undefined ? { firstUser: labeled } : {}),
        ...side,
        ...(headerCreatedAt !== undefined ? { createdAt: headerCreatedAt } : {}),
        ...(forked ? { forkedFrom: forked } : {}),
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIST_SESSIONS_CONCURRENCY, jsonl.length) }, () => worker()));
  const sorted = metas.sort((a, b) => b.updatedAt - a.updatedAt);
  writeSessionsIndex(dataDir, sorted);
  return sorted;
}

interface JournalAnchor {
  line: number;
  text: string;
}

/** 任务锚点枚举（规格 D4）：每条 user 事件一个锚点（斜杠命令行不入菜单，含 /rewind //fork 自身入档行），line 为文件 1-based 行号 */
export function listAnchors(parsed: ParsedJournal): JournalAnchor[] {
  const anchors: JournalAnchor[] = [];
  let sawUser = false;
  parsed.events.forEach((e, i) => {
    if (e.t === 'user' && !e.text.startsWith('/')) {
      sawUser = true;
      anchors.push({ line: i + 1, text: e.text });
    }
  });
  if (sawUser) return anchors;
  // G14.29:daemon(GUI)档只落 chain(无 user 行)——以链内 task 行为轮锚点,
  // rewind/fork 的寻址面对 GUI 会话同样成立(TUI 档 user 行路径不变)
  parsed.events.forEach((e, i) => {
    if (e.t !== 'chain') return;
    for (const st of e.steps) {
      if (st.action === 'task' && st.observation.length > 0) anchors.push({ line: i + 1, text: st.observation });
    }
  });
  return anchors;
}

/**
 * fork 含轮切点（「fork 显示点击点之上所有记录」→点击轮**整轮含**）：
 * 切在下一轮锚点行之前；紧贴切点的下轮 user 行回撤（回撤语义单点见 retractDanglingUser）。
 * 末轮（无下轮锚点）=整档长度。rewind 不走此函数（锚点行不进新档的规格语义不变）。
 */
export function forkIncludeCut(parsed: ParsedJournal, anchors: JournalAnchor[], turn: number): number {
  const next = anchors[turn]; // 1-based turn → 下一轮锚点 = anchors[turn]
  if (next === undefined) return parsed.lines.length;
  return retractDanglingUser(parsed, next.line - 1);
}

/** 自 cut 行起回撤紧贴切点的悬挂 user 行——GUI 档 SEG user 行先于其 task 链行落档（实测父档
 *  29=user 段/30=task 链行），TUI 档 user 事件行同形。rewind「锚点行不进新档」（规格 §5.2）在
 *  GUI 锚点面（chain 行）下须把该轮 user 段行一并排除：编辑重发/回到此轮语义=被编辑消息本体
 *  不进新档（否则原文+编辑文双显）；TUI 档锚点=user 行自身，cut 落在其前一行，本回撤对其零动。
 *  「fork 多余复制一个用户气泡」：G14.2xx 起轮前多落一行 run-open
 *  （kernel.openRun 先于 kernel.submit,行序=run-open/seg user/chain）——回撤词汇扩入 run-open：
 *  轮开启机制行与该轮 user 行同属轮前导,一并回撤。 */
export function retractDanglingUser(parsed: ParsedJournal, cut: number): number {
  while (cut > 1) {
    const ev = parsed.events[cut - 1];
    const danglingUser = ev !== undefined && (ev.t === 'user' || ev.t === 'run-open' || (ev.t === 'seg' && (ev as { kind?: string }).kind === 'user'));
    if (!danglingUser) break;
    cut -= 1;
  }
  return cut;
}

/** rewind 切点:cut=新档保留行数(1-based 末行),text=被回退的用户原文,ts=首个被丢弃行的时刻 */
export interface RewindCut {
  cut: number;
  text: string;
  ts?: number;
}

function rewindCutAt(parsed: ParsedJournal, cut: number, text: string): RewindCut {
  for (let i = cut; i < parsed.events.length; i += 1) {
    const ts = (parsed.events[i] as { ts?: unknown }).ts;
    if (typeof ts === 'number') return { cut, text, ts };
  }
  return { cut, text };
}

/** 按任务轮锚点定切点(回到此轮菜单):锚点行不进新档,紧贴的该轮 user 段行一并回撤 */
export function rewindCutOfTurn(parsed: ParsedJournal, turn: number): RewindCut | undefined {
  const anchor = listAnchors(parsed)[turn - 1];
  if (anchor === undefined) return undefined;
  return rewindCutAt(parsed, retractDanglingUser(parsed, anchor.line - 1), anchor.text);
}

/** 按用户消息倒序序号定切点(编辑重发):0=最后一条。不用任务轮寻址——轮内插入消息也落 task 链行,
 *  run 序与锚点序会错位;倒序不受转录尾窗分页影响 */
export function rewindCutOfUser(parsed: ParsedJournal, fromEnd: number): RewindCut | undefined {
  const rows: number[] = [];
  parsed.events.forEach((e, i) => {
    if (e.t === 'seg' && e.kind === 'user') rows.push(i);
  });
  const idx = rows[rows.length - 1 - fromEnd];
  if (idx === undefined || idx < 1) return undefined;
  return rewindCutAt(parsed, idx, (parsed.events[idx] as { md?: string }).md ?? '');
}

/** 账本+团队物理面整件克隆（copySessionStores/rewindSessionStores 共用件）——静态记录全量复制
 *  （fork 先例「之上静态内容记录完整复制」同口径；运行中任务/成员进程归会话进程=动态不复制） */
function copyLedgerAndTeams(dataDir: string, srcId: string, newId: string, cutoff?: number): void {
  const ledgerSrc = path.join(dataDir, 'tasks', `ledger-${srcId}.jsonl`);
  try {
    if (fs.existsSync(ledgerSrc)) {
      fs.mkdirSync(path.join(dataDir, 'tasks'), { recursive: true });
      if (cutoff === undefined) fs.copyFileSync(ledgerSrc, path.join(dataDir, 'tasks', `ledger-${newId}.jsonl`));
      else fs.writeFileSync(path.join(dataDir, 'tasks', `ledger-${newId}.jsonl`), filterLedger(ledgerSrc, cutoff), 'utf8');
    }
  } catch {
    /* 账本复制失败不阻断 */
  }
  try {
    const teamsSrc = path.join(dataDir, 'teams', srcId);
    if (fs.existsSync(teamsSrc)) {
      fs.cpSync(teamsSrc, path.join(dataDir, 'teams', newId), { recursive: true });
      if (cutoff !== undefined) filterTeamFace(path.join(dataDir, 'teams', newId), cutoff);
    }
  } catch {
    /* 团队面复制失败不阻断 */
  }
}

/** 账本按起点裁剪:丢弃起点及之后提交的任务(submit 行 startedAt 判)及其 finish 行——起点前
 *  已有任务保留完整生命周期(实际结局是事实);startedAt 缺失的旧行按未知保留(不裁) */
function filterLedger(ledgerSrc: string, cutoff: number): string {
  const out: string[] = [];
  const dropped = new Set<string>();
  for (const line of fs.readFileSync(ledgerSrc, 'utf8').split('\n')) {
    if (line.length === 0) continue;
    try {
      const row = JSON.parse(line) as { op?: string; task?: { id?: string; startedAt?: number }; id?: string };
      if (row.op === 'submit') {
        const startedAt = row.task?.startedAt;
        if (typeof startedAt === 'number' && startedAt >= cutoff && row.task?.id !== undefined) {
          dropped.add(row.task.id);
          continue;
        }
      } else if (row.op === 'finish' && row.id !== undefined && dropped.has(row.id)) {
        continue;
      }
    } catch {
      /* 坏行原样保留(重放侧跳过) */
    }
    out.push(line);
  }
  return out.length > 0 ? out.join('\n') + '\n' : '';
}

/** 团队物理面按起点裁剪(克隆件上就地裁):注册表/成员名册按 createdAt,板事件源按 ts(被丢弃
 *  团队的板任务事件整链裁掉,dependency-added 对端被裁也裁);board.json 快照缓存删除(载入走
 *  全量重放);inbox 消息与消费位点按 ts 裁(位点钳回被保留的最大 ts)。单件失败静默跳过 */
function filterTeamFace(teamDir: string, cutoff: number): void {
  filterJsonArrayByCreatedAt(path.join(teamDir, 'registry.json'), cutoff);
  filterJsonArrayByCreatedAt(path.join(teamDir, 'teammates.json'), cutoff);
  filterBoardEvents(path.join(teamDir, 'main', 'events.jsonl'), cutoff);
  filterInboxDir(path.join(teamDir, 'main', 'inbox'), cutoff);
  try {
    fs.rmSync(path.join(teamDir, 'main', 'board.json'), { force: true });
  } catch {
    /* 快照缓存清理失败不阻断(载入按事件重放) */
  }
}

function filterJsonArrayByCreatedAt(file: string, cutoff: number): void {
  try {
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ createdAt?: number }>;
    if (!Array.isArray(rows)) return;
    const kept = rows.filter((r) => !(typeof r.createdAt === 'number' && r.createdAt >= cutoff));
    if (kept.length === rows.length) return;
    const tmp = `${file}.rewind-tmp`;
    fs.writeFileSync(tmp, JSON.stringify(kept), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    /* 缺档/坏档:不裁不阻断 */
  }
}

function filterBoardEvents(eventsFile: string, cutoff: number): void {
  let lines: string[];
  try {
    lines = fs.readFileSync(eventsFile, 'utf8').split('\n');
  } catch {
    return; // 无板事件:零裁剪面
  }
  const dropped = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    if (line.length === 0) continue;
    try {
      const ev = JSON.parse(line) as { t?: string; taskId?: string; dependsOn?: string; ts?: number };
      if (ev.t === 'task-created' && ev.taskId !== undefined) {
        if (typeof ev.ts === 'number' && ev.ts >= cutoff) {
          dropped.add(ev.taskId);
          continue;
        }
        out.push(line);
        continue;
      }
      if (ev.t === 'dependency-added' && ((ev.taskId !== undefined && dropped.has(ev.taskId)) || (ev.dependsOn !== undefined && dropped.has(ev.dependsOn)))) continue;
      if (ev.taskId !== undefined && dropped.has(ev.taskId)) continue;
      out.push(line);
    } catch {
      out.push(line); // 坏行原样保留(载入侧跳过)
    }
  }
  try {
    fs.writeFileSync(eventsFile, out.length > 0 ? out.join('\n') + '\n' : '', 'utf8');
  } catch {
    /* 重写失败不阻断 */
  }
}

function filterInboxDir(inboxDir: string, cutoff: number): void {
  let names: string[] = [];
  try {
    names = fs.readdirSync(inboxDir).filter((n) => n.endsWith('.jsonl'));
  } catch {
    filterInboxCursors(path.join(inboxDir, '..', '..', 'inbox-cursors.json'), cutoff, new Map<string, number>());
    return; // 无 inbox:零消息面,位点归零
  }
  const maxTsByAgent = new Map<string, number>();
  for (const name of names) {
    const file = path.join(inboxDir, name);
    try {
      const kept: string[] = [];
      let maxTs = 0;
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (line.length === 0) continue;
        try {
          const m = JSON.parse(line) as { ts?: number };
          if (typeof m.ts === 'number' && m.ts >= cutoff) continue;
          kept.push(line);
          if (typeof m.ts === 'number') maxTs = Math.max(maxTs, m.ts);
        } catch {
          kept.push(line); // 坏行原样保留(读侧跳过)
        }
      }
      fs.writeFileSync(file, kept.length > 0 ? kept.join('\n') + '\n' : '', 'utf8');
      maxTsByAgent.set(name.slice(0, -'.jsonl'.length), maxTs);
    } catch {
      /* 单文件失败不阻断 */
    }
  }
  filterInboxCursors(path.join(inboxDir, '..', '..', 'inbox-cursors.json'), cutoff, maxTsByAgent);
}

/** 位点钳回被保留的最大 ts;收件箱清空的 agent 位点删除(重放从头,至少一次投递语义不受损) */
function filterInboxCursors(cursorsFile: string, cutoff: number, maxTsByAgent: Map<string, number>): void {
  try {
    const cursors = JSON.parse(fs.readFileSync(cursorsFile, 'utf8')) as Record<string, number>;
    if (typeof cursors !== 'object' || cursors === null) return;
    for (const [agent, cursor] of Object.entries(cursors)) {
      if (cursor < cutoff) continue;
      // 钳回被保留的最大 ts(收件箱时钟自被保留消息重置,不钳则新消息 ts 低于旧位点=永不可见);
      // 无被保留消息则删除(位点归零,重放从头——至少一次投递语义不受损)
      const keptTs = maxTsByAgent.get(agent) ?? 0;
      if (keptTs > 0) cursors[agent] = Math.min(cursor, keptTs);
      else delete cursors[agent];
    }
    const tmp = `${cursorsFile}.rewind-tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cursors), 'utf8');
    fs.renameSync(tmp, cursorsFile);
  } catch {
    /* 缺档/坏档:不裁不阻断 */
  }
}

/**
 * 会话级静态存储随 fork 复制（「fork 之上静态内容记录完整复制」）——三件
 * journalId 键控的物理面，fork 换 id 后子会话 adoptSessionStores 收养空壳即丢，此处逐一克隆：
 * ①后台任务账本 `<dataDir>/tasks/ledger-<jid>.jsonl`（静态记录；运行中任务归父会话进程=动态不复制）
 * ②智能体团队物理面 `<dataDir>/teams/<jid>/`（注册表/板/inbox 位点递归；成员进程动态不复制）
 * ③辅助对话档（meta sideOf 回指父档）：整档换 id 复制、sideOf 改指子档——子会话 sides 清单可见。
 * 待办/看板影子/子 agent 归档记录在 journal 行内,随 branchFrom 前缀复制原生覆盖,不在此列。
 * 单件失败不阻断 fork（尽力复制,查无文件静默跳过）。
 */
export function copySessionStores(dataDir: string, srcId: string, newId: string): void {
  copyLedgerAndTeams(dataDir, srcId, newId);
  const dir = sessionsDir(dataDir);
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    const sideJid = name.slice(0, -'.jsonl'.length);
    try {
      const meta = readSessionMeta(dataDir, sideJid);
      if (meta.side !== true || meta.sideOf !== srcId) continue;
      const lines = parseJournalFile(path.join(dir, name)).lines.length;
      const sideNewId = branchFrom(dataDir, sideJid, lines, 'fork');
      writeSessionMeta(dataDir, sideNewId, { side: true, ...(meta.title !== undefined ? { title: meta.title } : {}), sideOf: newId });
    } catch {
      /* 单个辅助档复制失败不阻断 */
    }
  }
}

/**
 * 会话级静态存储随 rewind 换档迁移（「侧栏内容回退到当前点」）：
 * rewind 同 visible id 换挂新 journal，attach 收养面按新 id 扫描——不迁移即账本/团队面收养空壳、
 * 辅助对话 sideOf 回指旧档 sides 清单变空。①账本 ②团队物理面：整件克隆（fork 先例同口径；
 * 旧档自带原件零改动，/resume 回原时间线仍可读）；③辅助对话档：同会话续档**不克隆**，sideOf
 * 原地改指新 journal id（writeSessionMeta 读改写合并，side/title 随档保留）；④旁车 meta（题/模型/
 * 权限档/辅助编号，attach 回放依赖）与 ⑤GUI 页签档（journalId 键控）随迁；账本/团队面按 cutoff
 * 严格裁到回退点（起点后提交的任务/创建的团队/成员/板任务/收件箱消息整链丢弃；起点前已有实体
 * 保留完整生命周期——实际结局是事实）。cutoff 缺省=全量复制（fork 同口径兜底）。
 * 单件失败尽力而为不阻断 rewind。
 */
export function rewindSessionStores(dataDir: string, srcId: string, newId: string, cutoff?: number): void {
  copyLedgerAndTeams(dataDir, srcId, newId, cutoff);
  writeSessionMeta(dataDir, newId, readSessionMeta(dataDir, srcId));
  try {
    const guiDir = path.join(path.dirname(dataDir), 'gui', 'sessions');
    const guiSrc = path.join(guiDir, `${srcId}.json`);
    if (fs.existsSync(guiSrc)) fs.copyFileSync(guiSrc, path.join(guiDir, `${newId}.json`));
  } catch {
    /* 页签档复制失败不阻断 */
  }
  const dir = sessionsDir(dataDir);
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    const sideJid = name.slice(0, -'.jsonl'.length);
    try {
      const meta = readSessionMeta(dataDir, sideJid);
      if (meta.side !== true || meta.sideOf !== srcId) continue;
      writeSessionMeta(dataDir, sideJid, { sideOf: newId });
    } catch {
      /* 单个辅助档改指失败不阻断 */
    }
  }
}

/**
 * 分档原语（rewind+fork 规格 §5.2）：复制源档第 1..upToLine 行到新档（第 2..upToLine 行逐字节相等），
 * header 重写（新 id / 新 createdAt / forkedFrom 血缘），写新档；源档零改动。
 * 任一前缀行非合法 JSON、upToLine 越界、源档缺失即 throw Error('INVALID_ARG: ...')，零副作用。
 */
export function branchFrom(
  dataDir: string,
  sourceId: string,
  upToLine: number,
  kind: 'rewind' | 'fork',
  opts?: { now?: Date; inheritLineage?: boolean },
): string {
  const srcFile = path.join(sessionsDir(dataDir), sourceId + '.jsonl');
  flushBufferedJournalForPath(srcFile); // 4A-4 读-your-writes：前缀复制前同步收口——1..upToLine 含缓冲窗末行
  const all = fs.readFileSync(srcFile, 'utf8').split('\n');
  while (all.length > 0 && all[all.length - 1] === '') all.pop();
  if (!Number.isInteger(upToLine) || upToLine < 1 || upToLine > all.length) {
    throw new Error(`INVALID_ARG: upToLine out of range: ${upToLine} (file has ${all.length} lines)`);
  }
  const kept = all.slice(0, upToLine);
  for (let i = 0; i < kept.length; i++) {
    try {
      JSON.parse(kept[i]);
    } catch {
      throw new Error(`INVALID_ARG: source journal line ${i + 1} is not valid JSON`);
    }
  }
  const header = JSON.parse(kept[0]) as JournalHeader;
  if (header.t !== 'header') throw new Error('INVALID_ARG: source journal line 1 is not a header');
  const freshId = newSessionId();
  const now = (opts?.now ?? new Date()).toISOString();
  // spread 保持原字段序，id/createdAt 原位覆盖，forkedFrom 尾追
  // inheritLineage(GUI 回退):新档是同一会话的延续,不记 rewind 血缘(列表摘要不出「↳ rewind from」);
  // 源档自身的 fork 血缘在切点内才承继(分叉横幅靠 upToLine 定位),否则随被丢弃段失效
  const { forkedFrom: inherited, ...headerRest } = header;
  const lineage = opts?.inheritLineage === true
    ? (inherited !== undefined && inherited.upToLine <= upToLine ? { forkedFrom: inherited } : {})
    : { forkedFrom: { sourceSessionId: sourceId, upToLine, kind } };
  const newHeader: JournalHeader = { ...headerRest, id: freshId, createdAt: now, ...lineage };
  fs.mkdirSync(sessionsDir(dataDir), { recursive: true });
  fs.writeFileSync(path.join(sessionsDir(dataDir), freshId + '.jsonl'), [JSON.stringify(newHeader), ...kept.slice(1)].join('\n') + '\n', 'utf8');
  return freshId;
}

/** 缓冲 journal 选项（4A-4）：buffered=true 走 40ms/64KB 异步批量 appendFile（daemon 活会话子智能体
 *  token 流性能面——逐事件 appendFileSync 逐 token 阻塞事件循环的病根）；缺省 false=逐事件同步落盘
 *  （事件级落盘规格 D1 语义原样，既有同步单测夹具零变化） */
export interface SessionJournalOptions {
  buffered?: boolean;
  flushIntervalMs?: number;
  maxBufferBytes?: number;
  maxRetryBytes?: number;
}

const DEFAULT_FLUSH_INTERVAL_MS = 40;
const DEFAULT_MAX_BUFFER_BYTES = 64 * 1024;
const DEFAULT_MAX_RETRY_BYTES = 8 * 1024 * 1024;

/** 活动缓冲 journal 注册表（键=规范化 .jsonl 绝对路径）：同步读面（parseJournalFile/branchFrom/
 *  readHeadLines/pruneSideForkArchive）读盘前经 flushBufferedJournalForPath 收口对应 journal——
 *  读-your-writes 一致性（缓冲窗内的行同步落盘后才读）。teardown/dispose 出表，模块级 Map 不泄漏
 *  闭档实例跨 daemon 生命周期 */
const activeBufferedJournals = new Map<string, SessionJournal>();

/** 活动缓冲席计数（4A-4 注册表外窥；daemon /debug/perf 探针消费）。 */
export function bufferedSessionCount(): number {
  return activeBufferedJournals.size;
}

/** 读-your-writes 收口单点：该路径存在活动缓冲 journal 即同步排空（在飞块+缓冲块一并落盘）。
 *  读面自动调用，调用方零感知；未登记路径=Map 查空即返（零 IO 开销） */
export function flushBufferedJournalForPath(filePath: string): void {
  const j = activeBufferedJournals.get(path.resolve(filePath));
  if (j !== undefined) j.flushSync();
}

/** 缓冲在飞块（flush 登记的链位占位；chunk 由链闭包轮到时懒物料化,登记时恒 ''）：taken=写责任
 *  已定（异步口已启 I/O / 同步口已收口 / 空占位闭块）——双口互斥凭据，防同块双写；settled=字节
 *  确定已在盘（异步 await 回来/同步写返回/空占位）——flushSync 据此识别「异步 syscall 在飞」
 *  窗口（其间缓冲不得越队同步写，保 append-only 行序）。不变式：chunk≠'' ⇒ taken=true（闭包内
 *  接料与接手之间无 await,同步段原子）——flushSync 永不见「有料未接手」块 */
interface InFlightChunk {
  path: string;
  chunk: string;
  taken: boolean;
  settled: boolean;
}

/** 会话日志写面（事件级落盘）：未缓冲=逐事件 appendFileSync（事件级落盘规格 D1 原样）；缓冲
 *  （4A-4，daemon 活会话）=内存缓冲 40ms/64KB 批量 appendFile——user/snapshots/truncate 事件即
 *  时触发批量落盘（生命周期点低延迟），子智能体 token 流等高频机械行走定时/定量批量。崩溃丢失
 *  窗口从「在飞一步」放宽到「一个批量窗」（≤64KB），换 daemon 活会话 token 流零同步阻塞；
 *  读-your-writes 由活动注册表+读面收口单点保障（见 flushBufferedJournalForPath）。
 *  未建档 log 丢弃（空会话零文件）。旁车镜像（账本可读面）同批缓冲同批落盘。 */
export class SessionJournal {
  private id: string | undefined;
  private readonly dir: string;
  private readonly buffered: boolean;
  private readonly flushIntervalMs: number;
  private readonly maxBufferBytes: number;
  private readonly maxRetryBytes: number;
  private jsonlBuf: string[] = [];
  private jsonlBytes = 0;
  private mirrorBuf: string[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private registeredPath: string | undefined;
  private inFlight: InFlightChunk[] = [];
  private closed = false;
  /** 末条已落档行（同重复行守卫）：档面不变量「同一字节级行不连续重复落档」——
   *  正常链每行 ts/seq 至少一项推进,连续重复行只可能来自上游重放 churn。写面单点拒收,上游
   *  任何失控都到此为止（fail-bounded,丢重复行不丢新事实）;镜像同守卫（投影语义一致）。
   *  跨档重置：换档（rotate/attach）按新档首行重计 */
  private lastJsonlLine: string | undefined;

  constructor(dataDir: string, opts?: SessionJournalOptions) {
    this.dir = sessionsDir(dataDir);
    this.buffered = opts?.buffered === true;
    this.flushIntervalMs = opts?.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.maxBufferBytes = opts?.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
    this.maxRetryBytes = opts?.maxRetryBytes ?? DEFAULT_MAX_RETRY_BYTES;
  }

  get currentId(): string | undefined {
    return this.id;
  }

  /** 活动注册表登记（仅缓冲形态）：换档先出旧路径（rotate/attach 换 id 不留死键），建档/续挂登记
   *  新路径——读面 flushBufferedJournalForPath 据此寻址 */
  private registerActive(): void {
    if (!this.buffered) return;
    this.unregisterActive();
    if (this.id !== undefined) {
      const resolved = path.resolve(this.dir, this.id + '.jsonl');
      activeBufferedJournals.set(resolved, this);
      this.registeredPath = resolved;
    }
  }

  private unregisterActive(): void {
    if (this.registeredPath !== undefined) {
      if (activeBufferedJournals.get(this.registeredPath) === this) {
        activeBufferedJournals.delete(this.registeredPath);
      }
      this.registeredPath = undefined;
    }
  }

  /** 建档（首个持久化事件触发）：生成 id，header 立即写盘。version=档 schema 版本（v1=TUI 词汇;
   *  v2=+段级行;v3=渲染中立单形态,P11-T2 零兼容——全仓仅认 v:3,缺省 3） */
  start(version = 3): void {
    if (this.id) return;
    this.startId(newSessionId(), version);
  }

  /** 预铸 id 建档（sunx P3 Task 2「先铸 id 再建档」缝）：sunx 出生即铸档——域目录路径依赖
   *  journalId（sunxDomainDir 单点），id 须先于域目录存在。写面同 startId（header 立即落盘），仅 id 由
   *  调用方给定；已建档幂等 no-op（start 同守卫）。standard 惰性建档（start）路径零变化 */
  startWithId(id: string, version = 3): void {
    if (this.id) return;
    this.startId(id, version);
  }

  /** 轮转（/new）：换新 id，新 header 立即写盘（旧档已在盘零改动）；v3=段级词汇单形态（P11-T2 起 TUI 档 v3）。
   *  缓冲形态换档前同步排空旧档缓冲（旧行归旧档，不随轮转误入新档） */
  rotate(id: string, version = 3): void {
    this.flushSync();
    this.startId(id, version);
  }

  /** 续挂既有日志（/resume / --continue / 分档）：档已在盘，仅切 id，不重复 header。换 id 前同步排空
   *  旧档缓冲（旧行归旧档） */
  attach(id: string): void {
    if (this.id !== id) this.flushSync();
    this.id = id;
    this.lastJsonlLine = undefined; // 换档守卫基线重计（续挂档面未知,以首行为基线）
    this.registerActive();
  }

  /** 事件级落盘（规格 D1）：未缓冲=逐事件 append 即时落盘；缓冲=内存缓冲批量异步落盘（40ms 定时 /
   *  64KB 定量 / user·snapshots·truncate 生命周期点即批）。旁路镜像行（user 与终态 seg）随批缓冲。
   *  未建档丢弃；dispose 后丢弃（teardown 迟到泵行不再写档/布定时器——purge 后 appendFile 复活
   *  已清档的根修，currentId 仍可读供 attachedJournalId 寻址面）。 */
  log(event: JournalEvent): void {
    if (!this.id || this.closed) return;
    const line = JSON.stringify(event) + '\n';
    if (line === this.lastJsonlLine) return; // 同重复行守卫:连续重复行=上游 churn,写面拒收
    const mirrorLine = this.formatMirrorLine(event);
    this.lastJsonlLine = line;
    if (!this.buffered) {
      fs.appendFileSync(path.join(this.dir, this.id + '.jsonl'), line, 'utf8');
      if (mirrorLine !== undefined) this.writeMirrorSync(mirrorLine);
      return;
    }
    this.jsonlBuf.push(line);
    this.jsonlBytes += line.length;
    if (mirrorLine !== undefined) this.mirrorBuf.push(mirrorLine);

    if (event.t === 'user' || event.t === 'snapshots' || event.t === 'truncate' || this.jsonlBytes >= this.maxBufferBytes) {
      // 生命周期点（user/snapshots/truncate）同步排空：行落盘即读可见（读-your-writes 在生命周期点
      // 的确定性面——若走异步接块，紧随其后的同步读盘落在 appendFile 在飞窗内=读档缺行）。
      // 定量触发（≥maxBufferBytes）仍走异步批量（高频 token 流面，写放大削減主目标，每 64KB 至多一次在途 I/O）
      if (event.t === 'user' || event.t === 'snapshots' || event.t === 'truncate') {
        this.flushSync();
      } else {
        void this.flush();
      }
    } else if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, this.flushIntervalMs);
      this.flushTimer.unref?.();
    }
  }

  /** 批量落盘（缓冲形态）：链闭包轮到时才从缓冲接走块内容（懒物料化）——失败回退块 unshift 在
   *  缓冲前部,其后 younger 链闭包接缓冲即按既序先写老块,append-only 行序在任意「瞬时 appendFile
   *  拒绝 × 并发 logging」交错下保持（eager 物料化的病根：失败块回退缓冲,而 younger 块已铸好排在
   *  链前=落盘序倒置,审查 Finding 1）。主档块失败回退缓冲按既序重试（≤maxRetryBytes 防放大），
   *  镜像块失败旁路（投影语义）。未缓冲/空缓冲=透传 writeChain（幂等，flushJournal 对未缓冲会话
   *  零开销） */
  flush(): Promise<void> {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.closed || !this.buffered || !this.id || (this.jsonlBuf.length === 0 && this.mirrorBuf.length === 0)) {
      return this.writeChain;
    }
    const id = this.id;
    const jsonlPath = path.join(this.dir, id + '.jsonl');
    const mirrorPath = path.join(this.dir, id + '.transcript.md');
    // 在飞块登记（懒物料化占位,序=入链序）：块内容在链闭包轮到时接走此刻缓冲;flushSync 见未接手
    // 占位（chunk=''）即同步收口现缓冲并标记 taken——异步口见标记跳过（防双写;读-your-writes 同
    // tick 窗口的根修,见 flushSync 行注）
    const jsonlFlight: InFlightChunk = { path: jsonlPath, chunk: '', taken: false, settled: false };
    const mirrorFlight: InFlightChunk = { path: mirrorPath, chunk: '', taken: false, settled: false };
    this.inFlight.push(jsonlFlight, mirrorFlight);
    this.writeChain = this.writeChain.then(async () => {
      // 接走此刻全部缓冲（含此前失败回退的更老块——unshift 在前=先写）。id 守卫：换档
      // （rotate/attach）后缓冲属新档,不得被旧档闭包接走——换档前 flushSync 已排空：安静路同步
      // 收口,阻断路（在飞异步块）经 spillBufferToFrozenFlight 把残余缓冲冻结为旧路径块挂链尾并
      // 同刻清空缓冲,故换档后缓冲只可能有新 id 行；此处守卫是纵深防御
      if (this.id === id && this.jsonlBuf.length > 0) {
        jsonlFlight.chunk = this.jsonlBuf.join('');
        this.jsonlBuf = [];
        this.jsonlBytes = 0;
      }
      if (this.id === id && this.mirrorBuf.length > 0) {
        mirrorFlight.chunk = this.mirrorBuf.join('');
        this.mirrorBuf = [];
      }
      for (const f of [jsonlFlight, mirrorFlight]) {
        if (f.taken) continue; // flushSync 已同步收口（读-your-writes 口）——异步口跳过防双写
        if (f.chunk === '') {
          // 懒占位空收口（缓冲已被更早闭包/flushSync 收走）——零 I/O 闭块
          f.taken = true;
          f.settled = true;
          continue;
        }
        f.taken = true; // 先接手后写：I/O 交付即不接受同步重写
        try {
          await fs.promises.appendFile(f.path, f.chunk, 'utf8');
          f.settled = true;
        } catch {
          // 主档块失败回退缓冲前部（回退时本闭包是链首执行者,younger 块要么还在缓冲、要么是
          // 尚未轮到的懒占位——两者都在本块之后接走,倒置不可能）;镜像是投影,失败旁路不重试
          this.dropFlight(f);
          if (f.path === jsonlPath && this.id === id && f.chunk.length + this.jsonlBytes <= this.maxRetryBytes) {
            this.jsonlBuf.unshift(f.chunk);
            this.jsonlBytes += f.chunk.length;
          }
        }
      }
      // 已落地/已回退的块出在飞清单（flushSync 只见未收口块）
      this.dropFlight(jsonlFlight);
      this.dropFlight(mirrorFlight);
    });
    return this.writeChain;
  }

  /** 同步排空（shutdown/读-your-writes 面）：定时器取消 → 在飞已接料块按序 appendFileSync 收口
   *  （遇异步 syscall 在飞块或同步写失败块即停——其后块皆更年轻，越队写会破坏 append-only 行序=
   *  链步/锚点面损坏；未接料懒占位 chunk='' 跳过,其行随下方缓冲同步收口）→ 队列安静时缓冲块同步
   *  收口；队列仍阻断则 spillBufferToFrozenFlight 把缓冲冻结为旧路径块挂链尾按既序异步落地并同刻
   *  清空缓冲（保序优先，可见性延迟 ms 级；rotate/attach 换档即依赖此点保证新档空缓冲起步）。
   *  daemon teardown 先 await flushJournal 再调本方法把异步在飞窗收到最小 */
  flushSync(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.closed || !this.id) return;
    let blocked = false;
    for (const f of this.inFlight) {
      if (f.taken) {
        if (!f.settled) {
          blocked = true; // 异步 syscall 在飞——其后块皆更年轻，不得越队同步写
          break;
        }
        continue; // 已确定在盘（同步口早前收口，链回调未及摘除）——继续看更年轻的块
      }
      if (f.chunk === '') continue;
      try {
        fs.appendFileSync(f.path, f.chunk, 'utf8');
        f.taken = true;
        f.settled = true;
      } catch {
        blocked = true; // 同步收口失败——本块留异步链按既序重试，其后（含缓冲）不得越队
        break;
      }
    }
    if (blocked && (this.jsonlBuf.length > 0 || this.mirrorBuf.length > 0)) {
      // 冻结转投链尾（内容/路径铸死当前 id,缓冲同刻清空）：不能走懒物料化 flush()——其闭包以
      // this.id 守卫接缓冲,rotate/attach 换 id 后旧档行将滞留缓冲、随下次 flush 误入新档
      this.spillBufferToFrozenFlight();
      return;
    }
    if (this.jsonlBuf.length > 0) {
      const chunk = this.jsonlBuf.join('');
      this.jsonlBuf = [];
      this.jsonlBytes = 0;
      fs.appendFileSync(path.join(this.dir, this.id + '.jsonl'), chunk, 'utf8');
    }
    if (this.mirrorBuf.length > 0) {
      const mChunk = this.mirrorBuf.join('');
      this.mirrorBuf = [];
      this.writeMirrorSync(mChunk);
    }
  }

  /** flushSync 阻断路转投（缓冲形态）：同步排空被在飞异步块（或同步写失败块）阻断时，此刻立即把
   *  全部缓冲物料化为「冻结旧路径块」挂 writeChain 链尾——块内容与写盘路径在本调用铸死当前 id，
   *  闭包执行不再依赖 this.id；缓冲同刻清空。不变式：rotate/attach 换档永远从空缓冲起步——冻结块
   *  即使在换 id 之后才轮到执行，也照旧落旧 id 路径（旧行归旧档，零跨档泄漏）；链序上它必然晚于
   *  致阻断的在飞旧路径块（append-only 行序不变）。入在飞清单登记：其后 flushSync 在队列安静窗
   *  可同步收口（保序前提不变），双口凭 taken/settled 互斥。主档块失败仅当 this.id 仍等于冻结 id
   *  才回退缓冲重试（id 已换则回退缓冲=跨档泄漏，弃置语义同 flush 的 id 守卫）；镜像失败旁路 */
  private spillBufferToFrozenFlight(): void {
    const id = this.id;
    if (id === undefined) return;
    const jsonlChunk = this.jsonlBuf.join('');
    const mirrorChunk = this.mirrorBuf.join('');
    if (jsonlChunk.length === 0 && mirrorChunk.length === 0) return;
    const jsonlPath = path.join(this.dir, id + '.jsonl');
    const mirrorPath = path.join(this.dir, id + '.transcript.md');
    this.jsonlBuf = [];
    this.jsonlBytes = 0;
    this.mirrorBuf = [];
    const flights: InFlightChunk[] = [];
    if (jsonlChunk.length > 0) flights.push({ path: jsonlPath, chunk: jsonlChunk, taken: false, settled: false });
    if (mirrorChunk.length > 0) flights.push({ path: mirrorPath, chunk: mirrorChunk, taken: false, settled: false });
    this.inFlight.push(...flights);
    this.writeChain = this.writeChain.then(async () => {
      for (const f of flights) {
        if (f.taken) continue; // flushSync 已同步收口（本块曾居队首且队列安静）——异步口跳过防双写
        f.taken = true; // 先接手后写：I/O 交付即不接受同步重写
        try {
          await fs.promises.appendFile(f.path, f.chunk, 'utf8');
          f.settled = true;
        } catch {
          this.dropFlight(f);
          if (f.path === jsonlPath && this.id === id && f.chunk.length + this.jsonlBytes <= this.maxRetryBytes) {
            this.jsonlBuf.unshift(f.chunk);
            this.jsonlBytes += f.chunk.length;
          }
        }
      }
      for (const f of flights) this.dropFlight(f);
    });
  }

  /** 收口（会话 teardown/换挂面）：同步排空残余块 + 出活动注册表 + 封账（closed=true，log/flush
   *  终止）——模块级注册表持强引用，不出表则闭档实例跨 daemon 生命周期泄漏；封账后 teardown
   *  迟到的泵行（pty exit 帧回灌等）不再写档/布 40ms 定时器，防 purge 后 appendFile 复活已清档
   *  （Windows 对在途写句柄 EPERM,purge 静默跳过=已删会话档复活,实测 /delete 竞态病根）。
   *  currentId 保持可读（attachedJournalId 寻址面不塌）；封账即永久关闭——后续 log/flush 一律
   *  丢弃，attach/start 无法重新启用。 */
  dispose(): void {
    this.flushSync();
    this.unregisterActive();
    this.closed = true;
  }

  private dropFlight(f: InFlightChunk): void {
    const idx = this.inFlight.indexOf(f);
    if (idx >= 0) this.inFlight.splice(idx, 1);
  }

  /** transcript 镜像行铸形（user 事件与终态 seg 行；msg-update 增量/snapshots/seg-update/board 等机械行一概不入镜） */
  private formatMirrorLine(event: JournalEvent): string | undefined {
    let line: string | undefined;
    if (event.t === 'user' && event.text.length > 0) {
      line = `[user] ${event.text}`;
    } else if (event.t === 'seg' && (event.kind === 'user' || event.kind === 'assistant' || event.kind === 'notice' || event.kind === 'error') && event.md.length > 0) {
      line = `[${event.kind}] ${event.md}`;
    }
    if (line === undefined) return undefined;
    return `${line.replace(/\s+/g, ' ').trim().slice(0, 500)}\n`;
  }

  private writeMirrorSync(chunk: string): void {
    if (!this.id) return;
    try {
      fs.appendFileSync(path.join(this.dir, this.id + '.transcript.md'), chunk, 'utf8');
    } catch {
      /* 旁路：镜像是投影，失败不阻断主档 */
    }
  }

  /** 任务收口快照清单补拍（规格 D2）：本任务 write 的影子快照清单以 snapshots 事件尾追；空清单零事件 */
  seal(files: SnapshotEntry[]): void {
    if (!this.id || files.length === 0) return;
    this.log({ t: 'snapshots', files });
  }

  private startId(id: string, version = 3): void {
    this.id = id;
    this.lastJsonlLine = undefined; // 换档守卫基线重计（新档 header 行起新基线）
    fs.mkdirSync(this.dir, { recursive: true });
    const header: JournalHeader = { t: 'header', v: version, id, createdAt: new Date().toISOString() };
    fs.writeFileSync(path.join(this.dir, id + '.jsonl'), JSON.stringify(header) + '\n', 'utf8');
    this.registerActive();
  }
}
