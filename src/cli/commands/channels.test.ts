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

async function withHome(fn: (home: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-channels-'));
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

/** spec 文件必须直落 <userConfigDir>/tmp/<name>.json（spec-dir 守卫） */
function writeSpec(home: string, name: string, obj: unknown): string {
  const dir = path.join(home, '.sunshinex', 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(obj));
  return file;
}

function parseOut(r: { stdout: string }): Record<string, unknown> {
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

test('channels add：写整表 PUT，缺省 mode=read-only / allow.kind=first-user，JSON 回执 {ok,id,platform}', async () => {
  await withHome(async (home) => {
    let stored: unknown[] = [];
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/settings/channels') return sendJson(res, { channels: stored, warnings: [] });
      if (req.method === 'PUT' && req.url === '/settings/channels') {
        stored = ((req.body as { channels?: unknown[] } | undefined)?.channels ?? []);
        return sendJson(res, { ok: true, warnings: [] });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['channels', 'add', '--platform=telegram', '--secret=tok', '--name=TG', '--root=auto', '--json']);
      assert.equal(r.status, 0, r.stderr);
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.equal(out['platform'], 'telegram');
      assert.match(String(out['id']), /^telegram_[0-9a-f-]{36}$/);
      assert.equal(out['name'], 'TG');
      // GET 先读表、PUT 后写整表
      const putIdx = requests.findIndex((q) => q.method === 'PUT');
      const getIdx = requests.findIndex((q) => q.method === 'GET');
      assert.ok(getIdx >= 0 && putIdx > getIdx, JSON.stringify(requests.map((q) => q.method)));
      const body = requests[putIdx]!.body as { channels: Array<Record<string, unknown>> };
      assert.equal(body.channels.length, 1);
      const entry = body.channels[0]!;
      assert.equal(entry['id'], out['id']);
      assert.equal(entry['platform'], 'telegram');
      assert.equal(entry['name'], 'TG');
      assert.equal(entry['secret'], 'tok');
      assert.equal(entry['root'], 'auto');
      assert.equal(entry['mode'], 'read-only');
      assert.equal(entry['enabled'], true);
      assert.deepEqual(entry['allow'], { kind: 'first-user' });
    });
  });
});

test('channels add：与既有通道同身份（telegram secret 相同）→ CONFLICT exit 1，零 PUT', async () => {
  await withHome(async (home) => {
    const existing = {
      id: 'telegram_old',
      platform: 'telegram',
      enabled: true,
      name: 'Old',
      secret: 'tok',
      root: 'auto',
      mode: 'read-only',
      allow: { kind: 'first-user' },
    };
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/settings/channels') return sendJson(res, { channels: [existing], warnings: [] });
      if (req.method === 'PUT' && req.url === '/settings/channels') return sendJson(res, { ok: true, warnings: [] });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['channels', 'add', '--platform=telegram', '--secret=tok', '--name=TG2', '--json']);
      assert.equal(r.status, 1);
      const out = parseOut(r);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'CONFLICT');
      assert.ok(requests.every((q) => q.method !== 'PUT'), '冲突不得写表');
    });
  });
});

test('channels quick-create begin：spec 校验后调 begin 原样回执，不消费 spec 且不落表', async () => {
  await withHome(async (home) => {
    const spec = writeSpec(home, 'qc-begin.json', { name: 'My Bot', root: 'auto', mode: 'read-only' });
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/channels/quick-create/begin') {
        return sendJson(res, { deviceCode: 'dc', userCode: 'UC', verifyUrl: 'https://open.feishu.cn/x', expiresInSeconds: 300, intervalSeconds: 1 });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['channels', 'quick-create', 'begin', `--spec-file=${spec}`, '--consume-spec', '--json']);
      assert.equal(r.status, 0, r.stderr);
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.equal(out['deviceCode'], 'dc');
      assert.equal(out['userCode'], 'UC');
      assert.equal(out['verifyUrl'], 'https://open.feishu.cn/x');
      assert.equal(out['expiresInSeconds'], 300);
      assert.equal(out['intervalSeconds'], 1);
      // begin 不消费 spec 文件（即使显式 --consume-spec），也不发 PUT
      assert.ok(fs.existsSync(spec), 'begin 不得消费 spec 文件');
      assert.ok(requests.every((q) => q.method !== 'PUT'), 'begin 不得落表');
      assert.ok(requests.some((q) => q.method === 'POST' && q.url === '/channels/quick-create/begin'));
    });
  });
});

