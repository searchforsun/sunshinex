import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import { deliverSunxPeerMessage } from './sunx-peers';

/**
 * 对等连环深度语义（2026-12-07 用户裁定「成员互发要加上限流和循环检测」）daemon 合同（真实运行时）：
 * ①对等投递起轮即计——A→B 后 B.peerTurnDepth()==1（deliverToTarget 起轮路径）；
 * ②真实用户提交归零——B 收到用户消息后深度回 0（环的解锁=用户在场）；
 * ③对向独立计数——B→A 后 A 深度 1、B 深度不受影响（乒乓每跳双方都在涨,多方环任一节点到顶即断）。
 */

/** 轮询等待：20ms 片轮询直至 pred 为真，超时抛错（daemon.contract.test 同形） */
async function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 环境钉位（daemon.sunx-active.test 同纪律）：HOME 重定向临时目录 */
function pinSunxEnv(base: string): () => void {
  const home = path.join(base, 'home');
  const projects = path.join(base, 'projects');
  fs.mkdirSync(home, { recursive: true });
  const keys = ['HOME', 'USERPROFILE', 'SUNSHINEX_DATA_DIR', 'SUNSHINEX_PROJECTS_DIR', 'SUNSHINEX_AUTO_MEMORY', 'SUNSHINEX_LEARNED_SKILLS'] as const;
  const saved = keys.map((k) => [k, process.env[k]] as const);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_PROJECTS_DIR = projects;
  return () => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

async function startDaemon(model: ModelAdapter, base: string): Promise<{ daemon: GuiDaemon; http: string; close: () => Promise<void> }> {
  const daemon = new GuiDaemon({ model, staticRoot: path.join(base, 'dist-gui-absent') });
  const s = await daemon.start({ port: 0, token: 'test-token' });
  return { daemon, http: `http://127.0.0.1:${s.port}`, close: () => s.close() };
}

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' };

async function newSession(http: string, body: Record<string, unknown>): Promise<{ sessionId: string }> {
  const r = await fetch(`${http}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify(body) });
  const text = await r.text();
  assert.equal(r.status, 200, `session/new 应 200：${text}`);
  return JSON.parse(text) as { sessionId: string };
}

test('对等连环深度:投递起轮即计、用户提交归零、对向独立', async () => {
  const base = tmpdir('sunshinex-serve-loop-a-');
  const restore = pinSunxEnv(base);
  let close: (() => Promise<void>) | undefined;
  try {
    const root = path.join(base, 'ws-a');
    fs.mkdirSync(root, { recursive: true });
    const d = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), base);
    close = d.close;
    const { sessionId: sidA } = await newSession(d.http, { root, kind: 'sunx', name: '甲' });
    const { sessionId: sidB } = await newSession(d.http, { root, kind: 'sunx', name: '乙' });
    const rtA = d.daemon.get(sidA)!;
    const rtB = d.daemon.get(sidB)!;
    const jidA = rtA.attachedJournalId!;
    const jidB = rtB.attachedJournalId!;
    assert.equal(rtB.peerTurnDepth(), 0, '出生零深度');
    const sessions = new Map([[sidA, rtA], [sidB, rtB]]);
    // ① A→B：起轮即计（run 在途深度已 1——拒发判据不等轮收束）
    const r1 = deliverSunxPeerMessage(sessions, sidA, jidB, 'hello from A');
    assert.equal(r1.ok, true, `投递应成功：${r1.ok ? '' : (r1 as { error: string }).error}`);
    assert.equal((r1 as { queued: boolean }).queued, false, 'idle 目标=起轮');
    assert.equal(rtB.peerTurnDepth(), 1, '对等触发轮起跑即计 1');
    await waitFor(() => rtB.status() === 'idle', 15_000);
    assert.equal(rtB.peerTurnDepth(), 1, '轮收束后深度保留（连续对等语境仍在）');
    // ② 用户提交归零（环的解锁=用户在场）
    const sub = await fetch(`${d.http}/session/${sidB}/submit`, { method: 'POST', headers: AUTH, body: JSON.stringify({ goal: '用户直接指令' }) });
    assert.equal(sub.status, 202, '用户提交应 202');
    assert.equal(rtB.peerTurnDepth(), 0, '用户输入归零');
    await waitFor(() => rtB.status() === 'idle', 15_000);
    // ③ 对向独立：B→A 只涨 A 的深度
    const r2 = deliverSunxPeerMessage(sessions, sidB, jidA, 'hello from B');
    assert.equal(r2.ok, true);
    assert.equal(rtA.peerTurnDepth(), 1, 'A 深度随对等投递+1');
    assert.equal(rtB.peerTurnDepth(), 0, '发送方深度不动（深度按接收方记）');
  } finally {
    await close?.();
    restore();
  }
});
