import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import { SessionJournal, listSessions, sessionsDir, parseJournalFile, type JournalEvent, type SessionMeta } from '../session/journal';
import { resolveDataDir, projectsRoot } from '../config/data-dir';

/** T2 工作区注册表 + attach 恢复 + dirpicker：/workspaces 扫描（workspace.json 反解 root）、
 *  /sessions?root= 列档、/dirpicker 目录选择、/session/:id/attach 播种链与转录并续写 journal；
 *  T2 扩：createSession 出生 journal（惰性建档→首 run 链持久）、chain 派生转录播种（msg 缺席兜底，
 *  Ruling 5 零重复）、POST /session/:id/delete 受控删除（2026-10-21 门禁:running 409/未归档 409/
 *  归档态 purgeSession 真清）；
 *  ⑩ 2026-12-06 项目显示名别名面（纯显示层）：POST /workspaces/rename {slug,name}——name 键
 *  读-改-写落 workspace.json（既有字段保护/幂等/空串清除/超长·控制符 400 中文/缺档 404），
 *  GET /workspaces 透 name，config-changed('workspaces') 全局帧广播，两条注册链
 *  （/workspace/create 早退 + /session/new createSessionIn 同 root 早退）重入不冲掉 name */

/** 挂起适配器（同 session.test.ts 惯例）：模型调用永挂直至 signal 中止——delete「running 409」面的
 *  运行中锁中正模拟 */
class HangingAdapter implements ModelAdapter {
  readonly provider = 'hanging';
  async chat(req: { signal?: AbortSignal }): Promise<never> {
    return new Promise((_, reject) => {
      const signal = req.signal;
      if (signal?.aborted) return reject(new Error('Task interrupted'));
      signal?.addEventListener('abort', () => reject(new Error('Task interrupted')), { once: true });
    });
  }
}

/** 轮询等待（同 daemon.test.ts 惯例）：20ms 片轮询直至 pred 为真，超时抛错 */
async function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

interface Ctx {
  daemon: GuiDaemon;
  base: string;
  tmp: string;
  /** POST /session/new：root 必填，回 sessionId（s<n>） */
  newSession: (root: string) => Promise<string>;
}

/** 环境隔离样板（T2 工作区形态）：钉 SUNSHINEX_PROJECTS_DIR 到本用例 tmp——resolveDataDir 走
 *  <projectsRoot>/<slug>/data 按工作区分档（SUNSHINEX_DATA_DIR 显式覆盖会让全部 root 共用一个
 *  dataDir，工作区语义不成立，故一并摘除）；focused 直跑不经 scripts/run-tests.js 预载，须自隔离 */
async function withDaemon(model: ModelAdapter, fn: (ctx: Ctx) => Promise<void>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ws-'));
  const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_PROJECTS_DIR = path.join(tmp, 'projects');
  delete process.env.SUNSHINEX_DATA_DIR;
  try {
    const daemon = new GuiDaemon({ model });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const base = `http://127.0.0.1:${s.port}`;
    const newSession = async (root: string): Promise<string> => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root }) });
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
    if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
    else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
    if (prevData !== undefined) process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** 手工 journal 造档（SessionJournal 既有导出）：header 建档 + 给定事件逐条落盘，回档 id 与文件路径 */
function makeJournal(root: string, events: JournalEvent[], version = 3): { id: string; file: string } {
  const dataDir = resolveDataDir(root);
  const j = new SessionJournal(dataDir);
  j.start(version);
  const id = j.currentId!;
  for (const e of events) j.log(e);
  return { id, file: path.join(sessionsDir(dataDir), id + '.jsonl') };
}

interface WorkspaceRow {
  root?: string;
  slug: string;
  mtime: number;
  sessionCount: number;
  /** Task 7 透出字段(本地对照组锚用):kind=local/hostId/hostName */
  kind?: 'local' | 'remote';
  hostId?: string;
  hostName?: string;
  /** 2026-12-06 项目显示名别名透出(⑩ 锚用) */
  name?: string;
  /** 2026-12-18 默认锚行只读标记(①b 锚用) */
  isDefault?: boolean;
  /** 2026-12-24 折叠项目组运行蓝点标记(①c 锚用) */
  running?: boolean;
}

