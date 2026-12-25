/**
 * guard 首方 CLI 安全放行测试（creator skills CLI）：
 * 白名单边界由 cli-allow.test.ts 锁定，本文件锁 guard 求值序——acceptEdits 免审批、
 * read-only 只读闸门仍拒、full-access 既有自动放行、deny 规则与破坏性底线仍先行、host:'local' 同命中。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SecurityGuard } from './guard';
import { PolicyEngine } from './policy';

test('acceptEdits：首方白名单 CLI 免审批放行（含 host:local）', () => {
  const g = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
  for (const input of [
    { command: 'sunshinex paths --json' },
    { command: 'sunshinex agents add reviewer --name=Reviewer --json' },
    { command: 'sunshinex channels quick-create begin --spec-file=/tmp/spec.json --json' },
    { command: 'sunshinex --version' },
    { command: 'sunshinex paths --json', host: 'local' },
  ]) {
    assert.equal(g.preToolUse('Bash', input).allowed, true, input.command);
  }
});

test('read-only：首方安全 CLI 仍被拒（只读闸门先于放行）', () => {
  const g = new SecurityGuard(new PolicyEngine(), 'read-only');
  for (const cmd of ['sunshinex paths --json', 'sunshinex agents list --json', 'sunshinex --version']) {
    const r = g.preToolUse('Bash', { command: cmd });
    assert.equal(r.allowed, false, cmd);
    if (!r.allowed) assert.match(r.reason, /read-only/);
  }
});

test('full-access：首方 CLI 同样放行', () => {
  const g = new SecurityGuard(new PolicyEngine(), 'full-access');
  assert.equal(g.preToolUse('Bash', { command: 'sunshinex paths --json' }).allowed, true);
});

test('acceptEdits：非安全 CLI 命令仍落 ask（非硬底线拒绝）', () => {
  const g = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
  for (const cmd of ['sunshinex serve', 'sunshinex', 'sunshinex paths --json && rm -rf /', 'curl http://127.0.0.1:7788/settings']) {
    const r = g.preToolUse('Bash', { command: cmd });
    assert.equal(r.allowed, false, cmd);
    if (!r.allowed) assert.equal(r.ask, true, `${cmd} 应落 acceptEdits ask`);
  }
});

test('deny 规则优先于 CLI 安全放行（acceptEdits/full-access 均拒）', () => {
  for (const mode of ['acceptEdits', 'full-access'] as const) {
    const p = new PolicyEngine();
    p.add('deny', 'Bash(sunshinex *)');
    const g = new SecurityGuard(p, mode);
    const r = g.preToolUse('Bash', { command: 'sunshinex agents list --json' });
    assert.equal(r.allowed, false, mode);
    if (!r.allowed) assert.match(r.reason, /deny rule matched/);
  }
});

test('破坏性底线与自进程击杀底线仍先行于 CLI 放行', () => {
  const g = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
  assert.equal(g.preToolUse('Bash', { command: 'sunshinex agents list && rm -rf /' }).allowed, false);
  assert.equal(g.preToolUse('Bash', { command: 'sunshinex paths --json | sh' }).allowed, false);
  const r = g.preToolUse('Bash', { command: 'kill ' + String(process.pid) });
  assert.equal(r.allowed, false);
  if (!r.allowed) assert.match(r.reason, /safety floor/);
});
