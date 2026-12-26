import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionKernel } from '../session/kernel';
import { kernelEventRows, reduceSegRows } from '../session/seglog';
import { SessionJournal, parseJournalFile, sessionsDir } from '../session/journal';
import type { I18nSidecar, SessionEvent } from '../types';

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
