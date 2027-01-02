import { useCallback } from 'react';
import type { MutableRefObject, ReactNode } from 'react';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';
import { ChatEntryView, CommandEntryView, RunEntryView, ThinkingEntryView, UserEntryView } from './EntryViews';
import { ToolEntryView } from './ToolEntry';
import { ToolSegBlock } from './ToolGroups';
import { isMidRunInsert } from './use-chat-fold';
import { McpAppBlock } from '../../surfaces/mcp-app/McpAppBlock';
import type { MessageListProps } from './message-list-types';
import type { DayGroup } from './message-list-types';
import type { MessageCallbacks } from './use-message-callbacks';
import type { UnitSpan } from './transcript-units';

/** MessageList 拆分行渲染叶（D73 立项批一）：行渲染装配闭包族（renderTool/renderThinking/
 *  renderAssistant/renderFoldEntry/renderUnit）自宿主迁出——「每种条目怎么渲染」一个职责,
 *  与虚拟化引擎分立。逐字平迁：useCallback 体与依赖数组原样保留(入参解构用回原局部名,
 *  依赖比对值逐引用相同),memo 判等面零变化。renderTool/Thinking/Assistant/FoldEntry 仅
 *  renderUnit 消费,留叶内私有;公开面=renderUnit(宿主切片循环直用) */

export interface MessageRendererArgs {
  props: MessageListProps;
  callbacks: MessageCallbacks;
  conn: Connection;
  sessionId: string;
  journalId: string | undefined;
  root: string | undefined;
  sideChat: boolean | undefined;
  viewScope: string;
  hiddenKeys: ReadonlySet<string>;
  collapsedRuns: ReadonlySet<string>;
  runFooterByEntry: ReadonlyMap<string, ChatEntry>;
  /** 在途轮折叠段键集(宿主 4A-6 派生,引用稳定化在宿主) */
  liveRunSegs: ReadonlySet<string>;
  /** 块模型组表镜像(渲染期取组条目,宿主持有) */
  dayGroupsRef: MutableRefObject<DayGroup[]>;
}

/** 行渲染装配:回调以 useCallback 封存(滚动期依赖全稳)——配合 UnitView 的
 *  memo,切片换界时只渲染新进视口的块,已挂载块整段 bail-out */
