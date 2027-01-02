import { Fragment, memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useOpenMemory } from './row-view-memory';
import type { ReactNode } from 'react';
import { ArrowUp, Check, Copy, ImageOff, PenLine, X } from 'lucide-react';
import { msg } from '../../i18n';
import { BUBBLE_MAX_HEIGHT, ClampToggle, useClampMotion } from '../../clamp-block';
import { messageTimeMs } from '../../ui-util';
import { useResolvedImages } from '../../images-cache';
import type { Connection } from '../../connection';
import { useCopyFeedback } from '../../use-copy-feedback';
import type { ChatEntry } from '../../chat-reducer';
import { rebuildPickTokens, renderMentionSpans, splitBrowserFences, RefTokenChip } from '../../mention-palette';
import { MAX_IMAGES, appendImages, loadImages } from '../../images';
import { ComposerCard } from '../../composer/ComposerCard';
import { EditComposer } from './edit-composer';
import { stripSideNote } from './side-note';
import type { ComposerEnv } from './edit-composer';
import { TurnConfirmDialog } from './rewind-confirm';
import type { RewindOps } from './chat-types';
import { ImageLightbox } from '../../ImageLightbox';
import { TipButton } from './RunFooter';
import { BusyContent } from '../../components/busy';
import { platformMeta } from '../../channel-platforms';
import { SunxIcon } from '../../sunx-icon';

/**
 * 用户气泡族（EntryViews 外提,D73 批）：用户条目胶囊（编辑卡/回退二次确认/复制行）+ 折叠气泡
 * + 图片条与占位 + 通道/跨 Sunx 来源章。memo 语义与 DOM 逐字节不变;消费面经 EntryViews
 * facade 再导出保全（mention 先例）,调用方 import 零改动。
 */

/** 用户条目(Codex 形,G9 spec §3.1):右对齐胶囊(前景 5%/8% 底)+ 下方 hover 浮现复制钮;
 *  G11 §7 增编辑卡:hover 浮现 Edit 钮,点击气泡原位变 composer 同款浮卡(textarea 预填原文——user md 裸文,P11
 *  原文+取消/发送)。发送:配了 rewindOps=二次确认弹窗后回退到此条并重发;未配(辅助对话/
 *  测试桩)经 onSend 追加发送。成功才关卡(失败保卡保草稿,spec §9),Esc 取消回气泡。md 的 `> ` 引用形态在胶囊内平铺(CSS 收平)。
 *  复制失败(权限等)钮 1.5s 示「未复制」tertiary 态,不弹错。memo 同 ChatEntryView——流式帧
 *  只重渲染流式条(未包 memo 时每帧带动 user 条 md 重渲染,计数回归被击穿);onSend 由调用面
 *  传 useCallback 稳定引用,memo 语义保持。 */
interface UserEntryOpts {
  /** G14.110 气泡内 @文件 token 点击 → 打开 file 标签(未配=无行为) */
  onOpenFile?: (p: string) => void;
  /** §7 编辑卡发送回调(=Chat.submitText,Promise:void:resolve 关卡,reject 保卡保草稿——
   *  spec §9 提交失败草稿不丢):未配不渲染 Edit 钮(测试桩免配);images=随行图片附件
   *  (图片功能:编辑卡预填原条图片,重发随行) */
  onSend?: (text: string, images?: string[]) => Promise<void>;
  /** 回退操作面(主对话配;在场时编辑发送=二次确认弹窗后回退到此条并重发) */
  rewindOps?: RewindOps;
  /** 编辑卡输入环境(@短写记账表与 sessionId——EditComposer 与宿主发送链共享) */
  composerEnv?: ComposerEnv;
  /** 气泡缩略图点击开查看浮层(图片功能;未配=缩略图不可点) */
  onOpenImage?: (src: string) => void;
  /** 跨 Sunx 消息来源行点击跳转:发送方 journalId → attachSunx 打开该实例;
   *  runSeq=发送方发送轮次锚 → 打开后滚到该轮(用户二轮裁定「定位到对应发送气泡的轮次中」);
   *  未配=归因行只读不跳(测试桩/旁路面免配) */
  onOpenSunx?: (journalId: string, runSeq?: number) => void;
}

