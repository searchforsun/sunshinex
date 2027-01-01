/**
 * catalog/external-agents 写面：settings.json externalAgents 键（外置智能体清单）的结构化写单点。
 * 恒全局档（config/external-agents.ts 装载单读同裁定——项目档声明本机命令=供应链攻击面，无项目
 * 作用域、无 root 参数）。写纪律沿 catalog/voice-models 同款：readWritableDoc 守卫（COMMENTS 先于
 * 一切内容守卫/INVALID 不覆盖）、writeJsonAtomic 原子写、零变化不落盘、写通知 resource='settings'
 * （config-changed 帧由 notify 直发）。条目身份 = id（多实例裁定 spec §3.3：同 preset 可多条目、
 * id 自由命名——写面唯一内容校验 = 数组内同 id 重复 INVALID；盘上条目落「preset 缺省 + 逐键覆盖」
 * 最小形态，缺省解析在装载面 parseExternalAgentsAll，写面不做缺省展开）。upsert 落盘前经
 * parseExternalAgentsAll 预检（新数组任一装载告警即 INVALID 报首条——写进去的即装载零告警面）。
 * 全部返回 void、零打印。
 */
import {
  EXTERNAL_AGENT_PRESETS,
  parseExternalAgentsAll,
  type ExternalDialect,
  type ExternalTransport,
} from '../config/external-agents';
import { CatalogWriteError, finishCatalogWrite, readWritableDoc, settingsPathOf } from './io';

/** 写面目标文件单点：恒全局 settings.json（settingsPathOf('global')=loadGlobalSettings 同源） */
function externalWriteFile(): string {
  return settingsPathOf('global', null);
}

/* ---------- 写面：upsert/remove/setEnabled ---------- */

/** upsert 输入面：可选字段按需（未提字段不动）；enabled 不在 patch——enabled 走
 *  setExternalAgentEnabled 单点。transport（P5 Task 12 增）：registry install 显式钉 'acp'
 *  （无 preset 条目解析面缺省归 'cli'——不落显式键则 registry 装的条目永远到不了 acp 面） */
export interface ExternalAgentPatch {
  preset?: string;
  name?: string;
  description?: string;
  transport?: ExternalTransport;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  dialect?: ExternalDialect;
  approval?: 'ask' | 'deny' | 'allow';
  loginHint?: string;
  probeArgs?: string[];
  /** 会话默认档位（仅 acp 传输消费；cli 条目无效果） */
  model?: string;
  mode?: string;
  config?: Record<string, string | boolean>;
  /** 登记来源元信息（registry 目录 id + 版本钉定） */
  registry?: { id: string; version: string };
}

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** doc 的 externalAgents 数组取面：键形状坏（非数组）→ 整键重置（providers/models 槽同款先例） */
function externalAgentsArrayOf(doc: Record<string, unknown>): unknown[] {
  const cur = doc['externalAgents'];
  if (Array.isArray(cur)) return cur;
  const fresh: unknown[] = [];
  doc['externalAgents'] = fresh;
  return fresh;
}

function entryIndexById(arr: unknown[], id: string): number {
  return arr.findIndex((e) => {
    const rec = asRecord(e);
    return rec !== undefined && typeof rec['id'] === 'string' && rec['id'].trim() === id;
  });
}

/** id 取面：trim 后非空（条目主键；空/非串 → INVALID） */
function idLabel(id: unknown): string {
  const label = typeof id === 'string' ? id.trim() : '';
  if (label === '') throw new CatalogWriteError('INVALID', 'externalAgents id must be a non-empty string');
  return label;
}

/** 串字段取面（trim 后非空才收）：空串/非串 → INVALID（写面严格口径——坏值即拒，不做半写） */
function requiredString(label: string, field: string, raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (v === '') throw new CatalogWriteError('INVALID', `externalAgents.${label} ${field} must be a non-empty string`);
  return v;
}

/** 串数组取面：逐项字符串；坏形 → INVALID */
function requiredStringArray(label: string, field: string, raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === 'string')) {
    throw new CatalogWriteError('INVALID', `externalAgents.${label} ${field} must be an array of strings`);
  }
  return raw as string[];
}

/** env 取面：string→string 记录；坏形 → INVALID。值原样落盘（~/$ENV: 展开属 spawn 消费面，写面不折叠） */
function requiredEnvRecord(label: string, raw: unknown): Record<string, string> {
  const rec = asRecord(raw);
  if (rec === undefined || !Object.values(rec).every((v) => typeof v === 'string')) {
    throw new CatalogWriteError('INVALID', `externalAgents.${label} env must be an object of string → string`);
  }
  return rec as Record<string, string>;
}

