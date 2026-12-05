/**
 * daemon 远程会话集成测试(Task 6,简报 Step 1③):假池注入(daemon.test 锚风格 new GuiDaemon({model})
 * + start({port:0}))——POST /session/new {root:'ssh://…'} 200 → 会话 harness.sandbox=SshBackend,
 * exec 工具调用落假通道(cwd=远程 root 原样);远程未连接 400 中文报错;本地 root 对照组零变化
 * (process);teardown 收口池(close 恰一次);远程工作区 workspace.json 注册落 ssh:// root(spec §3)。
 * 假池=RemoteBackendPool 结构假件,免 ssh2 免部署器——launcher 全链由 launcher.test.ts(真 server
 * 子进程)把守。
 * Task 7 追加:远程工作区注册面(POST /workspace/create {remote})+ WorkspaceRow kind 透出
 * (GET /workspaces)——假池补 ensure/release 引用计数面(注册面一次性 stat 配对裁定),档案注入缝
 * remoteHostStore(hostName 查档/enabled 门);withDaemon 环境钉改 PROJECTS_DIR+HOME(注册面落盘走
 * projectsRoot,GET /workspaces 扫描面才看得见;T6 断言经 resolveDataDir 重算同一路径零漂移)。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon, type WorkspaceRow } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { projectSlug, projectsRoot, resolveDataDir } from '../config/data-dir';
import { readSessionMeta } from '../session/journal';
import { HostStore } from './remote/host-store';
import type { RemoteChannel } from './remote/connection-pool';
import type { RemoteBackendPool } from './remote/backend-factory';

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

/** 轮询等待(daemon.workspace.test 同款):20ms 片轮询直至 pred 为真,超时抛错 */
async function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** 假通道:exec 面记录(断言「会话工具调用落通道」)+ sftp 内存文件表;其余面最小实现。
 *  Task 7 扩:dirs/files 预置路径表(sftpStat 按 isDirectory 真/假回)——注册面 stat 命中/未命中
 *  两态;statCalls 记账(断言注册面确经通道 stat,而非本地 fs)。 */
function fakeChannel(chOpts?: { dirs?: string[]; files?: string[] }): RemoteChannel & {
  execStarts: Array<{ cmd: string; cwd: string }>;
  sftpWrites: string[];
  statCalls: string[];
  readonly closed: boolean;
} {
  const files = new Map<string, string>();
  const dirs = new Set(chOpts?.dirs ?? []);
  for (const f of chOpts?.files ?? []) files.set(f, '');
  const execStarts: Array<{ cmd: string; cwd: string }> = [];
  const sftpWrites: string[] = [];
  const statCalls: string[] = [];
  const state = { closed: false };
  return {
    execStarts,
    sftpWrites,
    statCalls,
    get closed() {
      return state.closed;
    },
    async execStart(p) {
      execStarts.push({ cmd: p.cmd, cwd: p.cwd });
      return { execId: `x-${execStarts.length}` };
    },
    async execWait(_id, onStream) {
      if (onStream !== undefined) onStream('stdout', 'remote-ok');
      return { exitCode: 0 };
    },
    async execKill() {},
    async sftpRead(p) {
      const f = files.get(p);
      if (f === undefined) throw new Error(`no such file: ${p}`);
      return Buffer.from(f, 'utf8');
    },
    async sftpWrite(p, content) {
      sftpWrites.push(p);
      files.set(p, content.toString('utf8'));
    },
    async sftpStat(p) {
      statCalls.push(p);
      if (dirs.has(p)) return { isDirectory: true };
      return files.has(p) ? { isDirectory: false } : null;
    },
    async sftpReaddir() {
      return [];
    },
    async sftpUnlink() {},
    async openPty() {
      throw new Error('not implemented');
    },
    close() {
      state.closed = true;
    },
  };
}

/** 假池:readyIds 内视为已连(返回同一假通道);closeCalls 记账(teardown 收口断言)。
 *  Task 7 扩:ensure/release 引用计数面(真实 ConnectionPool 同构——未 ready 的 id ensure 即拒,
 *  同「远程主机档案不存在」文案;refs 记账供「注册面一次性 stat 配对」断言)。 */
