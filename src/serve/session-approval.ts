import type { ApprovalDecision, ApprovalRequest, AskUserAnswer, AskUserRequest, TodoItem } from '../types';
import { userNotice } from '../i18n';
import type { PlanDecision, PlanLandMode } from '../harness/plan-flow';
import type { ApprovalFrame, AskFrame, PlanApprovalFrame } from './daemon-wire';
import type { SessionRuntime } from './session';

// D116 批2 拆分件（docs/TECH-DEBT-LOG.md D116；挂起面）：审批/问询/计划三态挂起族自 session.ts 迁出——
// suspend/suspendAsk/awaitPlanApproval 注册、resolvePending* 回执路由、denyPending/denyPlanPendings
// 放弃回填、pendingSnapshot/pendingFrames 只读外窥、landPlanDecision 批准落档（executor 恢复前）。
// 挂起表（rt.pending）与审计行落档（rt.logPendingRow）仍在控制器，本族函数经 rt 单点协调
// （TUI approval.ts 同构先例：挂起态字段在宿主、函数面迁出，SessionRuntime 保留同名公开薄委托——
// daemon 回执端点与测试调用面零变化）；票据铸造/帧广播走 opts.mintPid/opts.broadcast 两接缝。

/** 挂起表条目（P6 §4 下沉,原 daemon-wire 资产）：kind 判别联合；resolve 即回执值（interrupt/reset
 *  以 deny/dismissed/放弃回填,TUI approval.ts 先例——plan 卡中断=confirmPlan(false) 语义）。
 *  sessionId 出模型——条目恒在所属会话表内,同会话寻址自明;wire 帧（ApprovalFrame/AskFrame/
 *  PlanApprovalFrame）由会话组帧时携带自身 id */
export type PendingEntry =
  | { kind: 'approval'; req: ApprovalRequest; resolve: (d: ApprovalDecision) => void }
  | { kind: 'ask'; req: AskUserRequest; resolve: (a: AskUserAnswer) => void }
  | { kind: 'plan-approval'; req: { name?: string; path?: string; doc: string; items: string[] }; resolve: (d: PlanDecision) => void };

/** snapshot 挂起段行（G5，P6 后由会话自产）：kind 判别与挂起表同源（approval/ask/plan-approval——阶段三
 *  plan-arm 新增计划裁决卡）；pid 为 daemon 级铸造票据——跨会话卡恢复（GUI 重启/刷新后重放挂起面）
 *  的寻址键；req=挂起表 entry.req 直序列化（ApprovalRequest/AskUserRequest/计划卡 {doc,items}
 *  字面）——GUI reseed 重建卡的内容面（连接层 pid 去重拦了重发帧，snapshot 是刷新后卡内容的唯一来源；
 *  G7 增 req 字段同源） */
export interface SnapshotPendingRow {
  pid: string;
  kind: 'approval' | 'ask' | 'plan-approval';
  req: unknown;
}

/** acceptEdits 审批挂起（guard asker 注入位）：full-access 自动放行语义由 guard 前置（不到这里）,到这里的
 *  非 acceptEdits 视为拒绝兜底;ghost（run 已中止——interrupt/reset/delete 的 denyPending 回填发生在
 *  abort 时点,其后的迟到 asker 调用即幽灵）直接 deny 不入表不广播（G14.10） */
export function suspendApprovalOn(rt: SessionRuntime, req: ApprovalRequest): Promise<ApprovalDecision> {
  // 档位门:能到这里的审批只有两类——acceptEdits 交互面与插件 act 类
  // 强制问线(full-access 常规 ask 在 guard 层已自动放行,不会到这)。ghost 窗守卫保留
  if (rt.isAborted()) return Promise.resolve('deny');
  return new Promise((resolve) => {
    const pid = rt.opts.mintPid();
    rt.pending.set(pid, { kind: 'approval', req, resolve });
    rt.logPendingRow({ t: 'pending-open', pid, kind: 'approval', req }); // 挂起持久化（Task 4）：落档先于广播（行集恒为全量真源）
    const frame: ApprovalFrame = { kind: 'approval', sessionId: rt.id, pid, req };
    rt.opts.broadcast(frame);
  });
}

/** 问询挂起（G14.93 用户裁定：ask_question 是模型主动问用户,任何权限档都必须等真实回答,不可静默
 *  跳过）;ghost 窗直接 dismissed 不入表（同上） */
export function suspendAskOn(rt: SessionRuntime, req: AskUserRequest): Promise<AskUserAnswer> {
  if (rt.isAborted()) return Promise.resolve({ type: 'dismissed' });
  return new Promise((resolve) => {
    const pid = rt.opts.mintPid();
    rt.pending.set(pid, { kind: 'ask', req, resolve });
    rt.logPendingRow({ t: 'pending-open', pid, kind: 'ask', req }); // 挂起持久化（Task 4）：question/options/askedBy 原件随行（恢复轮素材源）
    const frame: AskFrame = { kind: 'ask', sessionId: rt.id, pid, req };
    rt.opts.broadcast(frame);
  });
}

