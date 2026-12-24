import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BatchRunner } from './batch-runner';
import type { BatchEventEmit, BatchLedger } from './batch-runner';
import { CodedToolError, ToolRegistry } from './tools';
import { ProcessSandbox } from './security/sandbox';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { SafetyChain } from './security/chain';
import type { ToolCallSpec } from '../types';
import { TOOL_OUTPUT_LIMIT_DEFAULT } from '../config/tool-output-limits';
import { runWithSettingsEnv } from '../config/settings';

// 测试卫生：数据目录钉文件私有目录（SafetyChain 装配读全局区，reactor 系测试同款先例）
process.env.SUNSHINEX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-batch-data-'));
process.env.SUNSHINEX_USER_SKILLS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-batch-uskills-'));

/**
 * BatchRunner 单元钉（chatRound 抽件，普查 H5）：签名去重命中 / 串行条件 / 并发上限——
 * 三钉锚批次执行面自身语义（不经 Reactor 装配即可判别实现回归）；消息面与出牌消费回归由 reactor 系既有锚点覆盖。
 */

const sleep = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms));

interface Fixture {
  runner: BatchRunner;
  ledger: BatchLedger;
  rows: string[];
  files: string[];
  events: { type: 'tool-call' | 'tool-result'; text: string; payload: Record<string, unknown> }[];
}

/** 装配桩：真实 registry/safety + 记账/事件收集口（emit 为旁路函数注入——抽出件不捕 Reactor 的可测性证明） */
function makeFixture(registry: ToolRegistry): Fixture {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-batch-'));
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), tmp);
  const rows: string[] = [];
  const files: string[] = [];
  const events: { type: 'tool-call' | 'tool-result'; text: string; payload: Record<string, unknown> }[] = [];
  const emit: BatchEventEmit = (type, text, payload) => events.push({ type, text, payload });
  return {
    runner: new BatchRunner({ registry, safety, emit }),
    ledger: { resultRow: (o) => rows.push(o), trackFile: (p) => files.push(p) },
    rows,
    files,
    events,
  };
}

const call = (name: string, args: Record<string, unknown>): ToolCallSpec => ({ id: `c-${name}-${JSON.stringify(args)}`, name, argsJson: JSON.stringify(args) });

const parseArgs = (calls: ToolCallSpec[]): (Record<string, unknown> | null)[] =>
  calls.map((c) => JSON.parse(c.argsJson) as Record<string, unknown>);

/** 类别可控的执行探针（不发真实副作用；body 推迟到执行期运行） */
function probe(name: string, category: 'read' | 'bash' | 'ask', body: () => Promise<string>) {
  return { name, description: `test-only ${category} probe`, category, executor: async () => ({ exitCode: 0, stdout: await body(), stderr: '', timedOut: false }) };
}

test('P11 出生钉:同参超限批跳执行即零 call 帧(result 携载荷动词直落 failed)', async () => {
  let n = 0;
  const registry = new ToolRegistry();
  registry.register(probe('probe_dup', 'read', async () => `dup-${++n}`));
  const f = makeFixture(registry);
  const same = [call('probe_dup', {}), call('probe_dup', {})];
  await f.runner.runBatch({ calls: same, argsOf: parseArgs(same), step: 1, ledger: f.ledger });
  await f.runner.runBatch({ calls: same, argsOf: parseArgs(same), step: 2, ledger: f.ledger });
  f.events.length = 0; // 前两轮事件清空,只看超限轮
  await f.runner.runBatch({ calls: same, argsOf: parseArgs(same), step: 3, ledger: f.ledger });
  const statuses = f.events.map((e) => e.payload.status);
  assert.deepEqual(statuses, ['failed', 'failed'], '超限批:零 call 帧(无执行起点即无行出生),结果直落 failed');
  assert.deepEqual(f.events.filter((e) => e.type === 'tool-call').length, 0, '拒绝调用零 call 帧(批前预告退役;行名由 result 载荷 tool 承载)');
  assert.ok(f.events.every((e) => e.payload.tool === 'probe_dup'), 'result 载荷随 tool 名(内核 result 先行立行的动词源)');
});

