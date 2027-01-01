// src/harness/external-agents/acp/ask.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../../i18n';
import type { AskUserAnswer, AskUserRequest, AskUserSeam } from '../../../types';
import { decidePermission, handleElicitation } from './ask';

setLanguage('en'); // 单测直跑不依赖 SUNSHINEX_LANGUAGE；t() 标签按 en 断言

const OPTS = [
  { optionId: 'r-once', name: 'Reject once', kind: 'reject_once' as const },
  { optionId: 'a-always', name: 'Allow always', kind: 'allow_always' as const },
  { optionId: 'a-once', name: 'Allow once', kind: 'allow_once' as const },
];

test('decidePermission: allow 优先 allow_once→allow_always→首个非 reject；deny 优先 reject_once→reject_always→cancelled；headless 按 deny', async () => {
  const allow = await decidePermission({ options: OPTS, policy: 'allow', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(allow, { outcome: { outcome: 'selected', optionId: 'a-once' } });
  const onlyAlways = await decidePermission({ options: [OPTS[1]!, OPTS[0]!], policy: 'allow', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(onlyAlways, { outcome: { outcome: 'selected', optionId: 'a-always' } });
  const fallback = await decidePermission({ options: [{ optionId: 'z', name: 'Z', kind: 'allow_once' }, OPTS[0]!], policy: 'allow', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(fallback, { outcome: { outcome: 'selected', optionId: 'z' } });

  const deny = await decidePermission({ options: OPTS, policy: 'deny', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(deny, { outcome: { outcome: 'selected', optionId: 'r-once' } });
  const onlyRejectAlways = await decidePermission({ options: [{ optionId: 'ra', name: 'RA', kind: 'reject_always' }], policy: 'deny', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(onlyRejectAlways, { outcome: { outcome: 'selected', optionId: 'ra' } });
  const none = await decidePermission({ options: [{ optionId: 'a', name: 'A', kind: 'allow_once' }], policy: 'deny', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(none, { outcome: { outcome: 'cancelled' } });

  const headless = await decidePermission({ options: OPTS, policy: 'ask', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(headless, { outcome: { outcome: 'selected', optionId: 'r-once' } }, 'seam 缺席按 deny');
});

test('decidePermission: ask 弹卡带 toolCall.title/agentName/askedBy，选中按 label 反查 optionId；dismissed/异常→cancelled', async () => {
  const seen: AskUserRequest[] = [];
  const ask: AskUserSeam = async (req) => {
    seen.push(req);
    return { type: 'selected', labels: ['Allow always'] };
  };
  const res = await decidePermission({
    options: OPTS,
    toolCall: { toolCallId: 'tc1', title: 'Edit a.ts' },
    policy: 'ask',
    ask,
    agentName: 'DeepSeek Harness',
    sessionLabel: 'L',
  });
  assert.deepEqual(res, { outcome: { outcome: 'selected', optionId: 'a-always' } });
  assert.equal(seen[0]!.question, 'External agent "DeepSeek Harness" requests permission: Edit a.ts');
  assert.deepEqual(seen[0]!.options.map((o) => o.label), ['Reject once', 'Allow always', 'Allow once'], '保持 agent 选项顺序');
  assert.deepEqual(seen[0]!.askedBy, { label: 'L' });
  assert.equal(seen[0]!.multiple, false);

  const dismissed: AskUserSeam = async () => ({ type: 'dismissed' });
  const d = await decidePermission({ options: OPTS, policy: 'ask', ask: dismissed, agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(d, { outcome: { outcome: 'cancelled' } }, 'dismissed → cancelled');
  const boom: AskUserSeam = async () => { throw new Error('seam failed'); };
  const b = await decidePermission({ options: OPTS, policy: 'ask', ask: boom, agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(b, { outcome: { outcome: 'cancelled' } }, 'seam 异常 → cancelled');
});

test('handleElicitation form: enum 单项直取值 / 多项弹卡、string 自定义、boolean Yes/No、array 多选、number 重问一次', async () => {
  const seen: AskUserRequest[] = [];
  const answers: AskUserAnswer[] = [];
  const ask: AskUserSeam = async (req) => {
    seen.push(req);
    const next = answers.shift();
    if (next === undefined) throw new Error('unexpected ask');
    return next;
  };
  const request = {
    sessionId: 's1',
    mode: 'form',
    message: 'Configure deploy',
    requestedSchema: {
      type: 'object',
      properties: {
        env: { type: 'string', title: 'Environment', enum: ['prod'] },
        region: { type: 'string', title: 'Region', oneOf: [{ const: 'us', title: 'US' }, { const: 'eu', title: 'EU' }] },
        note: { type: 'string', title: 'Note', description: 'optional memo' },
        dryRun: { type: 'boolean', title: 'Dry run?' },
        tags: { type: 'array', title: 'Tags', items: { type: 'string', enum: ['a', 'b', 'c'] } },
        retries: { type: 'integer', title: 'Retries' },
      },
    },
  } as unknown as Parameters<typeof handleElicitation>[0];
  answers.push(
    { type: 'selected', labels: ['EU'] },
    { type: 'custom', text: 'ship it' },
    { type: 'selected', labels: ['Yes'] },
    { type: 'selected', labels: ['a', 'c'] },
    { type: 'custom', text: 'abc' },
    { type: 'custom', text: '3' },
  );
  const res = await handleElicitation(request, { ask, sessionLabel: 'L' });
  assert.deepEqual(res, {
    action: 'accept',
    content: { env: 'prod', region: 'eu', note: 'ship it', dryRun: true, tags: ['a', 'c'], retries: 3 },
  });
  assert.equal(seen.length, 6, 'env 单项不弹卡，其余 6 字段逐字段弹卡（number 重试一次计入）');
  assert.match(seen[0]!.question, /Configure deploy/);
  assert.match(seen[0]!.question, /Region/);
  assert.deepEqual(seen[0]!.options, [{ label: 'US' }, { label: 'EU' }]);
  assert.deepEqual(seen[1]!.options, [{ label: 'Enter a value' }, { label: 'Other...' }], '自由文本按 allowCustom 合成');
  assert.equal(seen[1]!.customIndex, 1);
  assert.deepEqual(seen[2]!.options, [{ label: 'Yes' }, { label: 'No' }]);
  assert.equal(seen[3]!.multiple, true);
  assert.deepEqual(seen[3]!.options, [{ label: 'a' }, { label: 'b' }, { label: 'c' }]);
  assert.deepEqual(seen[0]!.askedBy, { label: 'L' });
});

test('handleElicitation: dismissed→cancel；>8 字段/不支持类型/number 两次非数字→decline；url 卡 accept/decline；headless→cancel', async () => {
  const cancelReq = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: { a: { type: 'string', title: 'A' }, b: { type: 'string', title: 'B' } } },
  } as unknown as Parameters<typeof handleElicitation>[0];
  const dismissed: AskUserSeam = async () => ({ type: 'dismissed' });
  assert.deepEqual(await handleElicitation(cancelReq, { ask: dismissed, sessionLabel: 'L' }), { action: 'cancel' });

  const tooMany = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, { type: 'string' }])) },
  } as unknown as Parameters<typeof handleElicitation>[0];
  assert.deepEqual(await handleElicitation(tooMany, { ask: dismissed, sessionLabel: 'L' }), { action: 'decline' });

  const unsupported = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: { obj: { type: 'object' } } },
  } as unknown as Parameters<typeof handleElicitation>[0];
  assert.deepEqual(await handleElicitation(unsupported, { ask: dismissed, sessionLabel: 'L' }), { action: 'decline' });

  let calls = 0;
  const badNum: AskUserSeam = async () => {
    calls += 1;
    return calls === 1 ? { type: 'custom', text: 'x' } : { type: 'dismissed' };
  };
  const numReq = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: { n: { type: 'number' } } },
  } as unknown as Parameters<typeof handleElicitation>[0];
  assert.deepEqual(await handleElicitation(numReq, { ask: badNum, sessionLabel: 'L' }), { action: 'cancel' }, '第二次 dismissed → cancel');

  const urlReq = { sessionId: 's1', mode: 'url', message: 'Sign in', elicitationId: 'e1', url: 'https://example.com/auth' } as unknown as Parameters<typeof handleElicitation>[0];
  const seen: AskUserRequest[] = [];
  const acceptUrl: AskUserSeam = async (req) => {
    seen.push(req);
    return { type: 'selected', labels: ['Done'] };
  };
  assert.deepEqual(await handleElicitation(urlReq, { ask: acceptUrl, sessionLabel: 'L' }), { action: 'accept' });
  assert.match(seen[0]!.question, /Sign in\nhttps:\/\/example\.com\/auth/);
  const declineUrl: AskUserSeam = async () => ({ type: 'selected', labels: ['Decline'] });
  assert.deepEqual(await handleElicitation(urlReq, { ask: declineUrl, sessionLabel: 'L' }), { action: 'decline' });
  assert.deepEqual(await handleElicitation(urlReq, { sessionLabel: 'L' }), { action: 'cancel' }, 'headless 无 seam → cancel');
});
