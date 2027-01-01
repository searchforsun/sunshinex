import { readSessionMeta, writeSessionMeta } from '../session/journal';
import type { GoalRun } from '../types';
import { denyPlanPendingsOn } from './session-approval';
import type { SessionRuntime } from './session';

// D73 续轮十一拆分件（docs/TECH-DEBT-LOG.md D73 留观榜；/goal 目标模式域）：goalsSnapshot/controlGoal
// 两公开面与 ensureGoalsLoaded/syncGoalsMeta/emitGoalFrame 三内部助手自 session.ts 迁出——
// goals/activeGoalId/goalEndIntent 登记态仍留宿主（公开化注记「公开=拆分件 session-goal 消费」），
// 本族函数经 rt 单点读写（D116 批2/D126 批G 同构范式）。宿主保留 goalsSnapshot/controlGoal 同名薄委托
// （session-handlers/测试面消费面零变化）；submit 编排核与 liveStatus 调用点改直调 On 函数
// （denyPlanPendingsOn 同款在文件先例）。type-only 回引 SessionRuntime 编译期擦除零运行时环。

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
