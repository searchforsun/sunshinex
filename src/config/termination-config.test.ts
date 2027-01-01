import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  reactorMaxStepsEnv,
  loopIterationsEnv,
  graphNodesEnv,
  mainTokenCapEnv,
  subagentTokenCapEnv,
  contextWindowTokens,
  CONTEXT_WINDOW_DEFAULT,
  resolveRunWindow,
  modelTimeoutMsEnv,
  maxTeammatesEnv,
  compactionThreshold,
  compactionReserveFromThreshold,
  COMPACTION_THRESHOLD_DEFAULT,
  COMPACTION_THRESHOLD_MIN,
  COMPACTION_THRESHOLD_MAX,
  wakeMaxChainEnv,
  WAKE_MAX_CHAIN_DEFAULT,
  externalSessionCapEnv,
  externalSessionTtlMsEnv,
  externalCancelGraceMsEnv,
  externalProbeTimeoutMsEnv,
  externalDeadlineMsEnv,
  externalRunDeadlineAt,
  teammateTaskTimeoutMsEnv,
  externalRegistryFetchTimeoutMsEnv,
} from './termination-config';

test('未设/空串回 undefined，消费点取内置缺省', () => {
  assert.equal(reactorMaxStepsEnv({}), undefined);
  assert.equal(reactorMaxStepsEnv({ SUNSHINEX_MAX_STEPS: '  ' }), undefined);
  assert.equal(loopIterationsEnv({}), undefined);
  assert.equal(graphNodesEnv({}), undefined);
  assert.equal(mainTokenCapEnv({}), undefined);
  assert.equal(mainTokenCapEnv({ SUNSHINEX_MAX_TOKENS: '0' }), undefined, '0 表示不限制');
  assert.equal(subagentTokenCapEnv({}), undefined);
  assert.equal(subagentTokenCapEnv({ SUNSHINEX_SUBAGENT_TOKEN_CAP: '0' }), undefined, '0 表示不限制');
  assert.equal(wakeMaxChainEnv({}), undefined);
});

test('合法正整数生效', () => {
  assert.equal(reactorMaxStepsEnv({ SUNSHINEX_MAX_STEPS: '120' }), 120);
  assert.equal(loopIterationsEnv({ SUNSHINEX_MAX_LOOP_ITERATIONS: '300' }), 300);
  assert.equal(graphNodesEnv({ SUNSHINEX_MAX_GRAPH_NODES: '2500' }), 2500);
  assert.equal(mainTokenCapEnv({ SUNSHINEX_MAX_TOKENS: '2000000' }), 2_000_000);
  assert.equal(subagentTokenCapEnv({ SUNSHINEX_SUBAGENT_TOKEN_CAP: '500000' }), 500_000);
  assert.equal(wakeMaxChainEnv({ SUNSHINEX_MAX_WAKE_CHAIN: '25' }), 25);
});

test('零/负/小数/非法文本 fail-fast 抛错且 message 带槽名', () => {
  for (const bad of ['0', '-1', '2.5', 'abc']) {
    assert.throws(() => reactorMaxStepsEnv({ SUNSHINEX_MAX_STEPS: bad }), /SUNSHINEX_MAX_STEPS/);
  }
  assert.throws(
    () => loopIterationsEnv({ SUNSHINEX_MAX_LOOP_ITERATIONS: 'x' }),
    /SUNSHINEX_MAX_LOOP_ITERATIONS/,
  );
  assert.throws(
    () => graphNodesEnv({ SUNSHINEX_MAX_GRAPH_NODES: '0' }),
    /SUNSHINEX_MAX_GRAPH_NODES/,
  );
  assert.throws(
    () => subagentTokenCapEnv({ SUNSHINEX_SUBAGENT_TOKEN_CAP: '-5' }),
    /SUNSHINEX_SUBAGENT_TOKEN_CAP/,
  );
  assert.throws(() => mainTokenCapEnv({ SUNSHINEX_MAX_TOKENS: '-1' }), /SUNSHINEX_MAX_TOKENS/);
  assert.throws(() => wakeMaxChainEnv({ SUNSHINEX_MAX_WAKE_CHAIN: '2.5' }), /SUNSHINEX_MAX_WAKE_CHAIN/);
});

test('WAKE_MAX_CHAIN_DEFAULT=10：控制器缺省与提示词行缺省同源单点（session/wake.ts 双宿常量由 sunx-charter.test 跨层钉）', () => {
  assert.equal(WAKE_MAX_CHAIN_DEFAULT, 10);
});

