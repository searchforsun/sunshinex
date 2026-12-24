import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** 目录树滚动布局回归(2026-12-24 用户裁定):
 *  项目名称头行/搜索头固定在 .sx-tree 顶区,仅 .sx-tree-scroll 内的树行滚动。 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const bodyOf = (sel: string): string => {
  const i = css.indexOf(`${sel} {`);
  expect(i, `selector not found: ${sel}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', i);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
};

describe('目录树头行固定布局', () => {
  it('头行/搜索头固定,树行在独立滚动区', () => {
    expect(bodyOf('.sx-tree')).toContain('display: flex');
    expect(bodyOf('.sx-tree')).toContain('overflow: hidden');
    expect(bodyOf('.sx-tree-head')).toContain('flex: none');
    expect(bodyOf('.sx-tree-searchhead')).toContain('flex: none');
    expect(bodyOf('.sx-tree-searchhead')).not.toContain('position: sticky');
    const scroll = bodyOf('.sx-tree-scroll');
    expect(scroll).toContain('overflow-y: auto');
    expect(scroll).toContain('min-height: 0');
  });
});
