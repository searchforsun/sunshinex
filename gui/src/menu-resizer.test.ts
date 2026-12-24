import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');

describe('左侧菜单拖宽手柄与分割线对齐', () => {
  it('手柄命中区骑在菜单右缘分割线上（左右各 -4px 零布局占位），高亮细线落在分割线处', () => {
    const rule = /\.sx-menu-resizer\s*\{([^}]*width:\s*8px[^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/width:\s*8px/);
    expect(rule![1]).toMatch(/margin-left:\s*-4px/);
    expect(rule![1]).toMatch(/margin-right:\s*-4px/);
    expect(rule![1]).not.toMatch(/margin-left:\s*-8px/);
    const before = /\.sx-menu-resizer::before\s*\{([^}]*)\}/.exec(css);
    expect(before).not.toBeNull();
    expect(before![1]).toMatch(/left:\s*3px/);
    expect(before![1]).toMatch(/width:\s*2px/);
    // 浮窗态手柄 fixed 钉抽屉右缘时同样骑边且清掉负边距
    const floatRule = /\.sx-shell\.sx-menu-float \.sx-menu-resizer\s*\{([^}]*)\}/.exec(css);
    expect(floatRule).not.toBeNull();
    expect(floatRule![1]).toMatch(/left:\s*calc\(var\(--menu-w,\s*260px\) - 4px\)/);
    expect(floatRule![1]).toMatch(/margin:\s*0/);
  });
});
