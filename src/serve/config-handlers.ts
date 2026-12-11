import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { MemoryStore } from '../harness/memory/store';
import { newId } from '../ids';
import { globalSunshinePath, readGlobalSunshineText, writeGlobalSunshine } from '../harness/context/loader';
import { strArr, strRecord } from '../config';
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
// 单点——AMENDMENT 2026-11-04：catalog teamWriteTarget P0 起即 enforce kebab，serve 入口同口径防坏
// id 漏 409；team.md 装载解析 parseTeamFrontmatter 同单点）
import { isValidTeamId, parseTeamFrontmatter } from '../harness/teams';
import { listTeams, removeTeam, setTeamEnabled, teamsDir, upsertTeam, type TeamUpsertSpec } from '../catalog/teams';
// sunx P2 Task 6：品性模板只读清单（catalog/sunx 单点两级宽容视图——无写面，弹窗挑选数据源）
import { listSunxTemplates } from '../catalog/sunx';
// Task 15 mcp 写面：单条目操作（add/remove/enable/disable）+ 两级视图读面（approval 标注进响应）
import { listMcpServers, removeMcpServer, setMcpServerEnabled, upsertMcpServer } from '../catalog/mcp';
import { listSkills } from '../catalog/skills';
import { removeLearnedSkill } from '../harness/skills';
import { approveMcpServer, denyMcpServer } from '../catalog/approvals';
// Task 16 providers/permissions 写面：op 端点收口 catalog 单点（读面 GET /settings 同源 listProviders）
import { listProviders, modelAdd, modelMove, modelRemove, removeProvider, setEnabledProvider, setProviderApiKey, upsertProvider } from '../catalog/providers';
import type { ProviderModelInput, ProviderUpsertPatch } from '../catalog/providers';
import { sanitizeRequestParams } from '../model/request-params';
import { addPermission, removePermission } from '../catalog/permissions';
import { CatalogWriteError, writeJsonAtomic } from '../catalog/io';
import {
  hasJsonComments,
  loadGlobalSettings,
  loadProjectSettings,
  parseSettingsFile,
  SEMANTIC_KEYS,
  applySettingsUpdates,
  getSelfFilledSlots,
} from '../config/settings';
import { resolveProviderApiKey } from '../config/providers';
import type { PermissionsConfig } from '../config/permissions';
import { loadMcpServers, parseMcpJsonFile } from '../config';
import { userConfigDir } from '../config/env';
import { loadEffectivePlugins } from '../config/plugins';
// channels Task 9（spec §2/§8.3）：全局档 channels 结构化键读面 loadChannels（全局豁免单点）+
// 写面 parseChannelsKey 校验单点（serve/channels/model）——形状裁决单点不在此复制
import { loadChannels } from '../config/channels';
import { parseChannelsKey } from '../serve/channels/model';
import type { ChannelConfig } from '../serve/channels/model';
import { builtinAgentRoles, loadAgentsView, parseAgentFrontmatter } from '../harness/subagent';
import { isSkillDisabled, learnedSkillsDir, loadCrossProjectSkillGroups, loadSkillsGrouped, loadUserSkillsGroup, resolveEffectiveSkill, skillFileIn, SkillsGroup } from '../harness/skills';

/** 配置面 HTTP 处理器（D31 分域拆分自 daemon.ts 类）：settings 结构化/raw、mcp 清单/探测/写、
 *  agents 清单/增删/正文、skills 清单、memory-stats——daemon 类状态的全部触点收敛于 io 三面
 *  （send/readJson/reloadSettingsChain），处理器本身为纯函数形（req/res + io），路由表零改动。
 */

export interface ConfigHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  reloadSettingsChain(root: string | undefined): void;
}

/** GET /settings?root=<abs>（G8c T2，Settings 页数据源）：无 root = 仅全局+env 面。keys 按
 *  SEMANTIC_KEYS 键序全量回执（effective 判定见 effectiveKeyRow 单点）；permissions 三面
 *  {merged, project, global}（两级文件分立拆解 + 拼接去重合并——与 loadPermissions 同口径的
 *  视图态）；providers = catalog listProviders 单点（Task 16 增量消费：choices 生效面 + entries
 *  源级分组显式值面（含 tier/apiKeyEnv，T9 语义标注见实现处注释）+ apiKeyPresent 布尔
 *  （条目 apiKey 判存，值随 entries 回显——2026-11-22 内联裁定））。G8d T5 增 warnings：两级 settings.json 的 flatten 告警（未知
 *  键，项目先行拼全局）。daemon 不调装载链（CLI 入口先跑、daemon 继承其 env），本端点纯读
 *  process.env + 文件面，零副作用 */
