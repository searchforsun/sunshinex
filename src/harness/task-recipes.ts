/**
 * 任务配方提示词构造器（纯函数）：`/scheduler` · `/agent-team` · `/swarm` 三个**提示词注入命令**的
 * 模型面目标组装——命令不执行系统操作，只把专用作业指引（协议外壳 + 策略槽正文）注入会话链，
 * 由模型在主链用既有工具面完成工作（create_scheduled_task / 智能体团队八件套 / dispatch_task）。
 * `/goal` 不在此列：它由验收修正环引擎（loop runLoop：判据解析 + 结构化裁决 + 执证证据 + deficit 修正回环）
 * 承载系统级自动验证（2026-12-26 用户复裁定「不是真的只有提示词」）。
 * 本模块只产出 note/instruction 文本，不做任何 IO；策略正文经对应槽位可覆写（call-time 现读，
 * append 叠加 / replace 替换），registry 内置默认单点引自本文件（壳肉同源，禁第二处拷贝）。
 */

/** scheduler-guide 槽内置默认：create_scheduled_task 入参映射与歧义兜底 */
export const DEFAULT_SCHEDULER_GUIDE = [
  'Map the request onto create_scheduled_task inputs: derive a short imperative name; write the prompt as a fully self-contained brief (each trigger starts a fresh session that sees only this prompt — goal, key facts, paths, ACCEPTANCE criteria); keep mode/model/effort inherited from the session defaults and never escalate permissions; choose the smallest cadence unit that satisfies the request (minute/hour/day/weekday/week/month/year, filling every/at/weekdays as applicable) with startAt at the first matching moment. After creation confirm in one line: name, cadence, next run. If cadence or target is ambiguous, ask one clarifying question instead of guessing.',
].join('\n');

/** agent-team-guide 槽内置默认：建队/用队优先级与章程结构 */
export const DEFAULT_AGENT_TEAM_GUIDE = [
  'Prefer an existing team: when the available agent teams list already has a fitting team, load it with load_agent_teams and follow its charter as-is. Otherwise create one with create_agent_team: write the charter as mission + member roles (registered agents or preset roles instantiated via create_agent_teammate) + board conventions, then lay out the initial work as board tasks with create_agent_team_task (assign/depend via update_agent_team_task). You are the lead: set up and orchestrate — do not do the members\' work yourself. Finish with a one-line report: team id, members, initial tasks.',
].join('\n');

/** swarm-guide 槽内置默认：分解并发/协调通道/lead 整合职责 */
export const DEFAULT_SWARM_GUIDE = [
  'Reuse an existing team when one fits (load_agent_teams, follow its charter); otherwise assemble one with create_agent_team + create_agent_teammate. Decompose the request into independent work units and run them concurrently — durable tracked work goes on the board via create_agent_team_task, one-shot units may go through dispatch_task (each brief fully self-contained). Coordinate through send_agent_team_message, watch progress with get_agent_team_board, and unblock stuck members. You are the lead: members produce, you integrate — resolve conflicts between member outputs and deliver the final consolidated result yourself.',
].join('\n');

/** /scheduler 目标组装：外壳=工具落点行；策略体=scheduler-guide 槽解析产物；尾行=用户需求原文 */
export function schedulerGoal(request: string, strategyBody: string): string {
  return [
    'Create a scheduled task for the request below with the create_scheduled_task tool.',
    strategyBody,
    `Request: ${request}`,
  ].join('\n');
}

/** /agent-team 目标组装：外壳=团队工具面行；策略体=agent-team-guide 槽解析产物；尾行=用户需求原文 */
export function agentTeamGoal(request: string, strategyBody: string): string {
  return [
    'Set up an agent team for the request below (team tools: create_agent_team / create_agent_teammate / create_agent_team_task / update_agent_team_task).',
    strategyBody,
    `Request: ${request}`,
  ].join('\n');
}

/** /swarm 目标组装（引用智能体团队面）：外壳=组队协作行（含 lead 整合职责）；策略体=swarm-guide 槽解析产物；尾行=任务原文 */
export function swarmGoal(request: string, strategyBody: string): string {
  return [
    'Complete the request below as swarm work: assemble or reuse an agent team and let its members collaborate while you lead and integrate (team tools: load_agent_teams / create_agent_team / create_agent_teammate / create_agent_team_task / update_agent_team_task / send_agent_team_message / get_agent_team_board; one-shot units may go through dispatch_task).',
    strategyBody,
    `Request: ${request}`,
  ].join('\n');
}
