import type { AskUserAnswer, AskUserRequest } from '../types';
import { ApprovalDecision, ApprovalRequest, SessionEvent } from '../types';
import { t } from '../i18n';
import { formatContextBreakdown } from './format';
import { RunOutcome, KernelRuntime, createKernelRuntime } from '../session/runtime';
import type { ModelSwitcher } from '../model/catalog';
import { renderMd } from './md-ansi';
import { MdStream, appendLiveText, closeLiveBlock, sealLiveReply } from './md-stream';
import { onChildEvent, archiveChild, stopChild as stopChildPanel } from './child-panel';
import {
  suspendAskerFor,
  resolveApproval as resolveApprovalOn,
  askUser as askUserOn,
  resolveAskAnswer as resolveAskAnswerOn,
  requestPause as requestPauseOn,
  cancelPause as cancelPauseOn,
  hangPauseCard as hangPauseCardOn,
  interrupt as interruptNow,
  pushInterruptedNotice,
} from './approval';
import { confirmPlanOn, planAwaitDecisionOn } from './commands-plan';
import { PLAN_MODE_NOTE } from '../harness/plan-flow';
import { skillMenuEntriesOn } from './commands-skills';
import { setToolDisplayMeta, toolCallLine } from './tool-verbs';
import { describeIncomplete } from './stop-reason';
import { ContextManager, chainToHistoryItems, runCompaction, contextBreakdown } from '../harness/context';
import { resolveRunWindow } from '../config/termination-config';
import { sunshineInitGoal } from '../harness/sunshine-init';
import * as fs from 'fs';
import * as path from 'path';
import { SessionJournal, newSessionId, markSessionArchived, purgeSession, purgeSideJournals, readSessionMeta, writeSessionMeta } from '../session/journal';
import { SessionKernel, type KernelEvent, type SteerItem } from '../session/kernel';
import { isQuietNotice, type KernelEntry, type WakeRef } from '../session/entry';
import { WakeController, WAKE_GOAL, toWakeRefs } from '../session/wake';
import type { WakeTaskInput } from '../session/wake';
import { boardTaskTitleOf, buildWakeNotice } from '../session/wake-host';
import { kernelEventRows } from '../session/seglog';
import { resolveDataDir } from '../config/data-dir';
import { resolveMemoryConfig, setMemorySessionOverride } from '../config/memory-config';
import { LiveTaskState, applyTaskState, initialTaskState } from './task-state';
import { recordSkillUsage } from '../catalog/skill-usage';
import { configureWindowsTerminal, wtSettingsCandidates } from './terminal-setup';
import { memoryList, memoryAdd, memoryRm, memoryGc, kbIndex } from './commands-memory';
import { modelSwitch, modelTierSwitch, modelEffortSwitch } from './commands-model';
import { mcpPanel } from './commands-mcp';
import { agentsPanel } from './commands-agents';
import { teamsPanel, pushUnknownRefHint } from './commands-teams';
import { pluginsPanel } from './commands-plugins';
import { providersPanel } from './commands-providers';
import { resumeFlow, btwFlow, branchFlow, unarchiveFlow, resumeLatest as resumeLatestFrom } from './commands-session';
import { applyDelegation } from '../delegation/projection';
import { applyBoardEvent, emptyBoard } from '../taskboard/model';
import { boardEventFrom } from '../taskboard/translate';

// D17 拆分件（docs/superpowers/TECH-DEBT-SURVEY.md H1 五步边界）：纯模型层迁 chat-model.ts、流式 md 通道迁 md-stream.ts、
// 命令族迁 commands-*.ts、子智能体面板迁 child-panel.ts、挂起协调迁 approval.ts；session.ts 转发导出
// 保持既有导入面（组件与既有测试零改动是硬约束）
export {
  pairChildResults,
  formatTaskStatsLine,
  shouldPumpOnIdleBeat,
} from './chat-model';
export type {
  ChatRole,
  ChatItem,
  TodoItem,
  TodoStatus,
  SessionStatus,
  StatusMetrics,
  LiveBlock,
  ChildLine,
  ChildLiveState,
  TuiState,
  SessionOpts,
} from './chat-model';
import { formatTaskStatsLine, slashHelp, spawnBaseLabel, shouldPumpOnIdleBeat } from './chat-model';
import type { ChatItem, ChatRole, LiveBlock, TodoItem, TuiState } from './chat-model';
import type { SessionOpts } from './chat-model';

// boardEventFrom 迁出(G3 Task 2):翻译单点已抽纯模块 taskboard/translate.ts(gui 投影实时化消费 +
// 防浏览器 bundle 拉入 TUI 模块图);此处转发导出保持既有导入面零改(daemon/mirror.test 等既有消费方不迁)
export { boardEventFrom } from '../taskboard/translate';

/** 会话控制器：事件进 → 状态变更（渲染层订阅）；斜杠命令解析、FIFO 排队、审批挂起/回填；纯逻辑可独立单测 */
export class SessionController {
  readonly runtime: KernelRuntime;
  /** 项目根（公开 = 命令族/子智能体拆分件消费：memory/kb-index 的库基准、归档统计等；与 runtime 装配同源） */
  readonly root: string;
  /** 流式 md 通道（D17 拆分件 md-stream，持有者 trait）：块缓冲/围栏/已推源/水位/规划轮归档抑制
   *  全部随通道实例走，控制器经协调函数（appendLive/closeLive/sealReply）与 this.md.* 消费；
   *  公开 = LiveCoordHost 结构化接缝（md-stream 消费，公开面新增不改语义） */
  readonly md: MdStream = new MdStream({
    mirrorTailStart: (tailStart) => {
      if (this.state.live?.kind === 'reply') this.state = { ...this.state, live: { ...this.state.live, tailStart } };
    },
    archiveAnsiFragment: (norm) => {
      this.pushMsg('assistant', norm, { ansi: true });
    },
    mdWidth: () => this.mdWidth(),
  });
  /** 会话状态单点（公开 = 拆分件 commands 族、child-panel、approval 经 ctrl 协调读写——公开面新增不改语义；
   *  渲染层维持 getState()/onState 只读消费） */
  state: TuiState = {
    messages: [],
    todos: [],
    status: 'idle',
    metrics: { turnStartedAt: 0, turnTokens: 0, turnCacheTokens: 0, turnPromptTokens: 0, sessionCacheTokens: 0, sessionPromptTokens: 0, sessionTurns: 0, sessionSteps: 0, runs: 0, ctxUsed: 0, turnChildTokens: 0, sessionChildTokens: 0, sessionTotalTokens: 0 },
    children: [],
    delegations: [],
    board: emptyBoard(),
    task: initialTaskState(),
  };
  private listeners = new Set<(s: TuiState) => void>();
  /** 消息全局单调序号（Static 区 key 唯一性来源）；/new 清空消息但不回绕——公开 = commands-session 恢复重放回填 nextSeq */
  msgSeq = 0;
  /** 会话事件日志（规格 2026-09-17-session-persistence D4 + 2026-09-22 事件级即时落盘）：持久化事件随产生落盘（惰性建档，空会话零文件）；
   *  公开 = commands-session 谱系命令读 currentId/attach 续挂，建档写点仍收敛在 ensureJournal/rotate */
  journal?: SessionJournal;
  /** 会话内核转录(P3,session-kernel spec §3.2):转录持久化面单点——事件经段级投影落 seg 行,
   *  msg/msg-update 行退役(渲染归档与转录归档分离:命令回显/卡即 ephemeral,对话面随档)。
   *  换新走 kernelSeedForRestore(/new 清空/resume 装载)。P8 起 onKernelEvent 双消费:
   *  持久化落档 + 视图归档(段闭合事件驱动静态区转录条,applyKernelEvent 单点) */
  private kernel: SessionKernel = new SessionKernel({ onKernelEvent: (ev) => this.applyKernelEvent(ev) });

  /** 内核事件单分发面(P8):持久化落档(P3 既有)+ 视图归档(段级事件驱动)。同步序保证:onEvent
   *  内 pump 先于原始事件分支运行——视图归档先到,原始分支只做通道/动态区/指标事务,静态区
   *  转录条不再从原始事件自建(数据同源,唯一差异只剩渲染形态) */
  private applyKernelEvent(ev: KernelEvent): void {
    this.persistKernelEvent(ev);
    this.archiveKernelEventToView(ev);
  }

  /** 统计同步单点(P9):内核 SessionStats → 视图 StatusMetrics。sessionTotalTokens 保持今日合并
   *  口径(主链+子智能体——内核 main/child 分离,状态栏合并项在本点合成);任务统计行的 main/child
   *  分离差值在 taskStats 面另算(main 基线 = 合并值 - child)。runs 归账本(refreshMetrics),不经此 */
  private syncMetricsFromKernel(s: import('../session/entry').SessionStats): void {
    this.state = {
      ...this.state,
      metrics: {
        ...this.state.metrics,
        turnStartedAt: s.turnStartedAt,
        turnTokens: s.turnTokens,
        turnCacheTokens: s.turnCacheTokens,
        turnPromptTokens: s.turnPromptTokens,
        turnChildTokens: s.turnChildTokens,
        sessionTotalTokens: s.sessionTotalTokens + s.sessionChildTokens,
        sessionChildTokens: s.sessionChildTokens,
        sessionCacheTokens: s.sessionCacheTokens,
        sessionPromptTokens: s.sessionPromptTokens,
        sessionTurns: s.sessionTurns,
        sessionSteps: s.sessionSteps,
        ctxUsed: s.ctxUsed,
      },
    };
  }

  /** error 旁路的思考折叠登记位(G14.51 配套):内核遇 error 故意不封开启段(done 必发,收口让位),
   *  渲染面按旧行为就地折叠(foldOpenThinking)并登记条目 seq——随后 done 的 seg-close(thinking)
   *  凭登记跳过,双档案消除 */
  private foldedThinkingSeq = -1;

  /** 视图归档面(P8):静态区转录条由内核段级事件驱动,原始事件不再自建——与恢复面
   *  (entriesToChatItems)同源,字段全出自内核条目(payload 完整随档,渲染端零推导)。
   *  分臂:seg-close(thinking)=折叠行+live 解散;seg-open(tool)=通道冲刷(工具行出现前清尾块)
   *  +挂起行/委派提示词捕获;seg-update(tool)=成对定格;seg-open(notice/error)=说明/错误行。
   *  seg-close(assistant) **不做通道冲刷**:中途边界(done 前的 notice 沉淀行等)若在此清通道,
   *  done 终稿对账的 pushedSource 基线即被清空→全文二次入档(真机实测);通道基准留给 done,
   *  工具边界冲刷在 seg-open(tool) 臂(先冲刷后挂起,尾块先于工具行落静态区) */
  private archiveKernelEventToView(ev: KernelEvent): void {
    if (ev.t === 'stats') {
      // P9 统计同步臂:计数器唯一权威在内核(statusbar 只渲染)
      this.syncMetricsFromKernel(ev.stats);
      this.notifyThrottled();
      return;
    }
    if (ev.t === 'seg-close') {
      const e = ev.entry;
      if (e.kind === 'thinking') {
        if (e.seq === this.foldedThinkingSeq) {
          this.foldedThinkingSeq = -1; // error 旁路已就地折叠,消费登记位
        } else {
          this.pushMsg('thinking', `Thought for ${e.seconds ?? 0}s`, { detail: e.md });
        }
        closeLiveBlock(this); // live 解散(静默):折叠行已由本臂承载,原始边界分支已退役
      }
      return;
    }
    if (ev.t === 'seg-open') {
      const e = ev.entry;
      if (e.kind === 'tool') {
        sealLiveReply(this); // 工具边界旁白封口:尾块先落静态区,工具行其后来(S2 起自原始面移此)
        return this.archiveToolOpen(e);
      }
      if (e.kind === 'notice') {
        // P10 显示裁定单点(isQuietNotice):机制回执行不渲染——GUI 同源过滤,双端行数一致
        if (isQuietNotice(e.md)) return;
        return void this.pushMsg('system', e.md); // agent-message 同形(内核归 notice 条)
      }
      if (e.kind === 'error') return void this.pushMsg('system', t(`Error: ${e.md}`, `错误：${e.md}`), { level: 'error' });
      return; // run(状态栏)/assistant·thinking(流式面)/user(submit 本地回显)不入投影
    }
    if (ev.t === 'seg-update') {
      this.archiveToolEntry(ev.entry); // 发射面只产 tool 回填(P3 §3.1b)
    }
  }

