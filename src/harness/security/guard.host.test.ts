/**
 * guard 审批机器身份测试（2026-12-09 远程会话本机访问）：
 * - exec 显式 `host:'local'` → 审批请求盖章 `req.host='local'`（GUI 卡「本机执行」徽标 / TUI 标题
 *   后缀的数据源）；
 * - 会话放行键随 host 分离：本机「总是放行」不跨机器复用——同一命令族在远程主机放行过，不等于
 *   宿主机替跑也放行（机器身份是安全参数不是显示参数）。
 * 模板沿 guard.asker.test.ts（脚本化 asker 三态断言）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SecurityGuard } from './guard';
import { PolicyEngine } from './policy';

function guardWithAsker(script: Array<'allow' | 'always' | 'deny'>): {
  g: SecurityGuard;
  seen: Array<{ kind: string; subject: string; host?: string }>;
} {
  const g = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
  const seen: Array<{ kind: string; subject: string; host?: string }> = [];
  g.setAsker(async (req) => {
    seen.push({ kind: req.kind, subject: req.subject, host: req.host });
    return script[seen.length - 1] ?? 'deny';
  });
  return { g, seen };
}

test("exec host:'local' 审批请求盖章 req.host（审批卡徽标数据源）", async () => {
  const { g, seen } = guardWithAsker(['allow']);
  const d = await g.preToolUseAsync('Bash', { command: 'python gen.py', host: 'local' });
  assert.equal(d.allowed, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.host, 'local');
  assert.equal(seen[0]?.subject, 'python gen.py');
  // 不带 host 的同命令不盖章（缺省臂不标记）
  const seenLen = seen.length;
  await g.preToolUseAsync('Bash', { command: 'python gen2.py' });
  assert.equal(seen.length, seenLen + 1);
  assert.equal(seen[seenLen]?.host, undefined);
});

test('会话放行键随 host 分离：本机「总是放行」不跨机器复用（同命令不带 host 再问一次）', async () => {
  const { g, seen } = guardWithAsker(['always', 'allow']);
  // ① host:'local' always → 键 'local:python'
  const d1 = await g.preToolUseAsync('Bash', { command: 'python gen.py', host: 'local' });
  assert.equal(d1.allowed, true);
  // ② 同命令不带 host：键 'python' 不同 → 必须重新询问（未跨机器复用）
  const d2 = await g.preToolUseAsync('Bash', { command: 'python gen.py' });
  assert.equal(d2.allowed, true);
  assert.equal(seen.length, 2, '同命令换 host 必须重新询问');
  // ③ 再跑 host:'local' 同命令 → 命中本机放行键，不再问
  const d3 = await g.preToolUseAsync('Bash', { command: 'python gen.py', host: 'local' });
  assert.equal(d3.allowed, true);
  assert.equal(seen.length, 2);
});

test('缺省键的「总是放行」不命中 host 分离键（反向：缺省 always 后 host 调用重新询问）', async () => {
  const { g, seen } = guardWithAsker(['always', 'deny']);
  const d1 = await g.preToolUseAsync('Bash', { command: 'curl example.io' });
  assert.equal(d1.allowed, true);
  const d2 = await g.preToolUseAsync('Bash', { command: 'curl example.io', host: 'local' });
  assert.equal(d2.allowed, false, '缺省放行键不得命中 host 分离键——重新询问后按脚本 deny');
  assert.equal(seen.length, 2);
  assert.equal(seen[1]?.host, 'local');
});

test('会话目录放行按 host 分离', () => {
  const x = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-guard-host-x-'));
  const y = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-guard-host-y-'));
  try {
    const g = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
    g.allowSessionDir(x, 'local');
    assert.equal(g.sessionDirAllowed(path.join(x, 'a'), 'local'), true);
    assert.equal(g.sessionDirAllowed(path.join(x, 'a')), false, '本机集合不命中缺省 host');
    g.allowSessionDir(y);
    assert.equal(g.sessionDirAllowed(path.join(y, 'b')), true);
    assert.equal(g.sessionDirAllowed(path.join(y, 'b'), 'local'), false, '缺省集合不命中 host=local');
    assert.deepEqual(g.sessionDirList(), [y], '会话目录清单仅返回缺省集合（landlock 根不含本机登记）');
    g.clearSessionAllows();
    assert.equal(g.sessionDirAllowed(path.join(x, 'a'), 'local'), false, 'clear 同步清本机集合');
    assert.equal(g.sessionDirAllowed(path.join(y, 'b')), false, 'clear 同步清缺省集合');
  } finally {
    fs.rmSync(x, { recursive: true, force: true });
    fs.rmSync(y, { recursive: true, force: true });
  }
});