test('channels quick-create finish：轮询 pending→success，凭证落表 + test 诊断 + botId 回填 name，stdout 不含 appSecret', async () => {
  await withHome(async (home) => {
    const spec = writeSpec(home, 'qc-finish.json', { root: 'auto', mode: 'read-only' });
    let stored: Array<Record<string, unknown>> = [];
    let polls = 0;
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/settings/channels') return sendJson(res, { channels: stored, warnings: [] });
      if (req.method === 'PUT' && req.url === '/settings/channels') {
        stored = ((req.body as { channels?: Array<Record<string, unknown>> } | undefined)?.channels ?? []);
        return sendJson(res, { ok: true, warnings: [] });
      }
      if (req.method === 'POST' && req.url === '/channels/quick-create/poll') {
        polls += 1;
        if (polls === 1) return sendJson(res, { state: 'pending' });
        return sendJson(res, { state: 'success', appId: 'cli_x', appSecret: 'appSecretValue' });
      }
      if (req.method === 'POST' && req.url?.startsWith('/channels/') && req.url.endsWith('/test')) {
        return sendJson(res, { ok: true, botId: 'Demo Bot' });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['channels', 'quick-create', 'finish', 'dc', `--spec-file=${spec}`, '--timeout=10', '--interval=1', '--json']);
      assert.equal(r.status, 0, r.stderr);
      const out = parseOut(r);
      assert.equal(out['ok'], true);
      assert.match(String(out['id']), /^feishu_[0-9a-f-]{36}$/);
      assert.equal(out['name'], 'Demo Bot');
      assert.equal(out['platform'], 'feishu');
      assert.equal(out['appId'], 'cli_x');
      assert.deepEqual(out['test'], { ok: true, botId: 'Demo Bot' });
      // 任何输出通道都不得出现 appSecret（键名或值）
      assert.ok(!r.stdout.includes('appSecret'), 'stdout 不得含 appSecret 键名');
      assert.ok(!r.stdout.includes('appSecretValue'), 'stdout 不得含 appSecret 值');
      assert.ok(!r.stderr.includes('appSecretValue'), 'stderr 不得含 appSecret 值');
      assert.ok(!('appSecret' in out) && !('secret' in out));
      // 轮询两次，body 携 deviceCode
      const pollReqs = requests.filter((q) => q.url === '/channels/quick-create/poll');
      assert.equal(pollReqs.length, 2);
      assert.deepEqual(pollReqs[0]!.body, { deviceCode: 'dc' });
      // 两次 PUT：首落凭证，次回填 name
      const puts = requests.filter((q) => q.method === 'PUT' && q.url === '/settings/channels');
      assert.equal(puts.length, 2, `应两次 PUT（落表+回填名），实际 ${puts.length}`);
      const first = (puts[0]!.body as { channels: Array<Record<string, unknown>> }).channels[0]!;
      assert.equal(first['id'], out['id']);
      assert.deepEqual(first['ident'], { appId: 'cli_x' });
      assert.equal(first['secret'], 'appSecretValue');
      assert.equal(first['name'], undefined);
      const second = (puts[1]!.body as { channels: Array<Record<string, unknown>> }).channels[0]!;
      assert.equal(second['id'], out['id']);
      assert.equal(second['name'], 'Demo Bot');
      assert.equal(second['secret'], 'appSecretValue');
      // test POST 命中落表后的通道 id
      assert.ok(requests.some((q) => q.method === 'POST' && q.url === `/channels/${String(out['id'])}/test`));
    });
  });
});

test('channels quick-create finish：denied → QUICK_CREATE_DENIED exit 1，零 PUT', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/settings/channels') return sendJson(res, { channels: [], warnings: [] });
      if (req.method === 'POST' && req.url === '/channels/quick-create/poll') return sendJson(res, { state: 'denied' });
      if (req.method === 'PUT' && req.url === '/settings/channels') return sendJson(res, { ok: true, warnings: [] });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['channels', 'quick-create', 'finish', 'dc', '--timeout=10', '--interval=1', '--json']);
      assert.equal(r.status, 1);
      const out = parseOut(r);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'QUICK_CREATE_DENIED');
      assert.ok(requests.every((q) => q.method !== 'PUT'), 'denied 不得落表');
    });
  });
});