export function handleSettingsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : undefined;
  const selfFilled = new Set(getSelfFilledSlots());
  const projectSlots = root !== undefined ? fileSlots(loadProjectSettings(root)) : new Set<string>();
  const globalSlots = fileSlots(loadGlobalSettings());
  const keys = Object.entries(SEMANTIC_KEYS).map(([key, slot]) => effectiveKeyRow(key, slot, selfFilled, projectSlots, globalSlots));
  const globalPerms = filePermissions(loadGlobalSettings());
  const projectPerms = root !== undefined ? filePermissions(loadProjectSettings(root)) : EMPTY_PERMISSIONS;
  const merged: PermissionsConfig = {
    deny: [...new Set([...globalPerms.deny, ...projectPerms.deny])],
    allow: [...new Set([...globalPerms.allow, ...projectPerms.allow])],
    additionalDirs: [...new Set([...globalPerms.additionalDirs, ...projectPerms.additionalDirs])],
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
    // 密钥在场（2026-11-22 内联裁定）：条目 apiKey 单判据——无 env 槽回退（无兼容回退裁定）
    apiKeyPresent[entry.name] = (entry.apiKey ?? '') !== '';
  }
  // G8d T5 warnings：两级 settings.json 的 flatten 告警（未知键）项目先行拼全局——GET /settings
  // 透出（RawPane 顶部告警列表消费）；降级语义沿 fileSlots（缺文件/畸形按空）
  const warnings = [...(root !== undefined ? fileWarnings(loadProjectSettings(root)) : []), ...fileWarnings(loadGlobalSettings())];
  io.send(res, 200, {
    keys,
    permissions: { merged, project: projectPerms, global: globalPerms },
    providers: { choices: view.choices, entries: view.providers, apiKeyPresent, warnings: view.warnings },
    warnings,
  });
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
  const root = typeof rootRaw === 'string' && rootRaw.length > 0 ? path.resolve(rootRaw) : undefined;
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
 *    锚其装载根重装两层（项目+全局），2026-11-09 用户裁定「全局更改后台重载全局和项目配置」——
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
    root = path.resolve(rootRaw);
  } else if (typeof rootRaw === 'string' && rootRaw.length > 0) {
    root = path.resolve(rootRaw); // global：定位面忽略 root（rawSettingsFile），此处仅留作 reload 锚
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
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : undefined;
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
  const root = typeof rootRaw === 'string' && rootRaw.length > 0 ? path.resolve(rootRaw) : undefined;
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
/** mcp server 行可选键形状守卫表(2026-10-27 技术债轮 D53② 表驱动;键序=原逐字段判定序,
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
    // 可选键形状守卫(2026-10-27 技术债轮 D53② 表驱动:原逐字段 if-return 线性堆叠,每新增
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
  const root = path.resolve(rootRaw);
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
  io.send(res, 200, { ok: true }); // 不触发 settings reload——mcp 装配期语义
}

/** CatalogWriteError→HTTP 映射单点（T15 裁定 2026-10-28 于 handleMcpOp 首立，Task 16 抽出共用；
 *  终审修复波 2026-10-28 二裁 hint 分流）：两码恒 409（400 恒留纯请求形状错误），hint 按 code 分流——
 *  COMMENTS → {error, hint:'use raw editor'}（手写注释只有 raw 编辑面能解，引流）；INVALID → {error}
 *  无 hint（条目缺失/形状不收/畸形 JSON 等写面拒写：raw 编辑器修不了缺失条目，error 原文已指名目标
 *  与原因，挂「去 raw 编辑」是误导引流）。返回是否已回执：false = 非 catalog 面（IO 竞态等），
 *  调用方沿 dispatch 500 收口（T2/T4 同惯例）。op 族端点（mcp/providers/permissions/agents）共用本映射 */
function sendCatalogWriteError(io: ConfigHandlerIo, res: http.ServerResponse, err: unknown): boolean {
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
 *  CatalogWriteError 映射（控制器裁定 2026-10-28；hint 分流终审修复波二裁）：两码统一 → 409——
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
  const root = scope === 'project' ? path.resolve(rootRaw as string) : null;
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
    // CatalogWriteError（COMMENTS/INVALID 两码）统一 409——控制器裁定 2026-10-28（理由与语义
    // 定案见上注，映射单点 sendCatalogWriteError，hint 按 code 分流）：400 恒留请求形状面，写面
    // 拒写（含条目缺失/server 形状不收/文件畸形）不落 400
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.send(res, 200, { ok: true });
}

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

/** PUT /settings/permissions/op {op:'add'|'remove', scope, root?, list, value}（Task 16，permissions
 *  单条目操作端点）：handler 是 catalog/permissions 写面（addPermission/removePermission）的薄封装 +
 *  sendCatalogWriteError 映射——settings permissions 键（deny/allow/additionalDirs 三数组）对应 scope
 *  文件对应数组的手术写（add 去重幂等、remove 缺失 INVALID），纪律与写通知全在 catalog 单点。
 *  错误语义沿 T15 裁定：400=纯请求形状错误（坏 op/scope/list、value 非字符串、project 缺 root——全部
 *  在入 catalog 前拦），409=内容/写面错误（value 空串/空白 → INVALID、注释/畸形文件 → COMMENTS/
 *  INVALID；hint 按 code 分流见 sendCatalogWriteError 注）。成功 200 {ok:true}，不触发 settings reload——permissions
 *  键不入 env/settings 链（harness 装配期经 loadPermissions 读文件，新会话生效——mcp/approvals 装配期
 *  语义先例）；GUI 刷新由写内 notify 的 config-changed 帧承担 */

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
  const key = resolveProviderApiKey(name);
  const url = `${entry.baseUrl.replace(/\/+$/, '')}/models`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { headers: key !== undefined ? { authorization: `Bearer ${key}` } : {}, signal: ctrl.signal });
    if (!r.ok) {
      io.send(res, 200, { ok: false, status: r.status });
      return;
    }
    const data = (await r.json().catch(() => null)) as { data?: unknown[] } | null;
    io.send(res, 200, { ok: true, ...(Array.isArray(data?.data) ? { count: data!.data!.length } : {}) });
  } catch (e) {
    io.send(res, 200, { ok: false, error: e instanceof Error ? e.message : String(e) });
  } finally {
    clearTimeout(timer);
  }
}

