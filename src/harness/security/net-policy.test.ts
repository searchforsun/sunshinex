import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { SafetyChain } from './chain';
import { SecurityGuard } from './guard';
import { startNetProxy } from './net-proxy';
import { PolicyEngine } from './policy';
import { ProcessSandbox } from './sandbox';

/**
 * 网络出口策略链面 env 注入组（隔离路线 3 Task 6；Task 9 扩对抗组）：真 ProcessSandbox + 真
 * `node -e` 子进程断言注入事实（chain.test.ts env-strip 组同款形态），后台链镜像
 * sandbox.test.ts execBackground 形态。断言前提对 shell 中立（§14）：node -e 读环境变量。
 *
 * 红线锚：① opt-in（policy 缺省 off——端口在座也不注入）；④ full-access 豁免（一期零削弱延续）。
 */

/** 代理变量全名单（注入十字段）：夹具清场与还原共用同一清单防漂移 */
const PROXY_NAMES = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'NO_PROXY', 'no_proxy', 'ALL_PROXY', 'all_proxy', 'npm_config_proxy', 'npm_config_https_proxy'] as const;

/**
 * 代理注入夹具：policy 槽 + 代理十字段 + GIT_SSH_COMMAND 全量保存/清场/还原——宿主环境自带
 * 代理变量（企业网络常态）会污染「不见代理变量」类断言，清场是断言前提；restore in finally。
 */
async function withNetPolicyChain(mode: 'acceptEdits' | 'full-access', fn: (chain: SafetyChain) => Promise<void>): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-net-policy-'));
  const savedPolicy = process.env.SUNSHINEX_NETWORK_POLICY;
  const savedProxy: Record<string, string | undefined> = {};
  for (const k of PROXY_NAMES) savedProxy[k] = process.env[k];
  const savedSsh = process.env.GIT_SSH_COMMAND;
  const c = new SafetyChain(new SecurityGuard(new PolicyEngine(), mode), new ProcessSandbox(), root);
  for (const k of PROXY_NAMES) delete process.env[k];
  delete process.env.GIT_SSH_COMMAND;
  try {
    await fn(c);
  } finally {
    if (savedPolicy === undefined) delete process.env.SUNSHINEX_NETWORK_POLICY;
    else process.env.SUNSHINEX_NETWORK_POLICY = savedPolicy;
    for (const k of PROXY_NAMES) {
      if (savedProxy[k] === undefined) delete process.env[k];
      else process.env[k] = savedProxy[k];
    }
    if (savedSsh === undefined) delete process.env.GIT_SSH_COMMAND;
    else process.env.GIT_SSH_COMMAND = savedSsh;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('net-policy ①：policy off（缺省红线）→ 端口在座也不注入代理变量', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    c.setNetworkProxyPort(34567); // 端口在座：链面 policy 闸独立于装配闸（opt-in 红线锚在链面钉死）
    const probe = `node -e "console.log('H='+(process.env.HTTP_PROXY??'')+'|N='+(process.env.NO_PROXY??'')+'|A='+(process.env.ALL_PROXY??''))"`;
    const r = await c.run(probe);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.value.stdout.trim(), 'H=|N=|A=');
  });
});

test('net-policy ②：policy on + 端口在座 → 前台 run 子进程见代理十字段注入', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    c.setNetworkProxyPort(34567);
    const probe = `node -e "console.log('H='+(process.env.HTTP_PROXY??'')+'|S='+(process.env.HTTPS_PROXY??'')+'|L='+(process.env.http_proxy??'')+'|U='+(process.env.https_proxy??'')+'|N='+(process.env.NO_PROXY??'')+'|M='+(process.env.no_proxy??'')+'|A='+(process.env.ALL_PROXY??'')+'|B='+(process.env.all_proxy??'')+'|P='+(process.env.npm_config_proxy??'')+'|Q='+(process.env.npm_config_https_proxy??''))"`;
    const r = await c.run(probe);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(
      r.value.stdout.trim(),
      'H=http://127.0.0.1:34567|S=http://127.0.0.1:34567|L=http://127.0.0.1:34567|U=http://127.0.0.1:34567|N=|M=|A=http://127.0.0.1:34567|B=http://127.0.0.1:34567|P=http://127.0.0.1:34567|Q=http://127.0.0.1:34567',
      '十字段齐：HTTP(S)_PROXY 大小写四名 = 代理 URL，NO_PROXY 双名显式清空，ALL_PROXY 与 npm_config(_https)_proxy 四名同 URL（npm 优先读后两名）',
    );
  });
});

