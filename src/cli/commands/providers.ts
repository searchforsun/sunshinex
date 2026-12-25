/**
 * sunshinex providers 子命令族（Task 19，Phase D catalog CLI 族收官——§15 providers 归一化的 CLI 面；
 * Task 14 扩 api-key/spec-file/model 完整字段/model test/JSON 信封）：
 *   list [--scope=global|project] [--root <dir>] [--json]（--json 形状不变 `{providers,choices}`）
 *   add <name> --base-url=<u> --models=m1,m2,... [--api-key=<k>] [--context-window=<n>]
 *       [--reasoning-effort=<e>] [--supports-images] | --spec-file=<abs> [--consume-spec]
 *   set <name>（同 add 字段，增量更新；models 在场即整组替换；也支持 --spec-file）
 *   remove|key|test <name>
 *   model add <provider> <model> [--display-name=<n>] [--context-window=<n>] [--max-output-tokens=<n>]
 *       [--supports-images] [--supports-video] [--reasoning-effort=<e>] [--tier=small|medium|large]
 *       [--params-file=<json>]
 *   model remove <provider> <model>
 *   model move <provider> <model> --direction=up|down
 *   model test <provider> <model> [--json]（共享 config/provider-model-test；未知源/模型 NOT_FOUND exit 1，
 *       结果 {ok:false} 属诊断 exit 0）
 * 读写全走 catalog 单点（listProviders / upsertProvider / removeProvider / setProviderApiKey /
 * modelAdd / modelRemove / modelMove），CLI 零自管盘上形态——写面落 <root>/.sunshinex/settings.json
 * 或 ~/.sunshinex/settings.json 的 providers 键（key 写条目 apiKey 字段）。--models 逗号清单序即优先级
 * （choices 序 = providers 序 × models 序，model move 调序即调默认序）。providers 无 enabled 概念
 * （散键退役后的唯一事实源，不设 enable|disable——agents 族同名子命令不照搬）；源级 enabled 仅 spec
 * 允许键（透传 upsertProvider，全量同步面用）。
 * key 交互面：process.stdin.setRawMode 最小实现（逐字符读、回显 *，Ctrl+C 中止——仓内无 readline
 * mute 先例，沿 brief 裁定的最小实现；TTY 交互路径手工验收）；非 key 场景密钥经 --api-key 或
 * --spec-file 非交互落盘。test 连通探测：GET <baseUrl>/models 带解析密钥（providers 条目 apiKey 内联），
 * 10s 超时（AbortSignal.timeout，harness webfetch 先例；全局 fetch 沿 model/adapter 仓内先例），
 * 成功两行（ok 行 + 模型数行）或错误摘要一行——失败是结果不是异常（mcp test 同款裁定）；--json 输出
 * 探针结果原样（{ok:false} 诊断触探失败 exit 0，沿 mcp/voice-models JSON 诊断语义），非 JSON 保持既有
 * error 行 + exit 1。
 * 通道即语义（mcp.ts 先例）：结果面（表格/JSON/ok 行）stdout、诊断面（error/[warn]）stderr、
 * 非法参数 usage + exit 1（--json 走 INVALID_ARG 错误信封；仓内零 exit 2 先例）；CatalogWriteError →
 * error 行/错误信封 + exit 1（runCatalogWrite 单点，T15 映射）。密钥值任何输出通道零回显（ok 行、
 * JSON 信封与错误只落条目名；list --json 沿既有形状回显属用户裁定面）。
 * --scope 语义沿 catalog-common：global → 全局面（list 过滤全局键装载视图，写面落 ~/.sunshinex/）；
 * 缺省 project → root = --root 目录或 process.cwd()（写面落 <root>/.sunshinex/settings.json）。
 * --spec-file 与逐项资源旗标互斥（保留公共 --scope/--root/--json/--consume-spec）；spec 键单点
 * SPEC_KEYS，scope/root 作目标缺省（旗标优先），name 与位置参数不符 → INVALID_ARG；未知键/形态非法
 * → SPEC_INVALID（英文消息），读取完成即消费删除；--consume-spec 无 spec-file 时静默忽略（各命令族先例）。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import CliTable3 from 'cli-table3';
import { listProviders, modelAdd, modelMove, modelRemove, removeProvider, setProviderApiKey, upsertProvider } from '../../catalog/providers';
import type { ProviderModelInput, ProviderUpsertPatch } from '../../catalog/providers';
import type { Scope } from '../../catalog/types';
import { settingsPathOf } from '../../catalog/io';
import { EFFORT_ORDER, parseEffort } from '../../config/effort';
import { probeProviderModels } from '../../config/providers';
import { testProviderModel } from '../../config/provider-model-test';
import { t } from '../../i18n';
import { rejectRemoteRoot, runCatalogWrite } from './catalog-common';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

const BASE_SCHEMA = { value: ['scope', 'root'], bool: ['json'] } as const;
const LIST_SCHEMA = { value: ['scope', 'root'], bool: ['json', 'redact'] } as const;
const WRITE_SCHEMA = {
  value: ['scope', 'root', 'base-url', 'models', 'context-window', 'reasoning-effort', 'api-key', 'spec-file'],
  bool: ['json', 'consume-spec', 'supports-images', 'no-supports-images'],
} as const;
const MODEL_ADD_SCHEMA = {
  value: ['scope', 'root', 'display-name', 'context-window', 'max-output-tokens', 'reasoning-effort', 'tier', 'params-file'],
  bool: ['json', 'supports-images', 'no-supports-images', 'supports-video', 'no-supports-video'],
} as const;
const MODEL_REMOVE_SCHEMA = { value: ['scope', 'root'], bool: ['json'] } as const;
const MODEL_MOVE_SCHEMA = { value: ['scope', 'root', 'direction'], bool: ['json'] } as const;
const MODEL_TEST_SCHEMA = { value: ['scope', 'root'], bool: ['json'] } as const;

const SPEC_KEYS = ['name', 'scope', 'root', 'baseUrl', 'enabled', 'contextWindow', 'reasoningEffort', 'supportsImages', 'models', 'apiKey'] as const;
const WRITE_RESOURCE_FLAGS = ['base-url', 'models', 'context-window', 'reasoning-effort', 'api-key', 'supports-images', 'no-supports-images'] as const;
const MODEL_SPEC_KEYS = ['model', 'displayName', 'enabled', 'maxOutputTokens', 'supportsVideo', 'tier', 'contextWindow', 'reasoningEffort', 'supportsImages', 'params'] as const;
const EXPLICIT_BOOL_FLAGS = ['supports-images', 'supports-video'] as const;

type Flags = ParsedSubArgs['flags'];
type FlagBool = boolean | undefined | 'conflict';

function printUsage(): void {
  console.error(t(
    'Usage: sunshinex providers list [--scope=global|project] [--root <dir>] [--json] [--redact]'
    + ' | add <name> --base-url=<u> --models=m1,m2,... [--api-key=<k>] [--context-window=<n>] [--reasoning-effort=<e>] [--supports-images] | --spec-file=<abs> [--consume-spec]'
    + ' | set <name> (same fields as add, incremental; --spec-file supported)'
    + ' | remove|key|test <name>'
    + ' | model add <provider> <model> [--display-name=<n>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<e>] [--tier=small|medium|large] [--params-file=<json>]'
    + ' | model remove <provider> <model>'
    + ' | model move <provider> <model> --direction=up|down'
    + ' | model test <provider> <model> [--json]',
    '用法：sunshinex providers list [--scope=global|project] [--root <目录>] [--json] [--redact]'
    + ' | add <名称> --base-url=<地址> --models=m1,m2,... [--api-key=<密钥>] [--context-window=<n>] [--reasoning-effort=<强度>] [--supports-images] | --spec-file=<绝对路径> [--consume-spec]'
    + ' | set <名称>（同 add 字段，增量更新；支持 --spec-file）'
    + ' | remove|key|test <名称>'
    + ' | model add <源> <模型> [--display-name=<名称>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<强度>] [--tier=small|medium|large] [--params-file=<JSON 路径>]'
    + ' | model remove <源> <模型>'
    + ' | model move <源> <模型> --direction=up|down'
    + ' | model test <源> <模型> [--json]',
  ));
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  if (json) return emitError('INVALID_ARG', 'usage: sunshinex providers list|add|set|remove|key|test|model ...', true);
  printUsage();
  return 1;
}

/** ok 行的落盘文件路径（写落位 = 装载读位）：catalog settingsPathOf 单点 */
function settingsFileOf(scope: 'global' | 'project', root: string | null): string {
  return settingsPathOf(scope, root);
}

