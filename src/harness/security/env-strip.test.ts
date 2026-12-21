// src/harness/security/env-strip.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childEnvOf, isStrippedEnvName, strippedEnvKeys, SUNSHINEX_PASSTHROUGH } from './env-strip';

test('凭据形态三后缀大小写不敏感剥离', () => {
  assert.equal(isStrippedEnvName('ANTHROPIC_API_KEY'), true);
  assert.equal(isStrippedEnvName('aws_session_token'), true);
  assert.equal(isStrippedEnvName('MY_SERVICE_SECRET'), true);
  assert.equal(isStrippedEnvName('GH_TOKEN'), true);
});

test('非凭据形态不剥（工具链依赖全保）', () => {
  assert.equal(isStrippedEnvName('PATH'), false);
  assert.equal(isStrippedEnvName('JAVA_HOME'), false);
  assert.equal(isStrippedEnvName('MSYSTEM'), false);
  assert.equal(isStrippedEnvName('KEY_PATH'), false); // 后缀不在集内（_PATH ≠ _KEY）
  assert.equal(isStrippedEnvName('TOKEN_FILE'), false);
});

test('SUNSHINEX_* 剥离 + passthrough 白名单豁免', () => {
  assert.equal(isStrippedEnvName('SUNSHINEX_SANDBOX'), true);
  assert.equal(isStrippedEnvName('SUNSHINEX_DATA_DIR'), true);
  SUNSHINEX_PASSTHROUGH.add('SUNSHINEX_DATA_DIR');
  try {
    assert.equal(isStrippedEnvName('SUNSHINEX_DATA_DIR'), false);
    assert.equal(isStrippedEnvName('sunshinex_data_dir'), false); // 大小写不敏感豁免
  } finally {
    SUNSHINEX_PASSTHROUGH.delete('SUNSHINEX_DATA_DIR'); // 恢复首版零条
  }
});

test('childEnvOf 全量形态：剥者不现、余者保值保键', () => {
  const out = childEnvOf({ PATH: '/bin', MY_API_KEY: 'k', SUNSHINEX_MODEL: 'm', HOME: '/h' });
  assert.deepEqual(out, { PATH: '/bin', HOME: '/h' });
});

test('childEnvOf 跳过 undefined 值', () => {
  const out = childEnvOf({ A: undefined, B: '1' } as NodeJS.ProcessEnv);
  assert.deepEqual(out, { B: '1' });
});

test('strippedEnvKeys 只出名不出值、排序稳定', () => {
  const names = strippedEnvKeys({ ZZ_TOKEN: 'v', AA_API_KEY: 'v', PATH: '/bin' });
  assert.deepEqual(names, ['AA_API_KEY', 'ZZ_TOKEN']);
});