function fakePool(readyIds: string[], chOpts?: { dirs?: string[]; files?: string[] }): {
  pool: RemoteBackendPool & { close(): void };
  channel(): ReturnType<typeof fakeChannel>;
  closeCalls(): number;
  refsOf(hostId: string): number;
} {
  const channel = fakeChannel(chOpts);
  let closeCalls = 0;
  const refs = new Map<string, number>();
  const pool = {
    isReady(hostId: string): boolean {
      return readyIds.includes(hostId);
    },
    channelIfReady(hostId: string): RemoteChannel | undefined {
      return readyIds.includes(hostId) ? channel : undefined;
    },
    async ensure(hostId: string): Promise<RemoteChannel> {
      if (!readyIds.includes(hostId)) throw new Error(`远程主机档案不存在:${hostId}`);
      refs.set(hostId, (refs.get(hostId) ?? 0) + 1);
      return channel;
    },
    release(hostId: string): void {
      const n = refs.get(hostId) ?? 0;
      refs.set(hostId, n > 0 ? n - 1 : 0);
    },
    close(): void {
      closeCalls++;
    },
  };
  return { pool: pool as RemoteBackendPool & { close(): void }, channel: () => channel, closeCalls: () => closeCalls, refsOf: (id) => refs.get(id) ?? 0 };
}

/** 环境隔离样板(daemon.test withDaemon 同款;Task 7 环境钉收窄):PROJECTS_DIR+HOME 钉本用例 tmp、
 *  DATA_DIR 摘除——注册面(handleWorkspaceCreate)落盘与 GET /workspaces 扫描同走 projectsRoot,
 *  注册的行要出列必须同根;DATA_DIR 显式覆盖会让 workspace.json 落共享域,扫描面看不见。HOME 钉
 *  隔离隐藏档/gui-state(与 daemon.workspace.test ⑨ 同针法)。假池与主机档案(可选)注入。 */
async function withDaemon<T>(
  pool: RemoteBackendPool & { close(): void },
  fn: (ctx: { daemon: GuiDaemon; base: string; tmp: string; newSession: (root: string) => Promise<string> }) => Promise<T>,
  opts?: { hosts?: HostStore },
): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-remote-'));
  const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_PROJECTS_DIR = path.join(tmp, 'projects');
  delete process.env.SUNSHINEX_DATA_DIR;
  process.env.HOME = path.join(tmp, 'home');
  try {
    const daemon = new GuiDaemon({
      model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
      remotePool: pool,
      ...(opts?.hosts !== undefined ? { remoteHostStore: opts.hosts } : {}),
    });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const base = `http://127.0.0.1:${s.port}`;
    const newSession = async (root: string): Promise<string> => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root }) });
      assert.equal(r.status, 200, 'session/new 应 200');
      return ((await r.json()) as { sessionId: string }).sessionId;
    };
    try {
      return await fn({ daemon, base, tmp, newSession });
    } finally {
      await s.close();
    }
  } finally {
    if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
    else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

describe('daemon.remote(Task 6 假池注入)', () => {
  test('③a POST /session/new {root:ssh://…} 200 → sandbox.name=ssh,exec 工具调用落假通道(cwd=翻译后远端路径)', async () => {
    const fp = fakePool(['t1']);
    await withDaemon(fp.pool, async ({ daemon, base }) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: 'ssh://t1/home/u/proj' }) });
      assert.equal(r.status, 200, '远程 root 建会话应 200');
      const { sessionId } = (await r.json()) as { sessionId: string };
      const sess = daemon.get(sessionId);
      assert.ok(sess !== undefined, '会话入注册表');
      assert.equal(sess!.runtime.harness.sandbox.name, 'ssh', '装配点分支:SshBackend 注入 Harness');

      // exec 工具链落假通道(工具 executor → safety.run → backend.exec → channel.execStart/execWait):
      // execCwd 产出 root URI(ssh://…),后端边界翻译拆出远端 path 段——通道拿到的恒是已翻译 cwd
      // (审查 C-1:root URI→远端路径翻译面,server spawn 不再吃 URI 形态恒 ENOENT)
      const out = await sess!.runtime.harness.tools.execute('exec', { command: 'echo hi', purpose: null, kind: 'inspect' }, sess!.runtime.harness.safety);
      assert.ok(out.ok, `exec 工具应成功:${JSON.stringify(out)}`);
      assert.ok(out.ok && out.value.stdout.includes('remote-ok'), '输出经通道回传');
      assert.deepEqual(fp.channel().execStarts, [{ cmd: 'echo hi', cwd: '/home/u/proj' }], '命令落通道,cwd=翻译后远端路径(root URI 拆 path 段,daemon 不对远程路径跑本地 path API)');

      // 远程工作区注册:workspace.json 落 ssh:// root(spec §3)
      const ws = JSON.parse(fs.readFileSync(path.join(resolveDataDir('ssh://t1/home/u/proj'), 'workspace.json'), 'utf8')) as { root: string };
      assert.equal(ws.root, 'ssh://t1/home/u/proj', 'workspace.json 注册远程 root');
    });
  });

  test('③b 远程主机未连接:400 中文报错,会话不落座', async () => {
    const fp = fakePool(['t1']);
    await withDaemon(fp.pool, async ({ base }) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: 'ssh://offline/home/x' }) });
      assert.equal(r.status, 400, '未连接建会话 400');
      const body = (await r.json()) as { error: string };
      assert.match(body.error, /远程主机未连接/, '中文错误透传');
      // 对照:已连 host 建会话照常(隔离失败路径——失败只打未连的那一个 root)
      const r2 = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: 'ssh://t1/home/x' }) });
      assert.equal(r2.status, 200, '已连 host 建会话照常');
    });
  });

  test('③c 本地 root 对照组零变化:200 + sandbox.name=process;teardown 收口池(close 恰一次)', async () => {
    const fp = fakePool(['t1']);
    await withDaemon(fp.pool, async ({ base, tmp, daemon }) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: tmp }) });
      assert.equal(r.status, 200, '本地 root 建会话 200');
      const { sessionId } = (await r.json()) as { sessionId: string };
      assert.equal(daemon.get(sessionId)!.runtime.harness.sandbox.name, 'process', '本地形态零变化');
    });
    assert.equal(fp.closeCalls(), 1, 'daemon close 收口池(幂等单次)');
  });
});

