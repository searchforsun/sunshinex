/**
 * ssh2 连接池(spec 2026-11-24 远程工作区 SSH §4):每 hostId 至多 1 条 ssh2 Client,产出
 * RemoteChannel(exec/sftp/pty 三面)——SshBackend(Task 5)与 serve 路由(Task 9/10)统一
 * 消费本接口,不直接触碰 ssh2。结构裁定(控制器 2026-12-04):
 * - **ensure 的最终产物是 RemoteChannel**;launcher 注入缝让部署器可插拔——Task 4 部署器接入
 *   「部署检查+server 拉起+hello 握手」后以 `(conn) => Promise<RemoteChannel>` 注入协议面
 *   channel;本任务缺省 `rawChannelFrom(conn)` 直接给裸 exec/sftp 面,使连接池独立可测。
 * - 认证三形态(key+passphrase/password/agent)按档案 auth 字段;keyboard-interactive 为
 *   password 形态自动回退(tryKeyboard + keyboard-interactive 事件回填口令,spec §4 ZCode 同构)。
 *   keepalive 15s×3、握手超时 60s;错误归一化三分支中文文案(私钥口令/口令错误/握手超时,
 *   normalizeSSHConnectError,ZCode normalizeSSHConnectError 同构)。
 * - host key TOFU:首连把指纹(`sha256:<hex>`)写进主机档案,指纹变化抛错拒连。简化裁定:不在
 *   握手层拒绝(hostVerifier 恒真,仅借它取 host key 算指纹),「连接成功后取指纹比对」——
 *   ssh2 Client 无连接后取 host key 的直读面,hostVerifier 是唯一取 key 口,握手层拒绝语义
 *   由比对后的拒连承担(效果等价,拒绝时机晚于握手完成)。
 * - 断线退避重连 1s 起 30s 封顶(指数);引用计数 ensure++ / release--,归零闲置 60s 断
 *   Client;isReady 同步查连接态(createSessionIn 门用)。
 * - sftpFactory 注入缝:测试注内存假件,生产缺省 ssh2 conn.sftp();SFTP 面全部经同一
 *   RemoteChannel 代码路径,sftpWrite 含父目录逐级 mkdir(ProcessSandbox.writeFile 同语义)。
 * - exec 通道**绝不带 PTY**(T2 审查约束:PTY 会把 LF→CRLF 混进协议行);cwd/env 以 shell
 *   组合(`cd '<cwd>' && env K=V <cmd>`)落进命令行——与 ZCode buildRemoteServerCommand 的
 *   env 前缀同构;cmd 原样透传不改写。
 * Task 10 携带项清偿(T6 登记 ②③,控制器 2026-12-05 派发裁定):
 * - **通道级心跳 ping**:ready 通道每 pingIntervalMs(缺省 30s)发一次协议 ping,连续 2 次失败
 *   判死——end Client 后走既有断线重连(onConnectionLost→退避→launcher 重拉)。裸通道无 ping
 *   面(RawChannel 不实现)自动跳过——ssh2 keepalive 15s×3 已兜连接级活性,协议 ping 专探
 *   「连接活而 server 死」的半死态。
 * - **通道级死亡自愈**:RemoteChannel 增可选 onLost 监视面(launcher 协议通道经 ProtocolSession
 *   断链回传;裸通道无)。池在通道落成时挂监视:通道死(ssh 连接仍活)→ end Client(正常断线路径
 *   Client 已死,这里是补刀防池外漏一条活连接)→ onConnectionLost 既有断线重连。
 * - **单主机拆线 discard**:DELETE 主机档案后立即收线,不等闲置窗/daemon close。
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as ssh2 from 'ssh2';
import { HostStore, type RemoteHost } from './host-store';

/* ---------- 共享面类型(Task 5 SshBackend 与 serve 路由消费) ---------- */

/** PTY 通道句柄(serve pty 路由消费):channel 即 ssh2 原生 ClientChannel(stdin/stdout 复用)。 */
export interface PtyStreamHandle {
  channel: ssh2.ClientChannel;
  /** 进程退出(解析 exit code/signal;通道关闭未收到 exit 时 exitCode=null) */
  exited: Promise<{ exitCode: number | null; signal?: string }>;
  /** 发信号杀进程(缺省 SIGKILL;信号不被服务器支持时连带关通道兜底) */
  kill(signal?: string): void;
  resize(cols: number, rows: number): void;
}

/** 远程通道(SshBackend 与 serve 路由共用面;task-3 简报 Interfaces 节形状,逐字兑现)。
 *  ping/onLost 两面为 Task 10 扩展的**可选**面(协议通道 LauncherChannel 实现;裸 RawChannel
 *  与既有假件不实现即自动降级,零涟漪)。 */
export interface RemoteChannel {
  execStart(params: { cmd: string; cwd: string; env?: Record<string, string>; timeoutMs?: number }): Promise<{ execId: string }>;
  execWait(execId: string, onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void): Promise<{ exitCode: number; aborted?: boolean }>;
  execKill(execId: string, signal?: string): Promise<void>;
  sftpRead(p: string): Promise<Buffer>;
  /** 写文件,含父目录逐级 mkdir(ProcessSandbox.writeFile 同语义) */
  sftpWrite(p: string, content: Buffer): Promise<void>;
  /** 缺档回 null(只回答「在不在」,stat 错误一律按不在,不区分权限/抖动) */
  sftpStat(p: string): Promise<{ isDirectory: boolean } | null>;
  sftpReaddir(p: string): Promise<string[]>;
  sftpUnlink(p: string): Promise<void>;
  /** ssh2 channel {pty:true}(openPty 绝不用于协议帧——协议走裸 exec) */
  openPty(opts: { cwd: string; cols: number; rows: number }): Promise<PtyStreamHandle>;
  close(): void;
  /** 协议 ping(池通道级心跳探活面,Task 10 ②):server v1 方法面 ping 直通;缺席=裸通道,池跳过 */
  ping?(): Promise<void>;
  /** 通道死亡监视(池通道级自愈面,Task 10 ③):协议会话断链(server 进程死亡/协议帧解析失败
   *  等任何原因)即回传 err——池 end Client 后走既有断线重连。缺席=裸通道(连接死亡由 ssh2
   *  Client 事件兜),池不挂监视 */
  onLost?(cb: (err: Error) => void): void;
}

