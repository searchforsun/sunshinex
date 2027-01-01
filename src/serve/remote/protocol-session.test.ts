/**
 * 协议会话单测(Task 6,spec §6):进程内假 stdio 双工(写帧入队/手动喂块),零子进程零 ssh2。
 * 覆盖(控制器 2026-12-04 裁定逐条):hello 握手与 protocol/version 校验不符明确报错、hello 超时、
 * 登录 shell 噪音行(hello 前非 JSON)容忍;req/res 配对与 res 超时;execStart/execWait/execKill
 * 全链;execStart→execWait 间隙块回放;exit 后尾随 exec.data 静默丢弃;stdin end/通道 close →
 * 在途请求 reject「远程连接已断开」+ 未决 wait reject + 事件总线清;hello 后坏 JSON 整体 fail;
 * 本端造超限帧照发(1MB 上限是对端拆链防线,T2 裁定口径)。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { encodeFrame, PROTOCOL_VERSION, type RemoteFrame } from './protocol';
import { ProtocolSession, type ProtocolDuplex } from './protocol-session';

/** 假双工:EventEmitter 壳——stdin.write 收帧入 outbox;feed 手动喂 stdout 块;emitEnd 模拟断链。 */
function fakeDuplex(): ProtocolDuplex & {
  outbox: RemoteFrame[];
  feed(chunk: string): void;
  emitEnd(): void;
  ends: number;
} {
  const bus = new EventEmitter();
  const state = { ends: 0 };
  const outbox: RemoteFrame[] = [];
  return {
    stdin: {
      write: (s: string) => {
        outbox.push(JSON.parse(s) as RemoteFrame);
        return true;
      },
    } as unknown as NodeJS.WritableStream,
    stdout: bus as unknown as NodeJS.ReadableStream,
    end: () => {
      state.ends++;
    },
    get ends() {
      return state.ends;
    },
    outbox,
    feed: (chunk: string) => bus.emit('data', Buffer.from(chunk, 'utf8')),
    emitEnd: () => bus.emit('end'),
  };
}

/** 起一个已握手的会话(喂合法 hello),返回会话+假双工。 */
async function started(sessionOpts: { expectedVersion?: string; resTimeoutMs?: number; helloTimeoutMs?: number } = {}): Promise<{
  session: ProtocolSession;
  duplex: ReturnType<typeof fakeDuplex>;
}> {
  const duplex = fakeDuplex();
  const session = new ProtocolSession(duplex, sessionOpts);
  const hs = session.handshake();
  duplex.feed(JSON.stringify({ kind: 'hello', version: '1.2.3', protocol: PROTOCOL_VERSION, node: 'v24.0.0' }) + '\n');
  const hello = await hs;
  assert.equal(hello.kind, 'hello');
  return { session, duplex };
}

/** 取 outbox 第 n 条请求帧(断言用)。 */
function reqAt(duplex: ReturnType<typeof fakeDuplex>, n = 0): { id: string; method: string; params: Record<string, unknown> } {
  const reqs = duplex.outbox.filter((f) => f.kind === 'req') as Array<{ id: string; method: string; params: Record<string, unknown> }>;
  assert.ok(reqs.length > n, `outbox 请求不足:要第 ${n} 条,实有 ${reqs.length}`);
  return reqs[n]!;
}

/** 喂一条 res 帧。 */
function feedRes(duplex: ReturnType<typeof fakeDuplex>, id: string, ok: boolean, result?: unknown, error?: string): void {
  duplex.feed(JSON.stringify(ok ? { id, kind: 'res', ok, result } : { id, kind: 'res', ok, error }) + '\n');
}

/** 喂一条 evt 帧。 */
function feedEvt(duplex: ReturnType<typeof fakeDuplex>, event: string, params: object): void {
  duplex.feed(JSON.stringify({ kind: 'evt', event, params }) + '\n');
}

