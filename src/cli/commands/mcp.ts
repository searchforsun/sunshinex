/**
 * sunshinex mcp 子命令族（Task 17，Phase D 首个 catalog CLI 族；Task 12 扩展 headers/disabledTools/spec/JSON）：
 *   list [--scope=global|project] [--root <dir>] [--json]
 *   add <name> (--command=<cmd> [--arg=a] [--env=K=V] [--disabled-tool=<tool>]
 *             | --url=<u> [--transport=stdio|http|sse] [--header=K:V] [--disabled-tool=<tool>])
 *   add [<name>] --spec-file=<abs> [--consume-spec]
 *   remove|enable|disable|test|approve|deny <name> [--scope=global|project] [--root <dir>] [--json]
 * 读写全走 catalog 单点（listMcpServers / upsertMcpServer / removeMcpServer / setMcpServerEnabled /
 * approveMcpServer / denyMcpServer），CLI 零自管盘上形态；approve/deny 是项目级批准阀操作（写全局
 * settings mcpApprovals/mcpDenied 按项目根 slug 记账，catalog 面已互斥维护），--scope=global 不适用。
 * --spec-file 为复杂内容跨 shell 安全通道（全量参数 JSON，与逐项资源旗标互斥，公共 target 旗标与
 * --consume-spec 保留；读完成即消费删除）；spec 的 scope/root 作目标缺省（旗标优先）。
 * 通道即语义（teams/voice-models 先例）：结果面（表格/JSON/ok 行）stdout、诊断面 stderr、参数用法错
 * JSON 错误信封（--json）或 usage + exit 1（仓内零 exit 2 先例）。T15 错误语义映射：CatalogWriteError
 * （COMMENTS/INVALID）→ 错误信封/错误行 + exit 1（runCatalogWrite 单点）。test --json 输出探针结果
 * 原样（诊断失败亦 exit 0）；未找到 NOT_FOUND 错误信封 exit 1。非 JSON test 保持既有 exit 1 口径。
 * --scope 语义：global → 全局面（list 消费 root=null 合并视图后过滤 global 条目，test 同口径找名）；
 * 缺省 project → root = --root 目录或 process.cwd()。add 到 project 作用域后上屏 approve 指引一行
 * （安全阀指引——项目条目未审不装载）。
 */
import * as path from 'node:path';
import CliTable3 from 'cli-table3';
import { listMcpServers, mcpJsonPath, removeMcpServer, setMcpServerEnabled, upsertMcpServer } from '../../catalog/mcp';
import type { McpServerEntry } from '../../catalog/mcp';
import { approveMcpServer, denyMcpServer } from '../../catalog/approvals';
import type { Scope } from '../../catalog/types';
import { probeMcpServer } from '../../serve/config-helpers';
import { t } from '../../i18n';
import { rejectRemoteRoot, runCatalogWrite } from './catalog-common';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

const BASE_SCHEMA = { value: ['scope', 'root'], bool: ['json'] } as const;
const LIST_SCHEMA = { value: ['scope', 'root'], bool: ['json', 'redact'] } as const;
const ADD_SCHEMA = {
  value: ['scope', 'root', 'command', 'url', 'transport', 'spec-file'],
  multi: ['arg', 'env', 'header', 'disabled-tool'],
  bool: ['json', 'consume-spec'],
} as const;
const SPEC_KEYS = ['name', 'scope', 'root', 'server'] as const;
const SERVER_SPEC_KEYS = ['transport', 'command', 'args', 'env', 'url', 'headers', 'enabled', 'disabledTools'] as const;
const ADD_RESOURCE_FLAGS = ['command', 'url', 'transport', 'arg', 'env', 'header', 'disabled-tool'] as const;

