import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket } from 'ws';
import { GuiDaemon } from './daemon';
import type { DaemonFrame } from './daemon-wire';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import type { ChatRequest, ChatResult } from '../types';
import { UNIFIED_ID_RE } from '../ids';
import { SEMANTIC_KEYS, applySettings, loadGlobalSettings, loadProjectSettings, resetSelfFilledSlots, stripJsonComments } from '../config/settings';
import { approveMcpServer } from '../catalog/approvals';
import { PROMPT_SLOTS } from '../harness/prompts/registry';
import { setRemoteChannelEnsureResolver, setRemoteChannelResolver } from './remote-route';
import { mirrorDirFor } from './remote-config';
import type { RemoteChannel } from '../types';

/** T1 会话管理器测试：daemon 从单会话改注册表——POST /session/new 创建、/session/:id/* 会话维端点、
 *  双会话并发互不串流、全会话 teardown。既有 G1/G2 单会话用例已迁移 :id 形态（语义不变） */

/** 轮询等待（同 session.interrupt.test.ts 惯例）：20ms 片轮询直至 pred 为真，超时抛错 */
async function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 挂起适配器：模型调用永挂直至外部 signal 中止（ScriptedAdapter 非 done 卡只是空批纠偏循环，
 *  「运行中」语义不可靠——挂起卡才是运行中锁的中正模拟，形态同 session.interrupt.test.ts） */
class HangingAdapter implements ModelAdapter {
  readonly provider = 'hanging';
  calls = 0;
  async chat(req: ChatRequest): Promise<ChatResult> {
    this.calls++;
    const signal = req.signal;
    return new Promise((_, reject) => {
      if (signal?.aborted) return reject(new Error('Task interrupted'));
      signal?.addEventListener('abort', () => reject(new Error('Task interrupted')), { once: true });
    });
  }
}

/** signal 无视的挂起适配器：chat promise 永不收束（连 abort 也不理）——teardown 步骤 0 有界等待
 *  上限路径的中正模拟（HangingAdapter 会随 abort 收束，测不出 2s bound 的放行面） */
class SignalDeafAdapter implements ModelAdapter {
  readonly provider = 'deaf';
  calls = 0;
  async chat(_req: ChatRequest): Promise<ChatResult> {
    this.calls++;
    return new Promise<ChatResult>(() => {});
  }
}

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

interface Ctx {
  daemon: GuiDaemon;
  base: string;
  tmp: string;
  /** POST /session/new：root 缺省 tmp，回 sessionId（s<n>） */
  newSession: (root?: string) => Promise<string>;
}

/** tmp 回收（Windows cwd 锁迟滞兜底）：G8b T3 起 pty 用例的 shell 以 tmp 为 cwd——kill 后句柄
 *  释放可迟于收口拍（EPERM），maxRetries/retryDelay 走 fs 内建重试面 */
function rmTmp(tmp: string): void {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** 环境隔离样板：数据目录钉到本用例 tmp（focused 直跑不经 scripts/run-tests.js 预载，须自隔离用户全局区）。
 *  daemon 构造不再绑 root（会话注册表形态）——各用例经 POST /session/new 按需创建 */
async function withDaemon(model: ModelAdapter, fn: (ctx: Ctx) => Promise<void>): Promise<void> {
  const tmp = tmpdir('sunshinex-serve-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const daemon = new GuiDaemon({ model });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const base = `http://127.0.0.1:${s.port}`;
    const newSession = async (root?: string): Promise<string> => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: root ?? tmp }) });
      assert.equal(r.status, 200, 'session/new 应 200');
      const body = (await r.json()) as { sessionId: string };
      return body.sessionId;
    };
    try {
      await fn({ daemon, base, tmp, newSession });
    } finally {
      await s.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    rmTmp(tmp);
  }
}

test('① healthz 免鉴权 200；会话维端点无/错 token 401；未知路径 404', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base } = ctx;
    const h = await fetch(`${base}/healthz`);
    assert.equal(h.status, 200);
    assert.deepEqual(await h.json(), { ok: true }, 'healthz 只回 ok，零其它信息');

    // 鉴权恒在会话解析之前
    const noTokNew = await fetch(`${base}/session/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(noTokNew.status, 401, '/session/new 无 token 401');
    const badTok = await fetch(`${base}/session/s1/submit`, { method: 'POST', headers: { ...AUTH, authorization: 'Bearer wrong' }, body: JSON.stringify({ goal: 'x' }) });
    assert.equal(badTok.status, 401);
    assert.equal((await badTok.json()).error, 'unauthorized');

    const nf = await fetch(`${base}/nope`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(nf.status, 404);
    assert.equal((await nf.json()).error, 'not found');
  });
});

test('② POST /session/new：合法 root 200 回 sessionId=s1 且置激活；无 root 400；root 不存在/非目录 400', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp, daemon } = ctx;
    // 无 root：400
    const bare = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(bare.status, 400, '无 root 400');
    assert.equal((await bare.json()).error, 'root required');
    for (const bad of [undefined, 123, '']) {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: bad }) });
      assert.equal(r.status, 400, `root=${JSON.stringify(bad)} 非法 → 400`);
    }

    // root 不存在 / 指向文件：INVALID_ARG 面 → 400
    const missing = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: path.join(tmp, 'no-such-dir') }) });
    assert.equal(missing.status, 400, 'root 不存在 → 400');
    const fileRoot = path.join(tmp, 'a-file.txt');
    fs.writeFileSync(fileRoot, 'x', 'utf8');
    const notDir = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: fileRoot }) });
    assert.equal(notDir.status, 400, 'root 非目录 → 400');

    // 合法创建：sun-{项目摘要12}-{随机8} 形态、置激活、daemon.get 可达（s<n> 单调草档已退役）
    const sid = await ctx.newSession();
    assert.match(sid, UNIFIED_ID_RE, '会话 id 统一形态 sess_<uuid>（2026-12-08 用户裁定,旧 sun-摘要-随机 2026-10-23 方言退役）');
    assert.equal(daemon.activeId(), sid, '创建即置激活');
    assert.equal(daemon.get(sid)?.root, path.resolve(tmp), 'get() 回会话且 root 为解析后绝对路径');
    const second = (await (await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: tmp }) })).json()) as { ok: boolean; sessionId: string };
    assert.equal(second.ok, true, '同 root 多会话允许');
    assert.match(second.sessionId, UNIFIED_ID_RE, '第二会话同形态');
    assert.notEqual(second.sessionId, sid, '随机段两会话不同号');
    assert.equal(daemon.activeId(), second.sessionId, '最近创建者激活');

    // 未知 :id：五端点统一 404
    for (const [m, p] of [['POST', '/session/sX/submit'], ['POST', '/session/sX/steer'], ['POST', '/session/sX/interrupt'], ['POST', '/session/sX/reset'], ['GET', '/session/sX/snapshot']] as const) {
      const r = await fetch(`${base}${p}`, { method: m, headers: AUTH, body: m === 'POST' ? JSON.stringify({ goal: 'x', text: 'x' }) : undefined });
      assert.equal(r.status, 404, `${p} 未知会话 → 404`);
      assert.equal((await r.json()).error, 'unknown session');
    }
  });
});

test('③ 会话维 submit 校验面（平移）：空 body 400 / 非 JSON 400 / 非法 goal 400；合法 202 后回 idle', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base } = ctx;
    const sid = await ctx.newSession();
    const empty = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: '' });
    assert.equal(empty.status, 400, '空 body JSON 解析失败 → 400');
    const bad = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: 'not-json' });
    assert.equal(bad.status, 400, '非 JSON body → 400');
    for (const g of ['', 123, null]) {
      const r = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: g }) });
      assert.equal(r.status, 400, `goal=${JSON.stringify(g)} 非法 → 400`);
    }
    const okr = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '把测试跑绿' }) });
    assert.equal(okr.status, 202);
    assert.deepEqual(await okr.json(), { ok: true });
    const session = ctx.daemon.get(sid)!;
    await waitFor(() => session.status() === 'idle', 3000);
    assert.equal(session.status(), 'idle', '单 done 卡 run 异步完成后 status 回 idle');
  });
});

test('④ 双会话并发：各自 run 锁独立（A running 不挡 B submit）、各自 409、各自 interrupt 互不影响', async () => {
  await withDaemon(new HangingAdapter(), async (ctx) => {
    const { base, tmp, daemon } = ctx;
    const tmpB = path.join(tmp, 'root-b');
    fs.mkdirSync(tmpB, { recursive: true });
    const s1 = await ctx.newSession(); // root=tmp
    const s2 = await ctx.newSession(tmpB);
    assert.ok(s1 !== s2, '两会话 id 相异');

    const r1 = await fetch(`${base}/session/${s1}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: 'A 长任务' }) });
    assert.equal(r1.status, 202, 's1 提交受理');
    const sess1 = daemon.get(s1)!;
    const sess2 = daemon.get(s2)!;
    await waitFor(() => sess1.status() === 'running', 3000);

    // 会话 A running 不挡会话 B：B submit 仍 202（每会话独立 run 锁）
    const r2 = await fetch(`${base}/session/${s2}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: 'B 长任务' }) });
    assert.equal(r2.status, 202, 'A running 不挡 B submit');
    await waitFor(() => sess2.status() === 'running', 3000);

    // 各自 409：两会话都 running，各自拒绝二次提交
    for (const sid of [s1, s2]) {
      const again = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '再来' }) });
      assert.equal(again.status, 409, `${sid} 运行中二次 submit → 409`);
      assert.equal((await again.json()).error, 'run in progress');
    }

    // 各自 interrupt：s1 中止不影响 s2 运行态
    const it1 = await fetch(`${base}/session/${s1}/interrupt`, { method: 'POST', headers: AUTH });
    assert.equal(it1.status, 200);
    await waitFor(() => sess1.status() === 'idle', 3000);
    assert.equal(sess2.status(), 'running', 's1 中止后 s2 仍在跑（互不影响）');
    const it2 = await fetch(`${base}/session/${s2}/interrupt`, { method: 'POST', headers: AUTH });
    assert.equal(it2.status, 200);
    await waitFor(() => sess2.status() === 'idle', 3000);

    const noRun = await fetch(`${base}/session/${s1}/interrupt`, { method: 'POST', headers: AUTH });
    assert.equal(noRun.status, 409, '无运行时 interrupt → 409');
    assert.equal((await noRun.json()).error, 'no run in progress');
  });
});

test('⑤ 双会话事件流互不串流：各 root 独立装配，转录/快照各归各', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"alpha"}', '{"done":true,"reply":"beta"}']), async (ctx) => {
    const { base, tmp, daemon } = ctx;
    const tmpB = path.join(tmp, 'root-b');
    fs.mkdirSync(tmpB, { recursive: true });
    const s1 = await ctx.newSession();
    const s2 = await ctx.newSession(tmpB);

    // 两轮各归各会话（共享 daemon 级适配器依次出牌：s1 吃 alpha 卡、s2 吃 beta 卡）
    const snapOf = async (sid: string): Promise<{ messages: Array<{ kind: string; md: string }> }> => {
      const r = await fetch(`${base}/session/${sid}/snapshot`, { headers: AUTH });
      assert.equal(r.status, 200);
      return (await r.json()) as { messages: Array<{ kind: string; md: string }> };
    };
    const waitIdle = async (sid: string): Promise<void> => waitFor(() => daemon.get(sid)!.status() === 'idle', 10_000);

    const r1 = await fetch(`${base}/session/${s1}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '问 A' }) });
    assert.equal(r1.status, 202);
    await waitIdle(s1);
    const r2 = await fetch(`${base}/session/${s2}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '问 B' }) });
    assert.equal(r2.status, 202);
    await waitIdle(s2);

    const snap1 = await snapOf(s1);
    const snap2 = await snapOf(s2);
    const mds1 = snap1.messages.map((m) => m.md).join('\n');
    const mds2 = snap2.messages.map((m) => m.md).join('\n');
    assert.ok(mds1.includes('问 A') && mds1.includes('alpha'), 's1 转录含自身提交与终答(user 裸文,P11)');
    assert.ok(!mds1.includes('beta') && !mds1.includes('问 B'), 's1 不串入 s2 的事件流');
    assert.ok(mds2.includes('问 B') && mds2.includes('beta'), 's2 转录含自身提交与终答');
    assert.ok(!mds2.includes('alpha') && !mds2.includes('问 A'), 's2 不串入 s1 的事件流');
  });
});

test('⑥ 裸端点已移除：/submit /steer /interrupt 一律 404', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base } = ctx;
    for (const p of ['/submit', '/steer', '/interrupt']) {
      const r = await fetch(`${base}${p}`, { method: 'POST', headers: AUTH, body: '{}' });
      assert.equal(r.status, 404, `${p} 已退役 → 404`);
    }
  });
});

test('⑦ POST /session/:id/reset：200 清转录与影子；未知 :id 404', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base } = ctx;
    const sid = await ctx.newSession();
    const r = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '跑一轮' }) });
    assert.equal(r.status, 202);
    await waitFor(() => ctx.daemon.get(sid)!.status() === 'idle', 10_000);
    const before = (await (await fetch(`${base}/session/${sid}/snapshot`, { headers: AUTH })).json()) as { messages: unknown[] };
    assert.ok(before.messages.length > 0, 'reset 前转录非空');

    const reset = await fetch(`${base}/session/${sid}/reset`, { method: 'POST', headers: AUTH });
    assert.equal(reset.status, 200);
    assert.deepEqual(await reset.json(), { ok: true });
    const after = (await (await fetch(`${base}/session/${sid}/snapshot`, { headers: AUTH })).json()) as { messages: unknown[]; board: { tasks: Record<string, unknown> } };
    assert.equal(after.messages.length, 0, 'reset 后转录清空');
    assert.deepEqual(after.board.tasks, {}, 'reset 后影子板清空');

    const nf = await fetch(`${base}/session/sX/reset`, { method: 'POST', headers: AUTH });
    assert.equal(nf.status, 404);
  });
});

test('⑦b rename/title-get（G14.16 标题统一流）：建档后 rename 落旁车→GET 回读；/sessions 同源带 title；409/400/404 面', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}', '{"done":true,"reply":"旁路答案"}']), async (ctx) => {
    const { base } = ctx;
    const sid = await ctx.newSession();
    // 出生写退役回惰性建档（2026-10-31 幽灵会话根因修:占座壳零事件零文件）——首条消息前 rename 409
    // (无 journalId 可落旁车),title/get 200 空对象;首条消息后 rename 200 流程照旧
    const early = await fetch(`${base}/session/${sid}/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ title: '早改' }) });
    assert.equal(early.status, 409);
    assert.deepEqual(await (await fetch(`${base}/session/${sid}/title/get`, { headers: AUTH })).json(), {});
    // 跑一轮建档(journal.start 于首次持久)后再 rename:200 回显 trim;GET 回读一致
    const r = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '跑一轮' }) });
    assert.equal(r.status, 202);
    await waitFor(() => ctx.daemon.get(sid)!.status() === 'idle', 10_000);
    const rn = await fetch(`${base}/session/${sid}/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ title: '  自定义名  ' }) });
    assert.equal(rn.status, 200);
    assert.deepEqual(await rn.json(), { ok: true, title: '自定义名' });
    const g1 = await fetch(`${base}/session/${sid}/title/get`, { headers: AUTH });
    assert.deepEqual(await g1.json(), { title: '自定义名' });
    // 列表同源:GET /sessions?root= 恰一行带 title + G14.17 会话级统计(runs/tokens/上文/建档时刻)
    const rows = (await (await fetch(`${base}/sessions?root=${encodeURIComponent(ctx.tmp)}`, { headers: AUTH })).json()) as Array<{ id: string; title?: string; runs?: number; tokens?: number; steps?: number; createdAt?: string; ctxWindow?: number; model?: string }>;
    const withTitle = rows.filter((x) => x.title === '自定义名');
    assert.equal(withTitle.length, 1);
    const stat = withTitle[0]!;
    assert.equal(stat.runs, 1, 'run 收尾 meta 累积');
    assert.equal(typeof stat.tokens, 'number');
    // 步数=模型动作轮口径(2026-10-31 根修后):直答轮零工具出牌→零步,不写字段;有动作轮必 ≥1
    assert.ok(stat.steps === undefined || stat.steps >= 1, '步数口径(动作轮;零动作轮不写字段)');
    assert.equal(typeof stat.createdAt, 'string', 'header createdAt 兜底');
    assert.ok((stat.ctxWindow ?? 0) > 0, '窗口预算落 meta');
    assert.equal(typeof stat.model, 'string', '模型标识落 meta');
    // G14.29 btw:fork 旁路一轮(脚本下一步给旁路 runtime)——reply 回执 + side 会话列表滤除
    const btw = await fetch(`${base}/session/${sid}/btw`, { method: 'POST', headers: AUTH, body: JSON.stringify({ question: '为什么?' }) });
    assert.equal(btw.status, 200);
    const btwBody = (await btw.json()) as { reply: string; sessionId: string };
    assert.equal(btwBody.reply, '旁路答案');
    assert.notEqual(btwBody.sessionId, sid);
    const sideRows = (await (await fetch(`${base}/sessions?root=${encodeURIComponent(ctx.tmp)}`, { headers: AUTH })).json()) as Array<{ id: string; title?: string; side?: boolean }>;
    assert.equal(sideRows.some((r) => r.id === btwBody.sessionId), false, 'side 会话不进列表');
    assert.equal(sideRows.some((r) => r.title === '自定义名'), true, '主会话仍在列');

    // 400 面:空 title/非法 id;404 未知会话
    assert.equal((await fetch(`${base}/session/${sid}/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ title: '  ' }) })).status, 400);
    assert.equal((await fetch(`${base}/session/${sid}/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({}) })).status, 400);
    assert.equal((await fetch(`${base}/session/..%5C../rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ title: 'x' }) })).status, 400);
    assert.equal((await fetch(`${base}/session/sX/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ title: 'x' }) })).status, 404);
    assert.equal((await fetch(`${base}/session/sX/title/get`, { headers: AUTH })).status, 404);
  });
});

test('⑧ close() 幂等且 close 后 fetch 拒连', async () => {
  const tmp = tmpdir('sunshinex-serve-close-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const base = `http://127.0.0.1:${s.port}`;
    await s.close();
    await s.close(); // 幂等：二次 close 不抛
    await daemon.close(); // 句柄 close 与 daemon.close 同一收口，同样幂等
    // close 后监听已撤：fetch 连接失败以 reject 形态暴露（undici TypeError: fetch failed）
    await assert.rejects(() => fetch(`${base}/healthz`));
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('G14.69 /workspace/locate:标记文件定位所选目录(roots 覆写直指,超时回 null)', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const picked = path.join(tmp, 'picked-dir');
    fs.mkdirSync(picked, { recursive: true });
    const token = 'sunshinex-pick-abc123def456';
    fs.writeFileSync(path.join(picked, token), '', 'utf8');
    const post = async (p2: string, body: unknown): Promise<{ status: number; json: { path?: string | null; error?: string } }> => {
      const r = await fetch(`${base}${p2}`, { method: 'POST', headers: AUTH, body: JSON.stringify(body) });
      return { status: r.status, json: (await r.json()) as { path?: string | null; error?: string } };
    };
    const hit = await post('/workspace/locate', { token, roots: [tmp] });
    assert.equal(hit.status, 200);
    assert.ok(hit.json.path !== null && hit.json.path !== undefined);
    assert.equal(path.resolve(hit.json.path!).toLowerCase(), picked.toLowerCase());
    const miss = await post('/workspace/locate', { token: 'sunshinex-pick-000000000000', roots: [tmp] });
    assert.equal(miss.status, 200);
    assert.equal(miss.json.path, null);
    const bad = await post('/workspace/locate', { token: 'short', roots: [tmp] });
    assert.equal(bad.status, 400);
  });
});

test('⑨ 全会话 teardown：signal 无视的悬挂 run 不拖住 close（有界收口，双会话并行）', { timeout: 8000 }, async () => {
  const tmp = tmpdir('sunshinex-serve-teardown-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const daemon = new GuiDaemon({ model: new SignalDeafAdapter() });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const base = `http://127.0.0.1:${s.port}`;
    const tmpB = path.join(tmp, 'root-b');
    fs.mkdirSync(tmpB, { recursive: true });
    const mk = async (root: string): Promise<string> => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root }) });
      return ((await r.json()) as { sessionId: string }).sessionId;
    };
    const s1 = await mk(tmp);
    const s2 = await mk(tmpB);
    for (const sid of [s1, s2]) {
      const r = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '挂到天荒地老' }) });
      assert.equal(r.status, 202);
      await waitFor(() => daemon.get(sid)!.status() === 'running', 3000);
    }
    // 双会话各挂一个永不收束的 run：close 正常返回即全会话有界收口；若无界 await 会直接悬挂
    const t0 = Date.now();
    await s.close();
    const elapsed = Date.now() - t0;
    // 内部对 signal 无视的 run 有 2s 收口上限;判据=有界(无界即撞 8s 测试超时),上限留满载余量——
    // 单跑约 1s,全量并发跑实测 3.4s 越过旧 3s 线
    assert.ok(elapsed <= 5000, `close 应有界完成，实际 ${elapsed}ms`);
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------- G8b T3：pty daemon 接线（分配/kill 路由 + 专用 WS + teardown 插杀） ----------

/** pty WS 帧（S→C 四型）：replay/data 携 b=base64(UTF-8)；exit 携 code；error 携 message */
interface PtyFrame {
  t: 'replay' | 'data' | 'exit' | 'error';
  b?: string;
  code?: number;
  message?: string;
}

/** pty 专用 WS 开连接+帧收集（Bearer 头鉴权；message 监听构造后立刻挂——replay 帧可能与握手响应
 *  同 TCP 段到达，等 open 后再挂会丢首帧，同 daemon.ws.test openCollecting 教训） */
function openPty(url: string): Promise<{ ws: WebSocket; frames: PtyFrame[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { authorization: 'Bearer test-token' } });
    const frames: PtyFrame[] = [];
    ws.on('message', (data) => {
      frames.push(JSON.parse(data.toString()) as PtyFrame);
    });
    ws.once('open', () => resolve({ ws, frames }));
    ws.once('error', reject);
  });
}

/** data 帧流拼接解码（UTF-8）——终端输出文本的断言面 */
function ptyDataText(frames: PtyFrame[]): string {
  return frames.filter((f) => f.t === 'data').map((f) => Buffer.from(f.b ?? '', 'base64').toString('utf8')).join('');
}

/** 单帧解码（replay 重放断言面） */
function ptyDecode(f: PtyFrame): string {
  return Buffer.from(f.b ?? '', 'base64').toString('utf8');
}

test('⑩c 终端跨 daemon 重启续屏:A 写标记→A 关闭(teardown 首步落盘)→B 凭 prevPtyId 分配,首帧 replay 含标记;ptyId 跨进程不撞号', { timeout: 90_000 }, async () => {
  let prevPtyId = '';
  // 终端 cwd 落独立目录:teardown 杀壳后 Windows 进程退出滞后仍占 cwd 句柄,落 withDaemon 自身 tmp 会让其收尾 rm EPERM
  const ptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-pty-restart-'));
  try {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const sid = await ctx.newSession(ptyRoot);
    const alloc = await fetch(`${ctx.base}/session/${sid}/pty`, { method: 'POST', headers: AUTH, body: '{}' });
    prevPtyId = ((await alloc.json()) as { ptyId: string }).ptyId;
    const a = await openPty(`${ctx.base.replace(/^http/, 'ws')}/session/${sid}/pty/${prevPtyId}`);
    try {
      await waitFor(() => a.frames.length > 0, 10_000);
      a.ws.send(JSON.stringify({ t: 'in', b: Buffer.from(`node -e "process.stdout.write('restart-mark')"\r`, 'utf8').toString('base64') }));
      await waitFor(() => ptyDataText(a.frames).includes('restart-mark'), 30_000);
    } finally {
      a.ws.close();
    }
  });
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const sid = await ctx.newSession(ptyRoot);
    const alloc = await fetch(`${ctx.base}/session/${sid}/pty`, { method: 'POST', headers: AUTH, body: JSON.stringify({ prevPtyId }) });
    assert.equal(alloc.status, 200);
    const { ptyId } = (await alloc.json()) as { ptyId: string };
    assert.notEqual(ptyId, prevPtyId, '新进程 ptyId 不与旧档撞号(启动段区分)');
    const b = await openPty(`${ctx.base.replace(/^http/, 'ws')}/session/${sid}/pty/${ptyId}`);
    try {
      await waitFor(() => b.frames.length > 0, 10_000);
      assert.equal(b.frames[0].t, 'replay');
      assert.ok(ptyDecode(b.frames[0]).includes('restart-mark'), '回种:新壳首帧 replay 含旧 daemon 的屏幕内容');
    } finally {
      b.ws.close();
    }
  });
  } finally {
    try {
      fs.rmSync(ptyRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* 壳退出滞后占句柄:临时目录残留无害 */
    }
  }
});

test('⑩ pty 全链：分配→WS 回环→断线重连重放→DELETE kill(幂等)→会话 delete 全杀', { timeout: 90_000 }, async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, daemon } = ctx;
    const wsBase = base.replace(/^http/, 'ws');
    const sid = await ctx.newSession();

    // 1) 分配：POST /session/:id/pty {cols,rows} → 200 {ptyId}（pty-<n> 方言）；未知会话 404
    const alloc = await fetch(`${base}/session/${sid}/pty`, { method: 'POST', headers: AUTH, body: JSON.stringify({ cols: 80, rows: 24 }) });
    assert.equal(alloc.status, 200, 'POST /session/:id/pty 应 200');
    const { ptyId } = (await alloc.json()) as { ptyId: string };
    assert.match(ptyId, /^pty-[0-9a-f-]+\d+$/, 'ptyId 方言 pty-<启动段>-<n>(跨重启唯一;启动段=randomUuid 统一单点 2026-12-08)');
    const nf = await fetch(`${base}/session/sX/pty`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(nf.status, 404, '未知会话分配 → 404');

    // 2) WS 回环：连入首帧 replay(可能空) → in 帧下发标记命令 → data 帧流含标记
    //    （默认 shell 下命令行可用：win32 powershell / 其余 $SHELL??bash 同串均合法）
    const a = await openPty(`${wsBase}/session/${sid}/pty/${ptyId}`);
    try {
      await waitFor(() => a.frames.length > 0, 10_000);
      assert.equal(a.frames[0].t, 'replay', '连接首帧恒 replay');
      const cmd = `node -e "process.stdout.write('pty-e2e')"\r`;
      a.ws.send(JSON.stringify({ t: 'in', b: Buffer.from(cmd, 'utf8').toString('base64') }));
      await waitFor(() => ptyDataText(a.frames).includes('pty-e2e'), 30_000);
    } finally {
      a.ws.close();
    }
    await waitFor(() => a.ws.readyState === WebSocket.CLOSED, 5000);

    // 3) 断线重连（close≠kill，进程保活）：新 WS 连入 → 首帧 replay 含此前输出标记（环形缓冲重放）
    const b = await openPty(`${wsBase}/session/${sid}/pty/${ptyId}`);
    try {
      await waitFor(() => b.frames.length > 0, 10_000);
      assert.equal(b.frames[0].t, 'replay', '重连首帧恒 replay');
      assert.ok(ptyDecode(b.frames[0]).includes('pty-e2e'), '重放含断线前的输出标记');

      // 4) DELETE kill → 在线 WS 收 exit 帧(非零)后 close；重复 DELETE 幂等 200
      const kill = await fetch(`${base}/session/${sid}/pty/${ptyId}`, { method: 'DELETE', headers: AUTH });
      assert.equal(kill.status, 200, 'DELETE kill 应 200');
      assert.deepEqual(await kill.json(), { ok: true });
      await waitFor(() => b.frames.some((f) => f.t === 'exit'), 15_000);
      const exitFrame = b.frames.find((f) => f.t === 'exit')!;
      assert.notEqual(exitFrame.code, 0, '被 kill 的 pty exit 帧非零');
      await waitFor(() => b.ws.readyState === WebSocket.CLOSED, 5000);
    } finally {
      b.ws.close();
    }
    const again = await fetch(`${base}/session/${sid}/pty/${ptyId}`, { method: 'DELETE', headers: AUTH });
    assert.equal(again.status, 200, '重复 DELETE 幂等 200');
    assert.deepEqual(await again.json(), { ok: true });

    // 5) 会话 delete → killAllFor：第二台(默认 shell 存活)被连带清杀——在线 WS 收 exit 帧(非零,
    //    进程死透的可观测证据),之后新 WS 连入收 error 'pty not found'
    const alloc2 = await fetch(`${base}/session/${sid}/pty`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(alloc2.status, 200, 'body 全缺省(cols/rows 80/24)分配应 200');
    const { ptyId: ptyId2 } = (await alloc2.json()) as { ptyId: string };
    assert.notEqual(ptyId2, ptyId, '第二台 id 相异（pty-<n> 单调不复用）');
    // 2026-10-21 删除门禁:删除须先归档,而出生 journal 惰性建档——先跑一轮令其落档(适配器唯
    //  一 done 牌正为此备),再归档;归档态删除走运行时回收路径(本步验的正是 killAllFor 连带)
    const run = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '建档跑一轮' }) });
    assert.equal(run.status, 202, '提交建档 run 应 202');
    await waitFor(() => daemon.get(sid)!.attachedJournalId !== undefined, 10_000); // 首条 chain append 建档
    await waitFor(() => daemon.get(sid)!.status() === 'idle', 10_000); // 收束后再归档(在跑 409)
    const arch = await fetch(`${base}/session/${sid}/archive`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(arch.status, 200, '删除前归档应 200');
    const d = await openPty(`${wsBase}/session/${sid}/pty/${ptyId2}`);
    try {
      const del = await fetch(`${base}/session/${sid}/delete`, { method: 'POST', headers: AUTH });
      assert.equal(del.status, 200, 'idle 会话 delete 应 200');
      await waitFor(() => d.frames.some((f) => f.t === 'exit'), 15_000);
      assert.notEqual(d.frames.find((f) => f.t === 'exit')!.code, 0, 'killAllFor 插杀的 exit 帧非零');
      await waitFor(() => d.ws.readyState === WebSocket.CLOSED, 5000);
    } finally {
      d.ws.close();
    }
    const c = await openPty(`${wsBase}/session/${sid}/pty/${ptyId2}`);
    try {
      await waitFor(() => c.frames.length > 0, 10_000);
      assert.equal(c.frames[0].t, 'error', 'killAllFor 后连入 → error 帧');
      assert.equal(c.frames[0].message, 'pty not found');
      await waitFor(() => c.ws.readyState === WebSocket.CLOSED, 5000);
    } finally {
      c.ws.close();
    }
  });
});

