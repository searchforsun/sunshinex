/** external-sessions serve 端点钉（external-acp P3–P5 Task 5）：GET /session/:id/external-sessions
 *  （runner.listSessions 直通）+ POST /session/:id/external-sessions/op 全族——open（label
 *  ext-<specId>-<n> 既有前缀计数+1、pinned:false、prompt 在场 fire-and-forget run 且事件经 io.pump
 *  进会话泵）、prompt（未知键 404 / 已知键 run id=view.specId label=key）、set/cancel/close/reopen/
 *  status（control 直通 view）、坏 action/specId/sessionOptions/approval 400、runner EXTERNAL 409、
 *  INVALID_* 400、未知会话 404。runner 以内存假体盖 harness.externalRunner 实例方法
 *  （Object.assign）——端点是被测单元（路由/体校验/错误映射/状态码），runner 行为归
 *  runner.open.test / runner.sessions.test。夹具沿 daemon.external-agents.test.ts withDaemon：
 *  HOME 改道 tmp（全局档钉 tmpHome/.sunshinex）、SUNSHINEX_DATA_DIR 钉 tmp、token 固定、port 0；
 *  会话经 POST /session/new 建立，daemon 实例外窥取 harness。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { ExternalSessionView } from '../harness/external-agents/runner';
import type { ExternalAgentSpec } from '../config/external-agents';
import { EXTERNAL_AGENT_DEFAULT_DEADLINE_MS } from '../config/termination-config';
import { ok, fail } from '../result';
import type { SessionEvent } from '../types';

interface Ctx {
  daemon: GuiDaemon;
  http: string;
  H: Record<string, string>;
  /** POST /session/new（root=fixture tmp）→ sessionId */
  newSession: () => Promise<string>;
}

/** 装配样板（daemon.external-agents.test withDaemon 同款）：tmp HOME + SUNSHINEX_DATA_DIR，
 *  token 固定 test-token、port 0；收口序 daemon close → env 复位 → tmp 清理 */
