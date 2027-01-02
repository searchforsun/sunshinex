// Sunx 群组（群组规格）：群存储 + 默认群 + 房间日志。本模块只做持久化与房间折叠，
// 不认 daemon 会话表；投递/命令执行经 deps 注入（daemon 接线），避免与 sunx-peers 形成环。
// 群目录：`<sunx 容器>-groups/`（跟随 SUNSHINEX_SUNX_DIR），groups.json + `<gid>/room.jsonl`。
import * as fs from 'node:fs';
import * as path from 'node:path';
import { sunxContainerDir, sunxGroupsDir } from '../config/data-dir';
import { newId } from '../ids';
import { listSessions, readSessionMeta } from '../session/journal';
import type { I18nSidecar, SunxPeerRef } from '../types';
import { COMMAND_SUPPORT, commandLineFromProtocol } from './session-commands';
import { parseImagesParam } from '../images';

/** 默认群 id（存量实例无 meta.groupId 的读取兜底；不可删除，可改名） */
export const DEFAULT_GROUP_ID = 'grp_default';
/** 默认群名（GUI 对未改名默认群走 msg('schedule.field.defaultGroup')，改名后以存储名为准） */
const DEFAULT_GROUP_NAME = '默认群组';
/** 群主虚拟身份 wire 标签（单一来源：群主发送准备/群房间 peer 行/群详情载荷三写点同源）。
 *  恒英文单语：该名随投递前缀 `[fromSunx: …]` 与引用行 `> […]` 进成员会话模型链（§14 提示词面）；
 *  GUI 显示侧按 kind='group' 映射词库 group.role.owner（双语），不读此名 */
export const SUNX_GROUP_OWNER_NAME = 'group owner';

export interface SunxGroupRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt?: number;
  /** 群聊级成员私信限流上限（条/分钟，0=不限流；缺省 5=RateGuard 缺省）——
   *  仅拦同群实例间互发，群主房间通道/用户会话回复恒豁免；由群聊页 ⋯「群聊设置」读写 */
  peerRateLimitPerMinute?: number;
  /** 群聊级连续对等轮数上限（0=不限制；缺省 8=PEER_LOOP_DEPTH_CAP）——目标连续由对等消息
   *  触发的轮数到顶拒收（循环检测） */
  peerLoopDepthCap?: number;
  /** 群聊级排队重复消息拦截（缺省 true；false=同文重复不再拒发） */
  peerDuplicateGuard?: boolean;
  /** 群聊页隐藏成员交互消息（成员↔成员私信镜像；缺省 false=显示。群主消息与成员回群主不变） */
  hideMemberInteractions?: boolean;
}

interface GroupsFile {
  version: 1;
  groups: SunxGroupRecord[];
}

function groupsFile(): string {
  return path.join(sunxGroupsDir(), 'groups.json');
}

/** 群 id（前缀_UUIDv4 规范）：`grp_` + UUID v4;
 *  与会话 `sess_` 前缀不撞,`grp_default` 保留字面缺省群不变 */
function mintGroupId(existing: ReadonlySet<string>): string {
  for (;;) {
    const id = newId('grp');
    if (!existing.has(id)) return id;
  }
}

function isGroupRecord(v: unknown): v is SunxGroupRecord {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.id === 'string' && r.id !== '' && typeof r.name === 'string' && r.name !== '' && typeof r.createdAt === 'number';
}

/** 读 groups.json：缺失/坏档=补种默认群并落盘（惰性补种；读面也会写一次，保证 GUI 首拉有稳定 id） */
function readGroups(): GroupsFile {
  let file: GroupsFile;
  try {
    const raw = JSON.parse(fs.readFileSync(groupsFile(), 'utf8')) as Partial<GroupsFile>;
    const groups = Array.isArray(raw.groups) ? raw.groups.filter(isGroupRecord) : [];
    file = { version: 1, groups };
  } catch {
    file = { version: 1, groups: [] };
  }
  let changed = false;
  if (!file.groups.some((g) => g.id === DEFAULT_GROUP_ID)) {
    file.groups.unshift({ id: DEFAULT_GROUP_ID, name: DEFAULT_GROUP_NAME, createdAt: Date.now() });
    changed = true;
  }
  if (changed) writeGroups(file);
  return file;
}

/** 原子写（tmp + rename；daemon 单写者） */
function writeGroups(file: GroupsFile): void {
  fs.mkdirSync(sunxGroupsDir(), { recursive: true });
  const tmp = groupsFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(file), 'utf8');
  fs.renameSync(tmp, groupsFile());
}

function normalizeName(name: string): string | undefined {
  const n = name.trim();
  return n.length >= 1 && n.length <= 60 ? n : undefined;
}

/** 群聊级数值控制校验：非负整数且 ≤1000（缺省不落键；0 语义由各字段定义） */
function normalizePeerNumericLimit(value: number, field: string): string | undefined {
  if (!Number.isInteger(value) || value < 0 || value > 1000) {
    return `${field} must be an integer between 0 and 1000`;
  }
  return undefined;
}

