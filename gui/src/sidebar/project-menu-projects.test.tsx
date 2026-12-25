import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { setLanguage } from '../i18n';
import { ProjectsSection } from './project-menu-projects';
import type { SessionRow, WorkspaceRow } from '../connection';
import { applyDeveloperMode } from '../developer-mode';

// i18n 语言钉:断言走中文文案(project-menu-sunx.test 同款先例)
setLanguage('zh');

/**
 * 项目分组远程徽标 + 行信息卡主机名(remote-workspace-ssh Task 14,spec §9):
 * ①远程工作区组头 Folder 图标旁 Monitor 徽标(+主机显示名小字;名缺=仅徽标),本地组零徽标;
 * ②组内会话行悬浮卡消费 hostName(WorkspaceRow 透传;本地组行无主机行)。
 * 排序/折叠/归档/移除/钉选全为现行语义(数据按现行 WorkspaceRow 出列),本文件只锁视觉面。
 */

const FIXED_TS = 1_728_000_000_000;

/** 行夹具:本地/远程(带主机名)/远程(主机名空=「主机已删」降级行,T7 数据面如实出列)——
 *  sessionCount≥1(2026-12-25 起已登记项目 0 会话亦保留左侧菜单；夹具保持 ≥1 不触空态判据) */
const localRow: WorkspaceRow = { slug: 'loc', root: 'D:/w/loc', mtime: 1, sessionCount: 1, kind: 'local' };
const remoteRow: WorkspaceRow = { slug: 'rem', root: 'ssh://h1/home/u/proj', mtime: 2, sessionCount: 2, kind: 'remote', hostId: 'h1', hostName: 'web-01' };
const remoteNoNameRow: WorkspaceRow = { slug: 'rem2', root: 'ssh://h2/srv/x', mtime: 3, sessionCount: 1, kind: 'remote', hostId: 'h2' };

function sess(id: string): SessionRow {
  return { id, file: `${id}.jsonl`, updatedAt: FIXED_TS, firstUser: `会话 ${id}` } as SessionRow;
}

function renderProjects(rows: WorkspaceRow[] | null, over: Partial<Parameters<typeof ProjectsSection>[0]> = {}) {
  return render(
    <ProjectsSection
      projectsOpen
      onToggleProjects={() => undefined}
      busy={false}
      onAddWorkspace={() => undefined}
      rows={rows}
      loadingWorkspaces={rows === null}
      openSlugs={new Set(['rem', 'loc'])}
      sessionsBySlug={{}}
      showAllBySlug={{}}
      onGroupShowMore={() => undefined}
      onRemoveWorkspace={() => undefined}
      onOpenDirectory={() => undefined}
      activeRoot=""
      activeSessionId=""
      runningIds={new Set()}
      journalOfSession={new Map()}
      isUnseen={() => false}
      onToggleGroup={() => undefined}
      onComposeIn={() => undefined}
      onAttach={() => undefined}
      onArchiveRow={() => undefined}
      pinnedIds={new Set()}
      onPinRow={() => undefined}
      {...over}
    />,
  );
}

