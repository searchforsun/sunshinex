// 跨 Sunx 对等消息宿主实现（两个工具实现 sunx 之间的聊天；只投活实例）：
// 活实例=daemon 会话表里 attachedJournalId 命中的运行时（未在座=不可达，不 attach——裁定只投活实例）。
// 枚举数据源=域容器（sunxContainerDir/<jid>/data listSessions + 旁车 meta 的 charterText/root/活动），
// 与 GET /sunx/sessions 同底座；行内容原样（名称/品性零翻译——用户裁定「内容是什么就是什么」）。
// 投递=对方视角的**用户消息**语义（用户气泡直接入队）：idle→submitExternal（回显帧+起轮），
// running→steer（排队，轮收束补跑）；来源归因 fromSunx 由本层按 caller 会话补全（工具壳不持身份）。
// 三道护栏（限流/连环深度检测/排队重复检测——提示随工具回执透出）：
// 发送方滑动窗限流（RateGuard）、目标方连环深度上限拒发（peerTurnDepth——多方环上任一节点到
// 顶即断链）、排队重复拒发+队列深度随回执透出（queuedAhead——异步排队实时性可见）。
// 限流上限/连环深度上限/重复拦截开关可按群配置（SunxGroupRecord.peer*，缺省 5/8/true）。
import { readSessionMeta } from '../session/journal';
import type { SteerItem } from '../session/kernel';
import type { SunxPeerInfo, SunxPeerSendResult } from '../harness/tools/sunx-peer-tools';
import type { SunxPeerRef } from '../types';
import { DEFAULT_GROUP_ID, SUNX_GROUP_OWNER_NAME, appendRoomPeer, effectiveGroupIdOf, groupById, inferQuote, lastMessageAt, liveByJournal, scanSunxContainerSessions } from './sunx-groups';
import type { RateGuard } from '../rate-guard';

/** 连环深度缺省上限：目标连续由对等消息触发的轮数到顶即拒收——发送方工具
 *  收到可读错误自然停链。与 WakeController maxChain=10 同量级（单节点自主活动人感安全水位）；
 *  可按群配置覆盖（SunxGroupRecord.peerLoopDepthCap，0=不限制） */
export const DEFAULT_PEER_LOOP_DEPTH_CAP = 8;

/** 会话表最小结构面（daemon Map 直引用；测试注入轻量桩） */
export interface PeersSessionLike {
  readonly attachedJournalId: string | undefined;
  readonly sessionKind: string | undefined;
  readonly sunxName: string | undefined;
  readonly root: string;
  /** 域目录外窥（SessionRuntime.dataDir 同形）——旁车 meta 读面（名称/品行归因）寻址 */
  readonly dataDir: string;
  status(): string;
  /** 在飞轮次锚（kernel run 条目 seq；空闲=-1——随归因下行,GUI 点击归因行据此定位发送轮） */
  openRunSeq(): number;
  pendingSnapshot(): ReadonlyArray<unknown>;
  /** 对等连环深度（连续对等触发轮数——循环检测判据；语义见 SessionRuntime 字段注） */
  peerTurnDepth(): number;
  /** steer 排队非破坏快照（重复检测+queuedAhead 计数数据源） */
  steerQueueItems(): ReadonlyArray<SteerItem>;
  submitExternal(text: string, images?: string[], fromSunx?: SunxPeerRef): { ok: boolean; status?: number };
  steer(text: string, images?: string[], fromSunx?: SunxPeerRef): void;
}

/** 会话显示名（创建名优先；重启重开壳 sessionName 由 meta.title 铸，同源） */
function displayName(s: PeersSessionLike | undefined, dataDir: string | undefined, jid: string | undefined): string {
  if (s?.sunxName !== undefined && s.sunxName !== '') return s.sunxName;
  if (dataDir !== undefined && jid !== undefined) {
    const t = readSessionMeta(dataDir, jid).title;
    if (t !== undefined && t !== '') return t;
  }
  return 'Sunx';
}

/** caller 会话归因：journalId 未铸（首轮前）时该会话还发不出对等消息——返回 undefined 即拒绝。
 *  runSeq=此刻在飞轮次锚（发送动作所在轮次——接收方点击归因行定位到该轮） */
function callerRef(sessions: ReadonlyMap<string, PeersSessionLike>, callerId: string): SunxPeerRef | undefined {
  const s = sessions.get(callerId);
  const jid = s?.attachedJournalId;
  if (s === undefined || jid === undefined || jid === '') return undefined;
  const runSeq = s.openRunSeq();
  return { id: jid, name: displayName(s, s.dataDir, jid), ...(runSeq > 0 ? { runSeq } : {}) };
}

