/**
 * sunshinex agents 子命令族（Task 18，Phase D 第二批 catalog CLI 族；Task 12 扩展运行参数/spec/JSON）：
 *   list [--scope=global|project] [--root <dir>] [--json]
 *   add <id> --name=<n> [--description=<d>] [--memory] [--isolation=worktree]
 *        [--executor=external:<agent-id>] [--model=<m>] [--effort=<e>] [--enabled|--disabled] [--body-file=<path>]
 *   add [<id>] --spec-file=<abs> [--consume-spec]
 *   remove|enable|disable <id> [--scope=global|project] [--root <dir>] [--json]
 * 读写全走 catalog 单点（listAgents / upsertAgent / removeAgent / setAgentEnabled），CLI 零自管盘上
 * 形态；两级视图（全局 → 项目新家）在 list 标注 scope/shadowed/enabled（--json
 * 输出 AgentEntry 原样数组）。add 的 --body-file 读文件为正文（frontmatter 之后的 markdown 本体），
 * 缺省空正文；isolation/executor/effort 枚举校验归 catalog 写面（越界值 CatalogWriteError('INVALID')）。
 * --spec-file 为复杂内容跨 shell 安全通道（全量参数 JSON，与逐项资源旗标互斥，公共 target 旗标与
 * --consume-spec 保留；读完成即消费删除）；spec 的 scope/root 作目标缺省（旗标优先）。
 * 通道即语义（teams/voice-models 先例）：结果面（表格/JSON/ok 行）stdout、诊断面（error/[warn]）stderr、
 * 参数用法错 JSON 错误信封（--json）或 usage + exit 1（仓内零 exit 2 先例）；CatalogWriteError →
 * error 信封/错误行 + exit 1（runCatalogWrite 单点，T15 映射）。
 * --scope 语义沿 catalog-common：global → 全局面（list 过滤 global 条目，写面落 ~/.sunshinex/agents）；
 * 缺省 project → root = --root 目录或 process.cwd()（写面落 <root>/.sunshinex/agents）。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import CliTable3 from 'cli-table3';
import { agentsDir, listAgents, removeAgent, setAgentEnabled, upsertAgent } from '../../catalog/agents';
import type { AgentUpsertSpec } from '../../catalog/agents';
import type { Scope } from '../../catalog/types';
import { t } from '../../i18n';
import { rejectRemoteRoot, runCatalogWrite } from './catalog-common';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

const BASE_SCHEMA = { value: ['scope', 'root'], bool: ['json'] } as const;
const ADD_SCHEMA = {
  value: ['scope', 'root', 'name', 'description', 'isolation', 'executor', 'body-file', 'model', 'effort', 'spec-file'],
  bool: ['json', 'consume-spec', 'memory', 'no-memory', 'enabled', 'disabled'],
} as const;
const SPEC_KEYS = ['id', 'name', 'description', 'memory', 'isolation', 'executor', 'model', 'effort', 'body', 'enabled', 'scope', 'root'] as const;
const ADD_RESOURCE_FLAGS = ['name', 'description', 'memory', 'no-memory', 'isolation', 'executor', 'body-file', 'model', 'effort', 'enabled', 'disabled'] as const;

function printUsage(): void {
  console.error(t(
    'Usage: sunshinex agents list [--scope=global|project] [--root <dir>] [--json]'
    + ' | add <id> --name=<n> [--description=<d>] [--memory] [--isolation=worktree] [--executor=external:<agent-id>] [--model=<m>] [--effort=<e>] [--enabled|--disabled] [--body-file=<path>]'
    + ' | add [<id>] --spec-file=<abs> [--consume-spec]'
    + ' | remove|enable|disable <id> [--scope=global|project] [--root <dir>] [--json]',
    '用法：sunshinex agents list [--scope=global|project] [--root <目录>] [--json]'
    + ' | add <id> --name=<名称> [--description=<描述>] [--memory] [--isolation=worktree] [--executor=external:<agent-id>] [--model=<模型>] [--effort=<强度>] [--enabled|--disabled] [--body-file=<路径>]'
    + ' | add [<id>] --spec-file=<绝对路径> [--consume-spec]'
    + ' | remove|enable|disable <id> [--scope=global|project] [--root <目录>] [--json]',
  ));
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  if (json) return emitError('INVALID_ARG', 'usage: sunshinex agents list|add|remove|enable|disable ...', true);
  printUsage();
  return 1;
}

interface Target {
  scope: Scope;
  root: string | null;
}

/** 目标解析：--scope 缺省 project（沿既有 CLI 口径）；project 的 root 取 --root（spec scope/root 仅作缺省兜底）或 cwd */
function resolveAgentTarget(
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
  const scope: Scope = typeof rawScope === 'string' ? rawScope : specScope ?? 'project';
  const rawRoot = typeof flags.root === 'string' ? flags.root : specRoot;
  const remote = rejectRemoteRoot(rawRoot);
  if (remote !== undefined) return remote;
  const root = scope === 'project' ? path.resolve(rawRoot ?? process.cwd()) : null;
  return { scope, root };
}