test('resolveRunWindow：当前模型窗口 > SUNSHINEX_CONTEXT_WINDOW > 200k 缺省（run 级窗口解析单点）', () => {
  const prev = process.env.SUNSHINEX_CONTEXT_WINDOW;
  try {
    delete process.env.SUNSHINEX_CONTEXT_WINDOW;
    assert.equal(contextWindowTokens(), CONTEXT_WINDOW_DEFAULT, 'env 未配置回 200k');
    assert.equal(resolveRunWindow(), CONTEXT_WINDOW_DEFAULT, '无适配器回 200k');
    assert.equal(resolveRunWindow({ contextWindow: 128000 }), 128000, '适配器窗口优先');
    assert.equal(resolveRunWindow({ contextWindow: -1 }), CONTEXT_WINDOW_DEFAULT, '非法窗口视同未配置（防御）');
    assert.equal(resolveRunWindow({ contextWindow: Number.NaN }), CONTEXT_WINDOW_DEFAULT, 'NaN 视同未配置');
    process.env.SUNSHINEX_CONTEXT_WINDOW = '1000000';
    assert.equal(resolveRunWindow(), 1_000_000, 'env 生效');
    assert.equal(resolveRunWindow({ contextWindow: 128000 }), 128000, '适配器窗口仍优先于 env');
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_CONTEXT_WINDOW;
    else process.env.SUNSHINEX_CONTEXT_WINDOW = prev;
  }
});

// ── J9b 迁入（2026-10-04 自 runtime.ts 随迁归口）：表值钉权威源在此 ──
test('modelTimeoutMsEnv：正整数生效；未设/空串/非正整数静默忽略回缺省（600s 内建）——刻意不并入 fail-fast 族', () => {
  assert.equal(modelTimeoutMsEnv({}), undefined);
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: '' }), undefined);
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: '  ' }), undefined);
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: 'abc' }), undefined);
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: '-5' }), undefined);
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: '0' }), undefined, '零同非正整数回缺省（fail-fast 族抛错、本旋钮静默）');
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: '300.5' }), undefined);
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: '30000' }), 30000);
  assert.equal(modelTimeoutMsEnv({ SUNSHINEX_MODEL_TIMEOUT_MS: ' 30000 ' }), 30000, '首尾空白容差同族口径');
});

// ── teammate 数量帽（2026-10-06 用户实机「4 太少」提额）：表值钉权威源在此 ──
test('maxTeammatesEnv：正整数生效；未设/空 = 缺省 8；零/负/非法 fail-fast 带槽名', () => {
  assert.equal(maxTeammatesEnv({}), 8);
  assert.equal(maxTeammatesEnv({ SUNSHINEX_MAX_TEAMMATES: '' }), 8);
  assert.equal(maxTeammatesEnv({ SUNSHINEX_MAX_TEAMMATES: '12' }), 12);
  assert.throws(() => maxTeammatesEnv({ SUNSHINEX_MAX_TEAMMATES: '0' }), /SUNSHINEX_MAX_TEAMMATES/);
  assert.throws(() => maxTeammatesEnv({ SUNSHINEX_MAX_TEAMMATES: 'abc' }), /SUNSHINEX_MAX_TEAMMATES/);
});

// ── 上下文压缩阈值（原硬编码 window/5 的同义变量化，用户口径「一个数超过就压」）：表值钉权威源在此 ──
test('compactionThreshold：未设/空串回缺省 80；[10,95] 整数生效；越界/非整数 fail-fast 带槽名', () => {
  assert.equal(compactionThreshold({}), COMPACTION_THRESHOLD_DEFAULT);
  assert.equal(compactionThreshold({ SUNSHINEX_COMPACTION_THRESHOLD: '' }), COMPACTION_THRESHOLD_DEFAULT);
  assert.equal(compactionThreshold({ SUNSHINEX_COMPACTION_THRESHOLD: '  ' }), COMPACTION_THRESHOLD_DEFAULT);
  assert.equal(compactionThreshold({ SUNSHINEX_COMPACTION_THRESHOLD: '60' }), 60);
  assert.equal(compactionThreshold({ SUNSHINEX_COMPACTION_THRESHOLD: '10' }), COMPACTION_THRESHOLD_MIN, '下边界生效');
  assert.equal(compactionThreshold({ SUNSHINEX_COMPACTION_THRESHOLD: '95' }), COMPACTION_THRESHOLD_MAX, '上边界生效');
  for (const bad of ['9', '96', '80.5', 'abc', '-20']) {
    assert.throws(() => compactionThreshold({ SUNSHINEX_COMPACTION_THRESHOLD: bad }), /SUNSHINEX_COMPACTION_THRESHOLD/);
  }
  assert.equal(compactionReserveFromThreshold(80), 0.2, '阈值 80 → reserve 占比 0.2（缺省与历史硬编码等价）');
  assert.equal(compactionReserveFromThreshold(50), 0.5);
});

