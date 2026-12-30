/**
 * sunshinex external-agents 子命令族（creator CLI）：外置编程智能体 list / add / update /
 * remove / enable / disable / test。
 * 读写全走 catalog/external-agents 单点（upsertExternalAgent / removeExternalAgent /
 * setExternalAgentEnabled），装载走 config/external-agents.loadExternalAgents（恒全局档——无
 * scope/root，项目档声明本机命令属供应链攻击面）；安装态探测复用 config/external-agent-probe
 * 共享单点（serve 配置面同源）。list 输出 entries + 七家 presets 摘要；add/update 支持预设或
 * 自定义旗标与 --spec-file；test 诊断结果 exit 0（status/detail/version），条目不存在
 * NOT_FOUND exit 1。通道即语义（teams/voice-models 先例）：结果面 stdout、诊断面 stderr、参数
 * 用法错 JSON 错误信封（--json）或 usage + exit 1。
 */
import CliTable3 from 'cli-table3';
import { CatalogWriteError } from '../../catalog/io';
import { removeExternalAgent, setExternalAgentEnabled, upsertExternalAgent } from '../../catalog/external-agents';
import type { ExternalAgentPatch } from '../../catalog/external-agents';
import { EXTERNAL_AGENT_PRESETS, loadExternalAgents } from '../../config/external-agents';
import type { ExternalDialect } from '../../config/external-agents';
import { probeExternalAgent } from '../../config/external-agent-probe';
import type { ExternalAgentProbeResult } from '../../config/external-agent-probe';
import { ProcessSandbox } from '../../harness/security/sandbox';
import { t } from '../../i18n';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

const BASE_SCHEMA = { bool: ['json'] } as const;
/** test 子命令：--timeout-ms 动态探测超时（ms，正整数；缺省 15s / SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS） */
const TEST_SCHEMA = { value: ['timeout-ms'], bool: ['json'] } as const;
const WRITE_SCHEMA = {
  value: ['preset', 'name', 'description', 'command', 'dialect', 'approval', 'model', 'mode', 'login-hint', 'spec-file'],
  multi: ['arg', 'env', 'probe-arg'],
  bool: ['json', 'consume-spec'],
} as const;
const SPEC_KEYS = ['id', 'preset', 'name', 'description', 'command', 'args', 'env', 'dialect', 'approval', 'loginHint', 'probeArgs', 'model', 'mode', 'config', 'registry'] as const;
const WRITE_RESOURCE_FLAGS = ['preset', 'name', 'description', 'command', 'arg', 'env', 'dialect', 'approval', 'model', 'mode', 'login-hint', 'probe-arg'] as const;

const DIALECTS: readonly ExternalDialect[] = ['text', 'claude-stream-json', 'codex-jsonl', 'acp'];
const APPROVALS = ['ask', 'deny', 'allow'] as const;
type Approval = (typeof APPROVALS)[number];
const isDialect = (v: string): v is ExternalDialect => (DIALECTS as readonly string[]).includes(v);
const isApproval = (v: string): v is Approval => (APPROVALS as readonly string[]).includes(v);

export const EXTERNAL_AGENTS_FLAG_KEYS: readonly string[] = [...WRITE_SCHEMA.value, ...WRITE_SCHEMA.multi, ...WRITE_SCHEMA.bool, ...TEST_SCHEMA.value];

function usage(): string {
  return t(
    'usage: sunshinex external-agents list [--json]'
    + ' | add|update <id> (--preset=<p> | --command=<cmd> [--name=<n>] [--description=<d>] [--arg=<a>]... [--env=K=V]... [--dialect=text|claude-stream-json|codex-jsonl|acp] [--approval=ask|deny|allow] [--model=<m>] [--mode=<mode>] [--login-hint=<h>] [--probe-arg=<a>]...) [--json]'
    + ' | add|update [<id>] --spec-file=<abs> [--consume-spec] [--json]'
    + ' | remove|enable|disable <id> [--json]'
    + ' | test <id> [--timeout-ms=<ms>] [--json]',
    '用法：sunshinex external-agents list [--json]'
    + ' | add|update <id>（--preset=<预置> | --command=<命令> [--name=<名称>] [--description=<描述>] [--arg=<参数>]... [--env=K=V]... [--dialect=text|claude-stream-json|codex-jsonl|acp] [--approval=ask|deny|allow] [--model=<模型>] [--mode=<模式>] [--login-hint=<提示>] [--probe-arg=<参数>]...）[--json]'
    + ' | add|update [<id>] --spec-file=<绝对路径> [--consume-spec] [--json]'
    + ' | remove|enable|disable <id> [--json]'
    + ' | test <id> [--timeout-ms=<ms>] [--json]',
  );
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  return emitError('INVALID_ARG', json ? 'usage: sunshinex external-agents list|add|update|remove|enable|disable|test ...' : usage(), json);
}

