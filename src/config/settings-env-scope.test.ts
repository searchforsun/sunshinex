import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { settingsEnvForRoot, runWithSettingsEnv, currentSettingsEnv } from './settings';
import { reactorMaxStepsEnv } from './termination-config';
import { resolveMemoryConfig } from './memory-config';

/** 会话级 settings env 作用域（上下文与限额 / 记忆 按项目区分）：
 *  - settingsEnvForRoot：显式环境变量 > 项目 settings > 全局 settings（与装载链同优先级）
 *  - runWithSettingsEnv / currentSettingsEnv：ALS 作用域绑定，并发会话按各自根解析、互不串槽
 *  - createKernelRuntime 装配期与 runTask 执行期绑定对应根的 settingsEnv */

function withScopedSettings(fn: (ctx: { home: string; projA: string; projB: string; tmp: string }) => Promise<void> | void): () => Promise<void> {
  return async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-settings-scope-'));
    const home = path.join(tmp, 'home');
    const projA = path.join(tmp, 'projA');
    const projB = path.join(tmp, 'projB');
    const prevUserCfg = process.env.SUNSHINEX_USER_CONFIG_DIR;
    const prevData = process.env.SUNSHINEX_DATA_DIR;
    const prevMaxSteps = process.env.SUNSHINEX_MAX_STEPS;
    const prevAutoMemory = process.env.SUNSHINEX_AUTO_MEMORY;
    process.env.SUNSHINEX_USER_CONFIG_DIR = path.join(home, '.sunshinex');
    process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data');
    delete process.env.SUNSHINEX_MAX_STEPS;
    delete process.env.SUNSHINEX_AUTO_MEMORY;
    try {
      fs.mkdirSync(path.join(home, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(home, '.sunshinex', 'settings.json'), JSON.stringify({ maxSteps: 100, autoMemory: 'on', contextWindow: 160000 }), 'utf8');
      fs.mkdirSync(path.join(projA, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(projA, '.sunshinex', 'settings.json'), JSON.stringify({ maxSteps: 111, autoMemory: 'off' }), 'utf8');
      fs.mkdirSync(path.join(projB, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(projB, '.sunshinex', 'settings.json'), JSON.stringify({ maxSteps: 222 }), 'utf8');
      await fn({ home, projA, projB, tmp });
    } finally {
      if (prevUserCfg === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR;
      else process.env.SUNSHINEX_USER_CONFIG_DIR = prevUserCfg;
      if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
      else process.env.SUNSHINEX_DATA_DIR = prevData;
      if (prevMaxSteps === undefined) delete process.env.SUNSHINEX_MAX_STEPS;
      else process.env.SUNSHINEX_MAX_STEPS = prevMaxSteps;
      if (prevAutoMemory === undefined) delete process.env.SUNSHINEX_AUTO_MEMORY;
      else process.env.SUNSHINEX_AUTO_MEMORY = prevAutoMemory;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  };
}

test('settingsEnvForRoot：项目覆盖全局、各项目各自解析、显式 env 最优先', withScopedSettings(({ projA, projB }) => {
  const envA = settingsEnvForRoot(projA);
  const envB = settingsEnvForRoot(projB);
  assert.equal(envA.SUNSHINEX_MAX_STEPS, '111', '项目 A 覆盖全局 maxSteps');
  assert.equal(envB.SUNSHINEX_MAX_STEPS, '222', '项目 B 覆盖全局 maxSteps');
  assert.equal(envA.SUNSHINEX_AUTO_MEMORY, 'off', '项目 A autoMemory=off');
  assert.equal(envB.SUNSHINEX_AUTO_MEMORY, 'on', '项目 B 未配置回落全局 autoMemory=on');
  assert.equal(envA.SUNSHINEX_CONTEXT_WINDOW, '160000', '未配置键回落全局');
  // 显式导出环境变量最优先
  process.env.SUNSHINEX_MAX_STEPS = '77';
  try {
    assert.equal(settingsEnvForRoot(projA).SUNSHINEX_MAX_STEPS, '77', '显式 env 压过项目文件');
  } finally {
    delete process.env.SUNSHINEX_MAX_STEPS;
  }
}));

test('runWithSettingsEnv / currentSettingsEnv：作用域内按会话环境解析，域外回落 process.env', withScopedSettings(({ projA, projB }) => {
  const envA = settingsEnvForRoot(projA);
  const envB = settingsEnvForRoot(projB);
  const seen = runWithSettingsEnv(envA, () => {
    const a = { maxSteps: reactorMaxStepsEnv(), autoMemory: resolveMemoryConfig().autoMemory };
    const b = runWithSettingsEnv(envB, () => ({ maxSteps: reactorMaxStepsEnv(), autoMemory: resolveMemoryConfig().autoMemory }));
    return { a, b };
  });
  assert.deepEqual(seen.a, { maxSteps: 111, autoMemory: false }, '作用域 A：限额与记忆均取项目 A');
  assert.deepEqual(seen.b, { maxSteps: 222, autoMemory: true }, '嵌套作用域 B：限额取项目 B、记忆回落全局');
  assert.equal(currentSettingsEnv(), process.env, '作用域外回落 process.env（TUI/CLI 单根零变化）');
}));

test('createKernelRuntime：装配期与 runTask 执行期绑定该会话根的 settingsEnv', withScopedSettings(async ({ projA, projB }) => {
  const { createKernelRuntime } = await import('../session/runtime');
  const { textReplyAdapter } = await import('../model/chat-stub');
  const seen: Array<string | undefined> = [];
  const capture = textReplyAdapter('openai', () => {
    seen.push(currentSettingsEnv().SUNSHINEX_MAX_STEPS);
    return '{"done":true,"reply":"ok"}';
  });
  const rt = createKernelRuntime({ root: projA, model: capture });
  assert.equal(rt.settingsEnv?.SUNSHINEX_MAX_STEPS, '111', '会话运行时持有项目 A 的有效 settings env');
  assert.equal(reactorMaxStepsEnv(rt.settingsEnv), 111);
  await rt.runTask('scope check', { maxSteps: 2 });
  assert.ok(seen.length > 0, 'runTask 期间模型被调用');
  assert.equal(seen[0], '111', 'runTask 作用域内读取到项目 A 的 settings env');
  const rtB = createKernelRuntime({ root: projB, model: textReplyAdapter('openai', () => '{"done":true,"reply":"ok"}') });
  assert.equal(rtB.settingsEnv?.SUNSHINEX_MAX_STEPS, '222', '项目 B 会话取项目 B settings');
}));
