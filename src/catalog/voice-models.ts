/**
 * catalog/voice-models 读面 + 写面：settings.json voiceModels 键（语音输入 STT 端点清单）的
 * 两级装载视图 + 结构化写单点。读面=解析归一（config/voice-models.ts 装载单点）+ apiKeyPresent
 * 布尔 + 密钥回显（内联裁定——apiKey 随条目透出，GUI 密钥框带显隐切换，providers 同 posture）。
 * 写纪律沿 catalog/providers 同款：readWritableDoc 守卫（COMMENTS 先于一切内容守卫/INVALID 不覆盖）、
 * writeJsonAtomic 原子写、零变化不落盘、写通知 resource='settings'（config-changed 帧由 notify 直发）、
 * 定位=目标文件 voiceModels 数组内按 name（两级整键遮蔽下目标文件是该 scope 落盘的唯一权威）。
 * 全部返回 void、零打印（密钥值无回显路径，echo 属调用面禁域）。
 */
import { loadVoiceModels, type ParsedVoiceModel } from '../config/voice-models';
import { sanitizeRequestParams, VOICE_TRANSCRIBE_RESERVED_PARAM_KEYS } from '../config/request-params';
import type { RequestParams } from '../config/request-params';
import type { Scope } from './types';
import { CatalogWriteError, finishCatalogWrite, readWritableDoc, requireProjectRoot, settingsPathOf } from './io';

/** 读面条目：解析归一 + 密钥在场布尔 */
export interface VoiceModelEntry extends ParsedVoiceModel {
  apiKeyPresent: boolean;
}

/** 读面：root:null 仅全局（loadVoiceModels 同语义）；warnings 为装载告警单。密钥回显（providers 同 posture） */
export function listVoiceModels(root: string | null): { entries: VoiceModelEntry[]; warnings: string[] } {
  const loaded = loadVoiceModels(root);
  return {
    entries: loaded.entries.map((e) => ({
      ...e,
      apiKeyPresent: (e.apiKey ?? '') !== '',
    })),
    warnings: loaded.warnings,
  };
}

/* ---------- 写面：upsert/remove/setEnabled ---------- */

/** upsert 输入面：可选字段按需（未提字段不动）；apiKey 三态（undefined=保留/''=清空/值=设置）；
 *  name 仅 update 改名用（撞名拒收，providers 同律） */
export interface VoiceModelPatch {
  name?: string;
  baseUrl?: string;
  model?: string;
  mode?: 'batch' | 'stream';
  apiKey?: string;
  params?: RequestParams;
  enabled?: boolean;
}

function voiceWriteFile(root: string | null, scope: Scope): string {
  return settingsPathOf(scope, requireProjectRoot(scope, root, 'voiceModel'));
}

function readWriteDoc(root: string | null, scope: Scope): { file: string; read: ReturnType<typeof readWritableDoc> } {
  const file = voiceWriteFile(root, scope);
  return { file, read: readWritableDoc(file) };
}

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** doc 的 voiceModels 数组取面：键形状坏（非数组）→ 整键重置（providers/models 槽同款先例） */
function voiceModelsArrayOf(doc: Record<string, unknown>): unknown[] {
  const cur = doc['voiceModels'];
  if (Array.isArray(cur)) return cur;
  const fresh: unknown[] = [];
  doc['voiceModels'] = fresh;
  return fresh;
}

function entryIndexByName(arr: unknown[], name: string): number {
  return arr.findIndex((e) => {
    const rec = asRecord(e);
    return rec !== undefined && typeof rec['name'] === 'string' && rec['name'].trim() === name;
  });
}

function voiceLabel(name: string): string {
  const label = typeof name === 'string' ? name.trim() : '';
  if (label === '') throw new CatalogWriteError('INVALID', 'voice model name must be a non-empty string');
  return label;
}

