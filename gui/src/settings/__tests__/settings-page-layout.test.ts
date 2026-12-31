import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** 设置页样式回归(2026-12-24 用户裁定):
 * ① 技能预览代码块走应用主题统一底色(头栏/代码体同底;不随代码主题头白体灰);
 * ② 技能分组头不吸顶(避免滚动时分组行上下果冻顶动);
 * ③ 权限页顶部说明行与其它设置页提示同档(tertiary + line-height)。 */
const appCss = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
const presetsCss = readFileSync(resolve(process.cwd(), 'src/theme-presets.css'), 'utf8');
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const blockOf = (css: string, selector: string): string => {
  const clean = strip(css);
  const i = clean.indexOf(selector);
  expect(i, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0);
  const open = clean.indexOf('{', i);
  const close = clean.indexOf('}', open);
  return clean.slice(open + 1, close);
};

describe('设置页样式回归', () => {
  it('技能分组头不吸顶(随流滚动,无 sticky 果冻弹动)', () => {
    const body = blockOf(appCss, '.sx-skill-section-head {');
    expect(body).not.toContain('position: sticky');
    expect(body).not.toContain('top: 0');
  });

  it.each(['.sx-settings-sec {', '.sx-settings-card > .sx-card-head {'])('设置页标题 %s 不吸顶(所有设置页标题随流滚动)', (sel) => {
    const body = blockOf(appCss, sel);
    expect(body).not.toContain('position: sticky');
    expect(body).not.toContain('top: 0');
  });

  it('设置卡标题下说明行与其他设置页提示同档:tertiary 灰 + 1.5 行高', () => {
    const body = blockOf(appCss, '.sx-card-head > .sx-card-desc {');
    expect(body).toContain('color: var(--fg-tertiary)');
    expect(body).toContain('line-height: 1.5');
  });

  it('md 文件预览的块间距只作用于直出 pre,不渗入代码块内层 pre', () => {
    expect(strip(appCss)).toContain('.files-md .code-block, .files-md > pre { margin: 0 0 24px; }');
    expect(strip(appCss)).toContain('.files-md > pre { margin: 16px 0; }');
  });

  it('技能预览代码块走应用主题统一底色(代码主题/暗码 exemption 同修)', () => {
    const presets = strip(presetsCss);
    expect(presets).toContain('html[data-code-theme] .sx-skill-preview .files-md pre { background: transparent; color: var(--fg); }');
    expect(presets).toContain('html[data-code-theme] .sx-skill-preview .files-md .code-block { background: var(--surface-code); border-color: var(--border-subtle); }');
    expect(strip(appCss)).toContain("html[data-theme='light'][data-code-dark='1'] .sx-skill-preview .files-md .code-block { background: var(--surface-code); border-color: var(--border-subtle); }");
  });
});
