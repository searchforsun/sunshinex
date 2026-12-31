import { execFile, spawn, spawnSync, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { StringDecoder } from 'string_decoder';
import { ExecOpts, ExecResult, ShellDialect, ToolBackend } from '../../types';
import { shellDialectOf } from '../../shellquote';
import { Result, ok, fail } from '../../result';
import { escapeRegExp } from '../../textmatch';
import { currentSettingsEnv } from '../../config/settings';
import { usable } from './landlock';
import { seatbeltUsable } from './seatbelt';

/** process 执行后端：命令与文件 IO 的统一执行面；Docker/SSH 后端同接口预留，1D 不实现。
 *  文件三面异步化（远程工作区 spec，types.ts ToolBackend 头注同记）：readFile/
 *  writeFile/listFiles 改 Promise——SFTP 天生异步，同步签名装不下远程通道往返；本类实现逻辑
 *  逐字不动仅包 async（已决 Promise 即返，行为零变化），远程形态由 SshBackend 以 SFTP 承载 */
export class ProcessSandbox implements ToolBackend {
  readonly name = 'process';

  /** 本机命令执行面的 shell 方言（外置 agent 命令引用按此分流；远程/假件后端缺省 posix） */
  get shellDialect(): ShellDialect {
    return shellDialectOf(resolveShell().file);
  }

  /** 当前 run 的中止信号(G14.2xx 立即停止语义):submit 装入、轮收束/重置清空——前台 exec 在途
   *  子进程随信号即刻收割(不再等步边界),被收割的命令落 EXEC_ABORTED(非 ok),转录如实显「已中止」。
   *  会话单 run 锁 ⇒ 实例级单信号安全;转后台/后台任务不经此(后台任务按设计独立于 run 存活) */
  private runSignal?: AbortSignal;
  private readonly liveChildren = new Set<ChildProcess>();

  setRunSignal(signal: AbortSignal | undefined): void {
    this.runSignal = signal;
  }

  /** 在跑 run 信号外窥（立即暂停）：前台阻塞型工具（task_wait 等）经工厂 getter 接入
   *  中断面——用户中断即刻穿透阻塞,不再挂满等待时长;无 run 在途 undefined */
  get currentRunSignal(): AbortSignal | undefined {
    return this.runSignal;
  }

  /** 中止收割:杀进程树(win32 taskkill /T /F;POSIX SIGKILL),打中止标记,摘出活表。
   *  树杀投递异步化:满载下 taskkill 树枚举可拖到秒级,同步等待把中止回执与收割完成耦合
   *  (全量两轮实测把 EXEC_ABORTED 回执拖过 3.5s 断言线)——POSIX 的 SIGKILL 信号投递本就
   *  即时返回,win32 拉齐同面;投递单发不重试,与 POSIX 单发语义一致(残留由命令自然退出收口) */
  private abortKill(child: ChildProcess): void {
    this.liveChildren.delete(child);
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(child.pid ?? 0), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).unref();
    } else {
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
    }
  }

  /** 前台 exec 装配中止收割:run 信号在场即挂 abort 监听(已在途的信号立即收割) */
  private armAbortKill(child: ChildProcess, markAborted: () => void): void {
    this.liveChildren.add(child);
    child.on('close', () => this.liveChildren.delete(child));
    const signal = this.runSignal;
    if (signal === undefined) return;
    const killTree = (): void => {
      markAborted();
      this.abortKill(child);
    };
    if (signal.aborted) killTree();
    else signal.addEventListener('abort', killTree, { once: true });
  }

  async exec(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>> {
    // 已中止的 run 不再拉起命令:原先照常 spawn 再收割(用户已停仍有命令短暂执行=副作用风险,
    // 且收割等进程树退出白耗约 2s)
    if (this.runSignal?.aborted === true) return fail('EXEC_ABORTED', 'aborted by user');
    // 前台窗口 120s(exec 超过 120s 转后台):超时转后台路径
    // 到点不杀进程、登记后台任务续跑;非转后台路径(sleep 豁免等)同窗 EXEC_TIMEOUT 失败——无盲等
    const timeoutMs = opts?.timeoutMs ?? 120_000;
    const shell = resolveShell();
    const file = opts?.wrap !== undefined ? opts.wrap.file : shell.file;
    const shellCmd = shellCommandFor(shell.file, cmd);
    const args = opts?.wrap !== undefined
      ? [...opts.wrap.args, '--', shell.file, ...shell.args, shellCmd]
      : [...shell.args, shellCmd];
    const promote = opts?.promote;
    if (opts?.timeoutToBackground || promote !== undefined) {
      // 超时转后台 / 插入让路形态（后台任务线规格 D5 + 插入转后台）：自管计时器与存活子进程收割——
      // 到点按 timeoutToBackground 分流（转后台不杀 / 非转后台路径杀进程落 EXEC_TIMEOUT）；
      // 插入让路面 pending 成真则提前把存活子进程交回调用方转后台（不杀进程，已缓冲输出随回执）。
      // G14.2xx 立即停止：转后台**之前**仍在同步窗口——run 信号中止即强制收割(同步调用必须中止);
      // 已转后台则不追杀(后台任务独立于 run 存活,用户裁定)
      return new Promise((resolve) => {
        const child = spawn(file, args, { cwd: opts?.cwd, ...(opts?.env !== undefined ? { env: opts.env } : {}), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
        let stdout = '';
        let stderr = '';
        const outDecoder = createShellOutputDecoder(shell.file);
        const errDecoder = createShellOutputDecoder(shell.file);
        let settled = false;
        let timer: NodeJS.Timeout | undefined;
        let unsubPromote: (() => void) | undefined;
        const runSignal = this.runSignal;
        const cleanup = (): void => {
          if (timer !== undefined) clearTimeout(timer);
          timer = undefined;
          if (unsubPromote !== undefined) {
            const u = unsubPromote;
            unsubPromote = undefined;
            u();
          }
          if (runSignal !== undefined) runSignal.removeEventListener('abort', onRunAbort);
        };
        const finish = (r: Result<ExecResult>): void => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(r);
        };
        const onRunAbort = (): void => {
          if (settled) return; // 已转后台:不追杀
          this.abortKill(child);
          finish(fail('EXEC_ABORTED', 'aborted by user'));
        };
        const backgroundize = (by: 'timeout' | 'insert'): void => {
          finish(ok({ exitCode: 0, stdout, stderr, timedOut: true, child, backgroundedBy: by }));
        };
        child.stdout?.on('data', (c: Buffer) => { if (stdout.length < 32 * 1024 * 1024) stdout += outDecoder(c); });
        child.stderr?.on('data', (c: Buffer) => { if (stderr.length < 1024 * 1024) stderr += errDecoder(c); });
        child.on('error', (e: Error) => {
          finish(fail('EXEC_FAILED', e.message));
        });
        child.on('close', (code) => {
          finish(code === 0 ? ok({ exitCode: 0, stdout, stderr, timedOut: false }) : fail('EXEC_FAILED', stderr || `command failed with exit code ${code}`));
        });
        if (runSignal !== undefined) {
          if (runSignal.aborted) { onRunAbort(); return; }
          runSignal.addEventListener('abort', onRunAbort, { once: true });
        }
        if (promote !== undefined) {
          const trigger = (): void => {
            if (!settled && promote.pending()) backgroundize('insert');
          };
          unsubPromote = promote.subscribe(trigger);
          trigger();
        }
        if (!settled) {
          timer = setTimeout(() => {
            if (settled) return;
            if (opts?.timeoutToBackground) {
              backgroundize('timeout');
            } else {
              this.abortKill(child);
              finish(fail('EXEC_TIMEOUT', `command timed out: ${cmd}`));
            }
          }, timeoutMs);
        }
      });
    }
    return new Promise((resolve) => {
      let abortedBySignal = false;
      const child = execFile(file, args, { cwd: opts?.cwd, ...(opts?.env !== undefined ? { env: opts.env } : {}), timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true, encoding: 'buffer' }, (err, stdoutBuf, stderrBuf) => {
        if (abortedBySignal) return; // 中止回执已在信号点即落(下方 markAborted),close 回程无分类作用
        const stdout = decodeShellOutput(stdoutBuf, shell.file);
        const stderr = decodeShellOutput(stderrBuf, shell.file);
        if (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code === 'ETIMEDOUT' || (err as { killed?: boolean }).killed) {
            resolve(fail('EXEC_TIMEOUT', `command timed out: ${cmd}`));
          } else {
            resolve(fail('EXEC_FAILED', stderr || err.message || 'command failed'));
          }
          return;
        }
        resolve(ok({ exitCode: 0, stdout, stderr, timedOut: false }));
      });
      // G14.2xx 立即停止:被 run 信号收割的在途命令即时刻落 EXEC_ABORTED(非 ok/超时)——
      // 回执与树杀完成解耦(abortKill 异步投递),不等子进程退出
      this.armAbortKill(child, () => {
        abortedBySignal = true;
        resolve(fail('EXEC_ABORTED', 'aborted by user'));
      });
    });
  }

  /** 读文件（异步化裁定见类头注；fs 实现逐字不动包 async） */
  async readFile(absPath: string): Promise<string> {
    return fs.readFileSync(absPath, 'utf8');
  }

  /** 二进制整量读（Task 8 可选面,types.ts 头注裁定同记）：无编码 fs 读,与 builtin 图片分支原
   *  直读形态逐字节等价（Buffer 原样返回,不经 utf8 解码） */
  async readFileBuffer(absPath: string): Promise<Buffer> {
    return fs.readFileSync(absPath);
  }

  /** 后台执行（后台任务线）：spawn 后台任务，task_stop 收割；stdout/stderr 增量回调供 TaskRegistry 流式落盘。
   *  提交即返回 pid，不等待进程退出；进程退出经 onExit 回调落终态（exitCode 语义同 exec：0=成功，非 0/信号=失败）。
   *  input 在场即一次性 stdin 投递（write→end 收口，子进程读到 EOF）：stdio[0] 由 'ignore' 换 'pipe'
   *  只在有投递需求时发生——'ignore' 形态下 child.stdin 为 null 本就无从投递，缺省路径不吃管道句柄、
   *  行为零变化（外部 agent cli 的 prompt 投递承载面）。
   *  env 在场即合并注入子进程环境（外置 agent 条目 env 透传——多账号/多端点隔离，合并式不吞宿主环境）。
   *  平台形态（spawn/detached/进程组收割）只允许落本文件（CLAUDE.md §14）：win32 恒非 detached——
   *  实机探针实证 Git Bash 直启 ~1s、msys 子进程树在 detached 形态下持续持有 cwd 句柄数秒以上，
   *  致任务目录删除类清理（测试夹具、worktree 清扫）EPERM；非 detached 形态进程树与 Node 同组收敛、
   *  退出即释放句柄，win32 收割语义由 killBackground 的 taskkill /T /F 按进程树承载，不依赖 detached。
   */
  async execBackground(cmd: string, opts?: { cwd?: string; wrap?: { file: string; args: string[] }; /** 整环境替换（spec 隔离路线 1：后台任务剥离通道，链侧注入）——在场即整体替换，与条目合并 env 互斥单出 */ envAll?: Record<string, string>; onData?: (chunk: string) => void; onExit?: (exitCode: number) => void; input?: string; env?: Record<string, string> }): Promise<Result<{ pid: number }>> {
    const shell = resolveShell();
    const file = opts?.wrap !== undefined ? opts.wrap.file : shell.file;
    const shellCmd = shellCommandFor(shell.file, cmd);
    const args = opts?.wrap !== undefined
      ? [...opts.wrap.args, '--', shell.file, ...shell.args, shellCmd]
      : [...shell.args, shellCmd];
    const child = spawn(file, args, {
      cwd: opts?.cwd,
      // envAll 整替换（后台任务剥离通道）＞ env 条目合并注入（外置 agent 面契约，不吞宿主环境）＞ 继承宿主
      env: opts?.envAll !== undefined ? opts.envAll : opts?.env !== undefined ? { ...process.env, ...opts.env } : process.env,
      stdio: opts?.input !== undefined ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    if (opts?.input !== undefined) {
      // belt（fail-bounded）：stdin 'error'（子进程快速退出后 flush 撞关闭读端=EPIPE）无监听即宿主崩——
      // acp 传输同款护栏；投递失败不回滚任务（task_stop/超时收割兜底）
      child.stdin!.on('error', () => {});
      // 投递即收口：write 后立刻 end，EOF 触发子进程侧 'end'，不留悬挂写端（一次性投递语义）
      child.stdin!.write(opts.input);
      child.stdin!.end();
    }
    const outDecoder = createShellOutputDecoder(shell.file);
    const errDecoder = createShellOutputDecoder(shell.file);
    child.stdout?.on('data', (d: Buffer) => opts?.onData?.(outDecoder(d)));
    child.stderr?.on('data', (d: Buffer) => opts?.onData?.(errDecoder(d)));
    child.on('error', (err: Error) => {
      opts?.onData?.(err.message);
      opts?.onExit?.(1);
    });
    child.on('close', (code: number | null) => opts?.onExit?.(code ?? 1));
    return ok({ pid: child.pid ?? 0 });
  }

  /** 交互执行（外部 agent acp 传输的执行底座）：stdio 三管道常开，返回 pid 与常开 stdin——
   *  ACP 等协议对子进程多次往返写 stdin（JSON-RPC 双向流），execBackground 的一次性投递（input）
   *  与 'ignore' 缺省 stdin 均承载不了。onData/onExit 接线与 execBackground 同构（stdout+stderr
   *  合流入 onData，close/error 落 onExit）；收割复用既有 killBackground（按树，stdin 常开不自退）。
   *  env 合并注入与 execBackground 同式（条目 env 透传——多账号/多端点隔离；合并式不吞宿主环境）。
   */
  async execInteractive(cmd: string, opts?: { cwd?: string; onData?: (chunk: string) => void; onExit?: (exitCode: number) => void; env?: Record<string, string> }): Promise<Result<{ pid: number; stdin: NodeJS.WritableStream }>> {
    const shell = resolveShell();
    const shellCmd = shellCommandFor(shell.file, cmd);
    const child = spawn(shell.file, [...shell.args, shellCmd], {
      cwd: opts?.cwd,
      env: opts?.env !== undefined ? { ...process.env, ...opts.env } : process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const outDecoder = createShellOutputDecoder(shell.file);
    const errDecoder = createShellOutputDecoder(shell.file);
    child.stdout?.on('data', (d: Buffer) => opts?.onData?.(outDecoder(d)));
    child.stderr?.on('data', (d: Buffer) => opts?.onData?.(errDecoder(d)));
    child.on('error', (err: Error) => {
      opts?.onData?.(err.message);
      opts?.onExit?.(1);
    });
    child.on('close', (code: number | null) => opts?.onExit?.(code ?? 1));
    return ok({ pid: child.pid ?? 0, stdin: child.stdin! });
  }



  /** 按进程组/进程树终止后台任务（task_stop 单点后端）：POSIX 杀 -pid 组，Windows 杀 /T 树。
   *  返回时进程树已收割完毕——调用方（task_stop、测试夹具清理）得以在此之后安全释放 cwd 目录句柄。 */
  killBackground(pid: number): void {
    if (pid <= 0) return;
    if (process.platform === 'win32') {
      // 收割闭环（EPERM 实锤修订）：taskkill 投递在高负载下可失败（OpenProcess/终止投递
      // 短暂被拒）、树进程退出与 cwd 句柄释放异步——闭环 = taskkill 投递 → 轮询根 pid 消失 → 残留重投（≤3 轮）。
      // 轮询/重投只盯根 pid：taskkill 输出里的其他 PID（conhost/msys 宿主）不持 cwd、退出时序不受控，
      // 纳入集合会在重投轮反复 taskkill 无辜进程（PID 复用即误杀面），且宿主被 /F 后滞后数秒才退——
      // 第五轮「全树轮询」实测把 ttob 用例拖进 15s+ 并诱发宿主控制台连带终止（测试进程无栈 exit=1 实锤）。
      // root 消失后孙进程自然落定，cwd 释放滞尾由调用方 rm 重试兜底
      for (let round = 0; round < 3; round++) {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, encoding: 'utf8' });
        let alive = false;
        for (let i = 0; i < 50; i++) {
          try { process.kill(pid, 0); alive = true; } catch { alive = false; break; }
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        }
        if (!alive) return;
      }
    } else {
      try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* 已退出，终态行由 close 回调落 */ } }
    }
  }

  /** 写入含父目录自动创建（维持现行 write 语义；异步化裁定见类头注，调用方必须 await） */
  async writeFile(absPath: string, content: string): Promise<void> {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
  }

  /** 递归枚举（异步化裁定见类头注；遍历实现逐字不动包 async） */
  async listFiles(root: string, pattern: string): Promise<string[]> {
    const re = new RegExp(globToRegex(pattern));
    const out: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else {
          // glob 语义统一 / 分隔：Windows 反斜杠产物先归一化再匹配（POSIX 上为 no-op），匹配与输出口径一致
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (re.test(rel)) out.push(rel);
        }
      }
    };
    walk(root);
    return out;
  }
}

