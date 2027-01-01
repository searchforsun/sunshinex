import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/**
 * 规则锚点豁免登记册防腐锚（终审建议 2 / backlog B4）：docs/agents/RULE-ANCHORS.md「现行豁免登记」行的文件清单
 * ↔ 全仓源码 `arch-check-allow(R<n>)` 标注一一对应——双向断言：标注无登记（未注册豁免）与
 * 登记无标注（幽灵登记）都红。登记册随收敛清退时本锚逼同步改 docs/agents/RULE-ANCHORS.md，防两处漂移。
 */
const ROOT = path.join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const rel = (p: string): string => path.relative(ROOT, p).split(path.sep).join('/');
const isTestFile = (p: string): boolean => /\.test\.tsx?$/.test(p);

/** 登记册行：docs/agents/RULE-ANCHORS.md 表内唯一含「现行豁免登记」的行（措辞单点，改动行即改此断言锚） */
const row = fs
  .readFileSync(path.join(ROOT, 'docs', 'agents', 'RULE-ANCHORS.md'), 'utf8')
  .split('\n')
  .find((l) => l.includes('现行豁免登记'));

test('docs/agents/RULE-ANCHORS.md 现行豁免登记行在场（登记册单点）', () => {
  assert.ok(row !== undefined, 'docs/agents/RULE-ANCHORS.md 现行豁免登记行缺失——豁免登记册被删？');
});

/** 行内反引号路径 → 仓内相对路径：无 src/ 前缀者补 src/（R1 条目写法），gui/ 前缀原样（R5 条目写法） */
function mentionedPaths(line: string): string[] {
  return [...line.matchAll(/`([^`]+\.(?:ts|tsx))`/g)]
    .map((m) => m[1])
    .map((p) => (p.startsWith('src/') || p.startsWith('gui/') ? p : `src/${p}`));
}

test('登记册 ↔ 源 arch-check-allow 标注一一对应（双向+规则数多重集，防腐锚）', () => {
  assert.ok(row !== undefined);
  const registered = mentionedPaths(row);
  // 行内计数（「N 处」）与清单同源——登记行改数目不改清单本身也红
  const countClaim = row.match(/(\d+)\s*处/);
  assert.ok(countClaim !== null, '登记行缺「N 处」计数');
  assert.equal(Number(countClaim[1]), registered.length, '登记行计数与文件清单数不一致');
  assert.ok(registered.length > 0, '登记册解析出零文件——解析锚失效（检查行内反引号路径写法）');

  // 全仓源标注：src/ + gui/src 非 test 文件（arch-check 同扫描域；test 文件不在豁免机制域内）
  const marked = walk(path.join(ROOT, 'src'))
    .concat(walk(path.join(ROOT, 'gui', 'src')))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !isTestFile(f))
    .filter((f) => /arch-check-allow\(R\d\)/.test(fs.readFileSync(f, 'utf8')))
    .map(rel)
    .sort();

  const unregistered = marked.filter((f) => !registered.includes(f));
  const phantom = registered.filter((f) => !marked.includes(f));
  assert.deepEqual(
    { unregistered, phantom },
    { unregistered: [], phantom: [] },
    `登记册与源标注漂移——标注无登记：${JSON.stringify(unregistered)}；登记无标注：${JSON.stringify(phantom)}`,
  );

  // 规则数多重集（文件集不变的重标如 R5→R1 不再静默绿）：行内 R<n>×m 声明 ↔ 标注规则号多重集
  const claimedRules = [...row.matchAll(/R(\d+)×(\d+)/g)]
    .flatMap((m) => Array<number>(Number(m[2])).fill(Number(m[1])))
    .sort((a, b) => a - b);
  const markedRules = marked
    .flatMap((f) => [...fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/arch-check-allow\(R(\d+)\)/g)].map((m) => Number(m[1])))
    .sort((a, b) => a - b);
  assert.deepEqual(markedRules, claimedRules, `规则数漂移——标注多重集 ${markedRules} ≠ 登记声明 ${claimedRules}`);
});
