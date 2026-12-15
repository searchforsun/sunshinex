/** plan 模式支撑模块（2026-11-03 无感化收敛,ask_question 同构）：计划模式=「read-only 覆盖+exit_plan
 *  挂起工具」,无宿主编排状态机——规划在会话作用域 run 内可见进行,exit_plan executor 弹卡阻塞等裁决,
 *  裁决作为工具结果回喂,模型同 run 无感继续（批准=宿主落档放权后原地实施;重新计划带反馈=原地修订再出牌;
 *  空反馈放弃=宿主中断 run 放弃本轮）。本模块只留共用纯件:计划名派生/Steps 解析/提示 note;
 *  挂起协议（挂起表/帧/回执端点）与计划文件落盘归宿主（tui/serve）接缝。 */

/** 批准落档档位（2026-11-03 修订:批准卡三选,缺省 acceptEdits——full-access 必须显式选择） */
export type PlanLandMode = 'acceptEdits' | 'full-access';

export interface PlanDecision { approved: boolean; mode?: PlanLandMode; feedback?: string }

/** plan-doc 槽内置默认（spec §2 registry 单点回填源）：交稿文档结构括注（exit_plan doc 参数契约）
 *  ——章节结构属用户可覆写策略（编号步骤行 `1. ...` 为宿主播种 todos 的解析契约，覆写时须保留） */
export const DEFAULT_PLAN_DOC_STRATEGY =
  '(name = short title, doc = the full plan document in markdown with sections Background / Approach / Files / Steps (numbered "1. ...") / Risks / Verification)';

/** 计划模式提示 note 组装（B-P1 plan-doc 槽 chain-tail 接线，spec §3）：armed 会话提交时由调用点
 *  解析 `plan-doc` 槽位（append 叠加 / replace 替换交稿结构括注），随 note 一次性入链——链尾零击穿
 *  （note 为普通链行，组装即定形，会话内不重写）。只读约束 / exit_plan 协议 / todo_write 回归为
 *  协议外壳恒由本函数承载；builtin 组合与拆分前 PLAN_MODE_NOTE 逐字节一致；英文单语（§15 不进语言轴）。 */
export function planModeNote(strategyBody: string): string {
  return `Plan mode active: permissions are read-only until your plan is approved. Investigate the relevant code first, then submit the plan via the exit_plan tool ${strategyBody}. After approval you may implement; keep the todo list updated with todo_write as you work.`;
}

/** 计划名兜底派生（模型 exit_plan 漏 name 时）：goal 压缩空白截 24 字符 */
export function derivePlanName(goal: string): string {
  const flat = goal.replace(/\s+/g, ' ').trim();
  return flat.length <= 24 ? (flat === '' ? 'Plan' : flat) : flat.slice(0, 24) + '…';
}

/** 计划书 Steps 解析（编号行 → 步骤清单）：只取编号行（全文含标题/散文,不应混入步骤清单）;
 *  批准播种 todos 与确认卡步骤清单共用 */
export function parseNumberedSteps(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^\d+[.、]\s*/.test(l))
    .map((l) => l.replace(/^\d+[.、]\s*/, '').trim())
    .filter((l) => l.length > 0);
}
