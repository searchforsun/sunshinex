import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LoopDeps } from './engine';
import { codeRefactorTemplate, testLoopTemplate, codeReviewTemplate, resolveTemplate, TEMPLATE_NAMES, DEFAULT_GOAL_TEMPLATE } from './templates';
import { SafetyChain } from '../harness/security/chain';
import { SecurityGuard } from '../harness/security/guard';
import { PolicyEngine } from '../harness/security/policy';
import { ProcessSandbox } from '../harness/security/sandbox';
import { ToolRegistry } from '../harness/tools';
import { builtinTools } from '../harness/tools/builtin';
import { ContextManager } from '../harness/context';
import { FileStore } from '../storage/adapter';
import { ScriptedAdapter } from '../model/adapter';

/** 五件套装配：full-access 模式（E2E 需要写文件；deny 底线仍生效） */
function makeDeps(root: string, model: ScriptedAdapter): LoopDeps {
  const safety = new SafetyChain(
    new SecurityGuard(new PolicyEngine(), 'full-access'),
    new ProcessSandbox(),
    root,
  );
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, root)) registry.register(t);
  return { safety, registry, context: new ContextManager(root, new FileStore(root)), model };
}

test('T5-1 代码重构模板：agent 更新引用 → check 规则校验旧引用清零 → done', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-t5-refactor-'));
  fs.writeFileSync(path.join(root, 'a.ts'), `export const greet = () => 'hi';\n`);
  fs.writeFileSync(
    path.join(root, 'b.ts'),
    `import { greetOld } from './a';\nexport const use = () => greetOld();\n`,
  );
  const model = new ScriptedAdapter([
    `{"tool":"write","input":{"path":"b.ts","content":"import { greet } from './a';\\nexport const use = () => greet();\\n"},"done":false}`,
    `{"done":true,"reply":"引用已同步为 greet"}`,
  ]);
  const tpl = codeRefactorTemplate(makeDeps(root, model), {
    termination: { maxIterations: 8 },
    ruleCheckers: {
      c1: async () => !fs.readFileSync(path.join(root, 'b.ts'), 'utf8').includes('greetOld'),
    },
  });
  const r = await tpl.engine.run(
    '重构 b.ts：改用 a.ts 的 greet 导出（验收标准：c1=旧引用 greetOld 清零）',
  );
  assert.equal(r.status, 'done');
  assert.ok(Array.isArray(r.criteria) && r.criteria.every((c) => c.passed));
  assert.ok(!fs.readFileSync(path.join(root, 'b.ts'), 'utf8').includes('greetOld'));
});

test('T5-2 测试闭环模板：首版测试错误 → check 未过 → router 修正环 → 复检绿 → done', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-t5-testloop-'));
  fs.writeFileSync(path.join(root, 'math.js'), `function add(a, b) { return a + b; }\nmodule.exports = { add };\n`);
  const model = new ScriptedAdapter([
    // 提炼节点（distill 前插,2026-12-28 目标显示口径）：纯文本出牌=原文回退,不占工具轮
    `{"done":true,"reply":"distilled noop"}`,
    // 第一轮 agent：写入仍错误的测试（v1）
    `{"tool":"write","input":{"path":"math.test.js","content":"const assert = require('node:assert');\\nconst { add } = require('./math');\\nassert.equal(add(1, 2), 4);\\n"},"done":false}`,
    `{"done":true,"reply":"测试已生成"}`,
    // 第二轮 agent：修正断言（v2）
    `{"tool":"write","input":{"path":"math.test.js","content":"const assert = require('node:assert');\\nconst { add } = require('./math');\\nassert.equal(add(1, 2), 3);\\n"},"done":false}`,
    `{"done":true,"reply":"断言已修正为 3"}`,
  ]);
  const tpl = testLoopTemplate(makeDeps(root, model), {
    termination: { maxIterations: 10 },
    ruleCheckers: {
      c1: async () => {
        const s = fs.readFileSync(path.join(root, 'math.test.js'), 'utf8');
        return s.includes('assert.equal(add(1, 2), 3)') && !s.includes('4)');
      },
    },
  });
  const r = await tpl.engine.run(
    '为 math.js 的 add 生成测试（验收标准：c1=断言 add(1,2)===3 且无错误断言）',
  );
  assert.equal(r.status, 'done');
  const s = fs.readFileSync(path.join(root, 'math.test.js'), 'utf8');
  assert.ok(s.includes('assert.equal(add(1, 2), 3)'));
  assert.ok(!s.includes('4)'));
});