test('⑪ pty 鉴权与未知 id：错 token 升级拒 401；未知 ptyId 升级即 error 帧后 close', { timeout: 30_000 }, async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const wsBase = ctx.base.replace(/^http/, 'ws');
    const sid = await ctx.newSession();
    // 错 token：401 拒升级——客户端 error 且无 open（同事件面 daemon.ws.test ③ 惯例）
    let sawOpen = false;
    let sawError = false;
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(`${wsBase}/session/${sid}/pty/pty-9`, { headers: { authorization: 'Bearer wrong-token' } });
      ws.on('open', () => {
        sawOpen = true;
        resolve();
      });
      ws.on('error', () => {
        sawError = true;
      });
      ws.on('close', () => resolve());
    });
    assert.equal(sawOpen, false, '错 token 不得升级成功');
    assert.equal(sawError, true, '401 拒升级应表现为客户端 error');
    // 合法 token + 未知 ptyId：升级成功但即收 error 帧后 close(1008)
    const c = await openPty(`${wsBase}/session/${sid}/pty/pty-404`);
    try {
      await waitFor(() => c.frames.length > 0, 10_000);
      assert.equal(c.frames[0].t, 'error', '未知 ptyId 首帧 error');
      assert.equal(c.frames[0].message, 'pty not found');
      await waitFor(() => c.ws.readyState === WebSocket.CLOSED, 5000);
    } finally {
      c.ws.close();
    }
  });
});

// ---------- G8e-T4：ptyId↔owner 归属校验（跨会话删/连 fail-closed；幂等面维持） ----------

test('⑪b pty owner 校验：会话 A 分配 B 删→404(不误杀)/本会话删→200/不在 id→200 幂等；B 连 A 的 pty→error 帧后 close', { timeout: 60_000 }, async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base } = ctx;
    const wsBase = base.replace(/^http/, 'ws');
    const sidA = await ctx.newSession();
    const sidB = await ctx.newSession();

    // 1) A 分配 pty → B 对同一 pty DELETE → 404（owner 不符：不 kill 不误杀他人终端）
    const alloc = await fetch(`${base}/session/${sidA}/pty`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(alloc.status, 200);
    const { ptyId } = (await alloc.json()) as { ptyId: string };
    const cross = await fetch(`${base}/session/${sidB}/pty/${ptyId}`, { method: 'DELETE', headers: AUTH });
    assert.equal(cross.status, 404, '跨会话 DELETE → 404');
    assert.deepEqual(await cross.json(), { error: 'pty not found for session' });

    // 2) 本会话 DELETE → 200；每台 kill 均挂 A 的 WS 观测 exit 帧+CLOSED（进程死透的可观测等待——
    //    Windows cwd 锁迟滞下 rmTmp EPERM 的预防面，同 ⑩ 步 4 惯例）
    const own = await openPty(`${wsBase}/session/${sidA}/pty/${ptyId}`);
    try {
      await waitFor(() => own.frames.length > 0, 10_000);
      assert.equal(own.frames[0].t, 'replay', 'owner 会话正常 attach 首帧 replay');
      const kill = await fetch(`${base}/session/${sidA}/pty/${ptyId}`, { method: 'DELETE', headers: AUTH });
      assert.equal(kill.status, 200, 'owner 会话 DELETE → 200');
      assert.deepEqual(await kill.json(), { ok: true });
      await waitFor(() => own.frames.some((f) => f.t === 'exit'), 15_000);
      await waitFor(() => own.ws.readyState === WebSocket.CLOSED, 5000);
    } finally {
      own.ws.close();
    }
    // 3) 同 id 已不在 Manager → 再删 200 幂等（kill 幂等面不因归属校验回退）
    const gone = await fetch(`${base}/session/${sidA}/pty/${ptyId}`, { method: 'DELETE', headers: AUTH });
    assert.equal(gone.status, 200, '不在 Manager 的 id 再删 → 200 幂等');
    assert.deepEqual(await gone.json(), { ok: true });

    // 4) B 连 A 的第二台 pty（WS attach）→ error 'pty not found for session' 后 close(1008)；
    //    A 自己随后仍可连（错位连不伤条目），首帧恒 replay；收尾 A DELETE → exit 帧观测后 CLEAN 退场
    const alloc2 = await fetch(`${base}/session/${sidA}/pty`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(alloc2.status, 200);
    const { ptyId: ptyId2 } = (await alloc2.json()) as { ptyId: string };
    const w = await openPty(`${wsBase}/session/${sidB}/pty/${ptyId2}`);
    try {
      await waitFor(() => w.frames.length > 0, 10_000);
      assert.equal(w.frames[0].t, 'error', '跨会话 attach 首帧 error');
      assert.equal(w.frames[0].message, 'pty not found for session');
      await waitFor(() => w.ws.readyState === WebSocket.CLOSED, 5000);
    } finally {
      w.ws.close();
    }
    const ok = await openPty(`${wsBase}/session/${sidA}/pty/${ptyId2}`);
    try {
      await waitFor(() => ok.frames.length > 0, 10_000);
      assert.equal(ok.frames[0].t, 'replay', 'owner 会话连入不受跨会话错连影响');
      const kill2 = await fetch(`${base}/session/${sidA}/pty/${ptyId2}`, { method: 'DELETE', headers: AUTH });
      assert.equal(kill2.status, 200);
      await waitFor(() => ok.frames.some((f) => f.t === 'exit'), 15_000);
      await waitFor(() => ok.ws.readyState === WebSocket.CLOSED, 5000);
    } finally {
      ok.ws.close();
    }
  });
});

// ---------- G8b T4:tree 端点(GET /session/:id/tree 单层目录列举) ----------

test('⑫ tree:单层列举/忽略集/上限截断/判界 403/根缺省/404/400', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    // 会话 root(独立于 tmp 根:data 目录/逃逸靶不混入 root 列举):dirA/(fileA.ts+sub/)、fileB.ts、
    // 忽略集四目录(.git/node_modules/dist/dist-gui——造在场以证「在场也不枚举」)
    const root = path.join(tmp, 'root');
    fs.mkdirSync(path.join(root, 'dirA', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dirA', 'fileA.ts'), 'x', 'utf8');
    fs.writeFileSync(path.join(root, 'fileB.ts'), 'x', 'utf8');
    for (const ign of ['.git', 'node_modules', 'dist', 'dist-gui']) fs.mkdirSync(path.join(root, ign));
    const sid = await ctx.newSession(root);
    const tree = async (q: string | null): Promise<Response> =>
      fetch(q === null ? `${base}/session/${sid}/tree` : `${base}/session/${sid}/tree?path=${encodeURIComponent(q)}`, { headers: AUTH });

    // —— 根缺省(无 path 参数)与 ?path=(空串)同义=会话 root:单层(dirA 内 sub/fileA.ts 不在)、
    //    忽略集不枚举、目录先序字母序、无 truncated 字段 ——
    for (const r of [await tree(null), await tree('')]) {
      assert.equal(r.status, 200, '根缺省/空 path 应 200');
      assert.deepEqual(await r.json(), { entries: [{ name: 'dirA', kind: 'dir' }, { name: 'fileB.ts', kind: 'file' }] }, '目录先序字母序,忽略集与深层不枚举');
    }

    // —— 子目录单层:dirA 内 [{sub,dir},{fileA.ts,file}]——目录段先+同段字母序 ——
    const sub = await tree('dirA');
    assert.equal(sub.status, 200);
    assert.deepEqual(await sub.json(), { entries: [{ name: 'sub', kind: 'dir' }, { name: 'fileA.ts', kind: 'file' }] });

    // —— 上限:501 项目录 → 截断恰 500 + truncated:true(且截断保序:首尾可对位) ——
    const many = path.join(root, 'many');
    fs.mkdirSync(many);
    for (let i = 0; i < 501; i++) fs.writeFileSync(path.join(many, `f${String(i).padStart(3, '0')}.ts`), 'x', 'utf8');
    const rMany = await tree('many');
    assert.equal(rMany.status, 200);
    const bMany = (await rMany.json()) as { entries: Array<{ name: string; kind: string }>; truncated?: boolean };
    assert.equal(bMany.entries.length, 500, '501 项截断至 500');
    assert.equal(bMany.truncated, true, '超限带 truncated:true');
    assert.equal(bMany.entries[0].name, 'f000.ts', '截断保序:首项 f000.ts');
    assert.equal(bMany.entries[499].name, 'f499.ts', '截断保序:末项 f499.ts(f500.ts 被裁)');

    // —— 越界放开(2026-10-29 用户裁定「任何目录都能打开,只是访问而已」):../ 相对路径 200 列表 ——
    fs.mkdirSync(path.join(tmp, 'outside'));
    const rOpen = await tree('../outside');
    assert.equal(rOpen.status, 200, '读取面信任域门退役:任意路径可列表');

    // —— 不存在 404 / 非目录 400 ——
    const r404 = await tree('nope');
    assert.equal(r404.status, 404);
    assert.deepEqual(await r404.json(), { error: 'not found' });
    const r400 = await tree('fileB.ts');
    assert.equal(r400.status, 400);
    assert.deepEqual(await r400.json(), { error: 'not a directory' });

    // —— 链接条目按 stat 跟随实态分型(win32 junction 恒可造;无特权环境造链失败即跳过本段) ——
    const links = path.join(root, 'links');
    fs.mkdirSync(links);
    try {
      const toDir = path.join(links, 'toDir');
      if (process.platform === 'win32') fs.symlinkSync(path.join(root, 'dirA'), toDir, 'junction');
      else fs.symlinkSync(path.join(root, 'dirA'), toDir, 'dir');
      fs.symlinkSync(path.join(root, 'fileB.ts'), path.join(links, 'toFile'), 'file');
      const rLinks = await tree('links');
      assert.equal(rLinks.status, 200);
      assert.deepEqual(await rLinks.json(), { entries: [{ name: 'toDir', kind: 'dir' }, { name: 'toFile', kind: 'file' }] }, '链接按跟随实态:目录链接=dir,文件链接=file');
    } catch {
      // symlink 特权缺场(非 dev-mode win32 等):链接面留实现注释口径,不阻塞
    }
  });
});

// ---------- G14.2xx:tree?query= 全层级搜索(项目路径索引/名包含/忽略集跳过/有界截断/基目录锚定/环路防入) ----------

test('⑫b tree 搜索:?query= 索引命中全层级/忽略集跳过/命中上限截断/refresh 强制重建/path 基目录锚定/符号链接环不入', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const root = path.join(tmp, 'root');
    // fixture:deep/needle.ts(深层文件)、NeedleDir/inside.ts(目录命中+大小写不敏感)、
    // node_modules/needle.ts(忽略集跳过)、fileB.ts(不命中);many/ 120 枚 needle-0xx(上限截断
    // 靶,首段断言后建——不混入首搜索)
    fs.mkdirSync(path.join(root, 'deep'), { recursive: true });
    fs.writeFileSync(path.join(root, 'deep', 'needle.ts'), 'x', 'utf8');
    fs.mkdirSync(path.join(root, 'NeedleDir'));
    fs.writeFileSync(path.join(root, 'NeedleDir', 'inside.ts'), 'x', 'utf8');
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.writeFileSync(path.join(root, 'node_modules', 'needle.ts'), 'x', 'utf8');
    fs.writeFileSync(path.join(root, 'fileB.ts'), 'x', 'utf8');
    const sid = await ctx.newSession(root);
    const search = async (q: string, baseDir?: string, refresh?: boolean): Promise<Response> => {
      const u = new URL(`${base}/session/${sid}/tree`);
      u.searchParams.set('query', q);
      if (baseDir !== undefined) u.searchParams.set('path', baseDir);
      if (refresh === true) u.searchParams.set('refresh', '1');
      return fetch(u, { headers: AUTH });
    };

    // —— 全层级命中:深层文件+目录(大小写不敏感,path=相对基目录 / 分隔);node_modules 跳过;
    //    不命中条目不现;目录段先序,无 truncated ——
    const r = await search('needle');
    assert.equal(r.status, 200);
    const body = (await r.json()) as { results: Array<{ path: string; name: string; kind: string }>; truncated?: boolean };
    assert.deepEqual(body.results, [
      { path: 'NeedleDir', name: 'NeedleDir', kind: 'dir' },
      { path: 'deep/needle.ts', name: 'needle.ts', kind: 'file' },
    ], '全层级命中:目录先序,忽略集跳过');

    // —— TTL 内索引复用:many/ 此时建,不 refresh 仍旧索引 → 0 命中(缓存时效语义锚) ——
    const many = path.join(root, 'many');
    fs.mkdirSync(many);
    for (let i = 0; i < 120; i++) fs.writeFileSync(path.join(many, `needle-${String(i).padStart(3, '0')}.ts`), 'x', 'utf8');
    const rStale = await search('needle-0');
    assert.equal(rStale.status, 200);
    assert.equal(((await rStale.json()) as { results: unknown[] }).results.length, 0, 'TTL 内复用旧索引(夹具后建不可见)');

    // —— 命中上限:refresh=1 强制重建 → needle-0xx 恰 100 枚(000-099)→ 恰 100 条 + truncated:true ——
    const rCap = await search('needle-0', undefined, true);
    assert.equal(rCap.status, 200);
    const bCap = (await rCap.json()) as { results: Array<{ name: string }>; truncated?: boolean };
    assert.equal(bCap.results.length, 100, '命中上限 100');
    assert.equal(bCap.truncated, true, '超限带 truncated:true');
    assert.equal(bCap.results[0].name, 'needle-000.ts', '截断保序:首项');
    assert.equal(bCap.results[99].name, 'needle-099.ts', '截断保序:末项');

    // —— path 基目录锚定:?query+?path=deep → 命中相对 deep 表出 ——
    const rDeep = await search('needle', 'deep');
    assert.equal(rDeep.status, 200);
    assert.deepEqual(await rDeep.json(), { results: [{ path: 'needle.ts', name: 'needle.ts', kind: 'file' }] });

    // —— 空 query 同义单层面(不触发搜索):root 直出 dirA/fileB 形 ——
    const rEmpty = await search('');
    assert.equal(rEmpty.status, 200);
    const bEmpty = (await rEmpty.json()) as { entries?: unknown[]; results?: unknown };
    assert.equal(bEmpty.results, undefined, '空 query 走单层列举面');
    assert.equal(Array.isArray(bEmpty.entries), true, '空 query 应答 entries 形');

    // —— 基目录不存在 404(判界/存在性与单层同口径) ——
    const r404 = await search('needle', 'nope');
    assert.equal(r404.status, 404);

    // —— 符号链接环:root 自指链接命中后 realPath 已访不再入(死循环防;造链失败即跳过本段) ——
    try {
      const loop = path.join(root, 'needleLoop');
      if (process.platform === 'win32') fs.symlinkSync(root, loop, 'junction');
      else fs.symlinkSync(root, loop, 'dir');
      const rLoop = await search('needleLoop', undefined, true);
      assert.equal(rLoop.status, 200);
      assert.deepEqual(await rLoop.json(), { results: [{ path: 'needleLoop', name: 'needleLoop', kind: 'dir' }] }, '环路不入:链接本体命中即止');
    } catch {
      // symlink 特权缺场:环路面留实现注释口径,不阻塞
    }
  });
});

// ---------- G8c T2:/settings 端点(GET effective 视图/来源分层 + PUT 结构化改写/自填槽清除重载) ----------

/** /settings 响应 keys 行面 */
interface SettingsKeyRow {
  key: string;
  value: string | null;
  source: 'env' | 'project' | 'global' | 'default';
  envOverride: boolean;
}

// ---------- 2026-10-24 用户裁定:搜索非 git 忽略优先(忽略组殿后+ignored 标随行) ----------

test('⑫c tree 搜索:git 忽略项殿后(check-ignore 判定,ignored 标随行;非仓库优雅降级为无忽略组)', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const root = path.join(tmp, 'root');
    // fixture:git 仓库+.gitignore(ign-dir/ 与 *.ignlog);needle-top.ts 非忽略先行;
    // ign-dir 忽略目录单行带标(内容不入索引——波次 BFS 忽略目录不入队),needle.ignlog 忽略文件带标
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, '.gitignore'), 'ign-dir/\n*.ignlog\n', 'utf8');
    fs.writeFileSync(path.join(root, 'needle-top.ts'), 'x', 'utf8');
    fs.mkdirSync(path.join(root, 'ign-dir'));
    fs.writeFileSync(path.join(root, 'ign-dir', 'needle-deep.ts'), 'x', 'utf8');
    fs.writeFileSync(path.join(root, 'needle.ignlog'), 'x', 'utf8');
    execFileSync('git', ['-C', root, 'init'], { windowsHide: true });
    const sid = await ctx.newSession(root);
    const search = async (q: string): Promise<Array<{ path: string; ignored?: boolean }>> => {
      const u = new URL(`${base}/session/${sid}/tree`);
      u.searchParams.set('query', q);
      const r = await fetch(u, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { results: Array<{ path: string; ignored?: boolean }>; truncated?: boolean };
      assert.notEqual(b.truncated, true, '小 fixture 无截断(truncated 缺省/false 均为未截断口径)');
      return b.results.map((x) => ({ path: x.path, ignored: x.ignored === true }));
    };
    // 'needle':非忽略 needle-top 先行;忽略文件 needle.ignlog 殿后带标
    assert.deepEqual(await search('needle'), [
      { path: 'needle-top.ts', ignored: false },
      { path: 'needle.ignlog', ignored: true },
    ], '非忽略先行,忽略文件殿后带标');
    // 'ign':忽略目录单行带标——其内容(needle-deep.ts)不入索引(波次 BFS 忽略目录不入队);
    // .gitignore 自身含 ign 且非忽略,排正常组首位
    assert.deepEqual(await search('ign'), [
      { path: '.gitignore', ignored: false },
      { path: 'ign-dir', ignored: true },
      { path: 'needle.ignlog', ignored: true },
    ], '忽略目录单行带标,内容不入索引');
  });
});

/** /settings 响应整体(断言所需的子集面) */
interface SettingsBody {
  keys: SettingsKeyRow[];
  permissions: {
    merged: { deny: string[]; allow: string[]; additionalDirs: string[] };
    project: { deny: string[]; allow: string[]; additionalDirs: string[] };
    global: { deny: string[]; allow: string[]; additionalDirs: string[] };
  };
  providers: {
    choices: Array<{ id: string; provider: string }>;
    apiKeyPresent: Record<string, boolean>;
    warnings: string[];
    /** Task 27.5:entries 行 origin 归因(项目 providers 键在场整键遮蔽→该面全部 'project';否则 'global') */
    entries?: Array<{ name: string; origin?: 'project' | 'global' }>;
  };
  /** G8d T5:两级 settings.json 的 flatten 告警(未知键,含历史退役键)——项目先行拼全局 */
  warnings: string[];
}

/** /settings 系用例环境隔离(在 withDaemon 惯例上增设全局配置面;G8c T2/T3 两 describe 共用):
 *  - HOME/USERPROFILE 重定向 fakeHome:全局 settings/mcp 面不触碰真实用户家
 *  - SUNSHINEX_* 槽全量快照→清空→复原:用例内 applySettings 自填与 PUT reload 都写槽,结束必须回到
 *    进入前态(进入时在场者复原值、新增者删除、用例中被删的既有槽回植)
 *  - 自填集结束清空(resetSelfFilledSlots):用例登记的自填槽不复串后续用例的来源判定 */
async function withSettingsDaemon(fn: (ctx: { daemon: GuiDaemon; base: string; tmp: string; home: string }) => Promise<void>): Promise<void> {
  const tmp = tmpdir('sunshinex-settings-');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, '.sunshinex'), { recursive: true });
  const prev = { data: process.env.SUNSHINEX_DATA_DIR, home: process.env.HOME, userProfile: process.env.USERPROFILE };
  const envSnap = new Map<string, string>();
  for (const k of Object.keys(process.env)) if (k.startsWith('SUNSHINEX_')) envSnap.set(k, process.env[k]!);
  try {
    // 清空 SUNSHINEX_* 面(含 run-tests.js 预载的 DATA_DIR 等)再钉本用例值:来源判定不被外部环境染
    for (const k of [...envSnap.keys()]) delete process.env[k];
    process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    try {
      await fn({ daemon, base: `http://127.0.0.1:${s.port}`, tmp, home });
    } finally {
      await s.close();
    }
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!k.startsWith('SUNSHINEX_')) continue;
      if (envSnap.has(k)) process.env[k] = envSnap.get(k)!;
      else delete process.env[k];
    }
    for (const [k, v] of envSnap) if (process.env[k] === undefined) process.env[k] = v;
    resetSelfFilledSlots();
    if (prev.data === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prev.data;
    if (prev.home === undefined) delete process.env.HOME; else process.env.HOME = prev.home;
    if (prev.userProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prev.userProfile;
    rmTmp(tmp);
  }
}

