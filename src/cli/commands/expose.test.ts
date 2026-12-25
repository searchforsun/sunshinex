import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { EXPOSE_ENABLE_TIMEOUT_MS } from './expose';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

const SECRET_TOKEN = 'secret-phone-token-value';
const SECRET_CUSTOM_TOKEN = 'secret-custom-tunnel-token-eJhIjoiNDE3In0';

function env(home: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'),
    SUNSHINEX_DATA_DIR: path.join(home, 'data'),
    SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'),
    SUNSHINEX_GLOBAL_AGENTS: home,
    SUNSHINEX_LANGUAGE: 'en',
    SUNSHINEX_CLI_SHIM: 'off',
  };
}

function runAsync(home: string, args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: env(home) });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (c: Buffer) => { stdout += c.toString(); });
    p.stderr.on('data', (c: Buffer) => { stderr += c.toString(); });
    p.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

interface LoggedRequest { method: string; url: string; body: unknown }

async function withHome(fn: (home: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-expose-'));
  try {
    await fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

function sendJson(res: http.ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** 假 daemon：监听回环随机端口，写临时 discovery 文件（pid=当前测试进程=活的），记录全部请求 */
async function withDaemon(
  home: string,
  handler: (req: LoggedRequest, res: http.ServerResponse) => void,
  fn: (requests: LoggedRequest[]) => Promise<void>,
): Promise<void> {
  const requests: LoggedRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString(); });
    req.on('end', () => {
      let body: unknown;
      try { body = raw === '' ? undefined : JSON.parse(raw); } catch { body = raw; }
      const entry: LoggedRequest = { method: req.method ?? '', url: req.url ?? '', body };
      requests.push(entry);
      handler(entry, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  fs.mkdirSync(path.join(home, '.sunshinex'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.sunshinex', 'daemon.json'),
    JSON.stringify({ version: 1, port, pid: process.pid, source: 'serve', startedAt: 1 }),
  );
  try {
    await fn(requests);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

function parseOut(r: { stdout: string }): Record<string, unknown> {
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

function assertNoSecrets(r: { stdout: string; stderr: string }): void {
  assert.ok(!r.stdout.includes(SECRET_TOKEN), r.stdout);
  assert.ok(!r.stdout.includes(SECRET_CUSTOM_TOKEN), r.stdout);
  assert.ok(!r.stderr.includes(SECRET_TOKEN), r.stderr);
  assert.ok(!r.stderr.includes(SECRET_CUSTOM_TOKEN), r.stderr);
}

test('expose config：整条安装命令抽取 token，POST /expose/config {host, token}，摘要不含 token', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/expose/config') {
        return sendJson(res, {
          snapshot: { status: 'off', customHost: 'agent.example.com', customEnabled: false },
          customHost: 'agent.example.com',
          customToken: SECRET_CUSTOM_TOKEN,
        });
      }
      if (req.method === 'GET' && req.url === '/expose/status') {
        return sendJson(res, {
          snapshot: { status: 'off', customHost: 'agent.example.com', customEnabled: false },
          token: SECRET_TOKEN,
          customHost: 'agent.example.com',
          customToken: SECRET_CUSTOM_TOKEN,
          phoneConnected: false,
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, [
        'expose', 'config',
        '--host=agent.example.com',
        '--token=cloudflared-windows-amd64.exe service install eyJhIjoiNDE3In0_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        '--json',
      ]);
      assert.equal(r.status, 0, r.stderr);
      const post = requests.find((q) => q.method === 'POST' && q.url === '/expose/config');
      assert.ok(post !== undefined, JSON.stringify(requests));
      assert.deepEqual(post.body, {
        host: 'agent.example.com',
        token: 'eyJhIjoiNDE3In0_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
      });
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.equal(out['status'], 'off');
      assert.equal(out['customHost'], 'agent.example.com');
      assert.equal(out['customEnabled'], false);
      assert.equal(out['phoneConnected'], false);
      assert.ok(!('token' in out));
      assert.ok(!('customToken' in out));
      assertNoSecrets(r);
    });
  });
});

test('expose enable --start：先切 enabled=true 再 POST /expose/enable，摘要脱敏', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/expose/config') {
        return sendJson(res, {
          snapshot: { status: 'off', customHost: 'agent.example.com', customEnabled: true },
          customHost: 'agent.example.com',
          customToken: SECRET_CUSTOM_TOKEN,
        });
      }
      if (req.method === 'POST' && req.url === '/expose/enable') {
        return sendJson(res, { snapshot: { status: 'running', url: 'https://hub.trycloudflare.com', customHost: 'agent.example.com', customEnabled: true } });
      }
      if (req.method === 'GET' && req.url === '/expose/status') {
        return sendJson(res, {
          snapshot: { status: 'running', url: 'https://hub.trycloudflare.com', customHost: 'agent.example.com', customEnabled: true },
          token: SECRET_TOKEN,
          customHost: 'agent.example.com',
          customToken: SECRET_CUSTOM_TOKEN,
          phoneConnected: true,
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['expose', 'enable', '--start', '--json']);
      assert.equal(r.status, 0, r.stderr);
      const configIdx = requests.findIndex((q) => q.method === 'POST' && q.url === '/expose/config');
      const enableIdx = requests.findIndex((q) => q.method === 'POST' && q.url === '/expose/enable');
      assert.ok(configIdx >= 0 && enableIdx > configIdx, JSON.stringify(requests.map((q) => `${q.method} ${q.url}`)));
      assert.deepEqual(requests[configIdx]!.body, { enabled: true });
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.equal(out['status'], 'running');
      assert.equal(out['url'], 'https://hub.trycloudflare.com');
      assert.equal(out['customHost'], 'agent.example.com');
      assert.equal(out['customEnabled'], true);
      assert.equal(out['phoneConnected'], true);
      assert.ok(!('token' in out));
      assert.ok(!('customToken' in out));
      assertNoSecrets(r);
    });
  });
});

test('expose status --json：即使 daemon 返回 token/customToken，输出绝不含任何 token 字段', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/expose/status') {
        return sendJson(res, {
          snapshot: { status: 'running', url: 'https://abc.trycloudflare.com', customHost: 'agent.example.com', customEnabled: false },
          token: SECRET_TOKEN,
          phoneConnected: true,
          customHost: 'agent.example.com',
          customToken: SECRET_CUSTOM_TOKEN,
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['expose', 'status', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(requests.length, 1);
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.equal(out['status'], 'running');
      assert.equal(out['url'], 'https://abc.trycloudflare.com');
      assert.equal(out['customHost'], 'agent.example.com');
      assert.equal(out['customEnabled'], false);
      assert.equal(out['phoneConnected'], true);
      assert.equal(JSON.stringify(out).includes('token'), false);
      assertNoSecrets(r);
    });
  });
});

