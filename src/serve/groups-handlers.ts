import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ScheduleEngine } from './schedules/engine';
import type { SessionRuntime } from './session';
import { purgeSession, purgeSideJournals, sideJournalsOf } from '../session/journal';
import { purgeBrowserState } from './builtin-browser';
import { sunxContainerDir } from '../config/data-dir';
import {
  createGroup, deleteGroup, groupById, listGroupMembers,
  listGroupSummaries, prepareGroupSend, readRoom, searchRoom,
  groupDetailFingerprint, updateGroup,
  scanSunxContainerSessions, effectiveGroupIdOf, DEFAULT_GROUP_ID, SUNX_GROUP_OWNER_NAME,
} from './sunx-groups';
import type { GroupDetailRevTracker } from './sunx-groups';
import { fanoutGroupSend } from './groups-fanout';
import type { GroupsFanoutIo } from './groups-fanout';
import type { DaemonFrame } from './daemon-wire';
import { urlOf } from './daemon-wire';

/** 群组面 HTTP handlers（群组规格 §4.1；D73 批自 GuiDaemon 迁出，D31 io 注入 handler 族
 *  同形：scheduleHandlerIo/sessionAddressingIo 先例——daemon 留薄委托与实例态触点
 *  （groupDetailRevs/groupsFanoutIo getter），本叶只持「每种端点怎么应答」一个职责。
 *  逐字平迁零行为变化：`this.X` → `io.X`，唯一语义展开=delete 收尾的 active 读清两步
 *  （activeKey()/clearActive() 两闭包，sessionAddressingIo 同口径）。 */

export interface GroupsHandlerIo {
  send: (res: http.ServerResponse, status: number, body: object) => void;
  readJson: (req: http.IncomingMessage, cap?: number) => Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  broadcastFrame: (frame: DaemonFrame) => void;
  sessions: Map<string, SessionRuntime>;
  denyPendingFor: (sessionId: string) => void;
  unwatchProjectRoot: (root: string) => void;
  sealAndKillPtyFor: (key: string, journalId: string | undefined) => void;
  activeKey: () => string | undefined;
  clearActive: () => void;
  engine: ScheduleEngine;
  groupDetailRevs: GroupDetailRevTracker;
  groupsFanoutIo: GroupsFanoutIo;
}

export function handleSunxGroupsList(io: GroupsHandlerIo, res: http.ServerResponse): void {
  io.send(res, 200, { groups: listGroupSummaries() });
}

export async function handleSunxGroupCreate(io: GroupsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const name = (parsed.body as { name?: unknown }).name;
  if (typeof name !== 'string') return io.send(res, 400, { error: 'group name required' });
  const r = createGroup(name);
  if (!r.ok) return io.send(res, r.error === 'group name already exists' ? 409 : 400, { error: r.error });
  // 群组创建后即时刷新广播（spec §6.4）：侧栏订阅 config-changed sunx-groups 重拉群组
  io.broadcastFrame({ kind: 'config-changed', resource: 'sunx-groups', scope: 'global', root: null });
  io.send(res, 200, { ok: true, group: r.group });
}

export async function handleSunxGroupPatch(io: GroupsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = (parsed.body ?? {}) as {
    name?: unknown; peerRateLimitPerMinute?: unknown; peerLoopDepthCap?: unknown;
    peerDuplicateGuard?: unknown; hideMemberInteractions?: unknown;
  };
  const patch: { name?: string; peerRateLimitPerMinute?: number | null; peerLoopDepthCap?: number | null; peerDuplicateGuard?: boolean; hideMemberInteractions?: boolean } = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string') return io.send(res, 400, { error: 'group name required' });
    patch.name = body.name;
  }
  if (body.peerRateLimitPerMinute !== undefined) {
    const v = body.peerRateLimitPerMinute;
    if (v !== null && typeof v !== 'number') {
      return io.send(res, 400, { error: 'peerRateLimitPerMinute must be an integer between 0 and 1000' });
    }
    patch.peerRateLimitPerMinute = v === null ? null : v;
  }
  if (body.peerLoopDepthCap !== undefined) {
    const v = body.peerLoopDepthCap;
    if (v !== null && typeof v !== 'number') {
      return io.send(res, 400, { error: 'peerLoopDepthCap must be an integer between 0 and 1000' });
    }
    patch.peerLoopDepthCap = v === null ? null : v;
  }
  if (body.peerDuplicateGuard !== undefined) {
    if (typeof body.peerDuplicateGuard !== 'boolean') {
      return io.send(res, 400, { error: 'peerDuplicateGuard must be a boolean' });
    }
    patch.peerDuplicateGuard = body.peerDuplicateGuard;
  }
  if (body.hideMemberInteractions !== undefined) {
    if (typeof body.hideMemberInteractions !== 'boolean') {
      return io.send(res, 400, { error: 'hideMemberInteractions must be a boolean' });
    }
    patch.hideMemberInteractions = body.hideMemberInteractions;
  }
  if (
    patch.name === undefined &&
    patch.peerRateLimitPerMinute === undefined &&
    patch.peerLoopDepthCap === undefined &&
    patch.peerDuplicateGuard === undefined &&
    patch.hideMemberInteractions === undefined
  ) {
    return io.send(res, 400, { error: 'group setting required' });
  }
  const r = updateGroup(id, patch);
  if (!r.ok) return io.send(res, r.error === 'group not found' ? 404 : r.error === 'group name already exists' ? 409 : 400, { error: r.error });
  // 群组改名/设置变更后即时刷新广播（spec §6.4）：侧栏订阅 config-changed sunx-groups 重拉群组
  io.broadcastFrame({ kind: 'config-changed', resource: 'sunx-groups', scope: 'global', root: null });
  io.send(res, 200, { ok: true, group: r.group });
}

