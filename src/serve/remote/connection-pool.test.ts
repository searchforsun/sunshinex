/**
 * 连接池测试(spec §4 连接池 + RemoteChannel 面):真 ssh2 Client 连内存 ssh2 夹具
 * (testkit/memory-ssh-server),覆盖 ensure 复用单 Client/引用计数/release 闲置窗/isReady/
 * stateOf/TOFU 指纹/归一化中文错误(握手超时三分支)/断线退避重连/launcher 缝/SFTP 面
 * (sftpFactory 假件缝)。全部回环,零真外连、零真 sshd。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { startMemorySshServer } from './testkit/memory-ssh-server';
import { ConnectionPool } from './connection-pool';
import type { RemoteChannel } from '../../types';
import { HostStore } from './host-store';

/** 测试档参数:短超时/短闲置窗/快退避——生产缺省值(pool 内 15s×3/60s/1s-30s)在测试里太慢 */
const POOL_OPTS = {
  readyTimeoutMs: 3000,
  keepaliveIntervalMs: 1000,
  keepaliveCountMax: 3,
  idleCloseMs: 80,
  retryBaseMs: 40,
  retryMaxMs: 120,
};

function sleep(ms: number): Promise<void> {
  return new Promise((ok) => setTimeout(ok, ms));
}

function tmpStoreFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-pool-'));
  return path.join(dir, 'remote-hosts.json');
}

async function addHost(store: HostStore, port: number): Promise<string> {
  const host = store.add({ name: 't', host: 't@127.0.0.1', port, auth: 'password', password: 't', enabled: true });
  return host.id;
}

/** 内存 SFTP 假件(读写表):只实现 RemoteChannel sftp 面用到的基础原语;父目录逐级 mkdir
 *  由 RemoteChannel.sftpWrite 自己做——假件故意不自动建父目录,逼真路径被测到。 */
interface FakeSftp {
  files: Map<string, Buffer>;
  dirs: Set<string>;
}
function fakeSftpFactory(): { factory: NonNullable<ConstructorParameters<typeof ConnectionPool>[1]>['sftpFactory']; backend: FakeSftp } {
  const backend: FakeSftp = { files: new Map(), dirs: new Set(['/']) };
  const norm = (p: string): string => (p.startsWith('/') ? p : `/${p}`);
  const parentOf = (p: string): string => {
    const i = p.lastIndexOf('/');
    return i <= 0 ? '/' : p.slice(0, i);
  };
  const factory = async (): Promise<unknown> => ({
    readFile(p: string, cb: (err: Error | undefined, buf: Buffer) => void): void {
      const f = backend.files.get(norm(p));
      if (f === undefined) return cb(new Error(`no such file: ${p}`), undefined as unknown as Buffer);
      cb(undefined, Buffer.from(f));
    },
    writeFile(p: string, data: Buffer, cb: (err?: Error) => void): void {
      backend.files.set(norm(p), Buffer.from(data));
      cb();
    },
    stat(p: string, cb: (err: Error | undefined, st: { isDirectory(): boolean }) => void): void {
      if (backend.files.has(norm(p))) return cb(undefined, { isDirectory: () => false });
      if (backend.dirs.has(norm(p))) return cb(undefined, { isDirectory: () => true });
      cb(new Error(`no such file: ${p}`), undefined as unknown as { isDirectory(): boolean });
    },
    readdir(p: string, cb: (err: Error | undefined, list: Array<{ filename: string }>) => void): void {
      const dir = norm(p);
      if (!backend.dirs.has(dir)) return cb(new Error(`no such dir: ${p}`), []);
      const names = new Set<string>();
      for (const f of backend.files.keys()) {
        const parent = parentOf(f);
        if (parent === dir) names.add(f.slice(dir === '/' ? 1 : dir.length + 1));
      }
      for (const d of backend.dirs) {
        const parent = parentOf(d);
        if (parent === dir) names.add(d.slice(dir === '/' ? 1 : dir.length + 1));
      }
      cb(undefined, [...names].map((filename) => ({ filename })));
    },
    unlink(p: string, cb: (err?: Error) => void): void {
      if (!backend.files.has(norm(p))) return cb(new Error(`no such file: ${p}`));
      backend.files.delete(norm(p));
      cb();
    },
    mkdir(p: string, cb: (err?: Error) => void): void {
      backend.dirs.add(norm(p));
      cb();
    },
  });
  return { factory: factory as NonNullable<ConstructorParameters<typeof ConnectionPool>[1]>['sftpFactory'], backend };
}

