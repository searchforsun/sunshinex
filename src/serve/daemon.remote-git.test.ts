/**
 * session-changes 通道分发测试(Task 9,简报 Step 1「git status/changes/diff/discard 四链路落通道
 * 断言」):假池+假通道(exec 脚本回放 git 输出+内存远端 fs)——/session/:id/changes(listChanges,
 * porcelain/numstat 解析同本地)、/changes/content(git show+sftpRead,越界 400)、/changes/discard
 * (tracked 落 restore 命令/untracked 落 sftpUnlink)、裸端点 /git/branches(root URI 原样——
 * daemon rootArg 不再 path.resolve 揉碎 URI)、/git-status(ignored 折叠)全链路 cwd=远端路径;
 * 本地对照组(真 git 仓)同形状零漂移。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { ChangeFile } from '../types';
import type { RemoteChannel } from './remote/connection-pool';
import type { RemoteBackendPool } from './remote/backend-factory';

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

const ROOT_URI = 'ssh://t1/home/u/proj';
const BASE = '/home/u/proj';
/** 假远端 fs 的 lookup 逐段验祖先(dirs 显式声明契约)——root 链祖先须全量在档 */
const ROOT_CHAIN = ['/', '/home', '/home/u', BASE];

/** 内存远端 fs(file-handlers.remote.test 同构;本文件只需 stat/unlink/read 三面) */
function fakeRemoteFs(opts: { dirs?: string[]; files?: Record<string, string | Buffer> }) {
  const dirs = new Set<string>(opts.dirs ?? []);
  const files = new Map<string, string | Buffer>(Object.entries(opts.files ?? {}));
  const lookup = (p: string): 'dir' | 'file' | null => {
    const segs = p.split('/').filter((s) => s !== '');
    if (segs.length === 0) return 'dir';
    let acc = '';
    for (let i = 0; i < segs.length; i++) {
      acc = `${acc}/${segs[i]}`;
      if (i === segs.length - 1) {
        if (dirs.has(acc)) return 'dir';
        if (files.has(acc)) return 'file';
        return null;
      }
      if (!dirs.has(acc)) return null;
    }
    return null;
  };
  return {
    stat(p: string): { isDirectory: boolean } | null {
      const hit = lookup(p);
      return hit === null ? null : { isDirectory: hit === 'dir' };
    },
    read(p: string): Buffer {
      const f = files.get(p);
      if (f === undefined) throw new Error(`no such file: ${p}`);
      return Buffer.isBuffer(f) ? f : Buffer.from(f, 'utf8');
    },
    unlink(p: string): void {
      if (!files.delete(p)) throw new Error(`no such file: ${p}`);
    },
  };
}

interface ExecScript {
  match: (cmd: string) => boolean;
  stdout?: string;
  /** stderr 回放(修复环 M-5a:失败路径锚——exitCode≠0 时 gitRemote 的 err 摘要取 stderr 面) */
  stderr?: string;
  exitCode?: number;
}

/** 假通道:exec 留痕+脚本回放(顺序取首个命中;stdout/stderr 分流,修复环 M-5a 补 stderr 面);
 *  sftp stat/read/unlink 走内存 fs,unlink 留痕 */
function fakeChannel(
  fsOpts: { dirs?: string[]; files?: Record<string, string | Buffer> },
  execs: ExecScript[] = [],
): RemoteChannel & { execStarts: Array<{ cmd: string; cwd: string }>; unlinkCalls: string[]; readCalls: string[] } {
  const rfs = fakeRemoteFs(fsOpts);
  const execStarts: Array<{ cmd: string; cwd: string }> = [];
  const cmdById = new Map<string, string>();
  const unlinkCalls: string[] = [];
  const readCalls: string[] = [];
  return {
    execStarts,
    unlinkCalls,
    readCalls,
    async execStart(p) {
      execStarts.push({ cmd: p.cmd, cwd: p.cwd });
      const id = `x-${execStarts.length}`;
      cmdById.set(id, p.cmd);
      return { execId: id };
    },
    async execWait(id, onStream) {
      const cmd = cmdById.get(id) ?? '';
      const script = execs.find((s) => s.match(cmd));
      if (onStream !== undefined) {
        if (script?.stdout !== undefined && script.stdout !== '') onStream('stdout', script.stdout);
        if (script?.stderr !== undefined && script.stderr !== '') onStream('stderr', script.stderr);
      }
      return { exitCode: script?.exitCode ?? 0 };
    },
    async execKill() {},
    async sftpRead(p) {
      readCalls.push(p);
      return rfs.read(p);
    },
    async sftpWrite() {},
    async sftpStat(p) {
      return rfs.stat(p);
    },
    async sftpReaddir() {
      return [];
    },
    async sftpUnlink(p) {
      unlinkCalls.push(p);
      rfs.unlink(p);
    },
    async openPty() {
      throw new Error('not implemented');
    },
    close() {},
  };
}