export async function handleSunxGroupDelete(io: GroupsHandlerIo, res: http.ServerResponse, id: string): Promise<void> {
  if (groupById(id) === undefined) return io.send(res, 404, { error: 'group not found' });
  if (id === DEFAULT_GROUP_ID) return io.send(res, 409, { error: 'default group cannot be deleted' });
  // 收集群内全部成员（含归档）及其域：先拆相关运行时，再清会话档与独占域目录（不可恢复）
  const members: Array<{ id: string; dataDir: string }> = [];
  const domains = new Set<string>();
  for (const { r, meta, dataDir } of scanSunxContainerSessions()) {
    if (effectiveGroupIdOf(meta) !== id) continue;
    members.push({ id: r.id, dataDir });
    domains.add(dataDir);
  }
  const memberIds = new Set(members.map((m) => m.id));
  for (const [key, rt] of [...io.sessions.entries()]) {
    const jid = rt.attachedJournalId;
    if ((jid === undefined || !memberIds.has(jid)) && !domains.has(rt.dataDir)) continue;
    io.denyPendingFor(key);
    try {
      await rt.teardown();
    } catch {
      /* 尽力收口，继续清理 */
    }
    io.sessions.delete(key);
    io.unwatchProjectRoot(rt.root);
    io.sealAndKillPtyFor(key, jid);
    if (io.activeKey() === key) io.clearActive();
  }
  const container = sunxContainerDir();
  for (const m of members) {
    const sideIds = sideJournalsOf(m.dataDir, m.id);
    purgeSession(m.dataDir, m.id);
    purgeSideJournals(m.dataDir, m.id);
    purgeBrowserState(m.dataDir, m.id);
    for (const sid of sideIds) purgeBrowserState(m.dataDir, sid);
  }
  for (const dataDir of domains) {
    const slugDir = path.dirname(dataDir);
    if (slugDir === container || !slugDir.startsWith(container + path.sep)) continue;
    try {
      fs.rmSync(slugDir, { recursive: true, force: true });
    } catch {
      /* 尽力清理 */
    }
  }
  for (const job of [...io.engine.list()]) {
    if (job.target !== 'sunx') continue;
    if ((job.targetJournalId !== undefined && memberIds.has(job.targetJournalId)) || job.targetGroupId === id) {
      io.engine.remove(job.id);
    }
  }
  const r = deleteGroup(id);
  if (!r.ok) return io.send(res, r.error === 'group not found' ? 404 : 409, { error: r.error });
  io.send(res, 200, { ok: true });
}

/** 群详情 rev 记账器（4B-3）：详情响应带单调整数 rev——GUI 轮询先比 rev 相等即 O(1) 短路
 *  （不 setState 不全量 stringify）。指纹=rebuild 详情的同一批输入（群记录+成员行全部可见字段）,
 *  任何 detail 可见变更（改名/成员进出/归档/运行态起落/ask 挂起增减/runs·steps 推进）指纹必变
 *  ⇒ rev 自增;静止轮询 rev 原值。记账器本体=daemon 实例态（io.groupDetailRevs 注入）。 */
export function handleSunxGroupDetail(io: GroupsHandlerIo, res: http.ServerResponse, id: string): void {
  const group = groupById(id);
  if (group === undefined) return io.send(res, 404, { error: 'group not found' });
  const members = listGroupMembers(id, io.sessions);
  const rev = io.groupDetailRevs.revOf(id, groupDetailFingerprint(group, members));
  io.send(res, 200, {
    group,
    members,
    owner: { id, name: SUNX_GROUP_OWNER_NAME, kind: 'group' },
    rev,
  });
}

