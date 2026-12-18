import * as http from 'node:http';
import * as path from 'node:path';
import type { ConfigHandlerIo } from './config-handlers';
import { sendCatalogWriteError } from './config-handlers';
import { removeVoiceModel, setVoiceModelEnabled, upsertVoiceModel, listVoiceModels, type VoiceModelPatch } from '../catalog/voice-models';
import { probeVoiceModel, type VoiceModelProbeDeps } from './voice-models-probe';

/** voiceModels 端点域：语音模型配置单条目操作端点（providers op 同构——handler 是 catalog/voice-models
 *  写面的薄封装 + CatalogWriteError→HTTP 码映射 sendCatalogWriteError 单点；文件读写/守卫/原子写/
 *  写通知全在 catalog 单点，config-changed WS 帧由写内 notify 直发——本 handler 不自行广播防双发）。
 *  读面 GET /settings 的 voiceModels 回显居 config-handlers.ts（与 providers 同宿主）。
 */

/** PUT /settings/voice-models/op {op:'add'|'update'|'remove'|'setEnabled', scope, root?, name,
 *  entry?, enabled?}：语音模型（voiceModels 结构化键）单条目操作——add|update 的 entry 补丁对象
 *  {baseUrl?, model?, mode?, apiKey?, params?, enabled?}（apiKey 三态：undefined=保留/''=清空/
 *  值=设置；update 增量未提字段不动；add 时 baseUrl+model 必备）；remove|setEnabled 按 name 定位。
 *  错误语义沿 providers op 同裁定：400=纯请求形状错误（坏 op/scope、缺 name、project 缺 root、
 *  载荷形状），409=内容/写面错误（COMMENTS/INVALID——缺 baseUrl/model、同名重复、注释/畸形文件等）。
 *  成功 200 {ok:true} 后 reloadSettingsChain——voiceModels 为请求时读盘面（transcribe/voice-stream
 *  每次 start/load 现读），重载即改即生效；global 无项目锚只重装全局面。响应零密钥回显。 */
export async function handleVoiceModelsOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as {
    op?: unknown; scope?: unknown; root?: unknown; name?: unknown; entry?: unknown; enabled?: unknown;
  } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'update' && op !== 'remove' && op !== 'setEnabled') {
    io.send(res, 400, { error: 'op must be "add" | "update" | "remove" | "setEnabled"' });
    return;
  }
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const name = body?.name;
  if (typeof name !== 'string' || name.length === 0) {
    io.send(res, 400, { error: 'name required — target voice model name' });
    return;
  }
  const rootRaw = body?.root;
  if (scope === 'project' && (typeof rootRaw !== 'string' || rootRaw.length === 0)) {
    io.send(res, 400, { error: 'root required for scope=project' });
    return;
  }
  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (op === 'add' || op === 'update') {
    if (!isRecord(body?.entry)) {
      io.send(res, 400, { error: `entry must be an object ({ baseUrl, model, ... }) for op="${op}"` });
      return;
    }
  } else if (op === 'setEnabled' && typeof body?.enabled !== 'boolean') {
    io.send(res, 400, { error: 'enabled must be a boolean' });
    return;
  }
  const root = scope === 'project' ? path.resolve(rootRaw as string) : null;
  try {
    switch (op) {
      case 'add':
      case 'update':
        upsertVoiceModel(root, scope, name, body?.entry as VoiceModelPatch);
        break;
      case 'remove':
        removeVoiceModel(root, scope, name);
        break;
      case 'setEnabled':
        setVoiceModelEnabled(root, scope, name, body?.enabled as boolean);
        break;
    }
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  // 链重载（providers op 同款）：voiceModels 请求时读盘，重载后即改即生效；root 已守卫必有
  io.reloadSettingsChain(scope === 'project' ? (root as string) : undefined);
  io.send(res, 200, { ok: true });
}

/** POST /settings/voice-models/probe {name}：语音模型兼容性探测（「配置好后自动测试」）——
 *  取全局 voiceModels 条目，按 mode 走 OpenAI 标准协议断言（stream=Realtime 会话握手 session.updated；
 *  batch=POST /audio/transcriptions 最小 WAV）。200 恒回 {ok:true} 或 {ok:false,error}（失败即结果，
 *  非错误码）；条目不存在 404。探测不改写配置（禁用由前端据结果走 setEnabled op 落盘）。密钥只在本
 *  进程内出站、零回显。 */
export async function handleVoiceModelsProbe(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, deps?: VoiceModelProbeDeps): Promise<void> {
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
  const entry = listVoiceModels(null).entries.find((e) => e.name === name);
  if (entry === undefined) {
    io.send(res, 404, { error: `voice model not found: ${name}` });
    return;
  }
  const result = await probeVoiceModel({
    baseUrl: entry.baseUrl,
    model: entry.model,
    mode: entry.mode,
    ...(entry.apiKey !== undefined ? { apiKey: entry.apiKey } : {}),
    ...(entry.params !== undefined ? { params: entry.params } : {}),
  }, deps);
  io.send(res, 200, result.ok ? { ok: true } : { ok: false, error: result.error ?? 'incompatible' });
}