/** caller 所属群（meta.groupId ?? 默认群）——同群被发现/投递的作用域键 */
function callerGroup(sessions: ReadonlyMap<string, PeersSessionLike>, callerId: string): string {
  const s = sessions.get(callerId);
  const jid = s?.attachedJournalId;
  if (s !== undefined && jid !== undefined && jid !== '') {
    const g = readSessionMeta(s.dataDir, jid).groupId;
    if (g !== undefined && g !== '') return g;
  }
  return DEFAULT_GROUP_ID;
}

/**
 * 实例枚举（同群；排己；归档不列）：域容器逐域 listSessions（行形=id/title/firstUser/updatedAt/archived/
 * root/runs/steps）+ 旁车 charterText + 群归属。**存在即列**——GUI SUNX 分组可见面=未归档存在实例面，
 * 枚举与之同口径（GUI 可见面=活实例）；在座与否只作状态标注（running/idle/
 * not open），未在座实例投递时自动 attach（见 deliver 的 ensureLive 缝）——不再以「有运行时」为列/投条件。
 * 群组规格：只列 caller 同群成员；置首一行群目标（kind='group'，id=群 id），成员回群主
 * 即发到这一行。跨群成员不列（作用域隔离）。
 */
export function listSunxPeers(sessions: ReadonlyMap<string, PeersSessionLike>, callerId: string): SunxPeerInfo[] {
  const caller = sessions.get(callerId);
  const callerJournal = caller?.attachedJournalId;
  const groupId = callerGroup(sessions, callerId);
  const live = liveByJournal(sessions);
  const out: SunxPeerInfo[] = [];
  let memberCount = 0;
  for (const { r, meta } of scanSunxContainerSessions()) {
    if (r.archived === true) continue; // 归档实例不列/不计数（同分组口径）
    if (effectiveGroupIdOf(meta) !== groupId) continue; // 跨群不列
    memberCount += 1;
    if (r.id === callerJournal) continue; // 排己（计数仍含己）
    const rt = live.get(r.id);
    const name = r.title ?? meta.title ?? r.firstUser ?? 'Sunx';
    const charter = meta.charterText ?? undefined;
    out.push({
      id: r.id,
      name,
      running: rt !== undefined && rt.status() !== 'idle',
      live: rt !== undefined,
      awaiting: rt !== undefined && rt.pendingSnapshot().length > 0,
      root: r.root ?? meta.root ?? '',
      updatedAt: r.updatedAt,
      ...(r.runs !== undefined ? { runs: r.runs } : {}),
      ...(r.steps !== undefined ? { steps: r.steps } : {}),
      ...(charter !== undefined && charter !== '' ? { charter } : {}),
    });
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  const group = groupById(groupId);
  out.unshift({
    id: groupId,
    name: group?.name ?? groupId,
    running: false,
    live: true,
    awaiting: false,
    root: '',
    updatedAt: lastMessageAt(groupId) ?? group?.createdAt ?? Date.now(),
    kind: 'group',
    memberCount,
  });
  return out;
}

/** 目标投递核心（不写房间）：解析/attach 目标、群/归档校验、用户消息语义。工具路径与群主 fan-out
 *  共用；quote 仅供群主显式引用时把引用块放进目标成员的消息正文。护栏：连环深度上限拒发（防两方
 *  乒乓与多方环）+ 排队重复拒发 + queuedAhead 随回执透出（异步排队实时性可见）。 */
export function deliverToTarget(
  sessions: ReadonlyMap<string, PeersSessionLike>,
  from: SunxPeerRef,
  to: string,
  text: string,
  opts?: {
    ensureLive?: (journalId: string) => boolean;
    groupId?: string;
    quote?: { name: string; text: string };
    /** 随行图片（群主 fan-out；工具消息暂无图片）：dataURL 列，原样进目标用户消息 */
    images?: string[];
    /** 要求实时送达：目标忙或有排队即强制阻断，回执带排队元数据
     *  （条数/来源方名单/其中己方条数——**不含内容**：其他 Sunx 的消息内容是它们与目标的
     *  对话，第三方发送方不可见；内容披露面=目标会话的队列 chips，用户永远可见） */
    realtime?: boolean;
  },
): SunxPeerSendResult {
  let target = liveByJournal(sessions).get(to);
  if (target === undefined) {
    // 存在但未打开（GUI 分组可见面）：attach 开座后投递（与侧栏行点击同一重开链）
    if (opts?.ensureLive !== undefined && opts.ensureLive(to)) target = liveByJournal(sessions).get(to);
    if (target === undefined) {
      return { ok: false, error: `cannot send_sunx_messages to ${to}: unknown or not openable Sunx instance (see list_sunx_peers)` };
    }
  }
  if (target.sessionKind !== 'sunx') {
    return { ok: false, error: `cannot send_sunx_messages to ${to}: not a Sunx session` };
  }
  const meta = readSessionMeta(target.dataDir, to);
  if (meta.archived === true) {
    return { ok: false, error: `cannot send_sunx_messages to ${to}: archived Sunx instance` };
  }
  if (opts?.groupId !== undefined) {
    const targetGroup = meta.groupId !== undefined && meta.groupId !== '' ? meta.groupId : DEFAULT_GROUP_ID;
    if (targetGroup !== opts.groupId) {
      return { ok: false, error: `cannot send_sunx_messages to ${to}: not in your group (see list_sunx_peers)` };
    }
  }
  const groupConfig = groupById(opts?.groupId ?? effectiveGroupIdOf(meta));
  const name = displayName(target, target.dataDir, to);
  if (target.pendingSnapshot().length > 0) {
    return { ok: false, error: `cannot deliver to ${name}: awaiting input - answer its question in its session first` };
  }
  // 循环检测闸：目标连续对等触发轮数到顶即拒收——错误回发送方工具（模型面
  // 可读），环在首个到顶节点关门。多方环/两方乒乓/级联同式覆盖（每节点深度都在涨）；
  // 上限按群配置覆盖（缺省 8，0=不限制）
  const loopCap = groupConfig?.peerLoopDepthCap ?? DEFAULT_PEER_LOOP_DEPTH_CAP;
  if (loopCap > 0 && target.peerTurnDepth() >= loopCap) {
    return {
      ok: false,
      error: `cannot deliver to ${name}: peer loop guard hit (${loopCap}+ peer-triggered turns in a row without user input, it stopped accepting peer messages) - do not keep messaging; summarize the state and report to the user, or send to the group id (owner channel) instead`,
    };
  }
  const quoteLine = opts?.quote !== undefined ? `> [${opts.quote.name}] ${opts.quote.text}\n` : '';
  // 回信提示行随正文进模型上下文（恒英文，§14）。真值按来源分形：对等消息来自另一 Sunx 实例
  // （非用户）；群主投递恰是用户经群房间的发言（「From another Sunx, not from the user」对其为假，
  // 续轮十二勘正——对等形措辞逐字保持，GUI 剥显正则双形同钉）。
  const hint = from.kind === 'group'
    ? `(From the group owner via the group room, not typed directly in your session. Reply to the owner with send_sunx_messages, to="${from.id}".)`
    : `(From another Sunx, not from the user. Reply to that Sunx with send_sunx_messages, to="${from.id}".)`;
  const body = `[fromSunx: ${from.name} (${from.id})] ${quoteLine}${text}\n\n${hint}`;
  // 排队可见性（相关消息在排队→工具回执提示）：完全同文重复（同发送方
  // +同正文）已在队=拒发（重发不会加速处理——确定性防重）；其余情形队列深度随回执透出
  const queuedItems = target.steerQueueItems();
  // 实时闸（实时=有排队即强制阻断,回执只带排队元数据）：忙或有排队即拒，
  // 元数据出队——条数/来源方名单/己方条数，零内容（隔离口径：其他 Sunx 与目标之间的对话内容
  // 对第三方发送方不可见；内容披露面=目标会话队列 chips，用户永远可见）
  if (opts?.realtime === true && (target.status() !== 'idle' || queuedItems.length > 0)) {
    const senders = [...new Set(queuedItems.map((it) => it.fromSunx?.name).filter((n): n is string => n !== undefined && n !== ''))];
    const mine = queuedItems.filter((it) => it.fromSunx?.id === from.id).length;
    const meta = queuedItems.length > 0
      ? ` (${queuedItems.length} queued, senders: ${senders.length > 0 ? senders.join(', ') : '(peer replies in flight)'}${mine > 0 ? `, ${mine} of them yours` : ''}; message content not exposed)`
      : ' (a run is in flight)';
    return {
      ok: false,
      error: `cannot deliver to ${name} in realtime${meta} - send again without realtime=true to queue for later delivery, or retry when it is idle`,
    };
  }
  const duplicateGuard = groupConfig?.peerDuplicateGuard !== false;
  if (duplicateGuard && queuedItems.some((it) => it.fromSunx?.id === from.id && it.text === body)) {
    return { ok: false, error: `an identical message from you is already queued at ${name} - it will be processed when its current run ends; do not resend` };
  }
  if (target.status() === 'idle') {
    const r = target.submitExternal(body, opts?.images, from);
    if (r.ok) return { ok: true, name, queued: false };
    // 受理竞态（idle→running 间隙）：回退入队（channels router 409 回退 steer 同口径）
    if (r.status === 409) {
      target.steer(body, opts?.images, from);
      return { ok: true, name, queued: true, queuedAhead: queuedItems.length };
    }
    return { ok: false, error: `cannot deliver to ${name}: submit rejected` };
  }
  target.steer(body, opts?.images, from);
  return { ok: true, name, queued: true, queuedAhead: queuedItems.length };
}

/** 投递（群作用域；归因按 caller 会话补全后随 submit/steer 落链）：
 *  - 目标=本群群 id → 写房间 peer（回复群主），不 attach 任何会话；回执 kind='group'
 *  - 目标=同群成员（含未在座可 attach 的实例）→ 现有 idle/running/409 用户消息语义；成功后房间镜像
 *  - 跨群/归档/未知/自己 → 英文可读错误
 *  - 注入 md = 来源前缀 + 正文 + 回答提示行（回答提示随消息正文进模型面：
 *    回答提示随消息正文进模型面，不再只靠工具描述；提示行恒英文——进模型上下文的文案恒英文
 *    单语——进模型上下文的文案恒英文纪律；GUI 显示侧前缀与提示行同剥，用户只看到正文） */
export function deliverSunxPeerMessage(
  sessions: ReadonlyMap<string, PeersSessionLike>,
  callerId: string,
  to: string,
  text: string,
  /** 在座化缝（daemon 注入 attachSunxIn 薄委托）：目标存在但未打开→attach 后投递（与点侧栏行同链）。
   *  缺席（测试/CLI）=未在座即拒 */
  opts?: {
    ensureLive?: (journalId: string) => boolean;
    /** 发送方滑动窗限流闸（daemon 注入 RateGuard 单实例）：超窗返回错误文案不投递；
     *  缺席（测试）=不限流。上限按发送者所属群的 peerRateLimitPerMinute 覆盖（缺省 5/分，0=不限流）；
     *  群目标（房间回写）恒豁免——止损汇报面 */
    rateGuard?: RateGuard;
    /** 要求实时送达（工具 realtime=true 透传）：目标忙/有排队即强制阻断并回排队元数据；
     *  群目标（房间回写）天然即时，忽略此旗 */
    realtime?: boolean;
  },
): SunxPeerSendResult {
  const from = callerRef(sessions, callerId);
  if (from === undefined) return { ok: false, error: 'caller session has no journal yet - cannot send_sunx_messages before your first run' };
  if (to === from.id) return { ok: false, error: 'cannot send_sunx_messages to yourself' };
  const groupId = callerGroup(sessions, callerId);

  // 群目标（回群主）：群 id 必须=caller 自己的群；只写房间，不投任何会话。
  // **不限流**（止损面恒畅——限流期仍可发送给用户或群主）：房间回写=止损汇报通道，
  // 限流拦截期间必须保持畅通（零模型调用的廉价写,环风险为零——房间消息不触发任何轮）
  if (to.startsWith('grp_')) {
    if (to !== groupId) return { ok: false, error: `cannot send_sunx_messages to ${to}: not your group` };
    const group = groupById(to);
    if (group === undefined) return { ok: false, error: `cannot send_sunx_messages to ${to}: unknown group` };
    const quote = inferQuote(groupId, from.id);
    appendRoomPeer(groupId, {
      from,
      to: { id: groupId, name: SUNX_GROUP_OWNER_NAME, kind: 'group' },
      text,
      ...(quote !== undefined ? quote : {}),
    });
    return { ok: true, name: group.name, queued: false, kind: 'group' };
  }

  // 发送方限流闸（仅拦实例间互发——群主通道已在上方先行放行）：窗口上限按所属群配置覆盖
  // （缺省 5/分，0=不限流），发送方键含群 id 隔离不同群的计数；超限即拒（错误模型面可读，
  // escapeHint 指明逃生通道=用户会话答复或群主房间，止损路径永远畅通）
  const rateLimit = groupById(groupId)?.peerRateLimitPerMinute;
  const rateError = opts?.rateGuard?.check(
    `${groupId}\u0000${from.id}`,
    'report to the user by ending your turn with a summary, or send to the group id (owner channel, not rate limited)',
    rateLimit !== undefined ? { maxPerWindow: rateLimit } : undefined,
  );
  if (rateError !== undefined) return { ok: false, error: rateError };

  const r = deliverToTarget(sessions, from, to, text, { ...(opts ?? {}), groupId });
  if (!r.ok) return r;
  const quote = inferQuote(groupId, from.id, to);
  appendRoomPeer(groupId, {
    from,
    to: { id: to, name: r.name, kind: 'sunx' },
    text,
    ...(quote !== undefined ? quote : {}),
  });
  return r;
}
