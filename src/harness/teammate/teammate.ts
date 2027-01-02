/** Teammate 长驻执行体:独立 ContextManager(零主链污染)+ 逐任务 fork-scope Reactor
 *  (事件经 tagger 打 payload.subagent 标,复用 ChildPanel 委派通道)+ 单飞 worker(指派队列优先、
 *  空则 claim,MemoryPipeline 闩形态)。板内任务只经 teammate 认领/指派执行;无活成员时任务留 pending。
 *  与 SubagentRunner 的分工:Runner 是主链按需 fork 的无状态单元;Teammate 是跨任务存续的有状态执行体,
 *  自有链(role 行 + 历次 task 行 + 每任务闭合行)即其记忆——每任务 Reactor 的 seed 经缺省 chainView() 取自 own chain。 */
import type { SessionEvent, SessionKind } from '../../types';
import { maxTeammatesEnv, reactorMaxStepsEnv, subagentTokenCapEnv, teammateTaskTimeoutMsEnv } from '../../config/termination-config';
import { fail, ok, Result } from '../../result';

/** 主会话专属收件名哨兵（ce2b96d8 lead→leader 改名单点）：定义在零依赖叶模块 taskboard/leader(GUI 经
 *  session/entry 引用,不得拖入本文件的 Node 依赖),此处再导出保持既有导入面 */
import { LEADER_RECIPIENT } from '../../taskboard/leader';
export { LEADER_RECIPIENT };
import { Reactor, RunResult } from '../reactor';
import { ContextManager } from '../context';
import type { SafetyChain } from '../security/chain';
import type { ModelAdapter } from '../../model/adapter';
import type { ToolRegistry } from '../tools';
import type { TaskRegistry } from '../tasks';
import type { StorageAdapter } from '../../storage/adapter';
import type { Inbox } from '../../taskboard/inbox';
import type { InboxCursorStore } from '../../taskboard/inbox-cursors';
import { isUserAbort, type TaskBoard } from '../../taskboard/board';
import type { BoardTask } from '../../taskboard/model';
import type { ExternalAgentRunner, ExternalRunResult } from '../external-agents/runner';

/** 队伍缺省帽(8):主链上下文带宽是共享资源,teammate 转录都进
 *  同一条事件流;实际帽经环境变量 SUNSHINEX_MAX_TEAMMATES 可调(termination-config 单点解析) */
export const DEFAULT_MAX_TEAMMATES = 8;

export interface TeammateDeps {
  safety: SafetyChain;
  model: ModelAdapter;
  registry: ToolRegistry;
  /** 项目根绝对路径(own ContextManager 同根构造) */
  root: string;
  store: StorageAdapter;
  board: TaskBoard;
  /** 任务账本:每板任务登记板 id 本名条目
   *  ——task_wait(taskIds=null) 才等得到
   *  teammate 干的活(fork 路径登记而 teammate 路径不登时 lead 空等 600s);缺省无 = 零行为变化 */
  tasks?: TaskRegistry;
  onEvent?: (e: SessionEvent) => void;
  /** 单任务执行预算上限(ms),缺省 30 分钟(与 board 同口径) */
  taskTimeoutMs?: number;
  /** 工具面工厂(T3 注入真派生面):缺省 base.derive({ exclude: [] }) 全克隆——工具无状态、
   *  执行期安全链注入,克隆面与 base 行为等价(T3 落地收窄面前保持全量)。
   *  第二参 askedBy(路由 ask 接缝,形态对齐 fork deriveChildRegistry):
   *  execute 逐任务调用时带 {label: 成员名, taskId: 板任务 id}(taskId 参数位供板通道直接复用),
   *  装配闭包转交 deriveTeammateRegistry——ask 接缝在场才注册路由版 ask_question,缺席维持剔除旧制 */
  registryFactory?: (base: ToolRegistry, askedBy?: { label: string; taskId?: string }) => ToolRegistry;
  /** agent 间消息收件箱(T3 agent-message 回合边界注入):worker 每轮 execute 前 drainInbox——
   *  poll 本名新消息,按 msg-id 链前缀去重后以 note 行 append own chain;缺省无 inbox = 零行为变化 */
  inbox?: Inbox;
  /** 消费位点落盘(<teams>/inbox-cursors.json)。缺省只保持进程内位点 */
  inboxCursors?: InboxCursorStore;
  /** 会话形态(spec §17.2):随装配注入(Harness opts.kind → mountTeammate 链),
   *  逐任务 Reactor 稳定段与主链同面——sunx=身份槽替换+编排章程行(Sunx 身份行/章程);缺席=standard 字节不变 */
  kind?: SessionKind;
  /** 持久化域目录(注入缝):own ContextManager 记忆引导随域(实际写入面经
   *  derive 共享闭包落 Harness 装配域);缺席=resolveDataDir(root) 既有推导(字节不变) */
  dataDir?: string;
   /** 稳定段数据域事实行源(系统上下文说明两个地址):成员稳定段与主链同面
   *  (workspace+data 双地址行);channels 域同给。与 dataDir(memory 域注入)分立 */
  segmentDataDir?: string;
  /** 命令 shell 完整路径事实源：成员稳定段与主链同面（首帧前缀连续） */
  segmentShell?: string;
  /** 外部 teammate 执行缝(spec §4.5 收窄形态):claim 循环/台账/delegation/回板机制全保留,
   *  单任务执行从 Reactor fork 换外部 runner 进程。与 opts.externalId 成对在场才生效(仅其一场=内置旧制);
   *  外部成员零 inbox 注入(收窄形态不收消息,drainInbox 按缺席零操作) */
  externalRunner?: ExternalAgentRunner;
}

