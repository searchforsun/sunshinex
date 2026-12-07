/**
 * SSH 执行后端(spec 2026-11-24 远程工作区 SSH §7;任务 5):ToolBackend 的 ssh 预留位兑现——
 * harness 工具链(exec/readFile/writeFile/listFiles)在远程工作区经 RemoteChannel
 * (serve/remote/connection-pool.ts,Task 3)落远端执行,不直接触碰 ssh2。
 * 语义对齐锚:ProcessSandbox(sandbox.ts)——EXEC_ABORTED/EXEC_TIMEOUT/EXEC_FAILED 三码、120s
 * 前台窗、超时不杀转后台、runSignal 面(setRunSignal/currentRunSignal)、listFiles 输出形状
 * (相对路径串数组,node_modules/.git/dist 跳过,glob 分段语义)逐字段对齐;两后端同输入
 * 对齐测试(ssh-sandbox.test.ts)把守漂移。
 * 裁定(2026-12-04,任务 5 简报补充):
 * - **execBackground/killBackground 不实现**(ToolBackend 可选成员留空):types.ts 形状为
 *   {pid:number}/killBackground(pid:number),远程进程句柄是通道 execId(字符串 `x-N`),数值化
 *   pid 不可取——远程后台任务线统一走 exec + timeoutToBackground + waitBackground(execId) 收口
 *   (ProcessSandbox 超时转后台同语义;types.ts:517「平台形态只允许落 ProcessSandbox」同品味)。
 * - **ExecResult 增可选 execId**(types.ts,头注记裁定):转后台时无本机 child,以 execId 承载
 *   存活远程进程(child↔execId 互斥单出),供后台任务线(Task 6+ 接线)收口与收割。
 * - **文件三面原生异步**(2026-12-05 控制器裁定,撤销初版「同步面抛错」形态):ToolBackend 接口
 *   异步化(readFile/writeFile/listFiles → Promise,types.ts 头注同记),SFTP 天然异步由接口签名
 *   正面承载——本类三面 sftpRead/sftpWrite/sftpReaddir 直通,不设同步替身。
 * - **wrap(Landlock 前缀)不支持**:fail NOT_SUPPORTED 显式拒——本地围栏产物(launcher 路径/参数)
 *   在远程机无意义,静默忽略即安全降级,违 spec §7 显式降级禁令。
 * - **readFileBuffer 二进制面 + 缺档 ENOENT 归一**(Task 8,spec §7 通道化/五处显式降级):
 *   图片直读经 readFileBuffer(sftpRead 原生 Buffer,readFile utf8 装不下二进制);readFile/
 *   readFileBuffer 缺档归一 code:'ENOENT'——builtin edit 引导文案特判依赖 err.code(T5 审查携带),
 *   消息原文保留,其余错误不归一(见 normalizeMissing 注)。
 * - **超时计时后端自管**,不经 channel.execStart({timeoutMs}):通道级超时会远端杀进程,与
 *   「到点不杀转后台」(ProcessSandbox D5 裁定)冲突;非转后台路径到点由本类 execKill(SIGKILL)
 *   收割,对齐 ProcessSandbox 超时杀语义。
 * - 转后台后前台聚合器仍挂通道 liveWaiter 至 settle(通道面无摘除 API):聚合串有 32MB/1MB 封顶,
 *   后续输出继续送达至进程退出,由后台账本的 waitBackground 并行收口,无害。
 */
import type { RemoteChannel } from '../../serve/remote/connection-pool';
import { ExecOpts, ExecResult, ToolBackend } from '../../types';
import { Result, ok, fail } from '../../result';
import { escapeRegExp } from '../../textmatch';
import { remoteRootPathStrict } from '../../config/root-scheme';

/** 前台聚合封顶(ProcessSandbox 转后台路径同值):stdout 32MB、stderr 1MB,超出截断不再累积 */
const STDOUT_CAP = 32 * 1024 * 1024;
const STDERR_CAP = 1024 * 1024;
/** 前台窗口缺省(ProcessSandbox 同值):2026-11-13 用户裁定「exec 超过 120s 就转后台」 */
const DEFAULT_TIMEOUT_MS = 120_000;

export class SshBackend implements ToolBackend {
  readonly name = 'ssh';