/** 显式布尔形态归一（Task 19 既有口径保留）：--supports-images=true|false 折成内部 bare/no- 形态，
 *  parseSubArgs bool 只认 bare；他值保持原样落 bad（防 --supports-images=yes 静默失效） */
function normalizeExplicitBoolFlags(args: string[]): string[] {
  const out: string[] = [];
  for (const a of args) {
    let replaced = false;
    for (const name of EXPLICIT_BOOL_FLAGS) {
      if (a === `--${name}=true`) { out.push(`--${name}`); replaced = true; break; }
      if (a === `--${name}=false`) { out.push(`--no-${name}`); replaced = true; break; }
    }
    if (!replaced) out.push(a);
  }
  return out;
}

/** 布尔旗求值：bare=true / no-*=false；两形态同现 → conflict（usage 错） */
function explicitBool(flags: Flags, name: 'supports-images' | 'supports-video'): FlagBool {
  const yes = flags[name] === true;
  const no = flags[`no-${name}`] === true;
  if (yes && no) return 'conflict';
  return yes ? true : no ? false : undefined;
}

interface Target {
  scope: Scope;
  root: string | null;
}

/** 目标解析：--scope 缺省 project（沿既有 providers CLI 口径）；spec 的 scope/root 仅作缺省兜底 */
function resolveProviderTarget(
  flags: Flags,
  spec?: Record<string, unknown>,
): Target | { code: 'INVALID_ARG' | 'SPEC_INVALID' | 'UNSUPPORTED_REMOTE_ROOT'; error: string } {
  const rawScope = flags.scope;
  if (typeof rawScope === 'string' && rawScope !== 'global' && rawScope !== 'project') {
    return { code: 'INVALID_ARG', error: '--scope must be global|project' };
  }
  if (flags.root === '') return { code: 'INVALID_ARG', error: '--root must be non-empty' };
  let specScope: Scope | undefined;
  if (spec?.['scope'] !== undefined) {
    if (spec['scope'] !== 'global' && spec['scope'] !== 'project') {
      return { code: 'SPEC_INVALID', error: 'spec field "scope" must be "global" or "project"' };
    }
    specScope = spec['scope'];
  }
  let specRoot: string | undefined;
  if (spec?.['root'] !== undefined) {
    if (typeof spec['root'] !== 'string' || spec['root'] === '') {
      return { code: 'SPEC_INVALID', error: 'spec field "root" must be a non-empty string' };
    }
    specRoot = spec['root'];
  }
  const scope: Scope = typeof rawScope === 'string' ? rawScope : specScope ?? 'project';
  const rawRoot = typeof flags.root === 'string' ? flags.root : specRoot;
  const remote = rejectRemoteRoot(rawRoot);
  if (remote !== undefined) return remote;
  const root = scope === 'project' ? path.resolve(rawRoot ?? process.cwd()) : null;
  return { scope, root };
}

