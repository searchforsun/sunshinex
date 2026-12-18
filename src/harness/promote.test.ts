import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SafetyChain } from './security/chain';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { ProcessSandbox } from './security/sandbox';
import { ToolRegistry } from './tools';
import { builtinTools } from './tools/builtin';
import { makeTaskWaitTool } from './tools/task-wait';
import { TaskRegistry } from './tasks';
import { Harness } from './index';
import { ScriptedAdapter } from '../model/adapter';
import type { PromoteGate } from '../types';

/** 可手动触发/复位/解除的 PromoteGate 测试替身（模拟 GUI 插入/队列面板 F） */
function makeGate(): { gate: PromoteGate; request(): void; clear(): void } {
  let active = false;
  const listeners = new Set<() => void>();
  return {
    gate: {
      pending: () => active,
      subscribe: (fn) => {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
    },
    request: () => {
      active = true;
      for (const fn of [...listeners]) fn();
    },
    clear: () => {
      active = false;
    },
  };
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('waitFor timeout');
    await delay(50);
  }
}

async function rmTree(root: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== 'EPERM' && code !== 'EBUSY') || i >= 20) throw e;
      await delay(150);
    }
  }
}

test('前台 exec 插入让路：在途命令转后台（保留进程），回执带原因与任务 id', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-promote-exec-'));
  const tasks = new TaskRegistry(path.join(root, 'data'));
  try {
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), root);
    const registry = new ToolRegistry();
    for (const t of builtinTools(safety, root, { tasks })) registry.register(t);
    const g = makeGate();
    const p = registry.execute('exec', { command: 'echo started > ready.txt && sleep 30', purpose: 'long job' }, safety, g.gate);
    // 等命令真正开跑（marker 落盘）再点插入——验证在途让路而非启动前已 pending 分支
    await waitFor(() => fs.existsSync(path.join(root, 'ready.txt')));
    const t0 = Date.now();
    g.request();
    const r = await p;
    assert.ok(r.ok, `exec 应成功返回转后台回执：${JSON.stringify(r)}`);
    assert.match(r.value.stdout, /moved to background \(user inserted a message\)/);
    const taskId = /^(\S+) moved to background/.exec(r.value.stdout)![1]!;
    const task = tasks.get(taskId);
    assert.ok(task !== undefined && task.status === 'running', '台账登记 running 后台任务');
    assert.ok(Date.now() - t0 < 5000, '插入后应立即返回（不阻塞等命令结束）');
    task.stop?.();
    await waitFor(() => tasks.get(taskId)?.status !== 'running');
  } finally {
    for (const t of tasks.list()) {
      if (t.status === 'running') {
        t.stop?.();
        tasks.finish(t.id, 'stopped');
      }
    }
    await rmTree(root);
  }
});

test('前台 exec 已处于插入待消费态：启动即后台化（不阻塞主循环）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-promote-exec-pending-'));
  const tasks = new TaskRegistry(path.join(root, 'data'));
  try {
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), root);
    const registry = new ToolRegistry();
    for (const t of builtinTools(safety, root, { tasks })) registry.register(t);
    const g = makeGate();
    g.request(); // 已 pending（如插入发生在模型流式期、工具随后开跑）
    const t0 = Date.now();
    const r = await registry.execute('exec', { command: 'sleep 30', purpose: 'long job' }, safety, g.gate);
    assert.ok(r.ok);
    assert.match(r.value.stdout, /moved to background \(user inserted a message\)/);
    assert.ok(Date.now() - t0 < 5000, 'pending 态下 exec 应立刻返回后台回执');
    const taskId = /^(\S+) moved to background/.exec(r.value.stdout)![1]!;
    assert.equal(tasks.get(taskId)?.status, 'running');
    tasks.get(taskId)?.stop?.();
    await waitFor(() => tasks.get(taskId)?.status !== 'running');
  } finally {
    for (const t of tasks.list()) {
      if (t.status === 'running') {
        t.stop?.();
        tasks.finish(t.id, 'stopped');
      }
    }
    await rmTree(root);
  }
});

test('task_wait 插入让路：立即返回「插入打断等待」回执，不等任务终态', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-promote-wait-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'long-task' });
    const g = makeGate();
    const tool = makeTaskWaitTool(tasks);
    const p = tool.executor(
      { taskIds: [t.id], timeoutSeconds: 60 },
      { execCwd: () => root, execCommandAllowed: () => ({ allowed: true }), promote: g.gate },
    );
    await delay(150);
    const t0 = Date.now();
    g.request();
    const r = await p;
    assert.ok(Date.now() - t0 < 3000, '插入后 task_wait 应立即让路返回');
    assert.match(r.stdout, /a message was inserted; stopped waiting/);
    assert.match(r.stdout, new RegExp(`${t.id} \\(exec\\) running`));
    tasks.finish(t.id, 'done', { exitCode: 0 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Reactor 集成：插入让路 → 在途 exec 转后台 → 步边界消费插入行注入当前轮', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-promote-reactor-'));
  try {
    const g = makeGate();
    const model = new ScriptedAdapter([
      JSON.stringify({ tool: 'exec', input: { command: 'echo started > ready.txt && sleep 30', purpose: 'long job' } }),
      JSON.stringify({ done: true, reply: 'reacted to inserted message' }),
    ]);
    const h = new Harness({ root, mode: 'full-access', model, learnSkills: false, promote: g.gate });
    h.steerSource = () => {
      if (!g.gate.pending()) return [];
      g.clear();
      return [{ text: 'INSERTED_STEER_TEXT' }];
    };
    const p = h.reactor.run({ goal: 'long task' }, { maxSteps: 5 });
    await waitFor(() => fs.existsSync(path.join(root, 'ready.txt')));
    g.request();
    const r = await p;
    assert.equal(r.done, true, '主链应正常收尾');
    assert.equal(r.reply, 'reacted to inserted message');
    assert.ok(
      r.steps.some((s) => s.action === 'task' && s.observation.includes('INSERTED_STEER_TEXT')),
      '插入行应在下一步边界作为 task 链行注入当前轮',
    );
    const bg = h.tasks.list().find((t) => t.kind === 'exec');
    assert.ok(bg !== undefined && bg.status === 'running', '原前台 exec 已转后台 running');
    assert.ok(
      r.steps.some((s) => s.action === 'tool-result' && s.observation.includes('moved to background (user inserted a message)')),
      '工具观察行承载转后台回执',
    );
    bg.stop?.();
    await waitFor(() => h.tasks.get(bg.id)?.status !== 'running');
  } finally {
    // best-effort cleanup: 停掉可能遗留的任务再删目录（win32 cwd 占用）
    await rmTree(root);
  }
});