/** 文件路径 glob 转正则：双星号斜杠匹配零个或多个目录段，单星号与问号不跨越斜杠
 *  （路径分段语义，与 textmatch 简单 glob（`*` 跨任意字符）分立，刻意不分流——listFiles 匹配行为逐字节保持） */
export function globToRegex(pattern: string): string {
  let out = '^';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*') {
      let j = i;
      while (pattern[j] === '*') j++;
      if (pattern[j] === '/') {
        out += '(?:[^/]*/)*';
        i = j + 1;
      } else {
        out += '[^/]*';
        i = j;
      }
    } else if (c === '?') {
      out += '[^/]';
      i++;
    } else {
      out += escapeRegExp(c);
      i++;
    }
  }
  return out + '$';
}

/** 决议结果的来源标签（自检观测面用；同时是决议序的可断言契约） */
type ShellSource = 'override' | 'posix' | 'git-bash' | 'powershell' | 'comspec';

/** shell 决议产物：`args` 为脚本标志前缀，`source` 标明由哪一级决议命中 */
interface ResolvedShell {
  file: string;
  args: string[];
  source: ShellSource;
}

/**
 * 平台 shell 解析：sh 风格命令统一经 POSIX shell 执行。
 * 决议序：SUNSHINEX_SHELL 覆盖（须为 POSIX 兼容 shell）→ Windows 探测 Git Bash（bash 兼容 sh）→
 * Windows 无 Git Bash 时探测 PowerShell（pwsh 优先于 powershell.exe）→ 皆无则 ComSpec 末位兜底
 * （`/c`，仅保证不崩，sh 语义命令不保证可用）→ POSIX `/bin/sh`。
 *
 * PowerShell 一级对齐 Claude Code 官方口径（native Windows 无 Git for Windows 时以其作为 shell 工具，
 * 而非退回 cmd.exe）：cmd.exe 连 `echo` 重定向与引号语义都与 sh 相去更远，PowerShell 至少能承载
 * 文件/进程类命令，可比 cmd 多保住一部分真实可用面。`-NoProfile` 抑制用户 profile 输出污染 observation。
 * 平台分支只允许出现在本文件（CLAUDE.md §14）；导出供测试与自检观测实际决议结果。
 */
