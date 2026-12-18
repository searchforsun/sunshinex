import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { WebSocket as WsSocket } from 'ws';
import { probeVoiceModel } from './voice-models-probe';
import { handleVoiceModelsProbe } from './config-handlers.voice-models';
import type { ConfigHandlerIo } from './config-handlers';

/** 语音模型兼容性探测直测（2026-12-17 配置后自动测试轮）：deps 全注入（假 WS/假 fetch），
 *  零真出站。判别力：stream=OpenAI Realtime 标准握手（session.update→session.updated 为兼容；
 *  error/CLIENT_ERROR/close/timeout 为不兼容）；batch=POST /audio/transcriptions 2xx 为兼容；
 *  handler 形状门与 404。零厂商适配：非标准事件即不兼容。 */

class FakeProbeWs {
  static latest: FakeProbeWs | null = null;
  readyState = 0;
  sent: string[] = [];
  closed = false;
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  constructor(readonly url: string, readonly opts?: unknown) {
    FakeProbeWs.latest = this;
  }
  on(event: string, cb: (...args: unknown[]) => void): void {
    const list = this.handlers.get(event) ?? [];
    list.push(cb);
    this.handlers.set(event, list);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.handlers.get('close')?.forEach((cb) => cb());
  }
  emit(event: string, ...args: unknown[]): void {
    this.handlers.get(event)?.forEach((cb) => cb(...args));
  }
  open(): void {
    this.readyState = 1;
    this.emit('open');
  }
}

const fakeWsDeps = { WebSocketImpl: FakeProbeWs as unknown as typeof WsSocket };

test('stream 探测:标准 session.update → session.updated 即兼容;URL 派生/鉴权头/request 形状同运行期', async () => {
  const p = probeVoiceModel({ baseUrl: 'https://gw.example/v1', model: 'm1', mode: 'stream', apiKey: 'sk-1' }, fakeWsDeps);
  const ws = FakeProbeWs.latest!;
  assert.equal(ws.url, 'wss://gw.example/v1/realtime?model=m1');
  const headers = (ws.opts as { headers: Record<string, string> }).headers;
  assert.equal(headers['authorization'], 'Bearer sk-1');
  assert.equal(headers['openai-beta'], 'realtime=v1');
  ws.open();
  const sent = JSON.parse(ws.sent[0]!) as { type: string; session: { type: string; audio: { input: { transcription: { model: string } } } } };
  assert.equal(sent.type, 'session.update');
  assert.equal(sent.session.type, 'transcription');
  assert.equal(sent.session.audio.input.transcription.model, 'm1');
  ws.emit('message', JSON.stringify({ type: 'session.updated' }));
  assert.deepEqual(await p, { ok: true });
});

test('stream 探测:error 事件/CLIENT_ERROR 码/握手前断开/超时 → 不兼容（带可读 error）', async () => {
  const err = probeVoiceModel({ baseUrl: 'https://gw/v1', model: 'm', mode: 'stream' }, fakeWsDeps);
  FakeProbeWs.latest!.open();
  FakeProbeWs.latest!.emit('message', JSON.stringify({ type: 'error', error: { message: 'parse parameters failed' } }));
  assert.deepEqual(await err, { ok: false, error: 'parse parameters failed' });

  const codeErr = probeVoiceModel({ baseUrl: 'https://gw/v1', model: 'm', mode: 'stream' }, fakeWsDeps);
  FakeProbeWs.latest!.open();
  FakeProbeWs.latest!.emit('message', JSON.stringify({ code: 'CLIENT_ERROR', message: 'parse parameters failed' }));
  assert.deepEqual(await codeErr, { ok: false, error: 'parse parameters failed' });

  const closed = probeVoiceModel({ baseUrl: 'https://gw/v1', model: 'm', mode: 'stream' }, fakeWsDeps);
  FakeProbeWs.latest!.open();
  FakeProbeWs.latest!.close();
  const r = await closed;
  assert.equal(r.ok, false);
  assert.ok(String(r.error).includes('closed before session.updated'));

  const timed = probeVoiceModel({ baseUrl: 'https://gw/v1', model: 'm', mode: 'stream' }, { ...fakeWsDeps, timeoutMs: 10 });
  const rt = await timed;
  assert.equal(rt.ok, false);
  assert.ok(String(rt.error).includes('timed out'));
});