/** 模型测试请求超时（非流式小请求;推理模型首 token 可能偏慢,30s 足够） */
const MODEL_TEST_TIMEOUT_MS = 30_000;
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

/** POST /settings/providers/model-test（2026-12-11 用户裁定「每个模型测试模型名/上下文大小/JSON 配置/
 *  图片多模态,有问题在 toast 提示第一个异常」）：逐项检查,首个失败即回——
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
  if (list !== 'deny' && list !== 'allow' && list !== 'additionalDirs') {
    io.send(res, 400, { error: 'list must be "deny" | "allow" | "additionalDirs"' });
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
  const root = scope === 'project' ? path.resolve(rootRaw as string) : null; // global 恒忽略 root（定位面）
  try {
    if (op === 'add') addPermission(root, scope, list, body.value);
    else removePermission(root, scope, list, body.value);
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.send(res, 200, { ok: true });
}

/** GET /settings/plugins?root=（2026-10-26 插件面，Settings 页插件清单数据源）：loadEffectivePlugins
 *  两级装载语义的可视化拆解——manifest 必填五元（id/name/version/description）+ 落位与启用态裁决
 *  （source/enabled/platformSupported，装载层只标记不丢弃：platformSupported=false 照常列示供设置页
 *  置灰）+ 装配面摘要（servers=mcpServers 名数组、skillsCount=skills 目录数）+ 设置语义键面
 *  （configSchema 展示说明、config=settings plugins[id].config 原值）与逐插件 warnings。无 root =
 *  仅全局装载（loadEffectivePlugins(undefined) 项目级 settings 缺席——与 /settings·/settings/mcp
 *  「无 root 仅全局面」同裁定）；顶层 warnings = 装载聚合警告单（遮蔽/坏记录/manifest 告警原值） */
