import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ClipboardEvent, CompositionEvent, FormEvent, KeyboardEvent, MutableRefObject, ReactNode } from 'react';
import { ImageOff, X } from 'lucide-react';
import { msg, t } from '../i18n';
import { StreamFadeText } from '../stream-fade';
import { useResolvedImages } from '../images-cache';
import type { Connection } from '../connection';
import { canonicalizeRefTokens, tokenSpanAt } from '../mention-lexer';
import {
  ENTITY_DRAG_MIME,
  entityRefRegistry,
  knownSlashKind,
  mintEntityToken,
  parseEntityDrag,
  rebuildEntityTokens,
  type EntityRef,
} from '../components/entity-ref';

/**
 * 统一 composer 卡(G12 用户裁定「不要两个版本」):欢迎页与会话中共用同一份输入卡实现——
 * 卡面(elevated+radius-composer+海拔,样式单源 app.css `.sx-composer`)内 = textarea(自增高,
 * 行数随换行 1-6)+ footer(左 pills 组/右动作组)。会话中与欢迎页的唯一差异 = 欢迎页在卡外
 * (welcome-dock 内)多一个项目选择条,卡本体零差异。
 * overlays 命令面板/浮层锚定卡根(position:relative);belowInput 承载输入与 footer 之间的
 * 行内内容(错误条)。label 即 textarea 的 aria-label(测试查询锚:'welcome goal'/'message input')。
 * G14.95 高亮层:highlight 在场 → textarea 文字透明,背后同步排版的高亮层着色 token
 * (@文件 //命令 //skill);缺省无层,textarea 正常显字。
 * IME 组字期(「组字期芯片消失」根修):不再隐高亮层/实色切换——textarea
 * 恒透明(单绘制无叠影),组字段由调用面经 onCompositionRange 回抛在高亮层压平为普通前景段
 * (既有芯片全程保留);组字下划线由浏览器装饰层绘制,不受透明字影响。
 */
/** 组字期 Enter 探测的 palette 挂载选择器（keydown 预检与 compositionEnd 复查共用——新增面板两处同步改） */
const PALETTE_MOUNT_SELECTOR = '.file-palette, .ref-palette, .cmd-palette, .sx-group-palette';

