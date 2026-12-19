import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, fail } from '../../result';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { ExternalAgentRunner, ExternalRunRequest } from './runner';
import { makeExternalRunnerExecutor } from './taskboard-adapter';

const spec = (over: Partial<ExternalAgentSpec> = {}): ExternalAgentSpec => ({
  id: 'cc-1',
  name: 'Claude Code',
  transport: 'cli',
  command: 'claude',
  args: ['-p', '--output-format', 'stream-json', '--verbose'],
  dialect: 'claude-stream-json',
  enabled: true,
  ...over,
});

function fakeRunner(specs: ExternalAgentSpec[], runImpl?: (req: ExternalRunRequest) => Promise<ReturnType<typeof ok<{ reply: string; tokens: number }>> | ReturnType<typeof fail>>): ExternalAgentRunner & { reqs: ExternalRunRequest[] } {
  const fake = {
    reqs: [] as ExternalRunRequest[],
    enabledIds: () => specs.map((s) => s.id),
    resolve: (id: string) => specs.find((s) => s.id === id),
    run: async (req: ExternalRunRequest) => {
      fake.reqs.push(req);
      return runImpl !== undefined ? runImpl(req) : ok({ reply: 'done', tokens: 4 });
    },
  };
  return fake as unknown as ExternalAgentRunner & { reqs: ExternalRunRequest[] };
}

test('legacy external-cli 任务 -> 统一 runner(配置的 Claude stream-json 条目;prompt/deadline/label 直映)', async () => {
  const runner = fakeRunner([spec({ id: 'codex-1', command: 'codex', dialect: 'codex-jsonl' }), spec()]);
  const exec = makeExternalRunnerExecutor(runner);
  const r = await exec.run({ id: 'task_1', title: 'A', spec: 'do A' }, { deadlineAt: 12345 });
  assert.deepEqual(r, { ok: true, reply: 'done', tokens: 4 });
  const req = runner.reqs[0]!;
  assert.equal(req.id, 'cc-1');
  assert.equal(req.label, 'external-task_1');
  assert.equal(req.prompt, 'Task task_1: A\ndo A');
  assert.equal(req.deadlineAt, 12345);
  assert.ok(req.signal !== undefined);
});

test('stop(taskId) 触发 abort signal;失败透传 runner 消息', async () => {
  let captured: ExternalRunRequest | undefined;
  const runner = fakeRunner([spec()], async (req) => {
    captured = req;
    await new Promise<void>((res) => req.signal?.addEventListener('abort', () => res(), { once: true }));
    return fail('EXTERNAL', 'aborted');
  });
  const exec = makeExternalRunnerExecutor(runner);
  const p = exec.run({ id: 'task_2', title: 'B', spec: 'b' }, { deadlineAt: 99999 });
  await new Promise((r) => setImmediate(r));
  assert.equal(captured?.signal?.aborted, false);
  exec.stop?.('task_2');
  assert.equal(captured?.signal?.aborted, true);
  const r = await p;
  assert.deepEqual(r, { ok: false, reply: 'aborted', tokens: 0 });
});

test('无 Claude stream-json 条目 -> 明确报错(不静默乱选)', async () => {
  const runner = fakeRunner([spec({ id: 'codex-1', command: 'codex', dialect: 'codex-jsonl' })]);
  const exec = makeExternalRunnerExecutor(runner);
  const r = await exec.run({ id: 'task_3', title: 'C', spec: 'c' }, { deadlineAt: 1 });
  assert.equal(r.ok, false);
  assert.match(r.reply, /Claude Code external agent/);
  assert.equal(runner.reqs.length, 0);
});