  /** tool 条挂起行入列(seg-open 视图臂):CC 模式延迟入档——运行中由动态区活动行唯一承载;
   *  spawn 提示词捕获照迁(面板态创建时挂载)。result 在场(孤儿/result 先行)走旧孤儿语义:
   *  配空调用行定格、不压 spawnCalls(两段式 spawn 的完成通知在配对池已空时即此形态) */
  private archiveToolOpen(e: KernelEntry): void {
    if (e.result !== undefined) {
      // 旧 raw 孤儿口径:call 行空文本定格(非 toolCallLine——防两段式完成通知再生 SPAWN 行),无关联栈
      const callItem: ChatItem = { role: 'tool', text: '', ts: e.ts, seq: ++this.msgSeq, kind: 'call', pending: false, callId: e.callId };
      const item: ChatItem = {
        role: 'tool', text: e.result.text, ts: e.ts, seq: ++this.msgSeq,
        kind: 'result', ok: e.result.ok, callId: e.callId,
        ...(e.result.full !== undefined ? { detail: e.result.full } : {}),
      };
      this.appendMessages([callItem, item]);
      this.archivedToolSeqs.add(e.seq);
      return;
    }
    this.pendingCalls = [
      ...this.pendingCalls.filter((p) => p.callId === undefined || p.callId !== e.callId),
      { callId: e.callId, text: toolCallLine(e.name ?? '…', e.input, this.runtime.toolDisplay), input: e.input },
    ];
    if (e.name === 'spawn') {
      const prompt = typeof e.input?.prompt === 'string' && e.input.prompt.length > 0 ? e.input.prompt : undefined;
      if (prompt !== undefined) this.childPrompts.set(spawnBaseLabel(e.input), prompt);
    }
    this.notify();
  }

  /** tool 条成对定格(seg-update 视图臂/含 result 的 seg-open):调用行+结果行出自内核条目;
   *  spawn 关联栈压栈+归档照迁。result 先行条此后 call 回填再发 seg-update——凭 seq 去重只定格一次 */
  private archiveToolEntry(e: KernelEntry): void {
    if (e.result === undefined || this.archivedToolSeqs.has(e.seq)) return;
    this.archivedToolSeqs.add(e.seq);
    const pi = this.pendingCalls.findIndex((p) => (e.callId !== undefined ? p.callId === e.callId : p.callId === undefined));
    if (pi >= 0) this.pendingCalls.splice(pi, 1);
    const callItem: ChatItem = {
      role: 'tool', text: toolCallLine(e.name ?? '…', e.input, this.runtime.toolDisplay), ts: e.ts, seq: ++this.msgSeq,
      kind: 'call', pending: false, callId: e.callId,
    };
    const item: ChatItem = {
      role: 'tool', text: e.result.text, ts: e.ts, seq: ++this.msgSeq,
      kind: 'result', ok: e.result.ok,
      callId: e.callId,
      ...(e.result.full !== undefined ? { detail: e.result.full } : {}),
    };
    this.appendMessages([callItem, item]);
    if (e.name === 'spawn') {
      // spawn 调用关联栈:压栈定格行 seq 与委派时刻(浏览列表委派时间序数据源),成对语义下紧随其后弹出归档
      this.spawnCalls.push({ seq: callItem.seq, base: spawnBaseLabel(e.input), delegatedAt: callItem.ts });
      archiveChild(this);
    }
  }

  /** error 旁路的思考就地折叠(旧 closeLiveBlock 行为平移):live 思考块折叠为摘要行,登记内核
   *  openSeg seq 供闭合事件去重;非思考 live(或无 live)零事务 */
  private foldOpenThinking(): void {
    const live = this.state.live;
    if (live === undefined || live.kind !== 'thinking') return;
    const seq = this.kernel.openSeg();
    const secs = Math.max(1, Math.round((Date.now() - live.startedAt) / 1000));
    this.pushMsg('thinking', `Thought for ${secs}s`, { detail: live.text });
    if (seq >= 0) this.foldedThinkingSeq = seq;
  }

  /** v3 落档单点:内核段级事件 → journal 行(kernelEventRows 共享映射,daemon 同形);惰性建档
   *  对齐 daemon(P5 起 steer 行可先于自然语言提交到达——队列面板插入即落,无 run 也有档) */
  private persistKernelEvent(ev: import('../session/kernel').KernelEvent): void {
    const j = this.ensureJournal();
    try {
      if (j.currentId === undefined) this.persistSnapshotRow(); // 出生写（2026-10-31 spec §2）：steer 行可先于首条提交建档——同铸 header+ctx-snap（对等 serve）
      for (const row of kernelEventRows(ev)) j.log(row);
    } catch {
      // 尽力落档:写失败不影响运行面
    }
  }

  /** v3 档装载入核(resume/rewind 装载序,commands-session 消费):换新内核(旧档条目不串档)后 seed,
   *  seg 行 seq 原样沿用、后续 live 条目自 max+1 续接;不触发落档事件(装载零双写)。
   *  视图归档登记位随内核换新一并复位(旧内核的折叠/定格登记不跨档) */
  kernelSeedForRestore(entries: ReadonlyArray<KernelEntry>): void {
    this.kernel = new SessionKernel({ onKernelEvent: (ev) => this.applyKernelEvent(ev) });
    this.kernel.seed(entries);
    this.foldedThinkingSeq = -1;
    this.archivedToolSeqs = new Set();
    // 统计面装载同步(P9):seed 自 run meta 重建会话累计——resume 后状态栏不从零起(G14.18 口径)
    this.syncMetricsFromKernel(this.kernel.stats());
  }

  // ---- 等待队列面(P5 内核化,spec §12):态在内核,面板/键位/中断路径经此组读写——
  // 变更即发 steer 事件,落档(P3 既有 persistKernelEvent)随行;TUI 无广播面(单 UI 直读) ----

  /** 待投递快照(面板渲染/计数) */
  queueItems(): SteerItem[] {
    return this.kernel.steerPendingItems();
  }

  queueEnqueue(text: string, images?: string[]): void {
    this.kernel.steerEnqueue(text, images);
  }

  queueEditAt(seq: number, text: string): boolean {
    return this.kernel.steerEditAt(seq, text);
  }

  queueMove(from: number, to: number): boolean {
    return this.kernel.steerMove(from, to);
  }

  queueMoveToFront(seq: number): boolean {
    return this.kernel.steerMoveToFront(seq);
  }

  queueRemoveAt(seq: number): boolean {
    return this.kernel.steerRemoveAt(seq);
  }

  /** 取走全部(撤回取回/中断丢弃) */
  queueTakeAll(): SteerItem[] {
    return this.kernel.steerTakePending();
  }

  /** 队列装载(resume 序,commands-session 消费):末条 steer 行回种,不发事件零双写 */
  queueRestore(items: ReadonlyArray<SteerItem>): void {
    this.kernel.steerRestore(items);
  }

  /** 队列暂停(2026-10-19「中断不丢弃队列」裁决):暂停态收口补跑跳过——队列条目待发不自动跑;
   *  新提交空闲态直接发送、运行中照常入队。手动暂停与中断转暂停共用本单点 */
  queuePause(): void {
    this.state = { ...this.state, queuePaused: true };
    this.notify();
  }

  /** 队列恢复:解除暂停并立即按序自动发送待发条目(idle 即刻补跑;running 由轮收束的 drainQueue 接力) */
  queueResume(): void {
    this.state = { ...this.state, queuePaused: undefined };
    this.notify();
    void this.drainQueue();
  }
  /** 恢复携带的 UI 现场（--continue / /resume 重放产物；entry 经 takeRestoredUi 播种 retain，一次性取走）；
   *  公开 = commands-session 恢复三面注入点 */
  restoredUi?: { history: string[]; expandAll: boolean; latestFull: boolean };
  /** 子智能体半行缓冲（label → 未成行）：token/reasoning 增量拼接、遇换行成行入 transcript；
   *  公开 = child-panel 拆分件消费（Map 实例不重绑，仅方法变更） */
  readonly childBufs = new Map<string, string>();
  /** 子智能体委派提示词暂存（spawn tool-call 捕获 → 面板态创建时挂载 → 归档清理；规格 §4.2）；
   *  公开 = child-panel 拆分件消费 */
  readonly childPrompts = new Map<string, string>();
  /** spawn 调用关联栈（FIFO）：主链 spawn tool-call 压栈（行 seq + 关联基名）、tool-result 弹出归档（规格 §4.4 配对语义）；
   *  后台两段式结果先行 → wait 标记延迟归档（子智能体 done 触发），wait 条目不阻塞后续前台配对；
   *  公开 = child-panel 拆分件消费（/new 整栈清空在本体重置） */
  spawnCalls: { seq: number; base: string; wait?: boolean; delegatedAt: number }[] = [];
  /** 运行中挂起的调用行（CC 模式延迟入档）：tool-call 挂起不进历史区（底部活动行唯一承载运行态），
   *  tool-result 回程时调用行+结果行成对定格入档；收尾未回程者补档不蒸发。
   *  P8:挂起行出自内核 seg-open(tool) 视图臂（archiveToolOpen），定格在 seg-update 臂（archiveToolEntry） */
  private pendingCalls: { callId?: string; text: string; input?: unknown }[] = [];
  /** 已定格 tool 条登记(P8 视图归档面去重):result 先行条的 call 回填也发 seg-update——凭 seq 只定格一次 */
  private archivedToolSeqs = new Set<number>();
  /** 挂起的审批裁决（manual 模式 suspendAsker 挂起）；公开 = 拆分件 approval 消费（挂起/回填/中断拒绝单点） */
  pendingApproval?: { req: ApprovalRequest; resolve: (d: ApprovalDecision) => void };
  /** 空闲兜底节拍（规格 §3.5）：仅 idle 且后台队列非空时消费；unref 不阻塞进程退出 */
  private kickTimer?: ReturnType<typeof setInterval>;
  /** 挂起的计划确认卡（/plan 流程,spec §4.3 重造=计划书全文+步骤清单）；confirmPlan 裁决后清除——
   *  公开 = 拆分件 approval 中断路径消费 */
  pendingPlan?: { name: string; path?: string; doc: string; items: string[] };
  /** planFlow 裁决回填口（awaitApproval 接缝的宿主侧单点,confirmPlan 回填）；壳收尾清空防悬空 */
  planDecide?: (d: { approved: boolean; mode?: 'acceptEdits' | 'full-access'; feedback?: string }) => void; // 公开 = 拆分件 commands-plan 回填消费（D52;2026-11-03 批准卡三选 +mode）
  /** 计划模式武装位（2026-11-03 无感化,serve planArmed 同构）：裸 /plan 武装（幂等可重复,任何状态
   *  可用）/plan off 或批准落档解除;armed 自然语言提交=read-only 覆盖在座的普通会话 run,exit_plan
   *  弹卡阻塞等裁决。公开 = commands-plan/commands-session 与 App 输入提示消费 */
  planArmed = false;
  /** 当前 run 的任务目标（armed 提交时记录）：exit_plan 漏 name 时 derivePlanName 兜底派生源 */
  activeGoal = '';
  /** 计划卡反馈输入态（n 进入,confirmPlan 提交出清）：公开 = 组件层 use-approval-keys 键面让位 +
   *  submit 入口拦截为 confirmPlan(false, text)（spec §4.3 拒绝反馈环） */
  planFeedbackMode?: boolean;
  /** 最近一次压缩事件时的 ctx 水位（自动压缩留痕 before → after 用；/compact 路径不消费） */
  private compactWatermark = 0;
  /** compact 事件序号（1-based）：一次压缩 = applyCompaction + trimChainFront 恰两条，留痕按序配对消歧 */
  private compactEventSeq = 0;
  /** 任务轮首 miss 提示判定（规格 D 观测小件）：每任务轮首重置；提示一次后不再重复 */
  turnMissHinted = false; // 公开 = 拆分件 commands-plan 置位消费（D52；轮首 miss 判定单点语义不变）
  /** 裁决权注入（SessionOpts.asker）：挂起语义不变，回填后咨询并以其为最终裁决；公开 = 拆分件 approval 消费 */
  autoAsker?: (req: ApprovalRequest) => Promise<ApprovalDecision>;
  /** 会话内持久记忆开关（/memory on|off；undefined=随控制面）：写 setMemorySessionOverride 单点，仅本会话生效、不改盘，/new 清除；
   *  公开 = commands-memory 状态行读取 */
  memoryOverride?: boolean;
  /** 多源多模型切换器（/model 数据面）：不在场 = 未配置 providers，/model 给配置指引；
   *  公开 = commands-model/commands-session 消费（选择卡数据面与恢复重放复位） */
  readonly modelSwitcher?: ModelSwitcher;
  /** 当前任务中断源（Esc/Ctrl+C）：任务起点建、closeTask 清；interrupt() 置 aborted 贯通模型/loop/reactor——
   *  公开 = 拆分件 approval 中止消费（任务流起点建立仍在控制器） */
  taskAbort?: AbortController;

  // ---- bg-wake（批E，spec §3/§5/§6）：与 daemon（serve/session.ts）同构的宿主接线——
  // 登记接缝在 ctor（runtime wake.onFinished）、起轮复用 runTaskFlow 双态、续发挂 drainQueue 尾注 ----

