import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 高倍率弹窗视口收口 (2026-12-22 用户实测「高倍率下远程控制弹窗超过视口」):
 * 根 zoom 下 vw/vh 会随根 zoom 再放大——弹窗尺寸必须除 --ui-zoom 并再按 100vw/100vh 封顶，
 * 避免固定 px/视口单位在放大后把弹窗顶出应用窗口。
 */
function rulesOf(file: string): Array<{ sel: string; body: string }> {
  const css = readFileSync(resolve(process.cwd(), file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Array<{ sel: string; body: string }> = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    rules.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
  }
  return rules;
}
const bodyOf = (rules: Array<{ sel: string; body: string }>, sel: string): string =>
  rules
    .filter((r) => r.sel === sel || r.sel.split(',').some((part) => part.trim() === sel))
    .map((r) => r.body)
    .join(';');

describe('高倍率弹窗不超出视口', () => {
  const app = rulesOf('src/app.css');

  it('.sx-editor-modal 宽高按 --ui-zoom 归一并视口封顶', () => {
    const body = bodyOf(app, '.sx-editor-modal');
    expect(body).toContain('calc(52vw / var(--ui-zoom, 1))');
    expect(body).toContain('calc(88vh / var(--ui-zoom, 1))');
    expect(body).toContain('calc((100vh - 32px) / var(--ui-zoom, 1))');
    expect(body).toContain('calc((100vw - 32px) / var(--ui-zoom, 1))');
  });

  it('.sx-mobile-expose 远程访问弹窗宽高归一封顶', () => {
    const body = bodyOf(app, '.sx-mobile-expose');
    expect(body).toContain('calc(52vw / var(--ui-zoom, 1))');
    expect(body).toContain('calc(88vh / var(--ui-zoom, 1))');
    expect(body).toContain('calc((100vw - 32px) / var(--ui-zoom, 1))');
  });

  it('.sx-channel-add 同高弹窗高度归一', () => {
    expect(bodyOf(app, '.sx-editor-modal.sx-channel-add')).toContain('calc(88vh / var(--ui-zoom, 1))');
  });

  it('.sx-turn-confirm 确认弹窗宽度归一', () => {
    const body = bodyOf(app, '.sx-turn-confirm');
    expect(body).toContain('calc(90vw / var(--ui-zoom, 1))');
    expect(body).toContain('calc((100vw - 32px) / var(--ui-zoom, 1))');
  });

  it('自定义域名配置弹窗（expose-gate.css）宽度归一', () => {
    const expose = rulesOf('src/expose-gate.css');
    const body = bodyOf(expose, '.sx-expose-custom-pop');
    expect(body).toContain('calc(94vw / var(--ui-zoom, 1))');
    expect(body).toContain('calc((100vw - 32px) / var(--ui-zoom, 1))');
  });
});
