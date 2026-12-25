/**
 * sunshinex remote-hosts 子命令族（creator CLI）：经运行中 daemon 的 /remote/hosts 面管理远程 SSH 主机档案
 * （list / add / update / remove / test）。add 校验必填与值域后全量 POST；update 只发显式提供的字段
 * （部分 PATCH，空串凭据=清除）；--test 在创建/更新后顺路探测并如实带回结果。
 * 安全边界：服务端投影可能回显明文 password/keyPassphrase，任何输出（JSON/表格/文本）统一经
 * sanitizeHost 剥除，仅保留 hasPassword/hasPassphrase 布尔。
 */
import CliTable3 from 'cli-table3';
import { t } from '../../i18n';
import { DaemonClientError, daemonRequest, expectOk } from '../daemon-client';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { emitError, emitJson } from './json-out';

const SCHEMA = {
  value: ['host', 'username', 'name', 'port', 'auth', 'key-path', 'key-passphrase', 'password'],
  bool: ['test', 'json'],
} as const;

/** remote-hosts 族旗标词汇表（headless dispatch 回填单点） */
export const REMOTE_HOSTS_FLAG_KEYS: readonly string[] = [...SCHEMA.value, ...SCHEMA.bool];

const AUTH_VALUES = ['agent', 'key', 'password'] as const;
type AuthKind = (typeof AUTH_VALUES)[number];

const USAGE_EN = 'usage: sunshinex remote-hosts list [--json]'
  + ' | add --host=<host> [--username=<u>] [--name=<n>] [--port=<n>] --auth=agent|key|password [--key-path=<path>] [--key-passphrase=<p>] [--password=<p>] [--test] [--json]'
  + ' | update <id> [host flags] [--test] [--json] | remove <id> [--json] | test <id> [--json]';