/* ---------- list ---------- */

/** 列表脱敏（--redact）：按键剔除内联 apiKey（providers/choices 两面同判），保留 apiKeyPresent 布尔 */
function redactApiKey<T extends object>(rows: T[]): Array<Omit<T, 'apiKey'>> {
  return rows.map((row) => {
    const { apiKey: _apiKey, ...rest } = row as T & { apiKey?: unknown };
    return rest;
  });
}

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, LIST_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return usageError(json);
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const view = listProviders(target.root);
  if (json) {
    // --json 输出 {providers, choices} 双面（既有形状不变；providers=文件结构镜像含 apiKeyEnv/apiKeyPresent
    // 在场布尔；choices=展平生效值含 tier 标注）——warnings 走 stderr 不混数据面。
    // --redact：创建类 skill 预扫描用（避免内联密钥进入模型上下文/会话日志），默认形状保留 2026-11-22 回显裁定。
    const body = p.flags.redact === true
      ? { providers: redactApiKey(view.providers), choices: redactApiKey(view.choices) }
      : { providers: view.providers, choices: view.choices };
    console.log(JSON.stringify(body, null, 2));
  } else {
    // 表格（cli-table3，style 清空色码沿 plugins 先例，输出保持纯文本可管道）；key 列只标在场布尔
    const table = new CliTable3({
      head: ['name', t('key', '密钥'), 'baseUrl', 'models'],
      style: { head: [], border: [] },
    });
    for (const pv of view.providers) {
      table.push([pv.name, pv.apiKeyPresent ? 'set' : '-', pv.baseUrl, pv.models.map((m) => m.model).join(',')]);
    }
    console.log(table.toString());
  }
  for (const w of view.warnings) console.warn(`[warn] ${w}`);
  return 0;
}

/* ---------- add / set（upsert 两面） ---------- */

/** spec 字段校验（英文消息；未知键由 loadSpecFile 的 SPEC_KEYS 拒）：类型/闭集/正数性就地判，
 *  枚举细节（模型条目）交 catalog 写面兜底（写面同源严格口径） */
function validateModelSpec(raw: unknown, index: number): string | undefined {
  const at = `spec field "models[${index}]"`;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return `${at} must be an object`;
  const rec = raw as Record<string, unknown>;
  const unknownKey = Object.keys(rec).find((k) => !(MODEL_SPEC_KEYS as readonly string[]).includes(k));
  if (unknownKey !== undefined) return `${at} unknown field: ${unknownKey}`;
  if (typeof rec['model'] !== 'string' || rec['model'].trim() === '') return `${at}.model must be a non-empty string`;
  if (rec['displayName'] !== undefined && typeof rec['displayName'] !== 'string') return `${at}.displayName must be a string`;
  for (const key of ['enabled', 'supportsImages', 'supportsVideo'] as const) {
    if (rec[key] !== undefined && typeof rec[key] !== 'boolean') return `${at}.${key} must be a boolean`;
  }
  for (const key of ['contextWindow', 'maxOutputTokens'] as const) {
    const v = rec[key];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v <= 0)) {
      return `${at}.${key} must be a positive number`;
    }
  }
  const effort = rec['reasoningEffort'];
  if (effort !== undefined && (typeof effort !== 'string' || parseEffort(effort) === undefined)) {
    return `${at}.reasoningEffort must be one of ${EFFORT_ORDER.join('|')}`;
  }
  const tier = rec['tier'];
  if (tier !== undefined && tier !== 'small' && tier !== 'medium' && tier !== 'large') {
    return `${at}.tier must be small|medium|large`;
  }
  const params = rec['params'];
  if (params !== undefined && (params === null || typeof params !== 'object' || Array.isArray(params))) {
    return `${at}.params must be an object`;
  }
  return undefined;
}