async function withDaemon(fn: (ctx: Ctx) => Promise<void>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-ext-sess-'));
  const globalDir = path.join(tmp, 'home', '.sunshinex');
  fs.mkdirSync(globalDir, { recursive: true });
  const prevHome = process.env.HOME;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.HOME = path.join(tmp, 'home');
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const daemon = new GuiDaemon({ model: new ScriptedAdapter([]) });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const http = `http://127.0.0.1:${s.port}`;
    const H = { authorization: 'Bearer test-token', 'content-type': 'application/json' };
    const newSession = async (): Promise<string> => {
      const r = await fetch(`${http}/session/new`, { method: 'POST', headers: H, body: JSON.stringify({ root: tmp }) });
      assert.equal(r.status, 200, 'session/new 应 200');
      return ((await r.json()) as { sessionId: string }).sessionId;
    };
    try {
      await fn({ daemon, http, H, newSession });
    } finally {
      await s.close();
    }
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** 内存 view 构造（ExternalSessionView 最小形——端点只透传，不解释内部键） */
const makeView = (key: string, specId = 'dsh'): ExternalSessionView => ({
  key,
  specId,
  state: 'ready',
  approval: 'ask',
  catalog: { configOptions: [], commands: [] },
  capabilities: { loadSession: false, sessionCapabilities: null, promptCapabilities: null },
  startedAt: 1,
  lastActivityAt: 1,
  pinned: false,
});

interface FakeCalls {
  openSession: Array<Record<string, unknown>>;
  run: Array<Record<string, unknown>>;
  control: Array<Record<string, unknown>>;
}

/** runner 假体（Object.assign 盖 harness.externalRunner 实例方法——readonly 字段持有的同一实例，
 *  端点经 daemon io 触达的就是这份盖面）：views 内存表（open 落表 list 即见）、control 结果可注 fail */
function stubExternalRunner(daemon: GuiDaemon, sid: string, opts?: {
  views?: ExternalSessionView[];
  openView?: ExternalSessionView;
  controlResult?: ReturnType<typeof fail<ExternalSessionView>>;
}): FakeCalls {
  const session = daemon.get(sid);
  assert.ok(session !== undefined, 'daemon 会话应在座');
  const runner = session.runtime.harness.externalRunner;
  const calls: FakeCalls = { openSession: [], run: [], control: [] };
  const views = opts?.views ?? [];
  Object.assign(runner, {
    listSessions: async (): Promise<ExternalSessionView[]> => [...views],
    openSession: async (req: Record<string, unknown>) => {
      calls.openSession.push({ ...req });
      const v = opts?.openView ?? makeView(String(req['label']), String(req['id']));
      views.push(v);
      return ok(v);
    },
    control: async (req: Record<string, unknown>) => {
      calls.control.push({ ...req });
      if (opts?.controlResult !== undefined) return opts.controlResult;
      return ok(makeView(String(req['target'])));
    },
    run: async (req: Record<string, unknown>) => {
      calls.run.push({ ...req });
      return ok({ reply: 'done', tokens: 0 });
    },
    resolve: (id: string): ExternalAgentSpec | undefined =>
      id === 'dsh' ? ({ id, transport: 'acp' } as unknown as ExternalAgentSpec) : undefined,
    enabledIds: (): string[] => ['dsh'],
  });
  return calls;
}

const getExt = async (ctx: Ctx, sid: string): Promise<{ status: number; body: Record<string, unknown> }> => {
  const r = await fetch(`${ctx.http}/session/${sid}/external-sessions`, { headers: ctx.H });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

const opExt = async (ctx: Ctx, sid: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> => {
  const r = await fetch(`${ctx.http}/session/${sid}/external-sessions/op`, { method: 'POST', headers: ctx.H, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

test('未知会话:GET 与 op 双双 404 unknown session', async () => {
  await withDaemon(async (ctx) => {
    const g = await getExt(ctx, 'no-such');
    assert.equal(g.status, 404);
    assert.equal(g.body['error'], 'unknown session');
    const p = await opExt(ctx, 'no-such', { action: 'open', specId: 'dsh' });
    assert.equal(p.status, 404);
    assert.equal(p.body['error'], 'unknown session');
  });
});

test('GET list:runner.listSessions 直通 200 {sessions} 全行同形', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const views = [makeView('ext-dsh-1'), makeView('ext-other-9', 'other')];
    stubExternalRunner(ctx.daemon, sid, { views });
    const r = await getExt(ctx, sid);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { sessions: views });
  });
});

test('op open:label ext-<specId>-<n> 既有前缀计数+1 + pinned:false;无 prompt 零 run;200 view', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const openView = makeView('placeholder', 'dsh');
    const calls = stubExternalRunner(ctx.daemon, sid, { views: [makeView('ext-dsh-1'), makeView('ext-other-7', 'other')], openView });
    const r = await opExt(ctx, sid, { action: 'open', specId: 'dsh' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, openView, '200 体=openSession view');
    assert.equal(calls.openSession.length, 1);
    const req = calls.openSession[0]!;
    assert.equal(req['id'], 'dsh');
    assert.equal(req['label'], 'ext-dsh-2', 'label=同前缀既有键数+1（other 前缀不计）');
    assert.equal(req['pinned'], false);
    assert.equal(req['cwd'], undefined, 'cwd 缺席不落键');
    assert.equal(req['sessionOptions'], undefined, 'sessionOptions 缺席不落键');
    assert.equal(calls.run.length, 0, 'prompt 缺席零 run');
  });
});

test('op open+prompt:run 一次 shape(id/label/prompt/deadlineAt/onEvent);事件经 io.pump 进会话泵', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const calls = stubExternalRunner(ctx.daemon, sid);
    // 会话泵接线观察：盖实例 pump 记捕获后走原泵（notice 事件常规路径）
    const session = ctx.daemon.get(sid)!;
    const pumped: SessionEvent[] = [];
    const orig = session.pump.bind(session);
    Object.assign(session, { pump: (e: SessionEvent) => { pumped.push(e); orig(e); } });

    const before = Date.now();
    const r = await opExt(ctx, sid, { action: 'open', specId: 'dsh', prompt: 'do it' });
    assert.equal(r.status, 200);
    assert.equal(calls.run.length, 1, 'prompt 在场 fire-and-forget run 一次');
    const run = calls.run[0]!;
    assert.equal(run['id'], 'dsh');
    assert.equal(run['label'], 'ext-dsh-1', 'label 与 open 同键（首开计数 0+1）');
    assert.equal(run['prompt'], 'do it');
    const deadlineAt = run['deadlineAt'] as number;
    assert.equal(typeof deadlineAt, 'number');
    assert.ok(deadlineAt >= before + EXTERNAL_AGENT_DEFAULT_DEADLINE_MS - 1000, 'deadline=now+EXTERNAL_AGENT_DEFAULT_DEADLINE_MS');
    assert.ok(deadlineAt <= Date.now() + EXTERNAL_AGENT_DEFAULT_DEADLINE_MS + 5000);
    assert.equal(typeof run['onEvent'], 'function', 'onEvent 出口在场');

    (run['onEvent'] as (e: SessionEvent) => void)({ type: 'notice', text: 'ext-turn-poke', ts: Date.now() });
    assert.equal(pumped.length, 1, '事件进会话泵');
    assert.equal(pumped[0]!.text, 'ext-turn-poke');
  });
});

