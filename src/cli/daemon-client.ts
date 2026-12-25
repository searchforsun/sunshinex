import { isDaemonPidAlive, readDaemonDiscovery } from '../config/daemon-discovery';

export class DaemonClientError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'DaemonClientError'; }
}

export interface DaemonResponse { status: number; body: unknown }

export async function daemonRequest(method: string, path: string, body?: unknown, opts: { timeoutMs?: number } = {}): Promise<DaemonResponse> {
  const d = readDaemonDiscovery();
  if (d === undefined || !isDaemonPidAlive(d.pid)) {
    throw new DaemonClientError('NO_DAEMON', 'No running Sunshinex app daemon found. Open the desktop app or run "sunshinex serve".');
  }
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${d.port}${path}`, {
      method,
      headers: {
        ...(d.token !== undefined ? { authorization: `Bearer ${d.token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (e) {
    throw new DaemonClientError('DAEMON_UNREACHABLE', `Sunshinex daemon unreachable at 127.0.0.1:${d.port}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await res.text();
  let parsed: unknown;
  try { parsed = text === '' ? {} : JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

export function expectOk(res: DaemonResponse): unknown {
  if (res.status >= 200 && res.status < 300) return res.body;
  const obj = res.body;
  const msg = obj !== null && typeof obj === 'object' && typeof (obj as { error?: unknown }).error === 'string'
    ? (obj as { error: string }).error
    : `HTTP ${res.status}`;
  throw new DaemonClientError('HTTP_ERROR', msg);
}