test('ensure → exec 面:exitCode 0/stdout 回放,cmd 带 cwd 组合;连接复用单 Client(引用计数)', async () => {
  const srv = await startMemorySshServer([{ stdout: 'hi\n', exit: 0 }, { stdout: 'yo\n', exit: 2 }]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    const ch = await pool.ensure(id);
    assert.equal(pool.isReady(id), true);
    // 并发二次 ensure:复用同一 Client(夹具存活连接数恒 1)
    const ch2 = await pool.ensure(id);
    assert.equal(pool.stateOf(id)!.refs, 2);
    assert.equal(srv.clientCount(), 1, '每 hostId 至多 1 条连接');
    assert.equal(ch, ch2, '同 host 的 channel 是同一实例');
    // exec 面:cwd 组合进命令行 + 流回放 + exit 透传
    const chunks: Array<{ stream: string; chunk: string }> = [];
    const { execId } = await ch.execStart({ cmd: 'echo hi', cwd: '/tmp/w' });
    const r1 = await ch.execWait(execId, (stream, chunk) => chunks.push({ stream, chunk }));
    assert.deepEqual(r1, { exitCode: 0 });
    assert.equal(srv.execs[0]!.command.includes('echo hi'), true);
    assert.equal(srv.execs[0]!.command.includes('/tmp/w'), true, 'cwd 以 cd 前缀组合进命令行');
    assert.deepEqual(chunks, [{ stream: 'stdout', chunk: 'hi\n' }]);
    // 第二次 exec:引用计数不变(2),步进回放取下一步
    const { execId: e2 } = await ch.execStart({ cmd: 'echo yo', cwd: '/tmp/w' });
    const r2 = await ch.execWait(e2);
    assert.deepEqual(r2, { exitCode: 2 });
    assert.equal(pool.stateOf(id)!.refs, 2);
    // release ×2:归零仍在闲置窗,isReady 仍真;close 后假
    pool.release(id);
    pool.release(id);
    assert.equal(pool.stateOf(id)!.refs, 0);
    assert.equal(pool.isReady(id), true, '闲置窗内连接不拆');
    pool.close();
    assert.equal(pool.isReady(id), false);
  } finally {
    pool.close();
    await srv.close();
  }
});

test('release 归零闲置到期自动收线(idleCloseMs 注入短窗)', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const pool = new ConnectionPool(store, { ...POOL_OPTS, idleCloseMs: 60 });
  try {
    await pool.ensure(id);
    pool.release(id);
    assert.equal(pool.isReady(id), true, '刚 release 仍在闲置窗');
    await sleep(250);
    assert.equal(pool.isReady(id), false, '闲置到期收线');
    assert.equal(srv.clientCount(), 0, 'Client 已断开');
    assert.equal(pool.stateOf(id)!.state, 'idle');
  } finally {
    pool.close();
    await srv.close();
  }
});

test('TOFU:首连记录指纹进档案;指纹一致重连通过;指纹变化拒连(中文文案)', async () => {
  const srv1 = await startMemorySshServer([]);
  const file = tmpStoreFile();
  const store = new HostStore(file);
  const id = await addHost(store, srv1.port);
  const pool1 = new ConnectionPool(store, POOL_OPTS);
  try {
    await pool1.ensure(id);
    const fp = store.get(id)!.hostKeyFingerprint;
    assert.match(fp ?? '', /^sha256:[0-9a-f]{64}$/, '首连 TOFU 记录 sha256 指纹');
    pool1.close();
    // 新实例同 host key(夹具固定 key):指纹一致 → 连接通过
    const srv2 = await startMemorySshServer([]);
    const pool2 = new ConnectionPool(store, POOL_OPTS);
    try {
      store.update(id, { port: srv2.port });
      await pool2.ensure(id);
      assert.equal(pool2.isReady(id), true, '指纹一致重连通过');
      pool2.close();
      // 指纹被换 → 拒连(中文文案点名指纹变化)
      const tampered = 'sha256:' + '0'.repeat(64);
      store.update(id, { hostKeyFingerprint: tampered });
      const pool3 = new ConnectionPool(store, POOL_OPTS);
      try {
        await assert.rejects(pool3.ensure(id), /指纹变化.*拒连|host key/, '指纹变化必须拒连');
        assert.equal(pool3.isReady(id), false);
      } finally {
        pool3.close();
      }
    } finally {
      pool2.close();
      await srv2.close();
    }
  } finally {
    pool1.close();
    await srv1.close();
  }
});

