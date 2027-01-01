/**
 * 外置智能体安装态探测共享单点：serve 配置面「配置后测试」与 creator CLI `external-agents test`
 * 同源——transport 分流（acp=initialize 握手，cli=版本行），探测零副作用（无会话；acp 分支按条目
 * env 预置注入展开后 env，验真实启动环境）。自 serve/config-handlers.external-agents.ts 抽出后
 * 原模块导入并保留原导出名。
 */
import { shellCommandLine, shellCommandPrefix, shellQuote } from '../shellquote';
import { externalProbeTimeoutMsEnv } from './termination-config';
import type { ToolBackend } from '../types';
import { expandExternalAgentEnv, type ExternalAgentSpec } from './external-agents';

/** 探测实判状态闭集（spec §7）：ok=cli 版本行/acp initialize 握手成功；not_installed=命令缺席；
 *  handshake_failed=acp 握手不成；error=其余。登录态不预判（失败呈 loginHint 归 GUI 面） */
export interface ExternalAgentProbeResult {
  status: 'ok' | 'not_installed' | 'handshake_failed' | 'error';
  detail?: string;
  version?: string;
}

/** 命令缺席判据（stderr/stdout/错误消息小写包含即判）：POSIX sh 'not found'、bash 'command not found'、
 *  node 'ENOENT'、MSYS 'No such file or directory' 四口径并集 */
function looksNotInstalled(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes('not found') || lower.includes('enoent') || lower.includes('no such file')
    || text.includes('不是内部或外部命令')
    || (text.includes('无法将') && text.includes('识别为'))
    || text.includes('不会被识别为');
}

const detailOf = (stderr: string, stdout: string, fallback: string): string => {
  const detail = (stderr !== '' ? stderr : stdout).trim();
  return detail !== '' ? detail : fallback;
};

/** 探测选项（CLI test --timeout-ms / serve probe/initialize body timeoutMs 动态入参）：
 *  timeoutMs 缺省读 SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS（缺省 15s——CLI/npx 冷启动实测 >5s） */