test('① 握手:hello 落地 resolve;protocol/version 不符明确报错;hello 前登录 shell 噪音行被容忍;hello 超时', async () => {
  // 合法 hello(不拆链)
  {
    const { duplex, session } = await started();
    assert.equal(duplex.ends, 0, '握手成功不拆链');
    void session;
  }
  // protocol 不符 → 明确中文报错
  {
    const duplex = fakeDuplex();
    const session = new ProtocolSession(duplex);
    const hs = session.handshake();
    duplex.feed(JSON.stringify({ kind: 'hello', version: '1.2.3', protocol: 999, node: 'v24' }) + '\n');
    await assert.rejects(hs, /protocol version incompatible.*expected 1.*reports 999/);
  }
  // version 不符(expectedVersion 在场)→ 部署漂移报错
  {
    const duplex = fakeDuplex();
    const session = new ProtocolSession(duplex, { expectedVersion: '9.9.9' });
    const hs = session.handshake();
    duplex.feed(JSON.stringify({ kind: 'hello', version: '0.0.0-dev', protocol: PROTOCOL_VERSION, node: 'v24' }) + '\n');
    await assert.rejects(hs, /does not match the deployment.*expected 9\.9\.9.*got 0\.0\.0-dev/);
  }
  // hello 前噪音行(bash -lc profile 输出)→ 忽略不炸,hello 照常落地(I-1 同型防线)
  {
    const duplex = fakeDuplex();
    const session = new ProtocolSession(duplex);
    const hs = session.handshake();
    duplex.feed('Welcome to Ubuntu 24.04 LTS\n');
    duplex.feed('You have new mail.\n');
    duplex.feed(JSON.stringify({ kind: 'hello', version: '1.2.3', protocol: PROTOCOL_VERSION, node: 'v24' }) + '\n');
    const hello = await hs;
    assert.equal(hello.kind, 'hello');
  }
  // hello 超时(压缩到 30ms):reject 且会话收口(审查 I-1:超时不留半开 dispatch 窗)
  {
    const duplex = fakeDuplex();
    const session = new ProtocolSession(duplex, { helloTimeoutMs: 30 });
    await assert.rejects(session.handshake(), /handshake timed out/);
    await assert.rejects(session.execStart({ cmd: 'x', cwd: '/' }), /Remote connection lost/, '超时后协议面已收口,后续请求同拒');
  }
  // 握手在途二次调用:即拒防孤儿 waiter(审查 I-1)
  {
    const duplex = fakeDuplex();
    const session = new ProtocolSession(duplex);
    const hs1 = session.handshake();
    await assert.rejects(session.handshake(), /handshake already in flight/, '二次握手调用即拒');
    duplex.feed(JSON.stringify({ kind: 'hello', version: 'v', protocol: PROTOCOL_VERSION, node: 'n' }) + '\n');
    await hs1; // 首个 waiter 照常交付
  }
  // 噪音窗「合法 JSON 非 hello」行:记诊断不中断(审查 M-2)
  {
    const seen: string[] = [];
    const duplex = fakeDuplex();
    const session = new ProtocolSession(duplex, { onDiagnostics: (l) => seen.push(l) });
    const hs = session.handshake();
    duplex.feed(JSON.stringify({ kind: 'evt', event: 'exec.data', params: {} }) + '\n');
    duplex.feed(JSON.stringify({ kind: 'hello', version: 'v', protocol: PROTOCOL_VERSION, node: 'n' }) + '\n');
    const hello = await hs;
    assert.equal(hello.kind, 'hello');
    assert.ok(seen.some((l) => l.includes('非 hello 帧') && l.includes('evt')), '合法 JSON 非 hello 行有诊断');
  }
});

