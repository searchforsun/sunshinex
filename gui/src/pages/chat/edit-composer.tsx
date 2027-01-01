import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, KeyboardEvent, MutableRefObject, SetStateAction } from 'react';
import { ArrowUp, X } from 'lucide-react';
import { ComposerCard } from '../../composer/ComposerCard';
import { BusyContent } from '../../components/busy';
import { ComposerPlusPanel } from '../../composer/ComposerPlusPanel';
import { CommandPalette } from '../../CommandPalette';
import type { CmdItem } from '../../CommandPalette';
import { applyFilePick, dropRefsOf } from '../../ui-util';
import { zoomScale } from '../../ui-zoom';
import { msg } from '../../i18n';
import { PlusAddIcon } from '../../components/project-row-ui';
import { AtEntityRow, FilePalette, RefPalette, fileHit, filterAtEntities, hasMentionTokens, rankFileHits, refContentRegistry, renderMentionSpans, resetSlashActive, slashTokenAt, splitMentionTokens } from './mention';
import { entityRefOfRefItem, insertEntityChip, insertEntityPick, lookupEntityRef, type EntityRef } from '../../components/entity-ref';
import { refPanelItems as buildRefPanelItems, refTokenAt } from '../../ref-palette';
import type { RefItem, RefPal } from '../../ref-palette';
import { slashItemsFor, useCommandPalette, skillEntityRef } from './use-command-palette';
import { useComposerKeys } from './use-composer-keys';
import { useRefCatalog } from '../../components/use-chat-ref-entries';
import { atEntitiesOf, catalogAgentRowsOf } from '../../components/use-session-picks';
import { useWorkspaceFiles } from './use-workspace-files';
import type { Connection } from '../../connection';

/**
 * 编辑卡输入面(「编辑页直接替换成底部输入框的样式大小」):ComposerCard 同款壳
 * + 同款触发面——/ 命令面板、@ 文件面板、$/# 引用面板、+ 附加面板、token 原子性守卫全量
 * (useComposerKeys 参数化注入,面板态归本组件私有);差异只有三件:无权限档/上下文圆环/模型
 * pills,footer 左侧只留「+」,右侧=取消 X(32px 与发送钮同规格)+发送。@短写记账(pickRelRef)
 * 由 Chat 共享注入——编辑卡选中的文件在发送期(宿主 resendFrom)照样展开。
 * 弹出层视口适配:面板锚卡根向上开(bottom:100%),编辑卡贴转录顶部时上溢——每次渲染量测可见
 * 面板矩形,上方不够即整卡临时下移(关面板回原位),下方越界滚最近的滚动祖先带回。
 */
