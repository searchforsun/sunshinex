import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** 圆角容器内滚动条内收回归:纵向条上下内收 10px,横向条左右内收 10px——
 *  md 表格(.table-wrap)等 22px 大圆弧容器里 thumb 满行程不得顶进圆角区。 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('全局滚动条圆角内收', () => {
  it('横向滚动条轨道左右内收 10px', () => {
    expect(css).toContain('::-webkit-scrollbar-track:horizontal { margin-inline: 10px; }');
  });

  it('纵向滚动条轨道上下内收 10px 保持同口径', () => {
    expect(css).toContain('::-webkit-scrollbar-track:vertical { margin-block: 10px; }');
  });
});