interface ComposerCardProps {
  /** textarea aria-label(查询锚) */
  label: string;
  value: string;
  placeholder: string;
  disabled?: boolean;
  /** 换行数派生 1-6 自增高(调用面算好传入;缺省 1) */
  rows?: number;
  onChange: (value: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** G14.212 token 原子性守卫(Chat tokenGuardVerdict):beforeinput/paste/composition 三面拦
   *  「token 中间插入/部分删除」——命中即阻止,插入面光标钉 token 尾,删除面扩整删 */
  onBeforeInput?: (e: FormEvent<HTMLTextAreaElement>) => void;
  onPasteGuard?: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onCompositionGuard?: (e: CompositionEvent<HTMLTextAreaElement>) => void;
  /** 组字段范围上抛(「组字期芯片消失」根修):组字开始/更新/结束三拍回抛
   *  {start,end}(end=start+data.length;结束=null)——调用面据此把组字段在高亮层压平为普通段,
   *  叠层恒可见(既有芯片不再随组字隐藏),textarea 恒透明(单绘制无叠影) */
  onCompositionRange?: (range: { start: number; end: number } | null) => void;
  /** G14.213 光标不落 token 中间:选区变化归位(↑↓/Home/End 等原生移动的兜底) */
  onSelectGuard?: () => void;
  onCompositionEndGuard?: () => void;
  /** 卡根附加类(会话语境的限宽/贴底在 `.composer`) */
  className?: string;
  /** absolute 浮层(命令面板等),锚卡根渲染在输入之前 */
  overlays?: ReactNode;
  /** 输入与 footer 之间的行内内容(错误条等) */
  belowInput?: ReactNode;
  /** footer 左组(pills)/右组(发送等动作) */
  footLeft?: ReactNode;
  footRight?: ReactNode;
  /** textarea 引用(插入面板收口后焦点回输入框) */
  inputRef?: MutableRefObject<HTMLTextAreaElement | null>;
  /** 会话私有 ref 内容账本:规范化重写 token 原文时账本键随迁(真搬)。缺席=只走
   *  全局注册表补缺(不覆盖)——账本缺席面(编辑卡/欢迎页)token 键迁移仅注册表兜底 */
  refLedger?: MutableRefObject<Map<string, string> | null>;
  /** G14.95 token 高亮层(与 textarea 同排版;缺省无层,textarea 正常显字) */
  highlight?: ReactNode;
  /** 输入框上下文建议（浅色 ghost；仅空输入且未禁用时显示，末尾带 Tab 接受提示） */
  suggestion?: string;
  /** G14.135 输入区点击(坐标落点已换算 caret):@文件 token 点击开侧栏标签 */
  onInputClick?: () => void;
  /** G14.144 目录树文件拖入:rel 路径落输入框(自动 @文件) */
  onDropFile?: (rel: string) => void;
  /** 外部拖拽(资源管理器拖文件/文件夹进输入框):OS 落盘路径经壳桥解出,
   *  宿主面归一为 @短写高亮链接(与会话内拖入同语言);浏览器态/无桥缺席不注册 */
  onDropPaths?: (paths: string[]) => void;
  /** 左侧菜单会话/群聊拖入（text/sunshinex-entity） */
  onDropEntity?: (ref: EntityRef) => void;
  /** 会话私有实体引用账本（粘贴实体 Markdown 链接时自动折回 ⟦   显示名⟧ 芯片并落账） */
  entityLedger?: MutableRefObject<Map<string, EntityRef> | null>;
  /** 图片附件:待发列(用户新附件=dataURL;队列/历史编辑回填=images-cache 本地路径,
   *  显示面经 conn/root 解析成 dataURL,提交面保留原引用) */
  images?: string[];
  /** 本地图片引用解析上下文（队列/历史编辑回填路径显示用；缺省=dataURL/原样） */
  conn?: Connection | null;
  root?: string;
  onRemoveImage?: (index: number) => void;
  /** 缩略图点击开查看浮层(缩放/复制/下载) */
  onImageOpen?: (src: string) => void;
  /** 粘贴图片文件(clipboardData.files 含图即接管,e.preventDefault 后回调;非图粘贴走 token 守卫) */
  onPasteFiles?: (files: File[]) => void;
}

export function ComposerCard({
  label,
  value,
  placeholder,
  disabled,
  rows = 1,
  onChange,
  onKeyDown,
  onBeforeInput,
  onPasteGuard,
  onCompositionGuard,
  onCompositionRange,
  onSelectGuard,
  onCompositionEndGuard,
  onInputClick,
  onDropFile,
  onDropPaths,
  onDropEntity,
  entityLedger,
  images,
  conn,
  root,
  onRemoveImage,
  onImageOpen,
  onPasteFiles,
  className,
  overlays,
  belowInput,
  footLeft,
  footRight,
  inputRef,
  refLedger,
  highlight,
  suggestion,
}: ComposerCardProps): JSX.Element {
  const hlRef = useRef<HTMLDivElement | null>(null);
  /** IME 组字期按下 Enter(palette 在场):按键本身先交输入法提交组字,compositionend 后补发一次
   *  Enter 选中高亮项——否则首击只提交组字,须再按一次 Enter 才选中面板行。 */
  const imeEnterPendingRef = useRef(false);
  // 自增高(「手动输入不长高只有粘贴才长」):rows 随换行数派生,软换行的长行不加

  // =rows 不变→过早出纵向滚动条;改为按内容实际高度自增(scrollHeight,封顶 240px 与 CSS max-height 同源)
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  /** 首帧同步测量一次(挂载/换会话语义:恢复的长草稿不能先按 min-height 显示一帧) */
  const measuredOnceRef = useRef(false);
  const applyHeight = (): void => {
    const ta = taRef.current;
    if (ta === null) return;
    // 「主对话关闭后再开,输入框变得很高,点一下才回默认」:主区收合/开合
    // 过渡中量 scrollHeight 会把高度钉死在封顶值且展开后无人重测。零宽=未布局态不量(保留上次
    // 高度),宽度回正由 RO 补测
    if (ta.clientWidth === 0) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 240)}px`;
    // 滚动同步兜底(「复制正常,上下滚动后光标对不齐」):onScroll 同步之外,
    // 渲染后再钉一次——React 提交若瞬态缩短高亮内容,浏览器把 hl.scrollTop 钳到 0 且内容长回
    // 不恢复=层间错位。与自增高并入同一处(原先两段各一个 layout
    // effect,每键两次强制布局)
    const hl = hlRef.current;
    if (hl !== null) {
      hl.scrollTop = ta.scrollTop;
      hl.scrollLeft = ta.scrollLeft;
    }
  };
  /** 宽度变化重测(同上):折行数随宽度变(主区 [|] 开合/动画/窗口缩放/侧栏拖宽),
   *  内容高即变——RO 单点补测,宽度回正的当帧(rAF 合并)高度就位;零宽跳过(上面口径)。 */
  useEffect(() => {
    const ta = taRef.current;
    if (ta === null || typeof ResizeObserver === 'undefined') return;
    let lastW = ta.clientWidth;
    let raf = 0;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[entries.length - 1]?.contentRect.width ?? 0);
      if (w === lastW) return; // 高度写入自身触发的回调:宽度未变不重测
      lastW = w;
      if (raf !== 0) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        applyHeight();
      });
    });
    ro.observe(ta);
    return () => {
      ro.disconnect();
      if (raf !== 0) cancelAnimationFrame(raf);
    };
  }, []);
  useLayoutEffect(() => {
    // 按键帧零同步布局(输入根治轮):旧实现同步读 scrollHeight=每次按键都强制一次
    // 文档布局,字符上屏被排在布局之后——长草稿/大正文下即「粘滞」。改为下一帧测量:字符先上屏,
    // 高度一帧内跟到(人眼不可辨);首帧仍同步(见上注,防恢复草稿闪一帧 min-height)
    if (!measuredOnceRef.current) {
      measuredOnceRef.current = true;
      applyHeight();
      return;
    }
    const raf = requestAnimationFrame(applyHeight);
    return () => cancelAnimationFrame(raf);
  }, [value, rows, highlight]);
  // 草稿 ref token 规范形(「清理后再圈选,芯片飞/图标压字」根修):显示层
  // 重编号不改原文→·2 被显示成第 1 枚(短 2 字)=镜像层宽≠原文宽自此错位。此处把草稿原文
  // 规范化为草稿序(注册表键随迁),原文恒等显示;光标越过首个差异位时按长度差平移,落 token
  // 中间则钉尾(tokenSpanAt 同守卫口径)
  useEffect(() => {
    const next = canonicalizeRefTokens(value);
    if (next === null) return;
    // 会话私有账本真搬(rename 清单;全局注册表已在 canonicalize 内只补缺不覆盖)
    const ledger = refLedger?.current;
    if (ledger !== undefined && ledger !== null) {
      for (const { from, to } of next.renames) {
        const c = ledger.get(from);
        if (c !== undefined) {
          ledger.set(to, c);
          ledger.delete(from);
        }
      }
    }
    const ta = inputRef?.current ?? taRef.current;
    const caret = ta?.selectionStart ?? null;
    const selEnd = ta?.selectionEnd ?? null;
    onChange(next.text);
    if (ta !== null && ta !== undefined && caret !== null && caret > next.at) {
      const nc = Math.max(next.at, caret + next.delta);
      const span = tokenSpanAt(next.text, nc);
      const pin = span !== null ? span[1] : nc;
      requestAnimationFrame(() => {
        const el = inputRef?.current ?? taRef.current;
        if (el !== null && el !== undefined) el.setSelectionRange(pin, selEnd !== null && selEnd > caret ? Math.max(pin, selEnd + next.delta) : pin);
      });
    }
  });
  /** IME 组字起点(组字段范围上抛用;null=无组字) */
  const compStartRef = useRef<number | null>(null);
  /** 粘贴分流:剪贴板带图片文件即接管(图片不进文本,token 守卫无意义);含实体链接自动折回短 chip 零光标漂移;
   *  `/在册命令` 文本（复制命令气泡/手抄命令）反解析成同协议实体 chip；纯文本粘贴走守卫 */
  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (files.length > 0 && onPasteFiles !== undefined) {
      e.preventDefault();
      onPasteFiles(files);
      return;
    }
    const plain = e.clipboardData?.getData('text/plain') ?? '';
    const ledger = entityLedger?.current ?? entityRefRegistry;
    let folded = plain;
    if (plain.includes('](')) {
      folded = rebuildEntityTokens(plain, ledger);
    } else {
      // 「复制的命令气泡填成 /status 走老图标」：整段以在册命令/技能开头
      // （后接参数或结束）时反解析成同协议 chip，粘贴后与面板插入的芯片完全一致。
      const slashM = /^\/([a-z][\w-]*)(?=\s|$)/i.exec(plain);
      const kind = slashM !== null ? knownSlashKind(slashM[1] ?? '') : null;
      if (slashM !== null && kind !== null) {
        const name = (slashM[1] ?? '').toLowerCase();
        const tok = mintEntityToken({ kind, id: name, label: name }, value, ledger);
        folded = tok + ' ' + plain.slice(slashM[0].length).replace(/^\s+/, '');
      }
    }
    if (folded !== plain) {
      e.preventDefault();
      const ta = e.currentTarget;
      const s0 = ta.selectionStart ?? value.length;
      const e0 = ta.selectionEnd ?? s0;
      const span = s0 === e0 ? tokenSpanAt(value, s0) : null;
      const start = span !== null ? span[1] : s0;
      const end = span !== null ? span[1] : e0;
      const next = value.slice(0, start) + folded + value.slice(end);
      onChange(next);
      const caret = start + folded.length;
      requestAnimationFrame(() => {
        const el = inputRef?.current ?? taRef.current;
        el?.setSelectionRange(caret, caret);
      });
      return;
    }
    onPasteGuard?.(e);
  };
  const strip = images !== undefined && images.length > 0;
  const resolvedImages = useResolvedImages(conn ?? null, root, images);
  const ghost = value === '' && disabled !== true && suggestion !== undefined ? suggestion.trim() : '';
  return (
    <div className={className !== undefined ? `sx-composer ${className}` : 'sx-composer'}>
      {overlays}
      {strip && (
        <div className="sx-img-strip" aria-label={msg('composer.card.imagesAria')}>
          {images!.map((src, i) => {
            const resolved = resolvedImages[i];
            return (
            <div key={`${i}:${src.slice(-24)}`} className="sx-img-thumb">
              {resolved === '' ? (
                <span className="sx-img-loading" aria-label={t('Loading image', '图片加载中')} />
              ) : resolved === null ? (
                <span className="sx-img-missing" role="img" aria-label={t('Image unavailable', '图片不可用')}>
                  <ImageOff size={20} strokeWidth={1.75} aria-hidden="true" />
                </span>
              ) : (
                <img
                  src={resolved ?? src}
                  alt={`${msg('composer.card.imageAlt')} ${i + 1}`}
                  decoding="async"
                  onClick={onImageOpen !== undefined ? () => onImageOpen(resolved ?? src) : undefined}
                />
              )}
              {onRemoveImage !== undefined && (
                <button
                  type="button"
                  className="sx-img-remove"
                  aria-label={msg('composer.card.removeImage')}
                  data-tip={msg('common.action.remove')}
                  onClick={() => onRemoveImage(i)}
                >
                  <X size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              )}
            </div>
            );
          })}
        </div>
      )}
      {/* 输入粘滞轮:单一 textarea,高亮叠层按需——highlight 在场=透明文字+同步
          高亮层(token 着色);纯文本 highlight=undefined → 原生显字(原生字形/光标/IME 上下文),
          不建叠层、不做每键的层间同步。两种形态共用同一 textarea 节点(不换实例),首枚 token
          出现/消失时焦点与光标不丢;包裹层恒在,盒模型与 token 态逐项一致 */}
      <div className="sx-composer-inputwrap">
        {highlight !== undefined && (
          <div className="sx-composer-highlight" aria-hidden="true" ref={hlRef}>
            {highlight}
          </div>
        )}
        {ghost !== '' && (
          <div className="sx-composer-ghost" aria-hidden="true">
            <span className="sx-composer-ghost-text"><StreamFadeText text={ghost} /></span>
            <span className="sx-composer-ghost-hint">{t('Press Tab to accept', '按 Tab 接受')}</span>
          </div>
        )}
        <textarea
          ref={(el) => { taRef.current = el; if (inputRef !== undefined) inputRef.current = el; }}
          aria-label={label}
          className={highlight !== undefined ? 'sx-composer-input transparent-text' : 'sx-composer-input'}
          spellCheck={false}
          value={value}
          placeholder={ghost !== '' ? '' : placeholder}
          disabled={disabled}
          rows={rows}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // 组字期 Chromium 可能报 key='Process',物理键位仍可由 code 识别
            if ((e.key === 'Enter' || e.code === 'Enter') && !e.shiftKey && e.nativeEvent.isComposing) {
              imeEnterPendingRef.current =
                e.currentTarget.closest('.sx-composer')?.querySelector(PALETTE_MOUNT_SELECTOR) !== null;
            }
            onKeyDown(e);
          }}
          onBeforeInput={onBeforeInput}
          onPaste={handlePaste}
          onCompositionStart={(e) => {
            compStartRef.current = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
            // 无高亮层(纯文本)时组字范围无人消费:不上抛即不触发宿主额外 state/重渲染
            if (highlight !== undefined) onCompositionRange?.({ start: compStartRef.current, end: compStartRef.current });
            onCompositionGuard?.(e);
          }}
          onCompositionUpdate={(e) => {
            const start = compStartRef.current;
            if (start !== null && highlight !== undefined) onCompositionRange?.({ start, end: start + e.data.length });
          }}
          onCompositionEnd={(e) => {
            const pendingEnter = imeEnterPendingRef.current;
            imeEnterPendingRef.current = false;
            compStartRef.current = null;
            onCompositionRange?.(null);
            onCompositionEndGuard?.();
            if (pendingEnter) {
              const el = e.currentTarget;
              window.setTimeout(() => {
                const root = el.closest('.sx-composer');
                if (root === null || root.querySelector(PALETTE_MOUNT_SELECTOR) === null) return;
                el.focus();
                el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
              }, 0);
            }
          }}
          onSelect={onSelectGuard}
          onClick={() => onInputClick?.()}
          onDragOver={(e) => {
            // sunshinex-entity=左菜单会话/群聊拖入;sunshinex-file=内部树拖入;Files=外部 OS 拖拽
            const types = [...e.dataTransfer.types];
            if (types.includes(ENTITY_DRAG_MIME) || types.includes('text/sunshinex-file') || types.includes('Files')) e.preventDefault();
          }}
          onDrop={(e) => {
            const rawEntity = e.dataTransfer.getData(ENTITY_DRAG_MIME);
            if (rawEntity !== '') {
              const parsed = parseEntityDrag(rawEntity);
              if (parsed !== null) {
                e.preventDefault();
                e.stopPropagation();
                onDropEntity?.(parsed);
                return;
              }
            }
            const rel = e.dataTransfer.getData('text/sunshinex-file');
            if (rel !== '') {
              e.preventDefault();
              e.stopPropagation();
              onDropFile?.(rel);
              return;
            }
            // 外部拖拽:OS File 列表经壳桥解绝对路径,宿主面归一为 @短写链接(高亮可点)
            if (onDropPaths !== undefined && e.dataTransfer.files.length > 0 && window.sunshinex?.dropPath !== undefined) {
              e.preventDefault();
              e.stopPropagation();
              const paths = [...e.dataTransfer.files].map((f) => window.sunshinex!.dropPath!(f)).filter((p) => p !== '');
              if (paths.length > 0) onDropPaths(paths);
            }
          }}
          onScroll={(e) => {
            const hl = hlRef.current;
            if (hl !== null) {
              hl.scrollTop = e.currentTarget.scrollTop;
              hl.scrollLeft = e.currentTarget.scrollLeft;
            }
          }}
        />
      </div>
      {belowInput}
      <div className="sx-composer-foot">
        <div className="sx-composer-foot-left">{footLeft}</div>
        <div className="sx-composer-foot-right">{footRight}</div>
      </div>
    </div>
  );
}