test('归一化连接错误:握手超时分支(黑洞 TCP)与连接拒绝分支(端口关闭)', async () => {
  const store = new HostStore(tmpStoreFile());
  const pool = new ConnectionPool(store, { ...POOL_OPTS, readyTimeoutMs: 500 });
  try {
    // 黑洞:TCP 三次握手成功但永不出 SSH banner → ssh2 握手超时
    const blackhole = net.createServer((sock) => { sock.resume(); sock.on('error', () => { /* 静默 */ }); });
    const bhPort = await new Promise<number>((ok) => blackhole.listen(0, '127.0.0.1', () => {
      ok((blackhole.address() as net.AddressInfo).port);
    }));
    const id1 = await addHost(store, bhPort);
    try {
      await assert.rejects(pool.ensure(id1), /handshake timed out/, '黑洞必须落握手超时分支');
    } finally {
      await new Promise<void>((ok) => blackhole.close(() => ok()));
    }
    // 端口关闭:ECONNREFUSED → 归一化通用分支(en 规范串带原始原因)
    const dead = await startMemorySshServer([]);
    const deadPort = dead.port;
    await dead.close();
    const id2 = await addHost(store, deadPort);
    await assert.rejects(pool.ensure(id2), /SSH connection failed/, '端口关闭走归一化通用分支');
    assert.equal(pool.isReady(id2), false);
    assert.equal(pool.stateOf(id2)!.state, 'error', '失败态外窥');
  } finally {
    pool.close();
  }
});

test('档案缺席/禁用:ensure 归一化拒绝', async () => {
  const store = new HostStore(tmpStoreFile());
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    await assert.rejects(pool.ensure('no-such-id'), /profile not found/);
    const id = store.add({ name: 'off', host: 't@127.0.0.1', port: 1, auth: 'password', password: 't', enabled: false }).id;
    await assert.rejects(pool.ensure(id), /is disabled/);
  } finally {
    pool.close();
  }
});

test('断线退避重连:server 拆线后按退避自动重连新端口(store 档案热更生效)', async () => {
  const srvA = await startMemorySshServer([{ stdout: 'a\n', exit: 0 }]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srvA.port);
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    await pool.ensure(id);
    await srvA.close(); // 拆线:连接层错误
    await assert.ok(await (async () => {
      for (let i = 0; i < 50; i++) {
        await sleep(20);
        if (pool.isReady(id) !== true) return true; // 300ms 内离开 ready
      }
      return false;
    })(), '拆线后 isReady 翻假');
    // 换新端口(同 host key 固定),档案热更;退避重连(40ms 起)应自愈
    const srvB = await startMemorySshServer([{ stdout: 'b\n', exit: 0 }]);
    try {
      store.update(id, { port: srvB.port });
      const deadline = Date.now() + 3000;
      while (!pool.isReady(id) && Date.now() < deadline) await sleep(20);
      assert.equal(pool.isReady(id), true, '退避重连自愈到新 server');
      const ch = await pool.ensure(id);
      const { execId } = await ch.execStart({ cmd: 'echo b', cwd: '/tmp' });
      assert.deepEqual(await ch.execWait(execId), { exitCode: 0 });
    } finally {
      await srvB.close();
    }
  } finally {
    pool.close();
    void srvA;
  }
});