function printUsage(): void {
  console.error(t(
    'Usage: sunshinex mcp list [--scope=global|project] [--root <dir>] [--json] [--redact]'
    + ' | add <name> (--command=<cmd> [--arg=a] [--env=K=V] [--disabled-tool=<tool>] | --url=<u> [--transport=stdio|http|sse] [--header=K:V] [--disabled-tool=<tool>])'
    + ' | add [<name>] --spec-file=<abs> [--consume-spec]'
    + ' | remove|enable|disable|test|approve|deny <name> [--scope=global|project] [--root <dir>] [--json]',
    '用法：sunshinex mcp list [--scope=global|project] [--root <目录>] [--json] [--redact]'
    + ' | add <名称>（--command=<命令> [--arg=a] [--env=K=V] [--disabled-tool=<工具>] | --url=<地址> [--transport=stdio|http|sse] [--header=K:V] [--disabled-tool=<工具>]）'
    + ' | add [<名称>] --spec-file=<绝对路径> [--consume-spec]'
    + ' | remove|enable|disable|test|approve|deny <名称> [--scope=global|project] [--root <目录>] [--json]',
  ));
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  if (json) return emitError('INVALID_ARG', 'usage: sunshinex mcp list|add|remove|enable|disable|test|approve|deny ...', true);
  printUsage();
  return 1;
}

interface Target {
  scope: Scope;
  root: string | null;
}

/** 目标解析：--scope 缺省 project（沿既有 CLI 口径）；project 的 root 取 --root（spec scope/root 仅作缺省兜底）或 cwd */
function resolveMcpTarget(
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

/** spec server 对象守卫（未知键/形状/枚举；空 command/url 等装载接受口径交 catalog INVALID） */
function validateServerSpec(server: unknown): string | undefined {
  if (typeof server !== 'object' || server === null || Array.isArray(server)) return 'spec field "server" must be an object';
  const s = server as Record<string, unknown>;
  const unknown = Object.keys(s).find((k) => !(SERVER_SPEC_KEYS as readonly string[]).includes(k));
  if (unknown !== undefined) return `unknown server field: ${unknown}`;
  for (const key of ['transport', 'command', 'url'] as const) {
    if (s[key] !== undefined && typeof s[key] !== 'string') return `spec field "server.${key}" must be a string`;
  }
  if (s['transport'] !== undefined && s['transport'] !== 'stdio' && s['transport'] !== 'http' && s['transport'] !== 'sse') {
    return 'spec field "server.transport" must be "stdio" | "http" | "sse"';
  }
  for (const key of ['args', 'disabledTools'] as const) {
    const raw = s[key];
    if (raw !== undefined && (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string'))) {
      return `spec field "server.${key}" must be an array of strings`;
    }
  }
  for (const key of ['env', 'headers'] as const) {
    const raw = s[key];
    if (raw !== undefined) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)
        || !Object.values(raw as Record<string, unknown>).every((v) => typeof v === 'string')) {
        return `spec field "server.${key}" must be an object of strings`;
      }
    }
  }
  if (s['enabled'] !== undefined && typeof s['enabled'] !== 'boolean') return 'spec field "server.enabled" must be a boolean';
  return undefined;
}

/** spec 顶层字段守卫（未知键已由 loadSpecFile 拒；scope/root 在 resolveMcpTarget 校验） */
function validateSpecFields(spec: Record<string, unknown>): string | undefined {
  if (spec['name'] !== undefined && typeof spec['name'] !== 'string') return 'spec field "name" must be a string';
  if (typeof spec['name'] === 'string' && spec['name'].trim() === '') return 'spec field "name" must be a non-empty string';
  if (spec['server'] === undefined) return 'spec field "server" is required';
  return validateServerSpec(spec['server']);
}

/** --header=K:V 清单 → headers 对象（首个 : 分键值；键空/无冒号 → INVALID_ARG） */
function parseHeaderFlags(pairs: string[]): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  const headers: Record<string, string> = {};
  for (const pair of pairs) {
    const colon = pair.indexOf(':');
    if (colon <= 0) return { ok: false, error: `--header must be K:V: ${pair}` };
    const key = pair.slice(0, colon).trim();
    if (key === '') return { ok: false, error: `--header must be K:V: ${pair}` };
    headers[key] = pair.slice(colon + 1).trimStart();
  }
  return { ok: true, headers };
}

