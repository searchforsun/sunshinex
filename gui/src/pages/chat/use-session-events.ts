import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { Connection } from '../../connection';
import type { GuiApprovalReq, GuiAskAnswer, GuiAskReq, GuiPlanApprovalReq, GuiPlanDecision, SnapshotResponse } from '../../connection';
import type { ChatEntry, ChatState } from '../../chat-reducer';
import { applyChatEvent, appendUserMessage, initialChatState, markDanglingRunsStopped, prependSeed, seedChatFromSnapshot } from '../../chat-reducer';
import type { SnapshotTranscriptEntry } from '../../chat-reducer';
import { coalesceStreamBatch } from './stream-coalesce';
import type { GoalRun, SessionEvent, TodoItem } from '../../../../src/types';
import type { ChatSink } from '../Chat';

/** 播种尾窗=kernel 档面上限(2000,src/session/entry.ts CAP):一次取全——刻度行按 entries 全量
 *  投影,小尾窗播种会先出尾窗那截、再随前置分页逐页长大（两段加载）;档面本来就封顶 2000,
 *  一次请求即全量,分页链成为超限历史(本仓不存在)的死路径;正文/刻度同拍落定 */
const SNAPSHOT_TAIL_FULL = 2000;

/** 4B-2 命令回显轻量对账尾窗：900ms 对账不再无条件 tail=2000 全量重播种——未核销命令只拉
 *  小尾窗（20 条,命令回显+回执 notice 必达），合入缺失条目不清全量转录 */
const ECHO_TAIL_WINDOW = 20;

/** 4B-2 乐观回显双泡收敛（纯函数）：同文 user 条目并存（先落的本地乐观回显 + 后到的权威
 *  行——实时帧或小窗合入）时摘乐观回显。本函数仅在权威 user 帧刚落账后被调用——回显恒为
 *  其紧邻前驱,即匹配序列的**倒数第二个**（末位=刚落的权威行）。不可摘首个匹配:重复发送同一条
 *  命令时投影为 [权威#1, 本地回显, 权威#2],摘首匹配会误删权威#1（seq 过滤连 k.entries 一并
 *  丢,直到下次全量 reseed 才回来=可见投影回归,4B-4 修）。单发场景匹配恰为 [回显,权威],
 *  倒数第二=首个,行为与旧实现逐字节同。内核态与视图数组同摘（entries 是 k.entries 的派生
 *  映射,只摘视图会被下一帧 mapEntries 复活）;成员变更即 structureVersion +1（4B-1 冻结派生
 *  的重建键）。无双泡原样返回（引用恒等,零重渲） */
function dropOptimisticEchoDuplicate(s: ChatState, text: string): ChatState {
  const needle = text.trim();
  const matches: number[] = [];
  for (let i = 0; i < s.entries.length; i += 1) {
    const en = s.entries[i];
    if (en !== undefined && en.kind === 'user' && en.md.trim() === needle) matches.push(i);
  }
  if (matches.length < 2) return s;
  const dropIdx = matches[matches.length - 2]!;
  const dropped = s.entries[dropIdx];
  const dropSeq = dropped !== undefined ? Number(dropped.key.slice(1)) : NaN;
  const kEntries = Number.isFinite(dropSeq) ? s.k.entries.filter((ke) => ke.seq !== dropSeq) : s.k.entries;
  const entries = s.entries.filter((_, i) => i !== dropIdx);
  return { ...s, k: { ...s.k, entries: kEntries }, entries, structureVersion: s.structureVersion + 1 };
}

/** 4B-2 小窗合入（纯函数）：快照尾窗内投影缺的条目按 (kind,md) 判缺补投——命令回显尾窗的实际
 *  词汇 user/notice/error 可无损合成事件;tool/run/assistant 段等其余谱系跳过（命令不产这些行;
 *  其权威面仍由切换/重连的既有全量 reseed 承载,与旧行为的差集仅为帧丢失窗内的回显对账）。
 *  同文已在投影的条目跳过（乐观气泡即 user 行同文,合入权威 user 反致双泡）。零缺失原样返回 */
function mergeEchoTail(s: ChatState, messages: readonly SnapshotTranscriptEntry[]): ChatState {
  let next = s;
  // 判缺面读累积态(next):同一尾窗内两条同文缺失条目只补首条,不重复落列
  const present = (kind: ChatEntry['kind'], md: string): boolean => next.entries.some((en) => en.kind === kind && en.md === md);
  for (const m of [...messages].sort((a, b) => a.seq - b.seq)) {
    const text = typeof m.md === 'string' ? m.md : '';
    if (text === '') continue;
    const ts = m.ts ?? Date.now();
    if (m.kind === 'notice' && !present('notice', text)) next = applyChatEvent(next, { type: 'notice', text, ts });
    else if (m.kind === 'error' && !present('error', text)) next = applyChatEvent(next, { type: 'error', text, ts });
    // user 行不入小窗合入(2026-12-27 用户实测「首轮用户气泡渲染错位」根修):applyChatEvent 恒尾追,
    // 丢帧的权威 user 行补在 run 行之后=错序——帧洞交 nudgeEcho 的全量 reseed 纠序(种子管线原序)
  }
  return next;
}

/** 挂起卡(approval/ask/plan-approval 判别联合;pid 为 daemon 级寻址键)。plan-approval=阶段三
 *  plan-arm 裁决卡(spec §5.1,req {doc,items} 计划书+步骤) */
export type PendingCard =
  | { kind: 'approval'; pid: string; req: GuiApprovalReq; bornAt?: number }
  | { kind: 'ask'; pid: string; req: GuiAskReq; bornAt?: number }
  | { kind: 'plan-approval'; pid: string; req: GuiPlanApprovalReq; bornAt?: number };

/** 会话事件面 hook（D32 批C 拆分自 Chat.tsx）：播种门/种子窗帧缓冲/挂起卡列表/事件分流 sink
 *  装配（G14.137 todo 上抛、G14.89 done 刷队列）+ G5 idle 清卡。投影态
 *  （chat/setChat）仍归 Chat 声明，与队列/pill/滚动存档设定器一并注入；G6 工具 input 旁路
 *  暂存已随 P11 T7 字段单源退役（工具条渲染全走内核条目字段）；行为零变化
 *  （Chat.test 播种/挂起卡/事件组为锚）。 */