/** SFTP 最小面(注入缝的类型收口):ssh2 SFTPWrapper 结构兼容,测试假件按本形状实现。 */
export interface SftpLike {
  readFile(p: string, cb: (err: Error | undefined, buf: Buffer) => void): void;
  writeFile(p: string, data: Buffer, cb: (err?: Error) => void): void;
  stat(p: string, cb: (err: Error | undefined, st: { isDirectory(): boolean }) => void): void;
  readdir(p: string, cb: (err: Error | undefined, list: Array<{ filename: string }>) => void): void;
  unlink(p: string, cb: (err?: Error) => void): void;
  mkdir(p: string, cb: (err?: Error) => void): void;
}

export type PoolEntryPhase = 'idle' | 'connecting' | 'ready' | 'error';

/** 连接状态外窥(spec §4「hosts 列表带 state + 最近错误」的池侧底座)。 */
export interface PoolEntryState {
  hostId: string;
  state: PoolEntryPhase;
  refs: number;
  error?: string;
  /** 最近一次连接尝试的阶段台账(空=未试/旧档;hostView 投影到 GUI 卡片逐行渲染) */
  stages?: RemoteTestStage[];
}

export interface PoolOptions {
  /** 部署器注入缝(Task 4):缺省 rawChannelFrom 直接给裸 exec/sftp 面;hooks.onStage=部署/自动
   *  安装各阶段事件(池推入 stages 台账+onHostEvent 广播,GUI 卡片逐行可见——2026-12-08 用户
   *  裁定「点击测试连接有一个过程显示各个阶段测试结果」) */
  launcher?: (conn: ssh2.Client, hooks?: { onStage?: (level: 'ok' | 'run' | 'err', msg: string) => void }) => Promise<RemoteChannel>;
  /** 主机面事件(stages 台账变化后回调;daemon 接 remote-hosts 帧广播) */
  onHostEvent?: () => void;
  /** SFTP 注入缝:测试注内存假件;生产缺省 ssh2 conn.sftp() */
  sftpFactory?: (conn: ssh2.Client) => Promise<SftpLike>;
  /** 以下参数仅测试调速用:生产缺省=spec §4 值(keepalive 15s×3 / 握手 60s / 闲置 60s / 退避 1s-30s / 心跳 30s×2) */
  readyTimeoutMs?: number;
  keepaliveIntervalMs?: number;
  keepaliveCountMax?: number;
  idleCloseMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  /** 通道级心跳间隔(Task 10 ②):ready 通道每此间隔发协议 ping,连续 2 次失败判死;0/负=禁用心跳 */
  pingIntervalMs?: number;
}

/* ---------- 错误归一化(三分支中文文案,ZCode normalizeSSHConnectError 同构) ---------- */

/** 归一化 ssh2 连接错误:私钥口令缺失或错误 / 口令(凭据)错误 / 握手超时 / 其余按通用分支
 *  带原始原因。所有分支恒中文,供连接测试面与 serve 路由直接透传给用户。 */
export function normalizeSSHConnectError(raw: unknown, readyTimeoutMs: number): Error {
  const msg = raw instanceof Error ? raw.message : String(raw);
  if (msg.includes('Timed out while waiting for handshake')) {
    return new Error(`SSH 握手超时(${Math.round(readyTimeoutMs / 1000)} 秒):主机不可达、sshd 未监听或网络不通`);
  }
  if (/encrypted private key|passphrase|private key.*decrypt/i.test(msg)) {
    return new Error(`私钥口令(passphrase)缺失或错误,无法解密私钥:请核对主机档案的 keyPath 与 keyPassphrase(${msg})`);
  }
  if (/authentication methods? failed|authentication failed|no supported authentication|not allowed/i.test(msg)) {
    return new Error(`SSH 认证失败:口令(密码)不正确或凭据不被服务器接受——请核对用户名/密码/密钥(${msg})`);
  }
  return new Error(`SSH 连接失败:${msg}`);
}

/** host key 指纹(`sha256:<hex>`):对 ssh2 hostVerifier 给的 key 原始 blob 直接取 SHA-256。 */
function fingerprintOf(key: Buffer): string {
  return `sha256:${crypto.createHash('sha256').update(key).digest('hex')}`;
}

/** shell 单引号安全引用(cd/env 组合用;'。→ '\'' 惯例)。 */
function shq(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

/** cwd/env → 命令行组合:`cd '<cwd>' && env K=V <cmd>`(头注裁定:env 前缀同构 ZCode)。 */
function composeRemoteCommand(cmd: string, cwd: string, env?: Record<string, string>): string {
  const segs: string[] = [];
  if (cwd.length > 0) segs.push(`cd ${shq(cwd)}`);
  const envEntries = Object.entries(env ?? {});
  const body = envEntries.length > 0
    ? `env ${envEntries.map(([k, v]) => `${k}=${shq(v)}`).join(' ')} ${cmd}`
    : cmd;
  segs.push(body);
  return segs.join(' && ');
}

/** POSIX 信号 → 128+n 惯例退出码(SIGKILL=137);未知信号按 128。 */
const SIGNAL_NUMBERS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 };
function signalExitCode(signal: string): number {
  return 128 + (SIGNAL_NUMBERS[signal] ?? 0);
}

/** 生产缺省 SFTP 工厂:ssh2 conn.sftp() 子系统会话。 */
function defaultSftpFactory(conn: ssh2.Client): Promise<SftpLike> {
  return new Promise((ok, no) => {
    conn.sftp((err, s) => {
      if (err !== undefined) return no(new Error(`SFTP 子系统启动失败:${err.message}`));
      ok(s as unknown as SftpLike);
    });
  });
}

