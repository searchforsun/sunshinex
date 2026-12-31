import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket } from 'ws';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { SurfaceRpcFrame } from './surface-rpc';

interface AnyFrame {
  kind: string;
  sessionId?: string;
  requestId?: string;
  surfaceId?: string;
  callFunction?: { '@call': string; catalogId?: string; args: Record<string, unknown> };
  timeoutMs?: number;
  e?: { type: string; text?: string };
  frames?: Array<{ kind: string; e?: { type: string } }>;
}

async function waitFor(pred: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function openWs(url: string): Promise<{ ws: WebSocket; frames: AnyFrame[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { authorization: 'Bearer test-token' } });
    const frames: AnyFrame[] = [];
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as AnyFrame;
      frames.push(parsed);
      if (parsed.kind === 'batch' && Array.isArray(parsed.frames)) {
        for (const f of parsed.frames) frames.push(f as AnyFrame);
      }
    });
    ws.once('open', () => resolve({ ws, frames }));
    ws.once('error', reject);
  });
}

async function setup(model: ScriptedAdapter, fn: (ctx: {
  daemon: GuiDaemon;
  http: string;
  ws: string;
  sid: string;
  tmp: string;
  H: Record<string, string>;
}) => Promise<void>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-surface-rpc-'));
  const prev = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  const daemon = new GuiDaemon({ model, staticRoot: path.join(tmp, 'absent') });
  let close: (() => Promise<void>) | undefined;
  try {
    const s = await daemon.start({ port: 0, token: 'test-token' });
    close = s.close;
    const http = `http://127.0.0.1:${s.port}`;
    const H = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;
    const nr = await fetch(`${http}/session/new`, { method: 'POST', headers: H, body: JSON.stringify({ root: tmp }) });
    assert.equal(nr.status, 200);
    const sid = ((await nr.json()) as { sessionId: string }).sessionId;
    await fn({ daemon, http, ws: `ws://127.0.0.1:${s.port}`, sid, tmp, H });
  } finally {
    await close?.();
    if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prev;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 directory lock cleanup best-effort
    }
  }
}

test('surface_call 全链：WS surface-rpc 帧 → GUI HTTP 回执 → 工具结果回到模型', async () => {
  const model = new ScriptedAdapter([
    '{"tools":[{"tool":"surface_call","input":{"surfaceId":"s1","callFunction":"fmt","catalogId":"cat","argsJson":"{\\"a\\":1}"}}],"done":false}',
    '{"done":true,"reply":"finished"}',
  ]);
  await setup(model, async (ctx) => {
    const { ws, frames } = await openWs(`${ctx.ws}/events?focus=${encodeURIComponent(ctx.sid)}&batch=1`);
    try {
      const sub = await fetch(`${ctx.http}/session/${ctx.sid}/submit`, {
        method: 'POST',
        headers: ctx.H,
        body: JSON.stringify({ goal: 'call renderer function' }),
      });
      assert.equal(sub.status, 202);
      await waitFor(() => frames.some((f) => f.kind === 'surface-rpc'));
      const frame = frames.find((f) => f.kind === 'surface-rpc') as SurfaceRpcFrame;
      assert.equal(frame.sessionId, ctx.sid);
      assert.equal(frame.surfaceId, 's1');
      assert.deepEqual(frame.callFunction, { '@call': 'fmt', catalogId: 'cat', args: { a: 1 } });
      assert.equal(typeof frame.timeoutMs, 'number');

      const receipt = await fetch(`${ctx.http}/session/${ctx.sid}/surface-rpc/${encodeURIComponent(frame.requestId)}`, {
        method: 'POST',
        headers: ctx.H,
        body: JSON.stringify({ ok: true, value: 'RPC_OK' }),
      });
      assert.equal(receipt.status, 200);
      await waitFor(() => frames.some((f) => f.kind === 'event' && f.e?.type === 'done'));
      const snap = (await (await fetch(`${ctx.http}/session/${ctx.sid}/snapshot`, { headers: ctx.H })).json()) as {
        messages: Array<{ kind: string; name?: string; result?: { text: string } }>;
      };
      const tool = snap.messages.find((m) => m.kind === 'tool' && m.name === 'surface_call');
      assert.ok(tool, 'surface_call tool entry recorded');
      assert.match(tool.result?.text ?? '', /"value":"RPC_OK"/, 'tool result carries renderer value');
    } finally {
      ws.close();
    }
  });
});

