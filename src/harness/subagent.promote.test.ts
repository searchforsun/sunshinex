import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from './index';
import type { ModelAdapter } from '../model/adapter';
import type { PromoteGate } from '../types';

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
    await delay(20);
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

/** 可门控子智能体适配器：子任务首次模型调用挂起等 release（模拟长跑）；主链直接收束 */
function makeModel(): { model: ModelAdapter; childStarted: () => boolean; release: () => void } {
  let started = false;
  let releaseFn: (() => void) | undefined;
  const model: ModelAdapter = {
    provider: 'probe',
    async chat(req) {
      if (JSON.stringify(req.messages).includes('CHILD_PROMOTE_PROMPT')) {
        started = true;
        await new Promise<void>((resolve) => {
          releaseFn = resolve;
        });
        return { finish: 'stop', content: 'child conclusion alpha', toolCalls: [] };
      }
      return { finish: 'stop', content: 'main reply', toolCalls: [] };
    },
  };
  return { model, childStarted: () => started, release: () => releaseFn?.() };
}

test('前台 spawn 插入让路：在跑子智能体转后台，工具立即返回回执并落台账', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-promote-spawn-'));
  const m = makeModel();
  let h: Harness | undefined;
  try {
    h = new Harness({ root, mode: 'full-access', model: m.model, learnSkills: false });
    h.runner.attachParent(() => ({ maxSteps: 10 }));
    const g = makeGate();
    const p = h.tools.execute('spawn', { prompt: 'CHILD_PROMOTE_PROMPT', label: 'bg child' }, h.safety, g.gate);
    await waitFor(() => m.childStarted());
    const t0 = Date.now();
    g.request();
    const r = await p;
    assert.ok(r.ok, `spawn 应成功返回转后台回执：${JSON.stringify(r)}`);
    assert.match(r.value.stdout, /moved to background \(user inserted a message\)/);
    assert.ok(Date.now() - t0 < 5000, '插入后 spawn 工具应立即返回，不等子智能体结束');
    const taskId = /^(\S+) moved to background/.exec(r.value.stdout)![1]!;
    const task = h.tasks.get(taskId);
    assert.ok(task !== undefined, '台账登记后台子智能体任务');
    assert.equal(task!.kind, 'subagent');
    assert.equal(task!.status, 'running', '子智能体仍在后台运行');
    m.release();
    await waitFor(() => h!.tasks.get(taskId)?.status === 'done');
    const log = fs.readFileSync(task!.outputFilePath, 'utf8');
    assert.match(log, /\[moved to background: user inserted a message\]/);
    assert.match(log, /\[conclusion\] child conclusion alpha/);
  } finally {
    m.release();
    if (h !== undefined) {
      for (const t of h.tasks.list()) {
        if (t.status === 'running') {
          t.stop?.();
          h.tasks.finish(t.id, 'stopped');
        }
      }
    }
    await rmTree(root);
  }
});

test('前台 spawn 已处于插入待消费态：启动即后台化，不阻塞主循环', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-promote-spawn-pending-'));
  const m = makeModel();
  let h: Harness | undefined;
  try {
    h = new Harness({ root, mode: 'full-access', model: m.model, learnSkills: false });
    h.runner.attachParent(() => ({ maxSteps: 10 }));
    const g = makeGate();
    g.request();
    const t0 = Date.now();
    const r = await h.tools.execute('spawn', { prompt: 'CHILD_PROMOTE_PROMPT', label: 'bg child' }, h.safety, g.gate);
    assert.ok(r.ok);
    assert.match(r.value.stdout, /moved to background \(user inserted a message\)/);
    assert.ok(Date.now() - t0 < 5000, 'pending 态下 spawn 应立刻返回后台回执');
    const taskId = /^(\S+) moved to background/.exec(r.value.stdout)![1]!;
    assert.equal(h.tasks.get(taskId)?.status, 'running');
    m.release();
    await waitFor(() => h!.tasks.get(taskId)?.status === 'done');
  } finally {
    m.release();
    if (h !== undefined) {
      for (const t of h.tasks.list()) {
        if (t.status === 'running') {
          t.stop?.();
          h.tasks.finish(t.id, 'stopped');
        }
      }
    }
    await rmTree(root);
  }
});

test('前台 spawn 无插入：让路面在场仍走原同步返回路径（不产生后台任务）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-promote-spawn-normal-'));
  let h: Harness | undefined;
  try {
    const model: ModelAdapter = {
      provider: 'probe',
      async chat() {
        return { finish: 'stop', content: 'quick child result', toolCalls: [] };
      },
    };
    h = new Harness({ root, mode: 'full-access', model, learnSkills: false });
    h.runner.attachParent(() => ({ maxSteps: 10 }));
    const g = makeGate();
    const r = await h.tools.execute('spawn', { prompt: 'quick task', label: 'quick child' }, h.safety, g.gate);
    assert.ok(r.ok);
    assert.equal(r.value.stdout, 'quick child result');
    assert.equal(h.tasks.list().length, 0, '正常同步完成不登记后台任务');
  } finally {
    if (h !== undefined) h.runner.detachParent();
    await rmTree(root);
  }
});