/** teammate 注册表:帽可配(缺省 DEFAULT_MAX_TEAMMATES,SUNSHINEX_MAX_TEAMMATES 覆盖)+ 名字索引 + 存活聚合(派发路由的退化判据) */
export class TeamRegistry {
  private teammates = new Map<string, Teammate>();

  constructor(private readonly cap: number = maxTeammatesEnv()) {}

  /** 注册(帽可配):同名重注册 = 替换语义,旧实例先停(防双 claim 循环) */
  register(t: Teammate): Result<void> {
    // L2 收件身份唯一性:leader 是主会话专属收件名(inbox 的 leader 侧),teammate 占名会让
    // leader↔teammate 消息身份歧义——注册即拒
    if (t.name === LEADER_RECIPIENT) return fail('INVALID_ARG', `'leader' is reserved for the main session`);
    if (this.teammates.size >= this.cap && this.teammates.get(t.name) === undefined) {
      return fail('INVALID_ARG', `teammate limit reached (${this.cap})`);
    }
    this.teammates.get(t.name)?.stop();
    this.teammates.set(t.name, t);
    return ok(undefined);
  }

  get(name: string): Teammate | undefined {
    return this.teammates.get(name);
  }

  /** 任一未停即活:executeOne 未指派分支的「留给 claim」判据 */
  hasAlive(): boolean {
    for (const t of this.teammates.values()) if (!t.stopped) return true;
    return false;
  }

  /** 存活成员的 teamId;已停或未注册为 undefined */
  teamIdOf(name: string): string | undefined {
    const t = this.teammates.get(name);
    if (t === undefined || t.stopped) return undefined;
    return t.teamId;
  }

  /** 单停(幂等:Teammate.stop 自身幂等,未注册静默) */
  stop(name: string): void {
    this.teammates.get(name)?.stop();
  }

  stopAll(): void {
    for (const t of this.teammates.values()) t.stop();
  }

  /** 会话切换收口：停全部成员并清空登记（帽配额随新会话从零计）。 */
  clear(): void {
    this.stopAll();
    this.teammates.clear();
  }

  aliveNames(teamId?: string): string[] {
    return [...this.teammates.values()]
      .filter((t) => !t.stopped && (teamId === undefined || t.teamId === teamId))
      .map((t) => t.name);
  }
}

/** teammate 面 send_agent_team_message 的收件闭包:同 teamId 存活成员(排己);lead 由工具内恒放行 */
export function teammateSendTargets(team: TeamRegistry, teamId: string, self: string): {
  knownRecipients: () => string[];
  teamId: () => string;
  recipientTeamId: (name: string) => string | undefined;
} {
  return {
    knownRecipients: () => team.aliveNames(teamId).filter((n) => n !== self),
    teamId: () => teamId,
    recipientTeamId: (name) => team.teamIdOf(name),
  };
}

