/**
 * 语音模型配置（settings.json 结构化语义键 `voiceModels`）：语音输入的 STT 端点清单，取代
 * 退役的 transcribeProvider/transcribeModel 语义键（providers 条目间接模式——为一个 STT 端点
 * 伪造 chat provider 条目且污染 /model 选择卡，2026-12-17 用户裁定退役）。
 * 条目形态：`{ name, baseUrl, apiKey?, model, mode?, params?, enabled? }`——mode='stream'（缺省，
 * OpenAI Realtime 标准协议真流式）| 'batch'（整段上传 OpenAI 兼容 /audio/transcriptions）。
 * **零厂商方言**（2026-12-17 用户裁定）：流式只说 OpenAI Realtime 一种协议，端点不兼容即使用时
 * 报「不支持」，不做任何厂商适配——配置面因此无 protocol 字段、无适配器注册表。
 * 校验口径与 providers 同律（宽容 opt* + 告警忽略；形状坏跳条目不炸装载）：
 * name/baseUrl/model 空缺 → 条目跳过；apiKey 串 trim 1..2000（空串=缺席）；mode 非法告警归缺省；
 * params 过 sanitizeRequestParams（协议保留键 + 表单保留键 'file' 拒收）。
 * 两级装载：项目键在场即整键遮蔽全局（loadProvidersFull 同律）；root:null 仅全局。
 */
import { loadGlobalSettings, loadProjectSettings, parseSettingsFile } from './settings';
import { sanitizeRequestParams, type RequestParams } from './request-params';

export type VoiceModelMode = 'batch' | 'stream';

/** 解析产物条目（文件结构镜像 + 归一）：enabled 归一布尔（absent=true），apiKey trim 后缺席=undefined */
export interface ParsedVoiceModel {
  name: string;
  baseUrl: string;
  model: string;
  mode: VoiceModelMode;
  apiKey?: string;
  params?: RequestParams;
  enabled: boolean;
}

export interface LoadedVoiceModels {
  entries: ParsedVoiceModel[];
  warnings: string[];
}

/** apiKey 取面：串 trim 1..2000 收口（providers 同口径）；空串/非串/超长=缺席+告警 */
function apiKeyOf(raw: unknown, label: string, origin: string, warnings: string[]): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    warnings.push(`settings.json voiceModels.${label} apiKey 须为字符串（${origin}），已忽略`);
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  if (trimmed.length > 2000) {
    warnings.push(`settings.json voiceModels.${label} apiKey 超 2000 字（${origin}），已忽略`);
    return undefined;
  }
  return trimmed;
}

/** mode 取面：'batch'|'stream'，缺省 'stream'（用户裁定默认流式）；非法值告警归缺省 */
function modeOf(raw: unknown, label: string, origin: string, warnings: string[]): VoiceModelMode {
  if (raw === undefined) return 'stream';
  if (raw === 'batch' || raw === 'stream') return raw;
  warnings.push(`settings.json voiceModels.${label} mode 须为 'batch'|'stream'（${origin}），已归缺省 'stream'`);
  return 'stream';
}