export function handleSunxGroupMessages(io: GroupsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
  const group = groupById(id);
  if (group === undefined) return io.send(res, 404, { error: 'group not found' });
  const sp = urlOf(req).searchParams;
  const num = (key: string): number | undefined | null => {
    const raw = sp.get(key);
    if (raw === null) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  };
  const after = num('after');
  const before = num('before');
  const limit = num('limit');
  if (after === null || before === null || limit === null) return io.send(res, 400, { error: 'invalid cursor' });
  const r = readRoom(id, {
    ...(after !== undefined ? { after } : {}),
    ...(before !== undefined ? { before } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });
  io.send(res, 200, { group, ...r });
}

export function handleSunxGroupSearch(io: GroupsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
  if (groupById(id) === undefined) return io.send(res, 404, { error: 'group not found' });
  const sp = urlOf(req).searchParams;
  const q = sp.get('q') ?? '';
  const rawLimit = sp.get('limit');
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  if (!Number.isFinite(limit) || limit <= 0) return io.send(res, 400, { error: 'invalid limit' });
  io.send(res, 200, { results: searchRoom(id, q, Math.floor(limit)) });
}

export async function handleSunxGroupSend(io: GroupsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req, 32 * 1024 * 1024); // 图片随行（≤8 张，通道 submit 同口径）
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = (parsed.body ?? {}) as {
    text?: unknown; images?: unknown; mentions?: unknown; mentionAll?: unknown;
    replyTo?: unknown; clientMsgId?: unknown; model?: unknown; effort?: unknown; mode?: unknown;
  };
  if (typeof body.text !== 'string') return io.send(res, 400, { error: 'text required' });
  if (body.images !== undefined && (!Array.isArray(body.images) || body.images.some((x) => typeof x !== 'string'))) {
    return io.send(res, 400, { error: 'images must be an array of data URLs' });
  }
  if (body.mentions !== undefined && (!Array.isArray(body.mentions) || body.mentions.some((x) => typeof x !== 'string'))) {
    return io.send(res, 400, { error: 'mentions must be an array of ids' });
  }
  if (body.mentionAll !== undefined && typeof body.mentionAll !== 'boolean') {
    return io.send(res, 400, { error: 'mentionAll must be a boolean' });
  }
  if (body.replyTo !== undefined && typeof body.replyTo !== 'string') return io.send(res, 400, { error: 'replyTo must be a string' });
  if (body.clientMsgId !== undefined && typeof body.clientMsgId !== 'string') return io.send(res, 400, { error: 'clientMsgId must be a string' });
  if (body.model !== undefined && typeof body.model !== 'string') return io.send(res, 400, { error: 'model must be a string' });
  if (body.effort !== undefined && typeof body.effort !== 'string') return io.send(res, 400, { error: 'effort must be a string' });
  if (body.mode !== undefined && typeof body.mode !== 'string') return io.send(res, 400, { error: 'mode must be a string' });
  const members = listGroupMembers(id, io.sessions, true);
  const prep = prepareGroupSend(id, {
    text: body.text,
    ...(body.images !== undefined ? { images: body.images as string[] } : {}),
    ...(body.mentions !== undefined ? { mentions: body.mentions as string[] } : {}),
    ...(body.mentionAll !== undefined ? { mentionAll: body.mentionAll as boolean } : {}),
    ...(body.replyTo !== undefined ? { replyTo: body.replyTo as string } : {}),
    ...(body.clientMsgId !== undefined ? { clientMsgId: body.clientMsgId as string } : {}),
    ...(body.model !== undefined ? { model: body.model as string } : {}),
    ...(body.effort !== undefined ? { effort: body.effort as string } : {}),
    ...(body.mode !== undefined ? { mode: body.mode as 'read-only' | 'acceptEdits' | 'full-access' } : {}),
  }, members);
  if (!prep.ok) return io.send(res, prep.status, { error: prep.error });
  io.send(res, 200, { ok: true, messageId: prep.prepared.messageId, seq: prep.prepared.seq, targets: prep.prepared.targets });
  // fan-out 域件（D115 批1:群域逻辑外提 groups-fanout,daemon 留 HTTP handler 薄委托）
  void fanoutGroupSend(io.groupsFanoutIo, prep.prepared).catch((err) => {
    console.error('[serve] group fanout error:', err);
  });
}
