#!/usr/bin/env node
/**
 * O3 长任务基准集 runner（手动门——花真金 token，不进 pnpm test 门禁；GOAL「双口径」的基准集侧）：
 *   node scripts/eval-run.mjs [--model <id>] [--timeout <秒,缺省600>] [--only <id>]
 *                             [--variant <目录>:<标签>]… [--replicate <n,缺省1>] [--dry-run]
 *
 * 逐任务：临时目录 → fixtures 生成 → spawn `run <dir> --goal=<goal>`（真实模型）→ 收结果 JSON
 * （status/iterations/tokensUsed/approvals/asks）→ **脚本侧权威验盘**（task.verify,不信任模型自报
 * criteria）→ 报告（stdout 人类可读 + eval-results/<时间戳>.json 落档,gitignore 不入库）。
 * 任务库与验盘逻辑单源 src/eval/tasks.ts（消费其编译产物 dist/eval/tasks.js,零复制）。
 * 干预计数口径（双计数）：approvals=guard ask 决策数（权限面）、asks=ask_question 调用数（问询面）
 * ——headless 恒 dontAsk、ask_question 非 TTY dismiss,计的是「干预需求」非真实打断。
 * 多臂消融（REVIEW-PROTOCOL 盲测协议）：臂 = baseline（恒在;无 --variant 时即唯一单臂）+ 每个
 * --variant（<目录>:<标签>,可重复,按出现序）；每臂×任务×replicate 独立临时目录,变体臂在 fixtures
 * 后把变体目录内容**递归拷入**（复制非引用,同名遮蔽 fixtures 产物）。--variant 在场报告转 arms
 * 形态（每臂 aggregate 附 label + passed/total 全臂合计）+ 对照汇总表；无 --variant 单臂保持既有
 * 单报告形态逐字节不变（零漂移锚）。--dry-run 只打印臂×任务×replicate 矩阵与预计真实模型调用
 * 次数后 exit 0,零 spawn 零 token（wiring 可测接缝）。
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 测试缝（D140③）：SUNSHINEX_EVAL_CLI 覆盖被 spawn 的 CLI——bench.test 用假 CLI 驱动臂循环
// 真执行路径（copyDirInto/rows/聚合/报告形态全链），零真金零模型调用；生产面不设即走 dist 入口
const CLI = process.env.SUNSHINEX_EVAL_CLI ?? path.join(ROOT, 'dist', 'cli', 'index.js');

function argOf(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
/** 可重复旗标的 collect 形态（按出现序） */
function argsOf(flag) {
  const out = [];
  for (let i = 0; i < process.argv.length; i += 1) {
    if (process.argv[i] === flag) out.push(process.argv[i + 1]);
  }
  return out;
}
const TIMEOUT_MS = Number(argOf('--timeout', '600')) * 1000;
const MODEL_FLAG = process.argv.includes('--model') ? [`--model=${argOf('--model')}`] : [];
const ONLY = argOf('--only');
const REPLICATE_ARG = argOf('--replicate');
const REPLICATES = (() => {
  if (!process.argv.includes('--replicate')) return 1;
  if (REPLICATE_ARG === undefined || !/^\d+$/.test(REPLICATE_ARG) || Number(REPLICATE_ARG) < 1) {
    console.error(`[eval] --replicate 需正整数: ${REPLICATE_ARG ?? '(缺失)'}`);
    process.exit(1);
  }
  return Number(REPLICATE_ARG);
})();
const DRY_RUN = process.argv.includes('--dry-run');
// <目录>:<标签> 按最后一个冒号切分——Windows 盘符路径自带冒号（C:\…）,标签为短名不含冒号
const VARIANTS = argsOf('--variant').map((spec) => {
  if (typeof spec !== 'string') {
    console.error('[eval] --variant 需 <目录>:<标签> 形态（冒号分隔,两侧均非空;旗标后须带值）');
    process.exit(1);
  }
  const c = spec.lastIndexOf(':');
  if (c <= 0 || c === spec.length - 1) {
    console.error(`[eval] --variant 需 <目录>:<标签> 形态（冒号分隔,两侧均非空）: ${spec}`);
    process.exit(1);
  }
  return { dir: spec.slice(0, c), label: spec.slice(c + 1) };
});
for (const v of VARIANTS) {
  if (!fs.statSync(v.dir, { throwIfNoEntry: false })?.isDirectory()) {
    console.error(`[eval] 变体目录不存在: ${v.dir}（--variant ${v.dir}:${v.label}）`);
    process.exit(1);
  }
}
// 臂序 = baseline 恒在（无 --variant 时即唯一单臂,走既有单报告形态）+ 每个 --variant 按出现序
const ARMS = [{ label: 'baseline', dir: null }, ...VARIANTS];
const MULTI_ARM = VARIANTS.length > 0;

const { BENCH_TASKS } = await import(pathToFileURL(path.join(ROOT, 'dist', 'eval', 'tasks.js')));
const { aggregate } = await import(pathToFileURL(path.join(ROOT, 'dist', 'eval', 'report.js')));

/** 从 stdout 尾部切出 run 命令的结果 JSON——锚定 `{\n  "status"`（run-loop 结果块首键;criteria 数组
 *  内层嵌套对象也产 `{\n` 片段,按最后一个 `{` 切会落进碎片） */
function parseResult(out) {
  let idx = out.lastIndexOf('{\n  "status"');
  if (idx < 0) idx = out.lastIndexOf('{\n');
  if (idx < 0) return null;
  try {
    return JSON.parse(out.slice(idx));
  } catch {
    return null;
  }
}

