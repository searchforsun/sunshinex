import type { SessionEvent, SteerLine, SurfaceActionPayload, SunxPeerRef } from '../types';
import { applyEvent, applySeed, initialKernelState, type KernelEntry, type KernelState, type SessionStats } from './entry';

/** 影子事件判定(单点):板面(task-)/委派(delegation-)与带 subagent 标签的子智能体流。
 *  两面共用此谓词:①内核 pump 透传落档(seglog 映射 journal 行);②serve WS 回放面据此把这类帧从
 *  512 环窗改道 journal 全量重发(环窗对长会话子智能体流必溢出)。新增影子事件族只改本谓词,
 *  落档与回放改道自动同频——分叉即「落了档回放面却不知情」的环窗溢出病根回流。 */
export function isShadowEvent(e: SessionEvent): boolean {
  return (
    e.type.startsWith('task-') ||
    e.type.startsWith('delegation-') ||
    (e.payload !== undefined && typeof (e.payload as { subagent?: unknown }).subagent === 'string')
  );
}

/** 等待队列条目(P5 内核化,spec §12):seq=位置下标(每次变更整列重排,端点寻址键);
 *  front=插入发送(reactor 步边界 drain 注入当前轮),false 仅排队等轮收束补跑。images=随行图片附件
 *  (dataURL 形态,types.ts SteerLine 同载荷——入队/续发/链行原样贯穿) */
export interface SteerItem {
  seq: number;
  text: string;
  front: boolean;
  images?: string[];
  /** 跨 Sunx 投递来源：排队期随行——drain 出队时归因不丢（出队气泡同显来源行） */
  fromSunx?: SunxPeerRef;
  /** A2UI 结构化动作元数据：排队期随行——drain 出队时随条目入档/回放 */
  surfaceAction?: SurfaceActionPayload;
}

/** 内核事件(spec §3.1b 词汇收缩——视图/持久化层只消费这些,token 级遥测不出内核):
 *  段级四型差分自 applyEvent 前后态推导,条目引用未变的零噪声;steer 型为队列变更整列快照。 */
export type KernelEvent =
  | { t: 'seg-open'; entry: KernelEntry; open: boolean } // 条目新建;open=true 开启段(落档等 seg-close),false 即终态(立即落)
  | { t: 'seg-close'; entry: KernelEntry } // 正文/思考段闭合(终态 md/seconds;done 终稿合并同发)
  | { t: 'seg-update'; entry: KernelEntry } // 工具条回填(name/input/result——重放按 seq upsert)
  | { t: 'truncate'; upToSeq: number } // rewind/compact/reset 视界截断(upToSeq=0 即全清)
  | { t: 'steer'; items: SteerItem[] } // 等待队列变更(整列重写快照;持久化整列落一行,广播走全量列表)
  | { t: 'stats'; stats: SessionStats } // 会话统计变更(P9,全量快照;不落档——seed 自 run meta 重建)
  | { t: 'shadow'; e: SessionEvent } // G14.2xx 面事件透传落档(board/delegation/子智能体流)——凡界面可见皆落库,渲染层回溯共用;持久化映射见 seglog.kernelEventRows
  | { t: 'runmeta'; entry: KernelEntry }; // open run meta 随统计前进(步数统计持久化)——增量落 runmeta 行,journal-only 不广播(切换会话/重启重建=在飞回合统计精确)

/**
 * SessionKernel:会话转录唯一投影 + 事件泵(session-kernel 规格 §3/§6)。
 * 事件经 pump 单点驱动纯 reducer(entry.ts);seq 由状态机自分配;replay 只读快照;
 * truncate 承载 rewind/compact/reset 的视图截断;onKernelEvent 为段级事件外抛面
 * (daemon 持久化写者经它落 seg 行;seed 回种不触发——防双写)。
 * 统计面入核(KernelState.stats):计数器唯一权威,水位差值法;TUI/GUI 只读渲染
 * (stats 事件全量快照外抛,零落档——seed 自 run meta 重建)。
 */
export class SessionKernel {
  private state: KernelState = initialKernelState();
  /** 等待队列(P5 内核化,spec §12):内核同体持有但不进 KernelState——队列非转录,不参与
   *  applyEvent 纯面;变更走 steer 事件外抛(持久化+广播双消费),装载经 steerRestore 回种防双写 */
  private steerItems: SteerItem[] = [];
  /** run-open 时刻的会话累计步数(回合自身步数基线:runmeta.runSteps=累计−基线) */
  private runStepsBase = 0;
  private readonly onKernelEvent?: (ev: KernelEvent) => void;

