import * as fs from 'fs';
import * as path from 'path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { userConfigDir } from './env';
import { msg, setLanguage, parseLanguage, userNotice, type MessageKey } from '../i18n';

/**
 * 语义键 → SUNSHINEX_* 环境槽映射表（全仓唯一权威）。
 * - 密钥内联（密钥语义键各归其位）：providers 条目 apiKey / channels
 *   条目 secret / embedding·websearch 密钥语义键(embeddingApiKey/websearchApiKey)各自承载,settings.json
 *   的 env 透传分组**完全退役**（原 env 块机制不再解析——语义键 + 真实环境变量两条路保留）。
 * - SUNSHINEX_DATA_DIR 亦不进本表：它是「整目录直指」的**开发与测试专用**重定向口（测试钉数据目录、CI 隔离运行时数据），
 *   留在用户配置面即诱导误用（多工作区共用一份 sessions/memory/runs/skills，记忆索引还会跨项目注入提示词），
 *   故只保留在环境变量面；用户级换盘一律走 projectsDir。
 * - model/baseUrl/modelSmall/modelMedium/modelLarge 五键与任何未知键同判（flatten 出通用未知键告警、
 *   不落槽）：providers 列表成为模型配置唯一事实源。SUNSHINEX_MODEL 系与 SUNSHINEX_BASE_URL 槽保留——
 *   无 providers 的用户直 export 环境变量仍被 buildModel/OpenAIAdapter 读取（单模型形态）。
 * - 其余全部 SUNSHINEX_* 配置变量均语义化（含 shell 逃生口、全局约定覆盖与记忆管线参数）：settings.json 是配置的正名，环境变量不是配置的替代形态。
 */
