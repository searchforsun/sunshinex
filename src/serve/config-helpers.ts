import * as fs from 'node:fs';
import * as path from 'node:path';
import { probeMcpServer } from '../harness/mcp/client';
import { flattenSettings, loadGlobalSettings, parseSettingsFile } from '../config/settings';
import { parseProvidersSpec } from '../config/providers';
import type { ModelChoice } from '../config/providers';
import type { PermissionsConfig } from '../config/permissions';
import type { McpServerConfig } from '../types';
import { memoryDir } from '../harness/memory/store';
import { userConfigDir, resolveKbEnv } from '../config/env';
import { sunxContainerDir, channelsContainerDir, userSkillsDir, projectSlug } from '../config/data-dir';
import { CONTEXT_WINDOW_DEFAULT, COMPACTION_THRESHOLD_DEFAULT, WAKE_MAX_CHAIN_DEFAULT } from '../config/termination-config';
import { TOOL_OUTPUT_LIMIT_DEFAULT, TOOL_OUTPUT_PREVIEW_DEFAULT } from '../config/tool-output-limits';
import { resolveShellFor } from '../harness/security/sandbox';
import { resolveWebSearchEndpoint } from '../harness/security/websearch-endpoint';
import { msg } from '../i18n';
// upsert frontmatter 面（校验后形态）已随 renderAgentMd 迁入 catalog/agents（Task 6 写面收口）——
// type-only 引用（编译期擦除，运行时零依赖；AGENT_ID_RE 亦已上收 catalog/agents 单点——Task 15
// 依 T6 评审移交消除 catalog→serve 运行时依赖倒置，消费方改从 catalog import）
import type { AgentFrontmatterInput } from '../catalog/agents';
// agents-teams P1 Task 2：members 词法复用 AGENT_ID_RE（成员按 id 引用 agents 注册表——单点不散抄；
// serve→catalog 运行时依赖与 config-handlers 同向，合法）
import { AGENT_ID_RE } from '../catalog/agents';

/** /settings 配置面模块级助手（D31 分域拆分自 daemon.ts，G8c T2-T6 原域）：只读视图的文件级拆解、
 *  effective 判定、mcp 两级遮蔽视图行与单台真探测、agent.md 生成与输入校验、记忆统计——叶子模块，
 *  config-handlers 消费，零 daemon 类依赖。
 */

// ---------- G8c T2：/settings 面模块级助手（只读视图的文件级拆解 + effective 判定 pure fn） ----------

/** 空 permissions 面（坏形/缺级/缺键的统一缺省形态，与 permissions.ts readLevel 的 EMPTY 同构） */
export const EMPTY_PERMISSIONS: PermissionsConfig = { deny: [], allow: [], additionalDirs: [], additionalHosts: [] };

/** 单文件语义槽集（G8c T2 /settings 来源判定）：parse→flatten 的槽键面。缺失/畸形按空——GET 是
 * 只读视图，畸形文件的 fail-fast 属装载链（CLI 入口）职责，daemon 不重复裁决只降级视图 */
export function fileSlots(filePath: string): Set<string> {
  try {
    const doc = parseSettingsFile(filePath);
    if (doc === null) return new Set();
    return new Set(Object.keys(flattenSettings(doc).slots));
  } catch {
    return new Set();
  }
}

/** 单文件 flatten 告警（G8d T5 /settings warnings 透出）：未知/退役键告警面——RawPane 顶部告警
 * 列表数据源。降级风格沿 fileSlots：缺失/畸形按空（GET 只读视图，fail-fast 属装载链） */
export function fileWarnings(filePath: string): string[] {
  try {
    const doc = parseSettingsFile(filePath);
    if (doc === null) return [];
    return flattenSettings(doc).warnings;
  } catch {
    return [];
  }
}

/** 单文件 permissions 键简版读取（G8c T2）：形状校验沿 permissions.ts readLevel 同口径（对象 +
 *  字符串数组槽位），坏形/坏数组按空——daemon 需要两级分立视图而 permissions.ts 只出合并态 */
