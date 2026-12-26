import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const rule = (selectorWithBrace: string): string => {
  const i = css.indexOf(selectorWithBrace);
  expect(i, `selector not found: ${selectorWithBrace}`).toBeGreaterThanOrEqual(0);
  const open = i + selectorWithBrace.length - 1;
  const close = css.indexOf('}', open + 1);
  return css.slice(open + 1, close);
};

describe('运行中状态行行距与工具/思考行一致', () => {
  it('run-live-line 对齐工具/思考行垂直节奏（4px 上下 + 1.55 行高，禁用 6/10 大内距）', () => {
    const run = rule('.run-live-line {');
    expect(run).toContain('padding: 4px 8px');
    expect(run).toContain('line-height: var(--f-think-lh, 1.55)');
    expect(run).not.toContain('padding: 6px 8px 10px');
    // 对照：工具/思考行 = entry 2px 外距 + summary 2px 内距 = 4px 上下；思考行高 1.55
    expect(css).toContain('.entry-tool { padding: 2px 0; }');
    expect(css).toContain('.entry-tool .tool-summary { padding: 2px 8px; }');
    expect(css).toContain('.entry-thinking { padding: 2px 0; }');
    expect(css).toContain('.entry-thinking .thinking-summary { padding: 2px 8px; }');
    expect(css).toContain('.entry-thinking .thinking-summary, .entry-thinking .thinking-detail { line-height: var(--f-think-lh, 1.55); }');
  });
});
