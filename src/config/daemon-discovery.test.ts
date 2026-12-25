import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { clearDaemonDiscovery, daemonDiscoveryFile, isDaemonPidAlive, readDaemonDiscovery, writeDaemonDiscovery } from './daemon-discovery';

test('写读清理与 pid 守卫', () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'ddaemon-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    writeDaemonDiscovery({ port: 7788, token: 't', pid: process.pid, source: 'serve', startedAt: 123 });
    assert.equal(daemonDiscoveryFile(), path.join(cfg, 'daemon.json'));
    assert.deepEqual(readDaemonDiscovery(), { port: 7788, token: 't', pid: process.pid, source: 'serve', startedAt: 123 });
    clearDaemonDiscovery(process.pid + 1);
    assert.ok(fs.existsSync(daemonDiscoveryFile()), 'pid 不匹配不得删除');
    clearDaemonDiscovery(process.pid);
    assert.equal(fs.existsSync(daemonDiscoveryFile()), false);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});

test('损坏档/非对象/缺字段读为 undefined；pid 存活判定', () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'ddaemon2-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    fs.writeFileSync(path.join(cfg, 'daemon.json'), '{bad');
    assert.equal(readDaemonDiscovery(), undefined);
    fs.writeFileSync(path.join(cfg, 'daemon.json'), JSON.stringify({ port: 'x' }));
    assert.equal(readDaemonDiscovery(), undefined);
    assert.equal(isDaemonPidAlive(process.pid), true);
    assert.equal(isDaemonPidAlive(2147483646), false);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});