export function filePermissions(filePath: string): PermissionsConfig {
  try {
    const doc = parseSettingsFile(filePath);
    if (doc === null || doc.permissions === undefined) return EMPTY_PERMISSIONS;
    const raw = doc.permissions;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY_PERMISSIONS;
    const obj = raw as Record<string, unknown>;
    const strArr = (v: unknown): string[] =>
      Array.isArray(v) && v.every((s) => typeof s === 'string') ? (v as string[]) : [];
    return {
      deny: strArr(obj.deny),
      allow: strArr(obj.allow),
      additionalDirs: strArr(obj.additionalDirs),
      additionalHosts: strArr(obj.additionalHosts),
    };
  } catch {
    return EMPTY_PERMISSIONS;
  }
}

/** GET /settings?root= 无 root 时的 providers 面：仅全局文件（loadProviders 需项目 root 定位项目级，
 *  缺 root 不能以空串调之——否则会读 cwd 相对 .sunshinex/settings.json） */
export function globalProvidersOnly(): { choices: ModelChoice[]; warnings: string[] } {
  const filePath = loadGlobalSettings();
  try {
    const doc = parseSettingsFile(filePath);
    return parseProvidersSpec(doc === null ? undefined : doc.providers, filePath);
  } catch {
    return parseProvidersSpec(undefined, filePath); // 畸形按缺级（装载链职责，此处只降级视图）
  }
}

/** PUT /settings/raw 的 mcp 原文验证（G8c T3）——验证口径与装载口径一字不差：严格 JSON.parse
 *  （parseMcpJsonFile 读盘即此口径：注释与 BOM 均不容忍——注释文件会被装载面静默读空成「零服务器」，
 *  放行比报错更糟）+ 根对象 + mcpServers 在场须对象（装载面同门：非对象形态静默回 []，原文编辑面
 *  显式拒）。畸形 throw，message 携带目标路径与原文 reason（→400 面）。 */
export function validateMcpRawContent(content: string, target: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new Error(msg('mcp.raw.parseFailed', { target, reason: err instanceof Error ? err.message : String(err) }));
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(msg('mcp.raw.rootNotObject', { target }));
  }
  const servers = (parsed as Record<string, unknown>)['mcpServers'];
  if (servers !== undefined && (typeof servers !== 'object' || servers === null || Array.isArray(servers))) {
    throw new Error(msg('mcp.raw.serversNotObject', { target }));
  }
}

// ---------- G8c T4：/settings/mcp 面模块级助手（两级遮蔽视图行 + 单台真探测装配） ----------

/** GET /settings/mcp 行：装载面 McpServerConfig 的打码视图——env/headers 均折叠为键名列表（值不回传：
 *  文件本就承载全值，PUT 结构化写全值回写、raw 面另有无打码原文，GET 只供清单呈现）。
 *  transport 归一：装载面缺省条目（无 transport 字段的 stdio）不带该键，视图面统一显形 'stdio' */
export interface McpServerRow {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  /** http/sse 请求头键名列表（值打码——Authorization 等鉴权值不回传） */
  headerKeys: string[];
  enabled?: boolean;
  disabledTools?: string[];
  source: 'project' | 'global';
  shadowed: boolean;
}

export function mcpRow(cfg: McpServerConfig, source: 'project' | 'global', shadowed: boolean): McpServerRow {
  return {
    name: cfg.name,
    transport: cfg.transport ?? 'stdio',
    ...(cfg.command !== undefined ? { command: cfg.command } : {}),
    ...(cfg.args !== undefined ? { args: cfg.args } : {}),
    ...(cfg.url !== undefined ? { url: cfg.url } : {}),
    envKeys: Object.keys(cfg.env ?? {}),
    headerKeys: Object.keys(cfg.headers ?? {}),
    ...(cfg.enabled !== undefined ? { enabled: cfg.enabled } : {}),
    ...(cfg.disabledTools !== undefined ? { disabledTools: cfg.disabledTools } : {}),
    source,
    shadowed,
  };
}

