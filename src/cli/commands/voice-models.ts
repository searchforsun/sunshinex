/**
 * sunshinex voice-models 子命令族（creator CLI）：语音模型 list / add / update / remove / enable /
 * disable / test。
 * 读写全走 catalog/voice-models 单点（listVoiceModels / upsertVoiceModel / removeVoiceModel /
 * setVoiceModelEnabled）；兼容探测复用 serve/voice-models-probe.probeVoiceModel。
 * --scope 缺省 global（creator 默认全局）；project 的 root 取 --root 或 cwd。add/update 支持
 * 逐项旗标或 --spec-file（与资源旗标互斥，保留 --scope/--root/--json/--consume-spec）；spec 可带
 * name/scope/root 作为身份与目标缺省。密钥纪律：list/表格/JSON 不回显 apiKey 明文（仅
 * apiKeyPresent 布尔）。test 诊断结果（ok:false）exit 0，条目不存在 NOT_FOUND exit 1。
 * 通道即语义（teams/prompts 先例）：结果面 stdout、诊断面 stderr、参数用法错 JSON 错误信封
 * （--json）或 usage + exit 1。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import CliTable3 from 'cli-table3';
import { CatalogWriteError } from '../../catalog/io';
import { listVoiceModels, removeVoiceModel, setVoiceModelEnabled, upsertVoiceModel } from '../../catalog/voice-models';
import type { VoiceModelPatch } from '../../catalog/voice-models';
import type { Scope } from '../../catalog/types';
import { t } from '../../i18n';
import { probeVoiceModel } from '../../serve/voice-models-probe';
import { rejectRemoteRoot } from './catalog-common';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

const BASE_SCHEMA = { value: ['scope', 'root'], bool: ['json'] } as const;
const WRITE_SCHEMA = {
  value: ['scope', 'root', 'base-url', 'model', 'mode', 'api-key', 'params-file', 'spec-file'],
  bool: ['json', 'consume-spec', 'enabled'],
} as const;
const SPEC_KEYS = ['name', 'baseUrl', 'model', 'mode', 'apiKey', 'params', 'enabled', 'scope', 'root'] as const;
const WRITE_FLAG_KEYS = ['base-url', 'model', 'mode', 'api-key', 'params-file', 'enabled'] as const;

export const VOICE_FLAG_KEYS: readonly string[] = [...WRITE_SCHEMA.value, ...WRITE_SCHEMA.bool];

function usage(): string {
  return t(
    'usage: sunshinex voice-models list [--scope=global|project] [--root <dir>] [--json]'
    + ' | add|update <name> [--base-url=<u>] [--model=<m>] [--mode=stream|batch] [--api-key=<k>] [--params-file=<json>] [--enabled] [--scope=global|project] [--root <dir>] [--json]'
    + ' | add|update [<name>] --spec-file=<abs> [--consume-spec] [--scope=global|project] [--root <dir>] [--json]'
    + ' | remove|enable|disable|test <name> [--scope=global|project] [--root <dir>] [--json]',
    '用法：sunshinex voice-models list [--scope=global|project] [--root <目录>] [--json]'
    + ' | add|update <名称> [--base-url=<地址>] [--model=<模型>] [--mode=stream|batch] [--api-key=<密钥>] [--params-file=<JSON 路径>] [--enabled] [--scope=global|project] [--root <目录>] [--json]'
    + ' | add|update [<名称>] --spec-file=<绝对路径> [--consume-spec] [--scope=global|project] [--root <目录>] [--json]'
    + ' | remove|enable|disable|test <名称> [--scope=global|project] [--root <目录>] [--json]',
  );
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  return emitError('INVALID_ARG', json ? 'usage: sunshinex voice-models list|add|update|remove|enable|disable|test ...' : usage(), json);
}

interface Target {
  scope: Scope;
  root: string | null;
}

/** 目标解析：--scope 缺省 global；project 的 root 取 --root（spec 的 scope/root 仅作缺省兜底）或 cwd */
function resolveVoiceTarget(
  flags: ParsedSubArgs['flags'],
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
  const scope: Scope = typeof rawScope === 'string' ? rawScope : specScope ?? 'global';
  const rawRoot = typeof flags.root === 'string' ? flags.root : specRoot;
  const remote = rejectRemoteRoot(rawRoot);
  if (remote !== undefined) return remote;
  const root = scope === 'project' ? path.resolve(rawRoot ?? process.cwd()) : null;
  return { scope, root };
}

