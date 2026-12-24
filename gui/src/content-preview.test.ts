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
    expect(appCss).toMatch(/\.mermaid-lb-pan \.mermaid-svg svg\s*\{[^}]*background:\s*transparent !important/);
  });
});