/** 变体注入=复制非引用：变体目录内容递归拷入任务临时目录（宿主零残留,目录用后即清） */
function copyDirInto(src, dest) {
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    if (fs.statSync(s).isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyDirInto(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

const tasks = ONLY ? BENCH_TASKS.filter((t) => t.id === ONLY) : BENCH_TASKS;

if (DRY_RUN) {
  for (const arm of ARMS) {
    for (const task of tasks) {
      for (let i = 1; i <= REPLICATES; i += 1) {
        console.log(`[eval] arm=${arm.label} task=${task.id} replicate=${i}`);
      }
    }
  }
  console.log(`[eval] 真实模型调用 ${ARMS.length * tasks.length * REPLICATES} 次（--dry-run 未执行）`);
  process.exit(0);
}

const armResults = [];
for (const arm of ARMS) {
  const rows = [];
  for (const task of tasks) {
    for (let i = 1; i <= REPLICATES; i += 1) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `eval-${task.id}-`));
      task.fixtures(dir);
      if (arm.dir) copyDirInto(arm.dir, dir);
      process.stdout.write(MULTI_ARM ? `[eval] arm=${arm.label} task=${task.id} replicate=${i} ${task.title} … ` : `[eval] ${task.id} ${task.title} … `);
      const started = Date.now();
      const r = spawnSync(process.execPath, [CLI, 'run', dir, `--goal=${task.goal}`, ...MODEL_FLAG], {
        cwd: ROOT,
        timeout: TIMEOUT_MS,
        encoding: 'utf8',
        windowsHide: true,
      });
      const durationMs = Date.now() - started;
      const result = parseResult((r.stdout ?? '') + (r.stderr ?? ''));
      const problem = task.verify(dir);
      const pass = r.status === 0 && result?.status === 'done' && problem === null;
      const row = {
        id: task.id,
        pass,
        problem: problem ?? undefined,
        status: result?.status ?? `spawn-exit=${r.status}${r.signal ? `(${r.signal})` : ''}`,
        iterations: result?.iterations,
        tokensUsed: result?.tokensUsed,
        durationMs,
        approvals: result?.approvals ?? 0,
        asks: result?.asks ?? 0,
        toolUsage: result?.toolUsage ?? { calls: 0, byOutcome: {} },
        ...(MULTI_ARM ? { replicate: i } : {}),
      };
      rows.push(row);
      const tu = row.toolUsage;
      const errBucket = Object.entries(tu.byOutcome).filter(([k]) => k !== 'ok').map(([k, v]) => `${k}=${v}`).join(',') || 'none';
      console.log(`${pass ? 'PASS' : 'FAIL'} (${(durationMs / 1000).toFixed(1)}s, ${row.tokensUsed ?? '?'} tokens, 干预 a=${row.approvals}/q=${row.asks}, 工具 ${tu.calls} 次[错: ${errBucket}])`);
      if (!pass) console.error(`  ↳ ${row.status}${row.problem ? ` | ${row.problem}` : ''}`);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  armResults.push({ label: arm.label, rows });
}

let report;
if (MULTI_ARM) {
  const armAggs = armResults.map(({ label, rows }) => ({ label, ...aggregate(rows) }));
  // 多臂报告形态：每臂 aggregate 附 label + passed/total 全臂合计（新形态自由面）
  const passed = armAggs.reduce((a, r) => a + r.passed, 0);
  const total = armAggs.reduce((a, r) => a + r.total, 0);
  console.log('\n[eval] 对照表 任务 × 臂 → 完成/replicate · tokens · 干预(a=approvals/q=asks)');
  for (const task of tasks) {
    const cells = armAggs.map(({ label, tasks: rows }) => {
      const agg = aggregate(rows.filter((r) => r.id === task.id));
      return `${label}: ${agg.passed}/${agg.total} · tokens ${agg.tokensUsed} · a=${agg.approvals}/q=${agg.asks}`;
    });
    console.log(`[eval] ${task.id}  ${cells.join(' | ')}`);
  }
  const tokens = armAggs.reduce((a, r) => a + r.tokensUsed, 0);
  const approvals = armAggs.reduce((a, r) => a + r.approvals, 0);
  const asks = armAggs.reduce((a, r) => a + r.asks, 0);
  const toolCalls = armAggs.reduce((a, r) => a + r.toolUsage.calls, 0);
  const durationMs = armAggs.reduce((a, r) => a + r.durationMs, 0);
  console.log(`[eval] 全臂合计 完成率 ${passed}/${total} (${Math.round((passed / total) * 100)}%) · tokens ${tokens} · 干预 approvals=${approvals} asks=${asks} · 工具 ${toolCalls} 次 · 总时长 ${(durationMs / 1000).toFixed(1)}s`);
  report = { arms: armAggs, passed, total };
} else {
  // 零漂移锚：无 --variant 单臂直出既有 aggregate 形态（不带 label 键,JSON schema 与打印逐字节不变）
  report = aggregate(armResults[0].rows);
  console.log(`\n[eval] 完成率 ${report.passed}/${report.total} (${Math.round(report.passRate * 100)}%) · tokens ${report.tokensUsed} · 干预 approvals=${report.approvals} asks=${report.asks} · 工具 ${report.toolUsage.calls} 次 · 总时长 ${(report.durationMs / 1000).toFixed(1)}s`);
}
const outDir = path.join(ROOT, 'eval-results');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outFile = path.join(outDir, `eval-${stamp}.json`);
fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
console.log(`[eval] 报告落档 ${path.relative(ROOT, outFile)}`);
if (report.passed < report.total) process.exit(1);