export function resolveShell(): ResolvedShell {
  return resolveShellFor(process.platform, currentSettingsEnv());
}

/** 按 shell 可执行文件形态给出脚本参数前缀（override 与自动决议同口径） */
function shellArgsFor(file: string): string[] {
  const dialect = shellDialectOf(file);
  if (dialect === 'powershell') return ['-NoProfile', '-Command'];
  if (dialect === 'cmd') return ['/c'];
  return ['-c'];
}

/**
 * 决议序的纯函数形态（平台、环境、存在性判定皆可注入）：平台分支的判别力由此可跨平台断言——
 * 在 POSIX 上也能回归 Windows 决议序（bash → pwsh → powershell → ComSpec），无需 Windows 宿主。
 */
export function resolveShellFor(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (p: string) => boolean = fs.existsSync): ResolvedShell {
  const override = env.SUNSHINEX_SHELL;
  if (override && override.trim().length > 0) return { file: override, args: shellArgsFor(override), source: 'override' };
  if (platform === 'win32') {
    const bash = findWindowsBash(env, exists);
    if (bash !== undefined) return { file: bash, args: ['-c'], source: 'git-bash' };
    const ps = findWindowsPowerShell(env, exists);
    if (ps !== undefined) return { file: ps, args: ['-NoProfile', '-Command'], source: 'powershell' };
    return { file: env.ComSpec ?? 'cmd.exe', args: ['/c'], source: 'comspec' };
  }
  return { file: '/bin/sh', args: ['-c'], source: 'posix' };
}