/** plan 审批挂起（阶段三 spec §5.1,计划审批挂起的宿主实现）：挂起表注册 plan 卡→
 *  WS 广播 plan-approval 帧（payload {doc,items} 计划书全文+步骤清单）→ **卡登记+广播后**才放行
 *  submit 半径（onParked）——「表面可见」先于「idle 放行」,防放行窗口内的回执 404 竞窗;
 *  中止已置位的 ghost 窗直接放弃回填不入表（suspendApproval 先例）。决策由 resolvePendingPlanApproval
 *  经回执路由回填驱动流程续跑（TUI planDecide 回填单点的表驱动同构——寻址键 pid 入挂起表,不再设
 *  planDecide 字段） */
export function awaitPlanApprovalOn(rt: SessionRuntime, card: { name: string; path?: string; doc: string; items: string[] }): Promise<PlanDecision> {
  return new Promise((resolve) => {
    const pid = rt.opts.mintPid();
    rt.pending.set(pid, { kind: 'plan-approval', req: card, resolve });
    rt.logPendingRow({ t: 'pending-open', pid, kind: 'plan-approval', req: card }); // 挂起持久化（Task 4）：同 approval/ask 落档先于广播
    const frame: PlanApprovalFrame = { kind: 'plan-approval', sessionId: rt.id, pid, req: card };
    rt.opts.broadcast(frame);
  });
}

/** plan 审批回执（kind 判别——plan 回执打到 approval/ask 挂起 = false→HTTP 404 面,反之亦然）：
 *  删表→resolve——裁决不 pump 系统提示（卡面即结果,
 *  转录零诊断行;approval/ask 回执诊断行保留不受影响） */
export function resolvePendingPlanApprovalOn(rt: SessionRuntime, pid: string, decision: PlanDecision): boolean {
  const entry = rt.pending.get(pid);
  if (entry === undefined || entry.kind !== 'plan-approval') return false;
  rt.pending.delete(pid);
  // 挂起持久化（Task 4）：resolve 行落档先于回填——裁决审计行先于 executor 恢复产生的任何续跑行
  const feedback = (decision.feedback ?? '').trim();
  rt.logPendingRow({ t: 'pending-resolve', pid, outcome: decision.approved ? 'approved' : feedback !== '' ? `rejected: ${feedback}` : 'dismissed' });
  // 落档钩（无感化出牌）:**批准在 executor 恢复前落档**——exit override+
  // 真档 setBaseMode+arm 解除+todos 按 Steps 播种;此后 executor 恢复,模型以已放权的档位同 run
  // 无感继续实施。mode 缺省=当前档（可写域两键卡语义:批准=维持当前档实施;只读域缺省回落
  // acceptEdits——防御路径,正常流程卡面必带显式落档）。重新计划:带反馈=修订环回喂(只读域维持);
  // 空反馈=放弃本轮→中断 run 回输入态(executor 凭信号中止)
  if (decision.approved) {
    // 缺省回落:可写域=当前档;只读域/armed=acceptEdits(防御路径——正常流程卡面必带显式落档)
    const fallback: PlanLandMode = rt.currentMode === 'full-access' ? 'full-access' : 'acceptEdits';
    landPlanDecisionOn(rt, decision.mode ?? fallback, entry.req.items);
  } else if ((decision.feedback ?? '').trim() === '') {
    rt.interrupt(); // 空反馈=放弃本轮:中断 run 回输入态(裁决系统提示不入转录——卡面即结果,用户不关心诊断行)
  }
  entry.resolve(decision);
  return true;
}

/** 批准落档单点（executor 恢复前调用）：exit read-only 覆盖+真档 setBaseMode
 *  （guard 活改,下一未决调用即放权）+arm 解除+todos 按 Steps 播种（执行期模型 todo_write 自管） */
function landPlanDecisionOn(rt: SessionRuntime, mode: PlanLandMode, items: string[]): void {
  rt.runtime.harness.security.exitModeOverride();
  rt.currentMode = mode;
  rt.runtime.harness.security.setBaseMode(mode);
  rt.persistSelection({ mode });
  rt.setTodos(items.map((t): TodoItem => ({ text: t, status: 'pending' })));
}

/** plan 挂起卡放弃回填单点（中断/reset/teardown 路径;TUI approval.ts interrupt→confirmPlan(false)
 *  语义对齐）：删表→resolve({approved:false})——decide 回填后流程凭已置位的中止信号走
 *  aborted-interrupted 收尾,产物不注入、执行不启动（rider:计划审批挂起期间中止+approved 竞态边界） */