/** 长驻执行体:一次装配跨任务存续;kick 起 claim 循环单飞消化未指派任务,runTask 承接指派路由 */
export class Teammate {
  readonly name: string;
  /** 所属 AgentTeam。认领与派发只处理同 teamId 的任务。 */
  readonly teamId: string;
  /** 创建时刻(ms)：名册落盘 / 快照 team.createdAt / GUI 成员行时间面 */
  readonly createdAt: number;
  private readonly framing: string;
  private readonly deps: TeammateDeps;
  /** 独立上下文(每 teammate 一份,永不共享主链):role/task 行的落点与每任务 Reactor 的 seed 源 */
  private readonly ctx: ContextManager;
  private readonly abort = new AbortController();
  private readonly taskTimeoutMs: number;
  private stoppedFlag = false;
  private busy = false;
  /** 单飞闩(MemoryPipeline drain 先例):kick 重入共享在飞 worker,绝不并发第二个 execute */
  private claiming = false;
  private framed = false;
  /** 指派队列(executeOne 派发路由入队):单 worker 每轮先取此队、空则 board.claim——指派与自主认领
   *  统一单飞,同一时刻至多一个 execute 在飞(own ctx / Reactor seed 串行不变量) */
  private assignedQueue: BoardTask[] = [];
  /** inbox 消费位点:已消费的最大 ts;poll 取严格大于此值。构造时从 inboxCursors 读回,drain 推进后写回 */
  private inboxCursor: number;
  /** 外部 CLI agent id(spec §4.5 收窄形态):在场=每任务执行走 deps.externalRunner 进程
   *  (零 own chain 预置、零 Reactor、零派生工具面——简报即全部上下文,无链记忆可承) */
  private readonly externalId: string | undefined;

  constructor(opts: { name: string; framing: string; teamId: string; deps: TeammateDeps; createdAt?: number; externalId?: string }) {
    this.name = opts.name;
    this.teamId = opts.teamId;
    this.createdAt = opts.createdAt !== undefined && opts.createdAt > 0 ? opts.createdAt : Date.now();
    this.framing = opts.framing;
    this.deps = opts.deps;
    this.externalId = opts.externalId;
    // dataDir 随持久化域(注入缝):缺席=既有推导
    this.ctx = new ContextManager(opts.deps.root, opts.deps.store, undefined, opts.deps.dataDir !== undefined ? { dataDir: opts.deps.dataDir } : undefined);
    this.taskTimeoutMs = opts.deps.taskTimeoutMs ?? teammateTaskTimeoutMsEnv();
    this.inboxCursor = opts.deps.inboxCursors?.load(opts.name) ?? 0;
  }

  /** 已停观测(TeamRegistry.hasAlive / executeOne 派发路由判据) */
  get stopped(): boolean {
    return this.stoppedFlag;
  }

  /** 外部成员观测(send_message 收件闸/装配与恢复面):externalId 在场即外部收窄形态 */
  isExternal(): boolean {
    return this.externalId !== undefined;
  }

  /** 外置智能体条目 id 只读面（名册快照/呈现面产品图标路由） */
  externalAgentId(): string | undefined {
    return this.externalId;
  }

  isBusy(): boolean {
    return this.busy;
  }

  /** 空闲踢点:起单飞 worker(在飞则共享,已停不起)——board 留 claim 分支与 runTask 入队共用此口 */
  kick(): void {
    if (this.claiming || this.stoppedFlag) return;
    this.claiming = true;
    void this.worker();
  }

  /** 单 worker 消费循环(MemoryPipeline runWorker 形态):每轮先取指派队列(FIFO,显式指派优先),
   *  空则自主认领 board.claim(name);都无则收兵。单飞闩 + 队列收敛 = 同批多指派、指派与认领并发、
   *  busy 期间 drain 踢点,全部归一到「同一时刻至多一个 execute」——own ctx 永不被并发写 */
  private async worker(): Promise<void> {
    try {
      while (!this.stoppedFlag) {
        const next = this.assignedQueue.length > 0 ? this.assignedQueue.shift() : this.deps.board.claim(this.name, this.teamId);
        if (next === undefined) break;
        // 回合边界注入(T3):每轮 execute 前统一 drain inbox(指派与 claim 两路都过此口)——
        // 消息行先于本任务 task 行 append;注入异常吞并不阻断任务(cursor 未进,下轮重 poll 兜底)
        try {
          this.drainInbox();
        } catch {
          // 收件箱读取失败容忍(worker 存续先例);至少一次语义由下轮重投递兜底
        }
        this.busy = true;
        try {
          await this.execute(next);
        } catch {
          // 认领/链预置/回写异常吞并(worker 存续,MemoryPipeline runWorker 先例);终态缺口由恢复回池兜底
        } finally {
          this.busy = false;
        }
      }
    } finally {
      this.claiming = false;
    }
  }

