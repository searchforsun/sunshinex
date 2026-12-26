import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, KeyboardEvent, SetStateAction } from 'react';
import { t } from '../i18n';
import { useConfigChanged } from '../use-config-changed';
import type { Connection } from '../connection';
import type { BgTaskRow, TaskBoardState } from '../projection';
import { ComposerCard } from '../composer/ComposerCard';
import { ComposerPillsLeft, ComposerPillsRight } from '../pages/chat/ComposerPills';
import { expandFileRefs, expandRefContents, fileHit, FilePalette, filterAtEntities, hasMentionTokens, rankFileHits, RefPalette, refContentConsume, renderMentionSpans, slashTokenAt, type AtEntityRow } from '../pages/chat/mention';
import { entityRefOfRefItem, expandEntityRefs, insertEntityChip, insertEntityPick, type EntityRef } from '../components/entity-ref';
import { atEntitiesOf, catalogAgentRowsOf, subagentRunsOf, useSessionPicks } from '../components/use-session-picks';
import { CommandPalette, type CmdItem } from '../CommandPalette';
import { slashItemsFor, useCommandPalette, skillEntityRef } from '../pages/chat/use-command-palette';
import { useComposerKeys } from '../pages/chat/use-composer-keys';
import { useChatComposerSide } from '../pages/chat/use-chat-composer-side';
import { expandRefNames, refPanelItems as buildRefPanelItems, refTokenAt, type RefItem, type RefPal } from '../ref-palette';
import { useRefCatalog } from '../components/use-chat-ref-entries';
import { applyFilePick, pathBasename } from '../ui-util';
import { useWorkspaceFiles } from '../pages/chat/use-workspace-files';
import { ComposerPlusPanel } from '../composer/ComposerPlusPanel';

/**
 * 辅助会话草稿 composer(「完全复制主对话输入框的能力」):fork 前的草稿态
 * 也要芯片高亮/五面守卫/@ / 命令、$# 三面板/insert-ref 片段通道——交互面与主对话同构,差异仅在
 * 提交(文本经 expandFileRefs/expandRefContents 展开后交 upgrade fork)与无 pills(权限/模型 pill
 * 需会话绑定,草稿未 fork 无会话;升级后真 Chat 自带全量 pills)。
 */