export function denyPlanPendingsOn(rt: SessionRuntime): void {
  for (const [pid, entry] of rt.pending) {
    if (entry.kind !== 'plan-approval') continue;
    rt.pending.delete(pid);
    rt.logPendingRow({ t: 'pending-resolve', pid, outcome: 'dismissed' }); // 挂起持久化（Task 4）：放弃回填同落审计行
    entry.resolve({ approved: false });
  }
}

/** 审批回执（kind 判别——approval 回执打到 ask 挂起 = false→HTTP 404）：删表→resolve→notice 入
 *  转录三面（G4 裁定 1 尾项：粗归档可见,不发明新事件型）。裁决闭包按三态拆键铸 sidecar
 *  （P2 BatchA：en=词库 en 通道逐字节同文,zh 面由显示层按旁车渲染） */
export function resolvePendingApprovalOn(rt: SessionRuntime, pid: string, decision: ApprovalDecision): boolean {
  const entry = rt.pending.get(pid);
  if (entry === undefined || entry.kind !== 'approval') return false;
  rt.pending.delete(pid);
  rt.logPendingRow({ t: 'pending-resolve', pid, outcome: decision }); // 挂起持久化（Task 4）：裁决字面即结果摘要
  entry.resolve(decision);
  // payload.pid 随帧(GUI 挂起卡据此清卡——
  // IM 侧回执(approval/ask 经通道文本消费)不经过 GUI settle,无 pid 卡永不关
  const n = userNotice(
    decision === 'allow' ? 'notice.approval.resolvedAllow' : decision === 'deny' ? 'notice.approval.resolvedDeny' : 'notice.approval.resolvedAlways',
    { pid },
  );
  rt.pump({ type: 'notice', text: n.text, i18n: n.i18n, ts: Date.now(), payload: { pid } });
  return true;
}

/** 问询回执（同上,ask 判别） */
export function resolvePendingAskOn(rt: SessionRuntime, pid: string, answer: AskUserAnswer): boolean {
  const entry = rt.pending.get(pid);
  if (entry === undefined || entry.kind !== 'ask') return false;
  rt.pending.delete(pid);
  // 挂起持久化（Task 4）：回答三态摘要（selected 列/custom 文本/dismissed）
  const outcome = answer.type === 'selected' ? `selected: ${answer.labels.join(', ')}` : answer.type === 'custom' ? `custom: ${answer.text}` : 'dismissed';
  rt.logPendingRow({ t: 'pending-resolve', pid, outcome });
  entry.resolve(answer);
  const n = userNotice('notice.ask.answered', { pid });
  rt.pump({ type: 'notice', text: n.text, i18n: n.i18n, ts: Date.now(), payload: { pid } });
  return true;
}

/** 全部未决回填（G4 裁定 3：interrupt/reset=deny 回填——TUI approval.ts 先例）：approval→deny、
 *  ask→dismissed、plan-approval→放弃回填（流程凭中止信号走 aborted,产物不注入）并清表;
 *  不发 notice（中止路径的观察行由 run 自身事件面承载）。挂起持久化（Task 4）：deny 回填同落
 *  resolve 行（outcome=denied/dismissed——与用户显式回执 deny 区分,审计完整）;行先于回填落,
 *  审计序在 executor 恢复产生的续跑行之前 */
export function denyPendingOn(rt: SessionRuntime): void {
  for (const [pid, entry] of rt.pending) {
    if (entry.kind === 'approval') {
      rt.logPendingRow({ t: 'pending-resolve', pid, outcome: 'denied' });
      entry.resolve('deny');
    } else if (entry.kind === 'ask') {
      rt.logPendingRow({ t: 'pending-resolve', pid, outcome: 'dismissed' });
      entry.resolve({ type: 'dismissed' });
    } else {
      rt.logPendingRow({ t: 'pending-resolve', pid, outcome: 'dismissed' });
      entry.resolve({ approved: false });
    }
  }
  rt.pending.clear();
}

/** 快照挂起段（G5）：`{pid,kind,req}` 行列,daemon handleSnapshot 直并入 snapshot 载荷 */
export function pendingSnapshotOn(rt: SessionRuntime): SnapshotPendingRow[] {
  return [...rt.pending.entries()].map(([pid, entry]) => ({ pid, kind: entry.kind, req: entry.req }));
}

/** WS 重连重发面（G4 裁定 4）：挂起帧与首播同形同构（daemon 建连序逐会话收集直发） */
export function pendingFramesOn(rt: SessionRuntime): Array<ApprovalFrame | AskFrame | PlanApprovalFrame> {
  return [...rt.pending.entries()].map(([pid, entry]) =>
    entry.kind === 'approval'
      ? { kind: 'approval' as const, sessionId: rt.id, pid, req: entry.req }
      : entry.kind === 'ask'
        ? { kind: 'ask' as const, sessionId: rt.id, pid, req: entry.req }
        : { kind: 'plan-approval' as const, sessionId: rt.id, pid, req: entry.req },
  );
}
