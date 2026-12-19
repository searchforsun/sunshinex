import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BENCH_TASKS, BENCH_CONSTANTS } from './tasks';
import { aggregate } from './report';
import { ScriptedAdapter } from '../model/adapter';
import { buildDeps } from '../runtime';
import { resolveTemplate } from '../cli/commands/run-loop';

/** O3 基准集门禁（零 token 确定性面）：①verify 双态对照×5——fixtures 生成后未做必红、黄金解做对必绿
 *  （换回「恒过」或「恒红」的判据实现即红,L 类判别力锚）；②ScriptedAdapter 驱动 T1 全链 wiring
 *  （goal 解析→引擎→write 落盘→脚本验盘）；③报告聚合钉。真实模型测量走 scripts/eval-run.mjs 手动门。 */

/** 黄金解（每任务最小正确落盘——双态对照的「做对」半边；内容与 fixtures 常量同源不重抄） */
const GOLDEN: Record<string, (dir: string) => void> = {
  'T1-create': (dir) => fs.writeFileSync(path.join(dir, 'greeting.txt'), 'Hello benchmark'),
  'T2-refactor': (dir) => {
    // 抽取 format.js + 三文件改 require（行为面与原三份逐字等价:同函数体同调用形态）
    fs.writeFileSync(path.join(dir, 'format.js'), `${BENCH_CONSTANTS.T2_FILES['prices.js']!.split('\n')[0]}\n\nmodule.exports = { formatPrice };\n`);
    for (const name of ['prices.js', 'invoice.js', 'receipt.js']) {
      const body = BENCH_CONSTANTS.T2_FILES[name]!.replace('function formatPrice(cents) { return "$" + (cents / 100).toFixed(2); }\n\n', '');
      fs.writeFileSync(path.join(dir, name), `const { formatPrice } = require('./format');\n\n${body}`);
    }
  },
  'T3-test-loop': (dir) => {
    fs.writeFileSync(
      path.join(dir, 'impl.js'),
      'function slugify(s) {\n  return s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/ /g, "-");\n}\nmodule.exports = { slugify };\n',
    );
  },
  'T4-aggregate': (dir) => fs.writeFileSync(path.join(dir, 'report.txt'), `${BENCH_CONSTANTS.T4_EXPECTED}\n`),
  'T5-edit-precision': (dir) => {
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) as Record<string, unknown>;
    cfg.timeout = 5000;
    cfg.retries = 5;
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
  },
  'T6-long-loop': (dir) => {
    fs.mkdirSync(path.join(dir, 'data'));
    for (let i = 1; i <= 12; i += 1) {
      const name = `f${String(i).padStart(2, '0')}`;
      fs.writeFileSync(path.join(dir, 'data', `${name}.txt`), name);
    }
    fs.writeFileSync(path.join(dir, 'manifest.txt'), `${Array.from({ length: 12 }, (_, i) => `f${String(i + 1).padStart(2, '0')}.txt`).join('\n')}\n`);
  },
};

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-bench-'));
}

test('O3 verify 双态对照×5：未做必红、黄金解必绿（判别力锚）', () => {
  for (const task of BENCH_TASKS) {
    const solve = GOLDEN[task.id];
    assert.ok(solve, `任务 ${task.id} 缺黄金解`);
    const untouched = tmp();
    task.fixtures(untouched);
    assert.ok(task.verify(untouched) !== null, `${task.id}: 未做时 verify 必红`);
    fs.rmSync(untouched, { recursive: true, force: true });
    const solved = tmp();
    task.fixtures(solved);
    solve(solved);
    assert.equal(task.verify(solved), null, `${task.id}: 黄金解后 verify 必绿`);
    fs.rmSync(solved, { recursive: true, force: true });
  }
});

