import { reactorMaxStepsEnv, subagentTokenCapEnv } from '../config/termination-config';
import { forkDispatch } from '../harness/subagent';
import { userNotice } from '../i18n';
import type { SegRowLike, WakeScheduleRecord, PendingMaterial } from '../session/seglog';
import { reduceWakeScheduleRows, reducePendingRows } from '../session/seglog';
import { WAKE_GOAL, SCHEDULE_WAKE_GOAL, RESTORED_WAKE_GOAL, type WakeTaskInput, type RestoredInterrupted } from '../session/wake';
import type { ExternalSessionOptions } from '../types';
import type { SessionRuntime } from './session';

// D126 批G 拆分件（docs/TECH-DEBT-LOG.md D126；定时/唤醒面）：schedule_task 工具 arm 接缝、TimerController
// fire 到点回调、attach 重布防、唤醒 notice 落链、任务/恢复两类唤醒轮入口、恢复素材族自 session.ts 迁出——
// wake/timer 控制器与 scheduleSeq/pendingMaterials 登记态仍留宿主（公开化注记「公开=拆分件 session-wake
// 消费」）,本族函数经 rt 单点读写（D116 批2/D126 批C 同构范式,宿主保留同名薄委托——控制器构造缝/
// assemble 缝/session-lifecycle attach 全序调用面零变化）。submit/pump/planArmed 为 run 核接缝只读不裹。

/** 定时调度 id 计数器读写经 rt.scheduleSeq（sched-<n>,会话内单调——机制行/回执寻址键） */

/** 工具 arm 接缝（harness opts.schedule 注入，仅 sunx 装配）：id 铸造+未触发态机制行落档+
 *  被替换者终态行（回放面跳过的闸门——替换语义跨重启不复活旧调度） */
export function armScheduleOn(rt: SessionRuntime, input: { fireAt: number; note: string; taskSpec?: string; external?: string; sessionOptions?: ExternalSessionOptions; timeoutMs?: number }): { id: string; replacedId?: string } {
  const id = `sched-${(rt.scheduleSeq += 1)}`;
  const prev = rt.timer.scheduled;
  armScheduleRecordOn(rt, { ...input, id });
  logScheduleRowOn(rt, { ...input, id });
  return { id, ...(prev !== undefined ? { replacedId: prev.id } : {}) };
}

/** 调度位装配单点（工具 arm 与 attach 重布防共用）：先落被替换者终态行再换位——顺序保证
 *  journal 扫描（按 id 末行）永远看到替换者已终结 */
function armScheduleRecordOn(rt: SessionRuntime, rec: WakeScheduleRecord): void {
  const prev = rt.timer.scheduled;
  if (prev !== undefined && prev.id !== rec.id) logScheduleRowOn(rt, { ...prev, firedAt: Date.now() });
  rt.timer.arm(rec);
}

/** wake-schedule 机制行落档单点（runmeta 直写先例——arm 非内核转录事件，不经 kernelEventRows）：
 *  尽力落档，写失败不影响运行面 */
export function logScheduleRowOn(rt: SessionRuntime, rec: WakeScheduleRecord): void {
  try {
    rt.journal?.log({
      t: 'wake-schedule',
      id: rec.id,
      fireAt: rec.fireAt,
      note: rec.note,
      ...(rec.taskSpec !== undefined ? { taskSpec: rec.taskSpec } : {}),
      ...(rec.external !== undefined ? { external: rec.external } : {}),
      ...(rec.sessionOptions !== undefined ? { sessionOptions: rec.sessionOptions } : {}),
      ...(rec.timeoutMs !== undefined ? { timeoutMs: rec.timeoutMs } : {}),
      ...(rec.firedAt !== undefined ? { firedAt: rec.firedAt } : {}),
    });
  } catch {
    // 尽力落档：机制行写失败不阻断调度运行面
  }
}