  /** 当前 run 的中止信号(ProcessSandbox 同面):submit 装入、轮收束/重置清空——已中止的 run
   *  不再拉起命令;会话单 run 锁 ⇒ 实例级单信号安全。转后台不经此(后台任务独立于 run 存活) */
  private runSignal?: AbortSignal;

  /** 通道源(2026-12-07 用户裁定「远程断连不拦会话」):具名通道=既连面(测试/池 ready 分支直供,
   *  语义零变);取数函数=惰性面——每次远程操作先经池取通道(channelIfReady 命中即用,未连
   *  ensure 按需重连),断连不再装配期拦,失败错误(归一化中文)在操作面透出 */
  constructor(private readonly channelSource: RemoteChannel | (() => Promise<RemoteChannel>), runSignal?: AbortSignal) {
    this.runSignal = runSignal;
  }

  /** 取通道单点:函数源逐调用取(池面 channelIfReady/ensure 自决),具名通道恒同 */
  private open(): Promise<RemoteChannel> {
    return typeof this.channelSource === 'function' ? this.channelSource() : Promise.resolve(this.channelSource);
  }

  setRunSignal(signal: AbortSignal | undefined): void {
    this.runSignal = signal;
  }

  /** 在跑 run 信号外窥(ProcessSandbox 同面):前台阻塞型工具经工厂 getter 接入中断面;无 run 在途 undefined */
  get currentRunSignal(): AbortSignal | undefined {
    return this.runSignal;
  }