test('channels test/permissions：HTTP 200 且 {ok:false} 为诊断结果——原样 JSON 输出且 exit 0', async () => {
  await withHome(async (home) => {
    const testBody = { ok: false, error: 'connection refused', code: 'connect-failed' };
    const permBody = { ok: false, rows: [], error: '通道 telegram_x 未配置' };
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/channels/telegram_x/test') return sendJson(res, testBody);
      if (req.method === 'GET' && req.url === '/channels/telegram_x/permissions') return sendJson(res, permBody);
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async () => {
      const r1 = await runAsync(home, ['channels', 'test', 'telegram_x', '--json']);
      assert.equal(r1.status, 0, '诊断失败仍 exit 0');
      assert.deepEqual(parseOut(r1), testBody);
      const r2 = await runAsync(home, ['channels', 'permissions', 'telegram_x', '--json']);
      assert.equal(r2.status, 0, '诊断失败仍 exit 0');
      assert.deepEqual(parseOut(r2), permBody);
    });
  });
});

test('channels update：读-改-写保留未改动字段（含可重复 --allow-user-id），改身份撞重排除自身', async () => {
  await withHome(async (home) => {
    const existing = [
      {
        id: 'telegram_one',
        platform: 'telegram',
        name: 'Old',
        enabled: true,
        secret: 'tok-one',
        root: '/proj',
        mode: 'acceptEdits',
        model: 'm1',
        effort: 'low',
        allow: { kind: 'list', userIds: ['u1'] },
      },
      {
        id: 'telegram_two',
        platform: 'telegram',
        name: 'Two',
        enabled: false,
        secret: 'tok-two',
        root: 'auto',
        mode: 'read-only',
        allow: { kind: 'first-user' },
      },
    ];
    let stored: Array<Record<string, unknown>> = existing;
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/settings/channels') return sendJson(res, { channels: stored, warnings: [] });
      if (req.method === 'PUT' && req.url === '/settings/channels') {
        stored = ((req.body as { channels?: Array<Record<string, unknown>> } | undefined)?.channels ?? []);
        return sendJson(res, { ok: true, warnings: [] });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['channels', 'update', 'telegram_one', '--name=Renamed', '--mode=full-access', '--allow-user-id=u2', '--allow-user-id=u3', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), { ok: true, id: 'telegram_one' });
      const puts = requests.filter((q) => q.method === 'PUT');
      assert.equal(puts.length, 1);
      const table = (puts[0]!.body as { channels: Array<Record<string, unknown>> }).channels;
      assert.equal(table.length, 2);
      const one = table.find((c) => c['id'] === 'telegram_one')!;
      assert.equal(one['name'], 'Renamed');
      assert.equal(one['mode'], 'full-access');
      assert.deepEqual(one['allow'], { kind: 'list', userIds: ['u2', 'u3'] });
      // 未提供的字段保留原值（读-改-写增量）
      assert.equal(one['root'], '/proj');
      assert.equal(one['model'], 'm1');
      assert.equal(one['effort'], 'low');
      assert.equal(one['secret'], 'tok-one');
      assert.equal(one['enabled'], true);
      // 同表另一条不受影响
      const two = table.find((c) => c['id'] === 'telegram_two')!;
      assert.equal(two['name'], 'Two');
      assert.equal(two['secret'], 'tok-two');

      // 改 secret 为另一条通道的 secret → CONFLICT（排除自身后仍撞他条）
      const conflict = await runAsync(home, ['channels', 'update', 'telegram_one', '--secret=tok-two', '--json']);
      assert.equal(conflict.status, 1);
      assert.equal(parseOut(conflict)['code'], 'CONFLICT');
      assert.equal(requests.filter((q) => q.method === 'PUT').length, 1, 'CONFLICT 不得再写表');
    });
  });
});

test('channels list --json：回执 {ok:true, entries}', async () => {
  await withHome(async (home) => {
    const entries = [
      { id: 'mock_one', platform: 'mock', enabled: true, root: 'auto', mode: 'read-only', allow: { kind: 'all' } },
    ];
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/settings/channels') return sendJson(res, { channels: entries, warnings: [] });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async () => {
      const r = await runAsync(home, ['channels', 'list', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), { ok: true, entries });
    });
  });
});