export function SideChatComposer(props: {
  readonly conn: Connection;
  /** 主会话 id：草稿复用主对话模型清单/当前模型与思考强度（fork 后才换到 side 会话） */
  readonly sessionId?: string;
  readonly root?: string;
  readonly insert?: string;
  /** 首问直发标记(2026-12-26 用户裁定「/btw /side 直接自动打开辅助会话,发送到辅助会话中」):
   *  nonce 在场=挂载首拍把 insert(并入既有草稿)直接 send;nonce 变更=同签重发窗 */
  readonly autoSend?: string;
  readonly busy: boolean;
  readonly onSend: (text: string, selection?: { model?: string; effort?: string; mode?: 'read-only' | 'acceptEdits' | 'full-access' | 'plan' }) => void;
  /** 「辅助对话的 @ 只有文件,应该对标主对话」：后台命令/团队任务实体组
   *  数据源(registry 自 services 透传;缺省=仅会话+文件组,旧桩面零变化) */
  readonly bgTasks?: readonly BgTaskRow[];
  readonly board?: TaskBoardState;
  /** 草稿文本回档初值(gui/sessions 盘档 params.draftText,重启恢复输入框内容) */
  readonly initialText?: string;
  /** insert token 的选取全文(串扰根修:与 insert 同路入私有账本,hover/展开不落全局兜底) */
  readonly insertContent?: string;
  /** 账本快照回档初值(JSON [token,content][]; 落地即清配套——账本内存态重启即空,
   *  恢复的草稿芯片无内容=空壳紊乱;随页签档持久化,挂载回灌) */
  readonly draftRefContents?: string;
  /** 账本快照变更上报(与 onTextChange 同走 gui-state 落盘) */
  readonly onRefContentsChange?: (json: string) => void;
  /** 草稿文本变更上报(组件内 400ms 防抖→App patchTabMeta params.draftText→gui-state 写透) */
  readonly onTextChange?: (text: string) => void;
}): JSX.Element {
  const { conn, sessionId, root, insert, insertContent, autoSend, busy, onSend, bgTasks, board, initialText, draftRefContents, onTextChange, onRefContentsChange } = props;
  const [text, setText] = useState(() => {
    // 首问直发初值合并：既有草稿在前,首问随行(autoSend 缺席保持原序——insert 仅初值兜底)
    if (autoSend !== undefined && autoSend !== '' && insert !== undefined && insert !== '') {
      const base = initialText !== undefined && initialText.trim() !== '' ? `${initialText.replace(/\s+$/, '')} ` : '';
      return `${base}${insert}`;
    }
    return initialText !== undefined && initialText !== '' ? initialText : (insert ?? '');
  });
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const pickRelRef = useRef(new Map<string, string>());
  const refContentsRef = useRef(new Map<string, string>());
  /** 实体引用账本（会话/子智能体/后台命令 chip）：随草稿 gui-state 落盘回灌 */
  const entityRefsRef = useRef(new Map<string, EntityRef>());
  const [filePal, setFilePal] = useState<{ query: string; from: number } | null>(null);
  const [filePalFiles, setFilePalFiles] = useState<string[]>([]);
  const [filePalActive, setFilePalActive] = useState(0);
  const [refPal, setRefPal] = useState<RefPal | null>(null);
  const [refActive, setRefActive] = useState(0);
  /** 目录装载=useRefCatalog 单点（D85;catalog-only 装配——草稿未 fork 无本会话实时段,
   *  注册表/跳转接线全局单主归 Chat） */
  const { refEntries, loadRefEntries } = useRefCatalog({ conn, root });
  const { cmdData, setCmdData, cmdActive, setCmdActive, skills, reloadSkills } = useCommandPalette(conn, root);
  //  「+ 能实时加出来,/ 不实时」:/ 面板在场即现拉技能清单(主对话同款)
  useEffect(() => {
    if (slashTokenAt(text, inputRef.current?.selectionStart ?? text.length) !== null) reloadSkills();
  }, [text, reloadSkills]);
  /** 工作区文件索引(@ 面板数据部;草稿无会话,缓存键传空串=独立缓存,装载口径同主对话) */
  const { resolveFileRef, loadWorkspaceFiles } = useWorkspaceFiles(conn, '', root, pickRelRef);
  /** 辅助对话 @ 面板实体候选：会话域(use-session-picks 共享聚合,草稿未 fork 不排除自身)+
   *  后台命令+板任务——桶排单点 atEntitiesOf（与主对话同源） */
  const sessionPicks = useSessionPicks(conn, undefined);
  const subagentRuns = useMemo(() => subagentRunsOf(bgTasks), [bgTasks]);
  const atEntities = useMemo<AtEntityRow[]>(
    () => atEntitiesOf(sessionPicks, bgTasks, board, subagentRuns, catalogAgentRowsOf(refEntries.agents)),
    [sessionPicks, bgTasks, board, subagentRuns, refEntries.agents],
  );
  /** insert-ref 片段通道(主对话圈选「添加到辅助会话」):token 落框+账本,芯片态恢复 */
  const { onInputClick } = useChatComposerSide({
    pickRelRef,
    refContents: refContentsRef,
    inputRef,
    setInput: setText as Dispatch<SetStateAction<string>>,
    input: text,
    resolveFileRef,
    target: 'side',
  });
  // pills=真组件复用(「和会话中的输入框一样,只去掉上下文圈;不要手搓」):
  // ComposerPillsLeft/Right 原件,本地态+空会话 ID(持久化调用静默失败=纯样式复用零逻辑改动);
  // ctxInfo 恒 null=无上下文圆环(未 fork 无共享 ctx);modelInfo/强度复用主会话 sessionModel 数据面
  const [pillOpen, setPillOpen] = useState<'mode' | 'model' | 'plus' | null>(null);
  const [sessMode, setSessMode] = useState<'read-only' | 'acceptEdits' | 'full-access' | 'plan'>('full-access');
  const [modelInfo, setModelInfo] = useState<Awaited<ReturnType<Connection['sessionModel']>> | null>(null);
  const [sessEffort, setSelEffort] = useState<string | undefined>(undefined);
  // 模型清单/当前模型/强度(「复用主对话模型选择」):主会话 sessionModel 同源(displayName/supportsImages/effort 齐全);
  // 无会话 id/旧桩面回退 settings.providers.choices 同字段映射;settings/providers 帧重拉同主对话
  const cfgTicks = useConfigChanged(conn);
  useEffect(() => {
    let alive = true;
    const fromSettings = (): Promise<Awaited<ReturnType<Connection['sessionModel']>> | null> => {
      if (typeof conn.settings !== 'function') return Promise.resolve(null);
      return conn.settings().then(
        (view) => ({
          current: view.providers.choices[0]?.id,
          choices: view.providers.choices.map((c) => ({
            id: c.id,
            model: c.model,
            ...(c.displayName !== undefined ? { displayName: c.displayName } : {}),
            baseUrl: c.baseUrl,
            ...(c.reasoningEffort !== undefined ? { effort: c.reasoningEffort } : {}),
            ...(c.contextWindow !== undefined ? { contextWindow: c.contextWindow } : {}),
            ...(c.supportsImages !== undefined ? { supportsImages: c.supportsImages } : {}),
          })),
        }),
        () => null,
      );
    };
    const load: Promise<Awaited<ReturnType<Connection['sessionModel']>> | null> =
      sessionId !== undefined && sessionId !== '' && typeof conn.sessionModel === 'function'
        ? conn.sessionModel(sessionId).catch(() => null).then((info) => info ?? fromSettings())
        : fromSettings();
    load.then(
      (info) => {
        if (!alive || info === null) return;
        setModelInfo(info);
        setSelEffort(info.effort);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [conn, sessionId, cfgTicks.settings, cfgTicks.providers]);
  // pills/+ 面板外点收(Chat.tsx 495 同款:面板内点与 + 钮自持,弹层内点不收——模型连选+强度不闪收)
  useEffect(() => {
    if (pillOpen === null) return;
    const onDown = (e: MouseEvent): void => {
      if (e.target instanceof Element) {
        if (e.target.closest('.sx-plus-panel') !== null || e.target.closest('.composer-plus-btn') !== null) return;
        if (pillOpen !== 'plus' && e.target.closest('.composer-pills') !== null) return;
        setPillOpen(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pillOpen]);
  //  辅助会话圈选=追加(此前整替是误改,第二个片段加不进去),改回追加:insert 变更回流=追加接续(去尾空白
  // +单空格);防重入保留——挂载首拍跳过(初值已含 insert,不防则 append 致双份)
  // insertContent 渲染期入账(「草稿第 1 枚内容是主会话的」根修):子组件
  // ComposerCard 的规范化 effect 先于本组件 effect 执行——种子若在 effect 里写,改名已带空账本
  // 跑完,种子键对不上=hover/展开回落全局注册表取到别会话同键内容。渲染期直写幂等
  // 挂载回灌账本快照(一次性; 落地即清配套)
  const restoredRef = useRef(false);
  if (restoredRef.current === false) {
    restoredRef.current = true;
    if (draftRefContents !== undefined && draftRefContents !== '') {
      try {
        for (const [tk, c] of JSON.parse(draftRefContents) as Array<[string, string]>) refContentsRef.current.set(tk, c);
      } catch { /* 档损坏即弃 */ }
    }
  }
  if (insert !== undefined && insert !== '' && insertContent !== undefined && insertContent !== '') {
    refContentsRef.current.set(insert, insertContent);
    refContentConsume(insert); // 落地即清共享层
  }
  const lastInsertRef = useRef(insert);
  useEffect(() => {
    if (insert === undefined || insert === '') return;
    if (insert === lastInsertRef.current) return;
    lastInsertRef.current = insert;
    setText((prev) => (prev.trim() === '' ? `${insert} ` : `${prev.replace(/\s+$/, '')} ${insert} `));
  }, [insert]);
  // 草稿文本落盘上报(400ms 防抖→App 落 params.draftText→gui-state 500ms 写透;重启回档回填。
  // 窗口关闭前最后 <400ms 的击键不落盘,可接受——落盘语义为「输完即存」,非逐键同步)
  const textSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTextChangeRef = useRef(onTextChange);
  onTextChangeRef.current = onTextChange;
  const onRefContentsChangeRef = useRef(onRefContentsChange);
  onRefContentsChangeRef.current = onRefContentsChange;
  useEffect(() => {
    if (onTextChangeRef.current === undefined) return;
    if (textSaveRef.current !== null) clearTimeout(textSaveRef.current);
    textSaveRef.current = setTimeout(() => {
      onTextChangeRef.current?.(text);
      // 账本快照随文本落盘节奏同步上抛(芯片增删都伴随文本变更;JSON 序列化 Map 插入序)
      onRefContentsChangeRef.current?.(JSON.stringify([...refContentsRef.current]));
    }, 400);
    return () => {
      if (textSaveRef.current !== null) {
        clearTimeout(textSaveRef.current);
        textSaveRef.current = null;
      }
    };
  }, [text]);
  const send = (): void => {
    if (busy) return;
    // 名称→id 发送期还原（D85 与主对话 submitText 同序:名称展开 → @ 展开 → 片段展开——
    // 键面/点击面插的是名称,不还原则模型收到裸名称,主链契约破坏）
    const trimmed = expandEntityRefs(expandRefContents(expandFileRefs(expandRefNames(text, refEntries), root, resolveFileRef), refContentsRef.current), entityRefsRef.current).trim();
    if (trimmed === '') return;
    const selection = {
      ...(modelInfo?.current !== undefined ? { model: modelInfo.current } : {}),
      ...(sessEffort !== undefined ? { effort: sessEffort } : {}),
      ...(sessMode !== 'full-access' ? { mode: sessMode } : {}),
    };
    onSend(trimmed, Object.keys(selection).length > 0 ? selection : undefined);
  };
  /** 首问直发（2026-12-26 用户裁定「/btw /side 直接自动打开辅助会话,发送到辅助会话中」）：
   *  nonce 判的一次性直发（挂载首拍 text 初值已并入首问;同 nonce 幂等防双发） */
  const lastAutoSendRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (autoSend === undefined || autoSend === '') return;
    if (autoSend === lastAutoSendRef.current) return;
    lastAutoSendRef.current = autoSend;
    send();
    // 首问直发仅随 nonce 走一次（send 取首帧 text 合并态,依赖面刻意为零）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSend]);
  /** $/# 行选中：统一实体 chip 插入（协议统一；与主对话/编辑卡同单点） */
  const onPickRefEntity = useCallback((item: RefItem, anchor: { atFrom: number; queryLen: number }): void => {
    insertEntityPick(entityRefOfRefItem(item), {
      ...anchor,
      get: () => inputRef.current?.value ?? text,
      setText,
      ledger: entityRefsRef.current,
      close: () => setRefPal(null),
      pinTo: () => inputRef.current,
    });
  }, [setText, text]);
  /** / 面板行选中：命令/技能实体 chip（协议统一） */
  const onPickSlashItem = useCallback((item: CmdItem, range: { from: number; caret: number }): void => {
    insertEntityPick(skillEntityRef(item), {
      atFrom: range.from,
      queryLen: Math.max(0, range.caret - range.from - 1),
      get: () => inputRef.current?.value ?? text,
      setText,
      ledger: entityRefsRef.current,
      close: () => {},
      pinTo: () => inputRef.current,
    });
  }, [setText, text]);
  /** @ 实体行选中（辅助对话对标主对话）：替换 @query 区间为实体短芯片 */
  const onPickAtEntity = useCallback((row: AtEntityRow, anchor: { atFrom: number; queryLen: number }): void => {
    insertEntityPick(row.ref, {
      ...anchor,
      get: () => inputRef.current?.value ?? text,
      setText,
      ledger: entityRefsRef.current,
      close: () => setFilePal(null),
      pinTo: () => inputRef.current,
    });
  }, [setText, text]);
  const composerKeys = useComposerKeys({
    input: text,
    setInput: setText,
    inputRef,
    composingRef,
    filePal,
    setFilePal,
    filePalFiles,
    setFilePalFiles,
    filePalActive,
    setFilePalActive,
    loadWorkspaceFiles,
    atEntities,
    onPickAtEntity,
    pickRelRef,
    refPal,
    setRefPal,
    refEntries,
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
    sessionId: '',
    send,
  });
  // 面板跟随输入(WelcomeComposer 同款轻量版:@ 命中开文件面板,$/# 命中开引用面板,互斥)
  const onChange = (v: string): void => {
    setText(v);
    const caret = inputRef.current?.selectionStart ?? v.length;
    const m = /@([\w./:\\-]*)$/.exec(v.slice(0, caret));
    const rt = refTokenAt(v, caret);
    if (slashTokenAt(v, caret) !== null) setCmdActive(0);
    if (m !== null) {
      setFilePal({ query: m[1] ?? '', from: caret - (m[1]?.length ?? 0) - 1 });
      setFilePalActive(0);
      setRefPal(null);
      loadRefEntries(); // @ 面板子智能体定义组数据源(懒加载缓存)
      void loadWorkspaceFiles().then(
        (files) => setFilePalFiles(files),
        () => setFilePalFiles([]),
      );
    } else if (rt !== null) {
      setRefPal(rt);
      setRefActive(0);
      loadRefEntries();
    } else {
      if (filePal !== null) setFilePal(null);
      if (refPal !== null) setRefPal(null);
    }
  };
  // 面板点外即收(Chat.tsx G14.211 同款)
  useEffect(() => {
    const onDocPointerDown = (e: PointerEvent): void => {
      if (e.target instanceof Element && !e.target.closest('.sx-composer')) {
        setFilePal(null);
        setRefPal(null);
      }
    };
    document.addEventListener('pointerdown', onDocPointerDown);
    return () => document.removeEventListener('pointerdown', onDocPointerDown);
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Escape') e.currentTarget.blur();
    composerKeys.onKeyDown(e);
    if (e.defaultPrevented) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };
  // 面板渲染面数据(Chat.tsx 同款:filePal 锚校验/命令清单=supported 过滤+技能行);ref 面板
  // G14.211 锚校验随 refPanelItems 统一对齐(D85:原面缺锚守卫,程序化删 token 后残锚面板照渲)
  const caret = inputRef.current?.selectionStart ?? text.length;
  const slashToken = slashTokenAt(text, caret);
  const slashPanelItems: CmdItem[] | null = slashToken !== null ? slashItemsFor(cmdData, slashToken, skills) : null;
  const refItems = refPal !== null && (text[refPal.from] === '$' || text[refPal.from] === '#')
    ? buildRefPanelItems(refEntries, refPal.query, refPal.sym)
    : null;
  /** @ 面板渲染行（按当前 @query 过滤——与键盘链 filterAtEntities 同口径） */
  const atEntityRows = filterAtEntities(atEntities, filePal?.query ?? '');
  const bgCommands = useMemo<EntityRef[]>(
    () => (bgTasks ?? []).filter((r) => r.kind !== 'subagent').map((r) => ({ kind: 'bg' as const, id: r.id, label: r.title ?? r.label })),
    [bgTasks],
  );
  const overlays = (
    <>
      {refPal !== null && refItems !== null ? (
        <RefPalette
          items={refItems}
          emptyHint={t('No matching entry', '无匹配条目')}
          active={Math.max(0, Math.min(refActive, refItems.length - 1))}
          onHover={setRefActive}
          onPick={(item) => {
            //  协议统一：插入 ⟦  名称⟧ 实体 chip（发送期展开 mdlink；同单点）
            onPickRefEntity(item, { atFrom: refPal.from, queryLen: refPal.query.length });
          }}
        />
      ) : filePal !== null && text[filePal.from] === '@' && (atEntityRows.length > 0 || filePalFiles.some((f) => fileHit(f, filePal.query))) ? (
        <FilePalette
          items={rankFileHits(filePalFiles, filePal.query)}
          active={Math.min(filePalActive, atEntityRows.length + 11)}
          onHover={setFilePalActive}
          entityRows={atEntityRows}
          onPickEntity={(row) => onPickAtEntity(row, { atFrom: filePal.from, queryLen: filePal.query.length })}
          onPick={(p) => {
            // applyFilePick 单点(D86:短写显形+记账+焦点回框+G14.211 光标钉)
            applyFilePick(pickRelRef, setText, { rel: p, atFrom: filePal.from, queryLen: filePal.query.length, close: () => setFilePal(null), pinTo: () => inputRef.current });
          }}
        />
      ) : slashPanelItems !== null ? (
        (() => {
          const items = slashPanelItems;
          const active = Math.min(cmdActive, Math.max(0, items.length - 1));
          const pick = (item: CmdItem): void => {
            if (!item.ok) return;
            const tok = slashTokenAt(text, text.length);
            const from = tok !== null ? tok.from : text.length;
            const cur = inputRef.current?.selectionStart ?? text.length;
            //  协议统一：命令/技能插实体 chip（不再落 /cmd 文本）
            onPickSlashItem(item, { from, caret: cur });
          };
          return <CommandPalette items={items} active={active} onHover={setCmdActive} onPick={pick} />;
        })()
      ) : pillOpen === 'plus' ? (
        /* + 附加面板(会话内同款:命令/技能插入;文件区需会话——草稿未 fork 不渲染) */
        <ComposerPlusPanel
          conn={conn}
          root={root}
          bgCommands={bgCommands}
          runtimeSubagents={subagentRuns}
          onInsertEntity={(ref) => {
            insertEntityChip(ref, { get: () => text, set: setText, ta: () => inputRef.current, ledger: entityRefsRef.current });
            setPillOpen(null);
          }}
          onInsert={(t2) => {
            setText((v) => (v.trim() === '' ? t2 : `${v.replace(/\s+$/, '')} ${t2}`));
            setPillOpen(null);
          }}
        />
      ) : null}
    </>
  );
  return (
    <ComposerCard
      label="side chat draft"
      inputRef={inputRef}
      refLedger={refContentsRef}
      entityLedger={entityRefsRef}
      onDropEntity={(ref) => {
        insertEntityChip(ref, { get: () => text, set: setText, ta: () => inputRef.current, ledger: entityRefsRef.current });
      }}
      value={text}
      rows={Math.min(6, Math.max(1, (text.match(/\n/g) ?? []).length + 1))}
      placeholder={t('Questions here do not affect the main task', '提问不影响主任务')}
      disabled={busy}
      onChange={onChange}
      onKeyDown={onKeyDown}
      onBeforeInput={composerKeys.onBeforeInput}
      onPasteGuard={composerKeys.onPasteGuard}
      onCompositionGuard={composerKeys.onCompositionGuard}
      onCompositionEndGuard={composerKeys.onCompositionEndGuard}
      onSelectGuard={composerKeys.onSelectGuard}
      onInputClick={onInputClick}
      overlays={overlays}
      highlight={
        /* refContents=会话私有账本优先(串扰根修):全局注册表键跨会话共享,同键异内容
           时 hover 取到别的会话的片段——私有账本命中即不落全局。纯文本不挂叠层 */
        hasMentionTokens(text) ? renderMentionSpans(text, (n) => pickRelRef.current.get(n) ?? filePalFiles.find((f) => pathBasename(f) === n), refContentsRef.current, undefined, true, null, entityRefsRef.current) : undefined
      }
      footLeft={
        <ComposerPillsLeft
          pillOpen={pillOpen}
          setPillOpen={setPillOpen}
          sessMode={sessMode}
          setSessMode={setSessMode}
          conn={conn}
          sessionId=""
        />
      }
      footRight={
        <ComposerPillsRight
          pillOpen={pillOpen}
          setPillOpen={setPillOpen}
          conn={conn}
          sessionId=""
          ctxInfo={null}
          refreshCtx={() => undefined}
          runCount={0}
          steps={0}
          tokens={0}
          cacheTokens={0}
          modelInfo={modelInfo}
          setModelInfo={setModelInfo}
          sessEffort={sessEffort}
          setSessEffort={setSelEffort}
          running={false}
          sendLoading={busy}
          input={text}
          send={send}
          interrupt={() => undefined}
          connState="open"
          seeding={false}
          setInput={setText}
          inputRef={inputRef}
        />
      }
      belowInput={undefined}
    />
  );
}