test('op open 校验:specId 缺席/空 400;未知 specId 400 unknown external agent;坏 cwd 400;坏 sessionOptions 400', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const calls = stubExternalRunner(ctx.daemon, sid);
    for (const [body, needle] of [
      [{ action: 'open' }, 'specId must be a non-empty string'],
      [{ action: 'open', specId: '' }, 'specId must be a non-empty string'],
      [{ action: 'open', specId: 'nope' }, 'unknown external agent "nope"'],
      [{ action: 'open', specId: 'dsh', cwd: 42 }, 'cwd must be a string'],
      [{ action: 'open', specId: 'dsh', sessionOptions: { bogus: 1 } }, 'sessionOptions has unknown key'],
    ] as Array<[Record<string, unknown>, string]>) {
      const r = await opExt(ctx, sid, body);
      assert.equal(r.status, 400, `400 for ${JSON.stringify(body)}`);
      assert.ok(String(r.body['error']).includes(needle));
    }
    assert.equal(calls.openSession.length, 0, '校验面全拒,零 openSession 触达');
  });
});

test('op prompt:未知键 404;已知键 run(id=view.specId,label=key) 200 {started,key};缺参 400', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const calls = stubExternalRunner(ctx.daemon, sid, { views: [makeView('ext-dsh-1', 'dsh')] });

    const missing = await opExt(ctx, sid, { action: 'prompt' });
    assert.equal(missing.status, 400);
    assert.ok(String(missing.body['error']).includes('key must be a non-empty string'));
    const noPrompt = await opExt(ctx, sid, { action: 'prompt', key: 'ext-dsh-1' });
    assert.equal(noPrompt.status, 400);
    assert.ok(String(noPrompt.body['error']).includes('prompt must be a non-empty string'));

    const unknown = await opExt(ctx, sid, { action: 'prompt', key: 'ghost', prompt: 'hi' });
    assert.equal(unknown.status, 404, 'listSessions 键扫描未命中 404');
    assert.ok(String(unknown.body['error']).includes('ghost'));

    const r = await opExt(ctx, sid, { action: 'prompt', key: 'ext-dsh-1', prompt: 'next round' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { started: true, key: 'ext-dsh-1' });
    assert.equal(calls.run.length, 1);
    const run = calls.run[0]!;
    assert.equal(run['id'], 'dsh', 'id=已知键 view 的 specId');
    assert.equal(run['label'], 'ext-dsh-1');
    assert.equal(run['prompt'], 'next round');
    assert.equal(typeof run['deadlineAt'], 'number');
    assert.equal(typeof run['onEvent'], 'function');
  });
});

test('op open/prompt timeoutMs 动态入参：非法 400；显式 timeoutMs 决定 deadlineAt=now+timeoutMs', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const calls = stubExternalRunner(ctx.daemon, sid, { views: [makeView('ext-dsh-1', 'dsh')] });
    for (const body of [
      { action: 'open', specId: 'dsh', timeoutMs: 0 },
      { action: 'open', specId: 'dsh', timeoutMs: -5 },
      { action: 'open', specId: 'dsh', timeoutMs: 'fast' },
      { action: 'prompt', key: 'ext-dsh-1', prompt: 'hi', timeoutMs: 0 },
      { action: 'prompt', key: 'ext-dsh-1', prompt: 'hi', timeoutMs: -1 },
    ]) {
      const r = await opExt(ctx, sid, body);
      assert.equal(r.status, 400, `400 for ${JSON.stringify(body)}`);
      assert.equal(r.body['error'], 'timeoutMs must be a positive number (milliseconds)');
    }
    assert.equal(calls.run.length, 0, '校验面全拒,零 run');
    const before = Date.now();
    const open = await opExt(ctx, sid, { action: 'open', specId: 'dsh', prompt: 'do it', timeoutMs: 7000 });
    assert.equal(open.status, 200);
    const d1 = calls.run[0]!['deadlineAt'] as number;
    assert.ok(d1 >= before + 7000 - 500 && d1 <= Date.now() + 7000 + 500, 'open 显式 timeoutMs → deadlineAt=now+timeoutMs');
    const beforePrompt = Date.now();
    const prompt = await opExt(ctx, sid, { action: 'prompt', key: 'ext-dsh-1', prompt: 'next', timeoutMs: 9000 });
    assert.equal(prompt.status, 200);
    const d2 = calls.run[1]!['deadlineAt'] as number;
    assert.ok(d2 >= beforePrompt + 9000 - 500 && d2 <= Date.now() + 9000 + 500, 'prompt 显式 timeoutMs → deadlineAt=now+timeoutMs');
  });
});