/* ---------- 裸 exec/sftp 面(缺省 RemoteChannel 实现;Task 4 部署器注入协议面后退役为兜底) ---------- */

interface ExecRecord {
  id: string;
  stream?: ssh2.ClientChannel;
  /** execWait 前到达的块全量留痕——execWait 时回放,保证不丢 execStart→execWait 间隙的流;
   *  settle 后截为尾部留痕且首播即弃(bounded retention,I-2 审查裁定) */
  chunks: Array<{ stream: 'stdout' | 'stderr'; chunk: string }>;
  liveWaiters: Set<(stream: 'stdout' | 'stderr', chunk: string) => void>;
  exitCode?: number | null;
  exitSignal?: string;
  aborted: boolean;
  settled?: { exitCode: number; aborted?: boolean };
  settleCbs: Array<{ ok: (r: { exitCode: number; aborted?: boolean }) => void; no: (e: Error) => void; onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void }>;
  timeoutTimer?: NodeJS.Timeout;
}

/** 已终结 exec 记录保留上限(I-2:长连 execs 记录表不单调增长;超出删最老,迟到 execWait
 *  得「未知 execId」——bounded retention 裁定,正常消费面 execStart→execWait 不受影响) */
const EXEC_RETENTION_MAX = 256;
/** 已终结记录的流块留痕字节上限(迟到 onStream 回放取尾部;约 64KB,至多略超一块) */
const EXEC_TAIL_BYTES = 64 * 1024;

/** ssh2 Client 直连的裸通道面:exec 每次开独立 channel(不带 PTY),sftp 面共享一条 SFTP 会话。
 *  导出(Task 6):launcher 协议通道以它为基类——sftp 三面 + openPty 逐字节复用,仅 exec 三方法
 *  改走协议会话(见 launcher.ts LauncherChannel),零第二份 sftp/openPty 拼装。 */
export class RawChannel implements RemoteChannel {
  private seq = 0;
  private readonly execs = new Map<string, ExecRecord>();
  private sftpP: Promise<SftpLike> | undefined;
  private closed = false;

  constructor(private readonly client: ssh2.Client, private readonly opts: PoolOptions) {}

  async execStart(params: { cmd: string; cwd: string; env?: Record<string, string>; timeoutMs?: number }): Promise<{ execId: string }> {
    if (this.closed) throw new Error('SSH 连接已断开,exec 通道不可用');
    const rec: ExecRecord = {
      id: `x-${++this.seq}`,
      chunks: [],
      liveWaiters: new Set(),
      aborted: false,
      settleCbs: [],
    };
    this.execs.set(rec.id, rec);
    this.pruneExecRecords();
    const full = composeRemoteCommand(params.cmd, params.cwd, params.env);
    await new Promise<void>((ok, no) => {
      this.client.exec(full, (err, stream) => {
        if (err !== undefined) {
          this.execs.delete(rec.id);
          return no(new Error(`远程 exec 启动失败(${params.cmd}):${err.message}`));
        }
        rec.stream = stream;
        stream.on('data', (c: Buffer) => this.feed(rec, 'stdout', c.toString('utf8')));
        stream.stderr.on('data', (c: Buffer) => this.feed(rec, 'stderr', c.toString('utf8')));
        stream.on('exit', (code: number | null, signal?: string) => {
          rec.exitCode = code;
          rec.exitSignal = signal;
        });
        stream.on('close', () => this.settle(rec));
        if (params.timeoutMs !== undefined) {
          rec.timeoutTimer = setTimeout(() => {
            rec.aborted = true;
            this.killRecord(rec, 'SIGKILL');
          }, params.timeoutMs);
          rec.timeoutTimer.unref?.();
        }
        ok();
      });
    });
    return { execId: rec.id };
  }

  async execWait(execId: string, onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void): Promise<{ exitCode: number; aborted?: boolean }> {
    const rec = this.execs.get(execId);
    if (rec === undefined) throw new Error(`未知 execId:${execId}`);
    if (rec.settled !== undefined) {
      // 迟到的 execWait:回放尾部留痕块(I-2:settle 时已截尾)且首播即弃,再回缓存结果
      if (onStream !== undefined) {
        for (const c of rec.chunks) onStream(c.stream, c.chunk);
        rec.chunks = [];
      }
      return rec.settled;
    }
    return new Promise((ok, no) => {
      rec.settleCbs.push({ ok, no, onStream });
      if (onStream !== undefined) {
        // 回放 execStart→execWait 间隙已到的块,再挂实况(保序不重不漏;在途不弃——后续块仍来)
        for (const c of rec.chunks) onStream(c.stream, c.chunk);
        rec.liveWaiters.add(onStream);
      }
    });
  }

  async execKill(execId: string, signal?: string): Promise<void> {
    const rec = this.execs.get(execId);
    if (rec === undefined || rec.settled !== undefined) return; // 已终结:幂等
    rec.aborted = true;
    this.killRecord(rec, signal ?? 'SIGTERM');
  }

  private feed(rec: ExecRecord, stream: 'stdout' | 'stderr', chunk: string): void {
    rec.chunks.push({ stream, chunk });
    for (const w of rec.liveWaiters) w(stream, chunk);
  }

  private killRecord(rec: ExecRecord, signal: string): void {
    if (rec.stream === undefined) return;
    try {
      rec.stream.signal(signal); // OpenSSH 系服务器支持;拒绝/不支持时靠下面的关通道兜底
    } catch {
      /* 通道已关,静默 */
    }
    // 信号不被支持时的兜底:250ms 后关通道(sshd 收到通道关闭会终结会话内进程)
    const t = setTimeout(() => {
      try {
        rec.stream?.close();
      } catch {
        /* 已关 */
      }
    }, 250);
    t.unref?.();
  }