export const SEMANTIC_KEYS: Readonly<Record<string, string>> = {
  tier: 'SUNSHINEX_TIER',
  reasoningEffort: 'SUNSHINEX_REASONING_EFFORT',
  // 子智能体模型/思考强度覆写(2026-12-17):留空=跟随主对话(主模型+主会话思考强度)
  subagentModel: 'SUNSHINEX_SUBAGENT_MODEL',
  subagentReasoningEffort: 'SUNSHINEX_SUBAGENT_REASONING_EFFORT',
  language: 'SUNSHINEX_LANGUAGE',
  contextWindow: 'SUNSHINEX_CONTEXT_WINDOW',
  compactionThreshold: 'SUNSHINEX_COMPACTION_THRESHOLD',
  // 工具输出截断阈值：单次工具输出字符上限 / 截断预览保留字符数（设置·上下文与限额）
  toolOutputLimit: 'SUNSHINEX_TOOL_OUTPUT_LIMIT',
  toolOutputPreview: 'SUNSHINEX_TOOL_OUTPUT_PREVIEW',
  autoMemory: 'SUNSHINEX_AUTO_MEMORY',
  agentTeams: 'SUNSHINEX_AGENT_TEAMS',
  learnedSkills: 'SUNSHINEX_LEARNED_SKILLS',
  // 终端下栏(终端 dock):on/off——主对话 composer 下方内嵌终端面板的显能开关
  // (off=入口按钮不渲染;GUI 设置·通用面 ON_OFF select 读写)
  terminalDock: 'SUNSHINEX_TERMINAL_DOCK',
  // 停用技能清单(技能加载开关):值为逗号分隔的技能目录绝对路径——id 跨项目/跨来源
  // 撞名,项目名/来源名亦不足以定位唯一技能,绝对路径才是唯一落点(settings 设置·技能页卡片开关读写)
  disabledSkills: 'SUNSHINEX_DISABLED_SKILLS',
  learnedSkillLimit: 'SUNSHINEX_LEARNED_SKILL_LIMIT',
  memoryIdleKickMs: 'SUNSHINEX_MEMORY_IDLE_KICK_MS',
  stepDigestMaxSteps: 'SUNSHINEX_MEMORY_STEP_DIGEST_MAX_STEPS',
  stepDigestItemChars: 'SUNSHINEX_MEMORY_STEP_DIGEST_ITEM_CHARS',
  stepDigestTotalChars: 'SUNSHINEX_MEMORY_STEP_DIGEST_TOTAL_CHARS',
  maxSteps: 'SUNSHINEX_MAX_STEPS',
  // 归档保留天数(归档保留期):归档超 N 天的会话由 daemon 每日清扫
  // (serve/retention.ts 单点);两级语义——未设=30(缺省启用),0=显式永不清理
  archiveRetentionDays: 'SUNSHINEX_ARCHIVE_RETENTION_DAYS',
  maxLoopIterations: 'SUNSHINEX_MAX_LOOP_ITERATIONS',
  maxGraphNodes: 'SUNSHINEX_MAX_GRAPH_NODES',
  // 连续自动唤醒上限(2026-12-21):两次用户消息之间 WakeController 自动续跑轮数上限——触顶停链
  // (notice「auto-wake limit reached」),用户消息归零;消费点两宿主构造+提示词告知行
  maxWakeChain: 'SUNSHINEX_MAX_WAKE_CHAIN',
  maxTokens: 'SUNSHINEX_MAX_TOKENS',
  subagentTokenCap: 'SUNSHINEX_SUBAGENT_TOKEN_CAP',
  teamTokenCap: 'SUNSHINEX_TEAM_TOKEN_CAP',
  shell: 'SUNSHINEX_SHELL',
  globalAgents: 'SUNSHINEX_GLOBAL_AGENTS',
  kbBackend: 'SUNSHINEX_KB_BACKEND',
  kbDataDir: 'SUNSHINEX_KB_DATA_DIR',
  projectsDir: 'SUNSHINEX_PROJECTS_DIR',
  userSkillsDir: 'SUNSHINEX_USER_SKILLS_DIR',
  // Sunx 持久化域容器目录:一 Sunx 一域(sunxDomainDir 单点拼),缺省
  // ~/.sunshinex/sunx/——显式覆盖=装载链写槽,daemon 装载后新建 Sunx 落新容器(既有域不迁移)
  sunxDir: 'SUNSHINEX_SUNX_DIR',
  // 通道持久化容器目录(路径设置页可配):一聊天一域
  // (channelChatDomainDir 单点拼,channelsContainerDir 读槽),缺省 ~/.sunshinex/channels/——
  // 显式覆盖对新建聊天域生效(既有域不迁移,与 sunxDir 同纪律)
  channelsDir: 'SUNSHINEX_CHANNELS_DIR',
  embeddingBaseUrl: 'SUNSHINEX_EMBEDDING_BASE_URL',
  embeddingModel: 'SUNSHINEX_EMBEDDING_MODEL',
  // 语音输入总开关(缺省不开启):on=输入框显示语音按钮——但生效还需 voiceModels 结构化键
  // 存在 enabled 条目(无任何语音模型配置=开关强制关,GUI 面禁用+daemon 兜底双闸)。STT 端点
  // 清单=voiceModels 结构化键(config/voice-models.ts 形状裁决),取代退役的
  // transcribeProvider/transcribeModel 两键(2026-12-17 裁定:删除即无痕,旧键自 settings.json
  // 消失后与任何未知键同判=flatten 未知键告警)
  voiceInput: 'SUNSHINEX_VOICE_INPUT',
  websearchProvider: 'SUNSHINEX_WEBSEARCH_PROVIDER',
  websearchEndpoint: 'SUNSHINEX_WEBSEARCH_ENDPOINT',
  websearchApiKey: 'SUNSHINEX_BING_API_KEY',
  embeddingApiKey: 'SUNSHINEX_EMBEDDING_API_KEY',
  readFence: 'SUNSHINEX_READ_FENCE',
  sandbox: 'SUNSHINEX_SANDBOX',
  isolation: 'SUNSHINEX_ISOLATION',
  // exec 网络出站策略总闸(2026-12-21 隔离路线 3):opt-in 红线——仅 'on' 启用(启用后 exec 子进程
  // 出站经本地过滤代理按白名单放行:loopback + 缺省注册表 + permissions.additionalHosts);
  // 其余值含缺席一律关(缺省零行为);消费面在 harness/security/chain 链集成
  networkPolicy: 'SUNSHINEX_NETWORK_POLICY',
};

/** settings.json 解析产物：semantic=根级语义键原始值（形状裁决留给 flattenSettings）。env 透传分组
 *  已完全退役——解析遇到 env 键按未知顶层键忽略 */
