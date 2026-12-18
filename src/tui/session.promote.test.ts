import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SessionController } from './session';
import { ScriptedAdapter } from '../model/adapter';

async function waitFor(pred: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 30));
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
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}

test('队列面板 F 置首插入：在途 exec 转后台 + 插入行在步边界注入当前轮', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tui-promote-'));
  let ctrl: SessionController | undefined;
  try {
    const model = new ScriptedAdapter([
      JSON.stringify({ tool: 'exec', input: { command: 'echo started > ready.txt && sleep 30', purpose: 'long job' } }),
      JSON.stringify({ done: true, reply: 'reacted to inserted message' }),
    ]);
    ctrl = new SessionController({ root, model });
    const run = ctrl.submit('先跑长任务');
    await waitFor(() => fs.existsSync(path.join(root, 'ready.txt')));
    ctrl.submit('插入消息: 先看看日志');
    await waitFor(() => ctrl!.steeringPending() === 1);
    const t0 = Date.now();
    assert.equal(ctrl.queueMoveToFront(0), true, '队列置首成功');
    await run;
    assert.ok(Date.now() - t0 < 8000, '插入后应立即结束当前轮（原 exec 已转后台）');
    const chain = ctrl.runtime.harness.context.chainView();
    assert.ok(
      chain.some((s) => s.action === 'task' && s.observation.includes('插入消息: 先看看日志')),
      '插入消息应作为 task 行进入当前轮会话链',
    );
    assert.ok(
      chain.some((s) => s.action === 'tool-result' && s.observation.includes('moved to background (user inserted a message)')),
      '原前台 exec 的工具观察行应写明已转后台',
    );
    const bg = ctrl.runtime.harness.tasks.list().find((t) => t.kind === 'exec');
    assert.ok(bg !== undefined && bg.status === 'running', '后台任务台账登记 running');
    bg.stop?.();
    await waitFor(() => ctrl!.runtime.harness.tasks.get(bg.id)?.status !== 'running');
  } finally {
    if (ctrl !== undefined) {
      for (const t of ctrl.runtime.harness.tasks.list()) {
        if (t.status === 'running') {
          t.stop?.();
          ctrl.runtime.harness.tasks.finish(t.id, 'stopped');
        }
      }
      ctrl.dispose();
    }
    await rmTree(root);
  }
});
