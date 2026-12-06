/**
 * sunx-remote 协议会话(Task 6,spec 2026-11-24 远程工作区 SSH §6):包住「拉起的远程 server exec
 * 通道 stdio」,把 JSON-lines 帧协议(JUST protocol.ts 编解码单点)整理成 daemon 侧的请求-响应 +
 * exec 事件总线——launcher(src/serve/remote/launcher.ts)以它产出 RemoteChannel 的 exec 三方法。
 * 双端形态同构:stdio 源可以是 ssh2 exec 裸通道(生产),也可以是本进程子进程 pipe(测试 ⑤ 裁定:
 * 「假 ssh2 Client 壳+真协议会话两端都在进程内」,spawn 真 node main.js 对接本类,跳过 ssh2 层)。
 * 裁定(控制器 2026-12-04 任务 6 要点逐条):
 * - **hello 超时 10s**:server 启动首行 hello 帧;超时/校验不符(protocol ≠ PROTOCOL_VERSION、
 *   version ≠ 期望部署版本)即明确报错拒建(简报「hello 校验不符→明确报错」)。
 * - **res 超时**:请求(id→settle map)挂 resTimeoutMs 计时(缺省 30s),超时仅拒该请求并记诊断,
 *   不整体拆链——迟到 res 按 map miss 丢弃(防复用旧 id 误配对;id 单调自增不复用)。
 * - **stdin end / 通道 close → 全部在途请求 reject(中文错误「远程连接已断开」)+ 事件总线清**
 *   (含未决 execWait 一并 reject;连接断即协议面全灭,与 server「生命周期挂连接」对偶)。
 * - **exec.data 容忍 exit 后尾帧裁定**:execWait 在收到 exec.exit 后 settle 并摘事件订阅,此后同
 *   execId 的 data 帧静默丢弃(server 侧 exit 帧后仍可能有个别尾随 data 帧在管道里)。
 * - **execStart→execWait 间隙的流不丢**:间隙到达的 data 块按 execId 暂留,execWait 先回放再挂
 *   实况(池 RawChannel 同语义);exit 先于 wait 到达的,留尾部留痕供迟到 wait 回放(I-2 同款
 *   bounded retention:记录 256 条封顶、留痕 64KB 截尾)。
 * - **登录 shell 噪音防线(hello 前)**:拉起命令是 bash -lc 登录 shell(继承用户 PATH,spec §5),
 *   /etc/profile、~/.bash_profile 的 stdout 输出(banner/new mail/nvm 警告)会排在 server hello
 *   之前——部署器探测面已有同型问题(审查 I-1,SUNX_HOME= marker 防线)。本类在 hello 落地前对
 *   非 JSON 行按噪音忽略(记诊断),hello 之后协议流归 server 独占,恢复 FrameParser 严格语义
 *   (坏 JSON/超限 → 整体 fail 拆链,T2 裁定:解析器抛后不可续)。
 * - exec 通道禁 PTY 由拉起方保证(本类不感知通道来源);SUNSHINEX_REMOTE_VERSION 期望版本由
 *   launcher 传入(与部署 manifest 同源),hello.version 不符即拒——部署与拉起版本漂移防线。
 */
import { encodeFrame, FrameParser, PROTOCOL_VERSION, type RemoteEvtFrame, type RemoteFrame, type RemoteHelloFrame, type RemoteResFrame } from './protocol';

/** 协议会话挂载的 stdio 双工面:stdin 写帧、stdout 读帧、end 收口。ssh2 ClientChannel 与
 *  child_process 子进程 pipe 均天然满足(前者 end=拆通道,后者 end=stdin EOF → server 自杀)。 */
export interface ProtocolDuplex {
  stdin: NodeJS.WritableStream;
  stdout: NodeJS.ReadableStream;
  /** 收口:关 stdin / 拆通道(幂等,已断时调用无害) */
  end(): void;
}

export interface ProtocolSessionOpts {
  /** hello 等待上限(裁定:10s);缺省 10000 */
  helloTimeoutMs?: number;
  /** 单请求 res 等待上限;缺省 30000(超时只拒该请求,不拆链,见头注) */
  resTimeoutMs?: number;
  /** 期望 server 版本(hello.version 校验;缺席=不校验版本,仅校验 protocol)——launcher 传部署 manifest 版本 */
  expectedVersion?: string;
  /** 诊断行出口(server stderr 直透/噪音行/超时记录);缺省丢弃 */
  onDiagnostics?: (line: string) => void;
  /** 通道死亡回传(Task 10 自愈③):teardown(任何原因:stdin end/通道 close/协议解析失败/
   *  主动 close)即回调 err——launcher 经此把断链转接给池 onLost 监视面(既有断线重连)。
   *  主动 close 也触发:池拆线路径 onConnectionLost 由 closed 标志/条目比对天然去重,无害 */
  onBroken?: (err: Error) => void;
}

