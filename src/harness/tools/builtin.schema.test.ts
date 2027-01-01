import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { builtinTools } from './builtin';
import { makeSpawnTool, SubagentRunner, SPAWN_TOOL_NAME } from '../subagent';
import { TaskRegistry } from '../tasks';
import { makeTaskStopTool } from './task-stop';
import { makeTaskWaitTool } from './task-wait';
import { ToolRegistry } from '../tools';
import type { RegisteredTool } from '../tools';
import type { JsonSchema } from '../../types';
import { SafetyChain } from '../security/chain';
import { SecurityGuard } from '../security/guard';
import { PolicyEngine } from '../security/policy';
import { ProcessSandbox } from '../security/sandbox';

/**
 * T1（原生 function calling 迁移）工具参数声明化回归钉：
 * ①全注册形态下每个注册工具必须声明 parameters（type:'object' + additionalProperties 显式闭合）
 * ②逐工具 required/properties 与执行器真实入参一一对应（memory_write 不暴露 scope——scope 由执行期安全链注入）
 * ③strict 兼容不变量：所有声明字段 ∈ required（可选项以 null 联合表达）；唯一登记宽松点 skill.params（自由键值，additionalProperties:true 显式标记）
 * ④spawn 工厂同口径（prompt/agent_id/label/tools/background；「agent_id 与 prompt 至少其一」无法用 schema 表达，留执行面校验）
 */

function makeSafety(root: string): SafetyChain {
  return new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), root);
}

function tmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function withRegistries(fn: (ctx: { bare: ToolRegistry; full: ToolRegistry }) => void): void {
  const tmp = tmpDir('sunshinex-params-');
  try {
    const safety = makeSafety(tmp);
    const bare = new ToolRegistry();
    for (const t of builtinTools(safety, tmp)) bare.register(t);
    const full = new ToolRegistry();
    const stubMemoryWrite = () => ({ ok: true as const, value: { slug: 'stub-slug', existed: false, notice: null } });
    const stubAsk = async () => ({ type: 'dismissed' as const });
    for (const t of builtinTools(safety, tmp, { memoryWrite: stubMemoryWrite, ask: stubAsk })) full.register(t);
    full.register(makeSpawnTool({} as unknown as SubagentRunner));
    fn({ bare, full });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function paramsOf(tool: RegisteredTool): JsonSchema {
  const p = tool.parameters;
  assert.ok(p, `tool ${tool.name} must declare parameters`);
  assert.equal(p.type, 'object', `tool ${tool.name} parameters.type must be 'object'`);
  return p;
}

/** strict 兼容游走：所有对象节点显式闭合（additionalProperties 显式出现，false 之外只容登记宽松点）、
 * 声明字段全量进 required（可选项以 null 联合表达而非省略） */
function walkStrict(node: JsonSchema, pathKey: string, loose: ReadonlySet<string>, issues: string[]): void {
  if (node.properties !== undefined) {
    if (node.additionalProperties === undefined) issues.push(`${pathKey}: object node without explicit additionalProperties`);
    if (node.additionalProperties !== false && !loose.has(pathKey)) issues.push(`${pathKey}: non-closed object outside registered loose points`);
    const required = new Set(node.required ?? []);
    for (const [key, child] of Object.entries(node.properties)) {
      if (!required.has(key)) issues.push(`${pathKey}.${key}: declared but missing from required (optionals must be null-union)`);
      walkStrict(child as JsonSchema, `${pathKey}.${key}`, loose, issues);
    }
  }
  if (node.items !== undefined) walkStrict(node.items as JsonSchema, `${pathKey}[]`, loose, issues);
}

test('内建工具全量声明 parameters 且对象节点显式闭合（裸装配与全接缝装配两态一致）', () => {
  withRegistries(({ bare, full }) => {
    const bareNames = bare.list().map((t) => t.name).sort();
    assert.deepEqual(bareNames, ['edit', 'exec', 'glob', 'grep', 'kb_search', 'read', 'report_artifacts', 'skill', 'todo_write', 'webfetch', 'websearch', 'worktree', 'write']); // 尾追 report_artifacts(2026-11-14 kind 化)
    const fullNames = full.list().map((t) => t.name).sort();
    assert.deepEqual(fullNames, [...bareNames, 'ask_question', 'memory_write', SPAWN_TOOL_NAME].sort());
    for (const registry of [bare, full]) {
      for (const tool of registry.list()) paramsOf(tool);
    }
  });
});

test('逐工具 required/properties 与执行器真实入参一一对应', () => {
  withRegistries(({ full }) => {
    const expected: Record<string, string[]> = {
      exec: ['purpose', 'command', 'background', 'kind', 'host'], // host=显式宿主机路由（2026-12-09 远程会话本机访问,仅 ssh:// 会话分叉）
      read: ['path', 'range', 'host'],
      skill: ['id', 'params'],
      write: ['path', 'content', 'host'], // host=显式宿主机路由（2026-12-25 write/edit host:'local'）
      edit: ['path', 'oldString', 'newString', 'replaceAll', 'host'],
      grep: ['pattern', 'glob', 'path'],
      glob: ['pattern'],
      webfetch: ['url'],
      websearch: ['query', 'count'],
      report_artifacts: ['artifacts'], // 2026-11-14 kind 化:模型显式声明产物
      worktree: ['action', 'name'],
      kb_search: ['query', 'topK'],
      memory_write: ['action', 'slug', 'type', 'content', 'description'],
      ask_question: ['question', 'options', 'multiple', 'allowCustom'],
      [SPAWN_TOOL_NAME]: ['prompt', 'agent_id', 'label', 'tools', 'background', 'isolation', 'resume', 'external', 'timeoutMs', 'sessionOptions'],
    };
    for (const [name, keys] of Object.entries(expected)) {
      const tool = full.get(name);
      assert.ok(tool, `tool ${name} must be registered`);
      const p = paramsOf(tool);
      assert.deepEqual(
        Object.keys(p.properties ?? {}).sort(),
        [...keys].sort(),
        `tool ${name}: declared properties must match the executor's real inputs`,
      );
      assert.deepEqual((p.required ?? []).sort(), [...keys].sort(), `tool ${name}: required must cover all declared inputs`);
    }
  });
});

test('exec command 描述 shell 中立：不写死 POSIX sh，shell 方言由上下文 Command shell 行声明', () => {
  withRegistries(({ bare }) => {
    const cmd = (bare.get('exec')!.parameters!.properties!.command as JsonSchema).description ?? '';
    assert.ok(!cmd.includes('POSIX sh'), 'exec 参数描述不得写死 POSIX sh（与 Shell 设置冲突）');
    assert.ok(cmd.includes('follow the command shell declared in the context'), '指向上下文声明的命令 shell');
  });
});

test('memory_write 参数面：type 四值枚举、不暴露 scope（scope 由执行期安全链注入）', () => {
  withRegistries(({ full }) => {
    const p = paramsOf(full.get('memory_write')!);
    const type = p.properties?.type as JsonSchema;
    assert.deepEqual(type.enum, ['user', 'feedback', 'project', 'reference'], 'type enum must mirror MemoryType (memory/store.ts)');
    assert.ok(!('scope' in (p.properties ?? {})), 'scope must not be exposed to the model (execution-time injection via SafetyChain.memoryScope)');
  });
});

test('strict 兼容不变量：唯一宽松点 skill.params（自由键值 additionalProperties:true），其余全闭合', () => {
  withRegistries(({ full }) => {
    const loose = new Set(['skill.params']);
    const issues: string[] = [];
    for (const tool of full.list()) walkStrict(paramsOf(tool), tool.name, loose, issues);
    assert.deepEqual(issues, [], 'strict-compatibility violations found');
    // 宽松点显式登记的钉子：skill.params 必须 additionalProperties:true（不佯装严格、也不靠省略隐式宽松）
    const skillParams = full.get('skill')!.parameters!.properties!.params as JsonSchema;
    assert.equal(skillParams.additionalProperties, true, 'skill.params must explicitly register its loose point');
  });
});

test('抽查：read.range 走 null 联合可选项；ask_question.options 2–8 项且子项闭合', () => {
  withRegistries(({ full }) => {
    const read = paramsOf(full.get('read')!);
    assert.deepEqual((read.properties?.range as JsonSchema).type, ['string', 'null'], 'optionals must be expressed as null-union');
    const ask = paramsOf(full.get('ask_question')!);
    const options = ask.properties?.options as JsonSchema;
    assert.equal(options.minItems, 2);
    assert.equal(options.maxItems, 8);
    const item = options.items as JsonSchema;
    assert.deepEqual(Object.keys(item.properties ?? {}).sort(), ['description', 'label']);
    assert.deepEqual(item.required, ['label', 'description']);
  });
});

test('spawn 工厂声明 parameters（至少其一约束留执行面）', () => {
  const spawn = makeSpawnTool({} as unknown as SubagentRunner);
  assert.equal(spawn.name, SPAWN_TOOL_NAME);
  assert.equal(spawn.category, 'subagent');
  assert.equal(spawn.fullObservation, true, '结论整读特性（观察行免 2000 截断——子智能体结论即交付物）');
  const p = paramsOf(spawn);
  assert.deepEqual(
    Object.keys(p.properties ?? {}).sort(),
    ['agent_id', 'background', 'external', 'isolation', 'label', 'prompt', 'resume', 'sessionOptions', 'timeoutMs', 'tools'],
    'spawn parameters must mirror SubagentSpawnInput',
  );
  assert.deepEqual((p.properties?.tools as JsonSchema).items?.type, 'string');
  assert.equal((p.properties?.label as JsonSchema).type, 'string', 'label 必传非 null（无缺省回退）');
  assert.ok(p.required?.includes('label'), 'label 在 required 列表');
  assert.equal(p.required?.[p.required.length - 1], 'sessionOptions', 'sessionOptions 追加在 required 数组尾（strict 口径可选项 null 联合）');
});

test('整读特性登记：skill/spawn/task_wait 声明 fullObservation；输出型工具不挂（截断面语义不变）', () => {
  withRegistries(({ full }) => {
    assert.equal(full.get('skill')?.fullObservation, true, 'skill：策划正文按需装载即全读');
    assert.equal(full.get(SPAWN_TOOL_NAME)?.fullObservation, true, 'spawn：子智能体结论整读');
    assert.equal(makeTaskWaitTool(new TaskRegistry(tmpDir('sunshinex-tw-'))).fullObservation, true, 'task_wait：回执（含结论全文）整读');
    for (const name of ['exec', 'read', 'grep']) {
      assert.equal(full.get(name)?.fullObservation, undefined, `${name} 输出面维持预算截断语义`);
    }
  });
});

test('另册工厂 task_stop/task_wait 声明 parameters 且全闭合（strict 兼容同口径）', () => {
  const strict = new Set(['skill.params']);
  const issues: string[] = [];
  const tools = [makeTaskStopTool(new TaskRegistry(tmpDir('sunshinex-schema-'))), makeTaskWaitTool(new TaskRegistry(tmpDir('sunshinex-schema-')))];
  for (const tool of tools) {
    walkStrict(paramsOf(tool), tool.name, strict, issues);
    assert.equal(tool.category, 'task', `${tool.name} must stay in the task category`);
  }
  assert.deepEqual(issues, [], '另册任务工具 strict-compatibility violations found');
  const stop = tools[0];
  assert.deepEqual(Object.keys(stop.parameters!.properties ?? {}).sort(), ['taskId'], 'task_stop must declare only taskId');
  const wait = tools[1];
  assert.deepEqual(Object.keys(wait.parameters!.properties ?? {}).sort(), ['taskIds', 'timeoutSeconds'], 'task_wait must declare taskIds+timeoutSeconds');
  assert.deepEqual((wait.parameters!.properties!.taskIds as JsonSchema).items?.type, 'string', 'taskIds items must be strings');
});

test('todo_write 执行面：条数钳制 >50 拒绝、非法 status 拒绝、facade 未注入报 todo_not_configured', async () => {
  const tmp = tmpDir('sunshinex-todowrite-exec-');
  try {
    const safety = makeSafety(tmp);
    const reg = new ToolRegistry();
    // 不注入第 12 参：恒注册但未接线（bare 形态）
    for (const t of builtinTools(safety, tmp)) reg.register(t);
    const tool = reg.get('todo_write');
    assert.ok(tool, 'todo_write 恒注册（对标 skill 先例）');
    // 现场校正：CodedToolError 经 ToolRegistry.execute 转 Result 错误通道（skill_not_configured 同款先例），
    // 直调 executor 时 code 不在 message 内——断言走 registry 通道的 error.code
    const miss = await reg.execute('todo_write', { todos: [] }, safety);
    assert.equal(miss.ok, false);
    if (!miss.ok) assert.equal(miss.error.code, 'todo_not_configured');
    const wired: Array<{ text: string; status: string }> = [];
    const reg2 = new ToolRegistry();
    for (const t of builtinTools(safety, tmp, { todos: { set: (items) => wired.push(...items) } })) reg2.register(t);
    // 现场校正（同上）：INVALID_ARG 断言走 registry 错误通道
    const over = await reg2.execute('todo_write', { todos: Array.from({ length: 51 }, (_, i) => ({ text: `t${i}`, status: 'pending' })) }, safety);
    assert.equal(over.ok, false);
    if (!over.ok) assert.match(over.error.code, /INVALID_ARG/);
    if (!over.ok) assert.match(over.error.message, /50/);
    const bad = await reg2.execute('todo_write', { todos: [{ text: 'a', status: 'doing' }] }, safety);
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.equal(bad.error.code, 'INVALID_ARG');
      assert.match(bad.error.message, /status/);
    }
    const okRun = await reg2.execute('todo_write', { todos: [{ text: 'a', status: 'completed' }, { text: 'b', status: 'in_progress' }] }, safety);
    assert.equal(okRun.ok, true);
    assert.equal(wired.length, 2, 'facade 收到全量替换清单');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('displayMeta 特征化钉（D26/J1）：旧 VERBS/TARGET_FIELD 双表值逐项迁入注册表（防迁移丢值）', () => {
  const tmp = tmpDir('sunshinex-display-');
  try {
    const safety = makeSafety(tmp);
    const registry = new ToolRegistry();
    const stubMemoryWrite = () => ({ ok: true as const, value: { slug: 'stub-slug', existed: false, notice: null } });
    const stubAsk = async () => ({ type: 'dismissed' as const });
    for (const t of builtinTools(safety, tmp, { memoryWrite: stubMemoryWrite, ask: stubAsk })) registry.register(t);
    // 平台三工具产线同形注册点附加（harness/index.ts——工厂文件不在 J1 改动清单）
    registry.register({ ...makeSpawnTool({} as unknown as SubagentRunner), display: { verb: 'SPAWN' } });
    registry.register({ ...makeTaskStopTool({} as unknown as TaskRegistry), display: { verb: 'TASK_STOP' } });
    registry.register({ ...makeTaskWaitTool({} as unknown as TaskRegistry), display: { verb: 'TASK_WAIT' } });

    const meta = registry.displayMeta();
    assert.equal(Object.keys(meta).length, 18, '15 内置（含条件注册的 memory_write/ask_question,尾追 report_artifacts）+ spawn/task_stop/task_wait（2026-11-14 kind 化）');
    // 旧 VERBS 表（tui/tool-verbs.ts 迁移前）逐一对应；skill/memory_write 无旧表条目，走名大写派生
    //（= 迁移前 TUI fallback 呈现 SKILL/MEMORY_WRITE，行为零变化）
    const verbs = Object.fromEntries(Object.entries(meta).map(([name, m]) => [name, m.verb]));
    assert.deepEqual(verbs, {
      ask_question: 'ASK',
      exec: 'EXEC',
      read: 'READ',
      write: 'WRITE',
      edit: 'EDIT',
      grep: 'GREP',
      glob: 'GLOB',
      webfetch: 'FETCH',
      websearch: 'WEBSEARCH',
      kb_search: 'SEARCH',
      worktree: 'WORKTREE',
      todo_write: 'TODO',
      report_artifacts: 'ARTIFACT',
      spawn: 'SPAWN',
      task_stop: 'TASK_STOP',
      task_wait: 'TASK_WAIT',
      skill: 'SKILL',
      memory_write: 'MEMORY_WRITE',
    });
    // 旧 TARGET_FIELD 表逐一对应（无该表条目的工具不带 targetFields——target 走特殊分支或候选序）
    const fields = Object.fromEntries(
      Object.entries(meta)
        .filter(([, m]) => m.targetFields !== undefined)
        .map(([name, m]) => [name, [...(m.targetFields as readonly string[])]]),
    );
    assert.deepEqual(fields, {
      ask_question: ['question'],
      exec: ['command'],
      read: ['path'],
      write: ['path'],
      edit: ['path'],
      grep: ['pattern'],
      glob: ['pattern'],
      webfetch: ['url'],
      websearch: ['query'],
      kb_search: ['query'],
      report_artifacts: [], // 2026-11-14 kind 化:无 target 字段(声明面无路径出牌)
      worktree: ['name'],
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
