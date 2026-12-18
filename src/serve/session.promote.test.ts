import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SessionRuntime } from './session';
import { ScriptedAdapter } from '../model/adapter';

async function waitFor(pred: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 30));
  }
}

test('steerFront（GUI 点击插入）：在途 exec 转后台 + 插入行步边界注入当前轮', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-promote-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  let session: SessionRuntime | undefined;
  try {
    const model = new ScriptedAdapter([
      JSON.stringify({ tool: 'exec', input: { command: 'echo started > ready.txt && sleep 30', purpose: 'long job' } }),
      JSON.stringify({ done: true, reply: 'reacted to inserted message' }),
    ]);
    let seq = 0;
    let pidSeq = 0;
    session = new SessionRuntime({
      id: 's1',
      root: tmp,
      model,
      nextSeq: () => {
        seq += 1;
        return seq;
      },
      broadcast: () => {},
      mintPid: () => `pt${(pidSeq += 1)}`,
    });
    const submitted = session.submit('先跑长任务');
    assert.equal(submitted.ok, true);
    await waitFor(() => fs.existsSync(path.join(tmp, 'ready.txt')));
    session.steer('插入消息: 先看看日志');
    assert.equal(session.steerFront(0), true, '置首（插入）成功');
    await waitFor(() => session!.status() === 'idle');
    const chain = session.runtime.harness.context.chainView();
    assert.ok(
      chain.some((s) => s.action === 'task' && s.observation.includes('插入消息: 先看看日志')),
      '插入消息应作为 task 行进入当前轮会话链',
    );
    assert.ok(
      chain.some((s) => s.action === 'tool-result' && s.observation.includes('moved to background (user inserted a message)')),
      '原前台 exec 观察行应写明已转后台',
    );
    const bg = session.runtime.harness.tasks.list().find((t) => t.kind === 'exec');
    assert.ok(bg !== undefined && bg.status === 'running', '后台任务台账登记 running');
    bg.stop?.();
    await waitFor(() => session!.runtime.harness.tasks.get(bg.id)?.status !== 'running');
  } finally {
    if (session !== undefined) {
      for (const t of session.runtime.harness.tasks.list()) {
        if (t.status === 'running') {
          t.stop?.();
          session.runtime.harness.tasks.finish(t.id, 'stopped');
        }
      }
      await session.teardown();
    }
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* win32 收口后偶发目录锁，不挡断言 */
    }
  }
});
