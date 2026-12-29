import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { setLanguage } from '../i18n';
import { ArchiveSection, type ArchivedRow } from './archive-group';

// i18n 语言钉:断言走中文 aria 名(setup 缺省 en,T6 Archived.test 同款先例)
setLanguage('zh');

/** 归档会话层组件测(2026-10-21 用户裁定:归档层整替侧栏下侧,无独立分组头——组头由
 *  ProjectsSection 归档模式承载「归档会话」+X):行=标题(无题回落 id)+来源 slug 两行式;
 *  hover 动作 [撤销归档][红删除→「确认」morph];行点击上抛 onOpenSession;动作钮 stopPropagation */

const rows: ArchivedRow[] = [
  { id: 'a1', slug: 'p1', root: 'D:/w/p1', title: '已归档会话', updatedAt: 2, archivedAt: 20 },
  { id: 'a2', slug: 'p2', root: 'D:/w/p2', updatedAt: 1, archivedAt: 10 },
];

function renderSection(over: Partial<Parameters<typeof ArchiveSection>[0]> = {}): void {
  render(
    <ArchiveSection
      rows={rows}
      busy={false}
      onOpenSession={() => {}}
      onUnarchive={() => {}}
      onDelete={() => {}}
      {...over}
    />,
  );
}

describe('ArchiveSection 归档会话层(侧栏整替面)', () => {
  it('行渲染:标题+末次活动时间 / 来源项目(目录名 basename);加载中/空态占位', () => {
    renderSection();
    expect(screen.getByText('已归档会话')).toBeDefined();
    expect(document.querySelector('.sx-archive-time')?.textContent).not.toBe(''); // 末次活动时间格
    expect(screen.getByText('p1')).toBeDefined(); // root basename(用户裁定「项目使用文件名」)
    expect(screen.getByText('a2')).toBeDefined(); // 无题回落 id
    expect(screen.getByText('p2')).toBeDefined();
  });

  it('尾部分页:默认 10 条上限+「显示更多」步进放行,放完钮消失', () => {
    const many: ArchivedRow[] = Array.from({ length: 12 }, (_, i) => ({
      id: `k${i}`, slug: 'p1', root: 'D:/w/p1', title: `归档 ${i}`, updatedAt: 1000 - i, archivedAt: 1000 - i,
    }));
    renderSection({ rows: many });
    expect(screen.getByText('归档 0')).toBeDefined();
    expect(screen.getByText('归档 9')).toBeDefined();
    expect(screen.queryByText('归档 10')).toBeNull(); // 上限 10
    expect(screen.getByRole('button', { name: '显示更多' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: '显示更多' }));
    expect(screen.getByText('归档 11')).toBeDefined(); // 步进 10 全放行
    expect(screen.queryByRole('button', { name: '显示更多' })).toBeNull();
  });

  it('行点击上抛 onOpenSession(root, journalId, updatedAt);动作钮 stopPropagation 不触发', () => {
    const onOpenSession = vi.fn();
    const onUnarchive = vi.fn();
    renderSection({ onOpenSession, onUnarchive });
    fireEvent.click(screen.getByText('已归档会话'));
    expect(onOpenSession).toHaveBeenCalledWith('D:/w/p1', 'a1', 2);
    fireEvent.click(screen.getByRole('button', { name: '撤销归档 a1' }));
    expect(onUnarchive).toHaveBeenCalledWith('a1');
    expect(onOpenSession).toHaveBeenCalledTimes(1); // stopPropagation
  });

  it('撤销归档在途图标按钮原地 loading 并禁连点', async () => {
    let resolve!: () => void;
    const onUnarchive = vi.fn(() => new Promise<void>((r) => {
      resolve = r;
    }));
    renderSection({ onUnarchive });
    const btn = screen.getByRole('button', { name: '撤销归档 a1' }) as HTMLButtonElement;
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    fireEvent.click(btn);
    expect(onUnarchive).toHaveBeenCalledTimes(1);
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });

  it('红删除行内「确认」morph 后才 onDelete;点外部(mousedown 于行外)取消确认', () => {
    const onDelete = vi.fn();
    renderSection({ onDelete });
    fireEvent.click(screen.getByRole('button', { name: '删除 a2' }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '确认删除 a2' })).toBeDefined();
    fireEvent.mouseDown(document.body); // 行外点击:取消确认(用户裁定),还原删除钮
    expect(screen.queryByRole('button', { name: '确认删除 a2' })).toBeNull();
    expect(screen.getByRole('button', { name: '删除 a2' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: '删除 a2' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除 a2' })); // 行内「确认」本体不受外部取消影响
    expect(onDelete).toHaveBeenCalledWith('a2');
  });

  it('加载中(rows=null)与空态(rows=[])占位', () => {
    const { rerender } = render(<ArchiveSection rows={null} busy={false} onOpenSession={() => {}} onUnarchive={() => {}} onDelete={() => {}} />);
    expect(screen.getByText('加载中...')).toBeDefined();
    rerender(<ArchiveSection rows={[]} busy={false} onOpenSession={() => {}} onUnarchive={() => {}} onDelete={() => {}} />);
    expect(screen.getByText('暂无归档会话')).toBeDefined();
  });

  it('运行中归档行左槽显运行态(他会话看 liveSessionId,本会话看 GUI 运行集);闲置行无点', () => {
    renderSection({
      rows: [
        { ...rows[0]!, liveSessionId: 'sun-other' },
        { ...rows[1]! },
      ],
      activeSessionId: 'sun-me',
      runningIds: new Set(['sun-me']),
      journalOfSession: new Map([['sun-me', 'a2']]),
    });
    expect(document.querySelector('[data-row-id="a1"] .sx-session-dot.running')).not.toBeNull();
    expect(document.querySelector('[data-row-id="a2"] .sx-session-dot.running')).not.toBeNull();
  });

  it('闲置行无状态点', () => {
    renderSection();
    expect(document.querySelectorAll('.sx-archive-item .sx-session-dot').length).toBe(0);
  });

  it('Sunx 归档行显示所属群组（2026-11-26 用户裁定「归档的要显示所属群组」）', () => {
    render(
      <ArchiveSection
        rows={[{ id: 'a1', slug: '', root: 'D:/w/p1', title: '已归档 Sunx', updatedAt: 2, archivedAt: 20, kind: 'sunx', groupLabel: '研发群' }]}
        scope="sunx"
        busy={false}
        onOpenSession={() => {}}
        onUnarchive={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByText('研发群')).toBeDefined();
    expect(screen.getByText('p1')).toBeDefined(); // 群组+来源工作区两段都在
  });

  it('kind 徽标透传(sunx P2 Task 7):sunx 归档行标题旁徽标;无 kind 行零徽标', () => {
    render(
      <ArchiveSection
        rows={[
          { id: 'a1', slug: 'p1', root: 'D:/w/p1', title: '已归档会话', updatedAt: 2, archivedAt: 20, kind: 'sunx' },
          { id: 'a2', slug: 'p2', root: 'D:/w/p2', updatedAt: 1, archivedAt: 10 },
        ]}
        busy={false}
        onOpenSession={() => {}}
        onUnarchive={() => {}}
        onDelete={() => {}}
      />,
    );
    const a1 = document.querySelector('[data-row-id="a1"]')!;
    const a2 = document.querySelector('[data-row-id="a2"]')!;
    // kind 徽标退役(2026-11-15 用户裁定「Sunx 标签去掉」):归档行与普通行同款零徽标
    expect(a1.querySelector('.sx-sunx-badge')).toBeNull();
    expect(a2.querySelector('.sx-sunx-badge')).toBeNull();
  });
});
