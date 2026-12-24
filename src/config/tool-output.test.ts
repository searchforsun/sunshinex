import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolOutputLimit, toolOutputPreview } from './tool-output';
import { TOOL_OUTPUT_LIMIT_DEFAULT, TOOL_OUTPUT_PREVIEW_DEFAULT } from './tool-output-limits';

test('工具输出阈值配置：缺省 30000/6000，settings env 可覆盖', () => {
  assert.equal(toolOutputLimit({}), TOOL_OUTPUT_LIMIT_DEFAULT);
  assert.equal(toolOutputPreview({}), TOOL_OUTPUT_PREVIEW_DEFAULT);
  assert.equal(toolOutputLimit({ SUNSHINEX_TOOL_OUTPUT_LIMIT: '120000' }), 120000);
  assert.equal(toolOutputPreview({ SUNSHINEX_TOOL_OUTPUT_PREVIEW: '12000' }), 12000);
});

test('工具输出阈值配置：非法值 fail-fast 带槽名', () => {
  for (const bad of ['0', '-1', '1.5', 'abc']) {
    assert.throws(
      () => toolOutputLimit({ SUNSHINEX_TOOL_OUTPUT_LIMIT: bad }),
      /Invalid SUNSHINEX_TOOL_OUTPUT_LIMIT/,
    );
    assert.throws(
      () => toolOutputPreview({ SUNSHINEX_TOOL_OUTPUT_PREVIEW: bad }),
      /Invalid SUNSHINEX_TOOL_OUTPUT_PREVIEW/,
    );
  }
});