/** exec 流面(通道 RawChannel 对齐:onStream(stream, chunk))。 */
export type ExecStreamFn = (stream: 'stdout' | 'stderr', chunk: string) => void;

/** exec 通道记录(execId → 记录):waiter 集 + 间隙缓冲 + 终值(I-2 bounded retention 同款)。 */
interface ExecRecord {
  id: string;
  chunks: Array<{ stream: 'stdout' | 'stderr'; chunk: string }>;
  chunkBytes: number;
  liveWaiters: Set<ExecStreamFn>;
  waitCbs: Array<{ ok: (r: { exitCode: number; aborted?: boolean }) => void; no: (e: Error) => void }>;
  settled?: { exitCode: number; aborted?: boolean };
}

/** 已终结记录保留上限(池 RawChannel EXEC_RETENTION_MAX 同值):迟到 execWait 得「未知 execId」。 */
const EXEC_RETENTION_MAX = 256;
/** 间隙缓冲字节上限:超出丢最老(防 execStart→execWait 间隙被巨量输出撑爆;正常消费间隙为微任务级)。 */
const EXEC_BUFFER_MAX_BYTES = 1024 * 1024;
/** 已终结记录留痕截尾(池同值约 64KB)。 */
const EXEC_TAIL_BYTES = 64 * 1024;

export class ProtocolSession {
  private readonly helloTimeoutMs: number;
  private readonly resTimeoutMs: number;
  private readonly expectedVersion?: string;
  private readonly onDiag: (line: string) => void;
  private readonly onBroken?: (err: Error) => void;
  private closed = false;
  private buf = '';
  /** 噪音窗(hello 前)开关:hello 落地即转严格解析(FrameParser 接管残余缓冲) */
  private strict = false;
  private strictParser: FrameParser | undefined;
  private helloWaiter?: { ok: (h: RemoteHelloFrame) => void; no: (e: Error) => void; timer: NodeJS.Timeout | undefined };
  private reqSeq = 0;
  private readonly reqs = new Map<string, { method: string; ok: (result: unknown) => void; no: (e: Error) => void; timer?: NodeJS.Timeout }>();
  private readonly execs = new Map<string, ExecRecord>();

  constructor(private readonly duplex: ProtocolDuplex, opts: ProtocolSessionOpts = {}) {
    this.helloTimeoutMs = opts.helloTimeoutMs ?? 10_000;
    this.resTimeoutMs = opts.resTimeoutMs ?? 30_000;
    this.expectedVersion = opts.expectedVersion;
    this.onDiag = opts.onDiagnostics ?? (() => {});
    this.onBroken = opts.onBroken;
    duplex.stdout.on('data', (c: Buffer | string) => this.feed(typeof c === 'string' ? c : c.toString('utf8')));
    // 断链双事件(ssh2 通道发 close;子进程 pipe 发 end+close):幂等 teardown
    duplex.stdout.on('end', () => this.teardown());
    duplex.stdout.on('close', () => this.teardown());
  }

  /** 握手:等 server 首行 hello 并校验(protocol 恒校验;expectedVersion 在场则版本同校)。
   *  校验不符/超时即抛(Error,中文明确文案),调用方(launcher)须拆链重试。 */
  handshake(): Promise<RemoteHelloFrame> {
    if (this.closed) return Promise.reject(new Error('远程连接已断开'));
    // 二次调用防孤儿 waiter(审查 I-1):握手在途再调即拒——hello 单帧语义,第二个 waiter 永无
    // 交付源,悬挂即泄漏
    if (this.helloWaiter !== undefined) {
      return Promise.reject(new Error('远程 server 握手已在途:请等待当前握手收束(成功或超时)后再试'));
    }
    return new Promise((ok, no) => {
      const w = { ok, no, timer: undefined as NodeJS.Timeout | undefined };
      w.timer = setTimeout(() => {
        if (this.helloWaiter === w) this.helloWaiter = undefined;
        const e = new Error(`远程 server 握手超时(${Math.round(this.helloTimeoutMs / 1000)} 秒):server 未在限时内报告 hello 帧,请检查远程 node 环境与部署状态后重试`);
        no(e);
        // 超时即收口(审查 I-1):hello 未立=协议面未立,半开会话(dispatch 窗仍开)是孤儿资源
        this.teardown(e);
      }, this.helloTimeoutMs);
      w.timer.unref?.();
      this.helloWaiter = w;
    });
  }

