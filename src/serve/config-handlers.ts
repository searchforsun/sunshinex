import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { MemoryStore } from '../harness/memory/store';
import { newId } from '../ids';
import { globalAgentsPath, readGlobalAgentsText, writeGlobalAgents } from '../harness/context/loader';
import { strArr, strRecord } from '../config';
import { msg } from '../i18n';
import { urlOf } from './daemon-wire';
import {
  effectiveKeyRow,
  EMPTY_PERMISSIONS,
  filePermissions,
  fileSlots,
  fileWarnings,
  mcpRow,
  memoryStats,
  parseAgentFrontmatterInput,
  parseTeamFrontmatterInput,
  probeMcpServer,
  validateMcpRawContent,
} from './config-helpers';
// Task 6 起 renderAgentMd（生成器）居 catalog/agents——serve 层不再直用（upsert 经 catalog
// upsertAgent 内部生成）；Task 15 起 agents 写面（upsert/remove/setEnabled）与 AGENT_ID_RE
// （id 安全面单点，自 config-helpers 上收消依赖倒置）同样收口 catalog——本文件 handlers 全部薄封装 catalog 调用
import {
  AGENT_ID_RE,
  agentsDir,
  removeAgent,
  setAgentEnabled,
  upsertAgent,
  type AgentUpsertSpec,
} from '../catalog/agents';
// agents-teams P1 Task 2：teams 读写面收口 catalog 单点（id 词法 isValidTeamId 严格 kebab harness
// 单点——catalog teamWriteTarget P0 起即 enforce kebab，serve 入口同口径防坏
// id 漏 409；team.md 装载解析 parseTeamFrontmatter 同单点）
import { isValidTeamId, parseTeamFrontmatter } from '../harness/teams';
import { listTeams, removeTeam, setTeamEnabled, teamsDir, upsertTeam, type TeamUpsertSpec } from '../catalog/teams';
// Task 15 mcp 写面：单条目操作（add/remove/enable/disable）+ 两级视图读面（approval 标注进响应）
import { listMcpServers, removeMcpServer, setMcpServerEnabled, upsertMcpServer } from '../catalog/mcp';
import { approveMcpServer, denyMcpServer } from '../catalog/approvals';
// Task 16 providers/permissions 写面：op 端点收口 catalog 单点（读面 GET /settings 同源 listProviders；
// 写面三端点随 D126 批F 迁 config-handlers.providers.ts,daemon/测试直配该叶）
import { listProviders } from '../catalog/providers';
import { listVoiceModels } from '../catalog/voice-models';
import { activeBatchVoiceModel, activeStreamVoiceModel } from '../config/voice-models';
// external-agents spec §7：GET /settings externalAgents 块读面（恒全局档——装载单点 loadExternalAgents
// 无 root 参数；presets=EXTERNAL_AGENT_PRESETS 预置表值数组）
import { EXTERNAL_AGENT_PRESETS, loadExternalAgents } from '../config/external-agents';
import { addPermission, removePermission } from '../catalog/permissions';
import { CatalogWriteError, writeJsonAtomic } from '../catalog/io';
// 提示词槽位面（动态提示词槽位 spec §7，Task 18）：清单=listPromptSlots catalog 单点
// （两级覆盖视图），槽位定义=registry PROMPT_SLOTS 单点（成员判定/builtin 正文同源）；frontmatter
// 组装单点=composePromptOverride（catalog/prompts，CLI set 同源零第二词法）；mode 解析走 frontmatter 词法叶
import { composePromptOverride, listPromptSlots } from '../catalog/prompts';
import { isRemoteRoot } from '../config/root-scheme';
import { effectiveProjectRoot, ensureRemoteMirror, mirrorDirFor, resolveConfigRoot, unlinkThrough, writeThrough } from './remote-config';
import { PROMPT_SLOTS, promptOverridePath } from '../harness/prompts/registry';
import type { PromptSlotId, PromptSlotMode } from '../harness/prompts/registry';
import { parseFrontmatterKV } from '../frontmatter';
import {
  hasJsonComments,
  loadGlobalSettings,
  loadProjectSettings,
  parseSettingsFile,
  settingsEnvForRoot,
  SEMANTIC_KEYS,
  applySettingsUpdates,
  getSelfFilledSlots,
} from '../config/settings';
import type { PermissionsConfig } from '../config/permissions';
import { loadMcpServers, parseMcpJsonFile } from '../config';
import { userConfigDir } from '../config/env';
import { loadEffectivePlugins } from '../config/plugins';
// channels Task 9（spec §2/§8.3）：全局档 channels 结构化键读面 loadChannels（全局豁免单点）+
// 写面 parseChannelsKey 校验单点（serve/channels/model）——形状裁决单点不在此复制
import { loadChannels } from '../config/channels';
import { parseChannelsKey } from '../config/channels-schema';
import type { ChannelConfig } from '../config/channels-schema';
import { builtinAgentRoles } from '../harness/subagent';
import { shellCandidates, isolationCapabilities } from '../harness/security/sandbox';
import { parseAgentFrontmatter } from '../harness/agent-defs';
import { loadAgentsView } from '../catalog/agents';

/** 配置面 HTTP 处理器（D31 分域拆分自 daemon.ts 类）：settings 结构化/raw、mcp 清单/探测/写、
 *  agents 清单/增删/正文、teams、memory/全局规范——daemon 类状态的全部触点收敛于 io 三面
 *  （send/readJson/reloadSettingsChain），处理器本身为纯函数形（req/res + io），路由表零改动。
 *  skills/sunx 模板端点域已迁 config-handlers.skills.ts（D126，daemon 路由直配该叶）。
 */

export interface ConfigHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  reloadSettingsChain(root: string | undefined): void;
  /** ACP registry 取数缝（P5 Task 12）：external-agents registry 列表/安装端点的上游 fetch——
   *  缺席=全局 fetch（真产线口径）；daemon 经 GuiDaemonOpts.registryFetch 注入（测试假 fetch） */
  registryFetch?: typeof fetch;
  /** 外置智能体 binary 安装落位根（installRegistryAgent deps.dataDir）override 缝：daemon 显式携带
   *  daemonStateRoot()（daemon 级状态根单点——SUNSHINEX_DATA_DIR 覆盖 / ~/.sunshinex；
   *  externalAgents 恒全局档随全局域）；缺席=handler 兜底同点函数（单一真源=daemonStateRoot 本身，
   *  零漂移）。resolver 形（非静态值）：惰性求值同 env 槽惯例——测试可运行期重定向 */
  externalAgentsDataDir?: () => string;
}

/** GET /settings?root=<abs>（G8c T2，Settings 页数据源）：无 root = 仅全局+env 面。keys 按
 *  SEMANTIC_KEYS 键序全量回执（effective 判定见 effectiveKeyRow 单点）；permissions 三面
 *  {merged, project, global}（两级文件分立拆解 + 拼接去重合并——与 loadPermissions 同口径的
 *  视图态）；providers = catalog listProviders 单点（Task 16 增量消费：choices 生效面 + entries
 *  源级分组显式值面（含 tier/apiKeyEnv，T9 语义标注见实现处注释）+ apiKeyPresent 布尔
 *  （条目 apiKey 判存，值随 entries 回显））。G8d T5 增 warnings：两级 settings.json 的 flatten 告警（未知
 *  键，项目先行拼全局）。daemon 不调装载链（CLI 入口先跑、daemon 继承其 env），本端点纯读
 *  process.env + 文件面，零副作用。isolation 块=按实际操作系统与真实探针给出隔离后端能力面
 *  （platform/configured/effective/available，GUI 据此只展示当前系统可用的下拉选项） */
export async function handleSettingsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : undefined;
  const selfFilled = new Set(getSelfFilledSlots());
  const projectSlots = root !== undefined ? fileSlots(loadProjectSettings(root)) : new Set<string>();
  const globalSlots = fileSlots(loadGlobalSettings());
  // 有效值按所选根解析（显式 env > 项目 settings > 全局 settings）：上下文与限额 / 记忆 等语义键
  // 按项目区分——root 对应项目文件的值直接进有效面（不再只看 daemon 锚链装载过的槽）
  const readEnv = settingsEnvForRoot(root ?? '');
  const keys = Object.entries(SEMANTIC_KEYS).map(([key, slot]) => effectiveKeyRow(key, slot, selfFilled, projectSlots, globalSlots, readEnv, root));
  const globalPerms = filePermissions(loadGlobalSettings());
  const projectPerms = root !== undefined ? filePermissions(loadProjectSettings(root)) : EMPTY_PERMISSIONS;
  const merged: PermissionsConfig = {
    deny: [...new Set([...globalPerms.deny, ...projectPerms.deny])],
    allow: [...new Set([...globalPerms.allow, ...projectPerms.allow])],
    additionalDirs: [...new Set([...globalPerms.additionalDirs, ...projectPerms.additionalDirs])],
    additionalHosts: [...new Set([...globalPerms.additionalHosts, ...projectPerms.additionalHosts])],
  };
  // Task 16 起 providers 面增量消费 catalog listProviders 单点（含 tier/apiKeyEnv/apiKeyPresent/
  // choices 序——与写面/装配同源不漂移；root 缺省仅全局面 = listProviders(null)，globalProvidersOnly
  // 先例口径——缺项目上下文不伪造 cwd 相对读取）。既有契约字段（choices/apiKeyPresent/warnings）零变；
  // 新增 entries = ProviderEntry 源级分组（文件结构镜像 + 密钥面）。T9 评审移交（语义标注，消费方必读）：
  // entries.models = 文件显式值（非继承源级缺省——源级 contextWindow 不流入未显式声明的模型条目），
  // 生效值一律看 choices 面（条目级 > 源级缺省）；GUI 编辑回显走 entries、生效呈现走 choices。
  // Task 27.5 富化（控制器 T26 评审裁定——全键遮蔽陷阱的观察面）：entries 每行增 origin 来源归因
  // （'project' | 'global'，loadProvidersFull 两级裁决整批盖章——项目 providers 键在场=整键遮蔽，
  // 该面全部条目 origin='project'，全局源不可能混列；catalog ProviderEntry 经 ParsedProviderEntry
  // 透传，本 handler 零改动）
  const view = listProviders(root ?? null);
  const apiKeyPresent: Record<string, boolean> = {};
  for (const entry of view.providers) {
    // 密钥在场：条目 apiKey 单判据——无 env 槽回退（无兼容回退裁定）
    apiKeyPresent[entry.name] = (entry.apiKey ?? '') !== '';
  }
  // G8d T5 warnings：两级 settings.json 的 flatten 告警（未知键）项目先行拼全局——GET /settings
  // 透出（RawPane 顶部告警列表消费）；降级语义沿 fileSlots（缺文件/畸形按空）
  const warnings = [...(root !== undefined ? fileWarnings(loadProjectSettings(root)) : []), ...fileWarnings(loadGlobalSettings())];
  // voiceModels 回显（语音输入设置页数据源，providers 同 posture）：entries=解析归一条目（apiKey
  // 随条目回显 + apiKeyPresent 布尔供状态点）、activeBatch/activeStream=首启用生效条目名（零默认
  // 语义的观察面——null=该引擎无可用端点）。warnings=装载告警单（形状裁决逐条跳过的告知面）
  const voiceView = listVoiceModels(root ?? null);
  // externalAgents 回显（外置智能体设置页数据源，spec §7）：恒全局档（channels 同裁定——项目档声明
  // 本机命令=供应链攻击面，root 参数不存在）。entries=解析归一条目（env 值保持盘上原样回显——
  // ~/$ENV: 展开在 spawn 消费面，GUI 编辑回写不实化密钥/间接引用）、presets=二十家预置缺省值数组
  // （带 id 预置键——设置页预置卡片按 id 一预置一卡片；registryId 供初始化面）、warnings=装载告警单
  // （形状裁决逐条跳过与 $ENV: 缺引用的告知面）
  const externalAgents = loadExternalAgents();
  // isolation 能力面（实际 OS + 真实探针）：GUI 只渲染 available 中的选项；configured=当前声明值，
  // effective=实际生效后端（显式后端不可用时诚实回落 host）——与 execWrap 消费的 resolveIsolation 同口径
  const isolation = await isolationCapabilities(readEnv);
  io.send(res, 200, {
    keys,
    permissions: { merged, project: projectPerms, global: globalPerms },
    providers: { choices: view.choices, entries: view.providers, apiKeyPresent, warnings: view.warnings },
    voiceModels: {
      entries: voiceView.entries,
      activeBatch: activeBatchVoiceModel(voiceView.entries)?.name ?? null,
      activeStream: activeStreamVoiceModel(voiceView.entries)?.name ?? null,
      warnings: voiceView.warnings,
    },
    externalAgents: {
      entries: externalAgents.entries,
      presets: Object.entries(EXTERNAL_AGENT_PRESETS).map(([id, preset]) => ({ id, ...preset })),
      warnings: externalAgents.warnings,
    },
    isolation,
    warnings,
  });
}