/* ---------- list ---------- */

/** 端点摘要：http/sse → url；stdio/缺省 → command + args 拼接（gitnexus 形态无 transport 有 url 时兜底 url） */
function endpointOf(e: McpServerEntry): string {
  const s = e.server;
  if (s.transport === 'http' || s.transport === 'sse') return s.url ?? '';
  const cmd = [s.command ?? '', ...(s.args ?? [])].filter((v) => v !== '').join(' ');
  return cmd !== '' ? cmd : s.url ?? '';
}

/** 列表脱敏（--redact）：env/headers 值掩为 ***，保留键名与其他配置（技能预扫描面，防凭据入上下文） */
function redactMcpEntry(entry: McpServerEntry): McpServerEntry {
  const mask = (obj: Record<string, string> | undefined): Record<string, string> | undefined =>
    obj === undefined ? undefined : Object.fromEntries(Object.keys(obj).map((k) => [k, '***']));
  const env = mask(entry.server.env);
  const headers = mask(entry.server.headers);
  return {
    ...entry,
    server: {
      ...entry.server,
      ...(env !== undefined ? { env } : {}),
      ...(headers !== undefined ? { headers } : {}),
    },
  };
}

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, LIST_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return usageError(json);
  const target = resolveMcpTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const listing = listMcpServers(target.root);
  // --scope=global 过滤全局面（listMcpServers(null) 的合并视图仍含 cwd 项目条目，视图自筛）；
  // 缺省 project = 全量合并视图（global+project，遮蔽标注保留——与 daemon GET 面同源裁定）
  const entries = target.scope === 'global' ? listing.entries.filter((e) => e.scope === 'global') : listing.entries;
  if (json) {
    // --json 输出 entries 数组（含 server 配置与 approval 态）；--redact 掩去 env/headers 值；warnings 走 stderr
    const out = p.flags.redact === true ? entries.map(redactMcpEntry) : entries;
    console.log(JSON.stringify(out, null, 2));
  } else {
    // 表格（cli-table3，style 清空色码沿 plugins 先例，输出保持纯文本可管道）
    const table = new CliTable3({
      head: ['name', 'scope', t('enabled', '启用'), 'approval', t('shadowed', '遮蔽'), t('endpoint', '端点')],
      style: { head: [], border: [] },
    });
    for (const e of entries) {
      table.push([e.name, e.scope, e.server.enabled === false ? 'off' : 'on', e.approval, e.shadowed ? 'yes' : '', endpointOf(e)]);
    }
    console.log(table.toString());
  }
  for (const w of listing.warnings) console.warn(`[warn] ${w}`);
  return 0;
}

/* ---------- add ---------- */

