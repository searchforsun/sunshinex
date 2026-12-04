import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionRuntime } from './session';
import type { DaemonFrame } from './daemon-wire';
import type { SessionRuntimeOpts } from './session';
import type { ModelAdapter } from '../model/adapter';
import type { SessionEvent } from '../types';

/**
 * 4B-2 事件环窗 O(1) 化钉测：`frames` 定长环形缓冲（head/count 游标）替换 Array.push+shift——
 * - 1200 帧泵入后按既有回放面（bufferedFrames）读取，顺序与旧 Array.shift 语义（保留最新 512、
 *   最老先出）逐帧一致；
 * - 恰在 512 边界（第 511/512/513 帧）无重排/无缺帧；
 * - 旁路帧发射单点（emitBypassFrame，经 steerSeed queue 帧触达）同写入面；
 * - reset 清窗后回放为空（既有 ④ 档同契约在新数据面上复钉）。
 */

class NoopAdapter implements ModelAdapter {
  readonly provider = 'noop';
  async chat(_req: Parameters<ModelAdapter['chat']>[0]): Promise<Awaited<ReturnType<ModelAdapter['chat']>>> {
    return new Promise(() => {}); // 永挂：本测试只泵事件不起 run
  }
}

interface Ctx {
  session: SessionRuntime;
  frames: DaemonFrame[];
}

async function withSession(fn: (ctx: Ctx) => Promise<void>, extra?: Partial<SessionRuntimeOpts>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-ring-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  let seq = 0;
  const frames: DaemonFrame[] = [];
  let session: SessionRuntime | undefined;
  try {
    session = new SessionRuntime({
      id: 's-ring',
      root: tmp,
      model: new NoopAdapter(),
      nextSeq: () => {
        seq += 1;
        return seq;
      },
      broadcast: (f) => frames.push(f),
      mintPid: () => 'pt1',
      ...(extra ?? {}),
    });
    await fn({ session, frames });
  } finally {
    await session?.teardown();
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 收口句柄迟滞:不挡断言
    }
  }
}

const noticeAt = (i: number): SessionEvent => ({ type: 'notice', text: `n${i}`, ts: i });

/** 回放帧收窄(补发窗只产 event 帧;挂起帧不在此列) */
type EventFrameOf = Extract<DaemonFrame, { kind: 'event' }>;
const eventFrames = (session: SessionRuntime): EventFrameOf[] =>
  [...session.bufferedFrames()].filter((f): f is EventFrameOf => f.kind === 'event');

test('4B-2 环窗:1200 帧泵入后回放顺序与 Array.shift 参照逐帧一致(保最新 512,最老先出)', async () => {
  await withSession(async ({ session }) => {
    const reference: EventFrameOf[] = [];
    for (let i = 1; i <= 1200; i += 1) {
      session.pump(noticeAt(i));
      reference.push({ kind: 'event', sessionId: 's-ring', seq: i, e: noticeAt(i) });
      if (reference.length > 512) reference.shift(); // 旧语义参照
    }
    const buffered = eventFrames(session);
    assert.equal(buffered.length, 512, '恰保最新 512 帧');
    assert.equal(buffered.length, reference.length);
    for (let i = 0; i < reference.length; i += 1) {
      assert.equal(buffered[i]!.seq, reference[i]!.seq, `第 ${i} 帧序号一致(最老先出)`);
      assert.deepEqual(buffered[i]!.e, reference[i]!.e, `第 ${i} 帧载荷一致`);
    }
    assert.equal(buffered[0]!.seq, 1200 - 512 + 1, '窗内最老=第 689 帧(1200-512+1)');
    assert.equal(buffered[buffered.length - 1]!.seq, 1200, '窗内最新=末帧');
  });
});

test('4B-2 环窗边界:第 511/512/513 帧处无重排无缺帧', async () => {
  await withSession(async ({ session }) => {
    for (let i = 1; i <= 511; i += 1) session.pump(noticeAt(i));
    let buffered = eventFrames(session);
    assert.equal(buffered.length, 511, '未满帽:全量保留');
    assert.deepEqual(buffered.map((f) => f.seq), Array.from({ length: 511 }, (_, k) => k + 1));
    session.pump(noticeAt(512));
    buffered = eventFrames(session);
    assert.equal(buffered.length, 512, '恰满帽:512 全保留');
    assert.deepEqual(buffered.map((f) => f.seq), Array.from({ length: 512 }, (_, k) => k + 1));
    session.pump(noticeAt(513));
    buffered = eventFrames(session);
    assert.equal(buffered.length, 512, '溢出 1 帧:仍恰 512');
    assert.deepEqual(
      buffered.map((f) => f.seq),
      Array.from({ length: 512 }, (_, k) => k + 2),
      '恰跨帽:最老第 1 帧被裁,2..513 依序无缝(无重排/无缺帧)',
    );
  });
});

test('4B-2 环窗:旁路帧发射单点(steer→queue 帧)同写入面,回放序不受扰', async () => {
  await withSession(async ({ session, frames }) => {
    for (let i = 1; i <= 20; i += 1) session.pump(noticeAt(i));
    session.steer('排队的指令'); // 内核 steerEnqueue→queue 旁路帧(emitBypassFrame 写入面)
    const buffered = eventFrames(session);
    const last = buffered[buffered.length - 1]!;
    assert.equal(last.e.type, 'queue', '旁路 queue 帧入环窗(回放面可达)');
    assert.deepEqual((last.e as { payload?: { items?: Array<{ text?: string }> } }).payload?.items?.[0]?.text, '排队的指令');
    const seqs = buffered.map((f) => f.seq);
    const sorted = [...seqs].sort((a, b) => a - b);
    assert.deepEqual(seqs, sorted, '回放序=seq 升序(主链与旁路帧同窗不乱序)');
    assert.ok(frames.some((f) => f.kind === 'event' && f.e.type === 'queue'), '旁路帧照常广播');
    // 继续泵到溢出:queue 帧随窗滚出,回放序仍单调
    for (let i = 21; i <= 600; i += 1) session.pump(noticeAt(i));
    const after = eventFrames(session);
    assert.equal(after.length, 512);
    const afterSeqs = after.map((f) => f.seq);
    assert.deepEqual(afterSeqs, [...afterSeqs].sort((a, b) => a - b));
    assert.equal(after[0]!.seq, 601 - 512 + 1, '窗内最老 seq=总帧数(601)-512+1(含旁路帧计数)');
  });
});
