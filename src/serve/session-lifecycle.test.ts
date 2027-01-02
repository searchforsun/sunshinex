import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionIn } from './session-lifecycle';

test('createSessionIn:remote root 遇连接池未装配 → INVALID_STATE,错误文案恒英文单语(§14 工具回执/GUI 400 同串面)', () => {
  const io = { sessions: new Map() } as never;
  const r = createSessionIn(io, 'ssh://host/srv/proj');
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'INVALID_STATE', '统一错误码面(工具回执/GUI 400 同源)');
  assert.match(r.error.message, /remote pool not wired/, '换回中文文案即红');
});