test('签名去重命中：集合口径签名（与出牌顺序无关）第 3 次整批拒绝且跳过执行，换参即新签名照常执行', async () => {
  let execA = 0;
  let execB = 0;
  const registry = new ToolRegistry();
  registry.register(probe('probe_a', 'read', async () => `a-${++execA}`));
  registry.register(probe('probe_b', 'read', async () => `b-${++execB}`));
  const f = makeFixture(registry);
  const ab = [call('probe_a', { x: 1 }), call('probe_b', { y: 2 })];
  const ba = [ab[1], ab[0]]; // 同集合、出牌顺序翻转 → 集合口径下同签名
  await f.runner.runBatch({ calls: ab, argsOf: parseArgs(ab), step: 1, ledger: f.ledger });
  await f.runner.runBatch({ calls: ba, argsOf: parseArgs(ba), step: 2, ledger: f.ledger });
  await f.runner.runBatch({ calls: ab, argsOf: parseArgs(ab), step: 3, ledger: f.ledger });
  assert.equal(execA, 2, '首次 + 原样重试一次真实执行');
  assert.equal(execB, 2);
  assert.ok(
    f.rows.slice(4).every((o) => /Repeated identical batch rejected: this exact set of calls already ran 2 times and was skipped this round \(not executed\)/.test(o)),
    '第 3 次整批拒绝：现象观察行逐字节契约',
  );
  // 换参 = 集合不同 = 新签名：计数独立、照常执行（参数性复用不受牵连）
  const other = [call('probe_a', { x: 999 })];
  await f.runner.runBatch({ calls: other, argsOf: parseArgs(other), step: 4, ledger: f.ledger });
  assert.equal(execA, 3, '换参调用不受旧签名计数牵连');
  assert.equal(f.rows[6], 'a-3');
});

test('串行条件：批内含独占类（bash）即整批按出牌顺序串行；纯并行批（全 read 类）执行期重叠', async () => {
  // 场景一：bash 独占类混批 → 严格串行（前者完成后后者才开跑）
  const log1: string[] = [];
  const r1 = new ToolRegistry();
  r1.register(probe('state_tool', 'bash', async () => {
    log1.push('state:start');
    await sleep(40);
    log1.push('state:end');
    return 'state-ok';
  }));
  r1.register(probe('plain_tool', 'read', async () => {
    log1.push('plain:start');
    return 'plain-ok';
  }));
  const f1 = makeFixture(r1);
  const mixed = [call('state_tool', {}), call('plain_tool', {})];
  await f1.runner.runBatch({ calls: mixed, argsOf: parseArgs(mixed), step: 1, ledger: f1.ledger });
  assert.deepEqual(log1, ['state:start', 'state:end', 'plain:start'], '独占类在场：前者完成后后者才开跑（出牌顺序）');
  assert.deepEqual(f1.rows, ['state-ok', 'plain-ok'], '观察行按出牌顺序回发（role:tool 按位配对前提）');

  // 场景二：无独占类 → 整批并发（短调用在长调用执行期内开跑——误串行即本断言红）
  const log2: string[] = [];
  const r2 = new ToolRegistry();
  r2.register(probe('slow_p', 'read', async () => {
    log2.push('slow:start');
    await sleep(40);
    log2.push('slow:end');
    return 'slow-ok';
  }));
  r2.register(probe('fast_p', 'read', async () => {
    log2.push('fast:start');
    return 'fast-ok';
  }));
  const f2 = makeFixture(r2);
  const par = [call('slow_p', {}), call('fast_p', {})];
  await f2.runner.runBatch({ calls: par, argsOf: parseArgs(par), step: 1, ledger: f2.ledger });
  assert.ok(log2.indexOf('fast:start') < log2.indexOf('slow:end'), '纯并行批：fast 在 slow 执行期内开跑（整批并发）');

  // 场景三（2026-11-28 十二轮）：ask 类不再独占——同批两题并发挂起,都开跑后才收口
  //  （此前 ask 在独占集=第一题挂起后第二题不执行,daemon 挂起表恒 1 行,前端恒单卡无 1/2）
  const log3: string[] = [];
  const r3 = new ToolRegistry();
  r3.register(probe('ask_one', 'ask', async () => {
    log3.push('ask1:start');
    await sleep(30);
    log3.push('ask1:end');
    return 'ask1-ok';
  }));
  r3.register(probe('ask_two', 'ask', async () => {
    log3.push('ask2:start');
    return 'ask2-ok';
  }));
  const f3 = makeFixture(r3);
  const asks = [call('ask_one', {}), call('ask_two', {})];
  await f3.runner.runBatch({ calls: asks, argsOf: parseArgs(asks), step: 1, ledger: f3.ledger });
  assert.ok(log3.indexOf('ask2:start') < log3.indexOf('ask1:end'), 'ask 类并发：第二题在第一题挂起期内开跑（同批双题同集合）');
});