/** PowerShell 运行期输出前导：把管道输出编码钉成 UTF-8 并关闭 PS7 缺省的 ANSI 着色（OutputRendering=Host）。
 *  Windows 上 pwsh/powershell 进程 [Console]::OutputEncoding 缺省跟随控制台代码页（中文 Windows=GBK），
 *  被父进程按 UTF-8 解码即乱码；PS7 缺省还会向 stderr 写 VT 色码。前导只改会话输出设置，不改命令语义。 */
const POWERSHELL_UTF8_PROLOGUE =
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; if (Get-Variable PSStyle -ErrorAction SilentlyContinue) { $PSStyle.OutputRendering = 'PlainText' }\n";

/** 按 shell 方言准备传给脚本解释器的命令串：PowerShell 前置 UTF-8/PlainText 前导，其余原样 */
export function shellCommandFor(file: string, cmd: string): string {
  return shellDialectOf(file) === 'powershell' ? `${POWERSHELL_UTF8_PROLOGUE}${cmd}` : cmd;
}

/** 终端控制序列剥离（PS7 解析错误在脚本前导执行前产生，仍可能带 ANSI 着色） */
const TERMINAL_ESCAPE_RE = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;

function stripTerminalEscapes(text: string): string {
  return text.replace(TERMINAL_ESCAPE_RE, '');
}