/** registry 取面：{id, version} 双非空串；坏形 → INVALID */
function requiredRegistryRecord(label: string, raw: unknown): { id: string; version: string } {
  const rec = asRecord(raw);
  const id = rec !== undefined && typeof rec['id'] === 'string' ? rec['id'].trim() : '';
  const version = rec !== undefined && typeof rec['version'] === 'string' ? rec['version'].trim() : '';
  if (id === '' || version === '') {
    throw new CatalogWriteError('INVALID', `externalAgents.${label} registry must be an object with non-empty string id and version`);
  }
  return { id, version };
}

/** patch 逐位校验 + 归一（仅产 patch 已提字段的归一值）；preset 在场须在预置表（表外名解析面跳条目，
 *  写面拒收——写进去的即装载零告警面） */
function normalizePatchFields(label: string, patch: ExternalAgentPatch): ExternalAgentPatch {
  const out: ExternalAgentPatch = {};
  if (patch.preset !== undefined) {
    const preset = requiredString(label, 'preset', patch.preset);
    if (EXTERNAL_AGENT_PRESETS[preset] === undefined) {
      throw new CatalogWriteError('INVALID', `externalAgents.${label} unknown preset: ${preset}`);
    }
    out.preset = preset;
  }
  if (patch.name !== undefined) out.name = requiredString(label, 'name', patch.name);
  if (patch.description !== undefined) out.description = requiredString(label, 'description', patch.description);
  if (patch.transport !== undefined) {
    const transports: ReadonlyArray<ExternalTransport> = ['cli', 'acp'];
    if (!transports.includes(patch.transport)) {
      throw new CatalogWriteError('INVALID', `externalAgents.${label} transport must be "cli" | "acp"`);
    }
    out.transport = patch.transport;
  }
  if (patch.command !== undefined) out.command = requiredString(label, 'command', patch.command);
  if (patch.args !== undefined) out.args = requiredStringArray(label, 'args', patch.args);
  if (patch.env !== undefined) out.env = requiredEnvRecord(label, patch.env);
  if (patch.dialect !== undefined) {
    const dialects: ReadonlyArray<ExternalDialect> = ['text', 'claude-stream-json', 'codex-jsonl', 'acp'];
    if (!dialects.includes(patch.dialect)) {
      throw new CatalogWriteError('INVALID', `externalAgents.${label} dialect must be "text" | "claude-stream-json" | "codex-jsonl" | "acp"`);
    }
    out.dialect = patch.dialect;
  }
  if (patch.approval !== undefined) {
    const approvals = ['ask', 'deny', 'allow'] as const;
    if (!approvals.includes(patch.approval)) {
      throw new CatalogWriteError('INVALID', `externalAgents.${label} approval must be "ask" | "deny" | "allow"`);
    }
    out.approval = patch.approval;
  }
  if (patch.loginHint !== undefined) out.loginHint = requiredString(label, 'loginHint', patch.loginHint);
  if (patch.probeArgs !== undefined) out.probeArgs = requiredStringArray(label, 'probeArgs', patch.probeArgs);
  if (patch.model !== undefined) out.model = requiredString(label, 'model', patch.model);
  if (patch.mode !== undefined) out.mode = requiredString(label, 'mode', patch.mode);
  if (patch.config !== undefined) {
    const rec = asRecord(patch.config);
    if (rec === undefined || !Object.values(rec).every((v) => typeof v === 'string' || typeof v === 'boolean')) {
      throw new CatalogWriteError('INVALID', `externalAgents.${label} config must be an object of string|boolean values`);
    }
    out.config = rec as Record<string, string | boolean>;
  }
  if (patch.registry !== undefined) out.registry = requiredRegistryRecord(label, patch.registry);
  return out;
}

/** 逐键落 patch（add/update 共用）：键在 norm 即写（校验面只产已提字段，语义=增量覆盖） */
function applyPatchFields(target: Record<string, unknown>, norm: ExternalAgentPatch): void {
  if (norm.preset !== undefined) target['preset'] = norm.preset;
  if (norm.name !== undefined) target['name'] = norm.name;
  if (norm.description !== undefined) target['description'] = norm.description;
  if (norm.transport !== undefined) target['transport'] = norm.transport;
  if (norm.command !== undefined) target['command'] = norm.command;
  if (norm.args !== undefined) target['args'] = norm.args;
  if (norm.env !== undefined) target['env'] = norm.env;
  if (norm.dialect !== undefined) target['dialect'] = norm.dialect;
  if (norm.approval !== undefined) target['approval'] = norm.approval;
  if (norm.loginHint !== undefined) target['loginHint'] = norm.loginHint;
  if (norm.probeArgs !== undefined) target['probeArgs'] = norm.probeArgs;
  if (norm.model !== undefined) target['model'] = norm.model;
  if (norm.mode !== undefined) target['mode'] = norm.mode;
  if (norm.config !== undefined) target['config'] = norm.config;
  if (norm.registry !== undefined) target['registry'] = norm.registry;
}

/** 全数组同 id 唯一性扫描（spec §3.3 唯一内容校验）：同 id 重复 → INVALID（手编档坏形的拦截面——
 *  正常 add/update 按 id 定位替换不会自造重复；id 缺失条目归 parse 预检兜底） */
