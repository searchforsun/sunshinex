import { describe, it, expect, vi, beforeEach, afterEach , type MockInstance } from 'vitest';
import type { ExternalSessionOpBody, ExternalSessionView, GuiAskAnswer } from './connection-types';
import type { SessionEvent } from '../../src/types';
import { emptyBoard } from './projection';
import { SEEN_PIDS_MAX } from './connection-transport';
import { createConnection } from './connection';
import type { Connection, SnapshotResponse, SettingsView } from './connection';

/**
 * G3.5 连接层状态机桩测(会话维;jsdom 无真 WS/HTTP 服务面):WebSocket/fetch/setTimeout
 * 三桩驱动「每会话 seq 过滤 + 帧按 sessionId 分发 + 指数退避重连 + onReset 全量重放」
 * 全语义——真 WS 全链(subprotocol 鉴权/事件流/快照)在 e2e.test.ts 走真 daemon。假计时器
 * (vi.useFakeTimers)令退避序列可确定性断言;setTimeout spy 记录每次退避时长(1×2^n 帽 30s)。
 */

type FullSnapshot = SnapshotResponse & { lastSeq: number };

/** 最小 WS 桩:记录构造入参(url/protocols)与 close 调用;测试驱动面 openNow/recv/lose/fail */
class WsStub {
  static instances: WsStub[] = [];
  readonly url: string;
  readonly protocols: string | string[] | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  sent: Array<string | ArrayBuffer> = [];
  closeCalls = 0;
  private closed = false;
  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    WsStub.instances.push(this);
  }
  send(data: string | ArrayBuffer): void {
    this.sent.push(data);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCalls++;
  }
  openNow(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  recv(sessionId: string, seq: number, e: SessionEvent): void {
    this.onmessage?.({ data: JSON.stringify({ kind: 'event', sessionId, seq, e }) });
  }
  /** G4 挂起帧(approval/ask:顶层 pid + req;对齐 daemon ApprovalFrame/AskFrame 形) */
  recvApproval(sessionId: string, pid: string, req: unknown): void {
    this.onmessage?.({ data: JSON.stringify({ kind: 'approval', sessionId, pid, req }) });
  }
  recvAsk(sessionId: string, pid: string, req: unknown): void {
    this.onmessage?.({ data: JSON.stringify({ kind: 'ask', sessionId, pid, req }) });
  }
  /** 阶段三 plan-arm 计划审批挂起帧(顶层 pid + req {doc,items};对齐 serve PlanApprovalFrame 形) */
  recvPlanApproval(sessionId: string, pid: string, req: unknown): void {
    this.onmessage?.({ data: JSON.stringify({ kind: 'plan-approval', sessionId, pid, req }) });
  }
  /** P1 Task 7 batch 合帧(对齐 daemon WsBatchFrame 线格式:内嵌事件帧数组,序保持) */
  recvBatch(frames: Array<{ sessionId: string; seq: number; e: SessionEvent }>): void {
    this.onmessage?.({ data: JSON.stringify({ kind: 'batch', frames: frames.map((f) => ({ kind: 'event', ...f })) }) });
  }
  /** G4 reset 通知帧(只挂 kind+sessionId,无 seq/pid) */
  recvReset(sessionId: string): void {
    this.onmessage?.({ data: JSON.stringify({ kind: 'reset', sessionId }) });
  }
  lose(): void {
    this.onclose?.();
  }
  fail(): void {
    this.onerror?.();
  }
}

interface RespLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  /** res.clone()(96d7d43f:delete 409 refs 解析走克隆流)——桩同形,克隆体共享同 JSON 载荷 */
  clone: () => RespLike;
}
const ok = (json: unknown = {}): RespLike => {
  const r: RespLike = { ok: true, status: 200, json: async () => json, clone: () => r };
  return r;
};
const err = (status: number, body: unknown): RespLike => {
  const r: RespLike = { ok: false, status, json: async () => body, clone: () => r };
  return r;
};
const errResp = (status: number): RespLike => {
  const r: RespLike = { ok: false, status, json: async () => ({}), clone: () => r };
  return r;
};
const snap = (lastSeq: number, messages: FullSnapshot['messages'] = []): FullSnapshot => ({
  messages,
  board: emptyBoard(),
  delegations: [],
  status: 'idle',
  lastSeq,
});
const ev = (type: SessionEvent['type'], ts: number): SessionEvent => ({ type, ts });

let conn: Connection | undefined;
let delaySpy: MockInstance<typeof setTimeout>;
let fetchQueue: RespLike[];
const fetchLog: Array<{ url: string; init: RequestInit | undefined }> = [];

const last = (): WsStub => WsStub.instances.at(-1)!;
const delays = (): number[] =>
  delaySpy.mock.calls.map((c) => c[1]).filter((ms): ms is number => typeof ms === 'number');
/** 微任务冲刷:fetch 链(mock body/json/then 各占一拍)确定性落定 */
async function flush(ticks = 8): Promise<void> {
  for (let i = 0; i < ticks; i++) await Promise.resolve();
}