test('keyboard-interactive 回退:password 形态在 password 被拒的服务器上经 KI 自愈连接', async () => {
  const srv = await startMemorySshServer([{ stdout: 'ki\n', exit: 0 }], { rejectPassword: true });
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    await pool.ensure(id); // password 被拒 → tryKeyboard + keyboard-interactive 事件回填口令
    assert.equal(pool.isReady(id), true);
    const ch = await pool.ensure(id);
    const { execId } = await ch.execStart({ cmd: 'echo ki', cwd: '/tmp' });
    assert.deepEqual(await ch.execWait(execId), { exitCode: 0 });
  } finally {
    pool.close();
    await srv.close();
  }
});

test('launcher 缝:注入的自造 channel 原样成为 ensure 产物(部署器可插拔)', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const stub: RemoteChannel = {
    execStart: async () => ({ execId: 'stub' }),
    execWait: async () => ({ exitCode: 0 }),
    execKill: async () => { /* stub */ },
    sftpRead: async () => Buffer.alloc(0),
    sftpWrite: async () => { /* stub */ },
    sftpStat: async () => null,
    sftpReaddir: async () => [],
    sftpUnlink: async () => { /* stub */ },
    openPty: async () => { throw new Error('stub'); },
    close: () => { /* stub */ },
  };
  const pool = new ConnectionPool(store, { ...POOL_OPTS, launcher: async () => stub });
  try {
    const ch = await pool.ensure(id);
    assert.equal(ch, stub, 'launcher 产物直通');
    pool.close();
  } finally {
    pool.close();
    await srv.close();
  }
});

test('SFTP 面(假件缝):sftpWrite 逐级建父目录/读回/stat 缺档 null/readdir/unlink', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const { factory, backend } = fakeSftpFactory();
  const pool = new ConnectionPool(store, { ...POOL_OPTS, sftpFactory: factory });
  try {
    const ch = await pool.ensure(id);
    const payload = Buffer.from('hello sftp');
    await ch.sftpWrite('/a/b/c.txt', payload); // 假件不自动建父目录——逐级 mkdir 必须发生在 channel 内
    assert.equal(await ch.sftpRead('/a/b/c.txt').then((b) => b.toString('utf8')), 'hello sftp');
    assert.deepEqual(await ch.sftpStat('/a/b/c.txt'), { isDirectory: false });
    assert.equal(await ch.sftpStat('/a/b/none'), null, '缺档回 null');
    assert.ok(backend.dirs.has('/a') && backend.dirs.has('/a/b'), '父目录逐级 mkdir 落表');
    const names = await ch.sftpReaddir('/a/b');
    assert.deepEqual(names, ['c.txt']);
    await ch.sftpUnlink('/a/b/c.txt');
    assert.equal(backend.files.has('/a/b/c.txt'), false);
    assert.equal(await ch.sftpStat('/a/b/c.txt'), null);
  } finally {
    pool.close();
    await srv.close();
  }
});

test('SFTP stat 错类区分(D135⑥):缺席(ENOENT 族)=null 单义,他错(权限拒绝)上抛不吞', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const factory = async (): Promise<unknown> => ({
    readFile(_p: string, cb: (err: Error | undefined, buf: Buffer) => void): void {
      cb(new Error('Permission denied'), undefined as unknown as Buffer);
    },
    writeFile(_p: string, _data: Buffer, cb: (err?: Error) => void): void { cb(); },
    stat(p: string, cb: (err: Error | undefined, st: { isDirectory(): boolean }) => void): void {
      if (p === '/absent.txt') return cb(new Error('No such file or directory'), undefined as unknown as { isDirectory(): boolean });
      cb(new Error('Permission denied'), undefined as unknown as { isDirectory(): boolean });
    },
    readdir(_p: string, cb: (err: Error | undefined, list: Array<{ filename: string }>) => void): void {
      cb(new Error('Permission denied'), []);
    },
    unlink(_p: string, cb: (err?: Error) => void): void { cb(); },
    mkdir(_p: string, cb: (err?: Error | null) => void): void { cb(); },
  });
  const pool = new ConnectionPool(store, { ...POOL_OPTS, sftpFactory: factory as NonNullable<ConstructorParameters<typeof ConnectionPool>[1]>['sftpFactory'] });
  try {
    const ch = await pool.ensure(id);
    assert.equal(await ch.sftpStat('/absent.txt'), null, 'ENOENT 族=null 单义(缺席契约)');
    await assert.rejects(() => ch.sftpStat('/secret'), /Failed to stat remote path \(\/secret\): Permission denied/, '他错上抛(词库归一),不吞为缺席');
    // read/readdir 包裹面:msg 归一化 reason 子串携带底层原文,缺席判别(isRemoteAbsentError)对包裹后 message 同判
    await assert.rejects(() => ch.sftpRead('/secret'), /Failed to read remote file \(\/secret\): Permission denied/);
    await assert.rejects(() => ch.sftpReaddir('/secret'), /Failed to read remote directory \(\/secret\): Permission denied/);
  } finally {
    pool.close();
    await srv.close();
  }
});