/** 跨 Sunx 注入前缀剥显（「前缀加上 fromSunx」「提示添加到这里」）：md 落档/
 *  模型面保留前缀+回答提示行（链观察即来源与回信说明），气泡显示两者同剥——归因走 fromSunx
 *  字段单独渲染（Sunx 图标+名称行）。形=daemon 投递单点两分形（对等/群主，sunx-peers.ts）：
 *  `[fromSunx: <name> (<journalId>)] <text>\n\n(From another Sunx...|From the group owner..., to="<id>".)` */
const FROM_SUNX_PREFIX = /^\[fromSunx: [^\]\n]*\] ?/;
const FROM_SUNX_HINT = /\n+\(From (?:another Sunx, not from the user|the group owner via the group room)[^)]*\)\s*$/;

/** 用户气泡图片条(图片功能):文本上方横排缩略图(截图口径——图上文下);
 *  点击开 lightbox(缩放/复制/下载)。空图不渲染 */
/** 图片占位标识(「无法渲染(原始图片删除了)也要渲染占位的图片标识」):
 *  引用解析失败面——图标+文件名,不显破图;布局随缩略图位(.user-img-strip/.tool-images 通用) */
export function ImageMissing({ name, size = 96 }: { name: string; size?: number }): JSX.Element {
  // 默认 96×96=用户气泡缩略图同尺寸(app.css .user-img-strip img 口径);工具行可传小档
  return (
    <span
      className="img-missing"
      role="img"
      aria-label={msg('chat.img.unavailable')}
      data-tip={`${msg('chat.img.unavailable')}
${name}`}
      style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, width: size, height: size, borderRadius: 'var(--radius-sm)', border: '1px dashed var(--border)', color: 'var(--fg-secondary)', background: 'color-mix(in srgb, var(--fg-secondary) 6%, transparent)', fontSize: 10, overflow: 'hidden', padding: 4, textAlign: 'center', wordBreak: 'break-all', lineHeight: 1.2 }}
    >
      <ImageOff size={Math.max(14, Math.round(size / 5))} strokeWidth={1.75} aria-hidden="true" />
      <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name.split(/[\/]/).pop() ?? name}</span>
    </span>
  );
}

function UserImageStrip({ conn, root, images, onOpen }: { conn?: Connection | null; root?: string; images: readonly string[]; onOpen?: (src: string) => void }): JSX.Element | null {
  const resolved = useResolvedImages(conn ?? null, root, images); // 本地地址 → dataURL;失败=null 占位
  if (images.length === 0) return null;
  return (
    <div className="user-img-strip">
      {images.map((src, i) => (
        resolved[i] === null ? (
          <ImageMissing key={`${i}:${src.slice(-24)}`} name={src} />
        ) : (
        <img
          key={`${i}:${src.slice(-24)}`}
          src={resolved[i] || src}
          alt={`${msg('composer.card.imageAlt')} ${i + 1}`}
          /* 懒加载+异步解码(大截图首滚入视口的主线程解码冻结)——边框/圆角统一在
             app.css .user-img-strip img(明暗主题自适应 color-mix,气泡/输入框/编辑卡同源) */
          loading="lazy"
          decoding="async"
          className={onOpen !== undefined ? 'clickable' : undefined}
          onClick={onOpen !== undefined && resolved[i] ? () => onOpen(resolved[i]!) : undefined}
        />
        )
      ))}
    </div>
  );
}
/** 用户文本纯渲染单点(2026-12-17 用户实测「子智能体气泡里 [x](skill:x) 没格式化成芯片」):
 *  用户气泡不做 md 格式化(标题/加粗/代码块一律原文),但 @文件 /命令 ⟦引用⟧ 与实体 mdlink
 *  (session:/skill:/cmd:/team: ...) 走 chip 高亮;发送期落档的 browser-element 全文围栏折叠回芯片。
 *  主对话用户气泡 / 子智能体转录气泡 / 团队成员消息三面同源,避免各写一份漏格式。 */
export function PlainUserText({ md, onOpenFile }: { md: string; onOpenFile?: (p: string) => void }): JSX.Element | null {
  if (md.trim() === '') return null;
  return (
    <div className="user-md-plain">
      {splitBrowserFences(md).map((seg, i) =>
        'fence' in seg ? <RefTokenChip key={i} inner={seg.label} isTerm={seg.kind === 'text-selection'} content={seg.fence} /> : <Fragment key={i}>{renderMentionSpans(seg.text, undefined, undefined, onOpenFile)}</Fragment>,
      )}
    </div>
  );
}
/** 用户气泡限高:内容超 BUBBLE_MAX_HEIGHT(168;详情块另用 DETAIL_MAX_HEIGHT 320)时
 *  气泡内正文限高+纵向滚动条,气泡底部居中 V;展开=完整高度、滚动条消失,底部 ^ 收回;复制归各页自有动作行。
 *  量测走 useLayoutEffect+ResizeObserver:队友消息/子智能体任务带首帧常在 flex 未定宽时
 *  scrollHeight 偏小(一次 useEffect 钉死不折),布局收敛后须再量 */