describe('G8c T2 /settings 端点', () => {
  test('⑬ GET 无 root:真导出 env+envOverride / global / default 三态;键序=SEMANTIC_KEYS;无 token 401', async () => {
    await withSettingsDaemon(async ({ base, home }) => {
      const writeGlobal = (json: unknown): void =>
        fs.writeFileSync(path.join(home, '.sunshinex', 'settings.json'), JSON.stringify(json, null, 2), 'utf8');
      process.env.SUNSHINEX_LANGUAGE = 'env-lang'; // 真导出(shell 面):装载链只填缺省,不覆盖
      writeGlobal({ tier: 'global-tier', contextWindow: 160000 });
      // 模拟 CLI 入口装载链(daemon 本体不调链、继承入口 env——测试进程内等价复现同一对调用)
      applySettings(loadGlobalSettings());

      const noAuth = await fetch(`${base}/settings`);
      assert.equal(noAuth.status, 401, '/settings 无 token 401');

      const r = await fetch(`${base}/settings`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SettingsBody;
      assert.deepEqual(body.keys.map((k) => k.key), Object.keys(SEMANTIC_KEYS), '键序=SEMANTIC_KEYS 键序(全语义键)');
      const row = (key: string): SettingsKeyRow => body.keys.find((k) => k.key === key)!;
      assert.deepEqual(row('language'), { key: 'language', value: 'env-lang', source: 'env', envOverride: true }, '真导出=env 最优先+禁编徽标');
      assert.deepEqual(row('tier'), { key: 'tier', value: 'global-tier', source: 'global', envOverride: false }, '全局文件键自填→global');
      assert.deepEqual(row('contextWindow'), { key: 'contextWindow', value: '160000', source: 'global', envOverride: false }, '数字键 String 归一后回显');
      assert.deepEqual(row('maxSteps'), { key: 'maxSteps', value: '400', source: 'default', envOverride: false }, '未配置=default+实际默认值 400（设置页展示实际值而非占位符）');
      assert.deepEqual(row('teamTokenCap'), { key: 'teamTokenCap', value: '0', source: 'default', envOverride: false }, 'teamTokenCap 收编语义键面；默认 0=不限制为实际值');
      assert.deepEqual(row('maxTokens'), { key: 'maxTokens', value: '0', source: 'default', envOverride: false }, 'maxTokens 默认 0=不限制');
      assert.deepEqual(row('projectsDir'), { key: 'projectsDir', value: path.join(home, '.sunshinex', 'projects'), source: 'default', envOverride: false }, '目录默认返回运行环境实际绝对路径');
      assert.deepEqual(row('sunxDir'), { key: 'sunxDir', value: path.join(home, '.sunshinex', 'sunx'), source: 'default', envOverride: false });
      assert.deepEqual(row('channelsDir'), { key: 'channelsDir', value: path.join(home, '.sunshinex', 'channels'), source: 'default', envOverride: false });
      assert.deepEqual(row('userSkillsDir'), { key: 'userSkillsDir', value: path.join(home, '.sunshinex', 'skills'), source: 'default', envOverride: false });
      assert.deepEqual(row('globalAgents'), { key: 'globalAgents', value: path.join(home, '.sunshinex'), source: 'default', envOverride: false });
      assert.deepEqual(row('kbBackend'), { key: 'kbBackend', value: 'local-json', source: 'default', envOverride: false }, '下拉项默认返回实际选项值');
      assert.equal(row('shell').source, 'default');
      assert.ok((row('shell').value ?? '').length > 0, 'shell 默认返回实际解析路径');
    });
  });

  test('⑬-b settings PUT ssh root：远端不可达 fail-closed 502（静默继续=写空镜像→下次 pull 覆写远端的方向性事故,D135⑤）', async () => {
    await withSettingsDaemon(async ({ base }) => {
      const r = await fetch(`${base}/settings`, {
        method: 'PUT',
        headers: AUTH,
        body: JSON.stringify({ scope: 'project', root: 'ssh://no-such-host-gui-verify-zz9x/workspace', updates: { language: 'zh-CN' } }),
      });
      assert.equal(r.status, 502, `远端不可达应 502 fail-closed`);
      const b = (await r.json()) as { error: string };
      assert.match(b.error, /remote mirror pull failed/, '502 错误面=镜像预拉失败(非笼统 500)');
    });
  });

  test('⑭ GET ?root=项目:项目键 source=project 覆盖 global 同键;槽缺但项目文件有值→project/null', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const writeGlobal = (json: unknown): void =>
        fs.writeFileSync(path.join(home, '.sunshinex', 'settings.json'), JSON.stringify(json, null, 2), 'utf8');
      const proj = path.join(tmp, 'proj');
      const writeProject = (json: unknown): void => {
        fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
        fs.writeFileSync(path.join(proj, '.sunshinex', 'settings.json'), JSON.stringify(json, null, 2), 'utf8');
      };
      writeGlobal({ tier: 'g-tier', language: 'en', contextWindow: 111111 });
      writeProject({ tier: 'p-tier', shell: 'proj-shell' });
      applySettings(loadProjectSettings(proj));
      applySettings(loadGlobalSettings());

      const r = await fetch(`${base}/settings?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SettingsBody;
      const row = (key: string): SettingsKeyRow => body.keys.find((k) => k.key === key)!;
      assert.deepEqual(row('tier'), { key: 'tier', value: 'p-tier', source: 'project', envOverride: false }, '项目键覆盖 global 同键→project');
      assert.deepEqual(row('shell'), { key: 'shell', value: 'proj-shell', source: 'project', envOverride: false }, '项目独有键→project（model 键 2026-10-28 退役，抽查键换 shell）');
      assert.deepEqual(row('language'), { key: 'language', value: 'en', source: 'global', envOverride: false }, '项目未配置槽回退 global');
      assert.deepEqual(row('contextWindow'), { key: 'contextWindow', value: '111111', source: 'global', envOverride: false });

      // 槽缺(daemon 从未装载过该 root 的链,SUNSHINEX_MAX_TOKENS 亦未被任何先序装载触碰)+项目文件
      // 有值:source 走文件链→project,value 恒 env 槽面→null(仅视图归因,不反写 env)
      const projB = path.join(tmp, 'proj-b');
      fs.mkdirSync(path.join(projB, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(projB, '.sunshinex', 'settings.json'), JSON.stringify({ maxTokens: 12345 }), 'utf8');
      const rb = await fetch(`${base}/settings?root=${encodeURIComponent(projB)}`, { headers: AUTH });
      assert.equal(rb.status, 200);
      const rowb = ((await rb.json()) as SettingsBody).keys.find((k) => k.key === 'maxTokens')!;
      assert.deepEqual(rowb, { key: 'maxTokens', value: '12345', source: 'project', envOverride: false }, '项目文件有值→按所选根解析直接进有效面(项目级语义键生效)');
    });
  });

  test('⑮ permissions 两级+merged 三面;providers choices(项目整键遮蔽)/apiKeyPresent 布尔/warnings', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      fs.writeFileSync(path.join(home, '.sunshinex', 'settings.json'), JSON.stringify({
        permissions: { deny: ['Bash(rm*)'], allow: ['Read(*)'] },
        providers: [{ name: 'gp', baseUrl: 'https://gp.example', models: [{ model: 'gm' }] }],
      }, null, 2), 'utf8');
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.sunshinex', 'settings.json'), JSON.stringify({
        permissions: { deny: ['Bash(rm*)', 'Write(/secret/*)'], additionalDirs: ['C:/extra'] },
        providers: [
          { name: 'pp', baseUrl: 'https://pp.example', apiKey: 'sk-present', models: [{ model: 'pm1' }, { model: 'pm2' }] },
          { name: 'broken', models: [] }, // 坏条目(缺 baseUrl)→warning 且该源跳过
        ],
      }, null, 2), 'utf8');

      const r = await fetch(`${base}/settings?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SettingsBody;
      assert.deepEqual(body.permissions.global, { deny: ['Bash(rm*)'], allow: ['Read(*)'], additionalDirs: [], additionalHosts: [] }, 'global 级原样');
      assert.deepEqual(body.permissions.project, { deny: ['Bash(rm*)', 'Write(/secret/*)'], allow: [], additionalDirs: ['C:/extra'], additionalHosts: [] }, 'project 级原样');
      assert.deepEqual(body.permissions.merged, { deny: ['Bash(rm*)', 'Write(/secret/*)'], allow: ['Read(*)'], additionalDirs: ['C:/extra'], additionalHosts: [] }, 'merged=两级拼接去重(loadPermissions 同口径)');
      assert.deepEqual(body.providers.choices.map((c) => c.id), ['pp/pm1', 'pp/pm2'], '项目 providers 在场即整键遮蔽全局');
      assert.deepEqual(body.providers.apiKeyPresent, { pp: true }, '密钥在场性=布尔(条目 apiKey 在场;2026-11-22 内联裁定,值随 entries 回显)');
      assert.equal(body.providers.warnings.length, 1, '坏条目产出一条 warning');
      assert.ok(body.providers.warnings[0]!.includes('broken'), 'warning 指名坏源');
      // Task 27.5 entries origin 归因:项目键在场=整键遮蔽 → 该面全部条目 origin='project'
      // (全局 gp 被遮蔽不入 entries——choices 面已钉;T26 全键遮蔽陷阱的观察面)
      assert.deepEqual(
        (body.providers.entries ?? []).map((e) => [e.name, e.origin]),
        [['pp', 'project']],
        '项目键在场→entries 全部 origin=project(整键遮蔽,全局源不混列)',
      );
      // 无 root=仅全局面:entries origin='global'
      const gView = await fetch(`${base}/settings`, { headers: AUTH });
      assert.equal(gView.status, 200);
      const gViewBody = (await gView.json()) as SettingsBody;
      assert.deepEqual(
        (gViewBody.providers.entries ?? []).map((e) => [e.name, e.origin]),
        [['gp', 'global']],
        '无 root 仅全局面→entries origin=global',
      );
    });
  });

  test('⑯ PUT 改键→GET 反映+盘上复读(保留 version/env/permissions/未知键);未知键/退役键/类型坏/缺 root 400;null 删键', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      const file = path.join(proj, '.sunshinex', 'settings.json');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const original = {
        version: 1,
        maxSteps: 100,
        tier: 'keep-me',
        env: { SUNSHINEX_API_KEY: 'preserve-me' },
        permissions: { deny: ['Bash(rm*)'] },
        customKey: { nested: true },
      };
      fs.writeFileSync(file, JSON.stringify(original, null, 2), 'utf8');
      applySettings(loadProjectSettings(proj));
      applySettings(loadGlobalSettings()); // 无全局文件——no-op

      const put = async (body: unknown): Promise<Response> =>
        fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify(body) });

      // 改键+新增键:盘上复读保留 version/env/permissions/未知键
      const ok = await put({ root: proj, updates: { maxSteps: 50, maxTokens: 999999 } });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { ok: true });
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
        ...original,
        maxSteps: 50,
        maxTokens: 999999,
      }, '结构化改写只动目标键,其余原样保留');

      const g = await fetch(`${base}/settings?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      const gBody = (await g.json()) as SettingsBody;
      const row = (key: string): SettingsKeyRow => gBody.keys.find((k) => k.key === key)!;
      assert.deepEqual(row('maxSteps'), { key: 'maxSteps', value: '50', source: 'project', envOverride: false }, 'PUT 后 GET 反映新值(自填槽已重载;model 键 2026-10-28 退役,抽查键换 maxSteps)');

      // 校验面 400(目标文件不被动)
      const before400 = fs.readFileSync(file, 'utf8');
      const unknown = await put({ root: proj, updates: { modle: 'x' } });
      assert.equal(unknown.status, 400, '拼错键 400');
      assert.ok(((await unknown.json()) as { error: string }).error.includes('unknown'), '未知键提示');
      const proto = await put({ root: proj, updates: { toString: 'x' } });
      assert.equal(proto.status, 400, '原型键穿透守卫:Object.hasOwn 判定,toString 不在自键集即 400(值比对会被 Object.prototype 解析穿透)');
      // 历史退役键(2026-10-29 去兼容清理撤专属指引面)与拼错键同判:400 通用未知键文案、盘零触碰
      const retired = await put({ root: proj, updates: { dataDir: 'x' } });
      assert.equal(retired.status, 400, '退役键 400');
      assert.ok(((await retired.json()) as { error: string }).error.includes('unknown'), '退役键走通用未知键文案(专属指引面已删)');
      const retiredModel = await put({ root: proj, updates: { model: 'x' } });
      assert.equal(retiredModel.status, 400, '退役键 model 400');
      assert.ok(((await retiredModel.json()) as { error: string }).error.includes('unknown'), 'model 退役同样通用未知键文案');
      const badType = await put({ root: proj, updates: { maxSteps: true } });
      assert.equal(badType.status, 400, '值类型非 string|number|null 400');
      const noRoot = await put({ updates: { language: 'x' } });
      assert.equal(noRoot.status, 400, '缺 root 400(PUT 恒项目级,全局走 raw 编辑)');
      const badUpdates = await put({ root: proj, updates: ['not', 'object'] });
      assert.equal(badUpdates.status, 400, 'updates 非对象 400');
      assert.equal(fs.readFileSync(file, 'utf8'), before400, '400 面零盘上副作用');

      // null=删键:盘上键消失,GET 回 default/null
      const del = await put({ root: proj, updates: { tier: null } });
      assert.equal(del.status, 200);
      const onDisk = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
      assert.equal('tier' in onDisk, false, 'null 删键');
      const g2 = await fetch(`${base}/settings?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      const tierRow = ((await g2.json()) as SettingsBody).keys.find((k) => k.key === 'tier')!;
      assert.deepEqual(tierRow, { key: 'tier', value: null, source: 'default', envOverride: false }, '删键后槽清+回 default');
    });
  });

  test('⑰ 含注释文件 PUT→手术写(注释保留,只动目标键);多行值等不支持形态 409,盘上原样', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      const file = path.join(proj, '.sunshinex', 'settings.json');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const raw = [
        '{',
        '  // 头注释',
        '  "version": 1,',
        '  "language": "en",          // 界面语言 en|zh',
        '  "contextWindow": 1000000,  // 上下文窗口',
        '  /* 块注释',
        '     跨行 */',
        '  "tier": "large"',
        '}',
        '',
      ].join('\n');
      fs.writeFileSync(file, raw, 'utf8');

      // 改值:注释逐字保留,只动目标键;块注释行原样
      const r = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ root: proj, updates: { language: 'zh-CN', contextWindow: 200000 } }) });
      assert.equal(r.status, 200);
      const onDisk = fs.readFileSync(file, 'utf8');
      assert.ok(onDisk.includes('"language": "zh-CN",          // 界面语言 en|zh'), '行尾注释逐字保留');
      assert.ok(onDisk.includes('"contextWindow": 200000,  // 上下文窗口'), '改值行注释保留');
      assert.ok(onDisk.includes('/* 块注释'), '跨行块注释保留');
      assert.ok(onDisk.includes('"tier": "large"'), '未触及键原样');
      const parsed = JSON.parse(stripJsonComments(onDisk)) as Record<string, unknown>;
      assert.equal(parsed['language'], 'zh-CN');
      assert.equal(parsed['contextWindow'], 200000);

      // 删键(null):整行移除+悬挂逗号修整,注释不串位;GET 回 default
      const r2 = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ root: proj, updates: { contextWindow: null } }) });
      assert.equal(r2.status, 200);
      const afterDel = fs.readFileSync(file, 'utf8');
      assert.equal(afterDel.includes('contextWindow'), false, '删键后行消失');
      assert.ok(afterDel.includes('"tier": "large"'), '末键无逗号保持合法');
      assert.equal((JSON.parse(stripJsonComments(afterDel)) as Record<string, unknown>)['tier'], 'large', '删键后文件仍可解析');

      // 增键(原文件无此键):根 `{` 后插入
      const r3 = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ root: proj, updates: { maxTokens: 999 } }) });
      assert.equal(r3.status, 200);
      const afterIns = fs.readFileSync(file, 'utf8');
      assert.equal((JSON.parse(stripJsonComments(afterIns)) as Record<string, unknown>)['maxTokens'], 999, '插入键可解析');

      // 多行值(不支持形态;须含注释才进手术路径——无注释多行走常规结构化写,整键改写合法):409 引流 raw,盘上原样
      // (model 键 2026-10-28 退役——退役键先于文件面 409 判 400,本测须用存活键才可达手术路径)
      const multiline = '{\n  // 注释\n  "language": {\n    "nested": true\n  }\n}\n';
      fs.writeFileSync(file, multiline, 'utf8');
      const r4 = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ root: proj, updates: { language: 'x' } }) });
      assert.equal(r4.status, 409);
      assert.equal(fs.readFileSync(file, 'utf8'), multiline, '409 面零盘上副作用');
    });
  });

  test('⑱ PUT 后自填槽清除重载:SUNSHINEX_CONTEXT_WINDOW 即新值;真导出键改文件成功但 env 值不动', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      const file = path.join(proj, '.sunshinex', 'settings.json');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ contextWindow: 111111 }), 'utf8');
      applySettings(loadProjectSettings(proj));
      assert.equal(process.env.SUNSHINEX_CONTEXT_WINDOW, '111111', '链装载自填旧值');

      const put = async (updates: Record<string, string | number | null>): Promise<Response> =>
        fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ root: proj, updates }) });

      const r = await put({ contextWindow: 222222 });
      assert.equal(r.status, 200);
      assert.equal(process.env.SUNSHINEX_CONTEXT_WINDOW, '222222', '自填槽清除重载:新值即刻入 env(新会话即刻生效面)');

      // 真导出键:文件改成功,env 值不动(恒最优先)
      process.env.SUNSHINEX_LANGUAGE = 'env-lang';
      const r2 = await put({ language: 'file-lang' });
      assert.equal(r2.status, 200);
      assert.equal(process.env.SUNSHINEX_LANGUAGE, 'env-lang', '真导出 env 不被重载触碰');
      assert.equal((JSON.parse(fs.readFileSync(file, 'utf8')) as { language?: string }).language, 'file-lang', '文件面已改');

      const g = await fetch(`${base}/settings?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      const body = (await g.json()) as SettingsBody;
      const langRow = body.keys.find((k) => k.key === 'language')!;
      const cwRow = body.keys.find((k) => k.key === 'contextWindow')!;
      assert.deepEqual(langRow, { key: 'language', value: 'env-lang', source: 'env', envOverride: true }, 'GET 仍判 env 最优先');
      assert.deepEqual(cwRow, { key: 'contextWindow', value: '222222', source: 'project', envOverride: false }, 'GET 反映重载后项目值');
    });
  });

  test('⑱b PUT scope=global:结构化写用户级文件(root 省略合法,env/version 保留,GET 回 global);缺 updates/project 缺 root 仍 400', async () => {
    await withSettingsDaemon(async ({ base, home }) => {
      const gfile = path.join(home, '.sunshinex', 'settings.json');
      fs.writeFileSync(gfile, JSON.stringify({ version: 1, language: 'g-old', env: { SUNSHINEX_API_KEY: 'keep' } }), 'utf8');
      applySettings(loadGlobalSettings());

      const r = await fetch(`${base}/settings`, {
        method: 'PUT',
        headers: AUTH,
        body: JSON.stringify({ scope: 'global', updates: { language: 'g-new', maxTokens: 123 } }),
      });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: true });
      assert.deepEqual(
        JSON.parse(fs.readFileSync(gfile, 'utf8')),
        { version: 1, language: 'g-new', maxTokens: 123, env: { SUNSHINEX_API_KEY: 'keep' } },
        '全局文件结构化改写:只动目标键,version/env 保留（model 键 2026-10-28 退役,抽查键换 language）',
      );

      const g = await fetch(`${base}/settings`, { headers: AUTH });
      const row = ((await g.json()) as SettingsBody).keys.find((k) => k.key === 'language')!;
      assert.deepEqual(row, { key: 'language', value: 'g-new', source: 'global', envOverride: false }, 'GET(无 root)反映全局新值');

      // 语义不因新参松动:缺 updates 400;scope=project(缺省)缺 root 400
      const noUpdates = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'global' }) });
      assert.equal(noUpdates.status, 400, 'updates 缺失 400');
      const projNoRoot = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ updates: { language: 'x' } }) });
      assert.equal(projNoRoot.status, 400, 'scope=project 缺 root 400(缺省语义不变)');
    });
  });

  test('⑲ 全局 settings 畸形时 PUT 仍 200 且项目文件在盘(reload 逐级容错,写后不 500)', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      fs.writeFileSync(path.join(home, '.sunshinex', 'settings.json'), '{ not json', 'utf8'); // 全局文件畸形
      const proj = path.join(tmp, 'proj');
      const file = path.join(proj, '.sunshinex', 'settings.json');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ language: 'old' }), 'utf8');

      const r = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ root: proj, updates: { language: 'written' } }) });
      assert.equal(r.status, 200, '写盘成功是既成事实——重装时全局文件畸形不反噬 500(误导+坏文件死锁后续改写)');
      assert.deepEqual(await r.json(), { ok: true });
      assert.equal((JSON.parse(fs.readFileSync(file, 'utf8')) as { language?: string }).language, 'written', '项目文件如实落盘');
    });
  });

  test('⑳ 项目文件畸形 JSON(无注释)PUT→409,盘上原样', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      const file = path.join(proj, '.sunshinex', 'settings.json');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const raw = '{\n  "language": "en"\n'; // 未闭合:无注释的畸形 JSON
      fs.writeFileSync(file, raw, 'utf8');

      const r = await fetch(`${base}/settings`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ root: proj, updates: { language: 'x' } }) });
      assert.equal(r.status, 409, '文件现状挡结构化改写(与注释同面)');
      assert.ok(((await r.json()) as { error: string }).error.includes('not valid JSON'), '错误指名畸形 JSON');
      assert.equal(fs.readFileSync(file, 'utf8'), raw, '409 面零盘上副作用');
    });
  });
});

// ---------- G8d T5:GET /settings warnings(两级 settings.json 未知键告警透出——RawPane 顶部告警列表数据源) ----------

describe('G8d T5 GET /settings warnings 透出', () => {
  test('㉙ 项目文件未知键(含历史退役键) → warnings 两级拼接(项目先行);缺文件 → warnings 空', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj-warn');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      // 未知键两条(拼错面 + 历史退役键——2026-10-29 去兼容清理后与未知键同判)——flattenSettings 告警文本
      fs.writeFileSync(path.join(proj, '.sunshinex', 'settings.json'), JSON.stringify({ nope: 1, dataDir: '/old' }), 'utf8');

      const r = await fetch(`${base}/settings?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SettingsBody;
      assert.equal(body.warnings.length, 2, '两条未知键告警(全局缺文件零贡献)');
      assert.ok(body.warnings[0]!.includes('未知语义键 "nope"'), '未知键告警指名键名');
      assert.ok(body.warnings[1]!.includes('未知语义键 "dataDir"'), '历史退役键走通用未知键口径(专属指引面已删)');

      // 缺文件(项目无 .sunshinex + 全局无)→ warnings 空(缺失=没配,不是告警)
      const clean = path.join(tmp, 'proj-clean');
      fs.mkdirSync(clean, { recursive: true });
      const r2 = await fetch(`${base}/settings?root=${encodeURIComponent(clean)}`, { headers: AUTH });
      assert.equal(r2.status, 200);
      assert.deepEqual(((await r2.json()) as SettingsBody).warnings, [], '缺文件零告警');
    });
  });
});

// ---------- G8c T3:/settings/raw 双文件端点(settings.json+mcp.json 原文编辑+服务端验证拒存+原子写) ----------

describe('G8c T3 /settings/raw 双文件端点', () => {
  test('㉑ GET 双 scope×双文件:原文逐字复读(JSONC 注释在场);缺文件 {content:null};scope=global 忽略 root', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const projSettings = '{\n  // 项目注释\n  "model": "pm"\n}\n';
      const projMcp = '{"mcpServers":{"a":{"command":"node"}}}\n';
      fs.writeFileSync(path.join(proj, '.sunshinex', 'settings.json'), projSettings, 'utf8');
      fs.writeFileSync(path.join(proj, '.sunshinex', 'mcp.json'), projMcp, 'utf8');
      const raw = async (q: string): Promise<Response> => fetch(`${base}/settings/raw?${q}`, { headers: AUTH });

      // 全局双文件缺场(home/.sunshinex 在场但无文件)→ content null
      const gs = await raw('scope=global&file=settings');
      assert.equal(gs.status, 200, 'GET 全局 settings 应 200');
      assert.deepEqual(await gs.json(), { content: null }, '全局 settings 缺文件 → {content:null}');
      const gm = await raw('scope=global&file=mcp');
      assert.equal(gm.status, 200);
      assert.deepEqual(await gm.json(), { content: null }, '全局 mcp 缺文件 → {content:null}');

      // 项目双文件往返:原文逐字(注释/缩进/尾随换行保真)
      const ps = await raw(`scope=project&file=settings&root=${encodeURIComponent(proj)}`);
      assert.equal(ps.status, 200);
      assert.deepEqual(await ps.json(), { content: projSettings }, '项目 settings 原文逐字(JSONC 注释在场)');
      const pm = await raw(`scope=project&file=mcp&root=${encodeURIComponent(proj)}`);
      assert.equal(pm.status, 200);
      assert.deepEqual(await pm.json(), { content: projMcp }, '项目 mcp 原文逐字');

      // scope=global 恒忽略 root:带项目 root 仍定位全局(缺文件 null,不受项目文件影响)
      const gIgn = await raw(`scope=global&file=settings&root=${encodeURIComponent(proj)}`);
      assert.deepEqual(await gIgn.json(), { content: null }, 'scope=global 忽略 root(仍定位全局)');

      // 全局 mcp 落盘后回读逐字
      const globalMcp = '{"mcpServers":{"g":{"command":"node"}}}\n';
      fs.writeFileSync(path.join(home, '.sunshinex', 'mcp.json'), globalMcp, 'utf8');
      const gm2 = await raw('scope=global&file=mcp');
      assert.deepEqual(await gm2.json(), { content: globalMcp }, '全局 mcp 原文逐字');
    });
  });

  test('㉒ PUT settings 畸形 JSONC→400 带 parseSettingsFile 原文 message(行号在场);拒存零副作用+tmp 清理', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const put = async (body: unknown): Promise<Response> =>
        fetch(`${base}/settings/raw`, { method: 'PUT', headers: AUTH, body: JSON.stringify(body) });

      // 缺场文件面:畸形 JSONC 拒存(文件不得被创建)。第四行缺逗号——注释在场(JSONC)+畸形,
      // stripJsonComments 保行数后行号仍指向用户文件真实位置
      const malformed = '{\n  // 手写注释\n  "model": "m"\n  "tier": "x"\n}\n';
      const r = await put({ scope: 'project', root: proj, file: 'settings', content: malformed });
      assert.equal(r.status, 400, '畸形 JSONC 拒存 → 400');
      const body = (await r.json()) as { error: string };
      // P4d 批I 钉面轮换：§十 结构化改造后 parseSettingsFile message=词库 en 规范串（原中文串迁入 settings.load.error.* zh 值）
      assert.ok(body.error.includes('Failed to parse settings.json (malformed JSON; comments and BOM are tolerated)'), '400 带 parseSettingsFile 原文 message（en 规范串）');
      assert.match(body.error, /line \d+/, '解析错误定位行号在场(指向用户文件真实位置)');
      assert.equal(fs.existsSync(path.join(proj, '.sunshinex', 'settings.json')), false, '拒存:目标文件不被创建');

      // version 非 1 拒存(装载面 fail-fast 同口径)
      const v2 = await put({ scope: 'project', root: proj, file: 'settings', content: '{"version": 2}' });
      assert.equal(v2.status, 400, 'version 非 1 → 400');

      // 既有文件面:拒存不动原文 + 验证失败的 tmp 不残留
      const file = path.join(proj, '.sunshinex', 'settings.json');
      const original = '{\n  "model": "keep"\n}\n';
      fs.writeFileSync(file, original, 'utf8');
      const r2 = await put({ scope: 'project', root: proj, file: 'settings', content: '{ bad' });
      assert.equal(r2.status, 400);
      assert.equal(fs.readFileSync(file, 'utf8'), original, '400 面零盘上副作用');
      assert.equal(
        fs.readdirSync(path.join(proj, '.sunshinex')).filter((f) => f.includes('.tmp-')).length,
        0,
        '验证失败的 tmp 已清理,无残片',
      );
    });
  });

  test('㉓ PUT mcp 畸形→400:非法 JSON/根非对象/mcpServers 非对象/注释(装载面严格 JSON);盘零副作用', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const file = path.join(proj, '.sunshinex', 'mcp.json');
      const original = '{"mcpServers":{"keep":{"command":"node"}}}\n';
      fs.writeFileSync(file, original, 'utf8');
      const put = async (content: unknown): Promise<Response> =>
        fetch(`${base}/settings/raw`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'project', root: proj, file: 'mcp', content }) });

      const badJson = await put('{ not json');
      assert.equal(badJson.status, 400, '非法 JSON → 400');
      const e1 = (await badJson.json()) as { error: string };
      assert.ok(e1.error.includes('mcp.json parse failed'), '错误指名 mcp 解析失败（en 规范串）');
      assert.match(e1.error, /(line|position) \d+/, '原文解析 reason 在场');

      const badRoot = await put('[1, 2]');
      assert.equal(badRoot.status, 400, '根数组 → 400');
      assert.ok(((await badRoot.json()) as { error: string }).error.includes('root must be a JSON object'), '错误指名根对象要求（en 规范串）');

      const badServers = await put('{"mcpServers": []}');
      assert.equal(badServers.status, 400, 'mcpServers 数组 → 400(装载面此形态静默读空,编辑面显式拒)');

      // 注释:装载面(parseMcpJsonFile)严格 JSON——注释文件会被静默读空,验证口径=装载口径,拒存
      // (与 settings JSONC 面相异:settings 装载面本身容忍注释)
      const commented = await put('{\n  // 注释\n  "mcpServers": {}\n}\n');
      assert.equal(commented.status, 400, 'mcp 面不容忍注释(装载口径使然)');

      assert.equal(fs.readFileSync(file, 'utf8'), original, '400 面零盘上副作用');
    });
  });

  test('㉔ 合法 PUT 写盘+GET 复读逐字一致(JSONC 注释保真);.sunshinex 目录缺场自动建', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj'); // .sunshinex 故意不预建:验证 PUT 自动 mkdir
      const rawSettings = '{\n  // 保持注释\n  "model": "raw-model",\n  "env": { "SUNSHINEX_API_KEY": "k" }\n}\n';
      const rawMcp = '{"mcpServers":{"srv":{"command":"node","args":["--flag"]}}}\n';
      const put = (scope: string, file: string, content: string, root?: string): Promise<Response> =>
        fetch(`${base}/settings/raw`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope, file, content, ...(root !== undefined ? { root } : {}) }) });

      const rs = await put('project', 'settings', rawSettings, proj);
      assert.equal(rs.status, 200, '合法 JSONC 写盘应 200(.sunshinex 自动建)');
      assert.deepEqual(await rs.json(), { ok: true });
      const rm = await put('project', 'mcp', rawMcp, proj);
      assert.equal(rm.status, 200);
      assert.deepEqual(await rm.json(), { ok: true });

      const get = async (q: string): Promise<{ content: string | null }> =>
        (await (await fetch(`${base}/settings/raw?${q}`, { headers: AUTH })).json()) as { content: string | null };
      assert.deepEqual(await get(`scope=project&file=settings&root=${encodeURIComponent(proj)}`), { content: rawSettings }, '写后复读逐字一致(注释/缩进/尾随换行保真)');
      assert.deepEqual(await get(`scope=project&file=mcp&root=${encodeURIComponent(proj)}`), { content: rawMcp }, 'mcp 写后复读逐字一致');
      assert.equal(fs.readFileSync(path.join(proj, '.sunshinex', 'settings.json'), 'utf8'), rawSettings, '盘上字节=PUT 原文');
      assert.equal(fs.readFileSync(path.join(proj, '.sunshinex', 'mcp.json'), 'utf8'), rawMcp, '盘上字节=PUT 原文');
    });
  });

  test('㉕ scope=global 落 userConfigDir:双文件写 <home>/.sunshinex 下;body root 不改定位不产目录', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const put = async (body: unknown): Promise<Response> =>
        fetch(`${base}/settings/raw`, { method: 'PUT', headers: AUTH, body: JSON.stringify(body) });
      const gSettings = '{"tier": "global-tier"}\n';
      const gMcp = '{"mcpServers":{"g":{"command":"node"}}}\n';

      const r1 = await put({ scope: 'global', file: 'settings', content: gSettings });
      assert.equal(r1.status, 200, 'global settings 写盘应 200(无 root:只写盘)');
      const decoy = path.join(tmp, 'who-cares');
      const r2 = await put({ scope: 'global', file: 'mcp', content: gMcp, root: decoy });
      assert.equal(r2.status, 200);
      assert.equal(fs.readFileSync(path.join(home, '.sunshinex', 'settings.json'), 'utf8'), gSettings, 'global settings 落 <home>/.sunshinex/settings.json(userConfigDir)');
      assert.equal(fs.readFileSync(path.join(home, '.sunshinex', 'mcp.json'), 'utf8'), gMcp, 'global mcp 落 <home>/.sunshinex/mcp.json(root 不改定位)');
      assert.equal(fs.existsSync(decoy), false, 'root 被忽略:不产生目录副作用');
    });
  });

  test('㉖ 未知 scope/file→400(GET/PUT);scope=project 缺 root→400(GET/PUT);content 非 string→400', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      const raw = async (q: string): Promise<Response> => fetch(`${base}/settings/raw?${q}`, { headers: AUTH });
      const put = async (body: unknown): Promise<Response> =>
        fetch(`${base}/settings/raw`, { method: 'PUT', headers: AUTH, body: JSON.stringify(body) });

      const gs = await raw('scope=team&file=settings');
      assert.equal(gs.status, 400, 'GET 未知 scope → 400');
      const gf = await raw(`scope=project&file=agents&root=${encodeURIComponent(proj)}`);
      assert.equal(gf.status, 400, 'GET 未知 file → 400');
      const gNoRoot = await raw('scope=project&file=settings');
      assert.equal(gNoRoot.status, 400, 'GET scope=project 缺 root → 400');

      const ps = await put({ scope: 'team', file: 'settings', content: '{}' });
      assert.equal(ps.status, 400, 'PUT 未知 scope → 400');
      const pf = await put({ scope: 'project', root: proj, file: 'agents', content: '{}' });
      assert.equal(pf.status, 400, 'PUT 未知 file → 400');
      const pNoRoot = await put({ scope: 'project', file: 'settings', content: '{}' });
      assert.equal(pNoRoot.status, 400, 'PUT scope=project 缺 root → 400');
      const badContent = await put({ scope: 'project', root: proj, file: 'settings', content: 123 });
      assert.equal(badContent.status, 400, 'content 非 string → 400');
    });
  });

  test('㉗ PUT raw settings reload:project→自填槽即新值;global 带 root→链重载入槽;global 无 root→锚根两层重装(全局值入槽+项目槽不丢);mcp 不触发', async () => {
    await withSettingsDaemon(async ({ base, tmp, daemon }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.sunshinex', 'settings.json'), JSON.stringify({ contextWindow: 111111 }), 'utf8');
      applySettings(loadProjectSettings(proj));
      applySettings(loadGlobalSettings()); // 无全局文件——no-op
      assert.equal(process.env.SUNSHINEX_CONTEXT_WINDOW, '111111', '链装载自填旧值');
      // 锚根注入（生产=serve 透传预选根/壳 cwd；测试钉 proj——global 无 root 时按它重装两层）
      (daemon as unknown as { providerRoot: string }).providerRoot = proj;

      const put = async (body: unknown): Promise<Response> =>
        fetch(`${base}/settings/raw`, { method: 'PUT', headers: AUTH, body: JSON.stringify(body) });

      // project 面:PUT raw→清自填槽重载链,槽即新值(沿 T2 ⑱ 手法)
      const r = await put({ scope: 'project', root: proj, file: 'settings', content: '{\n  // 注释保真\n  "contextWindow": 333333\n}\n' });
      assert.equal(r.status, 200);
      assert.equal(process.env.SUNSHINEX_CONTEXT_WINDOW, '333333', 'PUT raw project 后链重载,槽即新值');

      // global 带 root:reload 以该 root 跑链(全局链随跑),全局值入槽
      const r2 = await put({ scope: 'global', file: 'settings', content: '{"language": "gl-lang"}\n', root: proj });
      assert.equal(r2.status, 200);
      assert.equal(process.env.SUNSHINEX_LANGUAGE, 'gl-lang', 'global 写带 root→链重载跑,全局值入槽');

      // global 无 root(2026-11-09 用户裁定):锚 providerRoot 两层重装——全局值入槽,项目槽不丢(旧「只写盘不动」退役)
      const r3 = await put({ scope: 'global', file: 'settings', content: '{"language": "gl-two"}\n' });
      assert.equal(r3.status, 200);
      assert.equal(process.env.SUNSHINEX_LANGUAGE, 'gl-two', 'global 无 root:锚根重装,全局值入槽');
      assert.equal(process.env.SUNSHINEX_CONTEXT_WINDOW, '333333', 'global 无 root:项目层随锚根重装,项目槽不丢');

      // mcp 面:PUT 不触发 settings 链 reload(mcp 不在链内)——写盘即回
      const r4 = await put({ scope: 'global', file: 'mcp', content: '{"mcpServers":{}}\n' });
      assert.equal(r4.status, 200);
      assert.equal(process.env.SUNSHINEX_CONTEXT_WINDOW, '333333', 'mcp 写盘不动 settings 槽');
    });
  });
});