export function useSessionEvents(deps: {
  conn: Connection;
  /** 前台态(热切换 keep-alive):false=隐藏的驻留会话——不注册 sink、不播种;变 true
   *  时(切回)才注册并轻量重播种(seedSig 同判免整替,零重渲) */
  active?: boolean;
  sessionId: string;
  /** App 持有的转投注册面(见 ChatSink) */
  sinkRef: MutableRefObject<ChatSink | null>;
  /** 投影态读面(G5 idle 清卡的 status 转换侦测);声明与写面归 Chat */
  chat: ChatState;
  setChat: Dispatch<SetStateAction<ChatState>>;
  /** G10 欢迎页接力:播种完成后提交的 welcome 目标(提交即回调清位) */
  pendingGoal?: { root: string; goal: string; images?: string[] };
  onPendingGoalDone?: () => void;
  /** G5 快照落定回调(App 借此取 snapshot.team) */
  onSeeded?: (snap: SnapshotResponse) => void;
  /** G14.137 todo_write 清单上抛 */
  onTodos?: (todos: TodoItem[]) => void;
  /** G14.154 辅助对话首问:挂载即把携带的选区引用落输入框(仅一次) */
  initialInsert?: string;
  /** 注入消费回调(「重启后每个辅助会话都多一枚片段」根修):insert 参数
   *  持久化于页签档,消费后即清页签档(置空串),否则每次挂载/重启重放=删了又现 */
  onInsertConsumed?: () => void;
  setInput: Dispatch<SetStateAction<string>>;
  /** 队列面(reseed 回显 snapshot.queued;P5 起 queue 帧实时推) */
  setQueued: Dispatch<SetStateAction<Array<{ seq: number; text: string }>>>;
  /** 队列暂停态播种（「中断同时暂停队列」）：快照 queuePaused 回填;
   *  可缺省（side-chat 等无暂停面板的调用方零破坏） */
  setQueuePaused?: Dispatch<SetStateAction<boolean>>;
  /** 会话 pill(snapshot 回显面) */
  setSessMode: Dispatch<SetStateAction<'read-only' | 'acceptEdits' | 'full-access' | 'plan'>>;
  setSessEffort: Dispatch<SetStateAction<string | undefined>>;
  /** 归档态播种:snapshot.archived 回填——顶栏归档钮/徽标三态;旧 daemon 无字段=未归档面) */
  setArchived: Dispatch<SetStateAction<boolean>>;
  /** G14.213 欢迎页接力取用(ref 跳板,声明在 Chat、赋值随 submitText 定义) */
  submitTextRef: MutableRefObject<(text: string, images?: string[]) => Promise<void>>;
  /** 命令乐观回显登记面(「同步命令先显气泡再出结果」):提交侧派发即登记,
   *  重播种快照缺该 user 行时补显本地回显条(行已在=journal 已落,清登记)——快照缺行时
   *  不补则 900ms 对账 reseed 会把乐观气泡冲掉(命令在途窗) */
  pendingCmdEchoRef?: MutableRefObject<{ sessionId: string; text: string; ts: number; /** 协议命令形态(cmd mdlink):零本地回显,实时核销臂只落权威帧不摘泡 */ protocol?: true } | null>;
  /** G14.212 滚动位存档落盘(unmount 兜底;滚动子系统留 Chat,函数注入) */
  flushScrollMem: () => void;
}): {
  /** G4 挂起卡列表 */
  cards: PendingCard[];
  /** 播种在途门(基线快照落定前输入禁用) */
  seeding: boolean;
  sendApproval: (pid: string, decision: string) => Promise<void>;
  sendAsk: (pid: string, answer: GuiAskAnswer) => Promise<void>;
  /** 阶段三 plan-arm 裁决回执(approval/ask 同口径:成功移卡,失败 404 也移) */
  sendPlanApproval: (pid: string, decision: GuiPlanDecision) => Promise<void>;
  /** 命令回显对账(「发送命令看不到,切换后才看到」):提交侧命令派发成功后调用,
   *  ~900ms 后轻量 reseed 补齐可能丢帧的命令行(帧已到=seedSig 判同零成本) */
  nudgeEcho: () => void;
  /** 目标运行记录（/goal 目标模式；快照播种 + goal 旁路帧实时更新） */
  goals: GoalRun[];
} {
  const {
    conn,
    active = true,
    sessionId,
    sinkRef,
    chat,
    pendingGoal,
    onPendingGoalDone,
    onSeeded,
    onTodos,
    initialInsert,
    onInsertConsumed,
    setInput,
    setChat,
    setQueued,
    setQueuePaused,
    setSessMode,
    setSessEffort,
    setArchived,
    submitTextRef,
    pendingCmdEchoRef,
    flushScrollMem,
  } = deps;
  /** 播种在途门:基线快照落定前输入禁用——本地 user 回显先于种子落定会被种子整替清掉
   *  (挂载/reset → sessionSnapshot 异步应答),提交必须在权威基线之后 */
  const [seeding, setSeeding] = useState(true);
  /** seeding 的同步镜像:sink.on 闭包经 ref 读(状态更新异步,事件路径须即时判) */
  const seedingRef = useRef(true);
  /** live 帧按 wire seq 有界去重(「重启后首个会话发消息,工具行先于运行中行」):
   *  WS 重连时 daemon 环形缓冲补发(连接建立即逐会话补发)+在途帧交错重放,重放的 model-start/
   *  token 等帧原样再应用=结构行重复/错位(运行行落工具行后)。FIFO 帽同 SEEN_PIDS 纪律;reset
   *  (连接重开=可能换 daemon 纪元,seq 从头计数)即清表——播种门(lastSeq)管补发窗,本表管重复帧 */
  const seenSeqRef = useRef<{ fifo: number[]; set: Set<number> }>({ fifo: [], set: new Set() });
  const seqSeen = (seq: number): boolean => seenSeqRef.current.set.has(seq);
  const seqMark = (seq: number): void => {
    const s = seenSeqRef.current;
    if (s.set.has(seq)) return;
    s.set.add(seq);
    s.fifo.push(seq);
    while (s.fifo.length > 2000) {
      const old = s.fifo.shift();
      if (old !== undefined) s.set.delete(old);
    }
  };
  const seqReset = (): void => {
    seenSeqRef.current = { fifo: [], set: new Set() };
    seqWatermarkRef.current = 0;
    gapBufRef.current = [];
  };
  /** 种子在途窗到达的本会话帧缓冲(reseed 清空重来;unmount 随组件销毁) */
  const pendingRef = useRef<Array<{ e: SessionEvent; seq: number }>>([]);
  /** 结构帧 gap 门禁水位(2026-12-27 用户实测「先运行中后气泡再纠序闪现」根修):本座已投最高帧序——
   *  seg 帧严格连续,帧序 > 水位+1=缺口(丢帧)→后继帧挂 gapBuf 不投,后至行不得先于缺口前行渲染;
   *  缺口由补帧沥干(原序回灌)或对账 reseed 纠回(种子原序),零「先渲染后纠序」闪现 */
  const seqWatermarkRef = useRef(0);
  const gapBufRef = useRef<Array<{ e: SessionEvent; seq: number }>>([]);
  /** 流式转录帧合并:每个 token 一次 setChat 会把增长中的整段
   *  markdown 解析/重渲一遍——会话越长、回答越长,边滚边流越卡(用户实测「轮次越长滑动越卡」)。
   *  同一次事件循环窗口内的帧合并成一次 reduce+render(32ms≈30fps);done/error 立即冲刷保终态,
   *  播种窗内仍走 pendingRef；滚动/打字期间主线程可让出。 */
  const streamQueueRef = useRef<SessionEvent[]>([]);
  const streamTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 合批窗口(ms):测试面=0(用例逐帧即时断言;startTransition 直投),生产 32ms≈30fps */
  const STREAM_BATCH_MS = (import.meta as { env?: { MODE?: string } }).env?.MODE === 'test' ? 0 : 32;
  /** 冲刷排队帧(按序 reduce;调用面:定时器到点 / done·error / 卸载前) */
  const flushStream = useCallback((): void => {
    if (streamTimerRef.current !== null) {
      clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    const batch = coalesceStreamBatch(streamQueueRef.current); // 4A-3:窗口内相邻主流增量先合并(减少重渲输入事件数,语义不变)
    if (batch.length === 0) return;
    streamQueueRef.current = [];
    startTransition(() => {
      setChat((c) => {
        let next = c;
        for (const ev of batch) next = applyChatEvent(next, ev);
        return next;
      });
    });
  }, [setChat]);
  /** 播种代次:后继 reseed(在途窗内重连)使先行应答失效 */
  const seedGenRef = useRef(0);
  /** G5 idle 清卡:前次 status 记账(ref 免 effect 重复触发)——仅 running→idle 转换清卡 */
  const prevStatusRef = useRef<ChatState['status'] | null>(null);
  /** chat 态镜像:reseed 是 useCallback 固定闭包,读不到渲染期 deps.chat——
   *  缓存转录判定(chatMem 直渲态)经 ref 取现值 */
  const chatStateRef = useRef(deps.chat);
  chatStateRef.current = deps.chat;
  /** G4 挂起卡列表(pid 维:回执落定即移;resetSession/idle 清空) */
  const [cards, setCards] = useState<PendingCard[]>([]);
  const [goals, setGoals] = useState<GoalRun[]>([]);
  /** onSeeded 的同步镜像(reseed 闭包经 ref 读,装配期固定免依赖数组抖动) */
  const onSeededRef = useRef<((snap: SnapshotResponse) => void) | undefined>(onSeeded);
  onSeededRef.current = onSeeded;
  const pendingGoalRef = useRef(pendingGoal ?? null);
  pendingGoalRef.current = pendingGoal ?? null;
  const onPendingGoalDoneRef = useRef(onPendingGoalDone);
  onPendingGoalDoneRef.current = onPendingGoalDone;

  /** G4 卡增(同 pid 防重挂——连接层已去重,本地二次防线;G7 reseed 重建复用)与移(回执落定即移) */
  const addCard = useCallback((card: PendingCard): void => {
    setCards((cs) => (cs.some((c) => c.pid === card.pid) ? cs : [...cs, { ...card, bornAt: card.bornAt ?? Date.now() }]));
  }, []);
  const removeCard = useCallback((pid: string): void => {
    setCards((cs) => cs.filter((c) => c.pid !== pid));
  }, []);
  /** plan 审批卡单槽：新 plan-approval 帧先清同 kind 旧卡再挂——修订轮/重新规划
   *  换 pid 新卡到达时 daemon 挂起表旧行已删,但 wire 无「挂起撤下」帧,本地不清会叠两张旧新卡;
   *  reseed 重建同走此口（快照 pending 段是唯一权威,同槽覆盖） */
  const addPlanCard = useCallback((card: PendingCard): void => {
    setCards((cs) => [...cs.filter((c) => c.kind !== 'plan-approval' && c.pid !== card.pid), card]);
  }, []);

  /** 轮收束对账(「运行中行卡内容中间,重进会话才归位」):WS 帧偶发未达是既有
   *  已知瞬态(命令回显对账同族——「失败窗与座切换/重启邻域重合」),结构帧(run-open 等)丢一帧
   *  即 live 内核缺轮首条目,后续条目按到达序挂错窗口,错序一直留到手动重进(全量 reseed)才对齐。
   *  done/error 落账后 ~1.2s 拉尾窗快照(bumpSeq:false 不抬 seq 门——回执落定 executor 同拍恢复,
   *  tool-result 帧在途,抬门即吞帧的既有纪律),按 seq 对表:日志近窗有条目而内核缺失(=帧洞)即
   *  全量 reseed 自愈——重播种走既有种子+缓冲重放管线,零新机制。拉取失败静默:下次轮收束再对账 */
  const tailAuditTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (tailAuditTimerRef.current !== null) clearTimeout(tailAuditTimerRef.current);
  }, []);

  /** 会话基线重建(挂载与 reset 同路径):清投影 + 缓冲 → sessionSnapshot 播种 → 种子落定后
   *  过滤缓冲(seq ≤ snapshot.lastSeq 丢)依序补投 + G7 挂起卡重建(snapshot.pending 逐项——
   *  连接层 pid 去重拦了 daemon 重发帧,快照是重连/刷新后卡内容的唯一来源;addCard pid 防重,实时
   *  挂起帧已挂的卡不重挂);失败倒 error 条不静默。
   *  流畅性(切会话不卡,缓存转录零浪费):挂载时 Chat 已从 chatMem 缓存直渲
   *  (seedGen>0 且有条目)——reseed 不先落空态(白屏等快照往返后全量重渲=「已在内存还要重来」);
   *  快照落定按 seedSig 判同,同档免整替(setChat 不调,缓存态原样——零重渲零重解析;prepend 过的
   *  更早历史与滚动位一并保住),异档/有缓冲重放才换新。快照失败也不再清缓存(错误条追加在
   *  缓存转录尾,语义不变且不丢正文)。 */
  const reseed = useCallback((): void => {
    const seedStart = Date.now();
    const gen = ++seedGenRef.current;
    pendingRef.current = [];
    // 未落账的流式帧随快照重建作废(快照 lastSeq 基线会滤掉重放)
    streamQueueRef.current = [];
    if (streamTimerRef.current !== null) {
      clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    seedingRef.current = true;
    // idle 清卡跳过 reseed 瞬态:initialChatState 的 running→idle 回摆不是真转换——若不豁免,
    // 重连时运行中挂起卡被瞬态清掉,而 daemon 重发被连接层 pid 去重拦下 → 卡永久丢(G4 不变式)
    prevStatusRef.current = null;
    // 缓存转录在场(缓存直渲挂载)则保屏不落空;冷挂载(快照权威路径)维持原空态起点
    const cacheWarm = chatStateRef.current.seedGen > 0 && chatStateRef.current.entries.length > 0;
    if (!cacheWarm) setChat(initialChatState());
    setSeeding(true);
    // 一次取全档面(SNAPSHOT_TAIL_FULL 注):默认尾窗 200 + 分页补历史=刻度/正文两段加载
    conn.sessionSnapshot(sessionId, { tail: SNAPSHOT_TAIL_FULL }).then(
      (snap) => {
        if (seedGenRef.current !== gen) return; // 后继 reseed 已接管(在途窗内重连)
        setQueued(snap.queued ?? []);
        setQueuePaused?.(snap.queuePaused === true);
        setGoals(Array.isArray(snap.goals) ? (snap.goals as GoalRun[]) : []);
        if (typeof snap.mode === 'string') setSessMode(snap.mode as 'read-only' | 'acceptEdits' | 'full-access' | 'plan');
        setSessEffort(snap.effort);
        setArchived(snap.archived === true); // 归档态播种(sessMode 同链;缺字段=未归档面)
        // P10:status 读内核游标(seed 内派生),快照 status 字段不再入参
        let next = seedChatFromSnapshot(snap.messages, {
          openRun: snap.openRun ?? -1,
          openSeg: snap.openSeg ?? -1,
        });
        // 辅助对话种子照常落屏(「辅助会话持久化和加载还是有问题」):
        // side fork 档零转录行(主对话上下文只在模型侧,daemon pruneSideForkArchive 裁剪),种子里只有
        // 辅助对话自身的往来
        if (snap.hasMore !== undefined) {
          // 三期历史链:尾窗播种(服务端缺省 200)元数据入态——后台加载链(下方 effect)消费
          next = { ...next, history: { total: snap.total ?? snap.messages.length, oldestSeq: snap.oldestSeq ?? 0, hasMore: snap.hasMore === true, complete: snap.hasMore !== true } };
        }
        // 中断轮显示修复:非运行态快照里无 endedTs 的 run=重启被杀的中断轮——标停止
        // (运行条显「已停止」、轮尾复制/分叉行按 stopped 退场);在途轮(status running)不标
        if (snap.status !== 'running') next = markDanglingRunsStopped(next);
        // fork 分界横幅归 daemon attach 装载面合成(见 session-lifecycle:upToLine 边界 splice,内存态
        // 不落档)——快照 messages 已含横幅条目,GUI 零注入;此前 GUI 重播种追加=每次重进漂到转录底部
        let replayed = false;
        let lastReplayed = snap.lastSeq;
        for (const f of pendingRef.current) {
          if (f.seq > snap.lastSeq) { seqMark(f.seq); lastReplayed = f.seq; next = applyChatEvent(next, f.e); replayed = true; } // ≤ 切割序:种子已含,丢(双应用防线)
        }
        // gap 门禁水位置位(种子=权威基线):水位=lastSeq 与重放最高帧序取大;缓冲帧已随种子落位清空
        seqWatermarkRef.current = Math.max(snap.lastSeq, lastReplayed);
        gapBufRef.current = [];
        // 命令乐观回显存续(「同步命令先显气泡再出结果」):挪到缓冲帧重放**之后**(2026-12-27 用户实测
        // 「首轮用户气泡渲染错位」根修之二——补投先于重放时,重放的权威 user 行落在补投气泡之后=错序):
        // 快照+重放后仍缺行才补投本地回显条,行在(种子或重放)即清登记走权威真身
        if (pendingCmdEchoRef !== undefined) {
          const pe = pendingCmdEchoRef.current;
          if (pe !== null && pe.sessionId === sessionId) {
            const present = next.entries.some((e) => e.kind === 'user' && e.md.trim() === pe.text);
            if (present) pendingCmdEchoRef.current = null;
            else if (pe.protocol !== true) next = appendUserMessage(next, pe.text, pe.ts); // 协议形态不补本地回显:权威行由实时帧/对账面承(补之反致帧到双泡)
          }
        }
        pendingRef.current = [];
        seedingRef.current = false;
        setSeeding(false);
        // seedSig 判同免整替(流畅轮,见上注):快照与缓存转录同源、同座(memSeat——journal 键
        // 在 daemon 侧恒同一会话,但 attach 未收编换座时壳 id 会换,异座保守换新防跨座串显)且
        // 缓存条目数 ≥ 种子条目数(差集只能是 prepend 过的更早历史页——缓存是超集,保缓存即保
        // 历史+滚动位)。尾条 error 在场不判同(上次失败 reseed 的错误条不跨快照滞留,换新即清);
        // 缓冲重放面不判同(已有增量)。
        // ⚠ setChat(next) 必须在 pendingGoal 接力提交**之前**(e2e G3 冒烟锚):提交侧回显是
        // 函数式 setChat(appendUserMessage),排队在 setChat(next) 值更新之后会被整替冲掉
        const cached = chatStateRef.current;
        const skip = (
          cacheWarm && !replayed
          && next.seedSig !== undefined && next.seedSig === cached.seedSig
          && cached.memSeat === sessionId
          && cached.entries.length >= next.entries.length
          && cached.entries[cached.entries.length - 1]?.kind !== 'error'
          && cached.retry === undefined // 重连指示是瞬态：重播种清掉陈旧计数（无事件重放可依赖）
        );
        if (!skip) setChat(next);
        // G10 欢迎页接力:播种落定即提交 welcome 目标(一次性——done 回调清 App 态位)。
        // G14.51:先本地回显再提交——daemon 不广播 user 事件,接力目标不回显则运行全程不可见
        const pg = pendingGoalRef.current;
        if (pg !== null && pg.goal.trim() !== '') {
          pendingGoalRef.current = null;
          onPendingGoalDoneRef.current?.();
          // G14.213 走 submitText 单点(命令门控随行):欢迎页 /命令 目标建会话后按 supported
          // 清单走命令通道,skills/普通文本照文本提交——此前裸 sessionSubmit,/命令全成纯文本
          // 外层吞错属良性:submitText 内部已倒 error 条(失败可见),此处仅吸收 rejection 形态
          // 编辑重发时源气泡已随回退消失,提交失败把文本落回输入框(错误条已由 submitText 落)
          // WS 开门再发(抖动根修):接力提交早于 WS 握手完成时,daemon 广播帧只达
          // 已连接客户端(事件帧不排队)——run/token 帧永久丢失,GUI 停在等待待态空转;composer
          // 同款 connState 门,接力补齐。开门超时(false)=目标落回输入框可见化——静默丢弃即
          // 接力目标无声消失(D30 口径);不选「超时照发」:WS 持续未开时 HTTP 提交可成而帧丢失,
          // 恰复现本门要堵的空转形态
          const submitHandoff = (): void => { void submitTextRef.current(pg.goal, pg.images).catch(() => setInput((cur) => (cur.trim() === '' ? pg.goal : cur))); };
          if (conn.state() === 'open') { submitHandoff(); }
          else { void conn.whenOpen().then((open) => { if (open) submitHandoff(); else setInput((cur) => (cur.trim() === '' ? pg.goal : cur)); }); }
        }
        onSeededRef.current?.(snap); // G5:App 借快照取 team(每次 reseed 均回填——重播种即更新)
        // G7 挂起卡重建:快照 pending 段逐项(挂起中=status running,reseed 瞬态豁免保卡不误清);
        // plan-approval 分支=阶段三 plan-arm——快照挂起行 req={doc,items},reseed 后 PlanCard 复现
        const alivePids = new Set<string>();
        for (const row of snap.pending ?? []) {
          if (typeof row?.pid !== 'string' || row.pid.length === 0) continue;
          alivePids.add(row.pid);
          if (row.kind === 'approval') addCard({ kind: 'approval', pid: row.pid, req: (row.req ?? {}) as GuiApprovalReq });
          else if (row.kind === 'ask') addCard({ kind: 'ask', pid: row.pid, req: (row.req ?? {}) as GuiAskReq });
          else if (row.kind === 'plan-approval') addPlanCard({ kind: 'plan-approval', pid: row.pid, req: (row.req ?? { doc: '', items: [] }) as GuiPlanApprovalReq });
        }
        // 反向裁剪（「第二个或者多个的 ask_question 没有关掉」）：快照挂起表是唯一
        // 权威——本地存在但快照已无的卡（别处已答：群页 dock / IM 回执 / 命令面）在此收口；只增不删
        // 会让旧 ask 永久占着 dock。宽限 2s：reseed 起点前同一瞬间新建的卡可能是「实时帧先于快照」
        // 的在途竞态（App.test G4 不变式），保留待下次权威快照再裁。
        setCards((cs) => cs.filter((c) => alivePids.has(c.pid) || (c.bornAt ?? seedStart) > seedStart - 2000));
      },
      (err: unknown) => {
        if (seedGenRef.current !== gen) return;
        pendingRef.current = []; // 无基线可滤,弃窗内帧(重连 reset/再开页会全量重放补齐)
        seedingRef.current = false;
        setSeeding(false);
        // 缓存转录在场:保屏,错误条追加在转录尾(旧路径清空态再倒错误=缓存正文一并丢)
        setChat((c) => applyChatEvent(c, { type: 'error', text: err instanceof Error ? err.message : String(err), ts: Date.now() }));
      },
    );
  }, [conn, sessionId, addCard, addPlanCard]);

  /** 轮收束对账单点(见 tailAuditTimerRef 注):1.2s 静默窗让 runmeta/queue 等尾随帧先落账,
   *  然后尾窗快照按 seq 对表——帧洞(recent 窗内日志有、内核无)即全量 reseed。仅查近窗:
   *  CAP 裁剪只削头部旧条,近窗 seq 在内核恒连续(内核 nextSeq 连号,唯一缺序源=丢帧)。
   *  gen 守卫:调度后发生 reseed/切会话(seedGen 翻面)即弃——陈旧闭包不得拿旧会话快照污染新态 */
  const scheduleTailAudit = useCallback((): void => {
    if (tailAuditTimerRef.current !== null) clearTimeout(tailAuditTimerRef.current);
    const gen = seedGenRef.current;
    tailAuditTimerRef.current = window.setTimeout(() => {
      tailAuditTimerRef.current = null;
      if (seedGenRef.current !== gen) return; // 已重播种/切会话:本对账过期
      if (seedingRef.current) return; // 播种在途:权威快照马上落,无需对账
      if (typeof conn.sessionSnapshot !== 'function') return; // 测试桩/降级面:无从对账,优雅回落
      const cur = chatStateRef.current;
      const seqs = new Set(cur.k.entries.map((ke) => ke.seq));
      const maxSeq = cur.k.entries.length > 0 ? cur.k.entries[cur.k.entries.length - 1]!.seq : 0;
      if (maxSeq <= 0) return;
      void conn
        .sessionSnapshot(sessionId, { tail: 40 }, { bumpSeq: false })
        .then((snap) => {
          // 在途窗内已重播种/切会话:本对账过期,seedGen 翻面即弃
          if (seedGenRef.current !== gen || seedingRef.current) return;
          const hole = snap.messages.some((m) => {
            const s = typeof m.seq === 'number' ? m.seq : -1;
            return s >= 0 && s <= maxSeq && s > maxSeq - 40 && !seqs.has(s);
          });
          if (hole) reseed();
        })
        .catch(() => {}); // 拉取失败静默:下次轮收束再对账(瞬态与命令回显对账同口径)
    }, 1200);
  }, [conn, sessionId, reseed]);

  /** 命令回显对账(「发 / 命令看不到,切换后才看到」):命令行经 daemon pump
   *  广播,WS 帧偶发未达/未路由(瞬态——直调与键入实测 171-179ms 实时上屏;失败窗与座切换/重启
   *  邻域重合)时只落账不上屏,要手动切换(=重播种)才可见。命令派发成功后 ~900ms 对账。
   *  4B-2 瘦身(不再无条件 tail=2000 全量重播种):
   *  - 登记已被核销(pendingCmdEchoRef 为 null——实时 user 帧臂或既有 reseed 已对位)=0 次 HTTP;
   *  - 未核销才拉 GET snapshot?tail=20 小尾窗(bumpSeq=false 不抬 seq 门,不整替全量转录):
   *    快照含命令行=journal 已落→清登记+缺失条目小窗合入(mergeEchoTail,丢帧自愈);
   *    快照仍缺行=同步命令在途→乐观气泡存续,登记留待下次对账。 */
  const echoTimerRef = useRef<number | null>(null);
  const nudgeEcho = useCallback((): void => {
    if (echoTimerRef.current !== null) clearTimeout(echoTimerRef.current);
    echoTimerRef.current = window.setTimeout(() => {
      echoTimerRef.current = null;
      if (seedingRef.current) return; // 播种在途:权威快照马上落,无需对账
      if (pendingCmdEchoRef === undefined) return; // 调用方未接登记面(辅助会话等):无从对账
      const pe = pendingCmdEchoRef.current;
      if (pe === null || pe.sessionId !== sessionId) return; // 已核销/他座登记:0 次 HTTP(4B-2)
      void conn
        .sessionSnapshot(sessionId, { tail: ECHO_TAIL_WINDOW }, { bumpSeq: false })
        .then(
          (snap) => {
            const cur = pendingCmdEchoRef.current;
            if (cur === null || cur.sessionId !== sessionId) return; // 等待窗内核销(实时帧/全量 reseed)
            const present = snap.messages.some((m) => m.kind === 'user' && typeof m.md === 'string' && m.md.trim() === cur.text.trim());
            if (!present) return; // 命令仍在途(journal user 行未落):乐观气泡存续,登记不翻
            pendingCmdEchoRef.current = null; // 权威行已落档:清登记
            // 帧洞检测(2026-12-27 用户实测「首轮用户气泡渲染错位」根修):权威行已落档而投影缺失
            // =实时帧丢失——user 行小窗合入会尾追错序,改全量 reseed 走种子管线原序纠回
            const hole = !chatStateRef.current.entries.some((en) => en.kind === 'user' && en.md.trim() === cur.text.trim());
            if (hole) {
              reseed();
              return;
            }
            setChat((c) => mergeEchoTail(c, snap.messages)); // 小窗合入(缺失 notice/error 补投),不清全量转录
          },
          () => {
            // 拉取失败静默:乐观气泡在屏,登记留待下次对账——小窗对账不再惊扰全文(旧全量 reseed
            // 失败路径倒错误条,命令对账面无此必要)
          },
        );
    }, 900);
  }, [conn, sessionId, pendingCmdEchoRef, setChat]);
  useEffect(() => () => {
    if (echoTimerRef.current !== null) clearTimeout(echoTimerRef.current);
  }, []);

  /** G4 回执收口单点(技术债 G8:approval/ask/plan 三通道同构块收敛):寻址用帧顶层
   *  pid(T1 契约);成功移卡,失败(404 已决等)也移——不悬挂。失败面不再倒 error 条:挂起生命周期
   *  以 daemon 挂起表为准,本地卡只是其投影。移卡即派 sx-pending-settled(App 监听
   *  bump recentVersion 重拉侧栏会话行——awaiting「?」标注解除跟手) */
  const settle = useCallback(
    (p: Promise<unknown>, pid: string): Promise<void> =>
      p.then(
        () => {
          removeCard(pid);
          window.dispatchEvent(new Event('sx-pending-settled'));
        },
        () => {
          removeCard(pid);
          window.dispatchEvent(new Event('sx-pending-settled'));
        },
      ),
    [removeCard],
  );
  const sendApproval = useCallback(
    (pid: string, decision: string): Promise<void> => settle(conn.replyApproval(pid, decision), pid),
    [conn, settle],
  );
  const sendAsk = useCallback(
    (pid: string, answer: GuiAskAnswer): Promise<void> => settle(conn.replyAsk(pid, answer), pid),
    [conn, settle],
  );
  /** 阶段三 plan-arm 裁决回执:沿 approval/ask 回执通道同口径 */
  const sendPlanApproval = useCallback(
    (pid: string, decision: GuiPlanDecision): Promise<void> => {
      const reply = conn.replyPlanApproval(pid, decision);
      const settled = settle(reply, pid);
      if (decision.approved) {
        // 批准=落所选档(可写域=维持当前档)——pill 即时跟档(批准后 pill 停留
        // 「计划模式」直到下次快照才翻)。回执落定后拉快照做 mode-only 轻同步(零投影重置——
        // 重播种会闪全文;模式漂移只在批准此刻发生,其余 pill 同步面不动)
        reply
          .then(() => conn.sessionSnapshot(sessionId, undefined, { bumpSeq: false })) // 辅助拉取不动 seq 门——回执落定 executor 同拍恢复,tool-result 帧在途,抬门即吞帧(交稿行永卡提交中)
          .then((snap) => {
            if (typeof snap.mode === 'string') setSessMode(snap.mode as 'read-only' | 'acceptEdits' | 'full-access' | 'plan');
          })
          .catch(() => {
            // 快照轻拉失败（会话已回收/WS 间歇）退静默——pill 模式漂移兜底为既有慢通道（下次快照
            // 全量同步自然跟上），无会话面可呈错误（回调无 toast/op-error 通道），非吞错失明面
          });
      }
      return settled;
    },
    [conn, settle, sessionId, setSessMode],
  );

  useEffect(() => {
    // keep-alive:隐藏驻留会话不注册 sink、不播种(切回=显示切换,DOM/滚动位/刻度条
    // 原样);active 翻 true 时本 effect 重跑→注册+重播种(sig 同判免整替,本地态不重建)
    if (!active) return;
    // G14.154 辅助对话首问:挂载注入即落输入框(仅一次;「肯定是追加」——
    // 运行中会话再收圈选也应接续既有输入,改追加接续,整替撤)
    if (initialInsert !== undefined && initialInsert !== '') {
      setInput((prev) => (prev.trim() === '' ? `${initialInsert} ` : `${prev.replace(/\s+$/, '')} ${initialInsert} `));
      onInsertConsumed?.(); // 消费即清页签档 insert 参数(重挂载/重启不再重放)
    }
    /** live 结构帧投递单点(gap 门禁沥干复用):终态帧立即冲刷(先按序落账排队帧,再投终态),
     *  其余帧按 STREAM_BATCH_MS 合批——见 streamQueueRef 注 */
    const applyLive = (ev: SessionEvent): void => {
      if (ev.type === 'done' || ev.type === 'error') {
        flushStream();
        startTransition(() => setChat((c) => applyChatEvent(c, ev)));
        scheduleTailAudit(); // 轮收束对账:帧洞自愈(见 tailAuditTimerRef 注——丢结构帧的错序不再留到手动重进)
        return;
      }
      if (STREAM_BATCH_MS === 0) {
        startTransition(() => {
          setChat((c) => applyChatEvent(c, ev));
        });
        return;
      }
      streamQueueRef.current.push(ev);
      if (streamTimerRef.current === null) {
        streamTimerRef.current = setTimeout(() => {
          streamTimerRef.current = null;
          flushStream();
        }, STREAM_BATCH_MS);
      }
    };
    const sink: ChatSink = {
      on: (e, seq) => {
        // 挂起卡外部回执收口(「回答ask后没有关闭ask弹窗」):notice 携 pid=
        // daemon 侧该挂起已被**别处**(IM 通道回执/命令面)消费——本地卡随帧移除,双侧应答都收口
        if (e.type === 'notice' && typeof e.payload?.pid === 'string' && e.payload.pid !== '') {
          removeCard(e.payload.pid);
          window.dispatchEvent(new Event('sx-pending-settled'));
        }
        // G14.137 todo_write → 任务标签「会话待办」区上抛(清单全量替换语义)——G6 input 暂存
        // 两分支已随 P11 T7 字段单源退役(条目 name/input/result 由内核 reducer 直挂),本臂只余 todo 上抛
        if (e.type === 'tool-call') {
          const cid = typeof e.payload?.callId === 'string' ? e.payload.callId : '';
          if (cid !== '' && (e.text ?? '') === 'todo_write' && onTodos !== undefined) {
            const raw = e.payload?.input;
            const input = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
            const arr = input.todos;
            if (Array.isArray(arr)) {
              const items = arr
                .filter((o) => o !== null && typeof o === 'object')
                .map((o) => o as { text?: unknown; status?: unknown })
                .filter((o) => typeof o.text === 'string' && typeof o.status === 'string')
                .map((o) => ({ text: o.text as string, status: o.status as TodoItem['status'] }));
              onTodos(items);
            }
          }
        }
        if (e.type === 'goal') {
          const arr = e.payload?.goals;
          if (Array.isArray(arr)) setGoals(arr as GoalRun[]);
          return;
        }
        if (e.type === 'queue') {
          // P5 等待队列变更帧(spec §12):payload.items=全量列表权威态,实时回显替代轮询
          // (done 帧 double-refresh 退役——轮收束消费/回队走内核 ops,帧随发);播种窗内亦直投
          // (reseed 快照是初始权威,后至帧恒更新)
          const arr = e.payload?.items;
          if (Array.isArray(arr)) {
            setQueued(
              arr
                .filter((o) => o !== null && typeof o === 'object')
                .map((o) => o as { seq?: unknown; text?: unknown; images?: unknown })
                .filter((o) => typeof o.text === 'string' && typeof o.seq === 'number')
                // images 随行透传(图片附件):队列行小图与「放回输入框」回填数据源
                .map((o) => ({
                  seq: o.seq as number,
                  text: o.text as string,
                  ...(Array.isArray(o.images) && o.images.length > 0 && o.images.every((x) => typeof x === 'string') ? { images: o.images as string[] } : {}),
                })),
            );
          }
          return; // 队列面事件不入转录投影(applyChatEvent 有守卫,此为省一趟)
        }
        // 4B-2 命令回显实时核销臂:登记中的命令其权威 user 回显帧到达=journal 行已广播——
        // 清登记(900ms 对账即 0 次 HTTP)并在落帧后收敛乐观双泡(同文并存去先落的本地回显)。
        // 播种窗内不抢:缓冲帧随 reseed 既有对账面收敛(pendingCmdEcho 快照臂)。
        if (e.type === 'user' && !seedingRef.current && pendingCmdEchoRef !== undefined) {
          const pe = pendingCmdEchoRef.current;
          if (pe !== null && pe.sessionId === sessionId && (e.text ?? '').trim() === pe.text.trim()) {
            pendingCmdEchoRef.current = null;
            flushStream(); // 先冲刷排队流式增量:回显帧不得越过更早 seq 的 assistant/thinking 批(转录序不变式,同 done/error 臂)
            seqWatermarkRef.current = seq; // 回显臂直投(绕过 gap 门禁):同步推进水位
            if (pe.protocol === true) {
              // 协议命令形态(cmd mdlink):本地零乐观回显,直接落权威帧——摘泡启发式(倒数第二=回显)
              // 不适用:此前同文行=权威行非回显,摘之即误删权威行(4B-4 同族回归)
              startTransition(() => setChat((c) => applyChatEvent(c, e)));
              return;
            }
            // 先落权威帧再收敛:乐观回显先于本帧在投影,落帧后同文并存才可择权威去乐观
            startTransition(() => setChat((c) => dropOptimisticEchoDuplicate(applyChatEvent(c, e), pe.text)));
            return;
          }
        }
        if (seqSeen(seq)) return; // 环形补发/重连重放帧已在案:幂等弃(见 seenSeqRef 注)
        if (seedingRef.current) {
          seqMark(seq);
          pendingRef.current.push({ e, seq }); // 种子在途:缓冲不投(直投会被种子整替清掉)
          return;
        }
        // 结构帧 gap 门禁(闪现根除,见 seqWatermarkRef 注):缺口帧挂缓冲不投
        if (seq > seqWatermarkRef.current + 1) {
          gapBufRef.current.push({ e, seq });
          seqMark(seq);
          scheduleTailAudit(); // 缺口对账:tail 快照发现帧洞即 reseed 纠回(缓冲帧随种子原序落位)
          return;
        }
        seqMark(seq);
        seqWatermarkRef.current = seq;
        applyLive(e);
        // 沥干:缓冲队首恰为水位+1 即依序回灌(原序落位,缺帧补齐瞬间整段呈现,零逐行闪现)
        while (gapBufRef.current.length > 0 && gapBufRef.current[0]!.seq === seqWatermarkRef.current + 1) {
          const bf = gapBufRef.current.shift()!;
          seqWatermarkRef.current = bf.seq;
          applyLive(bf.e);
        }
      },
      reset: () => reseed(),
      onApproval: (pid, req) => addCard({ kind: 'approval', pid, req }),
      onAsk: (pid, req) => addCard({ kind: 'ask', pid, req }),
      onPlanApproval: (pid, req) => addPlanCard({ kind: 'plan-approval', pid, req }),
      resetSession: () => {
        setCards([]); // daemon reset 已 deny/dismissed 回填该会话全部挂起——本地卡随之清
        seqReset(); // reset=连接重开(可能换 daemon 纪元):去重表清,重播种门接管补发窗
        reseed();
      },
    };
    sinkRef.current = sink;
    seqReset(); // 会话(重)注册:去重表按本会话本连接纪元重开(换 daemon 纪元 seq 从头计数,旧表必清)
    reseed();
    return () => {
      // 身份守卫(keep-alive 两实例并存):只清自己注册的 sink——切走瞬间新旧交替不误清新前台
      if (sinkRef.current === sink) sinkRef.current = null;
      flushScrollMem(); // G14.212 滚动位存档落盘(节流尾随写外的兜底)
      pendingRef.current = []; // unmount 清缓冲(组件销毁,无跨会话残留)
      streamQueueRef.current = []; // 未落账流式帧随卸载弃(重挂走快照基线)
      if (streamTimerRef.current !== null) {
        clearTimeout(streamTimerRef.current);
        streamTimerRef.current = null;
      }
      seedGenRef.current++; // G6 终审首优先(G7 落地):在途快照应答的 then 回调经 gen 失配早退——
      // 防 backHome→重开窗口内陈旧会话快照经 onSeeded 污染 App 态(team/board——旧板落新壳)
    };
  }, [sinkRef, reseed, addCard, active, flushStream, scheduleTailAudit]);

  /** 三期历史链(先上车再补票):尾窗播种落定即自动分段补更老——一页一 effect 轮
   *  (页成 history 换新重触发),失败退避三试置 failed(指示器可点重试重启);Chat 按 sessionId
   *  重挂=切走即暂停,切回断点续跑;辅助对话自身记录照常落屏/照常补页 */
  useEffect(() => {
    const h = deps.chat.history;
    if (h === undefined || h.complete || h.failed === true) return;
    let alive = true;
    const step = async (): Promise<void> => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const page = await conn.sessionSnapshot(sessionId, { before: h.oldestSeq, limit: 600 }, { bumpSeq: false }).catch(() => undefined);
        if (!alive) return;
        if (page !== undefined) {
          setChat((c) => prependSeed(c, page.messages, { oldestSeq: page.oldestSeq ?? 0, hasMore: page.hasMore === true }));
          return; // history 换新重触发本 effect(下一页)
        }
        await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
        if (!alive) return;
      }
      setChat((c) => ({ ...c, history: c.history ? { ...c.history, failed: true } : c.history }));
    };
    void step();
    return () => { alive = false; };
  }, [deps.chat.history, conn, sessionId]);

  /** G5 idle 清卡:status 经 running→idle 转换(run 收束——daemon 已对本 run 挂起 deny 回填)
   *  时清 approval/ask 卡;**plan-approval 卡保留**（交稿协议）：planFlow 恰是「停在卡上、
   *  run 已收束、挂起行存活」的形态——exit_plan 交稿帧先于 run-close 事件到达时,本效应的无差别清空
   *  会把刚渲染的确认卡抹掉(实测桌面端「交稿后不弹确认卡」根因)。中断路径不受影响:denyPlanPendings
   *  回填后 pending 行已删,daemon 侧本就不该再有卡。reseed 落定的 idle 快照走 prev=null 豁免
   *  (reseed 置 prevStatusRef=null),不触发本清空;其 pending 重建(addPlanCard)在快照落定后,无竞态 */
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = chat.status;
    if (prev !== null && prev !== 'idle' && chat.status === 'idle') setCards((cs) => cs.filter((c) => c.kind === 'plan-approval'));
  }, [chat.status]);

  return { cards, seeding, sendApproval, sendAsk, sendPlanApproval, nudgeEcho, goals };
}