function addCmd(args: string[]): number {
  const p = parseSubArgs(args, ADD_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 1) return usageError(json);
  for (const key of ['command', 'url', 'transport', 'spec-file'] as const) {
    if (p.flags[key] === '') return usageError(json);
  }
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
  const target = resolveMcpTarget(p.flags, spec);
  if ('error' in target) return emitError(target.code, target.error, json);
  const specNameRaw = spec?.['name'];
  const specName = typeof specNameRaw === 'string' ? specNameRaw.trim() : undefined;
  const positionalName = p.positional[0]?.trim();
  if (specName !== undefined && positionalName !== undefined && positionalName !== specName) {
    return emitError('INVALID_ARG', `mcp server name mismatch: positional ${JSON.stringify(positionalName)} vs spec ${JSON.stringify(specName)}`, json);
  }
  const name = positionalName ?? specName ?? '';
  if (name === '') return emitError('INVALID_ARG', 'mcp server name required', json);

  const rawArgs = Array.isArray(p.flags.arg) ? p.flags.arg : [];
  const envFlags = Array.isArray(p.flags.env) ? p.flags.env : [];
  const headerFlags = Array.isArray(p.flags.header) ? p.flags.header : [];
  const disabledToolFlags = Array.isArray(p.flags['disabled-tool']) ? p.flags['disabled-tool'] : [];

  let server: Record<string, unknown>;
  if (spec !== undefined) {
    // spec.server 已由 validateServerSpec 守卫（形状/枚举/类型）；原样作为条目值落盘
    server = spec['server'] as Record<string, unknown>;
  } else {
    const commandForm = typeof p.flags.command === 'string';
    const urlForm = typeof p.flags.url === 'string';
    // 形态约束（与 usage 行括号 alternation 同口径）：command/url 互斥必居其一；--arg/--env 仅
    // command 形；--transport/--header 仅 url 形；--disabled-tool 两形均可
    if (commandForm === urlForm) return usageError(json);
    if (rawArgs.some((v) => v === '') || disabledToolFlags.some((v) => v === '')) return usageError(json);
    const mismatched = urlForm
      ? rawArgs.length > 0 || envFlags.length > 0
      : p.flags.transport !== undefined || headerFlags.length > 0;
    if (mismatched) return usageError(json);
    const env: Record<string, string> = {};
    for (const pair of envFlags) {
      const eq = pair.indexOf('=');
      // K=V 形：首个 = 分键值，空键/无 = → INVALID_ARG
      if (eq <= 0) return emitError('INVALID_ARG', `--env must be K=V: ${pair}`, json);
      env[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
    let headers: Record<string, string> | undefined;
    if (headerFlags.length > 0) {
      const parsed = parseHeaderFlags(headerFlags);
      if (!parsed.ok) return emitError('INVALID_ARG', parsed.error, json);
      headers = parsed.headers;
    }
    server = commandForm
      ? {
          command: p.flags.command as string,
          ...(rawArgs.length > 0 ? { args: [...rawArgs] } : {}),
          ...(Object.keys(env).length > 0 ? { env } : {}),
          ...(disabledToolFlags.length > 0 ? { disabledTools: [...disabledToolFlags] } : {}),
        }
      : {
          url: p.flags.url as string,
          ...(typeof p.flags.transport === 'string' ? { transport: p.flags.transport } : {}),
          ...(headers !== undefined ? { headers } : {}),
          ...(disabledToolFlags.length > 0 ? { disabledTools: [...disabledToolFlags] } : {}),
        };
  }
  const code = runCatalogWrite(() => upsertMcpServer(target.root, target.scope, name, server), json);
  if (code !== 0) return code;
  if (json) {
    emitJson({ ok: true, name, scope: target.scope });
  } else {
    const file = mcpJsonPath(target.scope, target.root);
    console.log(t(`ok: mcp server ${name} (${target.scope} ${file})`, `ok：mcp server ${name}（${target.scope} ${file}）`));
    // 安全阀指引：project 条目随仓库分发、未审不装载——上屏一行 approve 指引（诊断面，不混数据管道）
    if (target.scope === 'project') {
      console.error(t(`hint: first load requires approval — sunshinex mcp approve ${name}`, `hint：首次加载需 approve（sunshinex mcp approve ${name}）`));
    }
  }
  return 0;
}

/* ---------- remove / enable / disable ---------- */

function removeCmd(args: string[]): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveMcpTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!;
  const code = runCatalogWrite(() => removeMcpServer(target.root, target.scope, name), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, name, scope: target.scope });
  else console.log(t(`ok: removed mcp server ${name} (${target.scope})`, `ok：已移除 mcp server ${name}（${target.scope}）`));
  return 0;
}

