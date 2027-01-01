import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NewTabPage } from './NewTabPage';
import type { ArtifactRow } from '../artifacts';
import type { Connection } from '../connection';
import type { ClosedTab, TabInstance } from './tab-state';

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
const rule = (selector: string): string => {
  const i = css.indexOf(selector);
  expect(i, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', i);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
};
const baseProps = {
  isWelcome: false,
  dev: false,
  tabs: [] as readonly TabInstance[],
  recentClosed: [] as readonly ClosedTab[],
  onOpenType: vi.fn(),
  onOpenWeb: vi.fn(),
  onOpenFile: vi.fn(),
};
const tab = (uid: string, type: TabInstance['type'], params: TabInstance['params'], createdAt: number): TabInstance => ({ uid, type, params, createdAt });

describe('NewTabPage 新标签页', () => {
  it('分组展示各类页签:图标 名称 简短描述 打开;点击类型卡回调 onOpenType', () => {
    const props = { ...baseProps, onOpenType: vi.fn() };
    const { container } = render(<NewTabPage {...props} />);
    expect(screen.getByRole('heading', { name: 'Open' })).toBeDefined();
    const groups = [...container.querySelectorAll('.sx-newtab-group-title')].map((el) => el.textContent);
    expect(groups).toEqual(['Common', 'Review & planning', 'Agents & background', 'Memory & learning', 'Tools']);
    const ids = [...container.querySelectorAll<HTMLElement>('.sx-newtab-card')].map((el) => el.dataset.tabType);
    expect(ids).toEqual([
      'artifacts', 'tasks', 'sidechat', 'web', 'diff', 'goal', 'plans', 'agents', 'bgtasks', 'subagents', 'memory', 'learned', 'terminal',
    ]);
    const agents = container.querySelector<HTMLElement>('.sx-newtab-card[data-tab-type="agents"]')!;
    expect(agents.querySelector('svg')).not.toBeNull(); // 图标
    expect(agents.querySelector('.sx-newtab-card-name')?.textContent).toBe('Agent teams');
    expect(agents.querySelector('.sx-newtab-card-desc')?.textContent).toBe('Coordinate agent teams');
    expect(agents.querySelector('.sx-newtab-open')?.textContent).toBe('Open');
    fireEvent.click(agents);
    expect(props.onOpenType).toHaveBeenCalledWith('agents');
    // 无最近记录时不渲染「最近打开」区
    expect(container.querySelector('.sx-newtab-recents')).toBeNull();
  });

  it('欢迎页只示浏览器(开发者模式加终端);hiddenTabIds 隐藏指定类型', () => {
    const welcome = render(<NewTabPage {...baseProps} isWelcome />);
    expect([...welcome.container.querySelectorAll<HTMLElement>('.sx-newtab-card')].map((el) => el.dataset.tabType)).toEqual(['web']);
    welcome.unmount();
    const welcomeDev = render(<NewTabPage {...baseProps} isWelcome dev />);
    expect([...welcomeDev.container.querySelectorAll<HTMLElement>('.sx-newtab-card')].map((el) => el.dataset.tabType)).toEqual(['web', 'terminal']);
    welcomeDev.unmount();
    const hidden = render(<NewTabPage {...baseProps} hiddenTabIds={new Set(['agents'])} />);
    expect(hidden.container.querySelector('.sx-newtab-card[data-tab-type="agents"]')).toBeNull();
  });

  it('最近打开剪影卡片:网页/文件分区、上限、点击回调(网页 url / 文件 path)', () => {
    const tabs = [
      tab('web:a', 'web', { url: 'https://a.dev', pageTitle: 'Alpha' }, 300),
      tab('file:a', 'file', { path: '/w/src/a.ts' }, 200),
    ];
    const recentClosed = [
      { type: 'web' as const, params: { url: 'https://b.dev' }, closedAt: 400, createdAt: 100 },
      { type: 'file' as const, params: { path: '/w/src/b.ts' }, closedAt: 350, createdAt: 100 },
    ];
    const props = { ...baseProps, tabs, recentClosed, onOpenWeb: vi.fn(), onOpenFile: vi.fn() };
    const { container } = render(<NewTabPage {...props} />);
    const webCards = [...container.querySelectorAll<HTMLElement>('.sx-newtab-recent-card[data-recent-kind="web"]')];
    const fileCards = [...container.querySelectorAll<HTMLElement>('.sx-newtab-recent-card[data-recent-kind="file"]')];
    expect(webCards).toHaveLength(2);
    expect(fileCards).toHaveLength(2);
    expect(webCards[0]!.querySelector('.sx-newtab-silhouette')).not.toBeNull(); // 剪影
    expect(webCards[0]!.textContent).toContain('b.dev'); // 最新关闭排前
    fireEvent.click(webCards[0]!);
    expect(props.onOpenWeb).toHaveBeenCalledWith('https://b.dev');
    fireEvent.click(fileCards[1]!); // 打开中的文件排在新近关闭之后
    expect(props.onOpenFile).toHaveBeenCalledWith('/w/src/a.ts');
    // 卡片带悬停/截断提示
    expect(webCards[0]!.getAttribute('data-tip')).toBe('https://b.dev');
  });

  it('最近产物分组:拉取会话产物(去重/上限 4),剪影卡点击直接 onOpenArtifact', async () => {
    const rows: ArtifactRow[] = [
      { kind: 'file', path: '/w/out/report.md', source: 'tool', title: 'Report', runSeq: 4 },
      { kind: 'url', url: 'https://demo.test', source: 'tool', runSeq: 3 },
      { kind: 'file', path: '/w/out/report.md', source: 'tool', title: 'Dup', runSeq: 2 },
      { kind: 'command', command: 'npm test', source: 'tool', runSeq: 1 },
      { kind: 'file', path: '/w/out/b.txt', source: 'tool', runSeq: 1 },
      { kind: 'file', path: '/w/out/c.txt', source: 'tool', runSeq: 1 },
    ];
    const conn = { artifacts: vi.fn(async () => ({ items: rows })) } as unknown as Connection;
    const onOpenArtifact = vi.fn();
    const { container } = render(
      <NewTabPage {...baseProps} conn={conn} sessionId="s1" onOpenArtifact={onOpenArtifact} />,
    );
    await waitFor(() =>
      expect(container.querySelectorAll('.sx-newtab-recent-card[data-recent-kind="artifact"]')).toHaveLength(4),
    );
    expect(conn.artifacts).toHaveBeenCalledWith('s1');
    expect(container.querySelector('.sx-newtab-recents')?.textContent).toContain('Artifacts');
    const cards = [...container.querySelectorAll<HTMLElement>('.sx-newtab-recent-card[data-recent-kind="artifact"]')];
    expect(cards.map((c) => c.dataset.artifactKind)).toEqual(['file', 'url', 'command', 'file']);
    expect(cards[0]!.querySelector('.sx-newtab-sil-artifact')).not.toBeNull();
    expect(cards[0]!.textContent).toContain('report.md');
    expect(cards[0]!.getAttribute('data-tip')).toContain('/w/out/report.md');
    fireEvent.click(cards[1]!);
    expect(onOpenArtifact).toHaveBeenCalledWith(expect.objectContaining({ kind: 'url', url: 'https://demo.test' }));
    fireEvent.click(cards[2]!);
    expect(onOpenArtifact).toHaveBeenCalledWith(expect.objectContaining({ kind: 'command', command: 'npm test' }));
  });

  it('欢迎页(sessionId 空)不拉取会话产物', () => {
    const artifacts = vi.fn();
    const conn = { artifacts } as unknown as Connection;
    const { container } = render(<NewTabPage {...baseProps} isWelcome conn={conn} sessionId="" />);
    expect(artifacts).not.toHaveBeenCalled();
    expect(container.querySelector('.sx-newtab-recent-card[data-recent-kind="artifact"]')).toBeNull();
  });

  it('样式:内容列统一最大宽度居中(与全部列表页签同宽)+grid 最多两列自然回流+分组名贴卡片左缘+描述单行;旧快捷入口卡样式退役', () => {
    expect(rule('.sx-newtab-inner {')).toContain('width: 100%');
    expect(rule('.sx-newtab-inner {')).toContain('max-width: var(--tab-content-max)');
    expect(rule('.sx-newtab-inner {')).toContain('margin: 0 auto'); // 内容列整体居中
    // 单列不设独立上限/容器查询:侧栏渐窄时内容列始终 100% 自然回流,无宽度跳变
    expect(css).not.toContain('@container (max-width: 489px)');
    expect(css).not.toContain('.sx-newtab { width: 100%; box-sizing: border-box; container-type');
    const grid = rule('.sx-newtab-grid {');
    expect(grid).toContain('display: grid');
    expect(grid).toContain('grid-template-columns: repeat(auto-fill, minmax(min(100%, max(300px, calc(50% - 5px))), 1fr))'); // 单卡分组不拉通,最多两列
    expect(grid).not.toContain('justify-content: center'); // 卡片左对齐列轨:分组名与卡片左缘齐平
    // 单卡不设额外 max-width:单列时随内容列自然变宽,两列时由网格均分
    expect(rule('.sx-newtab-card {')).not.toContain('max-width');
    expect(rule('.sx-newtab-recent-card {')).not.toContain('max-width');
    expect(rule('.sx-newtab-card {')).toContain('width: 100%');
    // 描述永远单行:不换行+省略号(文案已简化)
    expect(rule('.sx-newtab-card-desc {')).toContain('white-space: nowrap');
    expect(rule('.sx-newtab-card-desc {')).toContain('text-overflow: ellipsis');
    // 上限两列:内容宽 920(960-40)时 50%-5=455,两列 920;面板最窄 296(内容 256)时回退 100% 单列
    expect(960 - 40).toBe(455 * 2 + 10);
    expect(960 - 40).toBeGreaterThanOrEqual(300 * 2 + 10);
    expect(296 - 40).toBeLessThan(300 * 2 + 10);
    expect(css).not.toContain('.sx-tab-empty-card');
    expect(css).not.toContain('.sx-tab-empty-cards');
    const bg = readFileSync(resolve(process.cwd(), 'src/app-background.css'), 'utf8');
    expect(bg).toContain('html[data-app-bg] .sx-newtab-card,');
    expect(bg).not.toContain('.sx-tab-empty-card');
    expect(css).toContain('.sx-newtab-sil-artifact');
  });
});
