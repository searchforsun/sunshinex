import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from './index';

/**
 * disposed 旗（dispose×启动回填竞态，终审 Fix 3）：policy on 的 harness 构造期异步起本地过滤代理，
 * 端口经装配 `.then` 回填链面端口箱。dispose 与回填竞态时，迟到的回填不得复活端口箱——
 * 复活即已 dispose 的会话仍持有出站通道 env（端口箱 null=零代理变量注入=advisory 关闭态）。
 *
 * 测试序（两腿对照防 vacuous pass——处置腿是无复活断言，等待窗不足会虚假通过）：
 * ① 控制腿先跑：不 dispose，轮询到端口箱在座（execEnvLocal 见 HTTP_PROXY）——证本环境代理启动
 *   落定且后续宽限窗量级充分；dispose 后 env 面回归零代理变量。
 * ② 处置腿：构造后**同步** dispose（旗同步置位先于任何 .then 宏任务——单线程事件序保证竞态必现）
 *   → 与控制腿同量级宽限窗内轮询断言端口箱恒 null（迟到的回填被旗拦截，新句柄直接 close）。
 */
/** 代理变量全名单（注入十字段，net-policy.test.ts 夹具同款）：宿主预设 HTTP_PROXY 会让 proxySeen 在
 *  端口箱回填前即真（childEnvOf 透传非凭据名）——控制腿瞬间假落地、处置腿把宿主预设误判为「复活」，
 *  保存/清空/还原是断言前提。 */
const PROXY_NAMES = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'NO_PROXY', 'no_proxy', 'ALL_PROXY', 'all_proxy', 'npm_config_proxy', 'npm_config_https_proxy'] as const;

test('disposed 旗：dispose×启动回填竞态——迟到的代理回填不复活端口箱（控制腿对照等待窗）', async () => {
  const saved = process.env.SUNSHINEX_NETWORK_POLICY;
  const savedProxy: Record<string, string | undefined> = {};
  for (const k of PROXY_NAMES) savedProxy[k] = process.env[k];
  process.env.SUNSHINEX_NETWORK_POLICY = 'on';
  for (const k of PROXY_NAMES) delete process.env[k];
  const roots = [fs.mkdtempSync(path.join(os.tmpdir(), 'sx-dispose-race-a-')), fs.mkdtempSync(path.join(os.tmpdir(), 'sx-dispose-race-b-'))];
  try {
    const proxySeen = (h: Harness): boolean => {
      const env = h.safety.execEnvLocal();
      return env !== undefined && (env.HTTP_PROXY ?? '') !== '';
    };
    const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

    // ① 控制腿：端口箱亚秒窗回填（harness 装配注「端口异步在座（亚秒窗）」，5s 宽限取其数倍）
    const control = new Harness({ root: roots[0]!, mode: 'acceptEdits' });
    const deadline = Date.now() + 5000;
    let landed = false;
    while (Date.now() < deadline) {
      if (proxySeen(control)) {
        landed = true;
        break;
      }
      await sleep(10);
    }
    assert.ok(landed, '控制腿：policy on 装配应回填端口箱（execEnvLocal 见 HTTP_PROXY）——证 startNetProxy 本环境落定、等待窗量级充分');
    await control.dispose();
    assert.ok(!proxySeen(control), 'dispose 摘端口箱：env 面回归零代理变量');

    // ② 处置腿：构造后同步 dispose（旗先于回填置位）→ 同量级宽限窗内端口箱恒 null（无复活）
    const h = new Harness({ root: roots[1]!, mode: 'acceptEdits' });
    await h.dispose();
    const deadline2 = Date.now() + 5000;
    let revived = false;
    while (Date.now() < deadline2) {
      if (proxySeen(h)) {
        revived = true;
        break;
      }
      await sleep(10);
    }
    assert.equal(revived, false, 'disposed 后迟到的代理回填不得复活端口箱（零代理变量，新句柄直接 close）');
    await h.dispose(); // 幂等收口兜底
  } finally {
    if (saved === undefined) delete process.env.SUNSHINEX_NETWORK_POLICY;
    else process.env.SUNSHINEX_NETWORK_POLICY = saved;
    for (const k of PROXY_NAMES) {
      if (savedProxy[k] === undefined) delete process.env[k];
      else process.env[k] = savedProxy[k]!;
    }
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
});