test('net-policy ③：宿主预设 socks/corp 代理（含 npm 两名）→ 注入覆写中和（防继承绕过与 socks/npm 绕行）', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    process.env.ALL_PROXY = 'socks5://x';
    process.env.HTTPS_PROXY = 'http://corp-proxy:8080';
    process.env.npm_config_proxy = 'http://corp-npm:8080';
    process.env.npm_config_https_proxy = 'socks5://hostile-npm';
    c.setNetworkProxyPort(34567);
    const probe = `node -e "console.log('A='+(process.env.ALL_PROXY??'')+'|S='+(process.env.HTTPS_PROXY??'')+'|N='+(process.env.NO_PROXY??'')+'|P='+(process.env.npm_config_proxy??'')+'|Q='+(process.env.npm_config_https_proxy??''))"`;
    const r = await c.run(probe);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.value.stdout.trim(), 'A=http://127.0.0.1:34567|S=http://127.0.0.1:34567|N=|P=http://127.0.0.1:34567|Q=http://127.0.0.1:34567', '预设值被同 URL 覆写，不残留 socks/corp 形态（npm 两名同覆）');
  });
});

test('net-policy ④：policy on + full-access → 无代理变量（一期零削弱红线延续锚）', async () => {
  await withNetPolicyChain('full-access', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    c.setNetworkProxyPort(34567);
    const probe = `node -e "console.log('H='+(process.env.HTTP_PROXY??'')+'|N='+(process.env.NO_PROXY??'')+'|A='+(process.env.ALL_PROXY??''))"`;
    const r = await c.run(probe);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.value.stdout.trim(), 'H=|N=|A=', 'full-access 档永不见代理 env（env=undefined 全量继承，清场后即无）');
  });
});

test('net-policy ⑤：GIT_SSH_COMMAND 未设 + helper 命中 → 注入 ProxyCommand；已设 → 原值保持', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    c.setNetworkProxyPort(34567);
    // exists 注入（CJS 模块面补丁，resolveSafe 判界异常用例同款先例；代理原样放行使 shell 解析零扰动）：
    // connect.exe/nc 双平台命中名与平台无关，断言跨平台确定
    const fsRaw = require('fs') as { existsSync: unknown };
    const orig = fsRaw.existsSync as (p: string) => boolean;
    fsRaw.existsSync = ((p: string) => p.endsWith('connect.exe') || p.endsWith('nc') || orig(p)) as typeof fs.existsSync;
    try {
      const probe = `node -e "console.log('G='+process.env.GIT_SSH_COMMAND)"`;
      const hit = await c.run(probe);
      assert.ok(hit.ok, JSON.stringify(hit));
      assert.match(hit.value.stdout, /G=ssh -o ProxyCommand=".*127\.0\.0\.1:34567.*%h %p/, 'helper 命中注入 ssh ProxyCommand 形态');
      // 用户已设 → 尊重不覆盖（复核⑦用户面单一开关）
      process.env.GIT_SSH_COMMAND = 'ssh -i /tmp/mykey';
      const kept = await c.run(probe);
      assert.ok(kept.ok, JSON.stringify(kept));
      assert.match(kept.value.stdout, /G=ssh -i \/tmp\/mykey/, '用户已设 GIT_SSH_COMMAND 原值保持');
    } finally {
      fsRaw.existsSync = orig;
    }
  });
});

