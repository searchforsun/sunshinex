import * as pty from 'node-pty';
import type { IPty } from 'node-pty';
import { isRemoteRoot } from '../config/root-scheme';
import type { PtyStreamHandle } from './remote/connection-pool';

/**
 * 通用 pty 会话管理（G8b 终端目录 T2）：daemon 终端路由的进程面单点——spawn 建条目、
 * 64KB 环形缓冲供 WS 重放（T3 专用重放帧消费）、resize/write 直通、kill 幂等、
 * `killAllFor(owner)` 供 daemon dispose/teardown 按会话锚批量清杀（防孤儿 conpty）。
 * 本层零 daemon 依赖：纯进程管理，id/owner 均由调用方（daemon）铸造与解释。
 * Task 10（spec 2026-11-24 远程工作区 SSH §4/§8）增远程分支：cwd=`ssh://` 形态经 daemon
 * 注入的 remotePtyFactory 产 PtyStreamHandle（池 ready 通道 openPty），由 SshPtySession
 * 包装为同一 PtySession 面——owner/replay/回收（killAllFor/replaysFor/注销）逻辑全复用
 * 现行注册表；replay 语义不变（环形/回种/CPR 防线外提 PtySessionBase 基类两实现共用）。
 * `bash -lc 'cd <path> && exec bash -i'` 命令形态落在 openPty 实现面（connection-pool,
 * 与 server 拉起同 bash 前提），本层不感知命令细节。
 */

/** spawn 入参（daemon 传入；`owner` 为 daemon 会话 id——killAllFor 的清杀锚） */
interface PtySpawnOptions {
  readonly file: string; readonly args: readonly string[];
  readonly cwd: string; readonly cols: number; readonly rows: number;
  readonly owner: string;                      // 会话 id(daemon 传入)——killAllFor 锚
  readonly env?: Readonly<Record<string, string>>;
  readonly seed?: string;                      // 回种历史(2026-11-07 回放落盘——滚动区跨 daemon 视觉连续)
}

/** 会话句柄（T3 消费面；onExit 触发后条目自动注销——has→false，句柄自身仍可安全调用） */
interface PtySession {
  readonly id: string;
  write(data: string): void;                   // UTF-8 直写(输入链)
  resize(cols: number, rows: number): void;
  kill(): void;
  replay(): string;                            // 回种历史 + 环形缓冲尾部(UTF-8 文本,各 ≤ RING_LIMIT chars)
  onData(cb: (data: string) => void): void;
  onExit(cb: (code: number) => void): void;    // 触发后自动注销条目(has→false)
}

/** 重放环形缓冲上限（chars）：终端回滚即够用，超限即丢头保尾 */
export const RING_LIMIT = 65536;

/**
 * 远程 pty 工厂（daemon 注入，Task 10 控制器裁定 remotePtyFactory）：cwd=`ssh://` 形态 →
 * 池 ready 通道 openPty 产 PtyStreamHandle。dims 第二参把初始窗面送进 openPty（shell pty
 * 请求必带 cols/rows；cwd 单参表达不了——对简报 `remotePtyFactory(cwd)` 的最小扩形）。
 */
export type RemotePtyFactory = (cwd: string, dims: { cols: number; rows: number }) => Promise<PtyStreamHandle>;

/**
 * win32 收口所需的 node-pty 1.1.0 内部形（仅 ConPTY 收口用，全部可选——内部结构变更时
 * 自动退化为 no-op 而非崩溃；非 win32 平台不触达）
 */
interface WinPtyAgentInternals {
  readonly _inSocket?: { destroy?: () => void };
  readonly _conoutSocketWorker?: { dispose?: () => void };
}

/**
 * PtySession 数据面基类（Task 10 从 PtySessionImpl 外提）：环形回放/回种历史/CPR ESC[6n
 * 应答防线/订阅回调/exit 注销编排——本地 node-pty 与远程 ssh2 channel 两实现共用一套，
 * replay 语义逐字节同（T10「replay 语义不变——数据流同接口」裁定）。子类只供三个传输触点
 * （doWrite/doResize/doKill）与两个事件入口（pump=输出块、finish=退出码）。
 */
