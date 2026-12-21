import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SafetyChain } from './chain';
import { SecurityGuard } from './guard';
import { PolicyEngine } from './policy';
import { ProcessSandbox } from './sandbox';

/**
 * 网络出口策略链面 env 注入组（隔离路线 3 Task 6；Task 9 扩对抗组）：真 ProcessSandbox + 真
 * `node -e` 子进程断言注入事实（chain.test.ts env-strip 组同款形态），后台链镜像
 * sandbox.test.ts execBackground 形态。断言前提对 shell 中立（§14）：node -e 读环境变量。
 *
 * 红线锚：① opt-in（policy 缺省 off——端口在座也不注入）；④ full-access 豁免（一期零削弱延续）。
 */

/** 代理变量全名单（注入八字段）：夹具清场与还原共用同一清单防漂移 */
const PROXY_NAMES = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'NO_PROXY', 'no_proxy', 'ALL_PROXY', 'all_proxy'] as const;

/**
 * 代理注入夹具：policy 槽 + 代理八字段 + GIT_SSH_COMMAND 全量保存/清场/还原——宿主环境自带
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

test('net-policy ②：policy on + 端口在座 → 前台 run 子进程见代理八字段注入', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    c.setNetworkProxyPort(34567);
    const probe = `node -e "console.log('H='+(process.env.HTTP_PROXY??'')+'|S='+(process.env.HTTPS_PROXY??'')+'|L='+(process.env.http_proxy??'')+'|U='+(process.env.https_proxy??'')+'|N='+(process.env.NO_PROXY??'')+'|M='+(process.env.no_proxy??'')+'|A='+(process.env.ALL_PROXY??'')+'|B='+(process.env.all_proxy??''))"`;
    const r = await c.run(probe);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(
      r.value.stdout.trim(),
      'H=http://127.0.0.1:34567|S=http://127.0.0.1:34567|L=http://127.0.0.1:34567|U=http://127.0.0.1:34567|N=|M=|A=http://127.0.0.1:34567|B=http://127.0.0.1:34567',
      '八字段齐：HTTP(S)_PROXY 大小写四名 = 代理 URL，NO_PROXY 双名显式清空，ALL_PROXY 双名同 URL',
    );
  });
});

test('net-policy ③：宿主预设 socks/corp 代理 → 注入覆写中和（防继承绕过与 socks 绕行）', async () => {
  await withNetPolicyChain('acceptEdits', async (c) => {
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    process.env.ALL_PROXY = 'socks5://x';
    process.env.HTTPS_PROXY = 'http://corp-proxy:8080';
    c.setNetworkProxyPort(34567);
    const probe = `node -e "console.log('A='+(process.env.ALL_PROXY??'')+'|S='+(process.env.HTTPS_PROXY??'')+'|N='+(process.env.NO_PROXY??''))"`;
    const r = await c.run(probe);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.value.stdout.trim(), 'A=http://127.0.0.1:34567|S=http://127.0.0.1:34567|N=', '预设值被同 URL 覆写，不残留 socks/corp 形态');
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
