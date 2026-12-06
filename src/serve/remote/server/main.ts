/**
 * sunx-remote 远程 server 入口(spec 2026-11-24 远程工作区 SSH §5/§6):跑在远程机上的执行服务,
 * esbuild 打成单文件 server.cjs(scripts/bundle-remote-server.mjs)部署到 ~/.sunshinex/remote/,
 * 由 daemon 连接池经 SSH exec 通道拉起,协议跑在通道 stdio 上(JSON-lines,\n 分界)。stdout 只写
 * 协议帧,诊断日志全走 stderr(T2 审查约束:exec 通道不带 PTY 由拉起方保证,防 LF→CRLF 混入行)。
 * 方法面 v1 仅 exec 家族——fs 走 SFTP、pty 走 ssh2 pty channel,均不经协议(§6),未知方法归一化
 * 中文错误。与 daemon 共享 ../protocol 编解码单点(FrameParser 行刷新语义),esbuild 打平零外部依赖。
 * 裁定:
 * - hello.version 来源 = 环境变量 SUNSHINEX_REMOTE_VERSION(拉起方=池侧 launcher 注入,与部署的
 *   remote-server.version 档同源),缺省回落 '0.0.0-dev'——env 注入对 tsc dist 与 esbuild 单文件
 *   两种产物形态同构,免 esbuild define 编译期常量的双轨维护(派发简报「二取一」裁定取 env)。
 * - exec.start 的 shell 解析按远程自身平台(process.platform,daemon 无感):win32 走 cmd.exe
 *   /d /s /c "<cmd>"(与 node child_process shell:true 同款引式,windowsVerbatimArguments 保
 *   参数原样不再加工);POSIX 走 /bin/sh -c。timeoutMs 参数收下不执行:§6 裁定「前台 exec 120s
 *   超时转后台(到点不杀)」是 daemon 侧语义,server 侧按 timeout 杀会破坏该契约。
 * - execId 单调自增(e-1 起);exec.kill 收进程树:win32 用 taskkill /pid <pid> /T /F(独立
 *   taskkill 子进程执行,杀 cmd 外壳+命令孙进程整棵树);POSIX 负进程组 kill(spawn detached
 *   起独立组,组内含 shell 的孙进程,组不存在时落 child.kill 兜底)。未知/已终结 execId 的 kill
 *   幂等回 {}(对齐 pool execKill 幂等语义);信号退出码按 128+n 惯例(pool 同表)。
 * - 生命周期挂连接(§5):stdin EOF/error 或 stdout 断(对端拆链)→ 收割全部活 exec →
 *   process.exit(0)——远程后台任务随连接存活,断线即死;POSIX detached 子进程不随父亡,
 *   收割是显式动作,crash 场景由 sshd 会话拆链收尾。坏 JSON/超限帧 → 协议整体 fail(T2 裁定:
 *   解析器抛后不可续,调用方必须拆链)→ 收割 + exit(1)。SIGHUP/SIGTERM/SIGINT 同 shutdown(0)
 *   兜底(POSIX sshd 会话拆链信号;win32 不投递,零成本挂着)。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { encodeFrame, FrameParser, PROTOCOL_VERSION, type RemoteFrame, type RemoteReqFrame } from '../protocol';

/** server 版本(见头注裁定:env 注入,缺省回落)。 */
const SERVER_VERSION = process.env['SUNSHINEX_REMOTE_VERSION'] ?? '0.0.0-dev';

/** POSIX 信号 → 128+n 惯例退出码(pool signalExitCode 同表;未知信号按 128)。 */
const SIGNAL_NUMBERS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 };

/** execId 单调序号(e-1 起;进程内自洽,重连重起新进程重置无碍——daemon 按 execId 全局路由
 *  以「单连接内唯一」为前提,连接断即全量失效,spec §5 生命周期挂连接)。 */
let execSeq = 0;

/** 活 exec 登记表(execId → entry):kill 收割与 EOF 收割的寻址单点。 */
interface ExecEntry {
  child: ChildProcess;
  aborted: boolean;
  /** exit 已发(防 error 事件后重复发 exit 帧) */
  done: boolean;
}
const execs = new Map<string, ExecEntry>();

