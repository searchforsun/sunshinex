import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionKernel } from '../session/kernel';
import { kernelEventRows, reduceSegRows } from '../session/seglog';
import { SessionJournal, markSessionArchived, parseJournalFile, rewindCutOfTurn, sessionsDir } from '../session/journal';
import { StubAdapter, ScriptedAdapter, type ModelAdapter } from '../model/adapter';
import { MemoryStore } from '../harness/memory/store';
import type { I18nSidecar, SessionEvent, ApprovalRequest, ApprovalDecision } from '../types';
import { SessionRuntime } from './session';
import type { DaemonFrame } from './daemon-wire';
import { resolvePendingApprovalOn } from './session-approval';
import { runCommand } from './session-commands';
import { handleBranch, type SessionHandlerIo } from './session-handlers';
import { createSessionIn, attachSessionIn, type SessionLifecycleIo } from './session-lifecycle';
import { renderNoticeText, setLanguage, getLanguage, entryTexts } from '../i18n';
import { localizeCommandResultText } from '../tui/command-entry';
import { SessionController } from '../tui/session';
import type { ContextWindow } from '../harness/context/window';

/**
 * P2 Task 1 协议基座：i18n sidecar 旁车字段全链线程（零行为变化）。
 * 四断言钉行为契约（不钉装配细节）：
 * ① 内存直通——SessionEvent 带 i18n 时，pump 后 KernelEntry 携带同值 sidecar（notice 与 tool-result 双归约路径，error 同 notice 行路径附带覆盖）；
 * ② journal 往返——条目经 seg 行落盘 → parseJournalFile → reduceSegRows 回放后 i18n 深等存活（notice 走 seg 行、tool 走 seg 行+seg-update 回填两条行路）；
 * ③ 旧形态兼容——不带 i18n 的事件产条目无 i18n 字段（undefined 且键不落），回放档零新键；
 * ④ 快照可见——kernel.replay()（daemon 快照 messages 数据源）中条目携带 i18n。
 * 本任务零行为变化：生产调用面尚不发射 i18n，仅协议通道打通。
 */

const NOTICE_SIDECAR: I18nSidecar = { key: 'daemon.notice.modelSwitched', params: { from: 'base', to: 'large' } };
const TOOL_SIDECAR: I18nSidecar = { key: 'daemon.tool.compactDone', params: { before: 1200, after: 400 } };
const ERROR_SIDECAR: I18nSidecar = { key: 'daemon.error.runFailed' };

function ev(type: SessionEvent['type'], text?: string, payload?: Record<string, unknown>, i18n?: I18nSidecar, ts = 4242): SessionEvent {
  return { type, ts, ...(text !== undefined ? { text } : {}), ...(payload !== undefined ? { payload } : {}), ...(i18n !== undefined ? { i18n } : {}) };
}

test('sidecar threads through kernel entry, seg row, journal round-trip and snapshot', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-session-sidecar-'));
  try {
    const dataDir = path.join(tmp, 'data');
    const j = new SessionJournal(dataDir);
    j.start();
    const journalId = j.currentId!;
    // 生产写形复刻（serve/session persistKernelEvent 同规则）：内核段级事件 → kernelEventRows → j.log
    const k = new SessionKernel({ onKernelEvent: (kev) => { for (const row of kernelEventRows(kev)) j.log(row); } });

    // 双归约路径 + 一条旧形态对照（无 i18n）：
    k.pump(ev('notice', 'Model switched to large', undefined, NOTICE_SIDECAR, 4242));
    k.pump(ev('tool-call', '/compact', { callId: 'c1', input: {} }, undefined, 4243));
    k.pump(ev('tool-result', 'Context compacted (ctx 1200 → 400 tokens)', { callId: 'c1', ok: true }, TOOL_SIDECAR, 4244));
    k.pump(ev('notice', 'legacy plain notice', undefined, undefined, 4245)); // 旧形态：零 i18n
    k.pump(ev('error', 'boom', undefined, ERROR_SIDECAR, 4246)); // error 归约路径

    // 断言一 + 四：kernel.replay() 快照条目携带同值 sidecar（内存直通）
    const live = k.replay();
    const liveNotice = live.find((e) => e.kind === 'notice' && e.md === 'Model switched to large');
    assert.ok(liveNotice !== undefined, 'notice 条目在档');
    assert.deepEqual(liveNotice.i18n, NOTICE_SIDECAR, 'notice 条目内存直通同值 sidecar');
    const liveTool = live.find((e) => e.kind === 'tool' && e.callId === 'c1');
    assert.ok(liveTool !== undefined, 'tool 条目在档（callId 配对回填）');
    assert.deepEqual(liveTool.i18n, TOOL_SIDECAR, 'tool-result 条目内存直通同值 sidecar');
    const liveError = live.find((e) => e.kind === 'error' && e.md === 'boom');
    assert.ok(liveError !== undefined, 'error 条目在档');
    assert.deepEqual(liveError.i18n, ERROR_SIDECAR, 'error 条目内存直通同值 sidecar');

    // 断言三：旧形态事件产条目无 i18n 字段（undefined 且键不落——旧档形态逐字节不变）
    const legacyLive = live.find((e) => e.kind === 'notice' && e.md === 'legacy plain notice');
    assert.ok(legacyLive !== undefined, '旧形态 notice 条目在档');
    assert.equal(legacyLive.i18n, undefined, '旧形态条目 i18n 为 undefined');
    assert.equal('i18n' in legacyLive, false, '旧形态条目零 i18n 键（无值不携带）');

    // 断言二：journal 往返——seg 行落盘 → parseJournalFile → reduceSegRows 回放后 i18n 原样存活
    const rows = parseJournalFile(path.join(sessionsDir(dataDir), journalId + '.jsonl')).events;
    const replayed = reduceSegRows(rows);
    const rpNotice = replayed.find((e) => e.kind === 'notice' && e.md === 'Model switched to large');
    assert.ok(rpNotice !== undefined, 'notice seg 行回放在档');
    assert.deepEqual(rpNotice.i18n, NOTICE_SIDECAR, 'notice i18n 经档往返深等存活');
    const rpTool = replayed.find((e) => e.kind === 'tool' && e.callId === 'c1');
    assert.ok(rpTool !== undefined, 'tool 条目回放在档（seg 行 + seg-update 回填）');
    assert.deepEqual(rpTool.i18n, TOOL_SIDECAR, 'tool i18n 经 seg-update 回填往返深等存活');
    const rpError = replayed.find((e) => e.kind === 'error' && e.md === 'boom');
    assert.ok(rpError !== undefined, 'error seg 行回放在档');
    assert.deepEqual(rpError.i18n, ERROR_SIDECAR, 'error i18n 经档往返深等存活');

    // 断言三（回放面）：旧形态行回放条目同样零 i18n 键
    const legacyRp = replayed.find((e) => e.kind === 'notice' && e.md === 'legacy plain notice');
    assert.ok(legacyRp !== undefined, '旧形态 notice 回放在档');
    assert.equal(legacyRp.i18n, undefined, '旧形态回放条目 i18n 为 undefined');
    assert.equal('i18n' in legacyRp, false, '旧形态回放条目零 i18n 键');
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 收口目录偶发锁，不挡断言
    }
  }
});