/** spec 字段类型守卫（未知键已由 loadSpecFile 拒；scope/root 在 resolveProviderTarget 校验） */
function validateSpecFields(spec: Record<string, unknown>): string | undefined {
  for (const key of ['name', 'baseUrl', 'apiKey'] as const) {
    if (spec[key] !== undefined && typeof spec[key] !== 'string') return `spec field "${key}" must be a string`;
  }
  if (typeof spec['name'] === 'string' && spec['name'].trim() === '') return 'spec field "name" must be a non-empty string';
  if (typeof spec['baseUrl'] === 'string' && spec['baseUrl'].trim() === '') return 'spec field "baseUrl" must be a non-empty string';
  for (const key of ['enabled', 'supportsImages'] as const) {
    if (spec[key] !== undefined && typeof spec[key] !== 'boolean') return `spec field "${key}" must be a boolean`;
  }
  const cw = spec['contextWindow'];
  if (cw !== undefined && (typeof cw !== 'number' || !Number.isFinite(cw) || cw <= 0)) {
    return 'spec field "contextWindow" must be a positive number';
  }
  const effort = spec['reasoningEffort'];
  if (effort !== undefined && (typeof effort !== 'string' || parseEffort(effort) === undefined)) {
    return `spec field "reasoningEffort" must be one of ${EFFORT_ORDER.join('|')}`;
  }
  const models = spec['models'];
  if (models !== undefined) {
    if (!Array.isArray(models)) return 'spec field "models" must be an array';
    for (let i = 0; i < models.length; i++) {
      const invalid = validateModelSpec(models[i], i);
      if (invalid !== undefined) return invalid;
    }
  }
  return undefined;
}

/** spec 资源字段 → upsert patch + 条目密钥（apiKey 不入 patch：写面经 setProviderApiKey 单点落条目） */
function patchFromSpec(spec: Record<string, unknown>): { patch: ProviderUpsertPatch; apiKey?: string } {
  const patch: ProviderUpsertPatch = {};
  if (typeof spec['baseUrl'] === 'string') patch.baseUrl = spec['baseUrl'];
  if (typeof spec['enabled'] === 'boolean') patch.enabled = spec['enabled'];
  if (typeof spec['contextWindow'] === 'number') patch.contextWindow = spec['contextWindow'];
  if (typeof spec['reasoningEffort'] === 'string') patch.reasoningEffort = spec['reasoningEffort'] as ProviderUpsertPatch['reasoningEffort'];
  if (typeof spec['supportsImages'] === 'boolean') patch.supportsImages = spec['supportsImages'];
  if (Array.isArray(spec['models'])) patch.models = spec['models'] as ProviderModelInput[];
  const apiKey = typeof spec['apiKey'] === 'string' ? spec['apiKey'] : undefined;
  return { patch, ...(apiKey !== undefined ? { apiKey } : {}) };
}

interface WriteFlagFields {
  baseUrl?: string;
  models?: ProviderModelInput[];
  contextWindow?: number;
  reasoningEffort?: string;
  supportsImages?: boolean;
  apiKey?: string;
}

/** add/set 旗标解析（数值形状归 CLI，正数性/枚举归 catalog 写面） */
function parseWriteFlags(flags: Flags): { ok: true; fields: WriteFlagFields } | { ok: false } {
  const fields: WriteFlagFields = {};
  if (flags['base-url'] !== undefined) {
    if (typeof flags['base-url'] !== 'string' || flags['base-url'].trim() === '') return { ok: false };
    fields.baseUrl = flags['base-url'];
  }
  if (flags['models'] !== undefined) {
    if (typeof flags['models'] !== 'string') return { ok: false };
    // 逗号清单：trim 逐段，空段拒识（`--models=a,,b` 是打字错误不是空模型名）
    const list = flags['models'].split(',').map((s) => s.trim());
    if (list.length === 0 || list.some((s) => s === '')) return { ok: false };
    fields.models = list.map((m): ProviderModelInput => ({ model: m }));
  }
  if (flags['context-window'] !== undefined) {
    const v = flags['context-window'];
    if (typeof v !== 'string' || !/^\d+(\.\d+)?$/.test(v) || !Number.isFinite(Number(v))) return { ok: false };
    fields.contextWindow = Number(v);
  }
  if (flags['reasoning-effort'] !== undefined) {
    const v = flags['reasoning-effort'];
    if (typeof v !== 'string' || v === '') return { ok: false };
    fields.reasoningEffort = v;
  }
  if (flags['api-key'] !== undefined) {
    if (typeof flags['api-key'] !== 'string') return { ok: false };
    fields.apiKey = flags['api-key'];
  }
  const images = explicitBool(flags, 'supports-images');
  if (images === 'conflict') return { ok: false };
  if (images !== undefined) fields.supportsImages = images;
  return { ok: true, fields };
}

