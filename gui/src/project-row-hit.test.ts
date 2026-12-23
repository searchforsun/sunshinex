import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** 项目行展开点击穿透锚（用户报障「展开某个项目左侧菜单无响应」）：
 *  组行悬停时浮出的四图标簇 .ws-row-actions 绝对盖在组头按钮名尾上——容器/左缘 30px 渐隐垫
 *  （::before）若接指针，悬停后点击项目名中右段会被容器截胡（落不到 .workspace-toggle），
 *  表现为「点项目行没反应」。约束：容器恒 pointer-events:none，仅悬停/聚焦态子按钮各自接指针，
 *  渐隐垫纯装饰 pointer-events:none。 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8'); // vitest root=gui 工作区根

const rule = (selector: string): string => {
  const i = css.indexOf(selector);
  expect(i, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', i);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
};

describe('项目行悬停动作簇点击穿透（组头展开按钮可达）', () => {
  it('容器静默态 pointer-events:none；悬停/聚焦态只让子按钮接指针（容器本身不接）', () => {
    expect(rule('.workspace-item .ws-row-actions {')).toContain('pointer-events: none');
    expect(rule('.workspace-item:hover .ws-row-actions,')).not.toContain('pointer-events: auto');
    expect(rule('.workspace-item:hover .ws-row-actions > *,')).toContain('pointer-events: auto');
    expect(rule('.workspace-item:focus-within .ws-row-actions > *')).toContain('pointer-events: auto');
  });

  it('左缘渐隐垫 ::before 纯装饰不接指针', () => {
    expect(rule('.workspace-item .ws-row-actions::before {')).toContain('pointer-events: none');
  });
});
