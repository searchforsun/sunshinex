import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runCommand } from './session-commands';
import { MemoryStore } from '../harness/memory/store';
import type { SessionRuntime } from './session';

/** /memory 命令族测试（2026-11-25 用户裁定「/memory-gc /memory 等命令 gui 也要加上」）:
 *  rt 最小桩(root=临时目录+pump 静默)/MemoryStore 真档(tmp 隔离)——清单/删除/整理早退三面。 */

function makeRt(root: string): SessionRuntime {
  return {
    root,
    status: () => 'idle',
    pump: () => undefined,
    commandAbort: undefined,
    runtime: { harness: { model: null } },
  } as unknown as SessionRuntime;
}

async function capture(rt: SessionRuntime, line: string): Promise<{ result: string; text: string }> {
  let text = '';
  const result = await runCommand(rt, line, (t) => {
    text = t;
  });
  return { result, text };
}

test('/memory 命令族:空清单/清单/按序号删除/整理早退（2026-11-25 用户裁定）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-cmds-'));
  try {
    const rt = makeRt(root);
    // 空清单
    const empty = await capture(rt, '/memory');
    assert.equal(empty.result, 'ok');
    assert.ok(empty.text.includes('No memories yet'), '空清单如实提示(t() 随测试语言 en)');
    // 整理:空清单早退(零模型调用)
    const gc = await capture(rt, '/memory-gc');
    assert.equal(gc.result, 'ok');
    assert.ok(gc.text.includes('nothing to consolidate'), '空清单整理早退');
    // 播两条真记忆
    const store = new MemoryStore(root);
    const a = store.add({ type: 'user', description: '用户偏好结论先行', body: '回答先给结论', created: '2026-01-01' });
    const b = store.add({ type: 'project', description: '项目使用 pnpm', body: '包管理器 pnpm', created: '2026-01-02' });
    assert.ok(a.ok && b.ok, '种子记忆写入');
    // 清单:序号+slug+描述行
    const list = await capture(rt, '/memory');
    assert.ok(list.text.includes('Persistent memories (2)'), '清单计数');
    assert.ok(list.text.includes('用户偏好结论先行'), '描述随行');
    // 裸 /memory-rm=清单+用法(有记录期断言——清空后走空库早退分支)
    const bare = await capture(rt, '/memory-rm');
    assert.ok(bare.text.includes('Usage:'), '裸命令回清单+用法');
    // 未知条目(有记录期断言——清空后走空库早退分支)
    const unknown = await capture(rt, '/memory-rm nope');
    assert.ok(unknown.text.includes('Unknown memory'), '未知条目如实提示');
    // 按序号删除
    const rm = await capture(rt, '/memory-rm 1');
    assert.ok(rm.text.includes('Memory removed'), '序号删除回执');
    assert.equal(new MemoryStore(root).list().length, 1, '盘面减一');
    // 按名称删除
    const rm2 = await capture(rt, `/memory-rm ${b.value.slug}`);
    assert.ok(rm2.text.includes('Memory removed'), '名称删除回执');
    assert.equal(new MemoryStore(root).list().length, 0, '盘面清空');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** 提示词注入命令（2026-12-26 用户裁定「内置命令=注入特殊提示词，非系统操作」）：
 *  submit 桩捕获 (goal, opts)——配方经 opts.recipe 入链面由 submit 承载，回执恒英文。 */
function makeSubmitRt(root: string, opts: { status?: string; sessionKind?: string } = {}): { rt: SessionRuntime; calls: Array<{ goal: string; options: { recipe?: string; loop?: boolean; userEntry?: boolean } | undefined }> } {
  const calls: Array<{ goal: string; options: { recipe?: string; loop?: boolean; userEntry?: boolean } | undefined }> = [];
  const rt: SessionRuntime = {
    root,
    status: () => opts.status ?? 'idle',
    sessionKind: opts.sessionKind ?? 'standard',
    pump: () => undefined,
    commandAbort: undefined,
    runtime: { harness: { model: null } },
    submit: (goal: string, _imgs?: unknown, _wake?: unknown, _from?: unknown, o?: { recipe?: string; loop?: boolean; userEntry?: boolean }) => {
      calls.push({ goal, options: o });
      return { ok: true, status: 202 };
    },
  } as unknown as SessionRuntime;
  return { rt, calls };
}

test('命令通道：/init /scheduler /agent-team /swarm 配方注入 + /goal 自动验收修正环（loop 引擎）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-cmds-'));
  try {
    // /init 裸命令：启动回执 + 任务锚指令 + agentsInitGoal 配方
    const init = makeSubmitRt(root);
    const initRun = await capture(init.rt, '/init');
    assert.equal(initRun.result, 'ok');
    assert.ok(initRun.text.includes('generating AGENTS.md'), '新建面启动回执');
    assert.equal(init.calls.length, 1);
    assert.equal(init.calls[0].goal, 'Analyze the project and write the AGENTS.md convention file.');
    assert.ok(init.calls[0].options?.recipe?.includes('Analyze the current codebase'), 'agentsInitGoal 配方随 submit recipe');
    assert.equal(init.calls[0].options?.userEntry, false, '/init 不再重复落 user 条（命令行即气泡,单气泡）');
    // /init 已有档=完善面回执；尾参=指令行直用+User directives 随配方
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# demo\n');
    const init2 = makeSubmitRt(root);
    const init2Run = await capture(init2.rt, '/init 补一条构建说明');
    assert.ok(init2Run.text.includes('updating AGENTS.md'), '完善面启动回执');
    assert.equal(init2.calls[0].goal, '补一条构建说明');
    assert.ok(init2.calls[0].options?.recipe?.includes('User directives: 补一条构建说明'), '尾参随配方入链');
    assert.equal(init2.calls[0].options?.userEntry, false, '/init 尾参形态同制（单气泡）');
    // /goal 裸=用法；带目标=loop:true 提交
    const goalBare = makeSubmitRt(root);
    const goalBareRun = await capture(goalBare.rt, '/goal');
    assert.equal(goalBareRun.result, 'ok');
    assert.ok(goalBareRun.text.includes('Usage: /goal'), '裸 /goal 回用法');
    assert.equal(goalBare.calls.length, 0, '裸 /goal 零提交');
    const goal = makeSubmitRt(root);
    const goalRun = await capture(goal.rt, '/goal src/auth 测试全绿');
    assert.equal(goalRun.result, 'ok');
    assert.ok(goalRun.text.includes('Goal started. I will verify the result automatically.'), '/goal 用户向启动回执');
    assert.equal(goal.calls[0].goal, 'src/auth 测试全绿');
    assert.equal(goal.calls[0].options?.loop, true, '/goal 走 runLoop 自动验收修正环（非纯配方）');
    assert.equal(goal.calls[0].options?.userEntry, false, '/goal 不再重复落 user 条（单气泡）');
    assert.equal(goal.calls[0].options?.recipe, undefined, '/goal 无纯配方 note');
    // /scheduler 裸=用法；带需求=配方（create_scheduled_task 指引）+ 启动回执
    const schBare = makeSubmitRt(root);
    const schBareRun = await capture(schBare.rt, '/scheduler');
    assert.equal(schBareRun.result, 'ok');
    assert.ok(schBareRun.text.includes('Usage: /scheduler'), '裸 /scheduler 回用法');
    const sch = makeSubmitRt(root);
    const schRun = await capture(sch.rt, '/scheduler 每天九点整理周报');
    assert.equal(schRun.result, 'ok');
    assert.ok(schRun.text.includes('Creating scheduled task'), '启动回执');
    assert.ok(sch.calls[0].options?.recipe?.includes('create_scheduled_task tool.'), '定时配方随 submit');
    assert.equal(sch.calls[0].goal, '每天九点整理周报');
    assert.equal(sch.calls[0].options?.userEntry, false, '/scheduler 不再重复落 user 条（单气泡）');
    // /scheduler 在 sunx 会话=unsupported（create_scheduled_task 不在 sunx 工具面）
    const schSunx = makeSubmitRt(root, { sessionKind: 'sunx' });
    assert.equal((await runCommand(schSunx.rt, '/scheduler 每天九点整理周报')), 'unsupported', 'sunx 面 /scheduler 不支持');
    // /agent-team /swarm 带需求=各自配方
    const team = makeSubmitRt(root);
    await capture(team.rt, '/agent-team 搭审核团队');
    assert.ok(team.calls[0].options?.recipe?.includes('Set up an agent team'), '建队配方随 submit');
    assert.equal(team.calls[0].options?.userEntry, false, '/agent-team 不再重复落 user 条（单气泡）');
    const swarm = makeSubmitRt(root);
    const swarmRun = await capture(swarm.rt, '/swarm 三个模块重构');
    assert.equal(swarmRun.result, 'ok');
    assert.ok(swarmRun.text.includes('Assembling team to work the task'), '协作启动回执');
    assert.ok(swarm.calls[0].options?.recipe?.includes('swarm work'), '协作配方随 submit');
    assert.equal(swarm.calls[0].options?.userEntry, false, '/swarm 不再重复落 user 条（单气泡）');
    // 运行中=busy（任务启动面 idle 门）
    const busy = makeSubmitRt(root, { status: 'running' });
    assert.equal(await runCommand(busy.rt, '/scheduler x'), 'busy', '运行中 /scheduler busy');
    assert.equal(await runCommand(busy.rt, '/init'), 'busy', '运行中 /init busy');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
