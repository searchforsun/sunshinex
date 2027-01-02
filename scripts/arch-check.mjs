#!/usr/bin/env node
/**
 * arch-check：AGENTS.md 机械纪律门禁（R1–R7 静态扫描；锚点表=docs/agents/RULE-ANCHORS.md）
 * 零依赖 node 内置。用法：node scripts/arch-check.mjs [--root <dir>]（缺省仓库根）
 * 退出码 0=全部通过，1=存在违规。
 * 例外标注：违规行或其前 2 行内含 `arch-check-allow(<规则id>): <非空理由>` 即豁免该行；
 * 有标注无理由本身判违规（无豁免纪律）。测试文件 *.test.ts/*.test.tsx 全跳过。
 * 判别力锚：src/arch-check.test.ts（每规则一个「旧写法即红」夹具）。
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const rootIdx = argv.indexOf('--root');
const ROOT = rootIdx >= 0 ? path.resolve(argv[rootIdx + 1]) : path.resolve(import.meta.dirname, '..');

/** @type {string[]} */
const violations = [];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const isTestFile = (p) => /\.test\.tsx?$/.test(p);
/** 代码行判定：剔除纯注释行（本仓注释风格为 // 与块注释 * 前缀行）——R4 注释内提及 shell:true 不误报 */
const isCodeLine = (line) => {
  const t = line.trim();
  return t.length > 0 && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
};

/** 例外豁免判定：该行或前 2 行含 `arch-check-allow(<rule>): <非空理由>` */
function allowed(lines, idx, rule) {
  for (const k of [idx, idx - 1, idx - 2]) {
    if (k < 0 || k >= lines.length) continue;
    if (new RegExp(`arch-check-allow\\(${rule}\\)\\s*:\\s*\\S`).test(lines[k])) return true;
  }
  return false;
}

const UPSTREAM = /^src\/(serve|harness|session|loop|graph|model|taskboard|delegation|storage|config|catalog|eval)\//;

function srcFiles() {
  const base = path.join(ROOT, 'src');
  return fs.existsSync(base) ? walk(base).filter((f) => /\.(ts|tsx)$/.test(f) && !isTestFile(f)) : [];
}
function guiFiles() {
  const base = path.join(ROOT, 'gui', 'src');
  return fs.existsSync(base) ? walk(base).filter((f) => /\.(ts|tsx)$/.test(f) && !isTestFile(f)) : [];
}

