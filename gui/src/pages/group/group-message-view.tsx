import { Fragment, memo, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, MutableRefObject, ReactNode } from 'react';
import { CornerUpLeft, Users } from 'lucide-react';
import { msg } from '../../i18n';
import { localizeNotice } from '../../i18n-notice';
import { isGroupChatId } from '../../group-contract';
import { SunxIcon } from '../../sunx-icon';
import { RefTokenChip, hasMentionTokens, renderMentionSpans, splitBrowserFences } from '../chat/mention';
import type { EntityRef } from '../../components/entity-ref';
import { refPickLabel } from '../../ref-palette';
import type { RefEntries } from '../../ref-palette';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';
import type { SunxRoomMessage, SunxRoomPeerRef, SunxRoomTarget } from '../../connection-types';
import type { SunxGroupMemberRow } from '../../connection-types';
import { MarkdownCached, mdComponentsPlain } from '../Chat';
import { UserEntryView } from '../chat/EntryViews';

// D114 批4 拆分件（docs/TECH-DEBT-LOG.md D114；消息呈现面）：群聊页气泡/刻度/引用/目标渲染件
// 自 GroupChatPage.tsx 迁出——GroupMentions/GroupQuoteLine/GroupTarget/GroupBodySegments 四渲染件、
// groupMessageEntry/groupRailEntries 群消息→会话条目派生、displayRefNamesOn $/# id→名称显示替换、
// renderGroupHighlightOn 输入框 @ chip 高亮层、fmtTime/ALL_MENTION_TOKENS 共用小件。
// 全部纯呈现（无状态无 effect）；宿主差异面（成员表/IME 组字段/账本/跳转回调）经参数注入，
// 组件与既有测试调用面零变化（GroupChatPage 原位消费同形）。

/** 「@全体成员」令牌（「还是@全体成员？英文下？」）：插入用当前语言形
 *  （英文 @all / 中文 @全体成员）,识别同时认两种历史形（旧档/旧草稿照常命中）。 */
export const ALL_MENTION_TOKENS = ['@全体成员', '@all'] as const;
export function allMentionToken(): string {
  return msg('group.mention.allToken');
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** 群消息 @ 成员/全体 chip（「全体成员也显示成蓝色,chip 与消息上下居中对齐,
 *  左右留缝不挤」）：成员/全体同一件——图标+accent 名（.sx-group-mention inline-flex 中线对齐）；
 *  不再走 .hn-ref pill/.hn-team warn 分色。其余段交 renderMentionSpans——/命令·$成员·#团队
 *  蓝分色、⟦文本片段⟧ 芯片（hover 预览+复制）与主对话气泡同口径。
 *  「发出的 @ chip 也要支持蓝色点击跳转」：成员 chip 可点击跳成员会话
 *  （与输入框 chip 同语义;全体=无目标不跳转）。 */
export function GroupMentions({ text, mentions = [], mentionAll = false, onOpenMember }: {
  text: string;
  mentions?: SunxRoomTarget[];
  mentionAll?: boolean;
  /** 跳成员会话并按其正文定位：点击 @成员 chip = 定位目标会话里收到的这条 */
  onOpenMember?: (journalId: string, text?: string) => void;
}): JSX.Element {
  const memberTokens = new Set(mentions.map((m) => `@${m.name}`));
  const tokens = [
    ...(mentionAll ? ALL_MENTION_TOKENS.filter((tk) => text.includes(tk)) : []),
    ...memberTokens,
  ].sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return <>{renderMentionSpans(text)}</>;
  const escaped = tokens.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'g');
  return (
    <>
      {text.split(re).filter((part) => part !== '').map((part, i) => {
        if (!tokens.includes(part)) {
          // 纯文本段保持原文字面（不包 span）——气泡文字节点语义不变（选择/复制/测试锚同旧）
          return <Fragment key={i}>{hasMentionTokens(part) ? renderMentionSpans(part) : part}</Fragment>;
        }
        const isAll = (ALL_MENTION_TOKENS as readonly string[]).includes(part);
        const target = isAll ? undefined : mentions.find((m) => `@${m.name}` === part);
        const clickable = target !== undefined && onOpenMember !== undefined;
        return (
          <span
            key={i}
            className={`sx-group-mention${clickable ? ' clickable' : ''}`}
            {...(clickable ? {
              role: 'button',
              tabIndex: 0,
              onClick: (e: ReactMouseEvent) => { e.stopPropagation(); onOpenMember!(target!.id, text); },
              onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onOpenMember!(target!.id, text); } },
            } : {})}
          >
            <span className="sx-group-mention-ico" aria-hidden="true">
              {(ALL_MENTION_TOKENS as readonly string[]).includes(part) ? <Users size={14} strokeWidth={1.75} /> : <SunxIcon size={14} strokeWidth={1.75} />}
            </span>
            {/* 「英文下用一个单词标识全体成员」：气泡 chip 显示层本地化
                （EN=Everyone 单词;底层令牌与输入框 chip 恒原文——输入框高亮层有字宽对齐硬约束） */}
            {isAll ? msg('group.mention.allChip') : part.slice(1)}
          </span>
        );
      })}
    </>
  );
}