// ——————————————————————————————————————————————————————————————————————————————
// P2 Task 4 BatchA：produce 侧 userNotice 铸造位点（三代表）——帧 text 与现行英文串逐字节一致、
// i18n 旁车值正确、zh 渲染经 renderNoticeText 命中词库。控制器级直构（session.wake.test withSession
// 同形态：nextSeq/broadcast/mintPid 注入桩，不起 HTTP/WS）。
// ——————————————————————————————————————————————————————————————————————————————

/** 控制器级装配样板：SUNSHINEX_DATA_DIR 钉文件私有 tmp，帧收集器在手；model 可注入（exit_plan 用例=ScriptedAdapter 出牌） */
async function withRuntime(fn: (ctx: { session: SessionRuntime; frames: DaemonFrame[]; tmp: string }) => Promise<void>, model: ModelAdapter = new StubAdapter()): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sidecar-batcha-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  let seq = 0;
  const frames: DaemonFrame[] = [];
  const session = new SessionRuntime({
    id: 's1',
    root: tmp,
    model,
    nextSeq: () => {
      seq += 1;
      return seq;
    },
    broadcast: (f) => frames.push(f),
    mintPid: () => 'pt1',
  });
  const prevLang = getLanguage();
  try {
    await fn({ session, frames, tmp });
  } finally {
    setLanguage(prevLang);
    await session.teardown().catch(() => undefined);
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 收口目录偶发锁，不挡断言
    }
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
  }
}

/** 有界轮询（替代固定 sleep 的并行负载稳定面）：条件就绪即返，步 15ms、死线 2s——超时断言失败
 *  带条件名写明等待对象。固定 sleep 在全量并行负载下不保证 journal 批量窗内落盘（实测一次
 *  rewind 读盘扑空 400≠200；隔离恒绿），改以「消费面前提就绪」为条件轮询 */
