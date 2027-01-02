import { useCallback } from 'react';
import type { MouseEvent as ReactMouseEvent, MutableRefObject } from 'react';
import type { ChatEntry } from '../../chat-reducer';
import type { MessageListProps } from './message-list-types';

/** MessageList 拆分回调稳定化叶（D73 立项批一,P1 域整体外提）：宿主回调 ref 镜像 + 零依赖
 *  稳定包装 + opt 在场透传 + Arg 求值,逐字平迁——回调引用逐渲染恒定的语义不变,行组件
 *  memo 判等面不破。返回面只收宿主/渲染叶消费的席位;包装中间层(*Stable 原*Opt)留叶内私有 */

export interface MessageCallbacks {
  /** 行点击 toggle 捕获回调(宿主 JSX onClickCapture 直用) */
  onEntryToggleClickStable: (e: ReactMouseEvent<HTMLDivElement>) => void;
  callIdOfStable: (e: ChatEntry) => string | undefined;
  taskNameOfStable: (id: string) => string;
  taskAgentOfStable: (id: string) => import('./tool-entry-data').TaskAgentRef | undefined;
  toggleRunStable: (key: string) => void;
  onEntryOpenDiffStable: (p: string) => void;
  onEntryRestoreStable: (p: string) => void | Promise<unknown>;
  /** opt() 求值产物(稳定包装或 undefined,两支引用各自恒定) */
  onOpenFileArg: ((p: string) => void) | undefined;
  onOpenDiffArg: ((callId: string, p: string) => void) | undefined;
  onOpenAgentArg: ((label: string, agentTitle: string, task?: string, activityKey?: string) => void) | undefined;
  onOpenTaskArg: ((ref: string) => void) | undefined;
  teamNameOfArg: ((ref: string) => string) | undefined;
  onOpenTurnArg: ((run: number, path: string) => void) | undefined;
  onTurnRestoreArg: ((run: number, paths: string[]) => Promise<Array<{ path: string; ok: boolean; stale?: boolean; noCheckpoint?: boolean }>>) | undefined;
  onForkArg: ((runKey: string) => void | Promise<unknown>) | undefined;
  onOpenSessionArg: ((sessionId: string) => void) | undefined;
  /** 可选回调缺省收口产物(编辑重发/Sunx 跳转面随可选 prop 缺席收 undefined) */
  onSendArg: ((text: string, images?: string[]) => Promise<void>) | undefined;
  onOpenSunxArg: ((jid: string, runSeq?: number) => void) | undefined;
  onOpenSunxBubbleArg: ((jid: string, text: string) => void) | undefined;
}

