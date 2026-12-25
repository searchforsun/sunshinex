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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sunx-'));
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

function reqLine(q: LoggedRequest): string {
  return `${q.method} ${q.url}`;
}

test('sunx create --group=default：解析默认群，POST /session/new 带 groupId，输出 {ok:true,sessionId}', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/sunx/groups') return sendJson(res, { groups: [{ id: 'grp_default', name: '默认群组' }] });
      if (req.method === 'POST' && req.url === '/session/new') return sendJson(res, { ok: true, sessionId: 'sess_1' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['sunx', 'create', '--name=Repo', '--group=default', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), { ok: true, sessionId: 'sess_1' });
      assert.deepEqual(requests.map(reqLine), ['GET /sunx/groups', 'POST /session/new']);
      assert.deepEqual(requests[1]!.body, { root: 'default', kind: 'sunx', name: 'Repo', groupId: 'grp_default' });
    });
  });
});

test('sunx create --root= 空串归一为 default（不送空 root 给 daemon）', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/session/new') return sendJson(res, { ok: true, sessionId: 'sess_1' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['sunx', 'create', '--name=Repo', '--root=', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(requests[0]!.body, { root: 'default', kind: 'sunx', name: 'Repo' });
    });
  });
});

test('sunx create --model/--effort/--mode：创建后按 model→effort→mode 顺序应用覆盖', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/session/new') return sendJson(res, { ok: true, sessionId: 'sess_1' });
      if (req.method === 'POST' && req.url === '/session/sess_1/model') return sendJson(res, { ok: true, model: 'deepseek-chat' });
      if (req.method === 'POST' && req.url === '/session/sess_1/effort') return sendJson(res, { ok: true, effort: 'high' });
      if (req.method === 'POST' && req.url === '/session/sess_1/mode') return sendJson(res, { ok: true, mode: 'read-only' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, [
        'sunx', 'create', '--name=Repo', '--model=deepseek-chat', '--effort=high', '--mode=read-only', '--json',
      ]);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), {
        ok: true,
        sessionId: 'sess_1',
        model: 'deepseek-chat',
        effort: 'high',
        mode: 'read-only',
      });
      assert.deepEqual(requests.map(reqLine), [
        'POST /session/new',
        'POST /session/sess_1/model',
        'POST /session/sess_1/effort',
        'POST /session/sess_1/mode',
      ]);
      assert.deepEqual(requests[0]!.body, { root: 'default', kind: 'sunx', name: 'Repo' });
      assert.deepEqual(requests[1]!.body, { model: 'deepseek-chat' });
      assert.deepEqual(requests[2]!.body, { effort: 'high' });
      assert.deepEqual(requests[3]!.body, { mode: 'read-only', confirm: true });
    });
  });
});

test('sunx groups create 与 templates list：输出 group / {ok:true,entries}', async () => {
  await withHome(async (home) => {
    const tplEntry = { id: 'tpl_1', name: 'General', charter: 'Be helpful.', source: 'global', shadowed: false };
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/sunx/groups') {
        return sendJson(res, { ok: true, group: { id: 'grp_team', name: 'Team' } });
      }
      if (req.method === 'GET' && req.url === '/settings/sunx-templates') {
        return sendJson(res, { entries: [tplEntry], warnings: [] });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const created = await runAsync(home, ['sunx', 'groups', 'create', 'Team', '--json']);
      assert.equal(created.status, 0, created.stderr);
      assert.deepEqual(parseOut(created), { ok: true, group: { id: 'grp_team', name: 'Team' } });

      const templates = await runAsync(home, ['sunx', 'templates', 'list', '--json']);
      assert.equal(templates.status, 0, templates.stderr);
      assert.deepEqual(parseOut(templates), { ok: true, entries: [tplEntry] });

      assert.deepEqual(requests.map(reqLine), ['POST /sunx/groups', 'GET /settings/sunx-templates']);
      assert.deepEqual(requests[0]!.body, { name: 'Team' });
    });
  });
});

