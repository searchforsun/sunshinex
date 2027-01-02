/**
 * providers 结构化语义键装载（多源多模型清单，/model 选择卡数据源）：
 * - 两级装载整键遮蔽：项目 .sunshinex/settings.json 的 providers 键在场（含空数组）即取代全局
 *   （对标 settings 标量键「项目级覆盖全局级」，MANUAL 第二节）；两级都缺 = 无可切换模型。
 * - 单级形状非法 → 该级 warning 跳过、不致命（对标 permissions/mcp.json 非法条目跳过语义）；
 *   畸形 JSON 由 settings 装载链统一 fail-fast，此处按缺级处理。
 * - 密钥内联条目（密钥与配置同档内联）：providers 条目 apiKey 字段直接
 *   承载、读面可回显；真实进程环境变量 SUNSHINEX_API_KEY 由适配器作最后兜底。
 */
import { parseSettingsFile, loadProjectSettings, loadGlobalSettings } from './settings';
import { EFFORT_ORDER, parseEffort } from './effort';
import { sanitizeRequestParams } from './request-params';
import type { RequestParams } from './request-params';
import type { ModelTier, Protocol, ReasoningEffort } from '../types';

/** 单个可选模型（源 × 模型展开条目）：id = `<name>/<model>`，是 /model 选择卡与 journal modelId 的稳定标识 */
export interface ModelChoice {
  id: string;
  provider: string;
  model: string;
  /** 显示名称（模型弹窗字段）：仅展示用，缺省展示 model——模型切换菜单/输入框 pill
   *  的显示名数据源（choices 随 /session/:id/model 与 /models 透出，调用方零二次解析） */
  displayName?: string;
  baseUrl: string;
  /** 源级内联密钥（内联裁定,见本文件头注）：providers 条目 apiKey 字段，可回显；缺席=未配置 */
  apiKey?: string;
  /** 该模型最大上下文 tokens（models 条目对象形态 contextWindow > 源级 contextWindow 缺省；
   *  undefined = 回退全局 SUNSHINEX_CONTEXT_WINDOW / 内置 200k） */
  contextWindow?: number;
  /** 该模型单轮最大输出 tokens（models 条目对象形态声明，无源级缺省；undefined = 协议缺省——
   *  anthropic 必填 max_tokens 走 profile 内缺省 16384，google generationConfig.maxOutputTokens 同） */
  maxOutputTokens?: number;
  /** 该模型缺省思考强度（同两级优先级；undefined = 回退全局 reasoningEffort 键 / 端点缺省）。
   *  会话内 /model-effort 覆盖仍最高（请求级参数压适配器缺省） */
  reasoningEffort?: ReasoningEffort;
  /** 该模型是否支持图片输入（models 条目对象形态 supportsImages > 源级 supportsImages 缺省；
   *  undefined = 未声明按支持处理——乐观缺省，未声明端点由服务端自然报错） */
  supportsImages?: boolean;
  /** 该模型 wire 协议闭集（models 条目对象形态 protocol > 源级 protocol 缺省；缺省 openai——既有配置零迁移） */
  protocol?: Protocol;
  /** 该模型档位标注（models 条目对象形态声明，无源级缺省；
   *  undefined = 未标注，档位路由按缺省处理——§15 档位路由消费面） */
  tier?: ModelTier;
  /** 自定义请求参数（models 条目对象形态声明，无源级缺省）：适配器装配请求体时原样并入，
   *  厂商私有扩展（缓存路由键/思考模板开关等）由此声明。协议保留键与非法值解析面告警忽略 */
  params?: RequestParams;
}

/** 源密钥解析（内联裁定，**无兼容回退**）：读全局档 providers 条目的 apiKey 字段——
 *  条目缺/值空 = 未配置（调用时由适配器报 SUNSHINEX_API_KEY is not configured）。档畸形按缺级
 *  处理（装载链统一上报口径）→ undefined。 */
export function resolveProviderApiKey(name: string): string | undefined {
  try {
    const doc = parseSettingsFile(loadGlobalSettings());
    const list = doc !== null && Array.isArray(doc.providers) ? doc.providers : [];
    const label = name.trim();
    for (const item of list) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as { name?: unknown; apiKey?: unknown };
      if (typeof rec['name'] !== 'string' || rec['name'].trim() !== label) continue;
      const key = rec['apiKey'];
      return typeof key === 'string' && key.trim() !== '' ? key.trim() : undefined;
    }
  } catch {
    return undefined; // 档畸形/不可读：按缺级处理（装载链统一上报口径）
  }
  return undefined;
}

