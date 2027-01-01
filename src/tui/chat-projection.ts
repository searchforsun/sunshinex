import { msg, renderNoticeText } from '../i18n';
import { closeLiveBlock, sealLiveReply } from './md-stream';
import { archiveChild } from './child-panel';
import { toolCallLine } from './tool-verbs';
import { isCommandToolEntry, localizeCommandResultText } from './command-entry';
import { spawnBaseLabel } from './chat-model';
import type { ChatItem } from './chat-model';
import { isQuietNotice, type KernelEntry, type SessionStats } from '../session/entry';
import type { KernelEvent } from '../session/kernel';
import { kernelEventRows } from '../session/seglog';
import type { SessionController } from './session';

// D116 拆分件（docs/TECH-DEBT-LOG.md D116；呈现装配面）：内核事件→视图投影族自 session.ts 迁出——
// applyKernelEventOn 单分发（persistKernelEventOn 落档 + archiveKernelEventToViewOn 视图归档）、
// syncMetricsFromKernelOn 统计同步（P9）、foldOpenThinkingOn 错误旁路折叠（G14.51）、
// flushPendingCallsOn 收尾补档（CC 模式延迟入档兜底）。登记态字段仍在控制器
// （foldedThinkingSeq/pendingCalls/archivedToolSeqs/msgSeq/childPrompts/spawnCalls），本族函数经 ctrl
// 单点协调（approval.ts 先例：态在控制器、函数面迁出，SessionController 公开薄委托调用面零变化）；
// 内核只读取走窄接缝 ctrl.kernelOpenSeg/kernelPendingTools——内核本体不公开，泵入/seed/steer 写面仍收控制器。

/** 内核事件单分发面(P8):持久化落档(P3 既有)+ 视图归档(段级事件驱动)。同步序保证:onEvent
 *  内 pump 先于原始事件分支运行——视图归档先到,原始分支只做通道/动态区/指标事务,静态区
 *  转录条不再从原始事件自建(数据同源,唯一差异只剩渲染形态) */
export function applyKernelEventOn(ctrl: SessionController, ev: KernelEvent): void {
  persistKernelEventOn(ctrl, ev);
  archiveKernelEventToViewOn(ctrl, ev);
}

/** 统计同步单点(P9):内核 SessionStats → 视图 StatusMetrics。sessionTotalTokens 保持今日合并
 *  口径(主链+子智能体——内核 main/child 分离,状态栏合并项在本点合成);任务统计行的 main/child
 *  分离差值在 taskStats 面另算(main 基线 = 合并值 - child)。runs 归账本(refreshMetrics),不经此 */