/** GET /settings/shell-candidates：本机可用的 shell 可执行文件候选（设置页 Shell 候选菜单） */
export function handleSettingsShellCandidates(io: ConfigHandlerIo, res: http.ServerResponse): void {
  io.send(res, 200, { paths: shellCandidates() });
}

/** PUT /settings {scope?, root?, updates}（G8c T2）：scope 缺省 'project'（root 必填，缺 400）；
 *  scope='global' 写用户级文件（root 定位面被忽略——与 raw 端点同裁定），GUI 设置页「逐项写回
 *  来源文件」的数据面。updates 为 Record<语义键, string|number|null>（非对象 400；未知键 400；
 *  值类型坏 400）。结构化写：读原文件（缺=空对象 {version:1}）→ 含注释 409
 *  引流 raw 编辑面 → 改键（null=delete）→ 保 version/env/permissions/providers/未知键（操作原
 *  对象自然保）→ 2 空格缩进 JSON 原子写（同目录 tmp+rename，目录缺则 mkdir）→ reloadSettingsChain
 *  重载 → 200 {ok:true}。畸形 JSON / 根非对象 / version 非 1：409（文件现状挡住结构化改写，与注释同面） */
export async function handleSettingsPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { scope?: unknown; root?: unknown; updates?: unknown } | null;
  const scope = body?.scope === 'global' ? 'global' : 'project';
  const rootRaw = body?.root;
  if (scope === 'project' && (typeof rootRaw !== 'string' || rootRaw.length === 0)) {
    io.send(res, 400, { error: 'root required — project-scoped PUT needs a root; pass scope:"global" for the user-level file' });
    return;
  }
  const updates = body?.updates;
  if (typeof updates !== 'object' || updates === null || Array.isArray(updates)) {
    io.send(res, 400, { error: 'updates must be an object of key → string | number | null' });
    return;
  }
  // 先全量校验后落盘：任一键坏即 400，零部分写（对比值面 400 与文件面 409 都不动盘）。
  // 已知键判定用 Object.hasOwn 而非值比对：SEMANTIC_KEYS 是普通对象，toString/__proto__ 等
  // 原型键经 `SEMANTIC_KEYS[key] === undefined` 会解析到 Object.prototype 成员（非 undefined）
  // 穿透守卫被写上盘——hasOwn 只认真自键
  for (const [key, value] of Object.entries(updates as Record<string, unknown>)) {
    if (!Object.hasOwn(SEMANTIC_KEYS, key)) {
      io.send(res, 400, { error: `unknown settings key "${key}"` });
      return;
    }
    if (value !== null && typeof value !== 'string' && typeof value !== 'number') {
      io.send(res, 400, { error: `value for "${key}" must be string | number | null` });
      return;
    }
  }
  // 远程配置面（spec R1）：ssh project scope 冷镜像预拉——空/残镜像直写会以近空 settings 写穿远端。
  // fail-closed：远端不可达=写面拒绝（502 上屏,不静默继续——写空镜像=下一次 pull 覆写远端的方向性事故）
  if (scope === 'project' && typeof rootRaw === 'string' && isRemoteRoot(rootRaw)) {
    try {
      await ensureRemoteMirror(rootRaw);
    } catch (e) {
      io.send(res, 502, { error: `remote mirror pull failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
  }
  const root = typeof rootRaw === 'string' && rootRaw.length > 0 ? effectiveProjectRoot(rootRaw) : undefined;
  const target = scope === 'global' ? loadGlobalSettings() : loadProjectSettings(root!);
  let raw: string | null = null;
  try {
    raw = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  } catch {
    io.send(res, 409, { error: `settings file not readable: ${target}` });
    return;
  }
  // 结构化改写管线单点（config/settings applySettingsUpdates，D60 批B1：注释手术/解析守卫/version
  // 守卫/键手术与 CLI settings set 共用；失败呈现保 HTTP 409 文案，零盘上副作用）
  const applied = applySettingsUpdates(raw, updates as Record<string, string | number | null>);
  if (!applied.ok) {
    if (applied.reason === 'comments-unsupported') {
      io.send(res, 409, { error: 'file contains comments in an unsupported layout', hint: 'use raw editor' });
    } else if (applied.reason === 'invalid-json') {
      io.send(res, 409, { error: `settings file is not valid JSON: ${applied.detail}` });
    } else if (applied.reason === 'root-not-object') {
      io.send(res, 409, { error: 'settings root must be a JSON object' });
    } else {
      io.send(res, 409, { error: `unsupported settings version: ${applied.detail}` });
    }
    return;
  }
  writeJsonAtomic(target, applied.text); // 原子写单点（catalog/io，D60）
  try {
    await writeThroughIfRemote(typeof rootRaw === 'string' ? rootRaw : '', target, raw);
  } catch (e) {
    io.send(res, 502, { error: `remote write-through failed: ${e instanceof Error ? e.message : String(e)}` });
    return;
  }
  io.reloadSettingsChain(root);
  io.send(res, 200, { ok: true });
}


/** raw 端点目标文件定位（G8c T3）：scope×file 四象限——file=settings 走 loadProjectSettings/
 *  loadGlobalSettings 既有单点；file=mcp 走两级装载同款路径（项目 `<root>/.sunshinex/mcp.json`、
 *  全局 `<userConfigDir>/mcp.json`——与 loadMcpServers 同源）。scope=global 恒忽略 root（定位面；
 *  root 在 PUT 里另有 reload 锚用途）。调用方保证 scope=project 时 root 非空 */
function rawSettingsFile(scope: 'project' | 'global', file: 'settings' | 'mcp', root: string): string {
  if (scope === 'global') return file === 'settings' ? loadGlobalSettings() : path.join(userConfigDir(), 'mcp.json');
  return file === 'settings' ? loadProjectSettings(root) : path.join(root, '.sunshinex', 'mcp.json');
}

/** GET /settings/raw?scope=project|global&root=<abs>&file=settings|mcp（G8c T3，raw 编辑面数据源）：
 *  原文（含注释/缩进/尾随换行）逐字复读——JSONC 保真是 raw 面的存在理由（结构化改写会丢注释）。
 *  缺文件 → {content:null}（编辑器空态判据）；scope=project 必带 root（缺 400——无 root 无从定位
 *  项目文件），scope=global 忽略 root（定位恒 userConfigDir）。未知 scope/file 400。 */
export function handleSettingsRawGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const scope = url.searchParams.get('scope');
  const file = url.searchParams.get('file');
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  if (file !== 'settings' && file !== 'mcp') {
    io.send(res, 400, { error: 'file must be "settings" or "mcp"' });
    return;
  }
  const rootParam = url.searchParams.get('root');
  if (scope === 'project' && (rootParam === null || rootParam.length === 0)) {
    io.send(res, 400, { error: 'root query param required for scope=project' });
    return;
  }
  const target = rawSettingsFile(scope, file, rootParam ?? '');
  let content: string | null = null;
  if (fs.existsSync(target)) content = fs.readFileSync(target, 'utf8');
  io.send(res, 200, { content });
}

/** PUT /settings/raw {scope, root?, file, content}（G8c T3）：服务端验证拒存 + 原子写。
 *  - 验证口径=装载口径：file=settings 经 parseSettingsFile 验（在 tmp 上跑真解析器——验证的就是
 *    将要落盘的字节；畸形 JSONC/根非对象/version 非 1 → 400 带 parseSettingsFile 原文 message，
 *    stripJsonComments 保行数故行号指向用户文件真实位置）；file=mcp 经 validateMcpRawContent
 *    （严格 JSON+根对象+mcpServers 形态——装载面 parseMcpJsonFile 同口径）。
 *  - 原子写：同目录 tmp + rename（T2 结构化写同款）——非法内容永不到达目标路径（拒存），
 *    验证失败清 tmp。
 *  - scope=project 必带 root（缺 400）；scope=global 忽略 root 定位、但 root 在 body 时作为
 *    reload 锚（file=settings 成功后 reloadSettingsChain(root)——global 链随跑；root 缺省由 daemon
 *    锚其装载根重装两层（项目+全局），「全局更改后台重载全局和项目配置」——
 *    旧「无 root 只写盘不 reload」随锚根语义退役）。
 *  - file=mcp 恒不触发 reload（mcp 不在 settings 链）。IO 失败（写/换名）不经本地捕获——沿
 *    dispatch 500 收口（T2 同惯例）。 */
export async function handleSettingsRawPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { scope?: unknown; root?: unknown; file?: unknown; content?: unknown } | null;
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const file = body?.file;
  if (file !== 'settings' && file !== 'mcp') {
    io.send(res, 400, { error: 'file must be "settings" or "mcp"' });
    return;
  }
  const content = body?.content;
  if (typeof content !== 'string') {
    io.send(res, 400, { error: 'content must be a string' });
    return;
  }
  const rootRaw = body?.root;
  let root: string | undefined;
  if (scope === 'project') {
    if (typeof rootRaw !== 'string' || rootRaw.length === 0) {
      io.send(res, 400, { error: 'root required for scope=project' });
      return;
    }
    root = effectiveProjectRoot(rootRaw);
  } else if (typeof rootRaw === 'string' && rootRaw.length > 0) {
    root = effectiveProjectRoot(rootRaw); // global：定位面忽略 root（rawSettingsFile），此处仅留作 reload 锚
  }
  const target = rawSettingsFile(scope, file, root ?? '');
  // 原子写+验证拒存：先落同目录 tmp → 验证 tmp（字节面=目标面）→ rename 原子替换；目录缺则递归建
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmpFile = `${target}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpFile, content, 'utf8');
  try {
    if (file === 'settings') parseSettingsFile(tmpFile); // 真解析器单点：throw → 400 原文 message
    else validateMcpRawContent(content, target);
  } catch (err) {
    try {
      fs.unlinkSync(tmpFile); // 拒存清 tmp：目标文件零触碰，不留残片
    } catch {
      // tmp 已不在场（写即败等）——无需清
    }
    io.send(res, 400, { error: err instanceof Error ? err.message : String(err) });
    return;
  }
  try {
    fs.renameSync(tmpFile, target);
  } catch (err) {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // 同上
    }
    throw err; // IO 面 → dispatch 500 收口
  }
  if (file === 'settings') io.reloadSettingsChain(root); // root 缺省（scope=global）由 daemon 锚装载根重装两层（项目+全局）
  io.send(res, 200, { ok: true });
}

/** GET /settings/mcp?root=（G8c T4，Settings 页 MCP 清单数据源；Task 15 改消费 catalog
 *  listMcpServers 单点——遮蔽/批准阀标注同源不漂移）：行 = mcpRow 打码视图 + approval 字段
 *  （project 接批准阀 approved/pending/denied——GUI 审批流消费；global 恒 'none' 用户手配不过阀）。
 *  应答序保持既有契约「项目先全局后」（catalog 层序全局先——视图序在此翻转，loadAgentsView 同款
 *  裁定），各作用域内 name 字典序。无 root = 仅全局清单（catalog 项目分支 root:null 会回退扫
 *  cwd——弃置项目扫描结果，与既有「无 root 仅全局面」裁定一致；空串 root 不可靠的活体陷阱见
 *  handleAgentsGet 同款注释）。env/headers 折键名列表（值不回传），transport 缺省归一 stdio */
export function handleMcpGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : undefined;
  const entries = listMcpServers(root ?? null).entries;
  const ordered =
    root === undefined
      ? entries.filter((e) => e.scope === 'global')
      : [...entries.filter((e) => e.scope === 'project'), ...entries.filter((e) => e.scope === 'global')];
  io.send(res, 200, {
    servers: ordered.map((e) => ({ ...mcpRow(e.server, e.scope, e.shadowed), approval: e.approval })),
  });
}