/** 群记录局部更新（名字/交互控制配置，单次读改写落盘）：校验先行，任一项非法整笔拒绝不落盘 */
export interface SunxGroupPatch {
  name?: string;
  /** 限流上限（条/分钟）；null=清除覆盖回缺省 */
  peerRateLimitPerMinute?: number | null;
  /** 连续对等轮数上限；null=清除覆盖回缺省 */
  peerLoopDepthCap?: number | null;
  /** 排队重复消息拦截开关 */
  peerDuplicateGuard?: boolean;
  hideMemberInteractions?: boolean;
}

export function updateGroup(
  id: string,
  patch: SunxGroupPatch,
): { ok: true; group: SunxGroupRecord } | { ok: false; error: string } {
  const nextName = patch.name !== undefined ? normalizeName(patch.name) : undefined;
  if (patch.name !== undefined && nextName === undefined) {
    return { ok: false, error: 'group name must be 1-60 chars' };
  }
  if (patch.peerRateLimitPerMinute !== undefined && patch.peerRateLimitPerMinute !== null) {
    const err = normalizePeerNumericLimit(patch.peerRateLimitPerMinute, 'peerRateLimitPerMinute');
    if (err !== undefined) return { ok: false, error: err };
  }
  if (patch.peerLoopDepthCap !== undefined && patch.peerLoopDepthCap !== null) {
    const err = normalizePeerNumericLimit(patch.peerLoopDepthCap, 'peerLoopDepthCap');
    if (err !== undefined) return { ok: false, error: err };
  }
  if (patch.peerDuplicateGuard !== undefined && typeof patch.peerDuplicateGuard !== 'boolean') {
    return { ok: false, error: 'peerDuplicateGuard must be a boolean' };
  }
  if (patch.hideMemberInteractions !== undefined && typeof patch.hideMemberInteractions !== 'boolean') {
    return { ok: false, error: 'hideMemberInteractions must be a boolean' };
  }
  const file = readGroups();
  const group = file.groups.find((g) => g.id === id);
  if (group === undefined) return { ok: false, error: 'group not found' };
  if (nextName !== undefined && file.groups.some((g) => g.id !== id && g.name.toLowerCase() === nextName.toLowerCase())) {
    return { ok: false, error: 'group name already exists' };
  }
  if (nextName !== undefined) group.name = nextName;
  if (patch.peerRateLimitPerMinute === null) delete group.peerRateLimitPerMinute;
  else if (patch.peerRateLimitPerMinute !== undefined) group.peerRateLimitPerMinute = patch.peerRateLimitPerMinute;
  if (patch.peerLoopDepthCap === null) delete group.peerLoopDepthCap;
  else if (patch.peerLoopDepthCap !== undefined) group.peerLoopDepthCap = patch.peerLoopDepthCap;
  if (patch.peerDuplicateGuard !== undefined) group.peerDuplicateGuard = patch.peerDuplicateGuard;
  if (patch.hideMemberInteractions !== undefined) group.hideMemberInteractions = patch.hideMemberInteractions;
  group.updatedAt = Date.now();
  writeGroups(file);
  return { ok: true, group };
}

/** 群列表（默认群惰性补种；按名称排序） */
export function listGroups(): SunxGroupRecord[] {
  return [...readGroups().groups].sort((a, b) => a.name.localeCompare(b.name));
}

export function groupById(id: string): SunxGroupRecord | undefined {
  return readGroups().groups.find((g) => g.id === id);
}

export function createGroup(name: string): { ok: true; group: SunxGroupRecord } | { ok: false; error: string } {
  const n = normalizeName(name);
  if (n === undefined) return { ok: false, error: 'group name must be 1-60 chars' };
  const file = readGroups();
  if (file.groups.some((g) => g.name.toLowerCase() === n.toLowerCase())) {
    return { ok: false, error: 'group name already exists' };
  }
  const group: SunxGroupRecord = {
    id: mintGroupId(new Set(file.groups.map((g) => g.id))),
    name: n,
    createdAt: Date.now(),
  };
  file.groups.push(group);
  writeGroups(file);
  return { ok: true, group };
}

export function renameGroup(id: string, name: string): { ok: true; group: SunxGroupRecord } | { ok: false; error: string } {
  return updateGroup(id, { name });
}

/** 删除群记录与房间目录（默认群不可删）：成员会话及其域数据的清理由 daemon 编排（先拆运行时再清盘） */
export function deleteGroup(id: string): { ok: true } | { ok: false; error: string } {
  if (id === DEFAULT_GROUP_ID) return { ok: false, error: 'default group cannot be deleted' };
  const file = readGroups();
  const i = file.groups.findIndex((g) => g.id === id);
  if (i < 0) return { ok: false, error: 'group not found' };
  file.groups.splice(i, 1);
  writeGroups(file);
  fs.rmSync(path.join(sunxGroupsDir(), id), { recursive: true, force: true });
  return { ok: true };
}

/** 房间日志路径（append-only） */
export function roomPath(groupId: string): string {
  return path.join(sunxGroupsDir(), groupId, 'room.jsonl');
}

// ─── 房间消息（spec §3.3/§3.4）──────────────────────────────────────────────────────────────────────