// ---------- G8c T4:/settings/mcp 端点族(两级遮蔽视图/单台真探测/项目级结构化写) ----------

/** GET /settings/mcp 行(断言面;transport 已归一——装载面缺省条目不带该字段)。Task 15 起行增 approval
 *  字段(GET 改消费 catalog listMcpServers——批准阀标注进响应,GUI 审批流消费;project 接阀/global 恒 'none') */
interface McpServerRow {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  source: 'project' | 'global';
  shadowed: boolean;
  approval: 'none' | 'approved' | 'pending' | 'denied';
}

interface ProbeBody {
  ok: boolean;
  tools?: Array<{ name: string; description?: string }>;
  error?: string;
  /** 2026-10-26 身份软提示(serverInfo.name ≠ 配置键,不再算失败) */
  note?: string;
}

/** probe 夹具:最小 stdio MCP server(行读 stdin JSON-RPC;id 原样回执;通知不回包)。
 *  argv[2] 覆写 serverInfo.name(identity mismatch 用例);tools/list 应答单 echo 工具
 *  (inputSchema 按 SDK ToolSchema 形态必填——probe 响应只映射 name/description,断言面不可见) */
const PROBE_FIXTURE = [
  "'use strict';",
  "const serverName = process.argv[2] || 'probe-fixture';",
  'function writeLine(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }',
  'function handle(line) {',
  '  let req;',
  '  try { req = JSON.parse(line); } catch { return; }',
  '  const { id, method, params } = req;',
  '  if (id === undefined || id === null) return;',
  '  if (method === "initialize") {',
  '    writeLine({ jsonrpc: "2.0", id, result: {',
  '      protocolVersion: (params && params.protocolVersion) || "2024-11-05",',
  '      capabilities: {},',
  '      serverInfo: { name: serverName, version: "1" },',
  '    } });',
  '  } else if (method === "tools/list") {',
  '    writeLine({ jsonrpc: "2.0", id, result: { tools: [{ name: "echo", description: "fixture tool", inputSchema: { type: "object" } }] } });',
  '  } else {',
  '    writeLine({ jsonrpc: "2.0", id, error: { code: -32601, message: "method not found: " + method } });',
  '  }',
  '}',
  "let buffer = '';",
  "process.stdin.setEncoding('utf8');",
  "process.stdin.on('data', (chunk) => {",
  '  buffer += chunk;',
  '  let idx;',
  "  while ((idx = buffer.indexOf('\\n')) >= 0) {",
  "    const line = buffer.slice(0, idx).trim();",
  '    buffer = buffer.slice(idx + 1);',
  '    if (line) handle(line);',
  '  }',
  '});',
].join('\n');

describe('G8c T4 /settings/mcp 端点族', () => {
  test('㉘ GET 两级视图:项目全量+全局逐名(同名被遮蔽 shadowed=true 仍列示);envKeys 只键名值不回传;无 root=仅全局;无 token 401', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.sunshinex', 'mcp.json'), JSON.stringify({
        mcpServers: { shared: { command: 'node', args: ['a.js'], env: { SECRET_A: 'va', SECRET_B: 'vb' } } },
      }, null, 2), 'utf8');
      fs.writeFileSync(path.join(home, '.sunshinex', 'mcp.json'), JSON.stringify({
        mcpServers: {
          shared: { transport: 'http', url: 'https://global.example/mcp' },
          only: { command: 'node', env: { G: 'gv' } },
        },
      }, null, 2), 'utf8');

      const noAuth = await fetch(`${base}/settings/mcp`);
      assert.equal(noAuth.status, 401, '/settings/mcp 无 token 401');

      const r = await fetch(`${base}/settings/mcp?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as { servers: McpServerRow[] };
      assert.equal(body.servers.length, 3, '清单=项目 1+全局 2(遮蔽者也列示)');
      const sharedRows = body.servers.filter((s) => s.name === 'shared');
      assert.equal(sharedRows.length, 2, '同名两行:project 行+被遮蔽 global 行(序:项目先全局后)');
      assert.deepEqual(sharedRows[0], {
        name: 'shared', transport: 'stdio', command: 'node', args: ['a.js'],
        envKeys: ['SECRET_A', 'SECRET_B'], headerKeys: [], source: 'project', shadowed: false,
        approval: 'pending',
      }, '项目条目:source=project/shadowed=false/env·headers 折键名列表/approval=pending(未审)');
      assert.deepEqual(sharedRows[1], {
        name: 'shared', transport: 'http', url: 'https://global.example/mcp',
        envKeys: [], headerKeys: [], source: 'global', shadowed: true, approval: 'none',
      }, '全局同名被项目遮蔽→shadowed=true 仍列示(approval 恒 none)');
      assert.deepEqual(body.servers.find((s) => s.name === 'only'), {
        name: 'only', transport: 'stdio', command: 'node', envKeys: ['G'], headerKeys: [], source: 'global', shadowed: false,
        approval: 'none',
      }, '未被遮蔽的全局条目:source=global/shadowed=false');
      assert.ok(!JSON.stringify(body).includes('"va"') && !JSON.stringify(body).includes('"vb"'), 'env 值不回传(只键名)');

      // 无 root=仅全局清单(项目级缺席面;空串 root 会读 cwd 相对 .sunshinex/mcp.json,不可靠)。
      // Task 15 改消费 catalog listMcpServers:作用域内 name 字典序(装载面 loadMcpServers 输出序同款
      // 归一——旧实现沿文件插入序 shared,only,故断言序随 catalog 归一调整)
      const g = await fetch(`${base}/settings/mcp`, { headers: AUTH });
      const gBody = (await g.json()) as { servers: McpServerRow[] };
      assert.deepEqual(gBody.servers.map((s) => [s.name, s.source, s.shadowed]), [['only', 'global', false], ['shared', 'global', false]], '无 root 只出全局面(作用域内 name 字典序)');
    });
  });

  test('㉙ probe 成功态:fixture stdio server→{ok:true,tools 一枚含 description};未知名同包络 {ok:false};缺 name 400', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const fixture = path.join(tmp, 'mcp-probe-fixture.cjs');
      fs.writeFileSync(fixture, PROBE_FIXTURE, 'utf8');
      fs.writeFileSync(path.join(proj, '.sunshinex', 'mcp.json'), JSON.stringify({
        mcpServers: { 'probe-fixture': { command: process.execPath, args: [fixture] } },
      }, null, 2), 'utf8');
      approveMcpServer(proj, 'probe-fixture'); // 2026-10-28 批准阀：probe 走装载口径，项目条目 approved 才进合并清单

      const probe = async (reqBody: unknown): Promise<ProbeBody> =>
        (await (await fetch(`${base}/settings/mcp/probe`, { method: 'POST', headers: AUTH, body: JSON.stringify(reqBody) })).json()) as ProbeBody;

      const r = await probe({ root: proj, name: 'probe-fixture' });
      assert.equal(r.ok, true, '真探测握手+清单拉取成功');
      assert.deepEqual(r.tools, [{ name: 'echo', description: 'fixture tool' }], 'tools 一枚含 description(其余字段不透出)');

      // 未知名:探测是诊断面——失败即结果,同 200 包络 {ok:false}
      const nf = await probe({ root: proj, name: 'nope' });
      assert.equal(nf.ok, false);
      assert.ok(typeof nf.error === 'string' && nf.error.includes('nope'), 'error 指名未找到的服务器');

      // 缺 name:形态坏面走 400
      const bad = await fetch(`${base}/settings/mcp/probe`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: proj }) });
      assert.equal(bad.status, 400, '缺 name → 400');
    });
  });

  test('㉚ probe 失败态:command 不存在→{ok:false,error 含 connection};serverInfo 名不符→降级 ok:true+note(2026-10-26 主流服务器常态)', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      const fixture = path.join(tmp, 'mcp-probe-fixture.cjs');
      fs.writeFileSync(fixture, PROBE_FIXTURE, 'utf8');
      fs.writeFileSync(path.join(proj, '.sunshinex', 'mcp.json'), JSON.stringify({
        mcpServers: {
          ghost: { command: path.join(tmp, 'definitely-not-a-command-xyz' + (process.platform === 'win32' ? '.exe' : '')) },
          // 配置名 probe-fixture,fixture 以 argv 覆写 serverInfo.name=other-server → 握手身份不符
          'probe-fixture': { command: process.execPath, args: [fixture, 'other-server'] },
        },
      }, null, 2), 'utf8');
      // 2026-10-28 批准阀：probe 走装载口径——两台都先批准（连接失败/身份不符的降级语义才可测）
      approveMcpServer(proj, 'ghost');
      approveMcpServer(proj, 'probe-fixture');

      const probe = async (name: string): Promise<ProbeBody> =>
        (await (await fetch(`${base}/settings/mcp/probe`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: proj, name }) })).json()) as ProbeBody;

      const ghost = await probe('ghost');
      assert.equal(ghost.ok, false, '不存在的 command → 探测失败');
      assert.ok(ghost.error !== undefined && /connection|失败|ENOENT|spawn/i.test(ghost.error), `error 含连接失败义: ${ghost.error}`);

      const mism = await probe('probe-fixture');
      // 2026-10-26 身份降级:serverInfo.name ≠ 配置键是主流服务器常态(lark-project-mcp 等)——
      // 不再 ok:false,ok:true + note 软提示(状态圆点恒绿,能列工具即可用)
      assert.equal(mism.ok, true, '身份不符照常列出工具');
      assert.deepEqual(mism.tools, [{ name: 'echo', description: 'fixture tool' }]);
      assert.ok(mism.note !== undefined && mism.note.includes('other-server'), `note 含实际 serverInfo.name: ${mism.note}`);
    });
  });

  test('㉛ PUT:整块写盘可 GET 复读(遮蔽关系重算/env 全值上盘);形状坏/缺 root 400;409 注释/畸形既有文件;零部分写', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      fs.writeFileSync(path.join(home, '.sunshinex', 'mcp.json'), JSON.stringify({ mcpServers: { g: { command: 'node' } } }, null, 2), 'utf8');
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.sunshinex', 'mcp.json'), JSON.stringify({ mcpServers: { stale: { command: 'node' } } }, null, 2), 'utf8');
      const file = path.join(proj, '.sunshinex', 'mcp.json');
      const put = async (reqBody: unknown): Promise<Response> =>
        fetch(`${base}/settings/mcp`, { method: 'PUT', headers: AUTH, body: JSON.stringify(reqBody) });

      // 整块替换:新清单一枚,mcpServers=输入原样(含 env 全值——文件本就承载 env,GET 面才打码)
      const okr = await put({ root: proj, servers: [{ name: 'fresh', transport: 'stdio', command: 'node', args: ['--x'], env: { K: 'V' } }] });
      assert.equal(okr.status, 200);
      assert.deepEqual(await okr.json(), { ok: true });
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
        mcpServers: { fresh: { name: 'fresh', transport: 'stdio', command: 'node', args: ['--x'], env: { K: 'V' } } },
      }, '盘上 mcpServers=输入原样(env 全值在盘)');

      // GET 复读:项目级被整块替换,遮蔽关系重算(stale 消失,g 不再被遮蔽)
      const g = await fetch(`${base}/settings/mcp?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      const gBody = (await g.json()) as { servers: McpServerRow[] };
      assert.deepEqual(gBody.servers.map((s) => [s.name, s.source, s.shadowed]), [['fresh', 'project', false], ['g', 'global', false]], '两级视图反映新清单');

      // 形状坏→400 首错(全量校验,零部分写)
      const before = fs.readFileSync(file, 'utf8');
      const badShapes: Array<[string, unknown[]]> = [
        ['stdio 缺 command', [{ name: 'x', transport: 'stdio' }]],
        ['http 缺 url', [{ name: 'x', transport: 'http' }]],
        ['空名', [{ name: '', command: 'node' }]],
        ['坏 transport', [{ name: 'x', transport: 'grpc', url: 'https://e' }]],
      ];
      for (const [label, servers] of badShapes) {
        const r = await put({ root: proj, servers });
        assert.equal(r.status, 400, `${label} → 400`);
      }
      const notArray = await put({ root: proj, servers: { nope: true } });
      assert.equal(notArray.status, 400, 'servers 非数组 → 400');
      const noRoot = await put({ servers: [] });
      assert.equal(noRoot.status, 400, '缺 root → 400(PUT 恒项目级,全局走 raw 编辑)');
      assert.equal(fs.readFileSync(file, 'utf8'), before, '400 面零盘上副作用');

      // 409:既有文件注释/畸形(结构化改写不越权,引流 raw 编辑面;盘原样)
      const commented = '{\n  // 手写注释\n  "mcpServers": {}\n}\n';
      fs.writeFileSync(file, commented, 'utf8');
      const c = await put({ root: proj, servers: [] });
      assert.equal(c.status, 409);
      assert.deepEqual(await c.json(), { error: 'file contains comments', hint: 'use raw editor' });
      assert.equal(fs.readFileSync(file, 'utf8'), commented, '409 面零盘上副作用(注释原样)');
      fs.writeFileSync(file, '{ not json', 'utf8');
      const m = await put({ root: proj, servers: [] });
      assert.equal(m.status, 409, '既有 mcp.json 畸形 JSON → 409');
      assert.ok(((await m.json()) as { error: string }).error.includes('not valid JSON'), '错误指名畸形 JSON');
      assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
    });
  });
});

// ---------- G8c T5:/settings/agents 端点(两级宽容清单+builtins 四角色/表单增删改/写后回读验证) ----------

/** GET /settings/agents 应答 view.entries 行(loadAgentsView 产物只读投影;断言整体面) */
interface AgentEntryRow {
  id: string;
  name: string;
  description?: string;
  memory?: boolean;
  isolation?: string;
  executor?: string;
  source: 'project' | 'global';
  shadowed: boolean;
  /** Task 27.5 富化(控制器 T23/T26 评审裁定):启停声明恒在场布尔(enabled:false 行照列,视图语义) */
  enabled: boolean;
  bodyPreview: string;
}

/** GET /settings/agents 应答整体(断言用子集面) */
interface AgentsBody {
  builtins: Array<{ role: string; name: string; framing: string }>;
  view: { entries: AgentEntryRow[]; warnings: string[] };
}

