import { WebSocket as WsClient, type WebSocket as WsSocket } from 'ws';
import { activeStreamVoiceModel, type LoadedVoiceModels } from '../config/voice-models';
import type { RequestParams } from '../config/request-params';
import {
  VOICE_STREAM_CONNECT_TIMEOUT_MS,
  VOICE_STREAM_PATH,
  VOICE_STREAM_SAMPLE_RATE,
  type VoiceStreamServerFrame,
} from './voice-stream-wire';

export { VOICE_STREAM_PATH, VOICE_STREAM_SAMPLE_RATE };
export type { VoiceStreamServerFrame };

/**
 * /voice-stream（语音输入·真流式引擎）：GUI 录音 PCM 分片 → daemon WS 中转 → 上游 **OpenAI Realtime
 * transcription 标准协议** 会话 → partial/final 帧回推。
 * **零厂商方言**：流式只说 OpenAI Realtime 一种协议——`ws` 客户端 +
 * `session.update`（transcription 会话）+ `input_audio_buffer.append`（base64 PCM16）→
 * `conversation.item.input_audio_transcription.delta`（partial）/`.completed`（final）。端点不兼容
 * （握手失败/事件面不符）即向客户端报 `voice-stream-failed`——**提示不支持，不做厂商适配**
 * （后续新增提供商=用户换一个兼容端点，零适配器开发）。
 * 协议派生：baseUrl `https://host[/path]` → `wss://host[/path]/realtime?model=<model>`（已 ws(s)://
 * 形态原样用，路径未以 /realtime 收尾才追加）；鉴权头 `Authorization: Bearer`+`OpenAI-Beta: realtime=v1`。
 * 音频=PCM16 单声道 24kHz（realtime pcm16 原生率，GUI 侧重采样）。
 * params 会话映射（未知键忽略）：language/prompt → audio.input.transcription；vadThreshold/
 * vadSilenceMs → turn_detection（server_vad）。
 * partial 语义（纯标准口径，零厂商适配）：`conversation.item.input_audio_transcription.delta`
 * 的 `delta` 为**增量**文字——按 item_id 累计后下发累计文本（GUI 以 interim 全文替换语义消费）；
 * `.completed` 的 `transcript` 恒为准。端点回非标准形态（无 delta/自定义字段/事件名）即不兼容——
 * 由配置页自动兼容性探测提示并禁用该模型，代码不做适配。
 * daemon↔GUI 归一契约（本文件单点）：C→S 文本帧 `{"kind":"start"}`（首帧）| 二进制帧（PCM 分片）|
 * `{"kind":"stop"}`；S→C `{"kind":"ready"}`|`{"kind":"partial","text"}`|`{"kind":"final","text"}`|
 * `{"kind":"error","error","detail"?,"hint"?}`。stop=commit 冲刷在途语句（speech_started 后无 completed
 * 才发，空缓冲 commit 会被上游拒）→ 等 final 或 `STOP_FLUSH_GRACE_MS` 宽限 → 关连接。错误帧后恒关
 * 连接（fail-closed），GUI 走既有引擎降级链。协议违规（start 前二进制/未知 start 形态）error+close；
 * 未知 kind 静默忽略（事件面同律）。语音连接不入 WsHub 心跳簿记（录音会话短生命周期，音频流天然保活）。
 */

/** 上游连接超时（握手+open）；GUI 守护常量自 voice-stream-wire 共享 */
const UPSTREAM_CONNECT_TIMEOUT_MS = VOICE_STREAM_CONNECT_TIMEOUT_MS;
/** stop 冲刷宽限：commit 后等 final 的上限。实测上游处理可滞后于实时流数秒（网关排队/网络抖动），
 *  宽限过短会在 completed 到达前强关丢尾句——8s 覆盖滞后尾巴（GUI 侧等待上限须大于此值） */
const STOP_FLUSH_GRACE_MS = 8_000;

/** 上游会话配置（条目解析产物直传） */
export interface VoiceStreamSessionConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  params?: RequestParams;
}