/** 单台 MCP 真探测已归位 harness/mcp/client（CLAUDE §5 @modelcontextprotocol/sdk 收敛单点），原路径再导出 */
export { probeMcpServer };

// ---------- G8c T5：/settings/agents 面模块级助手（agent.md 输入校验；生成器与 AGENT_ID_RE 已迁 catalog/agents） ----------

/** frontmatter 单行词法守卫（agents/teams 两输入面共用单点）：undefined 直过、非串与含换行（会注入伪键，
 *  多行内容属 body 面）即 throw→400 形 */
const frontmatterOneLine = (label: string, v: unknown): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw new Error(`${label} must be a string`);
  if (/\r|\n/.test(v)) throw new Error(`${label} must be single-line (multi-line content belongs in body)`);
  return v;
};

/** upsert frontmatter 输入校验+归一（G8c T5，validateMcpRawContent 同款 throw→400 形态）：name 必填
 *  非空白单行；可选键按需——description/isolation/executor 须单行字符串（frontmatter 是单行 KV 词法，
 *  含换行的值会注入伪键，多行内容属 body 面）；memory 须布尔。name 先行 trim 归一（parseFrontmatterKV
 *  值域 trim，输入面先归一防写后回读的回环比对误报） */
export function parseAgentFrontmatterInput(raw: unknown): AgentFrontmatterInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('frontmatter must be an object with required name');
  }
  const f = raw as Record<string, unknown>;
  if (typeof f.name !== 'string' || f.name.trim().length === 0 || /\r|\n/.test(f.name)) {
    throw new Error('frontmatter.name required (non-empty single-line string)');
  }
  const oneLine = frontmatterOneLine;
  const description = oneLine('frontmatter.description', f.description);
  const isolation = oneLine('frontmatter.isolation', f.isolation);
  const executor = oneLine('frontmatter.executor', f.executor);
  const model = oneLine('frontmatter.model', f.model);
  const effort = oneLine('frontmatter.effort', f.effort);
  if (f.memory !== undefined && typeof f.memory !== 'boolean') {
    throw new Error('frontmatter.memory must be a boolean');
  }
  return {
    name: f.name.trim(),
    ...(description !== undefined ? { description } : {}),
    ...(f.memory === true ? { memory: true } : {}),
    ...(isolation !== undefined ? { isolation } : {}),
    ...(executor !== undefined ? { executor } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(f.enabled === false ? { enabled: false } : {}),
  };
}

/** teams upsert frontmatter 输入校验+归一（agents-teams P1 Task 2，parseAgentFrontmatterInput 同款
 *  throw→400 形态）：name 必填非空白单行（先行 trim 归一——parseFrontmatterKV 值域 trim，输入面先
 *  归一防写后回读的回环比对误报）；description/version/lead 可选单行字符串（frontmatter 是单行 KV
 *  词法，含换行的值会注入伪键，多行内容属 body 面）；enabled 可选布尔；members **必填**非空数组、
 *  逐项 string 且匹配 agent-id 词法（AGENT_ID_RE 单点——成员按 id 引用 agents 注册表；逐项 trim 去
 *  空白、大小写留原样——归一/去重/lead∈members 交 catalog upsertTeam 层，本面只守词法形状）。
 *  id 词法不在本面：PUT/body 入口 isValidTeamId 严格 kebab 守卫（catalog
 *  teamWriteTarget P0 起即 enforce kebab，入口同口径防坏 id 漏到 409） */
export interface TeamFrontmatterInput {
  name: string;
  description?: string;
  version?: string;
  members: string[];
  lead?: string;
  enabled?: boolean;
}

