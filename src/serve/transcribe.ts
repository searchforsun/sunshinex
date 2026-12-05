import * as http from 'http';
import { listProviders } from '../catalog/providers';
import { resolveProviderApiKey } from '../config/providers';

/**
 * POST /transcribe（2026-12-05 桌面语音输入）：GUI 录音(wav/opus)→ base64 上行 → daemon 代理
 * 调用 providers 条目的 OpenAI 兼容 /audio/transcriptions 端点，文本回传。密钥恒 daemon 侧
 * 出站零回显（probe 同口径）；浏览器形态语音走 Web Speech 不经此。
 * 配置=语义键 transcribeProvider（providers 条目名；缺省=首个持密钥条目）+ transcribeModel
 * （音频模型 id，缺省 whisper-1）——settings 页「语音转写」组读写，装载链落 env 槽。
 * 错误语义：400=请求形状坏（audio 缺/非串）；404=指名条目不存在；503=未配置（无条目/无密钥，
 * code 提示 GUI 引导设置页）；502=上游失败（status/detail 透出）。
 */

/** 可注入面（单测桩：env/providers/密钥/fetch 全可换） */
export interface TranscribeDeps {
  env?: Record<string, string | undefined>;
  /** providers 条目面（缺省=catalog listProviders(null)——probe/装配同源） */
  providers?: Array<{ name: string; baseUrl: string }>;
  resolveKey?: (name: string) => string | undefined;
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

export async function handleTranscribeRequest(
  send: (res: http.ServerResponse, status: number, body: object) => void,
  res: http.ServerResponse,
  body: unknown,
  deps?: TranscribeDeps,
): Promise<void> {
  const env = deps?.env ?? process.env;
  const doFetch = deps?.fetchImpl ?? fetch;
  // 总开关守卫(2026-12-05 用户裁定「提供开关,默认不开启」):settings voiceInput 缺省/off 时
  // 一律拒——GUI 面按钮已隐,此处兜底防旁路客户端直打端点
  if (env['SUNSHINEX_VOICE_INPUT'] !== 'on') {
    send(res, 503, { error: 'voice-input-disabled', hint: 'enable voice input in settings → 通用 → 语音输入' });
    return;
  }
  const shape = (typeof body === 'object' && body !== null ? body : {}) as { audio?: unknown; mime?: unknown };
  const audio = typeof shape.audio === 'string' ? shape.audio.trim() : '';
  if (audio === '') {
    send(res, 400, { error: 'audio required (base64)' });
    return;
  }
  const mime = typeof shape.mime === 'string' && shape.mime.trim() !== '' ? shape.mime.trim() : 'audio/wav';

  // 条目解析：指名（env 槽）→ 该条目；未指名 → 首个持密钥条目（probe/装配同源 listProviders(null)）
  const wanted = env['SUNSHINEX_TRANSCRIBE_PROVIDER']?.trim() ?? '';
  const entries = deps?.providers ?? listProviders(null).providers;
  const keyOf = deps?.resolveKey ?? resolveProviderApiKey;
  let entry = wanted !== '' ? entries.find((p) => p.name === wanted) : undefined;
  if (wanted !== '' && entry === undefined) {
    send(res, 404, { error: `transcribe provider not found: ${wanted}`, hint: 'check settings → 语音转写 (transcribeProvider)' });
    return;
  }
  let key = entry !== undefined ? keyOf(entry.name) : undefined;
  if (entry === undefined) {
    for (const p of entries) {
      const k = keyOf(p.name);
      if (k !== undefined && k !== '') {
        entry = p;
        key = k;
        break;
      }
    }
  }
  if (entry === undefined) {
    send(res, 503, { error: 'transcribe-not-configured', hint: 'configure a provider with an API key, or set transcribeProvider in settings → 语音转写' });
    return;
  }
  if (key === undefined || key === '') {
    send(res, 503, { error: 'transcribe-provider-key-missing', provider: entry.name, hint: `set the API key for provider "${entry.name}"` });
    return;
  }
  const model = env['SUNSHINEX_TRANSCRIBE_MODEL']?.trim() || 'whisper-1';
  const url = `${entry.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(audio, 'base64')], { type: mime }), `audio.${mimeExt(mime)}`);
  form.append('model', model);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000); // 音频转写耗时高于聊天探测(probe 6s),60s 预算
  let r: Response;
  try {
    r = await doFetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    send(res, 502, { error: 'transcription upstream unreachable', detail: e instanceof Error ? e.message : String(e) });
    return;
  }
  clearTimeout(timer);
  if (!r.ok) {
    const detail = snippet(await r.text().catch(() => ''));
    send(res, 502, { error: `transcription upstream HTTP ${r.status}`, ...(detail !== '' ? { detail } : {}), model, provider: entry.name });
    return;
  }
  const data = (await r.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof data?.text === 'string' ? data.text : '';
  send(res, 200, { text, model, provider: entry.name });
}