test('batch 探测:POST {baseUrl}/audio/transcriptions 最小 WAV FormData → 2xx 兼容;404 非兼容', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const okFetch = (async (url: unknown, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return { ok: true, status: 200, json: async () => ({ text: '' }) } as unknown as Response;
  }) as typeof fetch;
  const r = await probeVoiceModel({ baseUrl: 'https://gw.example/v1/', model: 'glm-asr-2512', mode: 'batch', apiKey: 'sk-b', params: { language: 'zh' } }, { fetchImpl: okFetch });
  assert.deepEqual(r, { ok: true });
  assert.equal(seen[0]!.url, 'https://gw.example/v1/audio/transcriptions');
  assert.equal((seen[0]!.init.headers as Record<string, string>)['authorization'], 'Bearer sk-b');
  const form = seen[0]!.init.body as FormData;
  assert.equal(form.get('model'), 'glm-asr-2512');
  assert.equal(form.get('language'), 'zh');
  assert.ok((form.get('file') as File).size > 0);

  const notFound = (async () =>
    ({ ok: false, status: 404, text: async () => 'not found' }) as unknown as Response) as typeof fetch;
  const r2 = await probeVoiceModel({ baseUrl: 'https://gw.example/v1', model: 'm', mode: 'batch' }, { fetchImpl: notFound });
  assert.equal(r2.ok, false);
  assert.ok(String(r2.error).includes('404'));
});

test('handler: 400 缺 name / 404 未知名 / 200 探测结果透传（deps 注入零真出站）', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-voice-probe-'));
  const prevHome = process.env.HOME;
  const prevProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    const dir = path.join(home, '.sunshinex');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
      version: 1,
      voiceModels: [{ name: 'ok', baseUrl: 'https://gw/v1', model: 'm1', mode: 'stream', apiKey: 'sk' }],
    }), 'utf8');
    const sends: Array<{ status: number; body: Record<string, unknown> }> = [];
    const ioOf = (body: unknown): ConfigHandlerIo => ({
      send: (_res, status, b) => sends.push({ status, body: b as Record<string, unknown> }),
      readJson: async () => ({ ok: true, body }),
      reloadSettingsChain: () => {},
    });
    const dummyReq = {} as Parameters<typeof handleVoiceModelsProbe>[1];
    const dummyRes = {} as Parameters<typeof handleVoiceModelsProbe>[2];

    await handleVoiceModelsProbe(ioOf({}), dummyReq, dummyRes, fakeWsDeps);
    assert.equal(sends[0]!.status, 400);

    await handleVoiceModelsProbe(ioOf({ name: 'ghost' }), dummyReq, dummyRes, fakeWsDeps);
    assert.equal(sends[1]!.status, 404);

    const pOk = handleVoiceModelsProbe(ioOf({ name: 'ok' }), dummyReq, dummyRes, fakeWsDeps);
    await new Promise((r) => setTimeout(r, 0)); // 让 handler 走到 probeVoiceModel 建连(微任务让位)
    FakeProbeWs.latest!.open();
    FakeProbeWs.latest!.emit('message', JSON.stringify({ type: 'session.updated' }));
    await pOk;
    assert.equal(sends[2]!.status, 200);
    assert.deepEqual(sends[2]!.body, { ok: true });

    const pFail = handleVoiceModelsProbe(ioOf({ name: 'ok' }), dummyReq, dummyRes, fakeWsDeps);
    await new Promise((r) => setTimeout(r, 0));
    FakeProbeWs.latest!.open();
    FakeProbeWs.latest!.emit('message', JSON.stringify({ code: 'CLIENT_ERROR', message: 'parse parameters failed' }));
    await pFail;
    assert.equal(sends[3]!.status, 200);
    assert.deepEqual(sends[3]!.body, { ok: false, error: 'parse parameters failed' });
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevProfile;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
