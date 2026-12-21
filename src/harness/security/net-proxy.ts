// src/harness/security/net-proxy.ts
/**
 * 本地过滤代理（隔离路线 3）：CONNECT 隧道与明文 HTTP 转发的域名 allowlist 过滤单点，消费 net-rules 纯函数。
 *
 * - opt-in 闸在调用方（Task 6 装配，经代理 env 注入生效）：本模块只做过滤与转发，不读 settings、不挂审批。
 * - 强制力 advisory 口径（§5.5 引导级）：代理 env 可被目标进程绕过（`--noproxy '*'` / unset / 原生 socket 直连），
 *   可绕性如实标注——作引导与观测用，不作无人值守免批依据，不冒充内核围栏。
 * - `hosts` 回调逐请求现场求值（landlockWritableRoots 同款纪律）：授权变更即时生效，无需重启代理。
 * - 监听恒 `listen(port, '127.0.0.1')`（port 缺省 0 系统分配；显式端口仅测试注入口）：只收本机回环，端口不外指。
 * - 被动监听面 `unref()`（Task 6 复核①裁定）：不保活事件循环——宿主进程保活归调用方
 *   （daemon 自身 HTTP server / TUI 显式 exit / CLI run 自然排空），代理收口归 dispose/close。
 * - server 'error' 恒挂监听（execBackground stdin EPIPE belt 同款先例）：无监听的 error 事件会击穿宿主进程。
 */
import * as http from 'node:http';
import * as net from 'node:net';
import { hostAllowed, normalizeHost } from './net-rules';

export interface NetProxyOptions {
  /** 每次判定现场调用：返回当前生效的域名规则表（`*` / `**.suffix` / `*.suffix` / 精确）。 */
  hosts: () => readonly string[];
  /** 显式监听端口（测试注入口）：缺省 0 系统分配；占用端口 listen 失败经 promise reject 上抛（不静默挂起） */
  port?: number;
}

export interface NetProxyHandle {
  port: number;
  close(): Promise<void>;
}

/** 拒绝正文三键（字节面契约）：固定短语 / 归一后主机 / 授权升级口 hint。 */
function denialBody(host: string): string {
  return JSON.stringify({
    error: 'net-proxy: destination host is not allowed',
    host,
    hint: 'add it to permissions additionalHosts (project/global settings) and start a new session, or grant at runtime via /add-host <host>',
  });
}

/** 坏请求正文：正向代理只收绝对 URI 形态。 */
function badRequestBody(): string {
  return JSON.stringify({ error: 'net-proxy: malformed request; absolute-URI form required' });
}

/** JSON 拒回的完整字节面：状态行 + 单头 + 定长正文（Content-Length 保客户端读全，end 优雅收口不 RST 掉未读缓冲）。 */
function jsonReply(statusLine: string, body: string): string {
  return `${statusLine}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`;
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/** CONNECT authority 段拆解（`host:port` / `[v6]:port` / 裸 host 缺省 443）；不可解析返回 null。 */
function parseAuthority(authority: string): { host: string; port: number } | null {
  if (!authority) return null;
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close === -1) return null;
    const host = authority.slice(1, close);
    const rest = authority.slice(close + 1);
    if (rest === '') return { host, port: 443 };
    const port = Number(rest.slice(1));
    if (!rest.startsWith(':') || !validPort(port)) return null;
    return { host, port };
  }
  const i = authority.lastIndexOf(':');
  if (i === -1) return { host: authority, port: 443 };
  const port = Number(authority.slice(i + 1));
  if (!validPort(port)) return null;
  return { host: authority.slice(0, i), port };
}

/** hop-by-hop 头不透传（RFC 2618 §13.5.1 集合 + proxy 自身消费的 proxy-connection/authorization/authenticate）。 */
const HOP_BY_HOP_HEADERS: readonly string[] = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
  'proxy-authenticate',
];