test('sunx list / groups list / groups rename：按实际响应形状包装输出', async () => {
  await withHome(async (home) => {
    const rows = [{ id: 'jid_1', title: 'Repo', groupId: 'grp_default' }];
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/sunx/sessions') return sendJson(res, rows);
      if (req.method === 'GET' && req.url === '/sunx/groups') return sendJson(res, { groups: [{ id: 'grp_default', name: '默认群组' }] });
      if (req.method === 'PATCH' && req.url === '/sunx/groups/grp_default') {
        return sendJson(res, { ok: true, group: { id: 'grp_default', name: 'Renamed' } });
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const list = await runAsync(home, ['sunx', 'list', '--json']);
      assert.equal(list.status, 0, list.stderr);
      assert.deepEqual(parseOut(list), { ok: true, entries: rows });

      const groups = await runAsync(home, ['sunx', 'groups', 'list', '--json']);
      assert.equal(groups.status, 0, groups.stderr);
      assert.deepEqual(parseOut(groups), { ok: true, groups: [{ id: 'grp_default', name: '默认群组' }] });

      const renamed = await runAsync(home, ['sunx', 'groups', 'rename', 'grp_default', 'Renamed', '--json']);
      assert.equal(renamed.status, 0, renamed.stderr);
      assert.deepEqual(parseOut(renamed), { ok: true, group: { id: 'grp_default', name: 'Renamed' } });

      assert.deepEqual(requests.map(reqLine), [
        'GET /sunx/sessions',
        'GET /sunx/groups',
        'PATCH /sunx/groups/grp_default',
      ]);
      assert.deepEqual(requests[2]!.body, { name: 'Renamed' });
    });
  });
});

test('sunx create --mode=plan：本地前置校验 INVALID_ARG exit 1（零 HTTP）', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (_req, res) => {
      sendJson(res, { error: 'should not be called' }, 500);
    }, async (requests) => {
      const r = await runAsync(home, ['sunx', 'create', '--name=Repo', '--mode=plan', '--json']);
      assert.equal(r.status, 1);
      const out = parseOut(r);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'INVALID_ARG');
      assert.equal(requests.length, 0, JSON.stringify(requests));
    });
  });
});

test('sunx create 群组名大小写不敏感命中；未命中 NOT_FOUND 提示 groups create', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/sunx/groups') {
        return sendJson(res, { groups: [{ id: 'grp_x', name: 'Team' }] });
      }
      if (req.method === 'POST' && req.url === '/session/new') return sendJson(res, { ok: true, sessionId: 'sess_2' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const byName = await runAsync(home, ['sunx', 'create', '--name=Repo', '--group=team', '--json']);
      assert.equal(byName.status, 0, byName.stderr);
      const newReq = requests.find((q) => reqLine(q) === 'POST /session/new');
      assert.deepEqual(newReq?.body, { root: 'default', kind: 'sunx', name: 'Repo', groupId: 'grp_x' });

      const before = requests.length;
      const missing = await runAsync(home, ['sunx', 'create', '--name=Repo', '--group=Missing', '--json']);
      assert.equal(missing.status, 1);
      const out = parseOut(missing);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'NOT_FOUND');
      assert.match(String(out['error']), /sunx groups create/);
      assert.equal(requests.length, before + 1, '未命中时只发起 GET /sunx/groups，不创建会话');
      assert.equal(reqLine(requests[requests.length - 1]!), 'GET /sunx/groups');
    });
  });
});

test('sunx create 覆盖失败：RUNTIME_OVERRIDE_FAILED 含 sessionId/step/error 并中止后续步骤', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/session/new') return sendJson(res, { ok: true, sessionId: 'sess_1' });
      if (req.method === 'POST' && req.url === '/session/sess_1/model') {
        return sendJson(res, { error: 'unknown model' }, 400);
      }
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, [
        'sunx', 'create', '--name=Repo', '--model=nope', '--effort=high', '--mode=read-only', '--json',
      ]);
      assert.equal(r.status, 1);
      assert.deepEqual(parseOut(r), {
        ok: false,
        code: 'RUNTIME_OVERRIDE_FAILED',
        sessionId: 'sess_1',
        step: 'model',
        error: 'unknown model',
      });
      assert.deepEqual(requests.map(reqLine), ['POST /session/new', 'POST /session/sess_1/model']);
    });
  });
});

