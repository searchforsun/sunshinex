import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { SESSION_KIND_SUNX } from '../connection';
import type { ReactNode } from 'react';
import { ImageLightbox } from '../ImageLightbox';
import { initialChatState } from '../chat-reducer';
import type { ChatEntry, ChatState } from '../chat-reducer';
import { pathBasename } from '../ui-util';
import type { CmdItem } from '../CommandPalette';
import { t } from '../i18n';
import { setExtAgentEntries } from '../ext-agent-logos';

/**
 * T4δ Chat 页(会话维对话面;叙事史与批序全录 docs/superpowers/plans/2026-10-17-chat-split-plan.md
 * 附录——批F-7d 迁出,本注留现役口径):事件经 App 壳 sinkRef 转投,本地 reducer 投影随组件销毁
 * (key={sessionId} 挂载隔离);播种竞态缓冲/挂起卡/队列/命令面板/文件面板/提交路径已分件
 * (pages/chat/* 六渲染件七 hooks),本文件保编排+composer 键链(filePal UI 部第二十轮裁定留置)。
 */

/** App → Chat 事件转投面:Chat 装配期注册到 sinkRef(卸载注销 null)——连接层回调闭包固定,
 *  App 侧经 ref 转投免闭包陈旧 */
import { useCommandPalette, skillEntityRef } from './chat/use-command-palette';
import { useChannelJournalInfo } from './chat/use-channel-bound';
import { TerminalDock } from '../tabs/terminal-dock';
import { ChatTopbar } from './chat/ChatTopbar';
import { useChatDerived, useCommandRunning, useEntryTexts, useRunFooterOfStable, useTurnLatestByPath, syncSubagentsOf } from './chat/use-chat-derived';
import { flushScrollMem, peekScrollAnchor, peekScrollPos, saveScrollPos } from './chat/scroll-mem';
import { isProgBottom, markProgBottom, syncOverflowAnchor, useChatScroll, chatAnchorOf } from './chat/use-chat-scroll';
import { useChatTitle } from './chat/use-chat-title';
import { useChatSessionInfo } from './chat/use-chat-session-info';
import { useChatSubmit } from './chat/use-chat-submit';
import { useChatComposerSide } from './chat/use-chat-composer-side';
import { isGuiLocalCommand, slashItemsFor } from './chat/use-command-palette';
import { useChatFold } from './chat/use-chat-fold';
import { ChatScrollbar } from './chat/ChatScrollbar';
import { useSessionEvents } from './chat/use-session-events';
import { useConfigChanged } from '../use-config-changed';
import { useChatUndo } from './chat/use-chat-undo';
import { useChatDynBlocks } from './chat/use-chat-dyn-blocks';
import { useChatDraft } from './chat/use-chat-draft';
import { useChatImages } from './chat/use-chat-images';
import { useChatSeenArchive } from './chat/use-chat-seen-archive';
import { useChatTerminalDock } from './chat/use-chat-terminal-dock';
import { useCollapseTransition } from '../use-collapse-transition';
import { expandFileRefs, expandRefContents, hasMentionTokens, renderMentionSpans, slashTokenAt } from './chat/mention';
import { expandEntityRefs, entityRefOfRefItem, insertEntityPick, type EntityRef } from '../components/entity-ref';
import { filterAtEntities, rebuildPickTokens, setSlashIconResolver, type AtEntityRow } from './chat/mention';
import { atEntitiesOf, catalogAgentRowsOf, subagentRunsOf, useSessionPicks } from '../components/use-session-picks';
export { atomicRange, expandFileRefs, fileHit, FilePalette, hasMentionTokens, rankFileHits, rebuildPickTokens, RefTokenChip, renderMentionSpans, renderUserMd, slashTokenAt, splitBrowserFences, splitMentionTokens, tokenDeleteRange, tokenGuardVerdict, tokenSpanAt } from './chat/mention';
export type { MentionToken, TokenGuardVerdict } from './chat/mention';
export { buildMdComponents, buildUserMdComponents, keepUrl, mdComponentsPlain, MermaidBlock, MD_REMARK_PLUGINS, MD_REHYPE_PLUGINS, MarkdownCached, renderMdCached } from './chat/md-render';
import { DirResolverContext, MdImageContext, MdImageKeyContext } from './chat/md-render';
import { SurfaceHostProvider, createChatSurfaceHost } from '../surfaces/host-bridge';
import { disposeSurfaceManagersForSession } from '../surfaces/manager';
import { SESSION_ARCHIVED_EVENT, SESSION_DELETED_EVENT } from '../session-events';
export { useDirResolver } from './chat/md-render';
export { ChatEntryView, CollapsibleBubble, ThinkingEntryView } from './chat/EntryViews';
import { useWorkspaceFiles } from './chat/use-workspace-files';
import type { AskPick } from './chat/PendingCards';
import type { RefItem } from '../ref-palette';
import { expandRefNames, refPanelItems as buildRefPanelItems, unknownRefTokens } from '../ref-palette';
import { useQueue } from './chat/use-queue';
import { useComposerKeys } from './chat/use-composer-keys';
import { useComposerSuggestion } from './chat/use-composer-suggestion';
import { useComposerSuggestionEnabled } from '../composer-suggestion';
import { ChatComposerDock } from './chat/chat-composer-dock';
import { ChatTranscript } from './chat/chat-transcript';
import { RENDER_WINDOW_MAX } from './chat/MessageList';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { useChatNotify } from './chat/use-chat-notify';
import { LiveChangesContext, TurnLatestContext } from './chat/use-live-changes';
import { useChatRefEntries } from '../components/use-chat-ref-entries';
import { useChatChanges } from './chat/use-chat-changes';
import { TurnUndoContext, makeTurnUndoApi } from './chat/turn-undone-context';
import { useChatLocate } from './chat/use-chat-locate';
export { ToolEntryView } from './chat/ToolEntry';
export type { TodoBatch } from './chat/ToolEntry';
export type { ChatSink, ChatProps } from './chat/chat-types';
import type { ChatProps } from './chat/chat-types';
import type { ComposerEnv } from './chat/edit-composer';









/** tokens 格式:共享面迁移 ui-util.fmtTokens(G14.17)——本文件 re-export 保既有引用零迁移 */

/** G14.212 会话滚动位存档单点(技术债轮外提 chat/scroll-mem.ts——≤800 验收线回弹清算):
 *  saveScrollPos/peekScrollPos 原路径同名导入,行为零变化 */

/** G14.95 slash 面板令牌解析:原语下沉 mention.ts(与 atomicRange 同族单点),原路径再导出保消费方 */

/** 发送 loading 基线之后的新条目:优先按基线 key 定位;重播种等基线条目暂缺时按 `k<seq>`
 *  序数过滤,历史条目永不算「本次发送产生」 */
function entriesAfterBaseline(entries: readonly ChatEntry[], baselineKey: string): readonly ChatEntry[] {
  if (baselineKey === '') return entries;
  const idx = entries.findIndex((e) => e.key === baselineKey);
  if (idx >= 0) return entries.slice(idx + 1);
  const base = /^k(\d+)$/.exec(baselineKey);
  if (base === null) return [];
  const baseSeq = Number(base[1]);
  return entries.filter((e) => {
    const m = /^k(\d+)$/.exec(e.key);
    return m !== null && Number(m[1]) > baseSeq;
  });
}

/** 队列编辑目标内容匹配(seq 仅是位置下标,重排/删行后会变——编辑目标按原内容锚定迁移) */
function queueContentMatches(a: { text: string; images?: string[] }, b: { text: string; images?: string[] }): boolean {
  if (a.text !== b.text) return false;
  const ai = a.images ?? [];
  const bi = b.images ?? [];
  return ai.length === bi.length && ai.every((v, i) => v === bi[i]);
}