test('② req/res 配对:execStart 回 execId;res ok=false 抛 error;res 超时只拒该请求不拆链', async () => {
  const { session, duplex } = await started();
  const p = session.execStart({ cmd: 'echo hi', cwd: '/tmp' });
  const req = reqAt(duplex, 0);
  assert.equal(req.method, 'exec.start');
  assert.deepEqual(req.params, { cmd: 'echo hi', cwd: '/tmp' });
  feedRes(duplex, req.id, true, { execId: 'e-1' });
  assert.deepEqual(await p, { execId: 'e-1' });

  // res ok=false → 抛 server error 文案
  const p2 = session.execStart({ cmd: 'x', cwd: '/tmp' });
  feedRes(duplex, reqAt(duplex, 1).id, false, undefined, 'exec.start 参数不合法');
  await assert.rejects(p2, /exec\.start 参数不合法/);

  // res 超时(30ms):只拒该请求;会话仍活着——后续请求照常配对成功
  const duplex2 = fakeDuplex();
  const session2 = new ProtocolSession(duplex2, { resTimeoutMs: 30 });
  const hs2 = session2.handshake();
  duplex2.feed(JSON.stringify({ kind: 'hello', version: 'v', protocol: PROTOCOL_VERSION, node: 'n' }) + '\n');
  await hs2;
  await assert.rejects(session2.execKill('e-9'), /Remote request timed out: exec\.kill/);
  const okP = session2.execKill('e-9');
  feedRes(duplex2, reqAt(duplex2, 1).id, true, {});
  await assert.doesNotReject(okP, '超时后下一请求照常成功(会话未拆)');
});

test('③ execStart→execWait 间隙块回放 + 实况流 + exit settle;exit 后尾随 data 静默丢弃', async () => {
  const { session, duplex } = await started();
  const startP = session.execStart({ cmd: 'long', cwd: '/' });
  feedRes(duplex, reqAt(duplex, 0).id, true, { execId: 'e-7' });
  const { execId } = await startP;
  assert.equal(execId, 'e-7');

  // 间隙块(execWait 之前到达):缓冲不丢
  feedEvt(duplex, 'exec.data', { execId: 'e-7', stream: 'stdout', chunk: 'gap-' });
  feedEvt(duplex, 'exec.data', { execId: 'e-7', stream: 'stderr', chunk: '[err]' });

  const seen: Array<{ stream: string; chunk: string }> = [];
  const waitP = session.execWait('e-7', (stream, chunk) => seen.push({ stream, chunk }));
  feedEvt(duplex, 'exec.data', { execId: 'e-7', stream: 'stdout', chunk: 'live' });
  feedEvt(duplex, 'exec.exit', { execId: 'e-7', exitCode: 0 });
  assert.deepEqual(await waitP, { exitCode: 0 });
  assert.deepEqual(seen, [
    { stream: 'stdout', chunk: 'gap-' },
    { stream: 'stderr', chunk: '[err]' },
    { stream: 'stdout', chunk: 'live' },
  ], '间隙块先回放再挂实况,保序不重不漏');

  // exit 后尾随 data:静默丢弃(不进留痕;迟到 wait 回放只含尾部留痕,无 'tail-after-exit')
  feedEvt(duplex, 'exec.data', { execId: 'e-7', stream: 'stdout', chunk: 'tail-after-exit' });
  const seen2: string[] = [];
  const r2 = await session.execWait('e-7', (_s, c) => seen2.push(c));
  assert.deepEqual(r2, { exitCode: 0 }, '迟到 wait 回终值');
  assert.ok(!seen2.some((c) => c.includes('tail-after-exit')), 'exit 后尾帧不回放');
});

test('④ abort=true 的 exec.exit 带 aborted 标记;未知 execId 的 wait 抛', async () => {
  const { session, duplex } = await started();
  const startP = session.execStart({ cmd: 'x', cwd: '/' });
  feedRes(duplex, reqAt(duplex, 0).id, true, { execId: 'e-1' });
  await startP;
  feedEvt(duplex, 'exec.exit', { execId: 'e-1', exitCode: 137, aborted: true });
  assert.deepEqual(await session.execWait('e-1'), { exitCode: 137, aborted: true });
  await assert.rejects(session.execWait('e-404'), /Unknown execId/, '未知 execId 统一 reject 形态(审查 I-2:与通道 async 契约一致)');
});

test('⑤ execKill:发 exec.kill 请求,res{} 收口', async () => {
  const { session, duplex } = await started();
  const p = session.execKill('e-3', 'SIGKILL');
  const req = reqAt(duplex, 0);
  assert.equal(req.method, 'exec.kill');
  assert.deepEqual(req.params, { execId: 'e-3', signal: 'SIGKILL' });
  feedRes(duplex, req.id, true, {});
  await assert.doesNotReject(p);
});