  /** 发一帧请求并等对应 res(按 id 配对)。超时只拒本请求(头注);连接断按「远程连接已断开」拒。 */
  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('远程连接已断开'));
    const id = `r-${++this.reqSeq}`;
    return new Promise((ok, no) => {
      const entry = { method, ok, no, timer: undefined as NodeJS.Timeout | undefined };
      entry.timer = setTimeout(() => {
        if (this.reqs.get(id) !== entry) return;
        this.reqs.delete(id);
        this.onDiag(`[sunx-remote] 请求 ${method}(${id}) 响应超时(${Math.round(this.resTimeoutMs / 1000)} 秒)`);
        no(new Error(`远程请求超时:${method}(${Math.round(this.resTimeoutMs / 1000)} 秒无响应)`));
      }, this.resTimeoutMs);
      entry.timer.unref?.();
      this.reqs.set(id, entry);
      try {
        this.duplex.stdin.write(encodeFrame({ id, kind: 'req', method, params }));
      } catch (e) {
        if (this.reqs.get(id) === entry) {
          this.reqs.delete(id);
          if (entry.timer !== undefined) clearTimeout(entry.timer);
        }
        no(new Error(`远程连接已断开:${e instanceof Error ? e.message : String(e)}`));
      }
    });
  }

  /** 协议 exec.start:回 {execId}(server 校验参数;res ok=false 抛其 error 文案)。 */
  async execStart(params: { cmd: string; cwd: string; env?: Record<string, string>; timeoutMs?: number }): Promise<{ execId: string }> {
    const r = await this.request('exec.start', params) as { execId?: unknown };
    if (r === null || typeof r !== 'object' || typeof r.execId !== 'string' || r.execId.length === 0) {
      throw new Error(`远程 exec.start 响应不合法:缺少 execId`);
    }
    return { execId: r.execId };
  }

  /** 协议 exec 事件面等待:exit 即 settle 并摘订阅(裁定:此后同 execId 的 data 尾帧静默丢弃)。 */
  execWait(execId: string, onStream?: ExecStreamFn): Promise<{ exitCode: number; aborted?: boolean }> {
    const rec = this.execs.get(execId);
    // 未知 execId 统一 reject 形态(审查 I-2):本类方法面恒 async 契约(Promise),同步 throw 会把
    // 失败从 await 链搬到调用栈,调用方 rejects 断言/错误路径收不到
    if (rec === undefined) return Promise.reject(new Error(`未知 execId:${execId}`));
    if (rec.settled !== undefined) {
      // 迟到的 execWait:回放尾部留痕(首播即弃)后回终值(RawChannel 同语义)
      if (onStream !== undefined) {
        for (const c of rec.chunks) onStream(c.stream, c.chunk);
        rec.chunks = [];
        rec.chunkBytes = 0;
      }
      return Promise.resolve(rec.settled);
    }
    return new Promise((ok, no) => {
      rec.waitCbs.push({ ok, no });
      // 回放 execStart→execWait 间隙已到的块,再挂实况(保序不重不漏)
      if (onStream !== undefined) {
        for (const c of rec.chunks) onStream(c.stream, c.chunk);
        rec.chunks = [];
        rec.chunkBytes = 0;
        rec.liveWaiters.add(onStream);
      }
    });
  }

  /** 协议 exec.kill:未知/已终结 execId 由 server 幂等回 {},直通 resolve。 */
  async execKill(execId: string, signal?: string): Promise<void> {
    await this.request('exec.kill', { execId, ...(signal !== undefined ? { signal } : {}) });
  }

  /** 主动收口(launcher close / 池拆链):拒绝全部在途请求与未决 wait,关 stdin。 */
  close(): void {
    this.teardown();
    try {
      this.duplex.end();
    } catch {
      /* 通道已断,end 失败无害 */
    }
  }

  /* ---------- 内部 ---------- */

  /** stdout 块入栈:噪音窗(hello 前)宽松,严格窗(FrameParser)抛即整体 fail 拆链(T2 裁定)。 */
  private feed(chunk: string): void {
    if (this.closed) return;
    if (this.strict) {
      let frames: RemoteFrame[];
      try {
        frames = this.strictParser!.push(chunk);
      } catch (e) {
        this.onDiag(`[sunx-remote] 协议解析失败,整体 fail 拆链:${e instanceof Error ? e.message : String(e)}`);
        this.teardown(new Error(`远程协议帧解析失败,连接不可续:${e instanceof Error ? e.message : String(e)}`));
        return;
      }
      for (const f of frames) this.dispatch(f);
      return;
    }
    // 噪音窗:逐行尝试解析;非 JSON 行=登录 shell profile 噪音,忽略并记诊断(头注裁定)
    this.buf += chunk;
    let nl = this.buf.indexOf('\n');
    while (nl >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      let frame: RemoteFrame | undefined;
      try {
        frame = JSON.parse(line) as RemoteFrame;
      } catch {
        this.onDiag(`[sunx-remote] 登录 shell 噪音行(hello 前),已忽略:${line.slice(0, 120)}`);
      }
      if (frame !== undefined && frame.kind === 'hello') {
        // 残余缓冲(hello 与后续帧同块到达)先交严格解析器(enterStrict 内排空并分发),再交付 hello
        this.enterStrict();
        this.deliverHello(frame);
        return;
      }
      if (frame !== undefined) {
        // 合法 JSON 但非 hello(审查 M-2):server 不该在握手前发帧——记诊断可辨(丢帧静默会伪装成
        // 「hello 超时」),不中断握手等待
        this.onDiag(`[sunx-remote] hello 前收到非 hello 帧(kind=${(frame as { kind?: string }).kind}),已忽略`);
      }
      nl = this.buf.indexOf('\n');
    }
    // 未分界残余超限即拆(与 FrameParser 同防线:防无界行内存膨胀)
    if (Buffer.byteLength(this.buf, 'utf8') > 1024 * 1024) {
      this.teardown(new Error('远程协议流超限(hello 前缓冲超过 1MB)'));
    }
  }

  private enterStrict(): void {
    this.strict = true;
    const p = new FrameParser();
    this.strictParser = p;
    if (this.buf.length > 0) {
      const rest = this.buf;
      this.buf = '';
      let frames: RemoteFrame[];
      try {
        frames = p.push(rest);
      } catch (e) {
        this.teardown(new Error(`远程协议帧解析失败,连接不可续:${e instanceof Error ? e.message : String(e)}`));
        return;
      }
      for (const f of frames) this.dispatch(f);
    }
  }

  private deliverHello(frame: RemoteFrame): void {
    const h = frame as RemoteHelloFrame;
    if (typeof h.protocol !== 'number' || typeof h.version !== 'string') {
      this.failHello(new Error(`远程 server hello 帧不合法(缺 version/protocol):${JSON.stringify(frame).slice(0, 200)}`));
      return;
    }
    if (h.protocol !== PROTOCOL_VERSION) {
      this.failHello(new Error(`远程 server 协议版本不兼容:daemon 期望 ${PROTOCOL_VERSION},server 报告 ${h.protocol}——请升级 sunshinex 使两端一致后重试`));
      return;
    }
    if (this.expectedVersion !== undefined && h.version !== this.expectedVersion) {
      this.failHello(new Error(`远程 server 版本与部署不符:期望 ${this.expectedVersion},实得 ${h.version}——部署与拉起版本漂移,请重连重试(重连将重新部署)`));
      return;
    }
    if (this.helloWaiter !== undefined) {
      const w = this.helloWaiter;
      this.helloWaiter = undefined;
      clearTimeout(w.timer);
      w.ok(h);
    }
  }

  private failHello(e: Error): void {
    if (this.helloWaiter !== undefined) {
      const w = this.helloWaiter;
      this.helloWaiter = undefined;
      clearTimeout(w.timer);
      w.no(e);
    } else {
      this.onDiag(`[sunx-remote] ${e.message}`);
    }
    this.teardown(e);
  }

  /** 严格帧分发:res 按 id 配对 settle;evt 按 execId 入事件总线;其余帧(server 不该发)忽略记诊断。 */
  private dispatch(frame: RemoteFrame): void {
    if (frame.kind === 'res') {
      const r = frame as RemoteResFrame;
      const entry = this.reqs.get(r.id);
      if (entry === undefined) {
        this.onDiag(`[sunx-remote] 迟到/未知响应 id=${r.id},已丢弃`);
        return;
      }
      this.reqs.delete(r.id);
      if (entry.timer !== undefined) clearTimeout(entry.timer);
      if (r.ok) {
        // exec.start 成功即登记 exec 记录(事件总线的挂点)——同一块里 res 之后紧随的 data/exit
        // 帧同拍分发,记录必须在 dispatch 期就位(execStart 的 await 续体尚未跑,不能等它建)
        if (entry.method === 'exec.start') {
          const execId = (r.result as { execId?: unknown } | null | undefined)?.execId;
          if (typeof execId === 'string' && execId.length > 0 && !this.execs.has(execId)) {
            this.execs.set(execId, { id: execId, chunks: [], chunkBytes: 0, liveWaiters: new Set(), waitCbs: [] });
            this.pruneExecRecords();
          }
        }
        entry.ok(r.result);
      } else {
        entry.no(new Error(r.error ?? '远程请求失败'));
      }
      return;
    }
    if (frame.kind === 'evt') {
      const e = frame as RemoteEvtFrame;
      const p = (e.params ?? {}) as { execId?: unknown; stream?: unknown; chunk?: unknown; exitCode?: unknown; aborted?: unknown };
      if (typeof p.execId !== 'string') return;
      if (e.event === 'exec.exit') {
        this.settleExec(p.execId, typeof p.exitCode === 'number' ? p.exitCode : -1, p.aborted === true);
        return;
      }
      if (e.event === 'exec.data') {
        // 尾帧裁定:exit 已 settle 的记录,data 静默丢弃(不回放不留痕)
        const rec = this.execs.get(p.execId);
        if (rec === undefined || rec.settled !== undefined) return;
        const chunk = p.chunk;
        const rawStream = p.stream;
        const stream: 'stdout' | 'stderr' | undefined = rawStream === 'stdout' ? 'stdout' : rawStream === 'stderr' ? 'stderr' : undefined;
        if (typeof chunk !== 'string' || stream === undefined) return;
        const c = { stream, chunk };
        rec.chunks.push(c);
        rec.chunkBytes += Buffer.byteLength(c.chunk, 'utf8');
        while (rec.chunkBytes > EXEC_BUFFER_MAX_BYTES && rec.chunks.length > 1) {
          const dropped = rec.chunks.shift()!;
          rec.chunkBytes -= Buffer.byteLength(dropped.chunk, 'utf8');
        }
        for (const w of rec.liveWaiters) w(c.stream, c.chunk);
        return;
      }
      this.onDiag(`[sunx-remote] 未知事件 ${e.event},已忽略`);
    }
  }

  private settleExec(execId: string, exitCode: number, aborted: boolean): void {
    const rec = this.execs.get(execId);
    if (rec === undefined || rec.settled !== undefined) return;
    rec.settled = { exitCode, ...(aborted ? { aborted: true } : {}) };
    // 留痕截尾(I-2 同款):已终结记录不持全量流
    this.keepTailChunks(rec);
    for (const w of rec.liveWaiters) rec.liveWaiters.delete(w);
    rec.liveWaiters.clear();
    for (const cb of rec.waitCbs) cb.ok(rec.settled);
    rec.waitCbs = [];
    this.pruneExecRecords();
  }

  private keepTailChunks(rec: ExecRecord): void {
    if (rec.chunkBytes <= EXEC_TAIL_BYTES) return;
    let total = 0;
    let start = 0;
    for (let i = rec.chunks.length - 1; i >= 0; i--) {
      total += Buffer.byteLength(rec.chunks[i]!.chunk, 'utf8');
      if (total > EXEC_TAIL_BYTES) {
        start = i + 1;
        break;
      }
    }
    if (start > 0) {
      rec.chunks = rec.chunks.slice(start);
      rec.chunkBytes = total;
    }
  }

  /** 已终结记录淘汰(I-2):插入新记录后把最老的已终结记录裁到上限内(运行中记录不裁)。 */
  private pruneExecRecords(): void {
    if (this.execs.size <= EXEC_RETENTION_MAX) return;
    for (const [id, rec] of this.execs) {
      if (this.execs.size <= EXEC_RETENTION_MAX) break;
      if (rec.settled !== undefined) this.execs.delete(id);
    }
  }

  /** 断链收口(单飞):拒绝全部在途请求与未决 wait(「远程连接已断开」),事件总线清。 */
  private teardown(reason?: Error): void {
    if (this.closed) return;
    this.closed = true;
    const err = reason ?? new Error('远程连接已断开');
    for (const entry of this.reqs.values()) {
      if (entry.timer !== undefined) clearTimeout(entry.timer);
      entry.no(err);
    }
    this.reqs.clear();
    for (const rec of this.execs.values()) {
      for (const cb of rec.waitCbs) cb.no(new Error('远程连接已断开,exec 通道中断'));
      rec.waitCbs = [];
      rec.liveWaiters.clear();
    }
    this.execs.clear();
    if (this.helloWaiter !== undefined) {
      const w = this.helloWaiter;
      this.helloWaiter = undefined;
      clearTimeout(w.timer);
      w.no(err);
    }
    this.onBroken?.(err); // 通道死亡回传(Task 10 自愈③,单飞 teardown 内恰一次)
    this.onDiag('[sunx-remote] 协议会话已断开收口');
  }
}