export function CollapsibleBubble({ text, render, header, maxHeight = BUBBLE_MAX_HEIGHT, stateScope, stateKey }: { text: string; render: (md: string) => ReactNode; /** 群聊引用区固定槽（「引用区开辟固定区域,不是浮层」）：渲染在滚动区外、气泡顶缘,弧度随泡 */ header?: ReactNode; /** 群聊 Sunx 消息沿用同件但放高到 480（缺省=会话用户气泡 168） */ maxHeight?: number; /** 气泡展开态记忆作用域/键(虚拟窗重挂续态;缺省不持久) */ stateScope?: string; stateKey?: string }): JSX.Element {
  const [open, setOpen] = useOpenMemory(stateScope, stateKey ?? '');
  const [clamped, setClamped] = useState(false);
  const innerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (el === null) return;
    // scrollHeight=内容全高(与 max-height/overflow 无关)——超过阈值才出浮钮(阈值即限高本身:
    // 限高自首帧常驻,超出即被裁,不再容忍 +8 的静默裁切)
    const measure = (): void => {
      const h = el.scrollHeight;
      // 隐藏驻留座(keep-alive 非活动页签 display:none)量得 0:跳过不清 clamped——
      // 否则切走瞬间 clamped 被清 false,切回一帧撤掉限高滚动态/展开钮=长文溢出底框(展开残影);
      // 隐藏挂载初始 0 同理保持 false,首帧由常驻限高 + CSS overflow hidden 兜住
      if (h === 0) return;
      setClamped(h > maxHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, maxHeight]);
  const limited = clamped && !open;
  // 首帧即施加限高(激活态不随量测翻转):长文气泡初挂先按全文展开再缩到限高=同一帧内
  // 高度巨变,虚拟窗回钉依瞬态高先推 scrollTop 再被 RO 拉回=滚动条上下抖
  useClampMotion(innerRef, open, maxHeight, 'maxHeight');
  return (
    <div className="user-bubble-wrap">
      <div className={`user-bubble${open ? ' user-bubble-open' : ''}${header !== undefined ? ' user-bubble-headered' : ''}`}>
        {header !== undefined && <div className="user-bubble-head">{header}</div>}
        <div
          ref={innerRef}
          className={`user-bubble-scroll${limited ? ' user-bubble-clamped' : ''}`}
        >
          {render(text)}
        </div>
        {clamped && (
          <div className="user-bubble-toggle-row">
            <ClampToggle open={open} onToggle={() => setOpen((v) => !v)} />
          </div>
        )}
      </div>
    </div>
  );
}

/** 通道群聊来源前缀（router ⑫ 注入英文单语 `[From 名字 (用户id)]: <正文>`;历史中文形态一并
 *  容忍）→ {from,userId?,text}：气泡上方显示「平台图标 + 发送者名」（
 *  「不用显示成蓝色,不可跳转;hover 显示用户 id,右侧复制按钮」）;单聊不注入前缀=null */
function channelFromOf(md: string): { from: string; userId?: string; text: string } | null {
  const head = /^\s*\[(?:From|来自)\s+([\s\S]*?)\]\s*[:：]\s*/.exec(md);
  if (head === null) return null;
  const inner = head[1]!.trim();
  if (inner === '') return null;
  // 末尾括注是用户 id（ou_/on_/un_/uid_ 或 u1 形态）才拆分——姓名里自带的括号（如「景楷 (孙啊超)」）
  // 保留在名称内,不会被误当 id
  const idM = /^(.*?)\s*[(（]((?:ou|on|un|uid)_[0-9a-z]+|u\d+)[)）]\s*$/i.exec(inner);
  const from = (idM !== null ? idM[1]! : inner).trim();
  if (from === '') return null;
  const rawId = idM?.[2]?.trim();
  const userId = rawId !== undefined && rawId !== '' ? rawId : /^(?:ou|on)_[0-9a-z]+$/i.test(from) ? from : undefined;
  return { from, ...(userId !== undefined ? { userId } : {}), text: md.slice(head[0].length) };
}

