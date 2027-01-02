// 跨 Sunx 对等消息宿主实现（2026-11-26 用户裁定：「两个工具实现 sunx 之间的聊天」「sunx 可定只投活
// 实例」）：活实例枚举（排己/归档不列/只列在座）+ 投递（idle=submitExternal 起轮、running=steer 排队）
// + 归因前缀与 caller 身份补全。in-memory 会话桩 + 临时 sunx 域容器，不经 daemon。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { listSunxPeers, deliverSunxPeerMessage, deliverToTarget } from './sunx-peers';
import type { PeersSessionLike } from './sunx-peers';
import { RateGuard } from '../rate-guard';
import { SUNX_GROUP_OWNER_NAME, createGroup, readRoom, updateGroup } from './sunx-groups';
import type { SteerItem } from '../session/kernel';
import type { SunxPeerRef } from '../types';

const prevDir = process.env.SUNSHINEX_SUNX_DIR;
const container = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-peers-'));
process.env.SUNSHINEX_SUNX_DIR = container;
test.after(() => {
  if (prevDir === undefined) delete process.env.SUNSHINEX_SUNX_DIR;
  else process.env.SUNSHINEX_SUNX_DIR = prevDir;
  fs.rmSync(container, { recursive: true, force: true });
});

/** 域档案落盘：journal 行（header+user）+ 旁车 meta（title/charterText/root/runs/steps/groupId） */
function seedDomain(jid: string, meta: { title?: string; charterText?: string; root?: string; archived?: boolean; groupId?: string }): string {
  const dataDir = path.join(container, jid, 'data');
  const dir = path.join(dataDir, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${jid}.jsonl`),
    [
      JSON.stringify({ t: 'header', v: 3, id: jid, createdAt: new Date(1).toISOString() }),
      JSON.stringify({ t: 'user', text: `首条 ${jid}`, ts: 1 }),
      '',
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(path.join(dir, `${jid}.meta.json`), JSON.stringify({ kind: 'sunx', ...meta }), 'utf8');
  return dataDir;
}

interface FakeSession extends PeersSessionLike {
  sent: Array<{ text: string; images?: string[]; from?: SunxPeerRef }>;
  queued: Array<{ text: string; images?: string[]; from?: SunxPeerRef }>;
}

function fakeSession(
  over: Partial<PeersSessionLike> & { jid?: string; name?: string; st?: string; runSeq?: number; depth?: number; queueItems?: SteerItem[] } = {},
): FakeSession {
  const s: FakeSession = {
    sent: [],
    queued: [],
    get attachedJournalId(): string | undefined { return over.jid; },
    sessionKind: 'sunx',
    get sunxName(): string | undefined { return over.name; },
    root: over.root ?? 'D:/w/x',
    dataDir: '',
    status: () => over.st ?? 'idle',
    openRunSeq: () => over.runSeq ?? -1,
    pendingSnapshot: () => [],
    peerTurnDepth: () => over.depth ?? 0,
    steerQueueItems: () => over.queueItems ?? [],
    submitExternal(text, images, from) { s.sent.push({ text, ...(images !== undefined && images.length > 0 ? { images } : {}), ...(from !== undefined ? { from } : {}) }); return { ok: true }; },
    steer(text, images, from) { s.queued.push({ text, ...(images !== undefined && images.length > 0 ? { images } : {}), ...(from !== undefined ? { from } : {}) }); },
    ...over,
  } as FakeSession;
  return s;
}

test('发现:存在即列(排己/归档不列;未在座标 not open),名称/品行原样透出', () => {
  seedDomain('peer-a', { title: 'Planner', charterText: '你是规划者。\n先读板。', root: 'D:/w/alpha' });
  seedDomain('peer-archived', { title: 'Archived One', archived: true });
  seedDomain('peer-cold', { title: 'Cold One' });
  seedDomain('peer-running', { title: 'Coder', root: 'D:/w/beta' });
  seedDomain('caller-jid', { title: 'Caller' }); // caller 自己也在域容器（真实形态；计数含己、列表排己）
  const sessions = new Map<string, PeersSessionLike>();
  const caller = fakeSession({ jid: 'caller-jid', name: 'Caller', st: 'idle' });
  sessions.set('s-caller', caller);
  sessions.set('s-a', fakeSession({ jid: 'peer-a', name: 'Planner', st: 'idle' }));
  sessions.set('s-r', fakeSession({ jid: 'peer-running', name: 'Coder', st: 'running' }));
  sessions.set('s-x', fakeSession({ jid: 'peer-archived', name: 'Archived One', st: 'idle' })); // 归档在座也不列

  const out = listSunxPeers(sessions, 's-caller');
  assert.deepEqual(out.map((p) => p.id).sort(), ['grp_default', 'peer-a', 'peer-cold', 'peer-running'], '存在即列（含未在座冷档），排己/排归档；群目标行置首');
  const g = out.find((p) => p.id === 'grp_default')!;
  assert.equal(g.kind, 'group');
  assert.equal(g.name, '默认群组');
  assert.equal(g.memberCount, 4, '群目标行成员数=未归档同群实例（含 caller 自己）');
  assert.equal(g.live, true);
  const a = out.find((p) => p.id === 'peer-a')!;
  assert.equal(a.name, 'Planner', '名称为 meta.title 原样');
  assert.equal(a.charter, '你是规划者。\n先读板。', '品行原文透出（内容是什么就是什么，不翻译）');
  assert.equal(a.root, 'D:/w/alpha');
  assert.equal(a.running, false);
  assert.equal(a.live, true, '在座标 live');
  assert.equal(out.find((p) => p.id === 'peer-cold')!.live, false, '未在座 live=false（存在即活，在座只是状态）');
  assert.equal(out.find((p) => p.id === 'peer-running')!.running, true, 'running 状态随在座会话');
});

test('投递:idle 目标=submitExternal 起轮（用户气泡语义）；前缀 fromSunx+caller 归因随行', () => {
  seedDomain('peer-a', { title: 'Planner' });
  const target = fakeSession({ jid: 'peer-a', name: 'Planner', st: 'idle' });
  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-caller', fakeSession({ jid: 'caller-jid', name: 'Caller', st: 'running', runSeq: 7 }));
  sessions.set('s-a', target);

  const r = deliverSunxPeerMessage(sessions, 's-caller', 'peer-a', '第三列卡住了');
  assert.deepEqual(r, { ok: true, name: 'Planner', queued: false });
  assert.equal(target.sent.length, 1, 'idle 目标走 submitExternal（回显帧+起轮）');
  // 注入 md = 来源前缀 + 正文 + 回答提示行（用户二轮裁定「提示添加到这里」：随消息正文进模型面）
  assert.equal(
    target.sent[0]!.text,
    '[fromSunx: Caller (caller-jid)] 第三列卡住了\n\n(From another Sunx, not from the user. Reply to that Sunx with send_sunx_messages, to="caller-jid".)',
    '前缀格式+正文原样+回答提示行（英文单语——进模型上下文的文案恒英文）',
  );
  assert.deepEqual(target.sent[0]!.from, { id: 'caller-jid', name: 'Caller', runSeq: 7 }, '结构化归因随行（GUI 来源行+发送轮次锚，点击定位该轮）');
});

test('投递:running 目标=steer 入队（类似用户气泡直接进入排队，轮收束补跑）', () => {
  seedDomain('peer-a', { title: 'Planner' });
  const target = fakeSession({ jid: 'peer-a', name: 'Planner', st: 'running' });
  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-caller', fakeSession({ jid: 'caller-jid', name: 'Caller', st: 'idle' }));
  sessions.set('s-a', target);

  const r = deliverSunxPeerMessage(sessions, 's-caller', 'peer-a', '好了吗');
  assert.deepEqual(r, { ok: true, name: 'Planner', queued: true, queuedAhead: 0 }, '排队可见性:队列深度随回执透出(2026-12-07)');
  assert.equal(target.queued.length, 1, 'running 目标走队列');
  assert.equal(target.sent.length, 0);
  assert.deepEqual(target.queued[0]!.from, { id: 'caller-jid', name: 'Caller' });
});

test('投递:idle→running 受理竞态(409) 回退入队（不丢消息）', () => {
  seedDomain('peer-a', { title: 'Planner' });
  const target = fakeSession({ jid: 'peer-a', name: 'Planner', st: 'idle' });
  target.submitExternal = (text, _images, from) => { target.sent.push({ text, ...(from !== undefined ? { from } : {}) }); return { ok: false, status: 409 }; };
  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-caller', fakeSession({ jid: 'caller-jid', name: 'Caller', st: 'idle' }));
  sessions.set('s-a', target);
  const r = deliverSunxPeerMessage(sessions, 's-caller', 'peer-a', '竞态消息');
  assert.deepEqual(r, { ok: true, name: 'Planner', queued: true, queuedAhead: 0 }, '409 回退 steer，回执=已入队');
  assert.equal(target.queued.length, 1);
});

test('投递:未在座实例先 attach 开座再投递（ensureLive 缝；与点侧栏行同链）', () => {
  seedDomain('peer-a', { title: 'Planner' });
  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-caller', fakeSession({ jid: 'caller-jid', name: 'Caller', st: 'idle' }));
  // 目标未在座：ensureLive 模拟 attach（开座后 Map 里出现运行时）
  const ensureLive = (jid: string): boolean => {
    if (jid !== 'peer-a') return false;
    sessions.set('s-a2', fakeSession({ jid: 'peer-a', name: 'Planner', st: 'idle' }));
    return true;
  };
  const r = deliverSunxPeerMessage(sessions, 's-caller', 'peer-a', '开座投递', { ensureLive });
  assert.deepEqual(r, { ok: true, name: 'Planner', queued: false }, 'attach 后按 idle 常规投递');
  const a = sessions.get('s-a2') as FakeSession;
  assert.equal(a.sent.length, 1, '消息落到新开的座');
  // ensureLive 失败=不可开（未知档）→ 明确拒绝
  const bad = deliverSunxPeerMessage(sessions, 's-caller', 'peer-x', 'x', { ensureLive: () => false });
  assert.equal(bad.ok, false);
  assert.match((bad as { error: string }).error, /unknown or not openable/, '开座失败=named 拒绝');
});

test('投递拒绝:未知/未在座(无开座缝)/自己/非 sunx/caller 无 journal 各有明确原因', () => {
  seedDomain('peer-a', { title: 'Planner' });
  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-caller', fakeSession({ jid: 'caller-jid', name: 'Caller' }));
  sessions.set('s-a', fakeSession({ jid: 'peer-a', name: 'Planner' }));
  sessions.set('s-std', fakeSession({ jid: 'peer-std', name: 'Normal' }));
  (sessions.get('s-std') as { sessionKind: string }).sessionKind = 'standard';

  const cold = deliverSunxPeerMessage(sessions, 's-caller', 'peer-cold', 'x'); // 无 ensureLive 缝
  assert.equal(cold.ok, false);
  assert.match((cold as { error: string }).error, /unknown or not openable/, '无开座缝=未在座即拒');

  const self = deliverSunxPeerMessage(sessions, 's-caller', 'caller-jid', 'x');
  assert.equal(self.ok, false);
  assert.match((self as { error: string }).error, /yourself/, '不能发给自己');

  const notSunx = deliverSunxPeerMessage(sessions, 's-caller', 'peer-std', 'x');
  assert.equal(notSunx.ok, false);
  assert.match((notSunx as { error: string }).error, /not a Sunx session/, '非 sunx 会话拒绝');

  const noJournal = fakeSession({ jid: undefined, name: 'Draft' });
  sessions.set('s-draft', noJournal);
  const early = deliverSunxPeerMessage(sessions, 's-draft', 'peer-a', 'x');
  assert.equal(early.ok, false);
  assert.match((early as { error: string }).error, /no journal yet/, 'caller 未铸档=拒（首轮前无身份）');
});

test('群作用域：同群 list + 群目标行；跨群不列；回群主写房间；成员→成员镜像；跨群/归档拒绝', () => {
  const created = createGroup('测试群');
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const gid = created.group.id;
  const callerData = seedDomain('caller-jid', { groupId: gid });
  const aData = seedDomain('peer-a', { title: 'A', groupId: gid });
  const bData = seedDomain('peer-b', { title: 'B', groupId: gid });
  const xData = seedDomain('peer-x', { title: 'X', groupId: 'grp_other' });
  const archData = seedDomain('peer-arch', { title: 'Arch', groupId: gid, archived: true });

  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-caller', fakeSession({ jid: 'caller-jid', name: 'Caller', dataDir: callerData }));
  sessions.set('s-a', fakeSession({ jid: 'peer-a', name: 'A', dataDir: aData }));
  sessions.set('s-b', fakeSession({ jid: 'peer-b', name: 'B', dataDir: bData }));
  sessions.set('s-x', fakeSession({ jid: 'peer-x', name: 'X', dataDir: xData }));
  sessions.set('s-arch', fakeSession({ jid: 'peer-arch', name: 'Arch', dataDir: archData }));

  const out = listSunxPeers(sessions, 's-caller');
  const ids = out.map((p) => p.id);
  assert.deepEqual(ids.slice(0, 1), [gid], '群目标行置首');
  assert.deepEqual(ids.slice(1).sort(), ['peer-a', 'peer-b'], '只列同群未归档成员（排己）');
  assert.equal(out.find((p) => p.id === gid)?.name, '测试群');
  assert.equal(out.find((p) => p.id === gid)?.memberCount, 3, '成员数=caller+A+B（归档/跨群不计）');

  const toGroup = deliverSunxPeerMessage(sessions, 's-caller', gid, '回复群主');
  assert.deepEqual(toGroup, { ok: true, name: '测试群', queued: false, kind: 'group' }, '群目标回执 kind=group');
  const room1 = readRoom(gid);
  assert.equal(room1.messages.length, 1);
  assert.equal(room1.messages[0]!.kind, 'peer');
  assert.deepEqual(room1.messages[0]!.to, { id: gid, name: SUNX_GROUP_OWNER_NAME, kind: 'group' });
  assert.equal(room1.messages[0]!.from.id, 'caller-jid');

  const toA = deliverSunxPeerMessage(sessions, 's-caller', 'peer-a', '给 A');
  assert.deepEqual(toA, { ok: true, name: 'A', queued: false }, '成员目标回执不带 kind（旧形不变）');
  const room2 = readRoom(gid);
  assert.equal(room2.messages.length, 2, '成员→成员成功投递镜像到房间');
  assert.equal(room2.messages[1]!.to?.id, 'peer-a');

  const cross = deliverSunxPeerMessage(sessions, 's-caller', 'peer-x', 'x');
  assert.equal(cross.ok, false);
  assert.match((cross as { error: string }).error, /not in your group/, '跨群拒绝');
  const arch = deliverSunxPeerMessage(sessions, 's-caller', 'peer-arch', 'x');
  assert.equal(arch.ok, false);
  assert.match((arch as { error: string }).error, /archived Sunx instance/, '归档拒绝');
});

test('deliverToTarget：群主引用块进正文 + fromSunx kind=group；群/归档校验', () => {
  const aData = seedDomain('peer-a', { title: 'A' });
  const xData = seedDomain('peer-x', { title: 'X', groupId: 'grp_other' });
  const archData = seedDomain('peer-arch', { title: 'Arch', archived: true });
  const target = fakeSession({ jid: 'peer-a', name: 'A', dataDir: aData });
  const x = fakeSession({ jid: 'peer-x', name: 'X', dataDir: xData });
  const arch = fakeSession({ jid: 'peer-arch', name: 'Arch', dataDir: archData });
  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-a', target);
  sessions.set('s-x', x);
  sessions.set('s-arch', arch);
  const owner = { id: 'grp_default', name: SUNX_GROUP_OWNER_NAME, kind: 'group' as const };

  const r = deliverToTarget(sessions, owner, 'peer-a', '你好', {
    groupId: 'grp_default',
    quote: { name: 'A', text: '上一句' },
  });
  assert.deepEqual(r, { ok: true, name: 'A', queued: false });
  assert.equal(
    target.sent[0]!.text,
    '[fromSunx: group owner (grp_default)] > [A] 上一句\n你好\n\n(From the group owner via the group room, not typed directly in your session. Reply to the owner with send_sunx_messages, to="grp_default".)',
    '群主引用块在正文前部，回信提示指向群 id（群主形真值=用户经房间发言，恒英文）',
  );
  assert.deepEqual(target.sent[0]!.from, owner, 'fromSunx kind=group 随行');

  const img = 'data:image/png;base64,AAAA';
  const withImg = deliverToTarget(sessions, owner, 'peer-a', '', { groupId: 'grp_default', images: [img] });
  assert.equal(withImg.ok, true);
  assert.deepEqual(target.sent[1]!.images, [img], '图片随行到目标用户气泡（空文本纯图）');

  const cross = deliverToTarget(sessions, owner, 'peer-x', 'x', { groupId: 'grp_default' });
  assert.equal(cross.ok, false);
  assert.match((cross as { error: string }).error, /not in your group/);
  const archived = deliverToTarget(sessions, owner, 'peer-arch', 'x', { groupId: 'grp_default' });
  assert.equal(archived.ok, false);
  assert.match((archived as { error: string }).error, /archived Sunx instance/);
});

test('deliverToTarget：目标 awaiting(ask_question 挂起)拒投——回答在成员会话', () => {
  const aData = seedDomain('peer-a', { title: 'A' });
  const target = fakeSession({ jid: 'peer-a', name: 'A', dataDir: aData, pendingSnapshot: () => [{}] });
  const sessions = new Map<string, PeersSessionLike>();
  sessions.set('s-a', target);
  const r = deliverToTarget(sessions, { id: 'grp_default', name: SUNX_GROUP_OWNER_NAME, kind: 'group' }, 'peer-a', 'hi', { groupId: 'grp_default' });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /awaiting input/);
  assert.equal(target.sent.length + target.queued.length, 0, '挂起期间不投递');
});

// ===== 护栏三闸（2026-12-07 用户裁定「要加上限流和循环检测……发送时检测相关消息在排队,工具上
// 给出提示」）：连环深度上限拒发/排队重复拒发/queuedAhead 随回执透出 + 发送方滑动窗限流 =====

/** 工具面同款正文模板（deliverToTarget 单点装配——重复检测按全文比对，测试同形构造） */
function peerBody(from: { id: string; name: string }, text: string): string {
  return `[fromSunx: ${from.name} (${from.id})] ${text}\n\n(From another Sunx, not from the user. Reply to that Sunx with send_sunx_messages, to="${from.id}".)`;
}

test('循环深度闸:目标连续对等触发轮数到顶拒发(错误模型面可读),未到顶放行', () => {
  const at = fakeSession({ jid: 'peer-cap', name: 'Capped', depth: 8 });
  const below = fakeSession({ jid: 'peer-ok', name: 'Ok', depth: 7 });
  const sessions = new Map<string, PeersSessionLike>([['s-cap', at], ['s-ok', below]]);
  const r1 = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-cap', 'hi');
  assert.equal(r1.ok, false);
  assert.match((r1 as { error: string }).error, /peer loop guard/, '到顶拒发');
  assert.match((r1 as { error: string }).error, /report to the user/, '错误内含止损指引');
  assert.equal(at.sent.length, 0, '拒发不投递');
  const r2 = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-ok', 'hi');
  assert.equal(r2.ok, true, '未到顶放行');
  assert.equal(below.sent.length, 1);
});

test('排队重复拒发:同发送方同正文已在队=拒发不重排;异文放行', () => {
  const body = peerBody({ id: 'caller-jid', name: 'Caller' }, 'hi there');
  const q: SteerItem[] = [{ seq: 0, text: body, front: false, fromSunx: { id: 'caller-jid', name: 'Caller' } }];
  const target = fakeSession({ jid: 'peer-q', name: 'Busy', st: 'running', queueItems: q });
  const sessions = new Map<string, PeersSessionLike>([['s-q', target]]);
  const dup = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-q', 'hi there');
  assert.equal(dup.ok, false);
  assert.match((dup as { error: string }).error, /already queued/, '同文重复拒发');
  assert.equal(target.queued.length, 0, '拒发不重复入队');
  const fresh = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-q', 'different question');
  assert.equal(fresh.ok, true, '异文放行');
  const ok = fresh as { ok: true; queued: boolean; queuedAhead?: number };
  assert.equal(ok.queued, true);
  assert.equal(ok.queuedAhead, 1, '排队可见性:投递时队列长度随回执透出');
});

test('排队可见性:idle 直投无 queuedAhead;running 排队带队列长度', () => {
  const idle = fakeSession({ jid: 'peer-idle', name: 'Idle' });
  const busy = fakeSession({ jid: 'peer-busy', name: 'Busy', st: 'running' });
  const sessions = new Map<string, PeersSessionLike>([['s-i', idle], ['s-b', busy]]);
  const r1 = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-idle', 'a');
  assert.equal((r1 as { queued: boolean }).queued, false);
  assert.equal((r1 as { queuedAhead?: number }).queuedAhead, undefined, '起轮路径无排队深度');
  const r2 = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-busy', 'b');
  assert.equal((r2 as { queued: boolean }).queued, true);
  assert.equal((r2 as { queuedAhead?: number }).queuedAhead, 0, '空队列排队=深度 0');
});

test('发送方限流闸:窗口内超限拒发(错误可读);群主通道豁免;guard 缺席=不限流', () => {
  seedDomain('peer-rl', { title: 'Rl' });
  const target = fakeSession({ jid: 'peer-rl', name: 'Rl', st: 'running' });
  const caller = fakeSession({ jid: 'caller-jid', name: 'Caller' });
  const sessions = new Map<string, PeersSessionLike>([['s-c', caller], ['s-rl', target]]);
  const guard = new RateGuard(() => 1_000_000, 60_000, 2);
  const r1 = deliverSunxPeerMessage(sessions, 's-c', 'peer-rl', 'm1', { rateGuard: guard });
  const r2 = deliverSunxPeerMessage(sessions, 's-c', 'peer-rl', 'm2', { rateGuard: guard });
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  const r3 = deliverSunxPeerMessage(sessions, 's-c', 'peer-rl', 'm3', { rateGuard: guard });
  assert.equal(r3.ok, false);
  assert.match((r3 as { error: string }).error, /rate limited/, '超窗拒发');
  assert.match((r3 as { error: string }).error, /group id/, '错误内含群主通道逃生指引');
  assert.equal(target.queued.length, 2, '被拒发送不投递（前两条放行入队）');
  // 群主通道豁免（2026-12-07 用户裁定「限流后,可以发送给用户或者群主」）：限流拦截期间房间回写恒畅通
  const rEsc = deliverSunxPeerMessage(sessions, 's-c', 'grp_default', '向群主汇报', { rateGuard: guard });
  assert.equal(rEsc.ok, true, '限流拦截中群主通道放行');
  assert.equal((rEsc as { kind?: string }).kind, 'group', '回执=房间写');
  const rEsc2 = deliverSunxPeerMessage(sessions, 's-c', 'grp_default', '继续汇报', { rateGuard: guard });
  assert.equal(rEsc2.ok, true, '群主通道连发也不限流');
  // guard 缺席（既有路径回归锚）：不限流
  const r4 = deliverSunxPeerMessage(sessions, 's-c', 'peer-rl', 'm4');
  assert.equal(r4.ok, true, '无 guard=不限流（直调既有形态不变）');
});

test('群聊级限流配置：按发送者所属群上限生效（跨目标合计），0=不限流；群主通道仍豁免', () => {
  const created = createGroup('限流群');
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const gid = created.group.id;
  const callerData = seedDomain('limiter-caller', { groupId: gid });
  const aData = seedDomain('limiter-a', { title: 'A', groupId: gid });
  const bData = seedDomain('limiter-b', { title: 'B', groupId: gid });
  const sessions = new Map<string, PeersSessionLike>([
    ['s-c', fakeSession({ jid: 'limiter-caller', name: 'Caller', dataDir: callerData })],
    ['s-a', fakeSession({ jid: 'limiter-a', name: 'A', dataDir: aData })],
    ['s-b', fakeSession({ jid: 'limiter-b', name: 'B', dataDir: bData })],
  ]);
  const guard = new RateGuard(() => 1_000_000, 60_000, 5);
  assert.equal(updateGroup(gid, { peerRateLimitPerMinute: 1 }).ok, true, '群配置 1 条/分');
  assert.equal(deliverSunxPeerMessage(sessions, 's-c', 'limiter-a', 'm1', { rateGuard: guard }).ok, true);
  const blocked = deliverSunxPeerMessage(sessions, 's-c', 'limiter-b', 'm2', { rateGuard: guard });
  assert.equal(blocked.ok, false, '同群给不同成员发也合计到群上限，第 2 条被拒');
  assert.match((blocked as { error: string }).error, /cap 1/, '错误含群配置上限');
  assert.equal(deliverSunxPeerMessage(sessions, 's-c', gid, '向群主汇报', { rateGuard: guard }).ok, true, '群主通道恒豁免');
  assert.equal(updateGroup(gid, { peerRateLimitPerMinute: 0 }).ok, true, '群配置 0=不限流');
  assert.equal(deliverSunxPeerMessage(sessions, 's-c', 'limiter-b', 'm3', { rateGuard: guard }).ok, true, '0=不限流立即放行');
});

test('群聊级回环配置：按群上限拒发；0=不限制', () => {
  const created = createGroup('回环配置群');
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const gid = created.group.id;
  const targetData = seedDomain('loop-peer', { title: 'Loop', groupId: gid });
  const target = fakeSession({ jid: 'loop-peer', name: 'Loop', dataDir: targetData, depth: 3 });
  const sessions = new Map<string, PeersSessionLike>([['s-l', target]]);
  assert.equal(updateGroup(gid, { peerLoopDepthCap: 3 }).ok, true, '群配置回环上限 3');
  const blocked = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'loop-peer', 'hi', { groupId: gid });
  assert.equal(blocked.ok, false, '深度到群配置上限即拒发');
  assert.match((blocked as { error: string }).error, /peer loop guard hit \(3\+/, '错误含群配置上限');
  assert.equal(target.sent.length, 0, '拒发不投递');
  assert.equal(updateGroup(gid, { peerLoopDepthCap: 0 }).ok, true, '群配置 0=不限制');
  assert.equal(deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'loop-peer', 'hi', { groupId: gid }).ok, true, '0=不限制放行');
  assert.equal(target.sent.length, 1);
});

test('群聊级重复拦截开关：默认拦截排队同文重复；关闭后放行', () => {
  const created = createGroup('重复配置群');
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const gid = created.group.id;
  const targetData = seedDomain('dup-peer', { title: 'Dup', groupId: gid });
  const body = peerBody({ id: 'caller-jid', name: 'Caller' }, 'hi there');
  const q: SteerItem[] = [{ seq: 0, text: body, front: false, fromSunx: { id: 'caller-jid', name: 'Caller' } }];
  const target = fakeSession({ jid: 'dup-peer', name: 'Dup', dataDir: targetData, st: 'running', queueItems: q });
  const sessions = new Map<string, PeersSessionLike>([['s-d', target]]);
  const refused = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'dup-peer', 'hi there', { groupId: gid });
  assert.equal(refused.ok, false, '缺省拦截同文重复');
  assert.match((refused as { error: string }).error, /already queued/, '错误提示已在队');
  assert.equal(updateGroup(gid, { peerDuplicateGuard: false }).ok, true, '关闭重复拦截');
  const allowed = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'dup-peer', 'hi there', { groupId: gid });
  assert.equal(allowed.ok, true, '关闭后同文重复放行');
  assert.equal(target.queued.length, 1);
});

// ===== realtime 实时闸（2026-12-07 用户裁定「工具加特殊说明:发送消息是否需要对方实时收到;
// 选择是,有排队则强制阻断,返回排队的信息」）：排队元数据出队（条数/来源方/己方条数）,
// 其他 Sunx 消息内容零泄露（隔离口径——内容披露面=目标会话队列 chips,用户永远可见）=====

test('realtime 闸:忙+有排队强制阻断,元数据出队且零内容泄露;realtime=false 默认排队不阻断', () => {
  const otherBody = peerBody({ id: 'other-jid', name: '丙' }, '这是丙的私密消息内容-SECRET-CONTENT');
  const q: SteerItem[] = [
    { seq: 0, text: otherBody, front: false, fromSunx: { id: 'other-jid', name: '丙' } },
    { seq: 1, text: peerBody({ id: 'caller-jid', name: 'Caller' }, '我自己的排队消息'), front: false, fromSunx: { id: 'caller-jid', name: 'Caller' } },
  ];
  const busy = fakeSession({ jid: 'peer-rt', name: 'Rt', st: 'running', queueItems: q });
  const sessions = new Map<string, PeersSessionLike>([['s-rt', busy]]);
  const refused = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-rt', '需要实时', { realtime: true });
  assert.equal(refused.ok, false, '忙+有排队=强制阻断');
  const err = (refused as { error: string }).error;
  assert.match(err, /in realtime/, '拒绝语义=实时不可达');
  assert.match(err, /2 queued/, '排队条数随回执透出');
  assert.match(err, /丙/, '来源方名单透出');
  assert.match(err, /1 of them yours/, '己方条数透出');
  assert.equal(err.includes('SECRET-CONTENT'), false, '他人消息内容零泄露（隔离口径）');
  assert.equal(err.includes('我自己的排队消息'), false, '己方排队内容同样不出队（元数据 only）');
  assert.equal(busy.queued.length, 0, '阻断=零投递');
  // 默认（realtime 缺省）：排队放行不变（既有语义回归锚）
  const queued = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-rt', '不需要实时');
  assert.equal((queued as { queued: boolean }).queued, true, '缺省=异步排队照常');
});

test('realtime 闸:idle 无排队=正常起轮;群目标忽略 realtime（房间回写天然即时）', () => {
  seedDomain('peer-rt-idle', { title: 'RtIdle' });
  const idle = fakeSession({ jid: 'peer-rt-idle', name: 'Idle', st: 'idle' });
  const caller = fakeSession({ jid: 'caller-jid', name: 'Caller' });
  const sessions = new Map<string, PeersSessionLike>([['s-c', caller], ['s-i', idle]]);
  const r = deliverToTarget(sessions, { id: 'caller-jid', name: 'Caller' }, 'peer-rt-idle', 'realtime ping', { realtime: true });
  assert.equal(r.ok, true, 'idle+空队列=实时可达');
  assert.equal((r as { queued: boolean }).queued, false, '起轮路径');
  // 群目标：realtime 旗不阻断（房间回写即时语义）
  const rg = deliverSunxPeerMessage(sessions, 's-c', 'grp_default', '房间汇报', { rateGuard: new RateGuard(), realtime: true });
  assert.equal(rg.ok, true, '群目标 realtime 放行');
  assert.equal((rg as { kind?: string }).kind, 'group');
});