test('并发上限：批规模超 PARALLEL_TOOLS_LIMIT(16) 整批拒绝零执行，边界 16 照常放行', async () => {
  let exec = 0;
  const registry = new ToolRegistry();
  registry.register(probe('cap_probe', 'read', async () => `cap-${++exec}`));
  const f = makeFixture(registry);
  const over = Array.from({ length: 17 }, (_, i) => call('cap_probe', { i }));
  await f.runner.runBatch({ calls: over, argsOf: parseArgs(over), step: 1, ledger: f.ledger });
  assert.equal(exec, 0, '超上限整批跳过实际执行');
  assert.equal(f.rows.length, 17, '逐调用回写拒绝观察行');
  assert.ok(
    f.rows.every((o) => o.includes('Parallel batch rejected: exceeds the limit of 16 tools; use fewer calls per round')),
    '拒绝行逐字节契约（上限常量同源拼装）',
  );
  assert.equal(f.events.filter((e) => e.type === 'tool-call').length, 0, '拒绝路径零 call 帧（行出生=执行起点，拒绝调用无执行起点；行名由 result 载荷承载）');
  assert.equal(f.events.filter((e) => e.type === 'tool-result').length, 17, '逐调用回发 failed 结果');

  const boundary = Array.from({ length: 16 }, (_, i) => call('cap_probe', { i }));
  await f.runner.runBatch({ calls: boundary, argsOf: parseArgs(boundary), step: 2, ledger: f.ledger });
  assert.equal(exec, 16, '边界规模（=上限）照常执行');
});

test('观察行预算对齐出口预算：阈值内整读、超阈值截断；fullObservation 免截（判别力：旧 2000 硬帽必红）', async () => {
  const within = 'C'.repeat(6000);
  const over = 'E'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT + 500);
  const r = new ToolRegistry();
  r.register({ ...probe('report_full', 'read', async () => over), fullObservation: true });
  r.register(probe('plain_within', 'read', async () => within));
  r.register(probe('plain_over', 'read', async () => over));
  const f = makeFixture(r);
  const calls = [call('report_full', {}), call('plain_within', {}), call('plain_over', {})];
  await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: f.ledger });
  assert.equal(f.rows[0], over, '声明工具：超阈值仍整读（skill/子智能体结论语义面）');
  assert.equal(f.rows[1], within, '未声明工具：阈值内原样进链（2000-30000 不再静默截断）');
  assert.equal(f.rows[2], 'E'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT) + '\n...(truncated)', '未声明工具：超阈值截断并标明');
});

test('观察行预算随 toolOutputLimit 配置生效（settings env 作用域）', async () => {
  const row = await runWithSettingsEnv(
    { ...process.env, SUNSHINEX_TOOL_OUTPUT_LIMIT: '500', SUNSHINEX_TOOL_OUTPUT_PREVIEW: '100' },
    async () => {
      const r = new ToolRegistry();
      r.register(probe('configured', 'read', async () => 'X'.repeat(2500)));
      const f = makeFixture(r);
      const calls = [call('configured', {})];
      await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: f.ledger });
      return f.rows[0];
    },
  );
  assert.equal(row, 'X'.repeat(500) + '\n...(truncated)');
});

test('P11 出生事件序:串行批每调用 running→result 两帧;行出生=执行起点(前一个完成后后一个才出生)', async () => {
  const r = new ToolRegistry();
  r.register(probe('probe_a', 'bash', async () => { await sleep(10); return 'a-ok'; }));
  r.register(probe('probe_b', 'read', async () => 'b-ok'));
  const f = makeFixture(r);
  const mixed = [call('probe_a', {}), call('probe_b', {})];
  await f.runner.runBatch({ calls: mixed, argsOf: parseArgs(mixed), step: 1, ledger: f.ledger });
  const statuses = f.events.map((e) => e.payload.status);
  // 行出生=执行起点(批前 pending 预告退役):串行批内排队中的调用不上屏,前一个完成的瞬间后一个 running 帧出生
  assert.deepEqual(statuses, ['running', 'completed', 'running', 'completed'], '串行批两调用各两帧(出生=执行起点;排队中零帧)');
});

