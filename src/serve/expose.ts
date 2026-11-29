import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingHttpHeaders } from 'node:http';

/** 远程暴露状态（Task 1 原语层；进程管理/鉴权在后续任务建在此之上） */
export interface ExposeState { enabled: boolean; token: string; url?: string }
export const EXPOSE_COOKIE = 'sx_expose';
const STATE_FILE = 'expose-state.json';

/** 32 字节随机 → 256bit base64url token（43 字符，无填充） */
export function generateExposeToken(): string {
  return randomBytes(32).toString('base64url');
}

/** sha256 双侧归一后 timingSafeEqual——长度差异不泄露、逐字节恒时比较 */
export function verifyExposeToken(candidate: string, token: string): boolean {
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(token).digest();
  return timingSafeEqual(a, b);
}

/** 读 expose-state.json；无文件（未启用过）返回 undefined */
export function loadExposeState(dataDir: string): ExposeState | undefined {
  const p = join(dataDir, STATE_FILE);
  if (!existsSync(p)) return undefined;
  return JSON.parse(readFileSync(p, 'utf8')) as ExposeState;
}

/** 落盘 expose-state.json（目录不存在则建），0600——token 属敏感凭据 */
export function saveExposeState(dataDir: string, state: ExposeState): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, STATE_FILE), JSON.stringify(state), { mode: 0o600 });
}

/** cloudflared 转发请求恒带 cf-ray；本机回环直连不带 */
export function isTunnelRequest(headers: IncomingHttpHeaders): boolean {
  return headers['cf-ray'] !== undefined;
}