test('sunx create --spec-file：支持 name/root/group/charter/model/effort/mode', async () => {
  await withHome(async (home) => {
    const specFile = writeSpec(home, 'sunx.json', {
      name: 'SpecRepo',
      root: 'default',
      group: 'default',
      charter: 'Charter body',
      model: 'm1',
      effort: 'low',
      mode: 'acceptEdits',
    });
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/sunx/groups') return sendJson(res, { groups: [{ id: 'grp_default', name: '默认群组' }] });
      if (req.method === 'POST' && req.url === '/session/new') return sendJson(res, { ok: true, sessionId: 'sess_spec' });
      if (req.method === 'POST' && req.url.startsWith('/session/sess_spec/')) return sendJson(res, { ok: true });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['sunx', 'create', `--spec-file=${specFile}`, '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), {
        ok: true,
        sessionId: 'sess_spec',
        model: 'm1',
        effort: 'low',
        mode: 'acceptEdits',
      });
      assert.deepEqual(requests.map(reqLine), [
        'GET /sunx/groups',
        'POST /session/new',
        'POST /session/sess_spec/model',
        'POST /session/sess_spec/effort',
        'POST /session/sess_spec/mode',
      ]);
      assert.deepEqual(requests[1]!.body, {
        root: 'default',
        kind: 'sunx',
        name: 'SpecRepo',
        charter: 'Charter body',
        groupId: 'grp_default',
      });
      assert.deepEqual(requests[2]!.body, { model: 'm1' });
      assert.deepEqual(requests[3]!.body, { effort: 'low' });
      assert.deepEqual(requests[4]!.body, { mode: 'acceptEdits', confirm: true });
    });
  });
});

