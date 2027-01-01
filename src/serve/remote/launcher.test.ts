/**
 * launcher 集成测试(Task 6,spec §5 拉起与生命周期)。裁定(控制器 2026-12-04 测试 ⑤):内存
 * ssh2 server 的 exec script 回放做不了双向 stdio 协议——本测改用「假 ssh2 Client 壳 + 真协议
 * 会话两端都在进程内」:假壳只实现 launcher 消费的三面(exec/sftp/shell 拒绝),exec 按命令形态
 * 分发(部署探测回放 / mv 真换名 / 拉起命令 spawn 真 node server 子进程,stdio pipe 对接协议
 * 会话),跳过 ssh2 传输层。server 本体用 esbuild 现场打包 main.ts 到临时目录(自含,不依赖
 * dist-remote 构建产物;bundle 内容即部署上传内容,deploy 语义由 deployer.test 单测把守)。
 * 覆盖:首装全链(部署落档→拉起→hello 握手→exec 往返)/ 二次拉起秒级跳过(零重传)/ hello
 * 版本漂移明确报错 / 登录 shell 噪音行容忍 / execKill 经协议收割 / close 收口(server 随之退出) /
 * 通道 sftp 面直读部署产物 / bundle 缺失中文报错。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import * as crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as ssh2 from 'ssh2';
import { createLauncher, launchCommand } from './launcher';
import { ensureDeployed } from './deployer';

/** 编译源锚:dist/serve/remote/launcher.test.js → 仓根 src/serve/remote/server/main.ts。 */
const SERVER_MAIN_TS = path.resolve(__dirname, '..', '..', '..', 'src', 'serve', 'remote', 'server', 'main.ts');
const ARCHIVE_VERSION = '6.0.0-launcher-test';

/** esbuild 现场打包 server(进程内单飞共享;产物独立临时目录,不触碰仓内 dist-remote)。 */
let bundleP: Promise<{ bundleDir: string; sha256: string }> | undefined;
function bundleServer(): Promise<{ bundleDir: string; sha256: string }> {
  bundleP ??= (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-bundle-'));
    const outfile = path.join(dir, 'server.cjs');
    await esbuild.build({
      entryPoints: [SERVER_MAIN_TS],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      sourcemap: false,
      minify: false,
      logLevel: 'silent',
    });
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outfile)).digest('hex');
    fs.writeFileSync(path.join(dir, 'remote-server.version'), JSON.stringify({ version: ARCHIVE_VERSION, sha256, protocol: 1 }) + '\n', 'utf8');
    return { bundleDir: dir, sha256 };
  })();
  return bundleP;
}

/** 探测/回放类 exec 的单发流(simpleStream):写定 stdout/stderr,微任务内按序发 data→exit→close。 */
function simpleStream(o: { stdout?: string; stderr?: string; code: number }): unknown {
  const s = new EventEmitter() as EventEmitter & { stderr: EventEmitter; write(d: string): boolean; end(): void; close(): void; signal(n: string): void };
  s.stderr = new EventEmitter();
  s.write = () => true;
  s.end = () => {};
  s.close = () => {};
  s.signal = () => {};
  queueMicrotask(() => {
    if (o.stdout !== undefined) s.emit('data', Buffer.from(o.stdout, 'utf8'));
    if (o.stderr !== undefined) s.stderr.emit('data', Buffer.from(o.stderr, 'utf8'));
    s.emit('exit', o.code);
    s.emit('close');
  });
  return s;
}

/** 拉起命令的子进程流(childStream):child stdio 双向对接协议会话(write→stdin;stdout→data;
 *  stderr→.stderr;exit/close 转发——server 退出即会话断链)。noise:hello 前注入的登录 shell 噪音。 */
function childStream(child: ChildProcess, noise?: string): unknown {
  const s = new EventEmitter() as EventEmitter & { stderr: EventEmitter; write(d: string): boolean; end(): void; close(): void; signal(n: string): void };
  s.stderr = new EventEmitter();
  s.write = (d: string) => {
    child.stdin!.write(d);
    return true;
  };
  s.end = () => child.stdin!.end();
  s.close = () => {
    try {
      child.stdin!.end();
    } catch {
      /* 已断 */
    }
  };
  s.signal = () => {};
  if (noise !== undefined) queueMicrotask(() => s.emit('data', Buffer.from(noise, 'utf8')));
  child.stdout!.on('data', (c: Buffer) => s.emit('data', c));
  child.stdout!.on('end', () => s.emit('end'));
  child.stderr!.on('data', (c: Buffer) => s.stderr.emit('data', c));
  child.on('exit', (code) => s.emit('exit', code));
  child.on('close', () => {
    s.emit('end');
    s.emit('close');
  });
  return s;
}