test('① GET /workspaces：createSession 落 workspace.json（root 反解）；历史工作区无档 slug-only；sessionCount=sessions jsonl 数；无 token 401', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const rootA = path.join(tmp, 'root-a');
    const rootB = path.join(tmp, 'root-b');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });
    await ctx.newSession(rootA);
    await ctx.newSession(rootB);
    // root-a 造一份 journal（SessionJournal 既有导出）→ sessionCount=1 手工档
    // （2026-10-31 幽灵会话根因修:出生档改首条事件建档,占座壳零档）
    makeJournal(rootA, [{ t: 'user', text: '问一句' }]);

    // 历史工作区（TUI 时代产物）：slug 目录 + data + sessions 档，无 workspace.json → slug-only 行
    const legacySlug = 'legacy-project-deadbeef';
    const legacySess = path.join(projectsRoot(), legacySlug, 'data', 'sessions');
    fs.mkdirSync(legacySess, { recursive: true });
    fs.writeFileSync(path.join(legacySess, 'old.jsonl'), JSON.stringify({ t: 'header', v: 1, id: 'old', createdAt: new Date().toISOString() }) + '\n', 'utf8');

    // 鉴权面：无 token 401
    const noTok = await fetch(`${base}/workspaces`);
    assert.equal(noTok.status, 401, '/workspaces 恒鉴权');

    const r = await fetch(`${base}/workspaces`, { headers: AUTH });
    assert.equal(r.status, 200);
    const rows = (await r.json()) as WorkspaceRow[];

    const aRow = rows.find((x) => x.root === path.resolve(rootA));
    assert.ok(aRow, 'root-a 行的 root 经 workspace.json 反解正确');
    assert.ok(aRow.slug.length > 0, 'slug 非空');
    assert.equal(aRow.sessionCount, 1, 'root-a sessions jsonl 计数（手工档;占座壳零档）');
    assert.ok(typeof aRow.mtime === 'number' && aRow.mtime > 0, 'mtime=dataDir mtime');
    // Task 7 本地对照组零变化锚:本地行 kind='local'、无 hostId/hostName(行为面只增透出字段)
    assert.equal(aRow.kind, 'local', '本地行 kind=local(root 谓词推导)');
    assert.equal(aRow.hostId, undefined, '本地行无 hostId');
    assert.equal(aRow.hostName, undefined, '本地行无 hostName');

    const bRow = rows.find((x) => x.root === path.resolve(rootB));
    assert.ok(bRow, 'root-b 行同样反解（注册表恒全量——下拉可选中刚建 0 会话工作区）');
    assert.equal(bRow.sessionCount, 0, '新工作区 0 会话(2026-10-31 幽灵会话根因修:占座壳零档,下拉仍可选中刚建 0 会话工作区)');

    const legacy = rows.find((x) => x.slug === legacySlug);
    assert.ok(legacy, '历史工作区行在场（slug 目录 + data 存在即列）');
    assert.equal(legacy.root, undefined, '无 workspace.json → root undefined（前端不可 attach）');
    assert.equal(legacy.sessionCount, 1, '历史档计数照常');
    assert.equal(legacy.kind, undefined, '无档历史行 kind 缺省(不可 attach,不参与形态分组)');
    assert.equal(aRow.isDefault, false, '普通行 isDefault=false（显式布尔，无缺省语义）');
  });
});

test('①b GET /workspaces isDefault 只读标记（2026-12-18 统一收敛）：默认锚行 true（root 末段精确锚点名）；普通行 false；历史 slug-only 锚行不降级', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const anchorRoot = path.join(tmp, 'sunshinex-default');
    const normalRoot = path.join(tmp, 'root-normal');
    fs.mkdirSync(anchorRoot, { recursive: true });
    fs.mkdirSync(normalRoot, { recursive: true });
    await ctx.newSession(anchorRoot);
    await ctx.newSession(normalRoot);
    // 历史默认锚 slug-only 行（无 workspace.json → root 回落 defaultScratchRootPath）
    const legacyAnchorSlug = 'legacy-sunshinex-default-1234abcd';
    const legacySess = path.join(projectsRoot(), legacyAnchorSlug, 'data', 'sessions');
    fs.mkdirSync(legacySess, { recursive: true });
    fs.writeFileSync(path.join(legacySess, 'old.jsonl'), JSON.stringify({ t: 'header', v: 1, id: 'old', createdAt: new Date().toISOString() }) + '\n', 'utf8');

    const rows = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
    assert.equal(rows.find((x) => x.root === path.resolve(anchorRoot))?.isDefault, true, '默认锚行 isDefault=true');
    assert.equal(rows.find((x) => x.root === path.resolve(normalRoot))?.isDefault, false, '普通行 isDefault=false');
    const legacyAnchor = rows.find((x) => x.slug === legacyAnchorSlug);
    assert.ok(legacyAnchor, '历史 slug-only 行在场');
    assert.equal(legacyAnchor.root, undefined, '历史 slug-only 锚行不降级出 root');
    assert.equal(legacyAnchor.isDefault, false, '历史 slug-only 锚行不判默认');
  });
});

test('①c GET /workspaces running 标记（2026-12-24 用户裁定折叠项目组运行蓝点）：运行会话所在项目 running=true，空闲项目无标记', { timeout: 30_000 }, async () => {
  await withDaemon(new HangingAdapter(), async (ctx) => {
    const { base, tmp, daemon } = ctx;
    const runRoot = path.join(tmp, 'root-run');
    const idleRoot = path.join(tmp, 'root-idle');
    fs.mkdirSync(runRoot, { recursive: true });
    fs.mkdirSync(idleRoot, { recursive: true });
    const sid = await ctx.newSession(runRoot);
    await ctx.newSession(idleRoot);
    const sub = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '长任务' }) });
    assert.equal(sub.status, 202, 'submit 受理');
    await waitFor(() => daemon.get(sid)!.status() === 'running', 3000);
    const rows = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
    assert.equal(rows.find((r) => r.root === path.resolve(runRoot))?.running, true, '运行会话所在项目 running=true');
    assert.equal(rows.find((r) => r.root === path.resolve(idleRoot))?.running, undefined, '空闲项目无 running 标记');
  });
});

