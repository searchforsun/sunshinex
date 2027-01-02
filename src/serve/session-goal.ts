import { readSessionMeta, writeSessionMeta } from '../session/journal';
import type { GoalIteration, GoalRun, NodeOutput } from '../types';
import type { LoopEngineNode } from '../loop/engine';
import type { ModelAdapter } from '../model/adapter';
import { newId } from '../ids';
import { userNotice } from '../i18n';
import { distillGoalNameViaModel } from './goal-name';
import { denyPlanPendingsOn } from './session-approval';
import type { SessionRuntime } from './session';

// D73 续轮十一拆分件（docs/TECH-DEBT-LOG.md D73 留观榜；/goal 目标模式域）：goalsSnapshot/controlGoal
// 两公开面与 ensureGoalsLoaded/syncGoalsMeta/emitGoalFrame 三内部助手自 session.ts 迁出——
// goals/activeGoalId/goalEndIntent 登记态仍留宿主（公开化注记「公开=拆分件 session-goal 消费」），
// 本族函数经 rt 单点读写（D116 批2/D126 批G 同构范式）。宿主保留 goalsSnapshot/controlGoal 同名薄委托
// （session-handlers/测试面消费面零变化）；submit 编排核与 liveStatus 调用点改直调 On 函数
// （denyPlanPendingsOn 同款在文件先例）。type-only 回引 SessionRuntime 编译期擦除零运行时环。
// D73 续轮三十一 goal 域运行块出叶（登记候选兑现）：开轮建档/loop 节点钩子/收尾三块自 submit 迁入，
// 闭合同组局部态经 GoalRunState 袋逐字承载；runLoop 选项装配（signal/tier/effort）与
// LoopRunResult→RunOutcome 归一留宿主（run 核接缝，D126 编排核判词维持）。

/** 目标记录读取（物化 meta 历史）——快照/侧栏/控制共用 */
export function goalsSnapshotOn(rt: SessionRuntime): GoalRun[] {
  ensureGoalsLoadedOn(rt);
  return rt.goals;
}

export function ensureGoalsLoadedOn(rt: SessionRuntime): void {
  if (rt.goals.length > 0) return;
  const jid = rt.attachedJournalId;
  if (jid === undefined) return;
  const meta = readSessionMeta(rt.dataDir, jid);
  if (Array.isArray(meta.goals) && meta.goals.length > 0) {
    // 重启恢复口径(2026-12-27 用户裁定「重启时应该是暂停的吧」):进程重启后 run 不可续,
    // 残留 running/verifying 的目标与其迭代行一律落 paused——死态根修(残留 running+current
    // 缺失 → 暂停/继续全 409「no active goal」),用户以「继续」显式恢复执行
    rt.goals = meta.goals.map((g) => ({
      ...g,
      status: g.status === 'running' ? 'paused' : g.status,
      iterations: g.iterations.map((it) => ({
        ...it,
        status: it.status === 'running' || it.status === 'verifying' ? 'paused' : it.status,
        ...(it.criteria !== undefined ? { criteria: it.criteria.map((c) => ({ ...c })) } : {}),
      })),
    }));
  }
}

export function syncGoalsMetaOn(rt: SessionRuntime): void {
  const jid = rt.attachedJournalId;
  if (jid === undefined) return;
  try {
    writeSessionMeta(rt.dataDir, jid, { goals: rt.goals.slice(-20) });
  } catch {
    /* 尽力落盘：meta 写失败不阻断目标运行 */
  }
}

export function emitGoalFrameOn(rt: SessionRuntime): void {
  syncGoalsMetaOn(rt);
  rt.emitBypassFrame({
    type: 'goal',
    payload: { goals: rt.goals, ...(rt.activeGoalId !== undefined ? { activeGoalId: rt.activeGoalId } : {}) },
    ts: Date.now(),
  });
}

/** /goal 目标模式控制（GUI 顶栏按钮/命令面共用）：pause/stop 中止当前 run 并由 loop 收口映射状态；
 *  resume 复用暂停记录续跑；adjust 结束旧目标并以新目标文本立即开新记录（同一会话链上下文） */