type SunxRoomKind = 'human' | 'peer' | 'command';
export interface SunxRoomTarget { id: string; name: string }
export interface SunxRoomDelivery { to: string; name: string; ok: boolean; queued?: boolean; error?: string }
interface SunxReplyPreview { from: SunxPeerRef; text: string }

export interface SunxRoomMessage {
  id: string;
  seq: number;
  ts: number;
  kind: SunxRoomKind;
  from: SunxPeerRef;
  to?: SunxPeerRef;
  text: string;
  /** 群主随行图片（复制图片直接分发到各群）：dataURL 列，
   *  随投递进目标成员用户气泡（submitExternal/steer images），房间右侧气泡同显 */
  images?: string[];
  mentions?: SunxRoomTarget[];
  mentionAll?: boolean;
  replyTo?: string;
  replyPreview?: SunxReplyPreview;
  targets?: SunxRoomTarget[];
  deliveries?: SunxRoomDelivery[];
  command?: string;
  clientMsgId?: string;
  updatedSeq?: number;
  runSeq?: number;
  /** 群控制回执旁车（daemon userNotice 铸,仅 /stop /clear /continue 三类固定文案随行）：
   *  写档英文 text 不变,显示层按词库以 key+params 本地化;无值零字段=旧档行形态逐字节不变 */
  i18n?: I18nSidecar;
}

interface RoomMsgLine {
  t: 'msg';
  seq: number;
  id: string;
  ts: number;
  kind: SunxRoomKind;
  from: SunxPeerRef;
  to?: SunxPeerRef;
  text: string;
  images?: string[];
  mentions?: SunxRoomTarget[];
  mentionAll?: boolean;
  replyTo?: string;
  replyPreview?: SunxReplyPreview;
  targets?: SunxRoomTarget[];
  command?: string;
  clientMsgId?: string;
  i18n?: I18nSidecar;
}

interface RoomDeliveryLine {
  t: 'delivery';
  seq: number;
  msgId: string;
  to: string;
  name: string;
  ok: boolean;
  queued?: boolean;
  error?: string;
  ts: number;
}

type RoomLine = RoomMsgLine | RoomDeliveryLine;

function isPeerRef(v: unknown): v is SunxPeerRef {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.id === 'string' && r.id !== '' && typeof r.name === 'string' && r.name !== '';
}

/** 读房间行（坏行/未知行跳过；不抛） */
function readRoomLines(groupId: string): RoomLine[] {
  let raw: string;
  try {
    raw = fs.readFileSync(roomPath(groupId), 'utf8');
  } catch {
    return [];
  }
  const out: RoomLine[] = [];
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof v !== 'object' || v === null) continue;
    const r = v as Record<string, unknown>;
    if (typeof r.seq !== 'number' || !Number.isFinite(r.seq)) continue;
    if (r.t === 'msg') {
      if (
        typeof r.id !== 'string' || r.id === '' || typeof r.ts !== 'number' ||
        (r.kind !== 'human' && r.kind !== 'peer' && r.kind !== 'command') ||
        !isPeerRef(r.from) || typeof r.text !== 'string'
      ) continue;
      out.push(r as unknown as RoomMsgLine);
    } else if (r.t === 'delivery') {
      if (typeof r.msgId !== 'string' || typeof r.to !== 'string' || typeof r.name !== 'string' || typeof r.ok !== 'boolean' || typeof r.ts !== 'number') continue;
      out.push(r as unknown as RoomDeliveryLine);
    }
  }
  return out;
}

/** 追加一行：群内 seq 单调（读末/最大值 +1；daemon 单写者，测试串行） */
function appendRoomLine(groupId: string, line: Omit<RoomMsgLine, 'seq'> | Omit<RoomDeliveryLine, 'seq'>): number {
  const lines = readRoomLines(groupId);
  const seq = (lines.length === 0 ? 0 : Math.max(...lines.map((l) => l.seq))) + 1;
  fs.mkdirSync(path.dirname(roomPath(groupId)), { recursive: true });
  fs.appendFileSync(roomPath(groupId), JSON.stringify({ ...line, seq }) + '\n', 'utf8');
  return seq;
}

/** 消息 id(前缀_UUIDv4 规范):msg_<uuid> */
function mintMessageId(): string {
  return newId('msg');
}

function firstLine(text: string): string {
  return (text.split('\n')[0] ?? '').trim().slice(0, 200);
}

/** 引用预览：按房间内目标消息 id 取 from+首行；不存在=undefined */
export function replyPreviewOf(groupId: string, replyTo: string): SunxReplyPreview | undefined {
  const hit = readRoomLines(groupId).find((l): l is RoomMsgLine => l.t === 'msg' && l.id === replyTo);
  return hit === undefined ? undefined : { from: hit.from, text: firstLine(hit.text) };
}

