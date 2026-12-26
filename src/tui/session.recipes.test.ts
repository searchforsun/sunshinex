import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SessionController } from './session';
import { ScriptedAdapter } from '../model/adapter';

/** 提示词注入命令锚（2026-12-26 用户裁定「内置命令=注入特殊的提示词，不是执行系统命令」）：
 *  /init 改注入（fork 隔离退役）+ /scheduler /agent-team /swarm 三配方——配方 note 入链、
 *  用户行=命令原文、idle 面 usage/工具缺席守卫如实提示。 */

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('会话控制器：/init 带尾参=写法策略 note + User directives 入链，主链执行（fork 退役）', async () => {
  const tmp = tmpdir('sunshinex-sess-recipes-');
  try {
    const ctrl = new SessionController({
      root: tmp,
      model: new ScriptedAdapter(['{"done":true,"reply":"已按指令检查 AGENTS.md"}']),
    });
    await ctrl.submit('/init 侧重记录测试命令');
    await ctrl.waitIdle();
    const s = ctrl.getState();
    const chain = ctrl.runtime.harness.context.chainView();
    const note = chain.find((st) => st.action === 'note' && st.observation.includes('Analyze the current codebase'));
    assert.ok(note !== undefined, 'init 写法策略配方应经链尾 note 注入主链（fork 隔离退役）');
    assert.ok(note.observation.includes('User directives: 侧重记录测试命令'), '用户尾参随配方入链');
    assert.ok(
      s.messages.filter((m) => m.role === 'user').every((m) => m.text === '/init 侧重记录测试命令'),
      '用户行=命令原文（配方不冒充用户气泡）',
    );
    assert.ok(s.messages.some((m) => m.role === 'assistant' && m.text.includes('AGENTS.md')), '模型汇报上屏');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('会话控制器：/agent-team <需求>=配方 note 入链 + 指令行执行；裸命令回用法', async () => {
  const tmp = tmpdir('sunshinex-sess-recipes-');
  try {
    const ctrl = new SessionController({
      root: tmp,
      model: new ScriptedAdapter(['{"done":true,"reply":"团队已就绪"}']),
    });
    // 裸命令=用法提示，零入链零任务
    await ctrl.submit('/agent-team');
    await ctrl.waitIdle();
    assert.ok(ctrl.getState().messages.some((m) => m.role === 'system' && m.text.includes('Usage: /agent-team')), '裸命令回用法');
    assert.equal(ctrl.runtime.harness.context.chainView().some((st) => st.observation.includes('Set up an agent team')), false, '裸命令不入链');
    // 带需求=配方注入 + 主链任务
    await ctrl.submit('/agent-team 搭一个内容审核团队');
    await ctrl.waitIdle();
    const chain = ctrl.runtime.harness.context.chainView();
    const note = chain.find((st) => st.action === 'note' && st.observation.includes('Set up an agent team'));
    assert.ok(note !== undefined, '建队配方应经链尾 note 注入主链');
    assert.ok(note.observation.includes('Request: 搭一个内容审核团队'), '需求原文随配方');
    assert.ok(note.observation.includes('create_agent_team_task'), '团队工具面指引在场');
    assert.ok(
      ctrl.getState().messages.some((m) => m.role === 'system' && m.text.includes('✻ /agent-team: 搭一个内容审核团队')),
      '启动提示上屏',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('会话控制器：/swarm 配方注入（lead 整合交付指引在场）；/scheduler 无接缝守卫如实提示', async () => {
  const tmp = tmpdir('sunshinex-sess-recipes-');
  try {
    const ctrl = new SessionController({
      root: tmp,
      model: new ScriptedAdapter(['{"done":true,"reply":"协作完成"}']),
    });
    await ctrl.submit('/swarm 把三个模块重构完');
    await ctrl.waitIdle();
    const note = ctrl.runtime.harness.context.chainView().find((st) => st.action === 'note' && st.observation.includes('swarm work'));
    assert.ok(note !== undefined, '协作配方应入链');
    assert.ok(note.observation.includes('deliver the final consolidated result'), 'lead 整合交付职责在场');
    // TUI 无 create_scheduled_task 接缝（桌面 daemon 专属）——守卫先行，不空手撞工具面
    await ctrl.submit('/scheduler 每天九点整理周报');
    await ctrl.waitIdle();
    assert.ok(
      ctrl.getState().messages.some((m) => m.role === 'system' && m.text.includes('create_scheduled_task')),
      '无接缝守卫如实提示',
    );
    assert.equal(
      ctrl.runtime.harness.context.chainView().some((st) => st.observation.includes('create_scheduled_task tool.')),
      false,
      '守卫面配方不入链',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
