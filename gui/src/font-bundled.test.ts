import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FONT_PRESET_CHOICES, presetVars } from './font-preset';
import { CODE_FONT_PRESETS } from './code-font';

/**
 * 预设字族全覆盖守卫：下拉里每个内置族都必须在 app.css 有 @font-face，否则就是「选了没效果」
 * （2026-12-25 用户报障「gui 主题有些字体类型没有作用」）。平台/CJK 专属族经 systemProbes
 * 探测本机安装，不在内置覆盖范围内。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
const declared = new Set(
  [...css.matchAll(/@font-face\s*\{[^}]*font-family:\s*'([^']+)'/g)].map((m) => m[1]),
);
const firstFamily = (stack: string): string => stack.trim().split(',')[0]!.trim().replace(/^['"]|['"]$/g, '');
const GENERIC_UI: ReadonlySet<string> = new Set(['default', 'serif', 'system-mono-ui']);

describe('字体预设全量内置守卫', () => {
  it('界面预设：非探测项首字族均有内置 @font-face', () => {
    for (const c of FONT_PRESET_CHOICES) {
      if (c.systemProbes !== undefined || GENERIC_UI.has(c.v)) continue;
      const stack = presetVars(c.v)['--font-ui'];
      expect(stack, c.v).toBeTruthy();
      const family = firstFamily(stack!);
      expect(declared.has(family), `${c.v} 首字族 ${family} 缺 @font-face`).toBe(true);
    }
  });

  it('代码预设：非探测项首字族均有内置 @font-face', () => {
    for (const p of CODE_FONT_PRESETS) {
      if (p.systemProbes !== undefined || p.id === 'system-mono') continue;
      const family = firstFamily(p.family);
      expect(declared.has(family), `${p.id} 首字族 ${family} 缺 @font-face`).toBe(true);
    }
  });

  it('行业热门新增项在位（Mona Sans / Google Sans Code）', () => {
    expect(declared.has('Mona Sans')).toBe(true);
    expect(declared.has('Google Sans Code')).toBe(true);
    expect(FONT_PRESET_CHOICES.some((p) => p.v === 'mona-sans')).toBe(true);
    expect(CODE_FONT_PRESETS.some((p) => p.id === 'google-sans-code')).toBe(true);
  });
});