  constructor(opts?: { onKernelEvent?: (ev: KernelEvent) => void }) {
    this.onKernelEvent = opts?.onKernelEvent;
  }

  /** 提交回显(collector.submit 平移):user 条 `> <goal>`——与 user 事件同路径,事件语义单点。
   *  fromSunx=跨 Sunx 投递来源:随 payload 进条目,seg 行/replay 全链贯通 */
  submit(goal: string, images?: string[], fromSunx?: SunxPeerRef, surfaceAction?: SurfaceActionPayload): void {
    this.pump({
      type: 'user',
      text: goal,
      ...(images !== undefined && images.length > 0 ? { images } : {}),
      ...(surfaceAction !== undefined ? { surfaceAction } : {}),
      ...(fromSunx !== undefined ? { payload: { fromSunx } } : {}),
      ts: Date.now(),
    });
  }

  /** 事件泵单点:apply 后差分前后态发段级事件——新条目 → seg-open;条目引用变且非开启段 →
   *  正文/思考段 seg-close(含 done 终稿合并)、工具条 seg-update;run 条 meta 填充(runmeta 侧行
   *  面既有)不另发。差分 O(n)(prev seq→条目 Map),条目引用未变的零事件。
   *  统计面(P9):stats 引用变即发全量快照(先于条目差分——计数器事件轻,视图先行合帧) */
  pump(e: SessionEvent): void {
    // G14.2xx 面事件落档(内核层单点):板面/委派/子智能体流不经转录投影(applyEvent 忽略),但界面可见、
    // 渲染层需回溯——shadow 事件透传给持久化面(seglog 映射 journal 行),TUI/GUI 两写面自动继承
    if (isShadowEvent(e)) {
      this.emit({ t: 'shadow', e });
    }
    const prev = this.state;
    this.state = applyEvent(this.state, e);
    if (prev.stats !== this.state.stats) {
      this.emit({ t: 'stats', stats: this.state.stats });
      // P9 落档收口(步数统计要持久化,不能靠前端估算):open run meta 随统计
      // 前进并增量落 runmeta 行。steps 载荷=会话累计(applySeed max 语义),runSteps=回合自身(基线=
      // run-open 时刻累计),tokens/cache=回合累计;done 收尾既有 runmeta 覆盖写语义不变
      if (this.state.openRun >= 0) {
        const idx = this.state.entries.findIndex((x) => x.seq === this.state.openRun);
        const runEntry = idx >= 0 ? this.state.entries[idx] : undefined;
        if (runEntry !== undefined) {
          // 非零门(零值不带——done 收尾 runmeta 的 deep-equal 面与既有覆盖语义不受污染)
          const st = this.state.stats;
          const meta = {
            ...(runEntry.meta ?? {}),
            ...(st.sessionSteps > 0 ? { steps: st.sessionSteps } : {}),
            ...(st.sessionSteps - this.runStepsBase > 0 ? { runSteps: st.sessionSteps - this.runStepsBase } : {}),
            ...(st.turnTokens > 0 ? { tokens: st.turnTokens } : {}),
            ...(st.turnCacheTokens > 0 ? { cacheTokens: st.turnCacheTokens } : {}),
            ...(st.turnCompletionTokens > 0 ? { completionTokens: st.turnCompletionTokens } : {}),
            ...(st.turnGenMs > 0 ? { genMs: st.turnGenMs } : {}),
            ...(st.turnTtftMs > 0 ? { ttftMs: st.turnTtftMs } : {}),
            ...(st.turnTtftRounds > 0 ? { ttftRounds: st.turnTtftRounds } : {}),
          };
          const before = runEntry.meta ?? {};
          const changed = (Object.keys(meta) as Array<keyof typeof meta>).some((k) => meta[k] !== (before as typeof meta)[k]);
          if (changed) {
            const updated: KernelEntry = { ...runEntry, meta };
            const entries = this.state.entries.slice();
            entries[idx] = updated;
            this.state = { ...this.state, entries };
            this.emit({ t: 'runmeta', entry: updated });
          }
        }
      }
    }
    if (prev.entries === this.state.entries) return;
    // 4A-3 增量快速路径 O(1):token/reasoning 增量拼接(applyEvent 走 replaceAt 原位追加)的判据=
    // openSeg 游标不变且条目数不变——此形态下差分循环恒零事件(开启段增量不发,见下 seg-close 分支),
    // 跳过 O(N) prevBySeq Map 重建,长会话逐帧成本与档长解耦。段切换(reasoning→token 封旧开新)、
    // 段边界、CAP 裁剪、done 合并均改变 openSeg/长度,不进本路径,语义与全量差分逐字一致
    if (
      (e.type === 'token' || e.type === 'reasoning') &&
      prev.openSeg >= 0 &&
      prev.openSeg === this.state.openSeg &&
      prev.entries.length === this.state.entries.length
    ) {
      return;
    }
    const prevBySeq = new Map(prev.entries.map((x) => [x.seq, x]));
    for (const entry of this.state.entries) {
      const before = prevBySeq.get(entry.seq);
      if (before === undefined) {
        // 开启态:run 条(openRun 游标在场)与正文/思考开启段;done 无开启段直建的终答条目以闭合态出生
        const open = entry.kind === 'run' ? this.state.openRun === entry.seq : this.state.openSeg === entry.seq;
        if (entry.kind === 'run' && open) this.runStepsBase = this.state.stats.sessionSteps; // 回合步数基线(runmeta.runSteps 减数)
        this.emit({ t: 'seg-open', entry, open });
        continue;
      }
      if (before === entry) continue;
      if (entry.kind === 'assistant' || entry.kind === 'thinking') {
        if (this.state.openSeg !== entry.seq) this.emit({ t: 'seg-close', entry }); // 开启中的增量拼接不发(落档等闭合)
      } else if (entry.kind === 'tool') {
        // 生成期 pending 入参增量仅更新实时投影，不逐 250ms 落档；执行/结果同条目更新再落档
        if (entry.status !== 'pending') this.emit({ t: 'seg-update', entry });
      }
      // run 条 meta 填充(runmeta 行既有持久化路径)与其余 kind 不变异,不另发
    }
  }