  /** run 在途判定（busy 接缝；approval/interrupt 既有四态口径）：running 之外挂起审批/问询/计划卡
   *  都是 run 在途——与 daemon busy=run 锁（current!==undefined）同构；漏挂起态会在挂起窗并发起轮 */
  private runInFlight(): boolean {
    return (
      this.state.status === 'running' ||
      this.state.status === 'awaiting-approval' ||
      this.state.status === 'awaiting-plan' ||
      this.state.status === 'awaiting-question'
    );
  }

  /** 唤醒控制器（bg-wake spec §3；与 daemon 同构——busy=运行态、fire=runWakeFlow、receipted=live 账本） */
  private readonly wake = new WakeController({
    busy: () => this.runInFlight(),
    receipted: (id) => this.runtime.harness.tasks.isReceipted(id),
    fire: (tasks) => {
      if (this.runInFlight() || this.planArmed) return false;
      void this.runWakeFlow(tasks);
      return true;
    },
    onLimit: () => this.pushMsg('system', t('auto-wake limit reached (no user message in between)', '连续唤醒已达上限（期间无用户消息）')),
  });
  /** 唤醒轮标（Spinner 前缀，spec §6.5）：runWakeFlow 置位、closeTask 清空 */
  private wakeLabel?: string;
  /** 最近一次 runTask 终态（唤醒续发判停读数）：runTaskFlow 内 runTask 返回处记录、runWakeFlow 起点清零；
   *  interrupted 保留 pending（§10-1）的判停在 WakeController.onTurnEnded（drainQueue 尾注消费） */
  private lastStopReason?: string;

  /** 任务统计基线（规格 §3.2）：任务流起点建（与 turnTokens 归零同点）、closeTask done 路径算差值产出统计行 */
  private taskStats?: { startedAt: number; startSteps: number; startTokens: number; startChildTokens: number };
  /** 中断抑制位：pushInterruptedNotice 单点置位——中断路径不产出收尾统计行；公开 = 拆分件 approval 置位消费 */
  taskStatsSuppressed = false;

  /** 任务统计基线建立单点：任务流起点调用。P9:基线取会话累计 main-only 口径
   *  （sessionTotalTokens 为主链+子智能体合并值,减去 child 即主链;turnTokens 现为 run 窗——
   *  /plan 多步骤跨 run,任务统计必须锚会话累计差值） */
  beginTaskStats(): void { // 公开 = 拆分件 commands-plan 消费（D52）
    const m = this.state.metrics;
    this.taskStats = { startedAt: Date.now(), startSteps: m.sessionSteps, startTokens: m.sessionTotalTokens - m.sessionChildTokens, startChildTokens: m.sessionChildTokens };
    this.taskStatsSuppressed = false;
    // 任务流收口锚点（D65 TUI 同族根修，2026-11-07）：任务起点建、closeTask/error 出口落定——
    // /plan 挂卡重提等旧 run 收口由句柄承担（有界 2s），替代固定 30ms 睡眠窗的补丁式等待
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((r) => { resolve = r; });
    this.flowSettle = { promise, resolve };
  }

  private flowSettle?: { promise: Promise<void>; resolve: () => void };

  /** 在跑任务流有界收口等待（teardown settle 同款 race 形）：done 先落定即清残留 timer；拒绝随
   *  runTaskFlow catch 倒 error 态已可见化——等待语义是「等其落定」不随其失败 */
  private async settleFlow(boundedMs = 2_000): Promise<void> {
    const f = this.flowSettle;
    if (f === undefined) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([f.promise, new Promise<void>((r) => { timer = setTimeout(r, boundedMs); })]);
    clearTimeout(timer);
  }

  /** AskQuestion 挂起态：问询管线挂起点与裁决回填口（AskQuestion 线 D5）；公开 = 拆分件 approval 消费 */
  pendingQuestion?: { req: AskUserRequest; resolve: (a: AskUserAnswer) => void };

  constructor(opts: SessionOpts) {
    this.root = opts.root;
    this.modelSwitcher = opts.models;
    this.mdColumns = opts.mdColumns; // J6 双源收敛：流式 md 宽度源注入（缺省回退 process.stdout.columns，既有口径）
    // 主模型装配单点：切换器在场即以其为主模型（/model 换内芯即时贯通 reactor/子智能体/压缩）；
    // 否则回落单模型适配器（无 providers 配置的既有形态）
    const mainModel = opts.models ?? opts.model;
    this.runtime = opts.runtime ?? createKernelRuntime({
      root: opts.root,
      ...(mainModel ? { model: mainModel } : {}),
      ...(opts.mode ? { mode: opts.mode } : {}),
      ...(opts.tier ? { tier: opts.tier } : {}),
      ...(opts.addDirs ? { addDirs: opts.addDirs } : {}),
      onEvent: (e) => this.onEvent(e),
      onAskUser: opts.onAskUser ?? ((req) => this.askUser(req)),
      onTodos: (items) => this.setTodos(items),
      // bg-wake 接缝（spec §3.1，daemon assemble 同构）：终态分流汇（done/failed 登记进 WakeController,
      // 过滤归控制器）；hint=true 装配分派回执唤醒提示（批C 宿主闸①）
      wake: { onFinished: (t) => this.wake.onTaskFinished(t), hint: true },
      plan: {
        awaitDecision: (name, doc) => planAwaitDecisionOn(this, name, doc),
      },
    });
    // 进程级呈现表兜底接线（D80② 自 session/runtime 拔边归此）：显式注入消费面为主
    // （toolCallLine/applyTaskState 第三四参传 this.runtime.toolDisplay），单例只兜未显式传参的残留面
    setToolDisplayMeta(this.runtime.toolDisplay);
    this.autoAsker = opts.asker;
    // 终端化审批闭包迁拆分件 approval（挂起语义不变：guard ask → 挂起 → 裁决回填 → 继续）
    // 注入不限档(2026-11-01 同 GUI 侧裁定:插件 act 类强制问线任何档位都要弹审批;full-access
    // 常规 ask 在 guard 层自动放行不经 asker,注入零档位副作用)
    this.runtime.harness.security.setAsker(suspendAskerFor(this));
    // 浏览器插件会话身份(2026-11-03 浏览器状态按会话隔离):键=journalId(未建档即建档),命令行无头浏览器
    // 的 Cookie/本地存储随会话跨重启保留(恢复会话即续用同一登录态)
    this.runtime.harness.browserSession = () => {
      const j = this.ensureJournal();
      if (j.currentId === undefined) this.persistSnapshotRow();
      return { key: j.currentId ?? `tui-${process.pid}`, seat: '' };
    };
    this.state = { ...this.state, metrics: { ...this.state.metrics, runs: this.runtime.harness.ledger.summary().runs } };
    if (opts.tier) this.state = { ...this.state, tier: opts.tier };
    if (opts.effort) this.state = { ...this.state, effort: opts.effort };
    // 装配期已选模型（providers 配置且主模型未显式配置时缺省取首个）：状态栏段同步初值
    if (opts.models && opts.models.currentId() !== undefined) this.state = { ...this.state, modelId: opts.models.currentId(), modelLabel: opts.models.label, ...(opts.models.contextWindow !== undefined ? { modelWindow: opts.models.contextWindow } : {}) };
    // 空闲兜底节拍（规格 §3.5）：仅 idle 且后台队列非空时消费（无待办零调用零配额）；
    // 主触发是 closeTask 的 kick，本定时器只是兜底；unref 保证不阻塞进程退出
    this.kickTimer = setInterval(() => {
      const p = this.runtime.harness.pipeline;
      if (shouldPumpOnIdleBeat(this.state.status, this.pendingApproval !== undefined, p.pending(), this.pendingQuestion !== undefined)) void p.drain();
    }, resolveMemoryConfig().memoryIdleKickMs);
    this.kickTimer.unref?.();
    // 会话日志订阅（规格 §5 单一事实源）：链/压缩变更 → 事件缓冲；任务必经 submit 建档，此后事件动态路由到当前 journal 实例。
    // 未建档时事件丢弃（订阅常驻、可选链路由）；restoreSession 直注入不触发订阅（重放零击穿）。
    this.runtime.harness.context.onContextChange((c) => {
      if (c.kind === 'append') this.journal?.log({ t: 'chain', steps: c.steps });
      else if (c.kind === 'snap') this.persistSnapshotRow(); // 快照翻新（reloadContext：/init·/new·压缩）：新行落档,末行为准（2026-10-31 spec §2）
      else if (c.kind === 'compact') {
        this.journal?.log({ t: 'compact', chainFrom: c.chainFrom, compacted: c.compacted });
        // 自动压缩消息流留痕（CC auto-compact 口径）：一次压缩 = applyCompaction + trimChainFront 两条 compact 事件，
        // 以事件序号配对（重放按序覆盖同款语义）——成对第一/第二条都不上屏，第三条起（新一轮压缩首个事件）上屏；
        // 消歧靠任务态：/compact 自带回执（handleSlash 分支），此处仅任务运行中（自动路径）补水位留痕
        this.compactEventSeq++;
        const isPairSecond = this.compactEventSeq % 2 === 0; // 一次压缩 = 恰两条事件；第二条=折链收口
        if (isPairSecond && this.state.status === 'running') {
          const before = this.compactWatermark;
          const after = this.state.metrics.ctxUsed;
          this.pushMsg('system', t(`Context compacted (ctx ${before} → ${after} tokens)`, `上下文已压缩（水位 ${before} → ${after} tokens）`));
          this.compactWatermark = after;
        }
      }
    });
    if (opts.resumePicker) void resumeFlow(this);
    if (opts.continueLast) this.resumeLatest();
  }

  getState(): TuiState {
    return this.state;
  }

  /** 会话链账本（测试与高级用法读取；常规写入经 runTaskFlow / runInternalTask） */
  get context(): ContextManager {
    return this.runtime.harness.context;
  }

