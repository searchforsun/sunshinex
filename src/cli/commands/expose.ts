/**
 * sunshinex expose 子命令族（creator CLI）：经运行中 daemon 的 /expose 端点管理远程访问隧道。
 * 状态/配置/启停/轮换 token 全经 daemon HTTP（daemon-client 单点），CLI 不直接操作 cloudflared。
 * 安全边界：任何输出只摘白名单摘要字段，token/customToken 永不上屏（--json 与人类文本同源脱敏）。
 */
import { t } from '../../i18n';
import { extractTunnelToken } from '../../config/expose-input';
import { DaemonClientError, daemonRequest, expectOk } from '../daemon-client';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

/** expose 族旗标词汇表（headless dispatch 回填单点） */
export const EXPOSE_FLAG_KEYS: readonly string[] = ['json', 'host', 'token', 'clear', 'start'];

/** /expose/enable 会拉起或切换隧道（daemon 侧下载/启动可达 90s+）：CLI 单次请求给足 180s，避免 30s 缺省超时误杀 */
export const EXPOSE_ENABLE_TIMEOUT_MS = 180_000;

const USAGE_EN = 'usage: sunshinex expose status [--json] | config (--host=<domain> --token=<token|install command> | --clear) [--json] | enable [--start] [--json] | disable [--json] | start [--json] | stop [--json] | refresh [--json]';

function usage(): string {
  return t(
    USAGE_EN,
    '用法：sunshinex expose status [--json] | config（--host=<域名> --token=<token|整条安装命令> | --clear）[--json] | enable [--start] [--json] | disable [--json] | start [--json] | stop [--json] | refresh [--json]',
  );
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr（channels 同款） */
function invalidArg(json: boolean): number {
  return emitError('INVALID_ARG', json ? USAGE_EN : usage(), json);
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
  const lines: string[] = [t(`status: ${summary.status}`, `状态：${summary.status}`)];
  if (summary.url !== undefined) lines.push(t(`url: ${summary.url}`, `地址：${summary.url}`));
  if (summary.error !== undefined) lines.push(t(`error: ${summary.error}`, `错误：${summary.error}`));
  if (summary.customHost !== undefined) {
    lines.push(t(
      `custom domain: ${summary.customHost} (${summary.customEnabled === true ? 'enabled' : 'disabled'})`,
      `自定义域名：${summary.customHost}（${summary.customEnabled === true ? '已启用' : '已停用'}）`,
    ));
  }
  if (summary.phoneConnected !== undefined) {
    lines.push(t(`phone connected: ${summary.phoneConnected ? 'yes' : 'no'}`, `手机已连接：${summary.phoneConnected ? '是' : '否'}`));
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