/** 到点回调（TimerController fire 接缝）：plan 武装态不受理（留位待下次轮收束——submitWake 同判定）
 *  → 连续唤醒上限计入（触顶=调度终结[落终态行防重放重发]、放弃起轮——定时唤醒受同一防循环约束）
 *  → schedule_task 先 fork 派发（dispatch fork 通道同款路径 forkDispatch 单点）→ 起定时唤醒轮
 *  （submitWake 同管线：notice 携 schedule 标记+run 固定序）。受理才落终态行——回队/停机跨越
 *  （R7）保持未触发态，重启重布防补发至多一次 */
export function fireScheduledOn(rt: SessionRuntime, rec: WakeScheduleRecord, lateMs: number): boolean {
  if (rt.planArmed()) return false;
  if (!rt.wake.consumeChain()) {
    logScheduleRowOn(rt, { ...rec, firedAt: Date.now() });
    return true;
  }
  if (rec.taskSpec !== undefined) {
    // schedule_task：先派发再起轮——同一回调内完成；派发失败不阻断唤醒轮（简报随 notice 正文可见）。
    // 到点派发在 run 外（控制器空闲判定保证；防御式复读）：runner 预算源随 reactor run 起止挂/摘
    // （reactor.ts attachParent），空闲期无源=INVALID_STATE——挂缺省预算（maxSteps 同 reactor 缺省
    // 口径 reactorMaxStepsEnv ?? 400；tokenCap 同 SUNSHINEX_SUBAGENT_TOKEN_CAP 单点）后即摘：
    // spawnBackground 同步捕获预算，子代随后自跑不依赖父源；在途 run 在场则不触碰其预算源
    const runner = rt.runtime.harness.runner;
    const idle = rt.current === undefined;
    if (idle) {
      const sessionEnv = rt.settingsEnv;
      const tokenCap = subagentTokenCapEnv(sessionEnv);
      runner.attachParent(() => ({ maxSteps: reactorMaxStepsEnv(sessionEnv) ?? 400, ...(tokenCap !== undefined ? { tokenCap } : {}) }));
    }
    try {
      // 名称必传(裁定单点见 subagent LABEL_REQUIRED_MSG):到点派发同样直传 label(rec.note=schedule_task label),
      // 缺名由 forkDispatch 统一 INVALID_ARG 报错(catch 落日志),不做缺省名兼容
      // external 随存档回放透传(arm 面落档→机制行→此处,零 fork 外置分流与手动 dispatch 同源)；
      // sessionOptions 同源透传(spec §7.2——到点轮前 configure,存档→fire 全链一致)
      forkDispatch(runner, { spec: rec.taskSpec, label: rec.note, ...(rec.external !== undefined ? { external: rec.external } : {}), ...(rec.sessionOptions !== undefined ? { sessionOptions: rec.sessionOptions } : {}), ...(rec.timeoutMs !== undefined ? { timeoutMs: rec.timeoutMs } : {}) });
    } catch (e) {
      console.error('[serve] scheduled dispatch failed:', e);
    } finally {
      if (idle) runner.detachParent();
    }
  }
  const accepted = rt.submit(SCHEDULE_WAKE_GOAL, undefined, { schedule: { note: rec.note, lateMs } }).ok;
  if (accepted) logScheduleRowOn(rt, { ...rec, firedAt: Date.now() });
  return accepted;
}

/** attach 重布防（P2 Task 3，session-lifecycle.attachSessionIn 在 attachJournal 之后调用）：
 *  journal wake-schedule 机制行回放——已触发（firedAt 终态行在场）跳过，未触发项 re-arm；
 *  fireAt 已过（daemon 停机跨越）=R7 错过：到点即补发一次并在通知文注明延迟时长
 *  （TimerController.arm 对过期 fireAt 延迟 0 异步即发，迟到时长现算）。多枚未触发档行按行序
 *  逐枚入位（单活跃位替换语义，末行为准）。id 计数器随回放播种存档最大位（fix round 1）——
 *  每实例 scheduleSeq 归零，不播种则重启后首铸 sched-1 必撞存档 id（by-id 末行映射遮蔽存档
 *  审计史；撞存活调度时替换终态行守卫 prev.id!==rec.id 还会漏落终态行） */
