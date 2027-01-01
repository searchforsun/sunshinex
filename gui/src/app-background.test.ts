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
  it('历史原版:透明模式无描边令牌覆写——边框线=全局令牌本身,与普通分割线完全同源(2026-12-27 用户裁定恢复原样)', () => {
    expect(css).not.toMatch(/html\[data-app-bg\](\[data-theme='(dark|light)'\])? \{\s*--border:/);
  });
  it('窗格结构线透明态退役:2px surface-under 实色粗线(暗=黑/亮=白)不再裸露壁纸;主/侧交界降 1px 全局线', () => {
    expect(css).toMatch(
      /html\[data-app-bg\] \.sx-main,\s*html\[data-app-bg\] \.sx-sidebar \{[^}]*border-color: transparent;[^}]*border-right-color: var\(--border\);[^}]*border-right-width: 1px;/,
    );
  });
  it('群聊 SUNX/查询侧栏透明态保留左侧 1px 分割线；查询/列表搜索框透明适配', () => {
    expect(css).toMatch(/html\[data-app-bg\] \.sx-group-page \.sx-sidebar \{[^}]*border-color: transparent;[^}]*border-left: 1px solid var\(--border\);[^}]*border-right-width: 0;/);
    expect(css).toMatch(/html\[data-app-bg\] \.sx-group-search \.sx-search-input-wrap,\r?\nhtml\[data-app-bg\] \.sx-list-search \.sx-search-input-wrap \{[^}]*background: transparent !important;/);
    expect(css).toMatch(/html\[data-app-bg\] \.sx-group-search \.sx-search-input-wrap:is\(:hover, :focus-within\),\r?\nhtml\[data-app-bg\] \.sx-list-search \.sx-search-input-wrap:is\(:hover, :focus-within\) \{[^}]*background: transparent !important;/);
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
    expect(css).toMatch(/html\[data-app-bg\] \.mermaid-svg svg g\.timeline-node path\.node-bkg \{\s*stroke: color-mix\(in srgb, var\(--fg\) 62%, var\(--surface-elevated\)\);/);
    // 透明背景图模式下终端透明（下栏/正文/xterm 画布）；页签改名编辑框编辑态同样透明
    expect(css).toContain('html[data-app-bg] .terminal-dock-strip,');
    expect(css).toContain('html[data-app-bg] .terminal-dock-body { background: transparent; }');
    expect(css).toContain('html[data-app-bg] .terminal-dock-rename { background: transparent; }');
    expect(css).toContain('html[data-app-bg] .sx-pty { background: transparent; }');
    expect(css).toContain('html[data-app-bg] .sx-pty .xterm-viewport,');
    // 右侧栏/终端下栏 sticky + 钮：非钉住透明；钉住态自持 surface+背景图，左缘 16px 用 alpha mask 渐隐
    // (同目标名称隐现无偏色，不铺 surface 实色渐变——2026-12-28 用户报障缩窄隐现太黑/太白)
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab,');
    expect(css).toContain('html[data-app-bg] .terminal-dock-newtab { background: transparent; }');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-strip-newtab\.is-pinned,\r?\nhtml\[data-app-bg\] \.terminal-dock-newtab\.is-pinned \{[^}]*padding-left: 16px;[^}]*-webkit-mask-image: linear-gradient\(90deg, transparent, #000 16px\);\s*mask-image: linear-gradient\(90deg, transparent, #000 16px\);/);
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab.is-pinned::before,');
    expect(css).toContain('html[data-app-bg] .sx-strip-newtab.is-pinned::after,');
    expect(css).not.toContain('linear-gradient(90deg, transparent, var(--surface))');
    expect(css).not.toContain('linear-gradient(90deg, transparent, var(--terminal-dock-bg))');
    // 辅助会话/审查条/冷开加载面透明直透全局背景（不再单独渲染自有背景图层）；队列条透明融背景图
    for (const sel of ['.sx-sidechat', '.sx-changes-bar', '.sx-chat-opening']) {
      expect(css).toContain(`html[data-app-bg] ${sel},`);
    }
    expect(css).not.toContain('html[data-app-bg] .sx-sidechat::before,');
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
    expect(css).toMatch(/html\[data-app-bg\] :is\(\s*\.ask-dock \.ask-actions button,\s*\.approval-card \.card-actions button,\s*\.plan-card \.card-actions button,\s*\.pending-card \.card-actions button,\s*\.sx-settings-save,\s*\.sx-changes-commit-foot button\.primary\s*\) \{\s*background: transparent !important;[^}]*color: var\(--fg\) !important;[^}]*border: 1px solid var\(--border\) !important;[^}]*mask-box-image: none !important;/);
    // hover 只动透明度+边框亮度：轻 fg 混色（浅于图标钮 8%）+ border→border-strong 既有提亮梯度，不变色相
    expect(css).toMatch(/html\[data-app-bg\] :is\(\s*\.ask-dock \.ask-actions button,\s*\.approval-card \.card-actions button,\s*\.plan-card \.card-actions button,\s*\.pending-card \.card-actions button,\s*\.sx-settings-save,\s*\.sx-changes-commit-foot button\.primary\s*\):hover:not\(:disabled\) \{\s*background: transparent !important;[^}]*color: var\(--fg\) !important;[^}]*border-color: var\(--border-strong\) !important;[^}]*border-image: none !important;/);
    for (const sel of ['.welcome-options-bar', '.tb-dag-node', '.tb-dag-terminal', '.react-flow.tb-dag-reactflow', '.tb-card .bg-output', '.sx-changes-act', '.sx-changes-commit', '.sx-changes-commit-msg', '.sx-tree-searchhead', '.sx-tree-filter', '.sx-group-search .sx-search-input-wrap', '.sx-artifacts-tile', '.sx-newtab-card', '.files-path', '.files-load']) {
      expect(css).toContain(sel);
    }
    expect(css).toContain('html[data-app-bg] .todo-card,');
    // A2UI 内联交互面卡面/输入/按钮透明适配（透出背景图 + 1px 细边；primary 轻 accent 底）
    expect(css).toMatch(/html\[data-app-bg\] \.sx-a2ui-card \{[^}]*background: transparent;[^}]*border: 1px solid var\(--border\);/);
    expect(css).toMatch(/html\[data-app-bg\] \.sx-a2ui-button,\r?\nhtml\[data-app-bg\] \.sx-a2ui-input \{[^}]*background: transparent;/);
    expect(css).toContain('html[data-app-bg] .sx-a2ui-button-primary');
    expect(css).toContain('html[data-app-bg] .sx-a2ui-input:focus');
    // 侧栏各页签卡面(待办/任务板/目标/产物):透明直透全局背景图+1px 细边(不再单独渲染自有背景图层)
    expect(css).toMatch(/html\[data-app-bg\] \.todo-card,\r?\nhtml\[data-app-bg\] \.tb-card,\r?\nhtml\[data-app-bg\] \.goal-card,\r?\nhtml\[data-app-bg\] \.sx-sunxboard-card \{ background: transparent; border: 1px solid var\(--border\); \}/);
    expect(css).not.toContain('html[data-app-bg] :is(.todo-card, .tb-card, .goal-card, .sx-sunxboard-card)::before');
    expect(css).not.toContain('html[data-app-bg] :is(.todo-card, .tb-card, .goal-card, .sx-sunxboard-card) {');
    expect(css).toContain('html[data-app-bg] .tb-dag-node.clickable:hover');
    expect(css).toContain('html[data-app-bg] :is(.files-editor, .diff-panel, .sx-json-editor-host) .monaco-editor,');
    // 单独渲染背景白名单：仅浮窗抽屉(挡字)、输入卡、输入卡派生的挂起卡族(ask/审批/计划)
    expect(css).toContain('html[data-app-bg] .sx-shell.sx-menu-float .sx-menu');
    expect(css).toContain('html[data-app-bg] .sx-shell.sx-sidebar-float .sx-sidebar');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-shell\.sx-sidebar-float \.sx-sidebar,\r?\nhtml\[data-app-bg\] \.sx-composer,\r?\nhtml\[data-app-bg\] \.sx-group-ask-dock,/);
    for (const sel of ['.sx-group-ask-dock::before', '.chat-dock:not(.sx-group-dock) .pending-card::before', '.sx-settings-overlay::before']) {
      expect(css).toContain(`html[data-app-bg] ${sel}`);
    }
    expect(css).not.toContain('html[data-app-bg] .sx-chat-opening::before');
    expect(css).not.toContain('html[data-app-bg] .sx-changes-bar::before');
    // 挂起卡族(问答/审批/计划)对齐输入卡口径：cover 卡面裁切单独渲染（2026-12-27 裁定）
    expect(css).toMatch(/html\[data-app-bg\] \.sx-shell\.sx-menu-float \.sx-menu::before,[\s\S]*background-attachment: scroll;/);
    // ask dock 双层卡收口:内层题目卡撤面/框/影/伪元素(两层各自 cover 裁切在内层边界处图案错断=截断线)
    expect(css).toMatch(/html\[data-app-bg\] \.chat-dock:not\(\.sx-group-dock\) \.sx-group-ask-dock \.pending-card \{\s*background: transparent;[^}]*border-color: transparent;[^}]*box-shadow: none;/);
    expect(css).toMatch(/html\[data-app-bg\] \.chat-dock:not\(\.sx-group-dock\) \.sx-group-ask-dock \.pending-card::before \{\s*content: none;/);
    // 计划/审批卡外框与全局边框同色:background-clip:padding-box 让半透明边框叠壁纸不吃实底
    expect(css).toMatch(/html\[data-app-bg\] \.sx-group-ask-dock,\r?\nhtml\[data-app-bg\] \.chat-dock:not\(\.sx-group-dock\) \.pending-card \{\s*box-shadow: var\(--elev-composer\);\s*background-clip: padding-box;/);
    // 计划书预览区/反馈输入框透明特调:边框线+轻混色底区分区域(亮色高特异覆盖须 !important 压回透明底)
    expect(css).toMatch(/html\[data-app-bg\] \.plan-card-doc \{\s*background: color-mix\(in srgb, var\(--fg\) 4%, transparent\);\s*border: 1px solid var\(--border\);/);
    expect(css).toMatch(/html\[data-app-bg\] \.plan-card-feedback-input \{\s*background: color-mix\(in srgb, var\(--fg\) 4%, transparent\) !important;[^}]*border: 1px solid var\(--border\);/);
    // 设置背景效果预览框边框叠设置页背景图(不吃自身预览画布实底)
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay \.sx-theme-pv-appbg \{ background-clip: padding-box; \}/);
    // 设置页：整页首层（含卡片/区块头/控件/其他预览框）透出自层背景图；仅背景效果预览豁免
    expect(css).toContain('html[data-app-bg] .sx-settings-topbar');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay \:is\(\.sx-card[^{]*\{[^}]*background: transparent;/);
    expect(css).toContain('html[data-app-bg] .sx-settings-overlay .sx-theme-pv:not(.sx-theme-pv-appbg)');
    expect(css).toContain('html[data-app-bg] .sx-settings-overlay .sx-theme-pv-code { background: transparent !important; }');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay \.sx-spinner-tile \{ background: transparent; box-shadow: inset 0 0 0 1px var\(--border\); \}/);
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay \.sx-spinner-tile\.active \{ background: color-mix\(in srgb, var\(--fg\) 10%, transparent\); box-shadow: inset 0 0 0 1px var\(--border\); \}/);
    expect(css).not.toContain('html[data-app-bg] .sx-settings-overlay .sx-menu { background: var(--surface-under); }');
    // 设置页文字钮/图标钮/徽标 chip/JSON 原始编辑器：透明融背景图
    for (const sel of ['.sx-add-button', '.sx-card-actions:not(.sx-editor-modal-actions) button:not(.primary)', '.sx-raw-controls button', '.sx-provider-model-actions button', '.sx-provider-paramrow button', '.sx-chip', '.sx-skills-src', '.sx-perm-level']) {
      expect(css).toContain(sel);
    }
    expect(css).toContain('html[data-app-bg] :is(.files-editor, .diff-panel, .sx-json-editor-host) .monaco-editor,');
    // 侧栏项目行动作簇不再铺独立底（hover 与背景图一体）/ 定时任务配置表单控件首层透明透背景图
    expect(css).toContain('html[data-app-bg] .workspace-item .ws-row-actions::before { content: none; }');
    // 侧栏分组名 hover 隐现：透明态以组头右缘 alpha mask 淡出名尾（项目/通道/sunx 各自动作簇宽），
    // 替代实色渐隐垫——后置图标按钮完整可读且无壁纸偏色
    expect(css).toMatch(/html\[data-app-bg\] \.workspace-row > \.sx-group-head \{ --ws-actions-w: 102px; \}/);
    expect(css).toMatch(/html\[data-app-bg\] \.workspace-row > \.sx-channel-group-head \{ --ws-actions-w: 50px; \}/);
    expect(css).toMatch(/html\[data-app-bg\] \.workspace-row > \.sx-sunx-group-head \{ --ws-actions-w: 76px; \}/);
    expect(css).toMatch(/html\[data-app-bg\] \.workspace-item:hover \.workspace-row > \.sx-group-head,\r?\nhtml\[data-app-bg\] \.workspace-item:focus-within \.workspace-row > \.sx-group-head \{\s*-webkit-mask-image: linear-gradient\(90deg, #000 calc\(100% - var\(--ws-actions-w\) - 26px\), transparent calc\(100% - var\(--ws-actions-w\)\)\);\s*mask-image: linear-gradient\(90deg, #000 calc\(100% - var\(--ws-actions-w\) - 26px\), transparent calc\(100% - var\(--ws-actions-w\)\)\);/);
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
  it('设置页弹窗（非透明层）取消钮保留灰底：透明首层规则不穿透 EditorModal 尾栏/弹窗内工具钮', () => {
    expect(css).toContain('html[data-app-bg] .sx-settings-overlay :is(.sx-editor-modal-backdrop, .modal-overlay) :is(');
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay :is\(\.sx-editor-modal-backdrop, \.modal-overlay\) :is\(\s*\.sx-add-button,[\s\S]*?\) \{\s*background: var\(--surface-soft\) !important;\s*\}/);
    expect(css).toMatch(/html\[data-app-bg\] \.sx-settings-overlay :is\(\.sx-editor-modal-backdrop, \.modal-overlay\) :is\(\s*\.sx-add-button,[\s\S]*?:hover:not\(:disabled\) \{[^}]*background: color-mix\(in srgb, var\(--fg\) 12%, var\(--surface-soft\)\) !important;/);
    const appCss = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');
    // 亮色设置主面灰面统一排除 EditorModal 尾栏（取消钮维持 surface-soft 而非近白 surface-under）
    expect(appCss).toContain('[data-theme=\'light\'] .sx-settings-main :is(.sx-add-button, .sx-card-actions:not(.sx-editor-modal-actions) button:not(.primary)');
  });
  it('弹窗/第一层按钮 hover：暗色取消类提亮、确认类压暗；亮色相反（前景朝 --surface 混色自动反转）', () => {
    const appCss = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');
    // 主行动（确认类）hover = 90% fg + 10% surface：暗色 surface 暗→变暗，亮色 surface 白→变亮
    expect(appCss).toMatch(/\.sx-editor-modal-actions button\.primary:hover:not\(:disabled\) \{ background: color-mix\(in srgb, var\(--fg\) 90%, var\(--surface\)\);/);
    expect(appCss).toMatch(/\.sx-action-error-actions button\.primary:hover:not\(:disabled\) \{ background: color-mix\(in srgb, var\(--fg\) 90%, var\(--surface\)\);/);
    expect(appCss).toMatch(/\.sx-remote-host-actions button\.primary:hover:not\(:disabled\) \{ background: color-mix\(in srgb, var\(--fg\) 90%, var\(--surface\)\);/);
    expect(appCss).toMatch(/\.modal-body :is\(\.dirpicker-foot, \.sx-dirty-actions\) button\.primary:hover:not\(:disabled\) \{ background: color-mix\(in srgb, var\(--fg\) 90%, var\(--surface\)\);/);
    // 取消类 ghost hover = 12% fg + surface-soft：暗色提亮、亮色压暗
    expect(appCss).toMatch(/\.sx-editor-modal-actions button:not\(\.primary\):hover:not\(:disabled\),\s*\.dirpicker-foot button:not\(\.primary\):hover:not\(:disabled\) \{ background: color-mix\(in srgb, var\(--fg\) 12%, var\(--surface-soft\)\);/);
    // sx-confirm-solid 不被 turn-confirm ghost hover 组吞掉
    expect(appCss).toContain('.sx-turn-confirm-actions button:not(.primary):not(.sx-danger-solid):not(.sx-confirm-solid):hover:not(:disabled)');
    // 弹窗内工具/次级钮 hover 统一段 + 远程主机表单次级钮
    expect(appCss).toMatch(/\.sx-editor-modal :is\(\.sx-add-button, \.sx-raw-controls button, \.sx-provider-model-actions button, \.sx-provider-paramrow button, \.sx-mcp-envrow button\):hover:not\(:disabled\),/);
    expect(appCss).toContain('.sx-remote-host-actions button:not(.primary):hover:not(:disabled) { background: color-mix(in srgb, var(--fg) 12%, var(--surface-soft)); }');
    // 旧 #fff 提亮残留清零（暗色下确认钮 hover 必须压暗）
    expect(appCss).not.toContain('var(--fg) 85%, #fff');
  });
  it('第一层图标按钮 hover 透底：亮暗均用半透明前景混色，不铺不透明 surface-under 实灰', () => {
    const appCss = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');
    // 亮色旧规则（fg 9% 混 surface-under = 实灰块）曾高特异性压过统一透明 hover，透明背景下侧栏底栏等图标按钮显灰底
    expect(appCss).not.toMatch(/\[data-theme='light'\]\s*\.sx-iconbtn:hover[^{]*\{[^}]*var\(--surface-under\)/);
    expect(appCss).toMatch(/\.sx-iconbtn:hover\s*\{\s*background:\s*color-mix\(in srgb, var\(--fg\) 8%, transparent\)/);
    expect(appCss).toMatch(/\[data-theme='light'\] :is\(\s*\.sx-session-row:hover,\s*\.sx-settings-nav-item:hover,\s*\.sx-tab:hover,\s*\.sx-iconbtn:hover\s*\)\s*\{\s*background:\s*color-mix\(in srgb, var\(--fg\) 5%, transparent\)/);
  });
  it('目标卡题/迭代名常态降一档亮度(fg-secondary)、hover/focus 提亮(fg)', () => {
    const appCss = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');
    expect(appCss).toMatch(/\.goal-card-title \{[^}]*color: var\(--fg-secondary\);/);
    expect(appCss).toMatch(/\.goal-card:hover \.goal-card-title \{ color: var\(--fg\); \}/);
    expect(appCss).toMatch(/\.goal-iter-name \{[^}]*color: var\(--fg-secondary\);/);
    expect(appCss).toMatch(/\.goal-iter-head:hover \.goal-iter-name, \.goal-iter-head:focus-visible \.goal-iter-name \{ color: var\(--fg\); \}/);
  });
  it('第一层动作钮非透明态=无边框面色底/primary 反色实心，hover 只变色(同弹窗按钮)；亮色高特异规则不再覆盖', () => {
    const appCss = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');
    expect(appCss).toMatch(/\.ask-dock \.ask-actions button \{[^}]*border: none;[^}]*background: var\(--surface-soft\);/);
    expect(appCss).toMatch(/\.approval-card \.card-actions button, \.plan-card \.card-actions button \{[^}]*border: none;[^}]*background: var\(--surface-soft\);/);
    expect(appCss).toMatch(/\.sx-changes-commit-foot button \{[^}]*border: none;[^}]*background: var\(--surface-soft\);/);
    expect(appCss).toMatch(/\.ask-dock \.ask-actions button:not\(\.primary\):hover:not\(:disabled\),\s*\.approval-card \.card-actions button:not\(\.primary\):hover:not\(:disabled\),\s*\.plan-card \.card-actions button:not\(\.primary\):hover:not\(:disabled\),\s*\.sx-changes-commit-foot button:not\(\.primary\):hover:not\(:disabled\) \{\s*background: color-mix\(in srgb, var\(--fg\) 10%, var\(--surface-soft\)\);/);
    expect(appCss).toMatch(/\.chat-dock \.approval-card \.card-actions button\.primary, \.chat-dock \.plan-card \.card-actions button\.primary \{[^}]*border: none;[^}]*color: var\(--fg-on-solid\);[^}]*background: var\(--fg\);/);
    expect((appCss.match(/\.ask-dock \.ask-actions button:not\(\.primary\)/g) ?? []).length).toBe(1); // 仅剩通用 hover 一条，亮色高特异覆盖已退场
    // 非透明态计划书区=surface-under 面色差识别(无边框)，与下方输入框同底同宽对齐；透明态特调归 app-background.css
    expect(appCss).toMatch(/\.plan-card-doc \{[^}]*border: none;[^}]*background: var\(--surface-under\);/);
    // 目标判据框与后台命令展开 .bg-output 同底(surface-under；暗色偏黑/亮色浅灰，透明态归 app-background.css)
    expect(appCss).toMatch(/\.goal-criteria \{[^}]*background: var\(--surface-under\);/);
    // 亮色非透明展开井再微压3% fg与卡面(#f6)保轻微背景色区分
    expect(appCss).toMatch(/\[data-theme='light'\] \.tb-card \.bg-output,\r?\n\[data-theme='light'\] \.goal-criteria \{\s*background: color-mix\(in srgb, var\(--fg\) 3%, var\(--surface-under\)\);/);
    // se-aa 九宫格描边不得再命中 ask/审批/计划 ghost 按钮(否则非透明 border:none 仍画 1px 描边环)
    for (const sel of ['.ask-dock .ask-actions button:where(:not(.primary))', '.approval-card .card-actions button:where(:not(.primary))', '.plan-card .card-actions button:where(:not(.primary))']) {
      expect(appCss).not.toContain(sel);
    }
  });
});