/** POST /settings/mcp/probe {root?, name}（G8c T4）：合并清单定位该名（root 缺省 = 仅全局清单——
 *  与 GET 同源裁定）→ probeMcpServer 单台真探测（临时装配+握手身份校验+tools/list）。失败面
 *  （未知名/连接/身份不符/超时）同为 200 {ok:false, error}——探测是诊断面，失败即结果不是错误
 *  码；name 缺失是请求形态坏 → 400 */
export async function handleMcpProbe(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { root?: unknown; name?: unknown } | null;
  const name = body?.name;
  if (typeof name !== 'string' || name.length === 0) {
    io.send(res, 400, { error: 'name required — probe target server name' });
    return;
  }
  const rootRaw = body?.root;
  const root = typeof rootRaw === 'string' && rootRaw.length > 0 ? effectiveProjectRoot(rootRaw) : undefined;
  const manifest = root !== undefined ? loadMcpServers(root) : parseMcpJsonFile(path.join(userConfigDir(), 'mcp.json'));
  const cfg = manifest.find((s) => s.name === name);
  if (cfg === undefined) {
    io.send(res, 200, { ok: false, error: `mcp server not found in merged manifest: ${name}` });
    return;
  }
  io.send(res, 200, await probeMcpServer(cfg));
}

/** PUT /settings/mcp {root, servers}（G8c T4）：项目级 mcp.json 整块结构化写（键 mcpServers = 输入
 *  原样——含 env 全值，文件本就承载 env，GET 面才打码；旧清单整块替换不合并）。root 必填（缺 400，
 *  全局走 raw 编辑）；逐条形状校验（name 非空串 / transport 枚举 / stdio 需 command / http·sse 需
 *  url / args 字符串数组 / env 字符串记录）首错 400、全量校验后落盘零部分写；既有文件含注释/畸形
 *  JSON → 409 引流 raw（与 T2 /settings PUT 同款守卫——结构化改写不越权处置注释/畸形）；原子写
 *  （同目录 tmp+rename）；成功不触发 settings reload——mcp 不在 settings 链，装配期读取（新会话
 *  生效）。键面用 null 原型记录承载：'__proto__' 一类名经普通对象赋值会改写原型而非落自键
 *  （JSON.parse 回读是自键——T2 Object.hasOwn 教训的写面镜像） */
/** mcp server 行可选键形状守卫表(表驱动;键序=原逐字段判定序,
 *  400 文案逐字保持)。headers（http/sse 请求头，string→string）/ enabled（布尔整机开关）/
 *  disabledTools（停用工具短名数组）等装载面消费键,坏形在写面拦——写面虽原样透传未知字段 */
const MCP_ROW_FIELD_CHECKS: ReadonlyArray<{ readonly key: string; readonly ok: (v: unknown) => boolean; readonly expect: string }> = [
  { key: 'args', ok: (v) => strArr(v) !== undefined, expect: 'must be an array of strings' },
  { key: 'env', ok: (v) => strRecord(v) !== undefined, expect: 'must be an object of string → string' },
  { key: 'headers', ok: (v) => strRecord(v) !== undefined, expect: 'must be an object of string → string' },
  { key: 'enabled', ok: (v) => typeof v === 'boolean', expect: 'must be a boolean' },
  { key: 'disabledTools', ok: (v) => strArr(v) !== undefined, expect: 'must be an array of strings' },
];