interface SettingsDoc {
  semantic: Record<string, unknown>;
  /** permissions 结构化语义键原值（spec 5.2）：形状裁决在 config/permissions.ts，不经 flatten/env 槽 */
  permissions?: unknown;
  /** providers 结构化语义键原值（多源多模型清单，/model 选择卡数据源）：形状裁决在 config/providers.ts，不经 flatten/env 槽 */
  providers?: unknown;
  /** plugins 结构化语义键原值（插件启用态与 config，两级装载合并见 config/plugins.ts）：形状裁决在 config/plugins.ts，不经 flatten/env 槽 */
  plugins?: unknown;
  /** imageHistoryLimit 结构化语义键原值（图片历史渲染半径，spec §3.2）：形状裁决在 config/image-history.ts，不经 flatten/env 槽 */
  imageHistoryLimit?: unknown;
  /** mcpApprovals/mcpDenied 结构化语义键原值（项目 MCP 批准阀账本，键=projectSlug(root)→名单，读写单点 catalog/approvals.ts）：形状裁决在 approvals 模块，不经 flatten/env 槽 */
  mcpApprovals?: unknown;
  mcpDenied?: unknown;
  /** channels 结构化语义键原值（声明性通道配置，spec 2026-11-21-channels §4 存储总览 1）：形状裁决在
   *  config/channels.ts，不经 flatten/env 槽；**全局豁免**——项目级整键忽略（通道是 daemon 主动外连的
   *  执行面，项目档定义通道=克隆仓库注入外连目标的供应链攻击面），装载恒走全局档（loadChannels 单点） */
  channels?: unknown;
  /** voiceModels 结构化语义键原值（语音输入 STT 端点清单，取代退役的 transcribeProvider/
   *  transcribeModel）：形状裁决在 config/voice-models.ts，不经 flatten/env 槽 */
  voiceModels?: unknown;
  /** externalAgents 结构化语义键原值（本机外置编码智能体清单）：形状裁决在 config/external-agents.ts，
   *  不经 flatten/env 槽；**全局豁免**——项目级整键忽略（channels 同裁定：项目档声明本机命令=克隆仓库
   *  注入任意命令执行的供应链攻击面），装载恒走全局档（loadExternalAgents 单点） */
  externalAgents?: unknown;
}

/**
 * 剥注释文本：剥掉 JSONC 注释（行注释 `//`、跨行块注释）并容忍 UTF-8 BOM（导出供 daemon 测试
 * 复验注释保留式手术写产物;行为同 parseSettingsFile 内口径）。
 * 为什么容忍：MANUAL.md 的配置模板自带解释性注释（模板以 jsonc 呈现），解析口径必须与模板一致——
 * 否则「照抄模板」等于「启动即失败」，用户拿到的是一个位置坐标齐全却毫无头绪的开始。
 * 为什么逐字符状态机而不是正则：`//` 在字符串里是普通字符，baseUrl 的 `https://…` 首当其冲，
 * 正则剥离会把 URL 拦腰截断（静默改值比报错更糟）；同时须处理转义引号防提前收串。
 * 块注释按原样吞掉但保留其跨行数，使 JSON.parse 报错行号仍指向用户文件里的真实位置。
 * 尾随逗号不在容忍之列：仍按严格 JSON 报错（既有钉子用例覆盖），口径见 MANUAL.md。
 */