function usage(): string {
  return t(
    USAGE_EN,
    '用法：sunshinex remote-hosts list [--json]'
    + ' | add --host=<主机> [--username=<用户>] [--name=<名称>] [--port=<端口>] --auth=agent|key|password [--key-path=<路径>] [--key-passphrase=<口令>] [--password=<密码>] [--test] [--json]'
    + ' | update <id>（主机旗标）[--test] [--json] | remove <id> [--json] | test <id> [--json]',
  );
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function invalidArg(json: boolean): number {
  return emitError('INVALID_ARG', json ? USAGE_EN : usage(), json);
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function flagStr(flags: ParsedSubArgs['flags'], key: string): string | undefined {
  const v = flags[key];
  return typeof v === 'string' ? v : undefined;
}

/** 输出脱敏单点：剥离明文凭据字段，保留 hasPassword/hasPassphrase 布尔投影 */
function sanitizeHost(view: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(view)) {
    if (k === 'password' || k === 'keyPassphrase') continue;
    out[k] = v;
  }
  return out;
}

function parsePortFlag(raw: string): number | undefined {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : undefined;
}

function parseAuthFlag(raw: string): AuthKind | undefined {
  const v = raw.trim();
  return (AUTH_VALUES as readonly string[]).includes(v) ? (v as AuthKind) : undefined;
}

/** 缺省显示名：host 去掉 user@ 前缀后的主机段 */
function defaultNameOf(host: string): string {
  return host.includes('@') ? host.split('@').slice(1).join('@') : host;
}

/** user@host 合成：host 无 @ 且显式给 username 时拼接（已有 @ 时 username 不生效） */
function applyUsername(host: string, username: string): string {
  return username !== '' && !host.includes('@') ? `${username}@${host}` : host;
}

async function listCmd(json: boolean): Promise<number> {
  const body = expectOk(await daemonRequest('GET', '/remote/hosts'));
  const rec = asRecord(body);
  const rawHosts = Array.isArray(body) ? body : Array.isArray(rec?.['hosts']) ? rec['hosts'] : [];
  const entries = rawHosts.map((h) => sanitizeHost(asRecord(h) ?? {}));
  if (json) {
    emitJson({ ok: true, entries });
    return 0;
  }
  if (entries.length === 0) {
    console.log(t('no remote hosts', '暂无远程主机'));
    return 0;
  }
  const table = new CliTable3({
    head: ['id', t('name', '名称'), 'host', 'port', 'auth', t('enabled', '启用'), 'state'],
    style: { head: [], border: [] },
  });
  for (const e of entries) {
    table.push([
      String(e['id'] ?? ''),
      String(e['name'] ?? ''),
      String(e['host'] ?? ''),
      String(e['port'] ?? ''),
      String(e['auth'] ?? ''),
      e['enabled'] === true ? 'on' : 'off',
      String(e['state'] ?? ''),
    ]);
  }
  console.log(table.toString());
  return 0;
}

/** 探测主机：独立 test 子命令的 HTTP 非 2xx 沿 expectOk 抛（exit 1）；add/update --test 容错收进结果 */
async function probeHost(id: string, tolerant: boolean): Promise<unknown> {
  if (id === '') return { ok: false, error: 'remote host id missing in daemon response' };
  try {
    return expectOk(await daemonRequest('POST', `/remote/hosts/${encodeURIComponent(id)}/test`));
  } catch (e) {
    if (tolerant && e instanceof DaemonClientError) return { ok: false, error: e.message };
    throw e;
  }
}

function printTestResult(result: unknown): void {
  const rec = asRecord(result) ?? {};
  if (rec['ok'] === true) {
    console.log(t('connection test: passed', '连接测试：通过'));
    return;
  }
  const err = typeof rec['error'] === 'string' && rec['error'] !== '' ? `: ${rec['error']}` : '';
  console.log(`${t('connection test: failed', '连接测试：失败')}${err}`);
}

async function addCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 1) return invalidArg(json);
  const rawHost = flagStr(p.flags, 'host')?.trim() ?? '';
  if (rawHost === '') return emitError('INVALID_ARG', '--host is required', json);
  const username = flagStr(p.flags, 'username')?.trim() ?? '';
  const host = applyUsername(rawHost, username);
  const authRaw = flagStr(p.flags, 'auth')?.trim() ?? '';
  if (authRaw === '') return emitError('INVALID_ARG', '--auth is required (agent|key|password)', json);
  const auth = parseAuthFlag(authRaw);
  if (auth === undefined) return emitError('INVALID_ARG', '--auth must be agent|key|password', json);
  let port: number | undefined;
  const portRaw = flagStr(p.flags, 'port');
  if (portRaw !== undefined) {
    port = parsePortFlag(portRaw);
    if (port === undefined) return emitError('INVALID_ARG', '--port must be an integer between 1 and 65535', json);
  }
  const password = flagStr(p.flags, 'password');
  if (auth === 'password' && (password === undefined || password === '')) {
    return emitError('INVALID_ARG', '--password is required when --auth=password', json);
  }
  const nameFlag = flagStr(p.flags, 'name')?.trim() ?? '';
  const name = nameFlag !== '' ? nameFlag : defaultNameOf(host);
  const keyPath = flagStr(p.flags, 'key-path');
  const keyPassphrase = flagStr(p.flags, 'key-passphrase');
  const body: Record<string, unknown> = {
    name,
    host,
    ...(port !== undefined ? { port } : {}),
    auth,
    ...(keyPath !== undefined && keyPath !== '' ? { keyPath } : {}),
    ...(keyPassphrase !== undefined && keyPassphrase !== '' ? { keyPassphrase } : {}),
    ...(password !== undefined && password !== '' ? { password } : {}),
    enabled: true,
  };
  const created = asRecord(expectOk(await daemonRequest('POST', '/remote/hosts', body))) ?? {};
  const hostView = sanitizeHost(asRecord(created['host']) ?? created);
  const id = typeof hostView['id'] === 'string' ? hostView['id'] : '';
  const test = p.flags.test === true ? await probeHost(id, true) : undefined;
  if (json) {
    emitJson(test !== undefined ? { ok: true, host: hostView, test } : { ok: true, host: hostView });
  } else {
    console.log(t(
      `ok: remote host ${String(hostView['name'] ?? name)} (${String(hostView['id'] ?? '')}) added`,
      `ok：远程主机 ${String(hostView['name'] ?? name)}（${String(hostView['id'] ?? '')}）已添加`,
    ));
    if (test !== undefined) printTestResult(test);
  }
  return 0;
}

