import * as fs from 'node:fs';
import * as path from 'node:path';
import { userConfigDir } from './env';

export interface DaemonDiscoveryView {
  port: number;
  token?: string;
  pid: number;
  source: 'desktop' | 'serve';
  startedAt: number;
}
export function daemonDiscoveryFile(): string { return path.join(userConfigDir(), 'daemon.json'); }
export function writeDaemonDiscovery(info: DaemonDiscoveryView): void {
  const file = daemonDiscoveryFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, ...info }, null, 2) + '\n', { mode: 0o600, encoding: 'utf8' });
  try { fs.chmodSync(file, 0o600); } catch { /* Windows best effort */ }
}
export function readDaemonDiscovery(): DaemonDiscoveryView | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(daemonDiscoveryFile(), 'utf8')) as Record<string, unknown>;
    if (raw['version'] !== 1) return undefined;
    if (typeof raw['port'] !== 'number' || !Number.isInteger(raw['port']) || raw['port'] <= 0) return undefined;
    if (typeof raw['pid'] !== 'number' || !Number.isInteger(raw['pid'])) return undefined;
    if (raw['source'] !== 'desktop' && raw['source'] !== 'serve') return undefined;
    if (typeof raw['startedAt'] !== 'number') return undefined;
    if (raw['token'] !== undefined && typeof raw['token'] !== 'string') return undefined;
    return {
      port: raw['port'], pid: raw['pid'], source: raw['source'], startedAt: raw['startedAt'],
      ...(typeof raw['token'] === 'string' ? { token: raw['token'] } : {}),
    };
  } catch { return undefined; }
}
export function clearDaemonDiscovery(pid: number): void {
  const cur = readDaemonDiscovery();
  if (cur === undefined || cur.pid !== pid) return;
  try { fs.unlinkSync(daemonDiscoveryFile()); } catch { /* ignore */ }
}
export function isDaemonPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}
