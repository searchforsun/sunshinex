/**
 * external-agents 端点域：外置智能体配置单条目操作 + 安装态探测（voice-models 端点域同构——
 * handler 是 catalog/external-agents 写面的薄封装 + CatalogWriteError→HTTP 码映射
 * sendCatalogWriteError 单点；文件读写/守卫/原子写/写通知全在 catalog 单点，config-changed WS 帧
 * 由写内 notify 直发——本 handler 不自行广播防双发）。恒全局档（spec §7：externalAgents 无项目
 * 作用域——op 无 scope/root 参数，写面恒 global）。读面 GET /settings 的 externalAgents 回显居
 * config-handlers.ts（与 voiceModels/providers 同宿主）。
 */
import * as http from 'node:http';
import type { ConfigHandlerIo } from './config-handlers';
import { sendCatalogWriteError } from './config-handlers';
import {
  removeExternalAgent,
  setExternalAgentEnabled,
  upsertExternalAgent,
  type ExternalAgentPatch,
} from '../catalog/external-agents';
import { loadExternalAgents } from '../config/external-agents';
import { probeExternalAgent } from '../config/external-agent-probe';
import { ProcessSandbox } from '../harness/security/sandbox';

export { probeExternalAgent };
export type { ExternalAgentProbeResult } from '../config/external-agent-probe';

/** PUT /settings/external-agents/op {op:'add'|'update'|'remove'|'setEnabled', id, entry?, enabled?}：
 *  外置智能体（externalAgents 结构化键）单条目操作——恒写全局档（voice-models op 同构，差异：无
 *  scope/root 参数）。add|update 的 entry 补丁对象 {preset?, name?, description?, command?, args?,
 *  env?, dialect?, approval?, loginHint?, probeArgs?}（update 增量未提字段不动；add 须 preset 或
 *  command 其一）；remove|setEnabled 按 id 定位。错误语义沿 providers op 同裁定：400=纯请求形状
 *  错误（坏 op、缺 id、entry 非对象、setEnabled 非布尔），409=内容/写面错误（COMMENTS/INVALID——
 *  缺 command、重复 id、注释/畸形文件等）。成功 200 {ok:true} 后 reloadSettingsChain(undefined)
 *  ——global 无项目锚只重装全局面（写内 notify 已直发 config-changed 帧，链重载承担 env/模型层）。 */
export async function handleExternalAgentsOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { op?: unknown; id?: unknown; entry?: unknown; enabled?: unknown } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'update' && op !== 'remove' && op !== 'setEnabled') {
    io.send(res, 400, { error: 'op must be "add" | "update" | "remove" | "setEnabled"' });
    return;
  }
  const id = body?.id;
  if (typeof id !== 'string' || id.length === 0) {
    io.send(res, 400, { error: 'id required — target external agent id' });
    return;
  }
  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (op === 'add' || op === 'update') {
    if (!isRecord(body?.entry)) {
      io.send(res, 400, { error: `entry must be an object ({ preset, command, ... }) for op="${op}"` });
      return;
    }
  } else if (op === 'setEnabled' && typeof body?.enabled !== 'boolean') {
    io.send(res, 400, { error: 'enabled must be a boolean' });
    return;
  }
  try {
    switch (op) {
      case 'add':
      case 'update':
        upsertExternalAgent(id, body?.entry as ExternalAgentPatch);
        break;
      case 'remove':
        removeExternalAgent(id);
        break;
      case 'setEnabled':
        setExternalAgentEnabled(id, body?.enabled as boolean);
        break;
    }
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.reloadSettingsChain(undefined); // 恒全局：无项目锚，只重装全局面（voice-models global 分支同形）
  io.send(res, 200, { ok: true });
}

/** POST /settings/external-agents/probe {id}：条目安装态探测（「配置后测试」钮数据面）。条目定位
 *  走装载单点 loadExternalAgents（恒全局档）；未知 id 404。200 恒回探测结果
 *  {status, detail?, version?}（失败即结果非错误码）；探测不改写配置、零密钥回显 */
export async function handleExternalAgentsProbe(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { id?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (id === '') {
    io.send(res, 400, { error: 'id required' });
    return;
  }
  const entry = loadExternalAgents().entries.find((e) => e.id === id);
  if (entry === undefined) {
    io.send(res, 404, { error: `external agent not found: ${id}` });
    return;
  }
  const result = await probeExternalAgent(entry, new ProcessSandbox());
  io.send(res, 200, {
    status: result.status,
    ...(result.detail !== undefined ? { detail: result.detail } : {}),
    ...(result.version !== undefined ? { version: result.version } : {}),
  });
}
