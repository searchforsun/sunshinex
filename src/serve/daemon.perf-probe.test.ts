import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { SessionJournal } from '../session/journal';

/**
 * 4C-3 探针收编(spec §5.3):SUNSHINEX_PERF_PROBE=1 门控的 daemon 事件循环延迟探针——
 * 未开环境变量:零直方图对象/零定时器,GET /debug/perf 不注册(走既有 404+hint 约定);
 * 开启:monitorEventLoopDelay({resolution:20}) 启动 enable,GET /debug/perf(鉴权同会话维
 * 端点 auth:true)返回 { eventLoop:{p50Ms,p95Ms,p99Ms,maxMs}, journal:{bufferedSessions} }
 * (mean/stddev 附加可选)。断言全结构性:键在场、全部数值叶有限且≥0(即取面+泵环后各读一次,
 * 空直方图 mean/stddev NaN 亦须被护栏网住),不对数值设墙钟阈值——实测口径归 M2 升级门评估(见 daemon.ts)。
 * journal.bufferedSessions=活动缓冲席真值(journal activeBufferedJournals 注册表计数):判别段
 * attach 一席断 1、dispose 归 0——换回常量 0 占位实现即红(D123③)。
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

/** 响应面 totality：递归断言全部数值叶有限（空直方图上 mean/stddev=NaN 亦被此网住） */
function assertAllNumbersFinite(node: unknown, path: string): void {
  if (typeof node === 'number') {
    assert.ok(Number.isFinite(node), `${path} 应为有限数值`);
    return;
  }
  if (node !== null && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) assertAllNumbersFinite(v, `${path}.${k}`);
  }
}

test('perf probe on: GET /debug/perf 走既有鉴权约定(无 Bearer 401),带 token 返回数值百分位', async () => {
  await withDaemon(true, async ({ http }) => {
    const noAuth = await fetch(`${http}/debug/perf`);
    assert.equal(noAuth.status, 401, 'auth:true 同会话维端点:无 token 应 401');

    // 即取面：start 后立刻读一次——直方图可能近空（mean/stddev 零样本=NaN），响应数值面仍须 total
    const early = await fetch(`${http}/debug/perf`, { headers: H });
    assert.equal(early.status, 200, '开启探针:/debug/perf 应 200');
    const earlyBody = (await early.json()) as { journal?: { bufferedSessions?: unknown } };
    assertAllNumbersFinite(earlyBody, 'perf');
    assert.equal(earlyBody.journal?.bufferedSessions, 0,
      '应含 journal.bufferedSessions（真值口径:进程内尚无活动缓冲席=0）');

    // 判别段（D123③）：登记一个活动缓冲席→计数 1（换回常量 0 占位实现即红）;dispose 出表→归 0
    // 席目录独立 mkdtemp（注册表按规范化路径键,与 daemon 数据域无关）;teardown 尽力而为（G8b 先例）
    const seatDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-perf-seat-'));
    const seat = new SessionJournal(seatDir, { buffered: true });
    seat.attach('perf-probe-seat');
    const seated = await fetch(`${http}/debug/perf`, { headers: H });
    assert.equal(seated.status, 200);
    const seatedBody = (await seated.json()) as { journal?: { bufferedSessions?: unknown } };
    assert.equal(seatedBody.journal?.bufferedSessions, 1,
      '活动缓冲席在表:bufferedSessions 应为真值 1(常量 0 占位即红)');
    seat.dispose();
    try { fs.rmSync(seatDir, { recursive: true, force: true }); } catch { /* 空目录,残留留系统清理 */ }

    // 再让事件循环跑一小段（120ms，resolution 20ms → 足量采样）读百分位面：键在场/数值有限且≥0
    await new Promise((r) => setTimeout(r, 120));
    const r = await fetch(`${http}/debug/perf`, { headers: H });
    assert.equal(r.status, 200, '开启探针:/debug/perf 应 200');
    const body = (await r.json()) as { eventLoop?: Record<string, unknown>; journal?: Record<string, unknown> };
    assertAllNumbersFinite(body, 'perf');
    assert.ok(body.eventLoop !== undefined && typeof body.eventLoop === 'object', '应含 eventLoop 块');
    for (const key of ['p50Ms', 'p95Ms', 'p99Ms', 'maxMs'] as const) {
      const v = body.eventLoop[key];
      assert.ok(typeof v === 'number', `eventLoop.${key} 应为数值`);
      assert.ok(v >= 0, `eventLoop.${key} 应≥0(结构断言,不设墙钟阈值)`);
    }
    assert.ok(body.journal !== undefined && typeof body.journal === 'object', '应含 journal 块');
    assert.equal(body.journal.bufferedSessions, 0, 'dispose 出表:bufferedSessions 归 0');
  });
});
