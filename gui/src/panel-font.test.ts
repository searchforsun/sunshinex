import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** + 面板与 / 命令面板随界面字体（--font-ui）控制，不再固定等宽字族 */
const css = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');

describe('+ / 面板字体跟随界面字体', () => {
  it('面板与条目名称继承界面字族，搜索框同源', () => {
    expect(css).toMatch(/\.sx-plus-panel\s*\{[^}]*font-family:\s*var\(--font-ui\)/);
    expect(css).toMatch(/\.cmd-palette\s*\{[^}]*font-family:\s*var\(--font-ui\)/);
    expect(css).toMatch(/\.sx-plus-name\s*\{[^}]*font-family:\s*inherit/);
    expect(css).toMatch(/\.cmd-name\s*\{[^}]*font-family:\s*inherit/);
    expect(css).not.toMatch(/\.sx-plus-name\s*\{[^}]*var\(--font-mono\)/);
    expect(css).not.toMatch(/\.cmd-name\s*\{[^}]*var\(--font-mono\)/);
    expect(css).toMatch(/\.sx-plus-search\s*\{[^}]*font:[^;]*var\(--font-ui\)/);
  });
});