interface LoadedProviders {
  choices: ModelChoice[];
  warnings: string[];
}

/**
 * 源级分组条目（catalog/providers 读面的数据基座，settings.json providers 键的文件结构镜像）：
 * 源级字段 = 源级显式值（非法值已被告警忽略）；models 条目 = 条目级显式值。与 ModelChoice（生效值 = 条目级 > 源级缺省）分工：本面供设置页渲染/编辑
 * 文件结构（源级缺省与逐模型覆盖的分野须保真），choices 供运行面。
 */
export interface ParsedProviderEntry {
  name: string;
  baseUrl: string;
  /** 源级内联密钥（内联裁定,见本文件头注）：条目 apiKey 字段直接承载、读面回显；
   *  非串/trim 超 2000 warning 跳字段不致命；空串=缺席 */
  apiKey?: string;
  /** 源启停（缺省开）：absent/true=启用,false=停用——
   *  停用源条目保留（设置页可见可拨回）但其 models 不进 choices（/model 选择卡不可见） */
  enabled?: boolean;
  contextWindow?: number;
  reasoningEffort?: ReasoningEffort;
  supportsImages?: boolean;
  /** 源级 wire 协议缺省（该源各模型回退值；缺省 openai） */
  protocol?: Protocol;
  models: Array<{ model: string; displayName?: string; enabled?: boolean; contextWindow?: number; maxOutputTokens?: number; protocol?: Protocol; reasoningEffort?: ReasoningEffort; supportsImages?: boolean; supportsVideo?: boolean; tier?: ModelTier; params?: RequestParams }>;
  /** 来源级归因（Task 27.5 富化，控制器 T26 评审裁定——全键遮蔽陷阱的观察面）：loadProvidersFull
   *  两级整键遮蔽裁决——项目 providers 键在场（含空数组）即整键遮蔽 → 该面全部条目 origin='project'
   *  （全局条目不可能混列）；否则（含 root:null 仅全局面）origin='global'。单级解析面（parseProvidersAll）
   *  无两级语义不盖章，由 loadProvidersFull 投影处统一 stamp（零行为变化） */
  origin: 'project' | 'global';
}

/** 单次解析全量产物（parseProvidersAll 中间形）：providers 条目尚无来源归因——单级解析不知道自己
 *  装的是哪一级（两级裁决在 loadProvidersFull），盖章后才是 ParsedProviders */
interface ParsedProvidersRaw {
  providers: Array<Omit<ParsedProviderEntry, 'origin'>>;
  choices: ModelChoice[];
  warnings: string[];
}

/** 单次解析全量产物：providers=源级分组（文件结构镜像 + origin 来源归因）、choices=展平生效值（providers 序 × models 序） */
interface ParsedProviders {
  providers: ParsedProviderEntry[];
  choices: ModelChoice[];
  warnings: string[];
}

/** 可选布尔字段（缺省=undefined;非布尔告警忽略——标注值坏不连坐本体,源级/模型级同纪律,H·轻观察字段链收束单点） */
function optBool(v: unknown, warnMsg: string, warnings: string[]): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v === 'boolean') return v;
  warnings.push(warnMsg);
  return undefined;
}

/** 可选正数字段（有限正数;非法告警忽略——窗口/预算只是请求参数,跳过整个模型反而过罚） */
function optPositive(v: unknown, warnMsg: string, warnings: string[]): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  warnings.push(warnMsg);
  return undefined;
}

/** 可选 effort 枚举字段（parseEffort 单点;非法告警忽略） */
function optEffort(v: unknown, warnMsg: string, warnings: string[]): ReasoningEffort | undefined {
  if (v === undefined) return undefined;
  const parsed = parseEffort(typeof v === 'string' ? v : undefined);
  if (parsed !== undefined) return parsed;
  warnings.push(warnMsg);
  return undefined;
}