  /** 历史播种(v3 档装载/attach 派生):seq>0 沿用(seg 行与 live 同源),缺省续发;不触发事件(防双写) */
  seed(entries: ReadonlyArray<Omit<KernelEntry, 'seq'> & { seq?: number }>): void {
    this.state = applySeed(this.state, entries);
  }

  /** 只读快照(浅拷贝;条目视为不可变——回填只发生在 reducer 内部) */
  replay(): KernelEntry[] {
    return [...this.state.entries];
  }

  /** 现有条目数(装载互斥判据与测试面) */
  count(): number {
    return this.state.entries.length;
  }

  /** 本轮自身动作轮数(=sessionSteps-runStepsBase,runmeta.runSteps 口径;serve 收尾写面同源消费) */
  turnSteps(): number {
    return Math.max(0, this.state.stats.sessionSteps - this.runStepsBase);
  }

  /** 会话统计只读视图(P9):计数器唯一权威——视图层只读渲染,不再各自累计 */
  stats(): SessionStats {
    return this.state.stats;
  }

  /** 流式派生面(§3.1b):开启中 run / 正文·思考段的 seq(-1 无)——视图光标态由此推导 */
  openRun(): number {
    return this.state.openRun;
  }

  openSeg(): number {
    return this.state.openSeg;
  }

  /** 未配对 tool 条视图(P8 flush 推导面):pending 池对应条目原样返回——种子不含(播种不动配对池),
   *  CAP 裁剪同步退出,「在池即未回程」不变式由 reducer 单点维持 */
  pendingTools(): KernelEntry[] {
    const out: KernelEntry[] = [];
    for (const p of this.state.pending) {
      const e = this.state.entries.find((x) => x.seq === p.seq);
      if (e !== undefined) out.push(e);
    }
    return out;
  }

  /** 视图截断(rewind/compact/reset):保留 seq<=upToSeq(0=全清);序号不复用;发 truncate 事件落行 */
  truncate(upToSeq: number): void {
    const st = this.state;
    this.state = {
      ...st,
      entries: st.entries.filter((x) => x.seq <= upToSeq),
      pending: st.pending.filter((p) => p.seq <= upToSeq),
      openRun: st.openRun <= upToSeq ? st.openRun : -1,
      openSeg: st.openSeg <= upToSeq ? st.openSeg : -1,
    };
    this.emit({ t: 'truncate', upToSeq });
  }

  // ---- 等待队列(P5 内核化,spec §12):变更即发 steer 事件(整列快照),读面不外抛 ----

  /** 入队一条用户穿插行(空白忽略,保持入队序;缺省仅排队——轮收束自动发下一轮;images 随行;
   *  fromSunx=跨 Sunx 来源随行——出队气泡/条目归因同源) */
  steerEnqueue(text: string, images?: string[], fromSunx?: SunxPeerRef, surfaceAction?: SurfaceActionPayload): void {
    const t = text.trim();
    if (!t && (images === undefined || images.length === 0)) return;
    const imgs = images !== undefined && images.length > 0 ? images : undefined;
    this.steerItems = [...this.steerItems, { seq: this.steerItems.length, text: t, front: false, ...(imgs !== undefined ? { images: imgs } : {}), ...(fromSunx !== undefined ? { fromSunx } : {}), ...(surfaceAction !== undefined ? { surfaceAction } : {}) }];
    this.emitSteer();
  }

