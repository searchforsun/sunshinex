// src/harness/security/net-proxy.test.ts
/**
 * 过滤代理的真 socket 用例（端口纪律 port 0 + 127.0.0.1，镜像 config-handlers.model-test withProvider 骨架）。
 * 零 mock、零外网：放行腿一律指向用例内自起的目标 server；通配放行腿用环回孪生
 * `*.0.0.1` ↔ `127.0.0.1` 证同一「后缀子匹配」机制——`*.github.com` 的放行腿要真连 github，违零外网纪律。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import * as net from 'node:net';
import { startNetProxy } from './net-proxy';
import { LOOPBACK_HOSTS } from './net-rules';

const DENY_ERROR = 'net-proxy: destination host is not allowed';
const DENY_HINT =
  'add it to permissions additionalHosts (project/global settings) and start a new session, or grant at runtime via /add-host <host>';

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return (server.address() as net.AddressInfo).port;
}

/** 目标替身：逐请求记录 request-line，任意请求回固定正文；fn 拿到 server 实例供挂探针。 */
async function withTarget(body: string, fn: (port: number, server: http.Server) => Promise<void>): Promise<void> {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    if (req.url === '/hold') {
      res.flushHeaders(); // 头部即回、体挂起（writeHead 不 flush，不推不发）：连接保持开放供双清断言
      return;
    }
    res.end(body);
  });
  const port = await listen(server);
  (server as http.Server & { __seen: string[] }).__seen = seen;
  try {
    await fn(port, server);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function withProxy(hosts: () => readonly string[], fn: (port: number) => Promise<void>): Promise<void> {
  const proxy = await startNetProxy({ hosts });
  try {
    await fn(proxy.port);
  } finally {
    await proxy.close();
  }
}

/** CONNECT 经代理：resolve 于收到隧道响应（状态行/头已由解析器消费；与头同段抵达的字节在 head，不在 socket data）。 */
function openTunnel(
  proxyPort: number,
  authority: string,
): Promise<{ status: number | undefined; headers: http.IncomingHttpHeaders; socket: net.Socket; head: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: authority });
    req.on('connect', (res, socket, head) => resolve({ status: res.statusCode, headers: res.headers, socket, head }));
    req.on('error', reject);
    req.end();
  });
}

/** 收集洞内字节直到对端收口（拒回正文与目标响应都走这条；head 是与头同段的先行字节，一并计入）。 */
function readUntilClose(socket: net.Socket, head: Buffer = Buffer.alloc(0)): Promise<string> {
  return new Promise((resolve) => {
    let raw = head.toString('utf8');
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      raw += String(chunk);
    });
    socket.on('error', () => {
      /* close 随后必至 */
    });
    socket.on('close', () => resolve(raw));
  });
}

/** 洞内首个数据块（用于握手确认请求已抵达目标侧）。 */
function firstChunk(socket: net.Socket): Promise<string> {
  return new Promise((resolve) => {
    socket.once('data', (chunk) => resolve(String(chunk)));
    socket.on('error', () => resolve(''));
  });
}