abstract class PtySessionBase implements PtySession {
  readonly id: string;
  private ring = '';
  /** 回种历史与实时环分存:新壳输出(ConPTY 每次 resize 整屏重绘)只挤实时环,不挤掉历史 */
  private readonly history: string;
  /** 光标位置查询(DSR 6)已被终端应答:此后回放剥掉 ESC[6n——否则每次重连 xterm 都再答一次,
   *  应答串作为输入落进 shell 提示行(乱码 ^[[5;1R) */
  private cprAnswered = false;
  private cprFallback: ReturnType<typeof setTimeout> | undefined;
  private readonly dataCbs: Array<(data: string) => void> = [];
  private readonly exitCbs: Array<(code: number) => void> = [];
  private exited = false;
  private killedByUs = false;

  constructor(id: string, private readonly unregister: () => void, rows: number, seed = '') {
    this.id = id;
    this.history = seed === '' ? '' : `${seed.slice(-RING_LIMIT)}\r\n`;
    if (this.history !== '') {
      // 续屏 shell 以 inherit cursor 启动(见 PtySessionImpl):首帧 ESC[6n 等终端报光标位置才开始输出。
      // 终端迟迟不连/不答则 shell 永挂——兜底按「光标在末行」代答
      this.cprFallback = setTimeout(() => {
        if (!this.cprAnswered && !this.exited) this.doWrite(`\x1b[${rows};1R`);
      }, 5000);
    }
  }

  /** 输出块入口（传输层 data 事件）：环形缓冲 + 订阅分发 */
  protected pump(data: string): void {
    this.ring += data;
    if (this.ring.length > RING_LIMIT) this.ring = this.ring.slice(-RING_LIMIT);
    for (const cb of this.dataCbs) cb(data);
  }

  /** 退出单点：注销先行（订阅者内 has 已→false）→ 订阅回放 → 传输层收尾钩子 */
  protected finish(exitCode: number): void {
    if (this.exited) return;                   // 双发兜底(exit 事件仅一次,防御性)
    this.exited = true;
    if (this.cprFallback !== undefined) clearTimeout(this.cprFallback);
    this.unregister();
    for (const cb of this.exitCbs) cb(exitCode);
    this.onExited();
  }

  /** 退出后传输层收尾钩子（本地=win32 ConPTY 补刀；远程=无） */
  protected onExited(): void {}

  /** kill 已标记（本地 ConPTY 收口分支判据：kill 路径 node-pty 自会 dispose） */
  protected get wasKilledByUs(): boolean {
    return this.killedByUs;
  }

  write(data: string): void {
    if (this.exited) return;                   // 死会话静默：写已毁 socket 会炸出流错误
    if (!this.cprAnswered && /\x1b\[\d+;\d+R/.test(data)) {
      this.cprAnswered = true;
      if (this.cprFallback !== undefined) clearTimeout(this.cprFallback);
    }
    this.doWrite(data);
  }

  resize(cols: number, rows: number): void {
    if (this.exited) return;                   // 已退出的传输层 resize 会 throw(本地 agent 守卫)
    this.doResize(cols, rows);
  }

  kill(): void {
    if (this.exited || this.killedByUs) return; // 幂等（重复 kill/kill 后 exit 双触达均静默）
    this.killedByUs = true;
    this.unregister();                         // 同步摘条目：killAllFor 后 size 即归零（不等 exit 事件）
    this.doKill();                             // exit 事件仍会异步送达 onExit 订阅者
  }

  replay(): string {
    const text = this.history + this.ring;
    return this.cprAnswered ? text.replaceAll('\x1b[6n', '') : text;
  }

  onData(cb: (data: string) => void): void {
    this.dataCbs.push(cb);
  }

  onExit(cb: (code: number) => void): void {
    this.exitCbs.push(cb);
  }

  protected abstract doWrite(data: string): void;
  protected abstract doResize(cols: number, rows: number): void;
  protected abstract doKill(): void;
}

/** PtySession 本地实现：node-pty 进程面（环形/CPR/订阅面在基类） */
class PtySessionImpl extends PtySessionBase {
  constructor(id: string, private readonly proc: IPty, unregister: () => void, seed = '') {
    super(id, unregister, proc.rows, seed);
    proc.onData((data) => this.pump(data));
    proc.onExit(({ exitCode }) => this.finish(exitCode));
  }