describe('gui connection 状态机(会话维;WS/fetch/计时三桩)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    delaySpy = vi.spyOn(globalThis, 'setTimeout');
    WsStub.instances = [];
    vi.stubGlobal('WebSocket', WsStub);
    fetchQueue = [];
    fetchLog.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        fetchLog.push({ url, init });
        const r = fetchQueue.shift();
        if (r === undefined) throw new Error(`test: unexpected fetch ${url}`);
        return r;
      }),
    );
  });

  afterEach(() => {
    conn?.close();
    conn = undefined;
    vi.unstubAllGlobals();
    delaySpy.mockRestore();
    vi.useRealTimers();
  });

  it('G14.2xx sessionTasks 白名单:exec+subagent 保留,teammate 滤除(队卡专面)', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788/', token: 'tok-1', onEvent: () => {}, onReset: () => {}, backoffBaseMs: 1 });
    last().openNow();
    fetchQueue.push(ok([
      { id: 'b1', kind: 'exec', label: 'pnpm build', status: 'running', startedAt: 1 },
      { id: 's1', kind: 'subagent', label: 'w1', status: 'running', startedAt: 2 },
      { id: 't1', kind: 'teammate', label: 'domain-1', status: 'running', startedAt: 3 },
    ]));
    const rows = await conn.sessionTasks('s1');
    expect(fetchLog.at(-1)!.url).toBe('http://127.0.0.1:7788/session/s1/tasks');
    expect(rows.map((r) => r.kind)).toEqual(['exec', 'subagent']);
  });

  it('① 首连:connecting → onReset(先) → open(后);补发帧按 sessionId 分发,同会话等值/旧 seq 丢、每会话基线独立', async () => {
    const trace: string[] = [];
    conn = createConnection({
      baseUrl: 'http://127.0.0.1:7788/',
      token: 'tok-1',
      onEvent: (sessionId, _e, seq) => trace.push(`${sessionId}:${seq}`),
      onReset: () => trace.push('reset'),
      onStateChange: (st) => trace.push(`state:${st}`),
      backoffBaseMs: 1,
    });
    expect(conn.state()).toBe('connecting');
    const ws = last();
    expect(ws.url).toBe('ws://127.0.0.1:7788/events?batch=1');
    expect(ws.protocols).toEqual(['bearer.tok-1']);
    // 建立:先 onReset(上层清投影)再进 open 态;建立后帧即投(无快照等待窗)
    ws.openNow();
    expect(trace).toEqual(['state:connecting', 'reset', 'state:open']);
    // daemon 连接即补发全部会话缓冲:两会话交错到达(daemon 按会话序逐会话补发,跨会话 seq 不保序)
    ws.recv('s1', 1, ev('token', 1));
    ws.recv('s2', 2, ev('token', 2));
    ws.recv('s1', 3, ev('token', 3));
    expect(trace).toEqual(['state:connecting', 'reset', 'state:open', 's1:1', 's2:2', 's1:3']);
    // 同会话等值/旧 seq 丢;s1 前进不拦 s2(每会话独立基线——全局单基线会误丢他会话帧)
    ws.recv('s1', 3, ev('token', 4));
    ws.recv('s1', 2, ev('token', 5));
    ws.recv('s2', 4, ev('token', 6));
    expect(trace).toEqual(['state:connecting', 'reset', 'state:open', 's1:1', 's2:2', 's1:3', 's2:4']);
  });

  it('② 掉线重连:onclose → reconnecting → 退避后新连 open → 第二次 onReset(基线清零全量重放);连续失败退避 1,2,4 递增', async () => {
    const seen: string[] = [];
    let resets = 0;
    conn = createConnection({
      baseUrl: 'http://127.0.0.1:7788',
      token: 't',
      onEvent: (sessionId, _e, seq) => seen.push(`${sessionId}:${seq}`),
      onReset: () => {
        resets += 1;
      },
      backoffBaseMs: 1,
    });
    const ws1 = last();
    ws1.openNow();
    ws1.recv('s1', 5, ev('token', 1)); // 旧连接已见 s1:5
    expect(conn.state()).toBe('open');
    // —— 掉线:reconnecting → 1ms 退避 → 新连接 ——
    ws1.lose();
    expect(conn.state()).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1); // 退避 1×2^0 = 1ms
    const ws2 = last();
    expect(ws2).not.toBe(ws1);
    ws2.openNow();
    expect(resets).toBe(2); // 每次建立都 onReset(首连+重连同路径)
    expect(conn.state()).toBe('open');
    // 全量重放裁定:重连补发帧 seq ≤ 旧连接已见的 5 也投(上层已清投影,重放不双应用)
    ws2.recv('s1', 5, ev('token', 2));
    expect(seen).toEqual(['s1:5', 's1:5']);
    // —— 连续失败(其间无成功建立)退避递增 1→2→4;成功建立已把计数清零,故重启于 1 ——
    ws2.lose();
    expect(conn.state()).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1);
    last().lose();
    await vi.advanceTimersByTimeAsync(2);
    last().lose();
    await vi.advanceTimersByTimeAsync(4);
    expect(WsStub.instances.length).toBe(5);
    expect(delays()).toEqual([1, 1, 2, 4]);
  });

  it('②b 退避帽:delay = min(base×2^n, 30000)——基数超帽也只等 30s', async () => {
    conn = createConnection({
      baseUrl: 'http://x/',
      token: 't',
      onEvent: () => {},
      onReset: () => {},
      backoffBaseMs: 40_000,
    });
    const ws1 = last();
    ws1.openNow();
    ws1.lose();
    expect(delays()).toEqual([30_000]);
  });

  it('③ 显式 close:closed + 断 socket + 清退避计时器;此后掉线事件不再造新连接', async () => {
    conn = createConnection({ baseUrl: 'http://x', token: 't', onEvent: () => {}, onReset: () => {}, backoffBaseMs: 1 });
    const ws1 = last();
    ws1.openNow();
    conn.close();
    expect(conn.state()).toBe('closed');
    expect(ws1.closeCalls).toBe(1);
    conn.close(); // 幂等
    expect(ws1.closeCalls).toBe(1);
    ws1.lose(); // close 后迟到的 onclose(真实 socket 会回放)
    await vi.runAllTimersAsync(); // 若退避计时器未清,此处会造出新连接
    expect(WsStub.instances.length).toBe(1);
    expect(conn.state()).toBe('closed');
  });

  it('③b 掉线转 reconnecting 后显式 close:已排定的重连被取消(onerror 路径同收口)', async () => {
    conn = createConnection({ baseUrl: 'http://x', token: 't', onEvent: () => {}, onReset: () => {}, backoffBaseMs: 1 });
    const ws1 = last();
    ws1.openNow();
    ws1.fail(); // onerror → 与 onclose 同收口
    expect(conn.state()).toBe('reconnecting');
    conn.close();
    await vi.runAllTimersAsync();
    expect(WsStub.instances.length).toBe(1);
    expect(conn.state()).toBe('closed');
  });

  it('④ seq 单调(每会话):乱序旧帧丢,新帧投且基线前进;非 event 帧/坏 JSON/无 seq/无 sessionId 帧忽略', async () => {
    const seen: string[] = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: (sessionId, _e, seq) => seen.push(`${sessionId}:${seq}`),
      onReset: () => {},
      backoffBaseMs: 1,
    });
    const ws = last();
    ws.openNow();
    ws.recv('s1', 8, ev('token', 1)); // 新 → 投,基线→8
    ws.recv('s1', 7, ev('token', 2)); // 乱序旧帧 → 丢
    ws.recv('s1', 6, ev('token', 3)); // 同上 → 丢
    expect(seen).toEqual(['s1:8']);
    // 非 event 帧(hello 等外形)、坏 JSON、无 seq/无 sessionId 的 event 帧:忽略且不动基线
    ws.onmessage?.({ data: JSON.stringify({ kind: 'hello' }) });
    ws.onmessage?.({ data: 'not-json' });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'event', sessionId: 's1', e: ev('token', 4) }) });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'event', seq: 9, e: ev('token', 5) }) });
    ws.recv('s1', 9, ev('token', 6));
    expect(seen).toEqual(['s1:8', 's1:9']);
  });

  it('⑤ sessionSnapshot:应答抬高该会话过滤基线(≤ lastSeq 迟到帧丢、> 投);他会话基线不受扰', async () => {
    const seen: string[] = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: (sessionId, _e, seq) => seen.push(`${sessionId}:${seq}`),
      onReset: () => {},
      backoffBaseMs: 1,
    });
    const ws = last();
    ws.openNow();
    // messages[].seq=4 是内核条目序号（与 wire seq 不同域）——水位只认快照 wire 水位 lastSeq=7
    fetchQueue.push(ok(snap(7, [{ kind: 'user', md: '', ts: 1, seq: 4 }])));
    const resp = await conn.sessionSnapshot('s1');
    expect(resp.lastSeq).toBe(7);
    await flush();
    ws.recv('s1', 7, ev('token', 1)); // ≤ 快照 wire 水位 7 → 丢（≤lastSeq 的帧效果已全在快照里,双应用防线）
    ws.recv('s1', 8, ev('token', 2)); // > → 投
    ws.recv('s2', 3, ev('token', 3)); // 他会话独立基线 → 投
    expect(seen).toEqual(['s1:8', 's2:3']);
  });

  it('⑤d 快照水位只认 wire seq（resp.lastSeq）:messages[].seq 是内核条目序号,不得当 seq 门——daemon 重启恢复会话首轮帧错序回归锚', async () => {
    const seen: string[] = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: (sessionId, _e, seq) => seen.push(`${sessionId}:${seq}`),
      onReset: () => {},
      backoffBaseMs: 1,
    });
    const ws = last();
    ws.openNow();
    // daemon 重启后恢复会话：快照 messages 已含内核序号 1..5，但本纪元 wire seq 尚未发帧（lastSeq=0）
    fetchQueue.push(ok(snap(0, [{ kind: 'user', md: '', ts: 1, seq: 5 }])));
    await conn.sessionSnapshot('s1');
    await flush();
    // 首轮 wire seq 从 1 重计：必须全投（拿内核序号 5 抬门会把 model-start 等低 seq 帧全灭→运行中行落工具行后）
    ws.recv('s1', 1, ev('token', 1));
    ws.recv('s1', 3, ev('model-start', 2));
    ws.recv('s1', 5, ev('reasoning', 3));
    expect(seen).toEqual(['s1:1', 's1:3', 's1:5']);
    // 快照 wire 水位到场时仍按 lastSeq 过滤：≤8 已含快照丢,>8 投
    fetchQueue.push(ok(snap(8, [{ kind: 'user', md: '', ts: 1, seq: 5 }])));
    await conn.sessionSnapshot('s1');
    await flush();
    ws.recv('s1', 6, ev('token', 4)); // ≤8 → 丢（快照已含）
    ws.recv('s1', 9, ev('token', 5)); // >8 → 投
    expect(seen).toEqual(['s1:1', 's1:3', 's1:5', 's1:9']);
  });

  it('⑤c bumpSeq=false 辅助拉取不抬过滤基线(2026-11-04 根修锚:批准后 mode 轻同步拉快照若抬门,回执落定 executor 同拍恢复的在途 tool-result 帧被当重放吞=交稿行永卡提交中)', async () => {
    const seen: string[] = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: (sessionId, _e, seq) => seen.push(`${sessionId}:${seq}`),
      onReset: () => {},
      backoffBaseMs: 1,
    });
    const ws = last();
    ws.openNow();
    fetchQueue.push(ok(snap(9)));
    await conn.sessionSnapshot('s1', undefined, { bumpSeq: false });
    await flush();
    expect(seen).toEqual([]);
    ws.recv('s1', 9, ev('token', 1)); // 基线未抬:同序在途帧照投(对照 ⑤ 同序即丢)
    expect(seen).toEqual(['s1:9']);
  });

  it('⑤b 慢到 snapshot 应答:掉线换代后落定不抬基线——不污新连接的全量重放窗', async () => {
    const seen: string[] = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: (sessionId, _e, seq) => seen.push(`${sessionId}:${seq}`),
      onReset: () => {},
      backoffBaseMs: 1,
    });
    const ws1 = last();
    ws1.openNow();
    fetchQueue.push(ok(snap(9)));
    const pending = conn.sessionSnapshot('s1'); // 发起于旧代
    ws1.lose(); // 掉线换代(应答在途)
    await vi.advanceTimersByTimeAsync(1);
    const ws2 = last();
    ws2.openNow(); // 新连接建立:基线清零
    expect(await pending).toMatchObject({ lastSeq: 9 }); // 慢到应答仍返回给调用方
    // 若慢到应答抬了基线,seq 6(≤9)会被误丢——全量重放窗必须放行
    ws2.recv('s1', 6, ev('token', 1));
    expect(seen).toEqual(['s1:6']);
  });

  it('⑥ HTTP 面(会话维):workspaces/sessionsOf/dirpicker/newSession/attach 与 :id 三动作的 URL/method/body;query 路径编码;非 2xx 抛错含 status', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    expect(conn.state()).toBe('connecting'); // WS 停在 connecting——HTTP 面独立可用
    fetchQueue.push(
      ok([{ slug: 'a', mtime: 1, sessionCount: 2 }]), // workspaces
      ok([]), // sessionsOf
      ok({ path: '/home', parent: '/', dirs: [] }), // dirpicker()
      ok({ path: '/w', parent: '/home', dirs: [] }), // dirpicker('/w')
      ok({ ok: true, sessionId: 's1' }), // newSession
      ok(), // attach
      ok(), // sessionSubmit
      ok(), // sessionSteer
      ok(), // sessionInterrupt
    );
    await conn.workspaces();
    await conn.sessionsOf('/root with space');
    await conn.dirpicker();
    await conn.dirpicker('/w');
    const { sessionId } = await conn.newSession('/w');
    expect(sessionId).toBe('s1');
    await conn.attach('s1', 'j1');
    await conn.sessionSubmit('s1', 'goal x');
    await conn.sessionSteer('s1', '运行中插话');
    await conn.sessionInterrupt('s1');
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/workspaces',
      'http://127.0.0.1:7788/sessions?root=%2Froot%20with%20space',
      'http://127.0.0.1:7788/dirpicker',
      'http://127.0.0.1:7788/dirpicker?path=%2Fw',
      'http://127.0.0.1:7788/session/new',
      'http://127.0.0.1:7788/session/s1/attach',
      'http://127.0.0.1:7788/session/s1/submit',
      'http://127.0.0.1:7788/session/s1/steer',
      'http://127.0.0.1:7788/session/s1/interrupt',
    ]);
    expect(fetchLog[4]?.init?.method).toBe('POST');
    expect(fetchLog[4]?.init?.body).toBe(JSON.stringify({ root: '/w' }));
    expect(fetchLog[5]?.init?.body).toBe(JSON.stringify({ journalId: 'j1' }));
    expect(fetchLog[6]?.init?.body).toBe(JSON.stringify({ goal: 'goal x' }));
    expect(fetchLog[7]?.init?.body).toBe(JSON.stringify({ text: '运行中插话' }));
    // Bearer + json 头(POST 面)
    expect(fetchLog[6]?.init?.headers).toEqual({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    // 非 2xx:错误消息含路径与 status
    fetchQueue.push(errResp(409));
    await expect(conn.sessionSubmit('s1', 'g')).rejects.toThrow('/session/s1/submit -> 409');
  });

  it('⑥b newSession sunx 三参(2026-11-15 sunx P1 Task 4):第 5 参 opts 透传 kind/name/charter 进 body;缺席时 body 与旧形态逐字节相同(向后兼容锚)', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    // sunx 形态：三键齐发
    fetchQueue.push(ok({ ok: true, sessionId: 'sx1' }));
    await conn.newSession('/w', 'acceptEdits', true, 'feat-x', { kind: 'sunx', name: '编排者甲', charter: 'Be terse. Ship small.' });
    expect(fetchLog[0]?.init?.body).toBe(JSON.stringify({ root: '/w', mode: 'acceptEdits', worktree: true, branch: 'feat-x', kind: 'sunx', name: '编排者甲', charter: 'Be terse. Ship small.' }));
    // 仅 kind（无名字/品性）：只发 kind 键
    fetchQueue.push(ok({ ok: true, sessionId: 'sx2' }));
    await conn.newSession('/w', undefined, undefined, undefined, { kind: 'sunx' });
    expect(fetchLog[1]?.init?.body).toBe(JSON.stringify({ root: '/w', kind: 'sunx' }));
    // opts 缺席：body 恒 {root}（既有锚测试 ⑥ 同断言,此处再钉一次向后兼容语义）
    fetchQueue.push(ok({ ok: true, sessionId: 's1' }));
    await conn.newSession('/w');
    expect(fetchLog[2]?.init?.body).toBe(JSON.stringify({ root: '/w' }));
    // 空白 name/charter 不发键（省发纪律与 branch 同口径）
    fetchQueue.push(ok({ ok: true, sessionId: 's2' }));
    await conn.newSession('/w', undefined, undefined, undefined, { kind: 'sunx', name: '   ', charter: '' });
    expect(fetchLog[3]?.init?.body).toBe(JSON.stringify({ root: '/w', kind: 'sunx' }));
  });

  it('⑦ 旧名退役:返回面无裸端点方法 submit/steer/interrupt/snapshot(G3.5 删旧名裁定——compile 层互补的运行时形状断言)', () => {
    conn = createConnection({ baseUrl: 'http://x', token: 't', onEvent: () => {}, onReset: () => {} });
    const face = conn as unknown as Record<string, unknown>;
    expect(face.submit).toBeUndefined();
    expect(face.steer).toBeUndefined();
    expect(face.interrupt).toBeUndefined();
    expect(face.snapshot).toBeUndefined();
    // 会话维新面在场
    expect(typeof conn.sessionSubmit).toBe('function');
    expect(typeof conn.sessionSteer).toBe('function');
    expect(typeof conn.sessionInterrupt).toBe('function');
    expect(typeof conn.sessionSnapshot).toBe('function');
    expect(typeof conn.workspaces).toBe('function');
    expect(typeof conn.sessionsOf).toBe('function');
    expect(typeof conn.dirpicker).toBe('function');
    expect(typeof conn.newSession).toBe('function');
    expect(typeof conn.attach).toBe('function');
    // G4 回执/回收面在场
    expect(typeof conn.replyApproval).toBe('function');
    expect(typeof conn.replyAsk).toBe('function');
    expect(typeof conn.deleteSession).toBe('function');
  });

  it('⑧ G4 挂起/reset 帧路由:approval/ask 按 (sessionId,pid,req) 回调;pid 去重(重连重发幂等);reset 不去重(帧帧回调)', async () => {
    const approvals: Array<[string, string, unknown]> = [];
    const asks: Array<[string, string, unknown]> = [];
    const resets: string[] = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: () => {},
      onReset: () => {},
      onApproval: (sessionId, pid, req) => approvals.push([sessionId, pid, req]),
      onAsk: (sessionId, pid, req) => asks.push([sessionId, pid, req]),
      onResetSession: (sessionId) => resets.push(sessionId),
      backoffBaseMs: 1,
    });
    const ws = last();
    ws.openNow();
    // —— 三 kind 各投:回调收 (sessionId, 帧顶层 pid, req 原文) ——
    const apReq = { id: 'ap-1', kind: 'write', subject: 'rm -rf /tmp/x', reason: 'destructive' };
    const askReq = { question: 'which?', options: [{ label: 'a' }, { label: 'b' }], multiple: true, customIndex: 2 };
    ws.recvApproval('s1', 'p-ap', apReq);
    ws.recvAsk('s2', 'p-ask', askReq);
    ws.recvReset('s1');
    expect(approvals).toEqual([['s1', 'p-ap', apReq]]);
    expect(asks).toEqual([['s2', 'p-ask', askReq]]);
    expect(resets).toEqual(['s1']);
    // —— pid 去重:同 pid 重复帧(approval/ask)只回调一次 ——
    ws.recvApproval('s1', 'p-ap', apReq);
    ws.recvApproval('s1', 'p-ap', apReq);
    ws.recvAsk('s2', 'p-ask', askReq);
    expect(approvals).toHaveLength(1);
    expect(asks).toHaveLength(1);
    // —— 异 pid 照常投;跨会话同 pid 也去重(pid 是 daemon 级铸票,全局唯一) ——
    ws.recvApproval('s1', 'p-ap2', apReq);
    expect(approvals).toHaveLength(2);
    // —— reset 不去重:每次到达都回调(一次 HTTP reset = 一次通知帧) ——
    ws.recvReset('s1');
    ws.recvReset('s1');
    expect(resets).toEqual(['s1', 's1', 's1']);
    // —— 坏形态忽略:无 sessionId / 无 pid / req 非对象 ——
    ws.onmessage?.({ data: JSON.stringify({ kind: 'approval', pid: 'p-x', req: apReq }) });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'approval', sessionId: 's1', req: apReq }) });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'ask', sessionId: 's1', pid: 'p-y' }) });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'reset' }) });
    expect(approvals).toHaveLength(2);
    expect(asks).toHaveLength(1);
    expect(resets).toHaveLength(3);
    // —— 重连重发幂等:掉线重连后 daemon 同 pid 重发 → 仍零新增回调 ——
    ws.lose();
    await vi.advanceTimersByTimeAsync(1);
    const ws2 = last();
    ws2.openNow();
    ws2.recvApproval('s1', 'p-ap', apReq);
    ws2.recvAsk('s2', 'p-ask', askReq);
    expect(approvals).toHaveLength(2);
    expect(asks).toHaveLength(1);
  });

  it('⑧c 4C-1 seenPids FIFO 有界(SEEN_PIDS_MAX=2000):超帽淘汰最早入表者——挤出 pid 重发再投,在册 pid 重发仍幂等', () => {
    const approvals: Array<[string, string]> = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: () => {},
      onReset: () => {},
      onApproval: (sessionId, pid) => approvals.push([sessionId, pid]),
      backoffBaseMs: 1,
    });
    const ws = last();
    ws.openNow();
    const req = { id: 'ap-1', kind: 'write', subject: 'x', reason: 'y' };
    // 2001 个异 pid:全部首投(去重表满,最早的 p-0 被挤出)
    for (let i = 0; i <= SEEN_PIDS_MAX; i += 1) ws.recvApproval('s1', `p-${i}`, req);
    expect(approvals).toHaveLength(SEEN_PIDS_MAX + 1);
    // 在册 pid(最新)重发:仍幂等零新增
    ws.recvApproval('s1', `p-${SEEN_PIDS_MAX}`, req);
    expect(approvals).toHaveLength(SEEN_PIDS_MAX + 1);
    // 最早入表 pid(p-0)已被 FIFO 挤出:重发再投(有界的既定代价;daemon pid 进程盐保证跨重启不撞号)
    ws.recvApproval('s1', 'p-0', req);
    expect(approvals).toHaveLength(SEEN_PIDS_MAX + 2);
    expect(approvals[0]).toEqual(['s1', 'p-0']);
    expect(approvals.at(-1)).toEqual(['s1', 'p-0']);
  });

  it('⑧b 阶段三 plan-arm plan-approval 挂起帧路由+回执 HTTP 面(spec §5.1):同 approval/ask 通道加 kind 分支——pid 去重/坏形态忽略/POST /plan-approval/:pid 决策体 {approved,feedback?}', async () => {
    const plans: Array<[string, string, unknown]> = [];
    conn = createConnection({
      baseUrl: 'http://x',
      token: 't',
      onEvent: () => {},
      onReset: () => {},
      onPlanApproval: (sessionId, pid, req) => plans.push([sessionId, pid, req]),
      backoffBaseMs: 1,
    });
    const ws = last();
    ws.openNow();
    // —— 挂起帧:payload {doc,items} 原文透传 ——
    const req = { doc: '# 计划', items: ['A', 'B'] };
    ws.recvPlanApproval('s1', 'p-plan', req);
    expect(plans).toEqual([['s1', 'p-plan', req]]);
    // —— pid 去重:同 pid 重复帧(重连重发)只回调一次 ——
    ws.recvPlanApproval('s1', 'p-plan', req);
    expect(plans).toHaveLength(1);
    // —— 异 pid 照常投 ——
    ws.recvPlanApproval('s1', 'p-plan2', req);
    expect(plans).toHaveLength(2);
    // —— 坏形态忽略:无 sessionId / 无 pid / req 非对象 ——
    ws.onmessage?.({ data: JSON.stringify({ kind: 'plan-approval', pid: 'p-x', req }) });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'plan-approval', sessionId: 's1', req }) });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'plan-approval', sessionId: 's1', pid: 'p-z' }) });
    expect(plans).toHaveLength(2);
    // —— 回执 HTTP 面:POST /plan-approval/:pid,决策体 {approved,feedback?} 原样落 body;404 抛错含 status ——
    fetchQueue.push(ok(), ok(), errResp(404));
    await conn.replyPlanApproval('p 1', { approved: true });
    await conn.replyPlanApproval('p 2', { approved: false, feedback: '第二步拆细' });
    await expect(conn.replyPlanApproval('p 3', { approved: true })).rejects.toThrow(/404/);
    expect(
      fetchLog.slice(-3).map((f) => ({ url: f.url, body: JSON.parse(String(f.init?.body ?? '{}')) })),
    ).toEqual([
      { url: 'http://x/plan-approval/p%201', body: { approved: true } },
      { url: 'http://x/plan-approval/p%202', body: { approved: false, feedback: '第二步拆细' } },
      { url: 'http://x/plan-approval/p%203', body: { approved: true } },
    ]);
  });

  it('⑨ G4 回执/回收 HTTP 面:replyApproval/replyAsk/deleteSession 的 URL/method/body;非 2xx 抛错含 status', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    const answer: GuiAskAnswer = { type: 'selected', labels: ['a', 'b'] };
    fetchQueue.push(ok(), ok(), ok(), ok(), ok(), ok());
    await conn.replyApproval('p 1', 'always');
    await conn.replyAsk('p/2', answer);
    await conn.replyAsk('p/2', { type: 'custom', text: '自定义答复' });
    await conn.replyAsk('p/2', { type: 'dismissed' });
    await conn.deleteSession('s 9');
    await conn.deleteSession('s9');
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/approval/p%201',
      'http://127.0.0.1:7788/ask/p%2F2/reply',
      'http://127.0.0.1:7788/ask/p%2F2/reply',
      'http://127.0.0.1:7788/ask/p%2F2/reply',
      'http://127.0.0.1:7788/session/s%209/delete',
      'http://127.0.0.1:7788/session/s9/delete',
    ]);
    expect(fetchLog.map((f) => f.init?.method)).toEqual(Array(6).fill('POST'));
    expect(fetchLog[0]?.init?.body).toBe(JSON.stringify({ decision: 'always' }));
    expect(fetchLog[1]?.init?.body).toBe(JSON.stringify({ answer }));
    expect(fetchLog[2]?.init?.body).toBe(JSON.stringify({ answer: { type: 'custom', text: '自定义答复' } }));
    expect(fetchLog[3]?.init?.body).toBe(JSON.stringify({ answer: { type: 'dismissed' } }));
    expect(fetchLog[4]?.init?.body).toBeUndefined(); // delete 无 body
    // 已决 pid 404 → 抛错含路径与 status(GUI 侧失败也移卡,不静默吞)
    fetchQueue.push(errResp(404));
    await expect(conn.replyApproval('p-1', 'allow')).rejects.toThrow('/approval/p-1 -> 404');
  });

  it('⑩ G8c 设置读面(GET):settings/settingsRaw/mcpServers/agentsView/skillsGroups/memoryStats 的 URL/query 形与应答解码;root 缺省省查询参;路径编码', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    const view: SettingsView = {
      keys: [
        { key: 'model', value: 'openai/gpt', source: 'project', envOverride: false },
        { key: 'apiKey', value: 'sk-env', source: 'env', envOverride: true },
      ],
      permissions: {
        merged: { deny: ['Bash(rm:*)'], allow: ['Read'], additionalDirs: ['/tmp'], additionalHosts: [] },
        project: { deny: [], allow: ['Read'], additionalDirs: [], additionalHosts: [] },
        global: { deny: ['Bash(rm:*)'], allow: [], additionalDirs: ['/tmp'], additionalHosts: [] },
      },
      providers: {
        choices: [
          { id: 'openai/gpt', provider: 'openai', model: 'gpt', baseUrl: 'https://api.x' },
        ],
        apiKeyPresent: { openai: true },
        warnings: ['provider "local" has no models'],
      },
    };
    fetchQueue.push(
      ok(view), // settings('/w 1')(路径含空格——编码面)
      ok(view), // settings()(root 缺省 = 仅全局+env 面)
      ok({ content: '{\n  // JSONC 原文\n}\n' }), // settingsRaw('project','/w','mcp')
      ok({ content: null }), // settingsRaw('global', undefined,'settings')(缺文件空态)
      ok({
        servers: [
          { name: 'fs', transport: 'stdio', command: 'npx', args: ['-y', 'fs-mcp'], envKeys: ['KEY'], source: 'project', shadowed: false },
          { name: 'web', transport: 'http', url: 'https://mcp.x', envKeys: [], source: 'global', shadowed: true },
        ],
      }), // mcpServers('/w')
      ok({
        builtins: [{ role: 'planner', name: 'Planner', framing: 'requirement breakdown, solution and plan' }],
        view: {
          entries: [
            {
              id: 'coder',
              name: 'Coder',
              description: '写码',
              memory: true,
              source: 'project',
              shadowed: false,
              bodyPreview: '正文预览',
            },
            { id: 'coder', name: 'Coder', source: 'global', shadowed: true, bodyPreview: '' },
          ],
          warnings: ['/g/agents/bad/agent.md: malformed frontmatter'],
        },
      }), // agentsView()(root 缺省 = 仅全局清单)
      ok({
        groups: [
          { source: 'project', skills: [{ id: 'pdf', name: 'PDF', description: 'pdf 工具' }] },
          { source: 'user', skills: [{ id: 'scratch' }] },
          { source: 'learned', skills: [] },
        ],
      }), // skillsGroups('/w')
      ok({ entries: 0, lastWriteAt: null }), // memoryStats()(root 缺省 = 零值)
    );
    // —— 应答解码(结构直读,union/嵌套面全展开) ——
    await expect(conn.settings('/w 1')).resolves.toEqual(view);
    await expect(conn.settings()).resolves.toEqual(view);
    await expect(conn.settingsRaw('project', '/w', 'mcp')).resolves.toEqual({ content: '{\n  // JSONC 原文\n}\n' });
    await expect(conn.settingsRaw('global', undefined, 'settings')).resolves.toEqual({ content: null });
    await expect(conn.mcpServers('/w')).resolves.toEqual({
      servers: [
        { name: 'fs', transport: 'stdio', command: 'npx', args: ['-y', 'fs-mcp'], envKeys: ['KEY'], source: 'project', shadowed: false },
        { name: 'web', transport: 'http', url: 'https://mcp.x', envKeys: [], source: 'global', shadowed: true },
      ],
    });
    await expect(conn.agentsView()).resolves.toEqual({
      builtins: [{ role: 'planner', name: 'Planner', framing: 'requirement breakdown, solution and plan' }],
      view: {
        entries: [
          { id: 'coder', name: 'Coder', description: '写码', memory: true, source: 'project', shadowed: false, bodyPreview: '正文预览' },
          { id: 'coder', name: 'Coder', source: 'global', shadowed: true, bodyPreview: '' },
        ],
        warnings: ['/g/agents/bad/agent.md: malformed frontmatter'],
      },
    });
    await expect(conn.skillsGroups('/w')).resolves.toEqual({
      groups: [
        { source: 'project', skills: [{ id: 'pdf', name: 'PDF', description: 'pdf 工具' }] },
        { source: 'user', skills: [{ id: 'scratch' }] },
        { source: 'learned', skills: [] },
      ],
    });

    await expect(conn.memoryStats()).resolves.toEqual({ entries: 0, lastWriteAt: null });
    // scope=all 跨项目视图:root+scope=all 双参定序(技能页项目筛选数据面)
    fetchQueue.push(ok({ groups: [{ source: 'learned', project: 'other', skills: [] }] }));
    await expect(conn.skillsGroups('/w', true)).resolves.toEqual({
      groups: [{ source: 'learned', project: 'other', skills: [] }],
    });
    // —— URL 面:root 缺省省查询参;scope/file 定序;root 路径编码 ——
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/settings?root=%2Fw%201',
      'http://127.0.0.1:7788/settings',
      'http://127.0.0.1:7788/settings/raw?scope=project&root=%2Fw&file=mcp',
      'http://127.0.0.1:7788/settings/raw?scope=global&file=settings',
      'http://127.0.0.1:7788/settings/mcp?root=%2Fw',
      'http://127.0.0.1:7788/settings/agents',
      'http://127.0.0.1:7788/settings/skills?root=%2Fw',
      'http://127.0.0.1:7788/settings/memory-stats',
      'http://127.0.0.1:7788/settings/skills?root=%2Fw&scope=all',
    ]);
    // 读面全 GET 缺省(init.method 不出现)+ Bearer 头(getJson 单点惯例)
    expect(fetchLog.every((f) => f.init?.method === undefined)).toBe(true);
    expect(fetchLog[0]?.init?.headers).toEqual({ authorization: 'Bearer tok' });
    // 非 2xx 透传既有惯例:错误消息含路径与 status
    fetchQueue.push(errResp(400));
    await expect(conn.settingsRaw('project', undefined, 'settings')).rejects.toThrow('/settings/raw?scope=project&file=settings -> 400');
  });

  it('⑩b G8d agentBody(GET /settings/agents/body):URL/query 形(scope&id&root 缺省省参)+ 应答解码;404/400 以 HTTP 失败抛错含 status', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    fetchQueue.push(
      ok({ body: 'frontmatter 之后的完整正文\n多行原样\n' }), // agentBody('project','writer','/w 1')(root 路径编码面)
      ok({ body: '' }), // agentBody('global','mini')(root 缺省省参;空正文合法态)
    );
    await expect(conn.agentBody('project', 'writer', '/w 1')).resolves.toEqual({ body: 'frontmatter 之后的完整正文\n多行原样\n' });
    await expect(conn.agentBody('global', 'mini')).resolves.toEqual({ body: '' });
    // URL 面:root 缺省省查询参(settings 系同款);id 编码
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/settings/agents/body?scope=project&id=writer&root=%2Fw%201',
      'http://127.0.0.1:7788/settings/agents/body?scope=global&id=mini',
    ]);
    expect(fetchLog.every((f) => f.init?.method === undefined)).toBe(true); // 读面全 GET
    expect(fetchLog[0]?.init?.headers).toEqual({ authorization: 'Bearer tok' });
    // 404(缺文件)/400(畸形 frontmatter)透传:错误消息含路径与 status
    fetchQueue.push(errResp(404));
    await expect(conn.agentBody('global', 'gone')).rejects.toThrow('/settings/agents/body?scope=global&id=gone -> 404');
    fetchQueue.push(errResp(400));
    await expect(conn.agentBody('project', 'broken', '/w')).rejects.toThrow('/settings/agents/body?scope=project&id=broken&root=%2Fw -> 400');
  });

  it('⑪ G8c 设置写面(PUT/POST):putSettings/putSettingsRaw/putMcpServers/putAgent/mcpProbe 的 URL/verb/body;void PUT 不解析应答体(200 空体过);非 2xx 抛错含 status', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    // void 写面应答不解析:json() 一经调用即抛——锁「200 {ok} 只查 ok 不读体」(空体 200 同过)
    const bareOk = (): RespLike => { const r: RespLike = { ok: true, status: 200, json: async () => { throw new Error('test: void PUT must not read body'); }, clone: () => r }; return r; };
    const servers = [
      { name: 'fs', command: 'npx', args: ['-y', 'fs-mcp'], env: { KEY: 'V' } },
      { name: 'remote', transport: 'http' as const, url: 'https://mcp.x' },
    ];
    fetchQueue.push(
      bareOk(), // putSettings project
      bareOk(), // putSettings global(root 缺省——设置重构轮:逐项写回来源文件)
      bareOk(), // putSettingsRaw project
      bareOk(), // putSettingsRaw global(root 缺省)
      bareOk(), // putMcpServers
      bareOk(), // putAgent upsert
      bareOk(), // putAgent delete
      ok({ ok: true, tools: [{ name: 'read', description: '读文件' }] }), // mcpProbe(root 缺省)
    );
    const updates = { model: 'openai/gpt', contextWindow: 200000, apiKey: null };
    await conn.putSettings('project', '/w', updates);
    await conn.putSettings('global', undefined, updates);
    await conn.putSettingsRaw('project', '/w', 'settings', '{}\n');
    await conn.putSettingsRaw('global', undefined, 'mcp', '{\n  "mcpServers": {}\n}\n');
    await conn.putMcpServers('/w', servers);
    await conn.putAgent({ root: '/w', scope: 'project', op: 'upsert', id: 'coder', frontmatter: { name: 'Coder', memory: true }, body: '正文' });
    await conn.putAgent({ scope: 'global', op: 'delete', id: 'old-one' });
    await expect(conn.mcpProbe(undefined, 'fs')).resolves.toEqual({ ok: true, tools: [{ name: 'read', description: '读文件' }] });
    // —— URL/verb 面:写面 PUT、probe POST ——
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/settings',
      'http://127.0.0.1:7788/settings',
      'http://127.0.0.1:7788/settings/raw',
      'http://127.0.0.1:7788/settings/raw',
      'http://127.0.0.1:7788/settings/mcp',
      'http://127.0.0.1:7788/settings/agents',
      'http://127.0.0.1:7788/settings/agents',
      'http://127.0.0.1:7788/settings/mcp/probe',
    ]);
    expect(fetchLog.map((f) => f.init?.method)).toEqual(['PUT', 'PUT', 'PUT', 'PUT', 'PUT', 'PUT', 'PUT', 'POST']);
    // —— body 面:字段名/缺省省字段(scope=global 时 root undefined 不落 JSON)逐字 ——
    expect(fetchLog[0]?.init?.body).toBe(JSON.stringify({ scope: 'project', root: '/w', updates }));
    expect(fetchLog[1]?.init?.body).toBe(JSON.stringify({ scope: 'global', updates }));
    expect(fetchLog[2]?.init?.body).toBe(JSON.stringify({ scope: 'project', root: '/w', file: 'settings', content: '{}\n' }));
    expect(fetchLog[3]?.init?.body).toBe(JSON.stringify({ scope: 'global', file: 'mcp', content: '{\n  "mcpServers": {}\n}\n' }));
    expect(fetchLog[4]?.init?.body).toBe(JSON.stringify({ root: '/w', servers }));
    expect(fetchLog[5]?.init?.body).toBe(
      JSON.stringify({ root: '/w', scope: 'project', op: 'upsert', id: 'coder', frontmatter: { name: 'Coder', memory: true }, body: '正文' }),
    );
    expect(fetchLog[6]?.init?.body).toBe(JSON.stringify({ scope: 'global', op: 'delete', id: 'old-one' }));
    expect(fetchLog[7]?.init?.body).toBe(JSON.stringify({ name: 'fs' }));
    // Bearer + json 头(写面)
    expect(fetchLog[0]?.init?.headers).toEqual({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    // —— 非 2xx 透传:400 未知键 / 409 注释面 / 400 缺 root ——
    fetchQueue.push(errResp(400));
    await expect(conn.putSettings('project', '/w', { bogus: 'x' })).rejects.toThrow('/settings -> 400');
    fetchQueue.push(errResp(409));
    await expect(conn.putSettingsRaw('project', '/w', 'settings', '// c\n')).rejects.toThrow('/settings/raw -> 409');
    fetchQueue.push(errResp(400));
    await expect(conn.mcpProbe(undefined, '')).rejects.toThrow('/settings/mcp/probe -> 400');
  });

  it('⑪b T23 putAgentOp(PUT /settings/agents op 四值):URL 钉死既有端点(agents 面无独立 /op——T23 评审修补,path 断言对该缺陷类别免疫)+ global 省 root 的 body 面', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    const bareOk = (): RespLike => { const r: RespLike = { ok: true, status: 200, json: async () => { throw new Error('test: void PUT must not read body'); }, clone: () => r }; return r; };
    fetchQueue.push(
      bareOk(), // enable project(root 带)
      bareOk(), // disable global(root 省参)
      bareOk(), // upsert(frontmatter/body 原样)
    );
    await conn.putAgentOp({ op: 'enable', scope: 'project', root: '/w', id: 'dev' });
    await conn.putAgentOp({ op: 'disable', scope: 'global', id: 'dev' });
    await conn.putAgentOp({ op: 'upsert', scope: 'project', root: '/w', id: 'dev', frontmatter: { name: 'Dev' }, body: '正文' });
    // URL/verb 面:四 op 同打既有 PUT /settings/agents(daemon 路由表唯一 agents 写端点)
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/settings/agents',
      'http://127.0.0.1:7788/settings/agents',
      'http://127.0.0.1:7788/settings/agents',
    ]);
    expect(fetchLog.every((f) => f.init?.method === 'PUT')).toBe(true);
    // body 面:input 原文即请求体(global 省 root 不留空串伪参)
    expect(fetchLog[0]?.init?.body).toBe(JSON.stringify({ op: 'enable', scope: 'project', root: '/w', id: 'dev' }));
    expect(fetchLog[1]?.init?.body).toBe(JSON.stringify({ op: 'disable', scope: 'global', id: 'dev' }));
    expect(fetchLog[2]?.init?.body).toBe(JSON.stringify({ op: 'upsert', scope: 'project', root: '/w', id: 'dev', frontmatter: { name: 'Dev' }, body: '正文' }));
  });

  it('⑪c 2026-10-29 用户裁定 op 族错误透出:非 2xx 读应答体 {error,hint} 组装(hint 随原文拼接);体无 error 字段回落 <path> -> <status> 旧格式', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    // 409 + {error,hint}:GUI 行内错误条呈服务端真因,非裸 path->status 连接层格式
    fetchQueue.push(err(409, { error: 'model m9 not found in provider p2', hint: 'use raw editor' }));
    await expect(
      conn.putProviderOp({ op: 'modelMove', scope: 'global', name: 'p2', model: 'm9', direction: 'up' }),
    ).rejects.toThrow('model m9 not found in provider p2 — use raw editor');
    // 409 + {error} 无 hint:原样透出
    fetchQueue.push(err(409, { error: 'file contains comments' }));
    await expect(conn.putMcpOp({ op: 'add', scope: 'global', name: 'fs', server: {} })).rejects.toThrow('file contains comments');
    // 体无 error 字段(errResp 形):回落 <path> -> <status> 旧格式
    fetchQueue.push(errResp(404));
    await expect(conn.putPermissionOp({ op: 'add', scope: 'global', list: 'deny', value: '/w' })).rejects.toThrow('/settings/permissions/op -> 404');
  });

  it('⑪d scheduled-tasks putJson/del 失败同走 opError 透出:服务端 {error,hint} 到 GUI,不裸显 path->status', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    fetchQueue.push(err(400, { error: 'name must be 1..80 chars' }));
    await expect(conn.updateSchedule('sch 1', {} as never)).rejects.toThrow('name must be 1..80 chars');
    fetchQueue.push(err(404, { error: 'unknown schedule', hint: 'refresh the list' }));
    await expect(conn.deleteSchedule('sch-1')).rejects.toThrow('unknown schedule — refresh the list');
    // 路径编码面一并钉住(与既有 deleteSession 同款)
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/schedules/sch%201',
      'http://127.0.0.1:7788/schedules/sch-1',
    ]);
    expect(fetchLog[0]?.init?.method).toBe('PUT');
    expect(fetchLog[1]?.init?.method).toBe('DELETE');
  });

  it('⑫ G8c mcpProbe 联合应答两态解码:ok:true tools / ok:false error 均 200 正常落定(探测失败是结果非错误码)', async () => {
    conn = createConnection({ baseUrl: 'http://x', token: 't', onEvent: () => {}, onReset: () => {} });
    fetchQueue.push(
      ok({ ok: true, tools: [{ name: 'read' }, { name: 'write', description: '写文件' }] }),
      ok({ ok: false, error: 'connection failed (fs): connect ECONNREFUSED' }),
      ok({ ok: false, error: 'identity mismatch (fs): serverInfo.name=other' }),
    );
    const good = await conn.mcpProbe('/w', 'fs');
    expect(good.ok).toBe(true);
    if (good.ok) {
      // ok:true 分支判别式收窄后 tools 直读
      expect(good.tools).toEqual([{ name: 'read' }, { name: 'write', description: '写文件' }]);
    }
    const bad = await conn.mcpProbe('/w', 'fs');
    expect(bad).toEqual({ ok: false, error: 'connection failed (fs): connect ECONNREFUSED' });
    const bad2 = await conn.mcpProbe('/w', 'fs');
    expect(bad2.ok).toBe(false);
    if (!bad2.ok) expect(bad2.error).toBe('identity mismatch (fs): serverInfo.name=other');
    // root 在场落 body(JSON 逐字)
    expect(fetchLog.every((f) => f.init?.body === JSON.stringify({ root: '/w', name: 'fs' }))).toBe(true);
  });

  it('⑬ 2026-10-21 归档连接面:archiveSession/archivedSessions:POST archive 与 GET sessions/archived 的路径与载荷;非 2xx 抛错含 status', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    const rows = [
      { id: 'j1', slug: 'demo', root: '/w1', title: '自定义名', updatedAt: 10, archivedAt: 20 },
      { id: 'j2', slug: 'other', root: '/w2', updatedAt: 5, archivedAt: 7 },
    ];
    fetchQueue.push(
      ok(), // archiveSession('s 1', true)
      ok(), // archiveSession('s1', false)
      ok(rows), // archivedSessions → 行数组透传
    );
    await conn.archiveSession('s 1', true);
    await conn.archiveSession('s1', false);
    await expect(conn.archivedSessions()).resolves.toEqual(rows);
    // 路径面:id 编码(deleteSession 同款);归档列表跨工作区扁平
    expect(fetchLog.map((f) => f.url)).toEqual([
      'http://127.0.0.1:7788/session/s%201/archive',
      'http://127.0.0.1:7788/session/s1/archive',
      'http://127.0.0.1:7788/sessions/archived',
    ]);
    // 载荷面:POST {archived};列表读面 GET 缺省(无 method 无 body)
    expect(fetchLog[0]?.init?.method).toBe('POST');
    expect(fetchLog[1]?.init?.method).toBe('POST');
    expect(fetchLog[0]?.init?.body).toBe(JSON.stringify({ archived: true }));
    expect(fetchLog[1]?.init?.body).toBe(JSON.stringify({ archived: false }));
    expect(fetchLog[2]?.init?.method).toBeUndefined();
    expect(fetchLog[2]?.init?.body).toBeUndefined();
    // Bearer + json 头(POST 面)
    expect(fetchLog[0]?.init?.headers).toEqual({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    // 非 2xx 透传既有惯例:running 归档 409 → 错误消息含路径与 status
    fetchQueue.push(errResp(409));
    await expect(conn.archiveSession('s1', true)).rejects.toThrow('/session/s1/archive -> 409');
  });

  // P1 Task 7:batch 合帧解包(transport 对上层回调面零变化——onEvent 逐帧,单调 seq 过滤复用 deliver)
  it('⑨ batch 帧:内嵌事件逐帧过 deliver 且单调 seq 过滤生效;批次序保持;URL 声明 batch=1', async () => {
    const got: Array<[string, number]> = [];
    conn = createConnection({
      baseUrl: 'http://127.0.0.1:7788/',
      onEvent: (sessionId, _e, seq) => got.push([sessionId, seq]),
      onReset: () => {},
      backoffBaseMs: 1,
    });
    const ws = last();
    // wsUrl 声明合帧能力(daemon 据此分路;老 URL 语义不变)
    expect(ws.url).toBe('ws://127.0.0.1:7788/events?batch=1');
    ws.openNow();
    // 同批内 [1,2,1]:1/2 投,重复 1 丢(单调过滤复用);批次序保持
    ws.recvBatch([
      { sessionId: 's1', seq: 1, e: ev('token', 1) },
      { sessionId: 's2', seq: 2, e: ev('token', 2) },
      { sessionId: 's1', seq: 1, e: ev('token', 3) },
    ]);
    expect(got).toEqual([['s1', 1], ['s2', 2]]);
    // 批后基线前进:续批 [1(丢,s1 基线等值),3(投)] 同会话单调
    ws.recvBatch([
      { sessionId: 's1', seq: 1, e: ev('token', 4) },
      { sessionId: 's1', seq: 3, e: ev('token', 5) },
    ]);
    expect(got).toEqual([['s1', 1], ['s2', 2], ['s1', 3]]);
    // 坏形态防御:内嵌非 event 形态帧跳过,不投不炸
    ws.onmessage?.({ data: JSON.stringify({ kind: 'batch', frames: [{ kind: 'hello' }, { kind: 'event', sessionId: 's1', seq: 9, e: ev('done', 6) }] }) });
    expect(got).toEqual([['s1', 1], ['s2', 2], ['s1', 3], ['s1', 9]]);
  });

  // remote 主机面(remote-workspace-ssh Task 11,spec §9):六方法封装——URL/verb/body 形状、
  // {hosts} 信封解包、id 编码、凭据载荷原样透传(布尔位应答不回显)
  it('⑭ remote 主机面六方法:remoteHosts 解包 {hosts}/create 全量 body/update 部分补丁(显式空串=清除语义原样透传)/delete/test/dirpicker 的 URL 与 verb', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    const host = {
      id: 'h1', name: 'box', host: 'ops@10.0.0.8', port: 22, auth: 'key' as const,
      keyPath: '/home/me/id_ed25519', hasPassphrase: true, hasPassword: false,
      enabled: true, state: 'ready' as const, lastError: '上次连接失败:auth=key 但 keyPath 缺失',
    };
    fetchQueue.push(
      ok({ hosts: [host] }), // remoteHosts(应答信封 {hosts:[...]})
      ok({ ok: true, host }), // remoteHostCreate(成功回投影行,凭据不回显)
      ok({ ok: true, host }), // remoteHostUpdate(PATCH 部分更新)
      ok({ ok: true }), // remoteHostDelete
      ok({ ok: true, state: 'ready' }), // remoteHostTest
      ok({ path: '/srv', parent: '/', dirs: ['apps', 'logs'] }), // remoteDirpicker
    );
    await expect(conn.remoteHosts()).resolves.toEqual([host]); // 解包 body.hosts——信封不外泄
    const input = {
      name: 'box', host: 'ops@10.0.0.8', port: 22, auth: 'key' as const,
      keyPath: '/home/me/id_ed25519', keyPassphrase: 'pp', password: '', enabled: true,
    };
    await expect(conn.remoteHostCreate(input)).resolves.toEqual({ ok: true, host });
    await expect(conn.remoteHostUpdate('h 1', { enabled: false, keyPassphrase: '' })).resolves.toEqual({ ok: true, host });
    await expect(conn.remoteHostDelete('h 1')).resolves.toEqual({ ok: true });
    await expect(conn.remoteHostTest('h1')).resolves.toEqual({ ok: true, state: 'ready' });
    await expect(conn.remoteDirpicker('h1', '/srv')).resolves.toEqual({ path: '/srv', parent: '/', dirs: ['apps', 'logs'] });
    expect(
      fetchLog.map((f) => ({ url: f.url, method: f.init?.method, body: f.init?.body })),
    ).toEqual([
      { url: 'http://127.0.0.1:7788/remote/hosts', method: undefined, body: undefined },
      { url: 'http://127.0.0.1:7788/remote/hosts', method: 'POST', body: JSON.stringify(input) },
      { url: 'http://127.0.0.1:7788/remote/hosts/h%201', method: 'PATCH', body: JSON.stringify({ enabled: false, keyPassphrase: '' }) },
      { url: 'http://127.0.0.1:7788/remote/hosts/h%201', method: 'DELETE', body: undefined },
      { url: 'http://127.0.0.1:7788/remote/hosts/h1/test', method: 'POST', body: JSON.stringify({}) },
      { url: 'http://127.0.0.1:7788/remote/dirpicker?host=h1&path=%2Fsrv', method: undefined, body: undefined },
    ]);
    // 写面头:Bearer + json(POST/PATCH);读面 GET 缺省
    expect(fetchLog[1]?.init?.headers).toEqual({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    expect(fetchLog[2]?.init?.headers).toEqual({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    // dirpicker path 缺省省参(服务端 '/' 远端根)
    fetchQueue.push(ok({ path: '/', parent: '/', dirs: [] }));
    await expect(conn.remoteDirpicker('h2')).resolves.toEqual({ path: '/', parent: '/', dirs: [] });
    expect(fetchLog.at(-1)!.url).toBe('http://127.0.0.1:7788/remote/dirpicker?host=h2');
  });

  it('⑮ remote 面错误上抛:重名 409/带引用删除 409/test 400 归一化中文——opError 读体透出服务端真因,不裸显 path->status', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    // create 重名 409:{error} 原文透出
    fetchQueue.push(err(409, { error: '同名主机档案已存在:box' }));
    await expect(conn.remoteHostCreate({ name: 'box', host: 'h', auth: 'agent' })).rejects.toThrow('同名主机档案已存在:box');
    // delete 带引用 409:slug 列表随服务端文案透出
    fetchQueue.push(err(409, { error: '仍有工作区引用该主机(demo、w2):请先移除或切换相关工作区后再删除' }));
    await expect(conn.remoteHostDelete('h1')).rejects.toThrow('仍有工作区引用该主机(demo、w2)');
    // test 连接失败 400:归一化中文错误(ok:false 位在场不扰 error 读取)
    fetchQueue.push(err(400, { ok: false, error: '连接失败 (box):all auth attempts failed' }));
    await expect(conn.remoteHostTest('h1')).rejects.toThrow('连接失败 (box):all auth attempts failed');
    // remoteDirpicker GET 失败同纪律(T12;T11 审查携带收敛:getJsonOp 读体透中文,不裸显 path->status)
    fetchQueue.push(err(400, { error: '远程主机未连接(box):请先在设置中连接后再浏览目录' }));
    await expect(conn.remoteDirpicker('h1', '/srv')).rejects.toThrow('远程主机未连接(box):请先在设置中连接后再浏览目录');
    // update 未知 id 404(体无 error 字段):回落 <path> -> <status> 旧格式
    fetchQueue.push(errResp(404));
    await expect(conn.remoteHostUpdate('gone', { enabled: false })).rejects.toThrow('/remote/hosts/gone -> 404');
  });

  /** 外置智能体常驻会话行构造（runner.viewOf wire 形——含 modes/configOptions 双型/commands 全段,
   *  payload 以 ExternalSessionView 类型锚定=镜像类型结构校验面） */
  const extView = (): ExternalSessionView => ({
    key: 'ext-dsh-1',
    specId: 'dsh',
    state: 'ready',
    approval: 'ask',
    catalog: {
      modes: { currentModeId: 'code', availableModes: [{ id: 'code', name: 'Code' }] },
      configOptions: [
        { id: 'model', name: 'Model', type: 'select', category: 'general', currentValue: 'm1', options: [{ value: 'm1', name: 'Model 1' }] },
        { id: 'todo', name: 'Todo', type: 'boolean', currentValue: true },
      ],
      commands: ['compact'],
    },
    capabilities: { loadSession: true, sessionCapabilities: null, promptCapabilities: null },
    startedAt: 1,
    lastActivityAt: 2,
    pinned: false,
  });

  it('⑯ external-sessions 两方法回执形态(external-acp P4):GET list 解包 body.sessions 直通;POST op body 原文直发回 raw body', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788/', token: 'tok', onEvent: () => {}, onReset: () => {}, backoffBaseMs: 1 });
    last().openNow();
    const view = extView();
    fetchQueue.push(ok({ sessions: [view] }));
    await expect(conn.externalSessionsList('s1')).resolves.toEqual([view]);
    expect(fetchLog.at(-1)!.url).toBe('http://127.0.0.1:7788/session/s1/external-sessions');
    // op:body 原文即请求体;应答 raw body 形随 action(open=view/prompt={started,key}/control=view)宽收 unknown
    const body: ExternalSessionOpBody = { action: 'prompt', key: 'ext-dsh-1', prompt: 'hi' };
    fetchQueue.push(ok({ started: true, key: 'ext-dsh-1' }));
    await expect(conn.externalSessionOp('s1', body)).resolves.toEqual({ started: true, key: 'ext-dsh-1' });
    expect(fetchLog.at(-1)!.url).toBe('http://127.0.0.1:7788/session/s1/external-sessions/op');
    expect(fetchLog.at(-1)!.init?.method).toBe('POST');
    expect(fetchLog.at(-1)!.init?.headers).toEqual({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    expect(JSON.parse(fetchLog.at(-1)!.init!.body as string)).toEqual(body);
  });

  it('⑯b external-sessions op 非 200:服务端 {error} 原文透出(opError 纪律——404 unknown session/400 校验域/409 EXTERNAL 同面)', async () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788', token: 'tok', onEvent: () => {}, onReset: () => {} });
    fetchQueue.push(err(404, { error: 'unknown session' }));
    await expect(conn.externalSessionOp('gone', { action: 'open', specId: 'dsh' })).rejects.toThrow('unknown session');
    fetchQueue.push(err(400, { error: 'specId must be a non-empty string' }));
    await expect(conn.externalSessionOp('s1', { action: 'status', key: 'k' })).rejects.toThrow('specId must be a non-empty string');
    fetchQueue.push(err(409, { error: 'external session busy' }));
    await expect(conn.externalSessionOp('s1', { action: 'cancel', key: 'k' })).rejects.toThrow('external session busy');
    // 体无 error 字段:回落 <path> -> <status> 旧格式
    fetchQueue.push(errResp(500));
    await expect(conn.externalSessionOp('s1', { action: 'status', key: 'k' })).rejects.toThrow('/session/s1/external-sessions/op -> 500');
  });
});

/** —— D124 GET 网络层瞬断重试（真计时器:重试背风 120ms sleep 走 setTimeout）——
 *  环回 GET 高载下被对端 RST/瞬拒（probe 实证全为 ECONNRESET/ECONNREFUSED 族）→ 幂等读
 *  一次重试即愈;仅 TypeError+可重试 cause 才重试,HTTP 非 2xx/其他异常不重试（业务语义面） */
describe('D124 GET 网络层瞬断重试(connection fetchGet 单点)', () => {
  beforeEach(() => {
    vi.useRealTimers();
    WsStub.instances = [];
    vi.stubGlobal('WebSocket', WsStub);
    fetchLog.length = 0;
  });

  const fetchErr = (code: string): TypeError => {
    const e = new TypeError('fetch failed');
    (e as { cause?: unknown }).cause = Object.assign(new Error('net'), { code });
    return e;
  };

  it('ECONNRESET 一次 → 重试成功(workspaces 落位,fetch 恰两次)', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(fetchErr('ECONNRESET'))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'w1' }]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788/', token: 'tok-1', onEvent: () => {}, onReset: () => {} });
    last().openNow();
    await expect(conn.workspaces()).resolves.toEqual([{ id: 'w1' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('连续两次 ECONNRESET → 有界(仅一次重试)即抛原 TypeError', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(fetchErr('ECONNRESET'))
      .mockRejectedValueOnce(fetchErr('ECONNRESET'));
    vi.stubGlobal('fetch', fetchMock);
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788/', token: 'tok-1', onEvent: () => {}, onReset: () => {} });
    last().openNow();
    await expect(conn.workspaces()).rejects.toThrow('fetch failed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('不可重试 TypeError(cause 码不在族)→ 零重试即抛', async () => {
    const fetchMock = vi.fn().mockRejectedValue(fetchErr('ERR_BAD_X'));
    vi.stubGlobal('fetch', fetchMock);
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788/', token: 'tok-1', onEvent: () => {}, onReset: () => {} });
    last().openNow();
    await expect(conn.workspaces()).rejects.toThrow('fetch failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('HTTP 500 → 业务 Error 零重试(非网络层,不吞语义)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('boom', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788/', token: 'tok-1', onEvent: () => {}, onReset: () => {} });
    last().openNow();
    await expect(conn.workspaces()).rejects.toThrow('-> 500');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('openVoiceStream：CONNECTING 期 start/音频入队，open 后按序补发；下行帧路由到订阅者', () => {
    conn = createConnection({ baseUrl: 'http://127.0.0.1:7788/', token: 'tok-1', onEvent: () => {}, onReset: () => {} });
    last().openNow();
    const ch = conn.openVoiceStream();
    const ws = last();
    expect(ws.url).toBe('ws://127.0.0.1:7788/voice-stream');
    expect(ws.protocols).toEqual(['bearer.tok-1']);
    const got: string[] = [];
    ch.onMessage((t) => got.push(t));
    ch.send(JSON.stringify({ kind: 'start' }));
    const audio = new ArrayBuffer(4);
    ch.sendAudio(audio);
    expect(ws.sent).toEqual([]);
    ws.openNow();
    expect(ws.sent).toEqual(['{"kind":"start"}', audio]);
    ws.onmessage?.({ data: '{"kind":"ready"}' });
    expect(got).toEqual(['{"kind":"ready"}']);
  });

  it('surface-rpc 帧：校验形态后路由到 onSurfaceRpc 回调（坏载荷忽略）', async () => {
    const got: unknown[] = [];
    conn = createConnection({
      baseUrl: 'http://127.0.0.1:7788/',
      token: 'tok-1',
      onEvent: () => {},
      onReset: () => {},
      onSurfaceRpc: (f) => { got.push(f); },
    });
    last().openNow();
    const ws = last();
    ws.onmessage?.({ data: JSON.stringify({ kind: 'surface-rpc', requestId: 'r1', sessionId: 's1', surfaceId: 'surf', callFunction: { '@call': 'fmt', catalogId: 'cat', args: { value: 'x' } }, timeoutMs: 1000 }) });
    ws.onmessage?.({ data: JSON.stringify({ kind: 'surface-rpc', requestId: '', sessionId: 's1', surfaceId: 'surf', callFunction: { '@call': 'fmt', args: {} }, timeoutMs: 1000 }) });
    await flush();
    expect(got).toEqual([{
      kind: 'surface-rpc',
      requestId: 'r1',
      sessionId: 's1',
      surfaceId: 'surf',
      callFunction: { '@call': 'fmt', catalogId: 'cat', args: { value: 'x' } },
      timeoutMs: 1000,
    }]);
  });
});