export function stripJsonComments(input: string): string {
  const src = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input; // 记事本另存为 UTF-8 会带 BOM
  let out = '';
  let i = 0;
  let inString = false;
  while (i < src.length) {
    const ch = src[i]!;
    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) {
        out += src[i + 1]!; // 转义序列整体带过：防 \" 提前收串后把后续 // 误判为注释
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i += 1; // 行注释吃到行尾；换行本身留给解析器
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2; // 未闭合块注释吞到文末：截断后由 JSON.parse 如实报错
      for (const c of src.slice(i, stop)) if (c === '\n') out += '\n';
      i = stop;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** settings 装载 fail-fast 错误码：畸形 JSON / 根非对象 / version 非 1。 */
export type SettingsErrorCode = 'parseFailed' | 'rootNotObject' | 'unsupportedVersion';

/** 错误码 → 词库键单点（显示面按当前语言渲染；en 值即 message 英文规范串）。 */
const SETTINGS_ERROR_KEYS = {
  parseFailed: 'settings.load.error.parseFailed',
  rootNotObject: 'settings.load.error.rootNotObject',
  unsupportedVersion: 'settings.load.error.unsupportedVersion',
} as const satisfies Record<SettingsErrorCode, MessageKey>;

/**
 * settings 装载 fail-fast 结构化错误（settings 错误域契约）：
 * - code + params 为机器契约：显示面按 code 取词库键随当前语言渲染，调用方按 code 分类；
 * - message = 词库 en 通道规范串（语言无关）：daemon PUT /settings/raw 400 回执与
 *   reloadSettingsChain 日志面原样消费（含文件路径与解析原因/版本号，信息量同旧中文串）；
 * - instanceof Error 兼容保持（既有 catch 面零改动）。
 */
export class SettingsError extends Error {
  readonly code: SettingsErrorCode;
  readonly params: Readonly<Record<string, string>>;

  constructor(code: 'parseFailed', params: { filePath: string; reason: string });
  constructor(code: 'rootNotObject', params: { filePath: string });
  constructor(code: 'unsupportedVersion', params: { filePath: string; version: string });
  constructor(code: SettingsErrorCode, params: Readonly<Record<string, string>>) {
    super(userNotice(SETTINGS_ERROR_KEYS[code], params).text);
    this.name = 'SettingsError';
    this.code = code;
    this.params = params;
  }
}

/**
 * 解析单个 settings.json（D7 容错三态 + D8 版本守卫）：
 * - 文件缺失返回 null 静默跳过（没配就是没配，不是错误）
 * - 注释/BOM/尾随逗号口径见 stripJsonComments
 * - 畸形 JSON / 根非对象 / version 非 1 一律 fail-fast 抛 SettingsError（code+params 结构化契约；
 *   message 为词库 en 规范串且携带文件路径，入口层原样透出即可定位）
 */
export function parseSettingsFile(filePath: string): SettingsDoc | null {
  if (!fs.existsSync(filePath)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonComments(fs.readFileSync(filePath, 'utf8')));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new SettingsError('parseFailed', { filePath, reason });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SettingsError('rootNotObject', { filePath });
  }
  const root = parsed as Record<string, unknown>;
  const version = root['version'] ?? 1;
  if (version !== 1) {
    throw new SettingsError('unsupportedVersion', { filePath, version: JSON.stringify(version) });
  }
  const semantic: Record<string, unknown> = {};
  let permissions: unknown = undefined;
  let providers: unknown = undefined;
  let plugins: unknown = undefined;
  let imageHistoryLimit: unknown = undefined;
  let mcpApprovals: unknown = undefined;
  let mcpDenied: unknown = undefined;
  let channels: unknown = undefined;
  let voiceModels: unknown = undefined;
  let externalAgents: unknown = undefined;
  for (const [key, value] of Object.entries(root)) {
    if (key === 'version') continue;
    if (key === 'permissions') {
      permissions = root[key] as unknown;
      continue;
    }
    if (key === 'providers') {
      providers = root[key] as unknown;
      continue;
    }
    if (key === 'plugins') {
      plugins = root[key] as unknown;
      continue;
    }
    if (key === 'imageHistoryLimit') {
      imageHistoryLimit = root[key] as unknown;
      continue;
    }
    if (key === 'mcpApprovals') {
      mcpApprovals = root[key] as unknown;
      continue;
    }
    if (key === 'mcpDenied') {
      mcpDenied = root[key] as unknown;
      continue;
    }
    if (key === 'channels') {
      channels = root[key] as unknown;
      continue;
    }
    if (key === 'voiceModels') {
      voiceModels = root[key] as unknown;
      continue;
    }
    if (key === 'externalAgents') {
      externalAgents = root[key] as unknown;
      continue;
    }
    semantic[key] = value;
  }
  return { semantic, permissions, providers, plugins, imageHistoryLimit, mcpApprovals, mcpDenied, channels, voiceModels, externalAgents };
}

interface FlattenResult {
  /** 展平后的 SUNSHINEX_* 槽值表（未落 process.env，仅数据） */
  slots: Record<string, string>;
  warnings: string[];
}

/**
 * 展平：语义键按映射表落槽（env 透传分组退役口径见文件头注）。
 * - 槽值统一 String() 归一：contextWindow 数字与数字字符串等价，process.env 是字符串世界。
 * - 未知语义键 / 值类型非 string|number：告警并忽略，不致命；stderr 输出属入口层职责，本层只产出数据。
 * - 空串（或纯空白）等价未配置：模板可用空串占位而不改变行为。
 */
export function flattenSettings(doc: SettingsDoc): FlattenResult {
  const slots: Record<string, string> = {};
  const warnings: string[] = [];
  for (const [key, value] of Object.entries(doc.semantic)) {
    const slot = SEMANTIC_KEYS[key];
    if (slot === undefined) {
      // 未知键（含历史退役键）：通用未知键告警、不落槽
      warnings.push(`settings: 未知语义键 "${key}"，已忽略`);
      continue;
    }
    if (typeof value !== 'string' && typeof value !== 'number') {
      warnings.push(`settings: 语义键 "${key}" 值类型须为 string/number，收到 ${typeof value}，已忽略`);
      continue;
    }
    const normalized = String(value);
    if (normalized.trim() === '') continue; // 空串等价未配置（模板占位安全）
    slots[slot] = normalized;
  }
  return { slots, warnings };
}

interface ApplyResult {
  /** 实际写入 process.env 的槽位数（只填缺省语义下的真实写入计数） */
  loaded: number;
  warnings: string[];
}

/** 本进程装载链自填的 SUNSHINEX_* 槽登记（G8c T2 /settings 来源分层的判据）：applySettings 只填
 *  缺省槽时单点登记——「槽在 env 但非自填」即真导出环境变量（恒最优先，GUI 禁编+徽标）；自填即
 *  来自文件链（项目/全局级可编辑）。daemon 不自行调链（CLI 入口先跑、daemon 继承其 env），本登记
 *  因此覆盖链的所有跑法：无论谁调 applySettings，登记面同一。 */
const selfFilledSlots = new Set<string>();

/** 本进程经装载链自填的槽名快照（只读视图；PUT /settings 重载链以此为清除清单） */
export function getSelfFilledSlots(): readonly string[] {
  return [...selfFilledSlots];
}

/** 清空自填登记：PUT /settings 成功后重载链前的清场步骤（删 env 槽 + 清集 → applySettings 按新
 *  文件态重登记）。清集必须在删槽之后、重装之前——否则已删槽的陈旧登记会让下次重载误删真导出值。 */
export function resetSelfFilledSlots(): void {
  selfFilledSlots.clear();
}

/** 文本是否含 JSONC 注释（G8c T2 PUT /settings 的 409 判据）：与 stripJsonComments 同一状态机口径
 *  （raw !== stripped），BOM 不误报（先剥 BOM 再比对）。含注释文件的结构化写走 surgicalSettingsUpdate
 *  （注释保留式逐行手术），本函数仍是不支持形态（多行值等）回退 409 引流 raw 编辑面的判定单点。 */
export function hasJsonComments(text: string): boolean {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return stripJsonComments(src) !== src;
}

/**
 * 注释保留式结构化改写（设置自动保存轮）：带 JSONC 注释的 settings 文本上做逐行手术——只动
 * updates 指名的根级键，行尾注释/缩进/空行/其余键原样保留。设计域：语义键值恒为单行标量
 * （string/number，updates 校验面保证；多行/对象/数组值不在域内 → 返回 null，调用方回退 409）。
 * - 改值：定位根级键行，重写「键: 值」段，行尾逗号与注释逐字保留；
 * - 删值（null）：整行移除，随后的逗号修整遍清掉悬挂逗号（严格 JSON 本就禁尾随逗号，剥之恒安全）；
 * - 增值：根 `{` 行后插入新键行（尾随逗号由修整遍兜底）。
 * 产出一律经 JSON.parse(剥注释) 复验：不可解析或未触及键值漂移 → 返回 null（调用方 409，零盘上副作用）。
 * BOM 原样保真；行注释 `//` 与跨行块注释状态机口径与 stripJsonComments 一致。
 */
/** 结构化改写管线单点（D60 批B1：serve handleSettingsPut 与 CLI settings setCmd 共用，此前近乎逐行
 *  两份复制）：raw（null=新档）+ 键值变更 → 含注释走注释保留式手术（不支持形态=失败）；否则 BOM
 *  容忍解析 + 根形态 + version 守卫（新档补 version:1）→ 键手术（null=delete）→ 产出目标文件全文
 *  （2-space + 尾换行）。零 IO 零呈现：落盘归调用方（writeJsonAtomic），失败呈现各表其面（HTTP 409
 *  文案 / CLI 双语 error 行），reason 枚举承载分域。 */
type SettingsSurgeryResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'comments-unsupported' | 'invalid-json' | 'root-not-object' | 'unsupported-version'; detail?: string };