/** 可选闭集枚举字段（protocol wire 协议三选一；非法告警忽略——标注值坏不连坐源/模型本体，opt* 链同纪律） */
function optProtocol(v: unknown, warnMsg: string, warnings: string[]): Protocol | undefined {
  if (v === undefined) return undefined;
  if (v === 'openai' || v === 'anthropic' || v === 'google') return v;
  warnings.push(warnMsg);
  return undefined;
}

/**
 * 单级 providers 键解析（全量内点）：`[{ "name", "baseUrl", "contextWindow?", "reasoningEffort?", "supportsImages?", "models": [{ "model", "contextWindow?", "reasoningEffort?", "supportsImages?", "tier?" }] }]`
 * 一次遍历同产源级分组（ParsedProviderEntry 去 origin 的中间形——两级来源归因由 loadProvidersFull
 * 盖章，见 stampOrigin；文件结构镜像）与展平 choices（生效值），序同为
 * providers 数组序 × models 数组序。models 条目标准形态 = 对象（字符串简写
 * 退役，遇之告警跳过）；逐项两级优先级 = 条目级 > 源级缺省（contextWindow / reasoningEffort /
 * supportsImages 同口径，缺省回全局链）；
 * tier 仅条目对象形态可声明（无源级缺省），非法值告警忽略档位、模型保留
 * （沿 contextWindow 同款纪律：标注值坏不连坐模型本体）。
 * 非法形态（非数组 / 条目非对象 / 缺 name / 缺 baseUrl / models 空 or 条目形态坏）→ warning 后跳过
 * （装配面宁可少配不可错配）；contextWindow / reasoningEffort 值非法 → warning 后忽略该值、模型保留
 * （窗口与强度只是预算/请求参数，跳过整个模型反而过罚）；同源同模型重复登记幂等去重。
 */