test('op control 族:status/close 直通 view;INVALID_ARG 400;EXTERNAL 409;坏 approval 400;缺 key 400', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const calls = stubExternalRunner(ctx.daemon, sid, { views: [makeView('ext-dsh-1')] });

    const status = await opExt(ctx, sid, { action: 'status', key: 'ext-dsh-1' });
    assert.equal(status.status, 200);
    assert.equal((status.body as { key?: string })['key'], 'ext-dsh-1');
    assert.deepEqual(calls.control[0], { target: 'ext-dsh-1', action: 'status' }, 'control 入参 shape');

    const closeView = { ...makeView('ext-dsh-1'), state: 'dead' as const };
    Object.assign(ctx.daemon.get(sid)!.runtime.harness.externalRunner, {
      control: async (req: Record<string, unknown>) => {
        calls.control.push({ ...req });
        return ok(closeView);
      },
    });
    const close = await opExt(ctx, sid, { action: 'close', key: 'ext-dsh-1' });
    assert.equal(close.status, 200);
    assert.deepEqual(close.body, closeView, 'close 直通 view（state=dead 假体供）');

    // INVALID_ARG → 400 / EXTERNAL → 409（重盖 control 注 fail）
    Object.assign(ctx.daemon.get(sid)!.runtime.harness.externalRunner, {
      control: async () => fail('INVALID_ARG', 'unknown external session "ext-dsh-1"; known: (none)'),
    });
    const invalid = await opExt(ctx, sid, { action: 'cancel', key: 'ext-dsh-1' });
    assert.equal(invalid.status, 400);
    assert.ok(String(invalid.body['error']).includes('unknown external session'));
    Object.assign(ctx.daemon.get(sid)!.runtime.harness.externalRunner, {
      control: async () => fail('EXTERNAL', 'external session limit reached'),
    });
    const external = await opExt(ctx, sid, { action: 'reopen', key: 'ext-dsh-1' });
    assert.equal(external.status, 409);
    assert.equal(external.body['error'], 'external session limit reached');

    const badApproval = await opExt(ctx, sid, { action: 'set', key: 'ext-dsh-1', approval: 'yolo' });
    assert.equal(badApproval.status, 400);
    assert.ok(String(badApproval.body['error']).includes('approval must be'));
    const noKey = await opExt(ctx, sid, { action: 'cancel' });
    assert.equal(noKey.status, 400);
    assert.ok(String(noKey.body['error']).includes('key must be a non-empty string'));
  });
});

test('op set:sessionOptions 坏形状 400（mode 非 string）与 open 同源解析', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    const calls = stubExternalRunner(ctx.daemon, sid, { views: [makeView('ext-dsh-1')] });
    const bad = await opExt(ctx, sid, { action: 'set', key: 'ext-dsh-1', set: { mode: 5 } });
    assert.equal(bad.status, 400);
    assert.ok(String(bad.body['error']).includes('sessionOptions.mode'), '解析单点 parseSessionOptions 文案');
    const good = await opExt(ctx, sid, { action: 'set', key: 'ext-dsh-1', set: { mode: 'code' } });
    assert.equal(good.status, 200);
    assert.deepEqual(calls.control[calls.control.length - 1], { target: 'ext-dsh-1', action: 'set', set: { mode: 'code' } });
  });
});

test('op 未知 action 400 unknown action', async () => {
  await withDaemon(async (ctx) => {
    const sid = await ctx.newSession();
    stubExternalRunner(ctx.daemon, sid);
    const r = await opExt(ctx, sid, { action: 'bogus' });
    assert.equal(r.status, 400);
    assert.ok(String(r.body['error']).includes('unknown action'));
  });
});
