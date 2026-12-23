import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 变更统计 ± 数字跟随正文 UI 字体(--font-ui):顶栏总改动 pill、轮尾改动条、审查文件行、
 * 工具行写文件计数四处统计点统一;diff 代码正文/文件路径等代码面仍保留等宽。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  sel: m[1].trim().replace(/\s+/g, ' '),
  body: m[2],
}));
const bodyOf = (sel: string): string =>
  rules
    .filter((r) => r.sel === sel || r.sel.split(',').some((part) => part.trim() === sel))
    .map((r) => r.body)
    .join(';');

describe('变更统计 ± 数字字体', () => {
  it.each(['.sx-change-stat', '.run-changes-stat', '.tool-stat', '.chat-changes-total'])('%s 使用正文 UI 字体(--font-ui)', (sel) => {
    const body = bodyOf(sel);
    expect(body, `规则缺失: ${sel}`).not.toBe('');
    expect(body).not.toContain('var(--font-mono');
    expect(body).toContain('var(--font-ui)');
  });
});
