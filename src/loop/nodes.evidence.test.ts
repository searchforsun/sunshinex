import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveExecEvidence } from './nodes';

/**
 * Judge 客观证据派生纯函数（批三,spec 2026-12-14-dynamic-prompt-slots §6）：本轮 Reactor 步记录
 * 中 exec 调用行与紧随 tool-result 观察行配对（确定性派生,无模型参与）；非 exec 工具不入证；
 * 无 exec 步=undefined（判据 prompt 不插节）；行长 400/总长 4000 双帽。
 */

const call = (obs: string) => ({ step: 1, action: 'tool-call' as const, observation: obs });
const result = (obs: string) => ({ step: 2, action: 'tool-result' as const, observation: obs });

test('exec 调用与紧随 result 配对入证;非 exec 工具(grep/read)不入证', () => {
  const ev = deriveExecEvidence([
    call('[tool] grep {"pattern":"x"}'),
    result('match at line 3'),
    call('[tool] exec {"cmd":"pnpm test"}'),
    result('42 passing'),
  ]);
  assert.ok(ev !== undefined);
  assert.ok(ev.includes('[tool] exec {"cmd":"pnpm test"}'), 'exec 命令行入证');
  assert.ok(ev.includes('42 passing'), '紧随 result 观察行入证');
  assert.ok(!ev.includes('grep'), '非 exec 工具不入证');
  assert.ok(!ev.includes('match at line 3'), '非 exec 的 result 不入证');
});

test('无 exec 步/空历史/undefined → undefined(判据 prompt 不插节)', () => {
  assert.equal(deriveExecEvidence(undefined), undefined);
  assert.equal(deriveExecEvidence([]), undefined);
  assert.equal(deriveExecEvidence([call('[tool] read {"path":"a.ts"}'), result('const x = 1')]), undefined);
});

test('exec 与 result 的配对按序吸收:phase/其他动作行不打断配对', () => {
  const ev = deriveExecEvidence([
    { step: 1, action: 'phase', observation: 'running tests' },
    call('[tool] exec {"cmd":"pnpm build"}'),
    { step: 3, action: 'env', observation: 'workdir aligned' },
    result('built ok'),
  ]);
  assert.ok(ev !== undefined);
  assert.ok(ev.includes('built ok'), '中间杂行不吸收配对');
});

test('行长 400 帽与总长 4000 帽', () => {
  const long = 'x'.repeat(1000);
  const ev = deriveExecEvidence([call('[tool] exec {"cmd":"a"}'), result(long)]);
  assert.ok(ev !== undefined);
  const resultLine = ev.split('\n').find((l) => l.startsWith('  → '))!;
  assert.ok(resultLine.length <= 410, `行截断 400+前缀,实得 ${resultLine.length}`);

  const rows = [];
  for (let i = 0; i < 30; i++) rows.push(call(`[tool] exec {"cmd":"c${i}"}`), result('y'.repeat(200)));
  const ev2 = deriveExecEvidence(rows);
  assert.ok(ev2 !== undefined && ev2.length <= 4020, `总长 4000 帽+省略尾行,实得 ${ev2?.length}`);
  assert.ok(ev2!.includes('(truncated)'), '截断尾标在场');
});
