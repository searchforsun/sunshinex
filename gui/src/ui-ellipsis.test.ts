import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import en from '../../src/i18n/locales/en';
import zh from '../../src/i18n/locales/zh';

/**
 * GUI 全源零 U+2026 省略号字符（2026-12-26 用户报障「省略号显示成中文居中三点」）：
 * U+2026 字形随界面字体回退——预设字体缺该字形时落 CJK 字体，渲染成全宽居中点（···）。
 * 用户可见省略号一律写 ASCII 三点「...」（基线对齐、跨字体确定），注释与显示串同口径，
 * 本守卫按源文件全量扫描零容忍。daemon→GUI 展示串（deployer 阶段/ask Other 项等）经
 * 词库渲染（renderNoticeText/renderNoticeProgress）覆盖，故词库值另设同口径守卫：
 * 除 `tui.*`（TUI 终端面，终端字体可承载 U+2026，保留该字符）外全部词条值零 U+2026。
 */
function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|css)$/.test(e)) out.push(p);
  }
}

/** 词库条目值可能是 string、composite {text, description} 或复数形态 {other, ...}——全部字符串叶拼入检查 */
function localeTexts(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).filter((v): v is string => typeof v === 'string');
  }
  return [];
}

describe('GUI 源零 U+2026 省略号字符', () => {
  it('gui/src 下 ts/tsx/css 零省略号字符（一律 ASCII ...）', () => {
    const files: string[] = [];
    walk(join(process.cwd(), 'src'), files);
    const hits: string[] = [];
    for (const f of files) {
      const s = readFileSync(f, 'utf8');
      if (s.includes('\u2026')) hits.push(f.replace(/\\/g, '/'));
    }
    expect(hits, `以下文件含 U+2026（写成 ASCII ...）: ${hits.join(', ')}`).toEqual([]);
  });

  it('词库 en/zh 值中键前缀非 tui. 的条目零 U+2026 省略号字符（tui.* 终端面豁免）', () => {
    const hits: string[] = [];
    for (const [locale, table] of [['en', en], ['zh', zh]] as const) {
      for (const [key, value] of Object.entries(table as Record<string, unknown>)) {
        if (key.startsWith('tui.')) continue;
        if (localeTexts(value).some((s) => s.includes('\u2026'))) hits.push(`${locale}:${key}`);
      }
    }
    expect(hits, `以下词库值含 U+2026（写成 ASCII ...）: ${hits.join(', ')}`).toEqual([]);
  });
});
