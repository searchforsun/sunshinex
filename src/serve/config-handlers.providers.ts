import * as http from 'node:http';
import * as path from 'node:path';
import type { ConfigHandlerIo } from './config-handlers';
import { sendCatalogWriteError } from './config-handlers';
// Task 16 providers 写面：op 端点收口 catalog 单点（读面 GET /settings 同源 listProviders——留宿主）
import { listProviders, modelAdd, modelMove, modelRemove, removeProvider, setEnabledProvider, setProviderApiKey, upsertProvider, type ProviderModelInput, type ProviderUpsertPatch } from '../catalog/providers';
import { sanitizeRequestParams } from '../model/request-params';
import { probeProviderModels } from '../config/providers';

/** providers 端点域（D126 批F 拆分自 config-handlers.ts）：providers op 写面/连通探测/模型行测试
 *  三端点 + 测试载荷四常量 + 错误体摘要/单发两助手。纯函数形 io 三面（send/readJson/reloadSettingsChain），
 *  daemon 状态零触点；CatalogWriteError→HTTP 码映射沿宿主 sendCatalogWriteError 导出单点（value import
 *  单向 config-handlers,零环）;type-only 回引 ConfigHandlerIo 编译期擦除。路由面 daemon 直配本叶
 *  （git-routes/skills 同范式）,测试锚两件随 import 线更新（意图零变化）。
 */

/** PUT /settings/providers/op {op:'add'|'update'|'remove'|'modelAdd'|'modelRemove'|'modelMove'|'setKey',
 *  scope, root?, name, provider?, model?, entry?, direction?, apiKey?}（Task 16，providers 单条目操作
 *  端点——补「providers 编辑只能手改 settings.json」的操作缺口）：handler 是 catalog/providers 写面的
 *  薄封装 + CatalogWriteError→HTTP 码映射（sendCatalogWriteError 单点），文件读写/守卫/原子写/写通知
 *  全在 catalog 单点（config-changed WS 帧由写内 notify 直发——本 handler 不自行广播防双发）。
 *  字段分工（body 契约）：name=目标源身份（七值通用）；provider=add|update 的条目补丁对象
 *  （ProviderUpsertPatch——add 时 baseUrl+非空 models 必备、update 增量未提字段不动）；entry=modelAdd
 *  的模型条目对象（ProviderModelInput）；model=modelRemove|modelMove 的目标模型名；direction=modelMove
 *  的 up|down；apiKey=setKey 的密钥值（空串=清槽；**响应永不回显键值**——catalog 返回 void，成功响应
 *  恒恰 {ok:true}）。错误语义沿 T15 裁定（sendCatalogWriteError 单点）：400=纯请求形状错误（坏 op/
 *  scope、缺 name、project 缺 root、载荷形状——provider/entry 在场须对象、model 缺失、direction 越枚举、
 *  apiKey 非字符串，全部在入 catalog 前拦），409=内容/写面错误（COMMENTS/INVALID——缺 baseUrl/models、
 *  缺源、同名重复、边界调序、注释/畸形文件等 catalog 判定；hint 按 code 分流见 sendCatalogWriteError 注）。
 *  成功 200 {ok:true} 后 reloadSettingsChain（handleSettingsPut 同款链重载——providers/env 随 settings
 *  链生效：setKey 的 env 专用槽落 process.env（GET /settings apiKeyPresent 翻转即时可见、适配器取键
 *  即时生效），模型清单新会话即刻生效；global 无项目锚只重装全局面） */