export async function handleMcpPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { root?: unknown; servers?: unknown } | null;
  const rootRaw = body?.root;
  if (typeof rootRaw !== 'string' || rootRaw.length === 0) {
    io.send(res, 400, { error: 'root required — PUT is project-scoped; edit the global file via raw editor' });
    return;
  }
  const rows = body?.servers;
  if (!Array.isArray(rows)) {
    io.send(res, 400, { error: 'servers must be an array of { name, transport?, command?, args?, url?, env? }' });
    return;
  }
  const record: Record<string, unknown> = Object.create(null); // null 原型：'__proto__' 名落自键（见上）
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      io.send(res, 400, { error: `servers[${i}] must be an object` });
      return;
    }
    const r = row as Record<string, unknown>;
    if (typeof r.name !== 'string' || r.name.length === 0) {
      io.send(res, 400, { error: `servers[${i}].name must be a non-empty string` });
      return;
    }
    const transport = r.transport ?? 'stdio';
    if (transport !== 'stdio' && transport !== 'http' && transport !== 'sse') {
      io.send(res, 400, { error: `servers[${i}].transport must be "stdio" | "http" | "sse"` });
      return;
    }
    if (transport === 'stdio') {
      if (typeof r.command !== 'string' || r.command.length === 0) {
        io.send(res, 400, { error: `servers[${i}]: stdio transport requires a command` });
        return;
      }
    } else if (typeof r.url !== 'string' || r.url.length === 0) {
      io.send(res, 400, { error: `servers[${i}]: ${transport} transport requires a url` });
      return;
    }
    // 可选键形状守卫(表驱动:原逐字段 if-return 线性堆叠,每新增
    // McpServerConfig 字段本函数再涨一段——headers/enabled/disabledTools 三段即 +17 行;新增字段
    // = 表中加一行)。可选键 undefined 跳过;形状谓词单点 config.strArr/strRecord(G-4 上收)
    for (const { key, ok, expect } of MCP_ROW_FIELD_CHECKS) {
      const v = r[key];
      if (v !== undefined && !ok(v)) {
        io.send(res, 400, { error: `servers[${i}].${key} ${expect}` });
        return;
      }
    }
    record[r.name] = row; // 输入原样（含 env/headers 全值与未知字段——写面不擅自裁剪）
  }
  // 远程配置面（spec R1）：ssh root 冷镜像预拉——空/残镜像直写会以近空 mcp.json 写穿远端。
  // fail-closed 同 settings PUT（502 上屏,不静默继续）
  if (isRemoteRoot(rootRaw)) {
    try {
      await ensureRemoteMirror(rootRaw);
    } catch (e) {
      io.send(res, 502, { error: `remote mirror pull failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
  }
  const root = effectiveProjectRoot(rootRaw);
  const target = path.join(root, '.sunshinex', 'mcp.json');
  // 409 守卫：既有文件注释/畸形（T2 同款；mcp 装载面严格 JSON，注释文件会被静默读空——结构化写
  // 不得静默越权改写这类文件）
  let raw: string | null = null;
  try {
    raw = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  } catch {
    io.send(res, 409, { error: `mcp file not readable: ${target}` });
    return;
  }
  if (raw !== null && hasJsonComments(raw)) {
    io.send(res, 409, { error: 'file contains comments', hint: 'use raw editor' });
    return;
  }
  let obj: Record<string, unknown>;
  if (raw === null) {
    obj = Object.create(null);
  } else {
    let parsedRoot: unknown;
    try {
      parsedRoot = JSON.parse(raw); // 严格 JSON：BOM/注释不容忍（与 parseMcpJsonFile 装载口径一致）
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      io.send(res, 409, { error: `mcp file is not valid JSON: ${reason}` });
      return;
    }
    if (typeof parsedRoot !== 'object' || parsedRoot === null || Array.isArray(parsedRoot)) {
      io.send(res, 409, { error: 'mcp file root must be a JSON object' });
      return;
    }
    obj = parsedRoot as Record<string, unknown>;
  }
  obj['mcpServers'] = record; // 整块替换（mcpServers 键以外顶层键原样保留，与 T2 settings PUT 同语义）
  writeJsonAtomic(target, JSON.stringify(obj, null, 2) + '\n'); // 原子写单点（catalog/io，D60）
  try {
    await writeThroughIfRemote(typeof rootRaw === 'string' ? rootRaw : '', target, raw);
  } catch (e) {
    io.send(res, 502, { error: `remote write-through failed: ${e instanceof Error ? e.message : String(e)}` });
    return;
  }
  io.send(res, 200, { ok: true }); // 不触发 settings reload——mcp 装配期语义
}

/** CatalogWriteError→HTTP 映射单点（T15 于 handleMcpOp 首立，Task 16 抽出共用；
 *  hint 分流二裁）：两码恒 409（400 恒留纯请求形状错误），hint 按 code 分流——
 *  COMMENTS → {error, hint:'use raw editor'}（手写注释只有 raw 编辑面能解，引流）；INVALID → {error}
 *  无 hint（条目缺失/形状不收/畸形 JSON 等写面拒写：raw 编辑器修不了缺失条目，error 原文已指名目标
 *  与原因，挂「去 raw 编辑」是误导引流）。返回是否已回执：false = 非 catalog 面（IO 竞态等），
 *  调用方沿 dispatch 500 收口（T2/T4 同惯例）。op 族端点（mcp/providers/permissions/agents）共用本映射 */
/** CatalogWriteError→HTTP 码映射单点（COMMENTS 引流 raw、INVALID 无 hint——裁定注见上）。
 *  导出 = 拆分件 config-handlers.providers 消费（D126 批F;本域 mcp/agents/teams 写面同用） */
export function sendCatalogWriteError(io: ConfigHandlerIo, res: http.ServerResponse, err: unknown): boolean {
  if (!(err instanceof CatalogWriteError)) return false;
  if (err.code === 'COMMENTS') io.send(res, 409, { error: err.message, hint: 'use raw editor' });
  else io.send(res, 409, { error: err.message });
  return true;
}

/** PUT /settings/mcp/op {op:'add'|'remove'|'enable'|'disable'|'approve'|'deny', scope, root?, name, server?}
 *  （Task 15，MCP 单条目操作端点——补「global 只能 raw、编辑只能整块替换」的操作缺口）：
 *  handler 是 catalog 写面的薄封装 + CatalogWriteError→HTTP 码映射，文件读写/守卫/原子写/写通知
 *  全在 catalog/mcp 写面单点（config-changed WS 帧由写内 notify 直发——本 handler 不自行广播防双发）。
 *  - add：server 原样透传 catalog upsertMcpServer（形状校验沿 parseMcpJsonFile 接受口径：
 *    command 或 url 至少其一，COMMAND/URL 缺 → INVALID）；
 *  - remove/enable/disable：目标条目缺失/形状非法 → catalog INVALID（严格语义，非幂等）；
 *  - approve/deny：仅 project 有效（global → 400——全局条目用户手配不过批准阀），走
 *    approvals.approveMcpServer/denyMcpServer 既有写面（互斥维护 + notify 回填）。
 *  CatalogWriteError 映射（控制器裁定；hint 分流二裁）：两码统一 → 409——
 *  brief 契约行钉死 COMMENTS/INVALID → 409；同资源族三个既有
 *  结构化写面（settings 结构化/raw、mcp 整块 PUT、plugins PUT）对「目标文件现状不可结构化写」一律
 *  409 同判；本端点是首个 CatalogWriteError→HTTP 映射，无「既有分野」可沿。语义定案：**400=纯请求
 *  形状错误**（坏 op/scope、缺 name、project 缺 root、global approve/deny——全部在入 catalog 前拦），
 *  **409=内容/写面错误**（注释文件/畸形 JSON/条目缺失/server 形状不收——error 原文指名文件与原因；
 *  hint 按 code 分流见 sendCatalogWriteError 注——COMMENTS 引流 raw、INVALID 无 hint）。
 *  成功 200 {ok:true}；不触发 settings reload（mcp/approvals 均装配期语义——mcp 新会话生效、批准阀
 *  下次装载读取） */
export async function handleMcpOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { op?: unknown; scope?: unknown; root?: unknown; name?: unknown; server?: unknown } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'remove' && op !== 'enable' && op !== 'disable' && op !== 'approve' && op !== 'deny') {
    io.send(res, 400, { error: 'op must be "add" | "remove" | "enable" | "disable" | "approve" | "deny"' });
    return;
  }
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const name = body?.name;
  if (typeof name !== 'string' || name.length === 0) {
    io.send(res, 400, { error: 'name required — target mcp server name' });
    return;
  }
  if ((op === 'approve' || op === 'deny') && scope !== 'project') {
    io.send(res, 400, { error: 'approve/deny only applies to project-scope servers (global entries are user-managed and skip the approval gate)' });
    return;
  }
  const rootRaw = body?.root;
  if (scope === 'project' && (typeof rootRaw !== 'string' || rootRaw.length === 0)) {
    io.send(res, 400, { error: 'root required for scope=project' });
    return;
  }
  // global 恒忽略 root（定位面——与其余配置写面同裁定）；project 必有（上方守卫）
  const root = scope === 'project' ? effectiveProjectRoot(rootRaw as string) : null;
  try {
    switch (op) {
      case 'add':
        upsertMcpServer(root, scope, name, body?.server); // server 校验在 catalog（INVALID→409 无 hint），原样透传
        break;
      case 'remove':
        removeMcpServer(root, scope, name);
        break;
      case 'enable':
      case 'disable':
        setMcpServerEnabled(root, scope, name, op === 'enable');
        break;
      case 'approve':
        approveMcpServer(root!, name);
        break;
      case 'deny':
        denyMcpServer(root!, name);
        break;
    }
  } catch (err) {
    // CatalogWriteError（COMMENTS/INVALID 两码）统一 409——控制器裁定（理由与语义
    // 定案见上注，映射单点 sendCatalogWriteError，hint 按 code 分流）：400 恒留请求形状面，写面
    // 拒写（含条目缺失/server 形状不收/文件畸形）不落 400
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.send(res, 200, { ok: true });
}


/** PUT /settings/permissions/op {op:'add'|'remove', scope, root?, list, value}（Task 16，permissions
 *  单条目操作端点）：handler 是 catalog/permissions 写面（addPermission/removePermission）的薄封装 +
 *  sendCatalogWriteError 映射——settings permissions 键（deny/allow/additionalDirs/additionalHosts 四数组）对应 scope
 *  文件对应数组的手术写（add 去重幂等、remove 缺失 INVALID），纪律与写通知全在 catalog 单点。
 *  错误语义沿 T15 裁定：400=纯请求形状错误（坏 op/scope/list、value 非字符串、project 缺 root——全部
 *  在入 catalog 前拦），409=内容/写面错误（value 空串/空白 → INVALID、注释/畸形文件 → COMMENTS/
 *  INVALID；hint 按 code 分流见 sendCatalogWriteError 注）。成功 200 {ok:true}，不触发 settings reload——permissions
 *  键不入 env/settings 链（harness 装配期经 loadPermissions 读文件，新会话生效——mcp/approvals 装配期
 *  语义先例）；GUI 刷新由写内 notify 的 config-changed 帧承担 */

export async function handlePermissionsOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { op?: unknown; scope?: unknown; root?: unknown; list?: unknown; value?: unknown } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'remove') {
    io.send(res, 400, { error: 'op must be "add" | "remove"' });
    return;
  }
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const list = body?.list;
  if (list !== 'deny' && list !== 'allow' && list !== 'additionalDirs' && list !== 'additionalHosts') {
    io.send(res, 400, { error: 'list must be "deny" | "allow" | "additionalDirs" | "additionalHosts"' });
    return;
  }
  // value 非字符串 = 请求形状（400）；空串/空白 = 内容（catalog INVALID → 409）——形状/内容分野与
  // providers op 的 apiKey 同判
  if (typeof body?.value !== 'string') {
    io.send(res, 400, { error: 'value required — the permission rule string' });
    return;
  }
  const rootRaw = body?.root;
  if (scope === 'project' && (typeof rootRaw !== 'string' || rootRaw.length === 0)) {
    io.send(res, 400, { error: 'root required for scope=project' });
    return;
  }
  const root = scope === 'project' ? effectiveProjectRoot(rootRaw as string) : null; // global 恒忽略 root（定位面）
  try {
    if (op === 'add') addPermission(root, scope, list, body.value);
    else removePermission(root, scope, list, body.value);
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.send(res, 200, { ok: true });
}

/** GET /settings/plugins?root=（插件面，Settings 页插件清单数据源）：loadEffectivePlugins
 *  两级装载语义的可视化拆解——manifest 必填五元（id/name/version/description）+ 落位与启用态裁决
 *  （source/enabled/platformSupported，装载层只标记不丢弃：platformSupported=false 照常列示供设置页
 *  置灰）+ 装配面摘要（servers=mcpServers 名数组、skillsCount=skills 目录数）+ 设置语义键面
 *  （configSchema 展示说明、config=settings plugins[id].config 原值）与逐插件 warnings。无 root =
 *  仅全局装载（loadEffectivePlugins(undefined) 项目级 settings 缺席——与 /settings·/settings/mcp
 *  「无 root 仅全局面」同裁定）；顶层 warnings = 装载聚合警告单（遮蔽/坏记录/manifest 告警原值） */
export function handlePluginsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : undefined;
  // settings 畸形 JSON/version≠1 时 parseSettingsFile fail-fast 抛错：清单面是尽力而为视图，
  // 不让异常穿透成 500（与 PUT 面「结构化写不越权处置畸形文件」的 409 对称裁量）——回空清单 +
  // 顶层告警点名装载失败（原因随告警透出，设置页 pane 尾可见），零盘上副作用
  let loaded: ReturnType<typeof loadEffectivePlugins>;
  try {
    loaded = loadEffectivePlugins(root);
  } catch (e) {
    io.send(res, 200, { plugins: [], warnings: [msg('settings.load.failed', { reason: e instanceof Error ? e.message : String(e) })] });
    return;
  }
  io.send(res, 200, {
    plugins: loaded.plugins.map((p) => ({
      id: p.manifest.id,
      name: p.manifest.name,
      version: p.manifest.version,
      description: p.manifest.description,
      source: p.source,
      enabled: p.enabled,
      platformSupported: p.platformSupported,
      servers: Object.keys(p.manifest.mcpServers ?? {}),
      skillsCount: (p.manifest.skills ?? []).length,
      configSchema: p.manifest.configSchema,
      exposedTools: p.manifest.exposedTools,
      configDefaults: Object.values(p.manifest.mcpServers ?? {})[0]?.configDefaults,
      config: p.config,
      warnings: p.warnings,
    })),
    warnings: loaded.warnings,
  });
}

/** PUT /settings/plugins {root?, id, enabled?, config?}（插件面，设置页插件开关/配置表单）：
 *  settings 语义键 plugins.<id> = {enabled?, config?} 的结构化写——目标文件 root 在场 = 项目级
 *  `<root>/.sunshinex/settings.json`、缺省 = 全局 settings（与 GET 装载裁定镜像；写哪级读哪级，
 *  两级合并语义不变）。守卫面：id 必填非空串（缺/空 400）；enabled 在场须布尔、config 在场须浅对象
 *  （坏形 400——首错即返零部分写）；既有文件含注释/畸形 JSON → 409 引流 raw（T4 handleMcpPut 同款
 *  守卫——结构化改写不越权处置注释/畸形，注释会被装载面剥除、结构化写静默覆盖等于丢用户手注）；
 *  version 非 1 → 409（装载口径 parseSettingsFile 拒载 version≠1，写进去了也不生效）；id 经
 *  loadEffectivePlugins 定位（与 GET/装配同源）在文件守卫之后——定位面会真读两级 settings
 *  （畸形即 fail-fast 抛错），先 409 处置目标文件现状再定位；未知 id 404（无装载态的 id 无从写
 *  语义键），定位器因**他级** settings 畸形抛错（target 已过守卫，抛点必在另一级）→ 放行写入：
 *  结构化写不因无关级文件现状 500（T2 ⑲「reload 逐级容错」同精神），且未定位到的 id 记录落盘
 *  无害（装载面按 id 查表，陌生记录自然闲置）。
 *  写面：记录内合并保留（既有记录深拷贝起步、入场字段覆盖——「保存配置后插件自动关闭」
 *  根修；跨层级的整面语义在装载侧合并）；既有 plugins 键形状坏（非对象）→ 整键重置
 *  （装载面本就告警忽略坏形状，写面不保留垃圾）；id 来自装载面定位，ID_RE（^[a-z0-9]+(-[a-z0-9]+)*$）
 *  已滤 '__proto__' 一类原型键，普通对象赋值安全。原子写（同目录 tmp+rename，T2/T4 同款）；
 *  成功 root 在场时 reloadSettingsChain(root)（plugins 键随 settings 链生效；无 root 无项目锚不
 *  reload——与 raw 全局面裁定同）。IO 失败（写/换名）不经本地捕获——沿 dispatch 500 收口 */
/** 结构化 settings 写面 409 守卫管线单点（D108 收敛，原 handlePluginsPut/handleChannelsPut/
 *  channels secret 写面三处逐字内联——secret 端点已随单一写面裁定退役，存两处消费）：读档（缺档放行）→
 *  注释档 409 引流 raw → BOM 剥除解析（畸形 409）→ 根非对象 409 → version≠1 409；通过=返回既有根对象
 *  （新档补 version:1）。fail 分支由消费方 send——status/error/hint 即原三处逐字面，daemon.test 各 409
 *  钉零漂移；业务面（定位 404/键手术/原子写）留在各 handler。 */
export type StrictSettingsRoot =
  | { ok: true; root: Record<string, unknown> }
  | { ok: false; status: 409; error: string; hint?: string };

export function readStrictSettingsRootForWrite(target: string): StrictSettingsRoot {
  let raw: string | null = null;
  try {
    raw = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  } catch {
    return { ok: false, status: 409, error: `settings file not readable: ${target}` };
  }
  if (raw !== null && hasJsonComments(raw)) {
    return { ok: false, status: 409, error: 'file contains comments', hint: 'use raw editor' };
  }
  if (raw === null) return { ok: true, root: { version: 1 } }; // 新档补 version:1（settings schema 口径）
  let parsedRoot: unknown;
  try {
    parsedRoot = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); // BOM 容忍（与 parseSettingsFile 装载口径一致）
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 409, error: `settings file is not valid JSON: ${reason}` };
  }
  if (typeof parsedRoot !== 'object' || parsedRoot === null || Array.isArray(parsedRoot)) {
    return { ok: false, status: 409, error: 'settings root must be a JSON object' };
  }
  const existing = parsedRoot as Record<string, unknown>;
  if ((existing['version'] ?? 1) !== 1) {
    return { ok: false, status: 409, error: `unsupported settings version: ${JSON.stringify(existing['version'] ?? 1)}` };
  }
  return { ok: true, root: existing };
}

export async function handlePluginsPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { root?: unknown; id?: unknown; enabled?: unknown; config?: unknown } | null;
  const id = body?.id;
  if (typeof id !== 'string' || id.length === 0) {
    io.send(res, 400, { error: 'id required — target plugin id' });
    return;
  }
  if (body?.enabled !== undefined && typeof body.enabled !== 'boolean') {
    io.send(res, 400, { error: 'enabled must be a boolean' });
    return;
  }
  if (
    body?.config !== undefined &&
    (typeof body.config !== 'object' || body.config === null || Array.isArray(body.config))
  ) {
    io.send(res, 400, { error: 'config must be an object (shallow record of plugin config keys)' });
    return;
  }
  const rootRaw = body?.root;
  // 远程配置面（spec R1）：ssh project scope 冷镜像预拉——空/残镜像直写会以近空 plugins 键写穿远端。
  // fail-closed 同 settings PUT（502 上屏,不静默继续）
  if (typeof rootRaw === 'string' && isRemoteRoot(rootRaw)) {
    try {
      await ensureRemoteMirror(rootRaw);
    } catch (e) {
      io.send(res, 502, { error: `remote mirror pull failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
  }
  const root = typeof rootRaw === 'string' && rootRaw.length > 0 ? effectiveProjectRoot(rootRaw) : undefined;
  const target = root !== undefined ? loadProjectSettings(root) : loadGlobalSettings();
  // 409 守卫（readStrictSettingsRootForWrite 单点，D108）——先于 404 定位：定位器 parseSettingsFile
  // 对畸形 settings fail-fast，目标文件现状须先在这里收口
  const guarded = readStrictSettingsRootForWrite(target);
  if (!guarded.ok) {
    io.send(res, guarded.status, guarded.hint !== undefined ? { error: guarded.error, hint: guarded.hint } : { error: guarded.error });
    return;
  }
  const obj = guarded.root;
  // 404 定位（文件守卫后——见上注）：loadEffectivePlugins 与 GET/装配同源（内置→用户两级扫描）
  let located = true;
  try {
    located = loadEffectivePlugins(root).plugins.some((p) => p.manifest.id === id);
  } catch {
    // 他级 settings 畸形致定位器抛错（target 已过守卫）——放行写入不 500（见上注）
  }
  if (!located) {
    io.send(res, 404, { error: `plugin not found: ${id}` });
    return;
  }
  // 记录内合并保留(「保存配置后插件自动关闭」根修):此前只写入场字段——
  // 保存 config 即抹掉同记录的 enabled 键(回落 manifest defaultEnabled=false=浏览器插件「自动关闭」
  // 真因;反向存 enabled 也曾丢 config)。现按既有记录深拷贝起步、入场字段覆盖;跨层级(项目遮蔽全局)
  // 的整面语义在装载侧合并,不受影响。清某键走「源码」raw 面(布尔无法表达键删除,保留方向安全)
  const prevRecord = (() => {
    const prevAll = obj['plugins'];
    if (typeof prevAll !== 'object' || prevAll === null || Array.isArray(prevAll)) return undefined;
    const prev = (prevAll as Record<string, unknown>)[id];
    return prev !== null && typeof prev === 'object' && !Array.isArray(prev) ? { ...(prev as Record<string, unknown>) } : undefined;
  })();
  const record: Record<string, unknown> = prevRecord ?? {};
  if (body?.enabled !== undefined) record['enabled'] = body.enabled;
  if (body?.config !== undefined) record['config'] = body.config;
  const existingPlugins = obj['plugins'];
  const pluginsMap =
    typeof existingPlugins === 'object' && existingPlugins !== null && !Array.isArray(existingPlugins)
      ? (existingPlugins as Record<string, unknown>)
      : {}; // 既有键形状坏 → 整键重置（装载面告警忽略坏形状，见 loadEffectivePlugins）
  pluginsMap[id] = record;
  obj['plugins'] = pluginsMap;
  // 原子写：同目录 tmp + rename（rename 在两平台均原子替换目标）；.sunshinex 目录缺则递归建
  const prevText = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null; // 写穿失败回滚源
  writeJsonAtomic(target, JSON.stringify(obj, null, 2) + '\n'); // 原子写单点（catalog/io，D60）
  try {
    await writeThroughIfRemote(typeof rootRaw === 'string' ? rootRaw : '', target, prevText);
  } catch (e) {
    io.send(res, 502, { error: `remote write-through failed: ${e instanceof Error ? e.message : String(e)}` });
    return;
  }
  if (root !== undefined) io.reloadSettingsChain(root); // plugins 键随 settings 链生效；无 root 无项目锚不 reload
  io.send(res, 200, { ok: true });
}

/** GET /settings/channels（channels Task 9，spec §2/§8.3）：全局档 channels 结构化语义键读面——
 *  loadChannels() 全局豁免单点（通道是 daemon 主动外连的执行面，项目档 channels 键整键忽略——
 *  config/channels.ts 供应链裁定：克隆仓库即注入「外连机器人 + full-access 会话」面不可开）。应答
 *  {channels, warnings}：非法条目 warning 跳过不致命的装载口径原样透出（设置页 pane 呈现）。 */
export function handleChannelsGet(io: ConfigHandlerIo, res: http.ServerResponse): void {
  const loaded = loadChannels();
  io.send(res, 200, { channels: loaded.value, warnings: loaded.warnings });
}

/** PUT /settings/channels body {channels}（channels Task 9；settings 结构化写面 plugins PUT 同款
 *  守卫族，差异三点）：
 *  - ① 带 root 参数一律 400——全局豁免裁定（config/channels.ts）的写面镜像：providers 键允许项目级
 *    遮蔽，channels 不行，写面同口径钉死全局单档、无两级语义（root 在场即请求形态错，null 同判）；
 *  - ② parseChannelsKey 校验后 warnings 非空即 400 回显（设置页写面从严；装载面「warning 跳过不
 *    致命」是读面宽容语义，写面放行会固化坏条目——raw 编辑走 RawPane 不受此限）；
 *  - ③ 写后经 afterWrite 注入回调热生效（daemon：channelsEngine.applyConfigs + config-changed
 *    直发——engine 不在 ConfigHandlerIo 三面内，仿 handleAgentsDocPut 的可选尾参注入形）。
 *  守卫与写档机制照 handlePluginsPut :855-895 同款：注释档 409 引流 raw / 畸形 JSON 409 / 根非对象
 *  409 / version 非 1 409（BOM 容忍同装载口径）/ 新档补 version:1 / 原子写（writeJsonAtomic 单点）；
 *  obj['channels'] = value 落 parseChannelsKey 归一值（写进盘的即装载零告警面）。全局无项目锚不
 *  reloadSettingsChain（plugins 全局路径同款——channels 键不入 env 链，热生效走 applyConfigs，
 *  回显 warnings:[] 成功帽照 brief 契约行）。IO 失败（写/换名）不经本地捕获——沿 dispatch 500 收口 */
export async function handleChannelsPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, afterWrite?: (channels: ChannelConfig[]) => void): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { channels?: unknown; root?: unknown } | null;
  // ① 全局豁免：带 root 一律 400（channels 键无项目级语义——见上注供应链裁定）
  if (body?.root !== undefined) {
    io.send(res, 400, { error: 'channels is a global-only key — project-level channels are ignored by design; do not pass root' });
    return;
  }
  // ② 校验从严：warnings 非空即 400 回显（零部分写；错型/缺键经 parseChannelsKey 产「须为数组」等告警同面）
  const { value, warnings } = parseChannelsKey(body?.channels);
  if (warnings.length > 0) {
    io.send(res, 400, { error: msg('channel.put.validationFailed'), warnings });
    return;
  }
  const target = loadGlobalSettings(); // 全局豁免单档（写哪级读哪级的两级语义在此不存在）
  // 409 守卫（readStrictSettingsRootForWrite 单点，D108——原 handlePluginsPut 同款内联第二份）
  const guarded = readStrictSettingsRootForWrite(target);
  if (!guarded.ok) {
    io.send(res, guarded.status, guarded.hint !== undefined ? { error: guarded.error, hint: guarded.hint } : { error: guarded.error });
    return;
  }
  const obj = guarded.root;
  obj['channels'] = value; // 归一值整键落盘（channels 以外顶层键原样保留，T2 同语义）
  writeJsonAtomic(target, JSON.stringify(obj, null, 2) + '\n'); // 原子写单点（catalog/io，D60）
  afterWrite?.(value); // 热生效 + config-changed 直发（daemon 注入；见上注 ③）
  io.send(res, 200, { ok: true, warnings: [] });
}

