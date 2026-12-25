/**
 * sunshinex teams 子命令族（creator CLI）：预定义智能体团队 list / add / remove / enable / disable。
 * 读写全走 catalog/teams 单点（listTeams / upsertTeam / removeTeam / setTeamEnabled），CLI 零自管
 * 盘上形态。--scope 缺省 global（creator 默认全局）；project 的 root 取 --root 或 cwd。add 支持
 * 逐项旗标或 --spec-file（与资源旗标互斥，保留 --scope/--root/--json/--consume-spec）；id 严格
 * kebab 与 members/lead 校验归 catalog 写面（CatalogWriteError → INVALID 错误信封 exit 1）。
 * 通道即语义（prompts/rules 先例）：结果面（表格/JSON/ok 行）stdout、诊断面 stderr、参数用法错
 * JSON 错误信封（--json）或 usage + exit 1。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import CliTable3 from 'cli-table3';
import { CatalogWriteError } from '../../catalog/io';
import { listTeams, removeTeam, setTeamEnabled, upsertTeam } from '../../catalog/teams';
import type { TeamUpsertSpec } from '../../catalog/teams';
import type { Scope } from '../../catalog/types';
import { t } from '../../i18n';
import { rejectRemoteRoot } from './catalog-common';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

const SCHEMA = {
  value: ['scope', 'root', 'name', 'description', 'version', 'members', 'lead', 'body-file', 'spec-file'],
  bool: ['json', 'consume-spec', 'enabled'],
} as const;
const BASE_SCHEMA = { value: ['scope', 'root'], bool: ['json'] } as const;
const SPEC_KEYS = ['id', 'name', 'description', 'version', 'members', 'lead', 'body', 'enabled', 'scope', 'root'] as const;
const ADD_RESOURCE_FLAGS = ['name', 'description', 'version', 'members', 'lead', 'body-file', 'enabled'] as const;

export const TEAMS_FLAG_KEYS: readonly string[] = [...SCHEMA.value, ...SCHEMA.bool];

function usage(): string {
  return t(
    'usage: sunshinex teams list [--scope=global|project] [--root <dir>] [--json]'
    + ' | add <id> --name=<n> [--description=<d>] [--version=<v>] [--members=a,b] [--lead=<id>] [--body-file=<path>] [--scope=global|project] [--root <dir>] [--json]'
    + ' | add <id> [--spec-file=<abs>] [--consume-spec] [--scope=global|project] [--root <dir>] [--json]'
    + ' | remove|enable|disable <id> [--scope=global|project] [--root <dir>] [--json]',
    '用法：sunshinex teams list [--scope=global|project] [--root <目录>] [--json]'
    + ' | add <id> --name=<名称> [--description=<描述>] [--version=<版本>] [--members=a,b] [--lead=<id>] [--body-file=<路径>] [--scope=global|project] [--root <目录>] [--json]'
    + ' | add <id> [--spec-file=<绝对路径>] [--consume-spec] [--scope=global|project] [--root <目录>] [--json]'
    + ' | remove|enable|disable <id> [--scope=global|project] [--root <目录>] [--json]',
  );
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  return emitError('INVALID_ARG', json ? 'usage: sunshinex teams list|add|remove|enable|disable ...' : usage(), json);
}

interface Target {
  scope: Scope;
  root: string | null;
}

/** 目标解析：--scope 缺省 global；project 的 root 取 --root（spec 的 scope/root 仅作缺省兜底）或 cwd */
function resolveTeamTarget(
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

/** spec 字段类型守卫（未知键已由 loadSpecFile 拒；枚举/路径在 resolveTeamTarget 校验） */
function validateSpecFields(spec: Record<string, unknown>): string | undefined {
  for (const key of ['id', 'name', 'description', 'version', 'lead', 'body'] as const) {
    if (spec[key] !== undefined && typeof spec[key] !== 'string') return `spec field "${key}" must be a string`;
  }
  if (spec.members !== undefined && (!Array.isArray(spec.members) || spec.members.some((m) => typeof m !== 'string'))) {
    return 'spec field "members" must be an array of strings';
  }
  if (spec.enabled !== undefined && typeof spec.enabled !== 'boolean') return 'spec field "enabled" must be a boolean';
  return undefined;
}

/* ---------- list ---------- */

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return usageError(json);
  const target = resolveTeamTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const listing = listTeams(target.root);
  // --scope=global 只列全局面（root=null 已仅扫全局）；--scope=project 保留两级合并视图（遮蔽标注同 agents）
  const entries = target.scope === 'global' ? listing.entries.filter((e) => e.source === 'global') : listing.entries;
  if (json) {
    emitJson({ ok: true, entries, warnings: listing.warnings });
  } else {
    const table = new CliTable3({
      head: ['id', 'name', 'scope', t('enabled', '启用'), t('shadowed', '遮蔽')],
      style: { head: [], border: [] },
    });
    for (const e of entries) {
      table.push([e.id, e.name, e.source, e.enabled ? 'on' : 'off', e.shadowedBy !== undefined ? 'yes' : '']);
    }
    console.log(table.toString());
    for (const w of listing.warnings) console.warn(`[warn] ${w}`);
  }
  return 0;
}