  /** 回合边界消息注入:poll 本名 ts 严格大于位点的消息,逐条按 `msg:<id> ` 前缀扫 own chain
   *  已含该行则跳过,否则以 note 行 append 链尾。位点推进后写入 inboxCursors,重启不重复灌链。
   *  append 恒在链尾。返回本轮注入条数。 */
  private drainInbox(): number {
    if (this.deps.inbox === undefined) return 0;
    const msgs = this.deps.inbox.poll(this.name, this.inboxCursor);
    if (msgs.length === 0) return 0;
    let injected = 0;
    for (const m of msgs) {
      const line = `msg:${m.id} [message from ${m.from}] ${m.text}`;
      const prefix = `msg:${m.id} `;
      const dup = this.ctx.chainView().some((s) => s.observation.split('\n').some((l) => l.startsWith(prefix)));
      if (dup) continue;
      this.ctx.appendChain([{ action: 'note', observation: line }]);
      // 收件消息上屏转录(✉ 行,与任务带区分):tagged step + messageLine,同任务带通道
      this.deps.onEvent?.({
        type: 'step', text: '', ts: Date.now(),
        payload: {
          subagent: this.name,
          messageLine: `${m.from}: ${m.text}`,
          messageId: m.id,
          from: m.from,
          to: this.name,
          text: m.text,
          teamId: this.teamId,
        },
      });
      injected += 1;
    }
    this.inboxCursor = Math.max(this.inboxCursor, ...msgs.map((m) => m.ts));
    this.deps.inboxCursors?.save(this.name, this.inboxCursor);
    return injected;
  }

  /** 进程收口(仅退出链/资源释放使用,非用户面操作):stoppedFlag 短路 claim/worker + 在跑任务随停;
   *  外部成员随停关闭其长驻会话(按成员名 closeSession——会话键=label=成员名);
   *  用户面的「打断当前任务」走 interruptCurrent(成员存活)——成员本身无停止概念(上下文承载体) */
  stop(): void {
    this.stoppedFlag = true;
    this.abort.abort();
    this.currentTaskAbort?.abort(); // 在跑任务随停(否则 agent_team_task_stop 按名打断后 Reactor 还要跑到回合尾)
    if (this.externalId !== undefined) void this.deps.externalRunner?.closeSession(this.name);
  }

  /** 打断当前在跑任务(成员=上下文承载体无生命周期,任务才有生命周期)——
   *  仅 abort 在跑任务(回写 failed + 台账收口),成员存活继续 claim 后续任务;与 stop(进程收口,
   *  仅退出链使用)分立。无在跑任务返回 false */
  interruptCurrent(): boolean {
    const abort = this.currentTaskAbort;
    if (abort === undefined) return false;
    abort.abort();
    this.currentTaskAbort = undefined;
    return true;
  }

  /** board 指派路径入口(executeOne 派发路由经 void 调用,不 await 整批):入指派队列 + 踢点——
   *  不直接执行,由单 worker 串行消化(并发 runTask 共享 ctx 的竞态由此消除);
   *  同任务重复入队去重(worker 在飞上一任务期间 drain 重复派发的窗口) */
  async runTask(task: BoardTask): Promise<void> {
    if (this.assignedQueue.some((t) => t.id === task.id)) return;
    this.assignedQueue.push(task);
    this.kick();
  }

  /** 单任务执行(claim 循环与 runTask 共用):认领 → own chain 预置 → 逐任务 Reactor(fork) → 强制回写 */
  /** 当前在跑任务的 abort 句柄(agent_team_task_stop 按板 id 归一命中本条目;teammate 级 stop 亦级联) */
  private currentTaskAbort?: AbortController;

