import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' };

async function waitFor(pred: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function pinEnv(base: string): () => void {
  const home = path.join(base, 'home');
  const projects = path.join(base, 'projects');
  fs.mkdirSync(home, { recursive: true });
  const keys = ['HOME', 'USERPROFILE', 'SUNSHINEX_DATA_DIR', 'SUNSHINEX_PROJECTS_DIR', 'SUNSHINEX_AUTO_MEMORY', 'SUNSHINEX_LEARNED_SKILLS'] as const;
  const saved = keys.map((k) => [k, process.env[k]] as const);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_PROJECTS_DIR = projects;
  process.env.SUNSHINEX_AUTO_MEMORY = 'off';
  process.env.SUNSHINEX_LEARNED_SKILLS = 'off';
  return () => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

test('POST /sessions/attach-by-id：跨项目与 SUNX 会话热/冷重开 + file 字段透出 + 异常码', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-attach-by-id-'));
  const restore = pinEnv(base);
  const wsRoot = path.join(base, 'ws-a');
  fs.mkdirSync(wsRoot, { recursive: true });
  let close1: (() => Promise<void>) | undefined;
  let close2: (() => Promise<void>) | undefined;
  try {
    // 进程 1：分别创建一个普通项目会话和一个 SUNX 会话并落盘
    const d1 = new GuiDaemon({
      model: new ScriptedAdapter(['{"done":true,"reply":"done"}', '{"done":true,"reply":"sunx-done"}']),
      staticRoot: path.join(base, 'dist-gui-absent'),
    });
    const s1 = await d1.start({ port: 0, token: 'test-token' });
    close1 = () => s1.close();
    const http1 = `http://127.0.0.1:${s1.port}`;

    const pRes = await (await fetch(`${http1}/session/new`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ root: wsRoot }),
    })).json() as { sessionId: string };
    await fetch(`${http1}/session/${pRes.sessionId}/submit`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ goal: 'hello project' }),
    });
    await waitFor(() => d1.get(pRes.sessionId)!.status() === 'idle');
    const projJid = d1.get(pRes.sessionId)!.attachedJournalId!;
    assert.ok(projJid.length > 0, '项目会话应已落盘');

    const xRes = await (await fetch(`${http1}/session/new`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ root: wsRoot, kind: 'sunx' }),
    })).json() as { sessionId: string };
    const sunxJid = d1.get(xRes.sessionId)!.attachedJournalId!;
    assert.ok(sunxJid.length > 0, 'SUNX 出生即铸档');

    // 验证列表接口均透出真实磁盘绝对路径 file
    const sunxRows = await (await fetch(`${http1}/sunx/sessions`, { headers: AUTH })).json() as Array<{ id: string; file?: string }>;
    const sunxRow = sunxRows.find((r) => r.id === sunxJid);
    assert.ok(sunxRow?.file?.endsWith(`${sunxJid}.jsonl`), '/sunx/sessions 行应带 .jsonl 绝对路径');

    const groupResp = await (await fetch(`${http1}/sunx/groups`, { headers: AUTH })).json() as { groups: Array<{ id: string; file?: string }> };
    assert.ok(groupResp.groups.length > 0 && groupResp.groups[0]!.file?.endsWith('room.jsonl'), '/sunx/groups 行应带 room.jsonl 绝对路径');

    await close1();
    close1 = undefined;

    // 进程 2（全新 daemon，冷启动）：按 journalId 分别打开项目会话与 SUNX 会话
    const d2 = new GuiDaemon({
      model: new ScriptedAdapter([]),
      staticRoot: path.join(base, 'dist-gui-absent'),
    });
    const s2 = await d2.start({ port: 0, token: 'test-token' });
    close2 = () => s2.close();
    const http2 = `http://127.0.0.1:${s2.port}`;

    // 非法 id → 400；不存在 id → 404
    const bad = await fetch(`${http2}/sessions/attach-by-id`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ journalId: '../etc/passwd' }),
    });
    assert.equal(bad.status, 400);

    const miss = await fetch(`${http2}/sessions/attach-by-id`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ journalId: 'sess_00000000-0000-4000-8000-000000000000' }),
    });
    assert.equal(miss.status, 404);

    // 冷开项目会话
    const rProj1 = await fetch(`${http2}/sessions/attach-by-id`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ journalId: projJid }),
    });
    assert.equal(rProj1.status, 200);
    const jProj1 = await rProj1.json() as { ok: boolean; sessionId: string; root: string };
    assert.equal(jProj1.ok, true);
    assert.equal(path.resolve(jProj1.root), path.resolve(wsRoot));

    // 二次同 id 热命中，复用同一 sessionId
    const rProj2 = await fetch(`${http2}/sessions/attach-by-id`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ journalId: projJid }),
    });
    assert.equal(rProj2.status, 200);
    const jProj2 = await rProj2.json() as { sessionId: string };
    assert.equal(jProj2.sessionId, jProj1.sessionId, '已在座会话热命中复用同一 runtime');

    // 打开 SUNX 会话
    const rSunx = await fetch(`${http2}/sessions/attach-by-id`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ journalId: sunxJid }),
    });
    assert.equal(rSunx.status, 200);
    const jSunx = await rSunx.json() as { ok: boolean; sessionId: string; kind?: string };
    assert.equal(jSunx.ok, true);
    assert.equal(jSunx.kind, 'sunx');
  } finally {
    await close1?.();
    await close2?.();
    restore();
    fs.rmSync(base, { recursive: true, force: true });
  }
});