/** GET /settings/agents?root=（G8c T5，Settings 页 Agents 清单数据源）：builtins = builtinAgentRoles
 *  四预设角色平铺（零读盘零副作用）；view = loadAgentsView 两级宽容清单（项目遮蔽全局 shadowed 标记，
 *  畸形文件入 warnings 不抛死——视图面不重复装配链的 fail-fast 裁决）。无 root = 仅全局清单：projectRoot
 *  不能传空串——loadAgentsView 会 join('','agents')='agents' 相对 cwd 误扫（仓库根真有 agents/ 现目录，
 *  非理论陷阱），改传保证不存在的绝对哨兵（缺目录 = 空项目级，与 loadAgentsFrom 缺目录同语义；较改
 *  loadAgentsView 加空串特判更小——subagent.ts 语义面零改动，两案取实现最小者） */
export function handleAgentsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : undefined;
  const projectRoot = root ?? path.join(os.tmpdir(), newId('agents-empty')); // 统一随机单点:旧 randomUUID 裸拼退役
  io.send(res, 200, { builtins: builtinAgentRoles(), view: loadAgentsView(projectRoot, userConfigDir()) });
}

/** PUT /settings/agents {root?, scope, op, id, frontmatter?, body?}（G8c T5，AgentsPane 表单增删改；
 *  Task 15 扩 op 值 enable|disable 并全量收口 catalog 写面——本 handler 只剩请求形态校验
 *  与 CatalogWriteError→HTTP 码映射，文件操作/校验/原子写/写通知全在 catalog/agents 单点；
 *  config-changed WS 帧由写内 notify 直发，handler 不自行广播防双发）：
 *  - id 安全校验 AGENT_ID_RE → 400（id 直接拼目录路径——路径分隔/穿越/点开头一律拒，全 op 同守卫）；
 *    scope=project 必带 root（缺 400），global 恒忽略 root（与 raw/mcp 面同裁定）
 *  - upsert：parseAgentFrontmatterInput 单点校验+归一（首错 400，零部分写）→ catalog upsertAgent
 *    （内部 renderAgentMd 生成 + 写前 round-trip 过真解析器 + 原子落盘——较旧 tmp+回读+rename 更进一步：
 *    坏内容根本不进 tmp）。落位=新家 <root>/.sunshinex/agents/<id>（catalog agentsDir 单点——storage
 *    归一裁定）；frontmatter
 *    枚举越型（isolation/executor）旧路径落 tmp 回读失败 500，现 catalog 枚举守卫 INVALID → 409
 *    （罕见路径语义升级，见映射注）
 *  - delete：catalog removeAgent（rm -rf 条目整目录含同级私有文件；缺失 INVALID）；缺失 INVALID
 *    就地吞作幂等 200（既有契约零变）
 *  - enable/disable（Task 15 新增）：catalog setAgentEnabled（frontmatter enabled 行保序手术 +
 *    写后回环）；条目缺失 → 409（写面只认标准两级）
 *  CatalogWriteError 映射（控制器裁定，理由见 handleMcpOp 注；hint 分流二裁
 *  见 sendCatalogWriteError 注）：INVALID → 409 {error}（内容/写面错误；delete 例外——缺失 INVALID
 *  就地吞作幂等 200，见分支注）。
 *  COMMENTS 不可达（agent.md 无注释形态——真如此沿兜底抛错走 dispatch 500）。IO 失败不经本地捕获
 *  ——沿 dispatch 500 收口 */