function isAsciiBuffer(buf: Buffer): boolean {
  for (let i = 0; i < buf.length; i += 1) if (buf[i]! > 0x7f) return false;
  return true;
}

/** 输出解码（单次全量，execFile）：PowerShell/cmd 先按严格 UTF-8 解；失败即控制台代码页字节
 *  （中文 Windows 为 GBK——PowerShell 解析错误在前导执行前生成，走此回落）→ GB18030；并剥 ANSI 色码 */
export function decodeShellOutput(buf: Buffer, file: string): string {
  if (shellDialectOf(file) === 'posix') return buf.toString('utf8');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder('gb18030').decode(buf);
  }
  return stripTerminalEscapes(text);
}

/** 流式输出解码（execBackground / execInteractive）：POSIX 走 UTF-8 StringDecoder；
 *  PowerShell/cmd 在首个非 ASCII 分片定编码（此前 ASCII 在两种编码下同形），后续沿用同一解码器。 */
export function createShellOutputDecoder(file: string): (chunk: Buffer) => string {
  if (shellDialectOf(file) === 'posix') {
    const decoder = new StringDecoder('utf8');
    return (chunk) => decoder.write(chunk);
  }
  let mode: 'utf8' | 'gb18030' | undefined;
  let decoder: TextDecoder | undefined;
  return (chunk) => {
    if (mode === undefined && isAsciiBuffer(chunk)) return stripTerminalEscapes(chunk.toString('ascii'));
    if (mode === undefined) {
      try {
        const utf8 = new TextDecoder('utf-8', { fatal: true });
        const text = utf8.decode(chunk, { stream: true });
        mode = 'utf8';
        decoder = utf8;
        return stripTerminalEscapes(text);
      } catch {
        const gb = new TextDecoder('gb18030');
        mode = 'gb18030';
        decoder = gb;
        return stripTerminalEscapes(gb.decode(chunk, { stream: true }));
      }
    }
    return stripTerminalEscapes(decoder!.decode(chunk, { stream: true }));
  };
}

/**
 * Windows Git Bash 候选路径（纯逻辑，环境与存在性判定可注入，便于跨平台回归断言）。
 * 候选根两来源：①安装环境变量（覆盖非 C 盘与自定义安装目录）；②PATH 上挂着 `git.exe` 的目录反推
 * （Git for Windows 把 `<root>\cmd`、`<root>\mingw64\bin` 或 `<root>\bin` 置于 PATH）。
 * bash.exe 位于 `<root>\bin\` 或 `<root>\usr\bin\`（两种安装布局皆列）。
 */
/**
 * WSL 启动器目录判定：`bash.exe` 这个名字**不是 MSYS 家族专有**——Windows 自带一个同名的 WSL 启动器，
 * 它同样匹配「PATH 上直接暴露 bash.exe」的形态，却不是 Git Bash。误选的代价是三处同时错：
 *   ① PATH 不继承：宿主 Windows 侧装的 node/npm 在发行版里一律 not found（`node --version` 直接失败）；
 *   ② 路径变 `/mnt/<盘>/...`，工作目录与 Windows 视角不一致（调用方按 Windows 路径判断会落空）；
 *   ③ 首次调用要等发行版 VM 冷启动（实测 24–32 秒），且发行版持有 Windows 目录句柄致测试清理 EBUSY。
 * 采用**负向排除**而非「探测 MSYS 标记」：正向标记随发行版布局漂移（Git / msys2 / cygwin 各不相同），
 * 误拒合法 Git Bash 的代价高于这一处窄排除；新落点即在 KNOWN 列表登记一行。
 */