export interface ExternalAgentProbeOptions {
  timeoutMs?: number;
}
function resolveProbeTimeoutMs(opts?: ExternalAgentProbeOptions): number {
  const raw = opts?.timeoutMs;
  if (raw !== undefined && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return externalProbeTimeoutMsEnv();
}

/** cli 探测：`<command> <probeArgs...>`（逐段 shellQuote）前台跑，版本取 stdout 首个非空行；
 *  exit 非 0 且输出含缺席判据 → not_installed，其余非 0 → error */
async function probeCliVersion(command: string, probeArgs: string[], sandbox: ToolBackend, timeoutMs: number): Promise<ExternalAgentProbeResult> {
  const cmd = shellCommandLine([command, ...probeArgs], sandbox.shellDialect ?? 'posix');
  const res = await sandbox.exec(cmd, { timeoutMs });
  if (!res.ok) {
    // spawn/shell 层失败（EXEC_FAILED 携 shell 报错行、EXEC_TIMEOUT 等）按缺席判据分流——命令不在场
    // 的「command not found」行走此通道而非 exitCode
    return looksNotInstalled(res.error.message)
      ? { status: 'not_installed', detail: res.error.message }
      : { status: 'error', detail: res.error.message };
  }
  const { exitCode, stdout, stderr } = res.value;
  if (exitCode !== 0) {
    const detail = detailOf(stderr, stdout, `exit ${exitCode}`);
    return looksNotInstalled(`${stderr}\n${stdout}`) ? { status: 'not_installed', detail } : { status: 'error', detail };
  }
  const firstLine = stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
  return { status: 'ok', ...(firstLine !== undefined ? { version: firstLine } : {}) };
}

/** acp 探测：execInteractive 拉起（env 有键才注入 expandExternalAgentEnv 展开值——验真实启动环境，
 *  零键不空注，与 acp session spawn 同口径）→ 只发 initialize({protocolVersion:1}) 一帧 → 等首个 id 响应，
 *  即杀（killBackground + stdin.end——被动健康检查纪律：不开 session、不跑 prompt）。响应前退/
 *  错误帧/超时 → handshake_failed；spawn 失败按缺席判据分流 not_installed */
async function probeAcpHandshake(command: string, args: string[], env: Record<string, string> | undefined, sandbox: ToolBackend, timeoutMs: number): Promise<ExternalAgentProbeResult> {
  if (sandbox.execInteractive === undefined) {
    return { status: 'error', detail: 'probe requires a local interactive process backend' };
  }
  let pid = 0;
  let stdin: NodeJS.WritableStream | undefined;
  let buffer = '';
  type Verdict = { ok: true } | { ok: false; detail: string };
  let settleResponse: (v: Verdict) => void = () => {};
  const response = new Promise<Verdict>((res) => { settleResponse = res; });
  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return; // 非 JSON 行忽略（stderr 混流噪声等）
    }
    const frame = parsed as Record<string, unknown>;
    if (typeof frame !== 'object' || frame === null || Array.isArray(frame)) return;
    if (frame['method'] !== undefined) return; // 握手期不应有通知/server 请求，忽略
    if (frame['id'] === 1) {
      settleResponse(
        frame['error'] !== undefined
          ? { ok: false, detail: `initialize error: ${JSON.stringify(frame['error'])}` }
          : { ok: true },
      );
    }
  };
  const onData = (chunk: string): void => {
    buffer += chunk;
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      handleLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
    }
  };
  let settleExit: ((code: number) => void) | undefined;
  const exit = new Promise<number>((res) => { settleExit = res; });
  let spawned: Awaited<ReturnType<NonNullable<ToolBackend['execInteractive']>>>;
  const dialect = sandbox.shellDialect ?? 'posix';
  const cmd = shellCommandPrefix(dialect) + [shellQuote(command, dialect), ...args.map((a) => shellQuote(a, dialect))].join(' ');
  try {
    spawned = await sandbox.execInteractive(
      cmd,
      {
        onData,
        onExit: (code) => settleExit?.(code),
        ...(env !== undefined && Object.keys(env).length > 0 ? { env: expandExternalAgentEnv(env) } : {}),
      },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return looksNotInstalled(msg) ? { status: 'not_installed', detail: msg } : { status: 'error', detail: msg };
  }
  if (!spawned.ok) {
    const msg = spawned.error.message;
    return looksNotInstalled(msg) ? { status: 'not_installed', detail: msg } : { status: 'error', detail: msg };
  }
  pid = spawned.value.pid;
  stdin = spawned.value.stdin;
  stdin.on('error', () => {}); // stream 'error' 无监听即宿主崩——挂吞（EPIPE 等，收口走 exit 通道）
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } }) + '\n');
  try {
    const verdict = await Promise.race([
      response,
      exit.then((code): Verdict => ({ ok: false, detail: `agent exited (code ${code}) before initialize response` })),
      new Promise<Verdict>((res) => {
        const t = setTimeout(() => res({ ok: false, detail: `initialize timed out (${timeoutMs}ms)` }), timeoutMs);
        t.unref?.();
      }),
    ]);
    if (!verdict.ok) return { status: 'handshake_failed', detail: verdict.detail };
    return { status: 'ok' };
  } finally {
    if (pid > 0) {
      try {
        sandbox.killBackground?.(pid);
      } catch {
        // kill 失败吞（进程已死 ESRCH 等）：收口已完成，不向上炸
      }
    }
    stdin?.end();
  }
}

/** 探测核心（导出=单测缝：acp 握手 daemon 级无法假交互管道，fake sandbox 注入即测）：
 *  transport 分流——acp=initialize 握手（注入条目 env），cli=版本行（ExecOpts 无 env 面，cli 探测
 *  不注入——P3 验收只锚 acp 预置）。探测零副作用（无会话） */
export async function probeExternalAgent(
  entry: Pick<ExternalAgentSpec, 'transport' | 'command' | 'args' | 'probeArgs' | 'env'>,
  sandbox: ToolBackend,
  opts?: ExternalAgentProbeOptions,
): Promise<ExternalAgentProbeResult> {
  const timeoutMs = resolveProbeTimeoutMs(opts);
  if (entry.transport === 'acp') return probeAcpHandshake(entry.command, entry.args, entry.env, sandbox, timeoutMs);
  return probeCliVersion(entry.command, entry.probeArgs ?? ['--version'], sandbox, timeoutMs);
}