/** 通道群聊来源行：名称行常态；悬停弹小面板显用户 id + 右侧复制按钮
 *  （useCopyFeedback 点击反馈 √）；不可跳转，名称不蓝色 */
function ChannelFromBadge({ from, userId, platform }: { from: string; userId?: string; platform?: string }): JSX.Element {
  const meta = platformMeta(platform);
  const HeaderIcon = meta.Icon;
  const [hover, setHover] = useState(false);
  const { status: copyStatus, copy } = useCopyFeedback();
  return (
    <div className="user-from-sunx user-from-channel">
      <span className="user-from-channel-badge" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
        <HeaderIcon size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className="user-from-channel-name">{from}</span>
        {hover && (
          <span className="user-from-channel-pop" role="tooltip">
            <span className="user-from-channel-id">{userId ?? from}</span>
            {userId !== undefined && (
              <button
                type="button"
                className="sx-iconbtn"
                aria-label={msg('chat.uid.copy')}
                data-tip={msg('chat.uid.copy')}
                onClick={(e) => {
                  e.stopPropagation();
                  copy(userId);
                }}
              >
                {copyStatus === 'ok' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
              </button>
            )}
          </span>
        )}
      </span>
    </div>
  );
}

export const UserEntryView = memo(function UserEntryView({ entry, insert, onSend, rewindOps, composerEnv, onOpenImage, onOpenFile, onOpenSunx, conn, root, sideChat, platform, renderBody, sourceSuffix, alignLeft, bubbleMaxHeight, bubbleHeader, foldScope }: { entry: ChatEntry; insert?: boolean; conn?: Connection | null; root?: string; sideChat?: boolean; platform?: string; /** 气泡展开态记忆作用域(会话 id;虚拟窗重挂续态) */ foldScope?: string; /** 群聊页复用：正文渲染替代（主人纯文+@chip / Sunx md+@chip） */ renderBody?: (md: string) => ReactNode; /** 群聊页复用：来源行后缀（发送给 群主/成员） */ sourceSuffix?: ReactNode; /** 群聊页复用：左对齐（Sunx 消息；缺省右对齐=会话用户气泡原样） */ alignLeft?: boolean; /** 群聊页复用：气泡限高（Sunx=480；缺省=用户气泡 168） */ bubbleMaxHeight?: number; /** 群聊引用区固定槽：渲染在气泡顶缘滚动区外 */ bubbleHeader?: ReactNode } & UserEntryOpts): JSX.Element {
  const { status: copied, copy: copyText } = useCopyFeedback();
  /** 「fork 说明只进上下文不进气泡」:首条播种的注入前缀显示侧剥离
   *  (模型上下文原样,辅助会话转录只呈现用户真实请求;重启重放同径) */
  const rawMd = sideChat === true ? stripSideNote(entry.md) : entry.md;
  // 通道群聊来源前缀剥离（「气泡上侧显示飞书图标+用户名称,hover 显示 id」）:
  // router ⑫ 的 `[来自 x]: ` 前缀不再留在气泡正文,改由上方来源章承载;单聊无前缀=零变化
  const channelFrom = sideChat === true ? null : channelFromOf(rawMd);
  const rawMd2 = channelFrom !== null ? channelFrom.text : rawMd;
  // 跨 Sunx 前缀+回答提示行同剥显:二者只属模型面/链面,气泡正文从归属元数据
  // 走后单独渲染来源行
  const displayMd = entry.fromSunx !== undefined ? rawMd2.replace(FROM_SUNX_PREFIX, '').replace(FROM_SUNX_HINT, '') : rawMd2;
  const [confirm, setConfirm] = useState<{ text: string; images?: string[] } | null>(null);
  const [editHint, setEditHint] = useState('');
  const [editSending, setEditSending] = useState(false);
  const confirmDialog = confirm !== null && rewindOps !== undefined && (
    <TurnConfirmDialog
      resend
      loadPlan={() => rewindOps.planForEntry(entry)}
      onCancel={() => setConfirm(null)}
      onConfirm={(restoreFiles) => {
        const run = rewindOps.resendFrom(entry, confirm.text, confirm.images, restoreFiles);
        return run.then(
          () => {
            setConfirm(null);
            setEditing(false);
          },
          () => setConfirm(null), // 错误提示归宿主;编辑卡与草稿保留
        );
      }}
    />
  );
  const copy = (): void => {
    copyText(displayMd); // P11:user md 裸文(内核渲染中立)——正文合法以 > 开头者不再误剥
  };
  const [editing, setEditing] = useState(false);
  const [editLightbox, setEditLightbox] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [draftImages, setDraftImages] = useState<string[]>([]);
  /** 附件图片入列(+面板/粘贴;上限守卫随 Chat 同款,溢出提示落编辑卡提示行) */
  const appendDraftImages = useCallback((files: File[]): void => {
    void loadImages(files).then((imgs) => {
      setDraftImages((cur) => {
        const { images: next, overflow } = appendImages(cur, imgs);
        if (overflow > 0) setEditHint(msg('chat.edit.maxImages', { n: MAX_IMAGES }));
        return next;
      });
    });
  }, []);
  const openEdit = (): void => {
    // 编辑回填重 token 化(「编辑页也保持 chip」):载入的展开档文按围栏折回
    // token+注册表记账——composer 恢复芯片态,重发经 expandRefContents(注册表兜底)展开回原形态
    setDraft(rebuildPickTokens(entry.md));
    setDraftImages(entry.images ?? []); // 编辑卡预填原条图片（随行重发/可移除）
    setEditing(true);
  };
  const sendEdit = (): void => {
    if (editSending) return;
    const text = draft.trim();
    if (text === '' && draftImages.length === 0) {
      setEditing(false); // 空文本且无图:关卡不发(现状保持;纯图允许——图片即消息)
      return;
    }
    if (rewindOps !== undefined) {
      if (rewindOps.busy()) {
        setEditHint(msg('chat.edit.runningBlocked'));
        return;
      }
      setEditHint('');
      setConfirm({ text, ...(draftImages.length > 0 ? { images: draftImages } : {}) });
      return;
    }
    const result = onSend !== undefined ? onSend(text, draftImages.length > 0 ? draftImages : undefined) : undefined;
    if (result === undefined) return; // 编辑钮仅在 onSend 在场时渲染;undefined=类型窄化空档直退
    // 成功即关卡(受理 resolve 同拍——500ms min-spin 在此退役:关卡拖延会让其它气泡 Edit
    // 可再开=双编辑卡,2026-12-26 用户报障「测试飘红」实机等价「两张编辑卡并存」);
    // 失败保卡保草稿(spec §9:提交失败草稿不丢,错误条已由 submitText 落)
    setEditSending(true);
    void result.then(
      () => { setEditSending(false); setEditing(false); },
      () => setEditSending(false),
    );
  };
  if (editing) {
    /* 「编辑页直接替换成底部输入框的样式大小」:整卡换 ComposerCard 同款壳
       (同宽同高同 max-height),/ @ $ # 触发面板与 + 附加面板全量(EditComposer);
       conn/composerEnv 缺席(测试桩/旁路面)退纯壳兜底——无面板,Esc 关卡 Enter 发送 */
    return (
      <div className="entry entry-user" data-entry-key={entry.key}>
        {editLightbox !== undefined && <ImageLightbox src={editLightbox} onClose={() => setEditLightbox(undefined)} />}
        {editHint !== '' && <div className="user-edit-hint" role="alert">{editHint}</div>}
        {conn !== undefined && conn !== null && composerEnv !== undefined ? (
          <EditComposer
            conn={conn}
            sessionId={composerEnv.sessionId}
            root={root}
            pickRelRef={composerEnv.pickRelRef}
            value={draft}
            onChange={setDraft}
            images={draftImages}
            onRemoveImage={(i) => setDraftImages((cur) => cur.filter((_, idx) => idx !== i))}
            onImageOpen={setEditLightbox}
            onAddImageFiles={appendDraftImages}
            onSend={sendEdit}
            sending={editSending}
            onCancel={() => setEditing(false)}
            onOpenFile={onOpenFile}
          />
        ) : (
          <ComposerCard
            label="edit message"
            value={draft}
            placeholder={msg('composer.edit.placeholder')}
            onChange={setDraft}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                setEditing(false);
              } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                sendEdit();
              }
            }}
            images={draftImages}
            onRemoveImage={(i) => setDraftImages((cur) => cur.filter((_, idx) => idx !== i))}
            onImageOpen={setEditLightbox}
            footRight={
              <div className="composer-pills">
                <button type="button" className="user-edit-cancel" aria-label="cancel edit" data-tip={msg('common.action.cancel')} onClick={() => setEditing(false)}>
                  <X size={16} strokeWidth={2} aria-hidden="true" />
                </button>
                <button type="button" className="send tip-right" aria-label="send edit" data-tip={`${msg('common.action.send')} · Enter`} disabled={editSending} aria-busy={editSending} onClick={sendEdit}>
                  <BusyContent busy={editSending}>
                    <ArrowUp size={16} strokeWidth={2.25} aria-hidden="true" />
                  </BusyContent>
                </button>
              </div>
            }
          />
        )}
        {confirmDialog}
      </div>
    );
  }
  return (
    <div className={`entry entry-user${insert === true ? ' entry-user-insert' : ''}${alignLeft === true ? ' entry-user-left' : ''}`} data-entry-key={entry.key}>
      {/* 跨 Sunx 来源行(「gui 显示 sunx 的用户气泡,上面 sunx 图标加名称显示,
          可点击跳转指定 sunx」):气泡仍走用户条形态,来源=图标+实例名;配了 onOpenSunx 即点击
          attachSunx 打开发送方实例(与侧栏 SUNX 行/看板卡片同链) */}
      {entry.fromSunx !== undefined && (
        <div className="user-from-sunx">
          {onOpenSunx !== undefined ? (
            <button
              type="button"
              className="user-from-sunx-btn"
              onClick={() => onOpenSunx(entry.fromSunx!.id, entry.fromSunx!.runSeq)}
            >
              {/* 图标随名称同走 accent（「这个sunx图标改回原来的蓝色」） */}
              <SunxIcon size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{entry.fromSunx.kind === 'group' ? msg('group.role.owner') : entry.fromSunx.name}</span>
            </button>
          ) : (
            <span className="user-from-sunx-btn" aria-hidden="true">
              <SunxIcon size={16} strokeWidth={1.75} />
              <span>{entry.fromSunx.kind === 'group' ? msg('group.role.owner') : entry.fromSunx.name}</span>
            </span>
          )}
          {sourceSuffix}
        </div>
      )}
      {/* 通道群聊来源章（「气泡上侧飞书图标+用户名称,不蓝色不可跳转;hover
          显示用户 id,右侧复制按钮」）:悬停面板显 id+复制,名称本身非链接 */}
      {channelFrom !== null && <ChannelFromBadge from={channelFrom.from} userId={channelFrom.userId} platform={platform} />}
      {/* 图片与气泡分离——图片条独立在气泡外(上方右对齐),纯图消息不渲染空气泡 */}
      {entry.images !== undefined && entry.images.length > 0 && (
        <UserImageStrip conn={conn} root={root} images={entry.images} onOpen={onOpenImage} />
      )}
      {displayMd.trim() !== '' && (
        <CollapsibleBubble
          text={displayMd}
          stateScope={foldScope}
          stateKey={`user-bubble:${entry.key}`}
          {...(bubbleMaxHeight !== undefined ? { maxHeight: bubbleMaxHeight } : {})}
          {...(bubbleHeader !== undefined ? { header: bubbleHeader } : {})}
          render={(md) => (
            renderBody !== undefined ? renderBody(md) : (
            /* 用户气泡不做任何 md 格式化渲染(标题/加粗/代码块/表格/链接
               一律原文)——仅 @文件 /命令 ⟦引用⟧ 特殊 token 走 chip 高亮(renderMentionSpans,
               与输入框高亮同口径);换行经 pre-wrap 保真。续:发送期展开落档的
               browser-element 全文围栏在显示侧折叠回芯片(hover 展开全文,splitBrowserFences) */
            <PlainUserText md={md} onOpenFile={onOpenFile} />
            )
          )}
        />
      )}
      <div className="user-actions">
        {entry.ts !== undefined && <span className="user-time">{messageTimeMs(entry.ts)}</span>}
        <TipButton
          className="user-action"
          tip={copied === 'ok' ? msg('common.status.copied') : copied === 'fail' ? msg('app.clipboard.notCopied') : msg('common.action.copy')}
          label="Copy"
          icon={copied === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
          onClick={copy}
        />
        {/* 编辑入口裁剪(「我自己发的插入消息也不支持编辑」):
            辅助会话正文与轮内插入档用户气泡均不给编辑——插入=运行中追加的历史,重发会打乱轮序;
            可编辑面只剩常规(非插入)用户气泡 */}
        {onSend !== undefined && sideChat !== true && insert !== true && (
          <TipButton className="user-action" tip={msg('common.action.edit')} label="Edit" icon={<PenLine size={14} strokeWidth={1.75} aria-hidden="true" />} onClick={openEdit} />
        )}
      </div>
      {confirmDialog}
    </div>
  );
});