/** catalog op 写面骨架（agents/teams 同构收敛，D64——此前四端点整段镜像双源，新增一种 catalog 资源
 *  须再抄一遍）：公共序=readJson → op 词表守卫 → id 词法守卫 → scope/root 守卫 → 四 op 分流
 *  （delete 幂等吞 INVALID/enable·disable 回显校验/upsert 编排）。资源差异三点经 facet 注入：id 词法
 *  与文案、写面调用（remove/setEnabled）、spec 构造+落盘。错误回执沿 sendCatalogWriteError 单点
 *  （INVALID → 409 无 hint，COMMENTS 引流 raw）；delete 缺失 INVALID 就地吞作幂等 200（契约零变）；
 *  upsert 解析面首错 400 零部分写、落盘 IO 失败不经本地捕获沿 dispatch 500 收口（两分流不混） */
type CatalogOpFacet = {
  idOk(id: string): boolean;
  idErr: string;
  remove(root: string | null, scope: 'project' | 'global', id: string): void;
  setEnabled(root: string | null, scope: 'project' | 'global', id: string, enabled: boolean): void;
  /** spec 构造（frontmatter 解析校验单点，plain Error → 400 message；与落盘分流防 IO 错误降 400） */
  buildSpec(frontmatter: unknown, bodyText: string): unknown;
  /** catalog 落盘调用（CatalogWriteError → 409 映射单点；其余沿 dispatch 500） */
  write(root: string | null, scope: 'project' | 'global', id: string, spec: unknown): void;
};

async function handleCatalogPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, f: CatalogOpFacet): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { root?: unknown; scope?: unknown; op?: unknown; id?: unknown; frontmatter?: unknown; body?: unknown; enabled?: unknown } | null;
  const op = body?.op;
  if (op !== 'upsert' && op !== 'delete' && op !== 'enable' && op !== 'disable') {
    io.send(res, 400, { error: 'op must be "upsert" | "delete" | "enable" | "disable"' });
    return;
  }
  const id = body?.id;
  if (typeof id !== 'string' || !f.idOk(id)) {
    io.send(res, 400, { error: f.idErr });
    return;
  }
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const rootRaw = body?.root;
  if (scope === 'project' && (typeof rootRaw !== 'string' || rootRaw.length === 0)) {
    io.send(res, 400, { error: 'root required for scope=project' });
    return;
  }
  const root = scope === 'project' ? effectiveProjectRoot(rootRaw as string) : null; // global 恒忽略 root（定位面）
  if (op === 'delete') {
    try {
      f.remove(root, scope, id); // catalog 收口：rm -rf 条目整目录（含同级私有文件）
    } catch (err) {
      // 缺失 INVALID 就地吞（幂等契约：从未存在与已删同 ok）。非 catalog 面（IO 竞态等）→
      // dispatch 500（invalid-id 分支已被上方 id 词法守卫拦截，不可达）
      if (!(err instanceof CatalogWriteError)) throw err;
    }
    io.send(res, 200, { ok: true });
    return;
  }
  if (op === 'enable' || op === 'disable') {
    const enabled = op === 'enable';
    // enabled 可选回显面：在场须布尔且与 op 同义（op 是权威——防 {op:'enable', enabled:false} 一类
    // 自相矛盾请求静默择一）
    if (body?.enabled !== undefined && (typeof body.enabled !== 'boolean' || body.enabled !== enabled)) {
      io.send(res, 400, { error: `enabled must be ${enabled} for op="${op}" (or omit it)` });
      return;
    }
    try {
      f.setEnabled(root, scope, id, enabled); // 缺失 → INVALID→409（写面只认标准两级）
    } catch (err) {
      if (!sendCatalogWriteError(io, res, err)) throw err;
      return; // 已回 409（sendCatalogWriteError 单点：INVALID 无 hint，COMMENTS 才引流 raw）
    }
    io.send(res, 200, { ok: true }); // 不触发 settings reload——catalog 资源装配期语义（新会话生效）
    return;
  }
  // upsert：body 缺省 ''（首错 400 零部分写）；解析校验与落盘两 try 分流（400/409/500 不混）
  const bodyText = body?.body;
  if (bodyText !== undefined && typeof bodyText !== 'string') {
    io.send(res, 400, { error: 'body must be a string' });
    return;
  }
  let spec: unknown;
  try {
    spec = f.buildSpec(body?.frontmatter, bodyText ?? '');
  } catch (err) {
    io.send(res, 400, { error: err instanceof Error ? err.message : String(err) });
    return;
  }
  try {
    f.write(root, scope, id, spec);
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err;
    return; // 已回 409（sendCatalogWriteError 单点：INVALID 无 hint，COMMENTS 才引流 raw）
  }
  io.send(res, 200, { ok: true }); // 不触发 settings reload——catalog 资源装配期语义（新会话生效）
}

export async function handleAgentsPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  return handleCatalogPut(io, req, res, {
    idOk: (id) => AGENT_ID_RE.test(id),
    idErr: 'id must match /^[A-Za-z0-9][A-Za-z0-9_-]*$/ (used as a directory name)',
    remove: (root, scope, id) => removeAgent(root, scope, id), // catalog 收口：rm -rf 条目整目录（含同级私有文件）
    setEnabled: (root, scope, id, enabled) => setAgentEnabled(root, scope, id, enabled),
    buildSpec: (frontmatter, bodyText) => {
      // 校验面：frontmatter 经 parseAgentFrontmatterInput 单点校验+归一（plain Error → 400 message）
      const fm = parseAgentFrontmatterInput(frontmatter);
      // isolation/executor 为 string 归一前形态，断言窄化后枚举守卫在 catalog 运行时面（越型
      // INVALID → 409 无 hint，较旧 tmp 回读 500 语义升级）
      return {
        name: fm.name,
        ...(fm.description !== undefined ? { description: fm.description } : {}),
        ...(fm.memory === true ? { memory: true } : {}),
        ...(fm.isolation !== undefined ? { isolation: fm.isolation as 'worktree' } : {}),
        ...(fm.executor !== undefined ? { executor: fm.executor } : {}),
        ...(fm.model !== undefined ? { model: fm.model } : {}),
        ...(fm.effort !== undefined ? { effort: fm.effort } : {}),
        ...(fm.enabled !== undefined ? { enabled: fm.enabled } : {}),
        body: bodyText,
      } satisfies AgentUpsertSpec;
    },
    write: (root, scope, id, spec) => upsertAgent(root, scope, id, spec as AgentUpsertSpec),
  });
}

/** GET /settings/agents/body?scope=project|global&id=&root=（G8d T3，AgentsPane 编辑全文装载）：
 *  读条目 agent.md（落位解析：project=<root>/.sunshinex/agents、global=<userConfigDir>/agents——
 *  catalog agentsDir 单点）的 frontmatter 后正文全文（parseAgentFrontmatter 单点——
 *  验证口径=装载口径=bodyPreview 口径，三面同源；bodyPreview 的 200 帽在此不适用）。错误面：
 *  坏 scope/坏 id（AGENT_ID_RE 同 PUT 守卫）/scope=project 缺 root → 400；文件缺 → 404（回显
 *  `${scope}/agents/${id}` 相对定位——G8e-T4 收敛：不泄 daemon 主机绝对路径，GUI 可原样呈现）；
 *  畸形 frontmatter → 400 带 parser 原文 message（清单面入 warnings 不抛死，本端点单文件直达——
 *  编辑装载是精确寻址，报错优于静默）。scope=global 恒忽略 root（定位面，PUT 同裁定） */
export function handleAgentsBodyGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  return handleCatalogBodyGet(io, req, res, {
    idOk: (id) => AGENT_ID_RE.test(id),
    idErr: 'id must match /^[A-Za-z0-9][A-Za-z0-9_-]*$/ (used as a directory name)',
    dir: agentsDir,
    fileBase: 'agent.md',
    scopeSlug: 'agents',
    extractBody: (md) => parseAgentFrontmatter(md).body, // 验证口径=装载口径=bodyPreview 口径，三面同源；畸形 plain Error → 400 message
  });
}

/** catalog body 读面骨架（agents/teams 同构收敛，D64）：scope/id/root 三守卫 → 落位读 md → 抽正文。
 *  资源差异经 facet 注入：id 词法与文案/落位目录单点/文件名与清单 slug/正文抽取（畸形 plain Error
 *  → 400 message）。文件缺 → 404 回显 `${scope}/<slug>/<id>` 相对定位（不泄 daemon 主机绝对路径，
 *  GUI 可原样呈现）；scope=global 恒忽略 root（定位面，PUT 同裁定）；existsSync 后读失败（竞态移除
 *  等）沿 dispatch 500 收口。全文装载=精确寻址，bodyPreview 的 200 帽在此不适用 */
function handleCatalogBodyGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, f: {
  idOk(id: string): boolean;
  idErr: string;
  dir(scope: 'project' | 'global', scopeRoot: string | null): string;
  fileBase: string;
  scopeSlug: string;
  extractBody(md: string): string;
}): void {
  const url = urlOf(req);
  const scope = url.searchParams.get('scope');
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const id = url.searchParams.get('id');
  if (id === null || !f.idOk(id)) {
    io.send(res, 400, { error: f.idErr });
    return;
  }
  const rootParam = url.searchParams.get('root');
  if (scope === 'project' && (rootParam === null || rootParam.length === 0)) {
    io.send(res, 400, { error: 'root required for scope=project' });
    return;
  }
  const scopeRoot = scope === 'project' ? path.resolve(rootParam as string) : null;
  const file = path.join(f.dir(scope, scopeRoot), id, f.fileBase);
  if (!fs.existsSync(file)) {
    io.send(res, 404, { error: `${f.fileBase} not found: ${scope}/${f.scopeSlug}/${id}` });
    return;
  }
  const md = fs.readFileSync(file, 'utf8'); // existsSync 后读失败（竞态移除等）沿 dispatch 500 收口
  try {
    io.send(res, 200, { body: f.extractBody(md) });
  } catch (err) {
    io.send(res, 400, { error: err instanceof Error ? err.message : String(err) });
  }
}