  private settle(rec: ExecRecord): void {
    if (rec.timeoutTimer !== undefined) clearTimeout(rec.timeoutTimer);
    if (rec.settled !== undefined) return;
    const code = rec.exitCode ?? (rec.exitSignal !== undefined ? signalExitCode(rec.exitSignal) : (rec.aborted ? 137 : -1));
    rec.settled = { exitCode: code, ...(rec.aborted ? { aborted: true } : {}) };
    for (const cb of rec.settleCbs) {
      if (cb.onStream !== undefined) rec.liveWaiters.delete(cb.onStream);
      cb.ok(rec.settled);
    }
    rec.settleCbs = [];
    rec.liveWaiters.clear();
    // 流块留痕截为尾部(I-2:已终结记录不持全量流,防长连内存单调增长;首播即弃见 execWait)
    this.keepTailChunks(rec);
  }

  /** 流块留痕截尾:保留末尾约 EXEC_TAIL_BYTES(至多略超一块)。 */
  private keepTailChunks(rec: ExecRecord): void {
    let total = 0;
    let start = 0;
    for (let i = rec.chunks.length - 1; i >= 0; i--) {
      total += Buffer.byteLength(rec.chunks[i]!.chunk, 'utf8');
      if (total > EXEC_TAIL_BYTES) {
        start = i + 1;
        break;
      }
    }
    if (start > 0) rec.chunks = rec.chunks.slice(start);
  }

  /** 已终结记录淘汰(I-2):插入新记录后把最老的已终结记录裁到 EXEC_RETENTION_MAX 内。 */
  private pruneExecRecords(): void {
    if (this.execs.size <= EXEC_RETENTION_MAX) return;
    for (const [id, rec] of this.execs) {
      if (this.execs.size <= EXEC_RETENTION_MAX) break;
      if (rec.settled !== undefined) this.execs.delete(id);
    }
  }

  private async getSftp(): Promise<SftpLike> {
    if (this.sftpP === undefined) {
      const p = this.opts.sftpFactory !== undefined
        ? this.opts.sftpFactory(this.client)
        : defaultSftpFactory(this.client);
      this.sftpP = p;
      void p.catch(() => {
        if (this.sftpP === p) this.sftpP = undefined; // 失败不缓存,下次调用重试
      });
    }
    return this.sftpP;
  }

  async sftpRead(p: string): Promise<Buffer> {
    const s = await this.getSftp();
    return new Promise((ok, no) => {
      s.readFile(p, (err, buf) => {
        if (err !== undefined) return no(new Error(`远程读文件失败(${p}):${err.message}`));
        ok(buf);
      });
    });
  }

  async sftpWrite(p: string, content: Buffer): Promise<void> {
    const s = await this.getSftp();
    await this.ensureParentDirs(s, p);
    return new Promise((ok, no) => {
      s.writeFile(p, content, (err) => {
        if (err !== undefined) return no(new Error(`远程写文件失败(${p}):${err.message}`));
        ok();
      });
    });
  }

  /** 父目录逐级 mkdir(ProcessSandbox.writeFile 同语义):远端路径手拆分隔符(/ 与 \\ 取最后
   *  出现者;§3 裁定 daemon 不对远程路径跑本地 path API)。已存在/失败的层级静默跳过——
   *  真错误由随后的 writeFile 依据实情报出。 */
  private async ensureParentDirs(s: SftpLike, p: string): Promise<void> {
    const sep = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    if (sep <= 0) return; // 根下裸名,无父目录可建
    const dirs: string[] = [];
    let cur = p.slice(0, sep);
    while (cur.length > 0 && cur !== '/' && cur !== '\\') {
      dirs.unshift(cur);
      const i = Math.max(cur.lastIndexOf('/'), cur.lastIndexOf('\\'));
      if (i <= 0) break;
      cur = cur.slice(0, i);
    }
    for (const d of dirs) {
      await new Promise<void>((ok) => s.mkdir(d, () => ok()));
    }
  }

  async sftpStat(p: string): Promise<{ isDirectory: boolean } | null> {
    const s = await this.getSftp();
    return new Promise((ok) => {
      s.stat(p, (err, st) => {
        if (err !== undefined || st === undefined) return ok(null); // 头注裁定:stat 面只答「在不在」
        ok({ isDirectory: st.isDirectory() });
      });
    });
  }

  async sftpReaddir(p: string): Promise<string[]> {
    const s = await this.getSftp();
    return new Promise((ok, no) => {
      s.readdir(p, (err, list) => {
        if (err !== undefined) return no(new Error(`远程读目录失败(${p}):${err.message}`));
        ok(list.map((e) => e.filename));
      });
    });
  }

  async sftpUnlink(p: string): Promise<void> {
    const s = await this.getSftp();
    return new Promise((ok, no) => {
      s.unlink(p, (err) => {
        if (err !== undefined) return no(new Error(`远程删文件失败(${p}):${err.message}`));
        ok();
      });
    });
  }

  async openPty(opts: { cwd: string; cols: number; rows: number }): Promise<PtyStreamHandle> {
    if (this.closed) throw new Error('SSH 连接已断开,pty 通道不可用');
    return new Promise((ok, no) => {
      // ssh2 shell(window 为 PseudoTtyOptions 即带 pty 请求;cwd 经首条 cd 注入,见头注)
      this.client.shell({ cols: opts.cols, rows: opts.rows, term: 'xterm-256color' }, (err, ch) => {
        if (err !== undefined) return no(new Error(`远程 pty 打开失败:${err.message}`));
        if (opts.cwd.length > 0) ch.write(`cd ${shq(opts.cwd)}\n`);
        let exit: { exitCode: number | null; signal?: string } | undefined;
        ch.on('exit', (code: number | null, signal?: string) => {
          exit = { exitCode: code, ...(signal !== undefined ? { signal } : {}) };
        });
        const exited = new Promise<{ exitCode: number | null; signal?: string }>((ok2) => {
          ch.once('close', () => ok2(exit ?? { exitCode: null }));
        });
        ok({
          channel: ch,
          exited,
          kill: (signal?: string) => {
            try {
              ch.signal(signal ?? 'SIGKILL');
            } catch {
              /* 服务器不支持 signal 请求 */
            }
            try {
              ch.close();
            } catch {
              /* 已关 */
            }
          },
          resize: (cols2: number, rows2: number) => {
            try {
              ch.setWindow(rows2, cols2, 0, 0);
            } catch {
              /* 通道已关 */
            }
          },
        });
      });
    });
  }