test('② GET /dirpicker：缺省家目录；自定义路径只列目录且排序；文件/不存在 400；parent 链', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    // 缺省 = 家目录
    const home = (await (await fetch(`${base}/dirpicker`, { headers: AUTH })).json()) as { path: string; parent: string; dirs: string[] };
    assert.equal(home.path, path.resolve(os.homedir()), '缺省 path=家目录');
    assert.equal(home.parent, path.resolve(os.homedir(), '..'), '家目录的 parent');
    for (const d of home.dirs) {
      assert.ok(fs.statSync(path.join(home.path, d)).isDirectory(), `dirs 只含目录：${d}`);
    }
    // 自定义：两子目录 + 一文件 → 只目录、排序
    const p = path.join(tmp, 'dp');
    fs.mkdirSync(path.join(p, 'beta'), { recursive: true });
    fs.mkdirSync(path.join(p, 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(p, 'file.txt'), 'x', 'utf8');
    const r = await fetch(`${base}/dirpicker?path=${encodeURIComponent(p)}`, { headers: AUTH });
    assert.equal(r.status, 200);
    const body = (await r.json()) as { path: string; parent: string; dirs: string[] };
    assert.equal(body.path, path.resolve(p));
    assert.deepEqual(body.dirs, ['alpha', 'beta'], '只目录 + 排序（文件不进 dirs）');
    assert.equal(body.parent, path.resolve(p, '..'), 'parent=上一级');
    // 非目录 / 不存在 → 400
    const notDir = await fetch(`${base}/dirpicker?path=${encodeURIComponent(path.join(p, 'file.txt'))}`, { headers: AUTH });
    assert.equal(notDir.status, 400, '文件路径 → 400');
    const missing = await fetch(`${base}/dirpicker?path=${encodeURIComponent(path.join(tmp, 'no-such'))}`, { headers: AUTH });
    assert.equal(missing.status, 400, '不存在路径 → 400');
  });
});

test('③ GET /sessions?root=：列 journal（id/updatedAt/firstUser 摘要）；无 root 400', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const root = path.join(tmp, 'root-c');
    fs.mkdirSync(root, { recursive: true });
    const { id } = makeJournal(root, [{ t: 'user', text: '第一条输入' }]);

    const noRoot = await fetch(`${base}/sessions`, { headers: AUTH });
    assert.equal(noRoot.status, 400, '缺 root → 400');

    const r = await fetch(`${base}/sessions?root=${encodeURIComponent(root)}`, { headers: AUTH });
    assert.equal(r.status, 200);
    const list = (await r.json()) as SessionMeta[];
    const hit = list.find((m) => m.id === id);
    assert.ok(hit, '列表含手工档 id');
    assert.equal(hit.firstUser, '第一条输入', 'firstUser=首条用户输入摘要');
    assert.ok(typeof hit.updatedAt === 'number' && hit.updatedAt > 0, 'updatedAt 在场');
    assert.deepEqual(listSessions(resolveDataDir(root)).map((m) => m.id), list.map((m) => m.id), '与 listSessions 同源同序');
  });
});