test('归档恢复指针随身携带：超预算且尾带 [truncated · full output] 时截断不丢指针（旧实现切指针必红）', async () => {
  const out = 'D'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT + 600) + '\n[truncated · full output: C:/tmp/tool-outputs/1-read-abc.txt]';
  const r = new ToolRegistry();
  r.register(probe('arch_out', 'read', async () => out));
  const f = makeFixture(r);
  const calls = [call('arch_out', {})];
  await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: f.ledger });
  const row = f.rows[0];
  assert.ok(row.startsWith('D'.repeat(TOOL_OUTPUT_LIMIT_DEFAULT)), '正文截到阈值上限');
  assert.match(row, /\[truncated · full output: C:\/tmp\/tool-outputs\/1-read-abc\.txt\]$/, '恢复指针在行尾幸存——模型据此 read 回全文');
  assert.ok(!row.includes('...(truncated)'), '有归档指针时不再叠加裸截断标记');
});

// ── 同文件写串行锁（2026-10-29）：纯并行批内 write 类调用按归一目标路径链队 ──
// 断言标记用 content 字段（锁键取入参原文 path 归一，但 executor 收到的是链 realpath 后的 safePath——
// win32 下盘符大小写/8.3 短名不可预知，path 字面量不可作日志匹配锚点）

test('同文件写串行锁：并行批内同路径 write 按出牌顺序链队（前者完成后者才开跑），异路径照常并发', async () => {
  const log: string[] = [];
  const r = new ToolRegistry();
  r.register({
    name: 'wp',
    description: 'test-only write probe',
    category: 'write',
    executor: async (input: { content?: unknown }) => {
      const m = String(input.content);
      log.push(`w${m}:start`);
      await sleep(30);
      log.push(`w${m}:end`);
      return { exitCode: 0, stdout: 'ok', stderr: '', timedOut: false };
    },
  });
  const f = makeFixture(r);
  // 出牌顺序：w1 → w2（同路径 a，须链队）→ w3（异路径 b，照常并发）
  const calls = [
    call('wp', { path: 'src/slow.ts', content: '1' }),
    call('wp', { path: 'src/slow.ts', content: '2' }),
    call('wp', { path: 'src/other.ts', content: '3' }),
  ];
  await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: f.ledger });
  const idx = (s: string, n = 1) => idxOf(log, s, n);
  assert.ok(idx('w1:start') < idx('w1:end') && idx('w1:end') < idx('w2:start'), '同路径第二写在前一写完成后才开跑（链队）');
  assert.ok(idx('w3:start') < idx('w1:end'), '异路径写不被同路径锁牵连（并发语义保留）');
});

test('同文件写锁键归一：相对/绝对路径与 win32 大小写差收敛同一键（漏判即并发竞态复现）', async () => {
  const log: string[] = [];
  const r = new ToolRegistry();
  r.register({
    name: 'wp_norm',
    description: 'test-only write probe',
    category: 'write',
    executor: async (input: { content?: unknown }) => {
      const m = String(input.content);
      log.push(`w${m}:start`);
      await sleep(20);
      log.push(`w${m}:end`);
      return { exitCode: 0, stdout: 'ok', stderr: '', timedOut: false };
    },
  });
  const f = makeFixture(r);
  // 相对 vs 绝对（fixture root 为 tmp 目录）+ win32 大小写差：三形态指向同一文件
  const root = (f.runner as unknown as { deps: { safety: { rootReal: string } } }).deps.safety.rootReal;
  const calls = [
    call('wp_norm', { path: 'SRC/one.ts', content: '1' }),
    call('wp_norm', { path: `${root}/src/one.ts`, content: '2' }),
    call('wp_norm', { path: 'src/one.ts', content: '3' }),
  ];
  await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: f.ledger });
  assert.equal(log.filter((l) => l.endsWith(':end')).length, 3, '三写全部执行');
  assert.ok(idxOf(log, 'w1:start') < idxOf(log, 'w2:start') && idxOf(log, 'w2:start') < idxOf(log, 'w3:start'), '三形态按出牌顺序链队（归一同键；win32 折叠生效，POSIX 下本就同键）');
});