describe('ProjectsSection 远程组头(2026-12-07 用户裁定「云图标 项目名 主机标识;默认主机名,详情只在编辑/hover 露」)', () => {
  it('远程组=Cloud 图标+项目名+主机标识后缀(别名优先,缺别名回地址);本地组=Folder+零后缀;双缺=零后缀', () => {
    const { container } = renderProjects([localRow, remoteRow, remoteNoNameRow], {
      hostAddrById: { h1: 'root@192.168.10.110', h2: 'root@10.0.0.2' },
    });
    // 有别名远程组(h1):后缀=别名 web-01(不显地址——详情只在编辑/hover 露)
    const remHead = container.querySelector('[data-root="ssh://h1/home/u/proj"]');
    expect(remHead).not.toBeNull();
    expect(remHead!.querySelector('.sx-ws-addr')?.textContent).toBe('web-01');
    expect(remHead!.textContent).not.toContain('root@192.168.10.110');
    // 无别名远程组(h2):后缀回退主机地址
    const noNameHead = container.querySelector('[data-root="ssh://h2/srv/x"]');
    expect(noNameHead).not.toBeNull();
    expect(noNameHead!.querySelector('.sx-ws-addr')?.textContent).toBe('root@10.0.0.2');
    // 本地组头:零后缀(本机项目不带设备段)
    const localHead = container.querySelector('[data-root="D:/w/loc"]');
    expect(localHead).not.toBeNull();
    expect(localHead!.querySelector('.sx-ws-addr')).toBeNull();
    // 项目位图标分流:三组头 sx-ws-folder 内 svg 在场(远程 Cloud/本地 Folder)
    for (const head of [remHead!, noNameHead!, localHead!]) {
      expect(head.querySelector('.sx-ws-folder svg')).not.toBeNull();
    }
  });

  it('组内会话行悬浮卡主机名:远程组行卡显主机名+Monitor;本地组行卡无主机行(信息卡开=开发者模式)', () => {
    applyDeveloperMode(true); // 信息卡缺省开但普通态恒关(devGated)——测试钉开发者模式
    try {
      const { container } = renderProjects([remoteRow, localRow], {
        sessionsBySlug: { rem: [sess('j1')], loc: [sess('j2')] },
      });
      const summaries = container.querySelectorAll('.session-summary');
      expect(summaries.length).toBe(2); // 两行(默认 updated 序:rem mtime 新在前)
      // 卡挂 body 层(2026-12-07 portal 根修);行 leave=140ms 延时收,切行时两卡短暂并存——
      // 取 body 内 DOM 序最后一卡(=当前 hover 行新挂卡)断言
      const lastCard = (): HTMLElement | null => {
        const cards = document.body.querySelectorAll<HTMLElement>('.sx-sess-card');
        return cards[cards.length - 1] ?? null;
      };
      fireEvent.mouseEnter(summaries[0]!); // 远程组行 → 卡带主机名
      const card = lastCard();
      expect(card).not.toBeNull();
      expect(card!.textContent).toContain('web-01');
      fireEvent.mouseLeave(summaries[0]!);
      fireEvent.mouseEnter(summaries[1]!); // 本地组行 → 卡无主机字
      const localCard = lastCard();
      expect(localCard).not.toBeNull();
      expect(localCard!.textContent).not.toContain('web-01');
      fireEvent.mouseLeave(summaries[1]!);
    } finally {
      applyDeveloperMode(false);
    }
  });
});

/** 空态判据=可见集(2026-12-06 用户裁定「怎么没有暂无项目占位」):行集非空但可见集为空
 *  (仅剩默认锚点 sunshinex-default,visibleWorkspaces G14.34 滤除)同样出「暂无项目」引导行,
 *  项目区不再裸组头 */
describe('项目空态(可见集判据)', () => {
  it('仅默认锚点被滤 → 「暂无项目」出,零组行', () => {
    const { container } = renderProjects([
      { slug: 'sunshinex-default', root: 'C:/Users/x/AppData/Local/Temp/sunshinex-default', mtime: 1, sessionCount: 1, kind: 'local', isDefault: true },
    ]);
    expect(screen.getByText('暂无项目')).toBeDefined();
    expect(container.querySelector('.workspace-item')).toBeNull(); // 滤除的锚点不出组行
  });
  it('可见集非空 → 引导行不出(常规回归锚)', () => {
    renderProjects([localRow]);
    expect(screen.queryByText('暂无项目')).toBeNull();
  });
});

describe('项目折叠运行蓝点(2026-12-24 用户裁定)', () => {
  it('折叠态:项目下存在运行会话时名称后显蓝点;展开态不显', () => {
    const runningRow: WorkspaceRow = { ...localRow, running: true };
    const collapsed = renderProjects([runningRow], { openSlugs: new Set() });
    const head = collapsed.container.querySelector('[data-root="D:/w/loc"]')!;
    const dot = head.querySelector('.sx-ws-running-dot');
    expect(dot).not.toBeNull();
    expect(head.querySelector('.sx-ws-name')!.nextElementSibling).toBe(dot); // 紧跟项目名后
    expect(dot!.getAttribute('aria-label')).toBe('运行中会话');
    collapsed.unmount();
    const expanded = renderProjects([runningRow], { openSlugs: new Set(['loc']) });
    expect(expanded.container.querySelector('.sx-ws-running-dot')).toBeNull();
  });

  it('折叠态客户端实时兜底:组内已载运行行/当前运行会话也显蓝点', () => {
    const byRows = renderProjects([localRow], {
      openSlugs: new Set(),
      sessionsBySlug: { loc: [{ ...sess('j1'), liveSessionId: 'live-1' }] },
    });
    expect(byRows.container.querySelector('.sx-ws-running-dot')).not.toBeNull();
    byRows.unmount();
    const byActive = renderProjects([
      { ...localRow, running: false },
      { slug: 'loc2', root: 'D:/w/loc2', mtime: 2, sessionCount: 1, kind: 'local', running: false },
    ], {
      openSlugs: new Set(),
      activeRoot: 'D:/w/loc2',
      activeSessionId: 'live-2',
      runningIds: new Set(['live-2']),
    });
    expect(byActive.container.querySelector('[data-root="D:/w/loc2"] .sx-ws-running-dot')).not.toBeNull();
  });
});