export function handlePluginsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : undefined;
  // settings 畸形 JSON/version≠1 时 parseSettingsFile fail-fast 抛错：清单面是尽力而为视图，
  // 不让异常穿透成 500（与 PUT 面「结构化写不越权处置畸形文件」的 409 对称裁量）——回空清单 +
  // 顶层告警点名装载失败（原因随告警透出，设置页 pane 尾可见），零盘上副作用
  let loaded: ReturnType<typeof loadEffectivePlugins>;
  try {
    loaded = loadEffectivePlugins(root);
  } catch (e) {
    io.send(res, 200, { plugins: [], warnings: [`settings 装载失败: ${e instanceof Error ? e.message : String(e)}`] });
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

/** PUT /settings/plugins {root?, id, enabled?, config?}（2026-10-26 插件面，设置页插件开关/配置表单）：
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
 *  写面：记录内合并保留（既有记录深拷贝起步、入场字段覆盖——2026-11-01「保存配置后插件自动关闭」
 *  根修；跨层级的整面语义在装载侧合并）；既有 plugins 键形状坏（非对象）→ 整键重置
 *  （装载面本就告警忽略坏形状，写面不保留垃圾）；id 来自装载面定位，ID_RE（^[a-z0-9]+(-[a-z0-9]+)*$）
 *  已滤 '__proto__' 一类原型键，普通对象赋值安全。原子写（同目录 tmp+rename，T2/T4 同款）；
 *  成功 root 在场时 reloadSettingsChain(root)（plugins 键随 settings 链生效；无 root 无项目锚不
 *  reload——与 raw 全局面裁定同）。IO 失败（写/换名）不经本地捕获——沿 dispatch 500 收口 */
/** 结构化 settings 写面 409 守卫管线单点（D108 收敛，原 handlePluginsPut/handleChannelsPut/
 *  channels handleChannelsSecretPut 三处逐字内联）：读档（缺档放行）→ 注释档 409 引流 raw →
 *  BOM 剥除解析（畸形 409）→ 根非对象 409 → version≠1 409；通过=返回既有根对象（新档补
 *  version:1）。fail 分支由消费方 send——status/error/hint 即原三处逐字面，daemon.test 各 409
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
  const root = typeof rootRaw === 'string' && rootRaw.length > 0 ? path.resolve(rootRaw) : undefined;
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
  // 记录内合并保留(2026-11-01 用户报障「保存配置后插件自动关闭」根修):此前只写入场字段——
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
  writeJsonAtomic(target, JSON.stringify(obj, null, 2) + '\n'); // 原子写单点（catalog/io，D60）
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
 *    直发——engine 不在 ConfigHandlerIo 三面内，仿 handleSunshinePut 的可选尾参注入形）。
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
    io.send(res, 400, { error: 'channels 校验失败,零部分写', warnings });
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
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : undefined;
  const projectRoot = root ?? path.join(os.tmpdir(), newId('agents-empty')); // 统一随机单点(2026-12-08):旧 randomUUID 裸拼退役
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
 *    归一裁定；历史旧位置条目由清单/装载入口的 migrateLegacyAgentsOnce 一次性自动迁入）；frontmatter
 *    枚举越型（isolation/executor）旧路径落 tmp 回读失败 500，现 catalog 枚举守卫 INVALID → 409
 *    （罕见路径语义升级，见映射注）
 *  - delete：catalog removeAgent（rm -rf 条目整目录含同级私有文件；缺失 INVALID）；缺失 INVALID
 *    就地吞作幂等 200（既有契约零变）
 *  - enable/disable（Task 15 新增）：catalog setAgentEnabled（frontmatter enabled 行保序手术 +
 *    写后回环）；条目缺失 → 409（写面只认标准两级——旧位置条目由清单/装载入口一次性迁移收口）
 *  CatalogWriteError 映射（控制器裁定 2026-10-28，理由见 handleMcpOp 注；hint 分流终审修复波二裁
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
  const root = scope === 'project' ? path.resolve(rootRaw as string) : null; // global 恒忽略 root（定位面）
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
        ...(fm.executor !== undefined ? { executor: fm.executor as 'internal-team' | 'external-cli' } : {}),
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
 *  2026-11-04——catalog teamWriteTarget P0 起即 enforce kebab，permissive AGENT_ID_RE 检查会放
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
    // AMENDMENT（ledger 2026-11-04）：id 词法 = 严格 kebab isValidTeamId（harness 单点，与 catalog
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
    // id 词法严格 kebab 同 PUT 守卫（AMENDMENT，ledger 2026-11-04）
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

/** GET /settings/sunx-templates?root=（sunx P2 Task 6，创建弹窗模板挑选数据源——handleTeamsGet 镜像，
 *  形状差异两处：①应答=宽容视图 {entries, warnings} 直落顶层（ruling 4「与 /settings/agents 同形」
 *  指条目+告警的宽容视图两面；无 builtins 键亦不包 view——弹窗消费面零嵌套取用）；②行无 bodyPreview
 *  帽（ruling 2：charter 正文全量随行——弹窗选中即回填全文，预览键零消费面）。catalog listSunxTemplates
 *  单点两级宽容清单（项目遮蔽全局标 shadowed、坏档入 warnings 跳过不抛死——全程宽容口径见 catalog
 *  模块头裁定：模板只影响表单不进装配链）。无 root → root:null 直传（listSunxTemplates 接口原生可空：
 *  项目级整体跳过只列全局——listTeams 同裁定）。只读面无写端点（模板由用户手编文件落盘，GUI 不写） */
export function handleSunxTemplatesGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : null;
  const listing = listSunxTemplates(root);
  io.send(res, 200, {
    entries: listing.entries.map((e) => ({
      id: e.id,
      name: e.name,
      ...(e.description !== undefined ? { description: e.description } : {}),
      charter: e.charter,
      source: e.source,
      shadowed: e.shadowed,
    })),
    warnings: listing.warnings,
  });
}