/** GET /settings/teams?root=（agents-teams P1 Task 2，Settings 页 Teams 清单数据源——镜像
 *  handleAgentsGet 裁定，差异两处见行注）：catalog listTeams 单点两级宽容清单（项目遮蔽全局标
 *  shadowedBy、missing 对 agents 生效集∪内建四角色 id 现算、坏档入 warnings 不抛死——视图面不重复
 *  装配链裁决）。teams 无 builtins（响应只设 view 键）。行映射镜像 agents GET 的 bodyPreview 200 帽
 *  （handleAgentsGet 经 loadAgentsView 内建；本面 handler 侧自映射——TeamEntry.body → bodyPreview 截
 *  200，全文走 /settings/teams/body 引流端点；shadowedBy → shadowed 布尔供 GUI 灰显+角标；sourceDir
 *  属 catalog 内部定位面不透出）。无 root → root:null 直传（listTeams 接口原生可空：项目级整体跳过
 *  只列全局——较 agents 的 tmp 哨兵目录更直，观感行为一致：仅全局清单） */
export function handleTeamsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : null;
  const listing = listTeams(root);
  io.send(res, 200, {
    view: {
      entries: listing.entries.map((e) => ({
        id: e.id,
        name: e.name,
        description: e.description,
        version: e.version,
        members: e.members,
        ...(e.lead !== undefined ? { lead: e.lead } : {}),
        missing: e.missing,
        source: e.source,
        shadowed: e.shadowedBy !== undefined,
        bodyPreview: e.body.slice(0, 200),
        enabled: e.enabled,
      })),
      warnings: listing.warnings,
    },
  });
}

/** PUT /settings/teams {root?, scope, op, id, frontmatter?, body?}（agents-teams P1 Task 2，TeamsPane
 *  表单增删改——handleAgentsPut 同构镜像：本 handler 只剩请求形态校验与 CatalogWriteError→HTTP 码
 *  映射，文件操作/校验/原子写/写通知全在 catalog/teams 单点；config-changed WS 帧由写内 notify 直发，
 *  本 handler 不自行广播防双发。与 agents 的差异一处：id 词法用 isValidTeamId 严格 kebab（AMENDMENT
 *  ——catalog teamWriteTarget P0 起即 enforce kebab，permissive AGENT_ID_RE 检查会放
 *  'MixedCase' 一类坏 id 到 409 混淆面，入口即同口径单点））：
 *  - op 四值/scope 二值/scope=project 必带 root/global 恒忽略 root（与 agents/raw/mcp 面同裁定）
 *  - upsert：parseTeamFrontmatterInput 单点校验+归一（首错 400，零部分写）→ body 非串 400 →
 *    catalog upsertTeam（renderTeamMd 生成 + 写前 round-trip 过真解析器 + 原子落盘——坏内容不进 tmp）
 *  - delete：catalog removeTeam（rm -rf 条目整目录含同级私有文件；缺失 INVALID）——缺失 INVALID
 *    就地吞作幂等 200（agents 同契约，:936-945 同款）
 *  - enable/disable：catalog setTeamEnabled（frontmatter enabled 行保序手术 + 写后回环）；
 *    enabled 可选回显面须布尔且与 op 同义（op 是权威）；条目缺失 → 409（写面只认标准两级）
 *  CatalogWriteError 映射沿 sendCatalogWriteError 单点（INVALID → 409 {error} 无 hint；COMMENTS
 *  不可达——team.md 无注释形态）。IO 失败不经本地捕获——沿 dispatch 500 收口 */
export async function handleTeamsPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  return handleCatalogPut(io, req, res, {
    idOk: (id) => isValidTeamId(id),
    // AMENDMENT：id 词法 = 严格 kebab isValidTeamId（harness 单点，与 catalog
    // teamWriteTarget P0 同口径）——id 直接拼目录路径，路径分隔/穿越/大写/点开头/下划线一律 400
    idErr: 'id must match /^[a-z0-9]+(-[a-z0-9]+)*$/ (used as a directory name)',
    remove: (root, scope, id) => removeTeam(root, scope, id), // catalog 收口：rm -rf 条目整目录（含同级私有文件）
    setEnabled: (root, scope, id, enabled) => setTeamEnabled(root, scope, id, enabled),
    buildSpec: (frontmatter, bodyText) => {
      // 校验面：frontmatter 经 parseTeamFrontmatterInput 单点校验+归一（plain Error → 400 message）
      const fm = parseTeamFrontmatterInput(frontmatter);
      return {
        name: fm.name,
        members: fm.members,
        ...(fm.description !== undefined ? { description: fm.description } : {}),
        ...(fm.version !== undefined ? { version: fm.version } : {}),
        ...(fm.lead !== undefined ? { lead: fm.lead } : {}),
        ...(fm.enabled !== undefined ? { enabled: fm.enabled } : {}),
        body: bodyText,
      } satisfies TeamUpsertSpec;
    },
    write: (root, scope, id, spec) => upsertTeam(root, scope, id, spec as TeamUpsertSpec),
  });
}

/** GET /settings/teams/body?scope=project|global&id=&root=（agents-teams P1 Task 2，TeamsPane 编辑
 *  章程全文装载——镜像 handleAgentsBodyGet 全套裁定）：读条目 team.md（落位解析：project=
 *  <root>/.sunshinex/teams、global=<userConfigDir>/teams——catalog teamsDir 单点）的 frontmatter 后
 *  章程原文全文（清单面 bodyPreview 的 200 帽在此不适用）。frontmatter 校验在本面显式收口——
 *  parseTeamFrontmatter 词法宽容不抛（缺块回空 KV），畸形以显式 400 收口（缺块/缺 name 两断，消息
 *  风格镜像 agents body 端点 parser 原文）。错误面：坏 scope/坏 id（isValidTeamId 严格 kebab 同 PUT
 *  守卫——AMENDMENT）/scope=project 缺 root → 400；文件缺 → 404（回显 `${scope}/teams/${id}` 相对
 *  定位——不泄 daemon 主机绝对路径，GUI 可原样呈现）；畸形 frontmatter → 400。scope=global 恒忽略
 *  root（定位面，PUT 同裁定） */
export function handleTeamsBodyGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  return handleCatalogBodyGet(io, req, res, {
    idOk: (id) => isValidTeamId(id),
    // id 词法严格 kebab 同 PUT 守卫（AMENDMENT）
    idErr: 'id must match /^[a-z0-9]+(-[a-z0-9]+)*$/ (used as a directory name)',
    dir: teamsDir,
    fileBase: 'team.md',
    scopeSlug: 'teams',
    extractBody: (md) => {
      // frontmatter 校验在本面显式收口——parseTeamFrontmatter 词法宽容不抛（缺块回空 KV），畸形以
      // 显式 400 收口（缺块/缺 name 两断，消息风格镜像 agents body 端点 parser 原文）
      const m = /^---\s*\n([\s\S]*?)\n---/.exec(md); // FRONTMATTER 词法（skills/subagent 同款单行块）
      if (!m) throw new Error('team.md missing frontmatter');
      if (!parseTeamFrontmatter(md).name) throw new Error('team.md frontmatter missing name');
      return md.slice(m[0].length).trim(); // 正文全文（frontmatter 闭合后 trim，清单面 200 帽不适用）
    },
  });
}

/** GET /settings/memory-stats?root=（G8c T6，Settings 页记忆概览）：root 在场 → memoryStats 主域
 *  只读统计（条数/最近写入，见模块级单点）；无 root = 零值（无项目上下文无记忆面——恒定形态，
 *  不 400：概览页无项目时的空态是合法呈现而非请求形态错）。
 *  sunxDataDir（sunx P3 Task 3 接线）：调用方（daemon 包装层）按
 *  root 反查在座 sunx 会话传入其域目录——统计随域（memoryStats(root, dataDir) 域缝）；缺席=
 *  既有单参推导（standard 字节不变） */
export function handleMemoryStatsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, sunxDataDir?: string): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : undefined;
  io.send(res, 200, root !== undefined ? memoryStats(root, sunxDataDir) : { entries: 0, lastWriteAt: null });
}


/** POST /memory/rm {root, slugs}(G10-C1d):记忆删除(记忆面板多选;root 寻址与 TUI /memory-rm 同形)。
 *  sunxDataDirOf（域缝单点，memory-stats 同款）：调用方（daemon 包装层）按 body.root
 *  反查在座 sunx 会话传入其域目录——删除随域；未命中回 undefined=既有单参推导（standard 字节不变） */
export async function handleMemoryRm(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, sunxDataDirOf?: (root: string) => string | undefined): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { root?: unknown; slugs?: unknown };
  if (typeof body.root !== 'string' || body.root.length === 0 || !Array.isArray(body.slugs) || body.slugs.some((x) => typeof x !== 'string')) {
    return io.send(res, 400, { error: 'root and slugs required' });
  }
  const sunxDataDir = sunxDataDirOf?.(path.resolve(body.root));
  const store = new MemoryStore(body.root, sunxDataDir !== undefined ? { dataDir: sunxDataDir } : undefined);
  const removed: string[] = [];
  const failed: Array<{ slug: string; error: string }> = [];
  for (const slug of body.slugs as string[]) {
    const r = store.remove(slug);
    if (r.ok) removed.push(slug);
    else failed.push({ slug, error: r.error.message });
  }
  io.send(res, 200, { removed, failed });
}

/** GET /memory?root=(G10-C6 记忆面板):清单(slug/type/created/modified/description)。
 *  sunxDataDirOf（域缝单点，同 rm 面）：root 反查在座 sunx 会话域目录——清单随域；
 *  未命中=既有单参推导（standard 字节不变） */
export function handleMemoryList(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, sunxDataDirOf?: (root: string) => string | undefined): void {
  const url = urlOf(req);
  const root = url.searchParams.get('root');
  if (root === null || root.length === 0) return io.send(res, 400, { error: 'root query param required' });
  const sunxDataDir = sunxDataDirOf?.(path.resolve(root));
  // G14.147 body 一并返回(记忆页详情展开;记录体量小,清单直带全文)
  const rows = new MemoryStore(root, sunxDataDir !== undefined ? { dataDir: sunxDataDir } : undefined).list().map((m) => ({
    slug: m.slug, type: m.type, created: m.created, modified: m.modified, description: m.description, body: m.body,
  }));
  io.send(res, 200, rows);
}

/* ---------- 全局规范(设置页「全局规范」面板):全局 AGENTS.md 读写 ----------
 *  跨工作区个人标准文件(~/.sunshinex/AGENTS.md,SUNSHINEX_GLOBAL_AGENTS 可覆盖所在目录),
 *  路径/读/写单点在 harness/context/loader.ts;此处只做 HTTP 面:GET 原文+路径+存在性,
 *  PUT 原子写回+回声抑制/直发帧由 daemon 包装层注入 notify(写发生在 daemon 进程内) */

/** GET /settings/agents-doc → 200 {content, path, exists}(缺失=content 空串+exists false,不 404——编辑器首开即可用) */
export function handleAgentsDocGet(io: ConfigHandlerIo, res: http.ServerResponse): void {
  const text = readGlobalAgentsText();
  io.send(res, 200, { content: text ?? '', path: globalAgentsPath(), exists: text !== null });
}

/** PUT /settings/agents-doc body {content}(string 必填,400;1MB readJson 帽沿用)→ 原子写 → notify(抑制+直发)→ 200 {ok:true} */
export async function handleAgentsDocPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, notify?: (file: string) => void): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { content?: unknown } | null;
  if (typeof body?.content !== 'string') {
    io.send(res, 400, { error: 'content must be a string' });
    return;
  }
  writeGlobalAgents(body.content);
  notify?.(globalAgentsPath());
  io.send(res, 200, { ok: true });
}