export function parseTeamFrontmatterInput(raw: unknown): TeamFrontmatterInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('frontmatter must be an object with required name and members');
  }
  const f = raw as Record<string, unknown>;
  if (typeof f.name !== 'string' || f.name.trim().length === 0 || /\r|\n/.test(f.name)) {
    throw new Error('frontmatter.name required (non-empty single-line string)');
  }
  const oneLine = frontmatterOneLine;
  const description = oneLine('frontmatter.description', f.description);
  const version = oneLine('frontmatter.version', f.version);
  const lead = oneLine('frontmatter.lead', f.lead);
  if (!Array.isArray(f.members) || f.members.length === 0) {
    throw new Error('frontmatter.members required (non-empty array of agent ids)');
  }
  const members: string[] = [];
  for (const m of f.members) {
    const id = typeof m === 'string' ? m.trim() : '';
    if (!AGENT_ID_RE.test(id)) {
      throw new Error(`frontmatter.members items must match ${AGENT_ID_RE.source} (agent ids)`);
    }
    members.push(id);
  }
  if (f.enabled !== undefined && typeof f.enabled !== 'boolean') {
    throw new Error('frontmatter.enabled must be a boolean');
  }
  return {
    name: f.name.trim(),
    members,
    ...(description !== undefined ? { description } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(lead !== undefined ? { lead } : {}),
    ...(f.enabled !== undefined ? { enabled: f.enabled } : {}),
  };
}

/** 设置项默认实际值（source=default 时的展示/生效真实值；路径取当前运行环境绝对路径）。
 *  null = 无固定默认值（空白语义项由控制面展示「跟随主对话/主模型」等语义）。 */
export function defaultSettingValue(key: string, env: NodeJS.ProcessEnv = process.env, root?: string): string | null {
  switch (key) {
    case 'language':
      return 'en';
    case 'contextWindow':
      return String(CONTEXT_WINDOW_DEFAULT);
    case 'compactionThreshold':
      return String(COMPACTION_THRESHOLD_DEFAULT);
    case 'toolOutputLimit':
      return String(TOOL_OUTPUT_LIMIT_DEFAULT);
    case 'toolOutputPreview':
      return String(TOOL_OUTPUT_PREVIEW_DEFAULT);
    case 'maxSteps':
      return '400';
    case 'maxLoopIterations':
      return '200';
    case 'maxGraphNodes':
      return '1000';
    case 'maxWakeChain':
      return String(WAKE_MAX_CHAIN_DEFAULT);
    case 'maxTokens':
    case 'subagentTokenCap':
    case 'teamTokenCap':
      return '0';
    case 'autoMemory':
    case 'learnedSkills':
    case 'agentTeams':
      return 'on';
    case 'terminalDock':
    case 'voiceInput':
    case 'readFence':
    case 'networkPolicy':
      return 'off';
    case 'sandbox':
      return 'on';
    case 'isolation':
      return 'auto';
    case 'kbBackend':
      return 'local-json';
    case 'websearchProvider':
      return 'bing-html';
    case 'learnedSkillLimit':
      return '50';
    case 'memoryIdleKickMs':
      return '300000';
    case 'stepDigestMaxSteps':
      return '20';
    case 'stepDigestItemChars':
      return '120';
    case 'stepDigestTotalChars':
      return '1500';
    case 'archiveRetentionDays':
      return '30';
    case 'projectsDir':
      return path.join(userConfigDir(), 'projects');
    case 'sunxDir':
      return sunxContainerDir();
    case 'channelsDir':
      return channelsContainerDir();
    case 'userSkillsDir':
      return userSkillsDir();
    case 'globalAgents':
      return userConfigDir();
    case 'shell':
      return resolveShellFor(process.platform, env).file;
    case 'kbDataDir': {
      const dataOverride = env.SUNSHINEX_DATA_DIR;
      if (dataOverride !== undefined && dataOverride.length > 0) return path.join(path.resolve(dataOverride), 'kb');
      const projectsOverride = env.SUNSHINEX_PROJECTS_DIR;
      const base = projectsOverride !== undefined && projectsOverride.length > 0 ? path.resolve(projectsOverride) : path.join(userConfigDir(), 'projects');
      return path.join(base, projectSlug(root ?? process.cwd()), 'data', 'kb');
    }
    case 'embeddingBaseUrl':
      return resolveKbEnv(env).embeddingBaseUrl ?? null;
    case 'embeddingModel':
      return resolveKbEnv(env).embeddingModel ?? null;
    case 'websearchEndpoint':
      return resolveWebSearchEndpoint(env);
    default:
      return null;
  }
}