/** spec 字段类型守卫（未知键已由 loadSpecFile 拒） */
function validateSpecFields(spec: Record<string, unknown>): string | undefined {
  for (const key of ['id', 'preset', 'name', 'description', 'command', 'dialect', 'approval', 'loginHint', 'model', 'mode'] as const) {
    if (spec[key] !== undefined && typeof spec[key] !== 'string') return `spec field "${key}" must be a string`;
  }
  if (spec['dialect'] !== undefined && !isDialect(spec['dialect'] as string)) {
    return 'spec field "dialect" must be "text" | "claude-stream-json" | "codex-jsonl" | "acp"';
  }
  if (spec['approval'] !== undefined && !isApproval(spec['approval'] as string)) {
    return 'spec field "approval" must be "ask" | "deny" | "allow"';
  }
  for (const key of ['args', 'probeArgs'] as const) {
    const raw = spec[key];
    if (raw !== undefined && (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string'))) {
      return `spec field "${key}" must be an array of strings`;
    }
  }
  if (spec['env'] !== undefined) {
    const rawEnv = spec['env'];
    if (typeof rawEnv !== 'object' || rawEnv === null || Array.isArray(rawEnv)
      || !Object.values(rawEnv as Record<string, unknown>).every((v) => typeof v === 'string')) {
      return 'spec field "env" must be an object of strings';
    }
  }
  if (spec['config'] !== undefined) {
    const rawConfig = spec['config'];
    if (typeof rawConfig !== 'object' || rawConfig === null || Array.isArray(rawConfig)
      || !Object.values(rawConfig as Record<string, unknown>).every((v) => typeof v === 'string' || typeof v === 'boolean')) {
      return 'spec field "config" must be an object of string|boolean values';
    }
  }
  if (spec['registry'] !== undefined) {
    const rawRegistry = spec['registry'];
    const rec = typeof rawRegistry === 'object' && rawRegistry !== null && !Array.isArray(rawRegistry)
      ? (rawRegistry as Record<string, unknown>)
      : undefined;
    const ok = rec !== undefined
      && typeof rec['id'] === 'string' && rec['id'].trim() !== ''
      && typeof rec['version'] === 'string' && rec['version'].trim() !== '';
    if (!ok) return 'spec field "registry" must be an object with non-empty string id and version';
  }
  return undefined;
}

function multiFlag(flags: ParsedSubArgs['flags'], key: string): string[] | undefined {
  const v = flags[key];
  return Array.isArray(v) ? v : undefined;
}

/** 旗标 patch：--env 拆首个 =、枚举就地报错（不抛裸异常） */
function patchFromFlags(flags: ParsedSubArgs['flags']): { ok: true; patch: ExternalAgentPatch } | { ok: false; error: string } {
  const patch: ExternalAgentPatch = {};
  if (typeof flags.preset === 'string') patch.preset = flags.preset;
  if (typeof flags.name === 'string') patch.name = flags.name;
  if (typeof flags.description === 'string') patch.description = flags.description;
  if (typeof flags.command === 'string') patch.command = flags.command;
  const args = multiFlag(flags, 'arg');
  if (args !== undefined) patch.args = [...args];
  const probeArgs = multiFlag(flags, 'probe-arg');
  if (probeArgs !== undefined) patch.probeArgs = [...probeArgs];
  const envFlags = multiFlag(flags, 'env');
  if (envFlags !== undefined) {
    const env: Record<string, string> = {};
    for (const pair of envFlags) {
      const eq = pair.indexOf('=');
      if (eq <= 0) return { ok: false, error: `--env must be K=V: ${pair}` };
      env[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
    patch.env = env;
  }
  if (typeof flags.dialect === 'string') {
    if (!isDialect(flags.dialect)) return { ok: false, error: `--dialect must be ${DIALECTS.join('|')}` };
    patch.dialect = flags.dialect;
  }
  if (typeof flags.approval === 'string') {
    if (!isApproval(flags.approval)) return { ok: false, error: '--approval must be ask|deny|allow' };
    patch.approval = flags.approval;
  }
  if (typeof flags['login-hint'] === 'string') patch.loginHint = flags['login-hint'];
  if (typeof flags.model === 'string') patch.model = flags.model;
  if (typeof flags.mode === 'string') patch.mode = flags.mode;
  return { ok: true, patch };
}

/** spec 资源字段 → patch（类型已由 validateSpecFields 守卫） */
function patchFromSpec(spec: Record<string, unknown>): ExternalAgentPatch {
  const patch: ExternalAgentPatch = {};
  if (typeof spec['preset'] === 'string') patch.preset = spec['preset'];
  if (typeof spec['name'] === 'string') patch.name = spec['name'];
  if (typeof spec['description'] === 'string') patch.description = spec['description'];
  if (typeof spec['command'] === 'string') patch.command = spec['command'];
  if (Array.isArray(spec['args'])) patch.args = spec['args'] as string[];
  if (Array.isArray(spec['probeArgs'])) patch.probeArgs = spec['probeArgs'] as string[];
  if (typeof spec['env'] === 'object' && spec['env'] !== null && !Array.isArray(spec['env'])) {
    patch.env = spec['env'] as Record<string, string>;
  }
  if (typeof spec['dialect'] === 'string' && isDialect(spec['dialect'])) patch.dialect = spec['dialect'];
  if (typeof spec['approval'] === 'string' && isApproval(spec['approval'])) patch.approval = spec['approval'];
  if (typeof spec['loginHint'] === 'string') patch.loginHint = spec['loginHint'];
  if (typeof spec['model'] === 'string') patch.model = spec['model'];
  if (typeof spec['mode'] === 'string') patch.mode = spec['mode'];
  if (typeof spec['config'] === 'object' && spec['config'] !== null && !Array.isArray(spec['config'])) {
    patch.config = spec['config'] as Record<string, string | boolean>;
  }
  if (typeof spec['registry'] === 'object' && spec['registry'] !== null && !Array.isArray(spec['registry'])) {
    patch.registry = spec['registry'] as { id: string; version: string };
  }
  return patch;
}

/* ---------- list ---------- */

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return usageError(json);
  const loaded = loadExternalAgents();
  if (json) {
    emitJson({
      ok: true,
      entries: loaded.entries,
      presets: Object.entries(EXTERNAL_AGENT_PRESETS).map(([key, preset]) => ({ key, name: preset.name, command: preset.command })),
    });
  } else {
    const table = new CliTable3({
      head: ['id', 'name', t('enabled', '启用'), 'command', 'dialect', 'approval'],
      style: { head: [], border: [] },
    });
    for (const e of loaded.entries) {
      table.push([e.id, e.name, e.enabled ? 'on' : 'off', e.command, e.dialect, e.approval ?? '']);
    }
    console.log(table.toString());
  }
  for (const w of loaded.warnings) console.warn(`[warn] ${w}`);
  return 0;
}

/* ---------- add / update ---------- */

function writeCmd(args: string[], verb: 'add' | 'update'): number {
  const p = parseSubArgs(args, WRITE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 1) return usageError(json);
  const specPath = typeof p.flags['spec-file'] === 'string' ? p.flags['spec-file'] : undefined;
  if (specPath !== undefined) {
    const used = WRITE_RESOURCE_FLAGS.find((k) => p.flags[k] !== undefined);
    if (used !== undefined) return emitError('INVALID_ARG', `--spec-file cannot be combined with --${used}`, json);
  }
  const loaded = specPath !== undefined ? loadSpecFile(specPath, p.flags['consume-spec'] === true, SPEC_KEYS) : undefined;
  if (loaded !== undefined && !loaded.ok) return emitError(loaded.code, loaded.error, json);
  const spec = loaded !== undefined && loaded.ok ? loaded.spec : undefined;
  if (spec !== undefined) {
    const invalid = validateSpecFields(spec);
    if (invalid !== undefined) return emitError('SPEC_INVALID', invalid, json);
  }
  const specIdRaw = spec?.['id'];
  const specId = typeof specIdRaw === 'string' ? specIdRaw.trim() : undefined;
  const positionalId = p.positional[0]?.trim();
  if (specId !== undefined && positionalId !== undefined && positionalId !== specId) {
    return emitError('INVALID_ARG', `external agent id mismatch: positional ${JSON.stringify(positionalId)} vs spec ${JSON.stringify(specId)}`, json);
  }
  const id = positionalId ?? specId ?? '';
  if (id === '') return emitError('INVALID_ARG', 'external agent id required', json);
  let patch: ExternalAgentPatch;
  if (spec !== undefined) {
    patch = patchFromSpec(spec);
  } else {
    const parsed = patchFromFlags(p.flags);
    if (!parsed.ok) return emitError('INVALID_ARG', parsed.error, json);
    patch = parsed.patch;
  }
  try {
    upsertExternalAgent(id, patch);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, id });
  else console.log(t(
    `ok: external agent ${id} ${verb === 'add' ? 'saved' : 'updated'}`,
    `ok：外置智能体 ${id} 已${verb === 'add' ? '保存' : '更新'}`,
  ));
  return 0;
}

/* ---------- remove / enable / disable ---------- */

function removeCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const id = p.positional[0]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'external agent id required', json);
  try {
    removeExternalAgent(id);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, id });
  else console.log(t(`ok: removed external agent ${id}`, `ok：已移除外置智能体 ${id}`));
  return 0;
}

