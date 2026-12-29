/**
 * sunshinex expose 子命令族（creator CLI）：经运行中 daemon 的 /expose 端点管理远程访问隧道。
 * 状态/配置/启停/轮换 token 全经 daemon HTTP（daemon-client 单点），CLI 不直接操作 cloudflared。
 * 安全边界：任何输出只摘白名单摘要字段，token/customToken 永不上屏（--json 与人类文本同源脱敏）。
 */
import { msg, userNotice } from '../../i18n';
import { extractTunnelToken } from '../../config/expose-input';
import { DaemonClientError, daemonRequest, expectOk } from '../daemon-client';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

/** expose 族旗标词汇表（headless dispatch 回填单点） */
export const EXPOSE_FLAG_KEYS: readonly string[] = ['json', 'host', 'token', 'clear', 'start'];

/** /expose/enable 会拉起或切换隧道（daemon 侧下载/启动可达 90s+）：CLI 单次请求给足 180s，避免 30s 缺省超时误杀 */
export const EXPOSE_ENABLE_TIMEOUT_MS = 180_000;

function usage(): string {
  return msg('cli.expose.usage');
}

/** 用法错：--json 给英文 usage 信封（词库 en 通道=唯一英文来源，语言无关），否则本地化 usage 走 stderr（channels 同款） */
function invalidArg(json: boolean): number {
  if (json) return emitError('INVALID_ARG', userNotice('cli.expose.usage').text, true);
  return emitError('INVALID_ARG', usage(), json);
}

type JsonRecord = Record<string, unknown>;

function record(v: unknown): JsonRecord | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as JsonRecord) : undefined;
}

interface ExposeSummary {
  ok: true;
  status: string;
  url?: string;
  error?: string;
  customHost?: string;
  customEnabled?: boolean;
  phoneConnected?: boolean;
}

/** 安全摘要单点：仅白名单字段出网，token/customToken 不进入摘要对象 */
function summarizeStatus(body: unknown): ExposeSummary {
  const top = record(body) ?? {};
  const snap = record(top['snapshot']) ?? {};
  const summary: ExposeSummary = {
    ok: true,
    status: typeof snap['status'] === 'string' ? snap['status'] : 'off',
  };
  if (typeof snap['url'] === 'string') summary.url = snap['url'];
  if (typeof snap['error'] === 'string') summary.error = snap['error'];
  const customHost = typeof top['customHost'] === 'string'
    ? top['customHost']
    : typeof snap['customHost'] === 'string' ? snap['customHost'] : undefined;
  if (customHost !== undefined) summary.customHost = customHost;
  if (typeof snap['customEnabled'] === 'boolean') summary.customEnabled = snap['customEnabled'];
  if (typeof top['phoneConnected'] === 'boolean') summary.phoneConnected = top['phoneConnected'];
  return summary;
}

function snapshotStatus(body: unknown): string {
  const top = record(body) ?? {};
  const snap = record(top['snapshot']) ?? {};
  return typeof snap['status'] === 'string' ? snap['status'] : 'off';
}

async function fetchStatus(): Promise<ExposeSummary> {
  return summarizeStatus(expectOk(await daemonRequest('GET', '/expose/status')));
}

/** 隧道启用/切换统一出口：长超时 180s（enable/start/disable 回落共用） */
async function requestEnable(): Promise<void> {
  expectOk(await daemonRequest('POST', '/expose/enable', undefined, { timeoutMs: EXPOSE_ENABLE_TIMEOUT_MS }));
}

