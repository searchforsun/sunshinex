import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** 轮尾文件改动行宽度策略回归(2026-12-24 用户裁定):
 *  顺序=文件名→目录→±;空间不足时目录先省略,目录耗尽后才缩文件名,± 恒显。 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const bodyOf = (sel: string): string => {
  const i = css.indexOf(`${sel} {`);
  expect(i, `selector not found: ${sel}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', i);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
};
const shrinkOf = (body: string): number => {
  const m = /flex:\s*[\d.]+\s+([\d.]+)/.exec(body);
  expect(m, `flex shrink not found in: ${body}`).not.toBeNull();
  return Number(m![1]);
};

describe('轮尾文件改动行宽度策略', () => {
  it('目录先缩空、文件名随后缩:目录 flex-shrink 远大于文件名', () => {
    const dir = bodyOf('.run-changes-dir');
    const name = bodyOf('.run-changes-name');
    expect(shrinkOf(dir)).toBeGreaterThan(shrinkOf(name));
    expect(dir).toContain('min-width: 0');
    expect(dir).toContain('text-overflow: ellipsis');
    expect(name).toContain('min-width: 0');
    expect(name).toContain('text-overflow: ellipsis');
  });

  it('± 统计不可收缩,恒显', () => {
    expect(bodyOf('.run-changes-row .run-changes-stat')).toContain('flex: none');
  });
});
