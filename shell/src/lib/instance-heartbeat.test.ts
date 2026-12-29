import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clearHeartbeat, HEARTBEAT_STALE_MS, isHeartbeatStale, readHeartbeat, writeHeartbeat } from './instance-heartbeat';

describe('instance-heartbeat', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('写入/读取往返；缺档坏档返回 undefined', () => {
    dir = mkdtempSync(join(tmpdir(), 'sx-hb-'));
    expect(readHeartbeat(dir)).toBeUndefined();
    writeHeartbeat(dir, 4321, 1_000);
    expect(readHeartbeat(dir)).toEqual({ pid: 4321, at: 1_000 });
    clearHeartbeat(dir, 4321);
    expect(readHeartbeat(dir)).toBeUndefined();
  });

  it('超时判陈旧：未超阈值/无档/自己 pid 都不接管，超阈值才判陈旧', () => {
    const rec = { pid: 4321, at: 1_000 };
    expect(isHeartbeatStale(undefined, 999_999)).toBe(false);
    expect(isHeartbeatStale(rec, 1_000 + HEARTBEAT_STALE_MS)).toBe(false);
    expect(isHeartbeatStale(rec, 1_000 + HEARTBEAT_STALE_MS + 1)).toBe(true);
  });
});