/** 真 fs 假 SFTP(远程机=临时目录;mkdir recursive 简化——deployer/launcher 逐级 mkdir 语义照样走)。 */
function fakeSftp(): ssh2.SFTPWrapper {
  const s = new EventEmitter() as unknown as ssh2.SFTPWrapper;
  const cbk = <T>(fn: () => T, cb: (err: Error | undefined, v?: T) => void): void => {
    queueMicrotask(() => {
      try {
        cb(undefined, fn());
      } catch (e) {
        cb(e instanceof Error ? e : new Error(String(e)));
      }
    });
  };
  (s as unknown as { readFile(p: string, cb: (e: Error | undefined, b?: Buffer) => void): void }).readFile = (p, cb) =>
    cbk(() => fs.readFileSync(p), cb as never);
  (s as unknown as { writeFile(p: string, d: Buffer, cb: (e?: Error) => void): void }).writeFile = (p, d, cb) =>
    cbk(() => fs.writeFileSync(p, d), cb as never);
  // stat 回调形态对齐 ssh2 Stats(isDirectory 为方法)——deployConnOf.sftpStat 以 st.isDirectory() 消费
  (s as unknown as { stat(p: string, cb: (e: Error | undefined, st?: { isDirectory(): boolean }) => void): void }).stat = (p, cb) =>
    cbk(() => {
      const st = fs.statSync(p);
      return { isDirectory: () => st.isDirectory() };
    }, cb as never);
  (s as unknown as { mkdir(p: string, cb: (e?: Error) => void): void }).mkdir = (p, cb) =>
    cbk(() => fs.mkdirSync(p, { recursive: true }), cb as never);
  (s as unknown as { readdir(p: string, cb: (e: Error | undefined, list?: Array<{ filename: string }>) => void): void }).readdir = (p, cb) =>
    cbk(() => fs.readdirSync(p).map((f) => ({ filename: f })), cb as never);
  (s as unknown as { unlink(p: string, cb: (e?: Error) => void): void }).unlink = (p, cb) =>
    cbk(() => fs.rmSync(p, { force: true }), cb as never);
  return s;
}

/** 假 ssh2 Client 壳:launcher 只消费 exec/sftp(RawChannel.openPty 消费 shell——假壳拒绝)。
 *  exec 按命令形态分发(头注);launchVersionOverride 模拟部署与拉起版本漂移;launchNoise 注入
 *  hello 前噪音;sftpWrites 记录写面路径(跳过断言用)。 */
function fakeClient(opts: { home: string; launchVersionOverride?: string; launchNoise?: string }): {
  client: ssh2.Client;
  sftpWrites: string[];
  launchedChildren: ChildProcess[];
} {
  const home = opts.home;
  const sftpWrites: string[] = [];
  const launchedChildren: ChildProcess[] = [];
  const client = {
    exec: (cmd: string, cb: (err: Error | undefined, stream: unknown) => void) => {
      // 部署探测:bash -lc 'printf "SUNX_HOME=%s\n" "$HOME"; node --version'
      if (cmd.includes('SUNX_HOME=')) {
        cb(undefined, simpleStream({ stdout: `SUNX_HOME=${home}\nv24.0.0\n`, code: 0 }));
        return;
      }
      // 部署换装:mv -f '<new>' '<server>'(真换名)
      const mv = /^mv -f '(.*)' '(.*)'$/.exec(cmd);
      if (mv !== null) {
        try {
          fs.renameSync(mv[1]!, mv[2]!);
          cb(undefined, simpleStream({ code: 0 }));
        } catch (e) {
          cb(undefined, simpleStream({ stderr: String(e), code: 1 }));
        }
        return;
      }
      // 拉起:spawn 真 node server.cjs(deployed 产物;版本 env 与命令注入值同源)
      if (cmd.includes('server.cjs')) {
        assert.ok(cmd.startsWith('env SUNSHINEX_REMOTE_VERSION='), `拉起命令版本前缀形态不符:${cmd}`);
        // 2026-12-08 自动安装:PATH 前置守卫(自装 node 目录在才 export)+ exec node
        assert.ok(cmd.includes(`bash -lc '[ -d "$HOME/.sunshinex/node/bin" ] && export PATH="$HOME/.sunshinex/node/bin:$PATH"; exec node ~/.sunshinex/remote/server.cjs'`), `拉起命令形态不符:${cmd}`);
        const version = opts.launchVersionOverride ?? /SUNSHINEX_REMOTE_VERSION='([^']*)'/.exec(cmd)?.[1] ?? '';
        const serverPath = path.join(home, '.sunshinex', 'remote', 'server.cjs');
        const child = spawn(process.execPath, [serverPath], {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, SUNSHINEX_REMOTE_VERSION: version },
        });
        launchedChildren.push(child);
        cb(undefined, childStream(child, opts.launchNoise));
        return;
      }
      cb(undefined, simpleStream({ code: 0 }));
    },
    sftp: (cb: (err: Error | undefined, s: ssh2.SFTPWrapper) => void) => {
      cb(undefined, fakeSftp());
    },
    shell: (_opts: unknown, cb: (err: Error | undefined) => void) => cb(new Error('fixture: pty not implemented')),
  };
  return { client: client as unknown as ssh2.Client, sftpWrites, launchedChildren };
}