export function applySettingsUpdates(
  raw: string | null,
  updates: Record<string, string | number | null>,
): SettingsSurgeryResult {
  if (raw !== null && hasJsonComments(raw)) {
    const patched = surgicalSettingsUpdate(raw, updates);
    if (patched === null) return { ok: false, reason: 'comments-unsupported' };
    return { ok: true, text: patched };
  }
  let obj: Record<string, unknown>;
  if (raw === null) {
    obj = { version: 1 };
  } else {
    let parsedRoot: unknown;
    try {
      parsedRoot = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); // BOM 容忍（与 parseSettingsFile 同口径）
    } catch (err) {
      return { ok: false, reason: 'invalid-json', detail: err instanceof Error ? err.message : String(err) };
    }
    if (typeof parsedRoot !== 'object' || parsedRoot === null || Array.isArray(parsedRoot)) {
      return { ok: false, reason: 'root-not-object' };
    }
    obj = parsedRoot as Record<string, unknown>;
    if ((obj['version'] ?? 1) !== 1) {
      return { ok: false, reason: 'unsupported-version', detail: JSON.stringify(obj['version'] ?? 1) };
    }
  }
  for (const [key, value] of Object.entries(updates)) {
    if (value === null) delete obj[key];
    else obj[key] = value;
  }
  return { ok: true, text: JSON.stringify(obj, null, 2) + '\n' };
}

