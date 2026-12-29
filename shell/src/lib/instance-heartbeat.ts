import * as fs from 'node:fs';
import * as path from 'node:path';

/** 单实例主进程心跳（userData/instance.json）：主线程每 2s 刷新一次。
 *  二实例拿不到单实例锁时据此区分两种情况：
 *  - 主进程存活且响应（心跳新鲜）→ 正常二实例收编（唤起已有窗口）；
 *  - 主进程主线程卡死/无响应（心跳超过 STALE_MS 未更新）→ 旧进程已无法处理
 *    second-instance，强制结束它并重新拉起，避免「任务管理器结束不掉 / 重启不了」死局。 */
export const HEARTBEAT_FILE = 'instance.json';
export const HEARTBEAT_INTERVAL_MS = 2_000;
export const HEARTBEAT_STALE_MS = 30_000;

export interface HeartbeatRecord {
  pid: number;
  at: number;
}

export function heartbeatPath(userDataDir: string): string {
  return path.join(userDataDir, HEARTBEAT_FILE);
}

export function readHeartbeat(userDataDir: string): HeartbeatRecord | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(heartbeatPath(userDataDir), 'utf8')) as { pid?: unknown; at?: unknown };
    if (typeof raw.pid === 'number' && Number.isInteger(raw.pid) && raw.pid > 0 && typeof raw.at === 'number' && Number.isFinite(raw.at)) {
      return { pid: raw.pid, at: raw.at };
    }
  } catch {
    /* 无档/坏档=无心跳 */
  }
  return undefined;
}

export function writeHeartbeat(userDataDir: string, pid: number, now = Date.now()): void {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(heartbeatPath(userDataDir), JSON.stringify({ pid, at: now }), 'utf8');
  } catch {
    /* 写档失败不阻断主流程 */
  }
}

export function isHeartbeatStale(record: HeartbeatRecord | undefined, now: number, maxAgeMs = HEARTBEAT_STALE_MS): boolean {
  if (record === undefined || record.pid <= 0) return false;
  if (record.pid === process.pid) return false;
  return now - record.at > maxAgeMs;
}

export function clearHeartbeat(userDataDir: string, pid: number): void {
  try {
    const cur = readHeartbeat(userDataDir);
    if (cur === undefined || cur.pid === pid) fs.rmSync(heartbeatPath(userDataDir), { force: true });
  } catch {
    /* 尽力清理 */
  }
}
