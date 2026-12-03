import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import { parseJournalFile, sessionsDir, writeSessionMeta } from '../session/journal';
import { sunxDomainDir } from '../config/data-dir';

/**
 * sunx 舰队启动即活跃（2026-12-03 用户裁定「应用重启时，所有的sunx都是处于活跃状态」）daemon 合同：
 * ①boot 活跃扫——daemon 重启后零点击，sunx 容器全域非归档档逐个后台开座（activate:false——
 *   activeId 不被抢占），GUI 侧栏行自此带在座 status；
 * ②中断恢复免点击——域档未决挂起素材（pending-open 无 resolve 对位）随 boot attach 自动起
 *   R9 恢复唤醒轮（<session-restored> notice 落链、run 收束回 idle），无需用户打开会话；
 * ③自声明定时唤醒免点击——域档未触发 wake-schedule 行随 boot 重布防，过期项立即补发一次
 *   （firedAt 终态行落档 + <schedule-wake> notice 落链）；
 * ④归档域跳过——archived meta 在场不开座（用户收起语义 + retention 保留期清档不被隔挡）。
 */

/** 轮询等待：20ms 片轮询直至 pred 为真，超时抛错（daemon.contract.test 同形；谓词可异步） */
async function waitFor(pred: () => boolean | Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await pred())) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 环境钉位（sunx-domain.test pinSunxEnv 同纪律）：HOME 重定向临时目录（sunx 域容器随 HOME）、
 *  SUNSHINEX_PROJECTS_DIR 钉 tmp、解除 DATA_DIR——缺省推导链真实行走。返回恢复函数 */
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

/** daemon 装配（sunx-domain.test 同形）：staticRoot 指向不存在目录保静态面不挂载 */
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

/** 域内 journal 行读面（sunx-domain.test 同款寻址单点） */
function domainJournalRows(jid: string): Array<Record<string, unknown>> {
  const file = path.join(sessionsDir(sunxDomainDir(jid)), `${jid}.jsonl`);
  return parseJournalFile(file).events as unknown as Array<Record<string, unknown>>;
}

/** 机制行直铸（fixture 专用——行面=journal.log 同形 jsonl 追加） */
function appendJournalRow(jid: string, row: Record<string, unknown>): void {
  const file = path.join(sessionsDir(sunxDomainDir(jid)), `${jid}.jsonl`);
  fs.appendFileSync(file, JSON.stringify(row) + '\n', 'utf8');
}

interface SunxRow {
  id: string;
  status?: string;
  archived?: boolean;
  liveSessionId?: string;
}

async function sunxRows(http: string): Promise<SunxRow[]> {
  const r = await fetch(`${http}/sunx/sessions`, { headers: AUTH });
  assert.equal(r.status, 200, 'sunx/sessions 应 200');
  return (await r.json()) as SunxRow[];
}

function rowOf(rows: readonly SunxRow[], jid: string): SunxRow {
  const row = rows.find((x) => x.id === jid);
  assert.ok(row !== undefined, `sunx/sessions 应含 ${jid}`);
  return row;
}

/** 创 sunx 并铸 journalId（域主出生即铸档——sunx-domain.test ① 同链） */
async function createSunx(http: string, daemon: GuiDaemon, root: string, name: string): Promise<string> {
  const { sessionId } = await newSession(http, { root, kind: 'sunx', name, charter: 'FLEET-PROBE' });
  const jid = daemon.get(sessionId)!.attachedJournalId;
  assert.ok(jid !== undefined, '创建即铸 journalId');
  return jid;
}

// ═══════════════ ① boot 活跃扫：零点击全域开座、不抢激活席、归档跳过 ═══════════════

