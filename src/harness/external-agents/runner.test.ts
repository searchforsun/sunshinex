import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ExternalAgentSpec } from '../../config/external-agents';
import { externalConcurrentEnv } from '../../config/termination-config';
import type { Result } from '../../result';
import type { SessionEvent, ToolBackend } from '../../types';
import { ExternalAgentRunner } from './runner';

type RunResult = Result<{ reply: string; tokens: number }>;

/** fake sandbox:execBackground 捕获
 *  cmd/input/cwd 返回递增 pid,onData/onExit 由测试手动驱动(含撕裂场景);killBackground 记录被杀
 *  pid;spawnedCount/maxInFlight 为并发帽断言计数器;failMsgOnSpawn 补 Result-fail 形态注入 */
class FakeSandbox {
  readonly name = 'process';
  cmds: string[] = [];
  inputs: Array<string | undefined> = [];
  cwds: Array<string | undefined> = [];
  envs: Array<Record<string, string> | undefined> = [];
  killed: number[] = [];
  throwOnSpawn: Error | undefined;
  failMsgOnSpawn: string | undefined;
  /** spawn 时同步预喂的行(超时竞速用):deadline 已过的 run 其 0ms 定时器在 execBackground 决议后才建,
   *  预喂在定时器创建前同步完成,tokens 累计断言确定性(同 taskboard 形态) */
  feedOnSpawn: string | undefined;
  spawnedCount = 0;
  maxInFlight = 0;
  private inFlight = 0;
  private nextPid = 123;
  private procs = new Map<number, { onExit: (code: number) => void }>();
  onData: (chunk: string) => void = () => {};
  onExit: (code: number) => void = () => {};
  async execBackground(cmd: string, opts?: { cwd?: string; onData?: (chunk: string) => void; onExit?: (code: number) => void; input?: string; env?: Record<string, string> }): Promise<Result<{ pid: number }>> {
    this.cmds.push(cmd);
    this.inputs.push(opts?.input);
    this.cwds.push(opts?.cwd);
    this.envs.push(opts?.env);
    this.spawnedCount += 1;
    if (this.throwOnSpawn !== undefined) throw this.throwOnSpawn;
    if (this.failMsgOnSpawn !== undefined) return { ok: false, error: { code: 'EXEC', message: this.failMsgOnSpawn } };
    const pid = this.nextPid++;
    this.onData = opts?.onData ?? (() => {});
    this.onExit = opts?.onExit ?? (() => {});
    this.procs.set(pid, { onExit: this.onExit });
    if (this.feedOnSpawn !== undefined) opts?.onData?.(this.feedOnSpawn);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    return { ok: true, value: { pid } };
  }
  /** 定向驱动某 pid 的 onExit(并发场景多进程并存,共享 latest 字段会串线) */
  exitPid(pid: number, code: number): void {
    const proc = this.procs.get(pid);
    if (proc === undefined) return;
    this.procs.delete(pid);
    this.inFlight -= 1;
    proc.onExit(code);
  }
  killBackground(pid: number): void {
    this.killed.push(pid);
  }
}

function makeRunner(entries: ExternalAgentSpec[], opts?: { maxConcurrent?: number; dataDir?: string }): { runner: ExternalAgentRunner; sb: FakeSandbox } {
  const sb = new FakeSandbox();
  const runner = new ExternalAgentRunner({
    sandbox: sb as unknown as ToolBackend,
    load: () => ({ entries }),
    ...(opts?.maxConcurrent !== undefined ? { maxConcurrent: opts.maxConcurrent } : {}),
    ...(opts?.dataDir !== undefined ? { dataDir: opts.dataDir } : {}),
  });
  return { runner, sb };
}

