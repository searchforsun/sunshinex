/**
 * external-agents 端点域：外置智能体配置单条目操作 + 安装态探测（voice-models 端点域同构——
 * handler 是 catalog/external-agents 写面的薄封装 + CatalogWriteError→HTTP 码映射
 * sendCatalogWriteError 单点；文件读写/守卫/原子写/写通知全在 catalog 单点，config-changed WS 帧
 * 由写内 notify 直发——本 handler 不自行广播防双发）。恒全局档（spec §7：externalAgents 无项目
 * 作用域——op 无 scope/root 参数，写面恒 global）。读面 GET /settings 的 externalAgents 回显居
 * config-handlers.ts（与 voiceModels/providers 同宿主）。
 */
import * as http from 'node:http';
import type { ConfigHandlerIo } from './config-handlers';
import { sendCatalogWriteError } from './config-handlers';
import {
  removeExternalAgent,
  setExternalAgentEnabled,
  upsertExternalAgent,
  type ExternalAgentPatch,
} from '../catalog/external-agents';
import { loadExternalAgents, type ExternalAgentSpec } from '../config/external-agents';
import { ProcessSandbox } from '../harness/security/sandbox';
import type { ToolBackend } from '../types';
import { shellQuote } from '../shellquote';

/** PUT /settings/external-agents/op {op:'add'|'update'|'remove'|'setEnabled', id, entry?, enabled?}：
 *  外置智能体（externalAgents 结构化键）单条目操作——恒写全局档（voice-models op 同构，差异：无
 *  scope/root 参数）。add|update 的 entry 补丁对象 {preset?, name?, description?, command?, args?,
 *  env?, dialect?, approval?, loginHint?, probeArgs?}（update 增量未提字段不动；add 须 preset 或
 *  command 其一）；remove|setEnabled 按 id 定位。错误语义沿 providers op 同裁定：400=纯请求形状
 *  错误（坏 op、缺 id、entry 非对象、setEnabled 非布尔），409=内容/写面错误（COMMENTS/INVALID——
 *  缺 command、重复 id、注释/畸形文件等）。成功 200 {ok:true} 后 reloadSettingsChain(undefined)
 *  ——global 无项目锚只重装全局面（写内 notify 已直发 config-changed 帧，链重载承担 env/模型层）。 */
export async function handleExternalAgentsOp(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { op?: unknown; id?: unknown; entry?: unknown; enabled?: unknown } | null;
  const op = body?.op;
  if (op !== 'add' && op !== 'update' && op !== 'remove' && op !== 'setEnabled') {
    io.send(res, 400, { error: 'op must be "add" | "update" | "remove" | "setEnabled"' });
    return;
  }
  const id = body?.id;
  if (typeof id !== 'string' || id.length === 0) {
    io.send(res, 400, { error: 'id required — target external agent id' });
    return;
  }
  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (op === 'add' || op === 'update') {
    if (!isRecord(body?.entry)) {
      io.send(res, 400, { error: `entry must be an object ({ preset, command, ... }) for op="${op}"` });
      return;
    }
  } else if (op === 'setEnabled' && typeof body?.enabled !== 'boolean') {
    io.send(res, 400, { error: 'enabled must be a boolean' });
    return;
  }
  try {
    switch (op) {
      case 'add':
      case 'update':
        upsertExternalAgent(id, body?.entry as ExternalAgentPatch);
        break;
      case 'remove':
        removeExternalAgent(id);
        break;
      case 'setEnabled':
        setExternalAgentEnabled(id, body?.enabled as boolean);
        break;
    }
  } catch (err) {
    if (!sendCatalogWriteError(io, res, err)) throw err; // 非 catalog 面（IO 竞态等）沿 dispatch 500 收口
    return;
  }
  io.reloadSettingsChain(undefined); // 恒全局：无项目锚，只重装全局面（voice-models global 分支同形）
  io.send(res, 200, { ok: true });
}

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
  return lower.includes('not found') || lower.includes('enoent') || lower.includes('no such file');
}

const detailOf = (stderr: string, stdout: string, fallback: string): string => {
  const detail = (stderr !== '' ? stderr : stdout).trim();
  return detail !== '' ? detail : fallback;
};

/** 探测超时单点（cli 版本前台跑与 acp 握手竞速共用，§11 失控保底口径——探测短命不占长任务量级） */
const PROBE_TIMEOUT_MS = 5000;

/** cli 探测：`<command> <probeArgs...>`（逐段 shellQuote）前台跑，版本取 stdout 首个非空行；
 *  exit 非 0 且输出含缺席判据 → not_installed，其余非 0 → error */
async function probeCliVersion(command: string, probeArgs: string[], sandbox: ToolBackend): Promise<ExternalAgentProbeResult> {
  const cmd = [shellQuote(command), ...probeArgs.map(shellQuote)].join(' ');
  const res = await sandbox.exec(cmd, { timeoutMs: PROBE_TIMEOUT_MS });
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

/** acp 探测：execInteractive 拉起 → 只发 initialize({protocolVersion:1}) 一帧 → 等首个 id 响应，
 *  即杀（killBackground + stdin.end——被动健康检查纪律：不开 session、不跑 prompt）。响应前退/
 *  错误帧/5s 超时 → handshake_failed；spawn 失败按缺席判据分流 not_installed */
async function probeAcpHandshake(command: string, args: string[], sandbox: ToolBackend): Promise<ExternalAgentProbeResult> {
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
  try {
    spawned = await sandbox.execInteractive(
      [shellQuote(command), ...args.map(shellQuote)].join(' '),
      { onData, onExit: (code) => settleExit?.(code) },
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
        const t = setTimeout(() => res({ ok: false, detail: `initialize timed out (${PROBE_TIMEOUT_MS}ms)` }), PROBE_TIMEOUT_MS);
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
 *  transport 分流——acp=initialize 握手，cli=版本行。探测被动零副作用（无 env 注入、无会话） */
export async function probeExternalAgent(
  entry: Pick<ExternalAgentSpec, 'transport' | 'command' | 'args' | 'probeArgs'>,
  sandbox: ToolBackend,
): Promise<ExternalAgentProbeResult> {
  if (entry.transport === 'acp') return probeAcpHandshake(entry.command, entry.args, sandbox);
  return probeCliVersion(entry.command, entry.probeArgs ?? ['--version'], sandbox);
}

/** POST /settings/external-agents/probe {id}：条目安装态探测（「配置后测试」钮数据面）。条目定位
 *  走装载单点 loadExternalAgents（恒全局档）；未知 id 404。200 恒回探测结果
 *  {status, detail?, version?}（失败即结果非错误码）；探测不改写配置、零密钥回显 */
export async function handleExternalAgentsProbe(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { id?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (id === '') {
    io.send(res, 400, { error: 'id required' });
    return;
  }
  const entry = loadExternalAgents().entries.find((e) => e.id === id);
  if (entry === undefined) {
    io.send(res, 404, { error: `external agent not found: ${id}` });
    return;
  }
  const result = await probeExternalAgent(entry, new ProcessSandbox());
  io.send(res, 200, {
    status: result.status,
    ...(result.detail !== undefined ? { detail: result.detail } : {}),
    ...(result.version !== undefined ? { version: result.version } : {}),
  });
}