export function rearmSchedulesOn(rt: SessionRuntime, rows: ReadonlyArray<SegRowLike>): void {
  for (const rec of reduceWakeScheduleRows(rows)) {
    const m = /^sched-(\d+)$/.exec(rec.id);
    if (m !== null) rt.scheduleSeq = Math.max(rt.scheduleSeq, Number(m[1]));
    if (rec.firedAt !== undefined) continue;
    armScheduleRecordOn(rt, rec);
  }
}

/** 素材清单外窥/清空/回种三薄壳留宿主（字段访问器,零迁移价值）——本件只迁 seed 的推导体 */

/** attach 回放单点（session-lifecycle.attachSessionIn 在 rearmSchedules 之后调用,同区并列）：
 *  journal 全量行 → reducePendingRows → 未决素材整列替换（旧档无行=空列,行为不变;已决行仅审计
 *  不入素材）。纯内存赋值零副作用——不 pump 不广播不落档 */
export function seedPendingMaterialsOn(rt: SessionRuntime, rows: ReadonlyArray<SegRowLike>): void {
  rt.pendingMaterials = reducePendingRows(rows).open;
}

/** 唤醒 notice 落链单点（G2 收敛）：宿主泵（帧缓冲+WS 广播+kernel.pump 全链——直调
 *  kernel.pump 只落档不发帧,GUI live 收不到）+ 链尾 note。任务/定时/恢复三种唤醒轮共用 */
export function pumpWakeNoticeOn(rt: SessionRuntime, md: string, payload: { wake?: unknown; schedule?: boolean; restored?: boolean }): void {
  rt.pump({ type: 'notice', text: md, payload, ts: Date.now() });
  rt.runtime.harness.context.appendChain([{ action: 'note', observation: md }]);
}

/** 唤醒轮入口（fire 接缝）：plan 武装态不受理（批次回队）；真 submit 双态收口，快照/统计/续发全共用 */
export function submitWakeOn(rt: SessionRuntime, tasks: WakeTaskInput[]): boolean {
  if (rt.planArmed()) return false;
  return rt.submit(WAKE_GOAL, undefined, { tasks }).ok;
}

/**
 * 恢复唤醒轮入口（R9）：session-lifecycle.attachSessionIn 全序收尾后
 * 一次性 fire-and-forget 调用——专用 submitWake 变体第三员（notice→run 固定序同管线）。触发判定
 * 在调用方（attach 序已有信息推导：板 init 自愈读面+台账孤儿 stopped 读面+挂起素材清单——零新增
 * 生产状态）；本入口只管起轮纪律：
 * - standard 会话零触发（裁定 4）——kind 守卫最前；
 * - 计入连续唤醒上限（consumeChain——与任务/定时唤醒同账本,触顶 onLimit 由控制器发,本口静默弃）；
 * - 消费口（裁定 3）：起跑成功即 clearPendingMaterial（素材单次消费——本实例语义;409 丢弃不清,
 *   行推导幂等下次 attach 重产）;
 * - busy 竞争用户优先（裁定 2）：恢复轮走 submit 单 run 锁,409（run 在途）即丢弃并落 skip notice
 *   「recovery round skipped: session busy」——素材已入链可被下一轮自然消费,不做复杂排队。
 */
export function submitRestoredRoundOn(rt: SessionRuntime, interrupted: ReadonlyArray<RestoredInterrupted>, materials: ReadonlyArray<PendingMaterial>): boolean {
  if (rt.sessionKind !== 'sunx') return false;
  if (rt.planArmed()) return false;
  if (!rt.wake.consumeChain()) return false;
  const accepted = rt.submit(RESTORED_WAKE_GOAL, undefined, { restored: { interrupted, materials } }).ok;
  if (accepted) rt.clearPendingMaterial();
  else {
    const n = userNotice('notice.wake.recoveryBusy');
    rt.pump({ type: 'notice', text: n.text, i18n: n.i18n, ts: Date.now() });
  }
  return accepted;
}