test('execKill 杀挂起通道:execWait 回 aborted;timeoutMs 到点自杀', async () => {
  const srv = await startMemorySshServer([
    { stdout: 'hang1\n', exit: 0, hang: true },
    { stdout: 'hang2\n', exit: 0, hang: true },
  ]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    const ch = await pool.ensure(id);
    // execKill:显式杀
    const { execId } = await ch.execStart({ cmd: 'long-run', cwd: '/tmp' });
    const r = ch.execWait(execId);
    await sleep(50);
    await ch.execKill(execId, 'SIGKILL');
    const done = await r;
    assert.equal(done.aborted, true, 'execKill 后 aborted 真值');
    assert.equal(done.exitCode, 137, 'SIGKILL → 128+9 惯例码');
    // timeoutMs:到点自杀
    const { execId: e2 } = await ch.execStart({ cmd: 'long-run-2', cwd: '/tmp', timeoutMs: 120 });
    const r2 = await ch.execWait(e2);
    assert.equal(r2.aborted, true);
    assert.equal(r2.exitCode, 137);
  } finally {
    pool.close();
    await srv.close();
  }
});

/** 类型面锚:PtyStreamHandle 形状编译期可见(运行期冒烟:openPty 对夹具可拒绝但不崩连接)。 */
test('openPty:夹具不实现 shell → 归一化拒绝且连接不受损', async () => {
  const srv = await startMemorySshServer([{ stdout: 'ok\n', exit: 0 }]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    const ch = await pool.ensure(id);
    await assert.rejects(ch.openPty({ cwd: '/tmp', cols: 80, rows: 24 }), Error, '夹具无 shell 面,openPty 落错误路径');
    // 连接不受损:exec 仍可用
    const { execId } = await ch.execStart({ cmd: 'echo ok', cwd: '/tmp' });
    assert.deepEqual(await ch.execWait(execId), { exitCode: 0 });
  } finally {
    pool.close();
    await srv.close();
  }
});

/* ---------- 二轮审查修复覆盖(I-1/I-2/I-4) ---------- */

test('close 收口在途建连:pending ensure 同步拒绝,底层 socket 不悬挂(I-1)', async () => {
  let open = 0;
  // 黑洞:TCP 三次握手成功但永不出 SSH banner——建连必然滞留在途
  const blackhole = net.createServer((sock) => {
    open++;
    sock.resume();
    sock.on('close', () => open--);
    sock.on('error', () => { /* 静默 */ });
  });
  const port = await new Promise<number>((ok) => blackhole.listen(0, '127.0.0.1', () => {
    ok((blackhole.address() as net.AddressInfo).port);
  }));
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, port);
  const pool = new ConnectionPool(store, { ...POOL_OPTS, readyTimeoutMs: 30000 });
  try {
    const pending = pool.ensure(id);
    await sleep(120); // 建连滞留在途(握手无响应)
    assert.equal(open, 1, '黑洞已接住在途连接');
    pool.close();
    await assert.rejects(pending, /Connection pool is closed/, '在途 ensure 必须被 close 同步拒绝(不等握手超时)');
    await sleep(50);
    assert.equal(open, 0, '在途 Client 已拆,socket 不悬挂');
  } finally {
    await new Promise<void>((ok) => blackhole.close(() => ok()));
  }
});

