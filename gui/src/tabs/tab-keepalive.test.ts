import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** 页签 keep-alive 切换绘制守卫：非活动页签用同几何叠层 visibility/opacity 隐藏，不再 display:none 切换。
 *  Chromium 对新显出的滚动层会先画出一帧空白（顶部搜索块/审查头闪一下）——display 切换是该闪帧源。 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
const panes = readFileSync(resolve(process.cwd(), 'src/app-shell-panes.tsx'), 'utf8');

describe('页签 keep-alive 切换零闪帧', () => {
  it('页签体容器为相对定位叠层，页签体绝对铺满', () => {
    expect(css).toContain('.sx-tabpanes { position: relative; flex: 1; min-height: 0; min-width: 0; }');
    expect(css).toContain('.sx-tabbody { position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden; min-width: 0; }');
  });

  it('非活动页签 visibility/opacity 隐藏（保留几何与滚动位；子元素 visibility:visible 也透不出）', () => {
    expect(css).toContain('.sx-tabbody-hidden { visibility: hidden; opacity: 0; pointer-events: none; }');
    expect(css).not.toMatch(/\.sx-tabbody\s*\{[^}]*\bflex:\s*1/);
  });

  it('渲染面不再以 display:none 切页签，叠层容器只在有页签时渲染', () => {
    expect(panes).not.toContain("style={hidden ? { display: 'none' } : undefined}");
    expect(panes).toContain("className={`sx-tabbody${hidden ? ' sx-tabbody-hidden' : ''}`}");
    expect(panes).toContain('tabState.tabs.length > 0 && (');
    expect(panes).toContain('<div className="sx-tabpanes">');
  });
});
