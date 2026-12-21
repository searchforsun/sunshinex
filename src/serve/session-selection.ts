import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseTier } from '../runtime';
import { parseEffort } from '../model/effort';
import type { ReasoningEffort } from '../types';
import type { ScheduleCreateTargetDefaults } from '../harness/tools/schedule-create-tool';
import { readSessionMeta, writeSessionMeta, sessionsDir } from '../session/journal';
import type { SessionMode, SessionRuntime } from './session';

// D126 批C 拆分件（docs/TECH-DEBT-LOG.md D126；会话选择面）：模型/档位/强度选择族自 session.ts 迁出——
// setTier/clearTier/setEffort/clearEffort/setModel 写面、persistSelection 落档单点、
// scheduleCreateDefaults（create_scheduled_task 缺省配置）与 currentModelId 读面。
// 选择态字段（rt.tier/rt.effort/rt.pendingModelNotice）仍在宿主，本族函数经 rt 单点读写
// （D116 批2 同构先例：字段在宿主、函数面迁出，SessionRuntime 保留同名公开薄委托——
// daemon 路由/channels 热同步/session-approval 落档调用面零变化）。

/** 当前模型选择 id（undefined = 缺省主模型;无切换器恒 undefined） */
export function currentModelIdOn(rt: SessionRuntime): string | undefined {
  return rt.modelSwitcher?.currentId();
}

/** create_scheduled_task 缺省配置（各种配置复用当前输入框的）：
 *  取本会话此刻的强度/权限档——工具在模型省参数时落这两个值；plan 映射 acceptEdits
 *  （无人值守任务不能挂计划确认）。工作区由工具默认根兜底，模型全局共享不固定。 */
export function scheduleCreateDefaultsOn(rt: SessionRuntime): { model?: string; effort?: ReasoningEffort; mode: 'read-only' | 'acceptEdits' | 'full-access' } & { target?: ScheduleCreateTargetDefaults } {
  return {
    ...(currentModelIdOn(rt) !== undefined ? { model: currentModelIdOn(rt) } : {}),
    ...(rt.effort !== undefined ? { effort: rt.effort } : {}),
    mode: rt.currentMode === 'plan' ? 'acceptEdits' : rt.currentMode,
    // SUNX/通道能自己创建定时任务：在 sunx 实例/通道聊天会话里
    // 调 create_scheduled_task，落点默认=本会话（不新建项目会话）；普通会话=project 原样
    ...(rt.opts.scheduleCreateTarget !== undefined ? { target: rt.opts.scheduleCreateTarget() } : {}),
  };
}

export function setTierOn(rt: SessionRuntime, tier: string): boolean {
  const v = parseTier(tier);
  if (v === undefined) return false;
  rt.tier = v;
  rt.persistSelection({ tier: v }); // G14.2xx 选择即刻落 meta（与 model/effort 同口径——D82 批A 前 tier 无持久锚,重启回落缺省）
  return true;
}

export function clearTierOn(rt: SessionRuntime): void {
  rt.tier = undefined;
  rt.persistSelection({ tier: undefined });
}

export function setEffortOn(rt: SessionRuntime, effort: string): boolean {
  const v = parseEffort(effort);
  if (v === undefined) return false;
  rt.effort = v;
  rt.persistSelection({ effort: v }); // G14.2xx 选择即刻落 meta(attach 回放,重启不回落缺省)
  return true;
}

export function clearEffortOn(rt: SessionRuntime): void {
  rt.effort = undefined;
  rt.persistSelection({ effort: undefined });
}

/** 运行中模型切换（G10-C1b）：switchTo 单点;unknown id 幂等 false 不动现状。切换 daemon 级生效。
 *  系统提示延后显示（切换模型时不产生提示,切换模型发出消息后才显示）：
 *  实际变化（prev≠next）只记挂起说明（from 取首个未显示切换的起点,to 取最新目标——连续试选合并成
 *  一条;切回起点即作废,来回试选零噪音）;下一条用户消息发出时（submit 用户路径）才落双面——
 *  notice 事件（用户面,t() 双语）+ 链尾 note 行（模型面,英文单语 §15）。同 id 重选/装配期
 *  switchTo(choices[0])/reload 配置漂移不记挂起（只响应用户显式切换） */
export function setModelOn(rt: SessionRuntime, id: string | undefined): boolean {
  const sw = rt.modelSwitcher;
  if (sw === null) return false;
  const prev = sw.currentId();
  if (!sw.switchTo(id)) return false;
  const next = sw.currentId();
  if (next === prev) return true;
  // 切回缺省主模型也落 meta 摘键：否则重启 attach 按旧 meta.model 复活上一个选择
  rt.persistSelection({ model: id });
  rt.pendingModelNotice = {
    from: rt.pendingModelNotice?.from ?? (prev ?? 'default model'),
    to: next ?? 'default model',
  };
  return true;
}

/** G14.2xx 会话选择面持久化底写(model/effort/mode):即改即写 meta 旁车——公共持久化口径
 *  (CLAUDE.md §13),重启/重开 attach 时回放,不再回落装配缺省。
 *  调用面 = SessionRuntime.persistSelection（journal 未铸期间先暂存,建档即 flush）+
 *  拆分件 session-approval landPlanDecisionOn 批准落档。本函数是裸写底层,新调用一律走
 *  rt.persistSelection 以覆盖 standard 会话惰性建档前的选择暂存。 */

export function persistSelectionOn(rt: SessionRuntime, patch: { model?: string; effort?: string; tier?: string; mode?: SessionMode }): void {
  const journalId = rt.journal?.currentId;
  if (journalId === undefined) return;
  // 摘键根修（D82 批A）：writeSessionMeta 无删键路径（undefined=跳过），clear effort/tier 的
  // 清除落不了盘——重启被 meta 旧值复活（attach 回放恒在座）。有 undefined 项即走 markSessionArchived
  // 同款自管合并体（读改删写）；纯设置项仍走 writeSessionMeta 单点
  const cleared = Object.entries(patch).filter(([, v]) => v === undefined).map(([k]) => k);
  if (cleared.length === 0) {
    writeSessionMeta(rt.dataDir, journalId, patch);
    return;
  }
  const merged = { ...readSessionMeta(rt.dataDir, journalId) } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete merged[k];
    else merged[k] = v;
  }
  fs.mkdirSync(sessionsDir(rt.dataDir), { recursive: true });
  fs.writeFileSync(path.join(sessionsDir(rt.dataDir), journalId + '.meta.json'), JSON.stringify(merged), 'utf8');
}