/** GET /settings/skills 应答行富化形（T6 基形 + Task 25 附加字段，行基形零变化纯附加）：
 *  sourceDir=条目落盘目录（catalog listSkills 链上 SkillEntry 直映）、shadowedBy=同 id 被更高
 *  优先来源遮蔽时的胜者来源名（catalog 链上裁决——harness SkillsGroup 投影不带遮蔽关系，本面
 *  在响应侧富化供 GUI 灰显+角标；正选条目/无法锚定链的行省字段） */
type SkillsGetRow = SkillsGroup['skills'][number] & { sourceDir?: string; shadowedBy?: string; disabled?: boolean };

/** 技能行富化（Task 25，消费 catalog/skills listSkills 单点）：listSkills(anchor) 链上条目按
 *  (source,id) 建表，既有 SkillsGroup 行查表命中即补 sourceDir/shadowedBy（未命中保持原行——
 *  anchor 外的组自然落空）。anchor 语义按视图裁定：
 *  - 常规视图（root 在场）：三组全部锚定 root 链（loadSkillsGrouped 与 listSkills 同一条
 *    priorityChain——project 段组内去重口径亦一致，查表逐行命中）；
 *  - scope=all：跨项目域组各锚各域 root（handler 不重枚举域表，且异域 (source,id) 会与本链
 *    撞键——查错表即配错 sourceDir），故仅 user 组锚当前 root 链：userSkillsDir root 无关恒
 *    查表命中，shadowedBy=当前项目同名 project 技能在场即标（GUI 先见 user 行，标注随行透出；
 *    无 root=无项目上下文=无从遮蔽，整组省字段） */
/** 行停用标注(2026-11-07 技能加载开关,用户裁定「项目标签换开关,默认开启」):settings `disabledSkills`
 *  (逗号分隔绝对路径,SEMANTIC_KEYS 标量槽体系容纳数组语义的形态)命中即 disabled=true——GUI 卡片
 *  开关呈现关态;视图**不滤行**(开关要能拨回来)。落点键=sourceDir 绝对路径(id 跨项目/跨来源撞名) */
function markDisabledSkills(groups: SkillsGroup[]): SkillsGroup[] {
  return groups.map((g) => ({ ...g, skills: g.skills.map((s) => (isSkillDisabled(s.sourceDir) ? { ...s, disabled: true } : s)) }));
}

function enrichSkillsGroups(groups: SkillsGroup[], anchor: string | undefined, sources: ReadonlyArray<SkillsGroup['source']>): SkillsGroup[] {
  if (anchor === undefined) return groups;
  const byKey = new Map(listSkills(anchor).entries.map((e) => [`${e.source}\n${e.id}`, e] as const));
  const wanted = new Set(sources);
  return groups.map((g) => {
    if (!wanted.has(g.source)) return g;
    return {
      ...g,
      skills: g.skills.map((s): SkillsGetRow => {
        const e = byKey.get(`${g.source}\n${s.id}`);
        if (e === undefined) return s;
        return { ...s, sourceDir: e.sourceDir, ...(e.shadowedBy !== undefined ? { shadowedBy: e.shadowedBy } : {}) };
      }),
    };
  });
}

