import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionJournal, listSessions, listSessionsAsync, sessionsDir, writeSessionMeta, sessionHeadCacheProbeForTest } from './journal';

/**
 * 4B-2 listSessionsAsync 异步扫盘钉测（daemon 阻塞源异步化——/sessions 与 /sessions/recent 数据源）：
 * - 与同步 listSessions 输出（排序/字段）deep-equal：多档不同 mtime/size/头部 meta（title/统计/
 *   archived/side/rewoundTo/forkedFrom）；
 * - sessionHeadCache 5000 条 LRU 上限：5001 档解析后缓存 size ≤ 5000 且热键（二轮改 mtime 重解析的
 *   档）仍在——满额删最旧、不整清；
 * - 4A 读-your-writes 契约：buffered journal 未落盘行，listSessionsAsync 立即可见（读前
 *   flushBufferedJournalForPath 收口）。
 */

function tmpDataDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 最小档头：header + user 行（listSessions 头 8 行摘要取 firstUser） */
function writeJournalFile(dir: string, id: string, body: string[]): void {
  fs.mkdirSync(dir, { recursive: true });
  const lines = [
    JSON.stringify({ t: 'header', v: 3, id, createdAt: '2026-12-01T00:00:00.000Z' }),
    ...body,
  ];
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.join('\n') + '\n', 'utf8');
}

