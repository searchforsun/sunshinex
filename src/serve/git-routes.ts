import * as http from 'node:http';
import { urlOf } from './daemon-wire';
import { MAX_PREVIEW_BYTES } from './daemon-static';
import { listChanges, changeContent, commitChanges, pushChanges, restoreChange, gitStatusMap, gitBranches, branchDiffStat, createBranch, checkoutBranch, commitAndCheckout, stageChanges, unstageChanges, discardUnstaged, workspaceFiles, fetchRemoteBranches } from './session-changes';
import { restoreTurnFile, turnDiffContent } from './turn-changes';
import { fetchWebMeta } from './web-meta';
import { normalizeRecentArtifactLimit, recentArtifactsAcrossProjects } from './artifacts-handlers';
import type { SessionRuntime } from './session';

// D126 批D 拆分件（docs/TECH-DEBT-LOG.md D126；git/changes 路由面）：git 分支族/工作区文件索引/
// web 页名代取 + 会话维 git-status/changes/turn-checkpoint 族共 19 路由自 daemon.ts 路由表迁出——
// 全为纯 HTTP 胶水（域函数单点在 session-changes/turn-changes/web-meta,daemon 私态零触点）。
// io 四面 send/readJson/rootArg/sessionFor 经 ioOf 每请求取当帧触点（exposeRoutes 同范式,
// 槽位/注册表随路由变更即时生效零闭包陈旧）;Route 形本叶自带结构同构接口,不回引 daemon 零环。

/** git/changes 路由面触点（D126 批D） */
export interface GitChangeRouteIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  /** root 入参归一单点（daemon rootArg 经 io 透传——远程 ssh:// URI 原样/本地 resolve,不在此复制） */
  rootArg(root: string): string;
  /** 会话寻址单点（未知 :id 404 等副作用应答在 daemon 面,缺席=undefined 已应答） */
  sessionFor(res: http.ServerResponse, id: string): SessionRuntime | undefined;
}

/** 单条 git/changes 路由形（daemon Route 结构同构——spread 进路由表即合法,少参 run 可赋多参形态） */
interface GitChangeRoute {
  method: string;
  path: string;
  auth: boolean;
  run: (req: http.IncomingMessage, res: http.ServerResponse, params: Record<string, string>) => Promise<void>;
}