/** spec 字段类型守卫（未知键已由 loadSpecFile 拒；scope/root 在 resolveVoiceTarget 校验） */
function validateSpecFields(spec: Record<string, unknown>): string | undefined {
  for (const key of ['name', 'baseUrl', 'model', 'apiKey'] as const) {
    if (spec[key] !== undefined && typeof spec[key] !== 'string') return `spec field "${key}" must be a string`;
  }
  if (spec.mode !== undefined && spec.mode !== 'stream' && spec.mode !== 'batch') {
    return 'spec field "mode" must be "stream" or "batch"';
  }
  if (spec.params !== undefined && (typeof spec.params !== 'object' || spec.params === null || Array.isArray(spec.params))) {
    return 'spec field "params" must be an object';
  }
  if (spec.enabled !== undefined && typeof spec.enabled !== 'boolean') return 'spec field "enabled" must be a boolean';
  return undefined;
}

/** 旗标 patch：模式枚举与 params-file 读/解析就地报错（不抛裸异常） */
function patchFromFlags(flags: ParsedSubArgs['flags']): { ok: true; patch: VoiceModelPatch } | { ok: false; error: string } {
  const patch: VoiceModelPatch = {};
  if (typeof flags['base-url'] === 'string') patch.baseUrl = flags['base-url'];
  if (typeof flags.model === 'string') patch.model = flags.model;
  if (flags.mode !== undefined) {
    if (flags.mode !== 'stream' && flags.mode !== 'batch') return { ok: false, error: '--mode must be stream|batch' };
    patch.mode = flags.mode;
  }
  if (typeof flags['api-key'] === 'string') patch.apiKey = flags['api-key'];
  if (typeof flags['params-file'] === 'string') {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(path.resolve(flags['params-file']), 'utf8'));
    } catch (e) {
      return { ok: false, error: `cannot read --params-file: ${flags['params-file']} (${e instanceof Error ? e.message : String(e)})` };
    }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: '--params-file must contain a JSON object' };
    }
    patch.params = raw as VoiceModelPatch['params'];
  }
  if (flags.enabled === true) patch.enabled = true;
  return { ok: true, patch };
}

/** spec 资源字段 → patch（类型已由 validateSpecFields 守卫） */
function patchFromSpec(spec: Record<string, unknown>, base: VoiceModelPatch): VoiceModelPatch {
  return {
    ...base,
    ...(typeof spec['baseUrl'] === 'string' ? { baseUrl: spec['baseUrl'] } : {}),
    ...(typeof spec['model'] === 'string' ? { model: spec['model'] } : {}),
    ...(spec['mode'] === 'stream' || spec['mode'] === 'batch' ? { mode: spec['mode'] } : {}),
    ...(typeof spec['apiKey'] === 'string' ? { apiKey: spec['apiKey'] } : {}),
    ...(spec['params'] !== undefined && typeof spec['params'] === 'object' && spec['params'] !== null
      ? { params: spec['params'] as VoiceModelPatch['params'] }
      : {}),
    ...(typeof spec['enabled'] === 'boolean' ? { enabled: spec['enabled'] } : {}),
  };
}

/* ---------- list ---------- */

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return usageError(json);
  const target = resolveVoiceTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const view = listVoiceModels(target.root);
  if (json) {
    emitJson({
      ok: true,
      entries: view.entries.map(({ apiKey: _apiKey, ...rest }) => rest),
      warnings: view.warnings,
    });
  } else {
    const table = new CliTable3({
      head: ['name', 'model', 'mode', t('enabled', '启用'), 'baseUrl', 'apiKey'],
      style: { head: [], border: [] },
    });
    for (const e of view.entries) {
      table.push([e.name, e.model, e.mode, e.enabled ? 'on' : 'off', e.baseUrl, e.apiKeyPresent ? 'set' : '']);
    }
    console.log(table.toString());
    for (const w of view.warnings) console.warn(`[warn] ${w}`);
  }
  return 0;
}

/* ---------- add / update ---------- */

