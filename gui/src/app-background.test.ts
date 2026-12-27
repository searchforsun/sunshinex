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
  it('透明背景描边令牌=根定义·主题分档恒定灰(2026-12-27 用户裁定「从根本上解决」+深浅两轮校准:暗色壁纸偏暗取灰白 30/20/45 混 elevated,亮色壁纸偏亮取细浅 12/8/22 混 surface)', () => {
    expect(css).toMatch(
      /html\[data-app-bg\]\[data-theme='dark'\] \{\s*--border: color-mix\(in srgb, var\(--fg\) 30%, var\(--surface-elevated\)\);\s*--border-subtle: color-mix\(in srgb, var\(--fg\) 20%, var\(--surface-elevated\)\);\s*--border-strong: color-mix\(in srgb, var\(--fg\) 45%, var\(--surface-elevated\)\);\s*\}/,
    );
    expect(css).toMatch(
      /html\[data-app-bg\]\[data-theme='light'\] \{\s*--border: color-mix\(in srgb, var\(--fg\) 12%, var\(--surface\)\);\s*--border-subtle: color-mix\(in srgb, var\(--fg\) 8%, var\(--surface\)\);\s*--border-strong: color-mix\(in srgb, var\(--fg\) 22%, var\(--surface\)\);\s*\}/,
    );
    // 同病邻面:DAG 连线与 mermaid 时间线描边(半透明叠壁纸)同规恒定灰
    expect(css).toMatch(/--xy-edge-stroke: color-mix\(in srgb, var\(--fg\) 45%, var\(--surface-elevated\)\);/);
    expect(css).toMatch(/stroke: color-mix\(in srgb, var\(--fg\) 45%, var\(--surface-elevated\)\);/);
  });
  it('画布/页面/代码井/编辑器显示背景；模态/浮层/终端/Web/挂起卡保持不透明', () => {
    for (const sel of ['.sx-menu', '.sx-main', '.sx-sidebar', '.sx-tabbody', '.sx-group-page', '.sx-schedules-layer', '.sx-settings-overlay']) {
      expect(css).toContain(`html[data-app-bg] ${sel}`);
    }
    // 输入卡/挂起问答卡自持实底 + 独立背景图：输入卡局部裁切渲染（不随整窗 fixed 背景融合）+ 细边
    expect(css).not.toContain('72%, transparent');
    expect(css).not.toContain('80%, transparent); }');
    expect(css).not.toContain('82%, transparent');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-composer,\r?\nhtml\[data-app-bg\] \.sx-group-ask-dock,\r?\nhtml\[data-app-bg\] \.chat-dock:not\(\.sx-group-dock\) \.pending-card \{[^}]*background: var\(--surface-elevated\);/);
    const composerBefore = /html\[data-app-bg\] \.sx-composer::before \{([^}]*)\}/.exec(css);
    expect(composerBefore).not.toBeNull();
    expect(composerBefore![1]).toMatch(/background-size: cover;/);
    expect(composerBefore![1]).not.toMatch(/background-attachment:\s*fixed/);
    expect(css).toMatch(/html\[data-app-bg\] \.sx-composer \{[^}]*inset 0 0 0 1px var\(--border-subtle\)/);
    expect(css).not.toContain('.chat-dock-fade');
    expect(css).not.toContain('.sx-menu-foot'); // 底栏与侧栏同底色，不单独加半透明面
    expect(css).toContain('.code-block, .entry-tool .tool-detail');
    expect(css).toMatch(/html\[data-app-bg\] :is\(\.entry-tool pre\.tool-io-pre,[^{]*\{[^}]*background: transparent;[^}]*border: 1px solid var\(--border\);/);
    expect(css).toMatch(/html\[data-app-bg\] \.thinking-scroll \{[^}]*background: transparent;[^}]*border: 1px solid var\(--border\);/);
    expect(css).toContain('.mermaid-svg, .mermaid-pending.mermaid-draft');
    expect(css).toMatch(/html\[data-app-bg\] \.mermaid-svg svg \.node :is\(rect, polygon, ellipse, circle, path\),\s*html\[data-app-bg\] \.mermaid-svg svg \.cluster :is\(rect, polygon, path\),\s*html\[data-app-bg\] \.mermaid-svg svg :is\(rect\.actor, rect\.journey-section, rect\.section, rect\.task\[class\*="task-type-"\], path\.node-bkg, rect\.commit-label-bkg\) \{\s*fill: transparent !important;/);
    // 语义色块保留：时序 note、甘特 task、gitGraph 分支标签不作透明覆盖
    expect(css).not.toMatch(/rect\.note/);
    expect(css).not.toMatch(/rect\.branchLabelBkg/);
    expect(css).not.toMatch(/[^-\w]rect\.task(?!\[)/);
    expect(css).toMatch(/html\[data-app-bg\] \.mermaid-svg svg g\.timeline-node path\.node-bkg \{\s*stroke: color-mix\(in srgb, var\(--fg\) 45%, var\(--surface-elevated\)\);/);
    // 透明背景图模式下终端透明（下栏/正文/xterm 画布）；页签改名编辑框编辑态同样透明
    expect(css).toContain('html[data-app-bg] .terminal-dock-strip,');
    expect(css).toContain('html[data-app-bg] .terminal-dock-body { background: transparent; }');
    expect(css).toContain('html[data-app-bg] .terminal-dock-rename { background: transparent; }');
    expect(css).toContain('html[data-app-bg] .sx-pty { background: transparent; }');
    expect(css).toContain('html[data-app-bg] .sx-pty .xterm-viewport,');
    // 右侧栏/终端下栏 sticky + 钮：surface+背景图层同源；左侧 16px 渐隐区用 mask 渐隐而非实底 surface 渐变
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab,');
    expect(css).toContain('html[data-app-bg] .terminal-dock-newtab.is-pinned {');
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab::after,');
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab.is-pinned::before,');
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab.is-pinned::after,');
    expect(css).toContain('mask-image: linear-gradient(90deg, transparent, #000 16px);');
    // 辅助会话（含欢迎草稿态）自持独立背景图层；队列条透明融背景图
    expect(css).toContain('html[data-app-bg] .sx-sidechat {');
    expect(css).toContain('html[data-app-bg] .sx-sidechat::before,');
    expect(css).toContain('html[data-app-bg] .steer-queue { background: transparent; }');
    expect(css).toContain("html[data-app-bg] input[type='number']::-webkit-inner-spin-button,");
    expect(css).toMatch(/html\[data-app-bg\] input\[type='number'\] \{ appearance: textfield; -moz-appearance: textfield; \}/);
    // 回到底部钮：背景图上轻透面色 + 细边（与背景稍作区分但不突兀），hover 提亮
    expect(css).toMatch(/html\[data-app-bg\] \.jump-down \{[^}]*background: color-mix\(in srgb, var\(--surface-elevated\) 58%, transparent\);/);
    expect(css).toMatch(/html\[data-app-bg\] \.jump-down \{[^}]*border-color: var\(--border\);/);
    expect(css).toMatch(/html\[data-app-bg\] \.jump-down:hover \{[^}]*background: color-mix\(in srgb, var\(--surface-elevated\) 78%, transparent\)/);
    expect(css).toContain('html[data-app-bg] :is(.files-body, .files-md) { background-color: transparent !important; }');
    expect(css).toContain('html[data-app-bg] .mem-detail .mem-body-text { background: transparent; }');
    expect(css).toContain('html[data-app-bg] .view-toggle { background: transparent; }');
    // 侧栏各页签普查：DAG 节点/控件/团队卡输出/审查提交区/目录树头/产物图标瓦片等白块去底 + 细边
    expect(css).toMatch(/html\[data-app-bg\] :is\(\s*\.ask-dock \.ask-actions button,\s*\.approval-card \.card-actions button,\s*\.plan-card \.card-actions button,\s*\.pending-card \.card-actions button,\s*\.sx-settings-save\s*\) \{\s*background: transparent;[^}]*border: 1px solid var\(--border\);/);
    // hover 只动透明度+边框亮度：轻 fg 混色（浅于图标钮 8%）+ border→border-strong 既有提亮梯度，不变色相
    expect(css).toMatch(/html\[data-app-bg\] :is\(\s*\.ask-dock \.ask-actions button,\s*\.approval-card \.card-actions button,\s*\.plan-card \.card-actions button,\s*\.pending-card \.card-actions button,\s*\.sx-settings-save\s*\):hover:not\(:disabled\) \{\s*background: color-mix\(in srgb, var\(--fg\) 6%, transparent\);[^}]*border-color: var\(--border-strong\);/);
    // primary 钮退出 se-aa mask-box 贴图（mask 把按钮裁成超椭圆形状，1px 边框被裁得只剩底边）
    expect(css).toMatch(/html\[data-app-bg\]\[data-se-aa='1'\] :is\(\s*\.ask-dock \.ask-actions button\.primary,/);
    // se-aa 低分屏路径第一层卡钮全量退出实底/贴图 + 配对 hover（基础 (0,5,2) 会盖 (0,3,2) 通用 hover）
    expect(css).toMatch(/html\[data-app-bg\]\[data-se-aa='1'\] :is\(\s*\.ask-dock \.ask-actions button,\s*\.approval-card \.card-actions button,\s*\.plan-card \.card-actions button,\s*\.pending-card \.card-actions button\s*\) \{\s*background: transparent;[^}]*border-image: none;[^}]*mask-box-image: none;/);
    expect(css).toMatch(/html\[data-app-bg\]\[data-se-aa='1'\] :is\(\s*\.ask-dock \.ask-actions button,\s*\.approval-card \.card-actions button,\s*\.plan-card \.card-actions button,\s*\.pending-card \.card-actions button\s*\):hover:not\(:disabled\)/);
    for (const sel of ['.welcome-options-bar', '.tb-dag-node', '.tb-dag-terminal', '.react-flow.tb-dag-reactflow', '.tb-card .bg-output', '.sx-changes-act', '.sx-changes-commit', '.sx-changes-commit-msg', '.sx-tree-searchhead', '.sx-tree-filter', '.sx-group-search .sx-search-input-wrap', '.sx-artifacts-tile', '.sx-tab-empty-card', '.files-path', '.files-load']) {
      expect(css).toContain(sel);
    }
    expect(css).toContain('html[data-app-bg] .todo-card,');
    expect(css).toContain('html[data-app-bg] .tb-dag-node.clickable:hover');
    expect(css).toContain('html[data-app-bg] :is(.files-editor, .diff-panel, .sx-json-editor-host) .monaco-editor,');
    // 覆盖式第一层面（浮窗抽屉/冷开过渡/吸顶条/输入卡/问答卡）自持实底+视口对齐背景图层，不透出下层文字
    expect(css).toContain('html[data-app-bg] .sx-shell.sx-menu-float .sx-menu');
    expect(css).toContain('html[data-app-bg] .sx-shell.sx-sidebar-float .sx-sidebar');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-chat-opening,\r?\nhtml\[data-app-bg\] \.sx-changes-bar,\r?\nhtml\[data-app-bg\] \.sx-composer,/);
    for (const sel of ['.sx-chat-opening::before', '.sx-changes-bar::before', '.sx-group-ask-dock::before', '.chat-dock:not(.sx-group-dock) .pending-card::before', '.sx-settings-overlay::before']) {
      expect(css).toContain(`html[data-app-bg] ${sel}`);
    }
    // 挂起卡族(问答/审批/计划)撤 fixed 视口融合改 cover 卡面裁切=与输入框同款「单独渲染背景」(2026-12-27 用户裁定)
    expect(css).toMatch(/html\[data-app-bg\] \.sx-group-ask-dock::before,\r?\nhtml\[data-app-bg\] \.chat-dock:not\(\.sx-group-dock\) \.pending-card::before \{\s*background-attachment: scroll;/);
    // 设置页：整页首层（含卡片/区块头/控件/其他预览框）透出自层背景图；仅背景效果预览豁免
    expect(css).toContain('html[data-app-bg] .sx-settings-topbar');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay \:is\(\.sx-card[^{]*\{[^}]*background: transparent;/);
    expect(css).toContain('html[data-app-bg] .sx-settings-overlay .sx-theme-pv:not(.sx-theme-pv-appbg)');
    expect(css).toContain('html[data-app-bg] .sx-settings-overlay .sx-theme-pv-code { background: transparent !important; }');
    expect(css).not.toContain('html[data-app-bg] .sx-settings-overlay .sx-menu { background: var(--surface-under); }');
    // 设置页文字钮/图标钮/徽标 chip/JSON 原始编辑器：透明融背景图
    for (const sel of ['.sx-add-button', '.sx-card-actions button:not(.primary)', '.sx-raw-controls button', '.sx-provider-model-actions button', '.sx-provider-paramrow button', '.sx-ext-add-btn', '.sx-chip', '.sx-skills-src', '.sx-perm-level']) {
      expect(css).toContain(sel);
    }
    expect(css).toContain('html[data-app-bg] :is(.files-editor, .diff-panel, .sx-json-editor-host) .monaco-editor,');
    // 侧栏项目行动作簇不再铺独立底（hover 与背景图一体）/ 定时任务配置表单控件首层透明透背景图
    expect(css).toContain('html[data-app-bg] .workspace-item .ws-row-actions::before { content: none; }');
    expect(css).toContain('html[data-app-bg] .sx-schedule-name-input');
    expect(css).toContain('html[data-app-bg] .sx-schedule-every-input');
    expect(css).toContain('background-attachment: fixed;');
    // 设置页背景示意图：剪影薄雾低浓度，背景图与透明度强度在预览框中清晰可见
    expect(css).toMatch(/\.sx-theme-pv-appbg \{[^}]*background: var\(--surface\)/);
    expect(css).toMatch(/\.sx-bg-pv-side \{[^}]*background: color-mix\(in srgb, var\(--surface-under\) 24%, transparent\)/);
    expect(css).toMatch(/\.sx-bg-pv-main \{[^}]*background: color-mix\(in srgb, var\(--surface\) 16%, transparent\)/);
    const bgRules = css.split('\n').filter((l) => l.includes('html[data-app-bg]'));
    for (const opaque of ['.sx-menu-pop', '.sx-plus-panel', '.cmd-palette', '.ref-palette', '.file-palette', '.sx-dd-pop', '.modal-body', '.sx-web-frame', '.sx-preview-modal', '.sx-lightbox', '.mermaid-lightbox', '.sx-toast']) {
      expect(bgRules.some((l) => l.includes(opaque)), opaque).toBe(false);
    }
  });
  it('第一层图标按钮 hover 透底：亮暗均用半透明前景混色，不铺不透明 surface-under 实灰', () => {
    const appCss = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');
    // 亮色旧规则（fg 9% 混 surface-under = 实灰块）曾高特异性压过统一透明 hover，透明背景下侧栏底栏等图标按钮显灰底
    expect(appCss).not.toMatch(/\[data-theme='light'\]\s*\.sx-iconbtn:hover[^{]*\{[^}]*var\(--surface-under\)/);
    expect(appCss).toMatch(/\.sx-iconbtn:hover\s*\{\s*background:\s*color-mix\(in srgb, var\(--fg\) 8%, transparent\)/);
    expect(appCss).toMatch(/\[data-theme='light'\] :is\(\s*\.sx-session-row:hover,\s*\.sx-settings-nav-item:hover,\s*\.sx-tab:hover,\s*\.sx-iconbtn:hover\s*\)\s*\{\s*background:\s*color-mix\(in srgb, var\(--fg\) 5%, transparent\)/);
  });
});