/** CONNECT 隧道：判定放行后 net.connect 建洞（连上才回 200，死目标不留假成功），任一侧 error/close 双清。 */
function handleConnect(opts: NetProxyOptions, req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer): void {
  let upstream: net.Socket | undefined;
  const teardown = (): void => {
    clientSocket.destroy();
    upstream?.destroy();
  };
  clientSocket.on('error', teardown);
  clientSocket.on('close', () => {
    upstream?.destroy();
  });

  const parsed = parseAuthority(typeof req.url === 'string' ? req.url : '');
  if (!parsed) {
    clientSocket.end(jsonReply('HTTP/1.1 400 Bad Request', badRequestBody()));
    return;
  }
  const host = normalizeHost(parsed.host);
  if (!hostAllowed(host, opts.hosts())) {
    clientSocket.end(jsonReply('HTTP/1.1 403 Forbidden', denialBody(host)));
    return;
  }
  const up = net.connect({ host, port: parsed.port });
  upstream = up;
  up.on('error', teardown);
  up.on('close', () => {
    clientSocket.destroy();
  });
  up.on('connect', () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length > 0) up.write(head);
    clientSocket.pipe(up);
    up.pipe(clientSocket);
    // 半关传播（pipe 不代传 end）：一侧 FIN 不断连，对侧写半照常收口
    const halfClose = (from: net.Socket, to: net.Socket): void => {
      from.on('end', () => {
        if (!to.writableEnded) to.end();
      });
    };
    halfClose(clientSocket, up);
    halfClose(up, clientSocket);
  });
}

/** 明文 HTTP 转发：绝对 URI 判定同 CONNECT，拒回同款 JSON，放行透传 method/headers（去 hop-by-hop）并 pipe 响应。 */
function handlePlainHttp(opts: NetProxyOptions, req: http.IncomingMessage, res: http.ServerResponse): void {
  req.on('error', () => {
    /* 客户端中途断开：res close 随后至，上游随 res close 收敛 */
  });
  let target: URL;
  try {
    target = new URL(req.url ?? '');
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(badRequestBody());
    return;
  }
  if (target.protocol !== 'http:' || target.hostname === '') {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(badRequestBody());
    return;
  }
  const host = normalizeHost(target.hostname);
  if (!hostAllowed(host, opts.hosts())) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(denialBody(host));
    return;
  }
  const headers: http.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP_HEADERS.includes(name)) continue;
    headers[name] = value;
  }
  const upstream = http.request({
    hostname: target.hostname,
    port: target.port === '' ? 80 : Number(target.port),
    method: req.method,
    path: `${target.pathname}${target.search}`,
    headers,
  });
  res.on('close', () => {
    upstream.destroy();
  });
  upstream.on('error', () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'net-proxy: upstream request failed' }));
  });
  upstream.on('response', (upstreamRes: http.IncomingMessage) => {
    res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
    upstreamRes.pipe(res);
  });
  req.pipe(upstream);
}

/** 起本地过滤代理：`hosts` 回调持有方改规则表即全量生效；close 清存留连接再收口，测试与装配共用。 */
export async function startNetProxy(opts: NetProxyOptions): Promise<NetProxyHandle> {
  const connections = new Set<net.Socket>();
  const track = (socket: net.Socket): void => {
    connections.add(socket);
    socket.on('close', () => {
      connections.delete(socket);
    });
  };
  const server = http.createServer((req, res) => handlePlainHttp(opts, req, res));
  server.on('connection', track);
  server.on('connect', (req, clientSocket, head) => {
    // Node 事件面把隧道 socket 声明为 Duplex，实际投递恒为 net.Socket（隧道即双工网络套接字）
    const socket = clientSocket as net.Socket;
    track(socket);
    handleConnect(opts, req, socket, head);
  });
  // listen 错误 reject 前置：错误监听先于 listen() 挂 reject（占用端口等失败经 promise reject
  // 上抛，startNetProxy 不静默挂起）；监听成功后再换 belt 吞错——无监听的 server 'error'
  // 会击穿宿主进程（execBackground stdin EPIPE 同款先例）
  await new Promise<void>((resolve, reject) => {
    const failFast = (err: Error): void => reject(err);
    server.once('error', failFast);
    server.listen(opts.port ?? 0, '127.0.0.1', () => {
      server.removeListener('error', failFast);
      resolve();
    });
  });
  server.on('error', () => {});
  // 被动监听面 unref（Task 6 复核①裁定）：监听 socket 不保活事件循环——daemon 由自身 HTTP server
  // 保活不受影响；CLI run/pipeline 自然排空即退（policy on 不再悬挂收口）；服务面（监听/转发）与
  // close/dispose 语义不变（unref 只摘保活标记，句柄仍可 close）
  server.unref();
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of connections) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
