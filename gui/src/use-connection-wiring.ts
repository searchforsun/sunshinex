import { useEffect, useState, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { createConnection, type ConnectionState, type Connection } from './connection';
import type { ExposeSnapshotMsg } from './connection-types';
import { createTrailingQueue } from './trailing-queue';
import type { SessionEvent } from '../../src/types';
import type { AgentActivities } from './tabs/agent-activity';
import { applyAgentEvent } from './tabs/agent-activity';
import { applyBgTaskEvent, applyBoardEvent, applyDelegation, applyTeamMemberEvent, applyTeamNameEvent, emptyBoard, boardEventFrom, type BgTaskRow, type SessionProjection } from './projection';
import type { ChatSink } from './pages/Chat';
import { noteSubagentExternal } from './ext-agent-logos';

/** D34 串态收口的投影空态(D42 自 App.tsx 随连接装配迁入导出——openSession/backHome 清零与
 *  连接回调 onReset/onResetSession 整替共此一口径) */
export const EMPTY_PROJECTION = (): SessionProjection => ({ board: emptyBoard(), sessionTodos: [], delegations: [], team: [], teams: [] });

/** P1 Task 8 live 帧节流窗(毫秒):100ms 尾随——突发 token/工具帧期间板/委派/子智能体投影至多
 *  每 100ms 一次 setState */
const LIVE_THROTTLE_MS = 100;

/**
 * 4A-5 侧栏 recentVersion bump 判据(纯函数,单测直测):仅主链 run 起跑/收束/失败
 * (model-start/done/error 且 payload.subagent 缺席)才刷侧栏——G14.52 口径收窄。
 * 子智能体起停不改变会话行运行圆点(G14.2xx 运行态只认主链帧),不刷无副作用；
 * error 同步刷新侧栏时间锚点（失败事件也重置「刚刚」）。
 */
export function shouldBumpRecentVersion(e: SessionEvent): boolean {
  if (e.type !== 'model-start' && e.type !== 'done' && e.type !== 'error') return false;
  return typeof e.payload?.subagent !== 'string';
}

/** 活帧节流队列对(板/委派投影 + 子智能体桶折叠);板队项带会话标签——flush 时按当前会话过滤 */
interface LiveThrottles {
  board: ReturnType<typeof createTrailingQueue<{ sessionId: string; e: SessionEvent }>>;
  acts: ReturnType<typeof createTrailingQueue<{ sessionId: string; fold: (a: AgentActivities) => AgentActivities }>>;
}

/** 连接装配依赖面(D42 外提):路由/投影回调闭包取首渲染值(装配一次 []),会话切换经
 *  sessionRef/各 ref 免闭包陈旧——与原 AppShell 内联 effect 同口径 */
export interface ConnectionWiringDeps {
  sessionRef: MutableRefObject<string>;
  chatSinkRef: MutableRefObject<ChatSink | null>;
  sideSinksRef: MutableRefObject<Map<string, MutableRefObject<ChatSink | null>>>;
  /** side 父会话表(sideId→主会话;「辅助投影挂主对话下」):板/委派 live 帧按此并入主投影 */
  sideParentRef: MutableRefObject<Map<string, string>>;
  /** journal 铸造推送(「主动推送是基本能力」):升级链稳定身份即刻回填 */
  onJournalMinted: (sessionId: string, journalId: string) => void;
  boardPendingRef: MutableRefObject<Array<{ e: SessionEvent; seq: number }>>;
  boardSeedingRef: MutableRefObject<boolean>;
  /** 近期板帧环(面板刷新快照整替后 seq 门重放源;缺省=不记) */
  boardRecentRef?: MutableRefObject<Array<{ e: SessionEvent; seq: number }>>;
  shadowHydrateRef: MutableRefObject<((sessionId: string) => void) | null>;
  shadowHydratedRef: MutableRefObject<Set<string>>;
  shadowHydratingRef: MutableRefObject<Set<string>>;
  shadowBufRef: MutableRefObject<Map<string, Array<{ e: SessionEvent; seq: number }>>>;
  /** 水合 cut 水位:seq≤cut 的迟到 seedShadow 帧丢弃(见 useShadowHydrationRefs.shadowCutRef) */
  shadowCutRef: MutableRefObject<Map<string, number>>;
  /** 水合整替前的同源 live folds 丢弃口(wiring 装配期赋值;App 转交 bindShadowHydration):
   *  attach seedShadow 突发帧在 hydrating 置位前已入 100ms 尾随队列——settle 整替若先于 flush,
   *  过期 fold 落在重建态上即第二遍应用(重复时间线病根);丢弃安全前提=影子帧落档先于广播 */
  dropPendingActsRef: MutableRefObject<((sessionId: string) => void) | null>;
  connRef: MutableRefObject<Connection | null>;
  reopenBoardSeedWindow: () => void;
  bumpActs: (sessionId: string, fold: (a: AgentActivities) => AgentActivities) => void;
  setRecentVersion: Dispatch<SetStateAction<number>>;
  setRunningIds: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setProjection: Dispatch<SetStateAction<SessionProjection>>;
  setTodoBatches: Dispatch<SetStateAction<import('./pages/Chat').TodoBatch[]>>;
  setConnState: Dispatch<SetStateAction<ConnectionState>>;
  /** 后台任务账本 live(bg-task 事件 upsert;开会话/手动刷新仍走 GET) */
  setBgTasks: Dispatch<SetStateAction<BgTaskRow[]>>;
  /** 记忆/学习技能清单变点(catalog-changed → 对应页签重拉) */
  setCatalogTick: Dispatch<SetStateAction<{ memory: number; learned: number }>>;
  /** expose 状态帧转发(远程暴露 Task 6;可选——旧装配面零感知):帧分发 transport 分支单点直转,
   *  回调闭包装配期固定——宿主侧自持 ref/state,免陈旧 */
  onExpose?: (snapshot: ExposeSnapshotMsg) => void;
  /** 隧道单消费槽踢下线(反馈轮;可选):服务端 4001 关闭连接时直转——宿主置 kicked
   *  横幅(「链接已在其他设备打开」),可选本机面永不触发 */
  onSuperseded?: () => void;
}

/**
 * 单连接装配（D42 自 App.tsx 钩子化，行搬运零逻辑变化）：createConnection 一次装配（[]），
 * onEvent 单 WS 收全会话帧（sessionRef 判据过滤他会话——本会话帧经 chatSinkRef 转投 Chat；
 * task/gate 走板投影 seq 门、delegation 双投板面+子智能体桶、subagent 另轨影子截流），
 * onReset 清投影+播种窗重开+影子重水合，G4 挂起面经 sessionRef 过滤转投。卸载 close+清
 * connRef/实例。
 */
export function useConnectionWiring(deps: ConnectionWiringDeps): Connection | null {
  const [connInstance, setConnInstance] = useState<Connection | null>(null);
  // P1 Task 8 live 帧节流队列(装配一次,回调闭包取首渲染值同 effect 口径):板/委派投影事件与
  // 子智能体桶折叠各自 100ms 尾随合并——流式突发帧的高频 setState 收敛;水合/播种回放路径旁路直投
  const throttleRef = useRef<LiveThrottles | null>(null);
  if (throttleRef.current === null) {
    throttleRef.current = {
      board: createTrailingQueue<{ sessionId: string; e: SessionEvent }>((items) => {
        deps.setProjection((p) => {
          let { board, delegations, teams, team } = p;
          for (const it of items) {
            // 切换后窗尾 drain 的陈会话事件弃用——切会话不清队,无标签则 A 的事件套进 B 的板(D34 串态);
            // 按 flush 时当前会话过滤,陈帧丢弃(权威态重播种自愈)
            // 「辅助投影挂主对话下」:本会话帧+本主会话的 side 会话帧都并入投影
            if (it.sessionId !== deps.sessionRef.current && deps.sideParentRef.current.get(it.sessionId) !== deps.sessionRef.current) continue;
            const e = it.e;
            if (e.type === 'team-created') {
              teams = applyTeamNameEvent(teams, e);
            } else if (e.type === 'teammate-created') {
              team = applyTeamMemberEvent(team, e);
            } else if (e.type.startsWith('delegation-')) {
              delegations = applyDelegation(delegations, e);
              // 成员 busy 与委派同拍直播(teammate execute 起止已推 delegation-*)
              team = applyTeamMemberEvent(team, e);
            } else {
              board = applyBoardEvent(board, boardEventFrom(e));
              // task-created 携 teamName：卡头直播，不等快照刷新
              if (e.type === 'task-created') teams = applyTeamNameEvent(teams, e);
            }
          }
          return { ...p, board, delegations, teams, team };
        });
      }, LIVE_THROTTLE_MS),
      acts: createTrailingQueue<{ sessionId: string; fold: (a: AgentActivities) => AgentActivities }>((items) => {
        for (const it of items) deps.bumpActs(it.sessionId, it.fold);
      }, LIVE_THROTTLE_MS),
    };
  }
  const throttles = throttleRef.current;
  deps.dropPendingActsRef.current = (sessionId: string): void => {
    throttles.acts.drop((it) => it.sessionId !== sessionId);
  };
  useEffect(() => {
    const {
      sessionRef, chatSinkRef, sideSinksRef, boardPendingRef, boardSeedingRef, boardRecentRef,
      shadowHydrateRef, shadowHydratedRef, shadowHydratingRef, shadowBufRef, shadowCutRef, connRef,
      reopenBoardSeedWindow, bumpActs, setRecentVersion, setRunningIds, setProjection,
      setTodoBatches, setConnState, setBgTasks, setCatalogTick, onExpose, onSuperseded,
    } = deps;
    const conn = createConnection({
      baseUrl: import.meta.env.VITE_SERVE_URL ?? location.origin,
      onExpose,
      onSuperseded,
      onEvent: (sessionId, e: SessionEvent, seq: number) => {
        // 外置子智能体路由表（会话级）：事件盖戳/队友创建/spawn 入参 -> label->external id
        const p0 = e.payload;
        const ext0 = typeof p0?.externalAgent === 'string' && p0.externalAgent !== '' ? p0.externalAgent : undefined;
        if (ext0 !== undefined) {
          if (typeof p0?.subagent === 'string' && p0.subagent !== '') noteSubagentExternal(p0.subagent, ext0);
          else if (e.type === 'teammate-created' && typeof p0?.name === 'string' && p0.name !== '') noteSubagentExternal(p0.name, ext0);
        }
        if (e.type === 'tool-call' && (e.text === 'spawn' || e.text === 'create_agent_teammate')) {
          const inp = p0?.input as Record<string, unknown> | undefined;
          const lbl = e.text === 'spawn' ? inp?.label : inp?.name;
          const ex = inp?.external;
          if (typeof lbl === 'string' && lbl !== '' && typeof ex === 'string' && ex !== '') noteSubagentExternal(lbl, ex);
        }
        let sidePassthrough = false;
        // G14.2xx 运行态按会话记:任一会话起跑点亮其行;收束只熄自己(跨会话切换/恢复不误熄不卡转圈)
        // 后台任务(子智能体)帧不计会话运行态（「后台任务执行中,不是主 agent
        // 执行,不应该显示运行中图标」）:子 Reactor 的 model-start/done 经 subagent.onEvent 原样
        // 并入本会话流（payload.subagent 标记）。运行态只认主链帧(payload.subagent 缺席)
        const subFrame = typeof e.payload?.subagent === 'string';
        // 4A-5 recentVersion bump 判据单点 shouldBumpRecentVersion(口径见其 JSDoc)
        if (shouldBumpRecentVersion(e)) setRecentVersion((v) => v + 1);
        if (e.type === 'model-start' && !subFrame) setRunningIds((s) => (s.has(sessionId) ? s : new Set([...s, sessionId])));
        else if ((e.type === 'done' || e.type === 'error') && !subFrame) setRunningIds((s) => (s.has(sessionId) ? new Set([...s].filter((x) => x !== sessionId)) : s));
        if (sessionId !== sessionRef.current) {
          // 「辅助投影挂主对话下」:本主会话名下 side 会话的板/委派/子智能体
          // 帧继续走主投影管线(下方队列按 sideParentRef 过滤并入);仅
          // 非本主会话名下的他会话帧在此丢弃
          if (typeof e.payload?.subagent !== 'string') sideSinksRef.current.get(sessionId)?.current?.on(e, seq);
          if (deps.sideParentRef.current.get(sessionId) !== sessionRef.current) return;
          // side 穿透帧只允许进板/委派/子智能体投影管线(下方 team-/task-/delegation-/agent-message/
          // subagent 分支),绝不落主聊天 sink——辅助会话的运行/消息不得渲染进主会话流。
          // 投影分支消化完的帧经末尾此旗截停
          sidePassthrough = true;
        }
        if (e.type === 'bg-task') {
          // 面板按打开会话隔离（「后台任务还是可以看到,会话没有隔离吗」）:
          // bg-task 直播只收当前打开会话,他会话帧不进本面板;真值面=切会话/开签 GET /session/:id/tasks 播种
          if (sessionId === sessionRef.current) setBgTasks((rows) => applyBgTaskEvent(rows, e));
          return;
        }
        if (e.type === 'catalog-changed') {
          const kind = typeof e.payload?.kind === 'string' ? e.payload.kind : '';
          if (kind === 'memory') setCatalogTick((t) => ({ ...t, memory: t.memory + 1 }));
          else if (kind === 'learned') setCatalogTick((t) => ({ ...t, learned: t.learned + 1 }));
          return;
        }
        if (boardRecentRef !== undefined && (e.type === 'team-created' || e.type === 'teammate-created' || e.type.startsWith('task-') || e.type.startsWith('delegation-'))) {
          const ring = boardRecentRef.current;
          ring.push({ e, seq });
          if (ring.length > 1000) ring.splice(0, ring.length - 1000);
        }
        if (e.type === 'team-created' || e.type === 'teammate-created' || e.type.startsWith('task-')) {
          // G6 seq 门:播种窗内缓冲(onSeeded 后过滤重放),窗外直投；team/teammate-created 与板事件同窗
          if (boardSeedingRef.current) boardPendingRef.current.push({ e, seq });
          else throttles.board.push({ sessionId, e }); // P1 Task 8:live 板事件 100ms 尾随合并(水合/回放路径不经此)
          return;
        }
        if (e.type.startsWith('delegation-')) {
          if (boardSeedingRef.current) boardPendingRef.current.push({ e, seq });
          else {
            throttles.board.push({ sessionId, e });
            // G8d:delegation 起止无 subagent 标签——payload.label 命中既有卡才改状态(Runner 权威
            // 终语:ended failed → error·done → done;未建卡原引用返回,React 同引用即免重渲染)
            throttles.acts.push({ sessionId, fold: (a) => applyAgentEvent(a, e) });
          }
        }
        if (e.type === 'agent-message') {
          // 收件人转录气泡与主会话 notice 同源事件:to=leader 的卡由 reducer 原样跳过
          throttles.acts.push({ sessionId, fold: (a) => applyAgentEvent(a, e) });
        }
        if (typeof e.payload?.subagent === 'string') {
          // G14.2xx b 影子水合在途:subagent 帧截流缓冲(落定按 seq>cut 重放)——防清零重放丢在途帧
          const buf = shadowBufRef.current.get(sessionId);
          if (shadowHydratingRef.current.has(sessionId) && buf !== undefined) {
            buf.push({ e, seq });
            return;
          }
          // 水合已落定:seq≤cut 的迟到 seedShadow 帧丢弃(journal 全量已含,再应用=工具+正文双渲染)
          const cut = shadowCutRef.current.get(sessionId);
          if (cut !== undefined && seq <= cut) return;
          // G8d 子智能体事件另轨(Agents 标签聚合):不投 chat——chat reducer 入口另有同判过滤兜底
          // (种子重放等路径仍过 reducer,零害保留);建卡/行化/水位在此单点归约
          throttles.acts.push({ sessionId, fold: (a) => applyAgentEvent(a, e) });
          return;
        }
        // side 穿透帧到此必已被投影分支消化(口径见上方置旗处),不投主聊天 sink
        if (sidePassthrough) return;
        chatSinkRef.current?.on(e, seq);
      },
      onReset: () => {
        // P1 Task 8:节流窗内挂起帧先落(信息保留),随后的权威清零覆盖——顺序不可倒(清零在先会丢窗内帧)
        throttles.board.flush();
        throttles.acts.flush();
        // 重连/首连同路径:板/委派投影清零 + 播种窗重开(随补发帧经 onSeeded 过滤重放;Chat 投影
        // 由 sink.reset 清+本会话重播种;welcome 无 sink 时帧被会话过滤,窗恒空悬挂至下次 openSession)
        reopenBoardSeedWindow();
        setProjection(EMPTY_PROJECTION()); // D34 串态收口:board/todos/delegations/team 一处整替
        setTodoBatches([]);
        setBgTasks([]);
        if (sessionRef.current !== '') bumpActs(sessionRef.current, () => ({})); // G8d:仅当前会话桶清零(重连影子水合重建;他会话缓存不动)
        chatSinkRef.current?.reset();
        // G14.2xx b 重连影子重水合:WS 回放已不含 shadow 帧(环窗溢出+回放面跳过,恢复唯一入口=
        // journal 水合),清零后对在座会话即刻拉取重建(在座会话切走再回/重连同路径)
        if (sessionRef.current !== '') {
          shadowHydratedRef.current.delete(sessionRef.current);
          shadowHydrateRef.current?.(sessionRef.current);
        }
      },
      // G4 挂起面装配:连接层回调闭包固定,经 sessionRef 过滤本会话后转投 Chat sink(卡片区);
      //  他会话挂起卡不显(本会话外无渲染面),他会话 reset 不触发重播种
      onApproval: (sessionId, pid, req) => {
        setRecentVersion((v) => v + 1); // 挂起确认到达刷侧栏(「?」图标:awaiting 标注跟手)
        if (sessionId !== sessionRef.current) {
          sideSinksRef.current.get(sessionId)?.current?.onApproval(pid, req);
          return;
        }
        chatSinkRef.current?.onApproval(pid, req);
      },
      onAsk: (sessionId, pid, req) => {
        setRecentVersion((v) => v + 1); // 同上:ask 挂起到达刷侧栏
        if (sessionId !== sessionRef.current) {
          sideSinksRef.current.get(sessionId)?.current?.onAsk(pid, req);
          return;
        }
        chatSinkRef.current?.onAsk(pid, req);
      },
      // 阶段三 plan-arm(spec §5.1):plan-approval 挂起帧同 approval/ask 装配形态——本会话过滤后
      // 转投 Chat sink(卡片区);他会话挂起不显
      onPlanApproval: (sessionId, pid, req) => {
        setRecentVersion((v) => v + 1); // 同上:plan 确认到达刷侧栏
        if (sessionId !== sessionRef.current) {
          sideSinksRef.current.get(sessionId)?.current?.onPlanApproval(pid, req);
          return;
        }
        chatSinkRef.current?.onPlanApproval(pid, req);
      },
      onResetSession: (sessionId) => {
        if (sessionId !== sessionRef.current) {
          sideSinksRef.current.get(sessionId)?.current?.resetSession();
          return;
        }
        // G3.5 交接 d 收口(G5):会话维 reset 清 board/delegations 投影(仅连接级 onReset 清的缺口
        //  ——会话 reset 后旧任务悬挂)+ 播种窗重开清缓冲(窗内帧属旧板,弃);Chat 卡区清+重播种经 sink
        throttles.board.flush(); // P1 Task 8:窗内挂起帧先落再清(同 onReset 顺序纪律)
        throttles.acts.flush();
        reopenBoardSeedWindow();
        setProjection(EMPTY_PROJECTION()); // D34 串态收口:sessionTodos 漏清三处之一随收口补齐(纪律落实)
        setTodoBatches([]);
        setBgTasks([]);
        if (sessionRef.current !== '') bumpActs(sessionRef.current, () => ({})); // G8d:会话维 reset 清当前桶(swap 新 Harness,旧卡作废)
        chatSinkRef.current?.resetSession();
      },
      onStateChange: setConnState,
    });
    connRef.current = conn;
    setConnInstance(conn);
    return () => {
      connRef.current = null;
      setConnInstance(null);
      conn.close();
      throttles.board.dispose(); // P1 Task 8:卸载弃节流缓冲(在途窗不再 apply)
      throttles.acts.dispose();
    };
    // 装配一次:回调闭包固定取首渲染值,可变面全经 ref 转发(原 AppShell 内联 effect 同口径)
  }, []);
  // 4B-3 focus 上行单点（brief 裁定:openSessionId 变化与 side 列表变化时经 sendFocus 上行,
  // debounce/合并不强求——切会话频率低）:本装配每次 App 渲染都在场,focus 键由 ref 现算——
  // App 随 openSessionId/辅助列表变更重渲染时键变即重发;连接就位（connInstance 非空）才发,
  // 欢迎页 sessionRef 为空串由 transport 侧 no-op（不声明=全量,旧客户端形态）。服务端语义:
  // focusSet=开会话+辅助会话,他会话 token/reasoning 被滤,状态边界帧恒达;从未上行过的连接
  // （含旧客户端/测试工具）全量广播零破坏。
  const focusSideIds = [...deps.sideParentRef.current.entries()]
    .filter(([, parent]) => parent === deps.sessionRef.current)
    .map(([sid]) => sid)
    .sort();
  const focusKey = `${deps.sessionRef.current}|${focusSideIds.join(',')}`;
  useEffect(() => {
    if (connInstance === null) return;
    connInstance.sendFocus(deps.sessionRef.current, focusSideIds);
    // 键=focusKey 现算串（connInstance 就位/会话或辅助列表变化即重发）;refs 现读免陈旧
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connInstance, focusKey]);
  return connInstance;
}