  /** 订阅状态变更（渲染层入口）；返回退订函数 */
  onState(cb: (s: TuiState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** live 块读写单点（公开 = md-stream LiveCoordHost 接缝：流式协调函数经此读写 state.live，公开面新增不改语义） */
  get liveBlock(): LiveBlock | undefined {
    return this.state.live;
  }
  set liveBlock(live: LiveBlock | undefined) {
    this.state = { ...this.state, live };
  }

  /** 提交输入：斜杠命令即时处理；自然语言任务运行中提交静默入 FIFO 队列(P5 持久化,Ctrl+Q 底层取数)。
   *  images=随行图片附件（dataURL，≤8 张；2026-10-26 图片功能，Ctrl+V 贴图入口）：斜杠命令不承载图片
   *  （命令面无多模态），其余路径原样贯穿 排队/转录/链行/wire */
  async submit(input: string, images?: string[]): Promise<void> {
    const text = input.trim();
    const imgs = images !== undefined && images.length > 0 ? images : undefined;
    if (!text && imgs === undefined) return;
    // 计划卡反馈输入态（spec §4.3 重新计划环）：composer 复用输入即反馈文本,Enter 提交=带反馈重新计划。
    // 空文本在组件层（use-line-edit）就不成提交——空提交路径天然不可达;Esc 无反馈走 approval 中断拦截=放弃本轮
    if (this.planFeedbackMode) {
      this.planFeedbackMode = undefined;
      // 计划反馈为纯文本通道（拒绝理由进修订环提示词）：随行图片可见化忽略（D30 吞错收口同口径——
      // 静默丢数据即债）；纯图无文本不成提交（旧不变式「空文本组件层不成提交」被图片通道打破，此处守卫）
      if (imgs !== undefined) this.pushMsg('system', t('Plan feedback is text-only — attached images were ignored', '计划反馈仅文本，随行图片已忽略'));
      if (text !== '') await this.confirmPlan(false, text);
      return;
    }
    // 会话日志（规格 D4/D6）：user 事件=输入历史还原源，先于分流入志；v3 建档(P11-T2 零兼容)。
    // 纯图无文本不入历史（空历史项无意义）；图片持久化由内核 seg 行单点承载（本行非转录面）
    if (text !== '') {
      const j = this.ensureJournal();
      if (j.currentId === undefined) this.persistSnapshotRow(); // 出生写（2026-10-31 spec §2）：新档首事件前即铸 header+ctx-snap（对等 serve,惰性零文件不变式已废）
      j.log({ t: 'user', text });
    }
    if (text.startsWith('/')) {
      // 用户输入回显上屏（斜杠命令）：消息流完整呈现对话轮次（/plan <目标> 此前整行蒸发）；内部 goal 提示词仍不上屏
      this.pushMsg('user', text);
      await this.handleSlash(text);
      return;
    }
    // 计划模式（2026-11-03 无感化,ask_question 同构）：armed 期间自然语言提交=**普通会话作用域 run**
    // （read-only 覆盖在座+计划提示 note 注入,链前置）——模型调研后 exit_plan 弹卡阻塞等裁决（run
    // 不收口,界面保持运行中）,裁决落档后同 run 无感继续。
    // armed 分支自包含（回显+入队/起跑），置于 running 检查之前——armed+running 的目标入 steer 队列。
    if (this.planArmed) {
      this.pushMsg('user', text, imgs !== undefined ? { images: imgs } : undefined);
      if (this.state.status === 'running') {
        // 调研轮在途:目标入队——收口 drainQueue 经 armed 拦截起新规划 run
        this.kernel.steerEnqueue(text, imgs);
        return;
      }
      this.wake.markUserActivity(); // 用户路径：连续唤醒计数归零（bg-wake，daemon submit wake 缺省分支同构）
      this.kernel.submit(text, imgs);
      this.md.clear();
      this.runtime.harness.security.enterModeOverride('read-only');
      this.runtime.harness.context.appendChain([{ action: 'note', observation: PLAN_MODE_NOTE }]);
      pushUnknownRefHint(this, text); // agents-teams P1 Task 5：派发前只读提示（原文照发，见 commands-teams）
      void this.runTaskFlow(text, undefined, imgs); // fire-and-forget:submit 半径到卡
      return;
    }
    if (this.state.status === 'running' || this.state.status === 'awaiting-approval' || this.state.status === 'awaiting-question') {
      // 运行中穿插（对标 CC queued messages，与 GUI 对齐）：**排队态零上屏**——队列权威在内核持久
      // 队列(P5),Ctrl+Q 面板底层取数呈现;真正发送(drainQueue 收口补跑)才以 user 行入对话+内核转录
      // (2026-10-19 用户裁决「队列只有真正发送的才显示到对话中」——排队即回显双行即刷屏病根)
      this.kernel.steerEnqueue(text, imgs);
      return;
    }
    this.pushMsg('user', text, imgs !== undefined ? { images: imgs } : undefined);
    // 内核转录(P3):自然语言轮=对话 user 条(新轮与 steer 补跑两支同源;slash 命令回显不入转录面)
    this.wake.markUserActivity(); // 用户路径：连续唤醒计数归零（bg-wake，daemon submit wake 缺省分支同构）
    this.kernel.submit(text, imgs);
    this.md.clear();
    pushUnknownRefHint(this, text); // agents-teams P1 Task 5：派发前只读提示（原文照发，见 commands-teams）
    await this.runTaskFlow(text, undefined, imgs);
    await this.drainQueue();
  }

  /** 回填当前挂起审批（薄委托拆分件 approval）；无挂起时静默忽略 */
  async resolveApproval(d: ApprovalDecision): Promise<void> {
    await resolveApprovalOn(this, d);
  }

  /** AskQuestion 挂起管线（薄委托拆分件 approval；形态对标 suspendAsker——挂起前态记录、选择器接管、回填恢复） */
  askUser(req: AskUserRequest): Promise<AskUserAnswer> {
    return askUserOn(this, req);
  }

  /** 渲染层/测试裁决回填口（薄委托拆分件 approval）：无挂起时静默忽略（幂等） */
  resolveAskAnswer(a: AskUserAnswer): void {
    resolveAskAnswerOn(this, a);
  }

  /** 输入框回填接缝（spec 2026-11-04 §4.2，镜像 askUser 薄委托形态）：App 挂载期注册；单槽覆盖——/skill 卡与后续 palette 共用 */
  private prefillSink?: (text: string) => void;
  /** 输入框回填注册（App 挂载期注册；单槽覆盖——/skill 卡与后续 palette 共用） */
  onPrefillInput(cb: (text: string) => void): void {
    this.prefillSink = cb;
  }
  /** 回填输入框（不提交；用户补意图后自行发送） */
  prefillInput(text: string): void {
    this.prefillSink?.(text);
  }

  /** 第一次 Ctrl+C（运行中）：挂起暂停确认卡（薄委托拆分件 approval）——status 保持 running、abort 不触发；
   *  已挂卡或非运行态返回 false（App 层据此回落既有分流） */
  requestPause(): boolean {
    return requestPauseOn(this);
  }

  /** 撤回暂停确认卡（Esc/n/继续项；薄委托拆分件 approval）：回运行现场，任务零影响 */
  cancelPause(): void {
    cancelPauseOn(this);
  }

  /** 子智能体全屏视图挂卡（UI 面；薄委托拆分件 approval）：无 running 门槛——后台子智能体跨回合存续，
   *  与 requestPause 同一张卡两种入口（App 分发层按按键所在视图分流） */
  hangPauseCard(): void {
    hangPauseCardOn(this);
  }

  /** 停单个子智能体（UI 面；薄委托拆分件 child-panel，保持公开 API 不变——单停不连带中断主链，细节见拆分件） */
  stopChild(label: string): boolean {
    return stopChildPanel(this, label);
  }

  /** 用户中断（Esc/Ctrl+C，对标 Claude Code；薄委托拆分件 approval）：中止在途模型调用与后续步、
   *  待审批按拒绝、待确认计划放弃、排队任务一并丢弃。运行外状态 no-op（App 层据此分流退出/清输入）；
   *  返回是否实际发生中断 */
  interrupt(): boolean {
    return interruptNow(this);
  }

  /** 中断回执单点（迁拆分件 approval）：interrupted 终态由各任务流调用；warn 级（用户主动操作，非故障） */

  /** 等待会话回到 idle（队列清空且无挂起审批） */
  async waitIdle(timeoutMs = 10000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.state.status !== 'idle' || this.pendingApproval) {
      if (Date.now() > deadline) throw new Error(t('waitIdle timeout', 'waitIdle 超时'));
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  /** 计划确认卡裁决（spec §4.2-4.4;2026-11-03 批准卡三选 +mode）：薄委托 commands-plan.confirmPlanOn
   *  （D52 拆分；链序=计划书行先于执行指令行、裁决回填竞序两红线注记随拆分件,组件与测试调用面零变化;
   *  mode 缺省=plan-flow acceptEdits 兜底,full-access 须显式传） */
  async confirmPlan(yes: boolean, feedback?: string, mode?: 'acceptEdits' | 'full-access'): Promise<void> {
    return confirmPlanOn(this, yes, feedback, mode);
  }


  /** 任务收束：回 idle 并停表（turnStartedAt=0，idle 态不再显示耗时）。本轮 tokens/缓存命中保留为上一轮统计（下次提交进 running 时重置）；error 态保留现场便于回看出错时刻 */
  // ===== 会话持久化（规格 docs/superpowers/specs/2026-09-17-session-persistence-resume-design.md）=====

  /** 会话日志单点获取：首个持久化事件建档；未建档直接返回实例（start 前事件丢弃=空会话零文件）；
   *  公开 = commands-session 恢复三面续挂目标档消费 */
  ensureJournal(): SessionJournal {
    if (!this.journal) this.journal = new SessionJournal(resolveDataDir(this.root));
    return this.journal;
  }

  /** 快照落档单点（2026-10-31 spec；与 serve SessionRuntime.persistSnapshotRow 同构对等）：出生写与翻新写共用——
   *  journal 未建档则先建档（v3 header 即铸）再落 ctx-snap 行;无 journal（理论不可达,守卫）no-op */
  persistSnapshotRow(): void {
    if (this.journal === undefined) return;
    if (this.journal.currentId === undefined) {
      this.journal.start(3);
      this.syncSessionStores();
    }
    this.journal.log({ t: 'ctx-snap', ...this.runtime.harness.context.snapshotExport() } as unknown as Parameters<SessionJournal['log']>[0]);
  }

  /** 会话维落盘收养：任务账本 + 团队/板/inbox（与 serve SessionRuntime 同口径）。
   *  resume/attach 后公开调用，使板投影对齐该会话根。 */
  bindSessionStores(): void {
    this.syncSessionStores();
  }

  private syncSessionStores(): void {
    const journalId = this.journal?.currentId;
    if (journalId === undefined) return;
    const dataDir = resolveDataDir(this.root);
    this.runtime.harness.tasks.adoptLedger(path.join(dataDir, 'tasks', `ledger-${journalId}.jsonl`));
    this.runtime.harness.adoptSessionTeams(journalId);
  }

  /** 快照型事件接线（规格 2026-09-22 D5）：变更点即时 log 的单点构造器，防四处拼装漂移；
   *  公开 = commands-model 三命令切换回执消费 */
  logModel(): void {
    this.journal?.log({ t: 'model', ...(this.state.tier ? { tier: this.state.tier } : {}), ...(this.state.effort ? { effort: this.state.effort } : {}), ...(this.state.modelId !== undefined ? { modelId: this.state.modelId } : {}) });
  }

  /** 会话级旁车 meta 写入（G14.17，closeTask 收尾单点）：任务轮数/本轮 tokens/缓存/prompt/
   *  子智能体与任务步数/秒数逐 run 累加、ctxUsed 快照末值——列表与 /resume 回溯面零重放直读。
   *  未建档静默跳过（空会话零落盘不变式）；累计加法在调用面读旧值自算（单 run 串行无并发写面） */
  private writeSidecarMeta(closingStats: { startedAt: number; startSteps: number } | undefined): void {
    const id = this.journal?.currentId;
    if (id === undefined) return;
    const m = this.state.metrics;
    const prev = readSessionMeta(resolveDataDir(this.root), id);
    const model = this.runtime.harness.model;
    const seconds = closingStats !== undefined ? Math.max(1, Math.round((Date.now() - closingStats.startedAt) / 1000)) : undefined;
    // G14.20 steps 会话累计口径:m.sessionSteps 即全会话 step 计数,覆盖写非累加
    const steps = m.sessionSteps > 0 ? m.sessionSteps : undefined;
    writeSessionMeta(resolveDataDir(this.root), id, {
      updatedAt: Date.now(),
      runs: (prev.runs ?? 0) + 1, // 任务轮口径(closeTask 每轮 +1;台账 summary().runs 含内部子 run 不作会话轮数)
      ...(steps !== undefined ? { steps: steps } : {}), // 会话累计口径覆盖写(G14.20)
      tokens: (prev.tokens ?? 0) + m.turnTokens,
      ...(seconds !== undefined ? { seconds: (prev.seconds ?? 0) + seconds } : {}),
      cacheTokens: (prev.cacheTokens ?? 0) + m.turnCacheTokens,
      promptTokens: (prev.promptTokens ?? 0) + m.turnPromptTokens,
      childTokens: (prev.childTokens ?? 0) + m.turnChildTokens,
      ...(m.ctxUsed > 0 ? { ctxUsed: m.ctxUsed } : {}),
      ctxWindow: resolveRunWindow(model),
      ...(this.state.modelId !== undefined ? { model: this.state.modelId } : model.label !== undefined ? { model: model.label } : { model: model.provider }),
      ...(this.state.effort !== undefined ? { effort: this.state.effort } : {}),
    });
  }

  /** todo 清单唯一写点（规格 D6）：state 更新 + journal 即时落盘 + notify；模型工具/plan 引擎两条运行期路径共用。journal 重放为恢复路径，直接赋值不走此点（防重放自我回写） */
  setTodos(items: TodoItem[]): void { // 公开 = 拆分件 commands-plan 消费（D52；唯一写点语义注记随码）
    this.state = { ...this.state, todos: items };
    this.logTodos();
    this.notify();
  }

  private logTodos(): void {
    this.journal?.log({ t: 'todos', items: this.state.todos });
  }

  /** 任务收口（规格 2026-09-22 D2/D8）：仅补拍本轮 write 影子快照清单（snapshots 事件）；其余事件已随产生落盘 */
  private sealJournal(): void {
    this.journal?.seal(this.runtime.harness.writeSnapshot.drain());
  }

  /** 视图两态变更记录（App 切换 Tab/Ctrl+O 调用；缓冲随收口落盘） */
  recordView(expandAll: boolean, latestFull: boolean): void {
    this.journal?.log({ t: 'view', expandAll, latestFull });
  }

  /** 恢复 UI 现场取用（entry 播种 retain 用；一次性） */
  takeRestoredUi(): { history: string[]; expandAll: boolean; latestFull: boolean } | undefined {
    const ui = this.restoredUi;
    this.restoredUi = undefined;
    return ui;
  }

  /** 输入框回填（/rewind //fork，规格 §7）：一次性取走，App 层 effect 消费；无回填时 no-op */
  takeBackfill(): string | undefined {
    const b = this.state.backfill;
    if (b !== undefined) {
      this.state = { ...this.state, backfill: undefined };
      this.notify();
    }
    return b;
  }

  /** --continue（规格 D1/D3）：续接最近会话（薄委托拆分件 commands-session；保持控制器公开 API 不变） */
  resumeLatest(): void {
    resumeLatestFrom(this);
  }

  /** 退出清理（规格 §3.5）：清空闲兜底节拍定时器——防长驻进程重挂/多实例测试下定时器累积（评审 Important-1）；幂等 */
  dispose(): void {
    if (this.kickTimer !== undefined) clearInterval(this.kickTimer);
    this.kickTimer = undefined;
    // MCP 连接收口：关闭 stdio 子进程防悬挂（fire-and-forget，退出路径零阻塞）
    void this.runtime.harness.mcpClose();
  }

  /** 未回程调用补入档单点（CC 模式延迟入档的兜底）：任务收尾/中断时挂起调用降级定格——
   *  调用行单独入档退出 pending（无结果行），产出不蒸发；正常回程路径不经此点。
   *  P8:挂起面从内核推导（pendingTools——「在池即未回程」，种子条目天然不含）；登记 seq 防
   *  迟到 seg-update 二次定格 */
  private flushPendingCalls(): void {
    const pend = this.kernel.pendingTools().filter((e) => !this.archivedToolSeqs.has(e.seq));
    if (pend.length === 0) return;
    const flushed: ChatItem[] = pend.map((e) => ({
      role: 'tool', text: toolCallLine(e.name ?? '…', e.input, this.runtime.toolDisplay), ts: Date.now(), seq: ++this.msgSeq,
      kind: 'call', pending: false, callId: e.callId,
    }));
    for (const e of pend) this.archivedToolSeqs.add(e.seq);
    this.pendingCalls = [];
    this.appendMessages(flushed);
  }

  closeTask(): void { // 公开 = 拆分件 commands-plan 消费（D52）
    if (this.state.status !== 'running' && this.state.status !== 'awaiting-plan') return;
    this.flowSettle?.resolve();
    this.flushPendingCalls();
    this.taskAbort = undefined;
    // 任务收尾统计行（规格 2026-09-26-stats-enhancement §3.2）：done 正常完成路径产出（基线差值，含子智能体合并口径）；中断经抑制位跳过；error 态不走 closeTask
    const closingStats = this.taskStats;
    if (this.taskStats && !this.taskStatsSuppressed) {
      const ts = this.taskStats;
      const m = this.state.metrics;
      const mainTokens = Math.max(0, m.sessionTotalTokens - m.sessionChildTokens - ts.startTokens);
      const childTokens = Math.max(0, m.sessionChildTokens - ts.startChildTokens);
      this.pushMsg('system', formatTaskStatsLine(Math.round((Date.now() - ts.startedAt) / 1000), m.sessionSteps - ts.startSteps, mainTokens + childTokens, childTokens));
    }
    this.taskStats = undefined;
    this.wakeLabel = undefined; // 唤醒轮标随收口清（bg-wake §6.5）：前缀只属唤醒轮 running 窗，后续轮不残留
    this.writeSidecarMeta(closingStats);
    this.state = {
      ...this.state,
      status: 'idle',
      metrics: { ...this.state.metrics, turnStartedAt: 0 },
      // 暂停确认卡随状态出口清除（2026-10-02 状态卫生）：挂卡期任务自然收尾不清即残留——空闲态
      // Ctrl+C 被 App「第二次确认」分支吞掉成死键（interrupt() 非 active 不清卡即 return）
      pauseConfirm: undefined,
      // 唤醒轮标投影随收口清（bg-wake §6.5，字段清空同点）
      wakePrefix: undefined,
      // 生命周期清理（规格 §4.4）：已归档者本已离场；运行中子智能体（后台两段式）跨回合保留，done 归档收口
      children: this.state.children.filter((c) => !c.done),
    };
    this.childBufs.clear();
    // 待归档锚点全保留（archiveChild 统一回队：栈中条目要么已配对消费、要么等 done 收口，无第三态）
    this.sealJournal(); // 快照清单补拍（事件级：其余事件已随产生落盘，规格 2026-09-22 D2/D8）
    this.runtime.harness.pipeline.kick(); // 回 idle 即踢一次后台消化（规格 §3.5）：队列非空才消费、无待办零调用
    this.notify();
  }

  /** 内部 verbose 任务（/init）：fork 隔离执行——提示词不进会话链（§11 边界登记），终态零主链回写。
   *  第三参 signal：planFlow 接缝显式传递（与 this.taskAbort 同源,签名对齐 PlanFlowSeams.runPlanningTask）;
   *  缺省回落 taskAbort——既有调用方零改动 */
  async runInternalTask(prompt: string, label: string, signal?: AbortSignal, images?: string[]): Promise<RunOutcome> { // 公开 = 拆分件 commands-plan 消费（D52）
    const ctx = this.runtime.harness.context;
    const base = ctx.chainView();
    const abort = signal ?? this.taskAbort?.signal;
    const hasImages = images !== undefined && images.length > 0;
    return this.runtime.runTask(label, {
      scope: 'fork',
      seedHistory: [...base, { step: (base.length > 0 ? base[base.length - 1].step : 0) + 1, action: 'task', observation: prompt, ...(hasImages ? { images } : {}) }],
      ...(this.state.tier ? { tier: this.state.tier } : {}),
      ...(this.state.effort ? { effort: this.state.effort } : {}),
      ...(abort ? { signal: abort } : {}),
    });
  }

  /** 未完成终止提示上屏（D10 收敛）：describeIncomplete 非空即以 system 消息推送；done/model-error 为空串天然跳过 */
  reportIncomplete(r: RunOutcome, level?: 'warn'): void { // 公开 = 拆分件 commands-plan 消费（D52）
    const note = describeIncomplete(r.stopReason);
    if (note.length > 0) this.pushMsg('system', note, level ? { level } : undefined);
  }

  private async runTaskFlow(goal: string, opts?: { forkInstruction?: string; wakeTasks?: WakeTaskInput[] }, images?: string[]): Promise<void> {
    this.state = {
      ...this.state,
      status: 'running',
      live: undefined,
    };
    this.beginTaskStats();
    this.turnMissHinted = false; // 新任务轮：轮首 miss 判定重置（观测小件）
    this.taskAbort = new AbortController();
    this.notify();
    // MCP 降级警告上屏（warn 级系统消息）：服务器失败只损失该服务器工具，任务不阻断
    for (const w of this.runtime.harness.mcpWarnings()) {
      this.pushMsg('system', t(`MCP warning: ${w}`, `MCP 警告：${w}`), { level: 'warn' });
    }
    try {
      const ctx = this.runtime.harness.context;
      if (opts?.forkInstruction) {
        // 内部 verbose 任务（/init 等）：fork 隔离——提示词经 fork 尾追承载、不进会话链（防污染对话流）
        const base = ctx.chainView();
        const r = await this.runtime.runTask(goal, {
          scope: 'fork',
          seedHistory: [...base, { step: (base.length > 0 ? base[base.length - 1].step : 0) + 1, action: 'task', observation: opts.forkInstruction }],
          ...(this.state.tier ? { tier: this.state.tier } : {}),
          ...(this.state.effort ? { effort: this.state.effort } : {}),
          ...(this.taskAbort ? { signal: this.taskAbort.signal } : {}),
        });
        if (r.stopReason === 'interrupted') pushInterruptedNotice(this);
        this.reportIncomplete(r, 'warn');
        this.closeTask();
        return;
      }
      // 主链任务（§11 只增不改）：当前指令行尾追进链，reactor 会话作用域收束自动回写全量步骤与结论/补丁行；
      // 用户随行图片随指令行同载（2026-10-26 图片功能——buildMessages 透出 image_url 内容块）
      const imgs = images !== undefined && images.length > 0 ? images : undefined;
      if (opts?.wakeTasks !== undefined) {
        // 唤醒轮（bg-wake spec §5.3）：notice 条 + 链尾 note，无 user 行、无指令行（live 与恢复同构）——
        // 与 daemon submit 双态同构（wake-host 单点）；Spinner 轮标（§6.5）随轮置位（通知文不渲染=isQuietNotice 净化）
        const refs = toWakeRefs(opts.wakeTasks, (ledgerId) => this.boardTaskTitle(ledgerId));
        const md = buildWakeNotice(refs, this.runtime.harness.tasks);
        this.kernel.pump({ type: 'notice', text: md, payload: { wake: refs }, ts: Date.now() });
        this.wakeLabel = this.wakePrefixOf(refs);
        this.state = { ...this.state, wakePrefix: this.wakeLabel };
        this.notify();
        this.runtime.harness.context.appendChain([{ action: 'note', observation: md }]);
      } else {
        ctx.appendInstructionLine(`Current instruction: ${goal}`, imgs);
      }
      const r = await this.runtime.runTask(goal, {
        ...(this.state.tier ? { tier: this.state.tier } : {}),
        ...(this.state.effort ? { effort: this.state.effort } : {}),
        ...(this.taskAbort ? { signal: this.taskAbort.signal } : {}),
      });
      this.lastStopReason = r.stopReason; // 唤醒续发判停读数（drainQueue 尾注消费，daemon finally 同构）
      if (r.stopReason === 'interrupted') pushInterruptedNotice(this);
      this.reportIncomplete(r, 'warn');
      this.closeTask();
    } catch (e) {
      this.pushMsg('system', t(`Error: ${e instanceof Error ? e.message : String(e)}`, `发生错误：${e instanceof Error ? e.message : String(e)}`), { level: 'error' });
      this.flowSettle?.resolve();
      this.state = { ...this.state, status: 'error', pauseConfirm: undefined }; // 同 closeTask 状态出口清卡
      this.notify();
      return; // error 态保留计时现场（sticky），下次提交进 running 时重置
    }
  }

  /** 唤醒轮入口（fire 接缝，bg-wake spec §5.3）：状态机 running 面复用 runTaskFlow 双态 wake 分支，
   *  收束后 drainQueue 接力（steer 优先、下一批唤醒次之——连续上限在控制器）。daemon submitWake 同构 */
  private async runWakeFlow(tasks: WakeTaskInput[]): Promise<void> {
    this.lastStopReason = undefined;
    await this.runTaskFlow(WAKE_GOAL, { wakeTasks: tasks });
    this.wakeLabel = undefined;
    // 轮标投影兜底清（closeTask 清空不在场=error 粘滞出口）——防下次用户轮 Spinner 残留唤醒前缀
    this.state = { ...this.state, wakePrefix: undefined };
    this.notify();
    await this.drainQueue(); // 唤醒轮收束：排队消息/下一批唤醒接力（连续上限在控制器）
  }

  /** 唤醒轮 Spinner 前缀文案（spec §6.5）：有名任务名入前缀（WakeRef.name=purpose/title/板名）；
   *  全无名=通用形态单串（t(en,zh) 既有口径） */
  private wakePrefixOf(refs: readonly WakeRef[]): string {
    const name = refs.find((r) => r.name !== undefined)?.name;
    return name !== undefined
      ? t(`Woken by background task ${name}`, `后台任务 ${name} 唤醒`)
      : t('Woken by background task', '后台任务唤醒');
  }

  /** 板任务名解析（TUI 板投影）：wake-host 单点委托，板投影来源（this.state.board.tasks）为宿主差异面 */
  private boardTaskTitle(ledgerId: string): string | undefined {
    return boardTaskTitleOf(ledgerId, this.state.board.tasks);
  }

  /** /goal 完整修正环（规格 2026-09-15-tui-goal D2/D3 + 2026-09-16-goal-template D2/D5）：模板为内部装配机制，用户面零暴露；
   *  任务行入链带 /goal 标注 → runLoop（缺省标准环）→ 终态回执（status/iterations/criteria/tokens）→ closeTask。
   *  异常路径同 runTaskFlow 切 error 粘滞（保留现场）；已入链任务行不回滚（append-only，失败以链上轨迹为准） */
  private async runGoalFlow(goal: string): Promise<void> {
    this.state = {
      ...this.state,
      status: 'running',
      live: undefined,
    };
    this.beginTaskStats();
    this.turnMissHinted = false; // 新任务轮：轮首 miss 判定重置（观测小件）
    this.taskAbort = new AbortController();
    this.notify();
    try {
      this.runtime.harness.context.appendInstructionLine(`Current instruction: ${goal} (/goal)`);
      this.pushMsg('system', t(`✻ /goal: ${goal}`, `✻ /goal：${goal}`));
      const r = await this.runtime.runLoop(goal, {
        ...(this.state.tier ? { tier: this.state.tier } : {}),
        ...(this.state.effort ? { effort: this.state.effort } : {}),
        ...(this.taskAbort ? { signal: this.taskAbort.signal } : {}),
      });
      // interrupted 的用户回执由下方 incomplete 分支承载（引擎 error 已含中断文案），不重复发
      const lines = (r.criteria ?? []).map((c) => `  ${c.passed ? '✓' : '✗'} ${c.id} ${c.desc}`);
      if (r.status === 'done') {
        this.pushMsg('system', [
          t(
            `✻ /goal done: ${r.iterations} iteration(s) · ${r.tokensUsed} tokens`,
            `✻ /goal 完成：${r.iterations} 轮 · ${r.tokensUsed} tokens`,
          ),
          ...lines,
        ].join('\n'));
      } else {
        this.pushMsg('system', [
          t(
            `✻ /goal incomplete: ${r.status}${r.error ? ` — ${r.error}` : ''}`,
            `✻ /goal 未完成：${r.status}${r.error ? ` — ${r.error}` : ''}`,
          ),
          ...(r.status === 'paused'
            ? [t('Run /goal again to continue (the session chain keeps the context)', '重跑 /goal 可续走（会话链保留上下文）')]
            : []),
          ...lines,
          describeIncomplete(r.stopReason),
        ].filter((l) => l.length > 0).join('\n'));
      }
      this.closeTask();
    } catch (e) {
      this.pushMsg('system', t(`Error: ${e instanceof Error ? e.message : String(e)}`, `发生错误：${e instanceof Error ? e.message : String(e)}`), { level: 'error' });
      this.flowSettle?.resolve();
      this.state = { ...this.state, status: 'error', pauseConfirm: undefined }; // 同 closeTask 状态出口清卡
      this.notify();
      return;
    }
  }

  /** 待投递穿插行数（兼容旧测试面；队列管理走 queueItems 组） */
  steeringPending(): number {
    return this.kernel.steerPendingItems().length;
  }

  /** 撤回取回（对标 CC Up 键取回队列）：取走全部未投递穿插行（按入队序）；App 层回填输入框逐行编辑或清空丢弃 */
  takeBackQueued(): string[] {
    return this.kernel.steerTakePending().map((x) => x.text);
  }

  /** 运行中穿插收口兜底（对标 CC「turn 结束仍有排队→最旧者作下一轮」）：未被步边界消费的行按入队序
   *  补跑为新任务。此处即排队行的「真正发送」时刻：user 行此刻才入对话+内核转录(排队态零上屏的另一半——
   *  2026-10-19 与 GUI 对齐裁决) */
  private async drainQueue(): Promise<void> {
    if (this.state.queuePaused === true) return; // 暂停态不自动发送(队列保留待恢复)
    for (const it of this.kernel.steerTakePending()) {
      const imgs = it.images;
      this.pushMsg('user', it.text, imgs !== undefined ? { images: imgs } : undefined);
      this.wake.markUserActivity(); // 用户行真正发送=用户活动（连续唤醒计数归零，daemon steer 续发经 submit 同构）
      this.kernel.submit(it.text, imgs, it.fromSunx); // fromSunx 随条目转发（journal 回种条目补跑丢归因同病根）
      pushUnknownRefHint(this, it.text); // agents-teams P1 Task 5：排队行真正发送时刻同检（提示跟随派发时刻）
      // armed 队列行=计划模式任务轮（2026-11-03 无感化）：override+note+普通会话作用域 run
      if (this.planArmed) {
        // armed 队列行=计划模式任务轮:override+note,普通会话作用域 run(exit_plan 弹卡阻塞)
        this.runtime.harness.security.enterModeOverride('read-only');
        this.runtime.harness.context.appendChain([{ action: 'note', observation: PLAN_MODE_NOTE }]);
        await this.runTaskFlow(it.text, undefined, imgs);
        if (this.runtime.harness.security.overrideActive) this.runtime.harness.security.exitModeOverride();
      } else {
        await this.runTaskFlow(it.text, undefined, imgs);
      }
    }
    // bg-wake 尾注（spec §6，daemon finally 续发同构）：steer 优先分支之后问唤醒——有终态登记且空闲即起
    // 唤醒轮（合批窗内到点的在途批也在此收口）。返回值弃置：在途闩已由 onTurnEnded 入口一次性读清。
    // 队列暂停态在上方 return 在先，不触发（待发条目与唤醒批次都留存待下次收束/恢复）
    this.wake.onTurnEnded(this.lastStopReason);
  }

  /** 会话软重置单点（/new·/delete 共用）：旧会话收口归档 → 换新 sessionId（header 立即落盘、指针随即改指新会话）→ 软重置；旧档 /resume 可找回 */
  private softResetToNewSession(): void {
    this.journal?.rotate(newSessionId());
    this.syncSessionStores(); // 新 journalId 收养空团队/板（与任务账本同拍）
    this.kernelSeedForRestore([]); // 内核换新(空转录)——旧会话段行随旧档,新档从零起
    this.runtime.harness.security.clearSessionAllows();
    this.memoryOverride = undefined;
    setMemorySessionOverride(undefined); // /new = 新会话起点：会话内覆盖清除（快照重读随刷新点对齐磁盘与控制面）
    this.taskStats = undefined; // 新会话起点：任务统计基线一并清除
    // 会话换新屏蔽（bg-wake §3 跨会话隔离）：任务账本跨 /new 存活（adoptLedger 只换档不清 Map）——
    // 当时在跑的旧会话任务 id 进屏蔽集（timer/pending/合批批一并 reset），其日后终态不唤醒新会话
    this.wake.reset(this.runtime.harness.tasks.list().filter((x) => x.status === 'running').map((x) => x.id));
    this.wakeLabel = undefined; // 新会话起点：唤醒轮标一并清除（投影随下方 state 重建落位清除）
    this.state = { ...this.state, queuePaused: undefined }; // 新会话起点：队列暂停态一并清除(队列条目随内核换新已清)
    this.planArmed = false; // 新会话起点：计划模式武装随换新解除（/plan 三态,2026-11-03）
    this.md.clear();
    this.state = {
      messages: [],
      todos: [],
      status: 'idle',
      metrics: {
        turnStartedAt: 0,
        turnTokens: 0,
        turnCacheTokens: 0,
        turnPromptTokens: 0,
        ctxUsed: 0,
        runs: this.state.metrics.runs,
        sessionCacheTokens: 0,
        sessionPromptTokens: 0,
        sessionTurns: 0,
        sessionSteps: 0,
        turnChildTokens: 0,
        sessionChildTokens: 0,
        sessionTotalTokens: 0,
      },
      children: [],
      delegations: [],
      // 板投影对齐本会话 harness 真相源（新 journal 空板）
      board: this.runtime.harness.taskboard.snapshot(),
      task: initialTaskState(),
      ...(this.state.tier ? { tier: this.state.tier } : {}),
      ...(this.state.modelId !== undefined ? { modelId: this.state.modelId, modelLabel: this.state.modelLabel, modelWindow: this.state.modelWindow } : {}),
      live: undefined,
    };
    this.childBufs.clear();
    this.childPrompts.clear();
    this.spawnCalls = [];
    this.pendingCalls = [];
    this.runtime.harness.context.resetSession();
    this.pushMsg('system', t('Soft reset: messages, todos, session chain and compacted summary cleared; session approvals cleared (memory & ledger kept)', '软重置：消息、待办、会话链与压缩摘要已清空，会话级审批登记已清除（记忆与账本保留）'));
  }

  /** 斜杠命令分发面：命中内置清单走命令分支；未命中一律当普通文本派发（skills/$/# 软引用同语义，
   *  系统提示词清单 lead 行声明模型匹配面——spec 2026-11-04 §4.1，GUI「未知名回落纯文本」口径对齐）；
   *  选择卡经 askUser 挂起回填 */
  private async handleSlash(text: string): Promise<void> {
    const cmd = text.split(/\s+/)[0] ?? text;
    if (cmd === '/help') {
      this.pushMsg('system', slashHelp().join('\n'));
      return;
    }
    if (cmd === '/init') {
      // Claude Code /init 同款模型驱动：发起真实分析任务，模型自行 read/ls/grep 感知代码库并 write 生成/完善 SUNSHINE.md；
      // 写盘经安全链（manual 模式经 asker 审批），装载走 ContextLoader 每轮 assemble 从磁盘读取，写盘即对后续轮次生效
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t('A task is running; /init unavailable now', '当前有任务进行中，暂不能执行 /init'), { level: 'warn' });
        return;
      }
      const p = path.join(this.root, 'SUNSHINE.md');
      const existed = fs.existsSync(p);
      // 提示词属内部实现不上屏，仅一行启动提示；分析过程经工具实时流可见；fork 隔离——verbose 提示词不进会话链
      this.pushMsg('system', existed ? t('/init: analyzing project, updating SUNSHINE.md…', '/init：分析项目，完善 SUNSHINE.md…') : t('/init: analyzing project, generating SUNSHINE.md…', '/init：分析项目，生成 SUNSHINE.md…'));
      await this.runTaskFlow(t('/init: analyze project and write SUNSHINE.md', '/init：分析项目并写入 SUNSHINE.md'), { forkInstruction: sunshineInitGoal(this.root, existed) });
      // 回执只按落盘事实（模型经安全链 write；任务中断时不虚报成功）
      const written = fs.existsSync(p);
      if (written) {
        // G 项刷新点：/init 是显式写盘者——重载快照使新内容立即可见（其余中途改盘仍冻结）
        this.runtime.harness.context.reloadContext();
        this.pushMsg('system', existed ? t('SUNSHINE.md written (updated); reloaded into session context', '已写入 SUNSHINE.md（完善）：已重载入会话上下文') : t('SUNSHINE.md written (created); loaded into session context', '已写入 SUNSHINE.md（新建）：已载入会话上下文'));
      } else {
        this.pushMsg('system', t('SUNSHINE.md not written: task incomplete, rerun /init', 'SUNSHINE.md 未生成：任务未完成，可重新执行 /init'), { level: 'warn' });
      }
      return;
    }
    if (cmd === '/status') {
      const s = this.runtime.harness.ledger.summary();
      this.pushMsg('system', t(`Ledger: ${s.runs} runs / ${s.tokens} tokens; messages: ${this.state.messages.length}; todos: ${this.state.todos.length}`, `账本：${s.runs} runs / ${s.tokens} tokens；消息 ${this.state.messages.length} 条；待办 ${this.state.todos.length} 项`));
      return;
    }
    if (cmd === '/terminal-setup') {
      // Shift+Enter 换行键的终端侧一次性配置（CC /terminal-setup 同款自动化）：终端缺省 Shift+Enter
      // 与 Enter 同发 \r 不可区分，运行时只认 \x1b\r——此处把 WT 键位写好（绑定 + Alt+Enter 解绑）
      const existing = wtSettingsCandidates().filter((p) => fs.existsSync(p));
      if (existing.length === 0) {
        this.pushMsg('system', t(
          'Windows Terminal settings.json not found. VSCode: keybindings.json add {"key":"shift+enter","command":"workbench.action.terminal.sendSequence","when":"terminalFocus","args":{"text":"\\u001b\\r"}}',
          '未找到 Windows Terminal settings.json。VSCode：keybindings.json 加 {"key":"shift+enter","command":"workbench.action.terminal.sendSequence","when":"terminalFocus","args":{"text":"\\u001b\\r"}}',
        ), { level: 'warn' });
        return;
      }
      const lines: string[] = [t('Terminal setup (Shift+Enter newline):', '终端设置（Shift+Enter 换行）：')];
      for (const p of existing) {
        const r = configureWindowsTerminal(p);
        if (!r.ok) lines.push(t(`✗ ${p}: ${r.message}`, `✗ ${p}：${r.message}`));
        else if (r.changed) lines.push(t(`✓ ${p}\n  backup: ${r.backup}\n  restart Windows Terminal to take effect`, `✓ ${p}\n  备份：${r.backup}\n  重启 Windows Terminal 后生效`));
        else lines.push(t(`✓ ${p}: already configured`, `✓ ${p}：已配置，无需改动`));
      }
      this.pushMsg('system', lines.join('\n'));
      return;
    }
    if (cmd === '/add-dir') {
      const arg = text.slice(cmd.length).trim();
      if (arg === '') {
        this.pushMsg('system', t('/add-dir requires a directory path', '/add-dir 需要目录路径'), { level: 'error' });
        return;
      }
      const r = this.runtime.harness.addAdditionalDir(arg);
      this.pushMsg('system', r.ok
        ? t(`trusted directory added: ${r.message}`, `信任目录已添加：${r.message}`)
        : t(`failed to add directory: ${r.message}`, `信任目录添加失败：${r.message}`), r.ok ? undefined : { level: 'error' });
      return;
    }
    if (cmd === '/tasks') {
      // 后台任务表（规格 D7，对标 CC /tasks）：id/kind/status/label + 输出路径；模型可 read 查看输出、task_wait 等待到终态、task_stop 停止
      const list = this.runtime.harness.tasks.list();
      if (list.length === 0) {
        this.pushMsg('system', t('No background tasks.', '暂无后台任务。'));
        return;
      }
      const rows = list.map((x) => `${x.id}\t${x.kind}\t${x.status}\t${x.label}\t(output: ${x.outputFilePath})`);
      this.pushMsg('system', t(
        `Background tasks:\n${rows.join('\n')}\nInspect output with read; wait for completion with the task_wait tool; stop with the task_stop tool.`,
        `后台任务：\n${rows.join('\n')}\n输出可用 read 查看；可用 task_wait 工具等待到终态；可用 task_stop 工具停止。`,
      ));
      return;
    }
    if (cmd === '/skill') {
      // 技能选择卡（spec 2026-11-04 §4.2 硬载退役改插入引用）：单选选定即回填 `/id ` 到输入框
      // （用户补意图后提交——模型经清单+skill 工具软加载）
      await this.skillFlow();
      return;
    }
    if (cmd === '/archive') {
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t('A task is running; /archive unavailable now', '当前有任务进行中，暂不能执行 /archive'), { level: 'warn' });
        return;
      }
      const jid = this.journal?.currentId;
      if (jid === undefined) {
        this.pushMsg('system', t('Nothing to archive yet', '暂无可归档的会话档'), { level: 'warn' });
        return;
      }
      markSessionArchived(resolveDataDir(this.root), jid, true);
      this.pushMsg('system', t('Session archived', '已归档'));
      return;
    }
    if (cmd === '/unarchive') {
      // D40 裁决（2026-10-21）：TUI 撤销归档通道=已归档会话选择卡（当前会话在归档中亦入卡）；
      // 撤销只翻 meta 标记不切会话——跨会话找回走 /resume（滤归档后撤销即可见于列表）
      await unarchiveFlow(this);
      return;
    }
    if (cmd === '/delete') {
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t('A task is running; /delete unavailable now', '当前有任务进行中，暂不能执行 /delete'), { level: 'warn' });
        return;
      }
      const jid = this.journal?.currentId;
      if (jid === undefined) {
        this.pushMsg('system', t('Nothing to delete yet', '暂无可删除的会话档'), { level: 'warn' });
        return;
      }
      const dataDir = resolveDataDir(this.root);
      if (readSessionMeta(dataDir, jid).archived !== true) {
        this.pushMsg('system', t('Archive first (/archive), then /delete', '先归档（/archive）再删除'), { level: 'warn' });
        return;
      }
      purgeSession(dataDir, jid);
      purgeSideJournals(dataDir, jid); // 清全家（2026-10-31 终审裁定）:side 辅助档随父档（daemon 命令通道同款,原 TUI 漏=孤儿 side 档残留列表滤除面之外不可达）
      this.softResetToNewSession();
      this.pushMsg('system', t('Session deleted; started a new session', '已删除，已开新会话'));
      return;
    }
    if (cmd === '/new') {
      // /new 轮转化（规格 D2）：软重置单点（rotate + 内核换新 + 会话级状态清零）；旧档 /resume 可找回
      this.softResetToNewSession();
      return;
    }
    if (cmd === '/model') {
      // 多源多模型切换（settings providers 键）：选择卡即选即切，对后续任务生效（整场恒定，CLAUDE.md §11 重算事件口径）
      // ——函数体迁拆分件 commands-model，骨架只留分发
      await modelSwitch(this);
      return;
    }
    if (cmd === '/model-tier') {
      // 用户级档位切换（small/medium/large 选择卡），对后续任务生效——细节见拆分件 commands-model
      await modelTierSwitch(this);
      return;
    }
    if (cmd === '/model-effort') {
      // 思考强度切换（含 default 清除回适配器缺省；回执回显探测降级后实际生效档——细节见拆分件）
      await modelEffortSwitch(this);
      return;
    }
    if (cmd === '/mcp') {
      // MCP 服务器面板（Task 20）：无参两级列表卡；enable|disable|approve|deny <名称> 就地启停/审批——细节见拆分件 commands-mcp
      mcpPanel(this, text.slice(cmd.length).trim());
      return;
    }
    if (cmd === '/agents') {
      // 子智能体面板（Task 20）：无参三级位置列表卡；enable|disable <id> 就地启停——细节见拆分件 commands-agents
      agentsPanel(this, text.slice(cmd.length).trim());
      return;
    }
    if (cmd === '/teams') {
      // 团队面板（agents-teams P1 Task 5）：无参两级清单卡（只读，写引导 GUI/CLI——spec §6.3）——细节见拆分件 commands-teams
      teamsPanel(this, text.slice(cmd.length).trim());
      return;
    }
    if (cmd === '/plugins') {
      // 插件面板（Task 20）：无参两级清单卡；enable|disable <id> 写项目 settings——细节见拆分件 commands-plugins
      pluginsPanel(this, text.slice(cmd.length).trim());
      return;
    }
    if (cmd === '/providers') {
      // 模型提供方只读清单卡（Task 20）：默认源标注 + 编辑引导（CLI/$EDITOR，TUI 不做表单）——细节见拆分件 commands-providers
      providersPanel(this);
      return;
    }
    if (cmd === '/resume') {
      // 恢复入口（规格 §6/D6）：无参选择卡（mtime 降序 + 首条输入摘要）；>8 条 filterable 全量卡（筛选在渲染层）；翻页统一渲染层滑窗（2026-09-30 口径）
      // 带参形态命令词命中同分支（尾参忽略）；流程体迁拆分件 commands-session
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t('A task is running; /resume unavailable now', '当前有任务进行中，暂不能执行 /resume'), { level: 'warn' });
        return;
      }
      await resumeFlow(this);
      return;
    }
    if (cmd === '/btw' || cmd === '/side') {
      // G14.29 辅助问答（对标 Codex /side /btw）：fork 整档旁路 + 隔离一轮，答案旁白落屏不进主链；
      // idle 守卫沿 /resume 先例；问题为自由文本尾参（命令词命中分支，尾参即问题文本）
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t('A task is running; /btw unavailable now', '当前有任务进行中，暂不能执行 /btw'), { level: 'warn' });
        return;
      }
      const question = text.slice(cmd.length).trim();
      if (question === '') {
        this.pushMsg('system', t('Usage: /btw <question>', '用法：/btw <问题>'), { level: 'warn' });
        return;
      }
      await btwFlow(this, question);
      return;
    }
    if (cmd === '/rewind' || cmd === '/fork') {
      // 会话回退/分叉（rewind/fork 规格 §7）：idle 守卫沿 /resume 先例，运行中拒绝——流程体迁拆分件 commands-session
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t('A task is running; ' + cmd + ' unavailable now', '当前有任务进行中，暂不能执行 ' + cmd), { level: 'warn' });
        return;
      }
      await branchFlow(this, cmd === '/rewind' ? 'rewind' : 'fork');
      return;
    }
    if (cmd === '/compact') {
      // 压缩协调单点（与 Reactor 自动压缩同链路，规格 D5）：补链参与（chainView 转 history 条目）→ 压缩 → 摘要（会话模型，失败回退）→ 折链
      const ctx = this.runtime.harness.context;
      const chainItems = chainToHistoryItems(ctx.chainView());
      const items = ctx.assemble(chainItems);
      const before = ctx.window.estimate(items).used;
      const focus = text.trim().split(/\s+/).slice(1).join(' ').trim();
      const r = await runCompaction(ctx, items, {
        summaryTokenBudget: 2000,
        rereadTokenBudget: 2000,
        chainFoldedCount: chainItems.length,
        summaryModel: this.runtime.harness.model,
        ...(focus.length > 0 ? { focus } : {}),
      });
      const after = ctx.window.estimate(ctx.assemble()).used;
      this.state = { ...this.state, metrics: { ...this.state.metrics, ctxUsed: after } };
      this.pushMsg('system', t(`Compressed: ${r.chunks.length} summary chunks re-injected (ctx ${before} → ${after} tokens)`, `已压缩：${r.chunks.length} 个摘要块重注入（水位 ${before} → ${after} tokens）`));
      return;
    }
    if (cmd === '/context') {
      // 上下文构成观测（只读零副作用）：分段与 buildMessages 消息面同构（稳定段+快照分段+压缩块+链），
      // 窗口分母与 Reactor 压缩判定同源；不经 assemble、不写链——观测不改变被观测面
      const ctx = this.runtime.harness.context;
      const parts = ctx.snapshotPartsView();
      const b = contextBreakdown({
        stableSegment: this.runtime.harness.stableSegment(),
        instructions: parts.instructions,
        skills: parts.skills,
        agents: parts.agents,
        teams: parts.teams,
        memory: parts.memory,
        compacted: ctx.compactedView(),
        chain: ctx.chainView(),
        window: resolveRunWindow(this.runtime.harness.model),
        chainFrom: ctx.chainFromView(),
      });
      this.pushMsg('system', formatContextBreakdown(b));
      return;
    }
    if (cmd === '/plan') {
      // 2026-11-03 三态（serve /plan 命令同构）：裸 /plan=纯切档（武装）——任何状态可用、幂等可重复
      // 发送;off=解除武装（规划/挂卡期先中止流程;执行段 armed 已不成立,如实提示）;带目标按会话状态
      // 三分：规划/挂卡期=replan 按新目标重新规划（不再拒）;运行中=入 steer 队列（收口经 armed 拦截
      // 转规划,不中断在途工作）;空闲=立即规划
      const arg = text.slice(cmd.length).trim();
      if (arg === 'off') {
        if (!this.planArmed) {
          this.pushMsg('system', t('Not in plan mode', '当前不在计划模式'), { level: 'warn' });
          return;
        }
        if (this.state.status === 'running') void this.interrupt(); // 放弃在途(调研/挂卡阻塞)——回输入态
        this.planArmed = false;
        this.pushMsg('system', t('Left plan mode', '已退出计划模式'));
        return;
      }
      const wasArmed = this.planArmed;
      this.planArmed = true;
      if (!wasArmed) {
        this.pushMsg('system', t('Plan mode on — submissions will be planned first (/plan off to leave)', '已进入计划模式：提交将先规划再确认实施（/plan off 退出）'));
      } else if (!arg) {
        this.pushMsg('system', t('Already in plan mode', '已处于计划模式'));
      }
      if (!arg) return; // 裸 /plan=只武装不提交
      // 挂卡期:新目标=放弃当前卡,中断后按新目标重新规划
      if (this.pendingPlan !== undefined) {
        this.interrupt();
        await this.settleFlow(); // 旧 run 收口（有界）——句柄承担等待,替代固定 30ms 睡眠窗
      }
      if (this.state.status !== 'idle') {
        // 运行中(普通任务/调研轮):不中断在途工作,目标入队——收口经 armed 拦截转规划
        this.kernel.steerEnqueue(arg);
        this.pushMsg('system', t('Queued — planning will start when the current task finishes', '已入队：当前任务收口后将先规划'));
        return;
      }
      this.runtime.harness.security.enterModeOverride('read-only');
      this.runtime.harness.context.appendChain([{ action: 'note', observation: PLAN_MODE_NOTE }]);
      void this.runTaskFlow(arg); // fire-and-forget:submit 半径到卡
      return;
    }
    if (cmd === '/goal') {
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t('A task is running; /goal unavailable now', '当前有任务进行中，暂不能执行 /goal'), { level: 'warn' });
        return;
      }
      // 模板为内部装配机制（规格 2026-09-16-goal-template D1/D5）：/goal 后一切即目标文本，恒走缺省标准环
      const goal = text.slice(cmd.length).trim();
      if (!goal) {
        this.pushMsg('system', t(
          'Usage: /goal <goal> — runs the verify-fix loop until your condition is met; state the goal as one measurable end state (e.g. /goal all tests in src/auth pass), or embed multiple criteria inline (验收标准：t1=…)',
          '用法：/goal <目标>——运行验收修正环，直至目标条件满足；目标用一句可度量的终态描述（如 /goal src/auth 测试全绿），复杂目标可内嵌多判据（验收标准：t1=…）',
        ), { level: 'warn' });
        return;
      }
      await this.runGoalFlow(goal);
      return;
    }
    if (cmd === '/memory') return memoryList(this);
    if (cmd === '/memory-add') return memoryAdd(this, text.slice(cmd.length).trim());
    if (cmd === '/memory-rm') return memoryRm(this);
    if (cmd === '/memory-gc') return memoryGc(this);
    if (cmd === '/kb-index') return kbIndex(this, text.slice(cmd.length).trim());
    if (cmd === '/memory-on' || cmd === '/memory-off') {
      const on = cmd === '/memory-on';
      if (this.state.status !== 'idle') {
        this.pushMsg('system', t(`A task is running; ${cmd} unavailable now`, `当前有任务进行中，暂不能执行 ${cmd}`), { level: 'warn' });
        return;
      }
      this.memoryOverride = on;
      setMemorySessionOverride(on); // 会话内覆盖单点：提取/注入/写闸门逐次判门读取（§7 控制面）
      this.pushMsg('system', t(`Persistent memory ${on ? 'on' : 'off'} for this session (persist with the SUNSHINEX_AUTO_MEMORY env var)`, `本会话持久记忆已${on ? '开启' : '关闭'}（持久化请设环境变量 SUNSHINEX_AUTO_MEMORY）`));
      return;
    }
    // G14.95 / 前缀未匹配任何命令 → 当普通文本(与 GUI 同语义):模型自主判断
    // (系统提示词 skills 清单含「/skill-id 引用优先加载」提示),不再报「无法识别命令」
    pushUnknownRefHint(this, text); // agents-teams P1 Task 5：落点同检（派发前只读提示，原文照发）
    await this.runTaskFlow(text);
  }

  /** 纵向命令面板技能源（D52 薄委托 commands-skills，调用面零变化；Task 20 起附来源/遮蔽标注） */
  skillMenuEntries(): { id: string; name: string; description: string; lastUsedAt?: number; source?: import('../catalog/skills').SkillSource; shadowedBy?: import('../catalog/skills').SkillSource }[] {
    return skillMenuEntriesOn(this);
  }

  /** /skill 技能选择卡（spec 2026-11-04 §4.2：硬载退役，改插入引用）：选定即把 `/id ` 回填输入框
   *  （用户补意图后提交——模型经清单+skill 工具软加载）；>8 项 filterable 保留 */
  private async skillFlow(): Promise<void> {
    if (this.state.status !== 'idle') {
      this.pushMsg('system', t('A task is running; /skill unavailable now', '当前有任务进行中，暂不能执行 /skill'), { level: 'warn' });
      return;
    }
    const manifests = [...this.runtime.harness.skills.list()].sort((a, b) =>
      a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1,
    );
    if (manifests.length === 0) {
      this.pushMsg('system', t('No skills available — add .sunshinex/skills/<id>/SKILL.md', '暂无可用技能——放置 SKILL.md 到 .sunshinex/skills/<id>/ 目录'), { level: 'warn' });
      return;
    }
    const labelToId = new Map<string, string>();
    const options = manifests.map((m) => {
      const label = labelToId.has(m.name) ? `${m.name} (${m.id})` : m.name;
      labelToId.set(label, m.id);
      return { label, description: m.description.length > 128 ? `${m.description.slice(0, 128)}…` : m.description };
    });
    const answer = await this.askUser({
      question: t('Insert which skill reference? (type to filter)', '插入哪个技能引用？（输入即筛选）'),
      options,
      ...(options.length > 8 ? { filterable: true } as const : {}),
    });
    if (answer.type !== 'selected') return;
    const id = labelToId.get(answer.labels[0] ?? '');
    if (id === undefined) return;
    recordSkillUsage(this.root, id); // 排序源：选择卡插入也是使用（spec §4.3）
    this.prefillInput(`/${id} `);
  }

  private onEvent(e: SessionEvent): void {
    // 内核转录泵(P3,session-kernel spec):转录持久化+视图归档单分发(applyKernelEvent)——静态区
    // 转录条出自段级事件,原始分支只做通道/动态区/指标事务;子智能体事件内核自守卫零条目
    this.kernel.pump(e);
    // 委派/板事件分流(P1 收敛,spec §11):类型前缀判定前置——即便上游误打 subagent 标签也不误吞(终审裁定);
    // delegation-* 进委派投影,task-* 进板投影,两者都不触达主链消息分支
    if (e.type.startsWith('delegation-')) {
      this.state = { ...this.state, delegations: applyDelegation(this.state.delegations, e) };
      this.notifyThrottled();
      return;
    }
    if (e.type.startsWith('task-')) {
      const board = applyBoardEvent(this.state.board, boardEventFrom(e));
      if (board !== this.state.board) {
        this.state = { ...this.state, board };
        this.notifyThrottled();
      }
      return;
    }
    // agent-message 即时呈现(P2/Ruling 3)已收编内核:seg-open(notice) 视图臂出显示行(md 同形),
    // 原始分支退役(P8);FileInbox 落档轨不受影响(harness 侧自有写入)

    // 子智能体事件分流(规格 §4.1):带 payload.subagent 标签的事件路由至面板态,不触达主链任何分支
    // (内核对 subagent 事件零条目——面板态是子智能体唯一显示面)
    const sub = e.payload?.subagent;
    if (typeof sub === 'string' && sub.length > 0) {
      onChildEvent(this, e, sub);
      return;
    }
    this.state = { ...this.state, task: applyTaskState(this.state.task, e, this.runtime.toolDisplay) };
    switch (e.type) {
      case 'token':
        // chat 主通道正文增量直连（token 承载纯正文，无协议骨架过滤层）：live 累积 + markdansi 行级喂入（片段即时入档）
        this.appendLive('reply', e.text ?? '');
        return;
      case 'reasoning':
        this.appendLive('thinking', e.text ?? '');
        return;
      case 'ctx':
        // P9 收编:ctx 水位唯一权威在内核统计面(stats 事件同步臂)——原始分支退役
        return;
      case 'usage': {
        if (typeof e.payload?.turnTotal !== 'number') return; // 无数值载荷不更新
        // 轮首 miss 提示（观测小件）：本轮首个 usage 事件且 cache=0 且 prompt≥50k → 提示一次（只提示不归因展开）
        // P9:计数累计已收编内核统计面,本分支只剩显示面裁定
        if (!this.turnMissHinted) {
          this.turnMissHinted = true;
          const firstCache = typeof e.payload?.cacheHitTotal === 'number' ? e.payload.cacheHitTotal : 0;
          const firstPrompt = typeof e.payload?.promptTotal === 'number' ? e.payload.promptTotal : 0;
          if (firstCache === 0 && firstPrompt >= 50_000) {
            this.pushMsg('system', t('Round-first prompt cache miss (0 cached): the endpoint cache may have expired (TTL); correctness is not affected', '轮首缓存未命中（cached=0）：端点缓存可能已过期（TTL），不影响正确性'), { level: 'warn' });
          }
        }
        return;
      }
      case 'tool-call':
      case 'tool-result':
        // P8 收编:挂起行/委派提示词/成对定格/spawn 关联栈全归内核 seg-open·seg-update 视图臂
        // (archiveToolOpen/archiveToolEntry);边界旁白封口在 seg-close(assistant) 臂(sealLiveReply)。
        // 落此仅当事件不经 pump(测试直呼面不存在)——防御性空分支
        return;
      case 'step':
        // P9 收编:步数计账唯一权威在内核统计面(stats 事件同步臂)——原始分支退役。
        // phase 叙述通道已退役（2026-09-30 用户裁决）：叙述只走 token→正文一条通道
        return;
      case 'done': {
        const draft = this.state.live?.kind === 'reply' ? this.state.live.text : '';
        const source = this.md.pushedSource; // 已推源在冲刷前取样（seal 随通道归零）
        this.closeLive();
        this.flushPendingCalls();
        if (this.md.planReplyNoArchive) {
          // 规划轮终稿不重复入档：计划正文仅以确认卡形态上屏一次
          this.md.clear();
          this.refreshMetrics();
          return;
        }
        if (e.payload?.stopReason === 'model-error') {
          // D6：模型失败已由 error 通道上屏，done 收尾帧携带的同一错误文案不再以 assistant 终答身份重复入档
          this.md.clear();
          this.refreshMetrics();
          return;
        }
        const finalText = e.text && e.text.length > 0 ? e.text : source.length > 0 ? source : draft;
        // 冲刷收口：行尾残段成行喂入 + 缓冲块整体渲染入档（未闭合表格/围栏整块收口），
        // 随后通道置空；流式已入档部分终稿 dedup 天然成立（已入档条目不重发，差量走前缀对齐）
        this.md.seal();
        if (finalText.length > 0) {
          // 终稿与已推源的前缀对齐（已推源跨 reply/thinking 交错块连续，非末 live 块）：前缀命配 →
          // 差量（非流式整帧/终稿多出尾段）单点渲染补齐；前缀失配（协议异常防御）→ 公共前缀差量
          // 降级渲染，不重复已流式呈现的内容
          let common = source.length;
          if (!finalText.startsWith(source)) {
            common = 0;
            const n = Math.min(finalText.length, source.length);
            while (common < n && finalText[common] === source[common]) common += 1;
          }
          const rest = finalText.slice(common);
          if (rest.length > 0) this.md.pushFragment(renderMd(rest, this.mdWidth()));
        }
        this.refreshMetrics();
        return;
      }
      case 'error':
        // 错误旁路不封段(G14.51:done 必发,内核收口让位)——思考行就地折叠并登记 seq,随后 done 的
        // seg-close(thinking) 凭登记跳过;错误显示行已由 seg-open(error) 视图臂承载(P8),本分支只剩
        // 通道清理/挂起补档/指标事务
        this.foldOpenThinking();
        this.closeLive();
        this.md.clear();
        this.flushPendingCalls();
        this.refreshMetrics();
        return;
      default:
        return; // route / approval-* 不落消息区
    }
  }

  /** 消息区单条入档（公开 = md-stream/child-panel/approval 等拆分件经窄接口消费，公开面新增不改语义） */
  pushMsg(role: ChatRole, text: string, extra?: Partial<Pick<ChatItem, 'kind' | 'ok' | 'pending' | 'callId' | 'detail' | 'level' | 'ansi' | 'images'>>): void {
    this.appendMessages([{ role, text, ts: Date.now(), seq: ++this.msgSeq, ...(extra ?? {}) }]);
  }

  /** 消息区唯一追加写点（单一挂钩点）：改 state + 通知两件套单点——pushMsg（单条）、
   *  tool-result 成对入档、flushPendingCalls 批量兜底共用；任何绕过此点手拼 messages 的路径都会让
   *  加在写点上的不变量静默失效（b705855 丢 notify 真机前科）。恢复注入不经此处（零前缀击穿，文档化特例）。
   *  P3:journal 面不再落 msg 行——转录持久化由内核 seg 行单点承载(onEvent→kernel.pump),静态区
   *  仅渲染归档(命令回显/卡/md ANSI 归档即 ephemeral,resume 重建对话面) */
  private appendMessages(items: ChatItem[]): void {
    if (items.length === 0) return;
    this.state = { ...this.state, messages: [...this.state.messages, ...items] };
    this.notify();
  }

  /** 已入档消息的唯一覆盖写点：同 seq 原位替换（归档富化唯一消费方——child-panel SPAWN 行富化）；
   *  P3:富化只改内存渲染态,持久化面由内核 tool 条(input 全量随档)承载。公开 = child-panel 归档富化回写消费 */
  updateMessage(item: ChatItem): void {
    this.state = { ...this.state, messages: this.state.messages.map((m) => (m.seq === item.seq ? item : m)) };
    this.notify();
  }

  /** 测试注入口：直喂 SessionEvent 走完整分流路径（等价 runtime onEvent 回调），生产路径零改动 */
  onEventForTest(e: SessionEvent): void {
    this.onEvent(e);
  }

  /** 活任务三态只读视图（渲染层与测试消费；交互面只读不重推导） */
  taskState(): LiveTaskState {
    return this.state.task;
  }

  /** 追加实时区内容（委托 md-stream.appendLiveText：同类续接；异类先收束旧块——交错收束语义细节见拆分件） */
  private appendLive(kind: LiveBlock['kind'], delta: string): void {
    appendLiveText(this, kind, delta);
  }

  /** 流式 md 渲染宽度注入源（J6 双源收敛）：装配层/测试经 SessionOpts.mdColumns 注入；缺省回退 process.stdout.columns */
  private readonly mdColumns: (() => number) | undefined;

  /** markdansi 流式通道宽度（块渲染与终稿兜底渲染共用基准）；公开 = MdStreamHost 接缝（md-stream 消费） */
  mdWidth(): number {
    return this.mdColumns?.() ?? process.stdout.columns ?? 80;
  }

  /** 收束实时区（委托 md-stream.closeLiveBlock，P8 起纯解散——thinking 折叠归内核 seg-close 归档面，
   *  reply 不落消息：终稿由 done 接管） */
  private closeLive(): void {
    closeLiveBlock(this);
  }

  /** done/error 后刷新账本 runs（缓存命中率已升格会话累计口径，随 usage 事件增量更新） */
  private refreshMetrics(): void {
    this.state = {
      ...this.state,
      metrics: { ...this.state.metrics, runs: this.runtime.harness.ledger.summary().runs },
    };
    this.notify();
  }

  /** 高频增量（token/reasoning 逐 delta）合帧节流窗口：约 80ms 通知一次，终态与结构事件仍即时放行 */
  private static readonly NOTIFY_THROTTLE_MS = 80; // 流式合帧窗口（2026-09-30 流畅度裁决）：ink 无逐行 diff，动态区任一行变化即全帧重写——帧率与擦写面积耦合：正文流式改 markdansi 通道逐行入档后动态区行数有界，80ms（~12 帧/s）擦写肉眼不可感、流式爬行观感显著更顺；旧 120ms 是 20+ 行大预览区时代的防闪灼取舍，区域收敛后钝感即卡顿感
  private notifyTimer?: NodeJS.Timeout;

  /** 状态通知（公开 = md-stream/child-panel 等拆分件经窄接口消费，公开面新增不改语义） */
  notify(): void {
    if (this.notifyTimer) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = undefined;
    }
    for (const cb of this.listeners) cb(this.state);
  }

  /** 增量合帧：窗口内多次状态变更只通知一次（监听方取到的总是最新状态）；定时器不持有进程引用；
   *  公开 = 拆分件接缝（同 notify） */
  notifyThrottled(): void {
    if (this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = undefined;
      this.notify();
    }, SessionController.NOTIFY_THROTTLE_MS);
    this.notifyTimer.unref();
  }
}