/** shutdown 单飞门:EOF 与 stdout 断同帧到达时只收一次。 */
let shuttingDown = false;

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function writeFrame(frame: RemoteFrame): void {
  process.stdout.write(encodeFrame(frame));
}

function writeRes(id: string, ok: boolean, result?: unknown, error?: string): void {
  writeFrame(ok ? { id, kind: 'res', ok, ...(result !== undefined ? { result } : {}) } : { id, kind: 'res', ok, error: error ?? '内部错误' });
}

function log(message: string): void {
  process.stderr.write(`[sunx-remote] ${message}\n`);
}

/** 进程树收割(头注裁定):win32 taskkill /T /F 独立子进程;POSIX 负进程组优先、child.kill 兜底。 */
function treeKill(entry: ExecEntry, signal: string): void {
  entry.aborted = true;
  const pid = entry.child.pid;
  if (process.platform === 'win32') {
    if (pid === undefined) return;
    // taskkill /T /F:连树强杀(cmd 外壳 + 实际命令孙进程);spawn 的 CreateProcess 同步落成,
    // 本进程随后 exit 不影响其独立执行
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  if (pid !== undefined) {
    try {
      process.kill(-pid, signal as NodeJS.Signals); // 负 pid = 杀整组(detached 起的独立组)
      return;
    } catch {
      /* 组不存在(已退出),落 child.kill 兜底 */
    }
  }
  try {
    entry.child.kill(signal as NodeJS.Signals);
  } catch {
    /* 已退出,静默 */
  }
}

/** 收割全部活 exec 后自杀(EOF=0 生命周期挂连接 / 协议 fail=1 整体拆链,见头注)。 */
function shutdown(code: number): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const entry of [...execs.values()]) treeKill(entry, 'SIGKILL');
  process.exit(code);
}

/** exec.start 参数最小校验:cmd 必为非空 string;cwd/env 可选(env 合并 server 自身环境,
 *  pool composeRemoteCommand 的 env 前缀同语义——只加不改父环境其余变量)。cwd 空串=继承
 *  server 进程 cwd(合法,非缺档),落 spawn opts 时按缺省剔除。 */
function asExecParams(p: unknown): { cmd: string; cwd?: string; env?: Record<string, string> } | undefined {
  if (p === null || typeof p !== 'object') return undefined;
  const o = p as { cmd?: unknown; cwd?: unknown; env?: unknown };
  if (typeof o.cmd !== 'string' || o.cmd.length === 0) return undefined;
  if (o.cwd !== undefined && typeof o.cwd !== 'string') return undefined;
  if (o.env !== undefined && (o.env === null || typeof o.env !== 'object' || Array.isArray(o.env))) return undefined;
  return {
    cmd: o.cmd,
    ...(typeof o.cwd === 'string' && o.cwd.length > 0 ? { cwd: o.cwd } : {}),
    ...(o.env !== undefined ? { env: o.env as Record<string, string> } : {}),
  };
}

/** shell 解析 spawn(头注裁定:win32 cmd.exe /d /s /c + verbatim;POSIX /bin/sh -c + detached)。 */
function spawnShell(p: { cmd: string; cwd?: string; env?: Record<string, string> }): ChildProcess {
  const stdio: Array<'ignore' | 'pipe'> = ['ignore', 'pipe', 'pipe'];
  const opts = {
    stdio,
    ...(p.cwd !== undefined ? { cwd: p.cwd } : {}),
    ...(p.env !== undefined ? { env: { ...process.env, ...p.env } } : {}),
  };
  if (process.platform === 'win32') {
    return spawn('cmd.exe', ['/d', '/s', '/c', `"${p.cmd}"`], { ...opts, windowsVerbatimArguments: true, windowsHide: true });
  }
  return spawn('/bin/sh', ['-c', p.cmd], { ...opts, detached: true });
}