function emitSummary(summary: ExposeSummary, json: boolean): number {
  if (json) {
    emitJson(summary);
    return 0;
  }
  const lines: string[] = [msg('cli.expose.statusLine', { status: summary.status })];
  if (summary.url !== undefined) lines.push(msg('cli.expose.urlLine', { url: summary.url }));
  if (summary.error !== undefined) lines.push(msg('cli.expose.errorLine', { error: summary.error }));
  if (summary.customHost !== undefined) {
    // 语言相关状态尾巴（en enabled/disabled vs zh 已启用/已停用）：按态分支字面键（批D 方向分叉先例）
    if (summary.customEnabled === true) lines.push(msg('cli.expose.customDomainEnabled', { host: summary.customHost }));
    else lines.push(msg('cli.expose.customDomainDisabled', { host: summary.customHost }));
  }
  if (summary.phoneConnected !== undefined) {
    if (summary.phoneConnected) lines.push(msg('cli.expose.phoneConnectedYes'));
    else lines.push(msg('cli.expose.phoneConnectedNo'));
  }
  console.log(lines.join('\n'));
  return 0;
}

async function statusCmd(rest: string[]): Promise<number> {
  const p = parseSubArgs(rest, { bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return invalidArg(json);
  return emitSummary(await fetchStatus(), json);
}

async function configCmd(rest: string[]): Promise<number> {
  const p = parseSubArgs(rest, { value: ['host', 'token'], bool: ['json', 'clear'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return invalidArg(json);
  const clear = p.flags.clear === true;
  const host = typeof p.flags.host === 'string' ? p.flags.host.trim() : undefined;
  const rawToken = typeof p.flags.token === 'string' ? p.flags.token : undefined;
  if (clear && (host !== undefined || rawToken !== undefined)) {
    return emitError('INVALID_ARG', '--clear cannot be combined with --host or --token', json);
  }
  let payload: { host: string; token?: string };
  if (clear) {
    payload = { host: '' };
  } else {
    if (host === undefined || host === '') return emitError('INVALID_ARG', '--host=<domain> is required (or use --clear)', json);
    if (rawToken === undefined) return emitError('INVALID_ARG', '--token=<token|install command> is required', json);
    const token = extractTunnelToken(rawToken);
    if (token === '') return emitError('INVALID_ARG', '--token must not be empty', json);
    payload = { host, token };
  }
  expectOk(await daemonRequest('POST', '/expose/config', payload));
  return emitSummary(await fetchStatus(), json);
}

async function enableCmd(rest: string[]): Promise<number> {
  const p = parseSubArgs(rest, { bool: ['json', 'start'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return invalidArg(json);
  const start = p.flags.start === true;
  const cfg = expectOk(await daemonRequest('POST', '/expose/config', { enabled: true }));
  if (start || snapshotStatus(cfg) !== 'off') {
    await requestEnable();
  }
  return emitSummary(await fetchStatus(), json);
}

async function disableCmd(rest: string[]): Promise<number> {
  const p = parseSubArgs(rest, { bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return invalidArg(json);
  const cfg = expectOk(await daemonRequest('POST', '/expose/config', { enabled: false }));
  if (snapshotStatus(cfg) !== 'off') {
    await requestEnable();
  }
  return emitSummary(await fetchStatus(), json);
}

async function simpleAction(rest: string[], path: string): Promise<number> {
  const p = parseSubArgs(rest, { bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return invalidArg(json);
  if (path === '/expose/enable') await requestEnable();
  else expectOk(await daemonRequest('POST', path));
  return emitSummary(await fetchStatus(), json);
}

/** 命令入口：expose 子命令族；返回 exit code（0 成功 / 1 用法错或 daemon 调用失败） */
export async function runExpose(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  const json = args.includes('--json');
  try {
    if (sub === 'status') return await statusCmd(rest);
    if (sub === 'config') return await configCmd(rest);
    if (sub === 'enable') return await enableCmd(rest);
    if (sub === 'disable') return await disableCmd(rest);
    if (sub === 'start') return await simpleAction(rest, '/expose/enable');
    if (sub === 'stop') return await simpleAction(rest, '/expose/disable');
    if (sub === 'refresh') return await simpleAction(rest, '/expose/token/refresh');
    return invalidArg(json);
  } catch (e) {
    if (e instanceof DaemonClientError) return emitError(e.code, e.message, json);
    throw e;
  }
}