/** 经代理发请求：requestTarget 绝对 URI（正向代理形态）或相对 URI（坏请求形态）。 */
function viaProxy(
  proxyPort: number,
  method: string,
  requestTarget: string,
  body?: string,
): Promise<{ status: number; body: string; contentType: string | undefined }> {
  return new Promise((resolve, reject) => {
    const headers: http.OutgoingHttpHeaders = {};
    try {
      headers.host = new URL(requestTarget).host;
    } catch {
      headers.host = '127.0.0.1';
    }
    const req = http.request({ host: '127.0.0.1', port: proxyPort, method, path: requestTarget, headers });
    req.on('response', (res) => {
      let out = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        out += String(chunk);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: out, contentType: res.headers['content-type'] }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function seenOf(server: http.Server): string[] {
  return (server as http.Server & { __seen: string[] }).__seen;
}

test('①CONNECT 拒：未列主机回 403 + Content-Type json + error/host/hint 三键', async () => {
  await withProxy(() => [], async (proxyPort) => {
    const { status, headers, socket, head } = await openTunnel(proxyPort, 'evil.example:443');
    assert.equal(status, 403);
    assert.equal(headers['content-type'], 'application/json');
    const raw = await readUntilClose(socket, head);
    const parsed = JSON.parse(raw) as { error?: string; host?: string; hint?: string };
    assert.equal(parsed.error, DENY_ERROR);
    assert.equal(parsed.host, 'evil.example');
    assert.equal(parsed.hint, DENY_HINT);
    assert.deepEqual(Object.keys(parsed).sort(), ['error', 'hint', 'host']);
  });
});

test('②CONNECT 放：200 建洞可达目标，客户端毁洞即双清', async () => {
  await withTarget('tunnel-ok', async (targetPort, target) => {
    await withProxy(() => ['127.0.0.1'], async (proxyPort) => {
      const t1 = await openTunnel(proxyPort, `127.0.0.1:${targetPort}`);
      assert.equal(t1.status, 200);
      t1.socket.write(`GET /tun HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\nConnection: close\r\n\r\n`);
      const raw = await readUntilClose(t1.socket, t1.head);
      assert.ok(raw.includes('tunnel-ok'), `洞内应收到目标响应：${JSON.stringify(raw)}`);

      // 双清腿：/hold 头部即回、体挂起；客户端毁洞 → 上游随之断（目标侧 res close 可观测）
      const holdClosed = new Promise<void>((resolve) => {
        target.on('request', (req, res) => {
          if (req.url === '/hold') res.on('close', () => resolve());
        });
      });
      const t2 = await openTunnel(proxyPort, `127.0.0.1:${targetPort}`);
      assert.equal(t2.status, 200);
      t2.socket.write('GET /hold HTTP/1.1\r\nHost: hold\r\n\r\n');
      const head = await firstChunk(t2.socket);
      assert.ok(head.includes('HTTP/1.1 200'), `/hold 头部应经洞抵达客户端：${JSON.stringify(head)}`);
      t2.socket.destroy();
      await holdClosed;
    });
  });
});

test('③明文 HTTP：绝对 URI 拒 403 JSON / 放透传 method+path+响应体', async () => {
  await withTarget('plain-ok', async (targetPort, target) => {
    await withProxy(() => ['127.0.0.1'], async (proxyPort) => {
      const denied = await viaProxy(proxyPort, 'GET', 'http://evil.example/path');
      assert.equal(denied.status, 403);
      assert.equal(denied.contentType, 'application/json');
      const dj = JSON.parse(denied.body) as { error?: string; host?: string; hint?: string };
      assert.equal(dj.error, DENY_ERROR);
      assert.equal(dj.host, 'evil.example');
      assert.equal(dj.hint, DENY_HINT);

      const ok = await viaProxy(proxyPort, 'GET', `http://127.0.0.1:${targetPort}/path?q=1`);
      assert.equal(ok.status, 200);
      assert.equal(ok.body, 'plain-ok');

      await viaProxy(proxyPort, 'POST', `http://127.0.0.1:${targetPort}/echo`, 'payload-x');
      assert.ok(
        seenOf(target).some((line) => line === 'POST /echo'),
        `method/path 应透传：${JSON.stringify(seenOf(target))}`,
      );
    });
  });
});

test('④规则现场求值：hosts 回调底层数组变更即时生效（无重启）', async () => {
  const rules: string[] = [];
  await withTarget('live-ok', async (targetPort) => {
    await withProxy(() => rules, async (proxyPort) => {
      const before = await openTunnel(proxyPort, `127.0.0.1:${targetPort}`);
      assert.equal(before.status, 403, '空规则表应拒');
      await readUntilClose(before.socket, before.head);

      rules.push('127.0.0.1');

      const after = await openTunnel(proxyPort, `127.0.0.1:${targetPort}`);
      assert.equal(after.status, 200, '同实例改规则应即放');
      after.socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
      const raw = await readUntilClose(after.socket, after.head);
      assert.ok(raw.includes('live-ok'));
    });
  });
});

test('⑤通配：*.suffix 仅后缀子匹配放行，apex 拒（放行腿走环回孪生 *.0.0.1）', async () => {
  await withTarget('wild-ok', async (targetPort) => {
    await withProxy(() => ['*.github.com'], async (proxyPort) => {
      const apex = await openTunnel(proxyPort, 'github.com:443');
      assert.equal(apex.status, 403, 'apex 不放行');
      await readUntilClose(apex.socket, apex.head);
    });
    await withProxy(() => ['*.0.0.1'], async (proxyPort) => {
      const sub = await openTunnel(proxyPort, `127.0.0.1:${targetPort}`);
      assert.equal(sub.status, 200, '后缀子匹配放行');
      sub.socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
      const raw = await readUntilClose(sub.socket, sub.head);
      assert.ok(raw.includes('wild-ok'));
    });
  });
});

test('⑥loopback 缺省：hosts 拼 LOOPBACK_HOSTS 后 localhost:PORT 可达', async () => {
  await withTarget('loop-ok', async (targetPort) => {
    await withProxy(() => LOOPBACK_HOSTS, async (proxyPort) => {
      const t = await openTunnel(proxyPort, `localhost:${targetPort}`);
      assert.equal(t.status, 200);
      t.socket.write(`GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
      const raw = await readUntilClose(t.socket, t.head);
      assert.ok(raw.includes('loop-ok'), `localhost 隧道应可达目标：${JSON.stringify(raw)}`);
    });
  });
});

test('⑦坏请求：相对 URI 回 400 JSON（英文单语）', async () => {
  await withProxy(() => ['*'], async (proxyPort) => {
    const bad = await viaProxy(proxyPort, 'GET', '/path');
    assert.equal(bad.status, 400);
    assert.equal(bad.contentType, 'application/json');
    const parsed = JSON.parse(bad.body) as { error?: string };
    assert.ok(typeof parsed.error === 'string' && parsed.error.length > 0);
    // eslint-disable-next-line no-control-regex
    assert.ok(!/[^\u0000-\u007f]/.test(bad.body), `400 文案应英文单语：${JSON.stringify(bad.body)}`);
  });
});

test('⑧被动监听面 unref：代理在座不保活事件循环，且服务面照常可达', async () => {
  await withProxy(() => ['*'], async (proxyPort) => {
    // 服务面不受 unref 影响：unref 只摘保活标记，监听/转发照常——'*' 全放行腿真请求，
    // 上游 127.0.0.1:1 无服务连接失败 → 502 可读回执即证代理 server 在座且转发面活着
    const ok = await viaProxy(proxyPort, 'GET', 'http://127.0.0.1:1/ping');
    assert.equal(ok.status, 502);
    // 保活面：unref 后 TCPServerWrap 退出活动资源表（net.Server 无 hasRef，资源表为可观测面；
    // 本用例进程内代理是唯一 TCP server——runner 通信走 stdio pipe）
    await new Promise<void>((resolve) => setImmediate(resolve));
    const tcpServers = process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap');
    assert.deepEqual(tcpServers, [], `代理监听面应 unref（不保活事件循环）：${JSON.stringify(tcpServers)}`);
  });
});

// ─── Task 9 对抗扩组（brief ①补面）：advisory 诚实锚 ─────────────────────────────
// 拒矩阵主腿（CONNECT/明文双形态 403 + hint 三键）已由用例 ①③ 钉死，不重复。本组补 brief ① 的
// 「绕过面如实断言」：代理在座且主机未列时，绕开代理的原生 socket 直连**不被拦**（`--noproxy '*'` /
// unset / 原生 socket 同语义）。此即 spec §5.5 advisory 的诚实含义——host 平台代理只是引导与观测面，
// 不冒充内核围栏；内核拦绕过 = macOS Seatbelt 档（deny network*，seatbelt.test.ts 对抗组）。
test('⑨advisory 诚实锚（§5.5）：代理在座且未列主机——经代理 403、原生直连不被拦（强制档=Seatbelt）', async () => {
  await withTarget('direct-ok', async (targetPort) => {
    await withProxy(() => [], async (proxyPort) => {
      // 对照腿：同一 authority 经代理走 → 403（证过滤面在座且对此主机拒）
      const denied = await openTunnel(proxyPort, `127.0.0.1:${targetPort}`);
      assert.equal(denied.status, 403, '经代理同主机应拒——对照腿证代理过滤面活着');
      await readUntilClose(denied.socket, denied.head);

      // 直连腿：原生 socket 连同一目标 → 成功可达（advisory 行为锚，如实断言非假强制）
      const raw = await new Promise<string>((resolve, reject) => {
        const s = net.connect({ host: '127.0.0.1', port: targetPort });
        let out = '';
        s.setEncoding('utf8');
        s.on('connect', () => s.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
        s.on('data', (chunk) => {
          out += String(chunk);
        });
        s.on('close', () => resolve(out));
        s.on('error', reject);
      });
      assert.ok(
        raw.includes('direct-ok'),
        `原生直连应可达——host 平台代理是 advisory 非强制（§5.5），内核拦绕过=Seatbelt 档：${JSON.stringify(raw)}`,
      );
    });
  });
});

test('⑩listen 错误 reject 前置：占用端口 startNetProxy → promise reject（fail-fast 不静默挂起）', async () => {
  await withProxy(() => [], async (occupiedPort) => {
    // 显式端口注入口传在座占用端口：listen 失败应经 promise reject 上抛（EADDRINUSE），
    // 而非吞错后挂起在 listen 回调上（终审 Fix 5——reject 监听先于 listen() 挂）
    await assert.rejects(
      () => startNetProxy({ hosts: () => [], port: occupiedPort }),
      (err: Error) => (err as NodeJS.ErrnoException).code === 'EADDRINUSE',
      '占用端口 listen 失败应 reject 且错误码 EADDRINUSE',
    );
  });
});