/** 假 SFTP 的 writeFile 记账挂在 client 外壳(跳过断言读它)。 */
function withSftpWriteTracking(c: ReturnType<typeof fakeClient>): ReturnType<typeof fakeClient> {
  const orig = (c.client as unknown as { sftp: (cb: (err: Error | undefined, s: ssh2.SFTPWrapper) => void) => void }).sftp;
  (c.client as unknown as { sftp: (cb: (err: Error | undefined, s: ssh2.SFTPWrapper) => void) => void }).sftp = (cb) => {
    orig((err, s) => {
      const inner = s as unknown as { writeFile: (p: string, d: Buffer, cb2: (e?: Error) => void) => void };
      const origWrite = inner.writeFile;
      inner.writeFile = (p, d, cb2) => {
        c.sftpWrites.push(p);
        origWrite(p, d, cb2);
      };
      cb(err, s);
    });
  };
  return c;
}

test('① 首装全链:部署落档→拉起→hello 握手→exec 往返(真 server 子进程)→sftp 面直读', async () => {
  const { bundleDir } = await bundleServer();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-home-'));
  const fc = fakeClient({ home });
  const launcher = createLauncher({ bundleDir });
  const channel = await launcher(fc.client);
  try {
    // 部署落档断言:server.cjs 与 version 档在远程布局位
    const serverPath = path.join(home, '.sunshinex', 'remote', 'server.cjs');
    assert.ok(fs.existsSync(serverPath), '首装后远程 server.cjs 在位');
    const manifest = JSON.parse(fs.readFileSync(path.join(home, '.sunshinex', 'remote', 'version'), 'utf8')) as { version: string };
    assert.equal(manifest.version, ARCHIVE_VERSION);

    // exec 往返:server 按其自身平台 shell 解析(与测试同机),命令面按平台分支
    const started = await channel.execStart({ cmd: 'echo hello-launcher', cwd: home });
    assert.match(started.execId, /^e-\d+$/);
    const chunks: string[] = [];
    const r = await channel.execWait(started.execId, (_s, c) => chunks.push(c));
    assert.equal(r.exitCode, 0);
    assert.ok(chunks.join('').includes('hello-launcher'), `echo 输出经协议回传:${chunks.join('')}`);

    // 通道 sftp 面:直读部署产物(内容=esbuild bundle 原文)
    const roundtrip = await channel.sftpRead(serverPath);
    assert.ok(roundtrip.length > 1000, 'sftpRead 读回 server.cjs 全文');
    const st = await channel.sftpStat(path.join(home, '.sunshinex', 'remote'));
    assert.ok(st !== null && st.isDirectory, 'sftpStat 目录判定');
  } finally {
    channel.close();
    for (const c of fc.launchedChildren) {
      try {
        c.kill('SIGKILL');
      } catch {
        /* 已退 */
      }
    }
  }
});

test('② 二次拉起秒级跳过:版本档三键对齐,零重传(同 client 复用)', async () => {
  const { bundleDir } = await bundleServer();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-home-'));
  const fc = withSftpWriteTracking(fakeClient({ home }));
  const launcher = createLauncher({ bundleDir });
  const ch1 = await launcher(fc.client);
  ch1.close();
  const uploadsAfterFirst = fc.sftpWrites.filter((p) => p.endsWith('server.cjs.new')).length;
  assert.equal(uploadsAfterFirst, 1, '首装恰好一次上传');
  const ch2 = await launcher(fc.client);
  try {
    const uploadsAfterSecond = fc.sftpWrites.filter((p) => p.endsWith('server.cjs.new')).length;
    assert.equal(uploadsAfterSecond, 1, '二次拉起秒级跳过(零重传)');
  } finally {
    ch2.close();
    for (const c of fc.launchedChildren) {
      try {
        c.kill('SIGKILL');
      } catch {
        /* 已退 */
      }
    }
  }
});

