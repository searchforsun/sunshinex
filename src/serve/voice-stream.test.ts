import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WebSocket as WsSocket } from 'ws';
import { realtimeUrlOf, openRealtimeTranscriptionSession, voiceStreamConnectionFactory } from './voice-stream';
import type { LoadedVoiceModels } from '../config/voice-models';

/** /voice-stream 直测（2026-12-17 真流式轮）：deps 全注入（上游 WebSocket 假体/清单/env），零真出站。
 *  判别力：URL 派生（OpenAI Realtime 形态）/ session.update 会话形状（transcription+pcm16+server_vad）/
 *  append base64 流/partial·final 事件映射/stop 冲刷序（有在途语音 commit→completed→close）/上游 error
 *  →「不支持」语义/连接面门禁与协议违规——任一失守即真流式引擎断。 */

/** 上游 'ws' WebSocket 假体：(url, opts) 构造 + 事件注册面 + 收发记录 */
class FakeUpstream {
  static latest: FakeUpstream | null = null;
  static instances: FakeUpstream[] = [];
  readonly url: string;
  readonly opts: unknown;
  readyState = 0; // CONNECTING
  sent: string[] = [];
  closed = false;
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  constructor(url: string, opts: unknown) {
    this.url = url;
    this.opts = opts;
    FakeUpstream.latest = this;
    FakeUpstream.instances.push(this);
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
  lastEvent(): Record<string, unknown> {
    const raw = this.sent[this.sent.length - 1];
    return raw === undefined ? {} : (JSON.parse(raw) as Record<string, unknown>);
  }
}

interface SinkLog {
  partials: string[];
  finals: string[];
  errors: Array<{ error: string; detail?: string }>;
  ended: number;
}

function harness(cfg?: Partial<Parameters<typeof openRealtimeTranscriptionSession>[0]>, deps?: Parameters<typeof openRealtimeTranscriptionSession>[2]): {
  log: SinkLog;
  session: ReturnType<typeof openRealtimeTranscriptionSession>;
  upstream(): FakeUpstream;
} {
  const log: SinkLog = { partials: [], finals: [], errors: [], ended: 0 };
  const session = openRealtimeTranscriptionSession(
    { baseUrl: 'https://gw.example/v1', apiKey: 'sk-test', model: 'gpt-4o-mini-transcribe', ...cfg },
    {
      onPartial: (t) => log.partials.push(t),
      onFinal: (t) => log.finals.push(t),
      onError: (error, detail) => log.errors.push({ error, detail }),
      onEnded: () => log.ended += 1,
    },
    { WebSocketImpl: FakeUpstream as unknown as typeof import('ws').WebSocket, ...deps },
  );
  return { log, session, upstream: () => FakeUpstream.latest! };
}

test('realtimeUrlOf：https→wss 换 scheme、路径拼 /realtime、model 走 query；已 ws(s):// 与已 /realtime 收尾原样拼参', () => {
  assert.equal(realtimeUrlOf('https://api.openai.com/v1', 'gpt-4o-mini-transcribe'), 'wss://api.openai.com/v1/realtime?model=gpt-4o-mini-transcribe');
  assert.equal(realtimeUrlOf('https://gw.example/v1/', 'm'), 'wss://gw.example/v1/realtime?model=m'); // 尾斜杠收口
  assert.equal(realtimeUrlOf('wss://direct.example/rt', 'm'), 'wss://direct.example/rt/realtime?model=m'); // 已 ws 未以 /realtime 收尾仍补
  assert.equal(realtimeUrlOf('wss://direct.example/realtime', 'm'), 'wss://direct.example/realtime?model=m'); // 已收尾不重复
  assert.equal(realtimeUrlOf('http://lan-gw:8080/v1', 'm'), 'ws://lan-gw:8080/v1/realtime?model=m');
});

test('上游会话：open 即 session.update（transcription 会话+pcm16+server_vad+model 入 transcription），鉴权头双件', async () => {
  const { upstream } = harness();
  const u = upstream();
  assert.equal(u.url, 'wss://gw.example/v1/realtime?model=gpt-4o-mini-transcribe');
  const headers = (u.opts as { headers: Record<string, string> }).headers;
  assert.equal(headers['authorization'], 'Bearer sk-test');
  assert.equal(headers['openai-beta'], 'realtime=v1');
  u.open();
  const ev = u.lastEvent();
  assert.equal(ev['type'], 'session.update');
  const session = ev['session'] as Record<string, unknown>;
  assert.equal(session['type'], 'transcription');
  const audio = session['audio'] as { input: { format: { type: string }; transcription: Record<string, unknown> } };
  assert.equal(audio.input.format.type, 'pcm16');
  assert.equal(audio.input.transcription['model'], 'gpt-4o-mini-transcribe');
  assert.equal((session['turn_detection'] as Record<string, unknown>)['type'], 'server_vad');
});

test('params 白名单映射：language/prompt 入 transcription、vadThreshold/vadSilenceMs 入 turn_detection、未知键忽略', async () => {
  const { upstream } = harness({ params: { language: 'zh', prompt: '术语表', vadThreshold: 0.3, vadSilenceMs: 400, unknownKey: 1 } });
  upstream().open();
  const session = upstream().lastEvent()['session'] as { audio: { input: { transcription: Record<string, unknown> } }; turn_detection: Record<string, unknown> };
  assert.equal(session.audio.input.transcription['language'], 'zh');
  assert.equal(session.audio.input.transcription['prompt'], '术语表');
  assert.equal(session.audio.input.transcription['model'], 'gpt-4o-mini-transcribe', 'transcription.model 恒为条目 model(零厂商适配)');
  assert.equal(session.turn_detection['threshold'], 0.3);
  assert.equal(session.turn_detection['silence_duration_ms'], 400);
  assert.equal('unknownKey' in session, false);
});

test('partial 归一：标准 delta=增量累计(逐帧下发累计全文);completed 后归零', async () => {
  const { log, upstream } = harness();
  const u = upstream();
  u.open();
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item_1', delta: '你' }));
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item_1', delta: '好' }));
  assert.deepEqual(log.partials, ['你', '你好'], 'GUI interim 全文替换语义=累计文本');
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_1', transcript: '你好世界' }));
  assert.deepEqual(log.finals, ['你好世界']);
  // 新 item 重新累计（不拼上一句）
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item_2', delta: 'All' }));
  assert.deepEqual(log.partials, ['你', '你好', 'All']);
});

test('非标准 partial 形态不兼容（stash 字段/空 delta）→ 不产生 partial（零厂商适配）', async () => {
  const { log, upstream } = harness();
  const u = upstream();
  u.open();
  // 非标准端点形态（delta 空串 + 私有 stash 累计快照）:不认,不出 partial
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item_1', delta: '', stash: 'Hello' }));
  assert.deepEqual(log.partials, []);
  // 标准 completed 仍可达（final 不受影响）
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_1', transcript: 'Hello.' }));
  assert.deepEqual(log.finals, ['Hello.']);
});

test('音频流与事件映射：sendAudio→append base64；delta→partial；completed→final；error→「不支持」语义+ended', async () => {
  const { log, session, upstream } = harness();
  const u = upstream();
  u.open();
  session.sendAudio(Buffer.from('hello'));
  const append = u.lastEvent();
  assert.equal(append['type'], 'input_audio_buffer.append');
  assert.equal(append['audio'], Buffer.from('hello').toString('base64'));
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', delta: '你' }));
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', transcript: '你好世界' }));
  assert.deepEqual(log.partials, ['你']);
  assert.deepEqual(log.finals, ['你好世界']);
  assert.equal(log.ended, 0);
  u.emit('message', JSON.stringify({ type: 'error', error: { message: 'unknown model' } }));
  assert.deepEqual(log.errors, [{ error: 'voice-stream-failed', detail: 'unknown model' }]);
  u.close();
  assert.equal(log.ended, 1); // close → onEnded 幂等收口
});

test('stop 冲刷序：无在途语音=直关；有在途语音=commit→completed(final)→close→ended', async () => {
  const a = harness({ apiKey: 'k' });
  a.upstream().open();
  a.session.stop();
  assert.equal(a.upstream().closed, true); // 无在途语音直关
  assert.equal(a.log.ended, 1);
  assert.ok(!a.upstream().sent.some((s) => s.includes('input_audio_buffer.commit')), '空缓冲不发 commit(上游拒)');

  const b = harness({ apiKey: 'k' });
  const u = b.upstream();
  u.open();
  u.emit('message', JSON.stringify({ type: 'input_audio_buffer.speech_started' }));
  b.session.stop();
  assert.ok(u.sent.some((s) => s.includes('input_audio_buffer.commit')), '在途语音发 commit 冲刷');
  assert.equal(u.closed, false); // 等 final
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', transcript: '尾句' }));
  assert.deepEqual(b.log.finals, ['尾句']);
  assert.equal(u.closed, true, 'stop 后冲刷 final 即收口');
  assert.equal(b.log.ended, 1);
});

test('上游握手超时 → 「不支持」语义报错', async () => {
  const { log } = harness({ apiKey: 'k' }, { connectTimeoutMs: 10 });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(log.errors.length, 1);
  assert.equal(log.errors[0]!.error, 'voice-stream-failed');
  assert.ok(log.errors[0]!.detail!.includes('timeout'));
  assert.equal(log.ended, 1); // 超时即 close → close 事件 → onEnded 收口
});

test('stop 于握手期（CONNECTING）→ 关闭上游并立即收口，不误报错误', () => {
  const { log, session, upstream } = harness({ apiKey: 'k' });
  assert.equal(upstream().readyState, 0);
  session.stop();
  assert.equal(upstream().closed, true, '握手期 stop 主动关上游（不等 10s 超时）');
  assert.equal(log.ended, 1);
  assert.equal(log.errors.length, 0);
  upstream().emit('error', new Error('WebSocket was closed before the connection was established'));
  assert.equal(log.errors.length, 0, '已收口后的握手中止错误不外报');
});

/* ---------- 连接面（voiceStreamConnectionFactory） ---------- */

/** GUI 侧 ws 假体（'ws' 服务端连接面同形：on/send/close/readyState） */
class FakeClient {
  sent: string[] = [];
  closed = false;
  readyState = 1; // OPEN——daemon 面发送闸(readyState===1)直通
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>();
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
  text(frame: string): void {
    this.handlers.get('message')?.forEach((cb) => cb(Buffer.from(frame), false));
  }
  binary(buf: Buffer): void {
    this.handlers.get('message')?.forEach((cb) => cb(buf, true));
  }
  lastFrame(): Record<string, unknown> {
    const raw = this.sent[this.sent.length - 1];
    return raw === undefined ? {} : (JSON.parse(raw) as Record<string, unknown>);
  }
}

function connHarness(entries: LoadedVoiceModels['entries'], opts?: { env?: Record<string, string | undefined>; streamDeps?: Parameters<typeof voiceStreamConnectionFactory>[1] }): {
  client: FakeClient;
  frames(): Array<Record<string, unknown>>;
} {
  const env = opts?.env ?? { SUNSHINEX_VOICE_INPUT: 'on' };
  FakeUpstream.instances.length = 0; // 静态累积清零(跨用例隔离)
  const client = new FakeClient();
  const factory = voiceStreamConnectionFactory(
    {
      loadEntries: () => ({ entries, warnings: [] }),
      voiceInputOn: () => env['SUNSHINEX_VOICE_INPUT'] === 'on',
    },
    { WebSocketImpl: FakeUpstream as unknown as typeof import('ws').WebSocket, connectTimeoutMs: 10, ...opts?.streamDeps },
  );
  factory(client as unknown as WsSocket, null);
  return { client, frames: () => client.sent.map((s) => JSON.parse(s) as Record<string, unknown>) };
}

const batchEntry = { name: 'glm', baseUrl: 'https://g', model: 'gm', mode: 'batch' as const, enabled: true };
const streamEntry = { name: 'rt', baseUrl: 'https://oai/v1', model: 'gpt-4o-mini-transcribe', mode: 'stream' as const, enabled: true, apiKey: 'sk' };

test('连接面:总闸关 → voice-input-disabled;无 stream 条目 → voice-stream-not-configured(双闸与 /transcribe 同源)', () => {
  const off = connHarness([streamEntry], { env: {} });
  off.client.text(JSON.stringify({ kind: 'start' }));
  assert.equal(off.frames()[0]!['error'], 'voice-input-disabled');

  const noStream = connHarness([batchEntry]);
  noStream.client.text(JSON.stringify({ kind: 'start' }));
  assert.equal(noStream.frames()[0]!['error'], 'voice-stream-not-configured');
});

test('连接面:start→上游 open 后 ready→二进制分片转 append(握手期分片缓存补发)→partial/final 回推;stop→冲刷→ended 关连接', () => {
  const { client, frames } = connHarness([batchEntry, streamEntry]);
  client.text(JSON.stringify({ kind: 'start' }));
  assert.equal(frames().filter((f) => f['kind'] === 'ready').length, 0, '上游未 open 前不发 ready(GUI 不以未就绪态起录)');
  // 握手期分片:上游 CONNECTING 时缓存
  client.binary(Buffer.from('pcm0'));
  const u = FakeUpstream.latest!;
  assert.equal(u.url, 'wss://oai/v1/realtime?model=gpt-4o-mini-transcribe');
  assert.equal(u.sent.filter((s) => s.includes('input_audio_buffer.append')).length, 0, '上游未 open 不直发');
  u.open();
  assert.equal(frames()[0]!['kind'], 'ready', '上游 open + session.update 后才 ready');
  assert.ok(u.sent.some((s) => s.includes('input_audio_buffer.append') && s.includes(Buffer.from('pcm0').toString('base64'))), '握手期分片 open 后补发');
  client.binary(Buffer.from('pcm'));
  assert.equal(u.lastEvent()['type'], 'input_audio_buffer.append');
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', delta: '你好' }));
  assert.equal(frames().at(-1)!['kind'], 'partial');
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', transcript: '你好' }));
  assert.equal(frames().at(-1)!['kind'], 'final');
  client.text(JSON.stringify({ kind: 'stop' }));
  u.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', transcript: '尾' }));
  assert.equal(frames().at(-1)!['kind'], 'final');
  assert.equal(client.closed, true, 'ended → 连接收口');
});

test('连接面:start 前二进制=协议违规 error+close;上游 error 帧→error(hint 指路 Realtime 兼容端点)+close', () => {
  const early = connHarness([streamEntry]);
  early.client.binary(Buffer.from('x'));
  assert.equal(early.frames()[0]!['error'], 'voice-stream-protocol');
  assert.equal(early.client.closed, true);

  const fail = connHarness([streamEntry]);
  fail.client.text(JSON.stringify({ kind: 'start' }));
  const u = FakeUpstream.latest!;
  u.open();
  u.emit('message', JSON.stringify({ type: 'error', error: { message: 'model not found' } }));
  const errFrame = fail.frames().at(-1)!;
  assert.equal(errFrame['error'], 'voice-stream-failed');
  assert.ok(String(errFrame['hint']).includes('Realtime'));
  assert.equal(fail.client.closed, true);
});

test('连接面:start 二连幂等忽略(单会话单连接)', () => {
  const { client, frames } = connHarness([streamEntry]);
  client.text(JSON.stringify({ kind: 'start' }));
  client.text(JSON.stringify({ kind: 'start' }));
  FakeUpstream.latest!.open(); // ready 待上游 open
  assert.equal(frames().filter((f) => f['kind'] === 'ready').length, 1);
  assert.equal(FakeUpstream.instances.length, 1);
});
