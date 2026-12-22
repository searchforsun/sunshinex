import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 设置页字体跟随全局字体预设(--font-ui):设置面 UI 文字不再写死 --font-mono
 * (2026-12-22 用户裁定「设置页部分页面字体类型没受整体通用字体样式控制,全量检查每个设置页/设置项」)。
 * 例外=代码预览样张(.sx-font-pv-code)与代码编辑器(Monaco)保留等宽面。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

interface Rule {
  readonly sel: string;
  readonly body: string;
}
const rules: Rule[] = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  rules.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
}
const bodyOf = (sel: string): string =>
  rules
    .filter((r) => r.sel === sel || r.sel.split(',').some((part) => part.trim() === sel))
    .map((r) => r.body)
    .join(';');

const SETTINGS_UI_SELECTORS = [
  '.sx-provider-modelitem .sx-provider-modelname',
  '.sx-provider-name',
  '.sx-provider-model',
  '.sx-mcp-name',
  '.sx-agent-id',
  '.sx-mcp-meta dd',
  '.sx-chip',
  '.sx-agent-body pre',
  '.sx-mcp-probe ul',
  '.sx-skill-id',
  '.sx-skill-card .sx-skill-id',
  '.sx-skill-dir',
  '.sx-perm-rows dd',
  '.sx-perm-scope',
  '.sx-mcp-tool-name',
  '.sx-mcp-json',
  '.sx-plugin-json',
  '.sx-font-pv-tool',
  "section[aria-label='settings pane prompts'] .sx-rc-subtitle",
  '.sx-plugin-meta dt',
  '.sx-plugin-type',
  '.sx-plugin-tool-id',
  '.sx-agent-card-id',
  '.dp-src-sub',
  '.sx-remote-host-info-value',
  '.sx-remote-stage',
  '.sx-ext .sx-ext-cmd',
  '.sx-turn-confirm-files',
  '.dirpicker-path',
];

describe('设置页字体跟随通用字体样式(字体预设 --font-ui)', () => {
  it.each(SETTINGS_UI_SELECTORS)('%s 不写死等宽字族,走 --font-ui', (sel) => {
    const body = bodyOf(sel);
    expect(body, `规则缺失: ${sel}`).not.toBe('');
    expect(body).not.toContain('var(--font-mono');
    expect(body).toMatch(/var\(--font-ui\)|font:\s*inherit/);
  });

  it('远程主机弹窗输入框字体声明有效(不吃 UA 默认字族)', () => {
    const body = bodyOf('.sx-remote-host-field input');
    expect(body).toContain('font: inherit');
    expect(body).not.toMatch(/font:\s*calc\([^)]*\)\s*inherit/);
  });

  it('代码样张保留等宽面(边界不误伤)', () => {
    expect(bodyOf('.sx-font-pv-code')).toContain('var(--font-mono)');
  });

  it('缺省字栈=Codex 对标(系统界面字+内置 Geist Mono 代码);三套内置字族 @font-face 齐备', () => {
    expect(bodyOf(':root')).toContain('-apple-system');
    expect(bodyOf(':root')).toContain('Segoe UI');
    expect(bodyOf(':root')).toContain("'Geist Mono'");
    expect(bodyOf(':root')).not.toContain("'Inter'");
    for (const family of ['Geist Mono', 'Inter', 'JetBrains Mono']) {
      expect(css).toContain(`font-family: '${family}'`);
    }
  });
});
