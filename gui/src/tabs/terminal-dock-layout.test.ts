import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const bgCss = readFileSync(resolve(process.cwd(), 'src/app-background.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const rule = (selectorWithBrace: string): string => {
  const i = css.indexOf(selectorWithBrace);
  expect(i, `selector not found: ${selectorWithBrace}`).toBeGreaterThanOrEqual(0);
  const open = i + selectorWithBrace.length - 1;
  const close = css.indexOf('}', open + 1);
  return css.slice(open + 1, close);
};

describe('TerminalDock 布局/改名/透明样式锚', () => {
  it('页签条:页签滚区横向滚动条隐藏;+ 宽裕跟末签、溢出 sticky 贴右;面板 × 不伸缩', () => {
    expect(rule('.terminal-dock-strip-scroll {')).toContain('overflow-x: auto');
    expect(rule('.terminal-dock-strip-scroll::-webkit-scrollbar {')).toContain('height: 0');
    const pinned = rule('.terminal-dock-newtab.is-pinned {');
    expect(pinned).toContain('position: sticky');
    expect(pinned).toContain('right: 0');
    expect(rule('.terminal-dock-add {')).toContain('flex: none');
    expect(css).toContain('.terminal-dock-close { flex: none; margin-left: 0; }');
  });

  it('改名输入框放大:编辑态页签放宽,输入框 28px 高/撑满页签/14px 界面字族', () => {
    const editing = rule('.terminal-dock-tab.renaming {');
    expect(editing).toContain('flex: 0 0 240px');
    expect(editing).toContain('min-width: 240px');
    expect(editing).toContain('padding: 1px 4px');
    const input = rule('.terminal-dock-rename {');
    expect(input).toContain('height: 28px');
    expect(input).toContain('padding: 0 8px');
    expect(input).toContain('padding: 0 8px');
  });

  it('透明背景图模式下终端保持 surface 实底(不铺透明覆写)', () => {
    expect(bgCss).not.toContain('html[data-app-bg] .terminal-dock-strip');
    expect(bgCss).not.toContain('html[data-app-bg] .terminal-dock-body');
    expect(bgCss).not.toContain('html[data-app-bg] .sx-pty');
  });
});