/** GET /settings/skills?root=（G8c T6，Settings 页 Skills 清单数据源）：root 在场 → loadSkillsGrouped
 *  三组固定序（project/user/learned；组内沿装载序去重、跨组不去重——重复 id 是多源同名的事实呈现，
 *  遮蔽裁决属装配面 loadSkills，视图不预裁）。无 root = 仅 user 组（userSkillsDir 全局可扫；
 *  project/learned 均 root 锚定缺席——空组不占位，与 /settings·/settings/mcp「无 root 仅全局面」
 *  同裁定，但 skills 的全局面是 userSkillsDir 而非 userConfigDir 文件）。
 *  Task 25 富化：行补 sourceDir/shadowedBy（见 enrichSkillsGroups——catalog listSkills 消费单点） */
export function handleSkillsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : undefined;
  // scope=all(设置·技能页「项目筛选」视图):user 全局 + 注册项目域全枚举(project 组与 learned
  // 组逐域归属项目名;root 入场仅作当前项目组置首锚——设置页 root 可能为空,枚举不依赖它)
  if (url.searchParams.get('scope') === 'all') {
    const groups: SkillsGroup[] = [loadUserSkillsGroup(), ...loadCrossProjectSkillGroups(root)];
    io.send(res, 200, { groups: markDisabledSkills(enrichSkillsGroups(groups, root, ['user'])) });
    return;
  }
  const groups = enrichSkillsGroups(root !== undefined ? loadSkillsGrouped(root) : [loadUserSkillsGroup()], root, ['project', 'user', 'learned']);
  // learned 行附 body(2026-11-01 用户裁定「学习技能内容原样展示」+「点击正文 学习|更新技能 →
  // 侧栏展开指定技能」):GUI 学习技能页展开行直读原文件(frontmatter+正文,落盘即所见);仅 learned
  // 组附(项目/user 用户资产不含正文投影,量控);读失败不落键(展开面退回 description 渲染)
  for (const g of groups) {
    if (g.source !== 'learned' || root === undefined) continue;
    for (const row of g.skills) {
      const file = skillFileIn(learnedSkillsDir(root), row.id);
      try {
        if (file !== undefined) row.body = fs.readFileSync(file, 'utf8');
      } catch { /* 缺档/读失败:不落键 */ }
    }
  }
  io.send(res, 200, { groups: markDisabledSkills(groups) });
}

/** GET /settings/skills/body?dir=&root=(2026-11-09 用户裁定「点击技能描述弹窗显示 SKILL.md」):dir=清单行
 *  sourceDir;只放行本次枚举(全局+注册项目域+root 链)中出现过的技能目录——不作任意路径读取面 */
export function handleSkillsBodyGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const dir = url.searchParams.get('dir');
  if (dir === null || dir.length === 0) {
    io.send(res, 400, { error: 'dir required' });
    return;
  }
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : undefined;
  const groups = [
    ...enrichSkillsGroups([loadUserSkillsGroup(), ...loadCrossProjectSkillGroups(root)], root, ['user']),
    ...(root !== undefined ? enrichSkillsGroups(loadSkillsGrouped(root), root, ['project', 'user', 'learned']) : []),
  ];
  const want = path.resolve(dir);
  const known = groups.some((g) => g.skills.some((s) => (s as SkillsGetRow).sourceDir !== undefined && path.resolve((s as SkillsGetRow).sourceDir!) === want));
  if (!known) {
    io.send(res, 404, { error: 'unknown skill dir' });
    return;
  }
  const file = skillFileIn(path.dirname(want), path.basename(want));
  if (file === undefined) {
    io.send(res, 404, { error: 'SKILL.md not found' });
    return;
  }
  io.send(res, 200, { body: fs.readFileSync(file, 'utf8') });
}

