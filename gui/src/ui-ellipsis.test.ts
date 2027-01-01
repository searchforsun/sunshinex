import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * GUI 全源零 U+2026 省略号字符（2026-12-26 用户报障「省略号显示成中文居中三点」）：
 * U+2026 字形随界面字体回退——预设字体缺该字形时落 CJK 字体，渲染成全宽居中点（···）。
 * 用户可见省略号一律写 ASCII 三点「...」（基线对齐、跨字体确定），注释与显示串同口径，
 * 本守卫按源文件全量扫描零容忍。daemon→GUI 展示串（deployer 阶段/ask Other 项等）经
 * 词库渲染（renderNoticeText/renderNoticeProgress）覆盖。
 */
function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|css)$/.test(e)) out.push(p);
  }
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
});