test('sunx create --charter-file：读取本机文件进 charter；缺失文件本地 INVALID_ARG', async () => {
  await withHome(async (home) => {
    const charterFile = path.join(home, 'charter.md');
    fs.writeFileSync(charterFile, 'You are a careful reviewer.', 'utf8');
    const missingFile = path.join(home, 'missing-charter.md');
    await withDaemon(home, (req, res) => {
      if (req.method === 'POST' && req.url === '/session/new') return sendJson(res, { ok: true, sessionId: 'sess_3' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['sunx', 'create', '--name=Repo', `--charter-file=${charterFile}`, '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), { ok: true, sessionId: 'sess_3' });
      assert.deepEqual(requests.map(reqLine), ['POST /session/new']);
      assert.deepEqual(requests[0]!.body, {
        root: 'default',
        kind: 'sunx',
        name: 'Repo',
        charter: 'You are a careful reviewer.',
      });

      const before = requests.length;
      const missing = await runAsync(home, ['sunx', 'create', '--name=Repo', `--charter-file=${missingFile}`, '--json']);
      assert.equal(missing.status, 1);
      const out = parseOut(missing);
      assert.equal(out['ok'], false);
      assert.equal(out['code'], 'INVALID_ARG');
      assert.equal(requests.length, before, '缺失 charter 文件不发起 HTTP');
    });
  });
});

test('sunx create 本地参数守卫：缺 name / 非法 effort / spec-file 与资源旗标互斥均 INVALID_ARG 零 HTTP', async () => {
  await withHome(async (home) => {
    const specFile = writeSpec(home, 'sunx-x.json', { name: 'X' });
    await withDaemon(home, (_req, res) => {
      sendJson(res, { error: 'should not be called' }, 500);
    }, async (requests) => {
      const cases: string[][] = [
        ['sunx', 'create', '--json'],
        ['sunx', 'create', '--name=Repo', '--effort=extreme', '--json'],
        ['sunx', 'create', `--spec-file=${specFile}`, '--name=Repo', '--json'],
      ];
      for (const args of cases) {
        const r = await runAsync(home, args);
        assert.equal(r.status, 1, args.join(' '));
        const out = parseOut(r);
        assert.equal(out['ok'], false, args.join(' '));
        assert.equal(out['code'], 'INVALID_ARG', `${args.join(' ')} -> ${r.stdout}`);
      }
      assert.equal(requests.length, 0, JSON.stringify(requests));
    });
  });
});

test('sunx show <title>：读当前名称/群组/品性/模型/强度/权限，输出结构化现状', async () => {
  await withHome(async (home) => {
    const row = { id: 'jid_1', title: 'Repo', groupId: 'grp_default', root: '/w/proj', liveSessionId: 'sess_1' };
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/sunx/sessions') return sendJson(res, [row]);
      if (req.method === 'GET' && req.url === '/session/sess_1/charter') return sendJson(res, { text: 'Original charter', charterRev: 2 });
      if (req.method === 'GET' && req.url === '/session/sess_1/snapshot?tail=1') return sendJson(res, { model: 'deepseek-chat', effort: 'high', mode: 'acceptEdits' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, ['sunx', 'show', 'repo', '--json']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), {
        ok: true,
        sessionId: 'sess_1',
        journalId: 'jid_1',
        title: 'Repo',
        groupId: 'grp_default',
        root: '/w/proj',
        archived: false,
        charter: 'Original charter',
        charterRev: 2,
        model: 'deepseek-chat',
        effort: 'high',
        mode: 'acceptEdits',
      });
      assert.deepEqual(requests.map(reqLine), [
        'GET /sunx/sessions',
        'GET /session/sess_1/charter',
        'GET /session/sess_1/snapshot?tail=1',
      ]);
    });
  });
});

test('sunx update <title>：未在座先 attach，按 name→group→charter→model→effort→mode 更新并返回 applied', async () => {
  await withHome(async (home) => {
    const charterFile = path.join(home, 'new-charter.md');
    fs.writeFileSync(charterFile, 'New charter text.', 'utf8');
    await withDaemon(home, (req, res) => {
      if (req.method === 'GET' && req.url === '/sunx/groups') return sendJson(res, { groups: [{ id: 'grp_default', name: '默认群组' }] });
      if (req.method === 'GET' && req.url === '/sunx/sessions') return sendJson(res, [{ id: 'jid_1', title: 'Repo', groupId: 'grp_default' }]);
      if (req.method === 'POST' && req.url === '/sunx/attach') return sendJson(res, { ok: true, sessionId: 'sess_1', root: '/w' });
      if (req.method === 'POST' && req.url === '/session/sess_1/rename') return sendJson(res, { ok: true, title: 'Renamed' });
      if (req.method === 'PATCH' && req.url === '/session/sess_1/group') return sendJson(res, { ok: true, groupId: 'grp_default' });
      if (req.method === 'POST' && req.url === '/session/sess_1/charter') return sendJson(res, { ok: true, charterRev: 2 });
      if (req.method === 'POST' && req.url === '/session/sess_1/model') return sendJson(res, { ok: true, model: 'm1' });
      if (req.method === 'POST' && req.url === '/session/sess_1/effort') return sendJson(res, { ok: true, effort: 'low' });
      if (req.method === 'POST' && req.url === '/session/sess_1/mode') return sendJson(res, { ok: true, mode: 'read-only' });
      sendJson(res, { error: `unexpected ${req.method} ${req.url}` }, 404);
    }, async (requests) => {
      const r = await runAsync(home, [
        'sunx', 'update', 'Repo',
        '--name=Renamed', '--group=default', `--charter-file=${charterFile}`,
        '--model=m1', '--effort=low', '--mode=read-only', '--json',
      ]);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(parseOut(r), { ok: true, sessionId: 'sess_1', applied: ['name', 'group', 'charter', 'model', 'effort', 'mode'] });
      assert.deepEqual(requests.map(reqLine), [
        'GET /sunx/groups',
        'GET /sunx/sessions',
        'POST /sunx/attach',
        'POST /session/sess_1/rename',
        'PATCH /session/sess_1/group',
        'POST /session/sess_1/charter',
        'POST /session/sess_1/model',
        'POST /session/sess_1/effort',
        'POST /session/sess_1/mode',
      ]);
      assert.deepEqual(requests[2]!.body, { journalId: 'jid_1' });
      assert.deepEqual(requests[3]!.body, { title: 'Renamed' });
      assert.deepEqual(requests[4]!.body, { groupId: 'grp_default' });
      assert.deepEqual(requests[5]!.body, { text: 'New charter text.' });
      assert.deepEqual(requests[6]!.body, { model: 'm1' });
      assert.deepEqual(requests[7]!.body, { effort: 'low' });
      assert.deepEqual(requests[8]!.body, { mode: 'read-only', confirm: true });
    });
  });
});

test('sunx update 缺更新旗标 / 非法 mode → INVALID_ARG 零 HTTP', async () => {
  await withHome(async (home) => {
    await withDaemon(home, (_req, res) => {
      sendJson(res, { error: 'should not be called' }, 500);
    }, async (requests) => {
      for (const args of [
        ['sunx', 'update', 'Repo', '--json'],
        ['sunx', 'update', 'Repo', '--mode=plan', '--json'],
      ]) {
        const r = await runAsync(home, args);
        assert.equal(r.status, 1, args.join(' '));
        assert.equal(parseOut(r)['code'], 'INVALID_ARG', args.join(' '));
      }
      assert.equal(requests.length, 0, JSON.stringify(requests));
    });
  });
});