function writeCmd(args: string[], verb: 'add' | 'update'): number {
  const p = parseSubArgs(args, WRITE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 1) return usageError(json);
  const specPath = typeof p.flags['spec-file'] === 'string' ? p.flags['spec-file'] : undefined;
  // spec §2.2：--spec-file 与资源旗标互斥（公共 --scope/--root/--json/--consume-spec 保留）
  if (specPath !== undefined) {
    const used = WRITE_FLAG_KEYS.find((k) => p.flags[k] !== undefined);
    if (used !== undefined) return emitError('INVALID_ARG', `--spec-file cannot be combined with --${used}`, json);
  }
  const loaded = specPath !== undefined ? loadSpecFile(specPath, p.flags['consume-spec'] === true, SPEC_KEYS) : undefined;
  if (loaded !== undefined && !loaded.ok) return emitError(loaded.code, loaded.error, json);
  const spec = loaded !== undefined && loaded.ok ? loaded.spec : undefined;
  if (spec !== undefined) {
    const invalid = validateSpecFields(spec);
    if (invalid !== undefined) return emitError('SPEC_INVALID', invalid, json);
  }
  const target = resolveVoiceTarget(p.flags, spec);
  if ('error' in target) return emitError(target.code, target.error, json);
  const specName = typeof spec?.['name'] === 'string' ? spec['name'].trim() : undefined;
  const positionalName = p.positional[0]?.trim();
  if (specName !== undefined && positionalName !== undefined && positionalName !== specName) {
    return emitError('INVALID_ARG', `voice model name mismatch: positional ${JSON.stringify(positionalName)} vs spec ${JSON.stringify(specName)}`, json);
  }
  const name = positionalName ?? specName ?? '';
  if (name === '') return emitError('INVALID_ARG', 'voice model name required', json);
  const flagPatch = patchFromFlags(p.flags);
  if (!flagPatch.ok) return emitError('INVALID_ARG', flagPatch.error, json);
  const patch = spec !== undefined ? patchFromSpec(spec, flagPatch.patch) : flagPatch.patch;
  try {
    upsertVoiceModel(target.root, target.scope, name, patch);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, name, scope: target.scope });
  else console.log(t(
    `ok: voice model ${name} ${verb === 'add' ? 'saved' : 'updated'} (${target.scope})`,
    `ok：语音模型 ${name} 已${verb === 'add' ? '保存' : '更新'}（${target.scope}）`,
  ));
  return 0;
}

/* ---------- remove / enable / disable ---------- */

function removeCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveVoiceTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!.trim();
  if (name === '') return emitError('INVALID_ARG', 'voice model name required', json);
  try {
    removeVoiceModel(target.root, target.scope, name);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, name, scope: target.scope });
  else console.log(t(`ok: removed voice model ${name} (${target.scope})`, `ok：已移除语音模型 ${name}（${target.scope}）`));
  return 0;
}

function toggleCmd(args: string[], enabled: boolean): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveVoiceTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!.trim();
  if (name === '') return emitError('INVALID_ARG', 'voice model name required', json);
  try {
    setVoiceModelEnabled(target.root, target.scope, name, enabled);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, name, scope: target.scope, enabled });
  else console.log(t(
    `ok: voice model ${name} ${enabled ? 'enabled' : 'disabled'} (${target.scope})`,
    `ok：语音模型 ${name} 已${enabled ? '启用' : '停用'}（${target.scope}）`,
  ));
  return 0;
}

/* ---------- test ---------- */

async function testCmd(args: string[]): Promise<number> {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveVoiceTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!.trim();
  if (name === '') return emitError('INVALID_ARG', 'voice model name required', json);
  const entry = listVoiceModels(target.root).entries.find((e) => e.name === name);
  if (entry === undefined) return emitError('NOT_FOUND', `voice model not found: ${name}`, json);
  let outcome: { ok: boolean; error?: string };
  try {
    outcome = await probeVoiceModel({
      baseUrl: entry.baseUrl,
      model: entry.model,
      mode: entry.mode,
      ...(entry.apiKey !== undefined ? { apiKey: entry.apiKey } : {}),
      ...(entry.params !== undefined ? { params: entry.params } : {}),
    });
  } catch (e) {
    // 探测实现可能同步抛（如 ws 对非法 URL 抛 SyntaxError）——诊断面统一归一为 {ok:false} 而非崩 CLI
    outcome = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (json) emitJson(outcome.ok ? { ok: true } : { ok: false, error: outcome.error ?? 'incompatible' });
  else console.log(outcome.ok ? t('ok: voice model is compatible', 'ok：语音模型连接正常') : `failed: ${outcome.error ?? 'incompatible'}`);
  return 0;
}

/** 命令入口：voice-models 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runVoiceModels(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'add') return writeCmd(rest, 'add');
  if (sub === 'update') return writeCmd(rest, 'update');
  if (sub === 'remove') return removeCmd(rest);
  if (sub === 'enable') return toggleCmd(rest, true);
  if (sub === 'disable') return toggleCmd(rest, false);
  if (sub === 'test') return testCmd(rest);
  return emitError('INVALID_ARG', 'unknown voice-models subcommand', args.includes('--json'));
}