/** 引用行：复用用户气泡的既有次级文字/项目图标件；可点则跳到原气泡。
 *  常驻 1 行 sticky 钉气泡顶（不随限高滚动区滚走,灰标样式）,
 *  「跳到引用气泡」data-tip 去除。 */
export function GroupQuoteLine({ text, mentions, mentionAll, onOpen, onOpenMember }: {
  text: string;
  mentions?: SunxRoomTarget[];
  mentionAll?: boolean;
  onOpen?: () => void;
  onOpenMember?: (journalId: string, text?: string) => void;
}): JSX.Element {
  return (
    <div
      className={`sx-group-quote-line${onOpen !== undefined ? ' clickable' : ''}`}
      role={onOpen !== undefined ? 'button' : undefined}
      tabIndex={onOpen !== undefined ? 0 : undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (onOpen === undefined) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); }
      }}
    >
      <CornerUpLeft size={14} strokeWidth={1.75} aria-hidden="true" />
      <span className="sx-group-quote-text">
        <GroupMentions text={text} mentions={mentions} mentionAll={mentionAll} onOpenMember={onOpenMember} />
      </span>
    </div>
  );
}

/** 成员交互消息：成员→成员的私信镜像（kind='peer' 且 to 指向成员而非群主）。
 *  群主消息、成员回群主（to.kind='group'/grp_ id）与命令回执不属于成员交互。 */
export function isMemberInteractionMessage(m: SunxRoomMessage): boolean {
  if (m.kind !== 'peer' || m.to === undefined) return false;
  return m.to.kind !== 'group' && !isGroupChatId(m.to.id);
}

/** 成员消息来源行的「发送给」后缀：目标=群主用既有 SUNX badge，目标=成员用既有 Sunx 名称件。 */
export function GroupTarget({ target, onOpenMember, text }: {
  target: SunxRoomPeerRef;
  onOpenMember: (journalId: string, text?: string) => void;
  /** 成员消息正文：点击发送给目标 → 目标会话按此正文定位收到的消息 */
  text?: string;
}): JSX.Element {
  const isGroup = target.kind === 'group' || isGroupChatId(target.id);
  return (
    <>
      <span>{msg('group.target.to')}</span>
      {isGroup ? (
        <span className="sx-sunx-badge">{msg('group.role.owner')}</span>
      ) : (
        <button type="button" className="user-from-sunx-btn" onClick={() => onOpenMember(target.id, text)}>
          <SunxIcon size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{target.name}</span>
        </button>
      )}
    </>
  );
}

/** 气泡段渲染（「文本片段还是没有 chip 显示」）：发送期展开落档的
 *  body-snippet/text-selection 全文围栏在显示侧折回 ⟦token⟧ 芯片（splitBrowserFences,
 *  主对话用户气泡同手法）,文本段交 GroupMentions（@chip+其余 token 着色）。 */