/** 单级解析：逐条目宽容校验，形状坏跳过（装配面宁可少配不可错配）；同名重复幂等去重（保留首条） */
function parseVoiceModelsAll(raw: unknown, origin: string): LoadedVoiceModels {
  const warnings: string[] = [];
  const entries: ParsedVoiceModel[] = [];
  if (raw === undefined) return { entries, warnings };
  if (typeof raw !== 'object' || raw === null || !Array.isArray(raw)) {
    warnings.push(`settings.json voiceModels 须为数组（${origin}），该键已忽略`);
    return { entries, warnings };
  }
  const seen = new Set<string>();
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      warnings.push(`settings.json voiceModels 条目须为对象（${origin}），已跳过`);
      continue;
    }
    const e = item as Record<string, unknown>;
    const name = typeof e['name'] === 'string' ? e['name'].trim() : '';
    if (name === '') {
      warnings.push(`settings.json voiceModels 条目缺 name（${origin}），已跳过`);
      continue;
    }
    if (seen.has(name)) {
      warnings.push(`settings.json voiceModels.${name} 同名重复（${origin}），保留首条`);
      continue;
    }
    const baseUrl = typeof e['baseUrl'] === 'string' ? e['baseUrl'].trim() : '';
    if (baseUrl === '') {
      warnings.push(`settings.json voiceModels.${name} 缺 baseUrl（${origin}），该条目已跳过`);
      continue;
    }
    const model = typeof e['model'] === 'string' ? e['model'].trim() : '';
    if (model === '') {
      warnings.push(`settings.json voiceModels.${name} 缺 model（${origin}），该条目已跳过`);
      continue;
    }
    seen.add(name);
    const mode = modeOf(e['mode'], name, origin, warnings);
    let params: RequestParams | undefined;
    if (e['params'] !== undefined) {
      const sanitized = sanitizeRequestParams(e['params']);
      if (sanitized.params['file'] !== undefined) {
        // 表单保留键（batch 形态 file 字段由本端点独占）——providers 保留键清单之上的语音侧追加
        warnings.push(`settings.json voiceModels.${name} params.file 是保留键，已剔除`);
        delete sanitized.params['file'];
      }
      if (sanitized.problems.length > 0) warnings.push(`settings.json voiceModels.${name} params：${sanitized.problems.join('; ')}（已剔除坏键）`);
      if (Object.keys(sanitized.params).length > 0) params = sanitized.params;
    }
    const apiKey = apiKeyOf(e['apiKey'], name, origin, warnings);
    // enabled（optBool 同律——标注值坏不连坐本体）:缺省 true,非布尔告警归 true,false=停用
    let enabled = true;
    if (e['enabled'] !== undefined) {
      if (typeof e['enabled'] === 'boolean') enabled = e['enabled'];
      else warnings.push(`settings.json voiceModels.${name} enabled 须为布尔（${origin}），已忽略`);
    }
    entries.push({
      name,
      baseUrl,
      model,
      mode,
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(params !== undefined ? { params } : {}),
      enabled,
    });
  }
  return { entries, warnings };
}

/** 单级解析（既有 API 面投影）：{entries, warnings} 两键形态（parseProvidersSpec 同款——
 *  钉子用例整体 deepEqual 锁定；全量产物走 loadVoiceModels 单点，本函数零独立解析逻辑） */
export function parseVoiceModelsSpec(raw: unknown, origin: string): { entries: ParsedVoiceModel[]; warnings: string[] } {
  return parseVoiceModelsAll(raw, origin);
}

/**
 * 两级装载单点：项目 voiceModels 键在场即整键遮蔽全局（providers 同律——含空数组，项目显式空清单
 * =「本项目不用语音模型」而非回退全局）；root:null 仅全局（缺项目上下文不伪造 cwd 相对读取）。
 * 畸形 JSON 按 settings 装载链统一上报口径处理（此处按缺级）。
 */
export function loadVoiceModels(projectRoot: string | null): LoadedVoiceModels {
  const read = (filePath: string): unknown => {
    try {
      const doc = parseSettingsFile(filePath);
      return doc === null ? undefined : doc.voiceModels;
    } catch {
      return undefined;
    }
  };
  if (projectRoot !== null) {
    const projectPath = loadProjectSettings(projectRoot);
    const project = read(projectPath);
    if (project !== undefined) return parseVoiceModelsAll(project, projectPath);
  }
  const globalPath = loadGlobalSettings();
  return parseVoiceModelsAll(read(globalPath), globalPath);
}

/** batch 生效条目：首个 enabled 且 mode='batch'（无=undefined——零默认回退，调用面按未配置报 503） */
export function activeBatchVoiceModel(entries: ParsedVoiceModel[]): ParsedVoiceModel | undefined {
  return entries.find((e) => e.enabled && e.mode === 'batch');
}

/** stream 生效条目：首个 enabled 且 mode='stream' */
export function activeStreamVoiceModel(entries: ParsedVoiceModel[]): ParsedVoiceModel | undefined {
  return entries.find((e) => e.enabled && e.mode === 'stream');
}
