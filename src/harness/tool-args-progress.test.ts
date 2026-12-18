import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolArgsProgressOf } from './tool-args-progress';

// 生成期工具入参进度解析（呈现面瞬态）：原始 args 串上的转义态感知增量扫描。
// 判别力口径：换回「JSON.parse 完整闭合才可报」或「裸 indexOf 找键」（键名混入串值即误判）实现必红。

test('write 完整 args:path 闭包值 + content 行数(分隔符+尾段)', () => {
  const p = toolArgsProgressOf('write', '{"path":"docs/a.md","content":"line1\\nline2\\nline3"}');
  assert.deepEqual(p, { path: 'docs/a.md', lines: 3 });
});

test('流式中途(字符串未闭合):扫到哪算哪,path 闭合即报', () => {
  const p = toolArgsProgressOf('write', '{"path":"docs/a.md","content":"l1\\nl2\\nl3');
  assert.deepEqual(p, { path: 'docs/a.md', lines: 3 });
  // path 自身仍在流式(未闭串):path 不报,行数未开始也不报
  const p2 = toolArgsProgressOf('write', '{"path":"docs/a');
  assert.deepEqual(p2, {});
});

test('转义态感知:\\n 是字面反斜杠+n 不计行;\\u000a 等价换行', () => {
  // JSON 源串 "a\\nb" = 字面 a\nb(无换行):行数只来自尾段
  const lit = toolArgsProgressOf('write', '{"content":"a\\\\nb"}');
  assert.equal(lit.lines, 1);
  const uni = toolArgsProgressOf('write', '{"content":"a\\u000ab"}');
  assert.deepEqual(uni, { lines: 2 });
});

test('键名混入字符串值不误判(结构态机区分键位与值位)', () => {
  const p = toolArgsProgressOf('write', '{"content":"intro \\"path\\":\\"x\\" trap\\nbody"}');
  assert.equal(p.path, undefined, '值内 "path" 字样不得当键');
  assert.equal(p.lines, 2);
});

test('edit 走 newString 字段;字段未现不报行数', () => {
  const p = toolArgsProgressOf('edit', '{"path":"a.ts","oldString":"x","newString":"n1\\nn2"}');
  assert.deepEqual(p, { path: 'a.ts', lines: 2 });
  const early = toolArgsProgressOf('edit', '{"path":"a.ts","oldString":"x"');
  assert.deepEqual(early, { path: 'a.ts' });
});

test('非进度工具(read 等)恒空;键序无关(path 在后)', () => {
  assert.deepEqual(toolArgsProgressOf('read', '{"path":"a","content":"x\\ny"}'), {});
  const p = toolArgsProgressOf('write', '{"content":"a\\nb","path":"p.md"}');
  assert.deepEqual(p, { path: 'p.md', lines: 2 });
});

test('布尔/null 字面量值跳过不串位;空串值 0 行', () => {
  const p = toolArgsProgressOf('edit', '{"path":"a.ts","oldString":"x","replaceAll":true,"newString":""}');
  assert.deepEqual(p, { path: 'a.ts', lines: 0 });
});

test('Windows 路径反斜杠转义回放:\\\\ 不被吞(「C:Userssunshine」断路径回归钉)', () => {
  const p = toolArgsProgressOf('write', '{"path":"C:\\\\Users\\\\sunshine\\\\a.md","content":"l1"}');
  assert.equal(p.path, 'C:\\Users\\sunshine\\a.md');
  assert.equal(p.lines, 1);
  // 流式中途(路径已闭合、content 在途)同样带回放
  const mid = toolArgsProgressOf('write', '{"path":"C:\\\\Users\\\\sunshine\\\\a.md","content":"l1\\nl2');
  assert.equal(mid.path, 'C:\\Users\\sunshine\\a.md');
  assert.equal(mid.lines, 2);
});
