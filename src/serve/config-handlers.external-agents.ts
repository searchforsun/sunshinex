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
import { EXTERNAL_AGENT_PRESETS, loadExternalAgents, type ExternalAgentSpec } from '../config/external-agents';
import { daemonStateRoot } from '../config/data-dir';
import { fetchRegistry, installRegistryAgent } from '../config/acp-registry';
import { probeExternalAgent } from '../config/external-agent-probe';
import { ProcessSandbox } from '../harness/security/sandbox';

export { probeExternalAgent };
export type { ExternalAgentProbeResult } from '../config/external-agent-probe';

/** 可选 timeoutMs 解析（probe/initialize 动态入参）：正数毫秒 → floor；缺席=undefined；非法形状失败 */
function optionalTimeoutMs(raw: unknown): { ok: true; value?: number } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return { ok: false };
  return { ok: true, value: Math.floor(raw) };
}

/** PUT /settings/external-agents/op {op:'add'|'update'|'remove'|'setEnabled'|'initialize', id?, entry?, enabled?, preset?, timeoutMs?}：
 *  外置智能体（externalAgents 结构化键）单条目操作——恒写全局档（voice-models op 同构，差异：无
 *  scope/root 参数）。add|update 的 entry 补丁对象 {preset?, name?, description?, transport?,
 *  command?, args?, env?, dialect?, approval?, loginHint?, probeArgs?}（update 增量未提字段不动；
 *  add 须 preset 或 command 其一）；remove|setEnabled 按 id 定位；initialize 按 preset 预置键定位
 *  （见 handleInitializePresetOp 注——安装/预热/验活一键，应答携 probe 回执）。
 *  错误语义沿 providers op 同裁定：400=纯请求形状错误（坏 op、缺 id/preset、entry 非对象、
 *  setEnabled 非布尔、未知 preset），409=内容/写面错误（COMMENTS/INVALID——缺 command、重复 id、
 *  注释/畸形文件等），502=registry 上游取数/下载/解包失败（EXTERNAL）。成功 200 后
 *  reloadSettingsChain(undefined)——global 无项目锚只重装全局面（写内 notify 已直发 config-changed
 *  帧，链重载承担 env/模型层）。 */