test('surface_call 无聚焦 GUI 连接：立即 SURFACE_UNAVAILABLE 工具失败', async () => {
  const model = new ScriptedAdapter([
    '{"tools":[{"tool":"surface_call","input":{"surfaceId":"s1","callFunction":"fmt","catalogId":"cat","argsJson":null}}],"done":false}',
    '{"done":true,"reply":"finished"}',
  ]);
  await setup(model, async (ctx) => {
    const sub = await fetch(`${ctx.http}/session/${ctx.sid}/submit`, {
      method: 'POST',
      headers: ctx.H,
      body: JSON.stringify({ goal: 'call without host' }),
    });
    assert.equal(sub.status, 202);
    const deadline = Date.now() + 10_000;
    let done = false;
    while (!done && Date.now() < deadline) {
      const snap = (await (await fetch(`${ctx.http}/session/${ctx.sid}/snapshot`, { headers: ctx.H })).json()) as {
        messages: Array<{ kind: string; name?: string; result?: { text: string; ok: boolean } }>;
      };
      const tool = snap.messages.find((m) => m.kind === 'tool' && m.name === 'surface_call');
      if (tool !== undefined && tool.result !== undefined) {
        assert.equal(tool.result.ok, false);
        assert.match(tool.result.text, /SURFACE_RPC_ERROR/);
        assert.match(tool.result.text, /SURFACE_UNAVAILABLE/);
        done = true;
      }
      if (!done) await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(done, 'surface_call failure recorded');
  });
});

test('POST /session/:id/surface-agent-call：注册表执行与错误面', async () => {
  await setup(new ScriptedAdapter([]), async (ctx) => {
    ctx.daemon.surfaceAgentFunctions.register('cat', 'echo', (args) => ({ echoed: args.text }));
    const post = (body: unknown, token = 'test-token') =>
      fetch(`${ctx.http}/session/${ctx.sid}/surface-agent-call`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const ok = await post({ requestId: 'r1', surfaceId: 's1', callFunction: { '@call': 'echo', catalogId: 'cat', args: { text: 'hi' } } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, value: { echoed: 'hi' } });

    const unknown = await post({ requestId: 'r2', surfaceId: 's1', callFunction: { '@call': 'nope', catalogId: 'cat', args: {} } });
    assert.equal(unknown.status, 200);
    const ur = (await unknown.json()) as { ok: boolean; error?: { code: string } };
    assert.equal(ur.ok, false);
    assert.equal(ur.error?.code, 'INVALID_FUNCTION_CALL');

    const malformed = await post({ requestId: 'r3', surfaceId: 's1', callFunction: { '@call': 'echo', catalogId: 'cat', args: [] } });
    assert.equal(malformed.status, 400);
    const unauth = await post({ requestId: 'r4', surfaceId: 's1', callFunction: { '@call': 'echo', catalogId: 'cat', args: {} } }, 'wrong');
    assert.equal(unauth.status, 401);

    const malformedReceipt = await fetch(`${ctx.http}/session/${ctx.sid}/surface-rpc/unknown`, {
      method: 'POST',
      headers: ctx.H,
      body: JSON.stringify({ ok: true }),
    });
    assert.equal(malformedReceipt.status, 400);
    const unknownReceipt = await fetch(`${ctx.http}/session/${ctx.sid}/surface-rpc/unknown`, {
      method: 'POST',
      headers: ctx.H,
      body: JSON.stringify({ ok: true, value: 1 }),
    });
    assert.equal(unknownReceipt.status, 404);
  });
});
