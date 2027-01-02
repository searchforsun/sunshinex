// 群组面 HTTP 集成（2026-11-26 群组规格 P0/P1）：建群/建 Sunx 归群/群列表详情/房间读取/查询/
// 群主发送（@all 回执、命令结果、破坏件 @all 400、room-only）/改名/删除保护。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

async function waitFor(pred: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('waitFor timeout');
}

test('群组 HTTP：建群/归群/群列表/详情/房间/发送回执/命令/查询/改名/删除保护', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-group-http-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevSunx = process.env.SUNSHINEX_SUNX_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  // 群容器由 SUNSHINEX_SUNX_DIR 单点重定向（data-dir 头注 ②）；不设会把测试群/域写进用户 ~/.sunshinex
  process.env.SUNSHINEX_SUNX_DIR = path.join(tmp, 'sunx');
  const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}', '{"done":true,"reply":"ok"}', '{"done":true,"reply":"ok"}']) });
  const s = await daemon.start({ port: 0, token: 'test-token' });
  const base = `http://127.0.0.1:${s.port}`;
  try {
    const created = await (await fetch(`${base}/sunx/groups`, { method: 'POST', headers: AUTH, body: JSON.stringify({ name: '研发群' }) })).json() as { ok: true; group: { id: string; name: string } };
    const gid = created.group.id;
    const newSunx = async (name: string): Promise<string> => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: tmp, kind: 'sunx', name, groupId: gid }) });
      assert.equal(r.status, 200, '新建 Sunx 归群');
      return ((await r.json()) as { sessionId: string }).sessionId;
    };
    await newSunx('A');
    await newSunx('B');

    const sessions = await (await fetch(`${base}/sunx/sessions`, { headers: AUTH })).json() as Array<{ id: string; title?: string; groupId?: string }>;
    const aRow = sessions.find((r) => r.title === 'A');
    assert.ok(aRow, 'A 在 SUNX 行集');
    assert.equal(aRow!.groupId, gid, '行投影 groupId');
    const aJid = aRow!.id;

    const groups = await (await fetch(`${base}/sunx/groups`, { headers: AUTH })).json() as { groups: Array<{ id: string; name: string; memberCount: number; isDefault: boolean }> };
    const g = groups.groups.find((x) => x.id === gid);
    assert.equal(g?.name, '研发群');
    assert.equal(g?.memberCount, 2, '成员数（未归档）');
    assert.equal(groups.groups.find((x) => x.isDefault)?.id, 'grp_default');

    const detail = await (await fetch(`${base}/sunx/groups/${gid}`, { headers: AUTH })).json() as { members: unknown[]; owner: { kind: string } };
    assert.equal(detail.members.length, 2);
    assert.equal(detail.owner.kind, 'group');

    const send = await fetch(`${base}/sunx/groups/${gid}/send`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '@全体成员 你好', mentionAll: true }) });
    assert.equal(send.status, 200);
    const sent = await send.json() as { ok: true; messageId: string; targets: unknown[] };
    assert.equal(sent.targets.length, 2);

    await waitFor(async () => {
      const r = await (await fetch(`${base}/sunx/groups/${gid}/messages`, { headers: AUTH })).json() as { messages: Array<{ id: string; deliveries?: unknown[] }> };
      const m = r.messages.find((x) => x.id === sent.messageId);
      return m?.deliveries?.length === 2;
    }, 5000);
    const room = await (await fetch(`${base}/sunx/groups/${gid}/messages`, { headers: AUTH })).json() as {
      messages: Array<{ id: string; kind: string; from: { kind?: string; name: string }; text: string; targets?: unknown[]; deliveries?: Array<{ ok: boolean }> }>;
      cursor: number;
    };
    const human = room.messages.find((x) => x.id === sent.messageId)!;
    assert.equal(human.kind, 'human');
    assert.deepEqual(human.from, { id: gid, name: 'group owner', kind: 'group' });
    assert.equal(human.deliveries?.length, 2);
    assert.ok(human.deliveries!.every((d) => d.ok === true), '两个目标均受理');
    assert.ok(room.cursor >= 1, '房间 cursor 为事件 seq');

    const cmd = await fetch(`${base}/sunx/groups/${gid}/send`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '/status', mentions: [aJid] }) });
    assert.equal(cmd.status, 200);
    await waitFor(async () => {
      const r = await (await fetch(`${base}/sunx/groups/${gid}/messages`, { headers: AUTH })).json() as { messages: Array<{ kind: string; command?: string }> };
      return r.messages.some((x) => x.kind === 'command' && x.command === '/status');
    }, 5000);
    const afterCmd = await (await fetch(`${base}/sunx/groups/${gid}/messages`, { headers: AUTH })).json() as { messages: Array<{ kind: string; command?: string; from: { id: string } }> };
    const commandMsg = afterCmd.messages.find((x) => x.kind === 'command' && x.command === '/status');
    assert.equal(commandMsg?.from.id, aJid, '命令结果来自目标 Sunx');

    // 群聊控制命令（2026-11-27）：/clear 清排队、/stop 暂停执行+队列、/continue 恢复队列
    const attached = await fetch(`${base}/sunx/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: aJid }) });
    assert.equal(attached.status, 200, 'A 显式 attach 取 live session');
    const aLive = ((await attached.json()) as { sessionId: string }).sessionId;
    const steer = await fetch(`${base}/session/${aLive}/steer`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '排队清理测试' }) });
    assert.equal(steer.status, 200, '预置一条排队');
    const clearSend = await fetch(`${base}/sunx/groups/${gid}/send`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '/clear', mentions: [aJid] }) });
    assert.equal(clearSend.status, 200, '/clear 受理');
    await waitFor(async () => {
      const r = await (await fetch(`${base}/sunx/groups/${gid}/messages`, { headers: AUTH })).json() as { messages: Array<{ kind: string; command?: string; from: { id: string } }> };
      return r.messages.some((x) => x.kind === 'command' && x.command === '/clear' && x.from.id === aJid);
    }, 5000);
    const snapCleared = await (await fetch(`${base}/session/${aLive}/snapshot`, { headers: AUTH })).json() as { queued: unknown[] };
    assert.equal(snapCleared.queued.length, 0, '/clear 清空排队');
    // 群控制回执旁车随房间命令行（P4a Task 5：HTTP i18n 增量字段,写档英文不变——铸造恒取
    // other 形态固定不变形模板,n=1 同发 messages 串,en 屈折归 P5）
    const afterClear = await (await fetch(`${base}/sunx/groups/${gid}/messages`, { headers: AUTH })).json() as {
      messages: Array<{ kind: string; command?: string; text?: string; i18n?: { key: string; params?: Record<string, unknown> } }>;
    };
    const clearRow = afterClear.messages.find((x) => x.kind === 'command' && x.command === '/clear');
    assert.ok(clearRow !== undefined, '/clear 回执行在房间');
    assert.equal(clearRow.text, 'Cleared 1 queued messages', '回执写档英文=词库 en 通道串逐字（固定模板）');
    assert.deepEqual(clearRow.i18n, { key: 'notice.group.cleared', params: { count: 1 } }, '回执行随行 sidecar（HTTP 增量字段）');

    const stopSend = await fetch(`${base}/sunx/groups/${gid}/send`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '/stop', mentions: [aJid] }) });
    assert.equal(stopSend.status, 200, '/stop 受理');
    await waitFor(async () => (await (await fetch(`${base}/session/${aLive}/snapshot`, { headers: AUTH })).json() as { queuePaused: boolean }).queuePaused === true, 5000);
    const continueSend = await fetch(`${base}/sunx/groups/${gid}/send`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '/continue', mentions: [aJid] }) });
    assert.equal(continueSend.status, 200, '/continue 受理');
    await waitFor(async () => (await (await fetch(`${base}/session/${aLive}/snapshot`, { headers: AUTH })).json() as { queuePaused: boolean }).queuePaused === false, 5000);

    const destructive = await fetch(`${base}/sunx/groups/${gid}/send`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '/delete', mentionAll: true }) });
    assert.equal(destructive.status, 400, '@all 破坏件禁止');
    const roomOnly = await fetch(`${base}/sunx/groups/${gid}/send`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: '仅记录' }) });
    assert.equal(roomOnly.status, 200);
    const roomOnlyBody = await roomOnly.json() as { targets: unknown[] };
    assert.equal(roomOnlyBody.targets.length, 0, 'room-only');

    const hits = await (await fetch(`${base}/sunx/groups/${gid}/search?q=${encodeURIComponent('你好')}`, { headers: AUTH })).json() as { results: unknown[] };
    assert.ok(hits.results.length >= 1, '查询命中');

    const renamed = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ name: '研发二群' }) });
    assert.equal(renamed.status, 200);
    const rateSet = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ peerRateLimitPerMinute: 12 }) });
    assert.equal(rateSet.status, 200, '群聊级限流配置写入');
    const rateGroup = await rateSet.json() as { group: { peerRateLimitPerMinute?: number } };
    assert.equal(rateGroup.group.peerRateLimitPerMinute, 12, '响应回读限流上限');
    const detailAfterRate = await (await fetch(`${base}/sunx/groups/${gid}`, { headers: AUTH })).json() as { group: { peerRateLimitPerMinute?: number } };
    assert.equal(detailAfterRate.group.peerRateLimitPerMinute, 12, '群详情携带限流上限');
    const badRate = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ peerRateLimitPerMinute: -1 }) });
    assert.equal(badRate.status, 400, '非法限流配置 400');
    const clearedRate = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ peerRateLimitPerMinute: null }) });
    assert.equal(clearedRate.status, 200, 'null 清除限流覆盖');
    const clearedGroup = await clearedRate.json() as { group: { peerRateLimitPerMinute?: number } };
    assert.equal(clearedGroup.group.peerRateLimitPerMinute, undefined, '清除后回缺省');
    const hideSet = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ hideMemberInteractions: true }) });
    assert.equal(hideSet.status, 200, '隐藏成员交互开关写入');
    const hideGroup = await hideSet.json() as { group: { hideMemberInteractions?: boolean } };
    assert.equal(hideGroup.group.hideMemberInteractions, true, '响应回读隐藏开关');
    const badHide = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ hideMemberInteractions: 'yes' }) });
    assert.equal(badHide.status, 400, '非布尔隐藏开关 400');
    const loopSet = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ peerLoopDepthCap: 4 }) });
    assert.equal(loopSet.status, 200, '回环次数配置写入');
    const loopGroup = await loopSet.json() as { group: { peerLoopDepthCap?: number } };
    assert.equal(loopGroup.group.peerLoopDepthCap, 4, '响应回读回环次数');
    const dupSet = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ peerDuplicateGuard: false }) });
    assert.equal(dupSet.status, 200, '重复拦截开关写入');
    const dupGroup = await dupSet.json() as { group: { peerDuplicateGuard?: boolean } };
    assert.equal(dupGroup.group.peerDuplicateGuard, false, '响应回读重复拦截开关');
    const badLoop = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ peerLoopDepthCap: -1 }) });
    assert.equal(badLoop.status, 400, '非法回环次数 400');
    const badDup = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ peerDuplicateGuard: 'no' }) });
    assert.equal(badDup.status, 400, '非法重复拦截开关 400');
    const delGroup = await fetch(`${base}/sunx/groups/${gid}`, { method: 'DELETE', headers: AUTH });
    assert.equal(delGroup.status, 200, '删除群聊连同成员');
    const afterDelDetail = await fetch(`${base}/sunx/groups/${gid}`, { headers: AUTH });
    assert.equal(afterDelDetail.status, 404, '群记录已删');
    const afterDelSessions = await (await fetch(`${base}/sunx/sessions`, { headers: AUTH })).json() as Array<{ id: string; groupId?: string }>;
    assert.equal(afterDelSessions.some((r) => r.groupId === gid), false, '群成员会话已删');
    assert.equal(fs.existsSync(path.join(tmp, 'sunx', aJid)), false, '成员域数据已删');
    assert.equal(fs.existsSync(path.join(tmp, 'sunx-groups', gid)), false, '群房间数据已删');
    const delDefault = await fetch(`${base}/sunx/groups/grp_default`, { method: 'DELETE', headers: AUTH });
    assert.equal(delDefault.status, 409, '默认群不可删');
    const tmpGroup = await (await fetch(`${base}/sunx/groups`, { method: 'POST', headers: AUTH, body: JSON.stringify({ name: '临时群' }) })).json() as { group: { id: string } };
    assert.equal((await fetch(`${base}/sunx/groups/${tmpGroup.group.id}`, { method: 'DELETE', headers: AUTH })).status, 200, '空群可删');
  } finally {
    await s.close();
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevSunx === undefined) delete process.env.SUNSHINEX_SUNX_DIR;
    else process.env.SUNSHINEX_SUNX_DIR = prevSunx;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

/* ─── 4B-3：群详情 rev 单调版本戳（GUI 轮询判等单点） ─────────────────────────────────── */

/** 永挂适配器（同 daemon.ws.test 形）：成员 run 停在 model-start——成员行 running=true 可观测 */
class HangingRevAdapter {
  readonly provider = 'hanging-rev';
  calls = 0;
  async chat(req: { signal?: AbortSignal }): Promise<never> {
    this.calls++;
    const signal = req.signal;
    return new Promise((_, reject) => {
      if (signal?.aborted) return reject(new Error('Task interrupted'));
      signal?.addEventListener('abort', () => reject(new Error('Task interrupted')), { once: true });
    });
  }
}

test('群详情 rev：单调整数——无变化轮询同值;改名/成员运行态起落自增（GUI rev 判等前提）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-group-rev-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevSunx = process.env.SUNSHINEX_SUNX_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  process.env.SUNSHINEX_SUNX_DIR = path.join(tmp, 'sunx');
  const daemon = new GuiDaemon({ model: new HangingRevAdapter() as unknown as ConstructorParameters<typeof GuiDaemon>[0]['model'] });
  const s = await daemon.start({ port: 0, token: 'test-token' });
  const base = `http://127.0.0.1:${s.port}`;
  try {
    const created = await (await fetch(`${base}/sunx/groups`, { method: 'POST', headers: AUTH, body: JSON.stringify({ name: 'rev 群' }) })).json() as { group: { id: string } };
    const gid = created.group.id;
    const nr = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: tmp, kind: 'sunx', name: 'A', groupId: gid }) });
    assert.equal(nr.status, 200);
    const sidA = ((await nr.json()) as { sessionId: string }).sessionId;

    const detail = async (): Promise<{ rev: number; members: Array<{ running: boolean; updatedAt: number }> }> =>
      (await (await fetch(`${base}/sunx/groups/${gid}`, { headers: AUTH })).json()) as { rev: number; members: Array<{ running: boolean; updatedAt: number }> };

    // 成员行 settle（新建会话的 journal 落盘 mtime 会收尾移动——等成员行 updatedAt 稳定后再断言静止）
    let settled = await detail();
    await waitFor(async () => {
      const cur = await detail();
      if (cur.members[0]?.updatedAt === settled.members[0]?.updatedAt) return true;
      settled = cur;
      return false;
    }, 5000);
    // 静止态：rev 为数字;连续两拍无变化 ⇒ 同值（GUI 判等短路的前提）
    const d0 = settled;
    assert.equal(typeof d0.rev, 'number', 'rev 在场且为数字');
    assert.ok(Number.isInteger(d0.rev) && d0.rev >= 1, 'rev 为 ≥1 整数');
    const d0b = await detail();
    assert.equal(d0b.rev, d0.rev, '无 detail 可见变更 ⇒ rev 不动');

    // 改名（群记录变更）⇒ rev 自增
    const ren = await fetch(`${base}/sunx/groups/${gid}`, { method: 'PATCH', headers: AUTH, body: JSON.stringify({ name: 'rev 群二' }) });
    assert.equal(ren.status, 200);
    const d1 = await detail();
    assert.ok(d1.rev > d0.rev, '改名 ⇒ rev 自增');

    // 成员运行态迁移（挂起 run ⇒ running=true）⇒ rev 自增;中断收束（running=false）再自增
    const sub = await fetch(`${base}/session/${sidA}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '挂起跑' }) });
    assert.equal(sub.status, 202);
    let d2 = d1;
    await waitFor(async () => {
      d2 = await detail();
      return d2.members[0]?.running === true && d2.rev > d1.rev;
    }, 5000);
    assert.ok(d2.rev > d1.rev, '成员 running 翻起 ⇒ rev 自增');
    const ir = await fetch(`${base}/session/${sidA}/interrupt`, { method: 'POST', headers: AUTH });
    assert.equal(ir.status, 200);
    let d3 = d2;
    await waitFor(async () => {
      d3 = await detail();
      return d3.members[0]?.running === false && d3.rev > d2.rev;
    }, 5000);
    assert.ok(d3.rev > d2.rev, '成员收束 ⇒ rev 再自增');
    // 收束后静止（journal 收尾写落定）：rev 稳定
    let settled3 = await detail();
    await waitFor(async () => {
      const cur = await detail();
      if (cur.members[0]?.updatedAt === settled3.members[0]?.updatedAt) return true;
      settled3 = cur;
      return false;
    }, 5000);
    const d3b = await detail();
    assert.equal(d3b.rev, settled3.rev, '静止后 rev 不动');
  } finally {
    await s.close();
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevSunx === undefined) delete process.env.SUNSHINEX_SUNX_DIR;
    else process.env.SUNSHINEX_SUNX_DIR = prevSunx;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
