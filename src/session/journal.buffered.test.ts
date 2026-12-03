import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionJournal, parseJournalFile, sessionsDir } from './journal';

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
