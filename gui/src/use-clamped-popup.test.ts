import { describe, it, expect } from 'vitest';
import { clampedPopupMaxHeight, clampedPopupShift, clampedPopupWidth } from './use-clamped-popup';

/** 底部三弹层动态收口纯函数（2026-12-11 用户裁定「动态调整左右位置和宽度,不是调覆盖关系」）：
 *  宽度在可用边界内取小并保底，位置按左右越界平移收回。 */

describe('use-clamped-popup(底部三弹层宽度/位置收口)', () => {
  it('宽度:首选与可用取小,两侧留白,保底 160', () => {
    expect(clampedPopupWidth(270, 800)).toBe(270);
    expect(clampedPopupWidth(270, 260)).toBe(244); // 260-8*2
    expect(clampedPopupWidth(270, 100)).toBe(160); // 保底可读宽
  });

  it('位置:左越界右移、右越界左移、界内零位移', () => {
    expect(clampedPopupShift(-20, 250, 0, 800)).toBe(28); // 0+8-(-20)
    expect(clampedPopupShift(600, 870, 0, 800)).toBe(-78); // 800-8-870
    expect(clampedPopupShift(100, 370, 0, 800)).toBe(0);
  });

  it('上开弹层高度:底边到边界顶扣留白,封顶 320,不超出应用', () => {
    expect(clampedPopupMaxHeight(600, 0)).toBe(320); // 可用 592 > 320
    expect(clampedPopupMaxHeight(220, 0)).toBe(212); // 可用只有 220-8
    expect(clampedPopupMaxHeight(10, 0)).toBe(2); // 极小空间也不为负
    expect(clampedPopupMaxHeight(700, 0, 320, 8, 1.25)).toBe(320); // zoom 归一
    expect(clampedPopupMaxHeight(300, 0, 320, 8, 1.25)).toBe(232); // 240 - 8
  });
});