  private async execute(task: BoardTask): Promise<void> {
    if (!this.deps.board.markClaimed(task.id, this.name)) return; // 非 pending:静默放弃(已 running 的认领幂等放行)
    // 板任务台账登记(label=板 id 本名,与 fork 路径同形):task_wait(null) 的可等面;stop=精确中止本任务
    // (用户中止/interrupted/ABORTED 回写 cancelled;执行错误回写 failed;teammate 存活继续 claim 下一任务)
    const taskAbort = new AbortController();
    this.currentTaskAbort = taskAbort;
    const ledger = this.deps.tasks?.submit({ kind: 'subagent', label: task.id, boardDispatch: true });
    if (ledger !== undefined) ledger.stop = () => taskAbort.abort();
    // delegation 生命周期事件(与 P1 executeOne 同形,delegationId=板 id 本名对齐台账口径):直接走 deps.onEvent,
    // 不带转录标——生命周期归会话公共面,transcript 才按 teammate 归属
    const delegationId = task.id;
    // label = teammate 名(UI 语义:Ctrl+B 行显执行者名字,面板明细按名 join 转录;
    // delegationId 用同形标签保投影唯一键与台账对齐)
    const emitDelegation = (type: 'delegation-started' | 'delegation-ended', status?: 'done' | 'failed' | 'skipped', tokens?: number): void => {
      this.deps.onEvent?.({
        type,
        ts: Date.now(),
        payload: { delegationId, kind: 'subagent', label: this.name, title: task.title, ...(status !== undefined ? { status } : {}), ...(tokens !== undefined ? { tokens } : {}) },
      });
    };
    emitDelegation('delegation-started');
    // 任务带(子智能体转录内「每轮任务内容」像主 agent 用户内容一样分带呈现)——
    // tagged step + taskBand 载荷,onChildEvent 落 ChildLine{kind:'task'},ChildInspector 灰底带渲染;
    // 与 send_agent_team_message 交流行(kind:'message',✉)视觉区分
    this.deps.onEvent?.({
      type: 'step', text: '', ts: Date.now(),
      payload: { subagent: this.name, taskBand: `Task ${task.id}: ${task.title}
${task.spec}` },
    });
    const startedAt = Date.now();
    // 转录事件打标(payload.subagent = name,复用 ChildPanel 通道,与 SubagentRunner tagger 同构)
    const tagger = (e: SessionEvent): void => {
      this.deps.onEvent?.({ ...e, payload: { ...(e.payload ?? {}), subagent: this.name } });
    };
    // 外部 teammate 执行缝(spec §4.5 收窄形态):认领/台账/delegation 事件全保留,单任务执行换外部
    // runner 进程——零 own chain 预置(外部进程无链记忆,简报=任务 title+spec 即全部上下文)、零 Reactor
    // fork、零派生工具面;终态回板照 Reactor 路径同款收口(ok→done;信号中止/user-abort→cancelled;
    // 其余 fail→failed;runner 实现炸错同 Reactor catch 形态 THROWN/cancelled),无链故零闭合行
    if (this.externalId !== undefined && this.deps.externalRunner !== undefined) {
      let r: Result<ExternalRunResult>;
      try {
        r = await this.deps.externalRunner.run({
          id: this.externalId,
          label: this.name,
          prompt: `Task ${task.id}: ${task.title}\n${task.spec}`,
          cwd: this.deps.root,
          deadlineAt: startedAt + this.taskTimeoutMs,
          signal: taskAbort.signal,
          pinned: true,
          onEvent: tagger,
        });
      } catch (e) {
        // throw-guard（下方 Reactor 分支 catch 同构）：外部 runner 实现炸错（throw 非 Result fail）
        // 不炸 claim 循环——信号已中止回写 cancelled，否则 failed code THROWN；外部成员无链，零闭合行
        const message = e instanceof Error ? e.message : String(e);
        this.writeFailure(task.id, ledger?.id, taskAbort.signal, 'THROWN', message, Date.now() - startedAt);
        this.endDelegation(task.id, emitDelegation, 0);
        this.currentTaskAbort = undefined;
        return;
      }
      const reportBase = {
        by: this.name,
        ...(r.ok ? { reply: r.value.reply, tokens: r.value.tokens } : {}),
        durationMs: Date.now() - startedAt,
      };
      if (r.ok) this.deps.board.finishExecution(task.id, { ok: true, ...reportBase }, ledger?.id);
      else {
        const message = r.error.message;
        const cancel = taskAbort.signal.aborted || isUserAbort(r.error.code, message);
        this.deps.board.finishExecution(task.id, {
          ok: false,
          ...(cancel ? { terminal: 'cancelled' as const } : {}),
          ...reportBase,
          error: { code: cancel ? 'ABORTED' : r.error.code, message },
        }, ledger?.id);
      }
      this.endDelegation(task.id, emitDelegation, r.ok ? r.value.tokens : 0);
      this.currentTaskAbort = undefined;
      return;
    }
    // own chain 预置:首任务前 role 行(角色框定),每任务前 task 行(自包含指令)——seed 经 Reactor 缺省取 own chain
    if (!this.framed) {
      this.framed = true;
      this.ctx.appendChain([{ action: 'role', observation: this.framing }]);
    }
    this.ctx.appendChain([{ action: 'task', observation: `Task ${task.id}: ${task.title}\n${task.spec}` }]);
    // 逐任务 Reactor:fork 作用域(零主链回写);不传 runner——两 reactor 共享 runner 会互相覆盖
    // attachParent 挂载位(reactor.ts run 起止挂摘),teammate 自身不持 spawn 预算源(T3 派生面落地同点评估)
    // 路由 ask 归因(P2 Task 1):label=成员名,taskId=板任务 id——registryFactory 闭包转交
    // deriveTeammateRegistry;ask 接缝缺席的装配派生面自然维持剔除旧制。kind 随装配透传;
    // sunx 装配的成员=clean worker(自有 fresh ContextManager+bare 种子既有)——
    // 「根部不加工具和分派工具,不需要反向约束,更加纯净」:sunx 成员零任何旗标=standard 身份面
    // (dispatch 工具本不在成员面,提示词零 dispatch 字样;与 fork clean 通道及全体 standard 会话
    // 字节同面);非 sunx 装配 kind 透传旧制
    const buildFace: NonNullable<TeammateDeps['registryFactory']> =
      this.deps.registryFactory ?? ((base: ToolRegistry) => base.derive({ exclude: [] }));
    const reactor = new Reactor({
      registry: buildFace(this.deps.registry, { label: this.name, taskId: task.id }),
      safety: this.deps.safety,
      context: this.ctx,
      // 数据域事实行源:成员稳定段与主链同面(全域同给,含 channels)
      ...(this.deps.segmentDataDir !== undefined ? { dataDir: this.deps.segmentDataDir } : {}),
      // 命令 shell 完整路径事实源：成员稳定段与主链同面（首帧前缀连续）
      ...(this.deps.segmentShell !== undefined ? { shell: this.deps.segmentShell } : {}),
      model: this.deps.model,
      root: this.deps.root,
      onEvent: tagger,
      signal: taskAbort.signal,
      ...(this.deps.kind === 'sunx' ? {} : { ...(this.deps.kind ? { kind: this.deps.kind } : {}) }),
    });
    let r: RunResult;
    try {
      const tokenCap = subagentTokenCapEnv();
      // teammate 归属作用域（对齐 SubagentRunner fork 作用域）：成员内部起后台 exec 时
      // ownerRun='teammate:<name>' 而非缺省 'main'——闸② wakeHintGate 准确判否（不向成员误发
      // 自动唤醒提示），且其内部 exec 终态不会误唤醒主链 leader；板任务本体已在上方以 boardDispatch:true
      // 登记，完成后仍正常唤醒主链
      const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
        typeof this.deps.tasks?.runInOwnerScope === 'function'
          ? this.deps.tasks.runInOwnerScope(`teammate:${this.name}`, fn)
          : fn();
      r = await runInScope(() =>
        reactor.run(
          { goal: `task ${task.id}` },
          {
            scope: 'fork',
            maxSteps: reactorMaxStepsEnv() ?? 400,
            ...(tokenCap !== undefined ? { tokenCap } : {}),
            deadlineAt: Date.now() + this.taskTimeoutMs,
          },
        ),
      );
    } catch (e) {
      // 异常收口不向上抛——claim 循环/runTask 不因单任务炸停。信号中止回写 cancelled
      const message = e instanceof Error ? e.message : String(e);
      this.writeFailure(task.id, ledger?.id, taskAbort.signal, 'THROWN', message, Date.now() - startedAt);
      this.closeTaskInChain(task, undefined, message);
      this.endDelegation(task.id, emitDelegation, 0);
      this.currentTaskAbort = undefined;
      return;
    }
    // 回写 running→success|failed|cancelled;delegation-ended 后置于回写,终态宣告晚于状态落板
    const reportBase = {
      by: this.name,
      ...(r.reply !== undefined ? { reply: r.reply } : {}),
      ...(r.tokensUsed !== undefined ? { tokens: r.tokensUsed } : {}),
      durationMs: Date.now() - startedAt,
    };
    if (r.done) this.deps.board.finishExecution(task.id, { ok: true, ...reportBase }, ledger?.id);
    else {
      const message = r.stopReason ?? 'did not finish';
      const cancel = taskAbort.signal.aborted || r.stopReason === 'interrupted' || isUserAbort('INCOMPLETE', message);
      this.deps.board.finishExecution(task.id, {
        ok: false,
        ...(cancel ? { terminal: 'cancelled' as const } : {}),
        ...reportBase,
        error: { code: cancel ? 'ABORTED' : 'INCOMPLETE', message },
      }, ledger?.id);
    }
    this.closeTaskInChain(task, r.done ? r.reply : undefined, r.done ? undefined : (r.stopReason ?? 'did not finish'));
    this.endDelegation(task.id, emitDelegation, r.tokensUsed ?? 0);
    this.currentTaskAbort = undefined;
  }

