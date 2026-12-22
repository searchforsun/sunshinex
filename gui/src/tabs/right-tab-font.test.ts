import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 右侧页签元信息字体跟随全局界面字族 (2026-12-22 用户裁定「数字/时间被当成代码字体」)：
 * 时间戳、进度计数、时长、记忆日期一律走 --font-ui + tabular-nums；命令/代码/输出面仍留 --font-mono。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

interface Rule {
  readonly sel: string;
  readonly body: string;
}
const rules: Rule[] = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  rules.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
}
const bodyOf = (sel: string): string =>
  rules
    .filter((r) => r.sel === sel || r.sel.split(',').some((part) => part.trim() === sel))
    .map((r) => r.body)
    .join(';');

const RIGHT_TAB_META = ['.todo-card-time', '.todo-card-count', '.bg-dur', '.mem-date'];

describe('右侧页签元信息字体跟随全局界面字族', () => {
  it.each(RIGHT_TAB_META)('%s 走 --font-ui + tabular-nums,不写死等宽', (sel) => {
    const body = bodyOf(sel);
    expect(body, `规则缺失: ${sel}`).not.toBe('');
    expect(body).toContain('var(--font-ui)');
    expect(body).not.toContain('var(--font-mono)');
    expect(body).toContain('tabular-nums');
  });

  it('代码/命令面仍保留等宽(边界不误伤)', () => {
    expect(bodyOf('.bg-cmd-text')).toContain('var(--font-mono)');
    expect(bodyOf('.mem-body-md code')).toContain('var(--font-mono)');
  });
});
