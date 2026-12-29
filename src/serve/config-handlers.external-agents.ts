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
import { CatalogWriteError } from '../catalog/io';
import { loadExternalAgents, type ExternalAgentSpec } from '../config/external-agents';
import { daemonStateRoot } from '../config/data-dir';
import { fetchRegistry, installRegistryAgent, type AcpRegistryAgent } from '../config/acp-registry';
import { probeExternalAgent } from '../config/external-agent-probe';
import { ProcessSandbox } from '../harness/security/sandbox';

export { probeExternalAgent };
export type { ExternalAgentProbeResult } from '../config/external-agent-probe';

/** PUT /settings/external-agents/op {op:'add'|'update'|'remove'|'setEnabled'|'install-registry', id?, entry?, enabled?, registryId?}：
 *  外置智能体（externalAgents 结构化键）单条目操作——恒写全局档（voice-models op 同构，差异：无
 *  scope/root 参数）。add|update 的 entry 补丁对象 {preset?, name?, description?, transport?,
 *  command?, args?, env?, dialect?, approval?, loginHint?, probeArgs?}（update 增量未提字段不动；
 *  add 须 preset 或 command 其一）；remove|setEnabled 按 id 定位；install-registry 按 registryId
 *  定位 registry 条目（P5 Task 12，见 handleInstallRegistryOp 注——不携 id，条目 id=registry id）。
 *  错误语义沿 providers op 同裁定：400=纯请求形状错误（坏 op、缺 id/registryId、entry 非对象、
 *  setEnabled 非布尔），409=内容/写面错误（COMMENTS/INVALID——缺 command、重复 id、注释/畸形文件等），
 *  502=registry 上游取数失败（EXTERNAL）。成功 200 {ok:true} 后 reloadSettingsChain(undefined)
 *  ——global 无项目锚只重装全局面（写内 notify 已直发 config-changed 帧，链重载承担 env/模型层）。 */