const WSL_BASH_LAUNCHER_DIRS = ['system32', 'syswow64', 'sysnative'] as const;

export function isWslBashLauncherDir(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const norm = path.normalize(dir.replace(/[/\\]+$/, '')).toLowerCase();
  if (norm.length === 0) return false;
  // 主判据锚定 SystemRoot：系统目录的位置由环境事实给出，不靠名字猜——否则用户自建的 <任意路径>\system32 会被误拒
  const systemRoot = env.SystemRoot ?? env.windir;
  if (systemRoot !== undefined && systemRoot.length > 0) {
    const root = path.normalize(systemRoot.replace(/[/\\]+$/, '')).toLowerCase();
    for (const leaf of WSL_BASH_LAUNCHER_DIRS) if (norm === path.join(root, leaf).toLowerCase()) return true;
  } else if ((WSL_BASH_LAUNCHER_DIRS as readonly string[]).includes(path.basename(norm))) {
    // SystemRoot 不可得时的保守兜底：仅凭末段目录名判定（覆盖缺环境变量的残缺宿主）
    return true;
  }
  // 应用执行别名目录（Store 版 WSL 的 bash.exe 落此）：整段落点匹配，避免误伤用户自建的同名子目录
  const locals = [env.LOCALAPPDATA, env.USERPROFILE === undefined ? undefined : path.join(env.USERPROFILE, 'AppData', 'Local')].filter(
    (p): p is string => p !== undefined && p.length > 0,
  );
  return locals.some((base) => norm === path.join(base.replace(/[/\\]+$/, ''), 'Microsoft', 'WindowsApps').toLowerCase());
}

export function windowsBashCandidates(env: NodeJS.ProcessEnv, exists: (p: string) => boolean = fs.existsSync): string[] {
  const installRoots = [
    env.ProgramFiles,
    env.ProgramW6432,
    env['ProgramFiles(x86)'],
    env.LOCALAPPDATA === undefined ? undefined : path.join(env.LOCALAPPDATA, 'Programs'),
  ];
  const roots: string[] = [];
  for (const r of installRoots) if (r) roots.push(path.join(r, 'Git'));
  // PATH 上直接暴露 bash.exe 的宿主（msys2 / cygwin 形态）：其所在目录即 shell 位置
  const direct: string[] = [];
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (dir.length === 0) continue;
    // WSL 启动器与 WindowsApps 别名目录排除在外：同名但不同壳，误选即 PATH 不继承 + /mnt 路径 + VM 冷启动
    if (!isWslBashLauncherDir(dir, env) && exists(path.join(dir, 'bash.exe'))) direct.push(path.join(dir, 'bash.exe'));
    if (!exists(path.join(dir, 'git.exe'))) continue;
    // git.exe 所在目录本身（<root>\cmd）及其两级祖先（<root>\mingw64\bin、<root>）都可能就是 Git 安装根
    roots.push(dir, path.dirname(dir), path.dirname(path.dirname(dir)));
  }
  const fromRoots = roots.flatMap((r) => [path.join(r, 'bin', 'bash.exe'), path.join(r, 'usr', 'bin', 'bash.exe')]);
  return [...direct, ...fromRoots];
}

/**
 * Windows Git Bash 发现：只认 bash.exe（POSIX 兼容）。硬编码单一安装路径会让非缺省安装静默回落
 * cmd.exe——命令引号语义与 sh 命令集随之改变（`node -e "…"` 被当字符串字面量求值、`ls`/`cat` 不可用），
 * 属本文件要消除的隐式平台差异；探测不到即诚实回落下一级（PowerShell，再下 ComSpec，见 §14 决议序）。
 */
/** 可执行候选存在性：普通文件 existsSync；WindowsApps 应用执行别名是 0 字节 APPEXECLINK 重解析点，
 *  stat 抛 EACCES/exists 假阴，lstat 仍可识别为链接——候选探测须认链接（CreateProcess 可直接拉起别名） */
export function shellCandidateExists(p: string): boolean {
  try {
    if (fs.existsSync(p)) return true;
  } catch {
    // 访问被拒时继续 lstat 探测
  }
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

export function findWindowsBash(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = shellCandidateExists): string | undefined {
  return windowsBashCandidates(env, exists).find((c) => exists(c));
}

/**
 * Windows PowerShell 候选路径（纯逻辑，环境与存在性判定可注入，便于跨平台回归断言）。
 * 两形态一序：**pwsh.exe 整体先于 powershell.exe**——PowerShell 7+ 支持 `&&` 链式与跨平台安装布局，
 * 承载命令的能力面明显强于 5.1。来源：①PATH 逐目录（winget/store 与手动安装常态挂 PATH）；
 * ②pwsh 缺省安装根 `<ProgramFiles>\PowerShell\7` 与 `%LOCALAPPDATA%\Microsoft\WindowsApps`（未挂 PATH 亦可见）；
 * ③Windows PowerShell 同 PATH 逐目录与其 in-box 固定位置 `%SystemRoot%\System32\WindowsPowerShell\v1.0`。
 */
export function windowsPowerShellCandidates(env: NodeJS.ProcessEnv): string[] {
  const dirs = (env.PATH ?? '').split(path.delimiter).filter((d) => d.length > 0);
  const pwsh: string[] = dirs.map((d) => path.join(d, 'pwsh.exe'));
  for (const root of [env.ProgramFiles, env.ProgramW6432]) if (root) pwsh.push(path.join(root, 'PowerShell', '7', 'pwsh.exe'));
  if (env.LOCALAPPDATA) pwsh.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'pwsh.exe'));
  const legacy: string[] = dirs.map((d) => path.join(d, 'powershell.exe'));
  const sysRoot = env.SystemRoot ?? (env.SystemDrive ? path.join(env.SystemDrive, 'Windows') : undefined);
  if (sysRoot) legacy.push(path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
  // 候选序即优先序：pwsh 各来源在前、powershell 各来源在后
  return [...pwsh, ...legacy];
}

