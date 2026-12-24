import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { createToolOutputArchive } from './output-archive';
import { TOOL_OUTPUT_LIMIT_DEFAULT, TOOL_OUTPUT_PREVIEW_DEFAULT } from '../../config/tool-output-limits';
import { runWithSettingsEnv } from '../../config/settings';

function tmpdir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-archive-'));
}

test('超限输出截断为预览+路径提示，原文全文落盘 tool-outputs/', () => {
  const dir = tmpdir();
  const big = 'x'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT + 1);
  const archive = createToolOutputArchive(() => dir);
  const out = archive.fit('read', big);
  const m = out.match(/\[truncated · full output: (.+)\]/);
  assert.ok(m, '提示行含完整输出路径');
  const file = m[1];
  // 恢复路径纪律：落盘内容必须是原文全文（非 JSON 转义形态），模型 read 回即原文
  assert.equal(fs.readFileSync(file, 'utf8'), big);
  assert.ok(file.includes(path.join('tool-outputs', '')));
  assert.ok(file.endsWith('.txt'));
  assert.ok(out.startsWith('x'.repeat(TOOL_OUTPUT_PREVIEW_DEFAULT)));
});

test('恰好达到预算不截断（> 判定），未超限不触目录解析（惰性求值）', () => {
  let dirCalls = 0;
  const archive = createToolOutputArchive(() => {
    dirCalls++;
    return tmpdir();
  });
  const exact = 'y'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT);
  assert.equal(archive.fit('exec', exact), exact);
  assert.equal(dirCalls, 0);
});

test('落盘失败降级为纯截断提示，不向上抛', () => {
  const archive = createToolOutputArchive(
    () => tmpdir(),
    () => {
      throw new Error('disk full');
    },
  );
  const out = archive.fit('exec', 'z'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT + 5));
  assert.match(out, /\[truncated\]/);
  assert.ok(!out.includes('full output'));
});

test('阈值读取 settings env：toolOutputLimit/toolOutputPreview 覆盖默认，预览超上限时按上限钳制', () => {
  const dir1 = tmpdir();
  const archive1 = runWithSettingsEnv(
    { ...process.env, SUNSHINEX_TOOL_OUTPUT_LIMIT: '100', SUNSHINEX_TOOL_OUTPUT_PREVIEW: '20' },
    () => createToolOutputArchive(() => dir1),
  );
  const out1 = archive1.fit('read', 'q'.repeat(101));
  assert.ok(out1.startsWith('q'.repeat(20)), '按配置预览长度截断');
  assert.match(out1, /\[truncated · full output: /);

  const dir2 = tmpdir();
  const archive2 = runWithSettingsEnv(
    { ...process.env, SUNSHINEX_TOOL_OUTPUT_LIMIT: '100', SUNSHINEX_TOOL_OUTPUT_PREVIEW: '500' },
    () => createToolOutputArchive(() => dir2),
  );
  const out2 = archive2.fit('read', 'r'.repeat(101));
  assert.ok(out2.startsWith('r'.repeat(100)), '预览不得越过上限（钳制为上限）');
  assert.match(out2, /\[truncated · full output: /);
});

test('同实例序号递增：不同超限输入文件名不同且序号单调', () => {
  const dir = tmpdir();
  const archive = createToolOutputArchive(() => dir);
  const a = archive.fit('read', 'a'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT + 1));
  const b = archive.fit('read', 'b'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT + 1));
  const fa = a.match(/\[truncated · full output: (.+)\]/)![1];
  const fb = b.match(/\[truncated · full output: (.+)\]/)![1];
  assert.notEqual(fa, fb);
  assert.ok(path.basename(fa).startsWith('1-'));
  assert.ok(path.basename(fb).startsWith('2-'));
});