  async exec(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>> {
    // 已中止的 run 不再拉起命令(ProcessSandbox 同语义:副作用风险 + 收割白等)
    if (this.runSignal?.aborted === true) return fail('EXEC_ABORTED', 'aborted by user');
    if (opts?.wrap !== undefined) {
      return fail('NOT_SUPPORTED', `远程后端不支持 landlock wrap(本地安全围栏无法在远程机生效):${cmd}`);
    }
    const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    // cwd 边界翻译单点(审查 C-1 裁定):chain.execCwd→builtin exec→本类——cwd 呈 `ssh://` root 形态
    // 即拆出远端 path 段作为真正 cwd(严格形态:非 '/' 开头/tilde 归一化中文错误);非 ssh:// 形态
    // ('.' 缺省兜底——通道侧 cd '.' 即登录 home 语义)原样。全部 cwd 产出点(execCwd/工具链)收口此处,
    // 远端 server spawn 拿到的恒是已翻译路径
    const cwdRaw = opts?.cwd ?? '.';
    const cwd = cwdRaw.startsWith('ssh://') ? remoteRootPathStrict(cwdRaw) : cwdRaw;
    let ch: RemoteChannel;
    try {
      ch = await this.open();
    } catch (e) {
      // 通道取数失败(断连且重连拒绝/档案缺等):EXEC_FAILED 带原始信息(ProcessSandbox spawn error 同面)
      return fail('EXEC_FAILED', e instanceof Error ? e.message : String(e));
    }
    let started: { execId: string };
    try {
      started = await ch.execStart({ cmd, cwd }); // 裁定:不带通道级 timeoutMs(见头注)
    } catch (e) {
      // execStart 通道层失败(断链/通道不可用):EXEC_FAILED 带原始信息(ProcessSandbox spawn error 同面)
      return fail('EXEC_FAILED', e instanceof Error ? e.message : String(e));
    }
    const execId = started.execId;
    let stdout = '';
    let stderr = '';
    let settled = false;
    let abortedBySignal = false;
    let timedOut = false;
    const onStream = (stream: 'stdout' | 'stderr', chunk: string): void => {
      if (stream === 'stdout') {
        if (stdout.length < STDOUT_CAP) stdout += chunk;
      } else if (stderr.length < STDERR_CAP) {
        stderr += chunk;
      }
    };
    return new Promise<Result<ExecResult>>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (r: Result<ExecResult>): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        resolve(r);
      };
      timer = setTimeout(() => {
        if (opts?.timeoutToBackground === true) {
          // 到点不杀(ProcessSandbox D5 同裁定):execId 转后台交调用方——后台账本登记后经
          // waitBackground(execId) 继续收口输出流与退出码;前台结果带 execId(无 child)
          finish(ok({ exitCode: 0, stdout, stderr, timedOut: true, execId }));
        } else {
          timedOut = true;
          // 非转后台路径:到点收割(对齐 ProcessSandbox 超时杀),settle 后落 EXEC_TIMEOUT
          void ch.execKill(execId, 'SIGKILL').catch(() => { /* 通道已断:settle 由断链路径落 */ });
        }
      }, timeoutMs);
      const onAbort = (): void => {
        if (settled) return; // 已转后台:不追杀(ProcessSandbox D5 同裁定,后台任务独立于 run 存活)
        abortedBySignal = true;
        void ch.execKill(execId, 'SIGKILL').catch(() => { /* 同上 */ });
      };
      if (this.runSignal !== undefined) {
        if (this.runSignal.aborted) onAbort();
        else this.runSignal.addEventListener('abort', onAbort, { once: true });
      }
      ch.execWait(execId, onStream).then(
        (r) => {
          if (abortedBySignal) {
            // run 信号收割在途命令:落 EXEC_ABORTED(优先级最高,转录如实显「已中止」)
            finish(fail('EXEC_ABORTED', 'aborted by user'));
          } else if (r.aborted === true) {
            // 带标记的外来中止:唯一现实来源是本类计时器(见上)——按超时落;
            // 其余外杀(serve 路由 exec.kill 等)按中止语义落,不假成功
            finish(timedOut
              ? fail('EXEC_TIMEOUT', `command timed out: ${cmd}`)
              : fail('EXEC_ABORTED', 'aborted by user'));
          } else if (r.exitCode === 0) {
            // 与计时器竞态:进程已先行自然退出,如实落真实结果(不因计时器到点而误报超时)
            finish(ok({ exitCode: 0, stdout, stderr, timedOut: false }));
          } else {
            // 非零退出:EXEC_FAILED,message 取 stderr(ProcessSandbox 前台路径同面)
            finish(fail('EXEC_FAILED', stderr || `command failed with exit code ${r.exitCode}`));
          }
        },
        (e) => {
          // 通道层错误(断链拆 wait 等):EXEC_FAILED 带原始信息
          finish(fail('EXEC_FAILED', e instanceof Error ? e.message : String(e)));
        },
      );
    });
  }

  /** 超时转后台的收口透传(裁定):后台任务线(Task 6+ 接线)持 execId 调本方法继续等退出与流;
   *  形状即 channel.execWait 的 {exitCode, aborted?}——进程收割(execKill/远端自然退出)后 settle。
   *  正常 start→紧接 wait 无感;exec 记录有界驻留(256 条封顶),勿跨数百次 exec 拿老 id 等。 */
  async waitBackground(execId: string, onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void): Promise<{ exitCode: number; aborted?: boolean }> {
    // 惰性面:转后台跨调用取通道——重连后的新通道无旧 execId(RawChannel 未知 id 报错),即
    // 「远程进程随连接收割」既有语义如实透出,不假装续接
    const ch = await this.open();
    return ch.execWait(execId, onStream);
  }

  /** 远程后台收割（ToolBackend.killExec 兑现,Task 6 接线）：channel.execKill 直通——后台账本
   *  task_stop 承接,缺省 SIGKILL(ProcessSandbox.abortKill 同语义);通道已断静默(远端进程随
   *  连接死,spec §5 生命周期挂连接)。 */
  killExec(execId: string, signal?: string): void {
    void this.open()
      .then((ch) => ch.execKill(execId, signal ?? 'SIGKILL'))
      .catch(() => { /* 通道已断:远端随连接收割 */ });
  }

  /** 缺档归一(T5 审查携带,Task 8):通道原始错误无 errno code,builtin edit 的缺档引导文案特判
   *  `(err as ErrnoException).code === 'ENOENT'` 会漏判(误报成权限/未知错,把模型引去覆写真实目标
   *  的反面——漏引导去 write)。判据:通道/ssh2 缺档形态归一——假件与连接池包装串均含 no such file
   *  (RawChannel 契约),ssh2 SFTP 的 SSH_FX_NO_SUCH_FILE(code 2) 同判;其余错误原样透传不归一。 */
  private normalizeMissing(err: unknown): Error {
    const e = err instanceof Error ? err : new Error(String(err));
    const code = (err as { code?: string | number } | undefined)?.code;
    if (code !== undefined && code !== 2) return e;
    if (code === 2 || /no such file/i.test(e.message)) {
      return Object.assign(new Error(e.message), { code: 'ENOENT' });
    }
    return e;
  }

  /** 远端绝对路径翻译单点(2026-12-07 实机缺陷根修:文件三面此前原样透传 canonical root URI,
   *  SFTP 把 `ssh://<hostId>/<abs>` 当**相对路径**在登录 home 下建了字面 `ssh:/…` 目录——exec
   *  cwd 的同款边界翻译(T6 C-1)漏了文件面):`ssh://` 形态拆出远端 path 段(remoteRootPathStrict
   *  严格形态门,中文错误);其余形态原样(调用面已译场景兜底) */
  private remoteAbs(p: string): string {
    return p.startsWith('ssh://') ? remoteRootPathStrict(p) : p;
  }

  /** 读文件(SFTP→utf8 串,ProcessSandbox.readFileSync 同返 string);缺档归一 code:'ENOENT'
   *  (normalizeMissing,T5 审查携带——「抛原始错误」契约的 code 面补齐,消息原文保留) */
  async readFile(absPath: string): Promise<string> {
    try {
      const buf = await (await this.open()).sftpRead(this.remoteAbs(absPath));
      return buf.toString('utf8');
    } catch (e) {
      throw this.normalizeMissing(e);
    }
  }

  /** 二进制整量读(Task 8 可选面,types.ts 头注裁定同记):通道 sftpRead 原生 Buffer 直返
   *  (不经 utf8 解码——builtin 图片分支字节级承载);缺档归一同 readFile */
  async readFileBuffer(absPath: string): Promise<Buffer> {
    try {
      return await (await this.open()).sftpRead(this.remoteAbs(absPath));
    } catch (e) {
      throw this.normalizeMissing(e);
    }
  }

  /** 写入含父目录自动创建(ProcessSandbox 同语义;逐级 mkdir 由通道 sftpWrite 契约承载);
   *  调用方必须 await(接口已 Promise 化,2026-12-05 裁定) */
  async writeFile(absPath: string, content: string): Promise<void> {
    const ch = await this.open();
    await ch.sftpWrite(this.remoteAbs(absPath), Buffer.from(content, 'utf8'));
  }

  /** 递归枚举(SFTP):sftpStat 判目录递归,输出形状对齐 ProcessSandbox.listFiles——相对路径串
   *  数组('/' 分隔;远程路径本就 POSIX,禁本地 path API,spec §3)、node_modules/.git/dist 跳过、
   *  globToRegex 分段语义(sandbox.ts 私有版逐字节同构,见文末函数注)。root 缺档/非目录按错误
   *  抛出(ProcessSandbox readdirSync ENOENT 同面);条目 stat 竞态缺档按不存在跳过 */
  async listFiles(root: string, pattern: string): Promise<string[]> {
    const re = new RegExp(globToRegex(pattern));
    const base0 = this.remoteAbs(root);
    const ch = await this.open();
    const st = await ch.sftpStat(base0);
    if (st === null) throw new Error(`远程目录不存在:${root}`);
    if (!st.isDirectory) throw new Error(`远程路径不是目录:${root}`);
    const base = base0.replace(/[/\\]+$/, '');
    const out: string[] = [];
    const walk = async (dir: string, relBase: string): Promise<void> => {
      const names = await ch.sftpReaddir(dir);
      for (const name of names) {
        if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
        const rel = relBase.length === 0 ? name : `${relBase}/${name}`;
        const full = `${dir}/${name}`;
        const s = await ch.sftpStat(full);
        if (s === null) continue; // 枚举间隙被删:按不存在处理(诚实面,不假造条目)
        if (s.isDirectory) await walk(full, rel);
        else if (re.test(rel)) out.push(rel);
      }
    };
    await walk(base.length === 0 ? '/' : base, '');
    return out;
  }
}

/** 文件路径 glob 转正则:与 sandbox.ts globToRegex(私有未导出)逐字节同构——双星斜杠匹配零个或
 *  多个目录段,单星与问号不跨段。彼处未导出、本任务不改上游文件,故留本地同构副本;漂移由两后端
 *  同输入对齐测试(ssh-sandbox.test.ts「listFiles 同输入输出一致」)把守 */
function globToRegex(pattern: string): string {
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