  /** 拆链(pool 收线/连接丢失时调):终结所有未决 execWait 并弃 sftp 缓存。不 end Client——
   *  Client 归 pool 管。 */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const rec of this.execs.values()) {
      if (rec.timeoutTimer !== undefined) clearTimeout(rec.timeoutTimer);
      if (rec.settled === undefined) {
        const err = new Error('SSH 连接已断开,exec 通道中断');
        for (const cb of rec.settleCbs) cb.no(err);
        rec.settleCbs = [];
        rec.liveWaiters.clear();
      }
    }
    this.execs.clear();
    this.sftpP = undefined;
  }
}

/* ---------- 连接池 ---------- */

/** 连接/初始化阶段台账行(2026-12-08 用户裁定「点击测试连接有一个过程显示各个阶段测试结果,
 *  从上到下显示」):level=ok 完成/run 进行中/err 失败;msg 面向用户直显;ts=毫秒时刻。 */
export interface RemoteTestStage {
  msg: string;
  level: 'ok' | 'run' | 'err';
  ts: number;
}

interface PoolEntry {
  refs: number;
  state: PoolEntryPhase;
  error?: string;
  /** 最近一次连接尝试的阶段台账(每次 attemptConnect 开头重置;stateOf 透出经 hostView
   *  投影到 GUI 卡片;仅内存不落档——台账=「最近一次尝试」的过程显示) */
  stages: RemoteTestStage[];
  client?: ssh2.Client;
  channel?: RemoteChannel;
  connecting?: Promise<RemoteChannel>;
  /** 在途建连的 Client(ready 前挂这里,落成后挪 entry.client)——teardown 收口面(I-1) */
  connectingClient?: ssh2.Client;
  /** 在途建连的中止器:teardown/close 同步拒绝在途 attempt,不依赖 socket 事件回环(I-1) */
  connectingAbort?: (reason: string) => void;
  idleTimer?: NodeJS.Timeout;
  retryTimer?: NodeJS.Timeout;
  /** 通道级心跳定时器(Task 10 ②):ready 期挂,拆线/断线摘除 */
  pingTimer?: NodeJS.Timeout;
  retryAttempt: number;
}

export class ConnectionPool {
  private readonly entries = new Map<string, PoolEntry>();
  private readonly opts: Required<Pick<PoolOptions, 'readyTimeoutMs' | 'keepaliveIntervalMs' | 'keepaliveCountMax' | 'idleCloseMs' | 'retryBaseMs' | 'retryMaxMs' | 'pingIntervalMs'>> &
    Pick<PoolOptions, 'launcher' | 'sftpFactory' | 'onHostEvent'>;
  private closed = false;

  constructor(private readonly store: HostStore, options: PoolOptions = {}) {
    // 缺省:keepalive 15s×3 / 握手 60s / 退避 1s 起 30s 封顶 / 心跳 30s。idleCloseMs 生产缺省
    // 0=禁用归零闲置拆线(2026-12-07 用户裁定「一会就自动断链」——连接常驻,keepalive 保活,
    // 断线退避重连;spec §4 的 60s 闲置窗退役,仅测试注小窗保留拆线路径)
    this.opts = {
      readyTimeoutMs: options.readyTimeoutMs ?? 60000,
      keepaliveIntervalMs: options.keepaliveIntervalMs ?? 15000,
      keepaliveCountMax: options.keepaliveCountMax ?? 3,
      idleCloseMs: options.idleCloseMs ?? 0,
      retryBaseMs: options.retryBaseMs ?? 1000,
      retryMaxMs: options.retryMaxMs ?? 30000,
      pingIntervalMs: options.pingIntervalMs ?? 30000,
      ...(options.launcher !== undefined ? { launcher: options.launcher } : {}),
      ...(options.sftpFactory !== undefined ? { sftpFactory: options.sftpFactory } : {}),
    };
  }