  protected doWrite(data: string): void {
    this.proc.write(data);
  }

  protected doResize(cols: number, rows: number): void {
    if (cols === this.proc.cols && rows === this.proc.rows) return; // 同尺寸不转发:ConPTY 每次 resize 整屏重绘
    this.proc.resize(cols, rows);
  }

  protected doKill(): void {
    this.proc.kill();
  }

  /**
   * win32 ConPTY 收口（防事件循环滞留）：node-pty 1.1.0 自然退出路径只毁 outSocket
   * （约 1s flush 延迟后），conout worker 线程（常驻 named-pipe server）与 inSocket 从不
   * 释放——进程会永挂（G8b-T1 冒烟 exit 124 即此因）。kill 路径 node-pty 自会 dispose，
   * 故仅在自然退出（!killedByUs）时补刀：destroy inSocket + dispose conout worker
   * （后者 1s drain 后 worker.terminate()）。全部走可选内部形：探测不到即跳过。
   */
  protected override onExited(): void {
    if (process.platform !== 'win32' || this.wasKilledByUs) return;
    try {
      const agent = (this.proc as unknown as { _agent?: WinPtyAgentInternals })._agent;
      agent?._inSocket?.destroy?.();
      agent?._conoutSocketWorker?.dispose?.();
    } catch {
      // 收口尽力而为：失败不反噬 exit 通知链
    }
  }
}

/**
 * PtySession 远程实现（Task 10）：包装 PtyStreamHandle（池 ready 通道 openPty 产物——ssh2
 * exec 带 `{pty:true, term:'xterm-256color'}` 通道跑 `bash -lc 'cd <path> && exec bash -i'`，
 * 命令形态见 connection-pool.openPty）。六面桥接：channel 'data' → pump（环形回放/订阅）；
 * write → channel.write；resize → handle.resize（channel.setWindow）；kill → handle.kill
 * （SIGKILL+关通道兜底；幂等/注销由基类承担）；exit → handle.exited 落定即 finish——通道
 * close 未带 exit 时 exitCode=null 按 0 报（GUI 只判「退场」，语义与本地 shell 自然退出一致）。
 */
export class SshPtySession extends PtySessionBase {
  constructor(id: string, private readonly handle: PtyStreamHandle, unregister: () => void, rows: number, seed = '') {
    super(id, unregister, rows, seed);
    handle.channel.on('data', (c: Buffer | string) => this.pump(typeof c === 'string' ? c : c.toString('utf8')));
    void handle.exited.then((r) => this.finish(r.exitCode ?? 0));
  }

  protected doWrite(data: string): void {
    try {
      this.handle.channel.write(data);
    } catch {
      /* 通道已死：exited 落定前的窄竞态窗，静默（基类 finish 随 exited promise 送达） */
    }
  }

  protected doResize(cols: number, rows: number): void {
    this.handle.resize(cols, rows);
  }

  protected doKill(): void {
    this.handle.kill();
  }
}

/** pty 会话注册表：id → 会话；条目内联 owner 供 killAllFor 反查 */
interface PtyEntry {
  readonly owner: string;
  readonly session: PtySession;                // 本地/远程两实现同一面（Task 10 收窄为接口）
}

/** PtyManager：daemon 持有的 pty 总注册表（spawn/get/ownerOf/has/kill/killAllFor/size） */
export class PtyManager {
  private readonly sessions = new Map<string, PtyEntry>();
  private remotePtyFactory: RemotePtyFactory | undefined;

  /** 注入/撤销远程 pty 工厂（daemon 构造期一行；测试假 handle 同缝——handlers 不 import 池单例） */
  setRemotePtyFactory(fn: RemotePtyFactory | undefined): void {
    this.remotePtyFactory = fn;
  }

