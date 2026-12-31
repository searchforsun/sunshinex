import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { resolveDataDir } from '../config/data-dir';
import { parseJournalFile, sessionsDir } from '../session/journal';
import type { SurfaceActionPayload } from '../types';

const ACTION: SurfaceActionPayload = {
  version: '1.0',
  action: {
    name: 'order',
    surfaceId: 'quote',
    sourceComponentId: 'submit',
    timestamp: '2026-12-31T00:00:00.000Z',
    context: { qty: 2 },
    userMessage: 'Order this quote',
  },
  dataModel: { surfaceId: 'quote', dataModel: { qty: 2 } },
};

async function waitIdle(daemon: GuiDaemon, sid: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (daemon.get(sid)?.status() !== 'idle') {
    if (Date.now() > deadline) throw new Error('wait idle timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('HTTP submit/steer surfaceAction：校验、快照与 journal 往返', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-surface-action-'));
  const prev = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']), staticRoot: path.join(tmp, 'absent') });
  let close: (() => Promise<void>) | undefined;
  try {
    const s = await daemon.start({ port: 0, token: 'test-token' });
    close = s.close;
    const http = `http://127.0.0.1:${s.port}`;
    const H = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;
    const nr = await fetch(`${http}/session/new`, { method: 'POST', headers: H, body: JSON.stringify({ root: tmp }) });
    assert.equal(nr.status, 200);
    const sid = ((await nr.json()) as { sessionId: string }).sessionId;

    const bad = await fetch(`${http}/session/${sid}/submit`, { method: 'POST', headers: H, body: JSON.stringify({ goal: 'x', surfaceAction: { version: '1.0', action: { name: 'x' } } }) });
    assert.equal(bad.status, 400, '非法 surfaceAction submit 400');
    assert.match(((await bad.json()) as { error: string }).error, /INVALID_ARG/);

    const ok = await fetch(`${http}/session/${sid}/submit`, { method: 'POST', headers: H, body: JSON.stringify({ goal: 'Order this quote', surfaceAction: ACTION }) });
    assert.equal(ok.status, 202);
    await waitIdle(daemon, sid);

    const snap = (await (await fetch(`${http}/session/${sid}/snapshot`, { headers: H })).json()) as { messages: Array<{ kind: string; surfaceAction?: SurfaceActionPayload }> };
    assert.deepEqual(snap.messages.find((m) => m.kind === 'user')?.surfaceAction, ACTION, '快照 user 条携带 surfaceAction');

    const rt = daemon.get(sid)!;
    await rt.flushJournal();
    const jid = rt.attachedJournalId!;
    const rows = parseJournalFile(path.join(sessionsDir(resolveDataDir(tmp)), `${jid}.jsonl`)).events as Array<{ t?: string; kind?: string; surfaceAction?: SurfaceActionPayload }>;
    assert.deepEqual(rows.find((r) => r.t === 'seg' && r.kind === 'user')?.surfaceAction, ACTION, 'journal seg 行携带 surfaceAction');

    const badSteer = await fetch(`${http}/session/${sid}/steer`, { method: 'POST', headers: H, body: JSON.stringify({ text: 'x', surfaceAction: { nope: true } }) });
    assert.equal(badSteer.status, 400, '非法 surfaceAction steer 400');
    const steer = await fetch(`${http}/session/${sid}/steer`, { method: 'POST', headers: H, body: JSON.stringify({ text: 'Order this quote', surfaceAction: ACTION }) });
    assert.equal(steer.status, 200);
    const snap2 = (await (await fetch(`${http}/session/${sid}/snapshot`, { headers: H })).json()) as { queued: Array<{ surfaceAction?: SurfaceActionPayload }> };
    assert.deepEqual(snap2.queued[0]?.surfaceAction, ACTION, '排队快照携带 surfaceAction');
  } finally {
    await close?.();
    if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prev;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 目录锁清理失败不挡断言
    }
  }
});
