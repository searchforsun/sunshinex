import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatEntry } from '../../chat-reducer';
import type { ChatProps } from './chat-types';

export type DynBlockKind = 'todo' | 'plan' | 'task' | 'bgcmd' | 'bgagent';

/** 末个谓词命中条目(倒序 for 单点,4B-1:取代 [...entries].reverse().find 的 O(N) 全列拷贝) */
function lastBy<T extends ChatEntry>(entries: readonly ChatEntry[], pred: (e: ChatEntry) => boolean): T | undefined {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const e = entries[i]!;
    if (pred(e)) return e as T;
  }
  return undefined;
}

/**
 * 顶栏动态信息块簇(Chat 外提,D62 批I;2026-11-11 用户裁定「最近两轮中最后生效块」,中断轮额外
 * 回溯一轮):运行中=活值(转圈);收尾时把当前四类计数快照进历史(cap 2,最新在前,中断/跳过轮标记
 * interrupted);每类取「最近的非零值」——运行中优先,否则最近快照;0 不显示。
 * 计划块在轮出现标记(plan-approval 卡在场即置,轮开始清)+ 最近两轮快照(运行→收尾时捕获)。
 * 团队任务「最近一个版」计数(2026-11-11 用户裁定):最近两轮的 run 窗口内按 createdAt 归位,
 * 取最近一个有创建的窗口的任务数(一个版=一次编排创建的一批);捕获面与显示面共用。
 */
