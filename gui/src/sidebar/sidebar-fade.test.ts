import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sideScrollFadeOf } from './project-menu-util';

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const rules = (selectorWithBrace: string): string[] => {
  const out: string[] = [];
  let from = 0;
  while (true) {
    const i = css.indexOf(selectorWithBrace, from);
    if (i < 0) break;
    const open = i + selectorWithBrace.length - 1;
    const close = css.indexOf('}', open + 1);
    if (close < 0) throw new Error(`malformed rule: ${selectorWithBrace}`);
    out.push(css.slice(open + 1, close));
    from = close + 1;
  }
  expect(out.length, `selector not found: ${selectorWithBrace}`).toBeGreaterThan(0);
  return out;
};

describe('左栏滚动区上下缘渐隐 + 右栏页签隐现对齐会话名', () => {
  it('sideScrollFadeOf:不可滚恒不显;可滚到顶仅底部渐隐;中段上下都显;到底仅顶部渐隐', () => {
    expect(sideScrollFadeOf({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 })).toEqual({ top: false, bottom: false });
    expect(sideScrollFadeOf({ scrollTop: 0, clientHeight: 300, scrollHeight: 600 })).toEqual({ top: false, bottom: true });
    expect(sideScrollFadeOf({ scrollTop: 120, clientHeight: 300, scrollHeight: 600 })).toEqual({ top: true, bottom: true });
    expect(sideScrollFadeOf({ scrollTop: 300, clientHeight: 300, scrollHeight: 600 })).toEqual({ top: true, bottom: false });
  });

  it('滚动区上下缘渐隐：data-fade-top/bottom 挂 mask-image 渐隐（不铺实色底，透明背景同样成立）', () => {
    expect(rules('.sx-side-scroll[data-fade-top] {')[0]).toContain('linear-gradient(to bottom, transparent, #000 18px)');
    expect(rules('.sx-side-scroll[data-fade-bottom] {')[0]).toContain('linear-gradient(to top, transparent, #000 18px)');
    const both = rules('.sx-side-scroll[data-fade-top][data-fade-bottom] {')[0]!;
    expect(both).toContain('calc(100% - 18px)');
    expect(css).not.toContain('.sx-side-scroll-wrap');
  });

  it('右栏页签标题右缘渐隐与会话名称共用同一 12px mask(data-cut 溢出才挂);页签最小宽 104 防零宽吃光文字', () => {
    expect(rules('.sx-tabstrip .sx-tab {')[0]).toContain('min-width: 104px');
    const shared = rules('.sx-ws-name[data-cut], .sx-session-row .session-summary[data-cut], .sx-tab .sx-tab-title[data-cut] {')[0]!;
    expect(shared).toContain('-webkit-mask-image: linear-gradient(90deg, #000 calc(100% - var(--cut-fade, 12px)), transparent)');
    expect(shared).toContain('mask-image: linear-gradient(90deg, #000 calc(100% - var(--cut-fade, 12px)), transparent)');
    expect(css).not.toContain('.sx-tab .sx-tab-title[data-cut] { -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 14px)');
  });
});