describe('G8c T5 /settings/agents 端点', () => {
  test('㉜ GET 两级+builtins 四角色+warnings(畸形宽容);无 token 401;无 root=仅全局(不扫 cwd 相对 agents/)', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const writeAgent = (dir: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(dir, id), { recursive: true });
        fs.writeFileSync(path.join(dir, id, 'agent.md'), md, 'utf8');
      };
      // 项目级:projA(带可选键)+shared(与全局同名→全局行 shadowed)+broken(缺 frontmatter→warnings 不抛死)
      // +off(enabled:false 富化钉——照列且行上 enabled:false);落新家 <root>/.sunshinex/agents;
      // 全局级落 userConfigDir=<home>/.sunshinex/agents
      const projectAgents = path.join(proj, '.sunshinex', 'agents');
      writeAgent(projectAgents, 'projA', '---\nname: Proj A\ndescription: project one\n---\nproj body\n');
      writeAgent(projectAgents, 'shared', '---\nname: Shared P\n---\nfrom project\n');
      writeAgent(projectAgents, 'off', '---\nname: Off\nenabled: false\n---\noff body\n');
      writeAgent(projectAgents, 'broken', 'no frontmatter here\n');
      const globalDir = path.join(home, '.sunshinex', 'agents');
      writeAgent(globalDir, 'globalA', '---\nname: Global A\n---\nglobal body\n');
      writeAgent(globalDir, 'shared', '---\nname: Shared G\n---\nfrom global\n');
      // 旧位置 <root>/agents 不再装载
      writeAgent(path.join(proj, 'agents'), 'legacy', '---\nname: Legacy\n---\nold\n');

      const noAuth = await fetch(`${base}/settings/agents`);
      assert.equal(noAuth.status, 401, '/settings/agents 无 token 401');

      const r = await fetch(`${base}/settings/agents?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as AgentsBody;
      assert.deepEqual(body.builtins, [
        { role: 'planner', name: 'Planner', framing: 'requirement breakdown, solution and plan' },
        { role: 'developer', name: 'Developer', framing: 'code implementation, refactoring' },
        { role: 'tester', name: 'Tester', framing: 'test case generation, execution and reporting' },
        { role: 'reviewer', name: 'Reviewer', framing: 'convention, logic and security review' },
      ], 'builtins=ROLE_PRESETS 四预设角色平铺(role/name/framing)');
      const ids = body.view.entries.map((e) => e.id);
      assert.deepEqual(new Set(ids), new Set(['projA', 'shared', 'off', 'globalA']), '清单=项目 3+全局 2(同名两行);畸形 broken 不入清单');
      assert.deepEqual(body.view.entries.filter((e) => e.id === 'shared'), [
        { id: 'shared', name: 'Shared P', source: 'project', shadowed: false, enabled: true, bodyPreview: 'from project' },
        { id: 'shared', name: 'Shared G', source: 'global', shadowed: true, enabled: true, bodyPreview: 'from global' },
      ], '同名两行:项目行生效+全局行 shadowed=true 仍列示(序:项目先全局后);enabled=Task 27.5 富化恒在场');
      assert.deepEqual(body.view.entries.find((e) => e.id === 'projA'), {
        id: 'projA', name: 'Proj A', description: 'project one', source: 'project', shadowed: false, enabled: true, bodyPreview: 'proj body',
      }, '项目条目:可选键按需透出');
      assert.deepEqual(body.view.entries.find((e) => e.id === 'globalA'), {
        id: 'globalA', name: 'Global A', source: 'global', shadowed: false, enabled: true, bodyPreview: 'global body',
      }, '未被遮蔽的全局条目');
      // enabled:false 行照列(T5 裁定:启停是写面/视图操作)且行上 enabled:false——GUI 启停开关 gating 字段
      assert.deepEqual(body.view.entries.find((e) => e.id === 'off'), {
        id: 'off', name: 'Off', source: 'project', shadowed: false, enabled: false, bodyPreview: 'off body',
      }, 'enabled:false 行照列且显式 enabled:false(缺省 true 由富化 daemon 显式化——恒布尔契约)');
      assert.equal(body.view.warnings.length, 1, '畸形文件恰一条 warning');
      assert.ok(body.view.warnings[0]!.includes(path.join(proj, '.sunshinex', 'agents', 'broken', 'agent.md')), 'warning 含文件路径');
      assert.ok(ids.indexOf('projA') < ids.indexOf('globalA'), '项目条目先于全局条目(生效视图优先)');

      // 无 root=仅全局清单:projectRoot 哨兵不落 cwd 相对 'agents'——测试进程 cwd=仓库根(真有 agents/
      // 现目录),若以空串调 loadAgentsView(join('','agents')='agents')会把仓库自身条目扫进来
      const g = await fetch(`${base}/settings/agents`, { headers: AUTH });
      assert.equal(g.status, 200);
      const gBody = (await g.json()) as AgentsBody;
      assert.deepEqual(
        gBody.view.entries.map((e) => [e.id, e.source, e.shadowed]).sort(),
        [['globalA', 'global', false], ['shared', 'global', false]],
        '无 root 只出全局面(shared 不再被项目遮蔽)',
      );
      assert.ok(!gBody.view.entries.some((e) => e.id === 'code-reviewer'), '不扫 cwd 相对 agents/(仓库根现目录——空串 projectRoot 回归的活体陷阱)');
    });
  });

  test('㉝ upsert 两 scope 落对路径+frontmatter 键序(name 首位/可选键按需);写后 GET 含新条且零 warnings;global 忽略 root', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const put = async (b: unknown): Promise<Response> =>
        fetch(`${base}/settings/agents`, { method: 'PUT', headers: AUTH, body: JSON.stringify(b) });

      // project 全量形状:name 首位+description/memory/isolation/executor/model/effort 按需追加+多行正文原样
      const full = await put({
        root: proj, scope: 'project', op: 'upsert', id: 'newagent',
        frontmatter: { name: 'New Agent', description: 'does many things', memory: true, isolation: 'worktree', executor: 'external:claude-1', model: 'b/m2', effort: 'high' },
        body: 'Frame line one.\nLine two.',
      });
      assert.equal(full.status, 200, 'project upsert 应 200');
      assert.deepEqual(await full.json(), { ok: true });
      // Task 15 写面收口 catalog：project upsert 落位=新家 <root>/.sunshinex/agents/<id>（catalog
      // agentsDir 单点——存储归一定版）
      assert.equal(
        fs.readFileSync(path.join(proj, '.sunshinex', 'agents', 'newagent', 'agent.md'), 'utf8'),
        '---\nname: New Agent\ndescription: does many things\nmemory: true\nisolation: worktree\nexecutor: external:claude-1\nmodel: b/m2\neffort: high\n---\nFrame line one.\nLine two.',
        '生成 agent.md:frontmatter 键序 name 首位,可选键按需(model/effort 覆写透传),正文原样(落新家)',
      );

      // global 最小形状:仅 name(可选键全缺省不落行)+缺省空正文;root 被忽略(定向 userConfigDir,decoy 不产目录)
      const decoy = path.join(tmp, 'who-cares');
      const mini = await put({ root: decoy, scope: 'global', op: 'upsert', id: 'mini', frontmatter: { name: 'Mini' } });
      assert.equal(mini.status, 200, 'global upsert 应 200');
      assert.equal(fs.readFileSync(path.join(home, '.sunshinex', 'agents', 'mini', 'agent.md'), 'utf8'), '---\nname: Mini\n---\n', '最小生成:仅 name 键+空正文');
      assert.equal(fs.existsSync(decoy), false, 'scope=global 忽略 root:不产生目录副作用');

      // enabled:false 透传（upsert 整写面——写端点丢键则既有停用条目经 GUI 编辑复活,此处为判别锚）
      const off = await put({ root: proj, scope: 'project', op: 'upsert', id: 'offagent', frontmatter: { name: 'Off Agent', enabled: false } });
      assert.equal(off.status, 200, 'enabled:false upsert 应 200');
      assert.equal(
        fs.readFileSync(path.join(proj, '.sunshinex', 'agents', 'offagent', 'agent.md'), 'utf8'),
        '---\nname: Off Agent\nenabled: false\n---\n',
        'enabled:false 落盘为停用行(renderAgentMd)',
      );

      // 写后 GET:清单含新条目(全字段透出)且 view 零 warnings——生成物必合法(写后回读验证的对外可见面)
      const r = await fetch(`${base}/settings/agents?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      const body = (await r.json()) as AgentsBody;
      assert.deepEqual(body.view.entries.find((e) => e.id === 'newagent'), {
        id: 'newagent', name: 'New Agent', description: 'does many things', memory: true,
        isolation: 'worktree', executor: 'external:claude-1', model: 'b/m2', effort: 'high', externalAgent: 'claude-1', enabled: true, source: 'project', shadowed: false,
        bodyPreview: 'Frame line one.\nLine two.',
      }, '新条目全字段透出(bodyPreview=正文预览;model/effort 覆写透出;enabled=Task 27.5 富化恒在场)');
      assert.deepEqual(body.view.warnings, [], 'upsert 生成物零 warnings(生成物必过装配解析器)');
      const g = await fetch(`${base}/settings/agents`, { headers: AUTH });
      const gBody = (await g.json()) as AgentsBody;
      assert.ok(gBody.view.entries.some((e) => e.id === 'mini' && e.source === 'global'), '全局 upsert 入仅全局清单');
    });
  });

  test('㉞ 校验面 400:坏 id(路径分隔/穿越/点开头)+缺 name+坏类型(换行注入/非布尔 memory/非串 body)+坏 op/scope+缺 root;零盘上副作用', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(proj, { recursive: true });
      const put = async (b: unknown): Promise<Response> =>
        fetch(`${base}/settings/agents`, { method: 'PUT', headers: AUTH, body: JSON.stringify(b) });
      const good = { root: proj, scope: 'project', op: 'upsert', id: 'ok', frontmatter: { name: 'Ok' } };

      // id 安全面:id 直接拼进目录路径,路径分隔/穿越/点开头/空/首字符非字母数字一律 400(upsert 与 delete 同守卫)
      for (const id of ['a/b', '../escape', '.hidden', 'a b', '-x', '', 'a\\b']) {
        const r = await put({ ...good, id });
        assert.equal(r.status, 400, `upsert id=${JSON.stringify(id)} → 400`);
        const d = await put({ root: proj, scope: 'project', op: 'delete', id });
        assert.equal(d.status, 400, `delete id=${JSON.stringify(id)} → 400`);
      }

      // name 必填:frontmatter 缺席/无 name/空串/纯空白/非串/含换行
      for (const fm of [undefined, {}, { description: 'x' }, { name: '' }, { name: '  ' }, { name: 123 }, { name: 'a\nb' }]) {
        const r = await put({ ...good, frontmatter: fm });
        assert.equal(r.status, 400, `frontmatter=${JSON.stringify(fm)} → 400`);
      }
      // 可选键类型面:单行 KV 词法——字符串键含换行即拒(换行会注入伪键,多行内容属 body 面)
      const badDesc = await put({ ...good, frontmatter: { name: 'Ok', description: 'x\nmemory: true' } });
      assert.equal(badDesc.status, 400, 'description 含换行 → 400');
      const badIso = await put({ ...good, frontmatter: { name: 'Ok', isolation: 'x\ny' } });
      assert.equal(badIso.status, 400, 'isolation 含换行 → 400');
      const badExe = await put({ ...good, frontmatter: { name: 'Ok', executor: 'x\ny' } });
      assert.equal(badExe.status, 400, 'executor 含换行 → 400');
      const badMem = await put({ ...good, frontmatter: { name: 'Ok', memory: 'yes' } });
      assert.equal(badMem.status, 400, 'memory 非布尔 → 400');
      const badBody = await put({ ...good, body: 123 });
      assert.equal(badBody.status, 400, 'body 非串 → 400');

      // 请求形态面:坏 op/坏 scope/scope=project 缺 root
      const badOp = await put({ ...good, op: 'bogus' });
      assert.equal(badOp.status, 400, '未知 op → 400');
      const badScope = await put({ ...good, scope: 'team' });
      assert.equal(badScope.status, 400, '未知 scope → 400');
      const noRoot = await put({ scope: 'project', op: 'upsert', id: 'ok', frontmatter: { name: 'Ok' } });
      assert.equal(noRoot.status, 400, 'scope=project 缺 root → 400');

      assert.equal(fs.existsSync(path.join(proj, '.sunshinex', 'agents')), false, '400 面零盘上副作用(agents 目录不建——新家落位口径)');
    });
  });

  test('㉟ delete:移除目录+GET 不再含+幂等(不存在同 ok);global delete 定向 userConfigDir(root 忽略)', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const put = async (b: unknown): Promise<Response> =>
        fetch(`${base}/settings/agents`, { method: 'PUT', headers: AUTH, body: JSON.stringify(b) });

      // project:upsert→delete→目录移除+清单不再含;二次 delete 幂等;从未存在 id 同 ok
      const up = await put({ root: proj, scope: 'project', op: 'upsert', id: 'delagent', frontmatter: { name: 'Doomed' }, body: 'bye' });
      assert.equal(up.status, 200);
      const del = await put({ root: proj, scope: 'project', op: 'delete', id: 'delagent' });
      assert.equal(del.status, 200);
      assert.deepEqual(await del.json(), { ok: true });
      assert.equal(fs.existsSync(path.join(proj, '.sunshinex', 'agents', 'delagent')), false, '目录已整删(rm -rf——catalog removeAgent 收口新家)');
      const again = await put({ root: proj, scope: 'project', op: 'delete', id: 'delagent' });
      assert.equal(again.status, 200, '重复 delete 幂等 200');
      assert.deepEqual(await again.json(), { ok: true });
      const ghost = await put({ root: proj, scope: 'project', op: 'delete', id: 'never-existed' });
      assert.deepEqual(await ghost.json(), { ok: true }, '删除不存在的 id → 幂等 ok');
      const g = await fetch(`${base}/settings/agents?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      const gBody = (await g.json()) as AgentsBody;
      assert.ok(!gBody.view.entries.some((e) => e.id === 'delagent'), 'GET 清单不再含被删条目');

      // global:定向 userConfigDir(root 传 decoy 被忽略——删除面与 upsert 同裁定)
      const upG = await put({ scope: 'global', op: 'upsert', id: 'gdel', frontmatter: { name: 'G Doomed' } });
      assert.equal(upG.status, 200);
      const delG = await put({ root: path.join(tmp, 'decoy'), scope: 'global', op: 'delete', id: 'gdel' });
      assert.equal(delG.status, 200);
      assert.equal(fs.existsSync(path.join(home, '.sunshinex', 'agents', 'gdel')), false, 'global delete 落 userConfigDir');
      const gNoRoot = await fetch(`${base}/settings/agents`, { headers: AUTH });
      const gNoRootBody = (await gNoRoot.json()) as AgentsBody;
      assert.ok(!gNoRootBody.view.entries.some((e) => e.id === 'gdel'), '仅全局清单不再含');
    });
  });
});

// ---------- G8d T3:GET /settings/agents/body(agent.md 正文全文——AgentsPane 编辑播种) ----------

describe('G8d T3 GET /settings/agents/body 端点', () => {
  test('㊱ 两 scope 往返:frontmatter 后正文全文(>200 不截断,不含 frontmatter);global 忽略 root;无 token 401', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const writeAgent = (agentsDirPath: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(agentsDirPath, id), { recursive: true });
        fs.writeFileSync(path.join(agentsDirPath, id, 'agent.md'), md, 'utf8');
      };
      const longBody = `整段正文第一行。\n${'很长的正文行。'.repeat(40)}\n收尾行。`;
      writeAgent(path.join(proj, '.sunshinex', 'agents'), 'pfull', `---\nname: P Full\ndescription: project full\n---\n${longBody}`);
      writeAgent(path.join(home, '.sunshinex', 'agents'), 'gfull', `---\nname: G Full\n---\n${longBody}`);

      const noAuth = await fetch(`${base}/settings/agents/body?scope=project&id=pfull&root=${encodeURIComponent(proj)}`);
      assert.equal(noAuth.status, 401, '无 token 401');

      // project 往返:body=frontmatter 后正文全文(预览帽 200 不适用),不含 frontmatter 行
      const p = await fetch(
        `${base}/settings/agents/body?scope=project&id=pfull&root=${encodeURIComponent(proj)}`,
        { headers: AUTH },
      );
      assert.equal(p.status, 200);
      const pBody = (await p.json()) as { body: string };
      assert.equal(pBody.body, longBody, '正文全文逐字(bodyPreview 截断帽不适用)');
      assert.ok(!pBody.body.includes('name: P Full'), '不含 frontmatter');
      assert.ok(pBody.body.length > 200, '超 200 字正文不截断');

      // global 往返:root 被忽略(decoy 不定位)
      const decoy = path.join(tmp, 'who-cares');
      const g = await fetch(
        `${base}/settings/agents/body?scope=global&id=gfull&root=${encodeURIComponent(decoy)}`,
        { headers: AUTH },
      );
      assert.equal(g.status, 200);
      assert.equal(((await g.json()) as { body: string }).body, longBody, 'global 落 userConfigDir(root 忽略)');
    });
  });

  test('㊲ 404(两 scope 缺文件)/400 坏 id(路径穿越)/400 坏 scope·缺 root/400 畸形 frontmatter(带 message)', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(proj, '.sunshinex', 'agents', 'ok'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.sunshinex', 'agents', 'ok', 'agent.md'), '---\nname: Ok\n---\nbody\n', 'utf8');
      fs.mkdirSync(path.join(proj, '.sunshinex', 'agents', 'broken'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.sunshinex', 'agents', 'broken', 'agent.md'), 'no frontmatter here\n', 'utf8');

      // 404:project 目录存在但无该 id;global 同;回显 ${scope}/agents/${id} 相对定位——不含绝对路径
      const p404 = await fetch(
        `${base}/settings/agents/body?scope=project&id=absent&root=${encodeURIComponent(proj)}`,
        { headers: AUTH },
      );
      assert.equal(p404.status, 404);
      const pErr = ((await p404.json()) as { error: string }).error;
      assert.equal(pErr, 'agent.md not found: project/agents/absent', 'project 404 文案=scope/agents/id 相对定位');
      assert.ok(!pErr.includes(proj) && !pErr.includes(tmp), 'project 404 不泄绝对路径');
      const g404 = await fetch(`${base}/settings/agents/body?scope=global&id=absent`, { headers: AUTH });
      assert.equal(g404.status, 404);
      const gErr = ((await g404.json()) as { error: string }).error;
      assert.equal(gErr, 'agent.md not found: global/agents/absent', 'global 404 文案=scope/agents/id 相对定位');
      assert.ok(!gErr.includes(home) && !gErr.includes(tmp), 'global 404 不泄绝对路径');

      // 400 坏 id:路径分隔/穿越(AGENT_ID_RE 同守卫)
      for (const id of ['a/b', '../escape', '.hidden', '']) {
        const r = await fetch(
          `${base}/settings/agents/body?scope=project&id=${encodeURIComponent(id)}&root=${encodeURIComponent(proj)}`,
          { headers: AUTH },
        );
        assert.equal(r.status, 400, `id=${JSON.stringify(id)} → 400`);
      }

      // 400 坏 scope / scope=project 缺 root
      const badScope = await fetch(`${base}/settings/agents/body?scope=team&id=ok`, { headers: AUTH });
      assert.equal(badScope.status, 400);
      const noRoot = await fetch(`${base}/settings/agents/body?scope=project&id=ok`, { headers: AUTH });
      assert.equal(noRoot.status, 400);

      // 400 畸形 frontmatter:装配解析器原文 message(与 warnings 面同源)
      const broken = await fetch(
        `${base}/settings/agents/body?scope=project&id=broken&root=${encodeURIComponent(proj)}`,
        { headers: AUTH },
      );
      assert.equal(broken.status, 400);
      assert.ok((((await broken.json()) as { error: string }).error).includes('frontmatter'), '错误指名 frontmatter');
    });
  });
});

// ---------- agents-teams P1 Task 2:/settings/teams 三端点(两级清单+表单增删改+team.md 章程全文;镜像 agents 三端点裁定) ----------

/** GET /settings/teams 应答 view.entries 行(listTeams TeamEntry 只读投影;断言整体面) */
interface TeamEntryRow {
  id: string;
  name: string;
  description: string;
  version: string;
  members: string[];
  lead?: string;
  /** members 中未解析到的 agent id(catalog listTeams 现算——对 agents 生效集∪内建四角色) */
  missing: string[];
  source: 'project' | 'global';
  shadowed: boolean;
  enabled: boolean;
  bodyPreview: string;
}

/** GET /settings/teams 应答整体(断言用子集面;teams 无 builtins——响应不设 builtins 键) */
interface TeamsBody {
  view: { entries: TeamEntryRow[]; warnings: string[] };
}

describe('agents-teams P1 /settings/teams 端点', () => {
  test('㊻ GET 两级清单+missing 富化(members 指向不存在 agent;内建角色合法)+同名遮蔽;无 token 401;无 root=仅全局', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const writeTeam = (baseDir: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(baseDir, 'teams', id), { recursive: true });
        fs.writeFileSync(path.join(baseDir, 'teams', id, 'team.md'), md, 'utf8');
      };
      // 项目级:proj-team(members 含 planner 内建角色→合法不算 missing+ghost→missing)+shared(与全局
      // 同名→全局行 shadowed)+off(enabled:false 照列);全局级落 userConfigDir=<home>/.sunshinex
      writeTeam(path.join(proj, '.sunshinex'), 'proj-team', '---\nname: Proj Team\ndescription: project team\nversion: 1.0.0\nmembers: planner ghost\nlead: planner\n---\ncharter body\n');
      writeTeam(path.join(proj, '.sunshinex'), 'shared', '---\nname: Shared P\nmembers: planner\n---\nfrom project\n');
      writeTeam(path.join(proj, '.sunshinex'), 'off', '---\nname: Off Team\nmembers: planner\nenabled: false\n---\noff body\n');
      const globalDir = path.join(home, '.sunshinex');
      writeTeam(globalDir, 'global-team', '---\nname: Global Team\nmembers: developer\n---\nglobal body\n');
      writeTeam(globalDir, 'shared', '---\nname: Shared G\nmembers: developer\n---\nfrom global\n');

      const noAuth = await fetch(`${base}/settings/teams`);
      assert.equal(noAuth.status, 401, '/settings/teams 无 token 401');

      const r = await fetch(`${base}/settings/teams?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as TeamsBody;
      const ids = body.view.entries.map((e) => e.id);
      assert.deepEqual(new Set(ids), new Set(['proj-team', 'shared', 'off', 'global-team']), '清单=项目 3+全局 2(同名两行)');
      assert.deepEqual(body.view.entries.find((e) => e.id === 'proj-team'), {
        id: 'proj-team', name: 'Proj Team', description: 'project team', version: '1.0.0',
        members: ['planner', 'ghost'], lead: 'planner', missing: ['ghost'],
        source: 'project', shadowed: false, enabled: true, bodyPreview: 'charter body',
      }, '项目条目全字段:missing 只含未解析成员(内建 planner 合法)+lead 透出+bodyPreview=章程预览');
      assert.deepEqual(body.view.entries.filter((e) => e.id === 'shared'), [
        { id: 'shared', name: 'Shared G', description: '', version: '0.1.0', members: ['developer'], missing: [], source: 'global', shadowed: true, enabled: true, bodyPreview: 'from global' },
        { id: 'shared', name: 'Shared P', description: '', version: '0.1.0', members: ['planner'], missing: [], source: 'project', shadowed: false, enabled: true, bodyPreview: 'from project' },
      ], '同名两行:全局行 shadowed=true 仍列示+项目行生效(序沿 catalog listTeams 层序 global→project——与 harness teamsChain 装载序同构,缺省键回填 version 0.1.0/description 空串)');
      assert.equal(body.view.entries.find((e) => e.id === 'off')?.enabled, false, 'enabled:false 行照列(启停是视图操作)');
      assert.deepEqual(body.view.warnings, [], '合法档零 warnings');

      // 无 root=仅全局清单(listTeams root:null 项目级整体跳过——不扫 cwd 相对 teams/)
      const g = await fetch(`${base}/settings/teams`, { headers: AUTH });
      assert.equal(g.status, 200);
      const gBody = (await g.json()) as TeamsBody;
      assert.deepEqual(
        gBody.view.entries.map((e) => [e.id, e.source, e.shadowed]).sort(),
        [['global-team', 'global', false], ['shared', 'global', false]],
        '无 root 只出全局面(shared 不再被项目遮蔽)',
      );
    });
  });

  test('㊼ 校验面 400:坏 id(严格 kebab——大写/下划线/尾连字符拒,路径分隔/穿越/点开头亦拒)+缺 name+members 空/非数组/坏词法+多行 version+坏 op/scope+缺 root;零盘上副作用', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(proj, { recursive: true });
      const put = async (b: unknown): Promise<Response> =>
        fetch(`${base}/settings/teams`, { method: 'PUT', headers: AUTH, body: JSON.stringify(b) });
      const good = { root: proj, scope: 'project', op: 'upsert', id: 'ok-team', frontmatter: { name: 'Ok', members: ['planner'] } };

      // id 安全面(AMENDMENT 2026-11-04:严格 kebab isValidTeamId 单点——catalog teamWriteTarget P0
      // 起即 enforce kebab,入口同口径防坏 id 漏到 409;agent 词法放行的大写/下划线在此 400):
      // 路径分隔/穿越/点开头/空/空白/首连字符/大写/下划线/尾连字符 一律 400(upsert 与 delete 同守卫)
      for (const id of ['a/b', '../escape', '.hidden', 'a b', '-x', '', 'a\\b', 'MixedCase', 'snake_case', 'a-']) {
        const r = await put({ ...good, id });
        assert.equal(r.status, 400, `upsert id=${JSON.stringify(id)} → 400`);
        const d = await put({ root: proj, scope: 'project', op: 'delete', id });
        assert.equal(d.status, 400, `delete id=${JSON.stringify(id)} → 400`);
      }

      // frontmatter 面:name 必填非空白单行;members 必填非空数组且逐项 agent-id 词法
      for (const fm of [undefined, {}, { members: ['planner'] }, { name: '', members: ['planner'] }, { name: '  ', members: ['planner'] }, { name: 'a\nb', members: ['planner'] }, { name: 'Ok' }, { name: 'Ok', members: [] }, { name: 'Ok', members: 'planner' }, { name: 'Ok', members: ['planner', 'a b'] }, { name: 'Ok', members: ['planner', 123] }]) {
        const r = await put({ ...good, frontmatter: fm });
        assert.equal(r.status, 400, `frontmatter=${JSON.stringify(fm)} → 400`);
      }

      // 可选键类型面:单行 KV 词法——字符串键含换行即拒(换行注入伪键);enabled 非布尔拒;body 非串拒
      const badDesc = await put({ ...good, frontmatter: { name: 'Ok', members: ['planner'], description: 'x\nmembers: y' } });
      assert.equal(badDesc.status, 400, 'description 含换行 → 400');
      const badVer = await put({ ...good, frontmatter: { name: 'Ok', members: ['planner'], version: '1\n2' } });
      assert.equal(badVer.status, 400, 'version 多行 → 400');
      const badEnabled = await put({ ...good, frontmatter: { name: 'Ok', members: ['planner'], enabled: 'yes' } });
      assert.equal(badEnabled.status, 400, 'enabled 非布尔 → 400');
      const badBody = await put({ ...good, body: 123 });
      assert.equal(badBody.status, 400, 'body 非串 → 400');

      // 请求形态面:坏 op/坏 scope/scope=project 缺 root
      const badOp = await put({ ...good, op: 'bogus' });
      assert.equal(badOp.status, 400, '未知 op → 400');
      const badScope = await put({ ...good, scope: 'team' });
      assert.equal(badScope.status, 400, '未知 scope → 400');
      const noRoot = await put({ scope: 'project', op: 'upsert', id: 'ok-team', frontmatter: { name: 'Ok', members: ['planner'] } });
      assert.equal(noRoot.status, 400, 'scope=project 缺 root → 400');

      assert.equal(fs.existsSync(path.join(proj, '.sunshinex', 'teams')), false, '400 面零盘上副作用(teams 目录不建)');
    });
  });

  test('㊽ upsert→GET 含条目(members/lead/version/source/bodyPreview 200 帽)→enable/disable(GET enabled 翻转;缺失 id 409)→delete→GET 不含+幂等再 delete 同 200;global 落 userConfigDir(root 忽略)', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const put = async (b: unknown): Promise<Response> =>
        fetch(`${base}/settings/teams`, { method: 'PUT', headers: AUTH, body: JSON.stringify(b) });
      const getRow = async (root?: string): Promise<TeamEntryRow | undefined> => {
        const q = root !== undefined ? `?root=${encodeURIComponent(root)}` : '';
        const b = (await (await fetch(`${base}/settings/teams${q}`, { headers: AUTH })).json()) as TeamsBody;
        return b.view.entries.find((e) => e.id === 'full-team');
      };

      // project 全量形状:多行章程正文(bodyPreview 200 帽);members 含未解析 ghost→missing 富化
      const longBody = `${'章程条款。'.repeat(80)}\n收尾条款。`;
      const up = await put({
        root: proj, scope: 'project', op: 'upsert', id: 'full-team',
        frontmatter: { name: 'Full Team', description: 'full shape', version: '2.0.0', members: ['planner', 'ghost'], lead: 'planner' },
        body: longBody,
      });
      assert.equal(up.status, 200, 'project upsert 应 200');
      assert.deepEqual(await up.json(), { ok: true });
      assert.ok(fs.existsSync(path.join(proj, '.sunshinex', 'teams', 'full-team', 'team.md')), '落位=<root>/.sunshinex/teams/<id>/team.md(catalog teamsDir 单点)');

      const row = await getRow(proj);
      assert.deepEqual(row, {
        id: 'full-team', name: 'Full Team', description: 'full shape', version: '2.0.0',
        members: ['planner', 'ghost'], lead: 'planner', missing: ['ghost'],
        source: 'project', shadowed: false, enabled: true, bodyPreview: longBody.slice(0, 200),
      }, '新条目全字段透出(bodyPreview 200 帽+missing 含未解析 ghost)');
      assert.equal(row?.bodyPreview.length, 200, 'bodyPreview 200 帽');

      // disable → GET enabled:false → enable(enabled 与 op 同义回显面)→ true
      const off = await put({ root: proj, scope: 'project', op: 'disable', id: 'full-team' });
      assert.equal(off.status, 200);
      assert.equal((await getRow(proj))?.enabled, false, 'disable 后 GET enabled:false');
      const on = await put({ root: proj, scope: 'project', op: 'enable', id: 'full-team', enabled: true });
      assert.equal(on.status, 200, 'enabled 回显与 op 同义 → 200');
      assert.equal((await getRow(proj))?.enabled, true, 'enable 后 GET enabled:true');
      // enable/disable 于缺失 id → 409(镜像 agents;幂等只属 delete)
      const missEn = await put({ root: proj, scope: 'project', op: 'enable', id: 'absent-team' });
      assert.equal(missEn.status, 409, 'enable 缺失 id → 409');

      // delete → 目录整删+GET 不含;再 delete/从未存在 幂等 200
      const del = await put({ root: proj, scope: 'project', op: 'delete', id: 'full-team' });
      assert.equal(del.status, 200);
      assert.deepEqual(await del.json(), { ok: true });
      assert.equal(fs.existsSync(path.join(proj, '.sunshinex', 'teams', 'full-team')), false, '目录已整删(catalog removeTeam rm -rf)');
      const again = await put({ root: proj, scope: 'project', op: 'delete', id: 'full-team' });
      assert.equal(again.status, 200, '重复 delete 幂等 200');
      const ghost = await put({ root: proj, scope: 'project', op: 'delete', id: 'never-was' });
      assert.deepEqual(await ghost.json(), { ok: true }, '删除不存在的 id → 幂等 ok');

      // global:落 userConfigDir(root decoy 被忽略——定位面与 agents 同裁定)
      const decoy = path.join(tmp, 'who-cares');
      const upG = await put({ root: decoy, scope: 'global', op: 'upsert', id: 'g-team', frontmatter: { name: 'G Team', members: ['tester'] } });
      assert.equal(upG.status, 200);
      assert.ok(fs.existsSync(path.join(home, '.sunshinex', 'teams', 'g-team', 'team.md')), 'global upsert 落 userConfigDir');
      assert.equal(fs.existsSync(decoy), false, 'scope=global 忽略 root:不产生目录副作用');
      const delG = await put({ root: decoy, scope: 'global', op: 'delete', id: 'g-team' });
      assert.equal(delG.status, 200);
      assert.equal(fs.existsSync(path.join(home, '.sunshinex', 'teams', 'g-team')), false, 'global delete 落 userConfigDir(root 忽略)');
    });
  });
});

describe('agents-teams P1 GET /settings/teams/body 端点', () => {
  test('㊾ 两 scope 往返:章程全文(多段>200 不截断,不含 frontmatter);404 缺失(相对路径文案);畸形 frontmatter 400;严格 kebab 坏 id 400;global 忽略 root;无 token 401', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const writeTeam = (teamsBase: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(teamsBase, id), { recursive: true });
        fs.writeFileSync(path.join(teamsBase, id, 'team.md'), md, 'utf8');
      };
      const longBody = `章程第一段。\n${'很长的章程行。'.repeat(40)}\n收尾段。`;
      writeTeam(path.join(proj, '.sunshinex', 'teams'), 'p-team', `---\nname: P Team\nmembers: planner\n---\n${longBody}`);
      writeTeam(path.join(home, '.sunshinex', 'teams'), 'g-team', `---\nname: G Team\nmembers: tester\n---\n${longBody}`);
      writeTeam(path.join(proj, '.sunshinex', 'teams'), 'broken', 'no frontmatter here\n');

      const noAuth = await fetch(`${base}/settings/teams/body?scope=project&id=p-team&root=${encodeURIComponent(proj)}`);
      assert.equal(noAuth.status, 401, '无 token 401');

      // project 往返:body=frontmatter 后章程全文(清单面 bodyPreview 200 帽在此不适用)
      const p = await fetch(`${base}/settings/teams/body?scope=project&id=p-team&root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(p.status, 200);
      const pBody = (await p.json()) as { body: string };
      assert.equal(pBody.body, longBody, '章程全文逐字(不截断)');
      assert.ok(!pBody.body.includes('name: P Team'), '不含 frontmatter');
      assert.ok(pBody.body.length > 200, '超 200 字章程不截断');

      // global 往返:root 被忽略(decoy 不定位)
      const decoy = path.join(tmp, 'who-cares');
      const g = await fetch(`${base}/settings/teams/body?scope=global&id=g-team&root=${encodeURIComponent(decoy)}`, { headers: AUTH });
      assert.equal(g.status, 200);
      assert.equal(((await g.json()) as { body: string }).body, longBody, 'global 落 userConfigDir(root 忽略)');

      // 404:project/global 缺文件;回显 ${scope}/teams/${id} 相对定位——不泄绝对路径
      const p404 = await fetch(`${base}/settings/teams/body?scope=project&id=absent-team&root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(p404.status, 404);
      const pErr = ((await p404.json()) as { error: string }).error;
      assert.equal(pErr, 'team.md not found: project/teams/absent-team', 'project 404 文案=scope/teams/id 相对定位');
      assert.ok(!pErr.includes(proj) && !pErr.includes(tmp), 'project 404 不泄绝对路径');
      const g404 = await fetch(`${base}/settings/teams/body?scope=global&id=absent-team`, { headers: AUTH });
      assert.equal(g404.status, 404);
      assert.equal(((await g404.json()) as { error: string }).error, 'team.md not found: global/teams/absent-team', 'global 404 文案=scope/teams/id 相对定位');

      // 400 坏 id:严格 kebab(AMENDMENT 同 PUT 守卫)——大写/穿越/空 一律 400
      for (const id of ['a/b', '../escape', 'MixedCase', '']) {
        const r2 = await fetch(`${base}/settings/teams/body?scope=project&id=${encodeURIComponent(id)}&root=${encodeURIComponent(proj)}`, { headers: AUTH });
        assert.equal(r2.status, 400, `id=${JSON.stringify(id)} → 400`);
      }

      // 400 坏 scope / scope=project 缺 root / 畸形 frontmatter(指名 frontmatter)
      const badScope = await fetch(`${base}/settings/teams/body?scope=team&id=p-team`, { headers: AUTH });
      assert.equal(badScope.status, 400);
      const noRoot = await fetch(`${base}/settings/teams/body?scope=project&id=p-team`, { headers: AUTH });
      assert.equal(noRoot.status, 400);
      const broken = await fetch(`${base}/settings/teams/body?scope=project&id=broken&root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(broken.status, 400);
      assert.ok((((await broken.json()) as { error: string }).error).includes('frontmatter'), '错误指名 frontmatter');
    });
  });
});

// ---------- sunx P2 Task 6:GET /settings/sunx-templates 端点(品性模板两级宽容清单——只读面,
// 无写端点;弹窗创建挑选数据源) ----------

/** GET /settings/sunx-templates 应答 entries 行(catalog listSunxTemplates 只读投影——ruling 2 行形状:
 *  {id,name,description?,charter 正文全量,source,shadowed};无 bodyPreview 帽,弹窗回填全文) */
interface SunxTemplateRow {
  id: string;
  name: string;
  description?: string;
  charter: string;
  source: 'project' | 'global' | 'builtin';
  shadowed: boolean;
}

/** GET /settings/sunx-templates 应答整体(ruling 4:宽容视图 {entries,warnings}——与 /settings/agents
 *  同形;无 builtins 键) */
interface SunxTemplatesBody {
  entries: SunxTemplateRow[];
  warnings: string[];
}

/** 批三 builtin interview 模板 charter 镜像断言面:与 catalog/sunx.ts BUILTIN_SUNX_TEMPLATES 同源
 *  逐字断言(防漂移:改模板必同步此处)。 */
const BUILTIN_INTERVIEW_CHARTER = [
  'Build the Sunx charter by interviewing the user. Use the ask_question tool to advance the interview at every step: offer 2-5 concrete options and enable free-form input (allowCustom: true) so the user can pick an option or answer in their own words. Ask exactly ONE question per turn and wait for the answer before continuing; never batch questions. Fall back to a single concise plain-text question only if ask_question is unavailable.',
  '',
  "1. Outcome. Use ask_question to ask what the Sunx should drive toward, in the user's own words.",
  '2. Restate. Summarize the goal and the working flow back in plain language; call ask_question to have the user confirm or correct it.',
  '3. Pin down, one question each via ask_question: data sources (what to read, where it lives), acceptance (how a run is judged done), and hard prohibitions (what must never happen).',
  '4. Finalize. Write the charter from the answers, show the complete final charter to the user, and call ask_question for explicit confirmation. After the user confirms, tell the user to copy that exact charter text, open this Sunx\'s "Edit Sunx" dialog, paste it into the charter field, and save to overwrite the default charter; do not claim it changed before the user confirms it is saved. Then call ask_question to propose the first scheduled task and wait for approval before creating anything.',
].join('\n');

describe('sunx P2 /settings/sunx-templates 端点', () => {
  test('㊿ GET 两级宽容清单(层序 global→project+同 id 全局行 shadowed:true+charter 全文不截断+description 空省键)+坏档 warnings 跳过;无 token 401;无 root=仅全局', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const writeTpl = (sunxBase: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(sunxBase, id), { recursive: true });
        fs.writeFileSync(path.join(sunxBase, id, 'sunx.md'), md, 'utf8');
      };
      // 项目级:shared(与全局同名→全局行 shadowed)+broken(坏档→warnings 跳过);全局级落
      // userConfigDir=<home>/.sunshinex/sunx
      writeTpl(path.join(proj, '.sunshinex', 'sunx'), 'shared', '---\nname: Shared P\n---\nfrom project charter');
      writeTpl(path.join(proj, '.sunshinex', 'sunx'), 'broken', 'no frontmatter at all\n');
      writeTpl(path.join(home, '.sunshinex', 'sunx'), 'g-tpl', '---\nname: G Tpl\ndescription: global desc\n---\nglobal charter body');
      writeTpl(path.join(home, '.sunshinex', 'sunx'), 'shared', '---\nname: Shared G\n---\nfrom global charter');

      const noAuth = await fetch(`${base}/settings/sunx-templates`);
      assert.equal(noAuth.status, 401, '/settings/sunx-templates 无 token 401');

      const r = await fetch(`${base}/settings/sunx-templates?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SunxTemplatesBody;
      assert.deepEqual(body.entries, [
        { id: 'g-tpl', name: 'G Tpl', description: 'global desc', charter: 'global charter body', source: 'global', shadowed: false },
        { id: 'shared', name: 'Shared G', charter: 'from global charter', source: 'global', shadowed: true },
        { id: 'shared', name: 'Shared P', charter: 'from project charter', source: 'project', shadowed: false },
        { id: 'interview', name: 'Reverse-interview standup', description: 'Question-driven charter building: one question at a time, plain-language restatement, then data sources / acceptance / prohibitions.', charter: BUILTIN_INTERVIEW_CHARTER, source: 'builtin', shadowed: false },
      ], '两级清单:层序 global→project→builtin 链底(catalog listSunxTemplates 装载序同构)+同 id 全局行 shadowed:true 保留+description 空省键+charter 全文(无预览帽)+批三内置行');
      assert.equal(body.warnings.length, 1, '坏档一行 warning');
      assert.ok(body.warnings[0].includes('broken'), 'warning 指名坏档条目');

      // 无 root=仅全局清单(listSunxTemplates root:null 项目级整体跳过——broken 不再出 warning)
      const g = await fetch(`${base}/settings/sunx-templates`, { headers: AUTH });
      assert.equal(g.status, 200);
      const gBody = (await g.json()) as SunxTemplatesBody;
      assert.deepEqual(
        gBody.entries.map((e) => [e.id, e.source, e.shadowed]),
        [['g-tpl', 'global', false], ['shared', 'global', false], ['interview', 'builtin', false]],
        '无 root 只出全局面(shared 不再被项目遮蔽)+builtin 链底',
      );
      assert.deepEqual(gBody.warnings, [], '项目坏档随项目级跳过不出 warning');

      // 内置默认品性跟随当前语言：lang=zh 返回中文名称/说明/正文（用户模板不翻译）
      const zh = await fetch(`${base}/settings/sunx-templates?lang=zh`, { headers: AUTH });
      assert.equal(zh.status, 200);
      const zhBuiltin = ((await zh.json()) as SunxTemplatesBody).entries.find((e) => e.id === 'interview');
      assert.ok(zhBuiltin !== undefined);
      assert.equal(zhBuiltin.name, '反向采访建席', '中文界面下内置模板名称中文');
      assert.ok(zhBuiltin.description?.includes('一次只问一个问题'), '中文界面下描述中文');
      assert.ok(zhBuiltin.charter.includes('每轮只问一个问题'), '中文界面下品性正文中文');
      assert.ok(!zhBuiltin.charter.includes('Build the Sunx charter'), '中文界面下不返回英文默认品性');
    });
  });
});