function assertNoDuplicateIds(arr: unknown[]): void {
  const seen = new Set<string>();
  for (const e of arr) {
    const rec = asRecord(e);
    const id = rec !== undefined && typeof rec['id'] === 'string' ? rec['id'].trim() : '';
    if (id === '') continue;
    if (seen.has(id)) throw new CatalogWriteError('INVALID', 'duplicate external agent id');
    seen.add(id);
  }
}

/** 落盘前预检（upsert 专用）：新数组过 parseExternalAgentsAll 真解析器，任一装载告警即 INVALID
 *  报首条——零部分写（写进盘的条目装载面必零告警） */
function assertParsable(arr: unknown[], file: string): void {
  const pre = parseExternalAgentsAll(arr, file);
  if (pre.warnings.length > 0) throw new CatalogWriteError('INVALID', pre.warnings[0]!);
}

/**
 * 新增/增量更新一个外置智能体条目（身份 = id 参数）：
 * - add（externalAgents 数组内无同 id 条目）：patch.preset 与 patch.command 至少其一（无 preset 时
 *   command 必备——解析面「缺 command 跳条目」形态同口径拒收）；盘上落 {id} + preset + 覆盖键
 *   最小形态（preset 缺省展开属装载面，写面不落展开值——预置表更新即全量实例受益）；
 * - update（同 id 条目在场）：增量手术，未提字段不动（条目内其余键原样透传）；patch 提 preset
 *   未提 dialect 时删既有 dialect 键（显式盘键在装载面覆盖 preset 缺省——残留旧方言会静默压住
 *   预置值，preset 即方言单源）；零变化不落盘；
 * - 两条路径落盘前全量校验：全数组同 id 唯一 → parseExternalAgentsAll 预检（首条告警 INVALID），
 *   任一不过零写盘。
 */
export function upsertExternalAgent(id: string, patch: ExternalAgentPatch): void {
  const file = externalWriteFile();
  const read = readWritableDoc(file); // 文件守卫在先：COMMENTS 先于一切内容守卫
  const label = idLabel(id);
  const norm = normalizePatchFields(label, patch);
  const doc = read.doc;
  const arr = externalAgentsArrayOf(doc);
  const idx = entryIndexById(arr, label);
  if (idx === -1) {
    if (norm.preset === undefined && norm.command === undefined) {
      throw new CatalogWriteError('INVALID', `externalAgents.${label} must carry preset or command on create`);
    }
    const entry: Record<string, unknown> = { id: label };
    applyPatchFields(entry, norm);
    arr.push(entry);
    assertNoDuplicateIds(arr);
    assertParsable(arr, file);
    finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope: 'global', root: null });
    return;
  }
  const cur = arr[idx] as Record<string, unknown>;
  const next = { ...cur };
  applyPatchFields(next, norm);
  // preset 转档清 stale dialect：显式盘上键在装载面逐键覆盖 preset 缺省（parseExternalAgentsAll
  // 口径），转用/换挂 preset 而未显式提 dialect 时残留的旧方言键会静默压住预置方言——删键归
  // preset 单源；显式 patch.dialect 照常落键（用户显式覆盖仍有效）
  if (norm.preset !== undefined && norm.dialect === undefined) delete next['dialect'];
  if (JSON.stringify(cur) === JSON.stringify(next)) return; // 零变化不落盘
  arr[idx] = next;
  assertNoDuplicateIds(arr);
  assertParsable(arr, file);
  finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope: 'global', root: null });
}

/** 条目定位单点（remove/setEnabled 收口）：不在 → INVALID（幂等收口属调用面裁量） */
function locateExternalAgentEntry(id: string) {
  const file = externalWriteFile();
  const read = readWritableDoc(file);
  const label = idLabel(id);
  const doc = read.doc;
  const arr = externalAgentsArrayOf(doc);
  const idx = entryIndexById(arr, label);
  if (idx === -1) throw new CatalogWriteError('INVALID', `external agent not found: global/externalAgents/${label}`);
  return { file, read, doc, arr, idx };
}

/** 移除一个条目 */
export function removeExternalAgent(id: string): void {
  const { file, read, doc, arr, idx } = locateExternalAgentEntry(id);
  arr.splice(idx, 1);
  finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope: 'global', root: null });
}

/** 启停翻转：enabled=true 删键归默认（absent 即开）、false 写 enabled:false；不在 → INVALID */
export function setExternalAgentEnabled(id: string, enabled: boolean): void {
  const { file, read, doc, arr, idx } = locateExternalAgentEntry(id);
  const cur = arr[idx] as Record<string, unknown>;
  const next = { ...cur };
  if (enabled) delete next['enabled'];
  else next['enabled'] = false;
  if (JSON.stringify(cur) === JSON.stringify(next)) return; // 零变化不落盘
  arr[idx] = next;
  finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope: 'global', root: null });
}
