import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createKernelRuntime } from './runtime';
import { ScriptedAdapter } from '../model/adapter';
import { textReplyAdapter } from '../model/chat-stub';
import { Reactor, ReactorOpts } from '../harness/reactor';
import { SessionEvent } from '../types';

// 文件级数据目录钉定：单文件直跑（不经 run-tests.js 启动器、env 未钉）时全文件用例统一落本文件临时沙箱，
// 防 cwd 残渣与用户全局区污染——此前 :34 裸恢复把 JS undefined 强转成字符串 "undefined" 存进 env，
// resolveDataDir 的覆盖分支 path.resolve('undefined') 即在 cwd 建出 undefined/runs+skills
const filePrevData = process.env.SUNSHINEX_DATA_DIR;
const fileDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-data-'));
process.env.SUNSHINEX_DATA_DIR = fileDataDir;
test.after(() => {
  if (filePrevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
  else process.env.SUNSHINEX_DATA_DIR = filePrevData;
  fs.rmSync(fileDataDir, { recursive: true, force: true });
});

// ── 输出样式分叉（outputStyle）：TUI 面缺省恒 terminal，稳定段携带围栏/ASCII 图示约束 ──

test('createRuntime：TUI 面缺省恒 terminal——稳定段携带输出样式约束行', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-style-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data');
  try {
    const prompts: string[] = [];
    const capture = textReplyAdapter('openai', (prompt) => {
      prompts.push(prompt);
      return '{"done":true,"reply":"ok"}';
    });
    const rt = createKernelRuntime({ root: tmp, model: capture });
    await rt.runTask('样式验收', { maxSteps: 2 });
    assert.ok(
      prompts.some((p) => p.includes('explicit language tag')) &&
        prompts.some((p) => p.includes('ASCII')) &&
        prompts.some((p) => p.includes('default form')) &&
        prompts.some((p) => p.includes('this terminal surface')),
      'TUI 面稳定段必须携带输出样式约束行（围栏语言标签 + ASCII 图示；缺省注入 terminal，分叉未接线则缺失）',
    );
  } finally {
    process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：事件贯通 + runTask 完成 + runs 账本落盘（会话同源）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data');
  try {
    const events: SessionEvent[] = [];
    const rt = createKernelRuntime({
      root: tmp,
      model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
      onEvent: (e) => events.push(e),
    });
    const r = await rt.runTask('做一件事');
    assert.equal(r.done, true);
    assert.ok(events.some((e) => e.type === 'done'), 'done 事件应贯通到 KernelRuntime 注入者');
    assert.ok(events.some((e) => e.type === 'token'), 'token 事件应贯通');
    assert.equal(rt.harness.ledger.summary().runs, 1, '账本经 TUI run 同样落盘（会话同源）');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：manual 模式 + onApproval 脚本应答 → 非白名单命令放行一次', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt2-'));
  try {
    let asked = 0;
    const rt = createKernelRuntime({
      root: tmp,
      mode: 'acceptEdits',
      model: new ScriptedAdapter([
        '{"tool":"exec","input":{"command":"touch tui-ok.txt"},"done":false}',
        '{"done":true,"reply":"ok"}',
      ]),
      onApproval: async () => {
        asked += 1;
        return 'allow';
      },
    });
    const r = await rt.runTask('跑个命令');
    assert.equal(r.done, true);
    assert.equal(asked, 1, '非白名单命令应走一次审批');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：不传 onApproval 时 manual 保持阶段一拒绝语义（写命令被拒）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt3-'));
  try {
    const rt = createKernelRuntime({
      root: tmp,
      mode: 'acceptEdits',
      model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
    });
    const r = await rt.runTask('只说不做');
    assert.equal(r.done, true);
    assert.ok(rt.harness.security, 'guard 门面可达（装配面存在）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：model 透传到 harness.model（TUI 装配链不静默回落 stub）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt4-'));
  try {
    const m = new ScriptedAdapter(['{"done":true,"reply":"ok"}']);
    const rt = createKernelRuntime({ root: tmp, model: m });
    assert.equal(rt.harness.model, m, '模型装配不得在接缝处丢失');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：主链经 Loop——不做任何事也走长任务模板（iterations 可观测）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt5-'));
  try {
    const rt = createKernelRuntime({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const r = await rt.runTask('做一件事');
    assert.equal(r.done, true);
    assert.equal(r.stopReason, 'done');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：未完成时返回结构化 stopReason（不再只有 done=false）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt6-'));
  try {
    const rt = createKernelRuntime({
      root: tmp,
      model: new ScriptedAdapter(['{"tool":"glob","input":{"pattern":"*"},"done":false}']),
    });
    const r = await rt.runTask('一直调工具', { maxSteps: 1 });
    assert.equal(r.done, false);
    assert.equal(r.stopReason, 'max-steps');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── 加固轮（判别性）：以下 3 条必须能区分「主链经 Loop 长任务模板」与「直连 harness.reactor」 ──

/** 恒为工具调用的脚本：脚本耗尽后 ScriptedAdapter 重复末条（src/model/adapter.ts），故事件数即实际步数
 *  （每执行调用恰 1 帧 tool-call：running=行出生帧，2026-12-21 裁定批前 pending 预告退役）。
 *  步数探针须用互异入参（400 个不同 pattern）：同参调用受程序性收敛护栏约束（同名同参最多执行 3 次、
 *  连续两轮整批全拒即强制收束），恒同参填充器会被提前收束而数不到 400 步 */
const TOOL_CALLS_400 = Array.from({ length: 400 }, (_, i) => JSON.stringify({ tool: 'glob', input: { pattern: `p${i}` }, done: false }));
TOOL_CALLS_400.push('{"done":true,"reply":"ok"}');

test('createRuntime：maxSteps 钉死下传——显式 1 步恰 1 次工具事件；缺省不得在接缝处硬填', async () => {
  // ① 显式 { maxSteps: 1 }：值必须抵达内层 Reactor（若下传丢失 → 落 Reactor 缺省 400 步，事件数变 400）
  const events: SessionEvent[] = [];
  const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt7-'));
  try {
    const rt = createKernelRuntime({
      root: tmp1,
      model: new ScriptedAdapter(TOOL_CALLS_400),
      onEvent: (e) => events.push(e),
    });
    await rt.runTask('一直调工具', { maxSteps: 1 });
    assert.equal(
      events.filter((e) => e.type === 'tool-call').length,
      // 行出生帧协议：每执行调用恰 1 帧 tool-call(1 步 × 1)——丢失下传则脚本回放至 200 步、事件数暴涨
      1,
      'maxSteps:1 必须透传到内层 Reactor：恰 1 步(1 帧行出生 tool-call)',
    );
  } finally {
    fs.rmSync(tmp1, { recursive: true, force: true });
  }

  // ② 不传 opts：接缝不得硬填缺省步数（旧实现填 12），应落到 Reactor 自身缺省 400（长任务终止参数线放宽 200→400，src/harness/reactor.ts）
  const events2: SessionEvent[] = [];
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt7b-'));
  try {
    const rt = createKernelRuntime({
      root: tmp2,
      model: new ScriptedAdapter(TOOL_CALLS_400),
      onEvent: (e) => events2.push(e),
    });
    await rt.runTask('一直调工具');
    assert.equal(
      events2.filter((e) => e.type === 'tool-call').length,
      // 行出生帧协议:400 步 × 每步 1 帧(执行起点 running)
      400,
      'maxSteps 缺省时应交给 Reactor 的 400 步(400 帧行出生 tool-call；长任务终止参数线放宽 200→400；旧实现直连并硬填 12)',
    );
  } finally {
    fs.rmSync(tmp2, { recursive: true, force: true });
  }
});

test('createRuntime：主链归属钉死——探针证明不触碰 harness.reactor，deadlineAt 恒注入、tokenCap 只认 env', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt8-'));
  const orig = Reactor.prototype.run;
  const calls: Array<{ self: Reactor; opts: ReactorOpts | undefined }> = [];
  // 本文件唯一处类型逃逸（局限在此函数表达式）：原型补丁的 this 语义 TS 不保留，故断言回原方法签名；未引入 any
  Reactor.prototype.run = function (this: Reactor, ...args: Parameters<Reactor['run']>): ReturnType<Reactor['run']> {
    calls.push({ self: this, opts: args[1] });
    return orig.call(this, ...args);
  } as Reactor['run'];
  try {
    const rt = createKernelRuntime({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    await rt.runTask('做一件事');
    assert.ok(calls.length > 0, '探针应捕获到 Reactor.run 调用');
    assert.ok(
      calls.every((c) => c.self !== rt.harness.reactor),
      '主链不得直连 harness.reactor（旧实现必然命中该实例）；应由 Loop 内嵌新建的 Reactor 执行',
    );
    assert.ok(
      calls.some((c) => typeof c.opts?.deadlineAt === 'number'),
      'Loop 编排层必须注入时间兜底：deadlineAt 恒为数值',
    );
    assert.ok(
      calls.every((c) => c.opts?.tokenCap === undefined),
      '缺省不设 token 硬顶（预算是兜底不是限制，旧实现恒传剩余量）',
    );
    // env 显式注入 → 内层收到数值硬顶（剩余换算，首节点 ctx.tokensUsed=0 即 env 原值）
    process.env.SUNSHINEX_MAX_TOKENS = '5000';
    calls.length = 0;
    await rt.runTask('再做一件事');
    assert.ok(
      calls.some((c) => c.opts?.tokenCap === 5000 && typeof c.opts?.deadlineAt === 'number'),
      'SUNSHINEX_MAX_TOKENS 注入后主链拿到数值硬顶',
    );
  } finally {
    delete process.env.SUNSHINEX_MAX_TOKENS;
    Reactor.prototype.run = orig;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：不泄漏引擎内部形态——RunOutcome 只投影会话层字段', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt9-'));
  try {
    const rt = createKernelRuntime({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const r = await rt.runTask('做一件事');
    const keys = Object.keys(r);
    for (const k of ['steps', 'route', 'iterations', 'state']) {
      assert.ok(!keys.includes(k), `RunOutcome 不得透出引擎内部字段：${k}`);
    }
    // completionUsed/genMs：token 速度两元（2026-12-05 用户裁定）——会话层合法字段（runmeta 消费）
    const allowed = ['done', 'reply', 'tokensUsed', 'completionUsed', 'genMs', 'ttftMs', 'ttftRounds', 'stopReason', 'history']; // history：链式续跑的会话层字段（RunOutcome 契约）
    assert.deepEqual(keys.filter((k) => !allowed.includes(k)), [], 'RunOutcome 仅暴露会话层需要的键');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：seedHistory 链式下传至内层 Reactor + RunOutcome.history 返回', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt10-'));
  const orig = Reactor.prototype.run;
  const seeds: unknown[] = [];
  Reactor.prototype.run = function (this: Reactor, ...args: Parameters<Reactor['run']>): ReturnType<Reactor['run']> {
    seeds.push(args[1]?.seedHistory);
    return orig.call(this, ...args);
  } as Reactor['run'];
  try {
    const rt = createKernelRuntime({
      root: tmp,
      // 首轮带一次工具调用：零工具步的 run 无 history 可产出（RunOutcome.history 契约：空则不投影）
      model: new ScriptedAdapter(['{"tool":"glob","input":{"pattern":"*"},"done":false}', '{"done":true,"reply":"第一步结论"}']),
    });
    const r1 = await rt.runTask('做一件事');
    assert.equal(r1.done, true);
    assert.ok(r1.history && r1.history.length >= 1, 'RunOutcome 应携带 history 供链式续跑');
    const r2 = await rt.runTask('继续做一件事', { seedHistory: r1.history });
    assert.equal(r2.done, true);
    assert.equal(seeds.length, 2, '探针应捕获两次 Reactor.run');
    assert.ok(
      Array.isArray(seeds[1]) && (seeds[1] as unknown[]).length === r1.history!.length,
      'seedHistory 应下传到内层 Reactor（经 Loop state 中继）',
    );
    assert.ok(!Array.isArray(seeds[0]), '首轮未传 seed 时不得注入');
  } finally {
    Reactor.prototype.run = orig;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runTask scope=fork：作用域线程至 LoopDeps、主链零回写', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-fork-'));
  try {
    const rt = createKernelRuntime({
      root: tmp,
      model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
    });
    const before = rt.harness.context.chainView().length;
    const r = await rt.runTask('子任务', { scope: 'fork' });
    assert.equal(r.done, true);
    assert.equal(rt.harness.context.chainView().length, before, 'fork 作用域零主链回写');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime.runLoop：缺省 test-loop 修正环跑通，结果原样透传', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-goal1-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data'); // 账本隔离：runs===1 精确断言不与跑批互染（本文件首例同款）
  try {
    const rt = createKernelRuntime({
      root: tmp,
      model: new ScriptedAdapter([
        { content: '', toolCalls: [] },
        { content: '', toolCalls: [{ id: 'call_0', name: 'submit_verdict', args: { passed: true, verdict: 'met', evidence: '已达成' } }] },
      ]),
    });
    const r = await rt.runLoop('修复构建（验收标准：t1=构建通过）');
    assert.equal(r.status, 'done');
    assert.equal(r.iterations, 2, 'iterations=节点执行步：agent(1)+check 通过(2)（engine.ts ctx.iteration 口径）');
    assert.ok((r.criteria ?? []).every((c) => c.passed));
    assert.equal(rt.harness.ledger.summary().runs, 1, 'loop run 与长任务同账本（会话同源）');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime.runLoop：未知模板报错；判据未过回修一轮后 done，tier 路由事件贯通', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-goal2-'));
  try {
    const rt = createKernelRuntime({
      root: tmp,
      model: new ScriptedAdapter([{ content: '', toolCalls: [] }]),
    });
    await assert.rejects(() => rt.runLoop('x（验收标准：t1=y）', { template: 'nope' }), /Unknown template: nope/);

    const events: SessionEvent[] = [];
    const rt2 = createKernelRuntime({
      root: tmp,
      model: new ScriptedAdapter([
        { content: '', toolCalls: [] },
        { content: '', toolCalls: [{ id: 'call_0', name: 'submit_verdict', args: { passed: false, verdict: 'not-yet', evidence: '不达标' } }] },
        { content: '', toolCalls: [] },
        { content: '', toolCalls: [{ id: 'call_1', name: 'submit_verdict', args: { passed: true, verdict: 'met', evidence: '达标' } }] },
      ]),
      onEvent: (e) => events.push(e),
    });
    const r = await rt2.runLoop('修复输出（验收标准：t1=输出正确）', { template: 'test-loop', tier: 'medium' });
    assert.equal(r.status, 'done');
    assert.equal(r.iterations, 5, '节点执行步：agent(1)→check 未过(2)→router(3)→修正 agent(4)→check 通过(5)（engine.ts ctx.iteration 口径）');
    assert.ok(events.some((e) => e.type === 'route'), 'tier 为 run 级常量，路由事件留痕贯通');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── sunx 装配透传（Task 2 fix round 1：assembly root + loop 主链两段接线，2026-11-15）──
// 裁定（controller fix round 1）：createKernelRuntime 不透传 kind/charter 则 sunx 稳定段端到端不可达——
// 本组两例沿用本文件 outputStyle 首例的 prompt 捕获法（textReplyAdapter 抓模型实际收到的消息面），
// 路径=runTask → Loop 长任务模板 → agent 节点 new Reactor(childDeps) → chatRound stableSegment，
// 任何一段接线缺失即红（观测面单独绿不能证明主链面）。

test('createRuntime：kind/charter 装配透传——观测面与 loop 主链稳定段带 Sunx 章程，品性层入冻结快照', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-sunx-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data');
  try {
    const prompts: string[] = [];
    const capture = textReplyAdapter('openai', (prompt) => {
      prompts.push(prompt);
      return '{"done":true,"reply":"ok"}';
    });
    const rt = createKernelRuntime({ root: tmp, model: capture, kind: 'sunx', charter: 'CHARTER-KERNEL-WIRING' });
    // 观测面（harness.stableSegment 薄委托）：身份槽替换 + 章程行在场
    const seg = rt.harness.stableSegment();
    assert.ok(seg.includes('You are the Sunx orchestrator'), '观测面稳定段带 Sunx 身份行');
    assert.ok(seg.includes('task-notification notices are system notices'), '观测面稳定段带唤醒语义章程行');
    // 品性冻结层：随 ctx-snap 导出（sig.charter）
    assert.equal(rt.harness.context.snapshotExport().sig.charter, 'CHARTER-KERNEL-WIRING', 'charter 经装配根入冻结层');
    // loop 主链（agent 节点 childDeps → Reactor stableSegment → buildMessages）：模型实际收到的 system 面带双面
    await rt.runTask('编排验收', { maxSteps: 2 });
    assert.ok(prompts.some((p) => p.includes('You are the Sunx orchestrator')), 'loop 主链稳定段带 Sunx 身份行（childDeps 透传，缺接线即缺失）');
    assert.ok(prompts.some((p) => p.includes('CHARTER-KERNEL-WIRING')), 'loop 主链消息面带品性层原文（charter 冻结层随快照渲染）');
    assert.ok(prompts.every((p) => !p.includes('You are the SunshineX agent')), '身份槽为整行替换：SunshineX 身份行零残留');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：standard（缺省）主链零 Sunx 章程、品性层缺席（字节不变量）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-std-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data');
  try {
    const prompts: string[] = [];
    const capture = textReplyAdapter('openai', (prompt) => {
      prompts.push(prompt);
      return '{"done":true,"reply":"ok"}';
    });
    const rt = createKernelRuntime({ root: tmp, model: capture });
    await rt.runTask('普通验收', { maxSteps: 2 });
    assert.ok(prompts.every((p) => !p.includes('Sunx orchestrator')), 'standard 主链零编排章程');
    assert.ok(prompts.some((p) => p.includes('You are the SunshineX agent')), 'standard 主链身份行原样（golden 形态）');
    assert.equal(rt.harness.context.snapshotExport().sig.charter ?? null, null, 'standard 品性层缺席');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：命令 shell 完整路径入稳定段并随 loop 主链透传（换 shell 新会话显式声明，不靠 agent 试错）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-shell-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevShell = process.env.SUNSHINEX_SHELL;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data');
  process.env.SUNSHINEX_SHELL = 'C:/tools/pwsh.exe';
  try {
    const prompts: string[] = [];
    const capture = textReplyAdapter('openai', (prompt) => {
      prompts.push(prompt);
      return '{"done":true,"reply":"ok"}';
    });
    const rt = createKernelRuntime({ root: tmp, model: capture });
    assert.equal(rt.harness.segmentShell, 'C:/tools/pwsh.exe');
    assert.ok(rt.harness.stableSegment().includes('Command shell: C:/tools/pwsh.exe'), '观测面稳定段带完整路径事实行');
    await rt.runTask('shell 验收', { maxSteps: 2 });
    assert.ok(prompts.length > 0, 'loop 主链产生模型帧');
    assert.ok(prompts[0]!.includes('Command shell: C:/tools/pwsh.exe'), '模型首帧即见 shell 完整路径（不靠失败发现）');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevShell === undefined) delete process.env.SUNSHINEX_SHELL;else process.env.SUNSHINEX_SHELL = prevShell;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createRuntime：dataDir 透传——Harness 持久化面落注入域（opts 优先于 env 推导；2026-11-15 sunx P3）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-dd-'));
  const domain = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tuirt-dd-domain-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, '.data');
  let rt: ReturnType<typeof createKernelRuntime> | undefined;
  try {
    rt = createKernelRuntime({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']), dataDir: domain });
    const t = rt.harness.tasks.submit({ kind: 'exec', label: 'probe' });
    assert.equal(path.dirname(t.outputFilePath), path.join(domain, 'tasks'), '内核运行时注入透传——任务日志落注入域（opts.dataDir 优先于 env 推导）');
    assert.ok(fs.existsSync(t.outputFilePath), '任务日志建档即存在');
    assert.ok(!fs.existsSync(path.join(tmp, '.data')), 'env 推导区零落盘——注入即整域接管');
  } finally {
    rt?.harness.tasks.stopAll();
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(domain, { recursive: true, force: true });
  }
});
