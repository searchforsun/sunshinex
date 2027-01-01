import { describe, expect, it } from 'vitest';
import { TAB_CUT_FADE_MAX, markTitleCut } from './cut-fade';

function fakeEl(scrollWidth: number, clientWidth: number): { el: HTMLElement; props: Map<string, string>; attrs: Map<string, string> } {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const el = {
    scrollWidth,
    clientWidth,
    style: {
      setProperty: (k: string, v: string) => props.set(k, v),
      removeProperty: (k: string) => props.delete(k),
    },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
  } as unknown as HTMLElement;
  return { el, props, attrs };
}

describe('页签标题隐现打点（窄页签按溢出量收窄 fade）', () => {
  it('未溢出不挂 data-cut 且清 --cut-fade', () => {
    const { el, props, attrs } = fakeEl(100, 110);
    markTitleCut(el, TAB_CUT_FADE_MAX);
    expect(attrs.has('data-cut')).toBe(false);
    expect(props.has('--cut-fade')).toBe(false);
  });

  it('轻微溢出只渐隐少量像素（不再整字吃光）；大溢出封顶 6px', () => {
    const slight = fakeEl(103, 100);
    markTitleCut(slight.el, TAB_CUT_FADE_MAX);
    expect(slight.attrs.has('data-cut')).toBe(true);
    expect(slight.props.get('--cut-fade')).toBe('4px');
    const heavy = fakeEl(140, 100);
    markTitleCut(heavy.el, TAB_CUT_FADE_MAX);
    expect(heavy.props.get('--cut-fade')).toBe('6px');
  });
});