test('net-policy 后台链：execEnvLocal 经 execBackground envAll 携带代理变量（execBackground 形态镜像）', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    c.setNetworkProxyPort(34567);
    const envAll = c.execEnvLocal();
    assert.ok(envAll !== undefined, 'policy on + 端口在座：execEnvLocal 应返回注入 env');
    const sb = new ProcessSandbox();
    const chunks: string[] = [];
    let exited: (() => void) | undefined;
    const done = new Promise<void>((r) => { exited = r; });
    const r = await sb.execBackground(`node -e "console.log('H='+(process.env.HTTP_PROXY??'')+'|N='+(process.env.NO_PROXY??''))"`, {
      envAll,
      onData: (d) => chunks.push(d),
      onExit: () => exited?.(),
    });
    assert.ok(r.ok, `提交应成功，实际 ${r.ok ? '' : r.error.code}`);
    await done;
    assert.match(chunks.join(''), /H=http:\/\/127\.0\.0\.1:34567\|N=/, '后台 envAll 整替换通道携带注入（三消费链之三）');
  });
});

// ─── Task 9 对抗扩组（brief ②③）───────────────────────────────────────────────
// ② 中和矩阵抽样面已由 Task 6 ③ 钉死（ALL_PROXY/HTTPS_PROXY 两名）；本组补全量十字段敌意预设与
// 凭据剥离面边界。③ 授权闭环：additionalHosts 装配面 → hosts 视图 → 真代理 CONNECT 拒→放。

test('net-policy ⑥：宿主十字段全套敌意预设 → 子进程所见全为注入值（继承绕行零余量）', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    // 全量敌意预设（Task 6 ③ 只覆写两名的抽样，此处钉十字段全集）：socks/corp 形态混装 +
    // NO_PROXY='*' 通配继承——继承的 NO_PROXY='*' 是最危险的直连豁免旁路（进程按它整段豁免代理），
    // 注入必须压成空串而非保留
    process.env.HTTP_PROXY = 'socks5://hostile-a';
    process.env.HTTPS_PROXY = 'http://corp-a:8080';
    process.env.http_proxy = 'socks5h://hostile-b';
    process.env.https_proxy = 'http://corp-b:8080';
    process.env.ALL_PROXY = 'socks5://hostile-c';
    process.env.all_proxy = 'http://corp-c:8080';
    process.env.npm_config_proxy = 'http://corp-npm:8080';
    process.env.npm_config_https_proxy = 'socks5://hostile-npm';
    process.env.NO_PROXY = '*';
    process.env.no_proxy = '127.0.0.1,localhost';
    c.setNetworkProxyPort(34567);
    const probe = `node -e "console.log('H='+(process.env.HTTP_PROXY??'')+'|S='+(process.env.HTTPS_PROXY??'')+'|L='+(process.env.http_proxy??'')+'|U='+(process.env.https_proxy??'')+'|A='+(process.env.ALL_PROXY??'')+'|B='+(process.env.all_proxy??'')+'|P='+(process.env.npm_config_proxy??'')+'|Q='+(process.env.npm_config_https_proxy??'')+'|N='+(process.env.NO_PROXY??'')+'|M='+(process.env.no_proxy??''))"`;
    const r = await c.run(probe);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(
      r.value.stdout.trim(),
      'H=http://127.0.0.1:34567|S=http://127.0.0.1:34567|L=http://127.0.0.1:34567|U=http://127.0.0.1:34567|A=http://127.0.0.1:34567|B=http://127.0.0.1:34567|P=http://127.0.0.1:34567|Q=http://127.0.0.1:34567|N=|M=',
      '十字段敌意预设全被注入值覆写：socks/corp 形态零残留（npm 两名同覆）、NO_PROXY 通配/点名继承双名压空',
    );
  });
});

test('net-policy ⑦：凭据剥离面不误伤代理面——代理 URL 注入过 childEnvOf 存活，凭据形伴生名照剥（非空泛正断言）', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    // 伴生凭据形对照（负控）：名字含 PROXY 段但尾缀 _TOKEN——注入单点在 childEnvOf 之后，
    // 若剥离面两极误判（按「含 PROXY 放行」或「见 PROXY 剥离」），本用例两侧必有一侧红
    const decoy = 'SX_NET_POLICY_DECOY_TOKEN';
    process.env[decoy] = 'hostile-secret';
    process.env.HTTP_PROXY = 'http://corp:8080'; // 宿主预设：存活值须来自注入而非继承
    c.setNetworkProxyPort(34567);
    try {
      const probe = `node -e "console.log('H='+(process.env.HTTP_PROXY??'')+'|T='+(process.env.${decoy}??''))"`;
      const r = await c.run(probe);
      assert.ok(r.ok, JSON.stringify(r));
      assert.equal(
        r.value.stdout.trim(),
        'H=http://127.0.0.1:34567|T=',
        '代理 URL 注入值过 childEnvOf 剥离面存活（*_PROXY 不属凭据形）；凭据形伴生名照剥',
      );
    } finally {
      delete process.env[decoy];
    }
  });
});