/** indexOf 的第 n 次出现版本（同标记多轮 start/end 行的断言辅助） */
function idxOf(arr: string[], v: string, n = 1): number {
  let found = -1;
  for (let i = 0; i <= n - 1; i++) found = arr.indexOf(v, found + 1);
  return found;
}

// ── 图片通道二（2026-10-26）：结果随行 images 经 resultRow 第二参 + tool-result 事件 payload 回发 ──

/** 带图收集口：images 缺省不落键（与「仅非空携带」同口径的断言面）；复用 makeFixture 的 runner/事件收集，ledger 单点覆盖 */
function imageLedger(seen: Array<{ obs: string; images?: string[] }>): BatchLedger {
  return {
    resultRow: (obs, imgs) => seen.push({ obs, ...(imgs !== undefined ? { images: imgs } : {}) }),
    trackFile: () => {},
  };
}

test('工具结果带 ExecResult.images：resultRow 第二参与 tool-result payload.images 均携带', async () => {
  const IMG = 'data:image/png;base64,QQ==';
  const r = new ToolRegistry();
  r.register({ name: 'shot_probe', description: 'test-only shot probe', category: 'read', executor: async () => ({ exitCode: 0, stdout: 'shot', stderr: '', timedOut: false, images: [IMG] }) });
  const f = makeFixture(r);
  const seen: Array<{ obs: string; images?: string[] }> = [];
  const calls = [call('shot_probe', {})];
  await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: imageLedger(seen) });
  assert.deepEqual(seen[0]!.images, [IMG], '观察行回发第二参携带 images（reactor 观察行入链数据源）');
  assert.equal(seen[0]!.obs, 'shot');
  const tr = f.events.find((e) => e.type === 'tool-result')!;
  assert.deepEqual(tr.payload.images, [IMG], 'tool-result 事件 payload 随行 images（GUI 实时回显面）');
  assert.equal(tr.payload.status, 'completed', '成功语义不回退');
});

test('无图结果形态零变化：resultRow 第二参缺省且 tool-result payload 无 images 键（回归钉）', async () => {
  const registry = new ToolRegistry();
  registry.register(probe('plain_probe', 'read', async () => 'plain'));
  const f = makeFixture(registry);
  const seen: Array<{ obs: string; images?: string[] }> = [];
  const calls = [call('plain_probe', {})];
  await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: imageLedger(seen) });
  assert.equal(seen[0]!.obs, 'plain');
  assert.equal(seen[0]!.images, undefined, '无图：第二参缺省（undefined）');
  assert.ok(!('images' in seen[0]!), '无图：收集口不落 images 键');
  const tr = f.events.find((e) => e.type === 'tool-result')!;
  assert.ok(!('images' in tr.payload), '无图：事件 payload 无 images 键（避免空数组噪音）');
});

test('错误态 images 透传：executor 抛 CodedToolError 随图 → resultRow 第二参与事件 payload.images 均携带且 status=failed', async () => {
  const IMG = 'data:image/png;base64,QQ==';
  const r = new ToolRegistry();
  r.register({ name: 'boom_probe', description: 'test-only boom probe', category: 'read', executor: async () => { throw new CodedToolError('MCP_TOOL_ERROR', 'boom', [IMG]); } });
  const f = makeFixture(r);
  const seen: Array<{ obs: string; images?: string[] }> = [];
  const calls = [call('boom_probe', {})];
  await f.runner.runBatch({ calls, argsOf: parseArgs(calls), step: 1, ledger: imageLedger(seen) });
  assert.deepEqual(seen[0]!.images, [IMG], '失败态图片经 registry catch 透传到达 resultRow 第二参');
  const tr = f.events.find((e) => e.type === 'tool-result')!;
  assert.deepEqual(tr.payload.images, [IMG], '失败态图片同样随事件 payload（MCP isError 截屏回流）');
  assert.equal(tr.payload.status, 'failed', '失败语义不回退');
  assert.equal(tr.payload.ok, false);
});