test('T5-3 代码审查模板：审查产出 → gate 结论断言 → fixer 修复 → check 复检清零 → done', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-t5-review-'));
  fs.writeFileSync(path.join(root, 'risky.js'), `eval('1 + 1');\nmodule.exports = 2;\n`);
  const model = new ScriptedAdapter([
    // 审查轮：读文件并产出结论
    `{"tool":"read","input":{"path":"risky.js"},"done":false}`,
    `{"done":true,"reply":"发现 1 处 eval 高危（risky.js:1）"}`,
    // 修复轮：移除 eval
    `{"tool":"write","input":{"path":"risky.js","content":"module.exports = 2;\\n"},"done":false}`,
    `{"done":true,"reply":"已修复：移除 eval 调用"}`,
  ]);
  const tpl = codeReviewTemplate(makeDeps(root, model), {
    termination: { maxIterations: 12 },
    ruleCheckers: {
      c1: async () => !fs.readFileSync(path.join(root, 'risky.js'), 'utf8').includes('eval'),
    },
  });
  const r = await tpl.engine.run(
    '审查 risky.js 并消除高危（验收标准：c1=文件中不再包含 eval 调用）',
  );
  assert.equal(r.status, 'done');
  assert.ok(!fs.readFileSync(path.join(root, 'risky.js'), 'utf8').includes('eval'));
});

test('T5-4 test-loop 模板：agent 结论落 ctx.state.agentReply（模型判据证据通道）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-t5-reply-'));
  const model = new ScriptedAdapter([
    `{"done":true,"reply":"结论：目标文件已按要求修改完成"}`,
  ]);
  let replySeen: string | undefined;
  const tpl = testLoopTemplate(makeDeps(root, model), {
    ruleCheckers: {
      c1: async ({ ctx }) => {
        replySeen = typeof ctx.state.agentReply === 'string' ? ctx.state.agentReply : undefined;
        return true;
      },
    },
  });
  const r = await tpl.engine.run('示例目标（验收标准：c1=实现符合要求）');
  assert.equal(r.status, 'done');
  assert.equal(typeof replySeen, 'string', 'check 执行时 agentReply 应已落 state');
  assert.ok(replySeen !== undefined && replySeen.length > 0, 'agentReply 应含 agent 结论供判据证据');
});

test('resolveTemplate：注册表三模板可实例化，未知名报错列出可选值，缺省模板锁定 test-loop', () => {
  const deps = {} as LoopDeps; // 工厂仅闭包捕获 deps，实例化期零调用
  for (const name of TEMPLATE_NAMES) {
    const tpl = resolveTemplate(deps, name);
    assert.equal(tpl.name, name);
    assert.ok(tpl.nodes.length > 0);
  }
  assert.throws(
    () => resolveTemplate(deps, 'no-such'),
    /Unknown template: no-such \(available: code-refactor\/test-loop\/code-review\)/,
  );
  assert.deepEqual(TEMPLATE_NAMES, ['code-refactor', 'test-loop', 'code-review']);
  assert.equal(DEFAULT_GOAL_TEMPLATE, 'test-loop');
});

test('缺省放宽与 env 注入：DEFAULT < env < opts.termination 合并序', () => {
  const deps = {} as LoopDeps; // 工厂仅闭包捕获 deps，实例化期零调用
  const t0 = resolveTemplate(deps, 'test-loop');
  assert.equal(t0.termination.maxIterations, 200);
  assert.equal(t0.termination.timeoutMs, 43_200_000);
  assert.equal(t0.termination.maxTokens, undefined, 'token 硬顶缺省不设（预算是兜底不是限制）');
  process.env.SUNSHINEX_MAX_LOOP_ITERATIONS = '50';
  process.env.SUNSHINEX_MAX_TOKENS = '2000000';
  try {
    const t1 = resolveTemplate(deps, 'test-loop');
    assert.equal(t1.termination.maxIterations, 50);
    assert.equal(t1.termination.timeoutMs, 43_200_000, 'env 只注轮数，墙钟仍为内置保底');
    assert.equal(t1.termination.maxTokens, 2_000_000, 'env 注入 token 硬顶');
  } finally {
    delete process.env.SUNSHINEX_MAX_LOOP_ITERATIONS;
    delete process.env.SUNSHINEX_MAX_TOKENS;
  }
  const t2 = resolveTemplate(deps, 'test-loop', { termination: { maxIterations: 7, maxTokens: 5 } });
  assert.equal(t2.termination.maxIterations, 7);
  assert.equal(t2.termination.maxTokens, 5, 'opts.termination 覆盖 env');
});