/** 上游会话出口（连接面映射到 WS 帧的唯一通道） */
export interface VoiceStreamSinks {
  onPartial(text: string): void;
  onFinal(text: string): void;
  onError(error: string, detail?: string): void;
  onEnded(): void;
  /** 上游 open 且 session.update 已发出（门面 ready 时点——此前 sendAudio 分片缓冲待发） */
  onReady?(): void;
}

/** 上游会话（连接面持有；sendAudio 只在 ready 后调用） */
export interface VoiceStreamSession {
  sendAudio(chunk: Buffer): void;
  stop(): void;
}

/** 测试注入面：上游 ws 客户端实现（'ws' WebSocket 构造器同形——(url, options)） */
export interface VoiceStreamDeps {
  WebSocketImpl?: typeof WsClient;
  /** stop 冲刷宽限覆写（测试缩短等待） */
  stopGraceMs?: number;
  /** 连接超时覆写（测试） */
  connectTimeoutMs?: number;
}

/** realtime WS URL 派生（单点）：https(s)→ws(s) 换 scheme；路径未以 /realtime 收尾才追加；
 *  model 恒走 query（官方示例口径） */
export function realtimeUrlOf(baseUrl: string, model: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  const withScheme = trimmed.startsWith('wss://') || trimmed.startsWith('ws://')
    ? trimmed
    : trimmed.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
  const base = /\/realtime$/.test(withScheme) ? withScheme : `${withScheme}/realtime`;
  return `${base}?model=${encodeURIComponent(model)}`;
}

/** params → session.update 会话配置（已知键白名单映射，未知键忽略——归一契约的一部分）。
 *  导出供兼容性探测复用（探针与运行期同一标准形态，防协议漂移） */
export function sessionUpdateOf(cfg: VoiceStreamSessionConfig): Record<string, unknown> {
  const p = cfg.params ?? {};
  const transcription: Record<string, unknown> = { model: cfg.model };
  if (typeof p['language'] === 'string') transcription['language'] = p['language'];
  if (typeof p['prompt'] === 'string') transcription['prompt'] = p['prompt'];
  const turnDetection: Record<string, unknown> = { type: 'server_vad' };
  if (typeof p['vadThreshold'] === 'number') turnDetection['threshold'] = p['vadThreshold'];
  if (typeof p['vadSilenceMs'] === 'number') turnDetection['silence_duration_ms'] = p['vadSilenceMs'];
  return {
    type: 'session.update',
    session: {
      type: 'transcription',
      audio: { input: { format: { type: 'pcm16' }, transcription } },
      turn_detection: turnDetection,
    },
  };
}

/** 上游 realtime 会话：open → session.update → append 流 → commit 冲刷 → close。
 *  sinks 全部一次到达序回推（partial/final 多次；error/ended 终态各至多一次） */
