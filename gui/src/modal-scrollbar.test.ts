import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 全局弹窗纵向滚动条贴外缘 + 出现时不横推内容(app.css 静态锚):
 * ① 滚动面铺满弹窗内宽(EditorModal 内距从 body 下放到 fields;Search 弹窗横向内距下放给子件/列表),
 *    滚动条落弹窗/卡片外缘而非 padding 内侧;
 * ② 滚动面统一 scrollbar-gutter: stable 恒预留 5px 槽;右侧 padding 相应减 5px(20→15、22→17、14→9),
 *    使内容左右缘与滚动条未出现时完全一致——条出现/消失零横向位移。
 * jsdom 无布局,此处锁 CSS 规则形态(规则↔锚点对照见 docs/agents/RULE-ANCHORS.md)。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 取某选择器(含尾 `{`)的全部规则体(去注释后按精确选择器文本向后配对花括号) */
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

describe('弹窗纵向滚动条贴外缘与内容零位移', () => {
  it('EditorModal:fields 铺满弹窗宽(内距内移),滚动条贴外缘且恒留槽', () => {
    const body = rules('form.sx-editor-modal-body {')[0]!;
    expect(body).toContain('padding: 0');
    expect(body).toContain('gap: 0');
    const fields = rules('form.sx-editor-modal-body > .sx-editor-modal-fields {')[0]!;
    expect(fields).toContain('padding: 18px 15px 18px 20px');
    expect(fields).toContain('overflow-x: hidden');
    expect(fields).toContain('scrollbar-gutter: stable');
  });

  it('EditorModal:动作条不再用负 margin 抵消 body 内衬(通栏贴底)', () => {
    const actions = rules('.sx-editor-modal-actions {').find((r) => r.includes('padding: 10px 22px 16px'))!;
    expect(actions, 'actions with footer padding not found').toBeDefined();
    expect(actions).toContain('margin: 4px 0 0');
    expect(actions).not.toContain('-20px');
  });

  it('modal-body 弹窗:贴边滚动 + stable gutter(右内距扣 5px 保持内容左右等距)', () => {
    expect(rules('.modal-body {').some((r) => r.includes('scrollbar-gutter: stable'))).toBe(true);
    expect(rules('.modal-body {').some((r) => r.includes('padding: 20px 17px 20px 22px'))).toBe(true);
  });

  it('技能预览 / 大文本域预览 / 搜索弹窗列表:滚动条贴外缘且恒留槽', () => {
    const skill = rules('.sx-skill-preview-body {')[0]!;
    expect(skill).toContain('padding: 4px 15px 20px 20px');
    expect(skill).toContain('scrollbar-gutter: stable');

    const preview = rules('.sx-textarea-expand-preview {')[0]!;
    expect(preview).toContain('padding: 14px 15px 20px 20px');
    expect(preview).toContain('scrollbar-gutter: stable');

    expect(rules('.sx-search-modal {').some((r) => r.includes('padding: 12px 0'))).toBe(true);
    const searchList = rules('.sx-search-modal > .sx-search-modal-list {')[0]!;
    expect(searchList).toContain('padding: 0 15px 0 20px');
    expect(searchList).toContain('scrollbar-gutter: stable');
    expect(rules('.sx-search-modal .sx-search-cats {')[0]).toContain('margin: 0 22px');
  });

  it('筛选下拉/搜索弹窗:筛选头固定在上,纵向滚动条只属下方结果区(不越过搜索区上界)', () => {
    const filterPop = rules('.sx-dd-pop.sx-dd-filter-pop {')[0]!;
    expect(filterPop).toContain('max-height: 224px');
    expect(filterPop).toContain('overflow: hidden');
    const filterOpts = rules('.sx-dd-pop.sx-dd-filter-pop > .sx-dd-options {')[0]!;
    expect(filterOpts).toContain('overflow-y: auto');
    expect(filterOpts).toContain('scrollbar-gutter: stable');
    expect(rules('.sx-dd-filter {')[0]).not.toContain('position: sticky');
    const tabSearch = rules('.sx-tabsearch {')[0]!;
    expect(tabSearch).toContain('overflow: hidden');
    expect(tabSearch).toContain('display: flex');
    expect(rules('.sx-tabsearch-head {')[0]).not.toContain('position: sticky');
    const tabBody = rules('.sx-tabsearch-body {')[0]!;
    expect(tabBody).toContain('overflow-y: auto');
    expect(tabBody).toContain('scrollbar-gutter: stable');
  });

  it('远程访问/通道列表/目录列表/确认文件列表:滚动面均留槽不横推', () => {
    for (const r of rules('.sx-expose-channels-body {')) expect(r).toContain('scrollbar-gutter: stable');
    const mobile = rules('.sx-mobile-expose > .sx-editor-modal-body {').find((r) => r.includes('padding-right: 9px'))!;
    expect(mobile).toBeDefined();
    expect(mobile).toContain('scrollbar-gutter: stable');
    expect(rules('.dirpicker-list {')[0]).toContain('scrollbar-gutter: stable');
    expect(rules('.sx-turn-confirm-files {')[0]).toContain('scrollbar-gutter: stable');
  });
});