function toggleCmd(args: string[], enabled: boolean): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const id = p.positional[0]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'external agent id required', json);
  try {
    setExternalAgentEnabled(id, enabled);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, id, enabled });
  else console.log(t(
    `ok: external agent ${id} ${enabled ? 'enabled' : 'disabled'}`,
    `ok：外置智能体 ${id} 已${enabled ? '启用' : '停用'}`,
  ));
  return 0;
}

/* ---------- test ---------- */

async function testCmd(args: string[]): Promise<number> {
  const p = parseSubArgs(args, TEST_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const id = p.positional[0]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'external agent id required', json);
  const rawTimeout = p.flags['timeout-ms'];
  let timeoutMs: number | undefined;
  if (rawTimeout !== undefined) {
    const n = Number(rawTimeout);
    if (!Number.isInteger(n) || n <= 0) return emitError('INVALID_ARG', '--timeout-ms must be a positive integer (milliseconds)', json);
    timeoutMs = n;
  }
  const entry = loadExternalAgents().entries.find((e) => e.id === id);
  if (entry === undefined) return emitError('NOT_FOUND', `external agent not found: ${id}`, json);
  let result: ExternalAgentProbeResult;
  try {
    result = await probeExternalAgent(entry, new ProcessSandbox(), timeoutMs !== undefined ? { timeoutMs } : undefined);
  } catch (e) {
    // 探测实现异常统一归一为诊断结果（status:'error'）而非崩 CLI
    result = { status: 'error', detail: e instanceof Error ? e.message : String(e) };
  }
  if (json) {
    emitJson({
      ok: true,
      status: result.status,
      ...(result.detail !== undefined ? { detail: result.detail } : {}),
      ...(result.version !== undefined ? { version: result.version } : {}),
    });
  } else {
    console.log(`${t('status', '状态')}: ${result.status}`);
    if (result.version !== undefined) console.log(`${t('version', '版本')}: ${result.version}`);
    if (result.detail !== undefined) console.log(`${t('detail', '详情')}: ${result.detail}`);
  }
  return 0;
}

/** 命令入口：external-agents 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runExternalAgents(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'add') return writeCmd(rest, 'add');
  if (sub === 'update') return writeCmd(rest, 'update');
  if (sub === 'remove') return removeCmd(rest);
  if (sub === 'enable') return toggleCmd(rest, true);
  if (sub === 'disable') return toggleCmd(rest, false);
  if (sub === 'test') return testCmd(rest);
  return emitError('INVALID_ARG', 'unknown external-agents subcommand', args.includes('--json'));
}
