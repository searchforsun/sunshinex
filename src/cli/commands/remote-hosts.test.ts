import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

const SECRET = 'secret';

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

function sendJson(res: http.ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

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

async function withHome(fn: (home: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-remote-hosts-cli-'));
  try {
    await fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

function parseOut(r: { stdout: string }): Record<string, unknown> {
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

/** 服务端真实投影带明文 password/keyPassphrase——断言 CLI 输出任何通道都不含凭据 */
function assertSanitized(r: { stdout: string; stderr: string }): void {
  assert.equal(r.stdout.includes(SECRET), false, r.stdout);
  assert.equal(r.stderr.includes(SECRET), false, r.stderr);
}

test('remote-hosts add：--username 合成 user@host，body 组装正确，输出脱敏且保留 hasPassword', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/remote/hosts') {
        return sendJson(res, {
          ok: true,
          host: {
            id: 'h1', name: 'Box', host: 'alice@example.com', port: 2222, auth: 'password',
            enabled: true, hasPassword: true, hasPassphrase: false, password: 'secret', state: 'idle',
          },
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, [
        'remote-hosts', 'add',
        '--host=example.com',
        '--username=alice',
        '--name=Box',
        '--port=2222',
        '--auth=password',
        '--password=secret',
        '--json',
      ]);
      assert.equal(r.status, 0, r.stderr);
      const post = requests.find((q) => q.method === 'POST' && q.url === '/remote/hosts');
      assert.ok(post !== undefined, JSON.stringify(requests));
      assert.deepEqual(post.body, {
        name: 'Box',
        host: 'alice@example.com',
        port: 2222,
        auth: 'password',
        password: 'secret',
        enabled: true,
      });
      assert.equal(r.stdout.includes('"secret"'), false, r.stdout);
      assertSanitized(r);
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      const host = out['host'] as Record<string, unknown>;
      assert.equal(host['hasPassword'], true);
      assert.equal(host['hasPassphrase'], false);
      assert.equal('password' in host, false);
      assert.equal('keyPassphrase' in host, false);
    });
  });
});

test('remote-hosts add：--auth=password 缺 --password → INVALID_ARG exit 1 且零 HTTP 请求', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['remote-hosts', 'add', '--host=example.com', '--auth=password', '--json']);
      assert.equal(r.status, 1);
      const out = parseOut(r);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'INVALID_ARG');
      assert.equal(requests.length, 0);
    });
  });
});

test('remote-hosts test <id> --json：HTTP 200 {ok:false} 视作诊断结果原样输出并 exit 0', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/remote/hosts/h1/test') {
        return sendJson(res, { ok: false, state: 'error', error: 'auth failed' });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['remote-hosts', 'test', 'h1', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(requests.length, 1);
      assert.deepEqual(parseOut(r), { ok: false, state: 'error', error: 'auth failed' });
    });
  });
});

test('remote-hosts test <id> --json：HTTP 400 失败 → HTTP_ERROR exit 1', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/remote/hosts/h1/test') {
        return sendJson(res, { ok: false, error: 'ssh unreachable' }, 400);
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async () => {
      const r = await runAsync(home, ['remote-hosts', 'test', 'h1', '--json']);
      assert.equal(r.status, 1);
      const out = parseOut(r);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'HTTP_ERROR');
      assert.equal(out['error'], 'ssh unreachable');
    });
  });
});

test('remote-hosts add：缺省 name 取 host 去 user@ 的主机段，省略可选字段不发', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/remote/hosts') {
        return sendJson(res, {
          ok: true,
          host: { id: 'h2', name: 'example.com', host: 'alice@example.com', auth: 'agent', enabled: true, hasPassword: false, hasPassphrase: false, state: 'idle' },
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['remote-hosts', 'add', '--host=alice@example.com', '--auth=agent', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(requests[0]!.body, { name: 'example.com', host: 'alice@example.com', auth: 'agent', enabled: true });
      assert.equal((parseOut(r)['host'] as Record<string, unknown>)['name'], 'example.com');
    });
  });
});

test('remote-hosts list --json：条目全部脱敏（保留 hasPassword/hasPassphrase），无明文凭据', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/remote/hosts') {
        return sendJson(res, {
          hosts: [
            { id: 'h1', name: 'Box', host: 'u@h', auth: 'password', enabled: true, hasPassword: true, hasPassphrase: false, password: 'secret', state: 'idle' },
            { id: 'h2', name: 'KeyBox', host: 'u@k', auth: 'key', enabled: false, hasPassword: false, hasPassphrase: true, keyPassphrase: 'secret', state: 'idle' },
          ],
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async () => {
      const r = await runAsync(home, ['remote-hosts', 'list', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assertSanitized(r);
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      const entries = out['entries'] as Array<Record<string, unknown>>;
      assert.equal(entries.length, 2);
      assert.equal(entries[0]!['hasPassword'], true);
      assert.equal('password' in entries[0]!, false);
      assert.equal(entries[1]!['hasPassphrase'], true);
      assert.equal('keyPassphrase' in entries[1]!, false);
    });
  });
});

test('remote-hosts add --test：创建后探测并带 test 结果输出；凭据仍不泄露', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/remote/hosts') {
        return sendJson(res, {
          ok: true,
          host: { id: 'h1', name: 'Box', host: 'alice@example.com', auth: 'password', enabled: true, hasPassword: true, hasPassphrase: false, password: 'secret', state: 'idle' },
        });
      }
      if (req.method === 'POST' && req.url === '/remote/hosts/h1/test') return sendJson(res, { ok: true, state: 'ready' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, [
        'remote-hosts', 'add', '--host=alice@example.com', '--auth=password', '--password=secret', '--test', '--json',
      ]);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(requests.length, 2);
      assertSanitized(r);
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.deepEqual(out['test'], { ok: true, state: 'ready' });
      assert.equal('password' in (out['host'] as Record<string, unknown>), false);
    });
  });
});

test('remote-hosts update <id>：仅发送显式字段，--password= 空串清除凭据，PATCH 后输出脱敏', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'PATCH' && req.url === '/remote/hosts/h1') {
        return sendJson(res, {
          ok: true,
          host: { id: 'h1', name: 'Box2', host: 'u@h', auth: 'password', enabled: true, hasPassword: false, hasPassphrase: false, state: 'idle' },
        });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['remote-hosts', 'update', 'h1', '--name=Box2', '--password=', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(requests.length, 1);
      assert.deepEqual(requests[0]!.body, { name: 'Box2', password: '' });
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      const host = out['host'] as Record<string, unknown>;
      assert.equal(host['name'], 'Box2');
      assert.equal('password' in host, false);
      assertSanitized(r);
    });
  });
});

test('remote-hosts remove <id>：DELETE /remote/hosts/:id 输出 {ok:true,id}', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'DELETE' && req.url === '/remote/hosts/h1') return sendJson(res, { ok: true });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['remote-hosts', 'remove', 'h1', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(requests.length, 1);
      assert.deepEqual(parseOut(r), { ok: true, id: 'h1' });
    });
  });
});

test('remote-hosts add：非法 --port / 缺 --auth → INVALID_ARG 零请求', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      for (const args of [
        ['remote-hosts', 'add', '--host=example.com', '--auth=agent', '--port=70000', '--json'],
        ['remote-hosts', 'add', '--host=example.com', '--auth=bogus', '--json'],
        ['remote-hosts', 'add', '--host=example.com', '--json'],
      ]) {
        const r = await runAsync(home, args);
        assert.equal(r.status, 1);
        assert.equal(parseOut(r)['code'], 'INVALID_ARG');
      }
      assert.equal(requests.length, 0);
    });
  });
});
