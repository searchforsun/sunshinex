import { WebSocket as WsClient } from 'ws';
import type { RequestParams } from '../config/request-params';
import { realtimeUrlOf, sessionUpdateOf } from './voice-stream';

/**
 * 语音模型兼容性探测（「配置好后自动测试」服务端单点）：纯 OpenAI 标准协议断言，零厂商适配。
 * - stream 模式：按运行期同一派生 URL + 同一标准 session.update 连上游——收到 `session.updated`
 *   即兼容；上游回 error 帧 / HTTP 拒绝 / 握手前断开 / 超时 → 不兼容（返回 error 文案）。
 * - batch 模式：POST `{baseUrl}/audio/transcriptions` 最小静音 WAV（FormData file+model+params）
 *   ——2xx 即兼容；非 2xx / 网络失败 / 超时 → 不兼容。
 * 结果仅作提示与禁用依据（GUI toast + enabled=false），不改写任何运行期协议行为。
 */

export interface VoiceModelProbeInput {
  baseUrl: string;
  model: string;
  mode: 'stream' | 'batch';
  apiKey?: string;
  params?: RequestParams;
}

export interface VoiceModelProbeResult {
  ok: boolean;
  error?: string;
}

export interface VoiceModelProbeDeps {
  WebSocketImpl?: typeof WsClient;
  fetchImpl?: typeof fetch;
  /** 探测超时（stream 缺省 6s；batch 缺省 10s） */
  timeoutMs?: number;
}

/** 最小静音 WAV（0.2s 16kHz mono 16-bit）——batch 探针载荷（只需端点接受请求形状，不要求转写内容） */
function probeWav(): Buffer {
  const samples = 3200;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
}

const snippet = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 200);

/** stream 模式兼容性探测：握手 + 标准 session.update → 等 session.updated（或 error/超时） */
function probeStream(input: VoiceModelProbeInput, deps: VoiceModelProbeDeps): Promise<VoiceModelProbeResult> {
  const Impl = deps.WebSocketImpl ?? WsClient;
  const timeoutMs = deps.timeoutMs ?? 6_000;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: VoiceModelProbeResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* 已死连接 */ }
      resolve(r);
    };
    const url = realtimeUrlOf(input.baseUrl, input.model);
    const ws = new Impl(url, {
      headers: {
        ...(input.apiKey !== undefined && input.apiKey !== '' ? { authorization: `Bearer ${input.apiKey}` } : {}),
        'openai-beta': 'realtime=v1',
      },
    });
    const timer = setTimeout(() => finish({ ok: false, error: `compatibility probe timed out after ${timeoutMs / 1000}s` }), timeoutMs);
    ws.on('open', () => {
      ws.send(JSON.stringify(sessionUpdateOf({ baseUrl: input.baseUrl, model: input.model, apiKey: input.apiKey, params: input.params })));
    });
    ws.on('message', (data: unknown) => {
      let v: unknown;
      try {
        v = JSON.parse(String(data));
      } catch {
        return;
      }
      const e = (typeof v === 'object' && v !== null ? v : {}) as { type?: unknown; code?: unknown; error?: unknown; message?: unknown };
      if (e.type === 'session.updated') {
        finish({ ok: true });
        return;
      }
      if (e.type === 'error' || typeof e.code === 'string') {
        const detail = (() => {
          if (e.error !== null && typeof e.error === 'object') {
            const m = (e.error as Record<string, unknown>)['message'];
            return typeof m === 'string' ? m : JSON.stringify(e.error);
          }
          if (typeof e.error === 'string') return e.error;
          if (typeof e.message === 'string') return e.message;
          return String(e.code ?? 'upstream error');
        })();
        finish({ ok: false, error: snippet(detail) });
      }
    });
    ws.on('error', (err: unknown) => finish({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    ws.on('unexpected-response', (_req: unknown, res: { statusCode?: number }) => finish({ ok: false, error: `HTTP ${res.statusCode ?? '?'}` }));
    ws.on('close', () => finish({ ok: false, error: 'connection closed before session.updated' }));
  });
}

/** batch 模式兼容性探测：POST {baseUrl}/audio/transcriptions 最小 WAV → 2xx 即兼容 */
async function probeBatch(input: VoiceModelProbeInput, deps: VoiceModelProbeDeps): Promise<VoiceModelProbeResult> {
  const doFetch = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 10_000;
  const url = `${input.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
  const form = new FormData();
  const wav = probeWav();
  // BlobPart 类型口径同 transcribe.ts:Buffer.from([string]) 产 Buffer<ArrayBuffer>
  form.append('file', new Blob([Buffer.from(wav.toString('base64'), 'base64')], { type: 'audio/wav' }), 'probe.wav');
  form.append('model', input.model);
  for (const [key, value] of Object.entries(input.params ?? {})) {
    if (value === null) continue;
    form.append(key, typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value));
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {};
    if (input.apiKey !== undefined && input.apiKey !== '') headers['authorization'] = `Bearer ${input.apiKey}`;
    const r = await doFetch(url, { method: 'POST', headers, body: form, signal: ctrl.signal });
    if (!r.ok) {
      const detail = snippet(await r.text().catch(() => ''));
      return { ok: false, error: `HTTP ${r.status}${detail !== '' ? `: ${detail}` : ''}` };
    }
    return { ok: true };
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return { ok: false, error: `compatibility probe timed out after ${timeoutMs / 1000}s` };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** 语音模型兼容性探测入口：按条目 mode 分派（stream=OpenAI Realtime 标准会话握手；batch=OpenAI 兼容转写路由） */
export async function probeVoiceModel(input: VoiceModelProbeInput, deps: VoiceModelProbeDeps = {}): Promise<VoiceModelProbeResult> {
  if (input.mode === 'stream') return probeStream(input, deps);
  return probeBatch(input, deps);
}