  /** 编辑第 seq 条(越界/空内容 false;front/fromSunx 保留)；images 缺省保留原图，
   *  传入数组则整列替换(空数组清除图片；纯图条目允许空文本) */
  steerEditAt(seq: number, text: string, images?: string[]): boolean {
    const t = text.trim();
    const imgs = images === undefined ? undefined : images.filter((x) => typeof x === 'string' && x !== '');
    const hasImgs = imgs !== undefined && imgs.length > 0;
    const idx = this.steerItems.findIndex((x) => x.seq === seq);
    if (idx < 0 || (!t && !hasImgs)) return false;
    this.steerItems = this.steerItems.map((x) => {
      if (x.seq !== seq) return x;
      const next: SteerItem = { ...x, text: t };
      if (imgs !== undefined) {
        if (imgs.length > 0) next.images = imgs;
        else delete next.images;
      }
      return next;
    });
    this.emitSteer();
    return true;
  }

  /** 重排 from → to(下标越界按边界夹紧)——排队条目拖拽排序 */
  steerMove(from: number, to: number): boolean {
    if (from < 0 || from >= this.steerItems.length) return false;
    const t = Math.max(0, Math.min(to, this.steerItems.length - 1));
    if (from === t) return false;
    const arr = [...this.steerItems];
    const [item] = arr.splice(from, 1);
    arr.splice(t, 0, item!);
    this.steerItems = arr;
    this.emitSteer();
    return true;
  }

  /** 置首并标记步边界可注入(插入发送=不等轮次完成,下一步立即注入当前轮) */
  steerMoveToFront(seq: number): boolean {
    const idx = this.steerItems.findIndex((x) => x.seq === seq);
    if (idx < 0) return false;
    const item = this.steerItems[idx]!;
    this.steerItems = [{ ...item, front: true }, ...this.steerItems.filter((x) => x.seq !== seq)];
    this.emitSteer();
    return true;
  }

  /** 撤回第 seq 条(越界 false) */
  steerRemoveAt(seq: number): boolean {
    if (!this.steerItems.some((x) => x.seq === seq)) return false;
    this.steerItems = this.steerItems.filter((x) => x.seq !== seq);
    this.emitSteer();
    return true;
  }

  /** 步边界 drain(reactor 消费口):仅取走置首条目按序返回(text+随行 images)——普通排队条目留待轮收束补跑 */
  steerDrain(): SteerLine[] {
    if (!this.steerItems.some((x) => x.front)) return [];
    const out = this.steerItems
      .filter((x) => x.front)
      .map((x) => ({ text: x.text, ...(x.images !== undefined ? { images: x.images } : {}), ...(x.fromSunx !== undefined ? { fromSunx: x.fromSunx } : {}), ...(x.surfaceAction !== undefined ? { surfaceAction: x.surfaceAction } : {}) }));
    this.steerItems = this.steerItems.filter((x) => !x.front);
    this.emitSteer();
    return out;
  }

  /** 取走全部未投递行(轮收束补跑/中断丢弃/撤回取回共用),按入队序 */
  steerTakePending(): SteerItem[] {
    if (this.steerItems.length === 0) return [];
    const out = this.steerItems;
    this.steerItems = [];
    this.emitSteer();
    return out;
  }

  /** 待投递快照(非破坏拷贝,不发事件——队列面板/ chips 展示面) */
  steerPendingItems(): SteerItem[] {
    return this.steerItems.map((x) => ({ ...x }));
  }

  /** 装载回种(v2 steer 行重放/attach):整列替换并按位置归一 seq,不发事件(防装载双写) */
  steerRestore(items: ReadonlyArray<SteerItem>): void {
    this.steerItems = items.map((x, i) => ({ ...x, seq: i }));
  }

  /** 队列变更外抛单点:先按位置归一 seq(重排/删撤后的位置即寻址键,spec §12 seq=位置下标),再发整列快照 */
  private emitSteer(): void {
    this.steerItems = this.steerItems.map((x, i) => (x.seq === i ? x : { ...x, seq: i }));
    this.emit({ t: 'steer', items: this.steerPendingItems() });
  }

  private emit(ev: KernelEvent): void {
    this.onKernelEvent?.(ev);
  }
}