test('listSessionsAsync:排序与字段与同步 listSessions deep-equal(多档/旁车/滤除/血缘)', async () => {
  const dataDir = tmpDataDir('sx-list-async-parity-');
  try {
    const dir = sessionsDir(dataDir);
    writeJournalFile(dir, 'aaa-old', [JSON.stringify({ t: 'user', text: 'oldest question' })]);
    writeJournalFile(dir, 'zzz-new', [JSON.stringify({ t: 'user', text: 'newest question' })]);
    writeJournalFile(dir, 'mmm-mid', [JSON.stringify({ t: 'user', text: 'mid question' })]);
    writeJournalFile(dir, 'big-file', [
      JSON.stringify({ t: 'user', text: 'big one' }),
      ...Array.from({ length: 64 }, (_, i) => JSON.stringify({ t: 'seg', kind: 'assistant' as const, md: `pad-${i}`, ts: i, seq: i })),
    ]);
    // 旁车 meta：标题/统计/归档/定时/形态
    writeSessionMeta(dataDir, 'aaa-old', { title: 'Old Title', runs: 3, tokens: 1200, seconds: 42 });
    writeSessionMeta(dataDir, 'zzz-new', { archived: true, archivedAt: 1000, kind: 'sunx', scheduled: true });
    // 滤除档：side=true 与 rewoundTo 均不进列表（两版同滤）
    writeJournalFile(dir, 'side-hidden', [JSON.stringify({ t: 'user', text: 'side row' })]);
    writeSessionMeta(dataDir, 'side-hidden', { side: true, sideOf: 'aaa-old' });
    writeJournalFile(dir, 'rew-hidden', [JSON.stringify({ t: 'user', text: 'rewound row' })]);
    writeSessionMeta(dataDir, 'rew-hidden', { rewoundTo: 'zzz-new' });
    // 血缘：fork 头 → firstUser 标注前缀
    fs.writeFileSync(path.join(dir, 'fork-child.jsonl'), [
      JSON.stringify({ t: 'header', v: 3, id: 'fork-child', createdAt: '2026-12-02T00:00:00.000Z', forkedFrom: { sourceSessionId: 'aaa-old', upToLine: 5, kind: 'fork' } }),
      JSON.stringify({ t: 'user', text: 'child question' }),
    ].join('\n'), 'utf8');
    // mtime 梯度：zzz-new 最新 > fork-child > mmm-mid > big-file > aaa-old 最旧
    const base = Date.now();
    const stamp = (id: string, ms: number): void => {
      const p = path.join(dir, `${id}.jsonl`);
      fs.utimesSync(p, new Date(base - ms), new Date(base - ms));
    };
    stamp('zzz-new', 0);
    stamp('fork-child', 1_000);
    stamp('mmm-mid', 2_000);
    stamp('big-file', 3_000);
    stamp('aaa-old', 4_000);

    const sync = listSessions(dataDir);
    const asyncr = await listSessionsAsync(dataDir);
    assert.deepEqual(asyncr, sync, '异步版与同步版输出(排序+全字段)逐项 deep-equal');
    assert.deepEqual(asyncr.map((r) => r.id), ['zzz-new', 'fork-child', 'mmm-mid', 'big-file', 'aaa-old'], '前置:滤除生效+mtimeme 降序');
    const child = asyncr.find((r) => r.id === 'fork-child');
    assert.match(child?.firstUser ?? '', /↳ fork from aaa-old.*child question/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('listSessionsAsync:sessionHeadCache 5000 条 LRU 上限——满额删最旧不整清,热键仍在', async () => {
  const dataDir = tmpDataDir('sx-list-async-cap-');
  try {
    const dir = sessionsDir(dataDir);
    fs.mkdirSync(dir, { recursive: true });
    const header = JSON.stringify({ t: 'header', v: 3, id: 'x', createdAt: '2026-12-01T00:00:00.000Z' });
    const hotId = 'hot-9999';
    for (let i = 0; i < 5001; i += 1) {
      const id = i === 5000 ? hotId : `cap-${String(i).padStart(4, '0')}`;
      fs.writeFileSync(path.join(dir, `${id}.jsonl`), header + '\n', 'utf8');
    }
    const stats = sessionHeadCacheProbeForTest();
    const sizeBefore = stats.size;
    void sizeBefore; // 跨测试进程无状态可比——首轮解析后断言即可
    await listSessionsAsync(dataDir);
    assert.ok(stats.size <= 5000, `首轮 5001 档解析后缓存 ≤5000,实得 ${stats.size}`);
    assert.equal(stats.size, 5000, '5001 个互异键插入→满额删最旧(恰容量,非整清非越帽)');
    // 热键:改 mtime 后二轮重解析(缓存失配→重读→重插)——LRU 满额重插后仍在
    const hotFile = path.join(dir, `${hotId}.jsonl`);
    const t = Date.now() + 5_000;
    fs.utimesSync(hotFile, new Date(t), new Date(t));
    await listSessionsAsync(dataDir);
    assert.ok(stats.size <= 5000, `二轮后仍 ≤5000,实得 ${stats.size}`);
    assert.equal(stats.has(hotFile), true, '热键(mtime 更新重解析档)仍在缓存');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('listSessionsAsync:read-your-writes——buffered journal 未落盘行立即可见(4A 契约)', async () => {
  const dataDir = tmpDataDir('sx-list-async-ryw-');
  let j: SessionJournal | undefined;
  try {
    j = new SessionJournal(dataDir, { buffered: true, flushIntervalMs: 600_000 }); // 长窗:行留在缓冲
    j.startWithId('ryw1', 3);
    j.log({ t: 'user', text: 'buffered pending row' });
    const rows = await listSessionsAsync(dataDir);
    const row = rows.find((r) => r.id === 'ryw1');
    assert.ok(row !== undefined, 'buffered 档入列');
    assert.match(row?.firstUser ?? '', /buffered pending row/, '缓冲未落盘行经读前收口立即可见');
  } finally {
    try { j?.flushSync(); } catch { /* 清场尽力 */ }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('listSessionsAsync:空/缺数据目录=空列(同步版同形)', async () => {
  const missing = path.join(os.tmpdir(), `sx-list-async-missing-${Date.now()}`);
  assert.deepEqual(await listSessionsAsync(missing), []);
  assert.deepEqual(await listSessionsAsync(missing), listSessions(missing));
});

test('读失败降级:头读「中读」I/O 错误不抛——listSessions/Async 退化无摘要条目(4B-4 修)', async (t) => {
  // 回归面:提炼 headFieldsFromLines 后 readHeadLines 的调用点移出了旧 parseSessionHead 的
  // try 域（"读失败：无摘要"）——开档自守仍在(openSync/promises.open catch→空列),但**中读**
  // (readSync / 512KB 兜底 promises.readFile)一旦 EIO 即越出解析器:sync listSessions 整体抛出、
  // async 版 reject(/sessions 路由 500)。修后两路调用点 try/catch 兜回,行仍在列、退化为无摘要。
  // 判别钉法:mock 两个中读面直接抛 EIO(目录开档等开失败路径本就自守,钉不到本回归)。
  const dataDir = tmpDataDir('sx-list-readfail-');
  try {
    const dir = sessionsDir(dataDir);
    // ≥256KB 超长单行档:sync 路径首个 readSync 即触 mock;async 路径逐档倍增至 512KB 兜底
    // promises.readFile 触 mock(FileHandle.read 不经 fs.readSync JS 面,mock 不可达,故借兜底面)
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'io-fail.jsonl'),
      `${JSON.stringify({ t: 'header', v: 3, id: 'io-fail', createdAt: '2026-12-01T00:00:00.000Z' })}\n${'x'.repeat(300_000)}`,
      'utf8',
    );
    const ioErr = (): never => { throw Object.assign(new Error('EIO: simulated mid-read failure'), { code: 'EIO' }); };
    t.mock.method(fs, 'readSync', ioErr as typeof fs.readSync);
    t.mock.method(fs.promises, 'readFile', ioErr as typeof fs.promises.readFile);

    const sync = listSessions(dataDir); // 修前:此处整体抛 EIO
    const rowSync = sync.find((r) => r.id === 'io-fail');
    assert.ok(rowSync !== undefined, 'sync:读失败档仍在列(不抛)');
    assert.equal(rowSync.firstUser, undefined, 'sync:退化为无摘要形态');

    const rows = await listSessionsAsync(dataDir); // 修前:此 Promise reject EIO
    const row = rows.find((r) => r.id === 'io-fail');
    assert.ok(row !== undefined, 'async:读失败档仍在列(不 reject)');
    assert.equal(row.firstUser, undefined, 'async:退化为无摘要形态');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
