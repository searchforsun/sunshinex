import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ComposerPlusPanel } from './ComposerPlusPanel';
import { applyDeveloperMode } from '../developer-mode';
import { setExtAgentEntries } from '../ext-agent-logos';
import type { EntityRef } from '../components/entity-ref';

const conn = {
  commands: () => Promise.resolve({ commands: ['/help'], descriptions: {}, supported: ['/help'] }),
  skillsGroups: () => Promise.resolve({ groups: [] }),
  tree: () => Promise.resolve({ entries: [] }),
} as unknown as Parameters<typeof ComposerPlusPanel>[0]['conn'];

describe('+ 面板分区收起(普通态)', () => {
  it('普通态命令分区收起,点「浏览命令与技能」展开', async () => {
    applyDeveloperMode(false);
    render(<ComposerPlusPanel conn={conn} onInsert={vi.fn()} />);
    expect(await screen.findByText('Browse commands & skills')).toBeDefined();
    expect(screen.queryByText('Commands')).toBeNull();
    fireEvent.click(screen.getByText('Browse commands & skills'));
    expect(await screen.findByText('Commands')).toBeDefined();
  });
  it('开发者模式全展开', async () => {
    applyDeveloperMode(true);
    render(<ComposerPlusPanel conn={conn} onInsert={vi.fn()} />);
    expect(await screen.findByText('Commands')).toBeDefined();
    applyDeveloperMode(false);
  });
  it('extraCommands 把群聊专用控制命令补入命令区', async () => {
    applyDeveloperMode(true);
    render(<ComposerPlusPanel conn={conn} onInsert={vi.fn()} extraCommands={['/stop', '/clear', '/continue']} />);
    // 2026-12-11 用户裁定「+ 中的命令应该去掉 /,有图标了」:行显裸命令词(类型由图标表达)
    expect(await screen.findByText('stop')).toBeDefined();
    expect(screen.getByText('clear')).toBeDefined();
    expect(screen.getByText('continue')).toBeDefined();
    expect(screen.queryByText('/stop')).toBeNull();
    applyDeveloperMode(false);
  });
  it('命令行显示剥斜杠但插入仍用带斜杠原形（发送语义零变化）', async () => {
    applyDeveloperMode(true);
    const onInsert = vi.fn();
    render(<ComposerPlusPanel conn={conn} onInsert={onInsert} />);
    expect(await screen.findByText('help')).toBeDefined();
    fireEvent.click(screen.getByText('help'));
    expect(onInsert).toHaveBeenCalledWith('/help ');
    applyDeveloperMode(false);
  });
});

describe('+ 面板子智能体区产品图标', () => {
  it('外置条目(externalAgent)显示官方产品 SVG，内置条目 Bot 兜底', async () => {
    setExtAgentEntries([{ id: 'claude-1', command: 'claude' }]);
    const extConn = {
      ...conn,
      agentsView: () =>
        Promise.resolve({
          builtins: [{ role: 'builder', name: 'Builder' }],
          view: { entries: [{ id: 'asdas', name: 'asdas', shadowed: false, externalAgent: 'claude-1' }], warnings: [] },
        }),
      teamsView: () => Promise.resolve({ view: { entries: [], warnings: [] } }),
    } as unknown as Parameters<typeof ComposerPlusPanel>[0]['conn'];
    const { container } = render(<ComposerPlusPanel conn={extConn} onInsert={vi.fn()} />);
    expect(await screen.findByText('asdas')).toBeDefined();
    const rows = [...container.querySelectorAll('.sx-plus-row')];
    const asdasRow = rows.find((r) => r.textContent?.includes('asdas'));
    expect(asdasRow?.querySelector('.sx-ext-logo svg')).not.toBeNull();
    const builderRow = rows.find((r) => r.textContent?.includes('Builder'));
    expect(builderRow?.querySelector('.sx-ext-logo')).toBeNull();
  });
});


describe('+ 面板临时分配子智能体分区', () => {
  it('运行时实例独立分区；外置产品标 vs 内置 Bot 区分；点击插 subagent 实体', async () => {
    setExtAgentEntries([{ id: 'claude-1', command: 'claude' }]);
    const picked: EntityRef[] = [];
    const { container } = render(
      <ComposerPlusPanel
        conn={conn}
        runtimeSubagents={[
          { key: 'task_sub1', label: 'xalert分析 720', status: 'running', externalAgent: 'claude-1' },
          { key: 'sync_1', label: '内置探索', status: 'done' },
        ]}
        onInsert={() => undefined}
        onInsertEntity={(ref) => picked.push(ref)}
      />,
    );
    await screen.findByText('xalert分析 720');
    expect([...container.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent)).toContain('Sub-agents');
    const rows = [...container.querySelectorAll('.sx-plus-row')];
    const extRow = rows.find((r) => r.textContent?.includes('xalert分析 720'));
    const builtinRow = rows.find((r) => r.textContent?.includes('内置探索'));
    expect(extRow?.querySelector('.sx-ext-logo svg')).not.toBeNull();
    expect(builtinRow?.querySelector('.sx-ext-logo')).toBeNull();
    fireEvent.click(extRow!);
    expect(picked).toEqual([{ kind: 'subagent', id: 'task_sub1', label: 'xalert分析 720', externalAgent: 'claude-1' }]);
    setExtAgentEntries([]);
  });
});


describe('+ 面板组内筛选(2026-12-22 裁定「所有组超过一定数量都支持内部筛选」)', () => {
  it('子智能体定义 >6 行现身筛选框,输入即窄化', async () => {
    applyDeveloperMode(true);
    const entries = Array.from({ length: 8 }, (_, i) => ({ id: `agent-${i}`, name: `智能体 ${i}`, shadowed: false }));
    const defsConn = {
      ...conn,
      agentsView: () =>
        Promise.resolve({
          builtins: [],
          view: { entries: [...entries, { id: 'special-x', name: 'Special X', shadowed: false }], warnings: [] },
        }),
      teamsView: () => Promise.resolve({ view: { entries: [], warnings: [] } }),
    } as unknown as Parameters<typeof ComposerPlusPanel>[0]['conn'];
    const { container } = render(<ComposerPlusPanel conn={defsConn} onInsert={vi.fn()} />);
    await screen.findByText('Special X');
    expect(screen.getByLabelText('Filter sub-agent definitions')).toBeDefined(); // 9 行 >6 → 筛选框现身
    const input = screen.getByLabelText('Filter sub-agent definitions') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'special' } });
    const names = [...container.querySelectorAll('.sx-plus-name')].map((el) => el.textContent);
    expect(names).toContain('Special X');
    expect(names).not.toContain('智能体 0'); // 窄化生效
    applyDeveloperMode(false);
  });
});