// ---------- G8c T6:/settings/skills + /settings/memory-stats 端点(技能三源分组清单+主域记忆概览) ----------

/** GET /settings/skills 应答行(skills.ts SkillsGroup 只读投影;name/description 空串不透出。
 *  Task 25 富化:sourceDir=条目落盘目录、shadowedBy=跨源遮蔽胜者来源名——handler 响应侧附加) */
interface SkillsRow {
  id: string;
  name?: string;
  description?: string;
  sourceDir?: string;
  shadowedBy?: string;
  /** learned 行富化:createdMs=条目创建时刻(2026-10-31);body=SKILL.md 原文(2026-11-01,仅常规视图 root 锚定组附) */
  createdMs?: number;
  body?: string;
}

/** GET /settings/skills 应答整体(断言用;project=scope=all 跨项目视图的归属名) */
interface SkillsBody {
  groups: Array<{ source: 'project' | 'user' | 'learned'; project?: string; skills: SkillsRow[] }>;
}

describe('G8c T6 /settings/skills + /settings/memory-stats 端点', () => {
  test('skills/body:已枚举技能目录返 SKILL.md 原文;非清单目录 404(不作任意路径读取);缺 dir 400;无 token 401', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      const dir = path.join(proj, '.sunshinex', 'skills', 'alpha');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: Alpha\n---\n# Alpha body\n', 'utf8');
      const secret = path.join(tmp, 'secret');
      fs.mkdirSync(secret, { recursive: true });
      fs.writeFileSync(path.join(secret, 'SKILL.md'), 'leak', 'utf8');
      const q = (d: string): string => `${base}/settings/skills/body?dir=${encodeURIComponent(d)}&root=${encodeURIComponent(proj)}`;
      assert.equal((await fetch(q(dir))).status, 401);
      const ok = await fetch(q(dir), { headers: AUTH });
      assert.equal(ok.status, 200);
      assert.equal(((await ok.json()) as { body: string }).body, '---\nname: Alpha\n---\n# Alpha body\n');
      assert.equal((await fetch(q(secret), { headers: AUTH })).status, 404, '非清单目录拒读');
      assert.equal((await fetch(q(path.join(dir, '..', '..', '..', '..', 'secret')), { headers: AUTH })).status, 404, '穿越归一后仍非清单目录');
      assert.equal((await fetch(`${base}/settings/skills/body`, { headers: AUTH })).status, 400);
    });
  });

  test('㊳ skills 三源分组:project 五根(.sunshinex>.agents>.claude>.codex>.cursor)+user 全局+learned 项目锚定(同 id 就近遮蔽);跨组同名不去重;无 token 401', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const proj = path.join(tmp, 'proj');
      const writeSkill = (dir: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(dir, id), { recursive: true });
        fs.writeFileSync(path.join(dir, id, 'SKILL.md'), md, 'utf8');
      };
      // project 组:.sunshinex 原生 alpha(就近遮蔽 .claude 同名 compat 版)+bare(无 frontmatter→行只含 id);
      // .claude 独占 id 'compat-only' 照常入 project 组
      writeSkill(path.join(proj, '.sunshinex', 'skills'), 'alpha', '---\nname: Alpha Native\ndescription: native one\n---\nbody\n');
      writeSkill(path.join(proj, '.claude', 'skills'), 'alpha', '---\nname: Alpha Compat\n---\ncompat body\n');
      writeSkill(path.join(proj, '.claude', 'skills'), 'compat-only', '---\nname: Compat Only\n---\ncompat body\n');
      writeSkill(path.join(proj, '.sunshinex', 'skills'), 'bare', 'no frontmatter\n');
      // user 组(userSkillsDir=<home>/.sunshinex/skills):alpha 与 project 组同名——跨组不去重,两组各在
      writeSkill(path.join(home, '.sunshinex', 'skills'), 'alpha', '---\nname: Alpha User\ndescription: user one\n---\nubody\n');
      // learned 组(SUNSHINEX_DATA_DIR 钉 tmp/data → learnedSkillsDir=tmp/data/skills)
      writeSkill(path.join(tmp, 'data', 'skills'), 'learned-one', '---\nname: Learned One\n---\nlbody\n');

      const noAuth = await fetch(`${base}/settings/skills?root=${encodeURIComponent(proj)}`);
      assert.equal(noAuth.status, 401, '/settings/skills 无 token 401');

      const r = await fetch(`${base}/settings/skills?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SkillsBody;
      // 内置 sunshinex 插件启用 → plugin 插件组尾随（真内置根装载，共载第四组）
      assert.deepEqual(body.groups.map((g) => g.source), ['project', 'user', 'learned', 'plugin'], '四组固定序:project→user→learned→plugin');
      const group = (s: string): { skills: SkillsRow[] } => body.groups.find((g) => g.source === s)!;

      // project 组=五根合并装载(.sunshinex>.agents>.claude>.codex>.cursor,同 id 就近遮蔽)——alpha 恰一行且为原生版;
      // .claude 独占条目照常入列;Task 25 富化:行带 sourceDir(落盘目录)
      assert.deepEqual(group('project').skills.filter((s) => s.id === 'alpha'), [
        { id: 'alpha', name: 'Alpha Native', description: 'native one', sourceDir: path.join(proj, '.sunshinex', 'skills', 'alpha') },
      ], '.sunshinex alpha 就近遮蔽 .claude 同名(恰一行且为原生版)');
      assert.ok(!group('project').skills.some((s) => s.name === 'Alpha Compat'), '.claude 同名 compat 版被遮蔽不列');
      assert.deepEqual(group('project').skills.find((s) => s.id === 'compat-only'), { id: 'compat-only', name: 'Compat Only', sourceDir: path.join(proj, '.claude', 'skills', 'compat-only') }, '.claude 兼容根独占条目入 project 组');
      assert.deepEqual(group('project').skills.find((s) => s.id === 'bare'), { id: 'bare', sourceDir: path.join(proj, '.sunshinex', 'skills', 'bare') }, '无 frontmatter:name/description 空串不透出(行只含 id+sourceDir)');
      // Task 25 富化:user 行锚当前 root 链——同 id project 技能在场 → shadowedBy=project(跨源遮蔽标注)
      assert.deepEqual(group('user').skills, [
        { id: 'alpha', name: 'Alpha User', description: 'user one', sourceDir: path.join(home, '.sunshinex', 'skills', 'alpha'), shadowedBy: 'project' },
      ], 'user 组=全局 userSkillsDir 直扫;shadowedBy=当前项目同名 project 技能');
      // learned 行富化(2026-10-31 createdMs+2026-11-01 body 原文):sourceDir/createdMs/body 随行
      const learned = group('learned').skills[0];
      assert.equal(learned.id, 'learned-one');
      assert.equal(learned.name, 'Learned One');
      assert.equal(learned.sourceDir, path.join(tmp, 'data', 'skills', 'learned-one'), 'learned 组=resolveDataDir(root)/skills');
      assert.ok((learned.createdMs ?? 0) > 0, 'learned 行带 createdMs(学习技能页创建时间列)');
      assert.equal(learned.body, '---\nname: Learned One\n---\nlbody\n', 'learned 行附 body=SKILL.md 原文(frontmatter+正文,落盘即所见)');
      // 跨组不去重:project 与 user 各持 alpha(展示面重复 id 保留,GUI 可标注多源同名)
      assert.equal(body.groups.filter((g) => g.skills.some((s) => s.id === 'alpha')).length, 2, '跨组同名不去重:两组各在');
    });
  });

  test('㊳b skills scope=all:user+当前项目 project 组(带归属名)+跨项目学习沉淀逐项目分组', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const writeSkill = (dir: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(dir, id), { recursive: true });
        fs.writeFileSync(path.join(dir, id, 'SKILL.md'), md, 'utf8');
      };
      const proj = path.join(tmp, 'proj');
      writeSkill(path.join(proj, '.sunshinex', 'skills'), 'alpha', '---\nname: Alpha\ndescription: d\n---\nbody\n');
      writeSkill(path.join(home, '.sunshinex', 'skills'), 'solo', '---\nname: Solo\n---\n');
      // 外域项目:projects/<slug>/data/{workspace.json(注册根),skills(学习沉淀)}——归属名=根 basename
      const domain = path.join(home, '.sunshinex', 'projects', 'slug-xyz', 'data');
      writeSkill(path.join(domain, 'skills'), 'learned-xyz', '---\nname: Learned Xyz\n---\nlbody\n');
      fs.writeFileSync(path.join(domain, 'workspace.json'), JSON.stringify({ root: path.join(tmp, 'xyz-root') }), 'utf8');

      const r = await fetch(`${base}/settings/skills?root=${encodeURIComponent(proj)}&scope=all`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SkillsBody;
      assert.deepEqual(body.groups.map((g) => g.source), ['user', 'project', 'learned', 'plugin'], '固定序:user→project→learned→plugin(逐项目,插件组尾随)');
      const user = body.groups.find((g) => g.source === 'user')!;
      assert.equal(user.project, undefined, 'user 组无项目归属');
      // Task 25 富化:scope=all 仅 user 组锚当前 root 链(域组各锚各域,handler 不代锚防撞键错配)
      assert.deepEqual(user.skills, [{ id: 'solo', name: 'Solo', sourceDir: path.join(home, '.sunshinex', 'skills', 'solo') }], 'user 行带 sourceDir;project 无同名 → 零 shadowedBy');
      const projGroup = body.groups.find((g) => g.source === 'project')!;
      assert.equal(projGroup.project, 'proj', 'project 组归属=当前项目显示名(basename(root))');
      assert.deepEqual(projGroup.skills, [{ id: 'alpha', name: 'Alpha', description: 'd', sourceDir: path.join(proj, '.sunshinex', 'skills', 'alpha') }]);
      // 跨项目学习沉淀逐项目分组:归属=workspace.json 根 basename(缺档回退 slug);
      // learned 行带 createdMs(2026-10-31);scope=all 不附 body(仅常规视图 root 锚定组附)
      const learnedAll = body.groups.filter((g) => g.source === 'learned');
      assert.deepEqual(learnedAll.map((g) => ({ source: g.source, project: g.project, skills: g.skills.map((s) => ({ id: s.id, name: s.name, body: s.body })) })), [
        { source: 'learned', project: 'xyz-root', skills: [{ id: 'learned-xyz', name: 'Learned Xyz', body: undefined }] },
      ], 'scope=all learned 组归属=跨项目域名;body 不附');
      assert.ok((learnedAll[0].skills[0].createdMs ?? 0) > 0, 'learned 行带 createdMs');
    });
  });

  test('㊴ skills 无 root=user 组 + 全局插件组（project/learned 均 root 锚定缺席）', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const writeSkill = (dir: string, id: string, md: string): void => {
        fs.mkdirSync(path.join(dir, id), { recursive: true });
        fs.writeFileSync(path.join(dir, id, 'SKILL.md'), md, 'utf8');
      };
      writeSkill(path.join(tmp, 'proj', '.sunshinex', 'skills'), 'proj-only', '---\nname: Proj Only\n---\n');
      writeSkill(path.join(home, '.sunshinex', 'skills'), 'solo', '---\nname: Solo\n---\n');
      writeSkill(path.join(tmp, 'data', 'skills'), 'learned-only', '---\nname: Learned Only\n---\n');

      const r = await fetch(`${base}/settings/skills`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as SkillsBody;
      assert.deepEqual(body.groups.map((g) => g.source), ['user', 'plugin'], '无 root=user + 全局插件组（project/learned 缺席）');
      assert.deepEqual(body.groups[0], { source: 'user', skills: [{ id: 'solo', name: 'Solo', sourceDir: path.join(home, '.sunshinex', 'skills', 'solo') }] }, 'user 组仅扫 userSkillsDir（行带 sourceDir）');
      const pluginGroup = body.groups[1]!;
      assert.equal(pluginGroup.source, 'plugin');
      assert.equal(pluginGroup.project, 'sunshinex');
      assert.ok(pluginGroup.skills.length > 0 && pluginGroup.skills.every((s) => s.id.startsWith('sunshinex:')), '全局插件组仅列 sunshinex:* 技能');
    });
  });

  test('㊵ memory-stats:主域记录条数+最大 mtime(MEMORY.md 索引与 agents/ 子树不计);空态/无 root 零值;GET 零副作用;无 token 401', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(proj, { recursive: true });

      const noAuth = await fetch(`${base}/settings/memory-stats?root=${encodeURIComponent(proj)}`);
      assert.equal(noAuth.status, 401, '/settings/memory-stats 无 token 401');

      // 空态:主域目录未建(端点只读零副作用,不走 MemoryStore 构造的 mkdirSync)+无 root 零值
      const empty = await fetch(`${base}/settings/memory-stats?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(empty.status, 200);
      assert.deepEqual(await empty.json(), { entries: 0, lastWriteAt: null }, '无记忆目录=零值');
      assert.equal(fs.existsSync(path.join(tmp, 'data', 'memory')), false, 'GET 面零盘上副作用(不建 memory 目录)');
      const noRoot = await fetch(`${base}/settings/memory-stats`, { headers: AUTH });
      assert.deepEqual(await noRoot.json(), { entries: 0, lastWriteAt: null }, '无 root=零值(无项目上下文无记忆面)');

      // 造 2 条主域记录+干扰项:MEMORY.md 派生索引、agents/ 子智能体子树(均不计主域)
      const memDir = path.join(tmp, 'data', 'memory');
      fs.mkdirSync(path.join(memDir, 'agents', 'sub-1'), { recursive: true });
      fs.writeFileSync(path.join(memDir, 'memo-a.md'), '---\ntype: project\ncreated: 2026-10-01\nmodified: 2026-10-01T00:00:00Z\ndescription: a\n---\nbody a\n', 'utf8');
      fs.writeFileSync(path.join(memDir, 'memo-b.md'), '---\ntype: user\ncreated: 2026-10-02\nmodified: 2026-10-02T00:00:00Z\ndescription: b\n---\nbody b\n', 'utf8');
      fs.writeFileSync(path.join(memDir, 'MEMORY.md'), '# Memory Index\n', 'utf8');
      fs.writeFileSync(path.join(memDir, 'agents', 'sub-1', 'note.md'), 'sub note\n', 'utf8');
      const older = new Date(Date.now() - 200_000);
      const newer = new Date(Date.now() - 50_000);
      fs.utimesSync(path.join(memDir, 'memo-a.md'), older, older);
      fs.utimesSync(path.join(memDir, 'memo-b.md'), newer, newer);

      const r = await fetch(`${base}/settings/memory-stats?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const expectNewer = fs.statSync(path.join(memDir, 'memo-b.md')).mtimeMs;
      assert.deepEqual(await r.json(), { entries: 2, lastWriteAt: expectNewer }, '条数=主域记录文件数(索引/agents 子树不计);lastWriteAt=最大 mtime');
    });
  });
});


/** P11-T2 v3 装载(session-kernel spec §4b):seg 面重放入核——daemon 重启/会话重开后转录不空窗;
 *  v1/v2 旧档拒载(no-compat,dev 清理走 scripts/purge-legacy-sessions.mjs) */
test('attach v3 装载:seg/seg-update 重放入核 + v1/v2 旧档拒载', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const sid = await ctx.newSession();
    const sessionsDir = path.join(ctx.tmp, 'data', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const rows = [
      { t: 'header', v: 3, id: 'att-j', createdAt: '2026-10-17T00:00:00.000Z' },
      { t: 'chain', steps: [{ action: 'task', step: 1, observation: '上一轮目标' }] },
      { t: 'seg', kind: 'user', md: '上一轮目标', ts: 100, seq: 1 },
      { t: 'seg', kind: 'tool', md: '', ts: 200, seq: 2, callId: 'c1', name: 'read', input: { path: 'a.ts' } },
      { t: 'seg-update', seq: 2, ts: 300, result: { text: 'body', ok: true } },
      { t: 'seg', kind: 'assistant', md: '终答', ts: 400, seq: 3 },
      { t: 'runmeta', seconds: 9, steps: 2, runSteps: 1, tokens: 777, endedTs: 500 },
    ];
    fs.writeFileSync(path.join(sessionsDir, 'att-j.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const r = ctx.daemon.attach(sid, 'att-j');
    assert.ok(r.ok, 'attach v3 受理');
    const session = ctx.daemon.get(sid)!;
    const es = session.sessionKernel.replay();
    assert.deepEqual(
      es.map((e) => e.kind),
      ['user', 'tool', 'assistant'],
      'seg 面重放入核(转录不空窗)',
    );
    assert.equal(es[1]!.md, '', 'seg-update 回填(md 恒空,字段回填)');
    assert.equal(es[1]!.input !== undefined ? (es[1]!.input as { path?: string }).path : undefined, 'a.ts', 'input 全量随档');
    // v1 旧档拒载(no-compat)
    const sid2 = await ctx.newSession();
    fs.writeFileSync(path.join(sessionsDir, 'v1-j.jsonl'), JSON.stringify({ t: 'header', v: 1, id: 'v1-j', createdAt: 'x' }) + '\n');
    const r2 = ctx.daemon.attach(sid2, 'v1-j');
    assert.equal(r2.ok, false, 'v1 旧档 INVALID_ARG');
  });
});

/** P11-T2 版本守卫收紧(零兼容):全仓仅认 v:3——v2 旧档一并拒载,清理走 scripts/purge-legacy-sessions.mjs */
test('attach 版本守卫:v2 档拒载(INVALID_ARG,message 含 v3 与 purge 指引)', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const sid = await ctx.newSession();
    const sessionsDir = path.join(ctx.tmp, 'data', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.writeFileSync(path.join(sessionsDir, 'v2-j.jsonl'), JSON.stringify({ t: 'header', v: 2, id: 'v2-j', createdAt: 'x' }) + '\n');
    const r = ctx.daemon.attach(sid, 'v2-j');
    assert.equal(r.ok, false, 'v2 旧档 INVALID_ARG(零兼容)');
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.ok(r.error.message.includes('v3'), 'message 指明 v3 required');
      assert.ok(r.error.message.includes('purge-legacy-sessions.mjs'), 'message 含 purge 指引');
    }
  });
});

describe('全局规范 GET/PUT /settings/agents-doc(2026-11-05 设置页「全局规范」面板)', () => {
  test('㊶ GET 缺失=exists false+空 content;PUT 写入→GET 往返一致;盘上真落 fakeHome/.sunshinex/AGENTS.md', async () => {
    await withSettingsDaemon(async ({ base, home }) => {
      const get1 = await fetch(`${base}/settings/agents-doc`, { headers: AUTH });
      assert.equal(get1.status, 200);
      const v1 = (await get1.json()) as { content: string; path: string; exists: boolean };
      assert.equal(v1.exists, false);
      assert.equal(v1.content, '');
      assert.ok(v1.path.endsWith('AGENTS.md'), 'path 指向全局 AGENTS.md');
      assert.ok(v1.path.includes(home), '路径在 fake home 内(env 解析口径)');

      const put = await fetch(`${base}/settings/agents-doc`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ content: '规范一：全库中文注释\n' }) });
      assert.equal(put.status, 200);
      const putBody = (await put.json()) as { ok: boolean };
      assert.equal(putBody.ok, true);

      const get2 = await fetch(`${base}/settings/agents-doc`, { headers: AUTH });
      const v2 = (await get2.json()) as { content: string; exists: boolean };
      assert.equal(v2.exists, true);
      assert.equal(v2.content, '规范一：全库中文注释\n');

      const onDisk = fs.readFileSync(path.join(home, '.sunshinex', 'AGENTS.md'), 'utf8');
      assert.equal(onDisk, '规范一：全库中文注释\n'); // 真落盘(原子写)
    });
  });

  test('㊷ PUT 校验 400:content 非串/缺失;无 token 401', async () => {
    await withSettingsDaemon(async ({ base }) => {
      const bad = await fetch(`${base}/settings/agents-doc`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ content: 42 }) });
      assert.equal(bad.status, 400);
      const missing = await fetch(`${base}/settings/agents-doc`, { method: 'PUT', headers: AUTH, body: JSON.stringify({}) });
      assert.equal(missing.status, 400);
      const noAuth = await fetch(`${base}/settings/agents-doc`);
      assert.equal(noAuth.status, 401);
    });
  });

  test('㊸ PUT 空串=清空合法;PUT 后 exists 翻转 true(建档)', async () => {
    await withSettingsDaemon(async ({ base }) => {
      await fetch(`${base}/settings/agents-doc`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ content: 'x' }) });
      const clear = await fetch(`${base}/settings/agents-doc`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ content: '' }) });
      assert.equal(clear.status, 200);
      const v = (await (await fetch(`${base}/settings/agents-doc`, { headers: AUTH })).json()) as { content: string; exists: boolean };
      assert.equal(v.content, '');
      assert.equal(v.exists, true); // 文件存在但为空——exists=文件在,不因空串回 false
    });
  });
});

// ---------- 提示词槽位四端点(Task 18,spec §7):GET /prompts 清单 + GET/PUT/DELETE /prompts/<id> ----------

describe('提示词槽位 GET/PUT/DELETE /prompts(Task 18)', () => {
  /** 提示词槽位清单行(GET /prompts 响应元素形状) */
  interface PromptSlotRow {
    id: string;
    titleEn: string;
    titleZh: string;
    overrides: Array<{ scope: string; path: string; mode: string }>;
  }

  test('㊹ GET /prompts 清单形状:无 root=只列全局(4 槽全列,overrides 空);?root= 两级同列(global→project);空 root 同无 root;相对 root 400', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const noAuth = await fetch(`${base}/prompts`);
      assert.equal(noAuth.status, 401, '/prompts 无 token 401');

      const r = await fetch(`${base}/prompts`, { headers: AUTH });
      assert.equal(r.status, 200);
      const slots = (await r.json()) as PromptSlotRow[];
      assert.deepEqual(slots.map((s) => s.id), PROMPT_SLOTS.map((s) => s.id), '行序=注册表序(七槽全列,无覆盖也列)');
      for (const s of slots) {
        assert.equal(typeof s.titleEn, 'string');
        assert.equal(typeof s.titleZh, 'string');
        assert.deepEqual(s.overrides, [], '无覆盖档=overrides 空');
      }

      // 全局 + 项目各写一档 → ?root= 两级同列(层序 global→project)
      const proj = path.join(tmp, 'proj');
      fs.mkdirSync(path.join(home, '.sunshinex', 'prompts'), { recursive: true });
      fs.mkdirSync(path.join(proj, '.sunshinex', 'prompts'), { recursive: true });
      fs.writeFileSync(path.join(home, '.sunshinex', 'prompts', 'compaction.md'), '---\nmode: append\n---\n\n全局压缩偏好', 'utf8');
      fs.writeFileSync(path.join(proj, '.sunshinex', 'prompts', 'compaction.md'), '---\nmode: replace\n---\n\n项目压缩偏好', 'utf8');
      const r2 = await fetch(`${base}/prompts?root=${encodeURIComponent(proj)}`, { headers: AUTH });
      assert.equal(r2.status, 200);
      const comp = ((await r2.json()) as PromptSlotRow[]).find((s) => s.id === 'compaction')!;
      assert.deepEqual(comp.overrides, [
        { scope: 'global', path: path.join(home, '.sunshinex', 'prompts', 'compaction.md'), mode: 'append' },
        { scope: 'project', path: path.join(proj, '.sunshinex', 'prompts', 'compaction.md'), mode: 'replace' },
      ], '两级覆盖同列,层序 global→project');

      // 空 root=同无 root(只列全局——无项目上下文不伪扫)
      const r3 = await fetch(`${base}/prompts?root=`, { headers: AUTH });
      assert.deepEqual(((await r3.json()) as PromptSlotRow[]).find((s) => s.id === 'compaction')!.overrides.map((o) => o.scope), ['global']);

      // 相对 root 400(path.resolve 伪扫 cwd 防线)
      const rel = await fetch(`${base}/prompts?root=relative/path`, { headers: AUTH });
      assert.equal(rel.status, 400);
    });
  });

  test('㊺ GET /prompts/<id> 缺档回显:exists=false/content 空串/mode=append 缺省/builtin=注册表默认正文;校验面 400', async () => {
    await withSettingsDaemon(async ({ base, home }) => {
      const r = await fetch(`${base}/prompts/compaction?scope=global`, { headers: AUTH });
      assert.equal(r.status, 200);
      const v = (await r.json()) as { id: string; exists: boolean; path: string; content: string; mode: string; builtin: string };
      assert.equal(v.id, 'compaction');
      assert.equal(v.exists, false);
      assert.equal(v.content, '', '缺档 content=空串');
      assert.equal(v.mode, 'append', '缺档 mode=append(registry 同口径缺省)');
      assert.equal(v.builtin, PROMPT_SLOTS.find((s) => s.id === 'compaction')!.defaultBody, 'builtin=注册表默认正文(「基于默认改写」预填源)');
      assert.equal(v.path, path.join(home, '.sunshinex', 'prompts', 'compaction.md'));

      const badScope = await fetch(`${base}/prompts/compaction?scope=nope`, { headers: AUTH });
      assert.equal(badScope.status, 400);
      const noRoot = await fetch(`${base}/prompts/compaction?scope=project`, { headers: AUTH });
      assert.equal(noRoot.status, 400);
      const relRoot = await fetch(`${base}/prompts/compaction?scope=project&root=rel/path`, { headers: AUTH });
      assert.equal(relRoot.status, 400);
      const noAuth = await fetch(`${base}/prompts/compaction?scope=global`);
      assert.equal(noAuth.status, 401);
    });
  });

  test('㊻ PUT append 组装落盘→GET exists=true 原文回显→project replace 直写→DELETE 恢复默认→再 DELETE 404;notify prompts 帧(global+project)', async () => {
    await withSettingsDaemon(async ({ daemon, base, tmp, home }) => {
      const frames: DaemonFrame[] = [];
      const off = daemon.onFrame((f) => frames.push(f));
      try {
        // global append:裸正文按 mode 组装 frontmatter(「基于默认改写」预填流——builtin 原文无 frontmatter)
        const put = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'global', mode: 'append', content: '自定义压缩偏好' }) });
        assert.equal(put.status, 200);
        assert.deepEqual(await put.json(), { ok: true });
        const onDisk = fs.readFileSync(path.join(home, '.sunshinex', 'prompts', 'compaction.md'), 'utf8');
        assert.equal(onDisk, '---\nmode: append\n---\n\n自定义压缩偏好\n', '裸正文按 mode 组装 frontmatter 原子落盘');
        const get = await fetch(`${base}/prompts/compaction?scope=global`, { headers: AUTH });
        assert.equal(get.status, 200);
        const v = (await get.json()) as { exists: boolean; content: string; mode: string };
        assert.equal(v.exists, true);
        assert.equal(v.content, onDisk, 'GET content=覆盖文件原文(含 frontmatter)');
        assert.equal(v.mode, 'append');
        await waitFor(() => frames.some((f) => f.kind === 'config-changed' && f.resource === 'prompts' && f.scope === 'global' && f.root === null), 2000);

        // project scope:已带 frontmatter 的 content 原样直写(raw 回环——GET 回显原文再存不双 frontmatter)
        const proj = path.join(tmp, 'proj');
        const raw = '---\nmode: append\n---\n\n原样直写(已带 frontmatter 不二次组装)';
        const put2 = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'project', root: proj, mode: 'replace', content: raw }) });
        assert.equal(put2.status, 200);
        const projFile = path.join(proj, '.sunshinex', 'prompts', 'compaction.md');
        assert.equal(fs.readFileSync(projFile, 'utf8'), raw, '已带 frontmatter 的 content 原样直写');
        const get2 = await fetch(`${base}/prompts/compaction?scope=project&root=${encodeURIComponent(proj)}`, { headers: AUTH });
        const v2 = (await get2.json()) as { exists: boolean; mode: string; path: string };
        assert.equal(v2.exists, true);
        assert.equal(v2.mode, 'append', 'mode=frontmatter 实际值(非 body mode)');
        assert.equal(v2.path, projFile);
        await waitFor(() => frames.some((f) => f.kind === 'config-changed' && f.resource === 'prompts' && f.scope === 'project' && f.root === proj), 2000);

        // DELETE=恢复内置默认(删档);缺档再删 404
        const del = await fetch(`${base}/prompts/compaction`, { method: 'DELETE', headers: AUTH, body: JSON.stringify({ scope: 'global' }) });
        assert.equal(del.status, 200);
        assert.deepEqual(await del.json(), { ok: true });
        assert.equal(fs.existsSync(path.join(home, '.sunshinex', 'prompts', 'compaction.md')), false, '删除=覆盖档不在,内置默认恢复');
        const delAgain = await fetch(`${base}/prompts/compaction`, { method: 'DELETE', headers: AUTH, body: JSON.stringify({ scope: 'global' }) });
        assert.equal(delAgain.status, 404);
        assert.ok(((await delAgain.json()) as { error: string }).error.length > 0);
      } finally {
        off();
      }
    });
  });

  test('㊽ 远程配置面(R1):ssh root prompts 四端点走镜像+写穿——GET 惰性拉镜像/PUT 写穿单次/DELETE 冷镜像不误判 404', async () => {
    await withSettingsDaemon(async ({ base }) => {
      const root = 'ssh://host_test/usr/local/game';
      const remoteFiles = new Map<string, string>([
        ['/usr/local/game/AGENTS.md', '# remote agents'],
        ['/usr/local/game/.sunshinex/prompts/compaction.md', '---\nmode: append\n---\n\nremote pref'],
      ]);
      const writeCalls: Array<{ p: string; v: string }> = [];
      const unlinks: string[] = [];
      const ch = {
        sftpStat: async (p: string) => remoteFiles.has(p) ? { isDirectory: false } : [...remoteFiles.keys()].some((k) => k.startsWith(p + '/')) ? { isDirectory: true } : null,
        sftpRead: async (p: string) => Buffer.from(remoteFiles.get(p) ?? '', 'utf8'),
        sftpReaddir: async (p: string) => [...new Set([...remoteFiles.keys()].filter((k) => k.startsWith(p + '/')).map((k) => k.slice((p + '/').length).split('/')[0]))],
        sftpWrite: async (p: string, b: Buffer) => { writeCalls.push({ p, v: b.toString('utf8') }); remoteFiles.set(p, b.toString('utf8')); },
        sftpUnlink: async (p: string) => { unlinks.push(p); remoteFiles.delete(p); },
      } as unknown as RemoteChannel;
      setRemoteChannelResolver(() => ch);
      setRemoteChannelEnsureResolver(() => Promise.resolve(ch));
      try {
        const q = `root=${encodeURIComponent(root)}`;
        // GET 清单:镜像缺席惰性拉一次(AGENTS.md+compaction 覆盖档入镜像)——清单呈远程覆盖档
        const list = await fetch(`${base}/prompts?${q}`, { headers: AUTH });
        assert.equal(list.status, 200);
        const comp = ((await list.json()) as PromptSlotRow[]).find((s) => s.id === 'compaction')!;
        assert.deepEqual(comp.overrides.map((o) => [o.scope, o.mode]), [['project', 'append']], '远程覆盖档经镜像入清单');
        const mirrorComp = path.join(mirrorDirFor(root), '.sunshinex', 'prompts', 'compaction.md');
        assert.equal(fs.readFileSync(mirrorComp, 'utf8').includes('remote pref'), true, '镜像文件落盘');
        // GET 单槽回显走镜像原文
        const get = await fetch(`${base}/prompts/compaction?scope=project&${q}`, { headers: AUTH });
        assert.equal(((await get.json()) as { content: string }).content.includes('remote pref'), true);
        // PUT:先写远端成功再落镜像——恰一次 sftpWrite（防 R2 写穿名册与 R1 分支双发）
        const put = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'project', root, mode: 'append', content: 'remote custom' }) });
        assert.equal(put.status, 200);
        assert.equal(writeCalls.length, 1, 'PUT 写穿远端恰一次');
        assert.equal(writeCalls[0]!.p, '/usr/local/game/.sunshinex/prompts/compaction.md');
        assert.equal(writeCalls[0]!.v, '---\nmode: append\n---\n\nremote custom\n', '写穿远端(按 mode 组装)');
        assert.equal(fs.readFileSync(mirrorComp, 'utf8').includes('remote custom'), true, '镜像同步新值');
        // 冷镜像 DELETE:本地镜像清空后仍须从远端拉回判在座（2026-12-17 修复：不再冷镜像误判 404）
        fs.rmSync(mirrorDirFor(root), { recursive: true, force: true });
        const del = await fetch(`${base}/prompts/compaction`, { method: 'DELETE', headers: AUTH, body: JSON.stringify({ scope: 'project', root }) });
        assert.equal(del.status, 200, '冷镜像 DELETE 先拉镜像再判档存在');
        assert.ok(unlinks.some((u) => u === '/usr/local/game/.sunshinex/prompts/compaction.md'), '远端 unlink');
        assert.equal(fs.existsSync(mirrorComp), false, '镜像删除');
      } finally {
        setRemoteChannelResolver(undefined);
        setRemoteChannelEnsureResolver(undefined);
      }
    });
  });

  test('远程配置镜像 staleness 上屏(D135⑥ 余⑥):建席拉取失败→一次性 notice 入转录+GET /config-mirror-state 三态;本地 root 400', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const root = 'ssh://host_test/usr/local/game-stale';
      const ch = {
        sftpStat: async () => { throw new Error('Permission denied'); },
        sftpRead: async () => { throw new Error('Permission denied'); },
        sftpReaddir: async () => { throw new Error('Permission denied'); },
        sftpWrite: async () => { throw new Error('Permission denied'); },
        sftpUnlink: async () => { throw new Error('Permission denied'); },
      } as unknown as RemoteChannel;
      setRemoteChannelResolver(() => ch);
      setRemoteChannelEnsureResolver(() => Promise.resolve(ch));
      try {
        // 建席预拉失败不拦建席(既有语义)——staleness 经记账单点浮出
        const create = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root }) });
        assert.equal(create.status, 200, '拉取失败不拦建席');
        const { sessionId } = (await create.json()) as { sessionId: string };
        // 端点:unavailable + 失败原因透传
        const st = await fetch(`${base}/config-mirror-state?root=${encodeURIComponent(root)}`, { headers: AUTH });
        assert.equal(st.status, 200);
        assert.deepEqual(await st.json(), { state: 'unavailable', error: 'Permission denied' }, 'unavailable 携失败原因');
        // 一次性 notice:新会话转录恰一行(en 规范串入链)+i18n 旁车在档
        const snap = await fetch(`${base}/session/${sessionId}/snapshot`, { headers: AUTH });
        const body = (await snap.json()) as { messages: Array<{ kind: string; md: string; i18n?: { key: string } }> };
        const rows = body.messages.filter((m) => m.kind === 'notice' && m.md.includes('Remote config mirror unavailable'));
        assert.equal(rows.length, 1, '检出 notice 恰一次');
        assert.equal(rows[0]!.i18n?.key, 'notice.remote.mirror.unavailable', 'i18n 旁车在档');
        // unpulled(本 daemon 从未拉过的远程 root);本地 root 400(无镜像概念)
        const unpulled = await fetch(`${base}/config-mirror-state?root=${encodeURIComponent('ssh://host_test/never-pulled-zz')}`, { headers: AUTH });
        assert.equal(unpulled.status, 200);
        assert.deepEqual(await unpulled.json(), { state: 'unpulled' }, '未拉过=unpulled');
        const local = await fetch(`${base}/config-mirror-state?root=${encodeURIComponent(tmp)}`, { headers: AUTH });
        assert.equal(local.status, 400, '本地 root 400');
      } finally {
        setRemoteChannelResolver(undefined);
        setRemoteChannelEnsureResolver(undefined);
      }
    });
  });

  test('㊼ 非法 id 404(GET/PUT/DELETE 三端点同判)', async () => {
    await withSettingsDaemon(async ({ base }) => {
      const g = await fetch(`${base}/prompts/nope?scope=global`, { headers: AUTH });
      assert.equal(g.status, 404);
      const p = await fetch(`${base}/prompts/nope`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'global', mode: 'append', content: 'x' }) });
      assert.equal(p.status, 404);
      const d = await fetch(`${base}/prompts/nope`, { method: 'DELETE', headers: AUTH, body: JSON.stringify({ scope: 'global' }) });
      assert.equal(d.status, 404);
    });
  });

  test('㊽ PUT/DELETE 校验 400:mode 非 append|replace/content 非串/scope 坏/project 缺 root/相对 root', async () => {
    await withSettingsDaemon(async ({ base }) => {
      const badMode = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'global', mode: 'bogus', content: 'x' }) });
      assert.equal(badMode.status, 400);
      const badContent = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'global', mode: 'append', content: 42 }) });
      assert.equal(badContent.status, 400);
      const badScope = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'nope', mode: 'append', content: 'x' }) });
      assert.equal(badScope.status, 400);
      const noRoot = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'project', mode: 'append', content: 'x' }) });
      assert.equal(noRoot.status, 400);
      const relRoot = await fetch(`${base}/prompts/compaction`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ scope: 'project', root: 'rel/path', mode: 'append', content: 'x' }) });
      assert.equal(relRoot.status, 400);
      const delNoRoot = await fetch(`${base}/prompts/compaction`, { method: 'DELETE', headers: AUTH, body: JSON.stringify({ scope: 'project' }) });
      assert.equal(delNoRoot.status, 400);
    });
  });
});

// ---------- 通道引擎挂进 GuiDaemon(Task 8,spec §2/§7):onFrame 进程内订阅 seam + 引擎生命周期 + e2e mock 通道 ----------

/** 通道 e2e 样板(照 withDaemon 隔离形态):数据目录钉 tmp + GuiDaemon 注入临时 bindings 档与 mock
 *  通道配置(enabled,root=tmp,allow all)——引擎随 daemon.start 调和起座;close 后临时档随 tmp 回收。
 *  channels 容器同钉 tmp(2026-12-08 通道域落档缝:channelChatDomainDir 按 channelsContainerDir 铸域,
 *  不钉=域落到真实 ~/.sunshinex/channels 污染用户数据) */
async function withChannelsDaemon(fn: (ctx: { daemon: GuiDaemon; base: string; tmp: string; bindingsFile: string }) => Promise<void>, configsOf?: (tmp: string) => unknown[]): Promise<void> {
  const tmp = tmpdir('sunshinex-serve-ch-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevChannels = process.env.SUNSHINEX_CHANNELS_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  process.env.SUNSHINEX_CHANNELS_DIR = path.join(tmp, 'channels');
  const bindingsFile = path.join(tmp, 'channels-bindings.json');
  try {
    const daemon = new GuiDaemon({
      model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
      channelsBindingsFile: bindingsFile,
      channelsConfigs: (configsOf !== undefined
        ? configsOf(tmp)
        : [{ id: 'm1', platform: 'mock', enabled: true, root: tmp, mode: 'read-only', allow: { kind: 'all' } }]) as never,
    });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const base = `http://127.0.0.1:${s.port}`;
    try {
      await fn({ daemon, base, tmp, bindingsFile });
    } finally {
      await s.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevChannels === undefined) delete process.env.SUNSHINEX_CHANNELS_DIR;
    else process.env.SUNSHINEX_CHANNELS_DIR = prevChannels;
    rmTmp(tmp);
  }
}