export function useChatDynBlocks({ entries, board, todoTotal, todoActive, taskDone, taskRunning, planCardCount, bgCmdRunning, bgAgentRunning, subagentCounts, agentTeamsOn, running, sessionId, chatSteps, chatTokens }: {
  entries: ChatEntry[];
  board: ChatProps['board'];
  todoTotal: number;
  todoActive: number;
  taskDone: number;
  taskRunning: boolean;
  planCardCount: number;
  bgCmdRunning: number;
  bgAgentRunning: number;
  /** 子智能体全量计数(App 单点:同步腿+后台账本 spawn;2026-12-08 常驻语义) */
  subagentCounts?: { running: number; done: number };
  agentTeamsOn: boolean;
  running: boolean;
  sessionId: string;
  chatSteps: number;
  chatTokens: number;
}): { dynBlocks: Array<{ kind: DynBlockKind; count: number; done: number; state: 'running' | 'done' }>; liveSteps: number; liveTokens: number } {
  // 计划块在轮出现标记(plan-approval 卡在场即置,轮开始清)+ 最近两轮快照(运行→收尾时捕获)
  const sawPlanRef = useRef(false);
  const [runBlocksHistory, setRunBlocksHistory] = useState<Array<{ state: 'done' | 'interrupted'; blocks: Array<{ kind: DynBlockKind; count: number }> }>>([]);
  const sawPlanInRun = sawPlanRef.current ? true : false;
  if (planCardCount > 0) sawPlanRef.current = true;
  // 团队任务「最近一个版」计数(2026-11-11 用户裁定):最近两轮的 run 窗口内按 createdAt 归位,
  // 取最近一个有创建的窗口的任务数(一个版=一次编排创建的一批);捕获面与显示面共用
  const taskCount = useMemo(() => {
    const boardTasks = board !== undefined ? Object.values(board.tasks) : [];
    const runTsList = entries.filter((e) => e.kind === 'run' && (e.ts ?? 0) > 0).map((e) => e.ts!);
    const lastTwo = runTsList.slice(-2);
    for (let i = lastTwo.length - 1; i >= 0; i -= 1) {
      const from = lastTwo[i]!;
      const to = i + 1 < lastTwo.length ? lastTwo[i + 1]! : Number.MAX_SAFE_INTEGER;
      const c = boardTasks.filter((b) => (b.createdAt ?? 0) >= from && (b.createdAt ?? 0) < to).length;
      if (c > 0) return c;
    }
    return 0;
  }, [board, entries]);
  /** 待办「两轮内操作过」判据（2026-11-21 用户裁定「待办不和轮次绑定,但要求两个轮次内操作了该
   *  待办才显示到顶部」）：最后一次 todo_write 条目的位置 ≥ 倒数第二轮 run 的位置即在窗口内；
   *  轮次数不足两轮=全在窗口。收尾捕获同口径（刚结束的轮内没碰待办就不落待办快照）。 */
  const todoTouchIdx = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const e = entries[i]!;
      if (e.kind === 'tool' && e.name === 'todo_write') return i;
    }
    return -1;
  }, [entries]);
  const runIdxList = useMemo(() => entries.flatMap((e, i) => (e.kind === 'run' ? [i] : [])), [entries]);
  const todoInWindow = useMemo(() => {
    if (todoTouchIdx < 0) return false;
    const cutoff = runIdxList.length >= 2 ? runIdxList[runIdxList.length - 2]! : 0;
    return todoTouchIdx >= cutoff;
  }, [todoTouchIdx, runIdxList]);
  const wasRunningRef = useRef(false);
  const pendingCaptureRef = useRef(false);
  useEffect(() => {
    if (running) {
      if (!wasRunningRef.current) sawPlanRef.current = false; // 新轮开始清计划标记
      wasRunningRef.current = true;
      pendingCaptureRef.current = false;
      return;
    }
    if (wasRunningRef.current) {
      wasRunningRef.current = false;
      // 收尾即挂起捕获:转录空壳(conn 重建快照未回)时等转录到齐的 entries effect 再落
      pendingCaptureRef.current = true;
    }
  }, [running]);
  useEffect(() => {
    if (!pendingCaptureRef.current || running || entries.length === 0 || sessionId === '') return;
    pendingCaptureRef.current = false;
    const lastRun = lastBy<ChatEntry>(entries, (e) => e.kind === 'run');
    const state: 'done' | 'interrupted' = lastRun?.stopped === true ? 'interrupted' : 'done';
    const blocks: Array<{ kind: DynBlockKind; count: number; done?: number }> = [];
    // 待办快照只在「刚结束的轮内真的操作过待办」才落（2026-11-21 用户裁定）——否则旧计数会借
    // 后续无关轮次一直续命在顶栏
    const lastRunIdx = (() => {
      for (let i = entries.length - 1; i >= 0; i -= 1) if (entries[i]!.kind === 'run') return i;
      return -1;
    })();
    if (todoTotal > 0 && todoTouchIdx > lastRunIdx) blocks.push({ kind: 'todo', count: todoTotal, done: todoTotal - todoActive });
    if (sawPlanRef.current) blocks.push({ kind: 'plan', count: 1, done: 0 });
    if (agentTeamsOn && taskCount > 0) blocks.push({ kind: 'task', count: taskCount, done: taskDone });
    if (blocks.length === 0) return;
    setRunBlocksHistory((h) => [{ state, blocks }, ...h].slice(0, 2)); // 最近两轮
  }, [running, entries, todoTotal, todoActive, taskCount, taskDone, sawPlanInRun, agentTeamsOn, sessionId, todoTouchIdx]);
  // 顶栏动态信息块(2026-11-11 用户裁定「最近两轮中最后生效块」,中断轮额外回溯一轮):
  // 运行中=活值(转圈);收尾时把当前四类计数快照进历史(cap 2,最新在前,中断/跳过轮标记 interrupted);
  // 每类取「最近的非零值」——运行中优先,否则最近快照;0 不显示
  // 4B-1 内容浅等复用:四类块 {kind,count,done,state} 全等即沿用旧数组引用——逐帧 new 数组曾
  // 让 ChatTopbar memo 判等恒失配(顶栏子树逐帧重渲)。recompute 仍随依赖跑,只是零分配直通
  const dynBlocksPrevRef = useRef<Array<{ kind: DynBlockKind; count: number; done: number; state: 'running' | 'done' }>>([]);
  const dynBlocksComputed = useMemo(() => {
    // 数量=完整数量(2026-11-11 用户裁定「4 个待办就一直显示 4 个」:总数不随完成收缩);
    // 待办/团队任务=「最近两轮的最近一个版」:团队任务按 createdAt 落进最近两轮的 run 窗口,
    // 取最近一个有创建的窗口计数(2026-11-11 用户裁定「一个版包裹,比较好区分」);
    // 后台任务特殊(用户裁定「只有运行中才显示,不管两轮」):有在跑的后台任务才显示,数量=在跑数
    const live: Array<{ kind: DynBlockKind; count: number; done: number; running: boolean }> = [];
    // 待办全完成即不转圈(2026-11-11 用户裁定「全部完成显示图标就可以」):运行中且有未完成项才算跑;
    // 2026-11-21 用户裁定:仅「两轮内操作过待办」才显示(否则 12/12 完结后仍永挂顶栏)
    if (todoTotal > 0 && todoInWindow) live.push({ kind: 'todo', count: todoTotal, done: todoTotal - todoActive, running: running && todoActive > 0 });
    if (sawPlanInRun) live.push({ kind: 'plan', count: 1, done: 0, running: planCardCount > 0 });
    if (agentTeamsOn && taskCount > 0) live.push({ kind: 'task', count: taskCount, done: taskDone, running: taskRunning });
    // 后台两枚分立(2026-12-07 用户裁定「区分后台命令/子智能体」):后台命令=有在跑才显,数量=在跑数;
    // 子智能体钮常驻(2026-12-08 用户裁定「子智能体数量常驻显示」):有运行中=转圈+运行数,无运行=
    // Bot 图标+已完成数——计数=同步腿(subagentRows)+后台账本(spawn)全量(App subagentCounts 单点下发);
    // 常驻边界=零史不显(2026-12-08 用户实测「0 子智能体」圈红):从无子智能体的会话顶栏挂 0 计数
    // 纯噪音,与全族「0 不显示」同规;计数面缺场(旧测试桩/旁路挂载)同口径自然归此(有在跑才显)
    if (bgCmdRunning > 0) live.push({ kind: 'bgcmd', count: bgCmdRunning, done: 0, running: true });
    const agentRunning = subagentCounts !== undefined ? subagentCounts.running : bgAgentRunning;
    const agentDone = subagentCounts?.done ?? 0;
    if (agentRunning + agentDone > 0) {
      live.push({ kind: 'bgagent', count: agentRunning > 0 ? agentRunning : agentDone, done: 0, running: agentRunning > 0 });
    }
    const byKind = new Map<string, { kind: DynBlockKind; count: number; done: number; state: 'running' | 'done' }>();
    for (const b of live) {
      const prev = byKind.get(b.kind);
      if (prev !== undefined && prev.state === 'running') continue; // 最近值优先,但运行态 sticky(任一快照在跑即算跑)
      byKind.set(b.kind, { kind: b.kind, count: b.count, done: b.done, state: b.running ? 'running' : 'done' });
    }
    return [...byKind.values()];
  }, [running, todoActive, todoTotal, todoInWindow, sawPlanInRun, planCardCount, entries, board, taskRunning, bgCmdRunning, bgAgentRunning, subagentCounts, agentTeamsOn, runBlocksHistory]);
  const dynBlocks = useMemo(() => {
    const prev = dynBlocksPrevRef.current;
    if (prev.length === dynBlocksComputed.length && prev.every((p, i) => {
      const c = dynBlocksComputed[i]!;
      return p.kind === c.kind && p.count === c.count && p.done === c.done && p.state === c.state;
    })) return prev;
    dynBlocksPrevRef.current = dynBlocksComputed;
    return dynBlocksComputed;
  }, [dynBlocksComputed]);
  const lastLiveRun = running
    ? lastBy(entries, (e) => e.kind === 'run' && e.streaming === true)
    : undefined;
  const liveSteps = lastLiveRun?.stepsBase !== undefined ? Math.max(0, chatSteps - lastLiveRun.stepsBase) : chatSteps;
  const liveTokens = lastLiveRun?.tokensBase !== undefined ? Math.max(0, chatTokens - lastLiveRun.tokensBase) : chatTokens;
  return { dynBlocks, liveSteps, liveTokens };
}
