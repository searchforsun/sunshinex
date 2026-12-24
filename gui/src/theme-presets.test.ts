import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** 主题消费边界：md 预览/计划书正文跟随界面主题（正文色/表格线），代码主题只作用于
 *  代码块等代码面；整面 .files-md / .plan-card-doc 不得被代码主题底色/边框令牌覆盖。 */
const css = fs.readFileSync(path.join(__dirname, 'theme-presets.css'), 'utf8');

describe('theme-presets 消费边界', () => {
  it('md 预览与计划书正文不吃代码主题整面着色（仅代码块/pre 消费）', () => {
    expect(css).not.toContain('.files-body, .files-md');
    expect(css).not.toContain('.sx-turn-diff-body, .plan-card-doc)');
    expect(css).not.toContain('.files-md.files-md { background: var(--sx-code-surface)');
    expect(css).toContain('html[data-code-theme] :is(.files-md pre, .tool-md pre, .code-block pre)');
  });

  it('气泡主题保留实体 chip 的 accent 着色（不覆写 file-link 颜色）', () => {
    expect(css).not.toMatch(/\.user-bubble[^{]*\.file-link[^{]*\{[^}]*color:\s*inherit/);
  });
});