/** 追加群主消息（targets=发送时快照；返回 id/seq 供 HTTP 立即回执） */
export function appendRoomHuman(
  groupId: string,
  input: {
    from: SunxPeerRef;
    text: string;
    images?: string[];
    mentions?: SunxRoomTarget[];
    mentionAll?: boolean;
    targets?: SunxRoomTarget[];
    replyTo?: string;
    replyPreview?: SunxReplyPreview;
    clientMsgId?: string;
  },
): { id: string; seq: number } {
  const id = mintMessageId();
  const seq = appendRoomLine(groupId, {
    t: 'msg',
    id,
    ts: Date.now(),
    kind: 'human',
    from: input.from,
    text: input.text,
    ...(input.images !== undefined && input.images.length > 0 ? { images: input.images } : {}),
    ...(input.mentions !== undefined && input.mentions.length > 0 ? { mentions: input.mentions } : {}),
    ...(input.mentionAll === true ? { mentionAll: true } : {}),
    ...(input.targets !== undefined ? { targets: input.targets } : {}),
    ...(input.replyTo !== undefined ? { replyTo: input.replyTo } : {}),
    ...(input.replyPreview !== undefined ? { replyPreview: input.replyPreview } : {}),
    ...(input.clientMsgId !== undefined ? { clientMsgId: input.clientMsgId } : {}),
  });
  return { id, seq };
}

/** 追加成员消息（只记录成功投递；to=群主或成员） */
export function appendRoomPeer(
  groupId: string,
  input: { from: SunxPeerRef; to: SunxPeerRef; text: string; replyTo?: string; replyPreview?: SunxReplyPreview },
): { id: string; seq: number } {
  const id = mintMessageId();
  const seq = appendRoomLine(groupId, {
    t: 'msg',
    id,
    ts: Date.now(),
    kind: 'peer',
    from: input.from,
    to: input.to,
    text: input.text,
    ...(input.from.runSeq !== undefined ? { runSeq: input.from.runSeq } : {}),
    ...(input.replyTo !== undefined ? { replyTo: input.replyTo } : {}),
    ...(input.replyPreview !== undefined ? { replyPreview: input.replyPreview } : {}),
  });
  return { id, seq };
}

/** 追加命令结果（from=目标成员，to=群主；replyTo=群主那条命令消息;i18n=控制回执旁车可选随行） */
export function appendRoomCommand(
  groupId: string,
  input: { from: SunxPeerRef; to: SunxPeerRef; text: string; command: string; replyTo?: string; replyPreview?: SunxReplyPreview; i18n?: I18nSidecar },
): { id: string; seq: number } {
  const id = mintMessageId();
  const seq = appendRoomLine(groupId, {
    t: 'msg',
    id,
    ts: Date.now(),
    kind: 'command',
    from: input.from,
    to: input.to,
    text: input.text,
    command: input.command,
    ...(input.from.runSeq !== undefined ? { runSeq: input.from.runSeq } : {}),
    ...(input.replyTo !== undefined ? { replyTo: input.replyTo } : {}),
    ...(input.replyPreview !== undefined ? { replyPreview: input.replyPreview } : {}),
    ...(input.i18n !== undefined ? { i18n: input.i18n } : {}),
  });
  return { id, seq };
}

/** 追加投递结果（human 消息的逐目标回执） */
export function appendRoomDelivery(
  groupId: string,
  input: { msgId: string; to: string; name: string; ok: boolean; queued?: boolean; error?: string },
): number {
  return appendRoomLine(groupId, {
    t: 'delivery',
    ts: Date.now(),
    msgId: input.msgId,
    to: input.to,
    name: input.name,
    ok: input.ok,
    ...(input.queued === true ? { queued: true } : {}),
    ...(input.error !== undefined ? { error: input.error } : {}),
  });
}

/** 成员推断引用（spec R7）：目标是群→该成员最近收到的消息；目标是成员 B→B 最近发给该成员的消息 */
export function inferQuote(groupId: string, senderId: string, targetMemberId?: string): { replyTo: string; replyPreview: SunxReplyPreview } | undefined {
  const msgs = readRoomLines(groupId).filter((l): l is RoomMsgLine => l.t === 'msg');
  const hit = [...msgs].reverse().find((m) => {
    if (targetMemberId !== undefined) return m.kind === 'peer' && m.from.id === targetMemberId && m.to?.id === senderId;
    return (m.kind === 'human' && m.targets?.some((t) => t.id === senderId) === true) || (m.kind === 'peer' && m.to?.id === senderId);
  });
  return hit === undefined ? undefined : { replyTo: hit.id, replyPreview: { from: hit.from, text: firstLine(hit.text) } };
}

interface RoomReadResult {
  messages: SunxRoomMessage[];
  cursor: number;
  hasMore: boolean;
  reset?: boolean;
}

