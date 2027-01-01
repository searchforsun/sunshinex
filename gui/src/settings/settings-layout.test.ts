import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 设置页窄宽/高倍率布局守卫 (2026-12-22 用户实测):
 * ① 收起图标栏下导航盒宽必须钉回 48(隐藏的组标题不再把 nav 撑宽,滚动条/hover 胶囊不外溢);
 * ② 设置页顶部多选项工具栏(.sx-res-toolbar)随实际可用宽自动换行,子项可收缩不裁出视口。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules: Array<{ sel: string; body: string }> = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  rules.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
}
const bodyOf = (sel: string): string =>
  rules
    .filter((r) => r.sel === sel || r.sel.split(',').some((part) => part.trim() === sel))
    .map((r) => r.body)
    .join(';');

describe('设置页布局：窄栏导航与顶部工具栏', () => {
  it('收图标态导航盒宽钉回,隐藏组标不撑宽/不外溢滚动条', () => {
    const body = bodyOf('.sx-settings-collapsed .sx-settings-nav');
    expect(body).toContain('min-width: 0');
    expect(body).toContain('width: 100%');
    expect(body).toContain('overflow-x: hidden');
    expect(bodyOf('.sx-menu.sx-settings-menu.sx-settings-collapsed')).toContain('max-width: 48px');
  });

  it('资源页顶部工具栏支持自动换行且子项可收缩', () => {
    expect(bodyOf('.sx-res-toolbar')).toContain('flex-wrap: wrap');
    const search = bodyOf('.sx-res-toolbar > .sx-search-bar');
    expect(search).toContain('min-width: 0');
    const dd = bodyOf('.sx-res-toolbar > .sx-dd');
    expect(dd).toContain('min-width: 0');
    expect(dd).toContain('max-width: 100%');
    expect(bodyOf('.sx-res-toolbar .sx-dd-fixed')).toContain('max-width: 100%');
    expect(bodyOf('.sx-res-toolbar .sx-skills-filter')).toContain('min-width: 0');
  });

  it('Raw 页控制行同样支持换行', () => {
    expect(bodyOf('.sx-raw-controls')).toContain('flex-wrap: wrap');
  });

  it('仅路径类设置行名称+描述同行且独立整行；普通设置行不套同行 flex', () => {
    const base = bodyOf('.sx-setting-main');
    expect(base).not.toContain('display: flex');
    expect(base).not.toContain('align-items: baseline');
    const pathMain = bodyOf('.sx-setting-row.sx-setting-row-path .sx-setting-main');
    expect(pathMain).toContain('display: flex');
    expect(pathMain).toContain('align-items: baseline');
    expect(pathMain).toContain('padding-top: 0');
    expect(bodyOf('.sx-setting-row.sx-setting-row-path .sx-setting-title')).toContain('flex: 0 1 auto');
    expect(bodyOf('.sx-setting-row.sx-setting-row-path .sx-setting-main > .sx-setting-desc')).toContain('margin: 0');
    expect(bodyOf('.sx-setting-title > .sx-setting-desc')).toBe('');
  });

  it('路径类设置行独立占一整行（目录/文件/Shell 统一）', () => {
    expect(bodyOf('.sx-setting-row.sx-setting-row-path')).toContain('flex-direction: column');
    expect(bodyOf('.sx-setting-row.sx-setting-row-path .sx-setting-ctl')).toContain('width: 100%');
  });

  it('规则与目录首尾留白对齐其他设置卡，目录选择钮超椭圆模式下仍无边框', () => {
    expect(bodyOf('.sx-perms-rules .sx-perm-rows')).toContain('padding: 17px 0 11px');
    const btn = bodyOf('.sx-perms-rules .sx-perm-addrow .sx-setting-path-btn');
    expect(btn).toContain('border: none');
    expect(btn).toContain('border-image: none');
    expect(btn).toContain('-webkit-mask-box-image: none');
    expect(bodyOf("html[data-se-aa='1'] .sx-perms-rules .sx-card-actions.sx-perm-addrow .sx-setting-path-btn")).toContain('border-image: none');
  });

  it('暗色设置卡对标亮色保留 1px 边框线（背景图透明面下可分界）', () => {
    const dark = rules.find((r) => r.sel.startsWith("[data-theme='dark'] .sx-settings-main :is("));
    expect(dark).toBeDefined();
    for (const cls of ['.sx-card', '.sx-mcp-card', '.sx-agent-card', '.sx-agent-builtin', '.sx-provider-card', '.sx-rc', '.sx-perm-col', '.sx-shortcuts-group']) {
      expect(dark!.sel).toContain(cls);
    }
    expect(dark!.body).toMatch(/border:\s*1px solid var\(--border\)/);
  });
});
