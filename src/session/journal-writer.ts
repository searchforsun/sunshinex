/** 会话日志写面（缓冲批量落盘 + 读-your-writes 注册表）：SessionJournal 事件级/批量写面与活动缓冲
 *  注册表自 journal.ts 出叶（D73 触线动刀批）——journal 诸读面读盘前经 flushBufferedJournalForPath
 *  收口（读-your-writes 契约单点在叶）；公开导入面经 journal.ts 再导出保持既有路径。 */
import * as fs from 'fs';
import * as path from 'path';
import { newSessionId, sessionsDir } from './journal-base';
import type { JournalEvent, JournalHeader, SnapshotEntry } from './journal';

/** 缓冲 journal 选项（4A-4）：buffered=true 走 40ms/64KB 异步批量 appendFile（daemon 活会话子智能体
 *  token 流性能面——逐事件 appendFileSync 逐 token 阻塞事件循环的病根）；缺省 false=逐事件同步落盘
 *  （事件级落盘规格 D1 语义原样，既有同步单测夹具零变化） */
export interface SessionJournalOptions {
  buffered?: boolean;
  flushIntervalMs?: number;
  maxBufferBytes?: number;
  maxRetryBytes?: number;
}

const DEFAULT_FLUSH_INTERVAL_MS = 40;
const DEFAULT_MAX_BUFFER_BYTES = 64 * 1024;
const DEFAULT_MAX_RETRY_BYTES = 8 * 1024 * 1024;

/** 活动缓冲 journal 注册表（键=规范化 .jsonl 绝对路径）：同步读面（parseJournalFile/branchFrom/
 *  readHeadLines/pruneSideForkArchive）读盘前经 flushBufferedJournalForPath 收口对应 journal——
 *  读-your-writes 一致性（缓冲窗内的行同步落盘后才读）。teardown/dispose 出表，模块级 Map 不泄漏
 *  闭档实例跨 daemon 生命周期 */
const activeBufferedJournals = new Map<string, SessionJournal>();

/** 活动缓冲席计数（4A-4 注册表外窥；daemon /debug/perf 探针消费）。 */
export function bufferedSessionCount(): number {
  return activeBufferedJournals.size;
}

/** 读-your-writes 收口单点：该路径存在活动缓冲 journal 即同步排空（在飞块+缓冲块一并落盘）。
 *  读面自动调用，调用方零感知；未登记路径=Map 查空即返（零 IO 开销） */
export function flushBufferedJournalForPath(filePath: string): void {
  const j = activeBufferedJournals.get(path.resolve(filePath));
  if (j !== undefined) j.flushSync();
}

/** 缓冲在飞块（flush 登记的链位占位；chunk 由链闭包轮到时懒物料化,登记时恒 ''）：taken=写责任
 *  已定（异步口已启 I/O / 同步口已收口 / 空占位闭块）——双口互斥凭据，防同块双写；settled=字节
 *  确定已在盘（异步 await 回来/同步写返回/空占位）——flushSync 据此识别「异步 syscall 在飞」
 *  窗口（其间缓冲不得越队同步写，保 append-only 行序）。不变式：chunk≠'' ⇒ taken=true（闭包内
 *  接料与接手之间无 await,同步段原子）——flushSync 永不见「有料未接手」块 */
interface InFlightChunk {
  path: string;
  chunk: string;
  taken: boolean;
  settled: boolean;
}

/** 会话日志写面（事件级落盘）：未缓冲=逐事件 appendFileSync（事件级落盘规格 D1 原样）；缓冲
 *  （4A-4，daemon 活会话）=内存缓冲 40ms/64KB 批量 appendFile——user/snapshots/truncate 事件即
 *  时触发批量落盘（生命周期点低延迟），子智能体 token 流等高频机械行走定时/定量批量。崩溃丢失
 *  窗口从「在飞一步」放宽到「一个批量窗」（≤64KB），换 daemon 活会话 token 流零同步阻塞；
 *  读-your-writes 由活动注册表+读面收口单点保障（见 flushBufferedJournalForPath）。
 *  未建档 log 丢弃（空会话零文件）。旁车镜像（账本可读面）同批缓冲同批落盘。 */