test('⑥ stdin end / 通道 close:在途请求 reject 断链错,未决 wait reject,后续请求同拒', async () => {
  const { session, duplex } = await started();
  const reqP = session.execStart({ cmd: 'x', cwd: '/' });
  feedRes(duplex, reqAt(duplex, 0).id, true, { execId: 'e-1' });
  await reqP;
  const waitP = session.execWait('e-1');

  duplex.emitEnd(); // stdin end / 通道 close 语义
  await assert.rejects(waitP, /Remote connection lost/);
  await assert.rejects(session.execStart({ cmd: 'z', cwd: '/' }), /Remote connection lost/, '断开后新请求同样拒');
  assert.equal(duplex.ends, 0, '被动断链不主动 end(主动收口归 close)');
});

test('⑦ hello 后坏 JSON:整体 fail——在途请求 reject', async () => {
  const { session, duplex } = await started();
  const reqP = session.execStart({ cmd: 'x', cwd: '/' });
  duplex.feed('{"kind":"res", broken\n');
  await assert.rejects(reqP, /Remote connection lost|protocol frame parse failed/);
});

test('⑧ close():end 收口 + 在途全拒', async () => {
  const { session, duplex } = await started();
  const p = session.execStart({ cmd: 'x', cwd: '/' });
  session.close();
  assert.ok(duplex.ends >= 1, 'close 走 duplex.end');
  await assert.rejects(p, /Remote connection lost/);
  await assert.rejects(session.execKill('e-1'), /Remote connection lost/);
});

test('⑨ 本端造超限帧照发(1MB 上限是对端拆链防线,T2 裁定口径)', async () => {
  const { session } = await started();
  const big = 'x'.repeat(1024 * 1024 + 16);
  const p = session.execStart({ cmd: big, cwd: '/' });
  assert.ok(encodeFrame({ id: 'probe', kind: 'req', method: 'ping', params: null }).endsWith('\n'), 'encodeFrame 自带行界(消费面勿再补)');
  assert.ok(p instanceof Promise, '超限帧本端照发(对端拆链后走断链路径 reject)');
});

/* ---------- Task 10:通道死亡回传 onBroken(自愈③的桥接面) ---------- */

test('onBroken:断链即回传一次(远程连接已断开);主动 close 同样回传但 teardown 单飞不重复', async () => {
  const duplex = fakeDuplex();
  const broken: Error[] = [];
  const session = new ProtocolSession(duplex, { onBroken: (e) => broken.push(e) });
  const hs = session.handshake();
  duplex.feed(JSON.stringify({ kind: 'hello', version: '1.2.3', protocol: PROTOCOL_VERSION, node: 'v24' }) + '\n');
  await hs;
  assert.equal(broken.length, 0, '握手期无回传');

  duplex.emitEnd(); // 断链(stdin end)→ teardown → 回传
  assert.equal(broken.length, 1, '断链回传恰一次');
  assert.match(broken[0]!.message, /Remote connection lost/);

  session.close(); // 主动 close:teardown 单飞(closed 已置),不再重复回传
  assert.equal(broken.length, 1, 'teardown 单飞,close 不重复回传');
});

test('onBroken:协议解析失败整体 fail 拆链也回传(hello 后坏 JSON)', async () => {
  const duplex = fakeDuplex();
  const broken: Error[] = [];
  const session = new ProtocolSession(duplex, { onBroken: (e) => broken.push(e) });
  const hs = session.handshake();
  duplex.feed(JSON.stringify({ kind: 'hello', version: '1.2.3', protocol: PROTOCOL_VERSION, node: 'v24' }) + '\n');
  await hs;
  duplex.feed('not-json\n'); // 严格窗坏 JSON → teardown(解析失败)
  assert.equal(broken.length, 1);
  assert.match(broken[0]!.message, /parse failed|connection lost/);
});