test('exec 记录/流块有界驻留:记录封顶不单调增长,迟到回放首播即弃(I-2)', async () => {
  const steps = Array.from({ length: 320 }, (_, i) => ({ stdout: `${i}\n`, exit: 0 }));
  const srv = await startMemorySshServer(steps);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    const ch = await pool.ensure(id);
    // 白盒内窥(有界性属内部不变量,不经公共面):记录表封顶 256
    const inner = ch as unknown as { execs: Map<string, { settled?: unknown; chunks: Array<{ chunk: string }> }> };
    for (let i = 0; i < 300; i++) {
      const { execId } = await ch.execStart({ cmd: `x${i}`, cwd: '/tmp' });
      const r = await ch.execWait(execId);
      assert.equal(r.exitCode, 0);
    }
    assert.ok(inner.execs.size <= 256, `记录数封顶不随次数增长(actual=${inner.execs.size})`);
    // 迟到带 onStream 回放:首播拿到尾部留痕且随即弃chunks;二次回放无块但结果仍缓存
    const lastId = 'x-300';
    const seen: string[] = [];
    const r1 = await ch.execWait(lastId, (_s, c) => seen.push(c));
    assert.deepEqual(r1, { exitCode: 0 });
    assert.deepEqual(seen, ['299\n']);
    assert.equal(inner.execs.get(lastId)!.chunks.length, 0, '首播即弃留痕');
    const seen2: string[] = [];
    const r2 = await ch.execWait(lastId, (_s, c) => seen2.push(c));
    assert.deepEqual(r2, { exitCode: 0 }, '缓存结果仍在');
    assert.deepEqual(seen2, [], '二次回放无块(已弃)');
  } finally {
    pool.close();
    await srv.close();
  }
});

test('认证失败分支:password 与 keyboard-interactive 均被拒 → 归一化「认证失败」文案(I-4)', async () => {
  const srv = await startMemorySshServer([], { rejectPassword: true, rejectKeyboardInteractive: true });
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const pool = new ConnectionPool(store, POOL_OPTS);
  try {
    await assert.rejects(pool.ensure(id), /authentication failed/, '双拒路径必须落「认证失败」文案(password+KI 全枯)');
    assert.equal(pool.isReady(id), false);
  } finally {
    pool.close();
    await srv.close();
  }
});

/* ---------- Task 10:通道级心跳 ping(②)+ 通道级死亡自愈(③,T6 登记项清偿) ---------- */

/** 心跳/自愈测试的协议通道桩:可编程 ping(onLost 记账给测试手动触发);其余面最小实现。 */
function pingableStub(opts: { ping?: () => Promise<void>; onLost?: (cb: (e: Error) => void) => void } = {}): RemoteChannel {
  return {
    execStart: async () => ({ execId: 'stub' }),
    execWait: async () => ({ exitCode: 0 }),
    execKill: async () => { /* stub */ },
    sftpRead: async () => Buffer.alloc(0),
    sftpWrite: async () => { /* stub */ },
    sftpStat: async () => null,
    sftpReaddir: async () => [],
    sftpUnlink: async () => { /* stub */ },
    openPty: async () => { throw new Error('stub'); },
    close: () => { /* stub */ },
    ...(opts.ping !== undefined ? { ping: opts.ping } : {}),
    ...(opts.onLost !== undefined ? { onLost: opts.onLost } : {}),
  };
}

/** 轮询等待(短间隔,池心跳/退避窗均为几十 ms 级)。 */
async function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await sleep(10);
  }
}