// ④b 2026-12-10 用户实测「重启后通道会话被定向到本地」：远程真根（ssh://）本地 fs.existsSync
// 恒假——旧 attach 归位条件把远程根判成已删而留在壳根（GUI 恢复链 lastRoot=通道域目录），会话
// 跑在本地容器 workspace 与悬浮卡/执行面错位。远程形态免存在性检查直接归位。
test('④b attach 归位远程 meta.root：ssh:// 真根本地不可探测也归位（通道重启回本地根修）', { timeout: 30_000 }, async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const root = path.join(tmp, 'root-att-remote');
    fs.mkdirSync(root, { recursive: true });
    const { id: jid } = makeJournal(root, [
      { t: 'user', text: 'remote-root' },
      { t: 'seg', kind: 'user', md: 'remote-root', ts: 1, seq: 1 },
    ]);
    const remote = 'ssh://host_att/usr/local/games';
    fs.writeFileSync(path.join(sessionsDir(resolveDataDir(root)), `${jid}.meta.json`), JSON.stringify({ root: remote }), 'utf8');
    const sid = await ctx.newSession(root);
    const att = await fetch(`${base}/session/${sid}/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
    const body = (await att.json()) as { root?: string; error?: string };
    assert.equal(att.status, 200, `attach 应 200：${String(body.error)}`);
    assert.equal(body.root, remote, '远程真根免本地存在性检查直接归位');
  });
});

test('④ POST /session/:id/attach：seg 面重放入核 + 链 restoreSession；submit 续落 chain+seg 行（不落 msg）；teardown seal snapshots；未知 journalId 400 / 双挂 409', { timeout: 30_000 }, async () => {
  await withDaemon(
    new ScriptedAdapter(['{"phase":"act","tool":"write","input":{"path":"a.txt","content":"new"}}', '{"done":true,"reply":"第二轮完成"}']),
    async (ctx) => {
      const { base, tmp, daemon } = ctx;
      const root = path.join(tmp, 'root-att');
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, 'a.txt'), 'old', 'utf8');
      // 手工 v3 journal：header + user + seg 面（user 裸文,写面单形态）+ chain + msg 两行（v1 残留形态——装载忽略）。
      // 行序按真实写面（seglog 钉口径）：本轮流 seg 先于本轮 chain 行（chain 行落点=入链水位,其后 seg 行
      // 即崩溃窗口——71f51d0 崩溃档回灌按此判定）。旧序（chain 在 seg 前）为「轮已转录未入链」的崩溃形,
      // 会触发回灌（task/reply 重复入链,run 续号 3 起）；正常档窗口恒空,run 自 step=2 续排
      const { id: jid, file } = makeJournal(
        root,
        [
          { t: 'user', text: '先前的任务' },
          { t: 'seg', kind: 'user', md: '先前的任务', ts: 10, seq: 1 },
          { t: 'seg', kind: 'assistant', md: '先前的答复', ts: 20, seq: 2 },
          { t: 'chain', steps: [{ step: 1, action: 'task', observation: '先前的任务' }] },
          { t: 'msg', item: { role: 'user', text: '先前的任务', ts: 1, seq: 1 } },
          { t: 'msg', item: { role: 'assistant', text: '先前的答复', ts: 2, seq: 2 } },
          { t: 'steer', items: [{ seq: 0, text: '旧队列条目', front: false }] },
          { t: 'steer', items: [{ seq: 0, text: '装载条一', front: false }, { seq: 1, text: '装载条二', front: true }] },
        ],
        3,
      );
      const linesBefore = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.length > 0).length;

      const sid = await ctx.newSession(root);
      // journalId 未知 → 400
      const nf = await fetch(`${base}/session/${sid}/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: 'no-such' }) });
      assert.equal(nf.status, 400, '未知 journalId → 400');
      // journalId 缺省/非法 → 400
      const bad = await fetch(`${base}/session/${sid}/attach`, { method: 'POST', headers: AUTH, body: '{}' });
      assert.equal(bad.status, 400, '缺 journalId → 400');

      const att = await fetch(`${base}/session/${sid}/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
      assert.equal(att.status, 200);
      assert.deepEqual(await att.json(), { ok: true, sessionId: sid, root }); // root 随行(2026-11-11 attach 归位真根)
      assert.equal(daemon.activeId(), sid, 'attach 置激活');

      // 双挂 → 409
      const again = await fetch(`${base}/session/${sid}/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
      assert.equal(again.status, 409, '同会话二次 attach → 409');

      // 转录装载：snapshot 的 messages = seg 面重放（user 裸文直读 + assistant 原文；msg 行不入转录面）
      const snap = (await (await fetch(`${base}/session/${sid}/snapshot`, { headers: AUTH })).json()) as { messages: Array<{ kind: string; md: string }> };
      const mds = snap.messages.map((m) => m.md);
      assert.ok(mds.includes('先前的任务'), 'user 装载条（seg 行,裸文直读）');
      assert.ok(mds.includes('先前的答复'), 'assistant 装载条（seg 行）');
      // 链播种：主链含既有 task 行
      const chainObs = daemon.get(sid)!.runtime.harness.context.chainView().map((s) => s.observation);
      assert.ok(chainObs.includes('先前的任务'), '主链播种（restoreSession 直注入）');

      // 等待队列装载(P5 spec §12):末条 steer 行整列回种,snapshot.queued 回显
      const snapQ = (await (await fetch(`${base}/session/${sid}/snapshot`, { headers: AUTH })).json()) as { queued: Array<{ seq: number; text: string }> };
      assert.deepEqual(snapQ.queued, [
        { seq: 0, text: '装载条一' },
        { seq: 1, text: '装载条二' },
      ], '队列装载(末条 steer 行为准,旧行覆盖)');

      // submit 一轮 → journal 续落 chain 行（文件尾新增）
      const r = await fetch(`${base}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '再跑一轮' }) });
      assert.equal(r.status, 202);
      await waitFor(() => daemon.get(sid)!.status() === 'idle', 20_000);
      const linesAfter = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.length > 0).length;
      assert.ok(linesAfter > linesBefore, `journal 文件尾新增行（${linesBefore} → ${linesAfter}）`);
      const events = parseJournalFile(file).events;
      const newSteps = events.flatMap((e): Array<{ step: number; action?: string; observation: string }> => (e.t === 'chain' ? e.steps.filter((s) => s.observation !== '先前的任务') : []));
      assert.ok(newSteps.length > 0, '新 run 的链行续落同 journal');
      assert.equal(newSteps[0].step, 2, '步号续排（restoreSession 按链内最大步号续号，播种行 step=1）');
      assert.ok(newSteps.some((s) => s.observation.includes('write')), 'write 调用行在档');
      assert.ok(newSteps.some((s) => s.action === 'reply' && s.observation === '第二轮完成'), 'reply 行在档');
      assert.equal(events.filter((e) => e.t === 'msg').length, 2, 'daemon 侧只落 chain+seg——msg 行不续写');
      // v3 段面续落：本轮 seg 行在档（user 裸文回显 + run-open + 终答闭合段）
      const segs = events.flatMap((e) => (e.t === 'seg' ? [e] : []));
      assert.ok(segs.some((s) => s.kind === 'user' && s.md === '再跑一轮'), 'user 段行续落');
      assert.ok(segs.some((s) => s.kind === 'assistant' && s.md === '第二轮完成'), '终答闭合段行续落');
      assert.ok(events.some((e) => e.t === 'run-open'), 'run-open 行在档');

      // teardown → journal seal（write 影子快照清单以 snapshots 事件尾追；现场形态=drain 非空才落）
      await daemon.get(sid)!.teardown();
      const sealed = parseJournalFile(file).events;
      const snapEv = sealed.find((e): e is Extract<JournalEvent, { t: 'snapshots' }> => e.t === 'snapshots');
      assert.ok(snapEv, 'teardown seal 落 snapshots 事件');
      assert.equal(snapEv.files.length, 1);
      assert.equal(snapEv.files[0].path, 'a.txt');
    },
  );
});

test('⑤ createSession 出生 journal（T2+spec §2 出生写）：出生即铸档（header+ctx-snap）→ submit 续落同档（chain 行、零 msg）；/sessions?root= 列出；第二会话不同 id；attach 重开 → 转录 seg 面重放（user 裸文 + assistant reply）', { timeout: 30_000 }, async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"首轮完成"}']), async (ctx) => {
    const { base, tmp, daemon } = ctx;
    const root = path.join(tmp, 'root-birth');
    fs.mkdirSync(root, { recursive: true });

    const s1 = await ctx.newSession(root);
    // 出生档改首条事件建档(2026-10-31 幽灵会话根因修):占座壳零事件零文件,首条 submit 链行
    // 触发 header→ctx-snap→chain(快照冻结起点不变)
    assert.equal(daemon.get(s1)!.attachedJournalId, undefined, '占座壳零档(零事件零文件)');
    assert.equal(listSessions(resolveDataDir(root)).length, 0, 'sessions 目录零档(占座壳不产可见档)');

    const r = await fetch(`${base}/session/${s1}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '跑一轮' }) });
    assert.equal(r.status, 202);
    await waitFor(() => daemon.get(s1)!.status() === 'idle', 20_000);

    const jid = daemon.get(s1)!.attachedJournalId;
    assert.ok(jid, '首 run 后出生 journal 已建档');
    const file = path.join(sessionsDir(resolveDataDir(root)), `${jid}.jsonl`);
    assert.ok(fs.existsSync(file), 'sessions/ 出现新档 jsonl');
    const events = parseJournalFile(file).events;
    assert.equal(events[0]?.t, 'header', '档首 header');
    assert.equal((events[0] as { v?: number }).v, 3, 'daemon 出生档 header v=3（段级词汇,P11-T2 零兼容）');
    const chainSteps = events.flatMap((e) => (e.t === 'chain' ? e.steps : []));
    assert.ok(chainSteps.some((s) => s.action === 'task' && s.observation === '跑一轮'), 'task 行在档（observation=goal）');
    assert.ok(chainSteps.some((s) => s.action === 'reply' && s.observation === '首轮完成'), 'reply 行在档');
    assert.equal(events.filter((e) => e.t === 'msg').length, 0, 'daemon 档零 msg 行');

    // Home 侧列档面：/sessions?root= 含新档
    const list = (await (await fetch(`${base}/sessions?root=${encodeURIComponent(root)}`, { headers: AUTH })).json()) as SessionMeta[];
    assert.ok(list.some((m) => m.id === jid), '/sessions?root= 列出新档');

    // 第二会话（同 root 再开）不同 id
    const s2 = await ctx.newSession(root);
    assert.notEqual(s2, s1, '第二会话 id 不同');

    // attach 重开：s2 挂 s1 的档——s1 idle 在座即收编复用(返回 s1、丢弃空壳 s2):重开不铸新运行时,
    // 同档身份稳定(GUI 座位/常驻页签不随重开累积);转录与在座运行时同源
    const att = await fetch(`${base}/session/${s2}/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
    assert.equal(att.status, 200, 'attach 重开 200（s2 占座壳零档=零幻影）');
    const adopted = ((await att.json()) as { sessionId: string }).sessionId;
    assert.equal(adopted, s1, 'idle 在座同档收编:返回原会话 id');
    assert.equal(daemon.get(s2), undefined, '空壳已丢弃');
    const snap = (await (await fetch(`${base}/session/${adopted}/snapshot`, { headers: AUTH })).json()) as { messages: Array<{ kind: string; md: string }> };
    const mds = snap.messages.map((m) => m.md);
    assert.ok(mds.includes('跑一轮'), 'seg 重放 user 条（裸文直读）');
    assert.ok(mds.includes('首轮完成'), 'seg 重放 assistant 条（终答闭合段）');
    assert.ok(snap.messages.some((m) => m.kind === 'run'), 'run 条在档（run-open 行重放;runmeta 对位）');
  });
});

test('⑥ attach v3 装载面分离：msg 行不入转录（v1 遗留形态忽略）；转录只认 seg 面', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const root = path.join(tmp, 'root-dedup');
    fs.mkdirSync(root, { recursive: true });
    // v3 档：msg 行（TUI 遗留形态）+ chain 行 + seg 面——装载只认 seg 面,msg/chain 不产转录条
    const { id: jid } = makeJournal(
      root,
      [
        { t: 'chain', steps: [
          { step: 1, action: 'task', observation: '旧任务' },
          { step: 2, action: 'reply', observation: '链内答复（不应派生）' },
        ] },
        { t: 'msg', item: { role: 'user', text: '旧任务', ts: 1, seq: 1 } },
        { t: 'msg', item: { role: 'assistant', text: '旧答复', ts: 2, seq: 2 } },
        { t: 'seg', kind: 'user', md: 'seg 任务', ts: 10, seq: 1 },
      ],
      3,
    );
    const sid = await ctx.newSession(root);
    const att = await fetch(`${base}/session/${sid}/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
    assert.equal(att.status, 200);
    const snap = (await (await fetch(`${base}/session/${sid}/snapshot`, { headers: AUTH })).json()) as { messages: Array<{ kind: string; md: string }> };
    assert.equal(snap.messages.length, 1, '转录恰 seg 面条数（msg 行零派生、chain 行零派生）');
    assert.equal(snap.messages[0].md, 'seg 任务', 'seg 面条目在场(裸文直读)');
    assert.ok(!snap.messages.some((m) => m.md === '旧答复'), 'msg 行不入转录');
    assert.ok(!snap.messages.some((m) => m.md === '链内答复（不应派生）'), 'chain 行不入转录');
  });
});