export async function handleExternalAgentsOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { op?: unknown; id?: unknown; entry?: unknown; enabled?: unknown; registryId?: unknown } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'update' && op !== 'remove' && op !== 'setEnabled' && op !== 'install-registry') {
    io.send(res, 400, { error: 'op must be "add" | "update" | "remove" | "setEnabled" | "install-registry"' });
    return;
  }
  if (op === 'install-registry') {
    await handleInstallRegistryOp(io, res, body);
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

/* ---------- ACP Registry 目录面（P5 Task 12）：列表读端点 + install-registry op ---------- */

/** registry 行 wire 形（AcpRegistryAgent 净化产物 + installKind 派生面）：install 原始对象不出
 *  wire（binary 平台图/压缩包 URL/sha256 属安装决议内部面）——GUI 只需 kind 展示（installKind 缺席
 *  = 该条目无可用 install info，初始化 400）。清单全量回传（三形都在场，弹窗全量可初始化——三形
 *  全装口径见 handleInstallRegistryOp 注；binary 行安装即解压出可执行绝对路径命令） */
function registryRowOf(agent: AcpRegistryAgent): Record<string, unknown> {
  return {
    id: agent.id,
    name: agent.name,
    ...(agent.version !== undefined ? { version: agent.version } : {}),
    ...(agent.description !== undefined ? { description: agent.description } : {}),
    ...(agent.install !== undefined ? { installKind: agent.install.kind } : {}),
  };
}

/** GET /settings/external-agents/registry：ACP 官方 Registry 清单读端点——daemon 侧 fetchRegistry
 *  （取回+宽容解析，acp-registry 单点）→ { agents: registryRowOf 行数组 }。上游取数失败/非 200/
 *  顶层面坏（EXTERNAL）→ 502 {error}（失败源在 CDN 侧，非请求形状/写面）；条目级坏形静默跳过
 *  （宽容解析口径，空数组=合法空态）。取数缝=io.registryFetch（缺席=全局 fetch；测试注入），
 *  超时 5s 归 fetchRegistry 内建。恒只读零写盘零 reload */
export async function handleExternalAgentsRegistryGet(io: ConfigHandlerIo, _req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const fetched = await fetchRegistry({ fetch: io.registryFetch });
  if (!fetched.ok) {
    io.send(res, 502, { error: fetched.error.message });
    return;
  }
  io.send(res, 200, { agents: fetched.value.map(registryRowOf) });
}

/**
 * install-registry op 实体（P5 Task 12；Task 14 binary 补全 + 安装即初始化）：{op:'install-registry',
 * registryId} → fetchRegistry 按 id 定位 → installRegistryAgent（dataDir=io.externalAgentsDataDir 兜底
 * daemonStateRoot；取数缝 io.registryFetch 同列表面）→ upsertExternalAgent 落条目 {id=agent.id, name,
 * description?, transport:'acp', dialect:'acp', command/args=安装决议产物, registry:{id: agent.id,
 * version: agent.version ?? 'unknown'}} → **安装即初始化**（对标 Orca 主动初始化闭环）：真实拉起
 * probeExternalAgent 验活 + npx/uvx 包预热 → 200 {ok:true, id, probe:{status, detail?, loginHint?}}。
 *
 * **三形全装**：npx/uvx 直返命令行零落盘；binary 形下载压缩包 → sha256 校验 → tar 解包 → entry.cmd
 * 相对可执行定位（posix 补执行位，acp-registry 单点）→ 条目 command=可执行绝对路径（可 spawn）。
 * T12 的「binary 形下载前 400 拒装」闸随之废除（产物已是可 spawn 命令，落条目不再是坏条目）。
 *
 * probe 是信息性回执——登录缺失/握手失败是常态（CLI 首跑才登录），不回滚安装、不判 op 失败
 * （probe 抛错也收口为 probe.status='error' 照常 200）；loginHint 从创建条目带出供 GUI 登录指引。
 * env 以装载单点 loadExternalAgents 的创建条目为准（preset 合并产物原样传 probe——展开归 probe 单点
 * expandExternalAgentEnv，不在此预展开防双扩）。
 *
 * 错误语义：400=请求形状/定位面（registryId 缺失、registry agent 不存在、无可用 install info）；
 * 502=registry 取数/下载/解包 EXTERNAL；409=写面（同 id 或同 registry.id 条目已在档 → CatalogWriteError
 * INVALID 'duplicate external agent id' 经 sendCatalogWriteError 单点映射；注释/畸形档等 catalog
 * 面错误同 409）。成功后 reloadSettingsChain(undefined)（恒全局档，与 add/update 同收口）。
 */
async function handleInstallRegistryOp(io: ConfigHandlerIo, res: http.ServerResponse, body: { registryId?: unknown } | null): Promise<void> {
  const registryId = typeof body?.registryId === 'string' ? body.registryId.trim() : '';
  if (registryId === '') {
    io.send(res, 400, { error: 'registryId required — target acp registry agent id' });
    return;
  }
  const fetched = await fetchRegistry({ fetch: io.registryFetch });
  if (!fetched.ok) {
    io.send(res, 502, { error: fetched.error.message });
    return;
  }
  const agent = fetched.value.find((a) => a.id === registryId);
  if (agent === undefined) {
    io.send(res, 400, { error: `registry agent not found: ${registryId}` });
    return;
  }
  if (agent.install === undefined) {
    io.send(res, 400, { error: `registry agent "${agent.id}" has no usable install info` });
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
  try {
    // 同 registry 条目去重（409 先于 upsert——upsert 对既有 id 走增量更新，会把「重复安装」静默
    // 变体改；同 registry.id 但异条目 id 的人工登记同拦——registry 元信息是唯一性判据）
    const dup = loadExternalAgents().entries.some((e) => e.id === agent.id || e.registry?.id === agent.id);
    if (dup) throw new CatalogWriteError('INVALID', 'duplicate external agent id');
    upsertExternalAgent(agent.id, {
      name: agent.name,
      ...(agent.description !== undefined ? { description: agent.description } : {}),
      transport: 'acp',
      command: installed.value.command,
      args: installed.value.args,
      dialect: 'acp',
      registry: { id: agent.id, version: agent.version ?? 'unknown' },
    });
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.reloadSettingsChain(undefined); // 恒全局：无项目锚，只重装全局面（add/update 分支同形）
  // 安装即初始化（真实拉起验活 + npx/uvx 包预热）：probe 信息性——失败收口为 probe.status 照常 200，
  // 不回滚安装（ProcessSandbox 与「配置后测试」probe 端点同源）
  let created: ExternalAgentSpec | undefined;
  try {
    created = loadExternalAgents().entries.find((e) => e.id === agent.id);
    const result = await probeExternalAgent(
      created ?? { transport: 'acp', command: installed.value.command, args: installed.value.args },
      new ProcessSandbox(),
    );
    io.send(res, 200, {
      ok: true,
      id: agent.id,
      probe: {
        status: result.status,
        ...(result.detail !== undefined ? { detail: result.detail } : {}),
        ...(created?.loginHint !== undefined ? { loginHint: created.loginHint } : {}),
      },
    });
  } catch (e) {
    io.send(res, 200, { ok: true, id: agent.id, probe: { status: 'error', detail: e instanceof Error ? e.message : String(e) } });
  }
}
