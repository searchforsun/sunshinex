import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionJournal, parseJournalFile, sessionsDir, assertJournalLoadable } from './journal';

test('4A-4: buffered SessionJournal batches 200 subagent tokens asynchronously with byte-exact parity', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-buf-'));
  try {
    const jSync = new SessionJournal(path.join(tmp, 'sync'));
    const jBuf = new SessionJournal(path.join(tmp, 'buf'), { buffered: true, flushIntervalMs: 30 });
    jSync.startWithId('s1', 3);
    jBuf.startWithId('s1', 3);

    const origAppendSync = fs.appendFileSync;
    const origAppendAsync = fs.promises.appendFile;
    let syncCalls = 0;
    let asyncCalls = 0;

    fs.appendFileSync = ((...args: Parameters<typeof origAppendSync>) => {
      syncCalls += 1;
      return origAppendSync(...args);
    }) as typeof fs.appendFileSync;
    fs.promises.appendFile = (async (...args: Parameters<typeof origAppendAsync>) => {
      asyncCalls += 1;
      return origAppendAsync(...args);
    }) as typeof fs.promises.appendFile;

    try {
      for (let i = 0; i < 200; i += 1) {
        const ev = { t: 'subagent' as const, e: { type: 'token' as const, text: `tk-${i}`, ts: 1000 + i, payload: { subagent: 'w1' } } };
        jBuf.log(ev);
      }
      assert.equal(syncCalls, 0, 'buffered subagent logs must not call appendFileSync');
      await jBuf.flush();
      assert.ok(asyncCalls >= 1 && asyncCalls <= 5, `expected batched async writes, got ${asyncCalls}`);
    } finally {
      fs.appendFileSync = origAppendSync;
      fs.promises.appendFile = origAppendAsync;
    }

    for (let i = 0; i < 200; i += 1) {
      jSync.log({ t: 'subagent', e: { type: 'token', text: `tk-${i}`, ts: 1000 + i, payload: { subagent: 'w1' } } });
    }

    const bufFile = path.join(sessionsDir(path.join(tmp, 'buf')), 's1.jsonl');
    const syncFile = path.join(sessionsDir(path.join(tmp, 'sync')), 's1.jsonl');
    // Compare all lines after header (createdAt timestamp differs)
    const bufLines = fs.readFileSync(bufFile, 'utf8').trim().split('\n').slice(1);
    const syncLines = fs.readFileSync(syncFile, 'utf8').trim().split('\n').slice(1);
    assert.deepEqual(bufLines, syncLines);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: read-your-writes flushes buffered journal automatically before parseJournalFile', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-ryw-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s2', 3);
    j.log({ t: 'user', text: 'immediate read' });
    const file = path.join(sessionsDir(tmp), 's2.jsonl');
    const rows = parseJournalFile(file).events;
    assert.ok(rows.some((r) => r.t === 'user' && r.text === 'immediate read'));
    j.flushSync();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: flushSync drains pending mirror and jsonl synchronously for shutdown safety', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-sync-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s3', 3);
    j.log({ t: 'user', text: 'shutdown check' });
    j.flushSync();
    const jsonl = fs.readFileSync(path.join(sessionsDir(tmp), 's3.jsonl'), 'utf8');
    const mirror = fs.readFileSync(path.join(sessionsDir(tmp), 's3.transcript.md'), 'utf8');
    assert.ok(jsonl.includes('shutdown check'));
    assert.ok(mirror.includes('[user] shutdown check'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: transient async appendFile failure requeues chunk and succeeds on next flush', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-retry-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s4', 3);
    j.log({ t: 'subagent', e: { type: 'token', text: 'must-not-lose', ts: 1, payload: { subagent: 'w1' } } });

    const origAppendAsync = fs.promises.appendFile;
    let attempts = 0;
    fs.promises.appendFile = (async (...args: Parameters<typeof origAppendAsync>) => {
      attempts += 1;
      if (attempts === 1) throw new Error('EAGAIN simulated');
      return origAppendAsync(...args);
    }) as typeof fs.promises.appendFile;

    try {
      await j.flush(); // first attempt fails and requeues chunk
      await j.flush(); // second attempt succeeds
    } finally {
      fs.promises.appendFile = origAppendAsync;
    }

    const content = fs.readFileSync(path.join(sessionsDir(tmp), 's4.jsonl'), 'utf8');
    assert.equal(attempts, 2);
    assert.ok(content.includes('must-not-lose'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: rejection while a younger batch is queued preserves append-only order (row-1 before row-2)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-order-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s5', 3);
    j.log({ t: 'subagent', e: { type: 'token', text: 'row-1', ts: 1, payload: { subagent: 'w1' } } });
    const batch1 = j.flush(); // batch 1 dispatched; closure suspends inside the gated appendFile below

    const origAppendAsync = fs.promises.appendFile;
    let releaseInFlight: () => void = () => undefined;
    const inFlightGate = new Promise<void>((resolve) => { releaseInFlight = resolve; });
    let attempts = 0;
    fs.promises.appendFile = (async (...args: Parameters<typeof origAppendAsync>) => {
      attempts += 1;
      if (attempts === 1) {
        await inFlightGate; // hold batch 1 genuinely in flight
        throw new Error('EAGAIN simulated');
      }
      return origAppendAsync(...args);
    }) as typeof fs.promises.appendFile;

    try {
      // batch 1 syscall now suspended mid-flight; queue batch 2 behind it
      await Promise.race([batch1, new Promise<void>((r) => setTimeout(r, 20))]);
      j.log({ t: 'subagent', e: { type: 'token', text: 'row-2', ts: 2, payload: { subagent: 'w1' } } });
      const batch2 = j.flush(); // younger batch materializes/queues while batch 1 is in flight
      releaseInFlight(); // batch 1 syscall rejects now
      await batch1;
      await batch2;
      await j.flush(); // drain the requeued batch-1 chunk (retry)
    } finally {
      fs.promises.appendFile = origAppendAsync;
    }

    const content = fs.readFileSync(path.join(sessionsDir(tmp), 's5.jsonl'), 'utf8');
    const i1 = content.indexOf('"row-1"');
    const i2 = content.indexOf('"row-2"');
    assert.ok(i1 >= 0, 'row-1 must eventually land on disk');
    assert.ok(i2 >= 0, 'row-2 must eventually land on disk');
    assert.ok(i1 < i2, `append-only order violated: row-1 at ${i1}, row-2 at ${i2}\n${content}`);
    assert.ok(attempts >= 2, 'batch 1 must have been attempted, rejected, and retried');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: rotate while async write is in flight lands buffered rows in the OLD archive only (zero cross-archive leakage)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-rot-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s-old', 3);

    const origAppendAsync = fs.promises.appendFile;
    let releaseInFlight: () => void = () => undefined;
    const inFlightGate = new Promise<void>((resolve) => { releaseInFlight = resolve; });
    let attempts = 0;
    fs.promises.appendFile = (async (...args: Parameters<typeof origAppendAsync>) => {
      attempts += 1;
      if (attempts === 1) {
        await inFlightGate; // hold the first s-old write genuinely in flight
      }
      return origAppendAsync(...args);
    }) as typeof fs.promises.appendFile;

    try {
      j.log({ t: 'subagent', e: { type: 'token', text: 'old-first-row', ts: 1, payload: { subagent: 'w1' } } });
      const firstFlush = j.flush();
      // let the chain turn: first write is now suspended inside the gated appendFile (taken, unsettled)
      await Promise.race([firstFlush, new Promise<void>((r) => setTimeout(r, 20))]);
      // user event buffers jsonl+mirror rows; its lifecycle flushSync hits the blocked path (must not drain synchronously)
      j.log({ t: 'user', text: 'old-buffered-row' });
      j.rotate('s-new'); // id switches while the first write is still in flight
      j.log({ t: 'subagent', e: { type: 'token', text: 'new-row', ts: 2, payload: { subagent: 'w1' } } });
      releaseInFlight();
      await j.flush(); // awaits the whole chain: gated old write + frozen old spill + new-id batch
    } finally {
      fs.promises.appendFile = origAppendAsync;
    }

    const oldJsonl = fs.readFileSync(path.join(sessionsDir(tmp), 's-old.jsonl'), 'utf8');
    const newJsonl = fs.readFileSync(path.join(sessionsDir(tmp), 's-new.jsonl'), 'utf8');
    const iFirst = oldJsonl.indexOf('"old-first-row"');
    const iBuffered = oldJsonl.indexOf('"old-buffered-row"');
    assert.ok(iFirst >= 0, 's-old.jsonl must contain old-first-row');
    assert.ok(iBuffered >= 0, 'blocked-path buffered row must land in the OLD archive, not be stranded');
    assert.ok(iFirst < iBuffered, `append-only order violated in s-old.jsonl: ${iFirst} vs ${iBuffered}\n${oldJsonl}`);
    assert.ok(!newJsonl.includes('old-first-row') && !newJsonl.includes('old-buffered-row'),
      `cross-archive leakage into s-new.jsonl:\n${newJsonl}`);
    assert.ok(newJsonl.includes('"new-row"'), 's-new.jsonl must contain new-row');

    const oldMirror = fs.readFileSync(path.join(sessionsDir(tmp), 's-old.transcript.md'), 'utf8');
    assert.ok(oldMirror.includes('[user] old-buffered-row'), 'frozen mirror flight must land in the OLD mirror');
    assert.ok(!fs.existsSync(path.join(sessionsDir(tmp), 's-new.transcript.md')),
      'new archive must not inherit old mirror rows');
    assert.ok(attempts >= 2, 'frozen spill must issue its own appendFile');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('2026-12-06 同重复行守卫:连续字节级行重复拒收(上游 churn 到写面为止),换档基线重计', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-dup-'));
  try {
    const j = new SessionJournal(path.join(tmp, 'dup'), { buffered: true });
    j.startWithId('s1', 3);
    const dupRow = { t: 'seg' as const, kind: 'assistant' as const, md: 'same', ts: 1000, seq: 7 };
    j.log(dupRow);
    j.log(dupRow); // 同行第二次=拒收
    j.log(dupRow); // 同行第三次=拒收
    j.log({ t: 'seg', kind: 'assistant', md: 'next', ts: 1001, seq: 8 }); // 新事实行照常落
    j.flushSync();
    const file = path.join(sessionsDir(path.join(tmp, 'dup')), 's1.jsonl');
    const rows = fs.readFileSync(file, 'utf8').trim().split('\n').slice(1);
    assert.equal(rows.length, 2, `header 之外应恰 2 行(重复行拒收),实得 ${rows.length}`);
    assert.match(rows[0], /"seq":7/);
    assert.match(rows[1], /"seq":8/);

    // 换档后基线重计:新档再落同一内容行不误杀
    j.attach('s2');
    j.log({ t: 'seg', kind: 'assistant', md: 'same', ts: 1000, seq: 7 });
    j.log({ t: 'seg', kind: 'assistant', md: 'same', ts: 1000, seq: 7 });
    j.flushSync();
    const file2 = path.join(sessionsDir(path.join(tmp, 'dup')), 's2.jsonl');
    const rows2 = fs.readFileSync(file2, 'utf8').trim().split('\n'); // attach 续挂不写 header:文件仅 1 行事实行
    assert.equal(rows2.length, 1, '新档首行不误杀,连续重复仍拒收');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('2026-12-06 档规模守卫:超限档确定失败并带可读错误(不进解析投影)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-cap-'));
  try {
    const dir = path.join(tmp, 'cap');
    fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
    const file = path.join(dir, 'sessions', 'big.jsonl');
    fs.writeFileSync(file, '{"t":"header","v":3,"id":"big","createdAt":"x"}\n', 'utf8');
    assert.throws(() => assertJournalLoadable(file, { maxBytes: 1 }), /journal too large to load/);
    assert.doesNotThrow(() => assertJournalLoadable(file));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
