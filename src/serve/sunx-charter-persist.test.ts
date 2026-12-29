// Sunx 品性编辑的持久化口径（2026-12-28 用户报障「记忆压缩后不知道当时订的品性」）：
// POST /charter 保持「当前快照冻结旧层 + 链尾替代行」前缀缓存纪律，同时登记 ContextManager 待装层；
// 重启（meta.charterText 恢复当前品性 + attach 同步待装层）后下一次压缩重建快照装入新章程，旧章程清除。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import { parseJournalFile, readSessionMeta, sessionsDir } from '../session/journal';
import { sunxDomainDir } from '../config/data-dir';

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

async function waitIdle(http: string, sid: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const r = await fetch(`${http}/session/${sid}/snapshot`, { headers: AUTH });
    assert.equal(r.status, 200);
    const s = (await r.json()) as { status?: string };
    if (s.status === 'idle') return;
    if (Date.now() > deadline) throw new Error('waitIdle 超时');
    await new Promise((res) => setTimeout(res, 20));
  }
}

async function startDaemon(base: string, model: ModelAdapter): Promise<{ daemon: GuiDaemon; http: string; close: () => Promise<void> }> {
  const daemon = new GuiDaemon({ model, staticRoot: path.join(base, 'dist-gui-absent') });
  const s = await daemon.start({ port: 0, token: 'test-token' });
  return { daemon, http: `http://127.0.0.1:${s.port}`, close: () => s.close() };
}

test('品性编辑→重启→压缩：压缩点冻结快照装入新章程（旧章程清除），最新 ctx-snap 同步且重开仍在', { timeout: 60_000 }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-charter-persist-'));
  const savedSunxDir = process.env.SUNSHINEX_SUNX_DIR;
  process.env.SUNSHINEX_SUNX_DIR = path.join(base, 'sunx');
  let closeA: (() => Promise<void>) | undefined;
  let closeB: (() => Promise<void>) | undefined;
  try {
    const root = path.join(base, 'ws');
    fs.mkdirSync(root, { recursive: true });
    const OLD = 'OLD CHARTER';
    const NEW = 'NEW CHARTER\n第二行规则';
    const OLD_LAYER = `Your name: 管家.\n\n${OLD}`;
    const NEW_LAYER = `Your name: 管家.\n\n${NEW}`;

    // 进程 A：出生 → 一轮（链有可折叠素材）→ 用户编辑品性（立即生效的链尾替代行；快照冻结旧层）
    const a = await startDaemon(base, new ScriptedAdapter(['{"done":true,"reply":"ok"}']));
    closeA = a.close;
    const created = await fetch(`${a.http}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root, kind: 'sunx', name: '管家', charter: OLD }) });
    assert.equal(created.status, 200);
    const sid = ((await created.json()) as { sessionId: string }).sessionId;
    const sub = await fetch(`${a.http}/session/${sid}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: 'probe round one' }) });
    assert.equal(sub.status, 202);
    await waitIdle(a.http, sid);
    const sessionA = a.daemon.get(sid)!;
    const jid = sessionA.attachedJournalId!;
    const domain = sunxDomainDir(jid);

    const edit = await fetch(`${a.http}/session/${sid}/charter`, { method: 'POST', headers: AUTH, body: JSON.stringify({ text: NEW }) });
    assert.equal(edit.status, 200);
    assert.deepEqual(await edit.json(), { ok: true, charterRev: 2 });
    assert.equal(readSessionMeta(domain, jid).charterText, NEW, 'meta.charterText 落新文');
    assert.ok(sessionA.runtime.harness.context.chainView().some((st) => st.observation.includes(`[charter v2] supersedes the earlier charter; from now on follow the charter below.\n\n${NEW}`)), '链尾替代行立即可见');
    assert.equal(sessionA.runtime.harness.context.snapshotExport().sig.charter, OLD_LAYER, '编辑当帧不重建快照（前缀缓存纪律）');

    await sessionA.teardown();
    await closeA();
    closeA = undefined;

    // 进程 B（重启，未压缩）：读面/链回放跟编辑文；落档快照仍是出生旧层，但待装层已同步为当前品性
    const b = await startDaemon(base, new ScriptedAdapter([]));
    closeB = b.close;
    const ar = await fetch(`${b.http}/sunx/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
    assert.equal(ar.status, 200, 'sunx/attach 200');
    const reopenedSid = ((await ar.json()) as { sessionId: string }).sessionId;
    const reopened = b.daemon.get(reopenedSid)!;
    const g1 = await fetch(`${b.http}/session/${reopenedSid}/charter`, { headers: AUTH });
    assert.deepEqual(await g1.json(), { text: NEW, charterRev: 2 }, '重启后读面保持编辑文');
    assert.equal(reopened.runtime.harness.context.snapshotExport().sig.charter, OLD_LAYER, '重启回种仍为落档旧快照（当前前缀稳定）');
    assert.ok(reopened.runtime.harness.context.chainView().some((st) => st.observation.includes('[charter v2]')), '链回放含替代行');

    // 压缩点：快照重建装入当前品性（新章程不因链行折叠丢失）
    const cmd = await fetch(`${b.http}/session/${reopenedSid}/command`, { method: 'POST', headers: AUTH, body: JSON.stringify({ line: '/compact' }) });
    assert.equal(cmd.status, 200, '/compact 200');
    assert.equal(reopened.runtime.harness.context.snapshotExport().sig.charter, NEW_LAYER, '压缩后冻结快照装入新章程（名字行+品性合成）');
    const snapContents = reopened.runtime.harness.context.snapshotView().map((i) => i.content);
    assert.ok(snapContents.includes(NEW_LAYER), '快照正文含新章程');
    assert.ok(!snapContents.includes(OLD_LAYER), '旧章程从快照移除（不双份）');
    await reopened.flushJournal(); // 缓冲 journal 异步在飞窗收口（4A-4 读-your-writes 可见性）
    const rows = parseJournalFile(path.join(sessionsDir(domain), `${jid}.jsonl`)).events as Array<{ t?: string; sig?: { charter?: string } }>;
    const snaps = rows.filter((r) => r.t === 'ctx-snap');
    assert.ok(snaps.length >= 2, '压缩后追加新 ctx-snap 行');
    assert.equal(snaps[snaps.length - 1]?.sig?.charter, NEW_LAYER, '最新 ctx-snap sig.charter=新章程合成层');

    // 再重启：新快照/读面继续存活
    await reopened.teardown();
    await closeB();
    closeB = undefined;
    const c = await startDaemon(base, new ScriptedAdapter([]));
    closeB = c.close;
    const ar2 = await fetch(`${c.http}/sunx/attach`, { method: 'POST', headers: AUTH, body: JSON.stringify({ journalId: jid }) });
    assert.equal(ar2.status, 200);
    const reopened2Sid = ((await ar2.json()) as { sessionId: string }).sessionId;
    const reopened2 = c.daemon.get(reopened2Sid)!;
    assert.equal(reopened2.runtime.harness.context.snapshotExport().sig.charter, NEW_LAYER, '压缩后的新快照跨重开存活');
    const g2 = await fetch(`${c.http}/session/${reopened2Sid}/charter`, { headers: AUTH });
    assert.deepEqual(await g2.json(), { text: NEW, charterRev: 2 });
  } finally {
    await closeA?.().catch(() => undefined);
    await closeB?.().catch(() => undefined);
    if (savedSunxDir === undefined) delete process.env.SUNSHINEX_SUNX_DIR;
    else process.env.SUNSHINEX_SUNX_DIR = savedSunxDir;
    fs.rmSync(base, { recursive: true, force: true });
  }
});