/** exec.start:登记 + 拉起 + 挂流/退出事件,res 先行写入(同 tick),事件帧随后按序追加。 */
function handleExecStart(req: RemoteReqFrame): void {
  const p = asExecParams(req.params);
  if (p === undefined) {
    writeRes(req.id, false, undefined, 'exec.start 参数不合法:需要 {cmd:string, cwd?:string, env?:Record<string,string>}');
    return;
  }
  const execId = `e-${++execSeq}`;
  const child = spawnShell(p);
  const entry: ExecEntry = { child, aborted: false, done: false };
  execs.set(execId, entry);
  // timeoutMs 收下不执行(头注裁定:超时转后台是 daemon 侧语义,server 到点不杀)
  child.stdout!.setEncoding('utf8');
  child.stderr!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    writeFrame({ kind: 'evt', event: 'exec.data', params: { execId, stream: 'stdout', chunk } });
  });
  child.stderr!.on('data', (chunk: string) => {
    writeFrame({ kind: 'evt', event: 'exec.data', params: { execId, stream: 'stderr', chunk } });
  });
  child.on('exit', (code, signal) => {
    entry.done = true;
    execs.delete(execId);
    const exitCode = code ?? (signal !== null ? 128 + (SIGNAL_NUMBERS[signal] ?? 0) : (entry.aborted ? 137 : -1));
    writeFrame({ kind: 'evt', event: 'exec.exit', params: { execId, exitCode, ...(entry.aborted ? { aborted: true } : {}) } });
  });
  child.on('error', (e) => {
    // spawn 失败(如 cwd 不存在/命令解析面炸):协议面已回 execId,以 exec.exit{-1} 补终结
    log(`exec ${execId} 进程错误:${msg(e)}`);
    if (!entry.done) {
      entry.done = true;
      execs.delete(execId);
      writeFrame({ kind: 'evt', event: 'exec.exit', params: { execId, exitCode: -1, ...(entry.aborted ? { aborted: true } : {}) } });
    }
  });
  writeRes(req.id, true, { execId });
}

/** exec.kill:收割进程树,res{}(未知/已终结幂等,头注裁定对齐 pool)。 */
function handleExecKill(req: RemoteReqFrame): void {
  const p = (req.params ?? {}) as { execId?: unknown; signal?: unknown };
  if (typeof p.execId !== 'string' || p.execId.length === 0) {
    writeRes(req.id, false, undefined, 'exec.kill 参数不合法:需要 {execId:string, signal?:string}');
    return;
  }
  const entry = execs.get(p.execId);
  if (entry !== undefined && !entry.done) treeKill(entry, typeof p.signal === 'string' && p.signal.length > 0 ? p.signal : 'SIGTERM');
  writeRes(req.id, true, {});
}

/** 请求分发(v1 方法面仅 ping/exec.start/exec.kill;非 req 帧按对端违约记 stderr 忽略)。 */
function dispatch(frame: RemoteFrame): void {
  if (frame.kind !== 'req') {
    log(`忽略非请求帧 kind=${(frame as { kind?: string }).kind}`);
    return;
  }
  switch (frame.method) {
    case 'ping':
      writeRes(frame.id, true, { pong: true });
      break;
    case 'exec.start':
      handleExecStart(frame);
      break;
    case 'exec.kill':
      handleExecKill(frame);
      break;
    default:
      writeRes(frame.id, false, undefined, `未知方法:${frame.method}(v1 方法面:ping/exec.start/exec.kill;fs 走 SFTP、pty 走 ssh2 channel 不经协议)`);
  }
}

function main(): void {
  writeFrame({ kind: 'hello', version: SERVER_VERSION, protocol: PROTOCOL_VERSION, node: process.version });
  const parser = new FrameParser();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    let frames: RemoteFrame[];
    try {
      frames = parser.push(chunk);
    } catch (e) {
      // 坏 JSON/超限:解析器整体 fail(T2 裁定不可续)→ 拆链收割 exit(1)
      log(`协议解析失败,整体 fail 拆链:${msg(e)}`);
      shutdown(1);
      return;
    }
    for (const f of frames) dispatch(f);
  });
  process.stdin.on('end', () => shutdown(0));
  process.stdin.on('error', (e) => {
    log(`stdin 错误,按拆链处理:${msg(e)}`);
    shutdown(0);
  });
  process.stdout.on('error', (e) => {
    // 对端已关 stdout(EPIPE):通道死,同拆链收尾
    log(`stdout 错误,按拆链处理:${msg(e)}`);
    shutdown(0);
  });
  for (const sig of ['SIGHUP', 'SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => shutdown(0));
  }
}

main();