function parseProvidersAll(raw: unknown, origin: string): ParsedProvidersRaw {
  const warnings: string[] = [];
  const choices: ModelChoice[] = [];
  const providers: ParsedProvidersRaw['providers'] = [];
  if (raw === undefined) return { providers, choices, warnings };
  if (typeof raw !== 'object' || raw === null || !Array.isArray(raw)) {
    warnings.push(`settings.json providers 须为数组（${origin}），该键已忽略`);
    return { providers, choices, warnings };
  }
  const seen = new Set<string>();
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      warnings.push(`settings.json providers 条目须为对象（${origin}），已跳过`);
      continue;
    }
    const e = entry as { name?: unknown; baseUrl?: unknown; apiKey?: unknown; enabled?: unknown; contextWindow?: unknown; reasoningEffort?: unknown; supportsImages?: unknown; protocol?: unknown; models?: unknown };
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    if (name === '') {
      warnings.push(`settings.json providers 条目缺 name（${origin}），已跳过`);
      continue;
    }
    const baseUrl = typeof e.baseUrl === 'string' ? e.baseUrl.trim() : '';
    if (baseUrl === '') {
      warnings.push(`settings.json providers.${name} 缺 baseUrl（${origin}），该源已跳过`);
      continue;
    }
    if (!Array.isArray(e.models)) {
      warnings.push(`settings.json providers.${name} models 须为数组（${origin}），该源已跳过`);
      continue;
    }
    // 空 models 允许保留(先创建 provider,再在卡片里添加模型):条目在设置页
    // 可见可补模型,不产 choices(/model 不可见)——此前「空 models 即非法跳过」使加模型前的源不可编辑
    // 源启停（默认开）：非布尔告警忽略按启用处理（标注值坏不连坐源本体，supportsImages 同纪律）
    const providerEnabled = optBool(e.enabled, `settings.json providers.${name} enabled 须为布尔（${origin}），已忽略`, warnings);
    // 源级缺省（该源各模型的回退值）：非法值告警忽略——三链收 opt* 单点（H·轻观察字段链收束）
    const providerWindow = optPositive(e.contextWindow, `settings.json providers.${name} contextWindow 须为正数（${origin}），已忽略`, warnings);
    const providerEffort = optEffort(e.reasoningEffort, `settings.json providers.${name} reasoningEffort 须为 ${EFFORT_ORDER.join('|')}（${origin}），已忽略`, warnings);
    const providerImages = optBool(e.supportsImages, `settings.json providers.${name} supportsImages 须为布尔（${origin}），已忽略`, warnings);
    const providerProtocol = optProtocol(e.protocol, `settings.json providers.${name} protocol 须为 openai|anthropic|google（${origin}），已忽略`, warnings);
    // 源级分组先于 models 遍历入列（引用共享）：条目全坏该源仍以 models:[] 留列（文件结构如实镜像）
    const models: ParsedProviderEntry['models'] = [];
    // 条目内联密钥（内联裁定）：串 trim 后 1..2000 收口；空串=缺席；非串/超长 warning 跳字段
    let providerKey: string | undefined;
    if (e.apiKey !== undefined) {
      if (typeof e.apiKey !== 'string') {
        warnings.push(`settings.json providers.${name} apiKey 须为字符串（${origin}），已忽略`);
      } else {
        const trimmed = e.apiKey.trim();
        if (trimmed === '') {
          providerKey = undefined; // 空串=缺席
        } else if (trimmed.length > 2000) {
          warnings.push(`settings.json providers.${name} apiKey 超 2000 字（${origin}），已忽略`);
        } else {
          providerKey = trimmed;
        }
      }
    }
    providers.push({
      name,
      baseUrl,
      models,
      ...(providerEnabled === false ? { enabled: false } : {}),
      ...(providerWindow !== undefined ? { contextWindow: providerWindow } : {}),
      ...(providerEffort !== undefined ? { reasoningEffort: providerEffort } : {}),
      ...(providerImages !== undefined ? { supportsImages: providerImages } : {}),
      ...(providerProtocol !== undefined ? { protocol: providerProtocol } : {}),
      ...(providerKey !== undefined ? { apiKey: providerKey } : {}),
    });
    for (const item of e.models as unknown[]) {
      let model: string | undefined;
      let itemDisplay: string | undefined;
      // 模型级启停(模型可单独禁用):缺省启用,false=停用——
      // 条目保留在 models 列表(设置页可见可拨回),choices 不进(/model 选择卡不可见)
      let itemEnabled: boolean | undefined;
      let itemWindow: number | undefined;
      /** 最大输出 tokens(模型弹窗字段):设置页可见/可写,运行时由适配器按需消费 */
      let itemMaxOut: number | undefined;
      /** 视频输入能力(模型弹窗「支持输入类型 文本|图片|视频」):false=不支持,缺省未知按文本+图片 */
      let itemVideo: boolean | undefined;
      let itemEffort: ReasoningEffort | undefined;
      let itemImages: boolean | undefined;
      let itemTier: ModelTier | undefined;
      let itemParams: RequestParams | undefined;
      let itemProtocol: Protocol | undefined;
      // 字符串简写退役：models 条目须为对象形态，遇字符串告警跳过
      if (typeof item === 'string') {
        warnings.push(`settings.json providers.${name} models 条目须为对象形态（${origin}），已跳过`);
        continue;
      }
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        const o = item as { model?: unknown; displayName?: unknown; enabled?: unknown; contextWindow?: unknown; maxOutputTokens?: unknown; protocol?: unknown; reasoningEffort?: unknown; supportsImages?: unknown; supportsVideo?: unknown; tier?: unknown; params?: unknown };
        model = typeof o.model === 'string' ? o.model.trim() : undefined;
        // 显示名称(模型标识是传参,另加显示名称):仅展示用,不与 model 混
        itemDisplay = typeof o.displayName === 'string' && o.displayName.trim() !== '' ? o.displayName.trim() : undefined;
        itemEnabled = optBool(o.enabled, `settings.json providers.${name} models 条目 enabled 须为布尔（${origin}），已忽略`, warnings);
        itemWindow = optPositive(o.contextWindow, `settings.json providers.${name} models 条目 contextWindow 须为正数（${origin}），该窗口已忽略`, warnings);
        itemMaxOut = optPositive(o.maxOutputTokens, `settings.json providers.${name} models 条目 maxOutputTokens 须为正数（${origin}），该值已忽略`, warnings);
        itemProtocol = optProtocol(o.protocol, `settings.json providers.${name} models 条目 protocol 须为 openai|anthropic|google（${origin}），已忽略`, warnings);
        itemVideo = optBool(o.supportsVideo, `settings.json providers.${name} models 条目 supportsVideo 须为布尔（${origin}），已忽略`, warnings);
        itemEffort = optEffort(o.reasoningEffort, `settings.json providers.${name} models 条目 reasoningEffort 须为 ${EFFORT_ORDER.join('|')}（${origin}），该强度已忽略`, warnings);
        itemImages = optBool(o.supportsImages, `settings.json providers.${name} models 条目 supportsImages 须为布尔（${origin}），已忽略`, warnings);
        if (o.tier !== undefined) {
          if (o.tier === 'small' || o.tier === 'medium' || o.tier === 'large') {
            itemTier = o.tier;
          } else {
            warnings.push(`settings.json providers.${name} models 条目 tier 须为 small|medium|large（${origin}），该档位已忽略`);
          }
        }
        if (o.params !== undefined) {
          // 自定义参数逐键宽容：坏键/保留键告警忽略，好键保留（contextWindow 同纪律：标注值坏不连坐模型本体）
          const sanitized = sanitizeRequestParams(o.params);
          for (const p of sanitized.problems) {
            warnings.push(`settings.json providers.${name} models 条目 ${p}（${origin}），已忽略`);
          }
          if (Object.keys(sanitized.params).length > 0) itemParams = sanitized.params;
        }
      }
      if (model === undefined || model === '') {
        warnings.push(`settings.json providers.${name} models 条目须为 { model, contextWindow?, reasoningEffort? } 对象（${origin}），已跳过`);
        continue;
      }
      const id = `${name}/${model}`;
      if (seen.has(id)) continue;
      seen.add(id);
      models.push({
        model,
        ...(itemWindow !== undefined ? { contextWindow: itemWindow } : {}),
        ...(itemEffort !== undefined ? { reasoningEffort: itemEffort } : {}),
        ...(itemImages !== undefined ? { supportsImages: itemImages } : {}),
        ...(itemTier !== undefined ? { tier: itemTier } : {}),
        ...(itemParams !== undefined ? { params: itemParams } : {}),
        ...(itemDisplay !== undefined ? { displayName: itemDisplay } : {}),
        ...(itemEnabled === false ? { enabled: false } : {}),
        ...(itemMaxOut !== undefined ? { maxOutputTokens: itemMaxOut } : {}),
        ...(itemProtocol !== undefined ? { protocol: itemProtocol } : {}),
        ...(itemVideo === true ? { supportsVideo: true } : {}),
      });
      if (providerEnabled === false || itemEnabled === false) continue; // 停用源/停用模型:列表保真(设置页渲染),choices 不进(/model 不可见)
      choices.push({
        id,
        provider: name,
        model,
        ...(itemDisplay !== undefined ? { displayName: itemDisplay } : {}),
        baseUrl,
        ...(providerKey !== undefined ? { apiKey: providerKey } : {}),
        ...(itemWindow !== undefined ? { contextWindow: itemWindow } : providerWindow !== undefined ? { contextWindow: providerWindow } : {}),
        ...(itemEffort !== undefined ? { reasoningEffort: itemEffort } : providerEffort !== undefined ? { reasoningEffort: providerEffort } : {}),
        ...(itemImages !== undefined ? { supportsImages: itemImages } : providerImages !== undefined ? { supportsImages: providerImages } : {}),
        ...(itemTier !== undefined ? { tier: itemTier } : {}),
        ...(itemParams !== undefined ? { params: itemParams } : {}),
        ...(itemProtocol !== undefined ? { protocol: itemProtocol } : providerProtocol !== undefined ? { protocol: providerProtocol } : {}),
        ...(itemMaxOut !== undefined ? { maxOutputTokens: itemMaxOut } : {}),
      });
    }
  }
  return { providers, choices, warnings };
}