  /** 任务闭合行(「暂停 t1 后接 t2 的成员把 t1 也顺手做了」病根):fork 作用域零回写,
   *  own chain 收口时若只剩 role+Task 指令行,下一任务的 Reactor 种子会把已取消/已完成的历史指令
   *  当未完成活照做——每任务终态回写后追一行闭合说明(成功带结论短摘;cancelled 明示勿执行/勿上报;
   *  failed 明示勿自行重试),链成为自解释记忆。尽力而为:落链失败不影响任务收口 */
  private closeTaskInChain(task: BoardTask, reply: string | undefined, error: string | undefined): void {
    try {
      const status = this.deps.board.snapshot().tasks[task.id]?.status;
      const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
      let line: string;
      if (status === 'success') {
        line = `Task ${task.id} finished (success)${reply !== undefined && reply !== '' ? ` — conclusion: ${clip(reply, 300)}` : ''}`;
      } else if (status === 'cancelled') {
        line = `Task ${task.id} was cancelled (stopped by user/leader) — it is closed; do not perform, resume or report it unless it reappears as a new task`;
      } else {
        line = `Task ${task.id} failed${error !== undefined && error !== '' ? ` (${clip(error, 300)})` : ''} — closed; do not retry on your own, wait for a recreated task`;
      }
      this.ctx.appendChain([{ action: 'note', observation: line }]);
    } catch {
      /* 吞错:闭合行缺失好过收口被打断(worker 存续纪律) */
    }
  }

  /** 执行异常回写。信号已中止或文案为 interrupted/ABORTED 时落 cancelled,否则 failed */
  private writeFailure(
    taskId: string,
    ledgerId: string | undefined,
    signal: AbortSignal,
    code: string,
    message: string,
    durationMs: number,
  ): void {
    const cancel = signal.aborted || isUserAbort(code, message);
    this.deps.board.finishExecution(taskId, {
      ok: false,
      ...(cancel ? { terminal: 'cancelled' as const } : {}),
      by: this.name,
      durationMs,
      error: { code: cancel ? 'ABORTED' : code, message },
    }, ledgerId);
  }

  /** 板已是 cancelled 时不把委派收口报成 failed */
  private endDelegation(
    taskId: string,
    emit: (type: 'delegation-ended', status: 'done' | 'failed' | 'skipped', tokens: number) => void,
    tokens: number,
  ): void {
    const status = this.deps.board.snapshot().tasks[taskId]?.status;
    if (status === 'cancelled') emit('delegation-ended', 'skipped', tokens);
    else if (status === 'success') emit('delegation-ended', 'done', tokens);
    else emit('delegation-ended', 'failed', tokens);
  }
}
