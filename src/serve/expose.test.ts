import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generateExposeToken, verifyExposeToken, loadExposeState, saveExposeState, EXPOSE_COOKIE, isTunnelRequest,
} from './expose';

/**
 * 远程暴露原语单测（Task 1，brief: .superpowers/sdd/2026-11-29-remote-expose/task-1-brief.md）:
 * token 生成/校验面 + expose-state.json 持久化面 + cf-ray 隧道识别面。
 */

describe('expose token', () => {
  it('生成 256bit base64url token 且校验正确', () => {
    const t = generateExposeToken();
    assert.match(t, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(verifyExposeToken(t, t), true);
    assert.equal(verifyExposeToken(t + 'x', t), false); // 变体拒绝
    assert.equal(verifyExposeToken('', t), false);
    assert.equal(verifyExposeToken('A'.repeat(43), 'B'.repeat(43)), false);
  });

  it('状态持久化往返 + 0600 + 无文件返回 undefined', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-'));
    assert.equal(loadExposeState(dir), undefined);
    const st = { enabled: true, token: 'abc', url: 'https://x.trycloudflare.com' };
    saveExposeState(dir, st);
    assert.deepEqual(loadExposeState(dir), st);
    const stateFile = join(dir, 'expose-state.json');
    // 0600: windows 上只断文件存在（权限位在 POSIX 分支断言）
    assert.equal(existsSync(stateFile), true);
    if (process.platform !== 'win32') {
      assert.equal(statSync(stateFile).mode & 0o777, 0o600);
    }
  });

  it('cookie 常量与隧道识别', () => {
    assert.equal(EXPOSE_COOKIE, 'sx_expose');
    assert.equal(isTunnelRequest({ 'cf-ray': ['x'] }), true);
    assert.equal(isTunnelRequest({ host: '127.0.0.1' }), false);
  });
});