/** fail 终值收口(assert.fail 永不返回 → TS 收口 fail 分支,免手写 if/else) */
async function failOf(p: Promise<RunResult>): Promise<{ code: string; message: string }> {
  const r = await p;
  if (r.ok) assert.fail(`expect fail, got ${JSON.stringify(r.value)}`);
  return r.error;
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

const TEXT_SPEC: ExternalAgentSpec = { id: 'opencode', name: 'OpenCode', transport: 'cli', command: 'opencode', args: ['run', '{prompt}'], dialect: 'text', enabled: true };
const CLAUDE_SPEC: ExternalAgentSpec = { id: 'claude', name: 'Claude Code', transport: 'cli', command: 'claude', args: ['-p', '--output-format', 'stream-json'], dialect: 'claude-stream-json', enabled: true };

test('cli text 方言:argv 占位替换+quote,exit0=reply,512KB 截尾', async () => {
  const { runner, sb } = makeRunner([TEXT_SPEC]);
  const events: SessionEvent[] = [];
  const p = runner.run({ id: 'opencode', label: 'L', prompt: "say 'the' thing", deadlineAt: Date.now() + 10_000, onEvent: (e) => events.push(e) });
  await flush();
  sb.onData('final text');
  sb.exitPid(123, 0);
  const r = await p;
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'final text', tokens: 0 }, 'exit 0 = ok,reply=全量缓冲,tokens=0');
  assert.equal(sb.cmds[0], `'opencode' 'run' 'say '\\''the'\\'' thing'`, 'command/arg 逐个单引号转义,{prompt} 占位替换为 quoted prompt');
  assert.deepEqual(events.map((e) => e.type), ['model-start', 'done'], 'text 方言仅轮边界（不发 token）');
  assert.equal(events[0]!.payload!.subagent, 'L', 'model-start payload.subagent=label');
  assert.equal(events[0]!.payload!.externalAgent, 'opencode', 'model-start payload.externalAgent=条目 id');
  assert.equal(events[1]!.text, 'final text', 'done text=终稿');
  assert.equal(events[1]!.payload!.subagent, 'L', 'done payload.subagent=label');
  assert.equal(events[1]!.payload!.externalAgent, 'opencode', 'done payload.externalAgent=条目 id');
  // 512KB cap 截尾(保尾——CLI 结论段在后):超限缓冲只留尾部 512KB
  const p2 = runner.run({ id: 'opencode', label: 'L', prompt: 'big', deadlineAt: Date.now() + 10_000 });
  await flush();
  sb.onData('a'.repeat(513 * 1024));
  sb.onData('TAIL-MARK');
  sb.exitPid(124, 0);
  const r2 = await p2;
  assert.ok(r2.ok, `run 应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(r2.value.reply.length, 512 * 1024, '超限截到 512KB');
  assert.ok(r2.value.reply.endsWith('TAIL-MARK'), '保尾:最新输出在场');
});

test('cli stdin 方言:无占位符 → input=prompt 传 execBackground', async () => {
  const STDIN_SPEC: ExternalAgentSpec = { id: 'plain', name: 'Plain', transport: 'cli', command: 'foo', args: ['--json'], dialect: 'text', enabled: true };
  const { runner, sb } = makeRunner([STDIN_SPEC]);
  const p = runner.run({ id: 'plain', label: 'L', prompt: 'the brief body', cwd: '/w', deadlineAt: Date.now() + 10_000 });
  await flush();
  assert.equal(sb.inputs[0], 'the brief body', '无占位符 → prompt 走 stdin 一次性投递');
  assert.ok(!sb.cmds[0]!.includes('the brief body'), '命令行不含 prompt 正文');
  assert.equal(sb.cwds[0], '/w', 'req.cwd 透传 execBackground');
  sb.onData('ok');
  sb.exitPid(123, 0);
  const r = await p;
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'ok', tokens: 0 });
});

test('claude 方言:行翻译事件转发 onEvent(带 payload.subagent=label),result 行收结论', async () => {
  const { runner, sb } = makeRunner([CLAUDE_SPEC]);
  const events: SessionEvent[] = [];
  const p = runner.run({ id: 'claude', label: 'cc-1', prompt: 'p', deadlineAt: Date.now() + 10_000, onEvent: (e) => events.push(e) });
  await flush();
  sb.onData(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hello ' }] } }) + '\n');
  sb.onData('this line is not json\n');
  sb.onData(JSON.stringify({ type: 'result', result: 'done', usage: { input_tokens: 30, output_tokens: 12 } }) + '\n');
  sb.exitPid(123, 0);
  const r = await p;
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'done', tokens: 42 }, 'result 行结论+usage(input+output)');
  assert.deepEqual(events.map((e) => `${e.type}:${e.text}`), ['model-start:undefined', 'token:hello ', 'done:done'], '翻译事件经 onEvent 转发,坏行零产出;轮首 model-start/轮尾 done');
  assert.equal(events[0]!.payload!.subagent, 'cc-1', 'model-start payload.subagent = req.label');
  assert.equal(events[0]!.payload!.externalAgent, 'claude', 'model-start payload.externalAgent = 条目 id');
  assert.equal(events[1]!.payload!.subagent, 'cc-1', 'token payload.subagent = req.label');
  assert.equal(events[1]!.payload!.externalAgent, 'claude', 'token payload.externalAgent = 条目 id(runner 单点盖戳,GUI 产品图标路由键)');
  assert.equal(events[2]!.payload!.subagent, 'cc-1', 'done payload.subagent = req.label');
  assert.equal(events[2]!.payload!.externalAgent, 'claude', 'done payload.externalAgent = 条目 id');
});

test('codex 方言:stdin 投递+jsonl 翻译,agent_message 聚合正文、turn.completed 收 tokens', async () => {
  const CODEX_SPEC: ExternalAgentSpec = { id: 'codex', name: 'Codex', transport: 'cli', command: 'codex', args: ['exec', '--json', '-'], dialect: 'codex-jsonl', enabled: true };
  const { runner, sb } = makeRunner([CODEX_SPEC]);
  const p = runner.run({ id: 'codex', label: 'cx', prompt: 'brief', deadlineAt: Date.now() + 10_000 });
  await flush();
  assert.equal(sb.inputs[0], 'brief', 'codex 无占位符 → stdin');
  sb.onData(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'hi ' } }) + '\n');
  sb.onData(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'there' } }) + '\n');
  sb.onData(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } }) + '\n');
  sb.exitPid(123, 0);
  const r = await p;
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'hi there', tokens: 15 }, 'codex 结论=累计正文');
});

test('命令不存在:execBackground fail → EXTERNAL + loginHint', async () => {
  const spec: ExternalAgentSpec = { ...CLAUDE_SPEC, loginHint: 'run claude auth login first' };
  const { runner, sb } = makeRunner([spec]);
  sb.throwOnSpawn = new Error('spawn claude ENOENT');
  const e = await failOf(runner.run({ id: 'claude', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 }));
  assert.equal(e.code, 'EXTERNAL');
  assert.match(e.message, /unavailable.*claude auth login/, '降级 unavailable 并附登录指引');
  assert.match(e.message, /spawn claude ENOENT/, '原始错误随行');
  const { runner: runner2, sb: sb2 } = makeRunner([spec]);
  sb2.failMsgOnSpawn = 'command not found';
  const e2 = await failOf(runner2.run({ id: 'claude', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 }));
  assert.equal(e2.code, 'EXTERNAL');
  assert.match(e2.message, /unavailable: command not found/, 'Result-fail 形态同降级');
});

test('exit0 无正文 → fail EXTERNAL finished without a reply', async () => {
  const { runner, sb } = makeRunner([TEXT_SPEC]);
  const p = runner.run({ id: 'opencode', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  sb.exitPid(123, 0);
  const e = await failOf(p);
  assert.equal(e.code, 'EXTERNAL');
  assert.equal(e.message, 'external agent "opencode" finished without a reply');
});

test('exit 非0 → fail EXTERNAL failed (exit N) 带诊断尾', async () => {
  const { runner, sb } = makeRunner([TEXT_SPEC]);
  const p = runner.run({ id: 'opencode', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  sb.onData('boom: bad flag');
  sb.exitPid(123, 2);
  const e = await failOf(p);
  assert.equal(e.code, 'EXTERNAL');
  assert.equal(e.message, 'external agent "opencode" failed (exit 2): boom: bad flag', '诊断尾=缓冲尾部随行');
});

test('deadline 超时 → killBackground 被调 + failed', async () => {
  const { runner, sb } = makeRunner([CLAUDE_SPEC]);
  // result 行经 spawn 同步预喂(deadline 已过 → 0ms 定时器与事后补喂有亚毫秒竞速,预喂消除之)
  sb.feedOnSpawn = JSON.stringify({ type: 'result', result: 'late', usage: { output_tokens: 5, input_tokens: 6 } }) + '\n';
  const e = await failOf(runner.run({ id: 'claude', label: 'L', prompt: 'p', deadlineAt: Date.now() - 1 }));
  assert.equal(e.code, 'EXTERNAL');
  assert.equal(e.message, 'external agent "claude" timed out');
  assert.deepEqual(sb.killed, [123], 'killBackground(pid) 已调');
});

test('abort signal → killBackground + failed', async () => {
  const { runner, sb } = makeRunner([TEXT_SPEC]);
  const ac = new AbortController();
  const p = runner.run({ id: 'opencode', label: 'L', prompt: 'p', deadlineAt: Date.now() + 60_000, signal: ac.signal });
  await flush();
  ac.abort();
  assert.deepEqual(sb.killed, [123], 'abort → killBackground(pid)');
  // fake kill 不自动收口:手动驱动退出(run 收口走 exit 通道,终值按 aborted 判 failed)
  sb.exitPid(123, 0);
  const e = await failOf(p);
  assert.equal(e.code, 'EXTERNAL');
  assert.match(e.message, /aborted/);
});

test('并发帽:构造传 maxConcurrent:2,第三请求排队,spawned - exited ≤ 2 全程成立', async () => {
  const { runner, sb } = makeRunner([TEXT_SPEC], { maxConcurrent: 2 });
  const results = [
    runner.run({ id: 'opencode', label: 'A', prompt: 'a', deadlineAt: Date.now() + 60_000 }),
    runner.run({ id: 'opencode', label: 'B', prompt: 'b', deadlineAt: Date.now() + 60_000 }),
    runner.run({ id: 'opencode', label: 'C', prompt: 'c', deadlineAt: Date.now() + 60_000 }),
  ];
  await flush();
  assert.equal(sb.spawnedCount, 2, '前两请求持槽拉起,第三者排队未发起');
  assert.equal(sb.cmds.length, 2);
  // 第一个进程 exit:持槽者收口释放槽位 → 排队者获槽才拉起(发起时点在 exit 之后)
  sb.exitPid(123, 0);
  await flush();
  assert.equal(sb.spawnedCount, 3, '首个 exit 后第三者才发起');
  assert.ok(sb.cmds[2]!.endsWith(`'run' 'c'`), `第三发起的是排队任务 C,实际:${sb.cmds[2]}`);
  sb.exitPid(124, 0);
  sb.exitPid(125, 0);
  const rs = await Promise.all(results);
  assert.equal(rs.length, 3, '三请求全部终值');
  assert.ok(sb.maxInFlight <= 2, `在飞峰值 ${sb.maxInFlight} ≤ 2`);
});

test('未知 id → fail EXTERNAL unknown external agent', async () => {
  const { runner } = makeRunner([TEXT_SPEC, CLAUDE_SPEC]);
  const e = await failOf(runner.run({ id: 'zzz', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 }));
  assert.equal(e.code, 'EXTERNAL');
  assert.equal(e.message, 'unknown external agent "zzz"; configured: opencode, claude');
  const { runner: emptyRunner } = makeRunner([]);
  const e2 = await failOf(emptyRunner.run({ id: 'zzz', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 }));
  assert.equal(e2.code, 'EXTERNAL');
  assert.equal(e2.message, 'unknown external agent "zzz"; configured: (none)');
});

test('resolve 实时:每次调 load,enabled 过滤——配置下轮即生效', () => {
  const entries: ExternalAgentSpec[] = [{ ...TEXT_SPEC, id: 'x', enabled: false }];
  let calls = 0;
  const runner = new ExternalAgentRunner({ sandbox: new FakeSandbox() as unknown as ToolBackend, load: () => { calls += 1; return { entries }; } });
  assert.equal(runner.resolve('x'), undefined, 'disabled 条目当未知');
  assert.equal(calls, 1, 'resolve 即时调 load(零缓存)');
  entries[0]!.enabled = true;
  assert.ok(runner.resolve('x') !== undefined, '配置生效实时可见(下轮 spawn 即新清单)');
  entries.shift();
  assert.equal(runner.resolve('x'), undefined, '条目移除实时可见');
  assert.ok(calls >= 3, 'resolve 每次都读 load');
});

test('promptFile 占位:写 <dataDir>/tmp/external-<taskId>.md,run 收束删除;无 dataDir 落 os.tmpdir()', async () => {
  const spec: ExternalAgentSpec = { ...TEXT_SPEC, args: ['run', '{promptFile}'] };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-t5-'));
  try {
    const { runner, sb } = makeRunner([spec], { dataDir });
    const p = runner.run({ id: 'opencode', label: 'L', prompt: 'brief body', deadlineAt: Date.now() + 10_000 });
    await flush();
    const m = /'([^']*external-[^']*)'/.exec(sb.cmds[0]!);
    assert.ok(m, `cmd 含引号包裹的 promptFile 路径,实际:${sb.cmds[0]}`);
    const file = m![1]!;
    assert.equal(fs.readFileSync(file, 'utf8'), 'brief body', '简报原文落盘');
    assert.equal(path.dirname(file), path.join(dataDir, 'tmp'), 'promptFile 落 <dataDir>/tmp/');
    sb.onData('done from file');
    sb.exitPid(123, 0);
    const r = await p;
    assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
    assert.ok(!fs.existsSync(file), 'run 收束后 promptFile 已删');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  // 无 dataDir → os.tmpdir() 兜底
  const { runner: runner2, sb: sb2 } = makeRunner([spec]);
  const p2 = runner2.run({ id: 'opencode', label: 'L', prompt: 'x', deadlineAt: Date.now() + 10_000 });
  await flush();
  const m2 = /'([^']*sunshinex-external-[^']*)'/.exec(sb2.cmds[0]!);
  assert.ok(m2, `无 dataDir 落 os.tmpdir(),实际:${sb2.cmds[0]}`);
  assert.equal(path.dirname(m2![1]!), os.tmpdir());
  sb2.onData('done2');
  sb2.exitPid(123, 0); // 新 FakeSandbox pid 从 123 起;exit 驱动收口(而非 10s deadline 兜底)
  const r2 = await p2;
  assert.ok(r2.ok, `兜底 run 应走 exit 收口:${r2.ok ? '' : r2.error.message}`);
  assert.deepEqual(r2.value, { reply: 'done2', tokens: 0 });
  assert.ok(!fs.existsSync(m2![1]!), '兜底路径同样收束删除');
});

test('spec.env 注入:spawn 消费面展开($ENV:→环境值,普通值原样);缺席零 env 键', async () => {
  process.env.__EXT_RUN_VAR = 'hello';
  try {
    const envSpec: ExternalAgentSpec = { ...TEXT_SPEC, env: { CLAUDE_CONFIG_DIR: '$ENV:__EXT_RUN_VAR', PLAIN: '/cfg/work' } };
    const { runner, sb } = makeRunner([envSpec]);
    const p = runner.run({ id: 'opencode', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 });
    await flush();
    // 展开钉：换回「注入原样值」旧实现(配置面已展开的既定口径)即红
    assert.deepEqual(sb.envs[0], { CLAUDE_CONFIG_DIR: 'hello', PLAIN: '/cfg/work' }, 'env 注入前展开($ENV:→运行期环境值)');
    sb.onData('ok');
    sb.exitPid(123, 0);
    const r = await p;
    assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
    // 缺席:不传 env 键(假件捕获 undefined)
    const { runner: runner2, sb: sb2 } = makeRunner([TEXT_SPEC]);
    const p2 = runner2.run({ id: 'opencode', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000 });
    await flush();
    assert.equal(sb2.envs[0], undefined, 'env 缺席零 env 键');
    sb2.onData('ok');
    sb2.exitPid(123, 0);
    assert.ok((await p2).ok);
  } finally {
    delete process.env.__EXT_RUN_VAR;
  }
});

test('externalConcurrentEnv:缺省 10;数字串解析;非数字/≤0 归 10', () => {
  assert.equal(externalConcurrentEnv({}), 10);
  assert.equal(externalConcurrentEnv({ SUNSHINEX_EXTERNAL_CONCURRENT: '4' }), 4);
  assert.equal(externalConcurrentEnv({ SUNSHINEX_EXTERNAL_CONCURRENT: '' }), 10);
  assert.equal(externalConcurrentEnv({ SUNSHINEX_EXTERNAL_CONCURRENT: 'abc' }), 10);
  assert.equal(externalConcurrentEnv({ SUNSHINEX_EXTERNAL_CONCURRENT: '0' }), 10);
  assert.equal(externalConcurrentEnv({ SUNSHINEX_EXTERNAL_CONCURRENT: '-2' }), 10);
  assert.equal(externalConcurrentEnv({ SUNSHINEX_EXTERNAL_CONCURRENT: '3.5' }), 10);
});

/* ---------- 外部会话续跑（resume，spec §5.7；Task 14） ---------- */

/** 续跑能力规格（预置缺省同款，§3.3）：resumeArgs 为续跑时完整 args 模板，{session} 占位替换 */
const CLAUDE_RESUME: ExternalAgentSpec = {
  ...CLAUDE_SPEC,
  resumeArgs: ['-p', '--resume', '{session}', '--output-format', 'stream-json', '--verbose'],
};

function feedClaudeResult(sb: FakeSandbox, pid: number, sessionId: string | undefined, reply = 'done'): void {
  sb.onData(JSON.stringify({ type: 'result', result: reply, ...(sessionId !== undefined ? { session_id: sessionId } : {}) }) + '\n');
  sb.exitPid(pid, 0);
}

test('resume 续跑:ok 终态登记 label → resume 同 label,resumeArgs 模板 {session} 替换,prompt 走 stdin', async () => {
  const { runner, sb } = makeRunner([CLAUDE_RESUME]);
  const p1 = runner.run({ id: 'claude', label: 'cc-1', prompt: 'first brief', deadlineAt: Date.now() + 10_000 });
  await flush();
  feedClaudeResult(sb, 123, 'sess-abc');
  assert.ok((await p1).ok, '首轮 ok');
  const p2 = runner.run({ id: 'claude', label: 'cc-1-next', prompt: 'next round brief', deadlineAt: Date.now() + 10_000, resume: 'cc-1' });
  await flush();
  assert.equal(sb.spawnedCount, 2, '续跑轮已发起');
  assert.equal(sb.cmds[1], `'claude' '-p' '--resume' 'sess-abc' '--output-format' 'stream-json' '--verbose'`, 'resumeArgs 为完整模板,{session} 占位替换为登记 session id(逐 arg quote)');
  assert.equal(sb.inputs[1], 'next round brief', 'resumeArgs 无 {prompt} 占位 → 下一轮指令走 stdin(既有投递约定)');
  feedClaudeResult(sb, 124, 'sess-abc');
  const r2 = await p2;
  assert.ok(r2.ok, `续跑轮应成功:${r2.ok ? '' : r2.error.message}`);
});

test('resume 续跑:codex resumeArgs(exec resume {session} --json -)同样 {session} 替换+stdin', async () => {
  const CODEX_RESUME: ExternalAgentSpec = { id: 'codex', name: 'Codex', transport: 'cli', command: 'codex', args: ['exec', '--json', '-'], dialect: 'codex-jsonl', resumeArgs: ['exec', 'resume', '{session}', '--json', '-'], enabled: true };
  const { runner, sb } = makeRunner([CODEX_RESUME]);
  const p1 = runner.run({ id: 'codex', label: 'cx-1', prompt: 'b1', deadlineAt: Date.now() + 10_000 });
  await flush();
  sb.onData(JSON.stringify({ type: 'thread.started', thread_id: 'thr-1' }) + '\n');
  sb.onData(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }) + '\n');
  sb.exitPid(123, 0);
  assert.ok((await p1).ok, '首轮 ok(thread.started 捕获 thread_id)');
  const p2 = runner.run({ id: 'codex', label: 'cx-1-next', prompt: 'round 2', deadlineAt: Date.now() + 10_000, resume: 'cx-1' });
  await flush();
  assert.equal(sb.cmds[1], `'codex' 'exec' 'resume' 'thr-1' '--json' '-'`, 'codex resume 变体:base args 插入 resume+session');
  assert.equal(sb.inputs[1], 'round 2', 'codex resume 恒需 stdin(- 占位)');
  sb.onData(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'done2' } }) + '\n');
  sb.exitPid(124, 0);
  assert.ok((await p2).ok);
});

test('resume 在飞 → INVALID_STATE(label 与 taskId 双键任一命中即拒;fail-fast 不发起第二进程)', async () => {
  const { runner, sb } = makeRunner([CLAUDE_RESUME]);
  const p1 = runner.run({ id: 'claude', label: 'cc-live', prompt: 'p', deadlineAt: Date.now() + 10_000, taskId: 'task-live' });
  await flush();
  const e = await failOf(runner.run({ id: 'claude', label: 'follow', prompt: 'next', deadlineAt: Date.now() + 10_000, resume: 'cc-live' }));
  assert.equal(e.code, 'INVALID_STATE');
  assert.match(e.message, /"cc-live" is still running — wait for it to finish \(task_wait\) before resuming/);
  const e2 = await failOf(runner.run({ id: 'claude', label: 'follow', prompt: 'next', deadlineAt: Date.now() + 10_000, resume: 'task-live' }));
  assert.equal(e2.code, 'INVALID_STATE', 'taskId 键同拒');
  assert.equal(sb.spawnedCount, 1, '预检 fail-fast:续跑请求未发起第二个进程');
  feedClaudeResult(sb, 123, 's-live');
  assert.ok((await p1).ok);
});

test('resume 未知名 → INVALID_ARG 带可续跑键清单(≤12);空册提示 nothing has finished', async () => {
  const { runner } = makeRunner([CLAUDE_RESUME]);
  const e0 = await failOf(runner.run({ id: 'claude', label: 'probe', prompt: 'x', deadlineAt: Date.now() + 10_000, resume: 'ghost' }));
  assert.equal(e0.code, 'INVALID_ARG');
  assert.match(e0.message, /no finished external run matched resume="ghost"/, '未登记者拒');
  assert.match(e0.message, /nothing has finished in this session yet/, '空册如实提示');
  // 登记 13 键(13 个 ok 终态):清单截 12 个防长清单击穿观察
  const { runner: runner2, sb: sb2 } = makeRunner([CLAUDE_RESUME]);
  for (let i = 1; i <= 13; i += 1) {
    const p = runner2.run({ id: 'claude', label: `k-${i}`, prompt: 'p', deadlineAt: Date.now() + 10_000 });
    await flush();
    feedClaudeResult(sb2, 122 + i, `s-${i}`);
    assert.ok((await p).ok);
  }
  const e = await failOf(runner2.run({ id: 'claude', label: 'probe', prompt: 'x', deadlineAt: Date.now() + 10_000, resume: 'ghost' }));
  assert.equal(e.code, 'INVALID_ARG');
  const listed = [...e.message.matchAll(/k-\d+/g)].map((m) => m[0]);
  assert.equal(listed.length, 12, `清单截 12 个,实际:${listed.length}`);
  assert.ok(!e.message.includes('k-13'), '第 13 键不进清单');
  assert.match(e.message, /use a previous external run's label or background task id/, '指引随行');
});

test('resume 未知名提示带条目归属:双键同组(label/taskId)列键,跨条目 specId 分组;跨条目引用归属错配 INVALID_ARG', async () => {
  const CODEX_RESUME: ExternalAgentSpec = { id: 'codex', name: 'Codex', transport: 'cli', command: 'codex', args: ['exec', '--json', '-'], dialect: 'codex-jsonl', resumeArgs: ['exec', 'resume', '{session}', '--json', '-'], enabled: true };
  const { runner, sb } = makeRunner([CLAUDE_RESUME, CODEX_RESUME]);
  // claude 条目:label+taskId 双键同映同 session → 归同组 `cc-1/task-1 (claude)`
  const p1 = runner.run({ id: 'claude', label: 'cc-1', prompt: 'p', deadlineAt: Date.now() + 10_000, taskId: 'task-1' });
  await flush();
  feedClaudeResult(sb, 123, 'sess-cc');
  assert.ok((await p1).ok);
  // codex 条目:label 单键 → `cx-1 (codex)`
  const p2 = runner.run({ id: 'codex', label: 'cx-1', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  sb.onData(JSON.stringify({ type: 'thread.started', thread_id: 'thr-1' }) + '\n');
  sb.onData(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }) + '\n');
  sb.exitPid(124, 0);
  assert.ok((await p2).ok);
  const e = await failOf(runner.run({ id: 'claude', label: 'probe', prompt: 'x', deadlineAt: Date.now() + 10_000, resume: 'ghost' }));
  assert.equal(e.code, 'INVALID_ARG');
  assert.match(e.message, /resumable: cc-1\/task-1 \(claude\), cx-1 \(codex\)/, '双键同组列键,specId 归属随行');
  assert.match(e.message, /keys are per external agent — resume must target the entry that ran the task/, '跨条目可诊断句随行');
  // 跨条目引用收严(spec §6.4):归属错配直接 INVALID_ARG 带归属
  const g = runner.validateResume('codex', 'cc-1');
  assert.ok(!g.ok);
  assert.equal(g.error.code, 'INVALID_ARG');
  assert.equal(g.error.message, 'session "cc-1" belongs to claude, not codex');
});

test('resume 命中但条目无 resumeArgs → INVALID_ARG 明示不支持', async () => {
  const { runner, sb } = makeRunner([CLAUDE_SPEC]); // 无 resumeArgs(缺席=不可续跑)
  const p1 = runner.run({ id: 'claude', label: 'cc-1', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  feedClaudeResult(sb, 123, 'sess-x');
  assert.ok((await p1).ok);
  const e = await failOf(runner.run({ id: 'claude', label: 'next', prompt: 'x', deadlineAt: Date.now() + 10_000, resume: 'cc-1' }));
  assert.equal(e.code, 'INVALID_ARG');
  assert.equal(e.message, 'this external agent does not support resume (no resumeArgs configured)');
});

test('resume 双键:taskId 同映,按 taskId 续跑命中同 session', async () => {
  const { runner, sb } = makeRunner([CLAUDE_RESUME]);
  const p1 = runner.run({ id: 'claude', label: 'cc-bg', prompt: 'p', deadlineAt: Date.now() + 10_000, taskId: 'task-9' });
  await flush();
  feedClaudeResult(sb, 123, 'sess-bg');
  assert.ok((await p1).ok);
  const p2 = runner.run({ id: 'claude', label: 'cc-bg-next', prompt: 'next', deadlineAt: Date.now() + 10_000, resume: 'task-9' });
  await flush();
  assert.equal(sb.cmds[1], `'claude' '-p' '--resume' 'sess-bg' '--output-format' 'stream-json' '--verbose'`, 'taskId 第二键命中同登记 session id');
  feedClaudeResult(sb, 124, 'sess-bg');
  assert.ok((await p2).ok);
});

test('resume 登记 32 FIFO:第 33 个 ok 终态淘汰最旧键(对齐 RESUME_HISTORY_CAP 语义)', () => {
  const entries: ExternalAgentSpec[] = [CLAUDE_RESUME];
  const sb = new FakeSandbox();
  const runner = new ExternalAgentRunner({ sandbox: sb as unknown as ToolBackend, load: () => ({ entries }), maxConcurrent: 1 });
  const runs: Array<Promise<RunResult>> = [];
  for (let i = 1; i <= 33; i += 1) {
    runs.push(runner.run({ id: 'claude', label: `cc-${i}`, prompt: 'p', deadlineAt: Date.now() + 10_000 }));
  }
  // 串行驱动(maxConcurrent:1):每轮 flush 让下一请求获槽,sb.onData 恒指向当轮唯一进程
  return (async () => {
    let pid = 123;
    for (const p of runs) {
      await flush();
      feedClaudeResult(sb, pid, `s-${pid}`);
      const r = await p;
      assert.ok(r.ok, `run ${pid} 应成功:${r.ok ? '' : r.error.message}`);
      pid += 1;
    }
    const evicted = runner.validateResume('claude', 'cc-1');
    assert.equal(evicted.ok, false, '最旧键已 FIFO 淘汰');
    assert.ok(!evicted.ok && evicted.error.code === 'INVALID_ARG');
    assert.ok(runner.validateResume('claude', 'cc-2').ok, '次旧键仍在册');
    assert.ok(runner.validateResume('claude', 'cc-33').ok, '最新键在册');
  })();
});

test('resume 拒绝:text 方言不产出 session id;跨档案归属按当前决议条目校验', async () => {
  const { runner, sb } = makeRunner([TEXT_SPEC, CLAUDE_RESUME, { id: 'acp-x', name: 'AcpX', transport: 'acp', command: 'acp-x', args: [], dialect: 'acp', resumeArgs: ['-r', '{session}'], enabled: true }]);
  const p1 = runner.run({ id: 'opencode', label: 'tx-1', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  sb.onData('text out');
  sb.exitPid(123, 0);
  assert.ok((await p1).ok);
  const e = await failOf(runner.run({ id: 'claude', label: 'next', prompt: 'x', deadlineAt: Date.now() + 10_000, resume: 'tx-1' }));
  assert.equal(e.code, 'INVALID_ARG', 'text 运行零登记 → resume 按未知名拒(text/acp 不产出 session id)');
  // acp 登记面:cli 运行在册后,acp 条目对同一登记键走跨档案归属校验
  const p2 = runner.run({ id: 'claude', label: 'cc-1', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  feedClaudeResult(sb, 124, 'sess-cc');
  assert.ok((await p2).ok);
  // acp 条目不再因 transport 拒：跨档案归属错配
  const g = runner.validateResume('acp-x', 'cc-1');
  assert.ok(!g.ok);
  assert.equal(g.error.code, 'INVALID_ARG');
  assert.equal(g.error.message, 'session "cc-1" belongs to claude, not acp-x');
});

test('resume 登记面只收 ok 终态:failed 运行与缺 session_id 的 ok 运行均不入册', async () => {
  const { runner, sb } = makeRunner([CLAUDE_RESUME]);
  // failed 运行
  const p1 = runner.run({ id: 'claude', label: 'cc-fail', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  sb.exitPid(123, 1);
  assert.ok(!(await p1).ok);
  // ok 但 result 行无 session_id
  const p2 = runner.run({ id: 'claude', label: 'cc-nosid', prompt: 'p', deadlineAt: Date.now() + 10_000 });
  await flush();
  feedClaudeResult(sb, 124, undefined);
  assert.ok((await p2).ok);
  const e1 = runner.validateResume('claude', 'cc-fail');
  assert.ok(!e1.ok, 'failed 终态不入册');
  const e2 = runner.validateResume('claude', 'cc-nosid');
  assert.ok(!e2.ok, 'ok 但无 session id 不入册(无 id 即无续跑面)');
});

test('resume 预检在 id 未决议时让位:unknown external agent 报 EXTERNAL(与首跑同口径)', async () => {
  const { runner } = makeRunner([CLAUDE_RESUME]);
  const e = await failOf(runner.run({ id: 'ghost', label: 'L', prompt: 'p', deadlineAt: Date.now() + 10_000, resume: 'anything' }));
  assert.equal(e.code, 'EXTERNAL', 'id 未知 → 既有 unknown external agent 路径');
  assert.match(e.message, /unknown external agent "ghost"/);
});