function writeCmd(args: string[], verb: 'add' | 'set'): number {
  const p = parseSubArgs(normalizeExplicitBoolFlags(args), WRITE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 1) return usageError(json);
  const specPath = typeof p.flags['spec-file'] === 'string' ? p.flags['spec-file'] : undefined;
  if (specPath !== undefined) {
    const used = WRITE_RESOURCE_FLAGS.find((k) => p.flags[k] !== undefined);
    if (used !== undefined) {
      const shown = used.startsWith('no-') ? used.slice(3) : used;
      return emitError('INVALID_ARG', `--spec-file cannot be combined with --${shown}`, json);
    }
  }
  const loaded = specPath !== undefined ? loadSpecFile(specPath, p.flags['consume-spec'] === true, SPEC_KEYS) : undefined;
  if (loaded !== undefined && !loaded.ok) return emitError(loaded.code, loaded.error, json);
  const spec = loaded !== undefined && loaded.ok ? loaded.spec : undefined;
  if (spec !== undefined) {
    const invalid = validateSpecFields(spec);
    if (invalid !== undefined) return emitError('SPEC_INVALID', invalid, json);
  }
  const target = resolveProviderTarget(p.flags, spec);
  if ('error' in target) return emitError(target.code, target.error, json);
  const specName = typeof spec?.['name'] === 'string' ? spec['name'].trim() : undefined;
  const positionalName = p.positional[0]?.trim();
  if (specName !== undefined && positionalName !== undefined && positionalName !== specName) {
    return emitError('INVALID_ARG', `provider name mismatch: positional ${JSON.stringify(positionalName)} vs spec ${JSON.stringify(specName)}`, json);
  }
  const name = positionalName ?? specName ?? '';
  if (name === '') {
    return spec === undefined ? usageError(json) : emitError('INVALID_ARG', 'provider name required', json);
  }
  let patch: ProviderUpsertPatch;
  let apiKey: string | undefined;
  if (spec !== undefined) {
    const fromSpec = patchFromSpec(spec);
    patch = fromSpec.patch;
    apiKey = fromSpec.apiKey;
    if (verb === 'add' && patch.baseUrl === undefined) {
      return emitError('SPEC_INVALID', 'spec field "baseUrl" is required', json);
    }
    if (verb === 'set') {
      const anyField = patch.baseUrl !== undefined || patch.enabled !== undefined || patch.models !== undefined
        || patch.contextWindow !== undefined || patch.reasoningEffort !== undefined || patch.supportsImages !== undefined
        || apiKey !== undefined;
      if (!anyField) return usageError(json);
    }
  } else {
    const parsedFlags = parseWriteFlags(p.flags);
    if (!parsedFlags.ok) return usageError(json);
    const f = parsedFlags.fields;
    patch = {
      ...(f.baseUrl !== undefined ? { baseUrl: f.baseUrl } : {}),
      ...(f.models !== undefined ? { models: f.models } : {}),
      ...(f.contextWindow !== undefined ? { contextWindow: f.contextWindow } : {}),
      ...(f.reasoningEffort !== undefined ? { reasoningEffort: f.reasoningEffort as ProviderUpsertPatch['reasoningEffort'] } : {}),
      ...(f.supportsImages !== undefined ? { supportsImages: f.supportsImages } : {}),
    };
    apiKey = f.apiKey;
    // add 必需 --base-url + 非空 --models（catalog add 路径同口径；缺旗标属用法错归 usage）
    if (verb === 'add' && (patch.baseUrl === undefined || patch.models === undefined)) return usageError(json);
    // set 至少携带一个字段旗标（零字段 = 无从增量，静默 ok 是伪成功）
    if (verb === 'set') {
      const anyField = patch.baseUrl !== undefined || patch.models !== undefined || patch.contextWindow !== undefined
        || patch.reasoningEffort !== undefined || patch.supportsImages !== undefined || apiKey !== undefined;
      if (!anyField) return usageError(json);
    }
  }
  const code = runCatalogWrite(() => {
    upsertProvider(target.root, target.scope, name, patch);
    if (apiKey !== undefined) setProviderApiKey(target.root, target.scope, name, apiKey);
  }, json);
  if (code !== 0) return code;
  if (json) {
    emitJson({ ok: true, name, scope: target.scope });
  } else if (verb === 'add') {
    console.log(t(
      `ok: provider ${name} (${target.scope} ${settingsFileOf(target.scope, target.root)})`,
      `ok：provider ${name}（${target.scope} ${settingsFileOf(target.scope, target.root)}）`,
    ));
  } else {
    console.log(t(
      `ok: provider ${name} updated (${target.scope} ${settingsFileOf(target.scope, target.root)})`,
      `ok：provider ${name} 已更新（${target.scope} ${settingsFileOf(target.scope, target.root)}）`,
    ));
  }
  return 0;
}

/* ---------- remove / key / test ---------- */

function removeCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!.trim();
  if (name === '') return usageError(json);
  const code = runCatalogWrite(() => removeProvider(target.root, target.scope, name), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, name, scope: target.scope });
  else console.log(t(`ok: removed provider ${name} (${target.scope})`, `ok：已移除 provider ${name}（${target.scope}）`));
  return 0;
}

/** 单块扫描产物：done=false → buf 已累计、echo 为本块回显串；done=true → value=提交值（undefined=中止） */
type ScanOutcome = { done: false; buf: string; echo: string } | { done: true; value: string | undefined };

/**
 * 单块逐字符扫描（纯函数，测试可注入）：raw 模式下 stdin 按块送达——粘贴块会把密钥文本与终止符
 * 合并在一块（剪贴板尾随换行 → 'abc\r'），逐块等值检查会漏判终止符致其嵌入存入的密钥（静默凭据
 * 损坏）。逐字符扫描：\r/\n 即终止（提交已收集值）、\x03 中止（raw 模式不生成 SIGINT，须手动
 * 识别）、\x7f/\b 退格删一位、\x1b 跳过整条控制序列（CSI/SS3：ESC + 引入字节 + 参数/中间字节 +
 * 最终字节）、其余 C0 控制字符忽略、可打印字符入缓冲并计一次回显位。
 */