export function EditComposer({ conn, sessionId, root, pickRelRef, value, onChange, images, onRemoveImage, onImageOpen, onAddImageFiles, onSend, onCancel, onOpenFile, sending = false }: {
  conn: Connection;
  sessionId: string;
  root?: string;
  /** @短写 → 相对路径记账表(Chat 注入共享——发送期宿主据此展开) */
  pickRelRef: MutableRefObject<Map<string, string>>;
  value: string;
  onChange: Dispatch<SetStateAction<string>>;
  images: string[];
  onRemoveImage: (index: number) => void;
  onImageOpen: (src: string) => void;
  onAddImageFiles: (files: File[]) => void;
  onSend: () => void;
  onCancel: () => void;
  onOpenFile?: (p: string) => void;
  /** 重发在途（发送钮原地 loading 并禁连点） */
  sending?: boolean;
}): JSX.Element {
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const { resolveFileRef, loadWorkspaceFiles } = useWorkspaceFiles(conn, sessionId, root, pickRelRef);
  const { cmdData, setCmdData, cmdActive, setCmdActive, skills } = useCommandPalette(conn, root);
  const [filePal, setFilePal] = useState<{ query: string; from: number } | null>(null);
  const [filePalFiles, setFilePalFiles] = useState<string[]>([]);
  const [filePalActive, setFilePalActive] = useState(0);
  const [refPal, setRefPal] = useState<RefPal | null>(null);
  const [refActive, setRefActive] = useState(0);
  /** 目录装载=useRefCatalog 单点（D85;catalog-only 装配,编辑卡无本会话实时段——实时项只属
   *  主对话链,注册表/跳转接线全局单主归 Chat） */
  const { refEntries, loadRefEntries } = useRefCatalog({ conn, root });
  const [pillOpen, setPillOpen] = useState<'plus' | null>(null);
  const [compRange, setCompRange] = useState<{ start: number; end: number } | null>(null);
  /** 编辑卡实体账本（渲染期从全局注册表补种；$/# 面板与 + 面板/拖拽共用） */
  const editEntityLedger = useRef(new Map<string, EntityRef>());
  /** $/# 行选中：统一实体 chip 插入（协议统一；与主对话/侧聊同单点） */
  const onPickRefEntity = useCallback((item: RefItem, anchor: { atFrom: number; queryLen: number }): void => {
    insertEntityPick(entityRefOfRefItem(item), {
      ...anchor,
      get: () => taRef.current?.value ?? value,
      setText: onChange,
      ledger: editEntityLedger.current,
      close: () => setRefPal(null),
      pinTo: () => taRef.current,
    });
  }, [onChange, value]);
  /** @ 实体行选中（定义/会话等实体组）：统一实体 chip 插入单点 */
  const onPickAtEntity = useCallback((row: AtEntityRow, anchor: { atFrom: number; queryLen: number }): void => {
    insertEntityPick(row.ref, {
      ...anchor,
      get: () => taRef.current?.value ?? value,
      setText: onChange,
      ledger: editEntityLedger.current,
      close: () => setFilePal(null),
      pinTo: () => taRef.current,
    });
  }, [onChange, value]);
  /** / 面板行选中：命令/技能实体 chip（协议统一） */
  const onPickSlashItem = useCallback((item: CmdItem, range: { from: number; caret: number }): void => {
    insertEntityPick(skillEntityRef(item), {
      atFrom: range.from,
      queryLen: Math.max(0, range.caret - range.from - 1),
      get: () => taRef.current?.value ?? value,
      setText: onChange,
      ledger: editEntityLedger.current,
      close: () => {},
      pinTo: () => taRef.current,
    });
  }, [onChange, value]);

  const composerKeys = useComposerKeys({
    input: value,
    setInput: onChange,
    inputRef: taRef,
    composingRef,
    filePal,
    setFilePal,
    filePalFiles,
    setFilePalFiles,
    filePalActive,
    setFilePalActive,
    loadWorkspaceFiles,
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
    sessionId,
    send: onSend,
  });

  /** 面板跟随输入(光标前 @token/$#token 即开)——Chat onChange 同款 */
  const handleChange = (v: string): void => {
    onChange(v);
    const caret = taRef.current?.selectionStart ?? v.length;
    const m = /@([\w./:\\-]*)$/.exec(v.slice(0, caret));
    const rt = refTokenAt(v, caret);
    resetSlashActive(v, caret, setCmdActive);
    if (m !== null) {
      setFilePal({ query: m[1] ?? '', from: caret - (m[1]?.length ?? 0) - 1 });
      setFilePalActive(0);
      loadRefEntries(); // @ 面板子智能体定义组数据源(懒加载缓存)
      void loadWorkspaceFiles().then((files) => setFilePalFiles(files));
      setRefPal(null);
    } else if (rt !== null) {
      setRefPal(rt);
      setRefActive(0);
      loadRefEntries();
    } else {
      if (filePal !== null) setFilePal(null);
      if (refPal !== null) setRefPal(null);
    }
  };

  /** Esc 双义:有面板在开=关面板(useComposerKeys 分支);无面板=关编辑卡(宿主 onCancel) */
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      const caret = taRef.current?.selectionStart ?? value.length;
      const tok = slashTokenAt(value, caret);
      const paletteOpen =
        (filePal !== null && value[filePal.from] === '@')
        || (refPal !== null && (value[refPal.from] === '$' || value[refPal.from] === '#'))
        || (tok !== null && slashItemsFor(cmdData, tok, skills).length > 0)
        || pillOpen !== null;
      if (!paletteOpen) {
        e.preventDefault();
        onCancel();
        return;
      }
    }
    composerKeys.onKeyDown(e);
  };

  /** 渲染期面板项(/ 命令+技能;$#/引用)——与键控面同源防漂移(Chat 同款) */
  const atEntities: AtEntityRow[] = atEntitiesOf(null, undefined, undefined, undefined, catalogAgentRowsOf(refEntries.agents));
  const atEntityRows = filterAtEntities(atEntities, filePal?.query ?? '');

  const slashPanelItems: CmdItem[] | null = (() => {
    const caret = taRef.current?.selectionStart ?? value.length;
    const items = slashItemsFor(cmdData, slashTokenAt(value, caret), skills ?? []);
    return items.length > 0 ? items : null;
  })();
  const refPanelItems: RefItem[] | null = (() => {
    if (refPal === null) return null;
    if (value[refPal.from] !== '$' && value[refPal.from] !== '#') return null;
    return buildRefPanelItems(refEntries, refPal.query, refPal.sym);
  })();

  const overlay = useMemo(
    () => (
      <>
        {refPal !== null && refPanelItems !== null ? (
          <RefPalette
            items={refPanelItems}
            emptyHint={msg('welcome.overlay.empty')}
            active={Math.max(0, Math.min(refActive, refPanelItems.length - 1))}
            onHover={setRefActive}
            onPick={(item) => {
              //  协议统一：插入 ⟦  名称⟧ 实体 chip（发送期展开 mdlink；与主对话同单点）
              onPickRefEntity(item, { atFrom: refPal.from, queryLen: refPal.query.length });
            }}
          />
        ) : filePal !== null && value[filePal.from] === '@' && (atEntityRows.length > 0 || filePalFiles.some((f) => fileHit(f, filePal.query))) ? (
          <FilePalette
            items={rankFileHits(filePalFiles, filePal.query)}
            active={Math.min(filePalActive, atEntityRows.length + 11)}
            onHover={setFilePalActive}
            entityRows={atEntityRows}
            onPickEntity={(row) => onPickAtEntity(row, { atFrom: filePal.from, queryLen: filePal.query.length })}
            onPick={(p) => {
              // applyFilePick 单点(D86;pinTo 补齐 G14.211 光标钉——原面漏钉,同族对齐)
              applyFilePick(pickRelRef, onChange, { rel: p, atFrom: filePal.from, queryLen: filePal.query.length, close: () => setFilePal(null), pinTo: () => taRef.current });
            }}
          />
        ) : pillOpen === 'plus' ? (
          <ComposerPlusPanel
            conn={conn}
            sessionId={sessionId}
            root={root}
            onAttachImages={onAddImageFiles}
            onInsertEntity={(ref) => {
              insertEntityChip(ref, { get: () => value, set: onChange, ta: () => taRef.current, ledger: editEntityLedger.current });
              setPillOpen(null);
              taRef.current?.focus();
            }}
            onInsert={(text) => {
              onChange((v: string) => (v.trim() === '' ? text : `${v.replace(/\s+$/, '')} ${text}`));
              setPillOpen(null);
              taRef.current?.focus();
            }}
          />
        ) : slashPanelItems !== null ? (
          (() => {
            const items = slashPanelItems;
            const active = Math.min(cmdActive, Math.max(0, items.length - 1));
            const pick = (item: CmdItem): void => {
              if (!item.ok) return;
              const tok = slashTokenAt(value, value.length);
              const from = tok !== null ? tok.from : value.length;
              const caret = taRef.current?.selectionStart ?? value.length;
              //  协议统一：命令/技能插实体 chip（不再落 /cmd 文本）
              onPickSlashItem(item, { from, caret });
            };
            return <CommandPalette items={items} active={active} onHover={setCmdActive} onPick={pick} />;
          })()
        ) : null}
      </>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 面板链整体随输入态换身份(Chat 同口径)
    [refPal, refPanelItems, refActive, filePal, filePalFiles, filePalActive, pillOpen, slashPanelItems, cmdActive, value],
  );

  /** 弹出层视口适配。上方空间不足(「上面不够时整体向下移动一下,弹窗关掉后
   *  再回到原来位置」):面板向上开,编辑卡贴转录顶部时被滚动容器上沿(会话顶栏下缘)裁掉,且滚动位
   *  已到顶、滚无可滚——整张卡(连面板)translateY 下移到面板完整可见,面板关闭即清位移回原位
   *  (transform 不占布局,滚动位零副作用)。下方越界照旧滚最近滚动祖先带回 */
  const shiftRef = useRef(0);
  useLayoutEffect(() => {
    const zone = zoneRef.current;
    const wrap = cardRef.current;
    if (zone === null || wrap === null) return;
    // 位移按视觉 px 记账(与 gBCR 量测同空间),落样式归一本地 px(界面放缩下 /zoom,ui-zoom.ts 契约)
    const setShift = (px: number): void => {
      shiftRef.current = px;
      wrap.style.transform = px > 0 ? `translateY(${px / zoomScale()}px)` : '';
      // 下移后的卡压在后续条目上:抬层防被定位条目盖住(低于 dock 的 5)
      wrap.style.zIndex = px > 0 ? '4' : '';
    };
    const pal = zone.querySelector<HTMLElement>('.file-palette,.ref-palette,.cmd-palette,.sx-plus-panel');
    if (pal === null) {
      if (shiftRef.current !== 0) setShift(0);
      return;
    }
    let scroller: HTMLElement | null = null;
    for (let el: HTMLElement | null = wrap.parentElement; el !== null; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') {
        scroller = el;
        break;
      }
    }
    const PAD = 12;
    const fit = (): void => {
      // 自然位量测:先撤位移再量——带位移量测会把「已下移」误判为够了而回弹
      wrap.style.transform = '';
      const rect = pal.getBoundingClientRect();
      const topBound = Math.max(0, scroller?.getBoundingClientRect().top ?? 0) + PAD;
      const dockTop = wrap.closest('.sx-main')?.querySelector('.chat-dock')?.getBoundingClientRect().top;
      const room = Math.min(window.innerHeight, dockTop ?? window.innerHeight) - PAD - wrap.getBoundingClientRect().bottom;
      const need = Math.round(Math.min(topBound - rect.top, Math.max(0, room)));
      // 面板开着期间位移只增不减(候选项随输入增减,卡位不跟着上下跳);关面板归零回原位
      const shift = Math.max(shiftRef.current, need, 0);
      setShift(shift);
      if (shift > 0) return;
      if (rect.bottom > window.innerHeight - PAD && scroller !== null) scroller.scrollTop += (rect.bottom - (window.innerHeight - PAD)) / zoomScale();
    };
    fit();
    // 面板自身异步长高(+ 面板的命令/技能清单后到)不经本组件重渲染——盯面板尺寸重算
    const ro = new ResizeObserver(fit);
    ro.observe(pal);
    return () => ro.disconnect();
  });

  /** 宽度对齐底部输入框(「宽度没有对齐,太窄」):编辑卡在转录内容盒内,
   *  盒宽与盒位都和 .chat-dock(composer 容器)不同源,纯公式/margin-auto 算不齐(实测同宽仍右偏
   *  11px)——直接量测同主区 composer 实宽钉宽 + composer 左缘相对条目盒的偏移钉 margin-left,
   *  ResizeObserver 跟随窗宽/右栏宽变化;找不到 composer(旁路面)回落 CSS 缺省宽 */
  useLayoutEffect(() => {
    const wrap = cardRef.current;
    if (wrap === null) return;
    const main = wrap.closest('.sx-main');
    const composer = (main ?? document).querySelector('.chat-dock .chat-composer');
    if (composer === null) return;
    // 量测为视觉 px、样式为本地 px:界面放缩(根 zoom≠1)下须 /zoom 归一——不除则卡宽×zoom
    // 越出视口压到右栏下(110% 编辑卡超出视口),左缘补偿同理
    const apply = (): void => {
      const z = zoomScale();
      const cr = composer.getBoundingClientRect();
      wrap.style.width = `${cr.width / z}px`;
      // 左缘自校正:父盒(.entry-user,flex 尾对齐+内边距)的合位规则绕不准——
      // 置零 margin 量出自然左缘相对 composer 左缘的偏差,再反向补偿,对任意父盒规则成立
      wrap.style.marginLeft = '0px';
      const wr = wrap.getBoundingClientRect();
      wrap.style.marginLeft = `${(cr.left - wr.left) / z}px`;
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(composer);
    // 放缩切换时 composer 本地尺寸可不变(RO 不触发),applyZoom 派发的 resize 兜底重算
    window.addEventListener('resize', apply);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', apply);
    };
  }, []);

  useLayoutEffect(() => {
    taRef.current?.focus();
  }, []);

  /** 面板点外自动收(「+ 显示后,点击其他地方要自动关闭」):pointerdown 落
   *  编辑卡外即收全部浮层(+面板/@文件/$#/引用);面板行锚卡内,选中点击不受影响(Chat 点外即收同款) */
  //  续「点击编辑框内部也要关掉 + 弹出层」:卡内点击(面板本体与 + 钮自持除外)
  // 亦收 + 面板;@/$# 面板随光标前 token 自开合,卡内点击不动
  useEffect(() => {
    const onDocPointerDown = (e: PointerEvent): void => {
      if (!(e.target instanceof Element)) return;
      if (!e.target.closest('.user-edit-composer')) {
        setPillOpen(null);
        setFilePal(null);
        setRefPal(null);
      } else if (!e.target.closest('.user-edit-overlay-zone') && !e.target.closest('.composer-plus-btn')) {
        setPillOpen(null);
      }
    };
    document.addEventListener('pointerdown', onDocPointerDown);
    return () => document.removeEventListener('pointerdown', onDocPointerDown);
  }, []);

  // 编辑卡私有账本:规范化改名须迁账本才有内容可搬——渲染期从全局注册表补种
  // 当前值内全部 ref token(幂等;子 ComposerCard effect 先于本组件 effect,种子必须在渲染期)
  const editLedger = useRef(new Map<string, string>());
  for (const tk of splitMentionTokens(value)) {
    if (tk.kind === 'ref' && !editLedger.current.has(tk.text)) {
      const c = refContentRegistry.get(tk.text);
      if (c !== undefined) editLedger.current.set(tk.text, c);
    }
  }
  /** 编辑卡实体账本（会话/子智能体/后台命令 chip）：渲染期从全局注册表补种（幂等） */
  for (const tk of splitMentionTokens(value)) {
    if (tk.kind === 'ref' && !editEntityLedger.current.has(tk.text)) {
      const e = lookupEntityRef(tk.text);
      if (e !== undefined) editEntityLedger.current.set(tk.text, e);
    }
  }
  return (
    <div className="user-edit-composer" ref={cardRef}>
      <ComposerCard
        label="edit message"
        refLedger={editLedger}
        entityLedger={editEntityLedger}
        value={value}
        placeholder={msg('composer.edit.placeholder')}
        rows={Math.min(6, Math.max(1, (value.match(/\n/g) ?? []).length + 1))}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBeforeInput={composerKeys.onBeforeInput}
        onPasteGuard={composerKeys.onPasteGuard}
        onCompositionGuard={composerKeys.onCompositionGuard}
        onCompositionRange={setCompRange}
        onCompositionEndGuard={composerKeys.onCompositionEndGuard}
        onSelectGuard={composerKeys.onSelectGuard}
        overlays={<div className="user-edit-overlay-zone" ref={zoneRef}>{overlay}</div>}
        inputRef={taRef}
        highlight={hasMentionTokens(value) ? renderMentionSpans(value, resolveFileRef, undefined, onOpenFile, true, compRange, editEntityLedger.current) : undefined}
        onDropFile={(rel) => {
          const bare = rel.replace(/[\\/]+$/, '');
          const isDir = bare !== rel;
          const ta = taRef.current;
          const pos = ta?.selectionStart ?? value.length;
          const base = bare.split(/[\\/]/).filter(Boolean).pop() ?? bare;
          pickRelRef.current.set(base, isDir ? `${bare}/` : bare);
          onChange((prev: string) => prev.slice(0, pos) + `@${base} ` + prev.slice(pos));
          taRef.current?.focus();
        }}
        onDropPaths={(paths) => {
          // 外部拖拽(资源管理器拖文件/文件夹):绝对路径归一 @短写(根下相对化),同内部拖入语言
          for (const { base, ledger } of dropRefsOf(paths, root)) {
            const ta = taRef.current;
            const pos = ta?.selectionStart ?? value.length;
            pickRelRef.current.set(base, ledger);
            onChange((prev: string) => prev.slice(0, pos) + `@${base} ` + prev.slice(pos));
          }
          taRef.current?.focus();
        }}
        onDropEntity={(ref) => {
          insertEntityChip(ref, { get: () => value, set: onChange, ta: () => taRef.current, ledger: editEntityLedger.current });
        }}
        images={images}
        conn={conn}
        root={root}
        onRemoveImage={onRemoveImage}
        onImageOpen={onImageOpen}
        onPasteFiles={onAddImageFiles}
        footLeft={
          <div className="composer-pills">
            <button
              type="button"
              className="composer-pill composer-plus-btn"
              aria-label="add"
              aria-expanded={pillOpen === 'plus'}
              data-tip={msg('welcome.composer.addContext')}
              onClick={() => setPillOpen((v) => (v === 'plus' ? null : 'plus'))}
            >
              <PlusAddIcon size={16} />
            </button>
          </div>
        }
        footRight={
          <div className="composer-pills">
            <button
              type="button"
              className="user-edit-cancel"
              aria-label="cancel edit"
              data-tip={msg('common.action.cancel')}
              onClick={onCancel}
            >
              <X size={16} strokeWidth={2} aria-hidden="true" />
            </button>
            <button type="button" className="send tip-right" aria-label="send edit" data-tip={`${msg('common.action.send')} · Enter`} disabled={sending} aria-busy={sending} onClick={onSend}>
              <BusyContent busy={sending}>
                <ArrowUp size={16} strokeWidth={2.25} aria-hidden="true" />
              </BusyContent>
            </button>
          </div>
        }
      />
    </div>
  );
}

export interface ComposerEnv {
  sessionId: string;
  pickRelRef: MutableRefObject<Map<string, string>>;
}