test('① fleet boot：重启后零点击 sunx 全域在座（status=idle）且 activeId 不被抢占；归档域不开座', async () => {
  const base = tmpdir('sunshinex-serve-fleet-a-');
  const restore = pinSunxEnv(base);
  let closeB: (() => Promise<void>) | undefined;
  try {
    const root = path.join(base, 'ws-a');
    fs.mkdirSync(root, { recursive: true });
    const dA = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), base);
    const jid1 = await createSunx(dA.http, dA.daemon, root, '舰队甲');
    const jid2 = await createSunx(dA.http, dA.daemon, root, '舰队乙');
    // 归档乙（用户收起语义——retention 清档判据同源）
    writeSessionMeta(sunxDomainDir(jid2), jid2, { archived: true, archivedAt: Date.now() });
    await dA.close();

    // 重启 B：零 HTTP 会话开座动作——boot 活跃扫独立承担
    const dB = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), base);
    closeB = dB.close;
    const rows = await sunxRows(dB.http);
    assert.equal(rowOf(rows, jid1).status, 'idle', '非归档域 boot 即在座（idle）');
    const row2 = rowOf(rows, jid2);
    assert.equal(row2.archived, true, '归档标注随列');
    assert.equal(row2.status, undefined, '归档域不开座（无 status 标注）');
    assert.equal(row2.liveSessionId, undefined, '归档域无 live 运行时');
    assert.equal(dB.daemon.activeId(), undefined, 'activate:false——后台开座不抢激活席（GUI 上次会话照常接管）');
  } finally {
    await closeB?.();
    restore();
  }
});

// ═══════════════ ② 中断恢复免点击：未决挂起素材随 boot 起恢复轮 ═══════════════

test('② fleet boot 恢复轮：pending-open 未决素材随重启自动起 <session-restored> 重估轮并收束 idle', async () => {
  const base = tmpdir('sunshinex-serve-fleet-b-');
  const restore = pinSunxEnv(base);
  let closeB: (() => Promise<void>) | undefined;
  try {
    const root = path.join(base, 'ws-a');
    fs.mkdirSync(root, { recursive: true });
    const dA = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), base);
    const jid = await createSunx(dA.http, dA.daemon, root, '恢复甲');
    // 铸未决挂起（daemon 重启蒸发在内存表——档上 open 行无 resolve 对位=恢复轮素材源）
    appendJournalRow(jid, { t: 'pending-open', pid: 'p-fleet-1', kind: 'ask', req: { question: 'boot probe question?' } });
    await dA.close();

    const dB = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"ack"}']), base);
    closeB = dB.close;
    // 零点击：恢复轮 notice 落链（<session-restored> 定性标签）且素材列随通知文在场
    await waitFor(() => domainJournalRows(jid).some((e) => JSON.stringify(e).includes('<session-restored>')), 15_000);
    const notice = domainJournalRows(jid).find((e) => JSON.stringify(e).includes('<session-restored>'));
    assert.ok(JSON.stringify(notice).includes('boot probe question?'), '未决素材随恢复轮通知文在场');
    // 轮收束：boot 开座行回到 idle
    await waitFor(async () => rowOf(await sunxRows(dB.http), jid).status === 'idle', 15_000);
  } finally {
    await closeB?.();
    restore();
  }
});

// ═══════════════ ③ 自声明定时唤醒免点击：未触发档随 boot 重布防补发 ═══════════════

test('③ fleet boot 定时唤醒：未触发 wake-schedule 行随重启自动布防，过期项补发一次（firedAt 终态+<schedule-wake> 落链）', async () => {
  const base = tmpdir('sunshinex-serve-fleet-c-');
  const restore = pinSunxEnv(base);
  let closeB: (() => Promise<void>) | undefined;
  try {
    const root = path.join(base, 'ws-a');
    fs.mkdirSync(root, { recursive: true });
    const dA = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), base);
    const jid = await createSunx(dA.http, dA.daemon, root, '定时甲');
    appendJournalRow(jid, { t: 'wake-schedule', id: 'sched-1', fireAt: Date.now() - 2_000, note: 'boot catch-up probe' });
    await dA.close();

    const dB = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"resumed"}']), base);
    closeB = dB.close;
    // 零点击：过期调度补发——firedAt 终态行落档（「补发一次」闸门）+ <schedule-wake> notice 落链
    await waitFor(() => domainJournalRows(jid).some((e) => e.t === 'wake-schedule' && (e as { firedAt?: number }).firedAt !== undefined), 15_000);
    assert.ok(domainJournalRows(jid).some((e) => JSON.stringify(e).includes('<schedule-wake>')), '定时唤醒通知文落链');
    await waitFor(async () => rowOf(await sunxRows(dB.http), jid).status === 'idle', 15_000);
  } finally {
    await closeB?.();
    restore();
  }
});
