import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTunnelToken } from './expose-input';

test('extractTunnelToken 提取整条安装命令中的 eyJ token / 原样保留裸 token', () => {
  const raw = 'cloudflared-windows-amd64.exe service install eyJhIjoiNDE3In0_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  assert.equal(extractTunnelToken(raw), 'eyJhIjoiNDE3In0_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  assert.equal(extractTunnelToken('  shorttoken  '), 'shorttoken');
});