test('⑦ POST /session/:id/delete：未跑(出生档未归档) 409；running 409；未归档 409；归档态删 → 200 + 注册表移出 + active 清 + 再访 404 + journal 真清；未知 :id 404', { timeout: 30_000 }, async () => {
  await withDaemon(new HangingAdapter(), async (ctx) => {
    const { base, tmp, daemon } = ctx;
    const root = path.join(tmp, 'root-del');
    fs.mkdirSync(root, { recursive: true });

    // 未知 :id → 404（注册表未命中 → journalId 分支磁盘扫描仍未命中）
    const unknown = await fetch(`${base}/session/s999/delete`, { method: 'POST', headers: AUTH });
    assert.equal(unknown.status, 404, '未知 :id → 404');

    // 未跑会话（2026-10-31 幽灵会话根因修:占座壳零档）delete → 404 unknown journal
    // （出生写退役回惰性建档,门禁口径回归「无档无可删」）
    const s1 = await ctx.newSession(root);
    assert.equal(daemon.activeId(), s1, '新建即激活');
    const noJournal = await fetch(`${base}/session/${s1}/delete`, { method: 'POST', headers: AUTH });
    assert.equal(noJournal.status, 404, '未跑会话 delete → 404（占座壳零档,无可删面）');

    // running 会话删除 → 409（先收 run 再删，与归档同门禁）
    const s2 = await ctx.newSession(root);
    assert.equal(daemon.activeId(), s2);
    const r = await fetch(`${base}/session/${s2}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '长任务' }) });
    assert.equal(r.status, 202);
    await waitFor(() => daemon.get(s2)!.status() === 'running', 3000);
    const busy = await fetch(`${base}/session/${s2}/delete`, { method: 'POST', headers: AUTH });
    assert.equal(busy.status, 409, '运行中删除 → 409');
    // 收 run：interrupt → idle（出生 journal 已随首条 chain append 建档）
    const it = await fetch(`${base}/session/${s2}/interrupt`, { method: 'POST', headers: AUTH });
    assert.equal(it.status, 200);
    await waitFor(() => daemon.get(s2)!.status() === 'idle', 5000);
    const jid = daemon.get(s2)!.attachedJournalId;
    assert.ok(jid, '出生 journal 已建档（可断言真清）');

    // 归档门禁（2026-10-21）：未归档拒删——「下架但留档」职责已由归档态接管，删除即真清
    const denied = await fetch(`${base}/session/${s2}/delete`, { method: 'POST', headers: AUTH });
    assert.equal(denied.status, 409, '未归档 delete → 409');

    // 归档 → delete → 200：注册表移出 + active 清 + 再访 404 + 会话档真清（purgeSession）
    const arch = await fetch(`${base}/session/${s2}/archive`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(arch.status, 200);
    const d2 = await fetch(`${base}/session/${s2}/delete`, { method: 'POST', headers: AUTH });
    assert.equal(d2.status, 200);
    assert.deepEqual(await d2.json(), { ok: true });
    assert.equal(daemon.get(s2), undefined, 's2 移出注册表');
    assert.equal(daemon.activeId(), undefined, 'active 同步清');
    const jfile = path.join(sessionsDir(resolveDataDir(root)), `${jid}.jsonl`);
    assert.ok(!fs.existsSync(jfile), '归档态 delete → journal 真清（purgeSession 清全家）');
    const list = (await (await fetch(`${base}/sessions?root=${encodeURIComponent(root)}`, { headers: AUTH })).json()) as SessionMeta[];
    assert.ok(!list.some((m) => m.id === jid), '真清后 /sessions 不再列出该档');
  });
});

test('⑧ /session/new mode 白名单：白名单外值 400 {error:"invalid mode"}；acceptEdits/full-access/缺省 200', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp } = ctx;
    const root = path.join(tmp, 'root-mode');
    fs.mkdirSync(root, { recursive: true });
    // 白名单外（undefined|full-access|acceptEdits 之外，含退役旧值）→ 400 恒定文案
    for (const mode of ['xxxx', 'auto', '', 42, null, 'manual', 'dontAsk']) {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root, mode }) });
      assert.equal(r.status, 400, `mode=${JSON.stringify(mode)} 白名单外应 400`);
      assert.deepEqual(await r.json(), { error: 'invalid mode' }, `mode=${JSON.stringify(mode)} 恒定文案`);
    }
    // 白名单内三形态照常 200（acceptEdits 透传 / full-access 显式 / 缺省）
    for (const mode of ['acceptEdits', 'full-access', undefined]) {
      const r = await fetch(`${base}/session/new`, {
        method: 'POST',
        headers: AUTH,
        body: JSON.stringify({ root, ...(mode !== undefined ? { mode } : {}) }),
      });
      assert.equal(r.status, 200, `mode=${String(mode)} 白名单内应 200`);
    }
  });
});

test('⑧b /session/new worktree 隔离(2026-11-10 用户裁定「新会话可选 git worktree 隔离」):git 根建树成功(root=树路径,worktree 信息回带);非 git 根 400;归档删除连带清树', { timeout: 30_000 }, async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp, daemon } = ctx;
    const root = path.join(tmp, 'root-wt');
    fs.mkdirSync(root, { recursive: true });
    const g = (...a: string[]): void => {
      execFileSync('git', ['-C', root, ...a], { stdio: 'ignore', windowsHide: true });
    };
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 'test@example.invalid');
    g('config', 'user.name', 'TEST_user');
    g('config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(root, 'a.txt'), 'x\n');
    g('add', '.');
    g('commit', '-q', '-m', 'init');

    // 非 git 目录建树 400
    const plain = path.join(tmp, 'root-plain');
    fs.mkdirSync(plain, { recursive: true });
    const bad = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: plain, worktree: true }) });
    assert.equal(bad.status, 400, '非 git 根 worktree 建会应 400');

    // git 根:200 + worktree 信息 + 会话 root=树路径(树在主仓 dataDir/worktrees/ 下)
    const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root, worktree: true }) });
    assert.equal(r.status, 200);
    const body = (await r.json()) as { sessionId: string; worktree?: { name: string; path: string; branch: string } };
    assert.ok(body.worktree, '回带 worktree 信息');
    assert.ok(body.worktree!.branch.startsWith('worktree-'), '隔离分支前缀');
    const rt = daemon.get(body.sessionId)!;
    assert.ok(rt !== undefined, '会话已建');
    assert.equal(rt.root, body.worktree!.path, '会话 root=树路径');
    assert.ok(fs.existsSync(body.worktree!.path), '树目录已建');
    assert.ok(fs.existsSync(path.join(body.worktree!.path, 'a.txt')), '已提交内容进树');

    // 出生写退役回惰性建档(占座壳零档):先跑一轮使 journal 建档,delete 门禁才有可删面
    const sub = await fetch(`${base}/session/${body.sessionId}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: 'hi' }) });
    assert.equal(sub.status, 202);
    await waitFor(() => rt.status() === 'idle', 8000);
    // 列表行根现取(2026-11-13 用户实测「侧栏 hover 首显主工作区路径/分支,首轮结束才变树路径」
    // 根修):journal 建档首轮收束后 /sessions 行即带树路径(run 收尾旁车之外的活 runtime 现取);
    // 不再等 run 收尾写旁车。收束后 runtime 仍在座(idle),按 journalId 反查得真根
    const listed = (await (await fetch(`${base}/sessions?root=${encodeURIComponent(root)}`, { headers: AUTH })).json()) as Array<{ id: string; root?: string }>;
    assert.equal(listed.find((x) => x.id === rt.attachedJournalId)?.root, body.worktree!.path, '/sessions 行根=树路径(活 runtime 现取)');
    // 归档删除→树连带清除(removeWorktreeForSession)
    const jid = rt.attachedJournalId;
    assert.ok(jid, '首轮后 journal 已建档');
    const arch = await fetch(`${base}/session/${body.sessionId}/archive`, { method: 'POST', headers: AUTH, body: '{}' });
    assert.equal(arch.status, 200);
    const del = await fetch(`${base}/session/${body.sessionId}/delete`, { method: 'POST', headers: AUTH });
    assert.equal(del.status, 200);
    assert.equal(fs.existsSync(body.worktree!.path), false, '删档连带清树');
    assert.equal(fs.existsSync(path.join(sessionsDir(resolveDataDir(body.worktree!.path)), `${jid}.jsonl`)), false, '树内会话档真清');
  });
});