/** 条目 patch 逐位校验 + 归一（写面严格口径——坏值即拒，不做「告警忽略」半写）：产出的仅是
 *  patch 已提字段的归一值（未提字段不在此列），mode 缺省语义（absent=stream）由「删键」承载 */
function normalizePatchFields(label: string, patch: VoiceModelPatch): {
  baseUrl?: string; model?: string; mode?: 'batch' | 'stream'; apiKey?: string; params?: RequestParams; enabled?: boolean;
} {
  const out: ReturnType<typeof normalizePatchFields> = {};
  if (patch.baseUrl !== undefined) {
    const baseUrl = typeof patch.baseUrl === 'string' ? patch.baseUrl.trim() : '';
    if (baseUrl === '') throw new CatalogWriteError('INVALID', `voiceModels.${label} baseUrl must be a non-empty string`);
    out.baseUrl = baseUrl;
  }
  if (patch.model !== undefined) {
    const model = typeof patch.model === 'string' ? patch.model.trim() : '';
    if (model === '') throw new CatalogWriteError('INVALID', `voiceModels.${label} model must be a non-empty string`);
    out.model = model;
  }
  if (patch.mode !== undefined) {
    if (patch.mode !== 'batch' && patch.mode !== 'stream') {
      throw new CatalogWriteError('INVALID', `voiceModels.${label} mode must be "batch" | "stream"`);
    }
    out.mode = patch.mode;
  }
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== 'boolean') {
      throw new CatalogWriteError('INVALID', `voiceModels.${label} enabled must be a boolean`);
    }
    out.enabled = patch.enabled;
  }
  if (patch.apiKey !== undefined) {
    if (typeof patch.apiKey !== 'string') {
      throw new CatalogWriteError('INVALID', `voiceModels.${label} apiKey must be a string (empty string clears it)`);
    }
    const apiKey = patch.apiKey.trim();
    if (apiKey.length > 2000) {
      throw new CatalogWriteError('INVALID', `voiceModels.${label} apiKey must be at most 2000 characters`);
    }
    out.apiKey = apiKey;
  }
  if (patch.params !== undefined) {
    if (asRecord(patch.params) === undefined) {
      throw new CatalogWriteError('INVALID', `voiceModels.${label} params must be an object`);
    }
    const sanitized = sanitizeRequestParams(patch.params, VOICE_TRANSCRIBE_RESERVED_PARAM_KEYS);
    if (sanitized.problems.length > 0) {
      throw new CatalogWriteError('INVALID', `voiceModels.${label} ${sanitized.problems.join('; ')}`);
    }
    out.params = sanitized.params;
  }
  return out;
}

/** 逐键落 patch（update 路径共用）：mode='stream' 删键归缺省语义（absent=stream，文件最小化）；
 *  params 空对象=删键归默认（清空既有参数） */
function applyPatchFields(target: Record<string, unknown>, norm: ReturnType<typeof normalizePatchFields>): void {
  if (norm.baseUrl !== undefined) target['baseUrl'] = norm.baseUrl;
  if (norm.model !== undefined) target['model'] = norm.model;
  if (norm.mode !== undefined) {
    if (norm.mode === 'stream') delete target['mode'];
    else target['mode'] = 'batch';
  }
  if (norm.enabled !== undefined) {
    if (norm.enabled) delete target['enabled'];
    else target['enabled'] = false;
  }
  if (norm.params !== undefined) {
    if (Object.keys(norm.params).length === 0) delete target['params'];
    else target['params'] = norm.params;
  }
  if (norm.apiKey !== undefined) {
    if (norm.apiKey === '') delete target['apiKey'];
    else target['apiKey'] = norm.apiKey;
  }
}

/**
 * 新增/增量更新一个语音模型条目（身份 = name 参数）：
 * - add（目标文件 voiceModels 数组内无同名条目）：baseUrl 与 model 必备（解析面拒载形态同口径拒收）；
 *   patch.mode 缺省语义不入盘（absent=stream）；patch.name 在场须与 name 参数一致；
 * - update（同名条目在场）：增量手术，未提字段不动（条目内其余键原样透传）；mode='stream' 删键归缺省；
 *   patch 字段先全量校验后落盘（零部分写）；零变化不落盘。
 */