/* ---------- add ---------- */

function addCmd(args: string[]): number {
  const p = parseSubArgs(args, SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 1) return usageError(json);
  const specPath = typeof p.flags['spec-file'] === 'string' ? p.flags['spec-file'] : undefined;
  // spec §2.2：--spec-file 与资源旗标互斥（公共 --scope/--root/--json/--consume-spec 保留）
  if (specPath !== undefined) {
    const used = ADD_RESOURCE_FLAGS.find((k) => p.flags[k] !== undefined);
    if (used !== undefined) return emitError('INVALID_ARG', `--spec-file cannot be combined with --${used}`, json);
  }
  const loaded = specPath !== undefined ? loadSpecFile(specPath, p.flags['consume-spec'] === true, SPEC_KEYS) : undefined;
  if (loaded !== undefined && !loaded.ok) return emitError(loaded.code, loaded.error, json);
  const spec = loaded !== undefined && loaded.ok ? loaded.spec : undefined;
  if (spec !== undefined) {
    const invalid = validateSpecFields(spec);
    if (invalid !== undefined) return emitError('SPEC_INVALID', invalid, json);
  }
  const target = resolveTeamTarget(p.flags, spec);
  if ('error' in target) return emitError(target.code, target.error, json);
  const specId = spec?.['id'];
  const positionalId = p.positional[0];
  if (typeof specId === 'string' && positionalId !== undefined && positionalId !== specId) {
    return emitError('INVALID_ARG', `team id mismatch: positional ${JSON.stringify(positionalId)} vs spec ${JSON.stringify(specId)}`, json);
  }
  const id = positionalId ?? (typeof specId === 'string' ? specId : undefined);
  if (id === undefined || id === '' || id.startsWith('--')) return emitError('INVALID_ARG', 'team id required', json);

  let body = '';
  if (typeof spec?.['body'] === 'string') {
    body = spec['body'];
  } else if (typeof p.flags['body-file'] === 'string') {
    try {
      body = fs.readFileSync(path.resolve(p.flags['body-file']), 'utf8');
    } catch (e) {
      return emitError('INVALID_ARG', `cannot read --body-file: ${p.flags['body-file']} (${e instanceof Error ? e.message : String(e)})`, json);
    }
  }
  const specMembers = spec?.['members'];
  const members = Array.isArray(specMembers)
    ? specMembers.map(String)
    : typeof p.flags.members === 'string'
      ? p.flags.members.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
  const name = typeof spec?.['name'] === 'string' ? spec['name'].trim() : typeof p.flags.name === 'string' ? p.flags.name.trim() : '';
  const description = typeof spec?.['description'] === 'string' ? spec['description'] : typeof p.flags.description === 'string' ? p.flags.description : undefined;
  const version = typeof spec?.['version'] === 'string' ? spec['version'] : typeof p.flags.version === 'string' ? p.flags.version : undefined;
  const lead = typeof spec?.['lead'] === 'string' ? spec['lead'] : typeof p.flags.lead === 'string' ? p.flags.lead : undefined;
  const enabled = typeof spec?.['enabled'] === 'boolean' ? spec['enabled'] : p.flags.enabled === true ? true : undefined;
  const teamSpec: TeamUpsertSpec = {
    name,
    ...(description !== undefined ? { description } : {}),
    ...(version !== undefined ? { version } : {}),
    members,
    ...(lead !== undefined ? { lead } : {}),
    ...(enabled !== undefined ? { enabled } : {}),
    body,
  };
  try {
    upsertTeam(target.root, target.scope, id, teamSpec);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, id, scope: target.scope });
  else console.log(t(`ok: team ${id} saved (${target.scope})`, `ok：团队 ${id} 已保存（${target.scope}）`));
  return 0;
}

/* ---------- remove / enable / disable ---------- */

function removeCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveTeamTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const id = p.positional[0]!;
  try {
    removeTeam(target.root, target.scope, id);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, id, scope: target.scope });
  else console.log(t(`ok: removed team ${id} (${target.scope})`, `ok：已移除团队 ${id}（${target.scope}）`));
  return 0;
}

function toggleCmd(args: string[], enabled: boolean): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveTeamTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const id = p.positional[0]!;
  try {
    setTeamEnabled(target.root, target.scope, id, enabled);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, id, scope: target.scope, enabled });
  else console.log(t(
    `ok: team ${id} ${enabled ? 'enabled' : 'disabled'} (${target.scope})`,
    `ok：团队 ${id} 已${enabled ? '启用' : '停用'}（${target.scope}）`,
  ));
  return 0;
}

/** 命令入口：teams 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runTeams(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'add') return addCmd(rest);
  if (sub === 'remove') return removeCmd(rest);
  if (sub === 'enable') return toggleCmd(rest, true);
  if (sub === 'disable') return toggleCmd(rest, false);
  return emitError('INVALID_ARG', 'unknown teams subcommand', args.includes('--json'));
}