function fakePool(readyIds: string[], channel: RemoteChannel): RemoteBackendPool & { close(): void } {
  return {
    isReady: (hostId) => readyIds.includes(hostId),
    channelIfReady: (hostId) => (readyIds.includes(hostId) ? channel : undefined),
    async ensure(hostId) {
      if (!readyIds.includes(hostId)) throw new Error(`远程主机档案不存在:${hostId}`);
      return channel;
    },
    release() {},
    close() {},
  };
}

async function withDaemon<T>(
  pool: RemoteBackendPool & { close(): void },
  fn: (ctx: { daemon: GuiDaemon; base: string; tmp: string; newSession: (root: string) => Promise<string> }) => Promise<T>,
): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-git-remote-'));
  const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_PROJECTS_DIR = path.join(tmp, 'projects');
  delete process.env.SUNSHINEX_DATA_DIR;
  process.env.HOME = path.join(tmp, 'home');
  try {
    const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']), remotePool: pool });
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

/** changes 四链路 git 输出脚本:porcelain/numstat 三读(顺序注册,匹配取首个命中) */
const gitScripts: ExecScript[] = [
  { match: (c) => c.includes('--numstat') && c.includes('HEAD'), stdout: '3\t1\ta.txt\n' },
  { match: (c) => c.includes('--cached'), stdout: '' },
  { match: (c) => c.includes('--numstat'), stdout: '3\t1\ta.txt\n' },
  { match: (c) => c.includes('status'), stdout: '## main\n M a.txt\n?? b.txt\n' },
  { match: (c) => c.includes('show') && c.includes('HEAD:a.txt'), stdout: 'head line\n' },
  { match: (c) => c.includes('restore'), stdout: '' },
];

/** git 族远端夹具:.git 目录+a.txt(已跟踪)+b.txt(untracked,'l1/l2' 两行) */
function gitFs(): { dirs: string[]; files: Record<string, string | Buffer> } {
  return {
    dirs: [...ROOT_CHAIN, `${BASE}/.git`],
    files: { [`${BASE}/a.txt`]: 'work line\n', [`${BASE}/b.txt`]: 'l1\nl2\n' },
  };
}

describe('daemon 远程 git 全家桶通道分发(Task 9)', () => {
  test('① changes 链路:listChanges porcelain/numstat 解析同本地;exec cwd=远端路径、命令形态 git -C;untracked 行数走 sftpRead', async () => {
    const ch = fakeChannel(gitFs(), gitScripts);
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/changes`, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { branch: string; files: ChangeFile[]; staged?: ChangeFile[]; unstaged?: ChangeFile[] };
      assert.equal(b.branch, 'main', 'porcelain ## 行解析同本地');
      assert.deepEqual(b.files, [
        { path: 'a.txt', status: 'modified', added: 3, deleted: 1 },
        { path: 'b.txt', status: 'untracked', added: null, deleted: null, newLines: 2 },
      ], 'numstat 行数+untracked sftpRead 行数(2 行)同本地口径');
      assert.deepEqual(b.staged, [], '两区恒返数组');
      assert.deepEqual(b.unstaged, [
        { path: 'a.txt', status: 'modified', added: 3, deleted: 1 },
        { path: 'b.txt', status: 'untracked', added: null, deleted: null, newLines: 2 },
      ]);

      assert.ok(ch.execStarts.length >= 4, 'git 探测族落通道(status+numstat 三读)');
      const st = ch.execStarts.find((e) => e.cmd.includes('status'));
      assert.ok(st, 'status 落通道');
      assert.equal(st!.cwd, BASE, 'exec cwd=远端路径(root URI 拆 path 段)');
      assert.equal(st!.cmd, `git -C '${BASE}' status --porcelain=v1 -b`, '命令形态=git -C <远端路径> …(旗标白名单不引,同本地 argv 序)');
      assert.ok(ch.readCalls.includes(`${BASE}/b.txt`), 'untracked 行数经 sftpRead');
    });
  });

  test('② diff 链路:changes/content git show HEAD:rel + sftpRead 磁盘面;越界 path 400', async () => {
    const ch = fakeChannel(gitFs(), gitScripts);
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/changes/content?path=${encodeURIComponent('a.txt')}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { path: string; oldContent?: string; newContent: string; truncated: boolean; deleted: boolean };
      assert.equal(b.oldContent, 'head line\n', 'old=git show HEAD:a.txt 经通道');
      assert.equal(b.newContent, 'work line\n', 'new=磁盘面 sftpRead');
      assert.equal(b.truncated, false);
      assert.equal(b.deleted, false);

      const evil = await fetch(`${base}/session/${sid}/changes/content?path=${encodeURIComponent('../evil.txt')}`, { headers: AUTH });
      assert.equal(evil.status, 400, '.. 越界拒(远端判界,CHANGES_PATH)');

      const show = ch.execStarts.find((e) => e.cmd.includes('show'));
      assert.ok(show, 'show 落通道');
      assert.equal(show!.cwd, BASE, 'show cwd=远端路径');
      assert.ok(show!.cmd.includes('HEAD:a.txt'), 'show 引用形态 HEAD:<rel>');
    });
  });

  test('③ discard 链路:tracked 落 restore 命令(通道),untracked 落 sftpUnlink(远端 POSIX 路径)', async () => {
    const ch = fakeChannel(gitFs(), gitScripts);
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/changes/discard`, { method: 'POST', headers: AUTH, body: '{}' });
      assert.equal(r.status, 200);
      assert.deepEqual(ch.unlinkCalls, [`${BASE}/b.txt`], 'untracked 丢弃=远端 sftpUnlink(替代本地 rmSync)');
      const restore = ch.execStarts.find((e) => e.cmd.includes('restore'));
      assert.ok(restore, 'tracked 丢弃=git restore --worktree 落通道');
      assert.equal(restore!.cwd, BASE);
      assert.ok(restore!.cmd.includes('--worktree'), 'restore --worktree 命令形态');
    });
  });

  test('④ 裸端点 branches:root URI 原样不遭 path.resolve 揉碎——branch 清单经通道解析', async () => {
    const ch = fakeChannel(
      gitFs(),
      gitScripts.concat([
        { match: (c) => c.includes('branch') && c.includes('refname'), stdout: '* main\ndev\n' },
        { match: (c) => c.includes('show-current'), stdout: 'main\n' },
      ]),
    );
    await withDaemon(fakePool(['t1'], ch), async ({ base }) => {
      const r = await fetch(`${base}/git/branches?root=${encodeURIComponent(ROOT_URI)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { current: string; branches: string[] };
      assert.equal(b.current, 'main', '当前分支解析同本地');
      assert.deepEqual(b.branches, ['main', 'dev'], '分支清单解析同本地(* 前缀剥除)');
      const br = ch.execStarts.find((e) => e.cmd.includes('refname'));
      assert.ok(br, 'branch 清单落通道');
      assert.equal(br!.cwd, BASE, 'exec cwd=远端路径(daemon rootArg 不再对 URI 跑本地 path.resolve)');
    });
  });

  test('⑤ git-status 链路:ignored 折叠解析同本地(--ignored=matching 落通道)', async () => {
    const ch = fakeChannel(
      gitFs(),
      [{ match: (c) => c.includes('status'), stdout: '## main\n M a.txt\n!! cache/\n' }],
    );
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/git-status`, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { branch: string; map: Record<string, string> };
      assert.equal(b.branch, 'main');
      assert.deepEqual(b.map, { 'a.txt': 'modified', cache: 'ignored' }, 'ignored 目录折叠去尾斜杠(同本地)');
      const st = ch.execStarts.find((e) => e.cmd.includes('status'));
      assert.ok(st!.cmd.includes('--ignored=matching'), 'ignored 判定命令形态');
    });
  });

  test('⑥ 本地对照组:真 git 仓 session root 走原路径,changes 解析结果一致(通道零调用)', async () => {
    const ch = fakeChannel(gitFs(), gitScripts);
    await withDaemon(fakePool(['t1'], ch), async ({ base, tmp, newSession }) => {
      const localRoot = path.join(tmp, 'localproj');
      fs.mkdirSync(localRoot, { recursive: true });
      const gitw = (args: string[]): void => {
        execFileSync('git', ['-C', localRoot, ...args], { windowsHide: true });
      };
      gitw(['init', '-b', 'main']);
      fs.writeFileSync(path.join(localRoot, 'a.txt'), 'work line\n');
      gitw(['add', '-A']);
      gitw(['config', 'user.email', 't@t']);
      gitw(['config', 'user.name', 't']);
      gitw(['commit', '-m', 'init']);
      fs.writeFileSync(path.join(localRoot, 'b.txt'), 'l1\nl2\n');
      const sid = await newSession(localRoot);
      const r = await fetch(`${base}/session/${sid}/changes`, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { branch: string; files: ChangeFile[] };
      assert.equal(b.branch, 'main', '本地解析分支一致');
      assert.deepEqual(b.files.map((f) => ({ path: f.path, status: f.status })), [
        { path: 'b.txt', status: 'untracked' },
      ], '本地 porcelain 解析同形(真 git)');
      assert.equal(ch.execStarts.length, 0, '本地会话零通道调用');
    });
  });

  test('⑦ 远端根工作区(ssh://host/ 形态,I-1):判界不再误 400——changeContent/safeRels/restoreChange 域内放行', async () => {
    const ch = fakeChannel(
      { files: { '/a.txt': 'work line\n' } },
      [
        { match: (c) => c.includes('--numstat') && c.includes('HEAD'), stdout: '3\t1\ta.txt\n' },
        { match: (c) => c.includes('status'), stdout: '## main\n M a.txt\n' },
        { match: (c) => c.includes('show') && c.includes('HEAD:a.txt'), stdout: 'head line\n' },
      ],
    );
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession('ssh://t1/'); // 远端根工作区:remoteRootPathStrict='/'
      // changeContent:修复前 remoteWithin('/') 对一切路径恒假 → 400;修复后域内放行
      const r = await fetch(`${base}/session/${sid}/changes/content?path=${encodeURIComponent('a.txt')}`, { headers: AUTH });
      assert.equal(r.status, 200, '远端根形态判界放行(修复前恒 400)');
      const b = (await r.json()) as { path: string; oldContent?: string; newContent: string };
      assert.equal(b.oldContent, 'head line\n', 'git show HEAD:a.txt 经通道');
      assert.equal(b.newContent, 'work line\n', '磁盘面 sftpRead /a.txt');
      // safeRels(discard paths 判界):修复前一切路径误 CHANGES_PATH 400
      const d = await fetch(`${base}/session/${sid}/changes/discard`, { method: 'POST', headers: AUTH, body: JSON.stringify({ paths: ['a.txt'] }) });
      assert.equal(d.status, 200, 'discard paths 判界放行');
      // restoreChange 判界:HEAD 在场 → checkout 落通道
      const s = await fetch(`${base}/session/${sid}/changes/restore`, { method: 'POST', headers: AUTH, body: JSON.stringify({ path: 'a.txt' }) });
      assert.equal(s.status, 200, 'restore 判界放行');
      const show = ch.execStarts.find((e) => e.cmd.includes('show'));
      assert.ok(show, 'show 落通道');
      assert.equal(show!.cwd, '/', 'exec cwd=远端根(/)');
      assert.equal(show!.cmd, `git -C '/' show HEAD:a.txt`, '命令形态 git -C / show HEAD:<rel>');
    });
  });

  test('⑧ 远程命令失败路径(M-5a):exitCode≠0 → fail 形状与本地 catch 对齐(stderr 摘要透出/全空落 git failed)', async () => {
    // 有 stderr:gitRemote err 摘要取 stderr 尾行(本地 execFile catch 的 stderr 面同源同形)
    const ch = fakeChannel(gitFs(), [{ match: (c) => c.includes('status'), exitCode: 128, stderr: 'fatal: not a git repository\n' }]);
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/changes`, { headers: AUTH });
      assert.equal(r.status, 500, 'CHANGES_STATUS 失败 → 500');
      const b = (await r.json()) as { error: { code: string; message: string } };
      assert.equal(b.error.code, 'CHANGES_STATUS', 'fail code 形状');
      assert.equal(b.error.message, 'fatal: not a git repository', 'stderr 去尾空白摘要(本地 catch 同形)');
      const st = ch.execStarts.find((e) => e.cmd.includes('status'));
      assert.ok(st, 'status 落通道');
      assert.equal(st!.cwd, BASE, 'exec cwd=远端路径');
    });
    // stdout/stderr 全空:msg 空串回落 'git failed'(本地 `msg || 'git failed'` 兜底同形)
    const ch2 = fakeChannel(gitFs(), [{ match: (c) => c.includes('status'), exitCode: 1 }]);
    await withDaemon(fakePool(['t1'], ch2), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/changes`, { headers: AUTH });
      assert.equal(r.status, 500);
      const b = (await r.json()) as { error: { code: string; message: string } };
      assert.equal(b.error.code, 'CHANGES_STATUS');
      assert.equal(b.error.message, 'git failed', '空输出回落常量文案(本地同兜底)');
    });
  });
});