/** 读临时 bindings 档(GET /channels/bindings 端点属 Task 9+ handlers——此处直读档断言同一事实源:
 *  ChannelsBindingsStore persist 落盘即「绑定已建立」,路由端点交付后同源可查) */
function readBindings(file: string): Array<{ key: string; sessionId: string; journalId?: string }> {
  return (JSON.parse(fs.readFileSync(file, 'utf8')) as { bindings: Array<{ key: string; sessionId: string; journalId?: string }> }).bindings;
}

describe('通道引擎挂进 GuiDaemon(Task 8)', () => {
  test('① e2e:mock 通道入站 → 绑定建立 + ack 受理 + 会话注册表出现新会话', async () => {
    await withChannelsDaemon(async ({ daemon, base, tmp, bindingsFile }) => {
      const mock = daemon.channelsEngine.mockAdapter('m1');
      assert.ok(mock !== undefined, 'mock 适配器在座(start 调和已起)');
      mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n1', text: '你好' });
      // 绑定建立:bindings 档落盘 m1:c1 → 新 sessionId(路由绑定解析三态之「新建」)
      await waitFor(() => {
        try { return readBindings(bindingsFile).some((b) => b.key === 'm1:c1'); } catch { return false; }
      }, 3000);
      const binding = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!;
      assert.ok(binding.sessionId.length > 0, '绑定指向新建通道会话');
      // ack 受理文本回 IM(mock.sent;定向回复可带 @Alice 前缀,关键词断言不受影响)
      await waitFor(() => mock.sent.some((m) => m.text.includes('已受理')), 3000);
      // 会话注册表出现新会话(2026-12-08 通道域落档缝:journal 落聊天域 <channels容器>/im-m1-c1/data
      // ——严格三分容器,root=项目路径也不落 projects 域;侧栏通道组数据源 GET /channels/sessions
      // 容器扫描列行对位,kind 钉 'channel'。GET /sessions?root= 在测试环境被 SUNSHINEX_DATA_DIR
      // 覆盖短路(resolveDataDir 显式覆盖=权威),生产无覆盖两路同归)
      assert.ok(binding.journalId !== undefined, '通道会话出生即铸 journal(router seatAndTag)');
      const chatDomainData = path.join(tmp, 'channels', 'im-m1-c1', 'data');
      await waitFor(() => {
        try {
          const rows = fs.readdirSync(path.join(chatDomainData, 'sessions')).filter((f) => f === `${binding.journalId}.jsonl`);
          return rows.length > 0;
        } catch { return false; }
      }, 5000);
      const chRows = (await (await fetch(`${base}/channels/sessions`, { headers: AUTH })).json()) as Array<{ id: string; kind: string; channel: string }>;
      assert.ok(chRows.some((r) => r.id === binding.journalId && r.kind === 'channel' && r.channel === 'm1'), 'GET /channels/sessions 出现通道新会话(容器扫描,通道组数据源)');
    });
  });

  /** 2026-12-10 用户实测「怎么又生成了一个通道」根修回归：绑定 sessionId 失效时入站走⑨建壳→收编，
   *  壳的 birth-only 档必须随收编清干净——旧实现只删 jsonl 不 dispose 缓冲 journal，flush 后
   *  无 header 残档原地重建（旁车 meta 也残留），侧栏按域目录名分裂幻影通道组。用「关→再启」
   *  模拟重启后的失效句柄（内存绑定随进程重载,与真实重启同形） */
  test('①b 收编建壳零残档：重启后入站收编旧 journal,通道域不新增任何 journal 文件', { timeout: 60_000 }, async () => {
    const tmp = tmpdir('sunshinex-serve-ch-rev-');
    const prevData = process.env.SUNSHINEX_DATA_DIR;
    const prevChannels = process.env.SUNSHINEX_CHANNELS_DIR;
    process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
    process.env.SUNSHINEX_CHANNELS_DIR = path.join(tmp, 'channels');
    const bindingsFile = path.join(tmp, 'channels-bindings.json');
    const cfg = [{ id: 'm1', platform: 'mock', enabled: true, root: tmp, mode: 'read-only', allow: { kind: 'all' } }];
    const sessionsDirPath = path.join(tmp, 'channels', 'im-m1-c1', 'data', 'sessions');
    const listJsonl = (): string[] => (fs.existsSync(sessionsDirPath) ? fs.readdirSync(sessionsDirPath).filter((f) => f.endsWith('.jsonl')) : []);
    const runDaemon = async (fn: (d: GuiDaemon, base: string) => Promise<void>): Promise<void> => {
      const d = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}', '{"done":true,"reply":"ok2"}']), channelsBindingsFile: bindingsFile, channelsConfigs: cfg as never });
      const s = await d.start({ port: 0, token: 'test-token' });
      try { await fn(d, `http://127.0.0.1:${s.port}`); } finally { await s.close(); }
    };
    try {
      let jid = '';
      await runDaemon(async (d) => {
        const mock = d.channelsEngine.mockAdapter('m1')!;
        mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n1', text: '第一条' });
        await waitFor(() => {
          try { return readBindings(bindingsFile).some((b) => b.key === 'm1:c1'); } catch { return false; }
        }, 8000);
        jid = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!.journalId!;
        await waitFor(() => listJsonl().includes(`${jid}.jsonl`), 8000);
      });
      const before = listJsonl().sort();
      await runDaemon(async (d) => {
        const mock = d.channelsEngine.mockAdapter('m1')!;
        // 重启后旧 runtime id 不在座 → ⑨建壳→attach 收编旧 journal（绑定翻新）
        mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n2', text: '第二条' });
        await waitFor(() => {
          try { return readBindings(bindingsFile).find((b) => b.key === 'm1:c1')?.sessionId !== undefined; } catch { return false; }
        }, 8000);
        await new Promise((r) => setTimeout(r, 700)); // 越过 journal 40ms 缓冲窗，残档若有其形已现
      });
      assert.deepEqual(listJsonl().sort(), before, '收编后零新增 journal（缓冲 dispose 后清档,flush 不得重建）');
      const strayMeta = fs.existsSync(sessionsDirPath)
        ? fs.readdirSync(sessionsDirPath).filter((f) => f.endsWith('.meta.json') && !f.startsWith(jid))
        : [];
      assert.deepEqual(strayMeta, [], '旁车 meta 不残留（幻影通道组来源）');
    } finally {
      if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prevData;
      if (prevChannels === undefined) delete process.env.SUNSHINEX_CHANNELS_DIR; else process.env.SUNSHINEX_CHANNELS_DIR = prevChannels;
      rmTmp(tmp);
    }
  });

  /** 2026-12-10 用户实测「为什么还是多了一个会话/幻影通道组」根修回归：重启后 GUI 恢复链先把旧
   *  journal 收编进在座运行时（id ≠ 失效 binding.sessionId），入站走 ⑨ 时旧实现仍按 binding id
   *  查不到就铸 sunx 壳——壳出生即铸档（header+ctx-snap+meta 无 channel 键）被 attach 热命中丢弃，
   *  残档/旁车 meta 在通道域被列成幻影通道组。修复=⑨ 铸壳前按 journal 反查在座，命中直用零铸壳。
   *  本测试钉「零 createSession」而不只是「零残档」（后者被 dispose+purge 兜底掩盖，不辨真因） */
  test('①c 在座 journal 复用：GUI 先收编后入站,⑨ 零铸壳（createSession 零调用）,绑定翻新在座 id', { timeout: 60_000 }, async () => {
    const tmp = tmpdir('sunshinex-serve-ch-live-');
    const prevData = process.env.SUNSHINEX_DATA_DIR;
    const prevChannels = process.env.SUNSHINEX_CHANNELS_DIR;
    process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
    process.env.SUNSHINEX_CHANNELS_DIR = path.join(tmp, 'channels');
    const bindingsFile = path.join(tmp, 'channels-bindings.json');
    // sessionKind='sunx'（用户实况形态）：壳出生即铸档（header+ctx-snap+meta），白铸即留残档
    const cfg = [{ id: 'm1', platform: 'mock', enabled: true, root: tmp, mode: 'read-only', allow: { kind: 'all' }, sessionKind: 'sunx' }];
    const domainDir = path.join(tmp, 'channels', 'im-m1-c1');
    const chatDataDir = path.join(domainDir, 'data');
    const sessionsDirPath = path.join(chatDataDir, 'sessions');
    const listFiles = (): string[] => (fs.existsSync(sessionsDirPath) ? fs.readdirSync(sessionsDirPath).sort() : []);
    const runDaemon = async (fn: (d: GuiDaemon) => Promise<void>): Promise<void> => {
      const d = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']), channelsBindingsFile: bindingsFile, channelsConfigs: cfg as never });
      const s = await d.start({ port: 0, token: 'test-token' });
      try { await fn(d); } finally { await s.close(); }
    };
    try {
      let jid = '';
      await runDaemon(async (d) => {
        const mock = d.channelsEngine.mockAdapter('m1')!;
        mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n1', text: '第一条' });
        await waitFor(() => {
          try { return readBindings(bindingsFile).some((b) => b.key === 'm1:c1'); } catch { return false; }
        }, 8000);
        jid = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!.journalId!;
        await waitFor(() => listFiles().includes(`${jid}.jsonl`), 8000);
      });
      const before = listFiles();
      let liveId = '';
      await runDaemon(async (d) => {
        // GUI 恢复链在座收编（等价 attach-by-id：壳领养聊天域 dataDir → attach 旧 journal）
        const shell = d.createSession(domainDir, { dataDir: chatDataDir });
        assert.ok(shell.ok, 'GUI 收编壳创建成功');
        const att = d.attach(shell.value.sessionId, jid);
        assert.ok(att.ok, 'GUI 收编 attach 成功');
        liveId = att.value.sessionId;
        assert.notEqual(liveId, readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!.sessionId, '前置：在座 id ≠ 失效 binding id');
        // 入站：旧实现此时会铸 sunx 壳再 attach 热命中丢弃 → 残档;修复后在座直用
        const origCreate = d.createSession.bind(d);
        let creations = 0;
        d.createSession = ((root: string, o?: Parameters<GuiDaemon['createSession']>[1]) => {
          creations += 1;
          return origCreate(root, o);
        }) as GuiDaemon['createSession'];
        const mock = d.channelsEngine.mockAdapter('m1')!;
        mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n2', text: '第二条' });
        await waitFor(() => {
          try { return readBindings(bindingsFile).find((b) => b.key === 'm1:c1')?.sessionId === liveId; } catch { return false; }
        }, 8000);
        assert.equal(creations, 0, '⑨ 零铸壳（在座 journal 直用）');
        await new Promise((r) => setTimeout(r, 700)); // 越过 journal 40ms 缓冲窗，残档若有其形已现
      });
      assert.deepEqual(listFiles(), before, '通道域零新增 journal/meta（无白铸壳出生档）');
      assert.equal(readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!.sessionId, liveId, '绑定翻新在座 id');
    } finally {
      if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prevData;
      if (prevChannels === undefined) delete process.env.SUNSHINEX_CHANNELS_DIR; else process.env.SUNSHINEX_CHANNELS_DIR = prevChannels;
      rmTmp(tmp);
    }
  });

  test('④ sunx 通道 /new：旧座主链暂停+在飞任务真取消+任务记录并入新座（2026-11-25 三项根修）', async () => {
    await withChannelsDaemon(
      async ({ daemon, bindingsFile, base }) => {
        const mock = daemon.channelsEngine.mockAdapter('m1')!;
        mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n1', text: '跑个五分钟后台任务' });
        await waitFor(() => {
          try { return readBindings(bindingsFile).some((b) => b.key === 'm1:c1'); } catch { return false; }
        }, 5000);
        const b1 = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!;
        const oldRt = daemon.get(b1.sessionId)!;
        assert.ok(oldRt !== undefined, '首条消息建出通道会话');
        // 旧座挂一个在飞后台任务（模拟用户场景里的 5 分钟长任务）
        const task = oldRt.runtime.harness.tasks.submit({ kind: 'exec', label: 'bg-five-min' });
        assert.equal(oldRt.runtime.harness.tasks.get(task.id)?.status, 'running');
        // 任务板派发登记（boardDispatch）=任务板记录,不随记录复制（2026-11-25 用户裁定「只复制
        // 任务记录,不复制任务板和智能体团队」）
        const boardTask = oldRt.runtime.harness.tasks.submit({ kind: 'subagent', label: 'task-board-only', boardDispatch: true });
        oldRt.runtime.harness.tasks.finish(boardTask.id, 'done');
        // 主链暂停观察点（retire 与 /stop 同链中断旧座 run）
        let interrupts = 0;
        const origInterrupt = oldRt.interrupt.bind(oldRt);
        oldRt.interrupt = () => {
          interrupts += 1;
          return origInterrupt();
        };
        mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n2', text: '/new' });
        // /new 回执在 retire 之后发出——等回执即等让位完成
        await waitFor(() => mock.sent.some((m) => m.text.includes('已切换到新会话')), 8000);
        assert.equal(interrupts, 1, '旧座主链被 /new 暂停（非 sunx 同款隔离门）');
        assert.ok(daemon.get(b1.sessionId) !== undefined, '旧座不释放（GUI 开着的旧会话不 404，留档可回看）');
        // 在飞任务真取消：stop 闭环 + 终态 reason manual（用户主动取消）
        const stopped = oldRt.runtime.harness.tasks.get(task.id)!;
        assert.equal(stopped.status, 'stopped', '旧座在飞后台任务被真终止');
        assert.equal(stopped.stopReason, 'manual', '取消原因=用户主动取消');
        // 新座读得到任务记录（/new 复制记录：任务状态面可见，非空）
        const b2 = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!;
        assert.notEqual(b2.sessionId, b1.sessionId, '绑定已切到新座');
        const newRt = daemon.get(b2.sessionId)!;
        const r = await newRt.runtime.harness.tools.execute('task_status', { taskIds: null }, newRt.runtime.harness.safety);
        assert.ok(r.ok, `task_status 执行成功：${r.ok ? '' : r.error.message}`);
        if (r.ok) {
          assert.match(r.value.stdout, /task records \(terminal/);
          assert.match(r.value.stdout, new RegExp(`${task.id} \\(exec, stopped, manual\\) bg-five-min`), '复制记录带取消原因');
          assert.ok(!r.value.stdout.includes('task-board-only'), '任务板派发登记（boardDispatch）不随记录复制');
        }
        // 「复制任务记录,不复制后台任务板」（2026-11-25 用户裁定）：GUI 后台任务页签查询面
        // GET /session/:id/tasks 不列继承记录（面板只列本会话自己的任务）,记录只在 task_status 面可见
        const panel = await (await fetch(`${base}/session/${b2.sessionId}/tasks`, { headers: AUTH })).json() as Array<{ id: string }>;
        assert.equal(panel.length, 0, '后台任务面板不列 /new 继承的旧记录');
      },
      (tmp) => [{ id: 'm1', platform: 'mock', enabled: true, root: tmp, mode: 'full-access', allow: { kind: 'all' }, sessionKind: 'sunx' }],
    );
  });

  test('④b 定时派发通道会话:离座复活迁绑定——出站投影落 IM,绑定 sessionId 迁到活座(2026-11-28 用户裁定「定时任务派发的会话任务不要被过滤,要正常显示到通道中」根修)', async () => {
    await withChannelsDaemon(async ({ daemon, base, tmp, bindingsFile }) => {
      const mock = daemon.channelsEngine.mockAdapter('m1')!;
      // ① 真实入站走一遍:绑定+journal+聊天域目录出生(定时复活路径的原料)
      mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n1', text: '你好' });
      await waitFor(() => {
        try { return readBindings(bindingsFile).some((b) => b.key === 'm1:c1'); } catch { return false; }
      }, 5000);
      const b1 = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!;
      await waitFor(() => daemon.get(b1.sessionId)?.status() === 'idle', 8000);
      const beforeStreamed = mock.streamed.length;
      // ② 构造离座态:①真释放原座（journal 只认一个活座——不释放则复活 attach 拒收,生产形态
      // 是注册表空/旧座已释放）②绑定 sessionId 指到不存在的运行时——旧实现此处起定时轮全部
      // 帧按 binding.sessionId 反查投递目标落空,飞书零输出
      const daemonPriv = daemon as unknown as {
        releaseSession(id: string): void;
        channelsBindings: { get(key: string): typeof b1; upsert(b: typeof b1): void };
      };
      daemonPriv.releaseSession(b1.sessionId);
      await waitFor(() => daemon.get(b1.sessionId) === undefined, 8000);
      const store = daemonPriv.channelsBindings;
      const GONE = 'sun-gone-00000000-000000';
      store.upsert({ ...b1, sessionId: GONE });
      // ③ 定时任务落点=该通道聊天,立即触发
      const draft = {
        name: '定时派发', prompt: '报数', root: tmp, effort: 'medium', mode: 'full-access',
        startAt: Date.now() - 1000, recurrence: { unit: 'minute', every: 1 },
        target: 'channel', targetChannelId: 'm1', targetChatId: 'c1', targetPlatform: 'mock',
      };
      const created = await fetch(`${base}/schedules`, { method: 'POST', headers: AUTH, body: JSON.stringify(draft) });
      assert.equal(created.status, 200);
      const jobId = ((await created.json()) as { id: string }).id;
      const runRes = await fetch(`${base}/schedules/${jobId}/run`, { method: 'POST', headers: AUTH });
      assert.equal(runRes.status, 200);
      // ④ 答案正常投影进 IM（不被过滤）——离座复活迁绑定后,投影器按新座反查命中
      await waitFor(() => mock.streamed.length > beforeStreamed, 8000);
      await waitFor(() => mock.streamed[mock.streamed.length - 1]?.done === true, 8000);
      // ⑤ 绑定迁到活座 + 定时轮成功收尾
      const b2 = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!;
      assert.notEqual(b2.sessionId, GONE, '绑定已迁出死座');
      assert.ok(daemon.get(b2.sessionId) !== undefined, '绑定指向在座活会话');
      let status = '';
      for (let i = 0; i < 60; i += 1) {
        const runsView = await (await fetch(`${base}/schedules/${jobId}/runs`, { headers: AUTH })).json() as { runs: Array<{ status: string }> };
        status = runsView.runs[0]?.status ?? '';
        if (status === 'succeeded') break;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(status, 'succeeded', '定时轮成功收尾');
    });
  });

  test('② 运行中第二条消息走 steer 路径:排队 ack「已加入排队」+ 队列帧可观测', async () => {
    await withChannelsDaemon(async ({ daemon }) => {
      const mock = daemon.channelsEngine.mockAdapter('m1')!;
      // 队列帧探针:onFrame seam(Task 8)——steer 入队即广播 queue 事件帧(session emitQueueFrame
      // → daemon broadcastFrame),是运行中穿插路径的直接证据;ack 二态回执(计划 §4 第 6 条,
      // Task 8 e2e 回修):首条受理「已受理,处理中」、次条 running 排队「已加入排队…」——
      // IM 用户凭回执即分辨立即处理还是排队
      const frames: DaemonFrame[] = [];
      daemon.onFrame((f) => frames.push(f));
      // 同拍双发:首条 dispatch 微任务里 createSession+submit(同步占 run 锁),次条 dispatch 见
      // status=running → steer(router ⑧⑨⑫ 分派面)——脚本桩单步轮不会在双发间隙收口
      mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n1', text: '第一条' });
      mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n2', text: '第二条' });
      await waitFor(() => mock.sent.some((m) => m.text.includes('已受理')), 3000); // 首条受理态回执
      await waitFor(() => mock.sent.some((m) => m.text.includes('已加入排队')), 3000); // 次条排队态回执(二态区分)
      assert.ok(frames.some((f) => f.kind === 'event' && f.e.type === 'queue'), 'steer 入队 → queue 事件帧(运行中穿插路径)');
    });
  });

  test('③ onFrame 订阅:HTTP 提交 → cb 收 kind=event 帧;退订后不再收帧', async () => {
    await withChannelsDaemon(async ({ daemon, base, tmp }) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: tmp }) });
      assert.equal(r.status, 200, 'session/new 应 200');
      const { sessionId } = (await r.json()) as { sessionId: string };
      const rt = daemon.get(sessionId);
      assert.ok(rt !== undefined, '会话入注册表');
      const frames: DaemonFrame[] = [];
      const off = daemon.onFrame((f) => frames.push(f));
      const submit = (): Promise<globalThis.Response> =>
        fetch(`${base}/session/${sessionId}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: 'onframe 探针' }) });
      const r1 = await submit();
      assert.equal(r1.status, 202, '首轮受理 202');
      await waitFor(() => frames.some((f) => f.kind === 'event' && f.sessionId === sessionId && f.e.type === 'done'), 5000);
      await waitFor(() => rt.status() === 'idle', 5000); // 首轮收口再退订,防轮间隙帧计数漂移
      off();
      const count = frames.length;
      const r2 = await submit();
      assert.equal(r2.status, 202, '次轮受理 202');
      await waitFor(() => rt.status() === 'idle', 5000); // 次轮收口(帧若误投必已发生)
      await new Promise((resolve) => setTimeout(resolve, 50)); // 收口后再给一拍:误投即在此窗内现形
      assert.equal(frames.length, count, '退订后不再收帧');
    });
  });
});

// ---------- 通道 HTTP 面(Task 9,spec §2/§8.3):/settings/channels 结构化键写面(全局豁免)+ /channels 运维面 ----------

/** 读临时 bindings 档原形(rootOverride 断言需要全字段,readBindings 助手的收窄形不够用) */
function readBindingsRaw(file: string): Array<Record<string, unknown>> {
  return (JSON.parse(fs.readFileSync(file, 'utf8')) as { bindings: Array<Record<string, unknown>> }).bindings;
}

describe('通道 HTTP 面(Task 9)', () => {
  test('① PUT /settings/channels 合法表 → GET roundtrip → GET /channels 出现该通道 enabled', async () => {
    await withSettingsDaemon(async ({ base, tmp }) => {
      const cfg = { id: 'm1', platform: 'mock', enabled: true, root: tmp, mode: 'read-only', allow: { kind: 'all' } };
      const put = await fetch(`${base}/settings/channels`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ channels: [cfg] }) });
      assert.equal(put.status, 200, 'PUT 合法表应 200');
      assert.deepEqual((await put.json()) as { ok: boolean; warnings: string[] }, { ok: true, warnings: [] });
      // GET roundtrip:全局档复读(parseChannelsKey 归一后与入场值相等——mock 免密通道零裁剪)
      const got = await fetch(`${base}/settings/channels`, { headers: AUTH });
      assert.equal(got.status, 200);
      const body = (await got.json()) as { channels: Array<Record<string, unknown>>; warnings: string[] };
      assert.deepEqual(body.warnings, []);
      assert.deepEqual(body.channels, [cfg], 'GET roundtrip 与入场值相等');
      // 热生效:GET /channels 出现该通道且 enabled(mock 免密,健康快照 connected)
      const health = (await (await fetch(`${base}/channels`, { headers: AUTH })).json()) as { channels: Array<{ id: string; platform: string; enabled: boolean; connected: boolean }> };
      const row = health.channels.find((r) => r.id === 'm1');
      assert.ok(row !== undefined, 'GET /channels 出现 m1');
      assert.equal(row.platform, 'mock');
      assert.equal(row.enabled, true, 'PUT 后 enabled');
      assert.equal(row.connected, true, 'mock 适配器健康');
    });
  });

  test('② PUT 带 root → 400(全局豁免:channels 无项目级语义);③ PUT 非法条目 → 400 + warnings 回显;注释档 409 引流 raw', async () => {
    await withSettingsDaemon(async ({ base, tmp, home }) => {
      const cfg = { id: 'm1', platform: 'mock', enabled: true, root: tmp, mode: 'read-only', allow: { kind: 'all' } };
      // ② 带 root 参数一律 400(null 同判——全局豁免钉死单档)
      const withRoot = await fetch(`${base}/settings/channels`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ channels: [cfg], root: tmp }) });
      assert.equal(withRoot.status, 400, '带 root 应 400');
      const withRootNull = await fetch(`${base}/settings/channels`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ channels: [cfg], root: null }) });
      assert.equal(withRootNull.status, 400, 'root:null 同判 400');
      // ③ 非法条目(缺 id)→ 400 + warnings 回显(设置页写面从严)
      const bad = await fetch(`${base}/settings/channels`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ channels: [{ platform: 'mock', root: tmp, mode: 'read-only', allow: { kind: 'all' } }] }) });
      assert.equal(bad.status, 400);
      const badBody = (await bad.json()) as { error: string; warnings: string[] };
      assert.ok(Array.isArray(badBody.warnings) && badBody.warnings.length > 0, 'warnings 回显非空');
      assert.ok(badBody.warnings[0]!.includes('channels[0]'), 'warning 带条目定位');
      // 档未动(零部分写)
      const after = (await (await fetch(`${base}/settings/channels`, { headers: AUTH })).json()) as { channels: unknown[] };
      assert.deepEqual(after.channels, [], '400 后全局档零部分写');
      // 注释档 → 409 引流 raw(plugins PUT 同款守卫)
      fs.writeFileSync(path.join(home, '.sunshinex', 'settings.json'), '{\n  // 手注\n  "version": 1\n}\n', 'utf8');
      const commented = await fetch(`${base}/settings/channels`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ channels: [cfg] }) });
      assert.equal(commented.status, 409, '注释档 409');
      assert.equal(((await commented.json()) as { hint?: string }).hint, 'use raw editor');
    });
  });

  test('④ POST /channels/m1/test(mock 通道)→ ok:true(免密 dry-run)', async () => {
    await withChannelsDaemon(async ({ base }) => {
      const r = await fetch(`${base}/channels/m1/test`, { method: 'POST', headers: AUTH });
      assert.equal(r.status, 200, '诊断面失败也是 200,此处应成功');
      const body = (await r.json()) as { ok: boolean; botId?: string };
      assert.equal(body.ok, true, 'mock 通道 dry-run 应 ok');
    });
  });

  test('⑤ 绑定面:GET 列表;PUT rootOverride 设置/清除;DELETE 解除(GET bindings 少一条)+回收非 active 绑定会话(active 不释放);重复 DELETE 404', async () => {
    await withChannelsDaemon(async ({ daemon, base, tmp, bindingsFile }) => {
      // mock 入站建立绑定(Task 8 e2e 同路径——绑定无独立创建端点,入站即绑定)
      const mock = daemon.channelsEngine.mockAdapter('m1');
      assert.ok(mock !== undefined);
      mock.emit({ channel: 'm1', chatId: 'c1', chatKind: 'direct', userId: 'u1', userDisplay: 'Alice', msgId: 'n1', text: '绑定' });
      await waitFor(() => {
        try { return readBindings(bindingsFile).some((b) => b.key === 'm1:c1'); } catch { return false; }
      }, 3000);
      const bound = readBindings(bindingsFile).find((b) => b.key === 'm1:c1')!;
      const boundSession = bound.sessionId as string;
      // GET /channels/bindings 端点与档同源
      const list1 = (await (await fetch(`${base}/channels/bindings`, { headers: AUTH })).json()) as { bindings: Array<{ key: string }> };
      assert.ok(list1.bindings.some((b) => b.key === 'm1:c1'), 'GET bindings 出现 m1:c1');
      // PUT rootOverride 设置(聊天信息条「绑定工作区切换」写面)
      const put1 = await fetch(`${base}/channels/bindings/m1:c1`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ rootOverride: tmp }) });
      assert.equal(put1.status, 200);
      assert.equal(readBindingsRaw(bindingsFile).find((b) => b['key'] === 'm1:c1')?.['rootOverride'], tmp, 'rootOverride 落档');
      assert.equal(readBindingsRaw(bindingsFile).find((b) => b['key'] === 'm1:c1')?.['journalId'], bound.journalId, '其余字段保留');
      // PUT rootOverride null 清除
      const put2 = await fetch(`${base}/channels/bindings/m1:c1`, { method: 'PUT', headers: AUTH, body: JSON.stringify({ rootOverride: null }) });
      assert.equal(put2.status, 200);
      assert.equal('rootOverride' in readBindingsRaw(bindingsFile).find((b) => b['key'] === 'm1:c1')!, false, 'null 清除后键不在场');
      // 通道会话出生即 active(createSession setActive):再造一会话抢 active,让绑定会话非 active
      const rNew = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: tmp }) });
      assert.equal(rNew.status, 200);
      const { sessionId: other } = (await rNew.json()) as { sessionId: string };
      assert.equal(daemon.activeId(), other, '新会话抢 active');
      // DELETE 解除:档少一条 + 非 active 绑定会话被回收(journal 留盘)+ active 不受扰
      const del = await fetch(`${base}/channels/bindings/m1:c1`, { method: 'DELETE', headers: AUTH });
      assert.equal(del.status, 200);
      assert.deepEqual((await del.json()) as { ok: boolean }, { ok: true });
      const list2 = (await (await fetch(`${base}/channels/bindings`, { headers: AUTH })).json()) as { bindings: unknown[] };
      assert.equal(list2.bindings.length, 0, 'GET bindings 少一条(归零)');
      await waitFor(() => daemon.get(boundSession) === undefined, 3000);
      assert.ok(daemon.get(other) !== undefined, 'active 会话不受扰');
      // journal 留盘(解除绑定不删档):通道会话档在聊天域(2026-12-08 域落档缝)
      const journalFile = path.join(tmp, 'channels', 'im-m1-c1', 'data', 'sessions', `${bound.journalId as string}.jsonl`);
      assert.ok(fs.existsSync(journalFile), 'journal 留盘(解除绑定不删档)');
      // 重复 DELETE → 404(非幂等,写面从严)
      const del2 = await fetch(`${base}/channels/bindings/m1:c1`, { method: 'DELETE', headers: AUTH });
      assert.equal(del2.status, 404);
    });
  });

  test('⑥ GET /channels/sessions 空容器 → {sessions:[]};⑦ 捏域档出行(root=域目录/kind=channel)', async () => {
    await withSettingsDaemon(async ({ base, home }) => {
      // 空容器:HOME 钉 fakeHome,channels 容器缺席=合法空态(裸 SessionRow[] 应答,sunx 面同款)
      const empty = await fetch(`${base}/channels/sessions`, { headers: AUTH });
      assert.equal(empty.status, 200);
      assert.deepEqual(await empty.json(), []);
      // 捏域档(channelsContainerDir 单点=HOME/.sunshinex/channels):出行 root=域目录、kind=channel
      const container = path.join(home, '.sunshinex', 'channels');
      const domain = path.join(container, 'im-m1-c1');
      const sessions = path.join(domain, 'data', 'sessions');
      fs.mkdirSync(sessions, { recursive: true });
      fs.writeFileSync(path.join(sessions, 'j-ch1.jsonl'), '{"t":"header","createdAt":"2026-01-01T00:00:00.000Z"}\n', 'utf8');
      fs.writeFileSync(path.join(sessions, 'j-ch1.meta.json'), JSON.stringify({ channel: 'm1', title: 'IM 聊天' }), 'utf8');
      const r = await fetch(`${base}/channels/sessions`, { headers: AUTH });
      assert.equal(r.status, 200);
      const rows = (await r.json()) as Array<Record<string, unknown>>; // 裸 SessionRow[] 应答
      assert.equal(rows.length, 1, '恰一域一行');
      const row = rows[0]!;
      assert.equal(row['id'], 'j-ch1');
      assert.equal(row['root'], domain, '行 root=域目录(GUI attach 直寻址)');
      assert.equal(row['kind'], 'channel');
      assert.equal(row['channel'], 'm1', '通道 id 透出(Task 13 分组键)');
      assert.equal(row['title'], 'IM 聊天');
    });
  });
});

test('D125 /commands 载荷携带参数合法性分类(argless/freeText,GUI 门控单点源)', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async ({ base }) => {
    const r = await fetch(`${base}/commands`, { headers: AUTH });
    assert.equal(r.status, 200);
    const body = (await r.json()) as { supported: string[]; argless?: string[]; freeText?: string[] };
    assert.ok(Array.isArray(body.supported) && body.supported.includes('/status'), 'supported 清单在座');
    assert.ok(Array.isArray(body.argless) && body.argless.includes('/status'), 'argless 含无参命令 /status');
    assert.ok(!body.argless.includes('/plan'), 'argless 不含自由文本 /plan');
    assert.ok(Array.isArray(body.freeText) && body.freeText.includes('/plan') && body.freeText.includes('/compact'), 'freeText 含 /plan /compact');
    assert.ok(body.supported.includes('/init') && body.supported.includes('/goal') && body.supported.includes('/scheduler') && body.supported.includes('/agent-team') && body.supported.includes('/swarm'), '提示词注入命令五分支在 supported（GUI 命令面板展示判定）');
    assert.ok(body.freeText.includes('/init') && body.freeText.includes('/goal') && body.freeText.includes('/scheduler') && body.freeText.includes('/agent-team') && body.freeText.includes('/swarm'), '提示词注入命令五分支 freeText（尾参可含 / 词）');
  });
});

test('/goal 命令通道：自动验收修正环（loop 引擎）判据裁决回执上屏，非纯提示词', async () => {
  await withDaemon(
    new ScriptedAdapter([
      { content: '第一版完成', toolCalls: [] },
      { content: '', toolCalls: [{ id: 'call_0', name: 'submit_verdict', args: { passed: true, verdict: 'met', evidence: '构建通过' } }] },
    ]),
    async ({ daemon, base, newSession }) => {
      const sid = await newSession();
      const r = await fetch(`${base}/session/${sid}/command`, {
        method: 'POST',
        headers: AUTH,
        body: JSON.stringify({ line: '/goal 修复构建（验收标准：t1=构建通过）' }),
      });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: true }, '命令受理 200');
      await waitFor(() => daemon.get(sid)!.status() === 'idle', 10_000);

      const snap = (await (await fetch(`${base}/session/${sid}/snapshot`, { headers: AUTH })).json()) as {
        messages: Array<{ kind: string; md: string }>;
      };
      const md = snap.messages.map((m) => m.md).join('\n');
      assert.ok(md.includes('Goal completed. All checks passed.'), '用户向终态回执上屏（loop 引擎自动验收）');
      assert.ok(!md.includes('✻ /goal done:'), '旧技术回执退役（tokens/轮次不上正文）');
      assert.ok(!md.includes('submit_verdict'), '结构裁决不出现在用户转录正文');
      const snap2 = snap as unknown as { goals?: Array<{ status: string; iterations: Array<{ status: string; criteria?: Array<{ desc: string; passed: boolean }> }> }> };
      assert.ok(snap2.goals !== undefined && snap2.goals.length === 1, '快照带目标记录');
      const lastGoal = snap2.goals![0]!;
      assert.equal(lastGoal.status, 'done');
      assert.ok(lastGoal.iterations.length >= 1 && lastGoal.iterations[0]!.status === 'passed', '目标迭代验收通过');
      assert.ok((lastGoal.iterations[0]!.criteria ?? []).some((c) => c.desc.includes('构建通过') && c.passed), '判据明细落目标记录');
    },
  );
});

// ---------- journal 开座域锚（D73 批出叶先锚）：/sessions/attach-by-id 四路黑盒钉——
//   形判 400/三容器+SUNSHINEX_DATA_DIR 走空 404/工作区冷档建壳开座 200/在座热命中 200（零建壳）。
//   /sunx/attach 双路黑盒锚由 sunx-domain.test ②（重开链 200+未知 400）与 daemon.groups.test 在档，
//   本块不重复钉。两席夹具=席一出生真档（createSession 落 journal header+workspace.json 注册，
//   手工空档假形 400 实证弃用）→收座+席二重启冷容器四路（sunx-domain ② 重启重开同象）。
//   env 隔离=sunx-domain 同款（HOME/USERPROFILE 钉 outer→userConfigDir 推导树全隔离）且
//   SUNSHINEX_DATA_DIR 显式 unset——withDaemon 的 DATA_DIR 直指形态下 resolveDataDir 恒落
//   <DATA_DIR> 直下（data-dir.ts ②′分支前置），projects 容器分支不可达且跨席互不可见，故自旋。

test('journal 开座域：/sessions/attach-by-id 形判 400/走空 404/冷档建壳开座 200/在座热命中 200', async () => {
  const outer = tmpdir('sunshinex-attach-');
  const wsRoot = path.join(outer, 'ws-root');
  fs.mkdirSync(wsRoot, { recursive: true });
  const savedEnv = new Map<string, string | undefined>();
  const envKeys = ['HOME', 'USERPROFILE', 'SUNSHINEX_DATA_DIR', 'SUNSHINEX_PROJECTS_DIR', 'SUNSHINEX_AUTO_MEMORY', 'SUNSHINEX_LEARNED_SKILLS'] as const;
  for (const k of envKeys) savedEnv.set(k, process.env[k]);
  const home = path.join(outer, 'home');
  fs.mkdirSync(home, { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  for (const k of ['SUNSHINEX_DATA_DIR', 'SUNSHINEX_PROJECTS_DIR', 'SUNSHINEX_AUTO_MEMORY', 'SUNSHINEX_LEARNED_SKILLS'] as const) delete process.env[k];
  const projectsDir = path.join(home, '.sunshinex', 'projects');
  const spin = async (fn: (base: string) => Promise<void>): Promise<void> => {
    const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    try {
      await fn(`http://127.0.0.1:${s.port}`);
    } finally {
      await s.close();
    }
  };
  try {
    // 席一：出生真档→收座留盘（root=outer 内长存目录——席二冷开 createSession 须真存在；
    // 出生零事件 session 的 journal jsonl 延迟创建〔探针实证：workspace.json 即落而 jsonl 无〕
    // ——发一条真实提交触发首写，档形=真产链事件档）
    await spin(async (base) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: wsRoot }) });
      assert.equal(r.status, 200, 'session/new 应 200');
      const { sessionId } = (await r.json()) as { sessionId: string };
      const sub = await fetch(`${base}/session/${sessionId}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: 'attach-by-id 锚夹具首写' }) });
      assert.equal(sub.status, 202, 'submit 应 202');
      await waitFor(() => scanProjectsJournals(projectsDir) !== undefined, 8000);
    });
    const bornJid = scanProjectsJournals(projectsDir)!;
    assert.ok(bornJid, '席一出生 journal 落 projects 容器');

    // 席二（daemon 重启冷容器）
    await spin(async (base) => {
      // ① 形判：非串/非法字符 → 400 恒定文案（validSessionId 门）
      const bad1 = await fetch(`${base}/sessions/attach-by-id`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: 123 }) });
      assert.equal(bad1.status, 400);
      assert.equal((await bad1.json()).error, 'journalId must be a valid session id');
      const bad2 = await fetch(`${base}/sessions/attach-by-id`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: 'bad id!' }) });
      assert.equal(bad2.status, 400);

      // ② 走空：三容器（sunx/projects/channels）+ SUNSHINEX_DATA_DIR 兜底全缺席 → 404
      const miss = await fetch(`${base}/sessions/attach-by-id`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: '20990101T000000Z-none' }) });
      assert.equal(miss.status, 404);
      assert.equal((await miss.json()).error, 'unknown session');

      // ③ 冷档建壳开座：席一出生档重启后寻址命中 projects 容器 → 建壳+attach 200，
      //    root=workspace.json 反解（resolveDataDir 常规路径=projectsRoot/<slug>/data，env-fallback 分支不触）
      const cold = await fetch(`${base}/sessions/attach-by-id`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: bornJid }) });
      assert.equal(cold.status, 200);
      const coldBody = (await cold.json()) as { ok: boolean; sessionId: string; root: string };
      assert.equal(coldBody.ok, true);
      assert.equal(coldBody.root, wsRoot, '冷档开座 root=workspace.json 反解');
      assert.notEqual(coldBody.sessionId, bornJid, '运行时 id ≠ journalId');

      // ④ 在座热命中：同一 journalId 再打 → 直返席二在座 id（零建壳；attachedJournalId
      //   出生态为 undefined、attach 序才挂载——热命中须先经冷开座造出挂载态，夹具一支双路）
      const hot = await fetch(`${base}/sessions/attach-by-id`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: bornJid }) });
      assert.equal(hot.status, 200);
      const hotBody = (await hot.json()) as { ok: boolean; sessionId: string; root: string };
      assert.equal(hotBody.ok, true);
      assert.equal(hotBody.sessionId, coldBody.sessionId, '热命中直返在座 id（不建壳）');
      assert.equal(hotBody.root, wsRoot, '热命中回执带 root');
    });
  } finally {
    for (const [k, v] of savedEnv) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmTmp(outer);
  }
});

/** projects 容器首个出生 journal 扫描（席一→席二交接 bornJid；单会话夹具=单文件确定性） */
function scanProjectsJournals(projectsDir: string): string | undefined {
  let entries: string[];
  try {
    entries = fs.readdirSync(projectsDir);
  } catch {
    return undefined;
  }
  for (const slug of entries) {
    const sd = path.join(projectsDir, slug, 'data', 'sessions');
    if (!fs.existsSync(sd)) continue;
    const jsonls = fs.readdirSync(sd).filter((f) => f.endsWith('.jsonl'));
    if (jsonls.length > 0) return jsonls[0]!.replace(/\.jsonl$/, '');
  }
  return undefined;
}
