import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import { ArrowDown, Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { t } from '../i18n';
import { chaseScrollBottom, fmtTokens, messageTimeMs } from '../ui-util';
import type { AgentActivity } from './agent-activity';
import type { TaskBoardState } from '../projection';
import type { Connection } from '../connection';
import { ChatEntryView, CollapsibleBubble, ThinkingEntryView, ToolEntryView } from '../pages/Chat';
import { PlainUserText } from '../pages/chat/entry-user-bubble';
import { RunEntryView } from '../pages/chat/EntryViews';
import { TipButton } from '../pages/chat/RunFooter';
import { ToolSegBlock } from '../pages/chat/ToolGroups';
import { useCopyFeedback } from '../use-copy-feedback';
import { runFooterMapOf, taskNameResolverOf, teamNameResolverOf } from '../pages/chat/use-chat-derived';
import { collapsedHiddenKeys, isMidRunInsert, useAutoCollapseRuns } from '../pages/chat/use-chat-fold';
import { SelActionsOverlay } from '../pages/chat/SelActionsOverlay';
import { useUsageStats } from '../usage-stats';
import { extAgentCommandOf, extAgentIdOfLabel } from '../ext-agent-logos';
import { externalLogoOf, externalPresetNameOf } from '../settings/ExternalAgentsPane';
import type { ChatEntry } from '../chat-reducer';

/**
 * G14.175 子智能体只读转录标签页（agent 类型标签体）——**完全继承主对话渲染方式，只去掉输入框**
 * （用户裁决；TUI 子智能体面板同款实现）：assistant→ChatEntryView / thinking→ThinkingEntryView /
 * tool→ToolEntryView（动词两字化、图标、折叠壳与主对话同一套）。
 * - 用户输入 = 任务内容（活动流 taskBand 优先，缺省回落开档参数 task——spawn 行带 prompt/看板行带任务标题）
 * - G14.2xx 转录=同源内核投影条目直渲（applySubagentChatEvent 与主对话 applyChatEvent 走同一
 *   applyEvent 实现,tool 行 name/input/result 全量在场）
 * - G14.2xx 用户裁定四项对齐主对话：①头部=主对话同款运行态行+分割线；②工具/思考段走 ToolSegBlock
 *   （同类型相邻已完成工具行聚合，点击平级展开）；③流区底部加边距；④右下角回到底部钮
 * - G14.2xx b 六项对标收口：①run 条分派 RunEntryView（自带「运行中 Ns/已运行 Xs」行与单分割线）；
 *   ②底部 run-live-line（spinner+本轮 steps+tokens，同 Chat 末个 streaming run 基线差值口径）；
 *   ③工具行回调链补全（onOpenFile/onOpenDiff/onOpenAgent/onOpenTask/taskNameOf——与主对话逐项
 *   同构）；④正文文件链接与轮尾 RunFooter（复制+统计，无 fork）；⑤taskNameOf 走
 *   taskNameResolverOf 纯函数单点；⑥容器挂 .chat 类——间距系统与主对话完全同源
 * 活动流是会话内存态：页面刷新后从 journal subagent 行帧重放重建（seedShadow 同一消费通道）。
 */

interface AgentTranscriptTabProps {
  readonly conn: Connection;
  readonly sessionId: string;
  readonly activities: AgentActivity | undefined;
  readonly board: TaskBoardState;
  /** 开档定格的任务内容（用户输入兜底；无 taskBand 时上屏） */
  readonly task?: string;
  /** 任务定位:任务板/编排点开成员转录时携带的板任务 id——命中该任务气泡即滚至+闪光 */
  readonly focusTaskId?: string;
  /** 与主对话同构的回调链（App openTab 系注入；缺省=对应交互退化纯文本） */
  readonly onOpenFile?: (p: string) => void;
  /** 正文圈选:圈选正文浮出 添加到主对话/辅助对话 动作条 */
  readonly onInsertMain?: (text: string) => void;
  readonly onSideAsk?: (text: string) => void;
  readonly onOpenDiff?: (callId: string, p: string) => void;
  readonly onOpenAgent?: (label: string, agentTitle: string, task?: string) => void;
  /** leader 链接点击→主对话定位(「定位到主对话对应发送位置,不打开页签」):
   *  toLeader=本成员发给 leader 的消息(主对话里该成员的消息气泡);fromLeader=leader 发来的消息
   *  (主对话里 leader 发出它的发送团队消息工具行) */
  readonly onOpenLeader?: (m: { member: string; text: string; dir: 'toLeader' | 'fromLeader' }) => void;
  readonly onOpenTask?: (ref: string) => void;
  readonly teams?: readonly import('../projection').BoardTeamRef[];
}

/** G14.2xx 转录=同源内核投影条目直渲（agent-activity 卡挂 chat: ChatState,applySubagentChatEvent
 *  与主对话 applyChatEvent 走同一 applyEvent 实现）——tool 行 name/input/result 全量在场,与主对话
 *  逐字段同构 */

/** 转录页用户气泡(目标带/轮内插入统一件):折叠气泡+气泡外右下复制钮+时刻(
 *  「子智能体中任务气泡底部要显示时间,和其他气泡一致」——轮尾 RunFooter 的时刻同档,复制钮左侧)。
 *  只读——编辑能力与入口一并退役(「插入会话去掉编辑能力和入口,包括智能体
 *  团队的 send_message」;转录页的插入气泡本就是只读上下文回放)。copied/onCopy 沿页级
 *  useCopyFeedback 单点注入,memo 保流式帧零重渲染 */
const TranscriptUserBubble = memo(function TranscriptUserBubble({ text, insert, entryKey, ts, copied, onCopy, onOpenFile }: {
  text: string;
  insert?: boolean;
  entryKey?: string;
  /** 条目时刻(缺省=无时刻面:开档参数回落的任务文本无条目,不造时间) */
  ts?: number;
  copied: boolean;
  onCopy: () => void;
  /** 2026-12-17 用户实测「子智能体气泡 [x](skill:x) 没格式化成芯片」:走 PlainUserText 同源
   *  (实体 mdlink/@文件/⟦引用⟧ chip 化,不只是裸文本) */
  onOpenFile?: (p: string) => void;
}): JSX.Element {
  return (
    <div className={`entry entry-user child-user-entry${insert ? ' entry-user-insert' : ''}`} data-entry-key={entryKey}>
      <CollapsibleBubble text={text} render={(md) => <div className="child-user-text"><PlainUserText md={md} onOpenFile={onOpenFile} /></div>} />
      {/* 时刻+复制同排 hover 浮现(「怎么是常显,不是 hover 时显示?还有和复制按钮
          在同一行」):直接复用主对话用户气泡的 .user-actions 行(绝对定位挂气泡下沿、hover/focus
          才显),时刻在前复制钮在后,与主对话逐像素同款 */}
      <div className="user-actions">
        {ts !== undefined && <span className="user-time">{messageTimeMs(ts)}</span>}
        <TipButton
          className="user-action"
          tip={copied ? t('Copied', '已复制') : t('Copy', '复制')}
          label="Copy"
          icon={copied ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
          onClick={onCopy}
        />
      </div>
    </div>
  );
});

/** 轮耗时格式（品牌行右附；与主对话 runElapsed 同形但本地小件，避免跨模块导出） */
function fmtExtRoundDur(sec: number): string {
  if (sec < 60) return t(`${sec}s`, `${sec}秒`);
  if (sec < 3600) return t(`${Math.floor(sec / 60)}m ${sec % 60}s`, `${Math.floor(sec / 60)}分 ${sec % 60}秒`);
  return t(`${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`, `${Math.floor(sec / 3600)}小时 ${Math.floor((sec % 3600) / 60)}分`);
}

/** 外置智能体轮首品牌行：产品图标+产品名+状态耗时（运行中/已运行）；含工具/思考行时整行可点展开/折叠 */
function ExtRoundBrand({ logo, name, run, hasProcess, collapsed, onToggle }: {
  logo: string;
  name: string | undefined;
  run: ChatEntry;
  hasProcess: boolean;
  collapsed: boolean;
  onToggle: () => void;
}): JSX.Element {
  const [, setTick] = useState(0);
  const streaming = run.streaming === true;
  useEffect(() => {
    if (!streaming) return;
    const h = setInterval(() => setTick((v) => v + 1), 1_000);
    return () => clearInterval(h);
  }, [streaming]);
  const sec = run.seconds !== undefined
    ? run.seconds
    : streaming && run.ts !== undefined
      ? Math.max(0, Math.round((Date.now() - run.ts) / 1000))
      : undefined;
  const dur = sec !== undefined ? fmtExtRoundDur(sec) : undefined;
  const status = streaming
    ? dur !== undefined ? t(`Running ${dur}`, `运行中 ${dur}`) : t('Running', '运行中')
    : dur !== undefined ? t(`Worked for ${dur}`, `已运行 ${dur}`) : t('Worked', '已运行');
  const inner = (
    <>
      <span className="sx-agent-ext-brand-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />
      {name !== undefined && <span className="sx-agent-ext-brand-name">{name}</span>}
      <span className="sx-agent-ext-brand-status">{status}</span>
      {hasProcess && (
        <span className="sx-agent-ext-brand-chev" aria-hidden="true">
          {collapsed ? <ChevronRight size={14} strokeWidth={1.75} /> : <ChevronDown size={14} strokeWidth={1.75} />}
        </span>
      )}
    </>
  );
  return (
    <div className="sx-agent-ext-brand sx-agent-ext-brand-round">
      {hasProcess ? (
        <button
          type="button"
          className="sx-agent-ext-brand-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? t('Expand tool and thinking rows', '展开工具与思考行') : t('Collapse tool and thinking rows', '收起工具与思考行')}
          onClick={onToggle}
        >
          {inner}
        </button>
      ) : (
        <span className="sx-agent-ext-brand-main">{inner}</span>
      )}
    </div>
  );
}

export function AgentTranscriptTab({ conn, sessionId, activities, board, teams, task, focusTaskId, onOpenFile, onOpenDiff, onOpenAgent, onOpenLeader, onOpenTask, onInsertMain, onSideAsk }: AgentTranscriptTabProps): JSX.Element {
  const usageOn = useUsageStats(); // 用量统计开关(子智能体面同口径):关=运行行隐步数+tokens
  // 外置产品品牌行(G14.202 页头已退役,此处仅外置条目在转录开头补一行 logo+产品名——内置 fork 零渲染):
  // 活动卡 externalAgent(runner 事件盖戳) → id → command → 预置 logo;custom/表外=undefined → 零行
  const extCommand = extAgentCommandOf(activities?.externalAgent ?? extAgentIdOfLabel(activities?.label));
  const extLogo = extCommand !== undefined ? externalLogoOf(extCommand) : undefined;
  const extName = extCommand !== undefined ? externalPresetNameOf(extCommand) : undefined;
  const member = activities?.label ?? '';
  const leaderTo = onOpenLeader !== undefined ? (m: { text: string }): void => onOpenLeader({ member, text: m.text, dir: 'toLeader' }) : undefined;
  const leaderFrom = onOpenLeader !== undefined ? (m: { from: string; text: string }): void => onOpenLeader({ member, text: m.text, dir: 'fromLeader' }) : undefined;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** G14.2xx 回到底部钮:非贴底即显(同主对话 G14.74 口径;80px 阈值同贴底判定) */
  const [atBottom, setAtBottom] = useState(true);
  // G14.2xx 对齐主对话:直渲同源内核投影条目(chat-reducer 全量字段——tool 行 name/input/
  // result 与主对话逐字节同构)
  const chat = activities?.chat;
  const entries = chat?.entries ?? [];
  const taskNameOf = useMemo(() => taskNameResolverOf(entries, board), [entries, board]);
  const teamNameOf = useMemo(() => teamNameResolverOf(entries, teams), [entries, teams]);
  // G14.2xx b 轮尾操作条(主对话同件):各段末条 assistant 挂复制+封段统计(runFooterMapOf 单点;
  // onFork 不传——只读转录面无分叉语义)
  const runFooterByEntry = useMemo(() => runFooterMapOf(entries, chat?.status ?? 'idle'), [entries, chat?.status]);
  // G14.2xx b 轮次折叠(主对话 G14.31 同款):sealed run 条点击折叠/展开其后工具与思考行——
  // collapsedRuns 本地态(只读面无恢复语义),hiddenKeys 走 collapsedHiddenKeys 纯函数单点
  // (与主对话 useChatFold 同源;段内中间 sealed assistant 一并随轮折叠)
  const [collapsedRuns, setCollapsedRuns] = useState<ReadonlySet<string>>(() => new Set());
  // 轮次完成(sealed)自动折叠工具/思考行(主对话同款,手动展开不回折)
  useAutoCollapseRuns(entries, setCollapsedRuns);
  const toggleRun = useCallback((key: string): void => {
    setCollapsedRuns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const hiddenKeys = useMemo(() => collapsedHiddenKeys(entries, collapsedRuns), [entries, collapsedRuns]);
  // 追行吸底(主对话 G13 同款贴底判定):贴底(距底<80px)时每帧归底,上翻离底即放手、回底恢复跟随。
  // 依赖=entries 数组引用(mapEntries 语义:任一条目内容变——含流式 token 增量拼接——即新引用;
  // 零变化事件原引用透传不触发)。此前依赖 entries.length:流式是往现有条目追加内容,条目数不变
  // → effect 不跑 = 贴底时流式输出不跟滚的病根
  const stickRef = useRef(true);
  useEffect(() => {
    const el = bodyRef.current;
    if (el !== null && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [entries, activities?.currentTool]);
  /** 任务气泡定位(「任务板/编排点开子智能体时定位到该条任务的气泡」;
   *  只滚不加闪光):成员连跑多个任务,转录内每任务一条带(Task <id>: … 前缀的用户条)——focusTaskId
   *  命中即 scrollIntoView 并闩住;未命中(任务尚未开跑,气泡未出)随 entries 流入继续试。
   *  闩按 focusTaskId 值:同 agent 页签换任务重开(openTab 判重聚焦+params 刷新)即换定位目标;
   *  定位同时撤贴底跟随,流式续行不再拽回底部 */
  const focusedTaskRef = useRef<string | null>(null);
  useEffect(() => {
    if (focusTaskId === undefined || focusTaskId === focusedTaskRef.current) return;
    const hit = entries.find((e) => e.kind === 'user' && e.md.startsWith(`Task ${focusTaskId}:`));
    if (hit === undefined) return;
    focusedTaskRef.current = focusTaskId;
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-entry-key="${hit.key}"]`) ?? null;
    if (el === null) return;
    stickRef.current = false;
    el.scrollIntoView({ block: 'start' });
  }, [focusTaskId, entries]);
  const onScroll = (): void => {
    const el = bodyRef.current;
    if (el !== null) {
      // 非对称闩同主对话:仅距底 <4 重贴;跳底钮 80 显隐
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      stickRef.current = dist < 4;
      setAtBottom(dist < 80);
    }
  };

  // G14.2xx b 底部运行态行数据面(主对话 Chat 同一口径):running=末个 streaming run 的基线差值
  // (「本轮」steps/tokens;无基线回退累计)——applyAgentEvent G14.2xx b 起 model-start/step 入投影,
  // 此处才有 run 条与 steps 可言
  const running = chat?.status === 'running';
  const lastLiveRun = running ? [...entries].reverse().find((e) => e.kind === 'run' && e.streaming === true) : undefined;
  const liveSteps =
    lastLiveRun?.stepsBase !== undefined && chat !== undefined ? Math.max(0, chat.steps - lastLiveRun.stepsBase) : (chat?.steps ?? 0);
  const liveTokens =
    lastLiveRun?.tokensBase !== undefined && chat !== undefined ? Math.max(0, chat.tokens - lastLiveRun.tokensBase) : (chat?.tokens ?? 0);

  // 任务带已写入 chat 用户条时不再头顶重复贴一条;仅开档参数 / 旧投影无用户条时回落
  const hasUserInChat = entries.some((e) => e.kind === 'user');
  const userText = !hasUserInChat ? (activities?.taskBand ?? task ?? '') : '';
  // G14.202 复制钮:右下角,hover 行时显示(参考主对话复制钮方位);点击回显已复制(useCopyFeedback 单点)
  const { status: copied, copy: copyText } = useCopyFeedback();
  /** 「插入的用户气泡不支持编辑」:编辑发送=作为新用户消息追加到所属会话
   *  (sessionSubmit——运行中即 steer 排队,空闲即新开一轮;成员报告编辑同语义) */
  /** G14.2xx 工具/思考段 = 主对话 ToolSegBlock 同件:同类型相邻已完成工具行聚合并可平级展开
   *  (buildSegNodes 单点),非同类行/思考行天然切断;closed=轮折叠态(主对话 G14.31 同款,
   *  hiddenKeys 折叠区间内的工具/思考行进 seg-collapse 平滑容器) */
  /** 轮次（run 条）是否含工具/思考行：品牌行右侧 chevron 仅此时出（点击折叠/展开该轮过程行） */
  const processByRun = useMemo(() => {
    const m = new Map<string, boolean>();
    let cur: string | null = null;
    for (const e of entries) {
      if (e.kind === 'run') {
        cur = e.key;
        m.set(e.key, false);
      } else if (e.kind === 'tool' || e.kind === 'thinking') {
        if (cur !== null) m.set(cur, true);
      } else if (e.kind === 'user') {
        cur = null;
      }
    }
    return m;
  }, [entries]);
  const hasAnyRun = useMemo(() => entries.some((e) => e.kind === 'run'), [entries]);
  /** 旧档/无 run 外部转录回落：单品牌行（置于任务气泡后/首个输出前） */
  const brandFallbackEl: JSX.Element | null = extLogo !== undefined ? (
    <div key="ext-brand-fallback" className="sx-agent-ext-brand">
      <span className="sx-agent-ext-brand-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: extLogo }} />
      {extName !== undefined && <span className="sx-agent-ext-brand-name">{extName}</span>}
    </div>
  ) : null;
  const nodes: JSX.Element[] = [];
  let fallbackBrandPlaced = hasAnyRun || brandFallbackEl === null;
  const placeFallbackBrand = (): void => {
    if (fallbackBrandPlaced) return;
    nodes.push(brandFallbackEl!);
    fallbackBrandPlaced = true;
  };
  let seg: ChatEntry[] = [];
  const flushSeg = (): void => {
    if (seg.length === 0) return;
    const segEntries = seg;
    nodes.push(
      <ToolSegBlock
        key={`seg:${segEntries[0]!.key}`}
        seg={segEntries}
        closed={hiddenKeys.has(segEntries[0]!.key)}
        renderTool={(e2) => (
          <ToolEntryView
            key={e2.key}
            entry={e2}
            conn={conn}
            sessionId={sessionId}
            callId={e2.callId !== undefined && e2.callId.length > 0 ? e2.callId : undefined}
            onOpenFile={onOpenFile}
            onOpenDiff={onOpenDiff}
            onOpenAgent={onOpenAgent}
            onOpenLeader={leaderTo}
            onOpenTask={onOpenTask}
            taskNameOf={taskNameOf}
            teamNameOf={teamNameOf}
            teams={teams}
          />
        )}
        renderThinking={(e2) => <ThinkingEntryView key={e2.key} entry={e2} />}
        renderAssistant={(e2) => <ChatEntryView key={e2.key} entry={e2} onOpenAgent={onOpenAgent} onOpenLeader={leaderFrom} onOpenDiff={onOpenDiff !== undefined ? (p) => onOpenDiff('', p) : undefined} />}
        renderEntry={(e2) => {
          if (e2.kind === 'user') {
            return <TranscriptUserBubble text={e2.md} insert entryKey={e2.key} ts={e2.ts} copied={copied === 'ok'} onCopy={() => copyText(e2.md)} onOpenFile={onOpenFile} />;
          }
          return <ChatEntryView key={e2.key} entry={e2} onOpenAgent={onOpenAgent} onOpenLeader={leaderFrom} onOpenDiff={onOpenDiff !== undefined ? (p) => onOpenDiff('', p) : undefined} />;
        }}
      />,
    );
    seg = [];
  };
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    // 工具/思考/成员消息/记忆·技能旁白进段(与主对话 collapsedHiddenKeys 同口径;轮内插入用户条不上折叠行)
    if (
      e.kind === 'tool'
      || e.kind === 'thinking'
      || ((e.kind === 'assistant' || e.kind === 'user' || e.kind === 'notice') && hiddenKeys.has(e.key))
    ) {
      if (e.kind !== 'user') placeFallbackBrand(); // 旧档无 run：品牌行=输出首行(任务气泡之后)
      if (seg.length > 0 && hiddenKeys.has(seg[0]!.key) !== hiddenKeys.has(e.key)) flushSeg(); // 运行中折叠留出的末条另起段
      seg.push(e);
      continue;
    }
    flushSeg();
    // 每轮任务带=用户气泡(新开场 60px;轮内插入 entry-user-insert 上下 10px)
    if (e.kind === 'user') {
      const insert = isMidRunInsert(entries, i);
      nodes.push(
        <TranscriptUserBubble key={e.key} text={e.md} insert={insert} entryKey={e.key} ts={e.ts} copied={copied === 'ok'} onCopy={() => copyText(e.md)} onOpenFile={onOpenFile} />,
      );
      continue;
    }
    // 外置智能体每轮以产品品牌行为轮首（图标+产品名+耗时+过程行折叠 chevron）；
    // 内置 fork 仍走 RunEntryView（已运行 Xs 行）。
    if (e.kind === 'run') {
      if (extLogo !== undefined) {
        nodes.push(
          <ExtRoundBrand
            key={`ext-round:${e.key}`}
            logo={extLogo}
            name={extName}
            run={e}
            hasProcess={processByRun.get(e.key) === true}
            collapsed={collapsedRuns.has(e.key)}
            onToggle={() => toggleRun(e.key)}
          />,
        );
      } else {
        nodes.push(
          <RunEntryView key={e.key} entry={e} collapsed={collapsedRuns.has(e.key)} onToggle={toggleRun} />,
        );
      }
      continue;
    }
    placeFallbackBrand(); // 旧档无 run：品牌行=输出首行
    nodes.push(<ChatEntryView key={e.key} entry={e} footerRun={runFooterByEntry.get(e.key)} onOpenFile={onOpenFile} onOpenAgent={onOpenAgent} onOpenLeader={leaderFrom} onOpenDiff={onOpenDiff !== undefined ? (p) => onOpenDiff('', p) : undefined} />);
  }
  flushSeg();
  placeFallbackBrand(); // 仅任务气泡/空输出兜底

  return (
    <div className="sx-agent-page" aria-label="agent transcript">
      {/* G14.202 页头去除(名称与页签重复;状态/委派徽标与 tokens 同去——转录页只留内容) */}
      <SelActionsOverlay containerRef={bodyRef} onInsert={onInsertMain ?? (() => {})} onSideAsk={onSideAsk} />
      <div className="sx-agent-page-body sx-agent-thread chat" ref={bodyRef} onScroll={onScroll}>
        {userText !== '' && (
          <TranscriptUserBubble
            text={userText}
            ts={entries.find((e) => typeof e.ts === 'number' && e.ts > 0)?.ts}
            copied={copied === 'ok'}
            onCopy={() => copyText(userText)}
            onOpenFile={onOpenFile}
          />
        )}
        {activities === undefined || entries.length === 0 ? (
          <>
            {/* 外置品牌行:任务气泡之后、正文上侧(2026-12-19 用户裁定) */}
            {brandFallbackEl}
            {userText === '' ? (
              <div className="board-empty-state" role="status">
                <p className="board-empty-title">{t('No agent activity', '无活动记录')}</p>
                <p className="board-empty-hint">{t('This agent produced no activity in the session (or the stream was reset after a refresh).', '该子智能体的活动流在本会话内未产生（或页面刷新后已重置）。')}</p>
              </div>
            ) : null}
          </>
        ) : (
          nodes
        )}
        {/* G14.2xx b 运行状态行(主对话 MessageList 同件):spinner+本轮 steps+tokens,收轮即隐 */}
        {running && (
          <div className="run-live-line" role="status" aria-label="run status">
            <span className="run-spinner" aria-hidden="true" />
            {usageOn && <span>{t(`${liveSteps} steps`, `${liveSteps} 步`)}</span>}
            {usageOn && <span>{fmtTokens(liveTokens)}</span>}
          </div>
        )}
      </div>
      {/* G14.2xx 回到底部钮(主对话 .jump-down 同款):本页无输入框,钉流区右下角 */}
      {!atBottom && (
        <button
          type="button"
          className="jump-down sx-agent-jump"
          aria-label="scroll to bottom"
          data-tip={t('Scroll to bottom', '回到底部')}
          onClick={() => {
            const el = bodyRef.current;
            // 迭代校正(同主对话):CV 估算高一次 scrollTo 落点偏短要连点多次
            if (el !== null) chaseScrollBottom(el);
          }}
        >
          <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