export function GroupBodySegments({ md, mentions = [], mentionAll = false, onOpenMember }: {
  md: string;
  mentions?: SunxRoomTarget[];
  mentionAll?: boolean;
  onOpenMember: (journalId: string, text?: string) => void;
}): JSX.Element {
  return (
    <>
      {splitBrowserFences(md).map((seg, i) => (
        'fence' in seg ? (
          <RefTokenChip key={i} inner={seg.label} isTerm={seg.kind === 'text-selection'} content={seg.fence} />
        ) : (
          <GroupMentions key={i} text={seg.text} mentions={mentions} mentionAll={mentionAll} onOpenMember={onOpenMember} />
        )
      ))}
    </>
  );
}

/** 群消息 → 会话 ChatEntry（样式重做）：主人/成员都走 UserEntryView 用户气泡；
 *  成员来源由 fromSunx 归因行承载（与跨 Sunx 消息同一件），正文/回执/回复走扩展槽。 */
export function groupMessageEntry(m: SunxRoomMessage): ChatEntry {
  return {
    key: m.id,
    kind: 'user',
    md: m.text,
    ts: m.ts,
    ...(m.images !== undefined && m.images.length > 0 ? { images: m.images } : {}),
    ...(m.kind !== 'human' || m.from.kind === 'sunx'
      // runSeq 随归因行（「群聊点击 sunx 跳转后定位到发/收消息位置」）：
      // UserEntryView 来源行点击回传 (id, runSeq)→openSunxPeerStable 定位该轮
      ? { fromSunx: { id: m.from.id, name: m.from.name, ...(m.from.runSeq !== undefined ? { runSeq: m.from.runSeq } : {}) } }
      : {}),
  };
}

/** 刻度条目（「只要右侧群主气泡;亮色显示群主消息,暗色显示回复的第一条消息」）：
 *  刻度=仅群主消息（groupMessageEntry kind='user'）;紧随其后的第一条成员消息转 kind='assistant' 作回复
 *  预览（ChatRail 预览卡:亮行=pv-user 群主,暗行=pv-reply 回复首条）,后续成员消息不入刻度;
 *  DOM 锚 data-entry-key=m.id 同源,回复条锚=该成员气泡自身。 */
export function groupRailEntries(messages: SunxRoomMessage[]): ChatEntry[] {
  const out: ChatEntry[] = [];
  let replyTaken = false;
  for (const m of messages) {
    const fromMember = m.kind !== 'human' || m.from.kind === 'sunx';
    if (fromMember) {
      if (!replyTaken) {
        out.push({ ...groupMessageEntry(m), kind: 'assistant' });
        replyTaken = true;
      }
      continue;
    }
    replyTaken = false;
    out.push(groupMessageEntry(m));
  }
  return out;
}

/** $/# id→名称 显示替换（「用户气泡显示的也是 id?」）：气泡显示层按目录把
 *  id 形态换成名称（发送仍是 id,模型契约不变）;长 id 先换防前缀吞并（expandRefNames 同式）。 */
export function displayRefNamesOn(md: string, refEntries: RefEntries): string {
  let out = md;
  const subs = [
    ...refEntries.agents.map((a) => ({ sym: '$', id: a.id, label: refPickLabel(a) })),
    ...refEntries.teams.map((g) => ({ sym: '#', id: g.id, label: refPickLabel(g) })),
  ].filter((x) => x.label !== x.id).sort((x, y) => y.id.length - x.id.length);
  for (const x of subs) out = out.split(`${x.sym}${x.id}`).join(`${x.sym}${x.label}`);
  return out;
}

/** 输入框高亮层（chip+补全+守卫适配）：群 @成员/
 *  @全体成员 令牌按主对话 file 芯片同手法（原文 @ 透明保字宽,图标绝对定位落 @ 位）；其余段交
 *  主对话 renderMentionSpans(composer 形态)。五轮两处升级——①IME 组字段交叠的 chip 压平为
 *  普通段（textarea 恒透明,组字串由叠层绘制,芯片不再随组字消失）；②成员 chip 可点击跳成员
 *  会话（@全体成员 无跳转面,点击无害）。纯文本段不包 span（层与 textarea 同为逐字排版）。
 *  宿主差异面经 opts 注入：成员表/IME 组字段/片段私有账本/跳成员会话回调。 */
