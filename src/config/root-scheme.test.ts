import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRemoteRoot, parseRemoteRoot, remoteRootOf } from './root-scheme';

test('ssh:// 谓词与解析', () => {
  assert.equal(isRemoteRoot('D:\\proj'), false);
  assert.equal(isRemoteRoot('ssh://01HX/proj'), true);
  const p = parseRemoteRoot('ssh://01HX/home/u/my%20proj');
  assert.deepEqual(p, { hostId: '01HX', path: '/home/u/my proj' });
});
test('拼装 roundtrip(路径含斜杠/空格/Unicode)', () => {
  const r = remoteRootOf('01HX', '/home/u/我的 项目');
  assert.equal(parseRemoteRoot(r).path, '/home/u/我的 项目');
});
