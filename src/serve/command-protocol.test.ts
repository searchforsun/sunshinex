import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandLineFromProtocol } from './session-commands';

/** 2026-12-10 用户裁定「命令显示成同样的 mdlink 协议，解析在系统层拦截」：只有整条消息
 *  锚定为单个 cmd 链接才当命令执行；正文里的命令引用不误触。 */
test('commandLineFromProtocol: 整条 cmd 链接 → 斜杠命令行（可带参数）', () => {
  assert.equal(commandLineFromProtocol('[Compact](cmd:compact)'), '/compact');
  assert.equal(commandLineFromProtocol('  [Status](cmd:status)  '), '/status');
  assert.equal(commandLineFromProtocol('[Compact](cmd:compact) focus on auth'), '/compact focus on auth');
});

test('commandLineFromProtocol: 非整条锚定/非法 name 不认（正文引用不误触）', () => {
  assert.equal(commandLineFromProtocol('看下 [Compact](cmd:compact) 这个'), null);
  assert.equal(commandLineFromProtocol('[x](cmd:)'), null);
  assert.equal(commandLineFromProtocol('[x](cmd:/status)'), null);
  assert.equal(commandLineFromProtocol('/compact'), null);
  assert.equal(commandLineFromProtocol('[x](team:abc)'), null);
});
