import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';

/**
 * 4C-3 探针收编(spec §5.3):SUNSHINEX_PERF_PROBE=1 门控的 daemon 事件循环延迟探针——
 * 未开环境变量:零直方图对象/零定时器,GET /debug/perf 不注册(走既有 404+hint 约定);
 * 开启:monitorEventLoopDelay({resolution:20}) 启动 enable,GET /debug/perf(鉴权同会话维
 * 端点 auth:true)返回 { eventLoop:{p50Ms,p95Ms,p99Ms,maxMs} }(mean/stddev 附加可选)。
 * 断言全结构性(键在场/数值有限且≥0),不对数值设墙钟阈值——实测口径归 M2 升级门评估(见 daemon.ts)。
 */

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

interface DaemonHandle {
  http: string;
  close: () => Promise<void>;
}

/** 装配样板(同 daemon.contract.test.ts withDaemon 形态):SUNSHINEX_DATA_DIR 钉 tmp,
 *  token 固定 test-token,port 0,staticRoot 恒缺场(404 hint 原样);
 *  perfProbe 控 SUNSHINEX_PERF_PROBE 置位/清位——env 在 new GuiDaemon 时点读取 */
async function withDaemon(perfProbe: boolean, fn: (h: DaemonHandle) => Promise<void>): Promise<void> {
  const tmp = tmpdir('sunshinex-serve-perf-probe-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevProbe = process.env.SUNSHINEX_PERF_PROBE;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  if (perfProbe) process.env.SUNSHINEX_PERF_PROBE = '1';
  else delete process.env.SUNSHINEX_PERF_PROBE;
  try {
    const daemon = new GuiDaemon({
      model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
      staticRoot: path.join(tmp, 'dist-gui-absent'),
    });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    try {
      await fn({ http: `http://127.0.0.1:${s.port}`, close: () => s.close() });
    } finally {
      await s.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevProbe === undefined) delete process.env.SUNSHINEX_PERF_PROBE;
    else process.env.SUNSHINEX_PERF_PROBE = prevProbe;
  }
}

const H = { authorization: 'Bearer test-token' } as Record<string, string>;

test('perf probe off: GET /debug/perf 不注册——404 not found(既有约定),带 token 亦然', async () => {
  await withDaemon(false, async ({ http }) => {
    const r = await fetch(`${http}/debug/perf`, { headers: H });
    assert.equal(r.status, 404, '未开探针:/debug/perf 应不存在(404)');
    const body = (await r.json()) as { error?: string; hint?: string };
    assert.equal(body.error, 'not found');
    assert.ok(typeof body.hint === 'string' && body.hint.length > 0, '404 hint 原样');
  });
});

test('perf probe on: GET /debug/perf 走既有鉴权约定(无 Bearer 401),带 token 返回数值百分位', async () => {
  await withDaemon(true, async ({ http }) => {
    // 先让事件循环跑一小段(120ms,resolution 20ms → 足量采样),百分位面才有观测值
    await new Promise((r) => setTimeout(r, 120));

    const noAuth = await fetch(`${http}/debug/perf`);
    assert.equal(noAuth.status, 401, 'auth:true 同会话维端点:无 token 应 401');

    const r = await fetch(`${http}/debug/perf`, { headers: H });
    assert.equal(r.status, 200, '开启探针:/debug/perf 应 200');
    const body = (await r.json()) as { eventLoop?: Record<string, unknown> };
    assert.ok(body.eventLoop !== undefined && typeof body.eventLoop === 'object', '应含 eventLoop 块');
    for (const key of ['p50Ms', 'p95Ms', 'p99Ms', 'maxMs'] as const) {
      const v = body.eventLoop[key];
      assert.ok(typeof v === 'number', `eventLoop.${key} 应为数值`);
      assert.ok(Number.isFinite(v), `eventLoop.${key} 应有限`);
      assert.ok(v >= 0, `eventLoop.${key} 应≥0(结构断言,不设墙钟阈值)`);
    }
  });
});
