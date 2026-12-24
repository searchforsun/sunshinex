import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  APP_BG_OPACITY_DEFAULT,
  APP_BG_PRESETS,
  appBgImageFor,
  applyAppBackground,
  currentAppBgImage,
  fileToBackgroundDataUrl,
  readAppBgCustom,
  readAppBgOpacity,
  readAppBgPreset,
  setAppBgCustom,
  setAppBgOpacity,
  setAppBgPreset,
} from './app-background';

describe('app-background 全局背景底层偏好', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.appBg;
    delete document.documentElement.dataset.theme;
  });

  it('预置图片离线内联、id 唯一，亮/暗双版本各自偏亮/偏暗且不同；默认关闭、透明度 28%', () => {
    expect(APP_BG_PRESETS.length).toBe(8);
    expect(new Set(APP_BG_PRESETS.map((p) => p.id)).size).toBe(APP_BG_PRESETS.length);
    for (const p of APP_BG_PRESETS) {
      expect(p.light.startsWith('data:image/svg+xml')).toBe(true);
      expect(p.dark.startsWith('data:image/svg+xml')).toBe(true);
      expect(p.light).not.toBe(p.dark);
    }
    expect(readAppBgPreset()).toBe('none');
    expect(readAppBgOpacity()).toBe(APP_BG_OPACITY_DEFAULT);
    applyAppBackground();
    expect(document.documentElement.dataset.appBg).toBeUndefined();
  });

  it('预置图随主题取亮/暗版本；自定义图两模式原样', () => {
    const p = APP_BG_PRESETS.find((x) => x.id === 'aurora')!;
    document.documentElement.dataset.theme = 'light';
    setAppBgPreset('aurora');
    expect(currentAppBgImage()).toBe(p.light);
    expect(document.documentElement.style.getPropertyValue('--sx-app-bg-image')).toContain(p.light);
    document.documentElement.dataset.theme = 'dark';
    applyAppBackground();
    expect(currentAppBgImage()).toBe(p.dark);
    expect(document.documentElement.style.getPropertyValue('--sx-app-bg-image')).toContain(p.dark);
    const custom = 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E';
    expect(appBgImageFor('custom', custom, 'light')).toBe(custom);
    expect(appBgImageFor('custom', custom, 'dark')).toBe(custom);
  });

  it('选预置图/调透明度落到根属性与 CSS 变量；切回 none 清除', () => {
    setAppBgPreset('aurora');
    setAppBgOpacity(45);
    expect(readAppBgPreset()).toBe('aurora');
    expect(readAppBgOpacity()).toBe(45);
    const root = document.documentElement;
    expect(root.dataset.appBg).toBe('1');
    expect(root.style.getPropertyValue('--sx-app-bg-image')).toContain('url("data:image/svg+xml');
    expect(root.style.getPropertyValue('--sx-app-bg-opacity')).toBe('0.45');
    expect(currentAppBgImage()).not.toBe('');
    setAppBgPreset('none');
    expect(root.dataset.appBg).toBeUndefined();
    expect(root.style.getPropertyValue('--sx-app-bg-image')).toBe('');
  });

  it('非法偏好回退 none / 默认透明度', () => {
    localStorage.setItem('sunshinex.app-bg-preset', 'nope');
    localStorage.setItem('sunshinex.app-bg-opacity', '999');
    expect(readAppBgPreset()).toBe('none');
    expect(readAppBgOpacity()).toBe(100);
    localStorage.setItem('sunshinex.app-bg-opacity', 'abc');
    expect(readAppBgOpacity()).toBe(APP_BG_OPACITY_DEFAULT);
  });

  it('自定义上传落 localStorage 并切到 custom；缺图回落 none', () => {
    const data = 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E';
    expect(setAppBgCustom(data)).toBe(true);
    expect(readAppBgCustom()).toBe(data);
    expect(readAppBgPreset()).toBe('custom');
    expect(document.documentElement.dataset.appBg).toBe('1');
    localStorage.removeItem('sunshinex.app-bg-custom');
    // 内存态仍保留本次会话上传图
    expect(readAppBgPreset()).toBe('custom');
  });

  it('fileToBackgroundDataUrl：非图片拒绝；SVG 原样返回 dataURL', async () => {
    await expect(fileToBackgroundDataUrl(new File(['hello'], 'a.txt', { type: 'text/plain' }))).rejects.toThrow();
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'a.svg', { type: 'image/svg+xml' });
    const url = await fileToBackgroundDataUrl(svg);
    expect(url.startsWith('data:image/svg+xml')).toBe(true);
  });
});