/** /settings keys 行（G8c T2 effective 判定 pure fn）：
 *  - 槽在 env 且非自填 → 'env'+envOverride（真导出恒最优先，GUI 禁编+徽标）
 *  - 槽在 env 且自填 → root 项目文件有值 'project'、否则全局文件有值 'global'、否则 'env' 不带
 *    envOverride（窄缝：链来自其他 root 的项目文件，本视图无从归因，只能如实报 env 面值）
 *  - 槽缺 → 文件链同判定（project/global），都无 → 'default'；default 行 value 落该项默认实际值
 *    （GUI 按实际值渲染，不依赖占位提示）；文件有值但未装载的窄缝仍如实 value=null */
export function effectiveKeyRow(
  key: string,
  slot: string,
  selfFilled: ReadonlySet<string>,
  projectSlots: ReadonlySet<string>,
  globalSlots: ReadonlySet<string>,
  env: NodeJS.ProcessEnv = process.env,
  root?: string,
): { key: string; value: string | null; source: 'env' | 'project' | 'global' | 'default'; envOverride: boolean } {
  // 显式导出环境变量（非装载链自填）恒最优先；其余按所选根的有效 env 归因（项目文件 > 全局文件 > 缺省）
  if (process.env[slot] !== undefined && !selfFilled.has(slot)) {
    return { key, value: process.env[slot] ?? null, source: 'env', envOverride: true };
  }
  const value = env[slot];
  if (projectSlots.has(slot)) return { key, value: value ?? null, source: 'project', envOverride: false };
  if (globalSlots.has(slot)) return { key, value: value ?? null, source: 'global', envOverride: false };
  if (value !== undefined) return { key, value, source: 'env', envOverride: false };
  return { key, value: defaultSettingValue(key, env, root), source: 'default', envOverride: false };
}

// ---------- G8c T6：/settings/skills + /settings/memory-stats 面模块级助手 ----------

/** GET /settings/memory-stats 统计（G8c T6）：主域记忆目录（memoryDir 单点）只读扫描。
 *  记录文件口径 = 主目录直属 .md 且非派生索引 MEMORY.md（agents/ 子智能体子树与 .bak-* 快照目录
 *  不是主域记录，isFile 天然排除）；entries=记录文件数，lastWriteAt=最大 mtimeMs（无记录 →
 *  {entries:0, lastWriteAt:null}）。
 *  dataDir（可选注入持久化域目录）——随域统计（sunx
 *  会话记忆在 ~/.sunshinex/sunx/<jid>/data/memory）；缺席=resolveDataDir(root) 既有推导（逐字节同今日）。
 *  只读面不走 MemoryStore 构造（其 mkdirSync 副作用会让 GET 建目录）——与 list() 的口径差异：
 *  坏记录（frontmatter 畸形）按文件计——stats 是盘面概览非解析视图；枚举与 stat 间的竞态移除
 *  按已计不重扫（概览面尽力而为，同 loadSkillsFrom 姿态） */
export function memoryStats(root: string, dataDir?: string): { entries: number; lastWriteAt: number | null } {
  const dir = memoryDir(root, dataDir);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { entries: 0, lastWriteAt: null }; // 目录不存在/不可读 = 零值（从未写过记忆的合法态）
  }
  let count = 0;
  let last: number | null = null;
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.md') || e.name === 'MEMORY.md') continue;
    count += 1;
    try {
      const mtimeMs = fs.statSync(path.join(dir, e.name)).mtimeMs;
      if (last === null || mtimeMs > last) last = mtimeMs;
    } catch {
      // 枚举与 stat 之间被移除：条目已计（竞态窗口的概览，不回滚重扫）
    }
  }
  return { entries: count, lastWriteAt: last };
}