async function updateCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 2) return invalidArg(json);
  const id = p.positional[1]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'remote host id required', json);
  const body: Record<string, unknown> = {};
  const hostRaw = flagStr(p.flags, 'host');
  const username = flagStr(p.flags, 'username')?.trim() ?? '';
  if (hostRaw !== undefined) {
    const h = hostRaw.trim();
    if (h === '') return emitError('INVALID_ARG', '--host must not be empty', json);
    body['host'] = applyUsername(h, username);
  } else if (username !== '') {
    return emitError('INVALID_ARG', '--username requires --host', json);
  }
  const nameRaw = flagStr(p.flags, 'name');
  if (nameRaw !== undefined) {
    const name = nameRaw.trim();
    if (name === '') return emitError('INVALID_ARG', '--name must not be empty', json);
    body['name'] = name;
  }
  const portRaw = flagStr(p.flags, 'port');
  if (portRaw !== undefined) {
    const port = parsePortFlag(portRaw);
    if (port === undefined) return emitError('INVALID_ARG', '--port must be an integer between 1 and 65535', json);
    body['port'] = port;
  }
  const authRaw = flagStr(p.flags, 'auth');
  if (authRaw !== undefined) {
    const auth = parseAuthFlag(authRaw);
    if (auth === undefined) return emitError('INVALID_ARG', '--auth must be agent|key|password', json);
    body['auth'] = auth;
  }
  const keyPath = flagStr(p.flags, 'key-path');
  if (keyPath !== undefined) body['keyPath'] = keyPath;
  const keyPassphrase = flagStr(p.flags, 'key-passphrase');
  if (keyPassphrase !== undefined) body['keyPassphrase'] = keyPassphrase;
  const password = flagStr(p.flags, 'password');
  if (password !== undefined) body['password'] = password;
  if (Object.keys(body).length === 0) return emitError('INVALID_ARG', 'no fields to update', json);
  const updated = asRecord(expectOk(await daemonRequest('PATCH', `/remote/hosts/${encodeURIComponent(id)}`, body))) ?? {};
  const hostView = sanitizeHost(asRecord(updated['host']) ?? updated);
  const test = p.flags.test === true ? await probeHost(id, true) : undefined;
  if (json) {
    emitJson(test !== undefined ? { ok: true, host: hostView, test } : { ok: true, host: hostView });
  } else {
    console.log(t(
      `ok: remote host ${String(hostView['name'] ?? '')} (${id}) updated`,
      `ok：远程主机 ${String(hostView['name'] ?? '')}（${id}）已更新`,
    ));
    if (test !== undefined) printTestResult(test);
  }
  return 0;
}

async function removeCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 2) return invalidArg(json);
  const id = p.positional[1]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'remote host id required', json);
  expectOk(await daemonRequest('DELETE', `/remote/hosts/${encodeURIComponent(id)}`));
  if (json) emitJson({ ok: true, id });
  else console.log(t(`ok: removed remote host ${id}`, `ok：已移除远程主机 ${id}`));
  return 0;
}

async function testCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 2) return invalidArg(json);
  const id = p.positional[1]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'remote host id required', json);
  const result = await probeHost(id, false);
  if (json) emitJson(result);
  else printTestResult(result);
  return 0;
}

/** 命令入口：remote-hosts 子命令族；返回 exit code（0 成功/诊断 / 1 用法错或 daemon 调用失败） */
export async function runRemoteHosts(args: string[]): Promise<number> {
  const p = parseSubArgs(args, SCHEMA);
  const json = p.flags.json === true;
  if (p.bad) return invalidArg(json);
  const sub = p.positional[0];
  if (sub === undefined) return invalidArg(json);
  try {
    switch (sub) {
      case 'list': {
        if (p.positional.length !== 1) return invalidArg(json);
        return await listCmd(json);
      }
      case 'add': return await addCmd(p, json);
      case 'update': return await updateCmd(p, json);
      case 'remove': return await removeCmd(p, json);
      case 'test': return await testCmd(p, json);
      default: return invalidArg(json);
    }
  } catch (e) {
    if (e instanceof DaemonClientError) return emitError(e.code, e.message, json);
    throw e;
  }
}