export function Chat({ conn, active = true, sessionId, connState, opening = false, sinkRef, onSeeded, onOpenFile, onOpenDiff, onOpenTurnDiff, onOpenAgent, onOpenWeb, onRunInTerminal, onOpenMemory, onOpenLearned, onOpenTask, board, teams, members, onFork, onOpError, onOpenArtifacts, pendingGoal, onPendingGoalDone, root, onRenamed, onSideChat, fixedTitle, kindHint, sideChat, journalId, onTodos, onSubagents, initialInsert, initialInsertContent, onInsertConsumed, onTodoBatches, onGoals, onOpenTab, agentTeamsOn = true, bgCmdRunning = 0, bgAgentRunning = 0, bgTasks, subagentCounts, chatMem, onSessionsMutated, pins, persistPins, menuClosed, onToggleMenu, nav, onRunStart, leaderFocus, onSideAsk, onTodoLocate, onOpenSession, onOpenSunx, onOpenSunxBubble, onOpenGroupChat, sunxPeerFocus, onSunxPeerFocusDone, onRewind, ptyIdFor, onPtyAllocated, onCloseDockTab }: ChatProps): JSX.Element {
  // 外置智能体注册表一次性回灌（settings 读 daemon 侧缓存,廉价;子智能体页签/转录头 logo 路由消费——
  // args 随行:npx 家族 logo 对位特征在 args;失败静默:呈现面回落 lucide Bot,主面零牵连）
  useEffect(() => {
    if (typeof conn.settings !== 'function') return; // 测试桩/旁路面:无设置面即跳过(use-chat-terminal-dock 同款守卫)
    conn.settings(undefined).then(
      (v) => setExtAgentEntries((v.externalAgents?.entries ?? []).map((e) => ({ id: e.id, command: e.command, args: e.args }))),
      () => {},
    );
  }, [conn]);
  /** G14.213 滚动位存档键:journal 档案 id(稳定)优先,缺省回落 sessionId(测试桩/旁路面) */
  const archiveKey = journalId !== undefined && journalId !== '' ? journalId : sessionId;
  /** 会话删除/归档即释放该会话 A2UI SurfaceManager 内存（重开按转录重放重建）。 */
  useEffect(() => {
    const release = (ev: Event): void => {
      const id = (ev as CustomEvent<unknown>).detail;
      if (typeof id !== 'string') return;
      if (id === archiveKey || id === sessionId || id === journalId) {
        disposeSurfaceManagersForSession(id);
        if (archiveKey !== id) disposeSurfaceManagersForSession(archiveKey);
        if (sessionId !== id) disposeSurfaceManagersForSession(sessionId);
      }
    };
    window.addEventListener(SESSION_DELETED_EVENT, release);
    window.addEventListener(SESSION_ARCHIVED_EVENT, release);
    return () => {
      window.removeEventListener(SESSION_DELETED_EVENT, release);
      window.removeEventListener(SESSION_ARCHIVED_EVENT, release);
    };
  }, [archiveKey, sessionId, journalId]);
  /** 通道会话信息(系列):journalId 命中绑定档 → 空态平台图标 hero、
   *  顶栏 ⋯ 菜单去置顶/复制聊天 id;拉取失败/旧桩=非通道口径 */
  const channelInfo = useChannelJournalInfo(conn, journalId ?? '');
  // G14.2xx b 转录内存缓存:挂载命中即直渲缓存态(快照播种落定无缝整替校准),卸载写回最新投影
  const [chat, setChat] = useState<ChatState>(() => chatMem?.get(archiveKey) ?? initialChatState());
  const chatRef = useRef<ChatState>(chat);
  chatRef.current = chat;
  /** 发送 loading(点击发送→新 run 时间线落地;命令/队列/失败另有收口) */
  const [awaitModelSince, setAwaitModelSince] = useState<number | null>(
    pendingGoal !== undefined && pendingGoal !== null ? Date.now() : null,
  );
  /** loading 判据基线:发送瞬间/接力播种落定后的末条 key(null=尚未取得基线,不误收) */
  const loadingBaselineRef = useRef<string | null>(null);
  /** 待清输入快照:用户气泡真正出现(或消息转队列/旁路消费)后才清空输入与附件 */
  const pendingComposerSendRef = useRef<{ rawText: string; rawImages: string[] } | null>(
    pendingGoal !== undefined && pendingGoal !== null
      ? (pendingGoal.rawText !== undefined && pendingGoal.rawText !== ''
          ? { rawText: pendingGoal.rawText, rawImages: pendingGoal.images ?? [] }
          : pendingGoal.images !== undefined && pendingGoal.images.length > 0
            ? { rawText: '', rawImages: pendingGoal.images }
            : null)
      : null,
  );
  /** 队列编辑会话:editingSeq=编辑中的队列行(行原地保留,仅显示取消编辑钮);stash=进入编辑前
   *  的输入框原文+图片(切行编辑保留原草稿,取消/提交后回填);同一时刻仅一行编辑态 */
  const queuedEditStashRef = useRef<{ text: string; images: string[] } | null>(null);
  const queuedEditTargetRef = useRef<{ seq: number; text: string; images?: string[] } | null>(null);
  const [queuedEditSeq, setQueuedEditSeq] = useState<number | null>(null);
  /** 队列发送(运行中入队/editSteer 提交)在途快照:成功按快照清输入/回填草稿并收 loading */
  const queueSendSnapshotRef = useRef<{ rawText: string; rawImages: string[] } | null>(null);
  const prevSessionIdRef = useRef(sessionId);
  useEffect(() => {
    if (prevSessionIdRef.current === sessionId) return;
    prevSessionIdRef.current = sessionId;
    pendingComposerSendRef.current = null;
    loadingBaselineRef.current = null;
    queuedEditStashRef.current = null;
    queuedEditTargetRef.current = null;
    queueSendSnapshotRef.current = null;
    setQueuedEditSeq(null);
    setAwaitModelSince(null);
  }, [sessionId]);
  // 渲染窗口镜像(切回卡顿实测轮):挂载读缓存上次展开宽度作为**后台补齐目标**
  // (MessageList 首帧恒只挂入口窗,空闲分批爬到目标);无缓存=MAX 预暖(冷会话平滑补齐口径不变)。
  // 每拍上抛即更 ref,卸载随 chatMem 写回——ref 而非 state:回放每批免整树重渲
  const renderWindowRef = useRef<number>(chatMem?.get(archiveKey)?.renderWindow ?? RENDER_WINDOW_MAX);
  const onRenderWindowChange = useCallback((n: number): void => {
    renderWindowRef.current = n;
  }, []);
  useEffect(() => {
    return () => {
      // memSeat 随写(流畅轮):journal 键在 daemon 侧恒同一会话,但 attach 未收编时
      // 换座壳 id 会换——reseed sig-skip 须同座才免整替(防跨座串显),写回即落当前座别
      if (chatMem !== undefined) chatMem.put(archiveKey, { ...chatRef.current, memSeat: sessionId, renderWindow: renderWindowRef.current });
    };
  }, [archiveKey, chatMem, sessionId]);


  /** 输入草稿按会话持久化(localStorage 键=journalId 优先同滚动存档口径);
   *  草稿存档/键迁移/芯片账本回灌+首问种子收口 use-chat-draft(D62 批I) */
  const refContentsRef = useRef(new Map<string, string>());
  /** 实体引用账本（会话/群聊/子智能体/后台命令 chip）：随草稿同键持久化+回灌 */
  const entityRefsRef = useRef(new Map<string, EntityRef>());
  const { input, setInput } = useChatDraft({ archiveKey, refContentsRef, initialInsert, initialInsertContent, entityRefsRef, pendingText: pendingGoal?.rawText });

  /** 终端下栏:显能读 settings·terminalDock(on/off,缺省 on;use-chat-session-info
   *  同款挂载拉取+config-changed 重拉),面板显隐本地态(入口钮切;设置翻 off 即卸载 dock)。
   *  开态/高度/显能簇收口 use-chat-terminal-dock(D62 批I) */
  const { dockOpen, setDockOpen, dockHeight, setDockHeight, terminalDockEnabled } = useChatTerminalDock({ conn, sessionId, root, sideChat });
  /** 下栏真在座单点判定(keep-alive 回归修复):渲染终端面与 composer 抬升/滚条让位
   *  必须同一口径——座位壳(.sx-chat-seat display:contents)让下栏不再是 .sx-main 直子,旧
   *  CSS `:has(> .terminal-dock)` 抬升规则恒假,composer 压在下栏上(用户实测「输入框跑下面」)。
   *  active 不参与:隐藏驻留座不渲 composer/下栏,判定只服务前台渲染面。 */
  const dockShown = terminalDockEnabled && dockOpen && ptyIdFor !== undefined && onPtyAllocated !== undefined && onCloseDockTab !== undefined;
  /** 下栏开合平滑(「下栏展开和关闭要平滑」):收起时保留挂载 200ms,外壳高度收到 0 跑过渡 */
  const dockAnim = useCollapseTransition(dockShown);

  /** G10-C4 composer pills:会话权限态 + 模型信息(snapshot 回显,切换即乐观更新);缺省 full-access(serve 缺省档) */
  const [sessMode, setSessMode] = useState<'read-only' | 'acceptEdits' | 'full-access' | 'plan'>('full-access');
  const [sessEffort, setSessEffort] = useState<string | undefined>(undefined);
  /** 设置变更帧计数（「通道设置/飞书侧更改模型强度要实时同步输入框」）：
   *  settings tick 即重读快照 effort——强度 chip 随飞书 /effort、通道设置保存实时翻转 */
  const cfgTicks = useConfigChanged(conn);
  useEffect(() => {
    if (cfgTicks.settings === 0) return; // 初值零跳过(挂载播种由 use-session-events 承担)
    conn.sessionSnapshot(sessionId, { tail: 1 }, { bumpSeq: false }).then(
      (snap) => setSessEffort(snap.effort),
      () => undefined,
    );
  }, [cfgTicks.settings, conn, sessionId]);
  /** 归档态:快照播种对齐(sessMode 同链,use-session-events reseed 回填)——顶栏归档钮/徽标三态 */
  const [archived, setArchived] = useState(false);
  /** pill 开合('plus' = + 附加面板) */
  const [pillOpen, setPillOpen] = useState<'mode' | 'model' | 'plus' | null>(null);
  /** textarea 引用(+ 面板插入收口后焦点回输入框) */
  /** 流区贴底跟随(G13 反馈轮):滚动容器 ref + 「用户是否贴底」旁路 ref——贴底(含初始态)时
   *  每次渲染(流式 token/条目增删)自动归底;用户上翻超阈值即放手,再触底恢复跟随 */
  const chatScrollRef = useRef<HTMLElement | null>(null);
  // G14.212/G14.213 再进恢复上次浏览位:挂载读非贴底存档(距底 px,键=journalId 稳定身份)——
  // 存档位待恢复 + 贴底跟随挂起(stick 初值 false,每渲染归底 effect 让位;恢复后 onScroll 接管)。
  // 贴底离开无存档=照旧跳底
  const scrollRestoreRef = useRef<number | null>(peekScrollPos(archiveKey));
  /** 虚拟窗口锚式恢复位:块 key+块顶视口偏移——距底反推在估算总高下不可靠,
   *  MessageList 按块坐标落点(只读一次;jsdom/无包装面恒 null) */
  const scrollRestoreAnchorRef = useRef(peekScrollAnchor(archiveKey));
  const chatStickRef = useRef(scrollRestoreRef.current === null);
  /** 跟随闩位移指纹:上次 scroll 事件时的 scrollTop——本次事件里它没变=纯内容生长
   *  (钉底位被新内容顶成距底>0),不得据此释放 stick(二修根因见 handleChatScroll 注) */
  const chatLastTopRef = useRef(0);
  /** 切回恢复静默窗(见 useChatScroll deps 注):期内 dist<4 不重贴,保阅读位 */
  const stickSuppressRef = useRef(false);
  /** 滚动距底镜像(隐藏态几何全零时切走当拍读取的替代;见 useChatScroll deps 注) */
  const chatLastDistRef = useRef(0);
  /** 滚动内容锚镜像(非贴底每拍更新;切回锚式落点数据源,同 scroll-mem 存档) */
  const chatAnchorRef = useRef<{ key: string; off: number } | undefined>(undefined);
  /** 发送方视角目标气泡定位（「点击可以跳转到指定气泡」）：目标=目标会话里刚投递的
   *  那条用户气泡（按正文匹配，useMemo 保引用恒定） */
  const sunxBubbleFocus = useMemo(
    () => (sunxPeerFocus !== null && sunxPeerFocus !== undefined && typeof sunxPeerFocus.text === 'string' && sunxPeerFocus.text !== ''
      && journalId !== undefined && journalId !== '' && sunxPeerFocus.journalId === journalId
      ? { text: sunxPeerFocus.text, nonce: sunxPeerFocus.nonce }
      : undefined),
    [sunxPeerFocus, journalId],
  );
  useChatLocate({ leaderFocus, chatScrollRef, chatStickRef, sunxBubbleFocus, onSunxBubbleFocusDone: onSunxPeerFocusDone });
  /** G14.85 @ 工作区文件选择:文件清单懒加载(BFS 限深限数,跳噪声目录)+触发态 */
  /** / 面板点外收起(2026-12-26 用户裁定「/ 和 @ 一样,点击输入框之外关掉上面的下拉」):
   *  外点=true 收起;输入变更即解除(继续输入面板复开);Esc 语义不变 */
  const [cmdDismissed, setCmdDismissed] = useState(false);
  const [filePal, setFilePal] = useState<{ query: string; from: number } | null>(null);
  const [filePalFiles, setFilePalFiles] = useState<string[]>([]);
  const [filePalActive, setFilePalActive] = useState(0);
  /** $/# 引用面板簇(触发态/目录缓存/懒加载/按名注册表+点击跳转接线)收口 use-chat-ref-entries(D62 批K) */
  const { refPal, setRefPal, refActive, setRefActive, refEntries, liveRefEntries, loadRefEntries, refEntriesLoadedRef } = useChatRefEntries({
    conn,
    root,
    teams,
    board,
    members,
    onOpenTask,
    onOpenAgent,
  });
  // G14.211 @ 面板点外即收:收口此前只有 Esc/改写输入两条路,焦点离开输入框后 Esc 不可达、
  // 点外无处理 = 面板滞留(「无法关闭」直感)。pointerdown 落 composer 卡外即收;面板行在
  // 卡内(overlays 锚卡根),选中点击不受影响
  useEffect(() => {
    const onDocPointerDown = (e: PointerEvent): void => {
      // G14.211 点外即收(@ 与 $/# 两面板同款:面板行锚 composer 卡内,卡内点不受影响)
      if (e.target instanceof Element && !e.target.closest('.sx-composer')) {
        setFilePal(null);
        setRefPal(null);
      }
    };
    document.addEventListener('pointerdown', onDocPointerDown);
    return () => document.removeEventListener('pointerdown', onDocPointerDown);
  }, []);
  /** G14.126 @文件名 记账:选中面板行时 basename → 相对路径(发送期展开解析第一优先) */
  const pickRelRef = useRef(new Map<string, string>());
  /** G14.213 IME 组合中标记:onSelect 归位在组合期跳过(防打断输入法) */
  const composingRef = useRef(false);
  /** 工作区文件索引 hook(D32 批B 数据部):装载/缓存/预热/解析器——记账表注入,pickRelRef 写入面留 UI */
  const { resolveFileRef, loadWorkspaceFiles, filesVer } = useWorkspaceFiles(conn, sessionId, root, pickRelRef);
  /** 目录引用解析(md 链接面/输入框高亮层共用):记账表优先、索引兜底——值带尾斜杠=目录
   *  (内部标记,显示/插入一律无斜杠)。依赖 filesVer:缓存落定即换新引用→context 值变化,
   *  驱动 memo 封存条目(会话恢复先于异步索引渲染)重渲补上黄目录图标 */
  const isDirRef = useCallback(
    (p: string): boolean => {
      const base = pathBasename(p.replace(/[\\/]+$/, ''));
      const hit = pickRelRef.current.get(base) ?? resolveFileRef(base);
      return hit !== undefined && /[\\/]$/.test(hit);
    },
    [resolveFileRef, filesVer],
  );
  /** 队列防竞态面:当前会话用户条文本集(trim)——useQueue 在途 loading 收口（气泡落出即撤）
   *  与 SteerQueue 复用;4B-1 冻结化(useEntryTexts):流式内容帧零重算零换新 */
  const entryTexts = useEntryTexts({ entries: chat.entries, structureVersion: chat.structureVersion, seedGen: chat.seedGen });
  /** 队列面 hook(D32 批B):排队 chips 状态/折叠/refreshQueued/pauseAndSend——会话流可见化与 @ 展开
   *  依赖注入（resolveFileRef 此处已完成声明）；行为零变化（Chat.pause-send.test 为锚） */
  const { queued, setQueued, queueFolded, setQueueFolded, queuePaused, setQueuePaused, pauseQueue, resumeQueue, refreshQueued, pauseAndSend, inflight, markInflight } = useQueue(
    conn,
    sessionId,
    root,
    resolveFileRef,
    // 排队(steer)路径同口径:ref token 先展开全量再走 @ 文件展开
    (text, r, resolve) => expandEntityRefs(expandRefContents(expandFileRefs(text, r, resolve), refContentsRef.current), entityRefsRef.current),
    setChat,
    entryTexts,
  );
  const { cmdData: rawCmdData, setCmdData, cmdActive, setCmdActive, skills, reloadSkills, getCmdDataReady } = useCommandPalette(conn, root);
  // /fork 不入 Sunx 命令清单(「顺带关闭 fork 入口」:分叉出平行实例与
  // 「Sunx 单活跃实例」冲突;worker 层并行靠 dispatch_task,不靠会话分叉);
  // /scheduler 同剔(create_scheduled_task 不在 sunx 工具面,防假入口)
  // 4B-1 memo 化(每渲染 IIFE 换新引用曾击穿 slashPanelItems/ChatComposerDock memo 判等链)
  const cmdData = useMemo(() => {
    if (rawCmdData === null) return null;
    const { commands, descriptions, supported } = rawCmdData;
    return kindHint === 'sunx'
      ? { commands: commands.filter((c) => c !== '/fork' && c !== '/plan' && c !== '/scheduler'), descriptions, supported: supported.filter((c) => c !== '/fork' && c !== '/plan' && c !== '/scheduler') }
      : rawCmdData;
  }, [rawCmdData, kindHint]);
  //  「+ 能实时加出来,/ 不实时」:/ 面板在场即现拉技能清单(运行中新装技能实时可弹)
  //  输入根治轮:只在「/ 面板由关到开」沿拉一次——旧实现每键都拉(打字 /xxx 时每个
  // 字符一次 IPC 往返,面板明明已开着;技能清单不需要键级刷新)
  const slashShownRef = useRef(false);
  useEffect(() => {
    const on = slashTokenAt(input, inputRef.current?.selectionStart ?? input.length) !== null;
    if (on && !slashShownRef.current) reloadSkills();
    slashShownRef.current = on;
  }, [input, reloadSkills]);
  /** G14.213 欢迎页接力取用(ref 跳板):事件 hook 的 reseed 闭包经此恒取最新 submitText。
   *  声明前置于事件 hook(deps 求值早于 submitText 定义);赋值仍在其定义处,首帧空档无消费路径 */
  const submitTextRef = useRef<(text: string, images?: string[]) => Promise<void>>(() => Promise.resolve());
  const expandRefsRef = useRef<(text: string) => string>((text) => text);
  /** 命令乐观回显登记面(「同步命令先显气泡再出结果」):提交侧派发即登记,重播种
   *  快照缺行时补显本地回显条、行已在(journal 落)则清——乐观气泡跨 900ms 对账 reseed 存续 */
  const pendingCmdEchoRef = useRef<{ sessionId: string; text: string; ts: number } | null>(null);
  const onPendingGoalSubmit = useCallback((entries: readonly ChatEntry[], goal: { rawText?: string; images?: string[] }): void => {
    loadingBaselineRef.current = entries[entries.length - 1]?.key ?? '';
    if (goal.rawText !== undefined && goal.rawText !== '') {
      pendingComposerSendRef.current = { rawText: goal.rawText, rawImages: goal.images ?? [] };
    } else if (goal.images !== undefined && goal.images.length > 0) {
      pendingComposerSendRef.current = { rawText: '', rawImages: goal.images };
    }
    setAwaitModelSince((prev) => prev ?? Date.now());
  }, []);
  const onPendingGoalAborted = useCallback((): void => {
    pendingComposerSendRef.current = null;
    loadingBaselineRef.current = null;
    setAwaitModelSince(null);
  }, []);
  /** 会话事件 hook(D32 批C):播种门/种子窗缓冲/挂起卡/事件分流 sink 装配 + G5 idle 清卡——
   *  投影态与队列/pill 设定器注入(G6 工具 input 旁路暂存 P11 T7 退役);行为零变化(Chat.test 为锚) */
  const { cards, seeding, sendApproval, sendAsk, sendPlanApproval, nudgeEcho, goals } = useSessionEvents({
    conn,
    active,
    sessionId,
    journalId,
    sinkRef,
    chat,
    pendingGoal,
    onPendingGoalDone,
    onPendingGoalSubmit,
    onPendingGoalAborted,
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
  });

  /** 派生投影面(批F-4):任务名/待办批次/关联轮次/动态计数——纯投影收敛 use-chat-derived
   *  (P11 T7 起字段单源:工具 input 暂存注入随旁路退役) */
  const { taskNameOf, taskAgentOf, teamNameOf, todoActive, todoTotal, taskDone, taskRunning } = useChatDerived({
    chat,
    board,
    teams,
    onTodoBatches,
  });
  // runFooter 投影引用稳定化(useRunFooterOfStable,口径见 use-chat-derived):流式 token/thinking
  // 帧零重算——依赖=[结构键, status, 末个 run 条引用],done/runmeta 翻面才重算
  const runFooterByEntry = useRunFooterOfStable({ entries: chat.entries, structureVersion: chat.structureVersion, seedGen: chat.seedGen, status: chat.status });

  /** 回退/派生轮寻址簇(fork 序位/rewind 操作面/轮次 checkpoint 通道)收口 use-chat-undo(D62 批I) */
  /** 跨 Sunx 归因定位请求（「和左侧刻度一样,定位到轮次就可以」）：命中本会话
   *  才下发——key=k<发送方 run seq>；落点单点在 MessageList（刻度跳转同路径，无闪光）。useMemo 保
   *  引用恒定（ChatTranscript memo 判等面不破） */
  const sunxRevealRequest = useMemo(
    () => (sunxPeerFocus !== null && sunxPeerFocus !== undefined && journalId !== undefined && journalId !== '' && sunxPeerFocus.journalId === journalId
      ? { key: `k${sunxPeerFocus.runSeq}`, nonce: sunxPeerFocus.nonce }
      : undefined),
    [sunxPeerFocus, journalId],
  );
  const { onForkRun, rewindOps, onTurnOpen, onTurnRestore } = useChatUndo({ conn, sessionId, chatRef, entries: chat.entries, expandRefsRef, setChat, onFork, onRewind, onOpenTurnDiff });
  /** 编辑卡输入环境:@短写记账表共享——编辑卡选中的文件在发送期(resendFrom)照样展开 */
  const composerEnv = useMemo<ComposerEnv>(() => ({ sessionId, pickRelRef }), [sessionId]);

  // 滚动四 effects + 轮次折叠簇(批F-5):refs 宿主持有,行为零变化
  useChatScroll({
    chatScrollRef,
    chatStickRef,
    scrollRestoreRef,
    seeding,
    entriesLen: chat.entries.length,
    entries: chat.entries,
    active,
    skipRestore: scrollRestoreAnchorRef.current !== null,
    stickSuppressRef,
    lastDistRef: chatLastDistRef,
    lastAnchorRef: chatAnchorRef,
  });
  const { collapsedRuns, toggleRun, hiddenKeys, onEntryToggleClick, onEntryOpenDiff, onEntryRestore } = useChatFold({
    chat,
    setChat,
    conn,
    sessionId,
    onOpenDiff,
    chatScrollRef,
    chatStickRef,
  });

  // 标题子系统 + 模型/圆环数据面(批F-6)
  const { titleEditing, setTitleEditing, titleDraft, setTitleDraft, commitTitle, displayTitle, kind, adoptTitle } = useChatTitle({
    conn,
    sessionId,
    fixedTitle,
    entries: chat.entries,
    onRenamed,
    ...(kindHint !== undefined ? { kindHint } : {}),
  });
  /** Sunx 显示名单点:kind 已由打开链 hint 首帧定格;标题未载回落品牌名 'Sunx'
   *  (空名会让 hero/占位露「给  一个目标」) */
  const sunxLabel = kind === SESSION_KIND_SUNX ? (displayTitle.trim() !== '' ? displayTitle.trim() : 'Sunx') : undefined;
  const { modelInfo, setModelInfo, ctxInfo, refreshCtx, runCount } = useChatSessionInfo({ conn, sessionId, chat, active });
  /** 会话模型接口回传的持久思考强度补种(snapshot 播种同源;modelInfo 先到而快照缺 effort 时归位) */
  useEffect(() => {
    if (modelInfo?.effort !== undefined) setSessEffort(modelInfo.effort);
  }, [modelInfo?.effort]);

  /** 命令执行中(「命令运行态=可插入的运行态,可中断」):命令三态系统行未收终态
   *  (result 未到)即运行中——与 run 同权进 running(composer 显停止钮/插入占位,Enter 走 steer 排队;
   *  停止钮 → interrupt 端点 → daemon 中止命令)。4B-1 冻结化(useCommandRunning):流式内容帧
   *  零扫描,依赖=[结构键, status](命令收口恒伴随尾条 result 跃迁=sv 翻面;轮收口兜底重查) */
  const commandRunning = useCommandRunning({ entries: chat.entries, structureVersion: chat.structureVersion, seedGen: chat.seedGen, status: chat.status });
  const running = chat.status === 'running' || commandRunning;
  /** run-live 行/顶部运行态只认真实 run(「步数 tokens 行是普通对话用的,命令期不显」)——命令期 composer 侧运行态走 commandRunning */
  const runLive = chat.status === 'running';
  /** 轮尾改动条+顶栏总改动簇(hasRunChanges 门双 useLiveGitChanges+add/del 汇总)收口 use-chat-changes(D62 批K) */
  const { liveChanges, changesTotal } = useChatChanges({ conn, sessionId, entries: chat.entries, structureVersion: chat.structureVersion, seedGen: chat.seedGen, running, active, sideChat });
  /** 浏览器导航跟随(「浏览器默认直接打开侧栏的浏览器」):browser_navigate
   *  工具条落条即上抛目标 url 开 web 页签;lastNavRef 免对同一条目逐帧重开 */
  const lastNavRef = useRef('');
  useEffect(() => {
    if (onOpenWeb === undefined) return;
    for (const e of chat.entries) {
      if (e.kind !== 'tool' || e.name !== 'browser_navigate') continue;
      const url = e.input?.url;
      if (typeof url === 'string' && url !== '' && url !== lastNavRef.current) {
        lastNavRef.current = url;
        onOpenWeb(url);
      }
    }
  }, [chat.entries, onOpenWeb]);
  // Win 完成通知卡(完成沿+窗口失焦才弹,点击聚焦窗口)收口 use-chat-notify(D62 批I)
  useChatNotify({ running, displayTitle });
  /** G14.63 运行状态行「本轮」口径:末个流式 run 的基线差值(会话累计−轮起点);无基线回退累计 */
  /** G14.80 未决问询卡:ask 挂起时输入框变为选择题表单 */
  const askCards = useMemo(() => cards.filter((c) => c.kind === 'ask'), [cards]);
  /** G14.91 ask 作答态(dock 级统一提交):pid → {labels, custom};任一题未答不可提交 */
  const [askPicks, setAskPicks] = useState<Record<string, AskPick>>({});
  // 卡组更替(全答提交/跳过/回执移除)即清作答态,防陈旧 pid 累积
  useEffect(() => {
    if (askCards.length === 0) setAskPicks({});
  }, [askCards.length]);
  /** G14.88 审批卡 dock 化:挂起时 dock 变确认框(输入框/队列隐藏),确认后恢复——与 ask 同形 */
  const approvalCards = useMemo(() => cards.filter((c) => c.kind === 'approval'), [cards]);
  /** 阶段三 plan-arm(spec §5.2):plan-approval 裁决卡——PlanCard(计划书 markdown+步骤+批准/重新计划,
   *  按钮集随 sessMode 自适应:只读域三键选落档/可写域两键维持当前档),dock 挂载与 approval 同形;
   *  回执经 sendPlanApproval(批准落所选档自动解除,重新计划保持) */
  const planCards = useMemo(() => cards.filter((c) => c.kind === 'plan-approval'), [cards]);

  // 顶栏动态信息块+最近两轮快照+轮内步数 tokens 基线差收口 use-chat-dyn-blocks(D62 批I)
  const { dynBlocks, liveSteps, liveTokens } = useChatDynBlocks({ entries: chat.entries, board, todoTotal, todoActive, taskDone, taskRunning, planCardCount: planCards.length, bgCmdRunning, bgAgentRunning, subagentCounts, agentTeamsOn, running, sessionId, chatSteps: chat.steps, chatTokens: chat.tokens });

  // 顶栏目标芯片显示时机(2026-12-27 用户裁定「参考近两个轮次,没有涉及这个目标就去除顶栏显示」):
  // 最新目标运行中恒显(当前轮即目标轮);否则扫最近两个 run 轮的 goalIteration 归因——两轮都无关
  // 即不传=芯片退场(目标页签仍可回看)
  const chipGoals = useMemo(() => {
    const latest = goals.length > 0 ? goals[goals.length - 1] : undefined;
    if (latest === undefined) return [];
    if (latest.status === 'running') return goals;
    let recentRuns = 0;
    let touched = false;
    for (let i = chat.entries.length - 1; i >= 0 && recentRuns < 2; i -= 1) {
      const e = chat.entries[i]!;
      if (e.kind !== 'run') continue;
      recentRuns += 1;
      if (e.goalIteration?.goalId === latest.id) touched = true;
    }
    return touched ? goals : [];
  }, [goals, chat.entries]);

  /** 同步 spawn 子智能体清单上抛(「子智能体页签含同步和异步」):结构键翻面
   *  重算——流式内容帧零重算(4B-1 同口径);异步腿由 App bgTasks 直供页签,此处只上抛同步腿 */
  const onSubagentsRef = useRef(onSubagents);
  onSubagentsRef.current = onSubagents;
  const syncSubagentList = useMemo(() => syncSubagentsOf(chat.entries), [chat.structureVersion, chat.seedGen]);
  useEffect(() => {
    onSubagentsRef.current?.(syncSubagentList);
  }, [syncSubagentList]);
  /** 目标记录上抛目标页签；目标状态/轮次变化时刷新侧栏行摘要 */
  const onGoalsRef = useRef(onGoals);
  onGoalsRef.current = onGoals;
  const goalsKey = goals.map((g) => `${g.id}:${g.status}:${g.iterations.length}:${g.name ?? ''}`).join('|'); /* name 入键:程序性名称回填只改 name(状态/轮数不变),缺它则 shell 侧栏卡收不到回填帧(2026-12-28 用户报障「侧栏卡片没更新名称,刷新才有」) */
  useEffect(() => {
    onGoalsRef.current?.(goals);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalsKey]);
  const prevGoalKeyRef = useRef('');
  useEffect(() => {
    if (prevGoalKeyRef.current !== '' && prevGoalKeyRef.current !== goalsKey) onSessionsMutated?.();
    prevGoalKeyRef.current = goalsKey;
  }, [goalsKey, onSessionsMutated]);

  /** 后台命令清单（＋ 面板「后台命令」独立分区数据源；子智能体/团队引用由提前的
   *  目录分区与 $/# 面板承载——用户裁定「+ 中已有子智能体和团队,后台命令单独分出」） */
  const bgCommands = useMemo<EntityRef[]>(
    () => (bgTasks ?? []).filter((r) => r.kind !== 'subagent').map((r) => ({ kind: 'bg' as const, id: r.id, label: r.title ?? r.label })),
    [bgTasks],
  );
  /** 临时分配的子智能体运行实例（右栏子智能体页签同源：同步 spawn 转录派生 + 后台账本 spawn） */
  const subagentRuns = useMemo(() => subagentRunsOf(bgTasks, syncSubagentList), [bgTasks, syncSubagentList]);

  /** @ 面板实体候选：会话域(use-session-picks 共享聚合)+临时分配子智能体+后台命令+板任务——
   *  桶排单点 atEntitiesOf（与＋面板/辅助对话草稿同源；子智能体定义仍由 $ 承载） */
  const sessionPicks = useSessionPicks(conn, journalId);
  const atEntities = useMemo<AtEntityRow[]>(
    () => atEntitiesOf(sessionPicks, bgTasks, board, subagentRuns, catalogAgentRowsOf(liveRefEntries.agents)),
    [sessionPicks, bgTasks, board, subagentRuns, liveRefEntries.agents],
  );
  const onPickAtEntity = useCallback((row: AtEntityRow, anchor: { atFrom: number; queryLen: number }): void => {
    insertEntityPick(row.ref, {
      ...anchor,
      get: () => input,
      setText: setInput,
      ledger: entityRefsRef.current,
      close: () => setFilePal(null),
    });
  }, [input, setInput]);
  /** @ 面板渲染行（按当前 @query 过滤——与键盘链 filterAtEntities 同口径）+ 4B-1 latest-ref 稳定包装 */
  const atEntityRows = useMemo(() => filterAtEntities(atEntities, filePal?.query ?? ''), [atEntities, filePal]);
  const onPickAtEntityRef = useRef(onPickAtEntity);
  onPickAtEntityRef.current = onPickAtEntity;
  const onPickAtEntityRowStable = useCallback((row: AtEntityRow, anchor: { atFrom: number; queryLen: number }): void => {
    onPickAtEntityRef.current(row, anchor);
  }, []);
  /** G14.74 回到底部钮:非贴底即显(滚动 handler 里置态,值不变时 React 自动跳过重渲染) */
  const [atBottom, setAtBottom] = useState(scrollRestoreRef.current === null); // G14.212 恢复中非贴底:跳底钮即显
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  /** 图片附件簇(待发列/草稿图持久化/灯箱源/提示条/承接单点)收口 use-chat-images(D62 批I) */
  const { pendingImages, setPendingImages, lightboxSrc, setLightboxSrc, imgHint, showImgHint, modelSupportsImages, addImageFiles } = useChatImages({ archiveKey, modelInfo });
  /** 输入框上下文建议(Codex Composer predictions 同向):assistant 回复收束后空输入空闲触发,
   *  流式 ghost 浅色显示, Tab 接受/输入或 Esc 取消;挂起卡/队列编辑期不触发;设置页功能开关控显 */
  const composerSuggestionEnabled = useComposerSuggestionEnabled();
  const composerSuggestionBlocked = queuedEditSeq !== null || askCards.length > 0 || approvalCards.length > 0 || planCards.length > 0;
  const {
    suggestion: composerSuggestion,
    acceptSuggestion: acceptComposerSuggestion,
    dismissSuggestion: dismissComposerSuggestion,
  } = useComposerSuggestion({
    conn,
    sessionId,
    active,
    connState,
    seeding,
    opening,
    enabled: composerSuggestionEnabled,
    running,
    blocked: composerSuggestionBlocked,
    input,
    imagesCount: pendingImages.length,
    entries: chat.entries,
    setInput,
    inputRef,
  });

  /** 暂存草稿回填单点:清编辑态/目标并把队列编辑前输入框内容(含图片)填回 */
  const restoreQueuedEditDraft = useCallback((): void => {
    const stash = queuedEditStashRef.current;
    queuedEditStashRef.current = null;
    queuedEditTargetRef.current = null;
    setQueuedEditSeq(null);
    if (stash === null) return;
    setInput(stash.text);
    setPendingImages(stash.images);
  }, [setInput, setPendingImages]);
  const cancelQueuedEdit = useCallback((): void => {
    restoreQueuedEditDraft();
  }, [restoreQueuedEditDraft]);
  /** 编辑队列行:首次进入暂存原输入(含图片),行原地保留并进入编辑态;
   *  点另一行 Edit=切换编辑目标(旧行回常态,原草稿暂存不变) */
  const beginQueuedEdit = useCallback((q: { seq: number; text: string; images?: string[] }): void => {
    const target = queuedEditTargetRef.current;
    if (target !== null && target.seq === q.seq && queueContentMatches(q, target)) return;
    if (queuedEditStashRef.current === null) {
      queuedEditStashRef.current = { text: input, images: [...pendingImages] };
    }
    queuedEditTargetRef.current = { seq: q.seq, text: q.text, ...(q.images !== undefined ? { images: [...q.images] } : {}) };
    setQueuedEditSeq(q.seq);
    setInput(q.text === '' ? '' : rebuildPickTokens(q.text));
    setPendingImages(q.images !== undefined ? [...q.images] : []);
  }, [input, pendingImages, setInput, setPendingImages]);
  /** 队列帧对账:编辑行 seq 随时间线重排/他人删行迁移(内容锚定);行离开队列则退出编辑回填草稿 */
  useEffect(() => {
    const target = queuedEditTargetRef.current;
    if (target === null) return;
    if (queued.some((q) => q.seq === target.seq && queueContentMatches(q, target))) return;
    const matched = queued.find((q) => queueContentMatches(q, target));
    if (matched !== undefined) {
      if (matched.seq !== target.seq) {
        queuedEditTargetRef.current = { ...target, seq: matched.seq };
        setQueuedEditSeq(matched.seq);
      }
      return;
    }
    restoreQueuedEditDraft();
  }, [queued, restoreQueuedEditDraft]);

  /** 发送 loading 与输入保留契约:点击发送即 loading(awaitModelSince!=null);输入/图片保留到
   *  发送基线之后首个用户气泡落屏才清空;loading 持续到基线之后出现新 run 时间线
   *  (error/失败/命令/队列另有收口) */
  useEffect(() => {
    const baselineKey = loadingBaselineRef.current;
    const newEntries = baselineKey === null ? [] : entriesAfterBaseline(chat.entries, baselineKey);
    const userAppeared = newEntries.some((e) => e.kind === 'user');
    const errorAppeared = newEntries.some((e) => e.kind === 'error');
    const terminalAppeared = newEntries.some((e) => e.kind === 'run' || e.kind === 'error');
    const pending = pendingComposerSendRef.current;
    if (pending !== null && baselineKey !== null) {
      if (userAppeared) {
        pendingComposerSendRef.current = null;
        setInput((cur) => (cur === pending.rawText ? '' : cur));
        setPendingImages((cur) => (cur === pending.rawImages ? [] : cur));
      } else if (errorAppeared) {
        // 失败且无气泡:结束等待但保留输入供重试
        pendingComposerSendRef.current = null;
      }
    }
    if (awaitModelSince !== null && baselineKey !== null && terminalAppeared) {
      setAwaitModelSince(null);
    }
    // 基线与 loading/待清输入同生命周期:run 先于气泡到达时保留基线,气泡落屏仍能清输入
    if (pendingComposerSendRef.current === null && awaitModelSince === null) loadingBaselineRef.current = null;
  }, [chat.entries, awaitModelSince, setInput, setPendingImages]);




  // pills/+ 面板外点收(面板内点与 + 钮自持)收口 usePopOutsideClose(D62 批J 共用件;D62 批I 接入)
  usePopOutsideClose(pillOpen !== null, pillOpen === 'plus' ? '.sx-plus-panel' : '.composer-pills', pillOpen === 'plus' ? '.composer-plus-btn' : '.composer-pills', () => setPillOpen(null));

  /** 归档/撤销归档+事件同步+运行收束/journalId 到位压已读簇收口 use-chat-seen-archive(D62 批I) */
  const { onArchive } = useChatSeenArchive({ conn, sessionId, journalId, running, setArchived, onOpError, onSessionsMutated });

  /** 输入与附件按点击时快照消费(仅当仍未被用户改动时清空) */
  const consumePendingComposerSend = (): void => {
    const pending = pendingComposerSendRef.current;
    const queueSnap = queueSendSnapshotRef.current;
    pendingComposerSendRef.current = null;
    queueSendSnapshotRef.current = null;
    const snap = queueSnap ?? pending;
    if (snap === null) return;
    setInput((cur) => (cur === snap.rawText ? '' : cur));
    setPendingImages((cur) => (cur === snap.rawImages ? [] : cur));
  };
  /** 结束队列发送 loading(不清输入：成功清空走 consume/编辑回填；失败保留输入) */
  const endQueueSendLoading = (): void => {
    queueSendSnapshotRef.current = null;
    loadingBaselineRef.current = null;
    setAwaitModelSince(null);
  };
  // 提交路径 §7(批F-7a):hook 返还三件;ref 赋值留此(声明在事件 hook 前,恒取最新)
  const { submitText, submitPlainText, send: sendRaw, interrupt } = useChatSubmit({
    conn,
    sessionId,
    running,
    sessMode,
    root,
    resolveFileRef,
    refContents: refContentsRef.current,
    entityRefs: entityRefsRef.current,
    refEntries: liveRefEntries, //  名称→id 发送期展开(目录+本会话实时同源)
    cmdData,
    getCmdDataReady,
    onCommandEcho: nudgeEcho,
    onCommandPendingEcho: (text, opts) => {
      pendingCmdEchoRef.current = { sessionId, text, ts: Date.now(), ...(opts?.protocol === true ? { protocol: true } : {}) };
    },
    setChat,
    onSideChat,
    refreshQueued,
    input,
    images: pendingImages,
    onSendStart: ({ rawText, rawImages }) => {
      const entries = chatRef.current.entries;
      loadingBaselineRef.current = entries.length > 0 ? entries[entries.length - 1]!.key : '';
      pendingComposerSendRef.current = { rawText, rawImages };
      setAwaitModelSince(Date.now());
    },
    onSendFailed: () => {
      setAwaitModelSince(null);
    },
    editSteerSeq: queuedEditSeq,
    onQueueSendStart: ({ rawText, rawImages }) => {
      pendingComposerSendRef.current = null;
      loadingBaselineRef.current = null;
      queueSendSnapshotRef.current = { rawText, rawImages };
      setAwaitModelSince(Date.now());
    },
    onQueueSendDone: () => {
      consumePendingComposerSend();
      loadingBaselineRef.current = null;
      setAwaitModelSince(null);
    },
    onQueueSendFailed: endQueueSendLoading,
    onQueueEditDone: () => {
      endQueueSendLoading();
      restoreQueuedEditDraft();
    },
    onQueueEditFailed: endQueueSendLoading,
    onSendConsumed: () => {
      consumePendingComposerSend();
      loadingBaselineRef.current = null;
      setAwaitModelSince(null);
    },
    onSendQueued: () => {
      consumePendingComposerSend();
      loadingBaselineRef.current = null;
      setAwaitModelSince(null);
    },
    onCommandDone: () => {
      setAwaitModelSince(null);
    },
    onAccepted: () => {
      if (loadingBaselineRef.current === null) {
        const entries = chatRef.current.entries;
        loadingBaselineRef.current = entries.length > 0 ? entries[entries.length - 1]!.key : '';
        setAwaitModelSince((prev) => prev ?? Date.now());
      }
      onRunStart?.();
    },
    sendBlocked: awaitModelSince !== null,
    onPlanModeChanged: setSessMode,
    onInterrupted: pauseQueue, // 停止钮联动队列暂停（「中断同时暂停队列」）
  });
  /** 4B-1 中断面 latest-ref 稳定包装(useChatSubmit 的 interrupt 逐渲染新闭包,直传击穿 dock memo) */
  const interruptRef = useRef(interrupt);
  interruptRef.current = interrupt;
  const interruptStable = useCallback((): Promise<void> => interruptRef.current(), []);
  /** G14.213 欢迎页接力取用(ref 跳板,声明前置于事件 hook):恒取最新 submitText */
  submitTextRef.current = submitText;
  const surfaceHost = useMemo(
    () => createChatSurfaceHost(submitPlainText, onOpError, {
      callAgentFunction: async (input) => {
        if (typeof conn.callSurfaceAgentFunction !== 'function') {
          return { ok: false, error: { code: 'SURFACE_UNAVAILABLE', message: 'Surface agent functions are unavailable in this host' } };
        }
        try {
          return await conn.callSurfaceAgentFunction(sessionId, input);
        } catch (err) {
          return { ok: false, error: { code: 'SURFACE_RPC_ERROR', message: err instanceof Error ? err.message : String(err) } };
        }
      },
    }),
    [submitPlainText, onOpError, conn, sessionId],
  );
  // 编辑卡 resend 展开跳板:名称→id(名称插入口径,编辑卡键面/点击面同插名称——
  // 不还原则模型收裸名称,主链契约破坏;D85 与 submitText 同序) → @短写 → 片段
  expandRefsRef.current = (text) => expandRefContents(expandEntityRefs(expandFileRefs(expandRefNames(text, liveRefEntries), root, resolveFileRef), entityRefsRef.current), refContentsRef.current);
  /** 发送即跳底——视口停在上文时发新消息,立即置回贴底跟随
   *  (stick 先置 true:发送回显帧与本轮流式内容随后由既有贴底 effect 接管不脱手) */
  const jumpToBottom = useCallback((): void => {
    chatStickRef.current = true;
    const el = chatScrollRef.current;
    if (el !== null) {
      syncOverflowAnchor(el, true);
      el.scrollTop = el.scrollHeight;
      markProgBottom(el);
    }
  }, [chatScrollRef]);
  const send = useCallback((): void => {
    // agents-teams P1 R5 未知引用提示(发送入口只读检查,use-chat-submit 零改动):entries 已
    // 拉过才对照(从未拉过=跳过,不为提示补拉);拉过但两组全空=拉取失败(或空目录)不提示
    // (评审 :失败静默空列若照检,每条含 $/# 消息都会吃到假「未匹配」提示)。
    // 未命中者聚合一条 transient 提示(imgHint 同款 role="status" 自隐行),原文照发——
    // 不拦截、不改写
    if (refEntriesLoadedRef.current && (liveRefEntries.agents.length > 0 || liveRefEntries.teams.length > 0)) {
      const unknown = unknownRefTokens(input, liveRefEntries);
      if (unknown.length > 0) {
        const list = unknown.join(' ');
        showImgHint(t(`No registered match for ${list} — sent as-is`, `${list} 未匹配到在册条目——已按原文发送`));
      }
    }
    jumpToBottom();
    sendRaw();
  }, [jumpToBottom, sendRaw, input, liveRefEntries, showImgHint]);
  /** 4B-1 发送面 latest-ref 稳定包装(sendRaw 链上挂内联 onAccepted/onCommandPendingEcho,
   *  逐渲染换新引用——直传会逐帧击穿 ChatComposerDock memo;分发时取最新闭包,行为零变化) */
  const sendRef = useRef(send);
  sendRef.current = send;
  const sendStable = useCallback((): void => sendRef.current(), []);
  const { onInputClick } = useChatComposerSide({
    pickRelRef,
    refContents: refContentsRef,
    inputRef,
    setInput,
    input,
    resolveFileRef,
    onOpenFile,
  target: sideChat === true ? 'side' : 'main',
  // side 广播作用域:本面会话 id(非本会话的 side composer 忽略)
  ownSessionId: sideChat === true ? sessionId : undefined,
  // 热切换驻留座(active=false)不消费 insert-ref 广播(跨会话草稿残留根修)
  active,
  });
  /** 4B-1 点击面 latest-ref 稳定包装(useChatComposerSide 逐渲染新闭包,直传击穿 dock memo) */
  const onInputClickRef = useRef(onInputClick);
  onInputClickRef.current = onInputClick;
  const onInputClickStable = useCallback((): void => onInputClickRef.current(), []);

  // composer 输入面键分发与守卫（token 原子性三面/@ 面板//面板/Enter 分流）——分支本体收编
  // use-composer-keys（D32 批G 补批，行为零变化）；共享状态经参数传入，渲染面留宿主
  /** $/# 行选中（键盘/点击同源， 协议统一）：插入 ⟦  名称⟧ 实体 chip，发送期展开
   *  `[名称](kind:id)`——图标 14px 与气泡同件、原文含图标位=光标零漂移 */
  const onPickRefEntity = useCallback((item: RefItem, anchor: { atFrom: number; queryLen: number }): void => {
    insertEntityPick(entityRefOfRefItem(item), {
      ...anchor,
      get: () => inputRef.current?.value ?? '',
      setText: setInput,
      ledger: entityRefsRef.current,
      close: () => setRefPal(null),
      pinTo: () => inputRef.current,
    });
  }, [setInput, setRefPal]);
  /** / 面板行选中：命令/技能同样落实体 chip（命令整条锚定后由 daemon 拦截执行；技能走 skill 协议） */
  const onPickSlashItem = useCallback((item: CmdItem, range: { from: number; caret: number }): void => {
    insertEntityPick(skillEntityRef(item), {
      atFrom: range.from,
      queryLen: Math.max(0, range.caret - range.from - 1),
      get: () => inputRef.current?.value ?? '',
      setText: setInput,
      ledger: entityRefsRef.current,
      close: () => {},
      pinTo: () => inputRef.current,
    });
  }, [setInput]);
  const composerKeys = useComposerKeys({
    input,
    setInput,
    inputRef,
    composingRef,
    filePal,
    setFilePal,
    filePalFiles,
    setFilePalFiles,
    filePalActive,
    setFilePalActive,
    loadWorkspaceFiles,
    pickRelRef,
    atEntities,
    onPickAtEntity,
    refPal,
    setRefPal,
    refEntries: liveRefEntries, // 键盘 ↑↓/Enter 与渲染面同源(含本会话实时团队/任务)
    refActive,
    setRefActive,
    loadRefEntries,
    onPickRefEntity,
    onPickSlashItem,
    cmdData,
    setCmdData,
    cmdActive,
    setCmdActive,
    skills,
    conn,
    sessionId,
    send,
    onOpenMemory,
    cmdDismissed,
    onAcceptSuggestion: acceptComposerSuggestion,
    onDismissSuggestion: dismissComposerSuggestion,
  });
  /** / 命令/技能图标解析单点注册（mention 模块单点,输入框高亮/气泡/队列渲染共用）：
   *  已注册命令(supported 清单)或技能(skills 清单)才渲染图标前缀;mid-typing 未知名原样。
   *  ref 转发取最新 cmdData/skills,注册一次零重挂 */
  const cmdDataRef = useRef(cmdData);
  cmdDataRef.current = cmdData;
  const skillsRef = useRef(skills);
  skillsRef.current = skills;
  useEffect(() => {
    //  「都渲染成命令了,比较混乱」根修:图标按**内容**判型——技能清单命中=
    // skill(星火),supported 命令清单命中=cmd(⌘);两清单都不在=null(未注册词,输入框/气泡原样)
    return setSlashIconResolver((word) => {
      const w = word.toLowerCase();
      if (skillsRef.current?.some((s) => s.id === word || s.id.toLowerCase() === w)) return 'skill';
      if (isGuiLocalCommand(w)) return null; // /btw /side:客户端拦截面动作,输入框/气泡纯文本无 ⌘ 小图标
      if (cmdDataRef.current?.supported.some((c) => c.toLowerCase() === `/${w}`)) return 'cmd';
      return null;
    });
  }, []);
  /** 4B-1 键分发面 latest-ref 稳定包装(useComposerKeys 返回逐渲染新对象/新闭包,直传会逐帧
   *  击穿 ChatComposerDock memo):包装恒定,分发时取最新闭包——行为零变化 */
  const composerKeysRef = useRef(composerKeys);
  composerKeysRef.current = composerKeys;
  const composerKeysStable = useMemo<ReturnType<typeof useComposerKeys>>(() => ({
    onKeyDown: (e) => composerKeysRef.current.onKeyDown(e),
    onBeforeInput: (e) => composerKeysRef.current.onBeforeInput(e),
    onPasteGuard: (e) => composerKeysRef.current.onPasteGuard(e),
    onCompositionGuard: (e) => composerKeysRef.current.onCompositionGuard(e),
    onCompositionEndGuard: () => composerKeysRef.current.onCompositionEndGuard(),
    onSelectGuard: () => composerKeysRef.current.onSelectGuard(),
  }), []);



  /** G14.95 面板项(渲染期,光标位置):/ 令牌 → 面板项;空=面板不开(无匹配自动关)。
   *  输入根治轮:memo 化(旧为渲染期 IIFE,每次 Chat 重渲都重建面板项数组→面板
   *  overlays 元素树跟着重造;打字帧无相关变化时直接复用) */
  /** / 面板在场:隐去尾部裸命令 Usage 提示行(2026-12-26 用户裁定「/ 打开时自动关闭上面的 dock」)——
   *  面板收起即恢复;仅视图过滤,journal 零改动 */
  const hideTrailingUsageEntries = useCallback((list: ChatEntry[]): ChatEntry[] => {
    const out = [...list];
    while (out.length > 0) {
      const last = out[out.length - 1];
      if (last !== undefined && last.kind === 'notice' && /^Usage: \//.test(last.md)) out.pop();
      else break;
    }
    return out;
  }, []);
  useEffect(() => {
    setCmdDismissed(false);
  }, [input]);
  useEffect(() => {
    // 面板在场(DOM 判定)且外点(目标不在面板/输入卡内)→收起;输入变更即解除(useEffect [input])
    const onDocPointerDown = (e: PointerEvent): void => {
      if (document.querySelector('.cmd-palette') === null) return;
      const t = e.target as Element | null;
      if (t !== null && (t.closest('.cmd-palette') !== null || t.closest('.sx-composer') !== null)) return;
      setCmdDismissed(true);
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    return () => document.removeEventListener('pointerdown', onDocPointerDown, true);
  }, []);
  const slashPanelItems: CmdItem[] | null = useMemo(() => {
    const caret = inputRef.current?.selectionStart ?? input.length;
    //  技能回归 / 触发面板(插入引用行,kind='skill'——G14.213 纯文本语义,
    // Enter 有参=普通发送落软引用,不回命令通道;P0 命令派发退役口径不变)
    const items = slashItemsFor(cmdData, slashTokenAt(input, caret), skills ?? []);
    return items.length > 0 ? items : null;
  }, [cmdData, input, skills]);

  /** agents-teams P1 §3.2 $/# 引用面板项(渲染期):触发态在场 + 活性锚校验(G14.211 同款:
   *  锚位非 $/# 即不开)+ 过滤非空才开(全空=不开,与 @ 同门)。overlays 链首位=互斥收口:
   *  引用面板在场时 @/+/命令面板一律不渲染 */
  const refPanelItems: RefItem[] | null = useMemo(() => {
    if (refPal === null) return null;
    if (input[refPal.from] !== '$' && input[refPal.from] !== '#') return null;
    // 空命中也返回 [](面板照开 + 空态引导,不再静默隐藏——用户实测:零目录时 $/# 弹了等于没弹;
    // 池空指路设置面,有池无匹配报无匹配)。$/# 拆开各自单域
    return buildRefPanelItems(liveRefEntries, refPal.query, refPal.sym);
  }, [refPal, input, liveRefEntries]);

  /** G14.95 输入框高亮层:token 着色 spans(与 textarea 同排版);ref 芯片 hover 全文取账本;
   *  composer=true:ref 芯片 ⟦⟧ 定界符保字宽+图标绝对定位(显形宽度=原文宽度硬约束) */
  /** IME 组字段范围(compositionstart/update/end 三拍回抛,ComposerCard 上抛)——高亮层把与范围
   *  交叠的 token 压平为普通段,既有芯片全程保留(「组字期芯片消失」根修) */
  const [compRange, setCompRange] = useState<{ start: number; end: number } | null>(null);
  /** IME 组字段判等闸(输入粘滞轮):三拍回抛每拍都是新对象,同值拍(部分 IME 一拍
   *  多派/end 已 null 再派)直接吞掉——不换引用就不触发整树重渲 */
  const compRangeRef = useRef<{ start: number; end: number } | null>(null);
  const setCompRangeGuarded = useCallback((r: { start: number; end: number } | null): void => {
    const prev = compRangeRef.current;
    if (prev === null ? r === null : r !== null && prev.start === r.start && prev.end === r.end) return;
    compRangeRef.current = r;
    setCompRange(r);
  }, []);
  const renderHighlightSpans = (text: string): ReactNode =>
    hasMentionTokens(text)
      ? renderMentionSpans(text, resolveFileRef, refContentsRef.current, undefined, true, compRange, entityRefsRef.current)
      : undefined;
  /** 4B-1 高亮层 latest-ref 稳定包装(闭包逐渲染重建,直传击穿 ChatComposerDock memo) */
  const renderHighlightSpansRef = useRef(renderHighlightSpans);
  renderHighlightSpansRef.current = renderHighlightSpans;
  const renderHighlightSpansStable = useCallback((text: string): ReactNode => renderHighlightSpansRef.current(text), []);

  /** 流区滚动:贴底跟随置态 + G14.213 容量守卫存档(短会话/mermaid 换渲等瞬时塌陷不记不删——
   *  防塌陷窗内杂散 scroll 把非贴底存档误清;贴底删档/非贴底记距底位)。
   *  跟随闩释放只认真用户输入,距离+位移都不可信——距离门会被同帧内容生长虚增,位移门会被
   *  Chromium 事件合并骗过(程序位移与内容生长合并派发)。定案:scrollTop 命中 markProgBottom
   *  登记值(ε=1.5)=程序位移不释放;距底 <4 重贴不变;其余(用户滚轮——wheel 先行释放、拖条/
   *  刻度跳转/锚定回钉——真实位移且未登记)按距离放手。跳底钮仍用 80 显隐(近底不闪钮)。 */
  const handleChatScroll = (e: { currentTarget: HTMLElement }): void => {
    const el = e.currentTarget;
    //  落点固化:隐藏驻留座(display:none)期间浏览器钳位 scrollTop 也会派 scroll,
    // 此刻几何全零——照常存档会写入垃圾距底/垃圾锚(实测 o=6952),切回落点随即错乱。忽略之
    if (el.clientHeight === 0) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const prog = isProgBottom(el, el.scrollTop);
    const moved = Math.abs(el.scrollTop - chatLastTopRef.current) > 1;
    chatLastTopRef.current = el.scrollTop;
    chatLastDistRef.current = dist;
    const stick = stickSuppressRef.current ? chatStickRef.current : (dist < 4 ? true : prog ? chatStickRef.current : moved ? false : chatStickRef.current);
    if (stick !== chatStickRef.current) syncOverflowAnchor(el, stick);
    chatStickRef.current = stick;
    setAtBottom(dist < 80);
    // 输入卡上侧渐隐：下方还有未读内容（未贴底）才挂底缘 fade，到底即撤（只挂底侧，CSS 只消费 bottom）
    el.toggleAttribute('data-fade-bottom', dist > 1);
    if (el.scrollHeight - el.clientHeight > 80) {
      const anchor = stick ? undefined : chatAnchorOf(el);
      chatAnchorRef.current = anchor;
      saveScrollPos(archiveKey, stick ? 0 : dist, anchor);
    } else {
      chatAnchorRef.current = undefined;
    }
  };
  /** 滚轮上翻立即脱离贴底:与 scroll 非对称闩互补(scroll 事件晚于 wheel 时也先放手);
   *  同时锚定模式交还阅读态(G14.211 auto) */
  const handleChatWheel = (e: { deltaY: number }): void => {
    if (e.deltaY < 0) {
      chatStickRef.current = false;
      const el = chatScrollRef.current;
      if (el !== null) syncOverflowAnchor(el, false);
    }
  };

  /** 正文 md 图片解析器(正文支持显示图片):绑定会话的 readFile,md 图片语法的工作区
   *  路径经它读成 dataURL(MdImageContext 单向注入,MessageList/气泡/正文全子树可达) */
  const mdImageLoader = useCallback(
    (p: string) => conn.readFile(sessionId, p),
    [conn, sessionId],
  );

  /** 路径→最后改它的轮(冻结快照面配套):全 entries 汇总,轮尾条据此判最新性——
   *  后续轮次覆盖过的文件,前面轮次只能看不能撤(用户裁定)。
   *  4A-6 冻结化(4A-6 fix round 1 抽为导出 hook useTurnLatestByPath,生产调用面原样直测):
   *  判据四元组见 use-chat-derived.ts——entries 每 token 帧换新引用曾让本 memo 每帧重算并换新
   *  Map,TurnLatestContext 消费面(RunChangesBar)随之逐帧重渲 */
  const turnLatestByPath = useTurnLatestByPath({ entries: chat.entries, structureVersion: chat.structureVersion, seedGen: chat.seedGen, running });

  const turnUndoApi = useMemo(() => makeTurnUndoApi(journalId ?? ''), [journalId ?? '']);

  return (
    <DirResolverContext.Provider value={isDirRef}>
      <SurfaceHostProvider value={surfaceHost}>
      <MdImageKeyContext.Provider value={archiveKey}>
      <MdImageContext.Provider value={mdImageLoader}>
      <LiveChangesContext.Provider value={liveChanges}>
      <TurnLatestContext.Provider value={turnLatestByPath}>
      <TurnUndoContext.Provider value={turnUndoApi}>

      {/*  keep-alive:隐藏驻留座只保转录 DOM——顶栏/输入卡不渲染(免重复控件同时省白渲);
          条件位在静态子数组里占槽,转录区索引不变=DOM 原样保留 */}
      {active ? (
      <ChatTopbar
        fixedTitle={fixedTitle}
        titleEditing={titleEditing}
        titleDraft={titleDraft}
        setTitleDraft={setTitleDraft}
        commitTitle={commitTitle}
        setTitleEditing={setTitleEditing}
        displayTitle={displayTitle}
        sessionKind={kind}
        onAdoptTitle={adoptTitle}
        sessionId={sessionId}
        channelChatId={channelInfo.isChannel ? channelInfo.chatId : undefined} // ⋯菜单:通道会话去置顶+复制平台聊天 id(裁定)
        tokens={chat.tokens}
        steps={chat.steps}
        running={running}

        changesTotal={changesTotal}
        blocks={dynBlocks}
        goals={chipGoals}
        conn={conn}
        onOpenTab={onOpenTab}
        onOpError={onOpError}
        archived={archived}
        onArchive={onArchive}
        journalId={journalId}
        root={root}
        onSessionsMutated={onSessionsMutated}
        pins={pins}
        persistPins={persistPins}
        menuClosed={menuClosed}
        onToggleMenu={onToggleMenu}
        nav={nav}
        onOpenGroupChat={onOpenGroupChat}
      />
      ) : null}

      {/* / 面板在场:隐去尾部裸命令 Usage 提示行(2026-12-26 用户裁定「/ 打开时自动关闭上面的 dock,和 @ 一样」)——面板收起即恢复 */}
      <ChatTranscript
        active={active}
        entries={slashPanelItems !== null ? hideTrailingUsageEntries(chat.entries) : chat.entries}
        channelChat={channelInfo.isChannel} // 通道会话空态=平台图标 hero(样式)
        channelPlatform={channelInfo.platform} // 空态大图标随应用(飞书/Telegram...;缺席=中性通道形)
        restoreAnchor={scrollRestoreAnchorRef.current ?? undefined}
        heightScope={archiveKey}
        history={chat.history}
        setChat={setChat}
        initialRenderWindow={renderWindowRef.current}
        onRenderWindowChange={onRenderWindowChange}
        chatStickRef={chatStickRef}
        onOpenMemory={onOpenMemory}
        onOpenLearned={onOpenLearned}
        onOpenTab={onOpenTab}
        onTodoLocate={onTodoLocate}
        onSideAsk={onSideAsk}
        structureVersion={chat.structureVersion}
        seedGen={chat.seedGen}
        hiddenKeys={hiddenKeys}
        conn={conn}
        sessionId={sessionId}
        journalId={journalId}
        root={root}
        onSubmitPlain={submitPlainText}
        onOpError={onOpError}
        onOpenArtifacts={onOpenArtifacts}
        onOpenWeb={onOpenWeb}
        onRunInTerminal={onRunInTerminal}
        onOpenFile={onOpenFile}
        onOpenDiff={onOpenDiff}
        onOpenAgent={onOpenAgent}
        onOpenTask={onOpenTask}
        taskNameOf={taskNameOf}
        taskAgentOf={taskAgentOf}
        teamNameOf={teamNameOf}
        teams={teams}
        collapsedRuns={collapsedRuns}
        toggleRun={toggleRun}
        // Sunx 编辑重发入口关闭(「还是可以编辑」):气泡 Edit 钮随 onSend 在场
        // 渲染,submitText 对 sunx 置空即整链收口(rewindOps 同批收——编辑卡确认弹窗依赖面)
        submitText={kindHint === 'sunx' ? undefined : submitText}
        rewindOps={kindHint === 'sunx' ? undefined : rewindOps}
        composerEnv={composerEnv}
        runFooterByEntry={runFooterByEntry}
        onEntryOpenDiff={onEntryOpenDiff}
        onEntryRestore={onEntryRestore}
        onOpenTurn={onTurnOpen}
        onTurnRestore={onTurnRestore}
        onFork={kindHint === 'sunx' ? undefined : onForkRun} // Sunx fork=域内新线程入口,旧会话级 fork 关闭
        onOpenSession={onOpenSession}
        onOpenSunx={onOpenSunx}
        onOpenSunxBubble={onOpenSunxBubble}
        revealRequest={sunxRevealRequest}
        onRevealDone={onSunxPeerFocusDone}
        onEntryToggleClick={onEntryToggleClick}
        sideChat={sideChat}
        sunxName={sunxLabel}
        chatScrollRef={chatScrollRef}
        onScroll={handleChatScroll}
        onWheel={handleChatWheel}
        running={runLive}
        liveSteps={liveSteps}
        liveTokens={liveTokens}
        retry={chat.retry}
        onOpenImage={setLightboxSrc}
      />
            {/*  固定长纵向滚动条(「长度应该固定,不像现在抖动分段」):仅主对话挂载
       *  (overlay 定位于 .sx-main);侧栏 dock/其余滚动面保原生条 */}
      {sideChat !== true && <ChatScrollbar containerRef={chatScrollRef} extendToPanelBottom />}
      {/* G12 统一输入卡:与欢迎页同一份 ComposerCard(唯一差异:无项目选择条,.composer 只提供
       *  会话语境限宽贴底)。textarea 自增高 rows 随换行 1-6 派生;Enter 提交 / Shift+Enter 换行;
       *  发送/停止共用 32px 圆形实心钮(↑/■,aria-label send/stop 保查询性) */}
      {active ? (
      <ChatComposerDock
        conn={conn}
        sessionId={sessionId}
        root={root}
        sideChat={sideChat}
        sunxName={sunxLabel}
        allowPlan={kindHint !== 'sunx'}
        emptyChat={chat.entries.length === 0}
        connState={connState}
        queued={queued}
        setQueued={setQueued}
        queueFolded={queueFolded}
        setQueueFolded={setQueueFolded}
        refreshQueued={refreshQueued}
        pauseAndSend={pauseAndSend}
        inflight={inflight}
        markInflight={markInflight}
        editingQueuedSeq={queuedEditSeq}
        onEditQueued={beginQueuedEdit}
        onCancelQueuedEdit={cancelQueuedEdit}
        atBottom={atBottom}
        chatScrollRef={chatScrollRef}
        askCards={askCards}
        approvalCards={approvalCards}
        planCards={planCards}
        askPicks={askPicks}
        setAskPicks={setAskPicks}
        sendAsk={sendAsk}
        sendApproval={sendApproval}
        sendPlanApproval={sendPlanApproval}
        onOpenAgent={onOpenAgent}
        onOpenFile={onOpenFile}
        sessMode={sessMode}
        setSessMode={setSessMode}
        sessEffort={sessEffort}
        setSessEffort={setSessEffort}
        refContentsRef={refContentsRef}
        entityRefsRef={entityRefsRef}
        journalId={journalId}
        bgCommands={bgCommands}
        subagentRuns={subagentRuns}
        atEntityRows={atEntityRows}
        onPickAtEntityRow={onPickAtEntityRowStable}
        pendingImages={pendingImages}
        setPendingImages={setPendingImages}
        setLightboxSrc={setLightboxSrc}
        addImageFiles={addImageFiles}
        imgHint={imgHint}
        modelSupportsImages={modelSupportsImages}
        suggestion={composerSuggestion}
        input={input}
        setInput={setInput}
        inputRef={inputRef}
        running={running}
        seeding={seeding}
        opening={opening}
        composerKeys={composerKeysStable}
        setCompRange={setCompRangeGuarded}
        refPal={refPal}
        setRefPal={setRefPal}
        refPanelItems={refPanelItems}
        refEntries={refEntries}
        refActive={refActive}
        setRefActive={setRefActive}
        filePal={filePal}
        setFilePal={setFilePal}
        filePalFiles={filePalFiles}
        setFilePalFiles={setFilePalFiles}
        filePalActive={filePalActive}
        setFilePalActive={setFilePalActive}
        loadWorkspaceFiles={loadWorkspaceFiles}
        loadRefEntries={loadRefEntries}
        pillOpen={pillOpen}
        setPillOpen={setPillOpen}
        pickRelRef={pickRelRef}
        slashPanelItems={slashPanelItems}
        cmdDismissed={cmdDismissed}
        cmdActive={cmdActive}
        setCmdActive={setCmdActive}
        renderHighlightSpans={renderHighlightSpansStable}
        onInputClick={onInputClickStable}
        terminalDockEnabled={terminalDockEnabled}
        dockOpen={dockOpen}
        setDockOpen={setDockOpen}
        ctxInfo={ctxInfo}
        refreshCtx={refreshCtx}
        runCount={runCount}
        steps={chat.steps}
        tokens={chat.tokens}
        cacheTokens={chat.cacheTokens}
        completionTokens={chat.completionTokens}
        genMs={chat.genMs}
        ttftMs={chat.ttftMs}
        ttftRounds={chat.ttftRounds}
        modelInfo={modelInfo}
        setModelInfo={setModelInfo}
        send={sendStable}
        interrupt={interruptStable}
        queuePaused={queuePaused}
        onResumeQueue={resumeQueue}
        awaitModelSince={awaitModelSince}
      />
      ) : null}
      {/*  终端下栏改版(用户六条):主对话对等区(.sx-main 直子,非 chat-dock 内——主对话滚条
         bottom 让位不再盖进下栏)——分割线+拖动条(侧栏分割条同款横置)+页签条(侧栏页签同形条形)。
         标签 × 走 App 既有 kill 链,面板 × 只收显不 kill——重开经 ptyIdFor 同 uid 重连 replay 还原 */}
      {active && dockAnim.mounted && ptyIdFor !== undefined && onPtyAllocated !== undefined && onCloseDockTab !== undefined && (
        <div className="terminal-dock-shell" style={{ height: dockAnim.closing ? 0 : dockHeight }}>
        <TerminalDock
          conn={conn}
          sessionId={sessionId}
          root={root}
          ptyIdFor={ptyIdFor}
          onPtyAllocated={onPtyAllocated}
          onCloseTab={onCloseDockTab}
          onHide={() => setDockOpen(false)}
          onHeightChange={setDockHeight}
        />
        </div>
      )}
      {lightboxSrc !== undefined && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(undefined)} />}
      </TurnUndoContext.Provider>
      </TurnLatestContext.Provider>
      </LiveChangesContext.Provider>
    </MdImageContext.Provider>
    </MdImageKeyContext.Provider>
      </SurfaceHostProvider>
    </DirResolverContext.Provider>
  );
}