  /** 取连接(引用计数 +1):ready 即复用;connecting 即搭车;否则起新连接。失败抛归一化
   *  中文错误(引用计数只在成功后 +1——失败调用方不占坑)。hooks.onStage=本次尝试的阶段
   *  事件镜像(测试面注入,逐阶段回调;后台重连不注入,台账仍记录但不回调)。 */
  async ensure(hostId: string, hooks?: { onStage?: (stage: RemoteTestStage) => void }): Promise<RemoteChannel> {
    if (this.closed) throw new Error('连接池已关闭');
    const entry = this.entryFor(hostId);
    if (entry.idleTimer !== undefined) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = undefined;
    }
    if (entry.state === 'ready' && entry.channel !== undefined) {
      entry.refs++;
      return entry.channel;
    }
    if (entry.connecting !== undefined) {
      const ch = await entry.connecting;
      entry.refs++;
      return ch;
    }
    const ch = await this.connectEntry(hostId, entry, hooks);
    entry.refs++;
    return ch;
  }

  /** 释放一个引用:归零后进入闲置窗(idleCloseMs)到期断 Client(窗内复用零开销)。
   *  idleCloseMs=0 禁用闲置拆线(2026-12-07 用户裁定「为什么一会就自动断链」——生产缺省改
   *  常连:keepalive 15s×3 保活,断线走退避重连;仅测试注小窗调速时走拆线路径)。 */
  release(hostId: string): void {
    const entry = this.entries.get(hostId);
    if (entry === undefined || entry.refs <= 0) return;
    entry.refs--;
    if (entry.refs === 0 && entry.state === 'ready' && this.opts.idleCloseMs > 0) {
      entry.idleTimer = setTimeout(() => {
        entry.idleTimer = undefined;
        this.teardownEntry(hostId);
      }, this.opts.idleCloseMs);
      entry.idleTimer.unref?.();
    }
  }

  /** 同步连接态查询(createSessionIn 门用):ready 且 Client 还在才算真。 */
  isReady(hostId: string): boolean {
    const entry = this.entries.get(hostId);
    return entry !== undefined && entry.state === 'ready' && entry.client !== undefined;
  }

  /** 同步取 ready 通道(Task 6 BackendFactory 装配缝):ready 才有值,未连回 undefined——
   *  会话装配链全同步(构造期一行分支),ensure 的异步面进不来;引用计数不打(会话生死→
   *  release 的接线归 serve 路由任务,远程连接当前随 daemon 生命周期存活,pool.close 收口)。 */
  channelIfReady(hostId: string): RemoteChannel | undefined {
    const entry = this.entries.get(hostId);
    if (entry === undefined || entry.state !== 'ready' || entry.channel === undefined) return undefined;
    return entry.channel;
  }

  /** 测试面快路径阶段重置(2026-12-08 用户裁定「点击测试连接没有反应」:ready 在座臂原直返
   *  200 零反馈——重置台账为单条结果行+广播,GUI 立即看到本轮测试结论)。未知 id 静默。 */
  noteStages(hostId: string, level: 'ok' | 'run' | 'err', msg: string): void {
    const entry = this.entries.get(hostId);
    if (entry === undefined) return;
    entry.stages = [{ msg, level, ts: Date.now() }];
    this.opts.onHostEvent?.();
  }

  stateOf(hostId: string): PoolEntryState {
    const entry = this.entries.get(hostId);
    if (entry === undefined) return { hostId, state: 'idle', refs: 0 };
    return {
      hostId,
      state: entry.state,
      refs: entry.refs,
      ...(entry.error !== undefined && entry.error !== '' ? { error: entry.error } : {}),
      ...(entry.stages.length > 0 ? { stages: entry.stages } : {}),
    };
  }

  /** 单主机拆线(Task 10):DELETE 主机档案后立即收线(不等 60s 闲置窗/daemon close)——
   *  档案已删,连接面随档案终结。幂等,未知 id 静默。 */
  discard(hostId: string): void {
    this.teardownEntry(hostId);
  }

  /** teardown:清全部定时器、拆 channel、断 Client。 */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const hostId of [...this.entries.keys()]) this.teardownEntry(hostId);
    this.entries.clear();
  }

  /* ---------- 内部 ---------- */

  private entryFor(hostId: string): PoolEntry {
    let entry = this.entries.get(hostId);
    if (entry === undefined) {
      entry = { refs: 0, state: 'idle', retryAttempt: 0, stages: [] };
      this.entries.set(hostId, entry);
    }
    return entry;
  }

  /** 发起连接(整条链:Client → 认证 → TOFU 指纹比对 → channel 落成)。hooks.onStage=阶段
   *  事件镜像回调(测试面注入;台账恒记,回调缺省=后台重连静默)。 */
  private connectEntry(hostId: string, entry: PoolEntry, hooks?: { onStage?: (stage: RemoteTestStage) => void }): Promise<RemoteChannel> {
    const host = this.store.get(hostId);
    if (host === undefined) {
      entry.state = 'error';
      entry.error = `远程主机档案不存在:${hostId}`;
      return Promise.reject(new Error(entry.error));
    }
    if (!host.enabled) {
      entry.state = 'error';
      entry.error = `远程主机已禁用:${host.name}(${hostId})`;
      return Promise.reject(new Error(entry.error));
    }
    if (entry.retryTimer !== undefined) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = undefined;
    }
    entry.state = 'connecting';
    entry.error = undefined;

    const attempt = new Promise<RemoteChannel>((resolve, reject) => {
      void this.attemptConnect(hostId, entry, host, resolve, reject, hooks);
    });
    entry.connecting = attempt;
    // 收尾清 connecting(成功/失败都清),防后到 ensure 搭上一趟已完的车
    const clear = (): void => {
      if (entry.connecting === attempt) entry.connecting = undefined;
    };
    attempt.then(clear, clear);
    void attempt.catch(() => { /* 拒绝由调用方消费;此处防 unhandled(后台重试路径) */ });
    return attempt;
  }

  private async attemptConnect(
    hostId: string,
    entry: PoolEntry,
    host: RemoteHost,
    resolve: (ch: RemoteChannel) => void,
    reject: (e: Error) => void,
    hooks?: { onStage?: (stage: RemoteTestStage) => void },
  ): Promise<void> {
    const host_ = host; // 每次连接尝试重读档案(退避重连期间端口/凭据热更生效)
    const current = this.store.get(hostId) ?? host_;
    let settled = false;
    let seenFingerprint: string | undefined;
    const client = new ssh2.Client();

    // 阶段台账(2026-12-08 用户裁定「点击测试连接有一个过程显示各个阶段测试结果,从上到下」):
    // 每次尝试开头重置;恒记 entry.stages(stateOf→hostView 投影),hooks.onStage 在场=测试面
    // 在听(逐阶段镜像回调,handleHostsTest 转广播帧刷 GUI)
    entry.stages = [];
    const stage = (level: 'ok' | 'run' | 'err', msg: string): void => {
      const s: RemoteTestStage = { msg, level, ts: Date.now() };
      entry.stages.push(s);
      hooks?.onStage?.(s);
      this.opts.onHostEvent?.();
    };
    stage('run', '建立 SSH 连接…');

    // 在途跟踪登记(I-1):teardown/close 经 connectingAbort 同步收口,不经 socket 事件回环
    entry.connectingClient = client;
    const clearInflight = (): void => {
      if (entry.connectingClient === client) entry.connectingClient = undefined;
      entry.connectingAbort = undefined;
    };
    const abortNow = (reason: string): void => {
      if (settled) return;
      settled = true;
      stage('err', reason);
      clearInflight();
      client.end();
      const e = new Error(reason);
      entry.state = 'error';
      entry.error = e.message;
      reject(e);
    };
    entry.connectingAbort = abortNow;

    const fail = (raw: unknown): void => {
      if (settled) return;
      settled = true;
      const e = normalizeSSHConnectError(raw, this.opts.readyTimeoutMs);
      stage('err', e.message);
      clearInflight();
      client.end();
      entry.state = 'error';
      entry.error = e.message;
      reject(e);
    };
    const lost = (err: Error): void => {
      if (settled) this.onConnectionLost(hostId, err, client);
    };

    client.on('error', (err) => fail(err));
    client.on('close', () => {
      if (!settled) fail(new Error('SSH 连接被意外关闭'));
      else lost(new Error('SSH 连接已断开'));
    });

    // password 形态:keyboard-interactive 自动回退(tryKeyboard + 事件回填口令,spec §4)
    if (current.auth === 'password') {
      client.on('keyboard-interactive', (_name, _instructions, _lang, _prompts, finish) => {
        finish([current.password ?? '']);
      });
    }

    let config: ssh2.ConnectConfig;
    try {
      config = this.connectConfig(current, (key) => {
        seenFingerprint = fingerprintOf(key);
        return true; // 简化裁定:握手层不拒,连接成功后统一比对(见头注)
      });
    } catch (e) {
      fail(e);
      return;
    }

    try {
      await new Promise<void>((ok, no) => {
        // ready 之外的 error/close 也落 inner promise——abort/拆链时本 async 帧不悬挂泄漏
        const bail = (e: unknown): void => no(e instanceof Error ? e : new Error(String(e)));
        client.once('ready', () => ok());
        client.once('error', bail);
        client.once('close', () => bail(new Error('SSH 连接被意外关闭')));
        client.connect(config);
      });
    } catch (e) {
      fail(e);
      return;
    }
    if (settled) return; // 竞态:ready 后即刻拆链
    if (this.closed) {
      abortNow('连接池已关闭,中止在途建连'); // I-1:close 后握手成功也不许落座
      return;
    }

    // TOFU:首连记录指纹进档案;已记录且不同 → 拒连(简化裁定:成功后比对,见头注)
    if (seenFingerprint === undefined) {
      settled = true;
      stage('err', 'SSH host key 指纹未能获取');
      clearInflight();
      entry.state = 'error';
      entry.error = 'SSH host key 指纹未能获取';
      client.end();
      reject(new Error('SSH host key 指纹未能获取(握手未完成即关闭)'));
      return;
    }
    const stored = this.store.get(hostId);
    if (stored === undefined) {
      settled = true;
      clearInflight();
      entry.state = 'error';
      entry.error = `远程主机档案不存在:${hostId}`;
      client.end();
      reject(new Error(entry.error));
      return;
    }
    if (stored.hostKeyFingerprint === undefined) {
      this.store.update(hostId, { hostKeyFingerprint: seenFingerprint });
    } else if (stored.hostKeyFingerprint !== seenFingerprint) {
      const tofuMsg = `SSH host key 指纹变化,拒绝连接:主机 ${current.name} 的指纹由 ${stored.hostKeyFingerprint} 变为 ${seenFingerprint}`;
      settled = true;
      stage('err', tofuMsg);
      clearInflight();
      entry.state = 'error';
      entry.error = tofuMsg;
      client.end();
      reject(new Error(`${tofuMsg}(若确为主机重装/换 key,请删除档案 hostKeyFingerprint 后重试)`));
      return;
    }

    // SSH 链路全通(TOFU 过):环境准备阶段交 launcher(部署器:探测/自动安装/部署)
    stage('ok', 'SSH 连接与认证成功');

    // channel 落成:launcher 缝(Task 4 部署器)优先,缺省裸 exec/sftp 面;阶段事件推入台账
    // +广播(2026-12-08 用户裁定「点击测试连接有一个过程显示各个阶段测试结果,从上到下显示」)
    let channel: RemoteChannel;
    try {
      channel = this.opts.launcher !== undefined
        ? await this.opts.launcher(client, { onStage: (level, msg) => stage(level, msg) })
        : this.rawChannelFrom(client);
    } catch (e) {
      settled = true;
      stage('err', e instanceof Error ? e.message : String(e));
      clearInflight();
      entry.state = 'error';
      entry.error = `远程通道初始化失败:${e instanceof Error ? e.message : String(e)}`;
      client.end();
      reject(new Error(entry.error));
      return;
    }
    if (this.closed) {
      abortNow('连接池已关闭,中止在途建连'); // launcher 异步缝返回时池已关:同样不许落座
      return;
    }

    settled = true;
    clearInflight();
    entry.client = client;
    entry.channel = channel;
    entry.retryAttempt = 0;
    entry.state = 'ready';
    // 连成就绪:初始化终态行(残留 run 行停在此处即「最后一步完成」的观感)+错误文本清账+广播
    for (const s of entry.stages) if (s.level === 'run') s.level = 'ok';
    stage('ok', '远程环境就绪');
    entry.error = undefined;
    // 通道级死亡监视(Task 10 自愈③):server 进程死亡(ssh 连接仍活)——协议会话断链经 onLost
    // 回传,先 end Client(onConnectionLost 只拆账本不 end Client:正常断线路径 Client 已死无需
    // end,这里是补刀防「通道死而 Client 活」漏一条池外活连接),再走既有断线重连(退避→launcher
    // 重拉)。client 闭包即本 attempt 的 Client——重连后旧回调对旧 Client 早退(entry.client 已换)
    channel.onLost?.((err) => {
      try { client.end(); } catch { /* 已断 */ }
      this.onConnectionLost(hostId, err, client);
    });
    this.startPing(hostId, entry);
    resolve(channel);
  }

  private connectConfig(host: RemoteHost, hostVerifier: (key: Buffer) => boolean): ssh2.ConnectConfig {
    // host 字段:`user@hostname` 或 ~/.ssh/config 别名(无 @ 时 username 即别名原样)
    const at = host.host.lastIndexOf('@');
    const username = at > 0 ? host.host.slice(0, at) : host.host;
    const hostname = at > 0 ? host.host.slice(at + 1) : host.host;
    const config: ssh2.ConnectConfig = {
      host: hostname,
      port: host.port ?? 22,
      username,
      keepaliveInterval: this.opts.keepaliveIntervalMs,
      keepaliveCountMax: this.opts.keepaliveCountMax,
      readyTimeout: this.opts.readyTimeoutMs,
      hostVerifier,
    };
    switch (host.auth) {
      case 'password': {
        config.password = host.password ?? '';
        config.tryKeyboard = true; // keyboard-interactive 自动回退(spec §4;事件处理器在 attemptConnect 挂)
        break;
      }
      case 'key': {
        if (host.keyPath === undefined || host.keyPath === '') {
          throw new Error(`主机档案 auth=key 但 keyPath 缺失:${host.name}(${host.id})`);
        }
        try {
          config.privateKey = fs.readFileSync(host.keyPath, 'utf8');
        } catch (e) {
          throw new Error(`读取私钥失败(${host.keyPath}):${e instanceof Error ? e.message : String(e)}`);
        }
        if (host.keyPassphrase !== undefined) config.passphrase = host.keyPassphrase;
        break;
      }
      case 'agent': {
        // SSH_AUTH_SOCK;win32 缺省时 ssh2 自行探 Pageant/OpenSSH 命名管道
        config.agent = process.env['SSH_AUTH_SOCK'];
        break;
      }
    }
    return config;
  }

  private rawChannelFrom(client: ssh2.Client): RemoteChannel {
    return new RawChannel(client, this.opts);
  }

  /** 已建连接的断链处理:拆 channel;仍有引用 → 退避重连(spec §4:1s 起 30s 封顶),
   *  无引用 → 归 idle(下次 ensure 现连)。 */
  private onConnectionLost(hostId: string, err: Error, client: ssh2.Client): void {
    const entry = this.entries.get(hostId);
    if (entry === undefined || entry.client !== client || this.closed) return;
    entry.client = undefined;
    entry.channel?.close();
    entry.channel = undefined;
    entry.error = err.message;
    this.stopPing(entry); // 心跳随通道终结(重连 ready 后 startPing 重挂,fails 计数一并归零)
    if (entry.refs > 0) {
      entry.state = 'connecting';
      this.scheduleRetry(hostId, entry);
    } else {
      entry.state = 'idle';
    }
  }

  /**
   * 通道级心跳(Task 10 ②,T6 登记项清偿):ready 通道每 pingIntervalMs 发一次协议 ping,
   * 连续 2 次失败判死——end Client 后走既有断线重连(onConnectionLost→退避→launcher 重拉)。
   * 成功即清零失败计数(「连续」语义);裸通道(无 ping 面)与 0/负间隔配置自动空转。
   */
  private startPing(hostId: string, entry: PoolEntry): void {
    this.stopPing(entry);
    if (this.opts.pingIntervalMs <= 0) return;
    let fails = 0;
    entry.pingTimer = setInterval(() => {
      const ch = entry.channel;
      const client = entry.client;
      if (ch === undefined || client === undefined || entry.state !== 'ready' || this.closed) return;
      if (ch.ping === undefined) return; // 裸通道:连接级活性由 ssh2 keepalive 兜,无协议 ping 面
      void ch.ping().then(
        () => { fails = 0; },
        (e: unknown) => {
          if (this.closed || entry.state !== 'ready' || entry.client !== client) return;
          fails += 1;
          if (fails >= 2) {
            try { client.end(); } catch { /* 已断 */ }
            this.onConnectionLost(hostId, new Error(`远程通道心跳连续 ${fails} 次无响应,判定连接死亡:${e instanceof Error ? e.message : String(e)}`), client);
          }
        },
      );
    }, this.opts.pingIntervalMs);
    entry.pingTimer.unref?.();
  }

  /** 心跳摘除(拆线/断线共用;幂等) */
  private stopPing(entry: PoolEntry): void {
    if (entry.pingTimer !== undefined) {
      clearInterval(entry.pingTimer);
      entry.pingTimer = undefined;
    }
  }

  private scheduleRetry(hostId: string, entry: PoolEntry): void {
    if (entry.retryTimer !== undefined) clearTimeout(entry.retryTimer);
    const delay = Math.min(this.opts.retryBaseMs * 2 ** entry.retryAttempt, this.opts.retryMaxMs);
    entry.retryAttempt++;
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = undefined;
      if (this.closed || entry.refs <= 0) return;
      this.connectEntry(hostId, entry).catch(() => {
        // 失败:connectEntry 已置 error;仍有引用则继续退避,否则落 error 态
        if (!this.closed && entry.refs > 0) this.scheduleRetry(hostId, entry);
      });
    }, delay);
    entry.retryTimer.unref?.();
  }

  private teardownEntry(hostId: string): void {
    const entry = this.entries.get(hostId);
    if (entry === undefined) return;
    if (entry.idleTimer !== undefined) clearTimeout(entry.idleTimer);
    if (entry.retryTimer !== undefined) clearTimeout(entry.retryTimer);
    entry.idleTimer = undefined;
    entry.retryTimer = undefined;
    this.stopPing(entry);
    entry.channel?.close();
    entry.channel = undefined;
    if (entry.client !== undefined) {
      const client = entry.client;
      entry.client = undefined;
      client.end();
    }
    // 在途建连同席收口(I-1):同步拒绝在途 attempt(不依赖 socket 事件回环)+ end 未落成的
    // Client——否则 close() 后握手仍会成功并悬挂一条无人管的外连
    if (entry.connectingAbort !== undefined) {
      const abort = entry.connectingAbort;
      entry.connectingAbort = undefined;
      abort('连接池已关闭,中止在途建连');
    }
    if (entry.connectingClient !== undefined) {
      const pending = entry.connectingClient;
      entry.connectingClient = undefined;
      pending.end();
    }
    entry.state = 'idle';
    entry.error = undefined;
    entry.retryAttempt = 0;
  }
}
