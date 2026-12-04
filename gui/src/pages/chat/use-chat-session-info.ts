import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Connection } from '../../connection';
import type { ChatState } from '../../chat-reducer';
import { useConfigChanged } from '../../settings/use-config-changed';

/** 模型 pill 数据形态单源：sessionModel 返回类型直推（choices 内含 supportsImages 图片能力位），防三处内联漂移 */
type SessionModelInfo = Awaited<ReturnType<Connection['sessionModel']>>;

/** 模型 pill 与上下文圆环数据面(D32 第六批批F-6 自 Chat.tsx 平移,行为零变化):sessionModel
 *  挂载拉取/sessionContext 四路触发(挂载/idle 收尾/运行中 4s 轮询/悬停展开)/run 轮数计数。 */
export function useChatSessionInfo(deps: {
  readonly conn: Connection;
  readonly sessionId: string;
  readonly chat: ChatState;
  /** 前台座门(2026-11-18 多会话卡顿轮):隐藏驻留座停 4s 上下文轮询/收尾刷新——隐藏席
   *  status 冻在离开时值,「运行中」会无限轮询;切回 active 翻转自动补一次(见 refreshCtx 依赖) */
  readonly active?: boolean;
}): {
  modelInfo: SessionModelInfo | null;
  setModelInfo: Dispatch<SetStateAction<SessionModelInfo | null>>;
  ctxInfo: { total: number; window: number; parts: Array<{ id: string; tokens: number; count: number }> } | null;
  refreshCtx: () => void;
  runCount: number;
} {
  const { conn, sessionId, chat, active = true } = deps;
  const [modelInfo, setModelInfo] = useState<SessionModelInfo | null>(null);
  const cfgTicks = useConfigChanged(conn);
/** 模型 pill 数据源(G10-C4):挂载即拉(choices 空=不可切,钮隐藏);settings/providers 变更帧到来重拉——
 *  daemon 收帧前已热重载模型层,不重拉则药丸停在旧态(2026-11-09「欢迎页有模型、会话页默认模型」) */
useEffect(() => {
  conn.sessionModel(sessionId).then(
    (info) => setModelInfo(info),
    () => setModelInfo({ current: undefined, choices: [] }),
  );
}, [conn, sessionId, cfgTicks.settings, cfgTicks.providers]);

/** G14.18 上下文圆环数据:sessionContext 拉取单点——挂载/run 收尾(status 回 idle)/运行中
 *  4s 轮询/悬停展开(圆环 onOpen)四路触发;失败静默保旧值(圆环退化为 0 占用不扰流区)。
 *  G14.21 parts 透传:上下文构成逐段明细(弹层组成面) */
const [ctxInfo, setCtxInfo] = useState<{ total: number; window: number; parts: Array<{ id: string; tokens: number; count: number }> } | null>(null);
const refreshCtx = useCallback((): void => {
  if (typeof conn.sessionContext !== 'function') return;
  conn.sessionContext(sessionId).then(
    (b) => setCtxInfo({ total: b.total, window: b.window, parts: b.parts ?? [] }),
    () => undefined,
  );
}, [conn, sessionId]);
useEffect(() => {
  setCtxInfo(null);
  refreshCtx();
}, [refreshCtx]);
useEffect(() => {
  if (!active) return; // 隐藏驻留座:零后台轮询(切回 active 翻转重跑本 effect 补一次刷新)
  if (chat.status !== 'idle') return; // run 收尾刷新(运行中由下方轮询与悬停面覆盖)
  refreshCtx();
}, [chat.status, refreshCtx, active]); // eslint-disable-line react-hooks/exhaustive-deps -- status 回 idle 即轮尾信号
useEffect(() => {
  if (!active || chat.status !== 'running') return;
  const iv = setInterval(refreshCtx, 4000);
  return () => clearInterval(iv);
}, [chat.status, refreshCtx, active]);
/** 会话任务轮数(run 条计数——圆环弹层「轮次」;回放种子条同口径)。4B-1 冻结化:run 条 append-only
 *  (入列/淘汰即 sv 翻面),entries 经 ref 快照、依赖=结构键——流式 token/thinking 帧零重算 */
const entriesRef = useRef(chat.entries);
entriesRef.current = chat.entries;
const runCount = useMemo(() => {
  let n = 0;
  for (const e of entriesRef.current) if (e.kind === 'run') n += 1;
  return n;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- entries 走 ref 快照;依赖=结构键
}, [chat.structureVersion, chat.seedGen]);
  return { modelInfo, setModelInfo, ctxInfo, refreshCtx, runCount };
}