/** Windows PowerShell 发现：与 Git Bash 同形（候选序 + 存在性复核），命中即返回可执行文件路径 */
export function findWindowsPowerShell(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = shellCandidateExists): string | undefined {
  return windowsPowerShellCandidates(env).find((c) => exists(c));
}

/** 设置页 Shell 候选项：探测本机可用 shell 可执行文件（Windows: pwsh/powershell/git-bash/cmd；
 *  POSIX: $SHELL 与常见 sh/bash/zsh）。应用执行别名经 shellCandidateExists 识别，供 GUI 候选菜单直接选取
 *  （Windows 系统文件对话框无法打开/选中 WindowsApps 下的 0 字节别名）。 */
export function shellCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = shellCandidateExists,
): string[] {
  const raw: string[] = [];
  if (platform === 'win32') {
    raw.push(...windowsPowerShellCandidates(env), ...windowsBashCandidates(env, exists), env.ComSpec ?? 'cmd.exe');
  } else {
    raw.push(
      ...(env.SHELL !== undefined ? [env.SHELL] : []),
      '/bin/sh',
      '/bin/bash',
      '/bin/zsh',
      '/usr/bin/bash',
      '/usr/bin/zsh',
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of raw) {
    if (typeof p !== 'string' || p.trim() === '') continue;
    const key = platform === 'win32' ? p.toLowerCase() : p;
    if (seen.has(key)) continue;
    if (!exists(p)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/**
 * Windows 容器引导探测（spec 2026-12-21-exec-isolation-analysis 路线 4，纯逻辑可注入——平台分支
 * 收敛本文件 §13）：wsl2 = wsl.exe 在位（SystemRoot 锚定，镜像 isWslBashLauncherDir 的
 * 「主判据锚定 SystemRoot 不靠名字猜」口径）、docker = docker.exe 在 PATH。只报可用性供
 * selfcheck 引导上屏——执行面不切换（诚实降级：host 口径与 ask 兜底不变，容器后端同接口预留）。
 * 非 win32 恒 null。
 */
export function detectWindowsContainerHint(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = fs.existsSync): 'wsl2' | 'docker' | null {
  if (platform !== 'win32') return null;
  const systemRoot = env.SystemRoot ?? env.windir;
  if (systemRoot !== undefined && systemRoot.length > 0 && exists(path.join(systemRoot, 'System32', 'wsl.exe'))) return 'wsl2';
  const pathEnv = env.PATH ?? env.Path ?? '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir.length === 0) continue;
    if (exists(path.join(dir, 'docker.exe'))) return 'docker';
  }
  return null;
}

/**
 * ssh 代理 helper 探测（隔离路线 3，纯函数注入——平台/环境/存在性皆可注入便于跨平台断言）：
 * 命中返回 ProxyCommand **值**（ssh 的 ProxyCommand 由其自身 shell 解析，裸名走对应 PATH），未命中
 * null（调用方不注入，回退引导登记）。探测序（复核⑦用户面单一开关的承载前半）：
 * win32 = Git for Windows `connect.exe`（PATH 目录直命中 → git.exe 所在目录两级祖先反推
 * `<root>\mingw64\bin`，windowsBashCandidates PATH-walk 同构）→ 其余平台 = `nc`（PATH 目录 +
 * `/usr/bin`、`/bin`、`/usr/local/bin` 固定位置）。注入闸（GIT_SSH_COMMAND 未设才注入）归链面单点。
 */
export function sshProxyHelper(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (p: string) => boolean, proxyPort: number): { command: string } | null {
  const connectCommand = `connect -H 127.0.0.1:${proxyPort} %h %p`;
  const ncCommand = `nc -X connect -x 127.0.0.1:${proxyPort} %h %p`;
  const dirs = (env.PATH ?? '').split(path.delimiter).filter((d) => d.length > 0);
  if (platform === 'win32') {
    for (const dir of dirs) {
      if (exists(path.join(dir, 'connect.exe'))) return { command: connectCommand };
    }
    for (const dir of dirs) {
      if (!exists(path.join(dir, 'git.exe'))) continue;
      for (const root of [dir, path.dirname(dir), path.dirname(path.dirname(dir))]) {
        if (exists(path.join(root, 'mingw64', 'bin', 'connect.exe'))) return { command: connectCommand };
      }
    }
    return null;
  }
  for (const dir of dirs) {
    if (exists(path.join(dir, 'nc'))) return { command: ncCommand };
  }
  for (const fixed of ['/usr/bin/nc', '/bin/nc', '/usr/local/bin/nc']) {
    if (exists(fixed)) return { command: ncCommand };
  }
  return null;
}

/** 隔离后端闭集（执行面实际生效的围栏种类；container=当前进程身处容器环境的探测态，非可切换后端） */
export type IsolationBackend = 'landlock' | 'seatbelt' | 'container' | 'host';
/** 设置面隔离选项（auto=按平台探测最优可用后端；显式后端仅在对应环境真实可用时生效，否则诚实回落 host） */
export type IsolationSetting = 'auto' | IsolationBackend;

/** GET /settings isolation 能力面：按实际操作系统 + 真实探针给出可用后端、当前配置值与生效后端 */
export interface IsolationCapabilities {
  platform: NodeJS.Platform;
  configured: IsolationSetting;
  effective: IsolationBackend;
  available: IsolationSetting[];
}

/** 隔离设置值归一：闭集外值（含脏值/旧配置）一律按 auto（平台探测）处理 */
export function parseIsolationSetting(raw: string | undefined): IsolationSetting {
  return raw === 'landlock' || raw === 'seatbelt' || raw === 'container' || raw === 'host' ? raw : 'auto';
}

/** 当前操作系统实际可提供的隔离选项：Windows/容器无原生后端仅 自动/宿主机；Linux 探测到 Landlock 才列出，
 *  macOS 探测到 Seatbelt 才列出——容器（/.dockerenv）只是环境探测态，不作为可选执行后端暴露 */
export function isolationOptionsFor(platform: NodeJS.Platform, landlockUsable: boolean, seatbeltUsableHere: boolean): IsolationSetting[] {
  if (platform === 'linux' && landlockUsable) return ['auto', 'landlock', 'host'];
  if (platform === 'darwin' && seatbeltUsableHere) return ['auto', 'seatbelt', 'host'];
  return ['auto', 'host'];
}

/** 隔离口径纯函数（探测结果可注入，便于跨平台断言）：显式后端仅在对应围栏探测可用时生效，否则诚实回落 host
 *  （观测面与本机实况一致，不把未生效的声明谎报成围栏）；auto 探测序 landlock → seatbelt → container → host。 */
export function resolveIsolationFrom(
  configured: string | undefined,
  probe: { landlock: boolean; seatbelt: boolean; container: boolean },
): IsolationBackend {
  const setting = parseIsolationSetting(configured);
  if (setting === 'host') return 'host';
  if (setting === 'landlock') return probe.landlock ? 'landlock' : 'host';
  if (setting === 'seatbelt') return probe.seatbelt ? 'seatbelt' : 'host';
  if (setting === 'container') return probe.container ? 'container' : 'host';
  if (probe.landlock) return 'landlock';
  if (probe.seatbelt) return 'seatbelt';
  if (probe.container) return 'container';
  return 'host';
}

/** 容器环境标记（当前进程所处环境事实，非可选执行后端）；win32 下不参与探测 */
function containerMarkerPresent(platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return false;
  try {
    return fs.existsSync('/.dockerenv');
  } catch {
    return false;
  }
}

/**
 * 隔离口径解析（spec 5.5 分级的探测承载；§13 平台判别收敛本文件，resolveShellFor/detectWindowsContainerHint
 * 先例）：SUNSHINEX_ISOLATION 显式声明优先但须探测可用；auto = landlock 探测 → seatbelt 探测 →
 * /.dockerenv 容器标记 → host。四态即围栏分级——前两级按平台各自探测（探测细节归各自围栏模块单点），
 * 平台间判别序落本单点；依赖单向 sandbox→landlock+seatbelt，零环。
 */
export async function resolveIsolation(): Promise<IsolationBackend> {
  const configured = currentSettingsEnv().SUNSHINEX_ISOLATION;
  return resolveIsolationFrom(configured, {
    landlock: await usable(),
    seatbelt: await seatbeltUsable(),
    container: containerMarkerPresent(),
  });
}

/** 设置面能力查询（GET /settings）：按实际操作系统判定可用选项并给出当前声明/生效后端
 *  （沙箱总闸关闭时生效按 host——与 execWrap 实际行为一致，不把被总闸拦下的后端报成生效） */
export async function isolationCapabilities(
  env: NodeJS.ProcessEnv = currentSettingsEnv(),
  platform: NodeJS.Platform = process.platform,
): Promise<IsolationCapabilities> {
  const landlockUsable = platform === 'linux' ? await usable() : false;
  const seatbeltUsableHere = platform === 'darwin' ? await seatbeltUsable() : false;
  const configured = parseIsolationSetting(env.SUNSHINEX_ISOLATION);
  const resolved = resolveIsolationFrom(configured, { landlock: landlockUsable, seatbelt: seatbeltUsableHere, container: containerMarkerPresent(platform) });
  const sandboxOff = env.SUNSHINEX_SANDBOX === 'off' || env.SUNSHINEX_SANDBOX === 'false';
  return {
    platform,
    configured,
    effective: sandboxOff ? 'host' : resolved,
    available: isolationOptionsFor(platform, landlockUsable, seatbeltUsableHere),
  };
}