  /**
   * spawn 真进程建条目；id 撞名 throw（不先建进程，防泄漏）。cwd=`ssh://` 远程形态走注入
   * 工厂（Task 10）：openPty 是异步面，本方法整 async（本地分支多一次微任务 await，行为
   * 不变）；工厂缺席/未连接/通道 openPty 失败 throw 中文错——调用方（allocPty）catch 转 400。
   */
  async spawn(id: string, opts: PtySpawnOptions): Promise<PtySession> {
    if (this.sessions.has(id)) throw new Error(`pty id exists: ${id}`);
    if (isRemoteRoot(opts.cwd)) {
      if (this.remotePtyFactory === undefined) {
        throw new Error('远程终端面未装配:当前守护进程不支持远程目录终端');
      }
      const handle = await this.remotePtyFactory(opts.cwd, { cols: opts.cols, rows: opts.rows });
      // 工厂在途窗的撞名兜底：同 id 二次 spawn 已在途——弃 handle（关通道防孤儿）再报撞名
      if (this.sessions.has(id)) {
        try { handle.kill(); } catch { /* 已断 */ }
        throw new Error(`pty id exists: ${id}`);
      }
      const session = new SshPtySession(id, handle, () => { this.sessions.delete(id); }, opts.rows, opts.seed);
      this.sessions.set(id, { owner: opts.owner, session });
      return session;
    }
    const proc = pty.spawn(opts.file, [...opts.args], {
      cwd: opts.cwd,
      cols: opts.cols,
      rows: opts.rows,
      name: 'xterm-256color',                  // xterm.js 前端对齐(T7);win32 仅装饰,unix 注入 TERM
      env: opts.env ? { ...opts.env } : undefined,
      // 续屏(有回种历史):ConPTY 缺省启动即清屏(ESC[2J)占满视口,历史被整屏推走=重启后「像没恢复」;
      // inherit cursor 改为先问终端光标位置,从历史末尾接着输出(VS Code 恢复终端同法)
      ...(opts.seed !== undefined && opts.seed !== '' ? { conptyInheritCursor: true } : {}),
    });
    const session = new PtySessionImpl(id, proc, () => { this.sessions.delete(id); }, opts.seed);
    this.sessions.set(id, { owner: opts.owner, session });
    return session;
  }

  get(id: string): PtySession | undefined {
    return this.sessions.get(id)?.session;
  }

  /** owner 反查（G8e-T4 daemon ptyId↔会话归属校验面）：条目在 → owner（daemon 会话 id）；
   *  不在/已注销 → undefined。只读不杀——跨会话误删/误连的判归在 daemon 路由层收口 */
  ownerOf(id: string): string | undefined {
    return this.sessions.get(id)?.owner;
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  /** owner 名下全部条目的回放文本(2026-11-07 回放落盘):daemon teardown 前逐条收存 */
  replaysFor(owner: string): Array<{ id: string; text: string }> {
    return this.collectReplays((e) => e.owner === owner);
  }

  /** 全部条目的回放文本(不分 owner):周期落盘与 teardown 首步全量收存——含 App 级(@app)草稿终端 */
  allReplays(): Array<{ id: string; text: string }> {
    return this.collectReplays();
  }

  /** 回放收集单点(2026-11-07 收敛——replaysFor/allReplays 同一遍历两份手写,只差 owner 过滤谓词) */
  private collectReplays(filter?: (e: { owner: string }) => boolean): Array<{ id: string; text: string }> {
    const out: Array<{ id: string; text: string }> = [];
    for (const [id, e] of this.sessions) if (filter === undefined || filter(e)) out.push({ id, text: e.session.replay() });
    return out;
  }

  kill(id: string): void {
    this.sessions.get(id)?.session.kill();     // 无此 id 静默(幂等)
  }

  /** 该 owner（daemon 会话）全部 kill——dispose/teardown 消费；条目随 kill 同步摘除，exit 事件异步送达订阅者 */
  killAllFor(owner: string): void {
    for (const entry of this.sessions.values()) {
      if (entry.owner === owner) entry.session.kill();
    }
  }

  /** 活跃条目数（测试断言清杀净） */
  get size(): number {
    return this.sessions.size;
  }
}