/* ---------- 提示词槽位面（动态提示词槽位 spec §7）：四端点 ----------
 * 槽位清单 / 单槽覆盖回显 / 覆盖原子写 / 恢复默认（删档）。槽位定义恒 PROMPT_SLOTS 注册表单点
 * （七槽，非成员 id=unknown slot 404——词法面即注册表成员判定）；覆盖档落位走 registry
 * promptOverridePath 单点；清单=listPromptSlots catalog 单点（两级覆盖视图，宽容口径坏档
 * warnings 跳过不抛死）；写=writeJsonAtomic 原子写单点（同目录 tmp+rename+缺目录递归建）；
 * 删=unlink（恢复内置默认：内置默认随程序内置绝不预写盘）。config-changed 帧由 daemon 包装层
 * notify 注入（watcher 'prompts' 键），本文件不自广播防双发。
 * 校验分野（与既有配置面同判）：400=纯请求形状（坏 scope/mode/content、project 缺 root、root 非
 * 绝对——path.resolve 伪扫 cwd 防线）；404=寻址不中（id 非 PROMPT_SLOTS 成员 / DELETE 缺档）。
 * PUT content 组装语义：裸正文（无 frontmatter）=按 body mode 组装
 * `---\nmode: <mode>\n---\n\n<正文>\n`；已带 frontmatter 的 content=原样直写（GET 回显覆盖文件
 * 原文，编辑后原样存回不产生双 frontmatter；此时 mode 以文件内 frontmatter 为准） */

/** 槽位定义定位单点：非 PROMPT_SLOTS 成员=undefined（四端点族共用 404 判据——id 词法面即注册表成员判定） */
function promptSlotDef(id: string): (typeof PROMPT_SLOTS)[number] | undefined {
  return PROMPT_SLOTS.find((s) => s.id === id);
}

/** 覆盖档落位（registry 单点；调用方保证 scope=project 时 root 非空） */
function promptOverrideFile(scope: 'project' | 'global', id: string, root: string): string {
  return promptOverridePath(id as PromptSlotId, scope, root);
}

/** project scope root 校验单点（端点族共用）：缺/空=root required；非绝对=伪扫 cwd 防线 400；
 *  global 恒 undefined（root 定位面忽略——与 raw/mcp/agents 面同裁定） */
function promptsRootError(scope: 'project' | 'global', rootParam: string | null): string | undefined {
  if (scope === 'global') return undefined;
  if (rootParam === null || rootParam.length === 0) return 'root required for scope=project';
  // 远程配置面（remote-config-plane 规格 R1）：ssh:// root 合法——路径解析走镜像目录
  // （resolveConfigRoot 单点），写面 write-through 远端；绝对路径校验仅约束本地 root
  if (isRemoteRoot(rootParam)) return undefined;
  if (!path.isAbsolute(rootParam)) return `root must be an absolute workspace path: ${rootParam}`;
  return undefined;
}

/** 镜像写穿（configRoot 接缝写面,remote-config-plane 规格 §2.2/§3 远端权威）：target 落在镜像
 *  目录内时 await 写穿远端——失败抛出，调用方回滚镜像+502 整体失败（假成功不落：镜像与远端
 *  恒一致，下次 pull 不会以远端旧值覆写本地新值）；本地 root 不动。content 由调用方从 target
 *  读回（调用方刚写完,内容即最新）。回滚=调用方职责（prevContent 形参在座时失败还原） */
async function writeThroughIfRemote(rootRaw: string, target: string, prevContent: string | null): Promise<void> {
  if (!isRemoteRoot(rootRaw)) return;
  const rel = path.relative(mirrorDirFor(rootRaw), target).replace(/\\/g, '/');
  if (rel.startsWith('..')) return;
  try {
    await writeThrough(rootRaw, rel, fs.readFileSync(target, 'utf8'));
  } catch (e) {
    // 回滚镜像=远端旧值（raw=null 为「原无此文件」）：镜像与远端一致,GUI 下次读不见幽灵新值
    if (prevContent !== null) writeJsonAtomic(target, prevContent);
    else fs.rmSync(target, { force: true });
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/** GET /prompts?root=<abs|空>（spec §7 清单端点，GUI PromptsPane 槽位菜单数据源）：行=listPromptSlots
 *  catalog 单点（七槽恒列、overrides=两级生效覆盖视图、坏档 warnings 跳过并写服务端日志）；root 空/缺省=null
 *  只列全局（无项目上下文不伪扫 cwd——catalog 口径），带 root=两级（global→project 层序）；
 *  相对 root 400。响应=条目数组裸形（`200 [{id,titleEn,titleZh,overrides}]`，timing 随
 *  catalog 行透出）。远程 root 读镜像目录（可能触发惰性拉取） */
export async function handlePromptsList(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const rootErr = rootParam !== null && rootParam.length > 0 && !path.isAbsolute(rootParam) && !isRemoteRoot(rootParam)
    ? `root must be an absolute workspace path: ${rootParam}`
    : undefined;
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  // 远程配置面（spec R1）：ssh:// root 惰性拉镜像（目录缺席=工作区登记后尚无会话,拉一次）;读根=镜像
  if (rootParam !== null && rootParam.length > 0 && isRemoteRoot(rootParam)) {
    await ensureRemoteMirror(rootParam);
  }
  const listing = listPromptSlots(rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : null);
  for (const w of listing.warnings) console.warn(`[prompts] ${w}`);
  io.send(res, 200, listing.entries);
}

/** GET /prompts/<id>?scope=global|project&root=<abs>（spec §7 单槽回显，编辑器装载端点）：
 *  { id, exists, path, content, mode, builtin }——content=覆盖文件原文（含 frontmatter，缺档空串）；
 *  mode=frontmatter 生效口径（registry 同判：缺/非法=append；缺档=append 缺省）；builtin=注册表
 *  默认正文。错误面：未知 id 404 / 坏 scope 400 / project 缺 root 或相对 root 400。
 *  远程 root 读镜像目录（可能触发惰性拉取） */
export async function handlePromptsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const def = promptSlotDef(id);
  if (def === undefined) {
    io.send(res, 404, { error: `unknown prompt slot: ${id}` });
    return;
  }
  const url = urlOf(req);
  const scope = url.searchParams.get('scope');
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const rootParam = url.searchParams.get('root');
  const rootErr = promptsRootError(scope, rootParam);
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  if (scope === 'project' && rootParam !== null && isRemoteRoot(rootParam)) {
    await ensureRemoteMirror(rootParam);
  }
  const file = promptOverrideFile(scope, id, scope === 'project' ? effectiveProjectRoot(rootParam as string) : '');
  const exists = fs.existsSync(file);
  const content = exists ? fs.readFileSync(file, 'utf8') : '';
  // mode=frontmatter 生效口径（registry 同判：kv.mode==='replace' 才 replace，缺/非法=append）
  const mode: PromptSlotMode = content !== '' && parseFrontmatterKV(content).mode === 'replace' ? 'replace' : 'append';
  io.send(res, 200, { id, exists, path: file, content, mode, builtin: def.defaultBody });
}

/** PUT /prompts/<id> body {scope, root?, mode, content}（spec §7 覆盖原子写端点）：校验序=先 id
 *  404 后 body 形状 400（首错即返零部分写）→ writeJsonAtomic 原子写（缺目录递归建）→ notify
 *  （daemon 注入，watcher 'prompts' 键 suppress+直发）→ 200 {ok:true}。content 组装语义见域头注
 *  （裸正文按 mode 组装 frontmatter / 已带 frontmatter 原样直写）。IO 失败不经本地捕获——沿
 *  dispatch 500 收口（T2/T4 同惯例）。不触发 settings reload——prompts 槽 call-time 现读（registry
 *  零缓存），装配/调用面自然生效 */
export async function handlePromptsPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string, notify?: (scope: 'project' | 'global', root: string | null) => void): Promise<void> {
  const def = promptSlotDef(id);
  if (def === undefined) {
    io.send(res, 404, { error: `unknown prompt slot: ${id}` });
    return;
  }
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { scope?: unknown; root?: unknown; mode?: unknown; content?: unknown } | null;
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const mode = body?.mode;
  if (mode !== 'append' && mode !== 'replace') {
    io.send(res, 400, { error: 'mode must be "append" or "replace"' });
    return;
  }
  if (typeof body?.content !== 'string') {
    io.send(res, 400, { error: 'content must be a string' });
    return;
  }
  const rootRaw = body.root;
  const rootErr = promptsRootError(scope, typeof rootRaw === 'string' ? rootRaw : null);
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  // 远程配置面（spec R1）：ssh root → 镜像写 + write-through 远端（远端权威——远端成功才落镜像,
  // 失败整体失败不落假成功）；本地 root → 原语义不变
  const remote = scope === 'project' && typeof rootRaw === 'string' && isRemoteRoot(rootRaw);
  const root = scope === 'project' ? (remote ? resolveConfigRoot(rootRaw as string) : effectiveProjectRoot(rootRaw as string)) : null;
  const target = promptOverrideFile(scope, id, root ?? '');
  const text = composePromptOverride(body.content, mode); // 组装单点（catalog/prompts，CLI set 同源）
  if (remote) {
    // 远端权威：先写远端成功后才落镜像（writeThrough 内序），失败整体失败不落假成功
    await writeThrough(rootRaw as string, `.sunshinex/prompts/${id}.md`, text);
  } else {
    writeJsonAtomic(target, text); // 原子写单点（catalog/io，D60；缺目录递归建）
  }
  notify?.(scope, root);
  io.send(res, 200, { ok: true });
}

/** DELETE /prompts/<id> body {scope, root?}（spec §7 恢复默认端点）：删覆盖档即恢复内置默认
 *  （内置最优随程序内置，绝不预写盘）；缺档 404 {error}（严格语义非幂等——恢复默认对缺档是
 *  no-op，报错优于静默 ok）。成功 → notify（同 PUT）→ 200 {ok:true}。IO 失败沿 dispatch 500 收口 */
export async function handlePromptsDelete(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string, notify?: (scope: 'project' | 'global', root: string | null) => void): Promise<void> {
  const def = promptSlotDef(id);
  if (def === undefined) {
    io.send(res, 404, { error: `unknown prompt slot: ${id}` });
    return;
  }
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { scope?: unknown; root?: unknown } | null;
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const rootRaw = body?.root; // scope 守卫只窄化 scope 值,body 本体仍可 null——可选链取 root
  const rootErr = promptsRootError(scope, typeof rootRaw === 'string' ? rootRaw : null);
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  // 远程配置面（spec R1）：ssh root → 先确保镜像在座（冷镜像不误判 404）再 unlink-through 远端
  // （远端权威,缺档容忍=幂等删）+ 镜像删除；本地 root → 原语义不变
  const remote = scope === 'project' && typeof rootRaw === 'string' && isRemoteRoot(rootRaw);
  if (remote) await ensureRemoteMirror(rootRaw as string);
  const root = scope === 'project' ? (remote ? resolveConfigRoot(rootRaw as string) : effectiveProjectRoot(rootRaw as string)) : null;
  const target = promptOverrideFile(scope, id, root ?? '');
  if (!fs.existsSync(target)) {
    io.send(res, 404, { error: `override file not found: ${target}` });
    return;
  }
  if (remote) {
    await unlinkThrough(rootRaw as string, `.sunshinex/prompts/${id}.md`);
  } else {
    fs.unlinkSync(target); // existsSync 后 unlink 失败（竞态移除等）沿 dispatch 500 收口
  }
  notify?.(scope, root);
  io.send(res, 200, { ok: true });
}