/** 房间读：msg 按 seq 升序；delivery 按 (msgId,to) 后写覆盖；after/before 用事件 seq 游标 */
export function readRoom(groupId: string, opts: { after?: number; before?: number; limit?: number } = {}): RoomReadResult {
  const lines = readRoomLines(groupId);
  const maxSeq = lines.length === 0 ? 0 : Math.max(...lines.map((l) => l.seq));
  const limit = Math.max(1, Math.min(opts.limit ?? 200, 500));
  const deliveries = new Map<string, RoomDeliveryLine & { seq: number }>();
  for (const l of lines) {
    if (l.t !== 'delivery') continue;
    const key = `${l.msgId}\u0000${l.to}`;
    const prev = deliveries.get(key);
    if (prev === undefined || l.seq > prev.seq) deliveries.set(key, l);
  }
  const folded: SunxRoomMessage[] = lines
    .filter((l): l is RoomMsgLine => l.t === 'msg')
    .map((m) => {
      const ds = [...deliveries.values()].filter((d) => d.msgId === m.id).sort((a, b) => a.seq - b.seq);
      const updatedSeq = Math.max(m.seq, ...ds.map((d) => d.seq));
      return {
        ...m,
        ...(ds.length > 0 ? { deliveries: ds.map(({ seq: _seq, ...d }) => ({ to: d.to, name: d.name, ok: d.ok, ...(d.queued === true ? { queued: true } : {}), ...(d.error !== undefined ? { error: d.error } : {}) })) } : {}),
        updatedSeq,
      };
    })
    .sort((a, b) => a.seq - b.seq);

  if (opts.after !== undefined) {
    if (opts.after < 0 || opts.after > maxSeq) {
      const slice = folded.slice(-limit);
      return { messages: slice, cursor: maxSeq, hasMore: folded.length > slice.length, reset: true };
    }
    const picked = folded.filter((m) => (m.updatedSeq ?? m.seq) > opts.after!);
    const cursor = picked.length > 0 ? Math.max(...picked.map((m) => m.updatedSeq ?? m.seq)) : Math.max(opts.after, maxSeq);
    return { messages: picked, cursor, hasMore: false };
  }
  if (opts.before !== undefined) {
    const older = folded.filter((m) => m.seq < opts.before!);
    const slice = older.slice(-limit);
    return { messages: slice, cursor: maxSeq, hasMore: older.length > slice.length };
  }
  const slice = folded.slice(-limit);
  return { messages: slice, cursor: maxSeq, hasMore: folded.length > slice.length };
}

interface RoomSearchHit {
  id: string;
  seq: number;
  ts: number;
  kind: SunxRoomKind;
  from: SunxPeerRef;
  text: string;
}

/** 查询侧栏数据（spec §4.3）：大小写不敏感子串；命中片段前后各留上下文，供 GUI 高亮 */
export function searchRoom(groupId: string, query: string, limit = 50): RoomSearchHit[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [];
  const hits: RoomSearchHit[] = [];
  for (const m of readRoomLines(groupId)) {
    if (m.t !== 'msg') continue;
    const lower = m.text.toLowerCase();
    const i = lower.indexOf(q);
    if (i < 0) continue;
    const start = Math.max(0, i - 40);
    const end = Math.min(m.text.length, i + q.length + 120);
    const snippet = `${start > 0 ? '...' : ''}${m.text.slice(start, end).replace(/\n/g, ' ')}${end < m.text.length ? '...' : ''}`;
    hits.push({ id: m.id, seq: m.seq, ts: m.ts, kind: m.kind, from: m.from, text: snippet });
  }
  return hits.sort((a, b) => b.seq - a.seq).slice(0, Math.max(1, Math.min(limit, 200)));
}

/** 群列表 lastMessageAt：只认 msg 行（delivery 更新不算新消息） */
export function lastMessageAt(groupId: string): number | undefined {
  const msgs = readRoomLines(groupId).filter((l): l is RoomMsgLine => l.t === 'msg');
  return msgs.length === 0 ? undefined : Math.max(...msgs.map((m) => m.ts));
}

// ─── 群成员/群列表/群发送准备（daemon 接线；本模块不持会话表）────────────────────────────────────

/** 会话表最小面（daemon Map 直接满足；避免与 sunx-peers 形成环） */
export interface GroupLiveSession {
  readonly attachedJournalId: string | undefined;
  status(): string;
  pendingSnapshot(): ReadonlyArray<unknown>;
}

export interface SunxGroupMemberRow {
  id: string;
  name: string;
  live: boolean;
  running: boolean;
  awaiting: boolean;
  archived?: boolean;
  updatedAt: number;
  root: string;
  runs?: number;
  steps?: number;
  /** 成员会话当前 ask_question 挂起（群聊页内直接弹 ask 卡）：pid+问询请求；
   *  群页渲染同一张卡，裁决走既有 /ask/:pid/reply（与成员会话内回答同一 pending，天然双向同步） */
  asks?: Array<{ pid: string; req: unknown }>;
}

interface SunxGroupSummary {
  id: string;
  name: string;
  file: string;
  isDefault: boolean;
  memberCount: number;
  lastMessageAt?: number;
  createdAt: number;
  updatedAt?: number;
}

/** journal → 活运行时（同 journal 多座=取首个在座——daemon 单写者纪律下正常只有一座）。
 *  群成员行与对等投递两消费面共用（sunx-peers 同款本地副本已收编） */
export function liveByJournal<T extends { attachedJournalId?: string }>(sessions: ReadonlyMap<string, T>): Map<string, T> {
  const m = new Map<string, T>();
  for (const s of sessions.values()) {
    const jid = s.attachedJournalId;
    if (jid !== undefined && jid !== '' && !m.has(jid)) m.set(jid, s);
  }
  return m;
}