export function scanChunk(s: string, buf: string): ScanOutcome {
  let out = buf;
  let echo = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '\r' || ch === '\n') return { done: true, value: out };
    if (ch === '\x03') return { done: true, value: undefined };
    if (ch === '\x7f' || ch === '\b') {
      if (out.length > 0) {
        out = out.slice(0, -1);
        echo += '\b \b'; // 退格回显位擦除
      }
      continue;
    }
    if (ch === '\x1b') {
      if (s[i + 1] === '[' || s[i + 1] === 'O') {
        i += 2; // 跳过 ESC 与引入字节
        while (i < s.length && s.charCodeAt(i) <= 0x3f) i++; // 参数/中间字节（0x20–0x3F）
        // i 停在最终字节（0x40–0x7E）上——留给 for 的 i++ 消费，此处不得再跳（防吞后续可打印字符）
      } // 裸 ESC：仅忽略该字符
      continue;
    }
    if (ch.charCodeAt(0) < 0x20) continue; // 其余 C0 控制字符忽略（不入缓冲不回显）
    out += ch;
    echo += '*';
  }
  return { done: false, buf: out, echo };
}

/**
 * 隐藏输入最小实现（brief 裁定：setRawMode 逐字符读，仓内无 readline mute 先例）：回显 * 逐位
 * 累计，回车结束；块解析与终端态维护分立——块内容裁定全在 scanChunk 纯函数（可注入钉测）；
 * 回显/终止通路异常时恢复 cooked 模式再上抛（终端态守卫，防异常路径挂死 raw 终端）。
 * 密钥值只经返回值交付写面，无任何回显路径。
 */
function readHiddenLine(prompt: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    try {
      stdin.setRawMode(true);
    } catch {
      // 非 TTY 直调兜底（keyCmd 的 TTY 门先行，此处只防进程内直跑挂死）
    }
    let buf = '';
    const finish = (value: string | undefined): void => {
      stdin.removeListener('data', onData);
      try {
        stdin.setRawMode(false);
      } catch {
        // 终端态恢复失败不掩盖原异常
      }
      stdin.pause();
      process.stdout.write('\n');
      resolve(value);
    };
    const onData = (chunk: Buffer | string): void => {
      try {
        const outcome = scanChunk(chunk.toString('utf8'), buf);
        if (outcome.done) return finish(outcome.value);
        buf = outcome.buf;
        if (outcome.echo !== '') process.stdout.write(outcome.echo);
      } catch (e) {
        // 异常路径终端态守卫：回显/终止通路抛（如管道对面 EPIPE）先恢复 cooked 模式再上抛
        // （finish 已恢复过则本次为幂等兜底；恢复失败不掩盖原异常）
        try {
          stdin.setRawMode(false);
        } catch { /* 流已毁/已 cooked */ }
        throw e;
      }
    };
    stdin.on('data', onData);
  });
}

async function keyCmd(args: string[]): Promise<number> {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!.trim();
  if (name === '') return usageError(json);
  // TTY 门先于条目定位：无终端时的失败原因恒是通道错（引流 GUI 设置页/raw 编辑面），不是条目错
  if (!process.stdin.isTTY) {
    const detail = t(
      'providers key requires an interactive terminal (TTY);'
      + ' set the key via the GUI settings page or edit the providers entry apiKey field (raw) directly',
      'providers key 需要交互终端（TTY）；请经 GUI 设置页配置密钥，或直接编辑 providers 条目 apiKey 字段（raw）',
    );
    if (json) return emitError('INVALID_ARG', detail, true);
    console.error(t(`error: ${detail}`, `error：${detail}`));
    return 1;
  }
  // 在场预检（setProviderApiKey 同判据：该 scope 装载视图可见）——别让用户白打一遍密钥才报 not found
  const viewRoot = target.scope === 'project' ? target.root : null;
  if (!listProviders(viewRoot).providers.some((pv) => pv.name.trim() === name)) {
    if (json) return emitError('NOT_FOUND', `provider not found: ${name}`, true);
    console.error(t(`error: provider not found: ${name}`, `error：找不到 provider：${name}`));
    return 1;
  }
  const key = await readHiddenLine(t(`API key for ${name}: `, `${name} 的 API key：`));
  if (key === undefined) {
    if (json) return emitError('INVALID_ARG', 'aborted; nothing written', true);
    console.error(t('aborted; nothing written', '已中止；未写入任何内容'));
    return 1;
  }
  if (key === '') {
    // 空输入不落盘：交互面误触回车不等于删行（清空语义归 GUI/raw 编辑面，catalog 空串删行纪律不变）
    if (json) return emitError('INVALID_ARG', 'empty input; nothing written', true);
    console.error(t('error: empty input; nothing written', 'error：空输入；未写入任何内容'));
    return 1;
  }
  const code = runCatalogWrite(() => setProviderApiKey(target.root, target.scope, name, key), json);
  if (code !== 0) return code;
  // ok 行不带密钥值（密钥无任何输出通道）
  if (json) emitJson({ ok: true, name, scope: target.scope });
  else console.log(t(`ok: api key stored for ${name} (providers entry apiKey)`, `ok：已存 ${name} 的 API key（providers 条目）`));
  return 0;
}