/** spec 字段类型守卫（未知键已由 loadSpecFile 拒；scope/root 在 resolveAgentTarget 校验） */
function validateSpecFields(spec: Record<string, unknown>): string | undefined {
  for (const key of ['id', 'name', 'description', 'isolation', 'executor', 'model', 'effort', 'body'] as const) {
    if (spec[key] !== undefined && typeof spec[key] !== 'string') return `spec field "${key}" must be a string`;
  }
  for (const key of ['memory', 'enabled'] as const) {
    if (spec[key] !== undefined && typeof spec[key] !== 'boolean') return `spec field "${key}" must be a boolean`;
  }
  if (spec['name'] !== undefined && (spec['name'] as string).trim() === '') {
    return 'spec field "name" must be a non-empty string';
  }
  return undefined;
}

/** 既有 `--memory=false|true` 显式布尔形态（parseSubArgs bool 只认 bare）：归一为内部旗标 */
function normalizeMemoryFlag(args: string[]): string[] {
  return args.flatMap((a) => (a === '--memory=false' ? ['--no-memory'] : a === '--memory=true' ? ['--memory'] : [a]));
}

/* ---------- list ---------- */

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return usageError(json);
  const target = resolveAgentTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const listing = listAgents(target.root);
  // --scope=global 过滤全局面（listAgents(null) 只列全局，root 非 null 时合并视图含项目级+全局）；
  // 缺省 project = 全量合并视图（global+项目新家，遮蔽标注保留——与 catalog 视图同源裁定）
  const entries = target.scope === 'global' ? listing.entries.filter((e) => e.scope === 'global') : listing.entries;
  if (json) {
    // --json 输出 entries 原样数组（含 meta 全量与 bodyPreview），warnings 走 stderr 不混数据面
    console.log(JSON.stringify(entries, null, 2));
  } else {
    // 表格（cli-table3，style 清空色码沿 plugins 先例，输出保持纯文本可管道）
    const table = new CliTable3({
      head: ['id', 'name', 'scope', t('enabled', '启用'), t('shadowed', '遮蔽')],
      style: { head: [], border: [] },
    });
    for (const e of entries) {
      table.push([e.id, e.meta.name, e.scope, e.meta.enabled ? 'on' : 'off', e.shadowed ? 'yes' : '']);
    }
    console.log(table.toString());
  }
  for (const w of listing.warnings) console.warn(`[warn] ${w}`);
  return 0;
}

/* ---------- add ---------- */

