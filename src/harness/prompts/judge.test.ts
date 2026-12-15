import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildJudgePrompt, JUDGE_TOOLS } from './judge';

/**
 * 判据裁决 prompt（批三 Judge 证据接缝,spec 2026-12-14-dynamic-prompt-slots §6）：
 * 两态快照锚——无 evidence 输出与既有四行逐字节相同（批一/批二基线）；有 evidence 在 reply 行与
 * 准则行之间插 `Objective execution evidence (system-derived):` 一节；空白 evidence=不插节。
 * submit_verdict 契约不变锚：tools 面三值出牌形状批三前后零变化。
 */

const GOLDEN_NO_EVIDENCE = [
  'You are the acceptance judge. Goal: G1',
  'Execution reply (evidence): did the thing',
  'Acceptance criterion c1: desc one',
  'Call submit_verdict exactly once with your verdict.',
].join('\n');

test('无 evidence:prompt 与既有四行基线逐字节相同（两态锚·无态）', () => {
  assert.equal(buildJudgePrompt({ id: 'c1', desc: 'desc one' }, 'G1', 'did the thing'), GOLDEN_NO_EVIDENCE);
});

test('空白/缺省 evidence 同样不插节（trim 判据）', () => {
  const expected = buildJudgePrompt({ id: 'c1', desc: 'desc one' }, 'G1', 'did the thing');
  assert.equal(buildJudgePrompt({ id: 'c1', desc: 'desc one' }, 'G1', 'did the thing', ''), expected);
  assert.equal(buildJudgePrompt({ id: 'c1', desc: 'desc one' }, 'G1', 'did the thing', '   \n  '), expected);
});

test('有 evidence:reply 行与准则行之间插 Objective execution evidence 节（两态锚·有态）', () => {
  const got = buildJudgePrompt({ id: 'c1', desc: 'desc one' }, 'G1', 'did the thing', '[tool] exec {"cmd":"pnpm test"}\n  → 42 passing');
  const expected = [
    'You are the acceptance judge. Goal: G1',
    'Execution reply (evidence): did the thing',
    'Objective execution evidence (system-derived):',
    '[tool] exec {"cmd":"pnpm test"}\n  → 42 passing',
    'Acceptance criterion c1: desc one',
    'Call submit_verdict exactly once with your verdict.',
  ].join('\n');
  assert.equal(got, expected);
});

test('submit_verdict 契约不变锚:单工具、三值 enum、required 三键批三前后零变化', () => {
  assert.equal(JUDGE_TOOLS.length, 1);
  const fn = JUDGE_TOOLS[0]!.function;
  assert.equal(fn.name, 'submit_verdict');
  const params = fn.parameters as { required: string[]; properties: Record<string, { enum?: string[] }> };
  assert.deepEqual(params.required, ['passed', 'verdict', 'evidence']);
  assert.deepEqual(params.properties.verdict?.enum, ['met', 'not-yet', 'impossible']);
});