const PROVIDER_PROBE_TIMEOUT_MS = 10_000;

/** 连通探测（probeMcpServer 思路的 OpenAI 端点面）：GET <baseUrl>/models 带条目 apiKey
 *  （probeProviderModels 单点,daemon model-test 端点同源;内联密钥无回退）；10s 超时（具名
 *  PROVIDER_PROBE_TIMEOUT_MS）。成功两行：ok 行 + 模型数行（OpenAI 兼容 {data:[...]} 计数;
 *  他形态如实报 unknown——2xx 即连通，计数不是连通判据）；失败是结果不是异常——error 行
 *  上屏 + exit 1（CLI 面 CI 可判定）。--json 输出探针结果原样（{ok:false} 诊断失败 exit 0，
 *  沿 mcp/voice-models JSON 诊断语义）；密钥只进请求头，零回显。
 */
async function testCmd(args: string[]): Promise<number> {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!.trim();
  if (name === '') return usageError(json);
  const entry = listProviders(target.root).providers.find((pv) => pv.name === name);
  if (entry === undefined) {
    if (json) return emitError('NOT_FOUND', `provider not found: ${name}`, true);
    console.error(t(`error: provider not found: ${name}`, `error：找不到 provider：${name}`));
    return 1;
  }
  // 连通探测单点 probeProviderModels（config/providers,daemon model-test 端点同源）;手动面
  // 超时 10s（daemon 交互面 6s 各自具名——同实现不同等待语义）
  const r = await probeProviderModels(entry, PROVIDER_PROBE_TIMEOUT_MS);
  if (json) {
    emitJson(r);
    return 0;
  }
  if (r.error !== undefined) {
    console.error(`error: ${r.error}`);
    return 1;
  }
  if (!r.ok) {
    console.error(t(
      `error: HTTP ${r.status} (${entry.baseUrl.replace(/\/+$/, '')}/models)`,
      `error：HTTP ${r.status}（${entry.baseUrl.replace(/\/+$/, '')}/models）`,
    ));
    return 1;
  }
  const count = r.count === undefined ? 'unknown' : String(r.count);
  console.log(t(`ok: ${name}`, `ok：${name}`));
  console.log(t(`models: ${count}`, `模型数：${count}`));
  return 0;
}

/* ---------- model add|remove|move|test ---------- */

/** --params-file 读取解析：路径由 CLI 进程本机解析（spec §2.2）；必须为 JSON 对象（非对象/坏 JSON 就地报错） */
function loadParamsFile(rawPath: string): { ok: true; params: Record<string, unknown> } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.resolve(rawPath), 'utf8'));
  } catch (e) {
    return { ok: false, error: `cannot read --params-file: ${rawPath} (${e instanceof Error ? e.message : String(e)})` };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '--params-file must contain a JSON object' };
  }
  return { ok: true, params: raw as Record<string, unknown> };
}

/** 模型名位置参数取值：恰两个位置参数且均非空（provider/model），否则 undefined */
function modelPositional(positional: string[]): { provider: string; model: string } | undefined {
  if (positional.length !== 2) return undefined;
  const provider = positional[0]!.trim();
  const model = positional[1]!.trim();
  if (provider === '' || model === '') return undefined;
  return { provider, model };
}

function modelAddCmd(args: string[]): number {
  const p = parseSubArgs(normalizeExplicitBoolFlags(args), MODEL_ADD_SCHEMA);
  const json = p.flags.json === true;
  const pos = modelPositional(p.positional);
  if (p.bad || pos === undefined) return usageError(json);
  const displayName = typeof p.flags['display-name'] === 'string' ? p.flags['display-name'] : undefined;
  if (displayName !== undefined && displayName === '') return usageError(json);
  let contextWindow: number | undefined;
  if (p.flags['context-window'] !== undefined) {
    const v = p.flags['context-window'];
    if (typeof v !== 'string' || v === '' || !/^\d+(\.\d+)?$/.test(v) || !Number.isFinite(Number(v))) return usageError(json);
    contextWindow = Number(v);
  }
  let maxOutputTokens: number | undefined;
  if (p.flags['max-output-tokens'] !== undefined) {
    const v = p.flags['max-output-tokens'];
    if (typeof v !== 'string' || !/^\d+$/.test(v) || Number(v) <= 0) return usageError(json);
    maxOutputTokens = Number(v);
  }
  const reasoningEffort = typeof p.flags['reasoning-effort'] === 'string' ? p.flags['reasoning-effort'] : undefined;
  if (reasoningEffort !== undefined && reasoningEffort === '') return usageError(json);
  const tier = typeof p.flags.tier === 'string' ? p.flags.tier : undefined;
  if (tier !== undefined && tier === '') return usageError(json);
  const images = explicitBool(p.flags, 'supports-images');
  const video = explicitBool(p.flags, 'supports-video');
  if (images === 'conflict' || video === 'conflict') return usageError(json);
  let params: ProviderModelInput['params'];
  if (p.flags['params-file'] !== undefined) {
    const file = p.flags['params-file'];
    if (typeof file !== 'string' || file === '') return usageError(json);
    const loaded = loadParamsFile(file);
    if (!loaded.ok) return emitError('INVALID_ARG', loaded.error, json);
    params = loaded.params as ProviderModelInput['params'];
  }
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const entry: ProviderModelInput = {
    model: pos.model,
    ...(displayName !== undefined ? { displayName } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(images !== undefined ? { supportsImages: images } : {}),
    ...(video !== undefined ? { supportsVideo: video } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort: reasoningEffort as ProviderModelInput['reasoningEffort'] } : {}),
    ...(tier !== undefined ? { tier: tier as ProviderModelInput['tier'] } : {}),
    ...(params !== undefined ? { params } : {}),
  };
  const code = runCatalogWrite(() => modelAdd(target.root, target.scope, pos.provider, entry), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, provider: pos.provider, model: pos.model, scope: target.scope });
  else console.log(t(
    `ok: model ${pos.model} added to ${pos.provider} (${target.scope})`,
    `ok：已向 ${pos.provider} 追加模型 ${pos.model}（${target.scope}）`,
  ));
  return 0;
}