export function renderGroupHighlightOn(text: string, opts: {
  members: SunxGroupMemberRow[];
  compRange: { start: number; end: number } | null;
  refLedger: Map<string, string>;
  entityRefs?: ReadonlyMap<string, EntityRef>;
  onOpenMember: (journalId: string, text?: string) => void;
}): ReactNode {
  const { members, compRange, refLedger, entityRefs, onOpenMember } = opts;
  const rest = (seg: string, key: React.Key, overlap: boolean): ReactNode => (
    <Fragment key={key}>{!overlap && hasMentionTokens(seg) ? renderMentionSpans(seg, undefined, refLedger, undefined, true, compRange, entityRefs) : seg}</Fragment>
  );
  const presentAll = ALL_MENTION_TOKENS.filter((tk) => text.includes(tk));
  const tokens = [...presentAll, ...members.map((m) => `@${m.name}`)]
    .sort((a, b) => b.length - a.length);
  if (tokens.length === 0) {
    return hasMentionTokens(text) ? renderMentionSpans(text, undefined, refLedger, undefined, true, compRange, entityRefs) : undefined;
  }
  const escaped = tokens.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'g'));
  if (!parts.some((p) => tokens.includes(p))) {
    return hasMentionTokens(text) ? renderMentionSpans(text, undefined, refLedger, undefined, true, compRange, entityRefs) : undefined;
  }
  let off = 0;
  return parts.map((part, i) => {
    const start = off;
    off += part.length;
    const overlap = compRange !== null && start < compRange.end && off > compRange.start;
    if (tokens.includes(part) && !overlap) {
      const isAll = (ALL_MENTION_TOKENS as readonly string[]).includes(part);
      const member = isAll ? undefined : members.find((m) => `@${m.name}` === part);
      return (
        <span
          key={i}
          className={`hn hn-file${member !== undefined ? ' sx-group-chip-link' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            if (member !== undefined) onOpenMember(member.id);
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <span className="hn-file-ico" aria-hidden="true">
            {(ALL_MENTION_TOKENS as readonly string[]).includes(part) ? <Users size={14} strokeWidth={1.75} /> : <SunxIcon size={14} strokeWidth={1.75} />}
          </span>
          <span className="hn-file-at" aria-hidden="true">@</span>
          {part.slice(1)}
        </span>
      );
    }
    return rest(part, i, overlap);
  });
}

/** 群消息行:memo 行件——宿主页每渲染(每键/轮询 tick/弹层开合)都重跑,行装配若留在宿主会以
 *  逐渲染换新的 props 身份击穿 UserEntryView memo、气泡整表逐拍重渲。行件把装配收进行内,
 *  判等只看 (msg, quoted, active, refEntries, conn)——消息对象身份由 mergeMessages 增量合并
 *  保稳,未变行整体 bail-out;回调经 propsRef 取最新(App 侧身份漂移不破 memo,事件时点语义
 *  不陈旧,MessageList 同手法) */
export const GroupMessageRow = memo(function GroupMessageRow({ msg, quoted, active, refEntries, conn, nodeBySeq, onOpenMember, onOpenImage, onOpenSunx, revealSeq, onRowEl }: {
  msg: SunxRoomMessage;
  /** 被引用消息（replyTo 命中已加载窗口才有;仅作 mentions/seq 读取,身份稳定） */
  quoted: SunxRoomMessage | undefined;
  active: boolean;
  refEntries: RefEntries;
  conn: Connection;
  nodeBySeq: MutableRefObject<Map<number, HTMLDivElement>>;
  onOpenMember: (journalId: string, runSeq?: number, text?: string) => void;
  onOpenImage: (src: string) => void;
  onOpenSunx: (journalId: string, runSeq?: number) => void;
  revealSeq: (seq: number) => Promise<void>;
  /** 行元素登记(虚拟窗 RO/补挂寻址表;宿主侧 useCallback 恒稳,判等面不列) */
  onRowEl?: (seq: number, el: HTMLDivElement | null) => void;
}): JSX.Element {
  const propsRef = useRef({ onOpenMember, onOpenImage, onOpenSunx, revealSeq, refEntries, nodeBySeq, onRowEl });
  propsRef.current = { onOpenMember, onOpenImage, onOpenSunx, revealSeq, refEntries, nodeBySeq, onRowEl };
  /** 稳定 ref 回调(seq 行内恒定):挂载登记 nodeBySeq+onRowEl,卸载反登记——身份恒定避免每渲染 detach/reattach */
  const seqRef = useRef(msg.seq);
  seqRef.current = msg.seq;
  const refCb = useRef((el: HTMLDivElement | null): void => {
    const seq = seqRef.current;
    if (el !== null) {
      propsRef.current.nodeBySeq.current.set(seq, el);
      propsRef.current.onRowEl?.(seq, el);
    } else {
      propsRef.current.nodeBySeq.current.delete(seq);
      propsRef.current.onRowEl?.(seq, null);
    }
  }).current;
  /** 命令回执也来自成员（kind='command'），不能按 human/peer 二分——来源为 sunx 即左侧。 */
  const fromMember = msg.kind !== 'human' || msg.from.kind === 'sunx';
  const quote = msg.replyPreview;
  const quoteNode = quote !== undefined ? (
    <GroupQuoteLine
      text={quote.text}
      mentions={quoted?.mentions}
      mentionAll={quoted?.mentionAll === true}
      onOpen={quoted?.seq !== undefined ? () => { void propsRef.current.revealSeq(quoted.seq!); } : undefined}
      onOpenMember={(jid, txt) => propsRef.current.onOpenMember(jid, undefined, txt)}
    />
  ) : null;
  const body = fromMember
    ? (md: string) => (
      <div className="entry-md">
        <div className="entry-md-body">
          {/* 成员回执/系统行随 GUI 语言渲染：localizeNotice 旁车优先（群控制回执行携 i18n）/legacy 兜底 */}
          <MarkdownCached md={localizeNotice(md, msg.i18n)} components={mdComponentsPlain} />
        </div>
      </div>
    )
    : (md: string) => (
      <div className="user-md-plain">
        {/* 围栏折回芯片 + $/# id→名称 显示替换 */}
        <GroupBodySegments md={displayRefNamesOn(md, propsRef.current.refEntries)} mentions={msg.mentions} mentionAll={msg.mentionAll === true} onOpenMember={(jid, txt) => propsRef.current.onOpenMember(jid, undefined, txt)} />
      </div>
    );
  return (
    <div
      className={`chat-unit sx-group-msg${active ? ' jump-hl' : ''}`}
      data-seq={msg.seq}
      ref={refCb}
    >
      {/* 引用区固定槽：渲染在气泡顶缘、滚动区之外——弧度随泡、滚动条不进入 */}
      <UserEntryView
        entry={groupMessageEntry(msg)}
        conn={conn}
        alignLeft={fromMember}
        {...(fromMember ? { bubbleMaxHeight: 480 } : {})}
        {...(quoteNode !== null ? { bubbleHeader: quoteNode } : {})}
        onOpenImage={(src) => propsRef.current.onOpenImage(src)}
        onOpenSunx={(journalId, runSeq) => propsRef.current.onOpenSunx(journalId, runSeq)}
        renderBody={body}
        sourceSuffix={fromMember && msg.to !== undefined ? (
          <GroupTarget target={msg.to} onOpenMember={(jid, txt) => propsRef.current.onOpenMember(jid, undefined, txt)} text={msg.text} />
        ) : undefined}
      />
    </div>
  );
}, (a, b) => a.msg === b.msg && a.quoted === b.quoted && a.active === b.active && a.refEntries === b.refEntries && a.conn === b.conn);