export function openRealtimeTranscriptionSession(
  cfg: VoiceStreamSessionConfig,
  sinks: VoiceStreamSinks,
  deps?: VoiceStreamDeps,
): VoiceStreamSession {
  const Impl = deps?.WebSocketImpl ?? WsClient;
  const connectTimeoutMs = deps?.connectTimeoutMs ?? UPSTREAM_CONNECT_TIMEOUT_MS;
  const stopGraceMs = deps?.stopGraceMs ?? STOP_FLUSH_GRACE_MS;
  const url = realtimeUrlOf(cfg.baseUrl, cfg.model);
  let ended = false;
  let errorSent = false;
  let pendingSpeech = false; // speech_started 后无 completed：stop 时须 commit 冲刷
  let stopRequested = false;
  let stopGraceTimer: NodeJS.Timeout | undefined;
  /** partial 累计态（标准 delta 增量累计；按 item_id 切换归零） */
  let partialItemId = '';
  let partialText = '';
  /** 握手期音频缓冲：上游 CONNECTING 期间 GUI 可能已开始推进分片——缓存至 open 后按序补发 */
  const pendingAudio: Buffer[] = [];
  const endOnce = (): void => {
    if (ended) return;
    ended = true;
    clearTimeout(connectTimer);
    if (stopGraceTimer !== undefined) clearTimeout(stopGraceTimer);
    sinks.onEnded();
  };
  const failOnce = (detail: string): void => {
    if (errorSent) return;
    errorSent = true;
    sinks.onError('voice-stream-failed', detail);
  };
  const ws = new Impl(url, {
    headers: {
      ...(cfg.apiKey !== undefined && cfg.apiKey !== '' ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
      'openai-beta': 'realtime=v1',
    },
  }) as WsSocket;
  const connectTimer = setTimeout(() => {
    try { ws.close(); } catch { /* 握手未完成即死：close 事件兜底 */ }
    failOnce(`upstream connect timeout after ${connectTimeoutMs / 1000}s`);
  }, connectTimeoutMs);
  const sendEvent = (event: Record<string, unknown>): void => {
    if (ws.readyState !== 1) return;
    ws.send(JSON.stringify(event));
  };
  ws.on('open', () => {
    clearTimeout(connectTimer);
    sendEvent(sessionUpdateOf(cfg));
    if (pendingAudio.length > 0) {
      for (const c of pendingAudio) sendEvent({ type: 'input_audio_buffer.append', audio: c.toString('base64') });
      pendingAudio.length = 0;
    }
    sinks.onReady?.();
  });
  ws.on('message', (data) => {
    if (ended) return;
    let v: unknown;
    try {
      v = JSON.parse(data.toString());
    } catch {
      return; // 非 JSON 帧忽略（协议外杂音不判失败）
    }
    const e = (typeof v === 'object' && v !== null ? v : {}) as { type?: unknown; item_id?: unknown; delta?: unknown; transcript?: unknown; error?: unknown };
    if (e.type === 'conversation.item.input_audio_transcription.delta') {
      // 标准 delta 为增量文字:新 item 归零,按 item_id 累计后下发累计全文(GUI interim 替换语义)
      const itemId = typeof e.item_id === 'string' ? e.item_id : '';
      if (itemId !== '' && itemId !== partialItemId) {
        partialItemId = itemId;
        partialText = '';
      }
      if (typeof e.delta === 'string' && e.delta !== '') {
        partialText += e.delta;
        sinks.onPartial(partialText);
      }
      return;
    }
    if (e.type === 'conversation.item.input_audio_transcription.completed') {
      pendingSpeech = false;
      partialText = '';
      partialItemId = '';
      if (typeof e.transcript === 'string') sinks.onFinal(e.transcript);
      if (stopRequested) {
        // stop 请求的冲刷 final 已达：立即收口（不等宽限）
        try { ws.close(); } catch { /* 已关 */ }
      }
      return;
    }
    if (e.type === 'input_audio_buffer.speech_started') {
      pendingSpeech = true;
      return;
    }
    if (e.type === 'error') {
      const detail = e.error !== null && typeof e.error === 'object'
        ? String((e.error as Record<string, unknown>)['message'] ?? JSON.stringify(e.error))
        : String(e.error ?? 'upstream error');
      failOnce(detail);
      return;
    }
    // 其余事件（session.created/updated、speech_stopped/committed、item.created…）协议面忽略
  });
  ws.on('error', (err: unknown) => {
    if (ended) return; // 主动 stop/收口后握手中止的 error 不反向打扰 GUI
    failOnce(err instanceof Error ? err.message : String(err));
  });
  ws.on('close', () => {
    // 上游主动关（含我们的 stop 收尾路径）：未走 failOnce 即正常终局
    endOnce();
  });
  return {
    sendAudio(chunk: Buffer): void {
      if (ended) return;
      if (ws.readyState === 0) {
        pendingAudio.push(chunk); // 握手期缓存（open 后按序补发——防丢头段）
        return;
      }
      if (ws.readyState !== 1) return;
      sendEvent({ type: 'input_audio_buffer.append', audio: chunk.toString('base64') });
    },
    stop(): void {
      if (ended) return;
      if (ws.readyState === 0) {
        // 握手未完成即被弃用：关闭上游连接并立即收口（不等 connectTimer 超时）
        stopRequested = true;
        try { ws.close(); } catch { /* 未连即关 */ }
        endOnce();
        return;
      }
      if (ws.readyState !== 1) return;
      stopRequested = true;
      if (!pendingSpeech) {
        // 无在途语句：直关（close 事件 → endOnce 幂等收口）
        try { ws.close(); } catch { /* 已关 */ }
        return;
      }
      // 在途语句冲刷：commit 触发 transcription.completed（空缓冲 commit 上游会拒——只在有在途语音时发）；
      // completed 到达即关（上方分支），宽限表只兜上游无响应的尾
      sendEvent({ type: 'input_audio_buffer.commit' });
      stopGraceTimer = setTimeout(() => {
        try { ws.close(); } catch { /* 已关 */ }
        endOnce();
      }, stopGraceMs);
    },
  };
}

/* ---------- /voice-stream 连接面（daemon-ws upgrade 分支委托） ---------- */

export interface VoiceStreamConnectionDeps {
  /** voiceModels 装载面（root 选带；daemon 传 loadVoiceModels 闭包） */
  loadEntries: (root: string | null) => LoadedVoiceModels;
  /** 语音输入总闸（SUNSHINEX_VOICE_INPUT==='on' 才可开流——与 /transcribe 双闸同源） */
  voiceInputOn: () => boolean;
}

/** 连接面工厂：daemon 装配一次，daemon-ws 对每个 /voice-stream 升级回调（ws, root 查询参数）。
 *  生命周期：start → ready → (audio*→partial*)* → (final*) → stop → final 收尾 → close。
 *  单录音会话单连接（GUI 每次录音新开 WS）。 */
export function voiceStreamConnectionFactory(
  deps: VoiceStreamConnectionDeps,
  streamDeps?: VoiceStreamDeps,
): (ws: WsSocket, root: string | null) => void {
  const send = (ws: WsSocket, frame: VoiceStreamServerFrame): void => {
    if (ws.readyState === 1) ws.send(JSON.stringify(frame));
  };
  const fail = (ws: WsSocket, error: string, detail?: string, hint?: string): void => {
    send(ws, hint === undefined ? { kind: 'error', error, ...(detail !== undefined ? { detail } : {}) } : { kind: 'error', error, ...(detail !== undefined ? { detail } : {}), hint });
    try { ws.close(); } catch { /* 已死连接 */ }
  };
  return (ws: WsSocket, root: string | null): void => {
    let session: VoiceStreamSession | undefined;
    let live = false;
    ws.on('error', () => { /* socket 级杂音：close 统一走清理 */ });
    ws.on('close', () => {
      // 连接层任何退场都收上游（GUI 崩溃/断网不泄漏上游会话）
      session?.stop();
      session = undefined;
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (!live) {
          fail(ws, 'voice-stream-protocol', 'audio before start');
          return;
        }
        const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        session?.sendAudio(chunk);
        return;
      }
      let v: unknown;
      try {
        v = JSON.parse(data.toString());
      } catch {
        return; // 坏帧忽略（事件面同律）
      }
      const f = (typeof v === 'object' && v !== null ? v : {}) as { kind?: unknown };
      if (f.kind === 'start') {
        if (live) return; // 重复 start 幂等忽略
        if (!deps.voiceInputOn()) {
          fail(ws, 'voice-input-disabled', undefined, 'enable voice input in settings → voice input');
          return;
        }
        const entry = activeStreamVoiceModel(deps.loadEntries(root).entries);
        if (entry === undefined) {
          fail(ws, 'voice-stream-not-configured', undefined, 'add a mode:"stream" voice model in settings → voice input');
          return;
        }
        session = openRealtimeTranscriptionSession(
          { baseUrl: entry.baseUrl, apiKey: entry.apiKey, model: entry.model, params: entry.params },
          {
            onReady: () => send(ws, { kind: 'ready' }),
            onPartial: (text) => send(ws, { kind: 'partial', text }),
            onFinal: (text) => send(ws, { kind: 'final', text }),
            onError: (error, detail) => fail(ws, error, detail, 'stream mode requires an OpenAI Realtime-compatible endpoint'),
            onEnded: () => {
              live = false;
              session = undefined;
              try { ws.close(); } catch { /* 已死连接 */ }
            },
          },
          streamDeps,
        );
        live = true;
        return;
      }
      if (f.kind === 'stop') {
        session?.stop(); // final/ended 经 sinks 回推；onEnded 关连接
        return;
      }
      // 未知 kind 静默忽略（事件面同律）
    });
  };
}