/** git/changes 工作区面路由工厂（D126 批D 拆分自 daemon.ts,行为零变化,daemon.test 为锚） */
export function gitChangeRoutes(ioOf: () => GitChangeRouteIo): GitChangeRoute[] {
  return [
    // G14.113 分支清单/切换(欢迎页分支选择弹窗;root 必传 query/body)。
    // root 入参统一经 rootArg(Task 9):远程形态保 ssh:// URI 原样(session-changes 路由单点按
    // URI 判定+拆远端路径;path.resolve 会把 URI 揉成本地杂交串),本地维持 resolve 归一(既有语义)
    { method: 'GET', path: '/git/branches', auth: true, run: async (req, res) => {
        const io = ioOf();
        const root = urlOf(req).searchParams.get('root') ?? '';
        if (root === '') return io.send(res, 400, { error: 'root query param required' });
        io.send(res, 200, await gitBranches(io.rootArg(root)));
      } },
    // 新建分支不切换(欢迎页创建分支只创建)
    { method: 'POST', path: '/git/branch-create', auth: true, run: async (req, res) => {
        const io = ioOf();
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const b = parsed.body as { root?: unknown; branch?: unknown };
        if (typeof b.root !== 'string' || typeof b.branch !== 'string') return io.send(res, 400, { error: 'root and branch required' });
        const r = await createBranch(io.rootArg(b.root), b.branch);
        if (!r.ok) return io.send(res, r.error.code === 'BRANCH_NAME' ? 400 : 409, { error: r.error.message, code: r.error.code });
        io.send(res, 200, { ok: true });
      } },
    // 拉取远程分支到本地(分支弹窗 fetch 按钮):fetch --all --prune
    // + 仅远程分支逐个建本地跟踪分支;fetched=本次新建清单
    { method: 'POST', path: '/git/fetch', auth: true, run: async (req, res) => {
        const io = ioOf();
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const b = parsed.body as { root?: unknown };
        if (typeof b.root !== 'string' || b.root === '') return io.send(res, 400, { error: 'root required' });
        const r = await fetchRemoteBranches(io.rootArg(b.root));
        // 非 git 根 400 语义错;其余(引用枚举失败)409 可读错——远程不可达只降级 warning 不整单失败
        if (!r.ok) return io.send(res, r.error.code === 'NOT_GIT' ? 400 : 409, { error: r.error.message, code: r.error.code });
        io.send(res, 200, { ok: true, fetched: r.value.fetched, ...(r.value.warning !== undefined ? { warning: r.value.warning } : {}) });
      } },
    // 切换代价面(切换分支弹确认):numstat 汇总+未提交改动数,确认框展示
    { method: 'GET', path: '/git/branch-diff', auth: true, run: async (req, res) => {
        const io = ioOf();
        const q = urlOf(req).searchParams;
        const root = q.get('root') ?? '';
        const branch = q.get('branch') ?? '';
        if (root === '' || branch === '') return io.send(res, 400, { error: 'root and branch query params required' });
        const r = await branchDiffStat(io.rootArg(root), branch);
        if (!r.ok) return io.send(res, r.error.code === 'NOT_GIT' ? 404 : 400, { error: r.error.message, code: r.error.code });
        io.send(res, 200, r.value);
      } },
    // G14.121 工作区文件索引(@ 文件面板;root 必传,文件按 mtime 倒序=最近改动优先;dirs=尾斜杠目录清单,@面板滤目录用)
    { method: 'GET', path: '/workspace/files', auth: true, run: async (req, res) => {
        const io = ioOf();
        const root = urlOf(req).searchParams.get('root') ?? '';
        if (root === '') return io.send(res, 400, { error: 'root query param required' });
        const idx = await workspaceFiles(io.rootArg(root));
        io.send(res, 200, { files: idx.files, dirs: idx.dirs });
      } },
    // Web 标签页名/站标(页签不可只显 host+地球图标):iframe 跨域拒访,页名/
    // 图标服务端代取——尽力而为面,解析失败回空字段(GUI 退 host/地球,不报错)
    { method: 'GET', path: '/web/meta', auth: true, run: async (req, res) => {
        const io = ioOf();
        const target = urlOf(req).searchParams.get('url') ?? '';
        if (target === '') return io.send(res, 400, { error: 'url query param required' });
        io.send(res, 200, (await fetchWebMeta(target)) ?? { title: '', icon: '' });
      } },
    { method: 'POST', path: '/git/checkout', auth: true, run: async (req, res) => {
        const io = ioOf();
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const root = (parsed.body as { root?: unknown }).root;
        const branch = (parsed.body as { branch?: unknown }).branch;
        const create = (parsed.body as { create?: unknown }).create === true;
        if (typeof root !== 'string' || typeof branch !== 'string') return io.send(res, 400, { error: 'root and branch required' });
        const r = await checkoutBranch(io.rootArg(root), branch, create);
        // DIRTY_TREE=未提交改动阻断切换:409 带 code,前端弹「提交并切换」确认
        if (!r.ok) return io.send(res, r.error.code === 'DIRTY_TREE' ? 409 : 400, { error: r.error.message, code: r.error.code });
        io.send(res, 200, { ok: true });
      } },
    { method: 'POST', path: '/git/commit-checkout', auth: true, run: async (req, res) => {
        const io = ioOf();
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const b = parsed.body as { root?: unknown; branch?: unknown; create?: unknown; message?: unknown };
        if (typeof b.root !== 'string' || typeof b.branch !== 'string') return io.send(res, 400, { error: 'root and branch required' });
        const message = typeof b.message === 'string' && b.message.trim() !== '' ? b.message : `chore: commit pending changes before switching to ${b.branch}`;
        const r = await commitAndCheckout(io.rootArg(b.root), b.branch, b.create === true, message);
        if (!r.ok) return io.send(res, 400, { error: r.error.message, code: r.error.code });
        io.send(res, 200, { ok: true });
      } },
    { method: 'GET', path: '/session/:id/git-status', auth: true, run: async (_req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const res2 = await gitStatusMap(session.root);
        if (!res2.ok) return io.send(res, 500, { error: res2.error });
        io.send(res, 200, res2.value);
      } },
    // G14.99 工作区未提交变动面（Diff 标签数据源）：git 只读清单/单文件内容/提交/推送
    { method: 'GET', path: '/session/:id/changes', auth: true, run: async (_req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const r = await listChanges(session.root);
        if (!r.ok) return io.send(res, 500, { error: r.error });
        io.send(res, 200, r.value);
      } },
    // 产物库聚合端点:内存当轮面 + journal 落档面合并,跨 run 去重保最新含子 run
    { method: 'GET', path: '/session/:id/artifacts', auth: true, run: async (_req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        io.send(res, 200, session.artifactsAggregated());
      } },
    // 全局最近产物(全局搜索「产物」分类):跨项目/SUNX/通道域扫 journal 落档
    { method: 'GET', path: '/artifacts/recent', auth: true, run: async (req, res) => {
        const io = ioOf();
        const limit = normalizeRecentArtifactLimit(urlOf(req).searchParams.get('limit'));
        io.send(res, 200, { items: recentArtifactsAcrossProjects(limit) });
      } },
    { method: 'GET', path: '/session/:id/changes/content', auth: true, run: async (req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const q = urlOf(req).searchParams;
        const rel = q.get('path') ?? '';
        const areaQ = q.get('area');
        const r = await changeContent(session.root, rel, areaQ === 'staged' || areaQ === 'unstaged' ? areaQ : undefined);
        if (!r.ok) return io.send(res, 400, { error: r.error });
        io.send(res, 200, r.value);
      } },
    { method: 'POST', path: '/session/:id/changes/commit', auth: true, run: async (req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const message = (parsed.body as { message?: unknown }).message;
        if (typeof message !== 'string') return io.send(res, 400, { error: 'message required' });
        const r = await commitChanges(session.root, message, (parsed.body as { staged?: unknown }).staged === true);
        if (!r.ok) return io.send(res, 400, { error: r.error });
        io.send(res, 200, { ok: true, out: r.value.out });
      } },
    // 审查页两区:暂存/取消暂存(撤销已暂存,改动退回工作区)/丢弃未暂存;paths 缺省=该区全部
    ...(['stage', 'unstage', 'discard'] as const).map((op) => ({
      method: 'POST' as const,
      path: `/session/:id/changes/${op}`,
      auth: true,
      run: async (req: http.IncomingMessage, res: http.ServerResponse, p: Record<string, string>) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const raw = (parsed.body as { paths?: unknown }).paths;
        const paths = Array.isArray(raw) && raw.every((x) => typeof x === 'string') ? (raw as string[]) : undefined;
        const fn = op === 'stage' ? stageChanges : op === 'unstage' ? unstageChanges : discardUnstaged;
        const r = await fn(session.root, paths);
        if (!r.ok) return io.send(res, 400, { error: r.error.message, code: r.error.code });
        io.send(res, 200, { ok: true });
      },
    })),
    { method: 'POST', path: '/session/:id/changes/push', auth: true, run: async (_req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const r = await pushChanges(session.root);
        if (!r.ok) return io.send(res, 400, { error: r.error });
        io.send(res, 200, { ok: true, out: r.value.out });
      } },
    { method: 'POST', path: '/session/:id/changes/restore', auth: true, run: async (req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const pathArg = (parsed.body as { path?: unknown }).path;
        if (typeof pathArg !== 'string') return io.send(res, 400, { error: 'path required' });
        const r = await restoreChange(session.root, pathArg);
        if (!r.ok) return io.send(res, 400, { error: r.error });
        io.send(res, 200, { ok: true });
      } },
    // 轮次 checkpoint 面(每轮精确看到自己的改动、能撤销):run+path 寻址
    // journal/内存 runmeta.turn——冻结前像/后像 blob,不走 git 现值(轮 diff 永不漂移)
    { method: 'GET', path: '/session/:id/turn-diff', auth: true, run: async (req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const q = urlOf(req).searchParams;
        const run = Number(q.get('run'));
        const rel = q.get('path') ?? '';
        if (!Number.isInteger(run) || run < 0 || rel === '') return io.send(res, 400, { error: 'run and path query params required' });
        const turn = session.turnChangeFor(run, rel);
        if (turn === undefined) return io.send(res, 404, { error: 'no checkpoint' });
        const sink = session.runtime.harness.writeSnapshot;
        io.send(res, 200, { path: turn.path, ...turnDiffContent(turn, (h) => sink.readBlob(h), MAX_PREVIEW_BYTES) });
      } },
    { method: 'POST', path: '/session/:id/turn-restore', auth: true, run: async (req, res, p) => {
        const io = ioOf();
        const session = io.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const run = (parsed.body as { run?: unknown }).run;
        const raw = (parsed.body as { paths?: unknown }).paths;
        if (typeof run !== 'number' || !Number.isInteger(run) || !Array.isArray(raw) || raw.some((x) => typeof x !== 'string')) {
          return io.send(res, 400, { error: 'run and paths required' });
        }
        const sink = session.runtime.harness.writeSnapshot;
        const results = (raw as string[]).map((rel) => {
          const turn = session.turnChangeFor(run, rel);
          if (turn === undefined) return { path: rel, ok: false, noCheckpoint: true };
          return restoreTurnFile(session.root, turn, (h) => sink.readBlob(h));
        });
        io.send(res, 200, { results });
      } },
  ];
}