function modelRemoveCmd(args: string[]): number {
  const p = parseSubArgs(args, MODEL_REMOVE_SCHEMA);
  const json = p.flags.json === true;
  const pos = modelPositional(p.positional);
  if (p.bad || pos === undefined) return usageError(json);
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const code = runCatalogWrite(() => modelRemove(target.root, target.scope, pos.provider, pos.model), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, provider: pos.provider, model: pos.model, scope: target.scope });
  else console.log(t(
    `ok: model ${pos.model} removed from ${pos.provider} (${target.scope})`,
    `ok：已从 ${pos.provider} 摘除模型 ${pos.model}（${target.scope}）`,
  ));
  return 0;
}

function modelMoveCmd(args: string[]): number {
  const p = parseSubArgs(args, MODEL_MOVE_SCHEMA);
  const json = p.flags.json === true;
  const pos = modelPositional(p.positional);
  const direction = typeof p.flags.direction === 'string' && p.flags.direction !== '' ? p.flags.direction : undefined;
  if (p.bad || pos === undefined || direction === undefined) return usageError(json);
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const code = runCatalogWrite(() => modelMove(target.root, target.scope, pos.provider, pos.model, direction as 'up' | 'down'), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, provider: pos.provider, model: pos.model, scope: target.scope });
  else console.log(t(
    `ok: model ${pos.model} moved ${direction} on ${pos.provider} (${target.scope})`,
    `ok：${pos.provider} 的模型 ${pos.model} 已${direction === 'up' ? '上' : '下'}移（${target.scope}）`,
  ));
  return 0;
}

/** model test：定位源/模型（NOT_FOUND exit 1）→ 共享 testProviderModel → 结果原样输出（{ok:false}
 *  属诊断结果 exit 0；--json 输出结果对象，人类面 ok 行或 failed 摘要） */
async function modelTestCmd(args: string[]): Promise<number> {
  const p = parseSubArgs(args, MODEL_TEST_SCHEMA);
  const json = p.flags.json === true;
  const pos = modelPositional(p.positional);
  if (p.bad || pos === undefined) return usageError(json);
  const target = resolveProviderTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const entry = listProviders(target.root).providers.find((pv) => pv.name.trim() === pos.provider);
  if (entry === undefined) return emitError('NOT_FOUND', `provider not found: ${pos.provider}`, json);
  if (!entry.models.some((m) => m.model === pos.model)) {
    return emitError('NOT_FOUND', `model not found: ${pos.provider}/${pos.model}`, json);
  }
  const result = await testProviderModel({ name: pos.provider, model: pos.model, provider: entry });
  if (json) {
    emitJson(result);
    return 0;
  }
  if (result.ok) {
    console.log(t(`ok: model ${pos.provider}/${pos.model}`, `ok：模型 ${pos.provider}/${pos.model}`));
    if (result.contextWindow !== undefined) console.log(`contextWindow: ${result.contextWindow}`);
    console.log(`image: ${result.image}`);
    return 0;
  }
  console.error(`failed: ${result.stage}: ${result.error}${result.status !== undefined ? ` (HTTP ${result.status})` : ''}`);
  return 0;
}

async function modelCmd(args: string[]): Promise<number> {
  const op = args[0];
  const rest = args.slice(1);
  if (op === 'add') return modelAddCmd(rest);
  if (op === 'remove') return modelRemoveCmd(rest);
  if (op === 'move') return modelMoveCmd(rest);
  if (op === 'test') return modelTestCmd(rest);
  return usageError(args.includes('--json'));
}

/** 命令入口：providers 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runProviders(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'add') return writeCmd(rest, 'add');
  if (sub === 'set') return writeCmd(rest, 'set');
  if (sub === 'remove') return removeCmd(rest);
  if (sub === 'key') return keyCmd(rest);
  if (sub === 'test') return testCmd(rest);
  if (sub === 'model') return modelCmd(rest);
  return usageError(args.includes('--json'));
}
