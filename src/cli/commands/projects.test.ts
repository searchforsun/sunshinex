import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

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

/** 假 daemon：回环随机端口 + 临时 discovery 文件（pid=测试进程=存活），记录全部请求 */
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

async function withHome(fn: (home: string, tmp: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-projects-cli-'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-projects-dir-'));
  try {
    await fn(home, tmp);
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

function parseOut(r: { stdout: string }): Record<string, unknown> {
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

test('projects add 本地：POST /workspace/create {path}，别名与 basename 不同 POST /workspaces/rename {slug,name}，输出 {ok,root,slug,name}', async () => {
  await withHome(async (home, dir) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/workspace/create') return sendJson(res, { ok: true, root: dir, slug: 's1' });
      if (req.method === 'POST' && req.url === '/workspaces/rename') return sendJson(res, { ok: true });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['projects', 'add', `--path=${dir}`, '--name=Alias', '--json']);
      assert.equal(r.status, 0, r.stderr);
      const create = requests.find((q) => q.method === 'POST' && q.url === '/workspace/create');
      assert.ok(create !== undefined, JSON.stringify(requests));
      assert.deepEqual(create.body, { path: dir });
      const rename = requests.find((q) => q.method === 'POST' && q.url === '/workspaces/rename');
      assert.ok(rename !== undefined, JSON.stringify(requests));
      assert.deepEqual(rename.body, { slug: 's1', name: 'Alias' });
      const out = parseOut(r);
      assert.deepEqual(out, { ok: true, root: dir, slug: 's1', name: 'Alias' });
    });
  });
});

test('projects add 远程：POST /workspace/create {remote:{hostId,path}}，别名与远端 path 末段不同仍触发 rename', async () => {
  await withHome(async (home) => {
    const root = 'ssh://host_1/srv/app';
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/workspace/create') return sendJson(res, { ok: true, root, slug: 's2' });
      if (req.method === 'POST' && req.url === '/workspaces/rename') return sendJson(res, { ok: true });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, [
        'projects', 'add',
        '--remote-host=host_1',
        '--path=/srv/app',
        '--name=RemoteApp',
        '--json',
      ]);
      assert.equal(r.status, 0, r.stderr);
      const create = requests.find((q) => q.method === 'POST' && q.url === '/workspace/create');
      assert.ok(create !== undefined, JSON.stringify(requests));
      assert.deepEqual(create.body, { remote: { hostId: 'host_1', path: '/srv/app' } });
      const rename = requests.find((q) => q.method === 'POST' && q.url === '/workspaces/rename');
      assert.ok(rename !== undefined, JSON.stringify(requests));
      assert.deepEqual(rename.body, { slug: 's2', name: 'RemoteApp' });
      assert.deepEqual(parseOut(r), { ok: true, root, slug: 's2', name: 'RemoteApp' });
    });
  });
});

test('projects add 远程：远端路径含字面 %20 时 basename 不再二次解码（不误判别名相等/不跳 rename）', async () => {
  await withHome(async (home) => {
    const root = 'ssh://host_1/srv/a%2520b';
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/workspace/create') return sendJson(res, { ok: true, root, slug: 's-pct' });
      if (req.method === 'POST' && req.url === '/workspaces/rename') return sendJson(res, { ok: true });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['projects', 'add', '--remote-host=host_1', '--path=/srv/a%20b', '--name=a b', '--json']);
      assert.equal(r.status, 0, r.stderr);
      const rename = requests.find((q) => q.method === 'POST' && q.url === '/workspaces/rename');
      assert.ok(rename !== undefined, '别名 a b 与真实远端 basename a%20b 不同，应触发 rename');
      assert.deepEqual(rename.body, { slug: 's-pct', name: 'a b' });
      assert.deepEqual(parseOut(r), { ok: true, root, slug: 's-pct', name: 'a b' });
    });
  });
});

test('projects add 省略 --name：不改名（无 rename 请求），输出 name=basename', async () => {
  await withHome(async (home, dir) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/workspace/create') return sendJson(res, { ok: true, root: dir, slug: 's3' });
      if (req.method === 'POST' && req.url === '/workspaces/rename') return sendJson(res, { ok: true });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['projects', 'add', `--path=${dir}`, '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(requests.filter((q) => q.url === '/workspaces/rename').length, 0);
      assert.deepEqual(parseOut(r), { ok: true, root: dir, slug: 's3', name: path.basename(path.resolve(dir)) });
    });
  });
});

test('projects list --json：GET /workspaces 返回数组 → 输出 {ok:true, entries}', async () => {
  await withHome(async (home) => {
    const rows = [{ slug: 's1', root: '/x', name: 'Alias', mtime: 1, sessionCount: 2 }];
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/workspaces') return sendJson(res, rows);
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['projects', 'list', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(requests.length, 1);
      assert.deepEqual(parseOut(r), { ok: true, entries: rows });
    });
  });
});

test('projects add：rename 失败 → JSON {ok:false,code:"HTTP_ERROR",root,slug,error} exit 1', async () => {
  await withHome(async (home, dir) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/workspace/create') return sendJson(res, { ok: true, root: dir, slug: 's1' });
      if (req.method === 'POST' && req.url === '/workspaces/rename') return sendJson(res, { error: 'alias rejected' }, 400);
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async () => {
      const r = await runAsync(home, ['projects', 'add', `--path=${dir}`, '--name=Alias', '--json']);
      assert.equal(r.status, 1);
      const out = parseOut(r);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'HTTP_ERROR');
      assert.equal(out['root'], dir);
      assert.equal(out['slug'], 's1');
      assert.equal(out['error'], 'alias rejected');
    });
  });
});

test('projects add 缺 --path / --remote-host 缺 --path → INVALID_ARG exit 1 零请求', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      for (const args of [
        ['projects', 'add', '--json'],
        ['projects', 'add', '--remote-host=host_1', '--json'],
      ]) {
        const r = await runAsync(home, args);
        assert.equal(r.status, 1);
        assert.equal(parseOut(r)['code'], 'INVALID_ARG');
      }
      assert.equal(requests.length, 0);
    });
  });
});

test('projects rename：POST /workspaces/rename {slug,name}，输出 {ok,slug,name}', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/workspaces/rename') return sendJson(res, { ok: true });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['projects', 'rename', 's1', '--name=Renamed', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), { ok: true, slug: 's1', name: 'Renamed' });
      assert.deepEqual(requests.map((q) => `${q.method} ${q.url}`), ['POST /workspaces/rename']);
      assert.deepEqual(requests[0]!.body, { slug: 's1', name: 'Renamed' });
    });
  });
});

test('projects refs：GET /workspace/refs?slug=，输出引用详情；delete 调用 /workspace/delete', async () => {
  await withHome(async (home) => {
    const refs = { slug: 's1', root: '/w', sessions: { count: 1, items: [{ title: 'Chat', kind: 'project', parent: 'Alias', platform: '' }] }, channels: [] };
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/workspace/refs?slug=s1') return sendJson(res, refs);
      if (req.method === 'POST' && req.url === '/workspace/delete') return sendJson(res, { ok: true, slug: 's1' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const refsR = await runAsync(home, ['projects', 'refs', 's1', '--json']);
      assert.equal(refsR.status, 0, refsR.stderr);
      assert.deepEqual(parseOut(refsR), { ok: true, ...refs });
      const delR = await runAsync(home, ['projects', 'delete', 's1', '--json']);
      assert.equal(delR.status, 0, delR.stderr);
      assert.deepEqual(parseOut(delR), { ok: true, slug: 's1' });
      assert.deepEqual(requests[1]!.body, { slug: 's1' });
    });
  });
});
