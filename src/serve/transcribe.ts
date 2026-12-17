import * as http from 'http';
import { loadVoiceModels, activeBatchVoiceModel, type LoadedVoiceModels } from '../config/voice-models';
import type { RequestParamValue } from '../config/request-params';

/**
 * POST /transcribe（语音输入·批量引擎）：GUI 录音(wav)→ base64 上行 → daemon 代理调用语音模型条目
 * 的 OpenAI 兼容 /audio/transcriptions 端点，文本回传。密钥恒 daemon 侧出站零回显。
 * 配置=voiceModels 结构化键（config/voice-models.ts 形状裁决；body.root 选带——项目级清单生效面），
 * 生效条目=首个 enabled 且 mode='batch'（**零默认回退**：无「首个持密钥条目」、无缺省模型——
 * transcribeProvider/transcribeModel 语义键 2026-12-17 退役）。条目 params 并入 multipart
 * （标量 String(v)、数组/对象 JSON.stringify、null 剔除；协议保留键解析面已拒）。
 * 错误语义：400=请求形状坏（audio 缺/非串）；503=未配置（transcribe-not-configured=无任何 enabled
 * 条目 / voice-batch-not-configured=仅 stream 条目，code 提示 GUI 引导语音设置页；voice-input-disabled=
 * 总闸关）；502=上游失败（status/detail 透出）。
 */

/** 可注入面（单测桩：env/清单/fetch 全可换） */
interface TranscribeDeps {
  env?: Record<string, string | undefined>;
  /** voiceModels 装载产物（缺省=按 body.root loadVoiceModels(root ?? null) 真读盘） */
  voiceModels?: LoadedVoiceModels;
  fetchImpl?: typeof fetch;
}

/** mime → 文件扩展名（multipart filename 用；OpenAI 兼容端点按扩展名辨识容器） */
const mimeExt = (mime: string): string => {
  const m = mime.toLowerCase();
  if (m.includes('wav')) return 'wav';
  if (m.includes('webm')) return 'webm';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('flac')) return 'flac';
  return 'wav';
};

const snippet = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 200);

/** multipart 字段值形态：标量 String(v)；数组/对象 JSON.stringify；null 剔除（JSON null 入表单=「null」
 *  字面串，语义误导） */
function formValueOf(v: RequestParamValue): string | null {
  if (v === null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

export async function handleTranscribeRequest(
  send: (res: http.ServerResponse, status: number, body: object) => void,
  res: http.ServerResponse,
  body: unknown,
  deps?: TranscribeDeps,
): Promise<void> {
  const env = deps?.env ?? process.env;
  const doFetch = deps?.fetchImpl ?? fetch;
  // 总开关守卫(缺省不开启):settings voiceInput 缺省/off 时一律拒——GUI 面按钮已隐,
  // 此处兜底防旁路客户端直打端点。生效还需 voiceModels 有 enabled 条目(GUI 开关门禁同源)
  if (env['SUNSHINEX_VOICE_INPUT'] !== 'on') {
    send(res, 503, { error: 'voice-input-disabled', hint: 'enable voice input in settings → voice input' });
    return;
  }
  const shape = (typeof body === 'object' && body !== null ? body : {}) as { audio?: unknown; mime?: unknown; root?: unknown };
  const audio = typeof shape.audio === 'string' ? shape.audio.trim() : '';
  if (audio === '') {
    send(res, 400, { error: 'audio required (base64)' });
    return;
  }
  const mime = typeof shape.mime === 'string' && shape.mime.trim() !== '' ? shape.mime.trim() : 'audio/wav';
  const root = typeof shape.root === 'string' && shape.root.trim() !== '' ? shape.root.trim() : null;

  // 条目解析：voiceModels 生效面=首个 enabled 且 mode='batch'（零默认回退——只认显式配置）
  const loaded = deps?.voiceModels ?? loadVoiceModels(root);
  const entries = loaded.entries;
  const entry = activeBatchVoiceModel(entries);
  if (entry === undefined) {
    if (entries.some((e) => e.enabled)) {
      // 有 enabled 条目但全是 stream 形态：批量引擎无可用端点（分流指引，区别于「完全没配」）
      send(res, 503, { error: 'voice-batch-not-configured', hint: 'the enabled voice models are stream-only; add a mode:"batch" entry or use the streaming engine' });
    } else {
      send(res, 503, { error: 'transcribe-not-configured', hint: 'configure a voice model in settings → voice input' });
    }
    return;
  }

  const url = `${entry.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(audio, 'base64')], { type: mime }), `audio.${mimeExt(mime)}`);
  form.append('model', entry.model);
  for (const [key, value] of Object.entries(entry.params ?? {})) {
    const fv = formValueOf(value);
    if (fv !== null) form.append(key, fv);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000); // 音频转写耗时高于聊天探测(probe 6s),60s 预算
  let r: Response;
  try {
    const headers: Record<string, string> = {};
    if (entry.apiKey !== undefined && entry.apiKey !== '') headers['authorization'] = `Bearer ${entry.apiKey}`;
    r = await doFetch(url, { method: 'POST', headers, body: form, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    send(res, 502, { error: 'transcription upstream unreachable', detail: e instanceof Error ? e.message : String(e) });
    return;
  }
  clearTimeout(timer);
  if (!r.ok) {
    const detail = snippet(await r.text().catch(() => ''));
    send(res, 502, { error: `transcription upstream HTTP ${r.status}`, ...(detail !== '' ? { detail } : {}), model: entry.model, provider: entry.name });
    return;
  }
  const data = (await r.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof data?.text === 'string' ? data.text : '';
  send(res, 200, { text, model: entry.model, provider: entry.name });
}
