import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ArtifactsTab } from './Artifacts';
import type { ArtifactRow } from '../artifacts';
import type { Connection } from '../connection';

const at = (d: Date, h: number, m: number, s: number): number => {
  const x = new Date(d);
  x.setHours(h, m, s, 0);
  return x.getTime();
};
const dayOffset = (n: number): Date => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

describe('ArtifactsTab 产物库分组/搜索', () => {
  it('按日期分组(今天/昨天/未知日期),顶部搜索过滤,卡片不显示具体时间', async () => {
    const rows: ArtifactRow[] = [
      { kind: 'file', path: 'docs/report.md', source: 'tool', title: '日报', runSeq: 3, endedTs: at(dayOffset(0), 10, 11, 12) },
      { kind: 'url', url: 'https://demo.test', source: 'tool', runSeq: 2, endedTs: at(dayOffset(-1), 9, 8, 7) },
      { kind: 'command', command: 'npm test', source: 'tool', runSeq: 1 },
    ];
    const conn = { artifacts: vi.fn(async () => ({ items: rows })) } as unknown as Connection;
    const { container } = render(<ArtifactsTab conn={conn} sessionId="s1" root="/w" />);
    await waitFor(() => expect(container.querySelectorAll('.sx-date-group')).toHaveLength(3));
    const headings = [...container.querySelectorAll('.sx-date-group .sx-date-heading')].map((el) => el.textContent);
    expect(headings[0]).toMatch(/Today|今天/);
    expect(headings[1]).toMatch(/Yesterday|昨天/);
    expect(headings[2]).toMatch(/Undated|未标注日期/);
    expect(container.querySelectorAll('.sx-artifacts-card')).toHaveLength(3);
    // 每行不再显示具体时间列
    expect(container.querySelector('.todo-card-time')).toBeNull();
    expect(container.querySelector('.mem-date')).toBeNull();
    const input = screen.getByRole('textbox', { name: /Search artifacts|搜索产物/ }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'report' } });
    expect(container.querySelectorAll('.sx-artifacts-card')).toHaveLength(1);
    expect(container.textContent).toContain('report.md');
    fireEvent.change(input, { target: { value: 'no-such' } });
    expect(container.textContent).toMatch(/No matching artifacts|无匹配产物/);
  });

  it('顶部一行:刷新钮 + 搜索框同排;点击刷新重拉产物', async () => {
    const conn = { artifacts: vi.fn(async () => ({ items: [] as ArtifactRow[] })) } as unknown as Connection;
    const { container } = render(<ArtifactsTab conn={conn} sessionId="s1" root="/w" />);
    await waitFor(() => expect(conn.artifacts).toHaveBeenCalledTimes(1));
    const bar = container.querySelector('.insight-bar')!;
    expect(bar).not.toBeNull();
    expect(bar.querySelector('button[aria-label="refresh"]')).not.toBeNull();
    expect(bar.querySelector('input[aria-label="Search artifacts"]')).not.toBeNull();
    fireEvent.click(bar.querySelector('button[aria-label="refresh"]')!);
    await waitFor(() => expect(conn.artifacts).toHaveBeenCalledTimes(2), { timeout: 1500 });
  });
});
