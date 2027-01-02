#!/usr/bin/env node
/**
 * gate-run.cjs 独立自测：`node scripts/gate-run.test.cjs`（scripts 面不经 dist 编译管线，
 * pnpm test 收集不到也不该收集——本文件自证退出码）。用例全部走临时锁路径
 * （acquireGate 参数注入 / SUNSHINEX_GATE_LOCK env 重钉 runner），与真实 .gate-lock 互不相扰，
 * 门链热窗期间本测试照常可跑。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const gate = require('./gate-run.cjs');

function tempLock() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gate-lock-test-')), '.gate-lock');
}

// 一段确定死亡的 pid：短命子进程退出后的 pid 不会复活为本测试期间可撞的活进程
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', ''], { timeout: 15000 });
  assert.strictEqual(r.status, 0);
  return r.pid;
}

test('pidAlive：自 pid 存活、死 pid 不存活', () => {
  assert.strictEqual(gate.pidAlive(process.pid), true);
  assert.strictEqual(gate.pidAlive(deadPid()), false);
});

test('acquireGate：独占创建→他人 acquire 报忙并携持锁者信息', () => {
  const lock = tempLock();
  const first = gate.acquireGate('pnpm test', lock);
  assert.deepStrictEqual(first, { ok: true });
  const second = gate.acquireGate('pnpm build', lock);
  assert.strictEqual(second.ok, false);
  assert.strictEqual(second.holder.pid, process.pid);
  assert.strictEqual(second.holder.cmd, 'pnpm test');
  gate.releaseGate(lock);
});

test('acquireGate：死 pid 残锁自动接管', () => {
  const lock = tempLock();
  fs.writeFileSync(lock, JSON.stringify({ pid: deadPid(), cmd: 'pnpm test', ts: Date.now() }));
  assert.deepStrictEqual(gate.acquireGate('pnpm build', lock), { ok: true });
  gate.releaseGate(lock);
});

test('acquireGate：TTL 超龄锁接管（持锁 pid 仍存活也接管）', () => {
  const lock = tempLock();
  const stale = { pid: process.pid, cmd: 'pnpm test', ts: Date.now() - gate.TTL_MS - 1000 };
  fs.writeFileSync(lock, JSON.stringify(stale));
  assert.deepStrictEqual(gate.acquireGate('pnpm build', lock), { ok: true });
  gate.releaseGate(lock);
});

test('acquireGate：活 pid + 未超龄 → 忙（TTL 不误伤活链）', () => {
  const lock = tempLock();
  const fresh = { pid: process.pid, cmd: 'pnpm test', ts: Date.now() };
  fs.writeFileSync(lock, JSON.stringify(fresh));
  const r = gate.acquireGate('pnpm build', lock);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.holder.pid, process.pid);
  fs.rmSync(lock, { force: true });
});

test('acquireGate：残档（非 JSON/缺 pid）按残锁接管', () => {
  const lock = tempLock();
  fs.writeFileSync(lock, 'half-written{');
  assert.deepStrictEqual(gate.acquireGate('pnpm build', lock), { ok: true });
  gate.releaseGate(lock);
});

test('releaseGate：幂等 + 只摘自己名下的锁', () => {
  const lock = tempLock();
  gate.releaseGate(lock); // 无锁可放 → 不抛
  assert.deepStrictEqual(gate.acquireGate('pnpm test', lock), { ok: true });
  gate.releaseGate(lock);
  assert.strictEqual(fs.existsSync(lock), false);
  gate.releaseGate(lock); // 已摘后再放 → 不抛
  // 他人名下的锁不得误删
  fs.writeFileSync(lock, JSON.stringify({ pid: deadPid(), cmd: 'other', ts: Date.now() }));
  gate.releaseGate(lock);
  assert.strictEqual(fs.existsSync(lock), true);
  fs.rmSync(lock, { force: true });
});

test('CHAINS：五链齐备且各步骤目标文件在位', () => {
  assert.deepStrictEqual(Object.keys(gate.CHAINS).sort(), ['build', 'cli', 'gui-test', 'selfcheck', 'test']);
  for (const chain of Object.values(gate.CHAINS)) {
    assert.ok(chain.length > 0);
  }
});

test('runChain：撞活锁 fast-fail——退出码 1、上屏持锁者、零步骤执行', () => {
  const lock = tempLock();
  const holder = gate.acquireGate('占锁实验', lock);
  assert.deepStrictEqual(holder, { ok: true });
  const r = spawnSync(process.execPath, [path.join(__dirname, 'gate-run.cjs'), 'build'], {
    env: { ...process.env, SUNSHINEX_GATE_LOCK: lock },
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes('门链占用中'), `应上屏忙态，实际 stderr=${r.stderr}`);
  assert.ok(r.stderr.includes(String(process.pid)), '忙态信息应携持锁 pid');
  assert.ok(!r.stdout.includes('[gate]'), '忙态路径不得执行任何链步骤');
  gate.releaseGate(lock);
});

test('runChain：未知链名 → 退出码 1 + 可用清单', () => {
  const lock = tempLock();
  const r = spawnSync(process.execPath, [path.join(__dirname, 'gate-run.cjs'), 'nope'], {
    env: { ...process.env, SUNSHINEX_GATE_LOCK: lock },
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes('未知门链'));
  assert.strictEqual(fs.existsSync(lock), false, '未持锁路径不得落锁文件');
});
