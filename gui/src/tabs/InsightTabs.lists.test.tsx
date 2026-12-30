import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { setLanguage } from '../i18n';
import { BgTasksTab, LearnedSkillsTab, MemoryTab } from './InsightTabs';
import type { Connection } from '../connection';
import type { BgTaskRow } from '../projection';

setLanguage('en');

const at = (dayOffset: number, h: number, m: number, s: number): number => {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(h, m, s, 0);
  return d.getTime();
};

describe('InsightTabs 列表页:日期分组/搜索/右侧仅时分秒', () => {
  it('MemoryTab:按 modified 日期分组、右侧 HH:mm:ss、搜索过滤', async () => {
    const conn = {
      memoryList: vi.fn(async () => [
        { slug: 'm1', type: 'project', created: '', modified: new Date(at(0, 10, 11, 12)).toISOString(), description: '今日记忆', body: 'body-today' },
        { slug: 'm2', type: 'project', created: '', modified: new Date(at(-1, 8, 9, 10)).toISOString(), description: '昨日记忆', body: 'body-yesterday' },
      ]),
    } as unknown as Connection;
    const { container } = render(<MemoryTab conn={conn} root="/w" />);
    await waitFor(() => expect(screen.getByText('今日记忆')).toBeTruthy());
    expect(container.querySelectorAll('.sx-date-group')).toHaveLength(2);
    const times = [...container.querySelectorAll('.mem-date')].map((el) => el.textContent);
    expect(times).toEqual(['10:11:12', '08:09:10']);
    const input = screen.getByRole('textbox', { name: 'Search memories' });
    fireEvent.change(input, { target: { value: 'yesterday' } });
    expect(container.querySelectorAll('.mem-row')).toHaveLength(1);
    expect(container.textContent).toContain('昨日记忆');
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(container.textContent).toContain('No matching memories');
  });

  it('LearnedSkillsTab:按 createdMs 日期分组、右侧 HH:mm:ss、搜索过滤', async () => {
    const conn = {
      skillsGroups: vi.fn(async () => ({
        groups: [{
          source: 'learned' as const,
          skills: [
            { id: 'skill-a', description: 'Alpha skill', createdMs: at(0, 10, 1, 2), body: 'alpha body' },
            { id: 'skill-b', description: 'Beta skill', createdMs: at(-1, 7, 6, 5), body: 'beta body' },
          ],
        }],
      })),
    } as unknown as Connection;
    const { container } = render(<LearnedSkillsTab conn={conn} root="/w" />);
    await waitFor(() => expect(screen.getByText('skill-a')).toBeTruthy());
    expect(container.querySelectorAll('.sx-date-group')).toHaveLength(2);
    expect([...container.querySelectorAll('.mem-date')].map((el) => el.textContent)).toEqual(['10:01:02', '07:06:05']);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search learned skills' }), { target: { value: 'Beta' } });
    expect(container.querySelectorAll('.mem-row')).toHaveLength(1);
    expect(container.textContent).toContain('skill-b');
  });

  it('BgTasksTab:按 startedAt 日期分组、右侧保留耗时+时分秒、搜索过滤', () => {
    const rows: BgTaskRow[] = [
      { id: 'b1', kind: 'exec', label: 'echo hi', title: 'Build task', status: 'done', startedAt: at(0, 11, 22, 33), endedAt: at(0, 11, 23, 33) },
      { id: 'b2', kind: 'exec', label: 'npm test', title: 'Test task', status: 'failed', startedAt: at(-1, 6, 7, 8), endedAt: at(-1, 6, 8, 8) },
    ];
    const conn = { taskStop: vi.fn(() => Promise.resolve()) } as unknown as Connection;
    const { container } = render(<BgTasksTab conn={conn} sessionId="s1" rows={rows} />);
    expect(container.querySelectorAll('.sx-date-group')).toHaveLength(2);
    expect([...container.querySelectorAll('.todo-card-time')].map((el) => el.textContent)).toEqual(['11:22:33', '06:07:08']);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search background tasks' }), { target: { value: 'Test' } });
    expect(container.querySelectorAll('.tb-card')).toHaveLength(1);
    expect(container.textContent).toContain('Test task');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search background tasks' }), { target: { value: 'zzz' } });
    expect(container.textContent).toContain('No matching background tasks');
  });
});