/** GET /settings/skills/resolve?id=&root=（2026-12-10 用户裁定「保证定位到当前真正生效的文件，
 *  可能存在多个重名 skills」）：技能 chip 点击定位——与装配面 loadSkills 同一优先级链/遮蔽/停用
 *  口径解析实际 SKILL.md/skill.md 绝对路径；重名 id 由链序裁决，停用胜者不再向下兜底。 */
export function handleSkillResolveGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const id = url.searchParams.get('id') ?? '';
  const rootParam = url.searchParams.get('root');
  if (rootParam === null || rootParam.length === 0) {
    io.send(res, 400, { error: 'root required' });
    return;
  }
  io.send(res, 200, resolveEffectiveSkill(path.resolve(rootParam), id));
}

/** POST /settings/skills/rm {root, id}（2026-10-31 学习技能删除面,GUI 学习技能页签/TUI /skills-rm
 *  共用单点）：root 必传(学习根=learnedSkillsDir(root) 工作区锚定);删除原语 removeLearnedSkill
 *  只作用于学习根(id 规范校验防路径逃逸,project/user 用户资产物理不可达)。404=学习根无此 id
 *  (含清理失败);200 {removed:id} */
export async function handleSkillsRemove(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { root?: unknown; id?: unknown } | null;
  if (typeof body?.root !== 'string' || body.root.length === 0) {
    io.send(res, 400, { error: 'root required' });
    return;
  }
  if (typeof body?.id !== 'string' || body.id.length === 0) {
    io.send(res, 400, { error: 'id required' });
    return;
  }
  const r = removeLearnedSkill(path.resolve(body.root), body.id);
  if (r !== 'ok') {
    io.send(res, 404, { error: `no learned skill '${body.id}'` });
    return;
  }
  io.send(res, 200, { removed: body.id });
}

/** GET /settings/memory-stats?root=（G8c T6，Settings 页记忆概览）：root 在场 → memoryStats 主域
 *  只读统计（条数/最近写入，见模块级单点）；无 root = 零值（无项目上下文无记忆面——恒定形态，
 *  不 400：概览页无项目时的空态是合法呈现而非请求形态错）。
 *  sunxDataDir（2026-11-15 sunx P3 Task 3 接线，Task 2 移交清偿）：调用方（daemon 包装层）按
 *  root 反查在座 sunx 会话传入其域目录——统计随域（memoryStats(root, dataDir) 域缝）；缺席=
 *  既有单参推导（standard 字节不变） */
export function handleMemoryStatsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, sunxDataDir?: string): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? path.resolve(rootParam) : undefined;
  io.send(res, 200, root !== undefined ? memoryStats(root, sunxDataDir) : { entries: 0, lastWriteAt: null });
}


/** POST /memory/rm {root, slugs}(G10-C1d):记忆删除(记忆面板多选;root 寻址与 TUI /memory-rm 同形)。
 *  sunxDataDirOf（2026-11-15 终审 Fix 3 域缝，memory-stats 同款）：调用方（daemon 包装层）按 body.root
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
 *  sunxDataDirOf（终审 Fix 3 域缝，同 rm 面）：root 反查在座 sunx 会话域目录——清单随域；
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

/* ---------- 全局规范(2026-11-05 设置页「全局规范」面板):全局 SUNSHINE.md 读写 ----------
 *  跨工作区个人标准文件(~/.sunshinex/SUNSHINE.md,SUNSHINEX_GLOBAL_SUNSHINE 可覆盖所在目录),
 *  路径/读/写单点在 harness/context/loader.ts;此处只做 HTTP 面:GET 原文+路径+存在性,
 *  PUT 原子写回+回声抑制/直发帧由 daemon 包装层注入 notify(写发生在 daemon 进程内) */

/** GET /settings/sunshine → 200 {content, path, exists}(缺失=content 空串+exists false,不 404——编辑器首开即可用) */
export function handleSunshineGet(io: ConfigHandlerIo, res: http.ServerResponse): void {
  const text = readGlobalSunshineText();
  io.send(res, 200, { content: text ?? '', path: globalSunshinePath(), exists: text !== null });
}

/** PUT /settings/sunshine body {content}(string 必填,400;1MB readJson 帽沿用)→ 原子写 → notify(抑制+直发)→ 200 {ok:true} */
export async function handleSunshinePut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, notify?: (file: string) => void): Promise<void> {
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
  writeGlobalSunshine(body.content);
  notify?.(globalSunshinePath());
  io.send(res, 200, { ok: true });
}
