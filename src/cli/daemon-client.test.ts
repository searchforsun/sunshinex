import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { DaemonClientError, daemonRequest, expectOk } from './daemon-client';
import { writeDaemonDiscovery } from '../config/daemon-discovery';

async function withDiscovery(port: number | undefined, fn: (cfg: string) => Promise<void>): Promise<void> {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'dclient-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    if (port !== undefined) writeDaemonDiscovery({ port, token: 'tok', pid: process.pid, source: 'serve', startedAt: 1 });
    await fn(cfg);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
}

test('daemonRequest 带 Bearer、序列化 JSON，expectOk 解析/错误', async () => {
  const seen: { method?: string; url?: string; auth?: string; body?: string } = {};
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      seen.method = req.method; seen.url = req.url; seen.auth = req.headers.authorization; seen.body = raw;
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await withDiscovery(port, async () => {
      const r = await daemonRequest('POST', '/settings/channels', { channels: [] });
      expectOk(r);
      assert.equal(seen.method, 'POST');
      assert.equal(seen.url, '/settings/channels');
      assert.equal(seen.auth, 'Bearer tok');
      assert.equal(seen.body, '{"channels":[]}');
    });
  } finally { await new Promise<void>((r) => server.close(() => r())); }
});

test('无发现档 → NO_DAEMON；端口不可达 → DAEMON_UNREACHABLE；非 2xx → HTTP_ERROR', async () => {
  await withDiscovery(undefined, async () => {
    await assert.rejects(() => daemonRequest('GET', '/models'), (e: unknown) => e instanceof DaemonClientError && e.code === 'NO_DAEMON');
  });
  const server = http.createServer((_req, res) => { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"nope"}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await withDiscovery(port, async () => {
      const r = await daemonRequest('GET', '/x');
      assert.throws(() => expectOk(r), (e: unknown) => e instanceof DaemonClientError && e.code === 'HTTP_ERROR' && e.message.includes('nope'));
    });
  } finally { await new Promise<void>((r) => server.close(() => r())); }
  await withDiscovery(1, async () => {
    await assert.rejects(() => daemonRequest('GET', '/healthz', undefined, { timeoutMs: 500 }), (e: unknown) => e instanceof DaemonClientError && e.code === 'DAEMON_UNREACHABLE');
  });
});