export class SessionJournal {
  private id: string | undefined;
  private readonly dir: string;
  private readonly buffered: boolean;
  private readonly flushIntervalMs: number;
  private readonly maxBufferBytes: number;
  private readonly maxRetryBytes: number;
  private jsonlBuf: string[] = [];
  private jsonlBytes = 0;
  private mirrorBuf: string[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private registeredPath: string | undefined;
  private inFlight: InFlightChunk[] = [];
  private closed = false;
  /** 末条已落档行（同重复行守卫）：档面不变量「同一字节级行不连续重复落档」——
   *  正常链每行 ts/seq 至少一项推进,连续重复行只可能来自上游重放 churn。写面单点拒收,上游
   *  任何失控都到此为止（fail-bounded,丢重复行不丢新事实）;镜像同守卫（投影语义一致）。
   *  跨档重置：换档（rotate/attach）按新档首行重计 */
  private lastJsonlLine: string | undefined;

  constructor(dataDir: string, opts?: SessionJournalOptions) {
    this.dir = sessionsDir(dataDir);
    this.buffered = opts?.buffered === true;
    this.flushIntervalMs = opts?.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.maxBufferBytes = opts?.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
    this.maxRetryBytes = opts?.maxRetryBytes ?? DEFAULT_MAX_RETRY_BYTES;
  }

  get currentId(): string | undefined {
    return this.id;
  }

  /** 活动注册表登记（仅缓冲形态）：换档先出旧路径（rotate/attach 换 id 不留死键），建档/续挂登记
   *  新路径——读面 flushBufferedJournalForPath 据此寻址 */
  private registerActive(): void {
    if (!this.buffered) return;
    this.unregisterActive();
    if (this.id !== undefined) {
      const resolved = path.resolve(this.dir, this.id + '.jsonl');
      activeBufferedJournals.set(resolved, this);
      this.registeredPath = resolved;
    }
  }

  private unregisterActive(): void {
    if (this.registeredPath !== undefined) {
      if (activeBufferedJournals.get(this.registeredPath) === this) {
        activeBufferedJournals.delete(this.registeredPath);
      }
      this.registeredPath = undefined;
    }
  }

  /** 建档（首个持久化事件触发）：生成 id，header 立即写盘。version=档 schema 版本（v1=TUI 词汇;
   *  v2=+段级行;v3=渲染中立单形态,P11-T2 零兼容——全仓仅认 v:3,缺省 3） */
  start(version = 3): void {
    if (this.id) return;
    this.startId(newSessionId(), version);
  }

  /** 预铸 id 建档（sunx P3 Task 2「先铸 id 再建档」缝）：sunx 出生即铸档——域目录路径依赖
   *  journalId（sunxDomainDir 单点），id 须先于域目录存在。写面同 startId（header 立即落盘），仅 id 由
   *  调用方给定；已建档幂等 no-op（start 同守卫）。standard 惰性建档（start）路径零变化 */
  startWithId(id: string, version = 3): void {
    if (this.id) return;
    this.startId(id, version);
  }

  /** 轮转（/new）：换新 id，新 header 立即写盘（旧档已在盘零改动）；v3=段级词汇单形态（P11-T2 起 TUI 档 v3）。
   *  缓冲形态换档前同步排空旧档缓冲（旧行归旧档，不随轮转误入新档） */
  rotate(id: string, version = 3): void {
    this.flushSync();
    this.startId(id, version);
  }

  /** 续挂既有日志（/resume / --continue / 分档）：档已在盘，仅切 id，不重复 header。换 id 前同步排空
   *  旧档缓冲（旧行归旧档） */
  attach(id: string): void {
    if (this.id !== id) this.flushSync();
    this.id = id;
    this.lastJsonlLine = undefined; // 换档守卫基线重计（续挂档面未知,以首行为基线）
    this.registerActive();
  }

  /** 事件级落盘（规格 D1）：未缓冲=逐事件 append 即时落盘；缓冲=内存缓冲批量异步落盘（40ms 定时 /
   *  64KB 定量 / user·snapshots·truncate 生命周期点即批）。旁路镜像行（user 与终态 seg）随批缓冲。
   *  未建档丢弃；dispose 后丢弃（teardown 迟到泵行不再写档/布定时器——purge 后 appendFile 复活
   *  已清档的根修，currentId 仍可读供 attachedJournalId 寻址面）。 */
  log(event: JournalEvent): void {
    if (!this.id || this.closed) return;
    const line = JSON.stringify(event) + '\n';
    if (line === this.lastJsonlLine) return; // 同重复行守卫:连续重复行=上游 churn,写面拒收
    const mirrorLine = this.formatMirrorLine(event);
    this.lastJsonlLine = line;
    if (!this.buffered) {
      fs.appendFileSync(path.join(this.dir, this.id + '.jsonl'), line, 'utf8');
      if (mirrorLine !== undefined) this.writeMirrorSync(mirrorLine);
      return;
    }
    this.jsonlBuf.push(line);
    this.jsonlBytes += line.length;
    if (mirrorLine !== undefined) this.mirrorBuf.push(mirrorLine);

    if (event.t === 'user' || event.t === 'snapshots' || event.t === 'truncate' || this.jsonlBytes >= this.maxBufferBytes) {
      // 生命周期点（user/snapshots/truncate）同步排空：行落盘即读可见（读-your-writes 在生命周期点
      // 的确定性面——若走异步接块，紧随其后的同步读盘落在 appendFile 在飞窗内=读档缺行）。
      // 定量触发（≥maxBufferBytes）仍走异步批量（高频 token 流面，写放大削減主目标，每 64KB 至多一次在途 I/O）
      if (event.t === 'user' || event.t === 'snapshots' || event.t === 'truncate') {
        this.flushSync();
      } else {
        void this.flush();
      }
    } else if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, this.flushIntervalMs);
      this.flushTimer.unref?.();
    }
  }

  /** 批量落盘（缓冲形态）：链闭包轮到时才从缓冲接走块内容（懒物料化）——失败回退块 unshift 在
   *  缓冲前部,其后 younger 链闭包接缓冲即按既序先写老块,append-only 行序在任意「瞬时 appendFile
   *  拒绝 × 并发 logging」交错下保持（eager 物料化的病根：失败块回退缓冲,而 younger 块已铸好排在
   *  链前=落盘序倒置,审查 Finding 1）。主档块失败回退缓冲按既序重试（≤maxRetryBytes 防放大），
   *  镜像块失败旁路（投影语义）。未缓冲/空缓冲=透传 writeChain（幂等，flushJournal 对未缓冲会话
   *  零开销） */
  flush(): Promise<void> {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.closed || !this.buffered || !this.id || (this.jsonlBuf.length === 0 && this.mirrorBuf.length === 0)) {
      return this.writeChain;
    }
    const id = this.id;
    const jsonlPath = path.join(this.dir, id + '.jsonl');
    const mirrorPath = path.join(this.dir, id + '.transcript.md');
    // 在飞块登记（懒物料化占位,序=入链序）：块内容在链闭包轮到时接走此刻缓冲;flushSync 见未接手
    // 占位（chunk=''）即同步收口现缓冲并标记 taken——异步口见标记跳过（防双写;读-your-writes 同
    // tick 窗口的根修,见 flushSync 行注）
    const jsonlFlight: InFlightChunk = { path: jsonlPath, chunk: '', taken: false, settled: false };
    const mirrorFlight: InFlightChunk = { path: mirrorPath, chunk: '', taken: false, settled: false };
    this.inFlight.push(jsonlFlight, mirrorFlight);
    this.writeChain = this.writeChain.then(async () => {
      // 接走此刻全部缓冲（含此前失败回退的更老块——unshift 在前=先写）。id 守卫：换档
      // （rotate/attach）后缓冲属新档,不得被旧档闭包接走——换档前 flushSync 已排空：安静路同步
      // 收口,阻断路（在飞异步块）经 spillBufferToFrozenFlight 把残余缓冲冻结为旧路径块挂链尾并
      // 同刻清空缓冲,故换档后缓冲只可能有新 id 行；此处守卫是纵深防御
      if (this.id === id && this.jsonlBuf.length > 0) {
        jsonlFlight.chunk = this.jsonlBuf.join('');
        this.jsonlBuf = [];
        this.jsonlBytes = 0;
      }
      if (this.id === id && this.mirrorBuf.length > 0) {
        mirrorFlight.chunk = this.mirrorBuf.join('');
        this.mirrorBuf = [];
      }
      for (const f of [jsonlFlight, mirrorFlight]) {
        if (f.taken) continue; // flushSync 已同步收口（读-your-writes 口）——异步口跳过防双写
        if (f.chunk === '') {
          // 懒占位空收口（缓冲已被更早闭包/flushSync 收走）——零 I/O 闭块
          f.taken = true;
          f.settled = true;
          continue;
        }
        f.taken = true; // 先接手后写：I/O 交付即不接受同步重写
        try {
          await fs.promises.appendFile(f.path, f.chunk, 'utf8');
          f.settled = true;
        } catch {
          // 主档块失败回退缓冲前部（回退时本闭包是链首执行者,younger 块要么还在缓冲、要么是
          // 尚未轮到的懒占位——两者都在本块之后接走,倒置不可能）;镜像是投影,失败旁路不重试
          this.dropFlight(f);
          if (f.path === jsonlPath && this.id === id && f.chunk.length + this.jsonlBytes <= this.maxRetryBytes) {
            this.jsonlBuf.unshift(f.chunk);
            this.jsonlBytes += f.chunk.length;
          }
        }
      }
      // 已落地/已回退的块出在飞清单（flushSync 只见未收口块）
      this.dropFlight(jsonlFlight);
      this.dropFlight(mirrorFlight);
    });
    return this.writeChain;
  }

  /** 同步排空（shutdown/读-your-writes 面）：定时器取消 → 在飞已接料块按序 appendFileSync 收口
   *  （遇异步 syscall 在飞块或同步写失败块即停——其后块皆更年轻，越队写会破坏 append-only 行序=
   *  链步/锚点面损坏；未接料懒占位 chunk='' 跳过,其行随下方缓冲同步收口）→ 队列安静时缓冲块同步
   *  收口；队列仍阻断则 spillBufferToFrozenFlight 把缓冲冻结为旧路径块挂链尾按既序异步落地并同刻
   *  清空缓冲（保序优先，可见性延迟 ms 级；rotate/attach 换档即依赖此点保证新档空缓冲起步）。
   *  daemon teardown 先 await flushJournal 再调本方法把异步在飞窗收到最小 */
  flushSync(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.closed || !this.id) return;
    let blocked = false;
    for (const f of this.inFlight) {
      if (f.taken) {
        if (!f.settled) {
          blocked = true; // 异步 syscall 在飞——其后块皆更年轻，不得越队同步写
          break;
        }
        continue; // 已确定在盘（同步口早前收口，链回调未及摘除）——继续看更年轻的块
      }
      if (f.chunk === '') continue;
      try {
        fs.appendFileSync(f.path, f.chunk, 'utf8');
        f.taken = true;
        f.settled = true;
      } catch {
        blocked = true; // 同步收口失败——本块留异步链按既序重试，其后（含缓冲）不得越队
        break;
      }
    }
    if (blocked && (this.jsonlBuf.length > 0 || this.mirrorBuf.length > 0)) {
      // 冻结转投链尾（内容/路径铸死当前 id,缓冲同刻清空）：不能走懒物料化 flush()——其闭包以
      // this.id 守卫接缓冲,rotate/attach 换 id 后旧档行将滞留缓冲、随下次 flush 误入新档
      this.spillBufferToFrozenFlight();
      return;
    }
    if (this.jsonlBuf.length > 0) {
      const chunk = this.jsonlBuf.join('');
      this.jsonlBuf = [];
      this.jsonlBytes = 0;
      fs.appendFileSync(path.join(this.dir, this.id + '.jsonl'), chunk, 'utf8');
    }
    if (this.mirrorBuf.length > 0) {
      const mChunk = this.mirrorBuf.join('');
      this.mirrorBuf = [];
      this.writeMirrorSync(mChunk);
    }
  }

  /** flushSync 阻断路转投（缓冲形态）：同步排空被在飞异步块（或同步写失败块）阻断时，此刻立即把
   *  全部缓冲物料化为「冻结旧路径块」挂 writeChain 链尾——块内容与写盘路径在本调用铸死当前 id，
   *  闭包执行不再依赖 this.id；缓冲同刻清空。不变式：rotate/attach 换档永远从空缓冲起步——冻结块
   *  即使在换 id 之后才轮到执行，也照旧落旧 id 路径（旧行归旧档，零跨档泄漏）；链序上它必然晚于
   *  致阻断的在飞旧路径块（append-only 行序不变）。入在飞清单登记：其后 flushSync 在队列安静窗
   *  可同步收口（保序前提不变），双口凭 taken/settled 互斥。主档块失败仅当 this.id 仍等于冻结 id
   *  才回退缓冲重试（id 已换则回退缓冲=跨档泄漏，弃置语义同 flush 的 id 守卫）；镜像失败旁路 */
  private spillBufferToFrozenFlight(): void {
    const id = this.id;
    if (id === undefined) return;
    const jsonlChunk = this.jsonlBuf.join('');
    const mirrorChunk = this.mirrorBuf.join('');
    if (jsonlChunk.length === 0 && mirrorChunk.length === 0) return;
    const jsonlPath = path.join(this.dir, id + '.jsonl');
    const mirrorPath = path.join(this.dir, id + '.transcript.md');
    this.jsonlBuf = [];
    this.jsonlBytes = 0;
    this.mirrorBuf = [];
    const flights: InFlightChunk[] = [];
    if (jsonlChunk.length > 0) flights.push({ path: jsonlPath, chunk: jsonlChunk, taken: false, settled: false });
    if (mirrorChunk.length > 0) flights.push({ path: mirrorPath, chunk: mirrorChunk, taken: false, settled: false });
    this.inFlight.push(...flights);
    this.writeChain = this.writeChain.then(async () => {
      for (const f of flights) {
        if (f.taken) continue; // flushSync 已同步收口（本块曾居队首且队列安静）——异步口跳过防双写
        f.taken = true; // 先接手后写：I/O 交付即不接受同步重写
        try {
          await fs.promises.appendFile(f.path, f.chunk, 'utf8');
          f.settled = true;
        } catch {
          this.dropFlight(f);
          if (f.path === jsonlPath && this.id === id && f.chunk.length + this.jsonlBytes <= this.maxRetryBytes) {
            this.jsonlBuf.unshift(f.chunk);
            this.jsonlBytes += f.chunk.length;
          }
        }
      }
      for (const f of flights) this.dropFlight(f);
    });
  }

  /** 收口（会话 teardown/换挂面）：同步排空残余块 + 出活动注册表 + 封账（closed=true，log/flush
   *  终止）——模块级注册表持强引用，不出表则闭档实例跨 daemon 生命周期泄漏；封账后 teardown
   *  迟到的泵行（pty exit 帧回灌等）不再写档/布 40ms 定时器，防 purge 后 appendFile 复活已清档
   *  （Windows 对在途写句柄 EPERM,purge 静默跳过=已删会话档复活,实测 /delete 竞态病根）。
   *  currentId 保持可读（attachedJournalId 寻址面不塌）；封账即永久关闭——后续 log/flush 一律
   *  丢弃，attach/start 无法重新启用。 */
  dispose(): void {
    this.flushSync();
    this.unregisterActive();
    this.closed = true;
  }

  private dropFlight(f: InFlightChunk): void {
    const idx = this.inFlight.indexOf(f);
    if (idx >= 0) this.inFlight.splice(idx, 1);
  }

  /** transcript 镜像行铸形（user 事件与终态 seg 行；msg-update 增量/snapshots/seg-update/board 等机械行一概不入镜） */
  private formatMirrorLine(event: JournalEvent): string | undefined {
    let line: string | undefined;
    if (event.t === 'user' && event.text.length > 0) {
      line = `[user] ${event.text}`;
    } else if (event.t === 'seg' && (event.kind === 'user' || event.kind === 'assistant' || event.kind === 'notice' || event.kind === 'error') && event.md.length > 0) {
      line = `[${event.kind}] ${event.md}`;
    }
    if (line === undefined) return undefined;
    return `${line.replace(/\s+/g, ' ').trim().slice(0, 500)}\n`;
  }

  private writeMirrorSync(chunk: string): void {
    if (!this.id) return;
    try {
      fs.appendFileSync(path.join(this.dir, this.id + '.transcript.md'), chunk, 'utf8');
    } catch {
      /* 旁路：镜像是投影，失败不阻断主档 */
    }
  }

  /** 任务收口快照清单补拍（规格 D2）：本任务 write 的影子快照清单以 snapshots 事件尾追；空清单零事件 */
  seal(files: SnapshotEntry[]): void {
    if (!this.id || files.length === 0) return;
    this.log({ t: 'snapshots', files });
  }

  private startId(id: string, version = 3): void {
    this.id = id;
    this.lastJsonlLine = undefined; // 换档守卫基线重计（新档 header 行起新基线）
    fs.mkdirSync(this.dir, { recursive: true });
    const header: JournalHeader = { t: 'header', v: version, id, createdAt: new Date().toISOString() };
    fs.writeFileSync(path.join(this.dir, id + '.jsonl'), JSON.stringify(header) + '\n', 'utf8');
    this.registerActive();
  }
}