// —— R1 分层反向边（TECH-DEBT Q 类机械化；共享中性叶 entry-shared.ts 不在禁向内）——
// 静态 from/require 与动态 import('…') 两形态同捕（B5：动态 import 同样构成层间值边）
const IMPORT_RE = /(?:from\s+|require\(\s*|\bimport\(\s*)['"](\.\.?\/[^'"]+)['"]/g;
for (const file of srcFiles()) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const from = rel(file);
  lines.forEach((line, i) => {
    if (!isCodeLine(line)) return;
    for (const m of line.matchAll(IMPORT_RE)) {
      const target = rel(path.resolve(path.dirname(file), m[1]));
      const report = () => {
        if (!allowed(lines, i, 'R1')) violations.push(`${from}:${i + 1}  [R1] 分层反向边 ${from} → ${target}（AGENTS.md §4：graph→loop→harness→model/storage；呈现/入口面只被消费）`);
      };
      if (UPSTREAM.test(from) && target.startsWith('src/tui/')) report();
      if (from.startsWith('src/tui/') && target.startsWith('src/cli/')) report();
      if (from.startsWith('src/cli/') && target.startsWith('src/tui/')) report();
    }
  });
}

// —— R7 目录级互引值边（TECH-DEBT 账本二 Q 行 pairwise 机械化）——
// 判据域=src 顶层目录；src 根级共享中性叶/装配根（types/result/ids/paths/runtime 等）不参与互引；
// 只计值边——type-only import（import type / export type 起，至 from '…' 行止，多行形态同判）不计，
// 其清偿随所属域迁移（Q 行处置语义）；测试文件 *.test.ts 已全跳过。单向依赖边属合法分层，仅互引对上报。
const dirOf = (p) => {
  const m = /^src\/([^/]+)\//.exec(p);
  return m ? m[1] : null;
};
const r7Edges = [];
for (const file of srcFiles()) {
  const fromDir = dirOf(rel(file));
  if (!fromDir) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const typeOnly = new Set();
  let inType = false;
  lines.forEach((line, i) => {
    const t = line.trim();
    if (/^(import|export)\s+type\b/.test(t)) inType = true;
    if (inType) {
      typeOnly.add(i);
      if (/from\s+['"]/.test(t)) inType = false;
    }
  });
  lines.forEach((line, i) => {
    if (!isCodeLine(line) || typeOnly.has(i)) return;
    for (const m of line.matchAll(IMPORT_RE)) {
      const target = rel(path.resolve(path.dirname(file), m[1]));
      const toDir = dirOf(target);
      if (!toDir || toDir === fromDir) continue;
      r7Edges.push({ fromDir, toDir, file, i, lines });
    }
  });
}
{
  const directed = new Set(r7Edges.map((e) => `${e.fromDir}>${e.toDir}`));
  for (const e of r7Edges) {
    if (!directed.has(`${e.toDir}>${e.fromDir}`)) continue;
    if (allowed(e.lines, e.i, 'R7')) continue;
    violations.push(`${rel(e.file)}:${e.i + 1}  [R7] 目录级互引值边 src/${e.fromDir} ↔ src/${e.toDir}——两域单向分层依赖被反向值边击穿（AGENTS.md §4 / TECH-DEBT.md 账本二 Q 行 pairwise）`);
  }
}

// —— R2 ID 方言（§4：一切 id 走 src/ids.ts newId(prefix)；ids.ts 本体豁免）——
const R2_PATTERNS = [/Math\.random\(\)\.toString\(/, /Date\.now\(\)\.toString\(/];
for (const file of [...srcFiles(), ...guiFiles()]) {
  if (rel(file) === 'src/ids.ts') continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!isCodeLine(line)) return;
    if (R2_PATTERNS.some((re) => re.test(line)) && !allowed(lines, i, 'R2')) {
      violations.push(`${rel(file)}:${i + 1}  [R2] 散写随机 id 旧方言——一律走 src/ids.ts 的 newId(prefix)（前缀方言全表唯一登记见 src/ids.ts）`);
    }
  });
}

// —— R3 提示词面动态源（§10：前置段字节冻结，动态值由消费点调用时注入）——
const R3_PATTERNS = [/new Date\(/, /Date\.now\(/, /Math\.random\(/, /toISOString\(/];
for (const file of srcFiles()) {
    if (!rel(file).startsWith('src/harness/prompts/') && !rel(file).startsWith('src/harness/context/')) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!isCodeLine(line)) return;
    if (R3_PATTERNS.some((re) => re.test(line)) && !allowed(lines, i, 'R3')) {
      violations.push(`${rel(file)}:${i + 1}  [R3] 提示词模板面禁时变字段——动态值由消费点调用时注入（AGENTS.md §10 / docs/agents/PREFIX-CACHE.md）`);
    }
  });
}

// —— R4 spawn 平台约束（§13：子进程统一 spawn(ComSpec, ['/c', ...])；平台分支收敛 ProcessSandbox 单点）——
for (const file of [...srcFiles(), ...guiFiles()]) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const hasSpawn = lines.some((l) => isCodeLine(l) && /\bspawn(?:Sync)?\s*\(/.test(l));
  if (!hasSpawn) continue;
  lines.forEach((line, i) => {
    if (!isCodeLine(line) || !/shell:\s*true/.test(line)) return;
    if (!allowed(lines, i, 'R4')) {
      violations.push(`${rel(file)}:${i + 1}  [R4] spawn 禁 shell:true 与 args 并用（DEP0190；平台分支收敛 ProcessSandbox 单点，AGENTS.md §13）`);
    }
  });
}

// —— R5 GUI 静态铁律子集（铁律 2 禁原生 title 提示；铁律 9 禁自造色值；var() 回退精确豁免）——
for (const file of guiFiles()) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const text = lines.join('\n');
  lines.forEach((line, i) => {
    // 仅钉字面量原生 title（title="..."）：title={expr} 与组件自定义 prop 名同形，行级静态无法区分
    //（存量零命中口径 2026-12-16 调查；动态形态的 native title 留给评审面）
    if (isCodeLine(line) && /(^|[^\w-])title\s*=\s*"/.test(line) && !allowed(lines, i, 'R5')) {
      violations.push(`${rel(file)}:${i + 1}  [R5] 禁原生 title 提示（悬浮提示走 data-tip；无障碍名走 aria-label）——docs/agents/GUI-STYLE.md 铁律 2`);
    }
  });
  // R5b style 块整块内容级提取（style={{ }} 跨行同样可见）；hex 违规行号由文本偏移映射回行级，
  // allow 行窗与注释行剔除照旧按行生效。var() 豁免只认回退形状：hex 须紧跟 var(--token, 之后
  //（到 hex 之间不得出现闭括号）——var(--x) 之后的裸 hex 不豁免。
  for (const block of text.matchAll(/style=\{\{([\s\S]*?)\}\}/g)) {
    const seg = block[1];
    for (const hex of seg.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
      const abs = block.index + 8 + hex.index;
      const lineIdx = text.slice(0, abs).split('\n').length - 1;
      if (!isCodeLine(lines[lineIdx])) continue;
      if (/var\(\s*--[\w-]+\s*,\s*[^()]*$/.test(seg.slice(0, hex.index))) continue;
      if (!allowed(lines, lineIdx, 'R5')) {
        violations.push(`${rel(file)}:${lineIdx + 1}  [R5] 内联样式禁硬编码色值——走语义 CSS 变量（--err/--warn/--fg/--ok 等，docs/agents/GUI-STYLE.md 铁律 9）`);
        break;
      }
    }
  }
}

// —— R6 AGENTS.md 行数上限（≤150 行；细节外迁 docs/）——
const AGENTS_MAX_LINES = 150;
const agentsPath = path.join(ROOT, 'AGENTS.md');
if (fs.existsSync(agentsPath)) {
  const raw = fs.readFileSync(agentsPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length > AGENTS_MAX_LINES) {
    violations.push(`AGENTS.md  ${lines.length} 行  [R6] 超出 ${AGENTS_MAX_LINES} 行上限——细节外迁对应 docs/ 文档（锚点表 docs/agents/RULE-ANCHORS.md / 前缀缓存 docs/agents/PREFIX-CACHE.md）`);
  }
}

// —— 例外标注缺理由（无豁免纪律：标注必须带理由）——
for (const file of [...srcFiles(), ...guiFiles()]) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/arch-check-allow\(R\d\)\s*:\s*(\/\/\s*)?$/.test(line)) {
      violations.push(`${rel(file)}:${i + 1}  [例外] arch-check-allow 标注缺理由（标注后必须写豁免理由）`);
    }
  });
}

if (violations.length > 0) {
  console.error(`arch-check: ${violations.length} 处违规`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`arch-check: 0 违规（R1–R7 全过）`);
