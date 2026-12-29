import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';
import type { ReactNode } from 'react';
import { memo } from 'react';
import { ArrowDown } from 'lucide-react';
import { ComposerCard } from '../../composer/ComposerCard';
import { ComposerPlusPanel } from '../../composer/ComposerPlusPanel';
import { CommandPalette } from '../../CommandPalette';
import type { CmdItem } from '../../CommandPalette';
import { SteerQueue } from './SteerQueue';
import type { QueueInflightEntry, QueueInflightKind } from './use-queue';
import { AskDock } from './AskDock';
import { ApprovalCard } from './PendingCards';
import type { AskPick } from './PendingCards';
import { PlanCard } from './PlanCard';
import { entityRefOfRefItem, insertEntityChip, insertEntityPick, type EntityRef } from '../../components/entity-ref';
import { fileHit, FilePalette, rankFileHits, RefPalette, slashTokenAt, type AtEntityRow } from './mention';
import type { SubagentRun } from '../../components/use-session-picks';
import { refTokenAt } from '../../ref-palette';
import type { RefEntries, RefPal } from '../../ref-palette';
import { ComposerPillsLeft, ComposerPillsRight } from './ComposerPills';
import { useComposerKeys } from './use-composer-keys';
import type { ChatProps } from './chat-types';
import { applyFilePick, chaseScrollBottom, dropRefsOf, insertRefBase, insertRefToken } from '../../ui-util';
import { isRemoteRoot } from '../../root-scheme';
import { t } from '../../i18n';

type QueuedRow = { seq: number; text: string; images?: string[] };
type Mode = 'read-only' | 'acceptEdits' | 'full-access' | 'plan';

/**
 * 会话输入 dock(Chat 外提,D62 批I):统一输入卡区(终端下栏改版同容器)——队列条/
 * 跳底钮/审批·计划·问答三态 dock/ComposerCard 装配(@文件面板·$/# 引用面板·/ 命令面板·+ 附加
 * 四链 overlays、权限/模型 pills 双 foot)。与欢迎页同一份 ComposerCard(唯一差异:无项目选择条,
 * .composer 只提供会话语境限宽贴底);输入面逻辑(键分发/守卫/展开)留宿主,本件纯装配渲染。
 * 4B-1 memo 化:Chat 流式重渲(ChatState 每帧换新)不再连带整个 composer 子树 reconciliation——
 * 宿主回调面(send/interrupt/setCompRange/composerKeys/renderHighlightSpans/onInputClick 等)
 * 已按 latest-ref 稳定(4A 约定),数据面(queued/cards/entryTexts/pills 状态)引用各自稳定。
 */