/** 容器域会话行扫描（群成员行/群列表/对等清单三消费面共用骨架）：逐域逐会话产出（行+meta+域目录）。
 *  容器缺席/读失败=空序列（各消费面的合法空态） */
export function* scanSunxContainerSessions(): Generator<{ dataDir: string; r: ReturnType<typeof listSessions>[number]; meta: ReturnType<typeof readSessionMeta> }> {
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(sunxContainerDir(), { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const dataDir = path.join(sunxContainerDir(), ent.name, 'data');
    for (const r of listSessions(dataDir)) {
      yield { dataDir, r, meta: readSessionMeta(dataDir, r.id) };
    }
  }
}

/** 行归群：meta.groupId 缺席/空串落默认群（存量实例读取兜底口径三面同源） */
export function effectiveGroupIdOf(meta: ReturnType<typeof readSessionMeta>): string {
  return meta.groupId !== undefined && meta.groupId !== '' ? meta.groupId : DEFAULT_GROUP_ID;
}

/** 群成员（未归档；includeArchived=true 供发送校验归档显式 mention） */
export function listGroupMembers(
  groupId: string,
  sessions: ReadonlyMap<string, GroupLiveSession>,
  includeArchived = false,
): SunxGroupMemberRow[] {
  const live = liveByJournal(sessions);
  const out: SunxGroupMemberRow[] = [];
  for (const { r, meta } of scanSunxContainerSessions()) {
    if (effectiveGroupIdOf(meta) !== groupId) continue;
    if (r.archived === true && !includeArchived) continue;
    const rt = live.get(r.id);
    const pending = (rt?.pendingSnapshot() ?? []) as Array<{ pid?: unknown; kind?: unknown; req?: unknown }>;
    const asks = pending
      .filter((p) => p.kind === 'ask' && typeof p.pid === 'string' && p.pid !== '')
      .map((p) => ({ pid: p.pid as string, req: p.req }));
    out.push({
      id: r.id,
      name: r.title ?? meta.title ?? r.firstUser ?? 'Sunx',
      live: rt !== undefined,
      running: rt !== undefined && rt.status() !== 'idle',
      awaiting: pending.length > 0,
      ...(asks.length > 0 ? { asks } : {}),
      ...(r.archived === true ? { archived: true as const } : {}),
      updatedAt: r.updatedAt,
      root: r.root ?? meta.root ?? '',
      ...(r.runs !== undefined ? { runs: r.runs } : {}),
      ...(r.steps !== undefined ? { steps: r.steps } : {}),
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 群列表：群记录 + 未归档成员数 + 房间最后消息时刻（一次容器扫描） */
export function listGroupSummaries(): SunxGroupSummary[] {
  const counts = new Map<string, number>();
  for (const { r, meta } of scanSunxContainerSessions()) {
    if (r.archived === true) continue;
    const effective = effectiveGroupIdOf(meta);
    counts.set(effective, (counts.get(effective) ?? 0) + 1);
  }
  return listGroups().map((g) => {
    const last = lastMessageAt(g.id);
    return {
      id: g.id,
      name: g.name,
      file: roomPath(g.id),
      isDefault: g.id === DEFAULT_GROUP_ID,
      memberCount: counts.get(g.id) ?? 0,
      ...(last !== undefined ? { lastMessageAt: last } : {}),
      createdAt: g.createdAt,
      ...(g.updatedAt !== undefined ? { updatedAt: g.updatedAt } : {}),
    };
  });
}

// ─── 群详情 rev（4B-3：GUI 轮询 O(1) 判等单点）──────────────────────────────────────────────────

/** 详情指纹（4B-3）：把「详情响应可见的全部字段」折成一行串——群记录四元 + 成员行全部可见字段
 *  （id/name/live/running/awaiting/archived/updatedAt/root/runs/steps/asks 条数+pid 串）。指纹变 ⇒
 *  详情载荷必变（rev 随之自增）;指纹同 ⇒ 载荷同（rev 不动,GUI 判等短路）。房间消息不进详情
 *  载荷（走 /messages seq 游标增量面）,指纹不含——与旧 GUI 签名轮「新消息不刷详情」行为逐字同。
 *  4B-4 修:ask pid 串入指纹——单次轮询隙内 ask A 应答并被 ask B 替换时 count 恒 1,仅靠条数
 *  指纹同 ⇒ rev 不动 ⇒ GUI 判等短路=旧 ask 卡滞留;pid 串折叠后换 pid 即指纹变（rev+1 刷详情）。 */
export function groupDetailFingerprint(group: SunxGroupRecord, members: readonly SunxGroupMemberRow[]): string {
  let fp = `${group.id}\u0000${group.name}\u0000${group.createdAt}\u0000${group.updatedAt ?? 0}\u0000${group.peerRateLimitPerMinute ?? ''}\u0000${group.peerLoopDepthCap ?? ''}\u0000${group.peerDuplicateGuard ?? ''}\u0000${group.hideMemberInteractions === true ? 1 : 0}`;
  for (const m of members) {
    fp += `\u0001${m.id}\u0001${m.name}\u0001${m.live ? 1 : 0}\u0001${m.running ? 1 : 0}\u0001${m.awaiting === true ? 1 : 0}`
      + `\u0001${m.archived === true ? 1 : 0}\u0001${m.updatedAt}\u0001${m.root}\u0001${m.runs ?? -1}\u0001${m.steps ?? -1}\u0001${m.asks?.length ?? 0}`
      + `\u0001${m.asks?.map((a) => a.pid).join(',') ?? ''}`;
  }
  return fp;
}

/** 群详情 rev 记账器（daemon 每实例一把——单进程单调）：指纹未变 rev 原值（轮询判等短路）;
 *  指纹变 rev+1。rev 跨进程不持久（daemon 重启后首拍 reseed 为 1）——GUI 只判「rev 与上拍不同
 *  则刷新」,重启后值变化恒触发一次刷新,语义自洽。 */
export class GroupDetailRevTracker {
  private readonly state = new Map<string, { fp: string; rev: number }>();

  /** 取该群当前 rev：首见群 reseed=1;指纹同群原值;指纹变群 rev+1 */
  revOf(groupId: string, fingerprint: string): number {
    const prev = this.state.get(groupId);
    if (prev === undefined) {
      this.state.set(groupId, { fp: fingerprint, rev: 1 });
      return 1;
    }
    if (prev.fp === fingerprint) return prev.rev;
    prev.fp = fingerprint;
    prev.rev += 1;
    return prev.rev;
  }
}

/** 群聊专用控制命令：/stop 暂停对应 Sunx 执行（中断+暂停队列）、
 *  /clear 清空对应 Sunx 排队消息、/continue 恢复其队列。不并进普通会话 COMMAND_SUPPORT，
 *  避免普通会话命令面板出现无对应执行面的项。（GUI 命令清单有同名单源镜像，跨进程不导入） */
const GROUP_CONTROL_COMMANDS = ['/stop', '/clear', '/continue'] as const;

/** 是否群聊专用控制命令（daemon fan-out 分支用） */
export function isGroupControlCommand(cmd: string): boolean {
  return (GROUP_CONTROL_COMMANDS as readonly string[]).includes(cmd);
}

/** 破坏四件：只允许恰好 1 个显式成员（@all/多目标禁止发出） */
export const GROUP_COMMAND_SINGLE_ONLY: ReadonlySet<string> = new Set(['/delete', '/skills-rm', '/memory-rm', '/memory-gc']);

interface GroupSendInput {
  text: string;
  images?: string[];
  mentions?: string[];
  mentionAll?: boolean;
  replyTo?: string;
  clientMsgId?: string;
  /** 选中模型（fan-out 前逐个 setModel） */
  model?: string;
  /** 选中思考强度（fan-out 前逐个 setEffort） */
  effort?: string;
  /** 选中权限（三档；Sunx 无 plan）：fan-out 前逐个 setMode */
  mode?: 'read-only' | 'acceptEdits' | 'full-access';
}

export interface GroupSendPrepared {
  groupId: string;
  owner: SunxPeerRef;
  messageId: string;
  seq: number;
  text: string;
  images?: string[];
  targets: SunxRoomTarget[];
  command?: string;
  /** fan-out 投递文本（房间显示不剥 @,真正发出时才剥）：前置 @提及 段剥除后的
   *  命令/正文;缺省=原样投 text（房间留全文,本字段只管成员侧）。 */
  fanoutText?: string;
  replyPreview?: SunxReplyPreview;
  model?: string;
  effort?: string;
  mode?: 'read-only' | 'acceptEdits' | 'full-access';
}

type GroupSendPrepareResult =
  | { ok: true; prepared: GroupSendPrepared }
  | { ok: false; status: number; error: string };

/** 群主发送准备（校验+落 human 消息；fan-out 由 daemon 后台执行）：破坏件单目标、@all 快照、
 *  room-only、replyTo 校验。不 attach、不投递。 */
export function prepareGroupSend(groupId: string, input: GroupSendInput, members: readonly SunxGroupMemberRow[]): GroupSendPrepareResult {
  if (groupById(groupId) === undefined) return { ok: false, status: 404, error: 'group not found' };
  if (typeof input.text !== 'string') return { ok: false, status: 400, error: 'text required' };
  if (input.text.length > 4000) return { ok: false, status: 400, error: 'text too long' };
  const imgs = parseImagesParam(input.images);
  if (!imgs.ok) return { ok: false, status: 400, error: imgs.error };
  const images = imgs.images;
  if (input.text.trim() === '' && images === undefined) return { ok: false, status: 400, error: 'text or images required' };
  if (input.mode !== undefined && input.mode !== 'read-only' && input.mode !== 'acceptEdits' && input.mode !== 'full-access') {
    return { ok: false, status: 400, error: 'invalid mode' };
  }
  if (input.model !== undefined && input.model.trim() === '') return { ok: false, status: 400, error: 'invalid model' };
  if (input.effort !== undefined && input.effort.trim() === '') return { ok: false, status: 400, error: 'invalid effort' };

  // @ 前缀过滤（房间显示不剥 @,真正发出时才剥）：首令牌=@提及(目标名/全体)
  // 且次令牌=命令 → 命令生效;房间留全文(appendRoomHuman 原文),fan-out 投递剥前缀段
  // (fanoutText)。GUI 手动键入与面板选人殊途同归,门在服务端单点。
  const trimmedText = input.text.trim();
  const parts0 = trimmedText.split(/\s+/);
  const mentionTokens = new Set(['@全体成员', '@all', ...members.filter((m) => m.archived !== true).map((m) => `@${m.name}`)]);
  let lead = 0;
  while (lead < parts0.length && mentionTokens.has(parts0[lead] ?? '')) lead += 1;
  // @ 前缀剥除后的正文（命令链接判定与 fanoutText 共用）
  let bodyText = trimmedText;
  if (lead > 0) {
    for (const tok of parts0.slice(0, lead)) {
      bodyText = bodyText.replace(new RegExp(`^${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`), '');
    }
  }
  let command: string | undefined;
  let fanoutText: string | undefined;
  // 协议统一：命令也走 mdlink（[stop](cmd:stop)）——群侧与普通会话同一解析件；
  // 群控制命令（/stop /clear /continue）不在 COMMAND_SUPPORT，作为 extraSupported 传入
  const linkLine = commandLineFromProtocol(bodyText, GROUP_CONTROL_COMMANDS);
  if (linkLine !== null) {
    command = linkLine.split(/\s/)[0];
    fanoutText = linkLine;
  } else {
    const first = parts0[lead] ?? '';
    if ((COMMAND_SUPPORT as readonly string[]).includes(first) || isGroupControlCommand(first)) {
      command = first;
      if (lead > 0) fanoutText = bodyText;
    }
  }
  if (command !== undefined && images !== undefined) return { ok: false, status: 400, error: 'commands do not accept images' };
  if (command === '/plan') return { ok: false, status: 400, error: 'plan mode is not supported for Sunx' };
  // @全体成员 前缀剥除等价 mentionAll（手动键入 @全体成员 /命令 无面板旗标也能全员）
  const mentionAll = input.mentionAll === true || (lead > 0 && parts0.slice(0, lead).some((tk) => tk === '@全体成员' || tk === '@all'));
  let targets: SunxRoomTarget[] = [];
  let mentions: SunxRoomTarget[] | undefined;
  if (mentionAll) {
    targets = members.filter((m) => m.archived !== true).map((m) => ({ id: m.id, name: m.name }));
    if (targets.length === 0) return { ok: false, status: 409, error: 'group has no deliverable members' };
  } else if (Array.isArray(input.mentions) && input.mentions.length > 0) {
    const seen = new Set<string>();
    for (const id of input.mentions) {
      if (seen.has(id)) continue;
      seen.add(id);
      const m = members.find((x) => x.id === id);
      if (m === undefined) return { ok: false, status: 400, error: `unknown mention: ${id}` };
      targets.push({ id: m.id, name: m.name });
    }
    mentions = targets;
  }
  if (command !== undefined) {
    if (targets.length === 0) return { ok: false, status: 400, error: 'command requires at least one mentioned Sunx' };
    if (GROUP_COMMAND_SINGLE_ONLY.has(command) && (mentionAll || targets.length !== 1)) {
      return { ok: false, status: 400, error: 'destructive command requires exactly one target (not @all or multiple)' };
    }
  }
  let replyPreview: SunxReplyPreview | undefined;
  if (input.replyTo !== undefined && input.replyTo !== '') {
    replyPreview = replyPreviewOf(groupId, input.replyTo);
    if (replyPreview === undefined) return { ok: false, status: 400, error: 'replyTo not found in this group' };
  }
  const owner: SunxPeerRef = { id: groupId, name: SUNX_GROUP_OWNER_NAME, kind: 'group' };
  const human = appendRoomHuman(groupId, {
    from: owner,
    text: input.text,
    ...(images !== undefined ? { images } : {}),
    ...(mentions !== undefined ? { mentions } : {}),
    ...(mentionAll ? { mentionAll: true } : {}),
    targets,
    ...(input.replyTo !== undefined && input.replyTo !== '' ? { replyTo: input.replyTo } : {}),
    ...(replyPreview !== undefined ? { replyPreview } : {}),
    ...(input.clientMsgId !== undefined && input.clientMsgId !== '' ? { clientMsgId: input.clientMsgId } : {}),
  });
  return {
    ok: true,
    prepared: {
      groupId,
      owner,
      messageId: human.id,
      seq: human.seq,
      text: input.text,
      ...(images !== undefined ? { images } : {}),
      targets,
      ...(command !== undefined ? { command } : {}),
      ...(replyPreview !== undefined ? { replyPreview } : {}),
      ...(fanoutText !== undefined ? { fanoutText } : {}),
      ...(input.model !== undefined && input.model.trim() !== '' ? { model: input.model.trim() } : {}),
      ...(input.effort !== undefined && input.effort.trim() !== '' ? { effort: input.effort.trim() } : {}),
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
    },
  };
}
