import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { groupByDate, matchesQuery, parseStampMs } from './time-list';
import { timeStampMs } from '../ui-util';

const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0): number => new Date(y, m - 1, d, h, min, s).getTime();

describe('time-list 日期分组/搜索/时间格式', () => {
  it('groupByDate:今天/昨天/具体日期/未标注日期分组,组内按时间倒序,空时标置尾', () => {
    const now = at(2026, 12, 30, 12, 0, 0);
    const items = [
      { id: 'today-late', ts: at(2026, 12, 30, 11, 30, 45) },
      { id: 'today-early', ts: at(2026, 12, 30, 0, 1, 2) },
      { id: 'yesterday', ts: at(2026, 12, 29, 23, 59, 59) },
      { id: 'old-1', ts: at(2026, 11, 20, 8, 0, 0) },
      { id: 'old-2', ts: at(2026, 11, 20, 9, 0, 0) },
      { id: 'undated', ts: 0 },
    ];
    const groups = groupByDate(items, (x) => x.ts, now);
    expect(groups.map((g) => g.key)).toEqual(['2026-12-30', '2026-12-29', '2026-11-20', 'undated']);
    expect(groups[0]!.label).toMatch(/Today|今天/);
    expect(groups[1]!.label).toMatch(/Yesterday|昨天/);
    expect(groups[2]!.label).toBe('2026-11-20');
    expect(groups[3]!.label).toMatch(/Undated|未标注日期/);
    expect(groups[0]!.items.map((x) => x.id)).toEqual(['today-late', 'today-early']);
    expect(groups[2]!.items.map((x) => x.id)).toEqual(['old-2', 'old-1']);
    expect(groups[3]!.items.map((x) => x.id)).toEqual(['undated']);
  });

  it('parseStampMs:数字/YYYY-MM-DD 本地日/ISO/非法值', () => {
    const localDay = at(2026, 10, 1, 0, 0, 0);
    expect(parseStampMs(at(2026, 10, 1, 9, 5, 7))).toBe(at(2026, 10, 1, 9, 5, 7));
    expect(parseStampMs('2026-10-01')).toBe(localDay);
    expect(parseStampMs('2026-10-01T12:00:00Z')).toBe(Date.parse('2026-10-01T12:00:00Z'));
    expect(parseStampMs('bad')).toBe(0);
    expect(parseStampMs(null)).toBe(0);
    expect(parseStampMs(0)).toBe(0);
  });

  it('timeStampMs:本地 HH:mm:ss,缺失回退', () => {
    expect(timeStampMs(at(2026, 12, 30, 9, 5, 7))).toBe('09:05:07');
    expect(timeStampMs(0)).toBe('--:--:--');
    expect(timeStampMs(Number.NaN)).toBe('--:--:--');
  });

  it('matchesQuery:大小写不敏感、多词全命中、空查询恒真', () => {
    expect(matchesQuery('', [])).toBe(true);
    expect(matchesQuery('  Report MD ', ['docs/report.md', 'Document'])).toBe(true);
    expect(matchesQuery('report missing', ['docs/report.md'])).toBe(false);
    expect(matchesQuery('PLAN', ['plan'])).toBe(true);
  });

  it('共享宽度/分组/搜索样式:统一最大宽度 960 居中,单列页签不强制多列', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
    expect(css).toContain('--tab-content-max: 960px;');
    expect(css).toContain('.insight-tab { display: flex; flex-direction: column; gap: 8px; height: 100%; padding: 12px max(8px, calc((100% - var(--tab-content-max)) / 2)); overflow: auto; }');
    expect(css).toContain('.sx-date-heading {');
    expect(css).toContain('.sx-date-items { display: flex; flex-direction: column;');
    expect(css).toContain('.sx-list-search .sx-search-input-wrap { flex: 1 1 auto; min-width: 0; height: var(--sidebar-search-h);');
    expect(css).toContain('.sx-list-search { flex: 1 1 auto; min-width: 0; margin: 0; }');
    expect(css).toContain('.insight-bar { display: flex; align-items: center; gap: 6px; flex: none; }');
    expect(css).toContain('--sidebar-search-h: 36px;');
    expect(css).toContain('.sx-group-search-bar .sx-search-input-wrap { flex: 1; min-width: 0; height: var(--sidebar-search-h);');
    expect(css).toContain('.sx-group-search-bar { flex: none; display: flex; align-items: center; padding: 12px max(8px, calc((100% - var(--tab-content-max)) / 2)) 8px; }');
    expect(css).toContain('.sx-group-search .sx-search-modal-list { flex: 1; padding: 0 max(6px, calc((100% - var(--tab-content-max)) / 2)) 8px; }');
    expect(css).toContain('.sx-artifacts-page { height: 100%; overflow-y: auto; padding: 12px max(8px, calc((100% - var(--tab-content-max)) / 2));');
    expect(css).toContain('grid-template-columns: repeat(auto-fill, minmax(min(100%, max(320px, calc(50% - 5px))), 1fr));');
  });
});
