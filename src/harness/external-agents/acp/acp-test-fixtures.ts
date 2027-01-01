// src/harness/external-agents/acp/acp-test-fixtures.ts
import { Writable } from 'stream';
import type { Result } from '../../../result';

/** SDK 帧级 fake 交互进程：execInteractive 返回常开 stdin；写行解析 JSON 帧交 handler；
 *  handler 返回非 undefined 即以同 id 回写一帧；killBackground 置 killed 并默认驱动 onExit(1)（真进程树被杀即退）。 */
export class FakeAcpSandbox {
  readonly name = 'process';
  cmds: string[] = [];
  cwds: Array<string | undefined> = [];
  envs: Array<Record<string, string> | undefined> = [];
  stdinLines: string[] = [];
  killed: number[] = [];
  stdinErrors = 0;
  ended = false;
  autoExitOnKill = true;
  sessionCounter = 0;
  handler: ((frame: Record<string, unknown>, sb: FakeAcpSandbox) => unknown | undefined) | undefined;
  private onData: (chunk: string) => void = () => {};
  private onExit: (code: number) => void = () => {};
  private nextPid = 200;

  async execInteractive(
    cmd: string,
    opts?: { cwd?: string; onData?: (chunk: string) => void; onExit?: (code: number) => void; env?: Record<string, string> },
  ): Promise<Result<{ pid: number; stdin: NodeJS.WritableStream }>> {
    this.cmds.push(cmd);
    this.cwds.push(opts?.cwd);
    this.envs.push(opts?.env);
    this.onData = opts?.onData ?? (() => {});
    this.onExit = opts?.onExit ?? (() => {});
    const pid = this.nextPid++;
    const self = this;
    const stdin = new Writable({
      write(chunk: unknown, _enc: BufferEncoding, cb: (err?: Error | null) => void): void {
        for (const line of String(chunk).split('\n')) {
          const t = line.trim();
          if (t === '') continue;
          self.stdinLines.push(t);
          let frame: Record<string, unknown>;
          try {
            const parsed: unknown = JSON.parse(t);
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
            frame = parsed as Record<string, unknown>;
          } catch {
            continue;
          }
          const reply = self.handler?.(frame, self);
          if (reply !== undefined) self.send(reply);
        }
        cb();
      },
    });
    stdin.on('error', () => { self.stdinErrors += 1; });
    stdin.on('finish', () => { self.ended = true; });
    return { ok: true, value: { pid, stdin } };
  }

  send(frame: unknown): void {
    this.onData(JSON.stringify(frame) + '\n');
  }

  sendRaw(chunk: string): void {
    this.onData(chunk);
  }

  exit(code: number): void {
    this.onExit(code);
  }

  killBackground(pid: number): void {
    this.killed.push(pid);
    if (this.autoExitOnKill) this.onExit(1);
  }

  requests(method: string): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    for (const l of this.stdinLines) {
      try {
        const f = JSON.parse(l) as Record<string, unknown>;
        if (f['method'] === method) out.push(f);
      } catch { /* ignore */ }
    }
    return out;
  }

  responsesTo(id: unknown): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    for (const l of this.stdinLines) {
      try {
        const f = JSON.parse(l) as Record<string, unknown>;
        if (f['id'] === id && f['method'] === undefined) out.push(f);
      } catch { /* ignore */ }
    }
    return out;
  }
}

export const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

export async function waitFor(cond: () => boolean, label = '等待条件'): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i += 1) await flush();
  if (!cond()) throw new Error(`${label} 未在预期轮内达成`);
}
