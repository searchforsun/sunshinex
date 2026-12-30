import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlansTab } from './PlansTab';
import type { Connection } from '../connection';

/** 计划页签直测(2026-11-04 用户裁定「每个一行计划,有生成时间,点击打开指定文件」):
 *  行=计划名+生成时间;点击 onOpenFile(计划文件原文,与计划卡卡头链接同通路);
 *  空清单=空态文案;拉取失败=错误行内示出不静默。 */

describe('PlansTab(计划页签 2026-11-04)', () => {
  it('每行=计划名+生成时间,点击 → onOpenFile(计划文件绝对路径)', async () => {
    const conn = {
      sessionPlans: vi.fn(() =>
        Promise.resolve({
          plans: [
            { name: '重构认证模块', path: 'D:/d/sessions/j1.plan.md', mtime: Date.now() - 60_000 },
            { name: '', path: 'D:/d/sessions/j2.plan.md', mtime: 0 },
          ],
        }),
      ),
    } as unknown as Connection;
    const onOpenFile = vi.fn();
    render(<PlansTab conn={conn} sessionId="s1" onOpenFile={onOpenFile} />);
    await waitFor(() => expect(screen.getByText('重构认证模块')).toBeTruthy());
    // 空 name 行回落「未命名计划」文案(首行缺失=坏档兜底)
    expect(screen.getByText(/Untitled plan|未命名计划/)).toBeTruthy();
    fireEvent.click(screen.getByText('重构认证模块'));
    expect(onOpenFile).toHaveBeenCalledWith('D:/d/sessions/j1.plan.md');
    expect(conn.sessionPlans).toHaveBeenCalledWith('s1');
  });

  it('空清单=空态文案;拉取失败=错误行内示出不静默', async () => {
    const empty = { sessionPlans: vi.fn(() => Promise.resolve({ plans: [] })) } as unknown as Connection;
    render(<PlansTab conn={empty} sessionId="s1" onOpenFile={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/No plans yet|还没有计划/)).toBeTruthy());
    const boom = { sessionPlans: vi.fn(() => Promise.reject(new Error('plan list boom'))) } as unknown as Connection;
    render(<PlansTab conn={boom} sessionId="s1" onOpenFile={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('plan list boom')).toBeTruthy());
  });
});


describe('PlansTab 日期分组/搜索/时间列', () => {
  it('按 mtime 日期分组、右侧仅 HH:mm:ss、顶部搜索过滤', async () => {
    const at = (dayOffset: number, h: number, m: number, sec: number): number => {
      const d = new Date();
      d.setDate(d.getDate() + dayOffset);
      d.setHours(h, m, sec, 0);
      return d.getTime();
    };
    const conn = {
      sessionPlans: vi.fn(() => Promise.resolve({
        plans: [
          { name: '重构认证模块', path: 'D:/d/sessions/j1.plan.md', mtime: at(0, 10, 11, 12) },
          { name: '旧计划', path: 'D:/d/sessions/j2.plan.md', mtime: at(-1, 8, 9, 10) },
          { name: '未知时刻计划', path: 'D:/d/sessions/j3.plan.md', mtime: 0 },
        ],
      })),
    } as unknown as Connection;
    const { container } = render(<PlansTab conn={conn} sessionId="s1" onOpenFile={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('重构认证模块')).toBeTruthy());
    expect(container.querySelectorAll('.sx-date-group')).toHaveLength(3);
    expect([...container.querySelectorAll('.mem-date')].map((el) => el.textContent)).toEqual(['10:11:12', '08:09:10', '--:--:--']);
    const input = container.querySelector('input[aria-label="Search plans"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '旧计划' } });
    expect(container.querySelectorAll('.mem-row')).toHaveLength(1);
    expect(container.textContent).toContain('旧计划');
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(container.textContent).toMatch(/No matching plans|无匹配计划/);
  });
});