export const ChatComposerDock = memo(function ChatComposerDock(props: {
  conn: ChatProps['conn'];
  sessionId: string;
  root: string | undefined;
  sideChat: boolean | undefined;
  /** Sunx 编排者会话显示名(文案轮):占位据此换「给 {name} 一个目标」 */
  sunxName?: string;
  /** Sunx 无计划模式闭环：权限菜单不列 plan */
  allowPlan?: boolean;
  /** 会话尚无任何条目(空会话):占位区分「首次交代目标」与「接续对话」 */
  emptyChat: boolean;
  connState: ChatProps['connState'];
  queued: QueuedRow[];
  setQueued: Dispatch<SetStateAction<QueuedRow[]>>;
  queueFolded: boolean;
  /** 队列暂停态（「中断同时暂停队列」）：真=首条上侧横幅（暂停说明+继续钮） */
  queuePaused?: boolean;
  /** 横幅「继续」钮：解除暂停（daemon idle 即按序续发） */
  onResumeQueue?: () => void | Promise<unknown>;
  setQueueFolded: Dispatch<SetStateAction<boolean>>;
  refreshQueued: () => void;
  pauseAndSend: (q: QueuedRow) => Promise<void>;
  /** 立即/插入在途条（useQueue 持有）：队列清空后仍以 ghost 行显示 loading */
  inflight: ReadonlyMap<number, QueueInflightEntry>;
  markInflight: (seq: number, kind: QueueInflightKind, text: string) => void;
  /** 当前编辑中的队列行 seq(Chat 持有):该行仅显示取消编辑钮,其余行全动作可用 */
  editingQueuedSeq: number | null;
  onEditQueued: (q: QueuedRow) => void;
  onCancelQueuedEdit: () => void;
  atBottom: boolean;
  chatScrollRef: RefObject<HTMLElement | null>;
  askCards: Array<Extract<import('./use-session-events').PendingCard, { kind: 'ask' }>>;
  approvalCards: Array<Extract<import('./use-session-events').PendingCard, { kind: 'approval' }>>;
  planCards: Array<Extract<import('./use-session-events').PendingCard, { kind: 'plan-approval' }>>;
  askPicks: Record<string, AskPick>;
  setAskPicks: Dispatch<SetStateAction<Record<string, AskPick>>>;
  sendAsk: (pid: string, answer: import('../../connection').GuiAskAnswer) => void | Promise<unknown>;
  sendApproval: (pid: string, decision: string) => void | Promise<unknown>;
  sendPlanApproval: (pid: string, decision: import('../../connection').GuiPlanDecision) => void | Promise<unknown>;
  onOpenAgent: ChatProps['onOpenAgent'];
  onOpenFile: ChatProps['onOpenFile'];
  sessMode: Mode;
  setSessMode: Dispatch<SetStateAction<Mode>>;
  sessEffort: string | undefined;
  setSessEffort: Dispatch<SetStateAction<string | undefined>>;
  refContentsRef: { current: Map<string, string> };
  entityRefsRef: MutableRefObject<Map<string, EntityRef>>;
  journalId?: string;
  bgCommands?: readonly EntityRef[];
  /** 临时分配的子智能体运行实例（+ 面板分区数据源） */
  subagentRuns?: readonly SubagentRun[];
  /** @ 面板实体组（会话/后台命令/板任务,已按 query 过滤;子智能体与团队由 $/# 承载） */
  atEntityRows?: readonly AtEntityRow[];
  onPickAtEntityRow?: (row: AtEntityRow, anchor: { atFrom: number; queryLen: number }) => void;
  pendingImages: string[];
  setPendingImages: Dispatch<SetStateAction<string[]>>;
  setLightboxSrc: Dispatch<SetStateAction<string | undefined>>;
  addImageFiles: (files: File[]) => void;
  imgHint: string | undefined;
  modelSupportsImages: boolean;
  /** 输入框上下文建议（浅色 ghost + 末尾 Tab 接受提示；空输入空闲时出现） */
  suggestion?: string;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  running: boolean;
  seeding: boolean;
  /** 冷打开(attach→快照)期间输入框保持禁用 */
  opening?: boolean;
  composerKeys: ReturnType<typeof useComposerKeys>;
  /** 组字段回抛 setter(输入粘滞轮收窄为普通 setter:Chat 侧判等闸只收值对象,
   *  ComposerCard 三拍回抛也只传值对象,无需 updater 形态) */
  setCompRange: (range: { start: number; end: number } | null) => void;
  refPal: RefPal | null;
  setRefPal: Dispatch<SetStateAction<RefPal | null>>;
  refPanelItems: import('../../ref-palette').RefItem[] | null;
  refEntries: RefEntries;
  refActive: number;
  setRefActive: Dispatch<SetStateAction<number>>;
  filePal: { query: string; from: number } | null;
  setFilePal: Dispatch<SetStateAction<{ query: string; from: number } | null>>;
  filePalFiles: string[];
  setFilePalFiles: Dispatch<SetStateAction<string[]>>;
  filePalActive: number;
  setFilePalActive: Dispatch<SetStateAction<number>>;
  loadWorkspaceFiles: () => Promise<string[]>;
  loadRefEntries: () => void;
  pillOpen: 'mode' | 'model' | 'plus' | null;
  setPillOpen: Dispatch<SetStateAction<'mode' | 'model' | 'plus' | null>>;
  pickRelRef: { current: Map<string, string> };
  slashPanelItems: CmdItem[] | null;
  /** / 面板点外收起(2026-12-26 用户裁定「/ 和 @ 一样,点外关闭」):true=面板隐藏,输入变更即解除 */
  cmdDismissed?: boolean;
  cmdActive: number;
  setCmdActive: Dispatch<SetStateAction<number>>;
  renderHighlightSpans: (text: string) => ReactNode;
  onInputClick: () => void;
  terminalDockEnabled: boolean;
  dockOpen: boolean;
  setDockOpen: Dispatch<SetStateAction<boolean>>;
  ctxInfo: { total: number; window: number; parts: Array<{ id: string; tokens: number; count: number }> } | null;
  refreshCtx: () => void;
  runCount: number;
  steps: number;
  tokens: number;
  cacheTokens: number;
  /** 会话累计输出 tokens(completion 水位;圆环弹层 token 速度分子) */
  completionTokens?: number;
  /** 会话模型请求时长累计 ms(解码窗=genMs−ttftMs) */
  genMs?: number;
  /** 会话首字延迟累计 ms 与计得轮数(圆环弹层平均 TTFT) */
  ttftMs?: number;
  ttftRounds?: number;
  modelInfo: Awaited<ReturnType<ChatProps['conn']['sessionModel']>> | null;
  setModelInfo: Dispatch<SetStateAction<Awaited<ReturnType<ChatProps['conn']['sessionModel']>> | null>>;
  send: () => void;
  interrupt: () => void | Promise<unknown>;
  awaitModelSince: number | null;
}): JSX.Element {
  const {
    conn, sessionId, root, sideChat, connState, queued, setQueued, queueFolded, setQueueFolded,
    queuePaused, onResumeQueue, refreshQueued, pauseAndSend, inflight, markInflight, editingQueuedSeq, onEditQueued, onCancelQueuedEdit, atBottom, chatScrollRef, askCards, approvalCards, planCards,
    askPicks, setAskPicks, sendAsk, sendApproval, sendPlanApproval, onOpenAgent, onOpenFile, sessMode, sunxName, emptyChat,
    setSessMode, sessEffort, setSessEffort, refContentsRef, pendingImages, setPendingImages, setLightboxSrc,
    addImageFiles, imgHint, modelSupportsImages, suggestion, input, setInput, inputRef, running, seeding, opening = false, composerKeys,
    setCompRange, refPal, setRefPal, refPanelItems, refEntries, refActive, setRefActive, filePal, setFilePal,
    filePalFiles, setFilePalFiles, filePalActive, setFilePalActive, loadWorkspaceFiles, loadRefEntries,
    pillOpen, setPillOpen, pickRelRef, slashPanelItems, cmdActive, setCmdActive, renderHighlightSpans, subagentRuns,
    onInputClick, terminalDockEnabled, dockOpen, setDockOpen, ctxInfo, refreshCtx, runCount, steps, tokens,
    cacheTokens, modelInfo, setModelInfo, send, interrupt, awaitModelSince, cmdDismissed,} = props;
  /** 输入卡占位(文案轮单点):按「运行中/辅助对话/Sunx/计划模式/只读/空会话 vs 接续」
   *  分档——占位=动作邀请而非说明书:运行中讲清可插话,辅助对话讲清不打断主任务,计划模式讲清
   *  先计划后执行,只读讲清不改文件 */
  const composerPlaceholder = running
    ? t('Add more whenever you like', '有补充可直接说明')
    : sideChat === true
      ? t('Questions here do not affect the main task', '提问不影响主任务')
      : sunxName !== undefined
        ? t(`Assign ${sunxName} a task`, `给 ${sunxName} 指派任务`)
        : sessMode === 'plan'
          ? t('Describe the goal to plan first', '描述目标以规划执行方案')
          : sessMode === 'read-only'
            ? t('Describe what needs read-only analysis', '描述需只读分析的目标')
            : emptyChat
              ? t('Describe the goal to begin', '描述目标即可开始')
              : t('Continue or ask for details', '继续交代或追问细节');
  // 队列清空但「立即」仍在途(ghost 转圈期):保持 SteerQueue 挂载，loading 不因卸载丢失
  const hasNowGhost = [...inflight.values()].some(
    (p) => p.kind === 'now' && !queued.some((q) => q.text === p.text),
  );
  return (
    <div className="chat-dock">
      {/* G14.88 审批挂起时队列条隐藏(dock 整体让位确认框),确认/拒绝后恢复 */}
      {(queued.length > 0 || hasNowGhost) && approvalCards.length === 0 && planCards.length === 0 && (
        <SteerQueue
          queued={queued}
          queueFolded={queueFolded}
          queuePaused={queuePaused}
          onResumeQueue={onResumeQueue}
          setQueueFolded={setQueueFolded}
          setQueued={setQueued}
          conn={conn}
          sessionId={sessionId}
          refreshQueued={refreshQueued}
          pauseAndSend={pauseAndSend}
          editingSeq={editingQueuedSeq}
          onEditQueued={onEditQueued}
          onCancelEdit={onCancelQueuedEdit}
          inflight={inflight}
          markInflight={markInflight}
        />
      )}
      {!atBottom && (
        <button
          type="button"
          className="jump-down"
          aria-label="scroll to bottom"
          data-tip={t('Scroll to bottom', '回到底部')}
          onClick={() => {
            const el = chatScrollRef.current;
            // G14.74 跳底 + 迭代校正:CV 估算高一次 scrollTo 落点偏短要连点多次,追平收口
            if (el !== null) chaseScrollBottom(el);
          }}
        >
          <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      )}
      {planCards.length > 0 ? (
        /* 阶段三 plan-arm(spec §5.2):计划确认卡 dock(与 approval/ask 同容器形态)——批准/
          反馈回执后移卡恢复输入框;裁决期间 composer 由 dock 顶替(同 G14.88 审批挂起口径) */
        <div className="ask-dock">
          {planCards.map((c) => (
            <PlanCard key={c.pid} doc={c.req.doc} items={c.req.items} name={c.req.name} path={c.req.path} mode={sessMode} onOpenFile={onOpenFile} onDecide={(d) => sendPlanApproval(c.pid, d)} />
          ))}
        </div>
      ) : approvalCards.length > 0 ? (
        /* G14.88:审批挂起时输入框变为确认框(与 ask 同形)——Allow/Deny/Always 回执后恢复输入框 */
        <div className="ask-dock">
          {approvalCards.map((c) => (
            <ApprovalCard key={c.pid} req={c.req} onDecision={(d) => sendApproval(c.pid, d)} />
          ))}
        </div>
      ) : askCards.length > 0 ? (
        <AskDock askCards={askCards} askPicks={askPicks} setAskPicks={setAskPicks} sendAsk={sendAsk} onOpenAgent={onOpenAgent} />
      ) : (
        <ComposerCard
          className="chat-composer"
          label="message input"
          refLedger={refContentsRef}
          images={pendingImages}
          conn={conn}
          root={root}
          suggestion={suggestion}
          onRemoveImage={(i) => setPendingImages((cur) => cur.filter((_, idx) => idx !== i))}
          onImageOpen={setLightboxSrc}
          onPasteFiles={addImageFiles}
          belowInput={
            imgHint !== undefined ? (
              <div className="sx-img-hint" role="status">{imgHint}</div>
            ) : pendingImages.length > 0 && !modelSupportsImages ? (
              <div className="sx-img-hint warn" role="status">{t('Current model does not support image input', '当前模型不支持图片输入')}</div>
            ) : undefined
          }
          value={input}
          rows={Math.min(6, Math.max(1, (input.match(/\n/g) ?? []).length + 1))}
          placeholder={composerPlaceholder}
          disabled={connState !== 'open' || seeding || opening}
          onChange={(v) => {
            setInput(v);
            // G14.124 面板跟随输入(光标前 @token 即开,裸 @ 也开);无匹配=渲染面自然关闭
            const caret = inputRef.current?.selectionStart ?? v.length;
            const m = /@([\w./:\\-]*)$/.exec(v.slice(0, caret));
            // agents-teams P1 §3.2 $/# 引用面板同款跟随(与 @ 互斥:同一 caret 前缀不可能同时
            // 以 @词与 $/#词 收尾;@ 命中即收引用面板,反之亦然)
            const rt = refTokenAt(v, caret);
            if (slashTokenAt(v, caret) !== null) setCmdActive(0); // 「/」查询变更重置游标(残留位防错选)
            if (m !== null) {
              setFilePal({ query: m[1] ?? '', from: caret - (m[1]?.length ?? 0) - 1 });
              // G14.2xx 查询变更即重置 active:残留箭头位在新命中集上会指向邻项(回车选中非目标)
              setFilePalActive(0);
              void loadWorkspaceFiles().then((files) => setFilePalFiles(files));
              loadRefEntries(); // @ 面板子智能体定义组数据源(懒加载缓存,首次触发一次)
              setRefPal(null);
            } else if (rt !== null) {
              setRefPal(rt);
              setRefActive(0);
              loadRefEntries();
            } else {
              if (filePal !== null) setFilePal(null);
              if (refPal !== null) setRefPal(null);
            }
          }}
          onKeyDown={composerKeys.onKeyDown}
          onBeforeInput={composerKeys.onBeforeInput}
          onPasteGuard={composerKeys.onPasteGuard}
          onCompositionGuard={composerKeys.onCompositionGuard}
          onCompositionRange={setCompRange}
          onCompositionEndGuard={composerKeys.onCompositionEndGuard}
          onSelectGuard={composerKeys.onSelectGuard}
          overlays={
            // agents-teams P1 §3.2 $/# 引用面板(链首=与 @/+/命令面板互斥;R4 插入 `$id `/`#id `
            // 尾随空格即终态,无记账;光标钉插入 token 后沿——G14.211 同款)
            refPal !== null && refPanelItems !== null ? (
              <RefPalette
                items={refPanelItems}
                emptyHint={
                  refEntries.agents.length === 0 && refEntries.teams.length === 0
                    ? t(
                        'No registered sub-agents or teams yet — create them in Settings → Agents / Agent Teams, then reference here with $ or #',
                        '尚无在册子智能体/团队 — 在 设置 → 智能体 / 智能体团队 创建后，即可在此 $ 引用 / # 拉队',
                      )
                    : t('No matching entry', '无匹配条目')
                }
                active={Math.max(0, Math.min(refActive, refPanelItems.length - 1))}
                onHover={setRefActive}
                onPick={(item) => {
                  //  协议统一：插入 ⟦  名称⟧ 实体 chip（与气泡/正文同一 mdlink 协议、
                  // 14px 图标位内建在原文里=光标零漂移）；不再插 `$名称`/`#名称` 文本
                  insertEntityPick(entityRefOfRefItem(item), {
                    atFrom: refPal.from,
                    queryLen: refPal.query.length,
                    get: () => inputRef.current?.value ?? input,
                    setText: setInput,
                    ledger: props.entityRefsRef.current,
                    close: () => setRefPal(null),
                    pinTo: () => inputRef.current,
                  });
                }}
              />
            ) : // G14.121 @ 文件面板(此前数据链在而渲染面缺失——@ 弹窗从未出现的根因):命中才渲染;
              // G14.211 锚点校验:@ 已被整删/程序化改写后 filePal 残留,锚位不再是 '@' 即不渲染;
              //  实体组扩展:实体命中即渲染(文件零命中也开——会话/命令/任务在列)
              filePal !== null && input[filePal.from] === '@' && ((props.atEntityRows?.length ?? 0) > 0 || filePalFiles.some((f) => fileHit(f, filePal.query))) ? (
              <FilePalette
                items={rankFileHits(filePalFiles, filePal.query)}
                active={Math.min(filePalActive, (props.atEntityRows?.length ?? 0) + 11)}
                onHover={setFilePalActive}
                entityRows={props.atEntityRows}
                onPickEntity={(row) => props.onPickAtEntityRow?.(row, { atFrom: filePal.from, queryLen: filePal.query.length })}
                onPick={(p) => {
                  // G14.126 短写显形+记账;G14.211 焦点回框+光标钉 token 右沿——applyFilePick 单点(D86)
                  applyFilePick(pickRelRef, setInput, { rel: p, atFrom: filePal.from, queryLen: filePal.query.length, close: () => setFilePal(null), pinTo: () => inputRef.current });
                }}
              />
            ) : pillOpen === 'plus' ? (
              <ComposerPlusPanel
                conn={conn}
                sessionId={sessionId}
                root={root}
                currentJournalId={props.journalId}
                bgCommands={props.bgCommands}
                runtimeSubagents={subagentRuns}
                onAttachImages={addImageFiles}
                onInsertEntity={(ref) => {
                  insertEntityChip(ref, { get: () => input, set: setInput, ta: () => inputRef.current, ledger: props.entityRefsRef.current });
                  setPillOpen(null);
                }}
                onInsert={(text) => {
                  //  +面板智能体/团队区插整 token(`$id `/`#id `)——与命令/技能
                  // 行同款落文本即收,不再有裸符号触发行(引用面板交给输入触发)
                  setInput((v) => (v.trim() === '' ? text : `${v.replace(/\s+$/, '')} ${text}`));
                  setPillOpen(null);
                  inputRef.current?.focus();
                }}
              />
            ) : slashPanelItems !== null && cmdDismissed !== true ? (
              (() => {
                const items = slashPanelItems;
                const active = Math.min(cmdActive, Math.max(0, items.length - 1));
                const pick = (item: CmdItem): void => {
                  if (!item.ok) return;
                  const tok = slashTokenAt(input, input.length);
                  const from = tok !== null ? tok.from : input.length;
                  const caret = inputRef.current?.selectionStart ?? input.length;
                  //  协议统一：命令/技能插实体 chip（命令发送后由 daemon 锚定拦截执行；
                  // 技能走 skill 协议）；替换已敲 /query，光标钉 chip 右沿
                  insertEntityPick({ kind: item.kind === 'skill' ? 'skill' : 'cmd', id: item.name, label: item.name }, {
                    atFrom: from,
                    queryLen: Math.max(0, caret - from - 1),
                    get: () => inputRef.current?.value ?? input,
                    setText: setInput,
                    ledger: props.entityRefsRef.current,
                    close: () => {},
                    pinTo: () => inputRef.current,
                  });
                };
                return <CommandPalette items={items} active={active} onHover={setCmdActive} onPick={pick} />;
              })()
            ) : null
          }
          inputRef={inputRef}
          entityLedger={props.entityRefsRef}
          highlight={renderHighlightSpans(input)}
          onInputClick={onInputClick}
          onDropEntity={(ref) => {
            insertEntityChip(ref, { get: () => input, set: setInput, ta: () => inputRef.current, ledger: props.entityRefsRef.current });
          }}
          onDropFile={(rel) => {
            // G14.144 拖入文件 → caret 处插 @短写(insertRefToken 单点;G14.211 光标钉位随单点)
            insertRefToken(rel, { get: () => input, set: setInput, ta: () => inputRef.current, ledger: pickRelRef.current });
          }}
          onDropPaths={(paths) => {
            // 外部拖拽(资源管理器拖文件/文件夹进输入框):绝对路径归一 @短写(根下相对化),
            // 与内部树拖入同语言(高亮可点,发送期 @ 展开解析)
            for (const { base, ledger } of dropRefsOf(paths, root)) {
              insertRefBase(base, ledger, { get: () => input, set: setInput, ta: () => inputRef.current, ledger: pickRelRef.current });
            }
          }}
          footLeft={
            <ComposerPillsLeft
              pillOpen={pillOpen}
              setPillOpen={setPillOpen}
              sessMode={sessMode}
              setSessMode={setSessMode}
              conn={conn}
              sessionId={sessionId}
              allowPlan={props.allowPlan}
              /* 远程工作区根(Task 14):full-access pill 提示与权限菜单注「将在远程机器执行」 */
              remoteRoot={root !== undefined && root !== '' && isRemoteRoot(root)}
              terminalDockEnabled={terminalDockEnabled}
              dockOpen={dockOpen}
              onToggleDock={() => setDockOpen((v) => !v)}
            />
          }
          footRight={
            <ComposerPillsRight
              pillOpen={pillOpen}
              setPillOpen={setPillOpen}
              conn={conn}
              sessionId={sessionId}
              ctxInfo={ctxInfo}
              refreshCtx={refreshCtx}
              runCount={runCount}
              steps={steps}
              tokens={tokens}
              cacheTokens={cacheTokens}
              completionTokens={props.completionTokens}
              genMs={props.genMs}
              ttftMs={props.ttftMs}
              ttftRounds={props.ttftRounds}
              modelInfo={modelInfo}
              setModelInfo={setModelInfo}
              sessEffort={sessEffort}
              setSessEffort={setSessEffort}
              running={running}
              input={input}
              hasImages={pendingImages.length > 0}
              send={send}
              interrupt={interrupt}
              connState={connState}
              seeding={seeding}
              opening={opening}
              sendLoading={awaitModelSince !== null}
              terminalDockEnabled={terminalDockEnabled}
              setInput={setInput}
              inputRef={inputRef}
            />
          }
        />
      )}
    </div>
  );
});