test('⑨ POST /workspace/hide：slug 入隐藏档→/workspaces 不出列（盘上数据不动）；指向它的 lastRoot 指针连 lastJournalId 一并清；重新 create 原地加回；坏 slug 400', async () => {
  // HOME 钉定（隐藏档落 userConfigDir/gui/workspace-hidden.json——隔离真实用户配置，同 gui-state 测试针法）
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ws-hidden-'));
  const prevHome = process.env.HOME;
  process.env.HOME = tmpHome;
  try {
    await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async ({ base, newSession, tmp }) => {
      const root = path.join(tmp, 'root');
      fs.mkdirSync(root, { recursive: true });
      await newSession(root); // 注册工作区
      const H = { authorization: 'Bearer test-token' } as Record<string, string>;
      const slug = ((await (await fetch(`${base}/workspaces`, { headers: H })).json()) as Array<{ slug: string }>)[0]!.slug;

      // hide → 行仍出列但带 hidden:true(2026-12-08 语义收紧:「移除项目不影响下拉框」——服务端
      // 不滤除,侧栏渲染层滤除);盘上数据/目录不动
      const hide = await fetch(`${base}/workspace/hide`, { method: 'POST', headers: { ...AUTH }, body: JSON.stringify({ slug }) });
      assert.equal(hide.status, 200);
      const rows = (await (await fetch(`${base}/workspaces`, { headers: H })).json()) as Array<{ slug: string; hidden?: boolean }>;
      const hiddenRow = rows.find((r) => r.slug === slug);
      assert.ok(hiddenRow !== undefined, '隐藏行仍出列(下拉不受影响)');
      assert.equal(hiddenRow.hidden, true, '隐藏行带 hidden:true 标记(侧栏渲染层滤除)');
      assert.ok(fs.existsSync(path.join(projectsRoot(), slug, 'data', 'workspace.json')), '移除仅摘列表——数据/目录不动');

      // 指针清理：lastRoot 指向该工作区时 hide 即连 lastJournalId 摘除（刷新复活病根）
      const putPointer = await fetch(`${base}/app/gui-state`, { method: 'PUT', headers: { ...AUTH }, body: JSON.stringify({ state: { lastRoot: root, lastJournalId: 'j1' } }) });
      assert.equal(putPointer.status, 200, '指针档写入成功(拒写则后续恒真)');
      await fetch(`${base}/workspace/hide`, { method: 'POST', headers: { ...AUTH }, body: JSON.stringify({ slug }) });
      const state = ((await (await fetch(`${base}/app/gui-state`, { headers: H })).json()) as { state?: { lastRoot?: string; lastJournalId?: string } }).state;
      assert.equal(state?.lastRoot, undefined, '指向被移除工作区的指针已清');
      assert.equal(state?.lastJournalId, undefined, 'lastJournalId 一并摘除(恢复现场按死指针重建病根的另一半)');

      // 重新 create → 原地加回（出列恢复）
      await fetch(`${base}/workspace/create`, { method: 'POST', headers: { ...AUTH }, body: JSON.stringify({ path: root }) });
      const rows2 = (await (await fetch(`${base}/workspaces`, { headers: H })).json()) as Array<{ slug: string }>;
      assert.equal(rows2.some((r) => r.slug === slug), true, '重新 create 即原地加回');

      // 形收紧：分隔符 slug 400
      const bad = await fetch(`${base}/workspace/hide`, { method: 'POST', headers: { ...AUTH }, body: JSON.stringify({ slug: 'a/b' }) });
      assert.equal(bad.status, 400, '分隔符 slug 拒');
      // 越根加固：'..' 无分隔符可过形校验,但可拼出根外路径——显式拒
      const dotdot = await fetch(`${base}/workspace/hide`, { method: 'POST', headers: { ...AUTH }, body: JSON.stringify({ slug: '..' }) });
      assert.equal(dotdot.status, 400, '越根 slug 拒');
    });
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('⑩ POST /workspaces/rename（2026-12-06 项目显示名别名面，纯显示层）：成功写档保既有字段/幂等/空串清除/超长·控制符·非字符串 400 拒/坏 slug 400/缺档 404；GET /workspaces 出 name；config-changed workspaces 全局帧广播；两条注册链（create 早退 + session/new）重入不冲掉 name', async () => {
  await withDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const { base, tmp, daemon, newSession } = ctx;
    const root = path.join(tmp, 'root-rename');
    fs.mkdirSync(root, { recursive: true });
    const reg = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ path: root }) });
    assert.equal(reg.status, 200, '注册工作区 200');
    const { slug } = (await reg.json()) as { slug: string };
    const wsFile = path.join(projectsRoot(), slug, 'data', 'workspace.json');
    // 预置既有字段（未来扩展键）：读-改-写「保护既有字段（非整档重建只剩 root+name）」的对照面
    fs.writeFileSync(wsFile, JSON.stringify({ root: path.resolve(root), futureKey: 'keep-me' }, null, 2), 'utf8');

    // 广播探针（进程内帧订阅 seam，channels Task 8 测试针法——config-changed 直发帧进程内同拍可收）
    const frames: Array<{ kind: string; resource?: string; scope?: string; root?: unknown }> = [];
    const off = daemon.onFrame((f) => frames.push(f as { kind: string }));

    // 成功改名：trim 落档 + root/既有字段原样（读-改-写）
    const r = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug, name: '  别名甲  ' }) });
    assert.equal(r.status, 200, '改名 200');
    assert.deepEqual(await r.json(), { ok: true, slug, name: '别名甲' }, '回执 trim 后别名');
    const onDisk = JSON.parse(fs.readFileSync(wsFile, 'utf8')) as { root: string; name?: string; futureKey?: string };
    assert.equal(onDisk.name, '别名甲', 'name 落档');
    assert.equal(onDisk.futureKey, 'keep-me', '既有字段保留（非整档重建）');
    assert.equal(onDisk.root, path.resolve(root), 'root 原样（slug/路径/数据档全不动）');
    assert.ok(frames.some((f) => f.kind === 'config-changed' && f.resource === 'workspaces' && f.scope === 'global' && f.root === null),
      'config-changed workspaces 全局帧广播（侧栏重拉）');

    // 幂等：同名重复提交 ok
    const again = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug, name: '别名甲' }) });
    assert.equal(again.status, 200, '同名重复提交幂等 ok');

    // GET /workspaces 出 name（与 root 同一读档点透出，不二次读盘）
    const rows = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
    assert.equal(rows.find((x) => x.slug === slug)?.name, '别名甲', '清单行透出 name');

    // rename 后注册链重入不冲掉 name：
    // ① /workspace/create 幂等早退（T7 注册尾段 raw.root===root 早退分支天然不覆写档）
    const rec = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ path: root }) });
    assert.equal(rec.status, 200, '重新登记走幂等早退 200');
    // ② /session/new（createSessionIn 同 root 幂等早退——本任务补读-比-写，不整档覆写）
    await newSession(root);
    const afterRereg = JSON.parse(fs.readFileSync(wsFile, 'utf8')) as { name?: string; futureKey?: string };
    assert.equal(afterRereg.name, '别名甲', '两条注册链重入都不冲掉 name');
    assert.equal(afterRereg.futureKey, 'keep-me', '重入同样不冲既有字段');

    // 空串（trim 后）清除别名：档面摘 name 键，清单行回无别名
    const clear = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug, name: '   ' }) });
    assert.equal(clear.status, 200, '空串清除 200');
    assert.deepEqual(await clear.json(), { ok: true, slug, name: '' }, '清除回执 name 空串');
    const cleared = JSON.parse(fs.readFileSync(wsFile, 'utf8')) as { name?: string; futureKey?: string };
    assert.equal('name' in cleared, false, '空串清除=摘键（档面不留空壳）');
    assert.equal(cleared.futureKey, 'keep-me', '清除同样保既有字段');
    const rows2 = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
    assert.equal(rows2.find((x) => x.slug === slug)?.name, undefined, '清除后清单行无 name');

    // 非法别名 400：超长 / 控制符 / 非字符串
    const tooLong = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug, name: '甲'.repeat(61) }) });
    assert.equal(tooLong.status, 400, '超长 400');
    assert.match(((await tooLong.json()) as { error: string }).error, /Display name too long/, '超长文案');
    const ctrl = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug, name: 'bad\nname' }) });
    assert.equal(ctrl.status, 400, '控制符 400');
    assert.match(((await ctrl.json()) as { error: string }).error, /illegal control characters/, '控制符文案');
    const nonStr = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug, name: 42 }) });
    assert.equal(nonStr.status, 400, '非字符串 400');

    // 60 码点边界合法（上限恰在界内）
    const edge = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug, name: '甲'.repeat(60) }) });
    assert.equal(edge.status, 200, '恰 60 字符合法');

    // 坏 slug 400（handleWorkspaceHide 同口径）：分隔符 / '..' / 空串
    for (const bad of ['a/b', 'a\\b', '..', '']) {
      const badRes = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug: bad, name: 'x' }) });
      assert.equal(badRes.status, 400, `坏 slug(${JSON.stringify(bad)})400`);
    }

    // 缺档 404：slug 目录+data 在但无 workspace.json（历史档形态——rename 必须点名到档，404）
    const legacySlug = 'legacy-rename-deadbeef';
    fs.mkdirSync(path.join(projectsRoot(), legacySlug, 'data'), { recursive: true });
    const nf = await fetch(`${base}/workspaces/rename`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug: legacySlug, name: 'x' }) });
    assert.equal(nf.status, 404, '无注册档 404');

    off();
  });
});