export function upsertVoiceModel(root: string | null, scope: Scope, name: string, patch: VoiceModelPatch): void {
  const { file, read } = readWriteDoc(root, scope); // 文件守卫在先：COMMENTS 先于一切内容守卫
  const label = voiceLabel(name);
  const norm = normalizePatchFields(label, patch);
  const patchName = patch.name !== undefined ? (typeof patch.name === 'string' ? patch.name.trim() : '') : undefined;
  if (patchName === '') throw new CatalogWriteError('INVALID', 'patch.name must be a non-empty string when present');
  const doc = read.doc;
  const arr = voiceModelsArrayOf(doc);
  const idx = entryIndexByName(arr, label);
  if (idx === -1) {
    if (norm.baseUrl === undefined) throw new CatalogWriteError('INVALID', `voiceModels.${label} 新建须携带 baseUrl`);
    if (norm.model === undefined) throw new CatalogWriteError('INVALID', `voiceModels.${label} 新建须携带 model`);
    if (patchName !== undefined && patchName !== label) {
      throw new CatalogWriteError('INVALID', `voiceModels 新建的 name 身份来自 name 参数，patch.name=${JSON.stringify(patchName)} 与之不符`);
    }
    const entry: Record<string, unknown> = { name: label, baseUrl: norm.baseUrl, model: norm.model };
    applyPatchFields(entry, norm);
    // add 缺省形态瘦身后补键序：name→baseUrl→model 在前（applyPatchFields 已落 enabled/mode/params/apiKey）
    arr.push(entry);
    finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope, root });
    return;
  }
  const cur = arr[idx] as Record<string, unknown>;
  const next = { ...cur };
  if (patchName !== undefined && patchName !== label) {
    if (entryIndexByName(arr, patchName) !== -1) {
      throw new CatalogWriteError('INVALID', `voiceModels.${patchName} 已存在，改名撞条目`);
    }
    next['name'] = patchName;
  }
  applyPatchFields(next, norm);
  if (JSON.stringify(cur) !== JSON.stringify(next)) {
    arr[idx] = next;
    finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope, root });
  }
}

/** 条目定位单点（remove/setEnabled 七行同构收口，providers locateProviderEntry 同款） */
function locateVoiceModelEntry(root: string | null, scope: Scope, name: string) {
  const { file, read } = readWriteDoc(root, scope);
  const label = voiceLabel(name);
  const doc = read.doc;
  const arr = voiceModelsArrayOf(doc);
  const idx = entryIndexByName(arr, label);
  if (idx === -1) throw new CatalogWriteError('INVALID', `voice model not found: ${scope}/voiceModels/${label}`);
  return { file, read, doc, arr, idx };
}

/** 移除一个条目：不在 → INVALID（幂等收口属调用面裁量） */
export function removeVoiceModel(root: string | null, scope: Scope, name: string): void {
  const { file, read, doc, arr, idx } = locateVoiceModelEntry(root, scope, name);
  arr.splice(idx, 1);
  finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope, root });
}

/** 启停翻转：enabled=true 删键归默认（absent 即开）、false 写 enabled:false；不在 → INVALID */
export function setVoiceModelEnabled(root: string | null, scope: Scope, name: string, enabled: boolean): void {
  const { file, read, doc, arr, idx } = locateVoiceModelEntry(root, scope, name);
  const cur = arr[idx] as Record<string, unknown>;
  const next = { ...cur };
  if (enabled) delete next['enabled'];
  else next['enabled'] = false;
  if (JSON.stringify(cur) !== JSON.stringify(next)) {
    arr[idx] = next;
    finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope, root });
  }
}
