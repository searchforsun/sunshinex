/**
 * 语音上游传输共用原语（probe / transcribe / voice-stream 三面同源，防协议漂移）：
 * 鉴权头、错误摘要、上游 error 事件 detail、batch multipart 表单编码与字段拼装。
 * 协议语义登记各调用点；本叶只承载「同一标准形态只写一遍」的纯函数与常量。
 */
import type { RequestParams, RequestParamValue } from '../config/request-params';

/** 单行错误摘要（折叠空白 + 200 字帽） */
export function voiceSnippet(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** 语音上游鉴权头：apiKey 缺席/空串不落 Authorization */
export function voiceAuthHeaders(apiKey?: string): Record<string, string> {
  return apiKey !== undefined && apiKey !== '' ? { authorization: `Bearer ${apiKey}` } : {};
}

/** OpenAI Realtime 会话握手头（Bearer + OpenAI-Beta） */
export function realtimeHeaders(apiKey?: string): Record<string, string> {
  return { ...voiceAuthHeaders(apiKey), 'openai-beta': 'realtime=v1' };
}

/** 上游 error 事件 → 可读 detail：`error` 串/对象 message/JSON；缺省 message/code 兜底 */
export function upstreamErrorDetailOf(e: { error?: unknown; message?: unknown; code?: unknown }): string {
  if (e.error !== null && typeof e.error === 'object') {
    const m = (e.error as Record<string, unknown>)['message'];
    return typeof m === 'string' ? m : JSON.stringify(e.error);
  }
  if (typeof e.error === 'string') return e.error;
  if (typeof e.message === 'string') return e.message;
  return String(e.code ?? 'upstream error');
}

/** batch multipart 字段值形态：标量 String(v)；数组/对象 JSON.stringify；null 剔除 */
export function voiceFormValueOf(v: RequestParamValue): string | null {
  if (v === null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

/** OpenAI 兼容 /audio/transcriptions multipart 表单组装（file+model+params） */
export function appendVoiceTranscriptionForm(
  form: FormData,
  file: Blob,
  filename: string,
  model: string,
  params?: RequestParams,
): void {
  form.append('file', file, filename);
  form.append('model', model);
  for (const [key, value] of Object.entries(params ?? {})) {
    const fv = voiceFormValueOf(value);
    if (fv !== null) form.append(key, fv);
  }
}