export function useMessageRenderers(args: MessageRendererArgs): {
  renderUnit: (u: UnitSpan) => ReactNode;
} {
  const { props, callbacks, conn, sessionId, journalId, root, sideChat, viewScope, hiddenKeys, collapsedRuns, runFooterByEntry, liveRunSegs, dayGroupsRef } = args;
  const {
    callIdOfStable,
    taskNameOfStable,
    taskAgentOfStable,
    toggleRunStable,
    onEntryOpenDiffStable,
    onEntryRestoreStable,
    onOpenFileArg,
    onOpenDiffArg,
    onOpenAgentArg,
    onOpenTaskArg,
    teamNameOfArg,
    onOpenTurnArg,
    onTurnRestoreArg,
    onForkArg,
    onOpenSessionArg,
    onSendArg,
    onOpenSunxArg,
    onOpenSunxBubbleArg,
  } = callbacks;
  const { retry, onOpenImage, onOpenWeb, channelPlatform } = props;
  const renderTool = useCallback((e2: ChatEntry) => (
    <ToolEntryView
      key={e2.key}
      entry={e2}
      conn={conn}
      sessionId={sessionId}
      viewScope={viewScope}
      callId={callIdOfStable(e2)}
      root={root}
      onOpenFile={onOpenFileArg}
      onOpenDiff={onOpenDiffArg}
      onOpenAgent={onOpenAgentArg}
      onOpenTask={onOpenTaskArg}
      onOpenTodos={props.onOpenTodos}
      onOpenArtifacts={props.onOpenArtifacts}
      taskNameOf={taskNameOfStable}
      taskAgentOf={taskAgentOfStable}
      teamNameOf={teamNameOfArg}
      teams={props.teams}
      onOpenSunxBubble={onOpenSunxBubbleArg}
    />
  ), [conn, sessionId, viewScope, callIdOfStable, root, onOpenFileArg, onOpenDiffArg, onOpenAgentArg, onOpenTaskArg, props.onOpenTodos, props.onOpenArtifacts, taskNameOfStable, taskAgentOfStable, teamNameOfArg, props.teams, onOpenSunxBubbleArg]);
  const renderThinking = useCallback((e2: ChatEntry) => <ThinkingEntryView key={e2.key} entry={e2} foldScope={viewScope} />, [viewScope]);
  const renderAssistant = useCallback((e2: ChatEntry) => <ChatEntryView key={e2.key} entry={e2} onOpenDiff={onEntryOpenDiffStable} onOpenTurn={onOpenTurnArg} onTurnRestore={onTurnRestoreArg} onOpenAgent={onOpenAgentArg} sideChat={sideChat} viewScope={viewScope} sessionId={sessionId} journalId={journalId} conn={conn} onSubmitPlain={props.onSubmitPlain} />, [onEntryOpenDiffStable, onOpenTurnArg, onTurnRestoreArg, onOpenAgentArg, sideChat, viewScope, sessionId, journalId, conn, props.onSubmitPlain]);
  const renderFoldEntry = useCallback((e2: ChatEntry) => {
    if (e2.kind === 'user') {
      return (
        <UserEntryView
          key={e2.key}
          entry={e2}
          insert
          onSend={onSendArg}
          onOpenSunx={onOpenSunxArg}
          rewindOps={props.rewindOps}
          composerEnv={props.composerEnv}
          onOpenFile={onOpenFileArg}
          onOpenImage={onOpenImage}
          conn={conn}
          root={root}
          sideChat={sideChat}
          platform={channelPlatform}
          foldScope={viewScope}
        />
      );
    }
    return (
      <ChatEntryView
        key={e2.key}
        entry={e2}
        onOpenDiff={onEntryOpenDiffStable}
        onOpenTurn={onOpenTurnArg}
        onTurnRestore={onTurnRestoreArg}
        onOpenAgent={onOpenAgentArg}
        onOpenFile={onOpenFileArg}
        sideChat={sideChat}
        conn={conn}
        sessionId={sessionId}
        journalId={journalId}
        viewScope={viewScope}
        root={root}
        onOpError={props.onOpError}
        onOpenWeb={onOpenWeb}
        onRunInTerminal={props.onRunInTerminal}
        onOpenArtifacts={props.onOpenArtifacts}
        onSubmitPlain={props.onSubmitPlain}
      />
    );
  }, [onSendArg, onOpenSunxArg, props.rewindOps, props.composerEnv, onOpenFileArg, onOpenImage, conn, sessionId, journalId, viewScope, root, props.onOpError, onOpenWeb, props.onRunInTerminal, props.onOpenArtifacts, props.onSubmitPlain, onEntryOpenDiffStable, onOpenTurnArg, onTurnRestoreArg, onOpenAgentArg, sideChat]);
  /** 按块渲染(分支:日分隔/命令三态/折叠段/run/用户/正文)。
   *  滑动去重渲:回调以 useCallback 封存(滚动期依赖全稳)——配合 UnitView 的
   *  memo,切片换界时只渲染新进视口的块,已挂载块整段 bail-out */
  const renderUnit = useCallback((u: UnitSpan): ReactNode => {
    // 日分隔行退役(「去掉主对话日期行的写入」):day 块不再产生,渲染分支同步撤
    const groupEntries = dayGroupsRef.current[u.group]!.entries;
    if (u.kind === 'seg') {
      const segEntries = groupEntries.slice(u.start, u.end);
      return (
        <ToolSegBlock
          key={u.key}
          seg={segEntries}
          closed={hiddenKeys.has(segEntries[0]!.key)}
          taskAgentOf={taskAgentOfStable}
          runFolded={liveRunSegs.has(u.key)}
          foldScope={viewScope}
          renderTool={renderTool}
          renderThinking={renderThinking}
          renderAssistant={renderAssistant}
          renderEntry={renderFoldEntry}
        />
      );
    }
    const entry = groupEntries[u.start]!;
    if (u.kind === 'app') {
      if (entry.ui === undefined) return null;
      return (
        <McpAppBlock
          key={u.key}
          server={entry.ui.server}
          resourceUri={entry.ui.resourceUri}
          conn={conn}
          sessionId={sessionId}
          toolInput={entry.input}
          toolResult={entry.result !== undefined ? { text: entry.result.full ?? entry.result.text, ok: entry.result.ok } : undefined}
          onSubmitMessage={props.onSubmitPlain}
        />
      );
    }
    if (u.kind === 'cmd') return <CommandEntryView key={entry.key} entry={entry} />;
    if (u.kind === 'run') {
      return (
        <RunEntryView
          key={entry.key}
          entry={entry}
          wake={entry.wake}
          scheduled={entry.schedule === true ? true : undefined}
          restored={entry.restored === true ? true : undefined}
          goalIteration={entry.goalIteration}
          onOpenTask={onOpenTaskArg}
          taskAgentOf={taskAgentOfStable}
          collapsed={collapsedRuns.has(entry.key)}
          onToggle={toggleRunStable}
          retry={entry.streaming === true ? retry : undefined}
        />
      );
    }
    if (u.kind === 'user') {
      const insert = sideChat === true || isMidRunInsert(groupEntries, u.start);
      return (
        <UserEntryView
          key={entry.key}
          entry={entry}
          insert={insert}
          onSend={onSendArg}
          onOpenSunx={onOpenSunxArg}
          rewindOps={props.rewindOps}
          composerEnv={props.composerEnv}
          onOpenFile={onOpenFileArg}
          onOpenImage={onOpenImage}
          conn={conn}
          root={root}
          sideChat={sideChat}
          platform={channelPlatform}
          foldScope={viewScope}
        />
      );
    }
    return (
      <ChatEntryView
        key={entry.key}
        entry={entry}
        footerRun={runFooterByEntry.get(entry.key)}
        onOpenDiff={onEntryOpenDiffStable}
        onRestore={onEntryRestoreStable}
        onFork={onForkArg}
        onOpenFile={onOpenFileArg}
        onOpenAgent={onOpenAgentArg}
        onOpenSession={onOpenSessionArg}
        onOpenTurn={onOpenTurnArg}
        onTurnRestore={onTurnRestoreArg}
        conn={conn}
        sessionId={sessionId}
        journalId={journalId}
        viewScope={viewScope}
        root={root}
        onOpError={props.onOpError}
        onOpenWeb={onOpenWeb}
        onRunInTerminal={props.onRunInTerminal}
        onOpenArtifacts={props.onOpenArtifacts}
        sideChat={sideChat}
        onSubmitPlain={props.onSubmitPlain}
      />
    );
  }, [hiddenKeys, liveRunSegs, renderTool, renderThinking, renderAssistant, renderFoldEntry, collapsedRuns, onOpenTaskArg, toggleRunStable, retry, sideChat, onSendArg, onOpenSunxArg, props.rewindOps, props.composerEnv, onOpenFileArg, onOpenImage, conn, root, runFooterByEntry, onEntryOpenDiffStable, onEntryRestoreStable, onForkArg, onOpenAgentArg, onOpenSessionArg, onOpenTurnArg, onTurnRestoreArg, sessionId, journalId, props.onOpError, onOpenWeb, props.onRunInTerminal, props.onOpenArtifacts, taskAgentOfStable, viewScope, props.onSubmitPlain]);
  return { renderUnit };
}