export async function controlGoalOn(rt: SessionRuntime, action: 'pause' | 'stop' | 'resume' | 'adjust', text?: string): Promise<{ ok: true; goalId?: string } | { ok: false; error: string }> {
  ensureGoalsLoadedOn(rt);
  if (action === 'pause' || action === 'stop') {
    const active = rt.goals.find((g) => g.id === rt.activeGoalId && g.status === 'running');
    if (active === undefined || rt.current === undefined) return { ok: false, error: 'no active goal' };
    rt.goalEndIntent = action;
    rt.current.abort.abort();
    denyPlanPendingsOn(rt);
    return { ok: true, goalId: active.id };
  }
  if (action === 'resume') {
    if (rt.current !== undefined) return { ok: false, error: 'session is running' };
    const paused = [...rt.goals].reverse().find((g) => g.status === 'paused');
    if (paused === undefined) return { ok: false, error: 'no paused goal' };
    const r = rt.submit(paused.text, undefined, undefined, undefined, { loop: true, goalId: paused.id, userEntry: false, goalWake: 'resume' });
    return r.ok ? { ok: true, goalId: paused.id } : { ok: false, error: r.error };
  }
  const next = (text ?? '').trim();
  if (next === '') return { ok: false, error: 'goal text required' };
  if (rt.current !== undefined) {
    rt.goalEndIntent = 'adjust';
    await rt.abortAndSettle();
  }
  rt.goalEndIntent = undefined;
  const r = rt.submit(next, undefined, undefined, undefined, { loop: true, userEntry: false, goalWake: 'adjust' });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** submit 内 goal 域运行态袋：建档/续档、loop 节点钩子与收尾三块闭合同组局部态的载体
 *  （record/iteration/round 逐字原语义；提交核只持袋引用，字段变异全在本族函数内） */
export interface GoalRunState {
  record?: GoalRun;
  iteration?: GoalIteration;
  round: number;
}

/** 开轮前建档/续档（submit goal 域第一块；`wake===undefined && opts.loop===true` 守卫留宿主）：
 *  goalId 命中即复用暂停记录续跑（轮次续号），否则新卡；同步 activeGoalId 并清结束意图；
 *  名称程序性回填后台小调用不阻断执行（缺失=显示原文） */
export function beginGoalRunOn(rt: SessionRuntime, model: ModelAdapter, goal: string, goalId: string | undefined): GoalRunState {
  const st: GoalRunState = { round: 0 };
  ensureGoalsLoadedOn(rt);
  const existing = goalId !== undefined ? rt.goals.find((g) => g.id === goalId) : undefined;
  if (existing !== undefined) {
    st.record = existing;
    st.record.status = 'running';
    delete st.record.endedAt;
    delete st.record.error;
    st.round = st.record.iterations.length;
  } else {
    st.record = { id: newId('goal'), text: goal, status: 'running', startedAt: Date.now(), iterations: [] };
    rt.goals.push(st.record);
  }
  rt.activeGoalId = st.record.id;
  rt.goalEndIntent = undefined;
  // 目标名称程序性调用(2026-12-28 用户裁定「调整和新的目标发出时程序性调用直接生成目标名称」):
  // 新建与调整/继续共用此分支——后台小调用不阻断执行,回填 record.name(缺失=显示原文)
  void distillGoalNameViaModel(model, st.record.text)
    .then((name) => {
      const rec = st.record;
      if (name === null || rec === undefined || rec.status === 'done' || rec.status === 'ended') return;
      rec.name = name;
      syncGoalsMetaOn(rt);
      emitGoalFrameOn(rt);
    })
    .catch(() => { /* fail-bounded:名称生成失败保持原文 */ });
  return st;
}

/** loop 节点钩子（submit goal 域第二块）：agent 节点开迭代行（真实轮次按 agent/check 成对推进）+
 *  轮次头 marker 泵；check 节点 verifying 标记与判据明细落迭代行 */
export function goalNodeHooksOn(rt: SessionRuntime, st: GoalRunState, goalWake: 'adjust' | 'resume' | undefined): {
  onNodeStart: (node: LoopEngineNode) => void;
  onNodeEnd: (node: LoopEngineNode, out: NodeOutput) => void;
} {
  return {
    onNodeStart: (node) => {
      if (st.record === undefined) return;
      if (node.id === 'agent') {
        st.round += 1;
        // 轮次来源标记(2026-12-28 用户裁定「第一次调整是目标调整,下面就是目标迭代了」):
        // adjust 轮首调=adjust(前缀「目标调整」)、后续=iteration(payload 无 kind=「目标迭代」分支)
        const iterKind = goalWake === 'adjust'
          ? (st.record.iterations.some((it) => it.kind === 'adjust') ? 'iteration' : 'adjust')
          : goalWake;
        st.iteration = { round: st.round, ...(iterKind !== undefined ? { kind: iterKind } : {}), startedAt: Date.now(), status: 'running' };
        st.record.iterations.push(st.iteration);
        st.record.status = 'running';
        delete st.record.endedAt;
        delete st.record.error;
        // 轮次头 marker（GUI 渲染「目标迭代 {名}，正在运行 N 秒」run 行前缀，bg-wake 同族）：
        // 首轮自带 /goal 命令气泡免标（用户裁定首轮即正常运行形态）；调整/续走轮无命令气泡，
        // 唤醒标即轮次分流的可见面；payload kind 随轮落档=GUI 前缀分流「目标调整/目标续走」
        if (st.round > 1 || goalWake !== undefined) {
          const wakeKind = goalWake === 'adjust' ? (iterKind === 'adjust' ? 'adjust' : undefined) : goalWake;
          rt.pump({ type: 'notice', text: '', payload: { goalIteration: { goalId: st.record.id, round: st.round, startedAt: st.iteration.startedAt, ...(wakeKind !== undefined ? { kind: wakeKind } : {}) } }, ts: Date.now() });
        }
        emitGoalFrameOn(rt);
      } else if (node.id === 'check' && st.iteration !== undefined) {
        st.iteration.status = 'verifying';
        emitGoalFrameOn(rt);
      }
    },
    onNodeEnd: (node, out) => {
      if (st.record === undefined || st.iteration === undefined || node.id !== 'check') return;
      const crit = (out.criteria ?? []).map((c) => ({
        desc: (c.desc ?? '').trim() || 'condition',
        passed: c.passed === true,
        ...(c.evidence !== undefined && c.evidence !== '' ? { evidence: c.evidence } : {}),
      }));
      st.iteration.criteria = crit.length > 0 ? crit : undefined;
      st.iteration.endedAt = Date.now();
      if (out.status === 'done' || out.status === 'pass') st.iteration.status = 'passed';
      else if (out.status === 'fail') st.iteration.status = out.terminal?.error?.toLowerCase().includes('unsatisfiable') === true ? 'impossible' : 'failed';
      emitGoalFrameOn(rt);
    },
  };
}

/** goal 收尾（submit goal 域第三块 finishGoal）：迭代行落终态+记录状态映射（goalEndIntent 优先）
 *  +终态回执 notice 泵上屏（TUI runGoalFlow 同口径,daemon 恒英文规范产出） */
export function finishGoalOn(rt: SessionRuntime, st: GoalRunState, r: { status: 'done' | 'failed' | 'paused'; error?: string } | undefined): void {
  if (st.record === undefined) return;
  const now = Date.now();
  if (st.iteration !== undefined) {
    if (st.iteration.endedAt === undefined) st.iteration.endedAt = now;
    if (st.iteration.status === 'running' || st.iteration.status === 'verifying') {
      st.iteration.status = r?.status === 'done' ? 'passed' : r?.status === 'paused' ? 'paused' : 'failed';
    }
  }
  const intent = rt.goalEndIntent;
  if (intent === 'stop' || intent === 'adjust') {
    st.record.status = 'ended';
  } else if (intent === 'pause') {
    st.record.status = 'paused';
  } else if (r?.status === 'done') {
    st.record.status = 'done';
  } else if (r?.status === 'paused') {
    st.record.status = 'paused';
  } else if (r !== undefined) {
    st.record.status = 'failed';
    if (r.error !== undefined) st.record.error = r.error;
  }
  st.record.endedAt = now;
  emitGoalFrameOn(rt);
  const goalNotice = userNotice(st.record.status === 'done'
    ? 'notice.goal.completed'
    : st.record.status === 'paused'
      ? 'notice.goal.paused'
      : st.record.status === 'ended'
        ? 'notice.goal.ended'
        : 'notice.goal.notCompleted');
  rt.pump({ type: 'notice', text: goalNotice.text, i18n: goalNotice.i18n, ts: now });
}