// ── 外部会话环境槽（external-acp spec §6.5）：表值钉权威源在此 ──
test('external 会话环境槽:cap 12 / ttl 30min / cancel grace 5s 缺省与非法归缺省', () => {
  assert.equal(externalSessionCapEnv({}), 12);
  assert.equal(externalSessionCapEnv({ SUNSHINEX_EXTERNAL_SESSION_CAP: '4' }), 4);
  assert.equal(externalSessionCapEnv({ SUNSHINEX_EXTERNAL_SESSION_CAP: 'abc' }), 12);
  assert.equal(externalSessionCapEnv({ SUNSHINEX_EXTERNAL_SESSION_CAP: '0' }), 12);
  assert.equal(externalSessionTtlMsEnv({}), 30 * 60_000);
  assert.equal(externalSessionTtlMsEnv({ SUNSHINEX_EXTERNAL_SESSION_TTL_MS: '1000' }), 1000);
  assert.equal(externalSessionTtlMsEnv({ SUNSHINEX_EXTERNAL_SESSION_TTL_MS: '-1' }), 30 * 60_000);
  assert.equal(externalCancelGraceMsEnv({}), 5000);
  assert.equal(externalCancelGraceMsEnv({ SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS: '250' }), 250);
  assert.equal(externalCancelGraceMsEnv({ SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS: 'x' }), 5000);
});

// ── 外置智能体动态超时槽（probe 15s / deadline 30min / teammate 30min / registry 5s）+ deadline 决议 ──
test('外置智能体动态超时槽：缺省与正整数覆盖、非法归缺省；externalRunDeadlineAt 显式/父预算取较早', () => {
  assert.equal(externalProbeTimeoutMsEnv({}), 15_000);
  assert.equal(externalProbeTimeoutMsEnv({ SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS: '8000' }), 8000);
  assert.equal(externalProbeTimeoutMsEnv({ SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS: 'bad' }), 15_000);
  assert.equal(externalProbeTimeoutMsEnv({ SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS: '0' }), 15_000);
  assert.equal(externalDeadlineMsEnv({}), 30 * 60_000);
  assert.equal(externalDeadlineMsEnv({ SUNSHINEX_EXTERNAL_DEADLINE_MS: '60000' }), 60000);
  assert.equal(externalDeadlineMsEnv({ SUNSHINEX_EXTERNAL_DEADLINE_MS: '-1' }), 30 * 60_000);
  const now = 1_000_000;
  assert.equal(externalRunDeadlineAt(undefined, undefined, now), now + 30 * 60_000, '全缺省=now+30min');
  assert.equal(externalRunDeadlineAt(5000, undefined, now), now + 5000, '显式 timeoutMs 生效');
  assert.equal(externalRunDeadlineAt(undefined, 500, now), 500, '无显式时父预算优先');
  assert.equal(externalRunDeadlineAt(5000, now + 1000, now), now + 1000, '显式与父预算取较早（父预算更早）');
  assert.equal(externalRunDeadlineAt(5000, now + 9000, now), now + 5000, '显式与父预算取较早（显式更早）');
  assert.equal(teammateTaskTimeoutMsEnv({}), 30 * 60_000);
  assert.equal(teammateTaskTimeoutMsEnv({ SUNSHINEX_TEAMMATE_TASK_TIMEOUT_MS: '45000' }), 45000);
  assert.equal(teammateTaskTimeoutMsEnv({ SUNSHINEX_TEAMMATE_TASK_TIMEOUT_MS: 'x' }), 30 * 60_000);
  assert.equal(externalRegistryFetchTimeoutMsEnv({}), 5000);
  assert.equal(externalRegistryFetchTimeoutMsEnv({ SUNSHINEX_EXTERNAL_REGISTRY_FETCH_TIMEOUT_MS: '9000' }), 9000);
  assert.equal(externalRegistryFetchTimeoutMsEnv({ SUNSHINEX_EXTERNAL_REGISTRY_FETCH_TIMEOUT_MS: '-3' }), 5000);
});
