import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

/** 编译产物位于 dist/harness/，回退两级到仓库根 */
const ROOT = path.resolve(__dirname, '..', '..');
const CJK = /[\u4e00-\u9fff]/;

/**
 * 按批次登记「提示词与链的产出面」文件。
 * 判据（CLAUDE.md §15）：非 `t()` 包裹的中文即泄漏——写链/进模型必须英文；
 * 写死的上屏回执须显式包 t()（包了即放行，这正是「死的用户显示」的标记）。
 */
const SCOPES: Record<string, string[]> = {
  B1: [
    'src/harness/tools.ts',
    'src/harness/tools/builtin.ts',
    'src/harness/tools/schedule-create-tool.ts',
    'src/harness/tools/output-archive.ts',
    'src/harness/tools/websearch.ts',
    'src/harness/context/index.ts',
    'src/harness/context/window.ts',
    'src/harness/context/summarizer.ts',
    'src/harness/knowledge/embed.ts',
    'src/harness/knowledge/store.ts',
    'src/harness/knowledge/store.sqlite-vec.ts',
  ],
  B2: [
    'src/harness/memory/store.ts',
    'src/harness/memory/writer.ts',
    'src/harness/memory/extractor.ts',
    'src/harness/memory/consolidate.ts',
    'src/harness/memory/guards.ts',
    'src/harness/memory/pipeline.ts',
  ],
  B3: [
    'src/loop/nodes.ts',
    'src/loop/engine.ts',
    'src/loop/templates.ts',
    'src/graph/nodes.ts',
    'src/graph/agents.ts',
    'src/graph/engine.ts',
    'src/graph/templates.ts',
  ],
  B5: [
    'src/tui/session.ts',
    'src/tui/chat-model.ts',
    'src/tui/md-stream.ts',
    'src/tui/commands-memory.ts',
    'src/tui/commands-model.ts',
    'src/tui/commands-session.ts',
    'src/tui/child-panel.ts',
    'src/tui/approval.ts',
  ],
  B4: [
    'src/harness/reactor.ts',
    'src/harness/subagent.ts',
    'src/harness/agents-init.ts',
    'src/harness/security/guard.ts',
    'src/harness/security/chain.ts',
    'src/harness/security/sandbox.ts',
    'src/harness/mcp/client.ts',
    'src/harness/skills.ts',
    'src/harness/skills/learned.ts',
    'src/model/adapter.ts',
  ],
};

/**
 * 找出「非 t() 包裹」的中文字符串字面量。
 *
 * 取 TS 编译器 API 的真 AST，而非手写词法扫描：注释与正则字面量天然不误伤
 * （手写引号状态机在正则字面量内含引号时会失同步，把后续中文注释误判为字符串，
 * 见 `tools/websearch.ts` 的正则 `class="result__a"`），行号取自行列信息、逐字面量精确。
 * 包裹判定：沿 parent 链上溯到最近一层 CallExpression，其表达式为标识符 `t` 即放行。
 */