test('③ hello 版本漂移明确报错(拉起 env 与部署 manifest 不符 → 拒建)', async () => {
  const { bundleDir } = await bundleServer();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-home-'));
  const fc = fakeClient({ home, launchVersionOverride: '0.0.0-other' });
  const launcher = createLauncher({ bundleDir });
  await assert.rejects(launcher(fc.client), /does not match the deployment.*expected 6\.0\.0-launcher-test.*got 0\.0\.0-other/);
});

test('④ 登录 shell 噪音行(hello 前注入)被容忍,握手照常落地', async () => {
  const { bundleDir } = await bundleServer();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-home-'));
  const fc = fakeClient({ home, launchNoise: 'You have new mail.\n' });
  const launcher = createLauncher({ bundleDir });
  const channel = await launcher(fc.client);
  try {
    const started = await channel.execStart({ cmd: 'echo noise-ok', cwd: home });
    const r = await channel.execWait(started.execId);
    assert.equal(r.exitCode, 0, '噪音容忍后 exec 面照常');
  } finally {
    channel.close();
    for (const c of fc.launchedChildren) {
      try {
        c.kill('SIGKILL');
      } catch {
        /* 已退 */
      }
    }
  }
});

test('⑤ execKill 经协议收割:长跑命令被杀 settle(不悬挂)', async () => {
  const { bundleDir } = await bundleServer();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-home-'));
  const fc = fakeClient({ home });
  const channel = await createLauncher({ bundleDir })(fc.client);
  try {
    const long = process.platform === 'win32' ? 'ping -n 60 127.0.0.1' : 'sleep 60';
    const started = await channel.execStart({ cmd: long, cwd: home });
    const waitP = channel.execWait(started.execId);
    await channel.execKill(started.execId, 'SIGKILL');
    const r = await waitP;
    assert.ok(r.exitCode !== 0 || r.aborted === true, `被杀退出码非零/带 abort 标(实得 ${JSON.stringify(r)})`);
  } finally {
    channel.close();
    for (const c of fc.launchedChildren) {
      try {
        c.kill('SIGKILL');
      } catch {
        /* 已退 */
      }
    }
  }
});

test('⑥ close() 收口:server 子进程随 stdin EOF 退出(生命周期挂连接)', async () => {
  const { bundleDir } = await bundleServer();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-home-'));
  const fc = fakeClient({ home });
  const channel = await createLauncher({ bundleDir })(fc.client);
  assert.equal(fc.launchedChildren.length, 1);
  const child = fc.launchedChildren[0]!;
  channel.close();
  // stdin EOF → server shutdown(0);exit 事件 5s 窗内到达(先于监听挂载已退出也算真——close 语义已兑现)
  const exited = await new Promise<boolean>((ok) => {
    if (child.exitCode !== null) return ok(true);
    const t = setTimeout(() => ok(false), 5000);
    t.unref?.();
    child.once('exit', () => ok(true));
  });
  assert.ok(exited, 'close 后 server 子进程退出');
});

test('⑦ bundle 缺失报错(bundleDir 无产物 → pnpm bundle:remote 指引)', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-empty-'));
  const launcher = createLauncher({ bundleDir: empty });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-launcher-home-'));
  const fc = fakeClient({ home });
  await assert.rejects(launcher(fc.client), /server bundle missing.*pnpm bundle:remote/);
});

test('⑧ launchCommand 形态锚:env 版本前缀 + PATH 前置守卫 + bash -lc exec node(禁 PTY 由裸 exec 保证)', () => {
  const cmd = launchCommand('1.2.3');
  assert.ok(cmd.startsWith(`env SUNSHINEX_REMOTE_VERSION='1.2.3' bash -lc`), cmd);
  // 2026-12-08 自动安装:自装 node 目录守卫前置(目录缺=空操作,登录 PATH 零改动)
  assert.ok(cmd.includes(`'[ -d "$HOME/.sunshinex/node/bin" ] && export PATH="$HOME/.sunshinex/node/bin:$PATH"; exec node ~/.sunshinex/remote/server.cjs'`), cmd);
  // 版本值带单引号的极端形态经 shq 转义不破命令
  assert.ok(launchCommand(`a'b`).includes(`'a'\\''b'`));
  // ensureDeployed 直接 import 锚(部署语义单测在 deployer.test,此处只锚装配面引用真实存在)
  assert.ok(typeof ensureDeployed === 'function');
});
