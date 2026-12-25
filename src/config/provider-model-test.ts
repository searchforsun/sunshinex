/**
 * provider model-test 共享单点（Task 14 自 serve/config-handlers.providers 抽出）：
 * 逐项检查、首个失败即回——①本地配置（上下文/最大输出为正整数且最大输出 < 上下文；自定义参数合法，
 * 保留键/非法值已在写面拦，此处兜手写文件）；②模型名（实发最小 chat 请求，params 原样并入，同运行面
 * 装配）；③图片多模态（声明 supportsImages 时补发小图 PNG 内容块，端点拒收即报图片输入异常）。
 * serve POST /settings/providers/model-test 与 CLI `providers model test` 共用本函数，结果形状
 * `{ok:true,contextWindow?,image}` | `{ok:false,stage,error,status?}` 全链一致。
 * 密钥只在本进程内出站、零回显；低 token 实测（不设 max_tokens，由模型自然收束，与适配器请求同形）。
 */
import type { ParsedProviderEntry } from './providers';
import { sanitizeRequestParams } from './request-params';

/** 模型测试请求超时（非流式小请求；推理模型首 token 可能偏慢，30s 足够） */
const MODEL_TEST_TIMEOUT_MS = 30_000;
/** 模型测试门槛与回显边界：context window 合法下限（同 GUI/配置面 ≥100 口径）；错误体原文截断宽 */
const MODEL_TEST_MIN_CONTEXT_WINDOW = 100;
const PROVIDER_ERROR_TEXT_MAX = 300;

/** 32×32 纯红 PNG（图片多模态实测载荷；尺寸高于部分视觉端点的小图下限，只验证端点接受
 *  image_url 内容块，不涉视觉质量） */
const VISION_TEST_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg==';

/** 模型测试阶段（首个失败即回）：config=本地配置/模型定位；model=模型名实发；image=图片多模态 */
export type ProviderModelTestStage = 'config' | 'model' | 'image';

/** 模型测试结果（serve handler 200 体与 CLI `model test` 输出同形） */
export type ProviderModelTestResult =
  | { ok: true; contextWindow?: number; image: 'ok' | 'untested' }
  | { ok: false; stage: ProviderModelTestStage; error: string; status?: number };

export interface TestProviderModelOptions {
  /** 源名（诊断/错误定位用） */
  name: string;
  /** 模型名（provider.models 内定位） */
  model: string;
  provider: ParsedProviderEntry;
  /** 测试注入口（缺省全局 fetch；CLI/探测同源实现） */
  fetchImpl?: typeof fetch;
}

/** 端点错误体 → 首条人读消息（OpenAI 兼容 {error:{message}} / {error:"…"} / {message:"…"}；
 *  非 JSON 体原文截断 300——GUI 只上屏第一条异常，不整段倾倒响应） */
function providerErrorText(body: string): string {
  const text = body.trim();
  if (text === '') return '';
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const err = parsed['error'];
    if (typeof err === 'string' && err.trim() !== '') return err.trim();
    if (err !== null && typeof err === 'object') {
      const msg = (err as Record<string, unknown>)['message'];
      if (typeof msg === 'string' && msg.trim() !== '') return msg.trim();
    }
    const msg = parsed['message'];
    if (typeof msg === 'string' && msg.trim() !== '') return msg.trim();
  } catch {
    // 非 JSON 错误体：原文截断照示
  }
  return text.slice(0, PROVIDER_ERROR_TEXT_MAX);
}

/** 模型测试单发（非流式；协议装配与适配器 chat 同形：自定义参数先铺，协议字段在后） */
async function postModelTest(
  fetchImpl: typeof fetch | undefined,
  baseUrl: string,
  apiKey: string | undefined,
  body: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; status?: number; error: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), MODEL_TEST_TIMEOUT_MS);
  try {
    const r = await (fetchImpl ?? fetch)(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(apiKey !== undefined && apiKey !== '' ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      return { ok: false, status: r.status, error: providerErrorText(text) || `HTTP ${r.status}` };
    }
    const data = (await r.json().catch(() => null)) as unknown;
    const choices = (data as { choices?: unknown } | null)?.choices;
    if (!Array.isArray(choices) || choices.length === 0) {
      return { ok: false, error: 'unexpected response: no choices' };
    }
    return { ok: true };
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      return { ok: false, error: `request timed out after ${MODEL_TEST_TIMEOUT_MS / 1000}s` };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** 模型测试共享入口（serve handler 与 CLI model test 共用）：配置校验 → 模型名实发 → 可选图片测试 */
export async function testProviderModel(opts: TestProviderModelOptions): Promise<ProviderModelTestResult> {
  const { name, model: modelName, provider } = opts;
  const model = provider.models.find((m) => m.model === modelName);
  if (model === undefined) {
    return { ok: false, stage: 'config', error: `model not found: ${name}/${modelName}` };
  }
  const contextWindow = model.contextWindow ?? provider.contextWindow;
  /** 本地配置异常统一回执（stage=config：不发网络请求，也不消耗 token） */
  const configFail = (error: string): ProviderModelTestResult => ({ ok: false, stage: 'config', error });
  if (model.contextWindow !== undefined && (!Number.isInteger(model.contextWindow) || model.contextWindow < MODEL_TEST_MIN_CONTEXT_WINDOW)) {
    return configFail(`context window must be an integer ≥ 100 (got ${model.contextWindow})`);
  }
  if (model.maxOutputTokens !== undefined && (!Number.isInteger(model.maxOutputTokens) || model.maxOutputTokens <= 0)) {
    return configFail(`max output tokens must be a positive integer (got ${model.maxOutputTokens})`);
  }
  if (contextWindow !== undefined && model.maxOutputTokens !== undefined && model.maxOutputTokens >= contextWindow) {
    return configFail(`max output tokens (${model.maxOutputTokens}) must be smaller than the context window (${contextWindow})`);
  }
  const params = sanitizeRequestParams(model.params);
  if (params.problems.length > 0) {
    return configFail(params.problems[0]!);
  }
  const base = { ...params.params, model: modelName };
  const basic = await postModelTest(opts.fetchImpl, provider.baseUrl, provider.apiKey, {
    ...base,
    messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
    tool_choice: 'auto',
  });
  if (!basic.ok) {
    return { ok: false, stage: 'model', error: basic.error, ...(basic.status !== undefined ? { status: basic.status } : {}) };
  }
  const supportsImages = model.supportsImages ?? provider.supportsImages;
  let image: 'ok' | 'untested' = 'untested';
  if (supportsImages === true) {
    const vision = await postModelTest(opts.fetchImpl, provider.baseUrl, provider.apiKey, {
      ...base,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'What is in this image? Reply in one word.' },
          { type: 'image_url', image_url: { url: VISION_TEST_PNG_DATA_URL } },
        ],
      }],
      tool_choice: 'auto',
    });
    if (!vision.ok) {
      return { ok: false, stage: 'image', error: vision.error, ...(vision.status !== undefined ? { status: vision.status } : {}) };
    }
    image = 'ok';
  }
  return { ok: true, ...(contextWindow !== undefined ? { contextWindow } : {}), image };
}