function toggleCmd(args: string[], enabled: boolean): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveMcpTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!;
  const code = runCatalogWrite(() => setMcpServerEnabled(target.root, target.scope, name, enabled), json);
  if (code !== 0) return code;
  if (json) emitJson({ ok: true, name, scope: target.scope, enabled });
  else console.log(t(
    `ok: mcp server ${name} ${enabled ? 'enabled' : 'disabled'} (${target.scope})`,
    `ok：mcp server ${name} 已${enabled ? '启用' : '停用'}（${target.scope}）`,
  ));
  return 0;
}

/* ---------- approve / deny（项目级批准阀） ---------- */

function approvalCmd(args: string[], kind: 'approve' | 'deny'): number {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveMcpTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  // 批准阀按项目根 slug 记账（approveMcpServer root 必传）——--scope=global 不适用
  if (target.scope !== 'project' || target.root === null) return usageError(json);
  const name = p.positional[0]!;
  const root = target.root; // 收窄落 const（回调内不保属性收窄）
  const code = runCatalogWrite(() => (kind === 'approve' ? approveMcpServer(root, name) : denyMcpServer(root, name)), json);
  if (code !== 0) return code;
  if (json) {
    emitJson({ ok: true, name, scope: 'project', approval: kind === 'approve' ? 'approved' : 'denied' });
  } else {
    console.log(t(
      `ok: mcp server ${name} ${kind}d for project (${root})`,
      `ok：mcp server ${name} 已${kind === 'approve' ? '批准' : '拒绝'}（项目 ${root}）`,
    ));
  }
  return 0;
}

/* ---------- test（真连接探测） ---------- */

async function testCmd(args: string[]): Promise<number> {
  const p = parseSubArgs(args, BASE_SCHEMA);
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const target = resolveMcpTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const name = p.positional[0]!;
  const listing = listMcpServers(target.root);
  const pool = target.scope === 'global' ? listing.entries.filter((e) => e.scope === 'global') : listing.entries;
  // 有效条目裁定沿装载面遮蔽序（entries 排布 global 前 project 后）：倒序取首个同名 = 生效条目
  const entry = pool.slice().reverse().find((e) => e.name === name);
  if (entry === undefined) {
    return emitError('NOT_FOUND', `mcp server not found: ${name}`, json);
  }
  // 探测面照 daemon /settings/mcp/probe 同源（临时装配+握手+tools/list）；失败是结果不是异常——
  // JSON 面把探针结果原样上屏（诊断失败 exit 0，沿 voice-models/external-agents test 语义）；
  // 非 JSON 面保持既有 error 行 + exit 1（CLI 面 CI 可判定）。name 显式注入：盘上条目本体无 name 键
  // （name 是 mcpServers 的键、值即配置），probe 的连接失败文案与身份比对都读 cfg.name——T17 评审修补
  const r = await probeMcpServer({ ...entry.server, name: entry.name });
  if (json) {
    emitJson(r);
    return 0;
  }
  if (!r.ok) {
    console.error(`error: ${r.error}`);
    return 1;
  }
  console.log(t(
    `ok: ${entry.name} (${r.tools.length} tools${r.tools.length > 0 ? ': ' + r.tools.map((x) => x.name).join(', ') : ''})`,
    `ok：${entry.name}（${r.tools.length} 个工具${r.tools.length > 0 ? '：' + r.tools.map((x) => x.name).join('、') : ''}）`,
  ));
  if (r.note !== undefined) console.log(`note: ${r.note}`);
  return 0;
}

/** 命令入口：mcp 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runMcpCommand(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'add') return addCmd(rest);
  if (sub === 'remove') return removeCmd(rest);
  if (sub === 'enable') return toggleCmd(rest, true);
  if (sub === 'disable') return toggleCmd(rest, false);
  if (sub === 'test') return testCmd(rest);
  if (sub === 'approve') return approvalCmd(rest, 'approve');
  if (sub === 'deny') return approvalCmd(rest, 'deny');
  return usageError(args.includes('--json'));
}
