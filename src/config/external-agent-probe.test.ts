/** probeExternalAgent acp 分支 env 注入钉（external-acp P3 Task 2）：条目 env 经 expandExternalAgentEnv
 *  展开后随 execInteractive opts 注入——有键才落 env 键（与 acp session spawn 同口径）、零键/缺席
 *  opts 不带 env 键（不空注）。fake sandbox 捕获完整 opts；initialize 握手经同一 fake 走通作回归。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeExternalAgent } from './external-agent-probe';
import { ok } from '../result';
import type { ToolBackend } from '../types';

/** fake sandbox：execInteractive 记录每次调用的完整 opts 并回 {pid, stdin}；stdin 首写（initialize 帧）
 *  后回 initialize 响应帧，令握手走通至 ok */
function fakeProbeSandbox(): {
  backend: ToolBackend;
  optsList: Array<{ env?: Record<string, string>; onData?: (c: string) => void; onExit?: (c: number) => void }>;
  frames: string[];
  killed: number[];
} {
  const optsList: Array<{ env?: Record<string, string>; onData?: (c: string) => void; onExit?: (c: number) => void }> = [];
  const frames: string[] = [];
  const killed: number[] = [];
  const stdin = {
    on: () => {},
    write: (frame: string) => {
      frames.push(frame);
      queueMicrotask(() => {
        const wired = optsList[optsList.length - 1];
        wired?.onData?.('{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}\n');
      });
      return true;
    },
    end: () => {},
  };
  const backend = {
    name: 'fake-probe',
    execInteractive: async (_cmd: string, opts?: { env?: Record<string, string>; onData?: (c: string) => void; onExit?: (c: number) => void }) => {
      optsList.push(opts ?? {});
      return ok({ pid: 4321, stdin: stdin as unknown as NodeJS.WritableStream });
    },
    killBackground: (pid: number) => { killed.push(pid); },
  } as unknown as ToolBackend;
  return { backend, optsList, frames, killed };
}

test('probe cli 按执行面 shell 方言引用：PowerShell 用 & 调用运算符 + 单引号，不再触发 ParserError', async () => {
  const cmds: string[] = [];
  const backend = {
    name: 'fake-probe-ps',
    shellDialect: 'powershell',
    exec: async (cmd: string) => {
      cmds.push(cmd);
      return ok({ exitCode: 0, stdout: 'codex 1.2.3\r\n', stderr: '', timedOut: false });
    },
  } as unknown as ToolBackend;
  const r = await probeExternalAgent({ transport: 'cli', command: 'codex', args: [], probeArgs: ['--version'] }, backend);
  assert.deepEqual(r, { status: 'ok', version: 'codex 1.2.3' });
  assert.deepEqual(cmds, ["& 'codex' '--version'"], 'PowerShell 命令名须经 & 调用，参数单引号');
});

test('probe acp 条目 env 注入:带 env→opts.env=展开后记录;缺席→opts 零 env 键;initialize 握手回归', async () => {
  // 带 env：注入且展开（K:'v' 无 ~/ $ENV: 前缀，展开恒等）；握手 ok 证明同一 fake 上握手仍走通
  const entryWithEnv = { transport: 'acp' as const, command: 'x', args: [], env: { K: 'v' } };
  const withEnv = fakeProbeSandbox();
  const withEnvResult = await probeExternalAgent(entryWithEnv, withEnv.backend);
  assert.equal(withEnvResult.status, 'ok');
  assert.deepEqual(withEnv.optsList[0]?.env, { K: 'v' });
  assert.deepEqual(withEnv.frames, ['{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}\n'], '只发 initialize 一帧');
  assert.deepEqual(withEnv.killed, [4321]);

  // env 缺席：opts 存在（onData/onExit 接线）但零 env 键
  const entryNoEnv = { transport: 'acp' as const, command: 'x', args: [] };
  const noEnv = fakeProbeSandbox();
  const noEnvResult = await probeExternalAgent(entryNoEnv, noEnv.backend);
  assert.equal(noEnvResult.status, 'ok');
  const opts = noEnv.optsList[0];
  assert.ok(opts !== undefined, 'execInteractive 被调用且 opts 在场');
  assert.equal('env' in opts, false, 'env 缺席时 opts 不落 env 键');
});