describe('app-background 层级策略', () => {
  const css = fs.readFileSync(path.join(__dirname, 'app-background.css'), 'utf8');
  it('画布/页面/代码井/编辑器显示背景；模态/浮层/终端/Web/挂起卡保持不透明', () => {
    for (const sel of ['.sx-menu', '.sx-main', '.sx-sidebar', '.sx-tabbody', '.sx-group-page', '.sx-schedules-layer', '.sx-settings-overlay']) {
      expect(css).toContain(`html[data-app-bg] ${sel}`);
    }
    // 输入卡/挂起问答卡是盖在滚动正文上的交互面：实底挡字 + 独立背景图层继续显示背景图（不得直接半透明）
    expect(css).not.toContain('72%, transparent');
    expect(css).not.toContain('80%, transparent); }');
    expect(css).not.toContain('82%, transparent');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-composer,\r?\nhtml\[data-app-bg\] \.sx-group-ask-dock,\r?\nhtml\[data-app-bg\] \.chat-dock:not\(\.sx-group-dock\) \.pending-card \{[^}]*background: var\(--surface-elevated\);/);
    expect(css).not.toContain('.sx-menu-foot'); // 底栏与侧栏同底色，不单独加半透明面
    expect(css).toContain('.code-block, .entry-tool .tool-detail');
    expect(css).toContain('.mermaid-svg, .mermaid-pending.mermaid-draft');
    expect(css).toContain('html[data-app-bg] .terminal-dock-strip,');
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab { background: var(--surface); isolation: isolate; }');
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab::after');
    expect(css).toContain('html[data-app-bg] .chat-dock-fade::before');
    expect(css).toContain('mask-image: linear-gradient(to bottom, transparent, #000 72%);');
    expect(css).toContain('html[data-app-bg] :is(.files-editor, .diff-panel) .monaco-editor,');
    // 覆盖式第一层面（浮窗抽屉/冷开过渡/吸顶条/输入卡/问答卡）自持实底+视口对齐背景图层，不透出下层文字
    expect(css).toContain('html[data-app-bg] .sx-shell.sx-menu-float .sx-menu');
    expect(css).toContain('html[data-app-bg] .sx-shell.sx-sidebar-float .sx-sidebar');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-chat-opening,\r?\nhtml\[data-app-bg\] \.sx-changes-bar,\r?\nhtml\[data-app-bg\] \.sx-composer,/);
    for (const sel of ['.sx-chat-opening::before', '.sx-changes-bar::before', '.sx-composer::before', '.sx-group-ask-dock::before', '.chat-dock:not(.sx-group-dock) .pending-card::before', '.sx-settings-overlay::before']) {
      expect(css).toContain(`html[data-app-bg] ${sel}`);
    }
    // 设置页：整页首层（含卡片/区块头/控件/其他预览框）透出自层背景图；仅背景效果预览豁免
    expect(css).toContain('html[data-app-bg] .sx-settings-topbar');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay \:is\(\.sx-card[^{]*\{[^}]*background: transparent;/);
    expect(css).toContain('html[data-app-bg] .sx-settings-overlay .sx-theme-pv:not(.sx-theme-pv-appbg)');
    expect(css).toContain('html[data-app-bg] .sx-settings-overlay .sx-theme-pv-code { background: transparent !important; }');
    expect(css).not.toContain('html[data-app-bg] .sx-settings-overlay .sx-menu { background: var(--surface-under); }');
    // 侧栏项目行动作簇 / 定时任务配置表单控件首层透明透背景图
    expect(css).toContain('html[data-app-bg] .workspace-item .ws-row-actions');
    expect(css).toContain('html[data-app-bg] .workspace-item .ws-row-actions::before');
    expect(css).toContain('html[data-app-bg] .sx-schedule-name-input');
    expect(css).toContain('html[data-app-bg] .sx-schedule-every-input');
    expect(css).toContain('background-attachment: fixed;');
    const bgRules = css.split('\n').filter((l) => l.includes('html[data-app-bg]'));
    for (const opaque of ['.sx-menu-pop', '.sx-plus-panel', '.cmd-palette', '.ref-palette', '.file-palette', '.sx-dd-pop', '.modal-body', '.sx-web-frame', '.sx-preview-modal', '.sx-lightbox', '.mermaid-lightbox', '.sx-toast']) {
      expect(bgRules.some((l) => l.includes(opaque)), opaque).toBe(false);
    }
  });
});
