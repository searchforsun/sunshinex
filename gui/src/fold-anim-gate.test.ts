import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 段头/聚合头淡入与折叠段收合的动画闸(app.css 静态锚):
 * ① 段头(.concise-fold)与聚合头计数(.tool-group-label)的淡入/pop 动画只认 data-enter——
 *    虚拟窗重挂是全新 DOM,无闸动画每次重挂都重放 0.18s 透明→1,快滚上翻时视口顶
 *    100-200ms 空白=「滚动到顶部白屏一瞬」(实机帧级复现:白带帧与 anims=1 op=0 逐帧对齐);
 * ② 折叠段收合侧 opacity 过渡延迟一个高度时长——收合中盒子还占高,透明先走=该区域
 *    提前变背景色(运行收尾段折叠时正文上方一瞬空白)。
 * jsdom 无布局无动画,行为面不可断言;此处锁选择器形态(规则↔锚点对照见 docs/agents/RULE-ANCHORS.md)。
 * 决策背景:RO 热路径禁动画探测(getAnimations 子树遍历+样式冲刷,真实长会话每次布局变更
 * 全树扫一遍=整应用冻结,实机报障回退);run 收束白屏走 data-instant 瞬时收合根治,不靠探测。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8'); // vitest root=gui 工作区根

/** 单行规则体:从 `选择器 {` 起到配对 `}`(app.css 规则普遍单行,取行即取体) */
const rule = (selector: string): string => {
  const i = css.indexOf(selector);
  expect(i, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', i);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
};

describe('段头/聚合头淡入动画闸与折叠段收合透明度', () => {
  it('concise-fold 基础规则不带 animation;淡入只挂在 data-enter 闸下', () => {
    expect(rule('.concise-fold {')).not.toContain('animation:');
    const gated = rule('.chat .chat-unit[data-enter] .concise-fold {');
    expect(gated).toContain('animation: concise-fold-in');
  });

  it('tool-group-label 基础规则不带 animation;计数 pop 只挂在 data-enter 闸下', () => {
    expect(rule('.tool-group-label {')).not.toContain('animation:');
    expect(rule('.chat .chat-unit[data-enter] .tool-group-label {')).toContain('animation: tool-count-pop');
  });

  it('seg-collapse 收合侧 opacity 过渡带高度时长的 delay;展开侧无 delay(展开随高度立即淡入)', () => {
    expect(rule('.seg-collapse {')).toContain('opacity var(--dur-relaxed) var(--ease-enter) var(--dur-relaxed)');
    expect(rule('.seg-collapse.open {')).toContain('opacity var(--dur-relaxed) var(--ease-enter), visibility');
  });

  it('run 收束自动收合瞬时完成:data-instant 关掉过渡(收合动画窗口=视口顶露空盒白屏数帧)', () => {
    expect(rule('.seg-collapse[data-instant] {')).toBe(' transition: none; ');
  });
});