export function leaks(rel: string): { line: number; text: string }[] {
  const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const kind = rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(rel, raw, ts.ScriptTarget.Latest, true, kind);
  const lines = raw.split('\n');

  const posLine = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line;
  const exemptAt = (pos: number): boolean => (lines[posLine(pos)] ?? '').includes('i18n-exempt');
  /** 最近一层 CallExpression 是否 `t(...)`；越过语句边界即视为未包裹 */
  const wrappedByT = (node: ts.Node): boolean => {
    let p: ts.Node | undefined = node.parent;
    while (p !== undefined) {
      if (ts.isCallExpression(p)) return ts.isIdentifier(p.expression) && p.expression.text === 't';
      if (ts.isStatement(p) || ts.isSourceFile(p)) return false;
      p = p.parent;
    }
    return false;
  };

  const found: { line: number; text: string }[] = [];
  const record = (pos: number, text: string): void => {
    if (CJK.test(text) && !exemptAt(pos)) found.push({ line: posLine(pos) + 1, text: text.slice(0, 100) });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (!wrappedByT(node)) record(node.getStart(sf), node.text);
    } else if (ts.isTemplateExpression(node)) {
      // 模板字面量按整节点计一条；插值表达式内部由子节点各自处理
      const text = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('');
      if (!wrappedByT(node)) record(node.getStart(sf), text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

for (const [batch, files] of Object.entries(SCOPES)) {
  test(`prompt-language ${batch}：非 t() 包裹的中文零泄漏`, () => {
    const hits = files.flatMap((f) => leaks(f).map((h) => `${f}:${h.line}  ${h.text}`));
    assert.deepEqual(hits, [], `以下串进模型或进链却带中文，须按 R1/R3 改英文（用户回执改 t() 双语）：\n${hits.join('\n')}`);
  });
}

/**
 * 回执双语钉子（B-1 核心防线，与 graph/receipts.i18n.test.ts 的运行时钉子互补）：
 * 这些串原为「写死的字面量、零写链、只上屏」的**死用户显示**，P4c 批G 已按值逐字迁入词库
 * （graph.gate.* / graph.collect.*）——轮换理由：钉面（引擎源内 t() 包裹的中文回执字面量）
 * 合法掉表，zh 形态的权威居所随之移至 locales/zh.ts（词库双语覆盖由 messages.coverage.test
 * 机械强制），zh 运行时渲染由 graph/receipts.i18n.test 钉面。本钉子改为：zh 形态必须在词库
 * 在场（不得整体英文化），且引擎源不再残留未包裹的中文回执字面量（防回填绕过词库）。
 */
test('回执双语钉子：gate/引擎汇总的中文回执 zh 形态在词库在场（批G 迁词库后的居所轮换）', () => {
  const receipts: Array<[string, string]> = [
    ['graph.gate.approved', '审批通过：'],
    ['graph.gate.rejected', '审批拒绝：'],
    ['graph.gate.waitingApproval', '等待人工审批：'],
    ['graph.collect.allCompleted', '全部节点完成'],
    ['graph.collect.awaitingApproval', '等待人工审批：'],
    ['graph.collect.failedNodes', '存在失败节点：'],
  ];
  const zhLexicon = fs.readFileSync(path.join(ROOT, 'src/i18n/locales/zh.ts'), 'utf8');
  for (const [key, zh] of receipts) {
    assert.ok(zhLexicon.includes(`'${key}': '${zh}`), `词库 zh 须保留回执「${key}」的中文形态「${zh}」，不得整体英文化`);
  }
  for (const file of ['src/graph/nodes.ts', 'src/graph/engine.ts']) {
    const leaked = leaks(file).map((h) => h.text).join('\n');
    for (const [, zh] of receipts) {
      assert.ok(!leaked.includes(zh), `${file} 不应残留未包裹的中文回执「${zh}」（已迁词库，防回填绕过）`);
    }
  }
});

/**
 * 写链面钉子（B5）：`appendChain(...)` / `appendInstructionLine(...)` 写入会话链的字面量恒**英文单语**。
 *
 * 为什么不能只靠 `leaks()`：`leaks()` 判据是「有没有被 `t()` 包裹」，而链行**即使包了 `t()` 也照样进模型**
 * （历史缺陷：`session.ts` 的当前指令链行误用 `t()`，zh 下把中文写进链）。写链面的判据因此是
 * 「写链调用点的字面量有没有中文」，与是否包 `t()` 无关（CLAUDE.md §15：分界看有无写链）。
 */
export function chainLiteralLeaks(rel: string): { line: number; text: string }[] {
  const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const sf = ts.createSourceFile(rel, raw, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const CHAIN_CALLS = new Set(['appendChain', 'appendInstructionLine']);
  const found: { line: number; text: string }[] = [];

  const literalText = (node: ts.Node): string[] => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
    if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((x) => x.literal.text)];
    return [];
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : '';
      if (CHAIN_CALLS.has(name)) {
        for (const arg of node.arguments) {
          const stack: ts.Node[] = [arg];
          while (stack.length > 0) {
            const cur = stack.pop() as ts.Node;
            for (const text of literalText(cur)) {
              if (CJK.test(text)) {
                found.push({ line: sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1, text: text.slice(0, 100) });
              }
            }
            ts.forEachChild(cur, (c) => stack.push(c));
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

test('写链面零中文钉子：appendChain/appendInstructionLine 的字面量恒英文单语', () => {
  // D17 拆分后写链面散在 session 与各拆分件——与 B5 同清单扫描（新拆分件随拆分登记，防扫描面漂移）
  const hits = SCOPES.B5.flatMap((rel) => chainLiteralLeaks(rel).map((h) => `${rel}:${h.line}  ${h.text}`));
  assert.deepEqual(hits, [], `写链行含中文（链行即使包 t() 也进模型，必须英文单语）：\n${hits.join('\n')}`);
});