export async function handleProvidersOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as {
    op?: unknown; scope?: unknown; root?: unknown; name?: unknown;
    provider?: unknown; model?: unknown; entry?: unknown; direction?: unknown; apiKey?: unknown; enabled?: unknown;
  } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'update' && op !== 'remove' && op !== 'modelAdd' && op !== 'modelRemove' && op !== 'modelMove' && op !== 'setKey' && op !== 'setEnabled') {
    io.send(res, 400, { error: 'op must be "add" | "update" | "remove" | "modelAdd" | "modelRemove" | "modelMove" | "setKey" | "setEnabled"' });
    return;
  }
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const name = body?.name;
  if (typeof name !== 'string' || name.length === 0) {
    io.send(res, 400, { error: 'name required — target provider name' });
    return;
  }
  const rootRaw = body?.root;
  if (scope === 'project' && (typeof rootRaw !== 'string' || rootRaw.length === 0)) {
    io.send(res, 400, { error: 'root required for scope=project' });
    return;
  }
  // 载荷形状守卫（400——纯请求形状，先于 catalog；内容校验归 catalog → 409）
  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (op === 'add' || op === 'update') {
    if (!isRecord(body?.provider)) {
      io.send(res, 400, { error: `provider must be an object (provider patch) for op="${op}"` });
      return;
    }
  } else if (op === 'modelAdd') {
    if (!isRecord(body?.entry)) {
      io.send(res, 400, { error: 'entry must be an object ({ model, ... }) for op="modelAdd"' });
      return;
    }
  } else if (op === 'modelRemove' || op === 'modelMove') {
    if (typeof body?.model !== 'string' || body.model.length === 0) {
      io.send(res, 400, { error: 'model required — target model name' });
      return;
    }
    if (op === 'modelMove' && body?.direction !== 'up' && body?.direction !== 'down') {
      io.send(res, 400, { error: 'direction must be "up" | "down"' });
      return;
    }
  } else if (op === 'setKey' && typeof body?.apiKey !== 'string') {
    io.send(res, 400, { error: 'apiKey must be a string (empty string clears the slot)' });
    return;
  } else if (op === 'setEnabled' && typeof body?.enabled !== 'boolean') {
    io.send(res, 400, { error: 'enabled must be a boolean' });
    return;
  }
  // global 恒忽略 root（定位面——与其余配置写面同裁定）；project 必有（上方守卫）
  const root = scope === 'project' ? path.resolve(rootRaw as string) : null;
  try {
    switch (op) {
      case 'add':
      case 'update':
        upsertProvider(root, scope, name, body?.provider as ProviderUpsertPatch); // 内容校验在 catalog（INVALID→409 无 hint）
        break;
      case 'remove':
        removeProvider(root, scope, name);
        break;
      case 'setEnabled':
        setEnabledProvider(root, scope, name, body?.enabled as boolean);
        break;
      case 'modelAdd':
        modelAdd(root, scope, name, body?.entry as ProviderModelInput);
        break;
      case 'modelRemove':
        modelRemove(root, scope, name, body?.model as string);
        break;
      case 'modelMove':
        modelMove(root, scope, name, body?.model as string, body?.direction as 'up' | 'down');
        break;
      case 'setKey':
        setProviderApiKey(root, scope, name, body?.apiKey as string); // 键值零回显：catalog void、响应恒 {ok:true}
        break;
    }
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  // 链重载（handleSettingsPut 同款）：providers/env 随 settings 链生效（见上注）；root 已守卫必有
  io.reloadSettingsChain(scope === 'project' ? (root as string) : undefined);
  io.send(res, 200, { ok: true });
}

/** POST /settings/providers/probe（2026-11-17 用户裁定「模型列表加测试链接图标」）：
 *  连通性探测=对源 baseUrl 发 GET /models（OpenAI 兼容端点标准面，零 token 消耗）；密钥取
 *  env 槽（专用槽 > 主槽，同运行面口径），明文只在本进程内出站、零回显。200=ok（附 count），
 *  其余状态回 ok:false + status；网络错误回 ok:false + error（6s 超时）。 */
export async function handleProvidersProbe(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { name?: unknown } | null;
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (name === '') {
    io.send(res, 400, { error: 'name required' });
    return;
  }
  const entry = listProviders(null).providers.find((p) => p.name === name);
  if (entry === undefined) {
    io.send(res, 404, { error: `provider not found: ${name}` });
    return;
  }
  // 连通探测单点（CLI testCmd 同源;条目内联密钥 2026-11-22 裁定——resolveProviderApiKey 读档同语义）
  const pr = await probeProviderModels(entry, PROVIDER_MODELS_PROBE_TIMEOUT_MS);
  const probeBody = pr.ok
    ? { ok: true as const, ...(pr.count !== undefined ? { count: pr.count } : {}) }
    : pr.error !== undefined
      ? { ok: false as const, error: pr.error }
      : { ok: false as const, status: pr.status };
  io.send(res, 200, probeBody);
}

/** 模型测试请求超时（非流式小请求;推理模型首 token 可能偏慢,30s 足够） */
const MODEL_TEST_TIMEOUT_MS = 30_000;
/** /models 连通探测超时（daemon 交互面快速失败;CLI 手动面 10s 具名各表——probeProviderModels 参数化） */
const PROVIDER_MODELS_PROBE_TIMEOUT_MS = 6_000;
/** 模型测试门槛与回显边界：context window 合法下限（同 GUI/配置面 ≥100 口径）；错误体原文截断宽 */
const MODEL_TEST_MIN_CONTEXT_WINDOW = 100;
const PROVIDER_ERROR_TEXT_MAX = 300;