function addCmd(args: string[]): number {
  const p = parseSubArgs(normalizeMemoryFlag(args), ADD_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 1) return usageError(json);
  for (const key of ['name', 'description', 'isolation', 'executor', 'body-file', 'model', 'effort', 'spec-file'] as const) {
    if (p.flags[key] === '') return usageError(json);
  }
  if (p.flags.enabled === true && p.flags.disabled === true) return usageError(json);
  const specPath = typeof p.flags['spec-file'] === 'string' ? p.flags['spec-file'] : undefined;
  // spec §2.2：--spec-file 与资源旗标互斥（公共 --scope/--root/--json/--consume-spec 保留）
  if (specPath !== undefined) {
    const used = ADD_RESOURCE_FLAGS.find((k) => p.flags[k] !== undefined);
    if (used !== undefined) {
      return emitError('INVALID_ARG', `--spec-file cannot be combined with --${used === 'no-memory' ? 'memory' : used}`, json);
    }
  }
  const loaded = specPath !== undefined ? loadSpecFile(specPath, p.flags['consume-spec'] === true, SPEC_KEYS) : undefined;
  if (loaded !== undefined && !loaded.ok) return emitError(loaded.code, loaded.error, json);
  const spec = loaded !== undefined && loaded.ok ? loaded.spec : undefined;
  if (spec !== undefined) {
    const invalid = validateSpecFields(spec);
    if (invalid !== undefined) return emitError('SPEC_INVALID', invalid, json);
  }
  if (spec === undefined && p.positional.length === 0) return usageError(json);
  const target = resolveAgentTarget(p.flags, spec);
  if ('error' in target) return emitError(target.code, target.error, json);
  const specIdRaw = spec?.['id'];
  const specId = typeof specIdRaw === 'string' ? specIdRaw.trim() : undefined;
  const positionalId = p.positional[0]?.trim();
  if (specId !== undefined && positionalId !== undefined && positionalId !== specId) {
    return emitError('INVALID_ARG', `agent id mismatch: positional ${JSON.stringify(positionalId)} vs spec ${JSON.stringify(specId)}`, json);
  }
  const id = positionalId ?? specId ?? '';
  if (id === '') return emitError('INVALID_ARG', 'agent id required', json);
  if (spec !== undefined && typeof spec['name'] !== 'string') {
    return emitError('SPEC_INVALID', 'spec field "name" is required', json);
  }
  const name = typeof spec?.['name'] === 'string' ? spec['name'].trim() : typeof p.flags.name === 'string' ? p.flags.name : '';
  if (name === '') return usageError(json);
  const description = typeof spec?.['description'] === 'string' ? spec['description'] : typeof p.flags.description === 'string' ? p.flags.description : undefined;
  const memory = typeof spec?.['memory'] === 'boolean' ? spec['memory'] : p.flags.memory === true ? true : undefined;
  const isolation = typeof spec?.['isolation'] === 'string' ? spec['isolation'] : typeof p.flags.isolation === 'string' ? p.flags.isolation : undefined;
  const executor = typeof spec?.['executor'] === 'string' ? spec['executor'] : typeof p.flags.executor === 'string' ? p.flags.executor : undefined;
  const model = typeof spec?.['model'] === 'string' ? spec['model'] : typeof p.flags.model === 'string' ? p.flags.model : undefined;
  const effort = typeof spec?.['effort'] === 'string' ? spec['effort'] : typeof p.flags.effort === 'string' ? p.flags.effort : undefined;
  const enabled = typeof spec?.['enabled'] === 'boolean' ? spec['enabled'] : p.flags.enabled === true ? true : p.flags.disabled === true ? false : undefined;

  let body: string | undefined;
  if (typeof spec?.['body'] === 'string') {
    body = spec['body'];
  } else if (typeof p.flags['body-file'] === 'string') {
    const bodyFile = p.flags['body-file'];
    try {
      body = fs.readFileSync(path.resolve(bodyFile), 'utf8');
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      if (json) return emitError('INVALID_ARG', `cannot read --body-file: ${bodyFile} (${detail})`, true);
      console.error(t(
        `error: cannot read --body-file: ${bodyFile} (${detail})`,
        `error：--body-file 不可读：${bodyFile}（${detail}）`,
      ));
      return 1;
    }
  }

  // isolation/executor/effort 以 string 透传，枚举校验归 catalog 写面（越界值 INVALID → 错误信封 + exit 1）
  const specInput: AgentUpsertSpec = {
    name,
    ...(description !== undefined ? { description } : {}),
    ...(memory === true ? { memory: true } : {}),
    ...(isolation !== undefined ? { isolation: isolation as AgentUpsertSpec['isolation'] } : {}),
    ...(executor !== undefined ? { executor } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(enabled !== undefined ? { enabled } : {}),
  };
  const code = runCatalogWrite(() => upsertAgent(target.root, target.scope, id, specInput), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, id, scope: target.scope });
  else console.log(t(
    `ok: agent ${id} (${target.scope} ${agentsDir(target.scope, target.root)})`,
    `ok：agent ${id}（${target.scope} ${agentsDir(target.scope, target.root)}）`,
  ));
  return 0;
}

/* ---------- remove / enable / disable ---------- */

function removeCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveAgentTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const id = p.positional[0]!;
  const code = runCatalogWrite(() => removeAgent(target.root, target.scope, id), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, id, scope: target.scope });
  else console.log(t(`ok: removed agent ${id} (${target.scope})`, `ok：已移除 agent ${id}（${target.scope}）`));
  return 0;
}

function toggleCmd(args: string[], enabled: boolean): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveAgentTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const id = p.positional[0]!;
  const code = runCatalogWrite(() => setAgentEnabled(target.root, target.scope, id, enabled), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, id, scope: target.scope });
  else console.log(t(
    `ok: agent ${id} ${enabled ? 'enabled' : 'disabled'} (${target.scope})`,
    `ok：agent ${id} 已${enabled ? '启用' : '停用'}（${target.scope}）`,
  ));
  return 0;
}

/** 命令入口：agents 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runAgents(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'add') return addCmd(rest);
  if (sub === 'remove') return removeCmd(rest);
  if (sub === 'enable') return toggleCmd(rest, true);
  if (sub === 'disable') return toggleCmd(rest, false);
  return usageError(args.includes('--json'));
}
