/**
 * file/tree 通道分发测试(Task 9,简报 Step 1「假 channel 注入 daemon」):假池结构面(T6 假件同款)
 * +假通道(内存远端 fs+exec 脚本)——GET /session/:id/tree(单层/搜索/跳过集/单层截断)、/file(文本/
 * 截断/二进制/目录标记/缺档/图片 base64/越界 404)、/app/file 远程 root、/workspace/files 索引面
 * 全部落通道断言(exec cwd=远端路径/check-ignore 经协议 exec/sftp 面远端 POSIX 路径);本地对照组
 * (同桩直跑本地 root)形状一致零漂移——daemon.file.test/daemon.test ⑫c/file-handlers.test 既有
 * 本地锚为另一重对照。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { RemoteChannel } from '../types';
import type { RemoteBackendPool } from './remote/backend-factory';

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

/** 内存远端 fs:dirs 显式声明+files 路径表;路径按 '/' 归一(远端 POSIX 面,禁本地 path API 同纪律) */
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
    readdir(p: string): string[] {
      if (lookup(p) !== 'dir') throw new Error(`not a directory: ${p}`);
      const prefix = p.replace(/\/+$/, '') === '' ? '/' : `${p.replace(/\/+$/, '')}/`;
      const names = new Set<string>();
      for (const d of dirs) if (d.startsWith(prefix)) names.add(d.slice(prefix.length).split('/')[0]);
      for (const f of files.keys()) if (f.startsWith(prefix)) names.add(f.slice(prefix.length).split('/')[0]);
      return [...names];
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
  exitCode?: number;
}

/** 假通道:内存 fs 承载 sftp 四面;exec 面留痕(cmd/cwd)+按注册脚本回放 stdout(顺序取首个命中;
 *  未命中=exit 0 空 stdout——gitIgnoredSet 等探测面静默空集)。unlinkCalls/readCalls 留痕供断言。 */