/** 32×32 纯红 PNG（图片多模态实测载荷;尺寸高于部分视觉端点的小图下限,只验证端点接受
 *  image_url 内容块,不涉视觉质量） */
const VISION_TEST_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg==';

/** 端点错误体 → 首条人读消息（OpenAI 兼容 {error:{message}} / {error:"…"} / {message:"…"};
 *  非 JSON 体原文截断 300——GUI 只上屏第一条异常,不整段倾倒响应） */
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
    // 非 JSON 错误体:原文截断照示
  }
  return text.slice(0, PROVIDER_ERROR_TEXT_MAX);
}

/** 模型测试单发（非流式;协议装配与适配器 chat 同形:自定义参数先铺,协议字段在后） */
async function postModelTest(
  baseUrl: string,
  apiKey: string | undefined,
  body: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; status?: number; error: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), MODEL_TEST_TIMEOUT_MS);
  try {
    const r = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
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

/** POST /settings/providers/model-test（模型行测试钮）：逐项检查,首个失败即回——
 *  ①本地配置:上下文/最大输出为正整数且最大输出 < 上下文;自定义参数合法（保留键/非法值已在写面拦,
 *    此处兜手写文件）；
 *  ②模型名:实发最小 chat 请求（params 原样并入,同运行面装配）,404/400 点名模型缺失或参数被拒；
 *  ③图片多模态:声明 supportsImages 时补发小图 PNG 内容块,端点拒收即报图片输入异常。
 *  密钥只在本进程内出站、零回显；低 token 实测（不设 max_tokens,由模型自然收束,与适配器请求同形）。 */
export async function handleProvidersModelTest(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { name?: unknown; model?: unknown } | null;
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const modelName = typeof body?.model === 'string' ? body.model.trim() : '';
  if (name === '' || modelName === '') {
    io.send(res, 400, { error: 'name and model required' });
    return;
  }
  const entry = listProviders(null).providers.find((p) => p.name === name);
  if (entry === undefined) {
    io.send(res, 404, { error: `provider not found: ${name}` });
    return;
  }
  const model = entry.models.find((m) => m.model === modelName);
  if (model === undefined) {
    io.send(res, 404, { error: `model not found: ${name}/${modelName}` });
    return;
  }
  const contextWindow = model.contextWindow ?? entry.contextWindow;
  /** 本地配置异常统一回执（stage=config:不发网络请求,也不消耗 token） */
  const configFail = (error: string): void => {
    io.send(res, 200, { ok: false, stage: 'config', error });
  };
  if (model.contextWindow !== undefined && (!Number.isInteger(model.contextWindow) || model.contextWindow < MODEL_TEST_MIN_CONTEXT_WINDOW)) {
    configFail(`context window must be an integer ≥ 100 (got ${model.contextWindow})`);
    return;
  }
  if (model.maxOutputTokens !== undefined && (!Number.isInteger(model.maxOutputTokens) || model.maxOutputTokens <= 0)) {
    configFail(`max output tokens must be a positive integer (got ${model.maxOutputTokens})`);
    return;
  }
  if (contextWindow !== undefined && model.maxOutputTokens !== undefined && model.maxOutputTokens >= contextWindow) {
    configFail(`max output tokens (${model.maxOutputTokens}) must be smaller than the context window (${contextWindow})`);
    return;
  }
  const params = sanitizeRequestParams(model.params);
  if (params.problems.length > 0) {
    configFail(params.problems[0]!);
    return;
  }
  const base = { ...params.params, model: modelName };
  const basic = await postModelTest(entry.baseUrl, entry.apiKey, {
    ...base,
    messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
    tool_choice: 'auto',
  });
  if (!basic.ok) {
    io.send(res, 200, { ok: false, stage: 'model', error: basic.error, ...(basic.status !== undefined ? { status: basic.status } : {}) });
    return;
  }
  const supportsImages = model.supportsImages ?? entry.supportsImages;
  let image: 'ok' | 'untested' = 'untested';
  if (supportsImages === true) {
    const vision = await postModelTest(entry.baseUrl, entry.apiKey, {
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
      io.send(res, 200, { ok: false, stage: 'image', error: vision.error, ...(vision.status !== undefined ? { status: vision.status } : {}) });
      return;
    }
    image = 'ok';
  }
  io.send(res, 200, { ok: true, ...(contextWindow !== undefined ? { contextWindow } : {}), image });
}