/**
 * 单级 providers 键解析（既有 API 面）：展平 choices + 告警单。返回形状被既有钉子用例
 * 整体 deepEqual 锁定（恒恰 {choices, warnings} 两键），全量产物（源级分组）走 parseProvidersAll /
 * loadProvidersFull 单点——本函数只是投影，零独立解析逻辑。
 */
export function parseProvidersSpec(raw: unknown, origin: string): LoadedProviders {
  const full = parseProvidersAll(raw, origin);
  return { choices: full.choices, warnings: full.warnings };
}

/**
 * 来源归因盖章（Task 27.5 投影单点）：两级整键遮蔽裁决出的单一级别整批盖章——项目键在场全部条目
 * origin='project'（整键遮蔽下全局条目不可能混列，T26 观察面），否则 'global'。choices/warnings
 * 原样透传，条目仅增一枚来源键（零行为变化）。
 */
function stampOrigin(parsed: ParsedProvidersRaw, origin: 'project' | 'global'): ParsedProviders {
  return { providers: parsed.providers.map((e) => ({ ...e, origin })), choices: parsed.choices, warnings: parsed.warnings };
}

/**
 * 两级装载全量单点（catalog/providers 读面入口）：项目 providers 键在场即整键遮蔽全局（现状语义）；
 * root:null 仅全局（serve globalProvidersOnly 先例——缺项目上下文不伪造 cwd 相对读取）。
 * 返回源级分组（+origin 来源归因）+ 展平 choices + 告警单，一次装载同产两视图。
 */