test('expose disable：运行中切 enabled=false 后回落快速隧道（再 POST /expose/enable）', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/expose/config') {
        return sendJson(res, {
          snapshot: { status: 'running', url: 'https://named.example.com', customHost: 'agent.example.com', customEnabled: false },
          customHost: 'agent.example.com',
          customToken: SECRET_CUSTOM_TOKEN,
        });
      }
      if (req.method === 'POST' && req.url === '/expose/enable') {
        return sendJson(res, { snapshot: { status: 'running', url: 'https://quick.trycloudflare.com', customHost: 'agent.example.com', customEnabled: false } });
      }
      if (req.method === 'GET' && req.url === '/expose/status') {
        return sendJson(res, {
          snapshot: { status: 'running', url: 'https://quick.trycloudflare.com', customHost: 'agent.example.com', customEnabled: false },
          token: SECRET_TOKEN,
          customHost: 'agent.example.com',
          customToken: SECRET_CUSTOM_TOKEN,
          phoneConnected: false,
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['expose', 'disable', '--json']);
      assert.equal(r.status, 0, r.stderr);
      const configIdx = requests.findIndex((q) => q.method === 'POST' && q.url === '/expose/config');
      const enableIdx = requests.findIndex((q) => q.method === 'POST' && q.url === '/expose/enable');
      assert.ok(configIdx >= 0 && enableIdx > configIdx, JSON.stringify(requests.map((q) => `${q.method} ${q.url}`)));
      assert.deepEqual(requests[configIdx]!.body, { enabled: false });
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.equal(out['status'], 'running');
      assert.equal(out['url'], 'https://quick.trycloudflare.com');
      assert.equal(out['customEnabled'], false);
      assertNoSecrets(r);
    });
  });
});

test('expose config --clear：POST {host:""}；缺 --token → INVALID_ARG exit 1 零请求', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/expose/config') {
        return sendJson(res, { snapshot: { status: 'off' } });
      }
      if (req.method === 'GET' && req.url === '/expose/status') {
        return sendJson(res, { snapshot: { status: 'off' }, token: SECRET_TOKEN, phoneConnected: false });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const clear = await runAsync(home, ['expose', 'config', '--clear', '--json']);
      assert.equal(clear.status, 0, clear.stderr);
      const post = requests.find((q) => q.method === 'POST' && q.url === '/expose/config');
      assert.ok(post !== undefined);
      assert.deepEqual(post.body, { host: '' });
      assert.equal(parseOut(clear)['status'], 'off');
      assertNoSecrets(clear);

      const countBefore = requests.length;
      const missing = await runAsync(home, ['expose', 'config', '--host=agent.example.com', '--json']);
      assert.equal(missing.status, 1);
      const errOut = parseOut(missing);
      assert.equal(errOut['ok'], false);
      assert.equal(errOut['code'], 'INVALID_ARG');
      assert.equal(requests.length, countBefore);
    });
  });
});

test('expose /expose/enable 请求超时 ≥120s（不早于 daemon 90s+ 隧道启动/切换耗时）', () => {
  assert.ok(EXPOSE_ENABLE_TIMEOUT_MS >= 120_000, `timeout=${EXPOSE_ENABLE_TIMEOUT_MS}`);
});