/** 授权闭环夹具（brief ③）：真代理需真 socket 目标——环回目标替身 + 链面 policy on 预置
 *  （net-proxy.test.ts withTarget 同款形态的链面最小集；放行腿走环回孪生零外网）。 */
async function withTargetGrant(fn: (chain: SafetyChain, targetPort: number) => Promise<void>): Promise<void> {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    c.setNetworkProxyPort(34567);
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('grant-ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const targetPort = (server.address() as net.AddressInfo).port;
    try {
      await fn(c, targetPort);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}

/** CONNECT 经代理（net-proxy.test.ts openTunnel 同款）：resolve 于收到隧道响应。 */
function openTunnel(
  proxyPort: number,
  authority: string,
): Promise<{ status: number | undefined; socket: net.Socket; head: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: authority });
    req.on('connect', (res, socket, head) => resolve({ status: res.statusCode, socket, head }));
    req.on('error', reject);
    req.end();
  });
}

/** 收集洞内字节直到对端收口（net-proxy.test.ts readUntilClose 同款）。 */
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

test('net-policy 授权闭环：additionalHosts 装配面 → hosts 视图 → 真代理 CONNECT 拒→放（/add-host upsert 同源，环回孪生零外网）', async () => {
  await withTargetGrant(async (c, targetPort) => {
    // hosts 回调接链的 additionalHosts 视图切片：拒→放翻转可全归因于授权本体——装配全集视图
    // （defaultNetHostsView 拼 LOOPBACK_HOSTS）会让孪生 authority 被环回缺省预先放行、遮蔽翻转；
    // 全集组合面在用例内以视图断言钉住。放行腿走环回孪生 `*.0.0.1` ↔ `127.0.0.1`（零外网）。
    const proxy = await startNetProxy({ hosts: () => c.additionalHostsView() });
    try {
      // 授权前：视图空 → 孪生 authority 拒
      const before = await openTunnel(proxy.port, `127.0.0.1:${targetPort}`);
      assert.equal(before.status, 403, '授权前未列主机应拒');
      await readUntilClose(before.socket, before.head);

      // settings 装配面：setAdditionalHosts 归一（trim）落视图 → 同实例 CONNECT 即放（无重启）
      c.setAdditionalHosts([' *.0.0.1 ']);
      assert.deepEqual([...c.additionalHostsView()], ['*.0.0.1'], '装配面归一：trim 落视图');
      assert.ok(c.defaultNetHostsView().includes('*.0.0.1'), '装配全集视图（hosts 回调真身）应含授权');
      const granted = await openTunnel(proxy.port, `127.0.0.1:${targetPort}`);
      assert.equal(granted.status, 200, '授权后同实例即放（grant-then-allow live）');
      granted.socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
      const raw = await readUntilClose(granted.socket, granted.head);
      assert.ok(raw.includes('grant-ok'), `洞内应达目标：${JSON.stringify(raw)}`);

      // /add-host upsert 同源：重复授权去重不放大；授权面闭而不开——未列外部主机仍拒
      c.addAdditionalHost('*.0.0.1');
      assert.equal(c.additionalHostsView().length, 1, 'upsert 去重：重复授权不放大视图');
      const stillDenied = await openTunnel(proxy.port, 'evil.example:443');
      assert.equal(stillDenied.status, 403, '授权面闭而不开：未列主机仍拒');
      await readUntilClose(stillDenied.socket, stillDenied.head);
    } finally {
      await proxy.close();
    }
  });
});
