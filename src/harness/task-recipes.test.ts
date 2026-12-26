import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentTeamGoal, DEFAULT_AGENT_TEAM_GUIDE, DEFAULT_SCHEDULER_GUIDE, DEFAULT_SWARM_GUIDE, schedulerGoal, swarmGoal } from './task-recipes';
import { PROMPT_SLOTS } from './prompts/registry';

/** 任务配方 golden 锚（提示词注入命令 2026-12-26）：壳（工具落点行/Request 尾行）肉（策略槽正文）分离，
 *  registry 内置默认单点回填自本模块（壳肉同源禁二拷贝）——正文改写即红，改文案须同步锚。 */

test('schedulerGoal：create_scheduled_task 落点行 + 策略正文 + Request 尾行逐段在场', () => {
  const g = schedulerGoal('每天早上九点整理周报', DEFAULT_SCHEDULER_GUIDE);
  assert.ok(g.startsWith('Create a scheduled task for the request below with the create_scheduled_task tool.'), '外壳首行=工具落点');
  assert.ok(g.includes(DEFAULT_SCHEDULER_GUIDE), '策略正文逐字内嵌');
  assert.ok(g.endsWith('Request: 每天早上九点整理周报'), '尾行=需求原文');
  assert.ok(g.includes('self-contained brief'), '定时提示词自含底线在场（每次触发新会话只见该提示词）');
  assert.ok(g.includes('never escalate permissions'), '权限只降不升底线在场');
});

test('agentTeamGoal：团队工具面行 + 用队优先（load_agent_teams）+ lead 不亲做', () => {
  const g = agentTeamGoal('搭一个内容审核团队', DEFAULT_AGENT_TEAM_GUIDE);
  assert.ok(g.includes('create_agent_team / create_agent_teammate / create_agent_team_task / update_agent_team_task'), '团队工具面行在场');
  assert.ok(g.includes(DEFAULT_AGENT_TEAM_GUIDE), '策略正文逐字内嵌');
  assert.ok(g.includes('load_agent_teams'), '用队优先（已有队先载章程）');
  assert.ok(g.includes('do not do the members'), 'lead 不亲做成员工作');
  assert.ok(g.endsWith('Request: 搭一个内容审核团队'), '尾行=需求原文');
});

test('swarmGoal：组队协作外壳（复用/组建/并发分解/lead 整合）+ Request 尾行', () => {
  const g = swarmGoal('把这三个模块的重构做完', DEFAULT_SWARM_GUIDE);
  assert.ok(g.startsWith('Complete the request below as swarm work'), '外壳首行=组队协作');
  assert.ok(g.includes(DEFAULT_SWARM_GUIDE), '策略正文逐字内嵌');
  assert.ok(g.includes('dispatch_task'), '一次性单元 dispatch_task 出口在场');
  assert.ok(g.includes('deliver the final consolidated result yourself'), 'lead 整合交付职责在场');
  assert.ok(g.endsWith('Request: 把这三个模块的重构做完'), '尾行=任务原文');
});

test('registry 回填单点：三槽 defaultBody 与 task-recipes DEFAULT 逐字一致（壳肉同源禁二拷贝）', () => {
  const expect = [
    ['scheduler-guide', DEFAULT_SCHEDULER_GUIDE],
    ['agent-team-guide', DEFAULT_AGENT_TEAM_GUIDE],
    ['swarm-guide', DEFAULT_SWARM_GUIDE],
  ] as const;
  for (const [id, body] of expect) {
    const def = PROMPT_SLOTS.find((s) => s.id === id);
    assert.ok(def !== undefined, `${id} 槽已注册`);
    assert.equal(def.defaultBody, body, `${id} defaultBody 与 task-recipes DEFAULT 逐字一致`);
    assert.equal(def.timing, 'call-time', `${id} 槽 call-time 现读（命令触发时解析注入）`);
  }
});