/* ---------- Task 7:远程工作区注册面 + WorkspaceRow kind(spec §3,简报 Step 1) ---------- */

/** 档案夹具:临时档 HostStore,加一台启用主机,回档案与其 id(add 生成 id,测试随后用 URI 引用)。 */
function hostStoreWith(tmp: string, extra?: { disabled?: boolean }): { hosts: HostStore; hostId: string; disabledId?: string } {
  const hosts = new HostStore(path.join(tmp, 'remote-hosts.json'));
  const h = hosts.add({ name: '主机一', host: 'u@h1', auth: 'agent', enabled: true });
  if (extra?.disabled === true) {
    const d = hosts.add({ name: '停用机', host: 'u@d1', auth: 'agent', enabled: false });
    return { hosts, hostId: h.id, disabledId: d.id };
  }
  return { hosts, hostId: h.id };
}

describe('daemon.remote(Task 7 远程工作区注册/WorkspaceRow kind)', () => {
  test('⑦a 注册 stat 命中:200 + workspace.json 落 ssh:// root;GET /workspaces 出列 kind=remote/hostId/hostName;ensure/release 配对(refs 归零)', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-'));
    try {
      const { hosts, hostId } = hostStoreWith(baseDir);
      const root = `ssh://${hostId}/home/u/proj`;
      const fp = fakePool([hostId], { dirs: ['/home/u/proj'] });
      await withDaemon(fp.pool, async ({ base }) => {
        const r = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId, path: '/home/u/proj' } }) });
        assert.equal(r.status, 200, '假池 stat 命中注册应 200');
        const body = (await r.json()) as { ok: boolean; root: string; slug: string };
        assert.equal(body.root, root, '回执 root=规范 URI 形态');
        const ws = JSON.parse(fs.readFileSync(path.join(projectsRoot(), body.slug, 'data', 'workspace.json'), 'utf8')) as { root: string };
        assert.equal(ws.root, root, 'workspace.json 落 ssh:// root');

        const rows = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
        const row = rows.find((x) => x.root === root);
        assert.ok(row, '注册行出列');
        assert.equal(row!.kind, 'remote', 'kind=remote(root 谓词推导)');
        assert.equal(row!.hostId, hostId, 'hostId=URI 拆解');
        assert.equal(row!.hostName, '主机一', 'hostName=档案显示名');
        assert.deepEqual(fp.channel().statCalls, ['/home/u/proj'], '注册面经通道 sftp stat(非本地 fs)');
        assert.equal(fp.refsOf(hostId), 0, 'ensure/release 配对:stat 后引用归零');
      }, { hosts });
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  test('⑦b stat 未命中/非目录:400「远程路径不存在或不是目录」,不落注册', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-'));
    try {
      const { hosts, hostId } = hostStoreWith(baseDir);
      const fp = fakePool([hostId], { files: ['/home/u/file.txt'] });
      await withDaemon(fp.pool, async ({ base }) => {
        const miss = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId, path: '/no/such/dir' } }) });
        assert.equal(miss.status, 400, '不存在路径 400');
        assert.deepEqual(await miss.json(), { error: '远程路径不存在或不是目录' });
        const notDir = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId, path: '/home/u/file.txt' } }) });
        assert.equal(notDir.status, 400, '文件(非目录)同 400');
        assert.deepEqual(await notDir.json(), { error: '远程路径不存在或不是目录' });
        assert.deepEqual(fp.channel().statCalls, ['/no/such/dir', '/home/u/file.txt'], '两态都实打实 stat');
        assert.equal(fp.refsOf(hostId), 0, '失败路径引用照样配对归零');
        const rows = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
        assert.equal(rows.length, 0, '失败注册不落 workspace.json,清单零行');
      }, { hosts });
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  test('⑦c hostId 不在档案 400;已禁用主机 400(均中文)', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-'));
    try {
      const made = hostStoreWith(baseDir, { disabled: true });
      const hosts = made.hosts;
      const fp = fakePool([made.hostId], { dirs: ['/home/u/proj'] });
      await withDaemon(fp.pool, async ({ base }) => {
        const ghost = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId: 'ghost', path: '/home/u/proj' } }) });
        assert.equal(ghost.status, 400, '不在档案 400');
        assert.match(((await ghost.json()) as { error: string }).error, /远程主机不存在/, '中文错误');
        const off = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId: made.disabledId!, path: '/home/u/proj' } }) });
        assert.equal(off.status, 400, '禁用主机 400');
        const offBody = (await off.json()) as { error: string };
        assert.match(offBody.error, /远程主机已禁用/, '中文错误');
        assert.ok(offBody.error.includes('停用机'), '错误带主机名(可定位)');
        const rows = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
        assert.equal(rows.length, 0, '两种拒绝都不落注册');
      }, { hosts });
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  test('⑦d tilde path 400(root-scheme 严格形态文案);remote 形状残缺 400', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-'));
    try {
      const { hosts, hostId } = hostStoreWith(baseDir);
      const fp = fakePool([hostId], { dirs: ['/home/u/proj'] });
      await withDaemon(fp.pool, async ({ base }) => {
        const tilde = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId, path: '~/proj' } }) });
        assert.equal(tilde.status, 400, '非绝对路径 400');
        assert.match(((await tilde.json()) as { error: string }).error, /绝对路径/, 'root-scheme 中文文案透传');
        const tilde2 = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId, path: '/~/x' } }) });
        assert.equal(tilde2.status, 400, '~ 简写 400');
        assert.match(((await tilde2.json()) as { error: string }).error, /~ 简写/, '~ 不展开裁定文案透传');
        const empty = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: {} }) });
        assert.equal(empty.status, 400, 'remote 形状残缺 400');
        const badType = await fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId, path: 42 } }) });
        assert.equal(badType.status, 400, 'path 非串 400');
        assert.equal(fp.channel().statCalls.length, 0, '校验失败不落通道(stat 零调用)');
      }, { hosts });
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  test('⑦e 幂等重添加:hide 后重注册原地加回(隐藏档摘除);重复注册幂等单行', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-'));
    try {
      const { hosts, hostId } = hostStoreWith(baseDir);
      const root = `ssh://${hostId}/home/u/proj`;
      const fp = fakePool([hostId], { dirs: ['/home/u/proj'] });
      await withDaemon(fp.pool, async ({ base }) => {
        const mk = (): Promise<{ status: number }> => fetch(`${base}/workspace/create`, { method: 'POST', headers: AUTH, body: JSON.stringify({ remote: { hostId, path: '/home/u/proj' } }) });
        assert.equal((await mk()).status, 200);
        const rows1 = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
        assert.equal(rows1.filter((x) => x.root === root).length, 1, '首注单行');
        const slug = rows1.find((x) => x.root === root)!.slug;

        // 重复注册幂等:仍 200、仍单行(既有档早退路径)
        assert.equal((await mk()).status, 200, '重复注册幂等 200');
        const rows2 = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
        assert.equal(rows2.filter((x) => x.root === root).length, 1, '重复注册仍单行');

        // hide → 不出列(数据不动);重注册 → 原地加回(kind/hostName 照透)
        const hide = await fetch(`${base}/workspace/hide`, { method: 'POST', headers: AUTH, body: JSON.stringify({ slug }) });
        assert.equal(hide.status, 200);
        const rows3 = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
        assert.equal(rows3.some((x) => x.slug === slug), false, '隐藏后不出列');
        assert.equal((await mk()).status, 200, '重注册 200');
        const rows4 = (await (await fetch(`${base}/workspaces`, { headers: AUTH })).json()) as WorkspaceRow[];
        const back = rows4.find((x) => x.slug === slug);
        assert.ok(back, '重注册原地加回');
        assert.equal(back!.kind, 'remote', '加回行 kind=remote');
        assert.equal(back!.hostName, '主机一', '加回行 hostName 照透');
      }, { hosts });
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  test('⑦f mint 远程分支:会话 id 摘要段对同一 root 确定(projectSlug 尾 12 hex,无分隔符/冒号);run 后 journal meta root=URI 原样;attach 回读收编 root=URI', { timeout: 30_000 }, async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-'));
    try {
      const { hosts, hostId } = hostStoreWith(baseDir);
      const root = `ssh://${hostId}/home/u/proj`;
      const fp = fakePool([hostId]);
      await withDaemon(fp.pool, async ({ daemon, base, newSession }) => {
        const s1 = await newSession(root);
        const s2 = await newSession(root);
        const re = /^sun-([0-9a-f]{12})-[0-9a-f]{8}$/;
        const m1 = re.exec(s1);
        const m2 = re.exec(s2);
        assert.ok(m1 && m2, `id 形态 sun-<12hex摘要>-<8hex随机>:${s1}/${s2}`);
        assert.equal(m1![1], m2![1], '同一 root 摘要段确定');
        assert.equal(m1![1], projectSlug(root).slice(-12), '摘要段=projectSlug(root) 尾 12 位(确定性键,远程 root 原样入哈希,不经本地 path API)');
        assert.ok(!/[/:\\]/.test(s1), 'id 无路径分隔符/冒号污染');

        // run 一轮 → 收尾写旁车 meta.root=URI 原样(attach 回读 roundtrip 的读面)
        const sub = await fetch(`${base}/session/${s1}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '跑一轮' }) });
        assert.equal(sub.status, 202);
        await waitFor(() => daemon.get(s1)!.status() === 'idle', 20_000);
        const jid = daemon.get(s1)!.attachedJournalId;
        assert.ok(jid, '首 run 建档');
        const meta = readSessionMeta(resolveDataDir(root), jid!);
        assert.equal(meta.root, root, 'meta.root=URI 原样(不翻译不归一)');

        // attach 回读:s3 壳挂 s1 档 → 收编复用,回执 root=URI(attachSessionIn 对远程 meta root 不做本地 existsSync)
        const s3 = await newSession(root);
        const att = await fetch(`${base}/session/${s3}/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
        assert.equal(att.status, 200, 'attach 200');
        const ab = (await att.json()) as { sessionId: string; root: string };
        assert.equal(ab.sessionId, s1, 'idle 在座收编:返回原会话');
        assert.equal(ab.root, root, '回执 root=URI 原样');
      }, { hosts });
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});

/** Task 8 降级面锚(spec §7 治理清单):daemon root/.sunshinex fs.watch 远程形态不挂——
 *  现状核证:watchProjectRoot 已有 isRemoteRoot 显式短路(daemon.ts,T7 落),本锚钉行为:
 *  远程会话出生不产项目监听;本地对照(.sunshinex 在场)照常挂载零变化。 */
describe('daemon.remote(Task 8 降级面锚)', () => {
  test('watch 不挂:远程 createSession 后 isProjectWatched=false;本地对照(.sunshinex 在场)=true', async () => {
    const fp = fakePool(['t1']);
    await withDaemon(fp.pool, async ({ daemon, tmp, newSession }) => {
      await newSession('ssh://t1/home/u/proj');
      const watcher = (daemon as unknown as { watcher: { isProjectWatched(root: string): boolean } }).watcher;
      assert.equal(watcher.isProjectWatched('ssh://t1/home/u/proj'), false, '远程形态不挂项目监听(显式短路)');

      // 本地对照:普通目录带 .sunshinex 即挂载(watchProject 既有语义零变化)
      const localRoot = path.join(tmp, 'localproj');
      fs.mkdirSync(path.join(localRoot, '.sunshinex'), { recursive: true });
      await newSession(localRoot);
      assert.equal(watcher.isProjectWatched(localRoot), true, '本地照常挂载');
    });
  });
});