test('心跳 ping(②):ready 通道周期协议 ping;单次失败成功即清零;连续 2 次失败判死走退避重连', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  let pings = 0;
  let fail = false;
  const stub = pingableStub({
    ping: async () => {
      pings += 1;
      if (fail) throw new Error('模拟心跳超时');
    },
  });
  let launcherCalls = 0;
  const pool = new ConnectionPool(store, { ...POOL_OPTS, pingIntervalMs: 30, launcher: async () => { launcherCalls += 1; return stub; } });
  try {
    const ch = await pool.ensure(id); // refs=1:判死后走退避重连
    assert.equal(ch, stub);
    await waitFor(() => pings >= 2, 3000); // 成功期心跳持续
    assert.equal(pool.stateOf(id).state, 'ready');

    fail = true; // 第 1 次失败
    const mark = pings;
    await waitFor(() => pings >= mark + 1, 2000);
    assert.equal(pool.stateOf(id).state, 'ready', '单次失败不判死');
    fail = false; // 成功清零失败计数
    await sleep(POOL_OPTS.retryBaseMs * 2);
    fail = true; // 连续 2 次失败 → 判死
    await waitFor(() => launcherCalls >= 2, 5000); // onConnectionLost(refs>0) → 退避重连 → launcher 重拉
    await waitFor(() => pool.stateOf(id).state === 'ready', 5000);
    assert.equal(pool.stateOf(id).state, 'ready', '判死后退避重连回 ready');
    assert.equal(pool.isReady(id), true);
  } finally {
    pool.close();
    await srv.close();
  }
});

test('心跳跳过裸通道:无 ping 面的 launcher 通道零 ping 不误判(launcher 缝既有锚复用形态)', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  const stub = pingableStub(); // 无 ping 面
  const pool = new ConnectionPool(store, { ...POOL_OPTS, pingIntervalMs: 20, launcher: async () => stub });
  try {
    await pool.ensure(id);
    await sleep(80); // 多个心跳窗
    assert.equal(pool.stateOf(id).state, 'ready', '无 ping 面通道跳过心跳,状态不受扰');
  } finally {
    pool.close();
    await srv.close();
  }
});

test('通道死亡自愈(③):协议通道 onLost 回传 → end Client + 既有断线重连(launcher 重拉)', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  let launcherCalls = 0;
  let lostCb: ((e: Error) => void) | undefined;
  const stub = pingableStub({ onLost: (cb) => { lostCb = cb; } });
  const pool = new ConnectionPool(store, { ...POOL_OPTS, launcher: async () => { launcherCalls += 1; return stub; } });
  try {
    const ch = await pool.ensure(id); // refs=1
    assert.equal(ch, stub);
    assert.equal(launcherCalls, 1);
    assert.ok(lostCb !== undefined, '池在通道落成时挂死亡监视');
    lostCb!(new Error('远程 server 进程死亡(模拟:ssh 连接仍活)'));
    // refs>0 → 退避重连:launcher 重拉(部署/拉起/握手全链),回 ready
    await waitFor(() => launcherCalls >= 2 && pool.stateOf(id).state === 'ready', 5000);
    assert.equal(pool.stateOf(id).state, 'ready');
    assert.equal(await pool.ensure(id), stub, 'ensure 复用重连后的通道');
    await waitFor(() => srv.clientCount() === 1, 3000, ); // 旧 Client 已 end 补刀,只余重连的新连接
  } finally {
    pool.close();
    await srv.close();
  }
});

test('通道死亡无引用:归 idle 不重连(下次 ensure 现连);Client 已 end 不漏池外活连接', async () => {
  const srv = await startMemorySshServer([]);
  const store = new HostStore(tmpStoreFile());
  const id = await addHost(store, srv.port);
  let launcherCalls = 0;
  let lostCb: ((e: Error) => void) | undefined;
  const stub = pingableStub({ onLost: (cb) => { lostCb = cb; } });
  const pool = new ConnectionPool(store, { ...POOL_OPTS, idleCloseMs: 60, launcher: async () => { launcherCalls += 1; return stub; } });
  try {
    await pool.ensure(id);
    pool.release(id); // refs 归零(闲置窗内)
    lostCb!(new Error('远程 server 进程死亡(模拟)'));
    assert.equal(pool.stateOf(id).state, 'idle', '无引用归 idle(既有断线路径语义,不退避重连)');
    assert.equal(launcherCalls, 1, 'idle 不触发重连');
    await waitFor(() => srv.clientCount() === 0, 3000); // onLost 收口先 end Client:无池外漏连接
    assert.equal(pool.isReady(id), false);
  } finally {
    pool.close();
    await srv.close();
  }
});