// P1 回调稳定化:宿主回调面(callIdOf/onOpen*/taskNameOf/toggleRun/submitText/onEntry*/onFork)
// 经 propsRef 取用,渲染期零重装配。opt():可选回调底层缺省时透传 undefined——行组件按
// 「prop 在场」分支渲染(如 spawn 行 onOpenAgent 在场才出链接),包装恒函数会伪造在场;
// 两分支引用各自恒定,memo 判等不破
export function useMessageCallbacks(props: MessageListProps, propsRef: MutableRefObject<MessageListProps>): MessageCallbacks {
  const opt = <T,>(wrapper: T, raw: T | undefined): T | undefined => (raw === undefined ? undefined : wrapper);
  const onOpenFileStable = useCallback((p: string) => propsRef.current.onOpenFile?.(p), []);
  const onOpenDiffStable = useCallback((callId: string, p: string) => propsRef.current.onOpenDiff?.(callId, p), []);
  const onEntryToggleClickStable = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    propsRef.current.onEntryToggleClick(e);
  }, []);
  const onOpenAgentStable = useCallback((label: string, agentTitle: string, task?: string, activityKey?: string) => propsRef.current.onOpenAgent?.(label, agentTitle, task, activityKey), []);
  const onOpenTaskStable = useCallback((ref: string) => propsRef.current.onOpenTask?.(ref), []);
  const onForkStable = useCallback((runKey: string) => propsRef.current.onFork?.(runKey), []);
  /** 可选回调在场判定同样走 ref(getter 零依赖稳定;返回值=包装或 undefined,两支引用各自恒定) */
  const onOpenFileOpt = useCallback(() => opt(onOpenFileStable, propsRef.current.onOpenFile), [onOpenFileStable]);
  const onOpenDiffOpt = useCallback(() => opt(onOpenDiffStable, propsRef.current.onOpenDiff), [onOpenDiffStable]);
  const onOpenAgentOpt = useCallback(() => opt(onOpenAgentStable, propsRef.current.onOpenAgent), [onOpenAgentStable]);
  const onOpenTaskOpt = useCallback(() => opt(onOpenTaskStable, propsRef.current.onOpenTask), [onOpenTaskStable]);
  const onForkOpt = useCallback(() => opt(onForkStable, propsRef.current.onFork), [onForkStable]);
  const onOpenSessionStable = useCallback((sid: string) => propsRef.current.onOpenSession?.(sid), []);
  const onOpenSessionOpt = useCallback(() => opt(onOpenSessionStable, propsRef.current.onOpenSession), [onOpenSessionStable]);
  const taskNameOfStable = useCallback((id: string) => propsRef.current.taskNameOf(id), []);
  const taskAgentOfStable = useCallback((id: string) => propsRef.current.taskAgentOf?.(id), []);
  const teamNameOfStable = useCallback((ref: string) => propsRef.current.teamNameOf?.(ref) ?? ref, []);
  const teamNameOfOpt = useCallback(() => opt(teamNameOfStable, propsRef.current.teamNameOf), [teamNameOfStable]);
  const callIdOfStable = useCallback((e: ChatEntry) => propsRef.current.callIdOf(e), []);
  const toggleRunStable = useCallback((key: string) => propsRef.current.toggleRun(key), []);
  // 图片随行二参必须透传(编辑卡重发原图);类型面用 unknown[] 收口——
  // UserEntryView 声明 string[]、ChatEntryView 声明 File[](历史口径),单签名不收则两处不可赋值
  const submitTextStable = useCallback((text: string, ...rest: unknown[]): Promise<void> => {
    const send = propsRef.current.submitText;
    if (send === undefined) return Promise.resolve(); // sunx=编辑链整闭(不可达兜底)
    return send(text, rest[0] as string[] | undefined);
  }, []);
  // 编辑重发面随可选 submitText 缺席收口(Sunx 编辑入口关闭):undefined=气泡 Edit 钮不渲染
  const onSendArg = props.submitText !== undefined ? submitTextStable : undefined;
  // 跨 Sunx 来源行跳转:同可选收口——未配=来源行只读不跳
  const onOpenSunxStable = useCallback((jid: string, runSeq?: number) => propsRef.current.onOpenSunx?.(jid, runSeq), []);
  const onOpenSunxBubbleStable = useCallback((jid: string, text: string) => propsRef.current.onOpenSunxBubble?.(jid, text), []);
  const onOpenSunxArg = props.onOpenSunx !== undefined ? onOpenSunxStable : undefined;
  const onOpenSunxBubbleArg = props.onOpenSunxBubble !== undefined ? onOpenSunxBubbleStable : undefined;
  const onEntryOpenDiffStable = useCallback((p: string) => propsRef.current.onEntryOpenDiff(p), []);
  const onEntryRestoreStable = useCallback((p: string) => propsRef.current.onEntryRestore(p), []);
  const onOpenTurnStable = useCallback((run: number, path: string) => propsRef.current.onOpenTurn?.(run, path), []);
  const onTurnRestoreStable = useCallback((run: number, paths: string[]) => propsRef.current.onTurnRestore?.(run, paths) ?? Promise.resolve([]), []);
  const onOpenTurnOpt = useCallback(() => opt(onOpenTurnStable, propsRef.current.onOpenTurn), [onOpenTurnStable]);
  const onTurnRestoreOpt = useCallback(() => opt(onTurnRestoreStable, propsRef.current.onTurnRestore), [onTurnRestoreStable]);
  return {
    onEntryToggleClickStable,
    callIdOfStable,
    taskNameOfStable,
    taskAgentOfStable,
    toggleRunStable,
    onEntryOpenDiffStable,
    onEntryRestoreStable,
    onOpenFileArg: onOpenFileOpt(),
    onOpenDiffArg: onOpenDiffOpt(),
    onOpenAgentArg: onOpenAgentOpt(),
    onOpenTaskArg: onOpenTaskOpt(),
    teamNameOfArg: teamNameOfOpt(),
    onOpenTurnArg: onOpenTurnOpt(),
    onTurnRestoreArg: onTurnRestoreOpt(),
    onForkArg: onForkOpt(),
    onOpenSessionArg: onOpenSessionOpt(),
    onSendArg,
    onOpenSunxArg,
    onOpenSunxBubbleArg,
  };
}