export function loadProvidersFull(projectRoot: string | null): ParsedProviders {
  const read = (filePath: string): unknown => {
    try {
      const doc = parseSettingsFile(filePath);
      return doc === null ? undefined : doc.providers;
    } catch {
      return undefined; // 畸形 JSON 由 settings 装载链统一上报；此处按缺级处理
    }
  };
  if (projectRoot !== null) {
    const projectPath = loadProjectSettings(projectRoot);
    const project = read(projectPath);
    if (project !== undefined) return stampOrigin(parseProvidersAll(project, projectPath), 'project');
  }
  const globalPath = loadGlobalSettings();
  return stampOrigin(parseProvidersAll(read(globalPath), globalPath), 'global');
}

/** 两级装载（既有 API 面）：返回展开后的可选模型清单与告警单。投影自 loadProvidersFull，零独立装载逻辑 */
export function loadProviders(projectRoot: string | null): LoadedProviders {
  const full = loadProvidersFull(projectRoot);
  return { choices: full.choices, warnings: full.warnings };
}

/** providers /models 连通探测单点（CLI testCmd 与 daemon providers model-test 端点同源——
 *  G 收敛:此前两实现超时 10s/6s、取钥路径各自为政）。按条目 wire 协议探测（缺省 openai——
 *  既有调用零迁移）：GET <baseUrl>/models（anthropic /v1/models、google /v1beta/models），
 *  鉴权头各随协议（openai Bearer / anthropic x-api-key+版本头 / google x-goog-api-key），
 *  密钥内联无 env 回退——与 resolveProviderApiKey 读档同语义。计数：openai/anthropic 读
 *  {data:[...]}、google 读 {models:[...]},他形态如实 unknown——2xx 即连通,计数不是判据;
 *  失败是结果不是异常（网络层/超时文案入 error）。密钥只进请求头,零回显。 */
interface ProviderModelsProbeResult {
  ok: boolean;
  status?: number;
  count?: number;
  error?: string;
}

/** anthropic wire 版本头（与 wire.anthropic.ts 的 ANTHROPIC_VERSION 同值——probe 与 chat 同协议同版本） */
const PROBE_ANTHROPIC_VERSION = '2023-06-01';

export async function probeProviderModels(entry: { baseUrl: string; apiKey?: string; protocol?: Protocol }, timeoutMs: number): Promise<ProviderModelsProbeResult> {
  const base = entry.baseUrl.replace(/\/+$/, '');
  const protocol = entry.protocol ?? 'openai';
  const targets: Record<Protocol, { url: string; headers: Record<string, string>; listKey: 'data' | 'models' }> = {
    openai: { url: `${base}/models`, headers: entry.apiKey !== undefined ? { authorization: `Bearer ${entry.apiKey}` } : {}, listKey: 'data' },
    anthropic: { url: `${base}/v1/models`, headers: entry.apiKey !== undefined ? { 'x-api-key': entry.apiKey, 'anthropic-version': PROBE_ANTHROPIC_VERSION } : {}, listKey: 'data' },
    google: { url: `${base}/v1beta/models`, headers: entry.apiKey !== undefined ? { 'x-goog-api-key': entry.apiKey } : {}, listKey: 'models' },
  };
  const target = targets[protocol];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(target.url, { headers: target.headers, signal: ctrl.signal });
    if (!res.ok) return { ok: false, status: res.status };
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const list = data === null ? undefined : data[target.listKey];
    return { ok: true, ...(Array.isArray(list) ? { count: list.length } : {}) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}