export function syncMetricsFromKernelOn(ctrl: SessionController, s: SessionStats): void {
  ctrl.state = {
    ...ctrl.state,
    metrics: {
      ...ctrl.state.metrics,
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

/** 视图归档面(P8):静态区转录条由内核段级事件驱动,原始事件不再自建——与恢复面
 *  (entriesToChatItems)同源,字段全出自内核条目(payload 完整随档,渲染端零推导)。
 *  分臂:seg-close(thinking)=折叠行+live 解散;seg-open(tool)=通道冲刷(工具行出现前清尾块)
 *  +挂起行/委派提示词捕获;seg-update(tool)=成对定格;seg-open(notice/error)=说明/错误行。
 *  seg-close(assistant) **不做通道冲刷**:中途边界(done 前的 notice 沉淀行等)若在此清通道,
 *  done 终稿对账的 pushedSource 基线即被清空→全文二次入档(真机实测);通道基准留给 done,
 *  工具边界冲刷在 seg-open(tool) 臂(先冲刷后挂起,尾块先于工具行落静态区) */
function archiveKernelEventToViewOn(ctrl: SessionController, ev: KernelEvent): void {
  if (ev.t === 'stats') {
    // P9 统计同步臂:计数器唯一权威在内核(statusbar 只渲染)
    syncMetricsFromKernelOn(ctrl, ev.stats);
    ctrl.notifyThrottled();
    return;
  }
  if (ev.t === 'seg-close') {
    const e = ev.entry;
    if (e.kind === 'thinking') {
      if (e.seq === ctrl.foldedThinkingSeq) {
        ctrl.foldedThinkingSeq = -1; // error 旁路已就地折叠,消费登记位
      } else {
        ctrl.pushMsg('thinking', `Thought for ${e.seconds ?? 0}s`, { detail: e.md });
      }
      closeLiveBlock(ctrl); // live 解散(静默):折叠行已由本臂承载,原始边界分支已退役
    }
    return;
  }
  if (ev.t === 'seg-open') {
    const e = ev.entry;
    if (e.kind === 'tool') {
      sealLiveReply(ctrl); // 工具边界旁白封口:尾块先落静态区,工具行其后来(S2 起自原始面移此)
      if (isCommandToolEntry(e)) {
        // 斜杠命令内联条目（Reactor 自动压缩等）：运行态由底部活动行承载，静态区只落终态回执
        if (e.result !== undefined && !ctrl.archivedToolSeqs.has(e.seq)) {
          ctrl.archivedToolSeqs.add(e.seq);
          // P4a live 臂接线：条目 i18n 旁车随行（daemon 铸造面）——sidecar 命中词库优先，fallback 仅旧档兜底
          ctrl.pushMsg('system', localizeCommandResultText(e.name ?? '', e.result.text, e.result.ok, e.i18n), e.result.ok ? undefined : { level: 'error' });
        }
        return;
      }
      return archiveToolOpenOn(ctrl, e);
    }
    if (e.kind === 'notice') {
      // P10 显示裁定单点(isQuietNotice):机制回执行不渲染——GUI 同源过滤,双端行数一致;
      // goalIteration 标记(GUI 渲染 run 行前缀)同理不入 TUI 投影(attach 档空 md 行=噪音)
      if (isQuietNotice(e.md) || e.goalIteration !== undefined) return;
      // 回执级别映射(D82 批D 命令回执入档):warn/error 随档,与恢复面 entriesToChatItems 同源。
      // 显示面经 renderNoticeText 按语言渲染（P2 BatchA：sidecar 在场→词库值,TUI 无 legacy 表=英文原样兜底）
      return void ctrl.pushMsg('system', renderNoticeText(e.md, e.i18n, (md) => md), e.level !== undefined ? { level: e.level } : undefined);
    }
    if (e.kind === 'error') {
      // error 固定头经词库键 tui.session.errorLine 渲染：正文经 renderNoticeText（sidecar 在场→词库值,如反应式压缩 error.context.overflow）
      const body = renderNoticeText(e.md, e.i18n, (md) => md);
      return void ctrl.pushMsg('system', msg('tui.session.errorLine', { body }), { level: 'error' });
    }
    return; // run(状态栏)/assistant·thinking(流式面)/user(submit 本地回显)不入投影
  }
  if (ev.t === 'seg-update') {
    const e = ev.entry;
    if (isCommandToolEntry(e)) {
      if (e.result !== undefined && !ctrl.archivedToolSeqs.has(e.seq)) {
        ctrl.archivedToolSeqs.add(e.seq);
        // P4a live 臂接线：条目 i18n 旁车随行（seg-update 成对定格与 seg-open 孤儿臂同源）
        ctrl.pushMsg('system', localizeCommandResultText(e.name ?? '', e.result.text, e.result.ok, e.i18n), e.result.ok ? undefined : { level: 'error' });
      }
      return;
    }
    archiveToolEntryOn(ctrl, e); // 发射面只产 tool 回填(P3 §3.1b)
  }
}

/** tool 条挂起行入列(seg-open 视图臂):CC 模式延迟入档——运行中由动态区活动行唯一承载;
 *  spawn 提示词捕获照迁(面板态创建时挂载)。result 在场(孤儿/result 先行)走旧孤儿语义:
 *  配空调用行定格、不压 spawnCalls(两段式 spawn 的完成通知在配对池已空时即此形态) */
function archiveToolOpenOn(ctrl: SessionController, e: KernelEntry): void {
  if (e.result !== undefined) {
    // 旧 raw 孤儿口径:call 行空文本定格(非 toolCallLine——防两段式完成通知再生 SPAWN 行),无关联栈
    const callItem: ChatItem = { role: 'tool', text: '', ts: e.ts, seq: ++ctrl.msgSeq, kind: 'call', pending: false, callId: e.callId };
    const item: ChatItem = {
      role: 'tool', text: e.result.text, ts: e.ts, seq: ++ctrl.msgSeq,
      kind: 'result', ok: e.result.ok, callId: e.callId,
      ...(e.result.full !== undefined ? { detail: e.result.full } : {}),
    };
    ctrl.appendMessages([callItem, item]);
    ctrl.archivedToolSeqs.add(e.seq);
    return;
  }
  ctrl.pendingCalls = [
    ...ctrl.pendingCalls.filter((p) => p.callId === undefined || p.callId !== e.callId),
    { callId: e.callId, text: toolCallLine(e.name ?? '…', e.input, ctrl.runtime.toolDisplay), input: e.input },
  ];
  if (e.name === 'spawn') {
    const prompt = typeof e.input?.prompt === 'string' && e.input.prompt.length > 0 ? e.input.prompt : undefined;
    if (prompt !== undefined) ctrl.childPrompts.set(spawnBaseLabel(e.input), prompt);
  }
  ctrl.notify();
}

/** tool 条成对定格(seg-update 视图臂/含 result 的 seg-open):调用行+结果行出自内核条目;
 *  spawn 关联栈压栈+归档照迁。result 先行条此后 call 回填再发 seg-update——凭 seq 去重只定格一次 */
function archiveToolEntryOn(ctrl: SessionController, e: KernelEntry): void {
  if (e.result === undefined || ctrl.archivedToolSeqs.has(e.seq)) return;
  ctrl.archivedToolSeqs.add(e.seq);
  const pi = ctrl.pendingCalls.findIndex((p) => (e.callId !== undefined ? p.callId === e.callId : p.callId === undefined));
  if (pi >= 0) ctrl.pendingCalls.splice(pi, 1);
  const callItem: ChatItem = {
    role: 'tool', text: toolCallLine(e.name ?? '…', e.input, ctrl.runtime.toolDisplay), ts: e.ts, seq: ++ctrl.msgSeq,
    kind: 'call', pending: false, callId: e.callId,
  };
  const item: ChatItem = {
    role: 'tool', text: e.result.text, ts: e.ts, seq: ++ctrl.msgSeq,
    kind: 'result', ok: e.result.ok,
    callId: e.callId,
    ...(e.result.full !== undefined ? { detail: e.result.full } : {}),
  };
  ctrl.appendMessages([callItem, item]);
  if (e.name === 'spawn') {
    // spawn 调用关联栈:压栈定格行 seq 与委派时刻(浏览列表委派时间序数据源),成对语义下紧随其后弹出归档
    ctrl.spawnCalls.push({ seq: callItem.seq, base: spawnBaseLabel(e.input), delegatedAt: callItem.ts });
    archiveChild(ctrl);
  }
}

/** error 旁路的思考就地折叠(旧 closeLiveBlock 行为平移):live 思考块折叠为摘要行,登记内核
 *  openSeg seq 供闭合事件去重;非思考 live(或无 live)零事务 */
export function foldOpenThinkingOn(ctrl: SessionController): void {
  const live = ctrl.state.live;
  if (live === undefined || live.kind !== 'thinking') return;
  const seq = ctrl.kernelOpenSeg();
  const secs = Math.max(1, Math.round((Date.now() - live.startedAt) / 1000));
  ctrl.pushMsg('thinking', `Thought for ${secs}s`, { detail: live.text });
  if (seq >= 0) ctrl.foldedThinkingSeq = seq;
}

/** v3 落档单点:内核段级事件 → journal 行(kernelEventRows 共享映射,daemon 同形);惰性建档
 *  对齐 daemon(P5 起 steer 行可先于自然语言提交到达——队列面板插入即落,无 run 也有档) */
function persistKernelEventOn(ctrl: SessionController, ev: KernelEvent): void {
  const j = ctrl.ensureJournal();
  try {
    if (j.currentId === undefined) ctrl.persistSnapshotRow(); // 出生写（2026-10-31 spec §2）：steer 行可先于首条提交建档——同铸 header+ctx-snap（对等 serve）
    for (const row of kernelEventRows(ev)) j.log(row);
  } catch {
    // 尽力落档:写失败不影响运行面
  }
}

/** 未回程调用补入档单点（CC 模式延迟入档的兜底）：任务收尾/中断时挂起调用降级定格——
 *  调用行单独入档退出 pending（无结果行），产出不蒸发；正常回程路径不经此点。
 *  P8:挂起面从内核推导（pendingTools——「在池即未回程」，种子条目天然不含）；登记 seq 防
 *  迟到 seg-update 二次定格 */
export function flushPendingCallsOn(ctrl: SessionController): void {
  const pending = ctrl.kernelPendingTools().filter((e) => !ctrl.archivedToolSeqs.has(e.seq));
  const pend = pending.filter((e) => !isCommandToolEntry(e));
  for (const e of pending) if (isCommandToolEntry(e)) ctrl.archivedToolSeqs.add(e.seq);
  if (pend.length === 0) return;
  const flushed: ChatItem[] = pend.map((e) => ({
    role: 'tool', text: toolCallLine(e.name ?? '…', e.input, ctrl.runtime.toolDisplay), ts: Date.now(), seq: ++ctrl.msgSeq,
    kind: 'call', pending: false, callId: e.callId,
  }));
  for (const e of pend) ctrl.archivedToolSeqs.add(e.seq);
  ctrl.pendingCalls = [];
  ctrl.appendMessages(flushed);
}