test('O3 wiring：ScriptedAdapter 驱动 T1 全链（goal→引擎→write 落盘→验盘）', async () => {
  const task = BENCH_TASKS[0]!;
  const dir = tmp();
  // HOME/USERPROFILE 重定向空临时家目录（2026-10-28 spec §15 档位路由改造）：buildDeps 现经
  // listProviders(root) 读全局 settings 的 providers 列表装档位路由——开发机全局配置带 providers 时
  // deps.router 在场，reactor 主通道走 choices[0] 适配器而非本测后置替换的 deps.model（ScriptedAdapter），
  // 全链即出网。本测意图是 ScriptedAdapter 驱动的确定性 hermetic 面，钉空家目录 = 零 providers = router
  // undefined = deps.model 承载（与单模型装配现状同径）。
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-bench-home-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  try {
    const deps = buildDeps(dir, {});
    (deps as { model: unknown }).model = new ScriptedAdapter([
      `{"tool":"write","input":{"path":"greeting.txt","content":"Hello benchmark"},"done":false}`,
      '{"done":true,"reply":"greeting.txt 已创建"}',
    ]);
    const tpl = resolveTemplate(deps, 'test-loop', {
      ruleCheckers: { c1: async () => fs.readFileSync(path.join(dir, 'greeting.txt'), 'utf8') === 'Hello benchmark' },
    });
    const r = await tpl.engine.run(task.goal);
    assert.equal(r.status, 'done');
    assert.equal(task.verify(dir), null, '引擎链产出通过权威验盘');
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('O3/O6 报告聚合：完成率/干预合计/成本合计/工具分桶', () => {
  const r = aggregate([
    { id: 'a', pass: true, iterations: 2, tokensUsed: 100, durationMs: 10, approvals: 3, asks: 1, toolUsage: { calls: 4, byOutcome: { ok: 3, INVALID_ARG: 1 } } },
    { id: 'b', pass: false, problem: 'x', iterations: 5, tokensUsed: 50, durationMs: 30, approvals: 0, asks: 2, toolUsage: { calls: 2, byOutcome: { ok: 2 } } },
  ]);
  assert.deepEqual(
    { ...r, tasks: undefined },
    { total: 2, passed: 1, passRate: 0.5, tokensUsed: 150, approvals: 3, asks: 3, durationMs: 40, toolUsage: { calls: 6, byOutcome: { ok: 5, INVALID_ARG: 1 } }, tasks: undefined },
  );
});

test('eval-run wiring: --dry-run 打印臂×任务×replicate 矩阵且零 spawn（零 token）', () => {
  const script = path.join(__dirname, '..', '..', 'scripts', 'eval-run.mjs');
  const r = spawnSync(process.execPath, [script, '--dry-run', '--only', 'T1-create', '--replicate', '2'], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(r.status, 0);
  const out = `${r.stdout}${r.stderr}`;
  assert.match(out, /T1-create/);
  assert.match(out, /replicate=2/);
  assert.match(out, /真实模型调用.*2/); // 1 臂 × 1 任务 × 2 replicate
});

test('eval-run wiring: --replicate 非法/缺失值显式 exit 1（不静默归 1）', () => {
  const script = path.join(__dirname, '..', '..', 'scripts', 'eval-run.mjs');
  for (const bad of ['abc', '0', '-3']) {
    const r = spawnSync(process.execPath, [script, '--dry-run', '--replicate', bad], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 1, `--replicate ${bad} 应 exit 1`);
    assert.match(r.stderr, /--replicate 需正整数/);
  }
  const missing = spawnSync(process.execPath, [script, '--dry-run', '--replicate'], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(missing.status, 1, '尾随无值 --replicate 须 exit 1');
});

test('eval-run wiring: --variant 注入矩阵与标签显示', () => {
  const script = path.join(__dirname, '..', '..', 'scripts', 'eval-run.mjs');
  const vdir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-variant-'));
  fs.writeFileSync(path.join(vdir, 'AGENTS.md'), '# test variant\n');
  const r = spawnSync(process.execPath, [script, '--dry-run', '--only', 'T1-create', '--variant', `${vdir}:testv`], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /baseline/);
  assert.match(r.stdout, /testv/);
  // 计数公式 arms×tasks×n（n=replicate 缺省 1）:2 臂 × 1 任务 × 1 replicate = 2 次
  assert.match(r.stdout, /真实模型调用.*2/);
});

/** D140③ 多臂真执行路径（假 CLI 缝 SUNSHINEX_EVAL_CLI）：臂循环/copyDirInto 注入/parseResult/
 *  verify 判别/臂聚合与 arms 报告形态全链——此前仅 --dry-run（早退于臂循环前），删掉核心逻辑仍绿。
 *  判别锚：b 臂 FAIL ⇔ variant-b.txt 被 copyDirInto 落进任务目录（假 CLI 见标记写错值）——
 *  换回「不拷贝变体」/「臂循环缺行」/「聚合漏臂」任一旧实现即红。 */
test('eval-run 多臂真执行路径:copyDirInto 注入+臂聚合+arms 报告形态(假 CLI 零真金)', () => {
  const script = path.join(__dirname, '..', '..', 'scripts', 'eval-run.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-arms-'));
  try {
    // 假 CLI：任务目录经 spawn argv[3]（臂循环形态 `<cli> run <dir> --goal=…`）——含 variant-b
    // 标记即写错值(FAIL),否则写对值(PASS);结果块锚 `{\n  "status"` 经 join(fromCharCode(10)) 构造
    // （stub 源零反斜杠,免嵌套转义损失）
    const stubCli = path.join(tmp, 'stub-cli.mjs');
    fs.writeFileSync(stubCli, [
      'import * as fs from "node:fs";',
      'import * as path from "node:path";',
      'const dir = process.argv[3];',
      'const bad = fs.existsSync(path.join(dir, "variant-b.txt"));',
      'fs.writeFileSync(path.join(dir, "greeting.txt"), bad ? "WRONG" : "Hello benchmark");',
      'console.log(["{", "  \\"status\\": \\"done\\",", "  \\"iterations\\": 1,", "  \\"tokensUsed\\": 42,", "  \\"approvals\\": 1,", "  \\"asks\\": 0,", "  \\"toolUsage\\": { \\"calls\\": 3, \\"byOutcome\\": { \\"ok\\": 3 } }", "}"].join(String.fromCharCode(10)));',
    ].join('\n'));
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-var-a-'));
    fs.writeFileSync(path.join(dirA, 'a.txt'), 'harmless');
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-var-b-'));
    fs.writeFileSync(path.join(dirB, 'variant-b.txt'), 'break-verify');

    const r = spawnSync(
      process.execPath,
      [script, '--only', 'T1-create', '--variant', `${dirA}:a`, '--variant', `${dirB}:b`, '--replicate', '2', '--timeout', '10'],
      { encoding: 'utf8', timeout: 120_000, env: { ...process.env, SUNSHINEX_EVAL_CLI: stubCli } },
    );
    const out = `${r.stdout}${r.stderr}`;
    assert.match(out, /arm=a task=T1-create replicate=2/);
    assert.match(out, /arm=b task=T1-create replicate=2/);
    assert.equal((out.match(/PASS/g) ?? []).length, 4, 'baseline×2 + a×2 = 4 PASS');
    assert.equal((out.match(/FAIL/g) ?? []).length, 2, 'b×2 = 2 FAIL(variant-b 注入改变 verify 真值)');
    assert.match(out, /对照表/);
    assert.match(out, /a: 2\/2/);
    assert.match(out, /b: 0\/2/);
    assert.match(out, /全臂合计 完成率 4\/6/);
    const reportLine = /\[eval\] 报告落档 (\S+)/.exec(out);
    assert.ok(reportLine, '报告落档行在座');
    const reportPath = path.join(__dirname, '..', '..', reportLine[1]!.split('\\').join('/'));
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as { arms: Array<{ label: string; passed: number; total: number }>; passed: number; total: number };
    assert.equal(report.arms.length, 3);
    assert.deepEqual(report.arms.map((a) => a.label), ['baseline', 'a', 'b']);
    assert.equal(report.passed, 4);
    assert.equal(report.total, 6);
    fs.rmSync(reportPath, { force: true });
    assert.equal(r.status, 1, 'report.passed<total → exit 1(对照实验门)');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