export function surgicalSettingsUpdate(
  raw: string,
  updates: Record<string, string | number | null>,
): string | null {
  const bom = raw.charCodeAt(0) === 0xfeff;
  const src = bom ? raw.slice(1) : raw;
  const lines = src.split('\n');
  const pending: Record<string, string | number | null> = { ...updates };
  const out: string[] = [];
  let depth = 0; // 未闭合 '{' 计数:根对象开括号后 =1,根级键行即 depth 1(嵌套对象/数组元素 ≥2)
  let inString = false;
  let inBlock = false;
  let rootOpenLine = -1; // 根 `{` 所在行(插入新键锚点;要求 `{` 独占一行——单行对象不支持 → null)

  /** 行内字符扫描:维护 inString/inBlock/depth;返回值段信息(仅根级键行有意义) */
  const scanLine = (
    line: string,
  ): { key: string; prefix: string; hadComma: boolean; suffix: string } | { nested: true } | null => {
    let i = 0;
    let key: string | null = null;
    let colon = -1;
    while (i < line.length) {
      const ch = line[i]!;
      if (inBlock) {
        if (ch === '*' && line[i + 1] === '/') {
          inBlock = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (inString) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === '"') inString = false;
        i += 1;
        continue;
      }
      if (ch === '/' && line[i + 1] === '/') return key === null ? null : { key, prefix: line.slice(0, colon < 0 ? i : colon), hadComma: false, suffix: line.slice(colon < 0 ? i : i) };
      if (ch === '/' && line[i + 1] === '*') {
        inBlock = true;
        i += 2;
        continue;
      }
      if (ch === '"') {
        // 根级字符串:可能是键(后随 ':')——收键串
        if (depth === 1 && key === null) {
          let j = i + 1;
          while (j < line.length && line[j] !== '"') {
            if (line[j] === '\\') j += 1;
            j += 1;
          }
          if (j >= line.length) return null; // 键串未闭合(畸形)→ 交由复验/409
          let k = j + 1;
          while (k < line.length && (line[k] === ' ' || line[k] === '\t')) k += 1;
          if (line[k] === ':') {
            key = line.slice(i + 1, j);
            let m = k + 1;
            while (m < line.length && (line[m] === ' ' || line[m] === '\t')) m += 1;
            colon = m; // 前缀含冒号后空白:重建行保持原「键: 值」间距样式
            i = m;
            continue;
          }
        }
        inString = true;
        i += 1;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      i += 1;
    }
    return key === null ? null : { key, prefix: line.slice(0, colon), hadComma: false, suffix: '' };
  };

  /** 值段解析:自 colon 起扫标量值(string/number/true/false/null),返回 [值尾, 其后是否有逗号];
   *  值为多行/嵌套({/[ 开)→ null(不在手术域) */
  const scanValue = (
    line: string,
    from: number,
  ): { end: number; hadComma: boolean } | null => {
    let i = from;
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i += 1;
    if (i >= line.length) return null; // 值在后续行(多行值)→ 不在域内
    if (line[i] === '{' || line[i] === '[') return null;
    if (line[i] === '"') {
      i += 1;
      while (i < line.length && line[i] !== '"') {
        if (line[i] === '\\') i += 1;
        i += 1;
      }
      if (i >= line.length) return null; // 串未闭合(值跨行)
      i += 1;
    } else {
      while (i < line.length && line[i] !== ',' && !(line[i] === '/' && line[i + 1] === '/')) i += 1;
      const token = line.slice(from, i).trim();
      if (token === '' || /[{[\n]/.test(token)) return null;
    }
    let hadComma = false;
    let j = i;
    while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j += 1;
    if (line[j] === ',') {
      hadComma = true;
      i = j + 1;
    }
    return { end: i, hadComma };
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '{' && depth === 0 && rootOpenLine === -1) {
      rootOpenLine = out.length; // 根开括号行(独占一行才可作插入锚)
    }
    const info = scanLine(line);
    if (info !== null && 'key' in info && depth === 1 && Object.hasOwn(pending, info.key)) {
      const key = info.key;
      const v = pending[key];
      delete pending[key];
      if (v === null) continue; // 删键:整行移出输出(逗号修整遍兜底悬挂逗号)
      const val = scanValue(line, info.prefix.length);
      if (val === null) return null; // 多行/嵌套值不在手术域 → 调用方 409
      const suffix = line.slice(val.end); // 行尾注释/空白逐字保留
      out.push(`${info.prefix}${JSON.stringify(v)}${val.hadComma ? ',' : ''}${suffix}`);
      continue;
    }
    out.push(line);
    // 行内块注释收口后的深度已由 scanLine 维护;此处无需额外动作
  }

  // 增键:根 `{` 行后逐行插入(尾随逗号交修整遍;待插键含 null=删不存在的键 → 无事)
  const inserts = Object.entries(pending).filter(([, v]) => v !== null);
  if (inserts.length > 0) {
    if (rootOpenLine === -1) return null; // 单行对象/无根括号 → 不在域内
    let at = rootOpenLine + 1;
    for (const [k, v] of inserts) {
      out.splice(at, 0, `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
      at += 1;
    }
  }

  // 逗号修整:剥「逗号 + 空白 + }/]」(严格 JSON 本禁尾随逗号,剥之恒安全;删键/插入的悬挂逗号兜底)
  let text = out.join('\n');
  {
    let res = '';
    let i = 0;
    let s = false;
    while (i < text.length) {
      const ch = text[i]!;
      if (s) {
        res += ch;
        if (ch === '\\') {
          res += text[i + 1] ?? '';
          i += 2;
          continue;
        }
        if (ch === '"') s = false;
        i += 1;
        continue;
      }
      if (ch === '"') {
        s = true;
        res += ch;
        i += 1;
        continue;
      }
      if (ch === ',') {
        let j = i + 1;
        while (j < text.length && (text[j] === ' ' || text[j] === '\t' || text[j] === '\n' || text[j] === '\r')) j += 1;
        if (text[j] === '}' || text[j] === ']') {
          i += 1; // 跳过逗号,不输出
          continue;
        }
      }
      res += ch;
      i += 1;
    }
    text = res;
  }

  // 复验:剥注释后必须可解析,且未触及键的原值逐字不漂移(可解析但语义漂移同样拒绝)
  try {
    const before = JSON.parse(stripJsonComments(src)) as Record<string, unknown>;
    const after = JSON.parse(stripJsonComments(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)) as Record<string, unknown>;
    for (const [k, v] of Object.entries(updates)) {
      if (v === null ? after[k] !== undefined : JSON.stringify(after[k]) !== JSON.stringify(v)) return null;
    }
    for (const k of Object.keys(before)) {
      if (!Object.hasOwn(updates, k) && JSON.stringify(after[k]) !== JSON.stringify(before[k])) return null;
    }
    for (const k of Object.keys(after)) {
      if (!Object.hasOwn(before, k) && !Object.hasOwn(updates, k)) return null;
    }
  } catch {
    return null;
  }
  return (bom ? '﻿' : '') + text;
}

/**
 * 装载：parse → flatten → 只填 process.env 未定义键（只填缺省语义）。
 * 已导出环境变量与先装层级（项目 settings）不被覆盖——装载顺序即优先级（D2）。
 * 只填缺省写入时登记自填槽（selfFilledSlots——见上；G8c T2 /settings 来源分层判据）。
 * 库内零打印零退出：告警数据交入口层决定输出通道，process.exit 属入口层职责。
 */
export function applySettings(filePath: string): ApplyResult {
  const doc = parseSettingsFile(filePath);
  if (doc === null) return { loaded: 0, warnings: [] };
  const { slots, warnings } = flattenSettings(doc);
  let loaded = 0;
  for (const [slot, value] of Object.entries(slots)) {
    if (process.env[slot] === undefined) {
      process.env[slot] = value;
      selfFilledSlots.add(slot);
      loaded += 1;
    }
  }
  return { loaded, warnings };
}

/** 项目级 settings 路径：<root>/.sunshinex/settings.json（D4 两级层级；文件含密钥（providers/channels 内联）应入 .gitignore） */
export function loadProjectSettings(root: string): string {
  return path.join(root, '.sunshinex', 'settings.json');
}

/** 全局 settings 路径：<userConfigDir>/settings.json（对标 ~/.claude/settings.json 惯例） */
export function loadGlobalSettings(): string {
  return path.join(userConfigDir(), 'settings.json');
}

/**
 * fail-fast 错误行渲染单点（loadSettingsChain catch 消费）：SettingsError 按 code 取词库键随当前
 * 语言渲染（en/zh 双语；zh 值即原中文报错串逐字迁移）；非 SettingsError 的库层其它异常保持原
 * message 透出（防御保留）。
 */
export function settingsErrorText(err: unknown): string {
  if (!(err instanceof SettingsError)) return err instanceof Error ? err.message : String(err);
  switch (err.code) {
    case 'parseFailed':
      return msg('settings.load.error.parseFailed', { filePath: err.params.filePath, reason: err.params.reason });
    case 'rootNotObject':
      return msg('settings.load.error.rootNotObject', { filePath: err.params.filePath });
    case 'unsupportedVersion':
      return msg('settings.load.error.unsupportedVersion', { filePath: err.params.filePath, version: err.params.version });
    default:
      return err.message;
  }
}

/**
 * 两级 settings 装载（项目级 → 全局级）收口单点（R1 收敛：src/index.ts 与 src/cli/index.ts 双胞胎合一）：
 * applySettings 只填缺省槽，先装者不被覆盖，装载顺序即优先级。抛错（畸形 JSON / 根非对象 / version 非 1）
 * 属 fail-fast：错误经 settingsErrorText 按当前语言词库渲染到 stderr 并退出非零——静默降级会演变成
 * 「配置没生效」的排查泥潭；warnings 经 stderr 逐行双语输出（外观通道；applySettings 等库层数据函数
 * 零打印零退出，出口职责独归本函数）。
 */
export function loadSettingsChain(projectRoot: string): void {
  try {
    for (const result of [applySettings(loadProjectSettings(projectRoot)), applySettings(loadGlobalSettings())]) {
      for (const w of result.warnings) console.error(msg('settings.load.warning', { warning: w }));
    }
    // 装载链尾:i18n 语言跟随 settings(SUNSHINEX_LANGUAGE 槽已由 applySettings 写入 env)——
    // CLI/桌面 daemon 共用同一路径,daemon 显示语言由词库渲染决定，不再恒 en(用户实测:命令通道通知英文无 i18n)
    const lang = process.env.SUNSHINEX_LANGUAGE;
    if (lang) {
      const parsed = parseLanguage(lang);
      if (parsed) setLanguage(parsed);
    }
  } catch (err) {
    // fail-fast 错误行：SettingsError 按 code 取词库键随当前语言渲染（en/zh 双语）；库层其它异常原样透出 message
    console.error(settingsErrorText(err));
    process.exit(1);
  }
}


/** 会话级 settings env 作用域（项目级语义键按会话根生效）：AsyncLocalStorage 承载当前运行的
 *  有效 env——并发会话各自绑自己的根，互不串槽。 */
const settingsEnvStorage = new AsyncLocalStorage<NodeJS.ProcessEnv>();

/** 当前作用域有效 env：会话运行/装配作用域内=该会话根解析结果；作用域外=process.env 原样（TUI/CLI 单根零变化） */
export function currentSettingsEnv(): NodeJS.ProcessEnv {
  const scoped = settingsEnvStorage.getStore();
  if (scoped === undefined) return process.env;
  // 显式导出环境变量实时叠加（运行期注入的显式 env 生效）；装载链自填槽不叠（避免锚项目串槽）
  const live: NodeJS.ProcessEnv = { ...process.env };
  for (const slot of selfFilledSlots) delete live[slot];
  return { ...scoped, ...live };
}

/** 在指定 settings env 作用域内执行（会话装配/run 边界绑定） */
export function runWithSettingsEnv<T>(env: NodeJS.ProcessEnv, fn: () => T): T {
  return settingsEnvStorage.run(env, fn);
}

/**
 * 按工作区根解析有效 settings env：显式导出环境变量 > 项目 settings > 全局 settings（与装载链
 *  loadSettingsChain 同优先级；每个会话按自己的 root 取，不再共享 daemon 锚项目的一份 env）。
 * 先剔除本进程装载链自填槽（锚链产物），再按全局→项目序落槽（项目覆盖全局）；远端根无本地项目文件只取全局。
 */
export function settingsEnvForRoot(root: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const slot of selfFilledSlots) delete env[slot];
  const explicit = new Set(Object.keys(env));
  const files = [loadGlobalSettings()];
  if (root !== '' && !/^[a-z][a-z0-9+.-]*:\/\//i.test(root)) files.push(loadProjectSettings(root));
  for (const file of files) {
    let doc: SettingsDoc | null = null;
    try {
      doc = parseSettingsFile(file);
    } catch {
      continue; // 畸形文件警告/退出归装载链入口职责，本面跳过
    }
    if (doc === null) continue;
    const { slots } = flattenSettings(doc);
    for (const [slot, value] of Object.entries(slots)) {
      if (explicit.has(slot)) continue;
      env[slot] = value;
    }
  }
  return env;
}