function fakeChannel(fsOpts: { dirs?: string[]; files?: Record<string, string | Buffer> }, execs: ExecScript[] = []): RemoteChannel & {
  execStarts: Array<{ cmd: string; cwd: string }>;
  unlinkCalls: string[];
  readCalls: string[];
} {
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
      if (script?.stdout !== undefined && script.stdout !== '' && onStream !== undefined) onStream('stdout', script.stdout);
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
    async sftpReaddir(p) {
      return rfs.readdir(p);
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

/** 假池:readyIds 视为已连(channelIfReady 同步取值——路由判定单点的消费面) */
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

/** 环境隔离(daemon.remote.test withDaemon 同款):PROJECTS_DIR+HOME 钉本用例 tmp,DATA_DIR 摘除 */
async function withDaemon<T>(
  pool: RemoteBackendPool & { close(): void },
  fn: (ctx: { daemon: GuiDaemon; base: string; tmp: string; newSession: (root: string) => Promise<string> }) => Promise<T>,
): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-file-remote-'));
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

const ROOT_URI = 'ssh://t1/home/u/proj';
const BASE = '/home/u/proj';
/** 假远端 fs 的 lookup 逐段验祖先(dirs 显式声明契约)——root 链祖先须全量在档 */
const ROOT_CHAIN = ['/', '/home', '/home/u', BASE];

/** file/tree 家族夹具:常规文件+跳过集成员(node_modules/dist/.git)+子树+截断/二进制/图片三态件 */
function treeFs(): { dirs: string[]; files: Record<string, string | Buffer> } {
  const big = 'A'.repeat(600 * 1024);
  const binfile = Buffer.alloc(64, 0); // 首 8KB 含 \0 → 二进制拒
  return {
    dirs: [...ROOT_CHAIN, `${BASE}/.git`, `${BASE}/src`, `${BASE}/src/sub`, `${BASE}/node_modules`, `${BASE}/dist`],
    files: {
      [`${BASE}/.hidden`]: 'h\n',
      [`${BASE}/readme.md`]: 'hello\n',
      [`${BASE}/big.bin`]: big,
      [`${BASE}/binfile`]: binfile,
      [`${BASE}/pic.png`]: Buffer.from('PNGDATA', 'utf8'),
      [`${BASE}/src/x.ts`]: 'export {};\n',
      [`${BASE}/src/sub/deep.ts`]: 'd\n',
      [`${BASE}/node_modules/junk.js`]: 'j\n',
      [`${BASE}/dist/out.js`]: 'o\n',
    },
  };
}

describe('daemon 远程 file/tree 通道分发(Task 9)', () => {
  test('① tree 单层:落通道 sftpReaddir+sftpStat 分型,跳过集/目录先序码点序/形状同本地', async () => {
    const ch = fakeChannel(treeFs());
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/tree`, { headers: AUTH });
      assert.equal(r.status, 200, '远程 tree 应 200');
      const b = (await r.json()) as { entries: Array<{ name: string; kind: string }>; truncated?: boolean };
      assert.deepEqual(b.entries, [
        { name: 'src', kind: 'dir' },
        { name: '.hidden', kind: 'file' },
        { name: 'big.bin', kind: 'file' },
        { name: 'binfile', kind: 'file' },
        { name: 'pic.png', kind: 'file' },
        { name: 'readme.md', kind: 'file' },
      ], '目录先序+同段码点序;node_modules/dist/.git 跳过集不枚举(同本地 IGNORED);图片件同样入列(单层列举面无图片特判,同本地)');
      assert.notEqual(b.truncated, true, '未触顶不带 truncated');

      const r2 = await fetch(`${base}/session/${sid}/tree?path=src`, { headers: AUTH });
      assert.equal(r2.status, 200);
      const b2 = (await r2.json()) as typeof b;
      assert.deepEqual(b2.entries, [
        { name: 'sub', kind: 'dir' },
        { name: 'x.ts', kind: 'file' },
      ], '子目录相对 path 落远端 POSIX 拼装');

      const miss = await fetch(`${base}/session/${sid}/tree?path=../outside`, { headers: AUTH });
      assert.equal(miss.status, 404, '.. 段归一越出根 → 远端 stat 不命中 404');
      const notDir = await fetch(`${base}/session/${sid}/tree?path=readme.md`, { headers: AUTH });
      assert.equal(notDir.status, 400, '非目录 400(同本地语义)');
    });
  });

  test('② tree 单层截断:>500 条 truncated=true 且裁到 500(排序面保序)', async () => {
    const files: Record<string, string | Buffer> = {};
    for (let i = 0; i < 600; i++) files[`${BASE}/f${String(i).padStart(4, '0')}.txt`] = 'x';
    const ch = fakeChannel({ dirs: [...ROOT_CHAIN, `${BASE}/.git`], files });
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const r = await fetch(`${base}/session/${sid}/tree`, { headers: AUTH });
      const b = (await r.json()) as { entries: unknown[]; truncated?: boolean };
      assert.equal(b.truncated, true, '超 500 单层截断标记');
      assert.equal(b.entries.length, 500, '裁尾保 500 条');
    });
  });

  test('③ tree ?query= 搜索:远程波次 walk 全层级+IGNORED 跳过+check-ignore 经协议 exec(argv 形态,忽略组殿后带标)', async () => {
    const ch = fakeChannel(
      {
        dirs: [...ROOT_CHAIN, `${BASE}/.git`, `${BASE}/ign-dir`, `${BASE}/dist`],
        files: {
          [`${BASE}/.gitignore`]: 'ign-dir/\n*.ignlog\n',
          [`${BASE}/needle-top.ts`]: 'x',
          [`${BASE}/ign-dir/needle-deep.ts`]: 'x',
          [`${BASE}/needle.ignlog`]: 'x',
          [`${BASE}/dist/needle-dist.ts`]: 'x',
        },
      },
      [{ match: (cmd) => cmd.includes('check-ignore'), stdout: 'ign-dir\0needle.ignlog\0', exitCode: 0 }],
    );
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const search = async (q: string): Promise<Array<{ path: string; ignored?: boolean }>> => {
        const r = await fetch(`${base}/session/${sid}/tree?query=${encodeURIComponent(q)}`, { headers: AUTH });
        assert.equal(r.status, 200);
        const b = (await r.json()) as { results: Array<{ path: string; ignored?: boolean }>; truncated?: boolean };
        assert.notEqual(b.truncated, true, '小 fixture 无截断');
        return b.results.map((x) => ({ path: x.path, ignored: x.ignored === true }));
      };
      assert.deepEqual(await search('needle'), [
        { path: 'needle-top.ts', ignored: false },
        { path: 'needle.ignlog', ignored: true },
      ], '非忽略先行,忽略文件殿后带标;dist 跳过集(needle-dist)不入索引');
      assert.deepEqual(await search('ign'), [
        { path: '.gitignore', ignored: false },
        { path: 'ign-dir', ignored: true },
        { path: 'needle.ignlog', ignored: true },
      ], '忽略目录单行带标,内容(needle-deep)不入索引(波次 BFS 忽略目录不入队)');

      const ci = ch.execStarts.find((e) => e.cmd.includes('check-ignore'));
      assert.ok(ci, 'check-ignore 落通道');
      assert.equal(ci!.cwd, BASE, 'exec cwd=远端路径');
      assert.equal(ci!.cmd, `git -C '${BASE}' check-ignore -z -- ign-dir .gitignore needle-top.ts needle.ignlog`,
        '命令形态精确锚(修复环 M-5d):-C 引用 cwd/-z NUL 解析面/路径 argv 裸形下达且序=波次枚举序');
    });
  });

  test('④ file 读:文本/截断 512KB/二进制 415/目录标记/缺档 404/图片 base64——截断语义逐字段同本地', async () => {
    const ch = fakeChannel(treeFs());
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const file = async (q: string): Promise<{ status: number; body: Record<string, unknown> }> => {
        const r = await fetch(`${base}/session/${sid}/file?path=${encodeURIComponent(q)}`, { headers: AUTH });
        return { status: r.status, body: (await r.json()) as Record<string, unknown> };
      };
      let resp = await file('readme.md');
      assert.equal(resp.status, 200);
      assert.equal(resp.body.content, 'hello\n', '文本内容经 sftpRead 回传');
      assert.equal(resp.body.path, `${BASE}/readme.md`, '回执 path=远端 POSIX 绝对路径');
      assert.equal(resp.body.truncated, undefined, '小文件不带 truncated');

      resp = await file('big.bin');
      assert.equal(resp.status, 200);
      assert.equal(resp.body.truncated, true, '>512KB 截断标记');
      assert.equal(resp.body.content, 'A'.repeat(512 * 1024), '截断恰 512KB(字节同本地 readFileBounded)');

      resp = await file('binfile');
      assert.equal(resp.status, 415, '首 8KB \\0 → 二进制拒(同本地)');
      assert.equal(resp.body.error, 'binary file');

      resp = await file('src');
      assert.equal(resp.status, 200);
      assert.equal(resp.body.type, 'directory', '目录路径 → directory 标记回执(同本地)');

      resp = await file('nope.txt');
      assert.equal(resp.status, 404, '缺档 404');

      resp = await file('../outside.txt');
      assert.equal(resp.status, 404, '.. 越界 → 远端读不命中 404');

      resp = await file('pic.png');
      assert.equal(resp.status, 200);
      assert.equal(resp.body.type, 'image', '图片扩展名 base64 预览分支落通道');
      assert.equal(resp.body.mime, 'image/png');
      assert.equal(resp.body.data, Buffer.from('PNGDATA', 'utf8').toString('base64'), '字节级 base64');
    });
  });

  test('⑤ /app/file 远程 root:全局草稿面同走通道;scope=data 恒本地数据目录不受路由影响', async () => {
    const ch = fakeChannel(treeFs());
    await withDaemon(fakePool(['t1'], ch), async ({ base }) => {
      const r = await fetch(`${base}/app/file?root=${encodeURIComponent(ROOT_URI)}&path=readme.md`, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { content?: string; path?: string };
      assert.equal(b.content, 'hello\n', 'app 级文件读落通道');
      assert.equal(b.path, `${BASE}/readme.md`);
    });
  });

  test('⑥ /workspace/files 远程索引:目录尾斜杠清单+跳过集对齐本地;gitIgnoredSet 经通道 status', async () => {
    const ch = fakeChannel(treeFs());
    await withDaemon(fakePool(['t1'], ch), async ({ base }) => {
      const r = await fetch(`${base}/workspace/files?root=${encodeURIComponent(ROOT_URI)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const b = (await r.json()) as { files: Array<{ path: string; mtime: number }>; dirs: string[] };
      assert.deepEqual(b.dirs, ['src/', 'src/sub/'], '目录清单尾斜杠逐层在档(BFS 序,同本地 workspace-files.test 锚);node_modules/.git/dist 跳过(WS_INDEX_SKIP 同集)');
      const paths = b.files.map((f) => f.path);
      assert.ok(paths.includes('readme.md') && paths.includes('src/x.ts') && paths.includes('src/sub/deep.ts'), '文件全层级(深度内)');
      assert.ok(!paths.some((p) => p.includes('node_modules') || p.startsWith('dist/')), '跳过集不入索引');
      assert.ok(paths.every((p) => !p.endsWith('/')), '文件项不带尾斜杠');
    });
  });

  test('⑦ 本地对照组零漂移:本地 root 会话 tree/file 走原路径(通道零调用)形状一致', async () => {
    const ch = fakeChannel(treeFs());
    await withDaemon(fakePool(['t1'], ch), async ({ base, tmp, newSession }) => {
      const localRoot = path.join(tmp, 'localproj');
      fs.mkdirSync(path.join(localRoot, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(localRoot, 'readme.md'), 'hello\n');
      fs.writeFileSync(path.join(localRoot, 'sub', 'x.ts'), 'export {};\n');
      fs.mkdirSync(path.join(localRoot, 'node_modules'));
      fs.writeFileSync(path.join(localRoot, 'node_modules', 'junk.js'), 'j\n');
      const sid = await newSession(localRoot);
      const tr = await fetch(`${base}/session/${sid}/tree`, { headers: AUTH });
      const tb = (await tr.json()) as { entries: Array<{ name: string; kind: string }> };
      assert.deepEqual(tb.entries, [
        { name: 'sub', kind: 'dir' },
        { name: 'readme.md', kind: 'file' },
      ], '本地 tree 跳过集/排序同形');
      const fr = await fetch(`${base}/session/${sid}/file?path=readme.md`, { headers: AUTH });
      const fb = (await fr.json()) as { content: string; path: string };
      assert.equal(fb.content, 'hello\n', '本地 file 内容一致');
      assert.equal(fb.path, path.resolve(localRoot, 'readme.md'), '本地回执 path=本地绝对路径(原语义)');
      assert.equal(ch.execStarts.length, 0, '本地会话零通道调用');
      assert.equal(ch.readCalls.length, 0, '本地会话零 sftp 调用');
    });
  });

  test('/app/tree root 寻址树（2026-12-09「侧栏本地和远程目录都能打开」）：ssh:// root 不绑会话走通道面,行形与会话树一致', async () => {
    const ch = fakeChannel(treeFs());
    await withDaemon(fakePool(['t1'], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI); // 远程会话在场不影响 /app/tree(不绑会话)——顺带证
      void sid;
      const r = await fetch(`${base}/app/tree?root=${encodeURIComponent(ROOT_URI)}`, { headers: AUTH });
      assert.equal(r.status, 200);
      const body = (await r.json()) as { entries: Array<{ name: string; kind: string }>; truncated?: boolean };
      const names = body.entries.map((e) => e.name).sort();
      assert.deepEqual(names, ['.hidden', 'big.bin', 'binfile', 'pic.png', 'readme.md', 'src']);
      assert.equal(body.entries.every((e) => 'abs' in e), false, '远程分支行不带 abs(v1 仅本地浏览面带)');
    });
  });

  test('⑧ 重启首读等远程重连落成：未连时 file/tree/app-file 走 ensure 等待(不再 404),落成即 200', async () => {
    // 2026-12-10 用户实测「一重启远程文件都不可达,切换会话才显示」:重启后 GUI 文件页签先于 SSH
    // 自动重连落成恢复——旧实现 sync 取不到 ready 通道就按本地路径处理 ssh:// root,首读必 404 且
    // 无重试。读面改为等 ensure(启动自动重连在飞即并流),连接落成首帧即内容
    const ch = fakeChannel(treeFs());
    let ready = false;
    const pool: RemoteBackendPool & { close(): void } = {
      isReady: () => ready,
      channelIfReady: () => (ready ? ch : undefined),
      async ensure() {
        await new Promise((r) => setTimeout(r, 120));
        ready = true;
        return ch;
      },
      release() {},
      close() {},
    };
    await withDaemon(pool, async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI); // 远程装配期不要求已连(2026-12-07 裁定)
      // R1 建席拉镜像钩子（2026-12-16 远程配置面 spec）：newSession 即消费首次 ensure(配置镜像拉取)——
      // 复位后验证文件读的 ensure 等待路径
      ready = false;
      assert.equal(ready, false, '前置：首读时远程未连');

      const fr = await fetch(`${base}/session/${sid}/file?path=${encodeURIComponent(`${BASE}/readme.md`)}`, { headers: AUTH });
      assert.equal(fr.status, 200, '未连首读等 ensure 落成后 200（不是 404 文件不存在）');
      assert.equal(((await fr.json()) as { content: string }).content, 'hello\n');

      ready = false; // 复位为未连,独立验证 tree 分支同等待
      const tr = await fetch(`${base}/session/${sid}/tree`, { headers: AUTH });
      assert.equal(tr.status, 200, '会话树未连同样等待重连');
      assert.ok(((await tr.json()) as { entries: Array<{ name: string }> }).entries.some((e) => e.name === 'readme.md'));

      ready = false; // /app/file(欢迎页/全局文件页签)同等待
      const ar = await fetch(`${base}/app/file?root=${encodeURIComponent(ROOT_URI)}&path=${encodeURIComponent(`${BASE}/readme.md`)}`, { headers: AUTH });
      assert.equal(ar.status, 200, 'app 级文件读未连同样等待重连');
      assert.equal(((await ar.json()) as { content: string }).content, 'hello\n');
    });
  });

  test('⑨ 远程不可达：读面 503 明示连接态(不再把 ssh:// root 当本地路径报 404 文件不存在)', async () => {
    const ch = fakeChannel(treeFs());
    await withDaemon(fakePool([], ch), async ({ base, newSession }) => {
      const sid = await newSession(ROOT_URI);
      const fr = await fetch(`${base}/session/${sid}/file?path=${encodeURIComponent(`${BASE}/readme.md`)}`, { headers: AUTH });
      assert.equal(fr.status, 503, 'ensure 失败 → 503（连接态不可用）,不是 404');
      assert.equal(((await fr.json()) as { error: string }).error, 'remote host not connected');
      const tr = await fetch(`${base}/session/${sid}/tree`, { headers: AUTH });
      assert.equal(tr.status, 503);
      const ar = await fetch(`${base}/app/tree?root=${encodeURIComponent(ROOT_URI)}`, { headers: AUTH });
      assert.equal(ar.status, 503);
    });
  });
});