export async function handleExternalAgentsOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { op?: unknown; id?: unknown; entry?: unknown; enabled?: unknown; preset?: unknown; timeoutMs?: unknown } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'update' && op !== 'remove' && op !== 'setEnabled' && op !== 'initialize') {
    io.send(res, 400, { error: 'op must be "add" | "update" | "remove" | "setEnabled" | "initialize"' });
    return;
  }
  if (op === 'initialize') {
    await handleInitializePresetOp(io, res, body);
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

/** POST /settings/external-agents/probe {id | preset}：条目安装态探测（「测试连接」钮数据面）。
 *  {id} 条目定位走装载单点 loadExternalAgents（恒全局档），未知 id 404；{preset} 预置直接探测
 *  （预置缺省 command/args/env，设置页未建档卡片的测试路径——不写盘），未知 preset 400；
 *  两者皆缺 400。200 恒回探测结果 {status, detail?, version?}（失败即结果非错误码）；探测不改写
 *  配置、零密钥回显 */
export async function handleExternalAgentsProbe(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { id?: unknown; preset?: unknown; timeoutMs?: unknown } | null;
  const timeout = optionalTimeoutMs(body?.timeoutMs);
  if (!timeout.ok) {
    io.send(res, 400, { error: 'timeoutMs must be a positive number (milliseconds)' });
    return;
  }
  const probeOpts = timeout.value !== undefined ? { timeoutMs: timeout.value } : undefined;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (id === '') {
    const presetKey = typeof body?.preset === 'string' ? body.preset.trim() : '';
    if (presetKey === '') {
      io.send(res, 400, { error: 'id or preset required' });
      return;
    }
    const preset = EXTERNAL_AGENT_PRESETS[presetKey];
    if (preset === undefined) {
      io.send(res, 400, { error: `unknown preset: ${presetKey}` });
      return;
    }
    const result = await probeExternalAgent(
      { transport: preset.transport, command: preset.command, args: preset.args, ...(preset.env !== undefined ? { env: preset.env } : {}) },
      new ProcessSandbox(),
      probeOpts,
    );
    sendProbeResult(io, res, result);
    return;
  }
  const entry = loadExternalAgents().entries.find((e) => e.id === id);
  if (entry === undefined) {
    io.send(res, 404, { error: `external agent not found: ${id}` });
    return;
  }
  const result = await probeExternalAgent(entry, new ProcessSandbox(), probeOpts);
  sendProbeResult(io, res, result);
}

function sendProbeResult(
  io: ConfigHandlerIo,
  res: http.ServerResponse,
  result: { status: string; detail?: string; version?: string },
): void {
  io.send(res, 200, {
    status: result.status,
    ...(result.detail !== undefined ? { detail: result.detail } : {}),
    ...(result.version !== undefined ? { version: result.version } : {}),
  });
}

/** 预置卡片条目定位：同预置已有条目优先（精确 id===preset key 优先 → 首个同 preset 条目）；
 *  无同 preset 条目时回退旧 Registry 直装条目（preset 缺席且 registry.id 命中预置映射——P5 弹窗
 *  装过的条目归位到对应预置卡片）。 */
function findPresetEntry(entries: ExternalAgentSpec[], presetId: string, registryId: string | undefined): ExternalAgentSpec | undefined {
  const samePreset = entries.filter((e) => e.preset === presetId);
  const exact = samePreset.find((e) => e.id === presetId) ?? samePreset[0];
  if (exact !== undefined) return exact;
  if (registryId !== undefined) return entries.find((e) => e.preset === undefined && e.registry?.id === registryId);
  return undefined;
}

/**
 * initialize op 实体（主动初始化闭环，对外口径「初始化」钮）：{op:'initialize', preset}——
 * 设置页 20 张预置卡片逐卡一键。流程：
 * 1. 预置查表（未知 preset → 400）；定位同预置既有条目（findPresetEntry：预设条目优先，旧 Registry
 *    直装条目回退对位）；无条目 → 新建 id=preset key（id 被无关条目占用 → 409）。
 * 2. 预置带 registryId（13 家 npx ACP 预置）：fetchRegistry 按 registryId 取条目 →
 *    installRegistryAgent（npx/uvx 直返命令行；binary 下载 sha256 校验+解包+cmd 绝对路径，dataDir=
 *    io.externalAgentsDataDir 兜底 daemonStateRoot）→ upsert 回写 preset 键 + command/args（Registry
 *    当前版本，升级由初始化接管）+ registry:{id, version} 元信息；预置表 env/model/mode/config
 *    缺省与用户既有覆盖键原样保留（upsert 增量语义）。
 * 3. 预置无 registryId（7 家本地 CLI/ACP）：无条目时 upsert `{preset}`（预置缺省展开归装载面）；
 *    已有条目原样不动。
 * 4. reloadSettingsChain(undefined) 后真实拉起 probeExternalAgent 验活（npx 首跑预热即下载）——
 *    probe 信息性：登录缺失/握手失败是 CLI 首跑常态，不回滚安装、不判 op 失败（probe 抛错也收口为
 *    probe.status='error' 照常 200）；200 {ok:true, id, preset, probe:{status, detail?, loginHint?}}。
 *
 * 错误语义：400=请求形状/预置定位面（preset 缺失/未知）；502=registry 取数/安装/解包 EXTERNAL
 * （含 registry 缺条目/无可用 install info）；409=写面（id 冲突/注释/畸形档等 catalog 面错误）。
 * initialize 幂等：同预置重复调用走同一条目更新（无 409 重复闸——重初始化即升级）。 */
async function handleInitializePresetOp(io: ConfigHandlerIo, res: http.ServerResponse, body: { preset?: unknown; timeoutMs?: unknown } | null): Promise<void> {
  const presetId = typeof body?.preset === 'string' ? body.preset.trim() : '';
  if (presetId === '') {
    io.send(res, 400, { error: 'preset required — target external agent preset id' });
    return;
  }
  const preset = EXTERNAL_AGENT_PRESETS[presetId];
  if (preset === undefined) {
    io.send(res, 400, { error: `unknown preset: ${presetId}` });
    return;
  }
  const timeout = optionalTimeoutMs(body?.timeoutMs);
  if (!timeout.ok) {
    io.send(res, 400, { error: 'timeoutMs must be a positive number (milliseconds)' });
    return;
  }
  const probeOpts = timeout.value !== undefined ? { timeoutMs: timeout.value } : undefined;
  const registryId = preset.registryId;
  const loaded = loadExternalAgents();
  const existing = findPresetEntry(loaded.entries, presetId, registryId);
  const patch: ExternalAgentPatch = { preset: presetId };
  if (registryId !== undefined) {
    const fetched = await fetchRegistry({ fetch: io.registryFetch });
    if (!fetched.ok) {
      io.send(res, 502, { error: fetched.error.message });
      return;
    }
    const agent = fetched.value.find((a) => a.id === registryId);
    if (agent === undefined) {
      io.send(res, 502, { error: `registry agent not found: ${registryId}` });
      return;
    }
    if (agent.install === undefined) {
      io.send(res, 502, { error: `registry agent "${registryId}" has no usable install info` });
      return;
    }
    const installed = await installRegistryAgent(agent, {
      dataDir: io.externalAgentsDataDir?.() ?? daemonStateRoot(),
      fetch: io.registryFetch,
    });
    if (!installed.ok) {
      io.send(res, 502, { error: installed.error.message });
      return;
    }
    patch.command = installed.value.command;
    patch.args = installed.value.args;
    patch.registry = { id: agent.id, version: agent.version ?? 'unknown' };
  }
  const id = existing?.id ?? presetId;
  if (existing === undefined && loaded.entries.some((e) => e.id === id)) {
    io.send(res, 409, { error: `external agent id "${id}" is already in use` });
    return;
  }
  try {
    upsertExternalAgent(id, patch);
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.reloadSettingsChain(undefined); // 恒全局：无项目锚，只重装全局面（add/update 分支同形）
  // 初始化验活（真实拉起 + npx/uvx 包预热）：probe 信息性——失败收口为 probe.status 照常 200，
  // 不回滚初始化（ProcessSandbox 与「测试连接」probe 端点同源）
  let created: ExternalAgentSpec | undefined;
  try {
    created = loadExternalAgents().entries.find((e) => e.id === id);
    const result = await probeExternalAgent(
      created ?? {
        transport: preset.transport,
        command: patch.command ?? preset.command,
        args: patch.args ?? preset.args,
        ...(preset.env !== undefined ? { env: preset.env } : {}),
      },
      new ProcessSandbox(),
      probeOpts,
    );
    io.send(res, 200, {
      ok: true,
      id,
      preset: presetId,
      probe: {
        status: result.status,
        ...(result.detail !== undefined ? { detail: result.detail } : {}),
        ...(created?.loginHint !== undefined ? { loginHint: created.loginHint } : {}),
      },
    });
  } catch (e) {
    io.send(res, 200, {
      ok: true,
      id,
      preset: presetId,
      probe: { status: 'error', detail: e instanceof Error ? e.message : String(e) },
    });
  }
}
