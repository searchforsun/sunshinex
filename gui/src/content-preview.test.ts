import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const previewCss = fs.readFileSync(path.join(__dirname, 'content-preview.css'), 'utf8');
const appCss = fs.readFileSync(path.join(__dirname, 'app.css'), 'utf8');

describe('内容预览弹窗与 mermaid 预览层', () => {
  it('预览弹窗按内容定宽高，受应用视口约束并允许纵横滚动', () => {
    expect(previewCss).toMatch(/\.sx-preview-modal\s*\{[^}]*width:\s*max-content/);
    expect(previewCss).toMatch(/\.sx-preview-modal\s*\{[^}]*max-width:\s*calc\(\(100vw - 48px\) \/ var\(--ui-zoom, 1\)\)/);
    expect(previewCss).toMatch(/\.sx-preview-modal\s*\{[^}]*max-height:\s*calc\(\(100vh - 48px\) \/ var\(--ui-zoom, 1\)\)/);
    expect(previewCss).toMatch(/\.sx-preview-body\s*\{[^}]*overflow:\s*auto/);
    expect(previewCss).toMatch(/\.sx-preview-code\s*\{[^}]*white-space:\s*pre;/);
    expect(previewCss).toMatch(/\.sx-preview-code\.wrap\s*\{[^}]*white-space:\s*pre-wrap/);
  });

  it('mermaid 预览浮层在最顶层之上，且图内背景透明由铺满的容器底色承担', () => {
    const m = /\.mermaid-lightbox\s*\{[^}]*z-index:\s*(\d+)/.exec(appCss);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(120);
    expect(appCss).toMatch(/\.mermaid-lightbox-body\s*\{[^}]*background:\s*var\(--surface-code\)/);
    expect(appCss).toMatch(/\.mermaid-lb-pan \.mermaid-svg\s*\{[^}]*background:\s*transparent !important/);
    expect(appCss).toMatch(/\.mermaid-lb-pan \.mermaid-svg\s*\{[^}]*border:\s*none !important/);
    expect(appCss).toMatch(/\.mermaid-lb-pan \.mermaid-svg\s*\{[^}]*border-radius:\s*0 !important/);
    expect(appCss).toMatch(/\.mermaid-lb-pan \.mermaid-svg svg\s*\{[^}]*background:\s*transparent !important/);
    expect(appCss).toMatch(/\.mermaid-svg\s*\{[^}]*border:\s*1px solid var\(--border\)/);
    expect(appCss).toMatch(/\.mermaid-svg svg\s*\{[^}]*background:\s*transparent !important/);
  });

  it('代码/表格边线一致；表格操作钮位于表格上方右上角；弹窗表格对齐正文且支持 code', () => {
    expect(appCss).toMatch(/\.code-block\s*\{[^}]*border:\s*1px solid var\(--border\)/);
    expect(previewCss).toMatch(/\.table-actions\s*\{[^}]*justify-content:\s*flex-end/);
    expect(previewCss).toMatch(/\.sx-preview-table th\s*\{[^}]*background:\s*transparent/);
    expect(previewCss).toContain('.sx-preview-table :not(pre) > code');
    expect(previewCss).not.toMatch(/\.sx-preview-table th,\s*\.sx-preview-table td\s*\{[^}]*border-right/);
  });

  it('三栏分隔线收口：主面/侧栏去掉四周包裹线与圆角，仅保留 1px 灰色竖向分隔线', () => {
    expect(appCss).toContain('.sx-shell > .sx-menu { border-right: 1px solid var(--border); }');
    expect(appCss).toContain('.sx-shell > .sx-main { border: none; border-right: 1px solid var(--border); border-radius: 0; }');
    expect(appCss).toContain('.sx-shell > .sx-sidebar { border: none; border-radius: 0; }');
    expect(appCss).toContain('.sx-settings-overlay .sx-menu.sx-settings-menu { border-right: 1px solid var(--border); border-radius: 0; }');
    expect(appCss).toContain('.sx-settings-overlay .sx-main.sx-settings-main { border: none; border-radius: 0; }');
  });
});