async function pollUntil(ready: () => boolean, label: string, deadlineMs = 2000): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (ready()) return;
    if (Date.now() - start > deadlineMs) assert.fail(`轮询超时(${deadlineMs}ms)：${label}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

function noticeFrame(frames: DaemonFrame[], prefix: string): { type?: string; text?: string; i18n?: I18nSidecar } | undefined {
  const f = frames.find((fr) => fr.kind === 'event' && fr.e?.type === 'notice' && typeof fr.e.text === 'string' && fr.e.text.startsWith(prefix));
  return f?.kind === 'event' ? f.e : undefined;
}

function assertZhRendering(text: string, i18n: I18nSidecar | undefined, zh: string): void {
  setLanguage('zh');
  assert.equal(renderNoticeText(text, i18n, (md) => md), zh, 'zh 渲染经 renderNoticeText 命中词库');
  setLanguage('en');
  assert.equal(renderNoticeText(text, i18n, (md) => md), text, 'en 渲染=词库 en 通道与铸造英文逐字节同源');
}

test('BatchA approval 回执位点：帧 text 逐字不变 + i18n 旁车正确 + zh 渲染经 renderNoticeText', async () => {
  await withRuntime(async ({ session, frames }) => {
    const req: ApprovalRequest = { id: 'a1', kind: 'command', subject: 'ls' };
    let decided: ApprovalDecision | undefined;
    session.pending.set('pt1', { kind: 'approval', req, resolve: (d) => { decided = d; } });
    assert.equal(resolvePendingApprovalOn(session, 'pt1', 'allow'), true);
    assert.equal(decided, 'allow', '回填语义不变');
    const e = noticeFrame(frames, 'approval pt1 resolved: allow');
    assert.ok(e !== undefined, 'notice 帧在');
    assert.equal(e.text, 'approval pt1 resolved: allow', '帧 text 与现行英文串逐字节一致');
    assert.deepEqual(e.i18n, { key: 'notice.approval.resolvedAllow', params: { pid: 'pt1' } }, 'i18n 旁车值正确（裁决闭包拆键）');
    assertZhRendering(e.text!, e.i18n, '审批 pt1 已裁决：允许');
  });
});

test('BatchA auto-wake 触顶位点：帧 text 逐字不变 + 无参旁车零 params 键 + zh 渲染经 renderNoticeText', async () => {
  // SUNSHINEX_MAX_WAKE_CHAIN=1：首次 consumeChain 入账、第二次触顶即发 onLimit（生产闭包=构造期注入）
  const prevChain = process.env.SUNSHINEX_MAX_WAKE_CHAIN;
  process.env.SUNSHINEX_MAX_WAKE_CHAIN = '1';
  await withRuntime(async ({ session, frames }) => {
    try {
      assert.equal(session.wake.consumeChain(), true, '首唤入账');
      assert.equal(session.wake.consumeChain(), false, '连续唤醒触顶');
      const e = noticeFrame(frames, 'auto-wake limit reached');
      assert.ok(e !== undefined, 'notice 帧在');
      assert.equal(e.text, 'auto-wake limit reached (no user message in between)', '帧 text 与现行英文串逐字节一致');
      assert.deepEqual(e.i18n, { key: 'notice.wake.autoWakeLimit' }, '无参 key 铸造零 params 字段');
      assertZhRendering(e.text!, e.i18n, '连续唤醒已达上限（期间无用户消息）');
    } finally {
      if (prevChain === undefined) delete process.env.SUNSHINEX_MAX_WAKE_CHAIN;
      else process.env.SUNSHINEX_MAX_WAKE_CHAIN = prevChain;
    }
  });
});

test('BatchA rewind 文件回退位点（handleBranch 真链）：帧 text 逐字不变 + i18n 旁车正确 + zh 渲染经 renderNoticeText', async () => {
  await withRuntime(async ({ frames, tmp }) => {
    const root = path.join(tmp, 'proj');
    fs.mkdirSync(root, { recursive: true });
    const lifecycle: SessionLifecycleIo = {
      sessions: new Map(),
      model: new StubAdapter(),
      nextSeq: () => 1,
      mintPid: () => 'pt1',
      broadcast: (f) => frames.push(f),
      setActive: () => {},
      watchProject: () => {},
      unwatchProject: () => {},
    };
    const c = createSessionIn(lifecycle, root);
    assert.ok(c.ok, `createSessionIn: ${c.ok ? '' : c.error.message}`);
    const src = lifecycle.sessions.get(c.value.sessionId)!;
    src.ensureJournalMinted();
    src.pump({ type: 'user', text: 'turn one', ts: Date.now() }); // 转录 user 段行
    // 轮锚点（GUI 档形态：listAnchors 落链 task 行——journal sink 订阅随 appendChain 落 chain 行）
    src.runtime.harness.context.appendChain([{ action: 'task', observation: 'turn one' }]);
    const jid = src.attachedJournalId;
    assert.ok(jid !== undefined, '源档在档');
    // journal 40ms 批量窗落盘——轮询等 rewind 的读盘面前提（任务轮锚点自盘上档解出，与
    // handleBranch 同一判定）就绪；固定 sleep 在并行负载下偶发不足（400≠200 实测，见 pollUntil）
    const srcFile = path.join(sessionsDir(src.dataDir), `${jid}.jsonl`);
    await pollUntil(() => {
      try {
        return rewindCutOfTurn(parseJournalFile(srcFile), 1) !== undefined;
      } catch {
        return false; // 档未落盘（首窗前 assertJournalLoadable 抛）=未就绪
      }
    }, '任务轮锚点落盘');
    // SessionHandlerIo 桩：readJson/send 捕获，createSession/attach 委托生命周期真链（ rewind 位点全真）
    let sent: { status: number; body: unknown } | undefined;
    const io: SessionHandlerIo = {
      send: (_res, status, body) => {
        sent = { status, body };
      },
      readJson: async () => ({ ok: true as const, body: { turn: 1, restoreFiles: true } }),
      sessionFor: () => undefined,
      sessions: lifecycle.sessions,
      denyPendingFor: () => undefined,
      broadcastFrame: (f) => frames.push(f),
      model: lifecycle.model,
      attach: (id, journalId2) => attachSessionIn(lifecycle, id, journalId2),
      createSession: (root2, opts) => createSessionIn(lifecycle, root2, opts),
      defaultScratchRoot: () => root,
      resolveApproval: () => false,
      resolveAsk: () => false,
      resolvePlanApproval: () => false,
    };
    try {
      await handleBranch(io, {} as http.IncomingMessage, {} as http.ServerResponse, c.value.sessionId, 'rewind');
      assert.equal(sent?.status, 200, 'rewind 落 200');
      const e = noticeFrame(frames, 'Files rewound (');
      assert.ok(e !== undefined, 'rewind notice 帧在');
      assert.equal(e.text, 'Files rewound (0 restored, 0 removed, 0 skipped)', '帧 text 与现行英文串逐字节一致（空计划零计数）');
      assert.deepEqual(e.i18n, { key: 'notice.rewind.files', params: { restored: 0, removed: 0, skipped: 0 } }, 'i18n 旁车值正确（三计数闭包入参）');
      assertZhRendering(e.text!, e.i18n, '文件已回退(恢复 0、删除 0、跳过 0)');
    } finally {
      for (const [, s] of lifecycle.sessions) await s.teardown().catch(() => undefined);
    }
  });
});

// ——————————————————————————————————————————————————————————————————————————————
// P2 Task 5 BatchB：/memory 回执族端到端（tool-row 双路径试点）——runCommand 真链三面同携：
// ① 完成 tool-result 事件帧（live 面源）text 逐字不变+i18n 旁车；② 内核 tool 条目（配对归约，
// Task 1 协议线程）同值旁车；③ 快照 messages（EntryViews CommandEntryView 完成回执面数据源）
// 同值旁车。zh 渲染经 renderNoticeText 命中词库（GUI 渲染面值另钉 i18n-notice.test BatchB 组）。
// ——————————————————————————————————————————————————————————————————————————————

function toolResultFrame(frames: DaemonFrame[], text: string): { type?: string; text?: string; i18n?: I18nSidecar; payload?: Record<string, unknown> } | undefined {
  const f = frames.find((fr) => fr.kind === 'event' && fr.e?.type === 'tool-result' && fr.e.text === text);
  return f?.kind === 'event' ? f.e : undefined;
}

test('BatchB /memory none：tool-result 帧 text 逐字不变 + 内核条目与快照同携 sidecar', async () => {
  await withRuntime(async ({ session, frames }) => {
    assert.equal(await runCommand(session, '/memory'), 'ok');
    const e = toolResultFrame(frames, 'No memories yet');
    assert.ok(e !== undefined, 'tool-result 帧在');
    assert.equal(e.text, 'No memories yet', '帧 text 与现行英文串逐字节一致');
    assert.deepEqual(e.i18n, { key: 'notice.memory.none' }, '无参 key 铸造零 params 字段');
    assertZhRendering(e.text!, e.i18n, '暂无记忆');
    // 内核 tool 条目（tool-result 配对归约路径）同值旁车
    const entry = session.sessionKernel.replay().find((m) => m.kind === 'tool' && m.name === '/memory' && m.result?.text === 'No memories yet');
    assert.ok(entry !== undefined, '内核 tool 条目在档');
    assert.deepEqual(entry.i18n, { key: 'notice.memory.none' }, '内核条目同携 sidecar');
    // 快照路径（snapshotResponse.messages=内核条目直序列化——GUI 完成回执面数据源）同值旁车
    const snap = session.snapshotResponse().messages.find((m) => m.kind === 'tool' && m.result?.text === 'No memories yet');
    assert.ok(snap !== undefined, '快照条目在档');
    assert.deepEqual(snap.i18n, { key: 'notice.memory.none' }, '快照路径同携 sidecar');
  });
});

test('BatchB /memory list：count/list 参数旁车三面同值 + zh 词库渲染（多行 list 原样透传）', async () => {
  await withRuntime(async ({ session, frames }) => {
    const store = new MemoryStore(session.root);
    const a = store.add({ type: 'user', description: '用户偏好结论先行', body: '回答先给结论', created: '2026-01-01' });
    const b = store.add({ type: 'project', description: '项目使用 pnpm', body: '包管理器 pnpm', created: '2026-01-02' });
    assert.ok(a.ok && b.ok, '种子记忆写入');
    assert.equal(await runCommand(session, '/memory'), 'ok');
    const rendered = store.list().map((r, i) => `${i + 1}. ${r.slug} [${r.type}] ${r.description}`).join('\n');
    const expected = `Persistent memories (2):\n${rendered}`;
    const e = toolResultFrame(frames, expected);
    assert.ok(e !== undefined, 'tool-result 帧在');
    assert.equal(e.text, expected, '帧 text 与现行英文串逐字节一致（interpolate en 通道=旧模板输出同文）');
    assert.deepEqual(e.i18n, { key: 'notice.memory.list', params: { count: 2, list: rendered } }, 'count/list 参数旁车值正确');
    assertZhRendering(e.text!, e.i18n, `持久记忆（2 条）：\n${rendered}`);
    const entry = session.sessionKernel.replay().find((m) => m.kind === 'tool' && m.result?.text === expected);
    assert.ok(entry !== undefined, '内核 tool 条目在档');
    assert.deepEqual(entry.i18n, e.i18n, '内核条目同携 sidecar');
    const snap = session.snapshotResponse().messages.find((m) => m.kind === 'tool' && m.result?.text === expected);
    assert.ok(snap !== undefined, '快照条目在档');
    assert.deepEqual(snap.i18n, e.i18n, '快照路径同携 sidecar');
  });
});

/**
 * capacity 双源字节钉（终审 Minor 修复）：容量提醒有两个独立文案源——
 * ①store.capacityNotice() 直用硬编码英文串（工具出参/命令面等无 sidecar 消费方）；
 * ②词库 notice.memory.capacity en 模板（sidecar 组合面 `[memory] saved: {slugs} — <容量段>`）。
 * 本钉断言两源尾段（首个 ` — ` 之后的容量段）经四参数替换后逐字节一致：任一单侧改动不同步
 * 即红，双源漂移零存活。前缀段（saved 声明）在位断言防止分隔符漂移致切片错位假绿。
 */
test('capacity 双源字节钉：store.capacityNotice() 尾段与词库 notice.memory.capacity en 尾段逐字节同源', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sidecar-cap-'));
  try {
    const store = new MemoryStore(path.join(tmp, 'root'), { dataDir: path.join(tmp, 'data') });
    for (let i = 0; i < 160; i += 1) {
      const w = store.put({ slug: `n${i}`, type: 'project', description: `fact ${i}`, body: `body ${i}` });
      assert.equal(w.ok, true, `fixture 第 ${i} 条写入应成功（未超限）`);
    }
    const notice = store.capacityNotice();
    assert.ok(notice !== null, 'fixture 160 条应近满（行数 ≥80% 上限）');
    const en = entryTexts('notice.memory.capacity')?.text.en;
    assert.ok(typeof en === 'string' && en.length > 0, '词库缺 notice.memory.capacity 的 en 文本');
    const sep = ' — ';
    assert.ok(en.startsWith(`[memory] saved: {slugs}${sep}`), '词库模板前缀段（saved 声明 + 首分隔符）在位');
    const suffixTpl = en.slice(en.indexOf(sep) + sep.length);
    const near = store.capacityNear();
    assert.ok(near !== null, 'fixture 结构化读数在档');
    const expected = suffixTpl
      .replace(/\{lines\}/g, String(near.lines))
      .replace(/\{maxLines\}/g, String(near.maxLines))
      .replace(/\{bytes\}/g, String(near.bytes))
      .replace(/\{maxBytes\}/g, String(near.maxBytes));
    assert.equal(notice, expected, 'capacityNotice() 输出与词库 en 尾段（四参数替换后）逐字节一致——单侧改动不同步即红');
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 收口目录偶发锁，不挡断言
    }
  }
});

// ——————————————————————————————————————————————————————————————————————————————
// P4a Task 1：/compact 四件套（daemon 铸造 + 状态校验）。六键 canonical=notice.compact.*（running/
// activity/done/failed/interrupted/compressed，daemon/TUI 共用）：① 命令回执 Compressed 三面同携
// ② 提交前置自动压缩 done 三面同携 ③ 状态校验——失败回执零 sidecar（动态文本不铸 done 键）
// ④ 中断回执铸 interrupted 键（命令面与提交前置双点位）⑤ live 命令回执臂传 e.i18n ⑥ 未注册键
// 分支回落 fallback。帧 text 与现行英文串逐字节一致是本组硬约束。
// ——————————————————————————————————————————————————————————————————————————————

/** window.compact 打桩（压缩必经点）：wrap 收到原实现（gate 挂起后放行 / 注入异常）——中断/失败两态的强制通道 */
function stubWindowCompact(ctx: { window: ContextWindow }, wrap: (orig: ContextWindow['compact']) => ContextWindow['compact']): () => void {
  const orig = ctx.window.compact.bind(ctx.window);
  ctx.window.compact = wrap(orig as ContextWindow['compact']);
  return () => {
    ctx.window.compact = orig;
  };
}

function compactFrame(frames: DaemonFrame[], re: RegExp): { type?: string; text?: string; i18n?: I18nSidecar; payload?: Record<string, unknown> } | undefined {
  const f = frames.find((fr) => fr.kind === 'event' && fr.e?.type === 'tool-result' && typeof fr.e.text === 'string' && re.test(fr.e.text));
  return f?.kind === 'event' ? f.e : undefined;
}

/** 压缩铸造三面断言：tool-result 帧 text 同构 + i18n 旁车（按帧捕获组重构期望）+ 内核条目 + 快照同携 + zh 渲染 */
function assertCompactMint(
  session: SessionRuntime,
  frames: DaemonFrame[],
  re: RegExp,
  key: string,
  paramsOf: (m: RegExpExecArray) => Record<string, number>,
  zhOf: (m: RegExpExecArray) => string,
): void {
  const e = compactFrame(frames, re);
  assert.ok(e !== undefined, `tool-result 帧在（${re.source}）`);
  const m = re.exec(e.text ?? '');
  assert.ok(m !== null, '帧 text 与现行英文串同构');
  const i18n: I18nSidecar = { key, params: paramsOf(m) };
  assert.deepEqual(e.i18n, i18n, '帧 i18n 旁车值正确（参数=帧 text 捕获组重构）');
  assertZhRendering(e.text!, e.i18n, zhOf(m));
  const entry = session.sessionKernel.replay().find((x) => x.kind === 'tool' && x.result?.text === e.text);
  assert.ok(entry !== undefined, '内核 tool 条目在档');
  assert.deepEqual(entry.i18n, i18n, '内核条目同携 sidecar');
  const snap = session.snapshotResponse().messages.find((x) => x.kind === 'tool' && x.result?.text === e.text);
  assert.ok(snap !== undefined, '快照条目在档');
  assert.deepEqual(snap.i18n, i18n, '快照路径同携 sidecar');
}

test('P4a /compact 命令回执：Compressed 帧 text 逐字不变 + notice.compact.compressed 旁车三面同携', async () => {
  await withRuntime(async ({ session, frames }) => {
    session.runtime.harness.context.appendChain([{ action: 'note', observation: 'c'.repeat(12000) }]);
    assert.equal(await runCommand(session, '/compact'), 'ok');
    assertCompactMint(
      session,
      frames,
      /^Compressed: (\d+) summary chunks re-injected \(ctx (\d+) → (\d+) tokens\)$/,
      'notice.compact.compressed',
      (m) => ({ count: Number(m[1]), before: Number(m[2]), after: Number(m[3]) }),
      (m) => `已压缩：${m[1]} 个摘要块重注入（水位 ${m[2]} → ${m[3]} tokens）`,
    );
  });
});

test('P4c capture 边界双字段：/compact 双 mint（running+compressed）携 sidecar 到 capture（IM 通道线程源点）', async () => {
  await withRuntime(async ({ session }) => {
    session.runtime.harness.context.appendChain([{ action: 'note', observation: 'c'.repeat(12000) }]);
    const captured: Array<{ text: string; i18n?: I18nSidecar }> = [];
    assert.equal(
      await runCommand(session, '/compact', (text, i18n) => captured.push({ text, ...(i18n !== undefined ? { i18n } : {}) })),
      'ok',
    );
    assert.equal(captured.length, 2, 'running+compressed 双 mint 都到 capture');
    assert.equal(captured[0]!.text, 'Compacting context', 'running mint text=词库 en 通道（进程语言 en）');
    assert.deepEqual(captured[0]!.i18n, { key: 'notice.compact.running' }, 'running mint 携 running 键旁车');
    const m = /^Compressed: (\d+) summary chunks re-injected \(ctx (\d+) → (\d+) tokens\)$/.exec(captured[1]!.text);
    assert.ok(m !== null, 'compressed mint text 与现行英文串同构');
    assert.deepEqual(
      captured[1]!.i18n,
      { key: 'notice.compact.compressed', params: { count: Number(m![1]), before: Number(m![2]), after: Number(m![3]) } },
      'compressed mint 携 compressed 键旁车（参数=帧捕获组重构）',
    );
  });
});

test('P4a 提交前置自动压缩：done 帧 text 逐字不变 + notice.compact.done 旁车三面同携 + zh 词库渲染', async () => {
  const prevWindow = process.env.SUNSHINEX_CONTEXT_WINDOW;
  const prevThreshold = process.env.SUNSHINEX_COMPACTION_THRESHOLD;
  process.env.SUNSHINEX_CONTEXT_WINDOW = '20000';
  process.env.SUNSHINEX_COMPACTION_THRESHOLD = '80';
  await withRuntime(async ({ session, frames }) => {
    try {
      session.runtime.harness.context.appendChain([{ action: 'note', observation: 'x'.repeat(70000) }]); // ≈17.5k tokens > 80%×20k 线
      assert.deepEqual(session.submit('处理后任务'), { ok: true, compacting: true });
      await pollUntil(() => session.status() === 'idle', '提交轮收束');
      assertCompactMint(
        session,
        frames,
        /^Context compacted \(ctx (\d+) → (\d+) tokens\)$/,
        'notice.compact.done',
        (m) => ({ before: Number(m[1]), after: Number(m[2]) }),
        (m) => `上下文已压缩（水位 ${m[1]} → ${m[2]} tokens）`,
      );
    } finally {
      if (prevWindow === undefined) delete process.env.SUNSHINEX_CONTEXT_WINDOW;
      else process.env.SUNSHINEX_CONTEXT_WINDOW = prevWindow;
      if (prevThreshold === undefined) delete process.env.SUNSHINEX_COMPACTION_THRESHOLD;
      else process.env.SUNSHINEX_COMPACTION_THRESHOLD = prevThreshold;
    }
  });
});

test('P4a 状态校验：压缩失败回执零 sidecar（动态文本不铸键——failed 绝不携 done）', async () => {
  await withRuntime(async ({ session, frames }) => {
    session.runtime.harness.context.appendChain([{ action: 'note', observation: 'f'.repeat(12000) }]);
    const restore = stubWindowCompact(session.runtime.harness.context, () => async () => {
      throw new Error('quota exceeded by test');
    });
    try {
      await assert.rejects(runCommand(session, '/compact'), /quota exceeded/, '失败沿既有通道抛出');
      const e = toolResultFrame(frames, 'quota exceeded by test');
      assert.ok(e !== undefined, '失败 tool-result 帧在（text=原始动态错误）');
      assert.equal(e.payload?.status, 'failed');
      assert.equal(e.payload?.ok, false);
      assert.equal(e.i18n, undefined, '失败回执零 sidecar（动态 err 文本无固定模板——绝不铸 done 键）');
      const entry = session.sessionKernel.replay().find((x) => x.kind === 'tool' && x.result?.text === 'quota exceeded by test');
      assert.ok(entry !== undefined, '内核失败条目在档');
      assert.equal(entry.i18n, undefined, '内核失败条目零 sidecar');
    } finally {
      restore();
    }
  });
});

test('P4a 命令中断回执：铸 notice.compact.interrupted 键（无参零 params）+ zh 词库渲染', async () => {
  await withRuntime(async ({ session, frames }) => {
    session.runtime.harness.context.appendChain([{ action: 'note', observation: 'g'.repeat(12000) }]);
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const restore = stubWindowCompact(session.runtime.harness.context, (orig) => async (...args) => {
      await gate;
      return orig(...args);
    });
    try {
      const pending = runCommand(session, '/compact');
      await pollUntil(() => session.commandAbort !== undefined, '命令中止句柄挂载');
      session.interrupt(); // idle 门内命令面：commandAbort 中止 → 中断回执先行落帧
      release();
      assert.equal(await pending, 'ok', '中断回执 HTTP 面照常 ok');
      const e = toolResultFrame(frames, 'Context compaction interrupted');
      assert.ok(e !== undefined, '中断回执帧在');
      assert.equal(e.payload?.interrupted, true, '中断标记随行');
      assert.deepEqual(e.i18n, { key: 'notice.compact.interrupted' }, '中断回执铸 interrupted 键');
      assertZhRendering(e.text!, e.i18n, '上下文压缩已中断');
    } finally {
      release();
      restore();
    }
  });
});

test('P4a 提交前置中断回执：铸 notice.compact.interrupted 键（session.ts 点位）', async () => {
  const prevWindow = process.env.SUNSHINEX_CONTEXT_WINDOW;
  const prevThreshold = process.env.SUNSHINEX_COMPACTION_THRESHOLD;
  process.env.SUNSHINEX_CONTEXT_WINDOW = '20000';
  process.env.SUNSHINEX_COMPACTION_THRESHOLD = '80';
  await withRuntime(async ({ session, frames }) => {
    try {
      session.runtime.harness.context.appendChain([{ action: 'note', observation: 'x'.repeat(70000) }]);
      let release!: () => void;
      const gate = new Promise<void>((res) => {
        release = res;
      });
      const restore = stubWindowCompact(session.runtime.harness.context, (orig) => async (...args) => {
        await gate;
        return orig(...args);
      });
      try {
        assert.deepEqual(session.submit('处理后任务'), { ok: true, compacting: true });
        await pollUntil(() => session.current !== undefined, 'run 锁在座（压缩阶段持锁）');
        session.interrupt();
        release();
        await pollUntil(() => session.status() === 'idle', '提交轮收束');
        const e = toolResultFrame(frames, 'Context compaction interrupted');
        assert.ok(e !== undefined, '提交前置中断回执帧在');
        assert.deepEqual(e.i18n, { key: 'notice.compact.interrupted' }, 'session.ts 中断点位铸 interrupted 键');
        assertZhRendering(e.text!, e.i18n, '上下文压缩已中断');
      } finally {
        release();
        restore();
      }
    } finally {
      if (prevWindow === undefined) delete process.env.SUNSHINEX_CONTEXT_WINDOW;
      else process.env.SUNSHINEX_CONTEXT_WINDOW = prevWindow;
      if (prevThreshold === undefined) delete process.env.SUNSHINEX_COMPACTION_THRESHOLD;
      else process.env.SUNSHINEX_COMPACTION_THRESHOLD = prevThreshold;
    }
  });
});

// ——————————————————————————————————————————————————————————————————————————————
// P4a Task 2：/plan 回执族（daemon 铸造，七键 canonical=notice.plan.*）。两代表钉端到端三面同携
//（modeOn 空闲武装 + queued 运行入队——压缩门持锁造 running 态，同 Task 1 提交前置臂通道）；
// interrupted 铸造点=interruptedNotice /plan 专列（emitInterrupted 中断通道，键值另钉
// messages.coverage 与 GUI i18n-notice 组）。帧 text 与现行英文串逐字节一致是本组硬约束。
// ——————————————————————————————————————————————————————————————————————————————

test('P4a /plan 武装回执：Plan mode on 帧 text 逐字不变 + notice.plan.modeOn 旁车三面同携', async () => {
  await withRuntime(async ({ session, frames }) => {
    assert.equal(session.isPlanArmed(), false, '前置：未武装');
    assert.equal(await runCommand(session, '/plan'), 'ok');
    const text = 'Plan mode on — submissions will be planned first';
    const e = toolResultFrame(frames, text);
    assert.ok(e !== undefined, 'tool-result 帧在');
    assert.equal(e.text, text, '帧 text 与现行英文串逐字节一致');
    assert.deepEqual(e.i18n, { key: 'notice.plan.modeOn' }, '无参 key 铸造零 params 字段');
    assertZhRendering(e.text!, e.i18n, '已进入计划模式：提交将先规划再确认实施');
    const entry = session.sessionKernel.replay().find((m) => m.kind === 'tool' && m.name === '/plan' && m.result?.text === text);
    assert.ok(entry !== undefined, '内核 tool 条目在档');
    assert.deepEqual(entry.i18n, { key: 'notice.plan.modeOn' }, '内核条目同携 sidecar');
    const snap = session.snapshotResponse().messages.find((m) => m.kind === 'tool' && m.result?.text === text);
    assert.ok(snap !== undefined, '快照条目在档');
    assert.deepEqual(snap.i18n, { key: 'notice.plan.modeOn' }, '快照路径同携 sidecar');
  });
});

test('P4a /plan 运行入队回执：Queued 帧 text 逐字不变 + notice.plan.queued 旁车三面同携 + zh 词库渲染', async () => {
  const prevWindow = process.env.SUNSHINEX_CONTEXT_WINDOW;
  const prevThreshold = process.env.SUNSHINEX_COMPACTION_THRESHOLD;
  process.env.SUNSHINEX_CONTEXT_WINDOW = '20000';
  process.env.SUNSHINEX_COMPACTION_THRESHOLD = '80';
  await withRuntime(async ({ session, frames }) => {
    try {
      session.runtime.harness.context.appendChain([{ action: 'note', observation: 'x'.repeat(70000) }]); // ≈17.5k tokens > 80%×20k 线
      let release!: () => void;
      const gate = new Promise<void>((res) => {
        release = res;
      });
      const restore = stubWindowCompact(session.runtime.harness.context, (orig) => async (...args) => {
        await gate;
        return orig(...args);
      });
      try {
        assert.deepEqual(session.submit('基线任务'), { ok: true, compacting: true });
        await pollUntil(() => session.status() === 'running', '运行锁在座（压缩阶段持锁）');
        assert.equal(await runCommand(session, '/plan 新目标'), 'ok');
        const text = 'Queued — planning will start when the current task finishes';
        const e = toolResultFrame(frames, text);
        assert.ok(e !== undefined, 'tool-result 帧在');
        assert.equal(e.text, text, '帧 text 与现行英文串逐字节一致');
        assert.deepEqual(e.i18n, { key: 'notice.plan.queued' }, '无参 key 铸造零 params 字段');
        assertZhRendering(e.text!, e.i18n, '已入队：当前任务收口后将先规划');
        const entry = session.sessionKernel.replay().find((m) => m.kind === 'tool' && m.name === '/plan' && m.result?.text === text);
        assert.ok(entry !== undefined, '内核 tool 条目在档');
        assert.deepEqual(entry.i18n, { key: 'notice.plan.queued' }, '内核条目同携 sidecar');
        const snap = session.snapshotResponse().messages.find((m) => m.kind === 'tool' && m.result?.text === text);
        assert.ok(snap !== undefined, '快照条目在档');
        assert.deepEqual(snap.i18n, { key: 'notice.plan.queued' }, '快照路径同携 sidecar');
      } finally {
        release();
        restore();
      }
      await pollUntil(() => session.status() === 'idle', '提交轮收束');
    } finally {
      if (prevWindow === undefined) delete process.env.SUNSHINEX_CONTEXT_WINDOW;
      else process.env.SUNSHINEX_CONTEXT_WINDOW = prevWindow;
      if (prevThreshold === undefined) delete process.env.SUNSHINEX_COMPACTION_THRESHOLD;
      else process.env.SUNSHINEX_COMPACTION_THRESHOLD = prevThreshold;
    }
  });
});

// ——————————————————————————————————————————————————————————————————————————————
// P4a Task 3：exit_plan 裁决回执（模型可见链行的 sidecar 旁车通道）——builtin.ts executor
// userNotice 铸造随 ExecResult.i18n 平行字段下行（BatchRunner 事件第 4 参→Reactor.emit→
// tool-result 事件帧→内核条目/快照）。真链驱动：ScriptedAdapter 出牌 exit_plan→挂起表
// plan-approval→resolvePendingPlanApproval(full-access)→executor 恢复回喂。硬约束：帧 text 与
// 现行英文串逐字节一致（steering 内容模型可见零变化）+链行观察文本零 i18n 键（旁车不进模型视图，
// 前缀缓存不击穿）。键值渲染面另钉 messages.coverage 与 GUI i18n-notice 组。
// ——————————————————————————————————————————————————————————————————————————————

test('P4a exit_plan 批准回执：帧 text 逐字不变 + notice.plan.approvedFullAccess 旁车三面同携 + 链行零旁车', async () => {
  await withRuntime(
    async ({ session, frames }) => {
      assert.ok(session.submit('做一件事').ok, '提交入跑');
      await pollUntil(() => session.hasPlanPending(), 'exit_plan 挂起卡注册');
      const card = frames.find((fr) => fr.kind === 'plan-approval');
      assert.ok(card !== undefined && card.kind === 'plan-approval', 'plan-approval 帧广播');
      assert.equal(session.resolvePendingPlanApproval(card.pid, { approved: true, mode: 'full-access' }), true, '批准回填（full-access 档）');
      await pollUntil(() => session.status() === 'idle', '裁决后续跑收束');
      const text = 'plan approved — implement via full access; maintain progress with todo_write as you go';
      const e = toolResultFrame(frames, text);
      assert.ok(e !== undefined, 'tool-result 帧在');
      assert.equal(e.text, text, '帧 text 与现行英文串逐字节一致');
      assert.deepEqual(e.i18n, { key: 'notice.plan.approvedFullAccess' }, '无参 key 铸造零 params 字段');
      assertZhRendering(e.text!, e.i18n, '计划已批准——以完全访问实施；用 todo_write 保持进度');
      // 红线直钉：链行观察文本=英文回执逐字且零 i18n 键（旁车只随事件/条目平行字段，模型视图零变化）
      const chain = session.runtime.harness.context.chainView() as Array<{ action?: string; observation: string }>;
      const row = chain.find((s) => s.action === 'tool-result' && s.observation === text);
      assert.ok(row !== undefined, '链行观察文本=英文回执逐字（模型视图零变化）');
      assert.equal('i18n' in row, false, '链行零 i18n 键（旁车不进模型视图）');
      // 内核 tool 条目（tool-result 配对归约路径）同值旁车
      const entry = session.sessionKernel.replay().find((m) => m.kind === 'tool' && m.name === 'exit_plan' && m.result?.text === text);
      assert.ok(entry !== undefined, '内核 tool 条目在档');
      assert.deepEqual(entry.i18n, { key: 'notice.plan.approvedFullAccess' }, '内核条目同携 sidecar');
      // 快照路径（snapshotResponse.messages=内核条目直序列化——GUI ToolEntry 展开体数据源）同值旁车
      const snap = session.snapshotResponse().messages.find((m) => m.kind === 'tool' && m.result?.text === text);
      assert.ok(snap !== undefined, '快照条目在档');
      assert.deepEqual(snap.i18n, { key: 'notice.plan.approvedFullAccess' }, '快照路径同携 sidecar');
    },
    new ScriptedAdapter([
      { toolCalls: [{ name: 'exit_plan', args: { name: '计划一', doc: '# 计划一\n1. 步骤A' } }] },
      '{"done":true,"reply":"approved and done"}',
    ]),
  );
});

// ——————————————————————————————————————————————————————————————————————————————
// P4a Task 4：skills-rm/archive/status/interrupted 回执族（daemon 铸造，15 键）。三真链代表钉端到端
// 三面同携：archive done（档在座直跑）/ status running（压缩门持锁造 running 态——同 Task 2 通道）/
// delete done（真删域内档）。interrupted 泛式改 userNotice 铸造（interruptedNotice 非 /plan 分支，
// emitInterrupted 条件展开携行）；家族其余键锚钉 session-commands.test（stub rt 事件收集），键值双语
// 钉 messages.coverage 与 GUI i18n-notice 组。帧 text 与现行英文串逐字节一致是本组硬约束。
// ——————————————————————————————————————————————————————————————————————————————

/** withRuntime 会话挂档样板：SessionJournal 直构落 SUNSHINEX_DATA_DIR 重定向域（createSessionIn 同形） */
function attachTmpJournal(session: SessionRuntime, tmp: string): void {
  const journal = new SessionJournal(path.join(tmp, 'data'), { buffered: true });
  journal.start();
  session.attachJournal(journal);
}

test('P4a /archive 完成回执：Session archived 帧 text 逐字不变 + notice.archive.done 旁车三面同携', async () => {
  await withRuntime(async ({ session, frames, tmp }) => {
    attachTmpJournal(session, tmp);
    assert.ok(session.attachedJournalId !== undefined, '前置：档在座');
    assert.equal(await runCommand(session, '/archive'), 'ok');
    const text = 'Session archived';
    const e = toolResultFrame(frames, text);
    assert.ok(e !== undefined, 'tool-result 帧在');
    assert.equal(e.text, text, '帧 text 与现行英文串逐字节一致');
    assert.deepEqual(e.i18n, { key: 'notice.archive.done' }, '无参 key 铸造零 params 字段');
    assertZhRendering(e.text!, e.i18n, '已归档');
    const entry = session.sessionKernel.replay().find((m) => m.kind === 'tool' && m.name === '/archive' && m.result?.text === text);
    assert.ok(entry !== undefined, '内核 tool 条目在档');
    assert.deepEqual(entry.i18n, { key: 'notice.archive.done' }, '内核条目同携 sidecar');
    const snap = session.snapshotResponse().messages.find((m) => m.kind === 'tool' && m.result?.text === text);
    assert.ok(snap !== undefined, '快照条目在档');
    assert.deepEqual(snap.i18n, { key: 'notice.archive.done' }, '快照路径同携 sidecar');
  });
});

test('P4a /delete 完成回执：Session deleted 帧 text 逐字不变 + notice.archive.deleteDone 旁车 + 真删域内档', async () => {
  await withRuntime(async ({ session, frames, tmp }) => {
    attachTmpJournal(session, tmp);
    const jid = session.attachedJournalId;
    assert.ok(jid !== undefined, '前置：档在座');
    markSessionArchived(session.dataDir, jid, true); // /delete 门=archived
    assert.equal(fs.existsSync(path.join(sessionsDir(session.dataDir), `${jid}.jsonl`)), true, '前置：档文件在盘');
    assert.equal(await runCommand(session, '/delete'), 'ok');
    const text = 'Session deleted';
    const e = toolResultFrame(frames, text);
    assert.ok(e !== undefined, 'tool-result 帧在');
    assert.equal(e.text, text, '帧 text 与现行英文串逐字节一致');
    assert.deepEqual(e.i18n, { key: 'notice.archive.deleteDone' }, '无参 key 铸造零 params 字段');
    assertZhRendering(e.text!, e.i18n, '已删除');
    assert.equal(fs.existsSync(path.join(sessionsDir(session.dataDir), `${jid}.jsonl`)), false, '回执即真删（序即正确性：notice→teardown→purge）');
  });
});

test('P4a /status 回执（running 态）：帧 text 逐字不变 + notice.status.sessionRunning 旁车三面同携 + zh 闭集词', async () => {
  const prevWindow = process.env.SUNSHINEX_CONTEXT_WINDOW;
  const prevThreshold = process.env.SUNSHINEX_COMPACTION_THRESHOLD;
  process.env.SUNSHINEX_CONTEXT_WINDOW = '20000';
  process.env.SUNSHINEX_COMPACTION_THRESHOLD = '80';
  await withRuntime(async ({ session, frames }) => {
    try {
      session.runtime.harness.context.appendChain([{ action: 'note', observation: 'x'.repeat(70000) }]); // ≈17.5k tokens > 80%×20k 线
      let release!: () => void;
      const gate = new Promise<void>((res) => {
        release = res;
      });
      const restore = stubWindowCompact(session.runtime.harness.context, (orig) => async (...args) => {
        await gate;
        return orig(...args);
      });
      try {
        assert.deepEqual(session.submit('基线任务'), { ok: true, compacting: true });
        await pollUntil(() => session.status() === 'running', '运行锁在座（压缩阶段持锁）');
        assert.equal(await runCommand(session, '/status'), 'ok');
        const text = 'session s1 · running · model default · mode full-access';
        const e = toolResultFrame(frames, text);
        assert.ok(e !== undefined, 'tool-result 帧在');
        assert.equal(e.text, text, '帧 text 与现行英文串逐字节一致');
        assert.deepEqual(
          e.i18n,
          { key: 'notice.status.sessionRunning', params: { id: 's1', model: 'default', mode: 'full-access' } },
          'running/idle 闭集拆键旁车值正确',
        );
        assertZhRendering(e.text!, e.i18n, '会话 s1 · 运行中 · 模型 default · 权限 full-access');
        const entry = session.sessionKernel.replay().find((m) => m.kind === 'tool' && m.name === '/status' && m.result?.text === text);
        assert.ok(entry !== undefined, '内核 tool 条目在档');
        assert.deepEqual(entry.i18n, e.i18n, '内核条目同携 sidecar');
        const snap = session.snapshotResponse().messages.find((m) => m.kind === 'tool' && m.result?.text === text);
        assert.ok(snap !== undefined, '快照条目在档');
        assert.deepEqual(snap.i18n, e.i18n, '快照路径同携 sidecar');
      } finally {
        release();
        restore();
      }
      await pollUntil(() => session.status() === 'idle', '提交轮收束');
    } finally {
      if (prevWindow === undefined) delete process.env.SUNSHINEX_CONTEXT_WINDOW;
      else process.env.SUNSHINEX_CONTEXT_WINDOW = prevWindow;
      if (prevThreshold === undefined) delete process.env.SUNSHINEX_COMPACTION_THRESHOLD;
      else process.env.SUNSHINEX_COMPACTION_THRESHOLD = prevThreshold;
    }
  });
});

test('P4a live 命令回执臂：投影臂传 e.i18n——未匹配 md 证 sidecar 词库通道在用（旁车优先于 fallback regex）', async () => {
  await withRuntime(async ({ tmp }) => {
    const ctrl = new SessionController({ root: tmp });
    const prev = getLanguage();
    try {
      // 呈现按 push 时刻语言求值（t() 调用时求值口径）——先设 zh 再泵事件
      setLanguage('zh');
      ctrl.onEventForTest({ type: 'tool-call', text: '/compact', payload: { input: {}, callId: 'c1', status: 'pending' }, ts: 1 });
      ctrl.onEventForTest({
        type: 'tool-result',
        text: 'raw-unmatched-receipt',
        payload: { callId: 'c1', status: 'completed', ok: true },
        i18n: { key: 'notice.compact.done', params: { before: 12000, after: 4000 } },
        ts: 2,
      });
      assert.ok(
        ctrl.getState().messages.some((m) => m.role === 'system' && m.text === '上下文已压缩（水位 12000 → 4000 tokens）'),
        'live 臂按旁车出词库值（fallback regex 对未匹配 md 只能原样透传）',
      );
      setLanguage('en');
      ctrl.onEventForTest({ type: 'tool-call', text: '/compact', payload: { input: {}, callId: 'c2', status: 'pending' }, ts: 3 });
      ctrl.onEventForTest({
        type: 'tool-result',
        text: 'raw-unmatched-receipt',
        payload: { callId: 'c2', status: 'completed', ok: true },
        i18n: { key: 'notice.compact.done', params: { before: 12000, after: 4000 } },
        ts: 4,
      });
      assert.ok(
        ctrl.getState().messages.some((m) => m.role === 'system' && m.text === 'Context compacted (ctx 12000 → 4000 tokens)'),
        'en 门=词库 en 通道与铸造英文逐字节同源',
      );
    } finally {
      setLanguage(prev);
    }
  });
});

test('P4a 未注册键分支：sidecar key 不在词库 → localizeCommandResultText 落 fallback（regex 捕获后查词库）', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(
      localizeCommandResultText('/compact', 'Context compacted (ctx 1200 → 400 tokens)', true, { key: 'no.such.key' }),
      '上下文已压缩（水位 1200 → 400 tokens）',
      '未注册键回落 fallback regex→msg 词库值（旧档 zh 支持）',
    );
    setLanguage('en');
    assert.equal(
      localizeCommandResultText('/compact', 'Context compacted (ctx 1200 → 400 tokens)', true, { key: 'no.such.key' }),
      'Context compacted (ctx 1200 → 400 tokens)',
    );
  } finally {
    setLanguage(prev);
  }
});
