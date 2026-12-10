import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { setLanguage } from '../i18n';
import { applyDeveloperMode } from '../developer-mode';
import { ChannelsSection } from './project-menu-channels';
import type { ChannelSessionRow } from './use-menu-channels';

// i18n 语言钉:断言走中文文案(project-menu-sunx.test 同款先例)
setLanguage('zh');

/**
 * 侧栏「通道」分组(2026-11-22 项目式布局重做,用户裁定「一个应用通道相当于一个项目,下面
 * 展开才显示某个会话,同样支持归档等能力,复用已有的布局」):ProjectsSection 同构克隆。
 * 用例:①组头「通道」+通道组行(平台图标 data-tip=飞书/应用名称+计数 chip)+组内会话行=标准
 * SessionRowView(标题+右对齐相对时间);②会话行点击 → onAttach(root, journalId, updatedAt)
 * 直寻址;③空容器/装载中整块不渲染;④行内归档两段确认 → onArchiveRow(id, true);⑤归档行
 * 滤除主列表;⑥组头归档箱钮 → onOpenArchive(归档通道专域入口)。
 */

const FIXED_TS = 1_728_000_000_000;
const DOMAIN_ROOT = 'C:/Users/x/AppData/Roaming/sunshinex/channels/im-feishu-1-c1';

function channelRow(id: string, over: Partial<ChannelSessionRow> = {}): ChannelSessionRow {
  return {
    id,
    file: `${id}.jsonl`,
    updatedAt: FIXED_TS,
    firstUser: `通道会话 ${id}`,
    kind: 'channel',
    root: DOMAIN_ROOT,
    channel: 'feishu-1',
    platform: 'feishu',
    channelLabel: 'feishu-1',
    ...over,
  } as ChannelSessionRow;
}

function renderSection(rows: ChannelSessionRow[] | null, over: Partial<Parameters<typeof ChannelsSection>[0]> = {}) {
  return render(
    <ChannelsSection
      rows={rows}
      activeSessionId=""
      runningIds={new Set()}
      journalOfSession={new Map()}
      isUnseen={() => false}
      busy={false}
      onAttach={() => undefined}
      onArchiveRow={() => undefined}
      {...over}
    />,
  );
}

describe('ChannelsSection(侧栏「通道」分组,项目式布局)', () => {
  it('①组头「通道」+通道组行(平台图标/应用名称+计数)+组内标准会话行(标题+右对齐时间)', () => {
    const { container } = renderSection([
      channelRow('j1', { channelName: '我的飞书' }),
      channelRow('j2', { updatedAt: FIXED_TS + 1 }),
    ]);
    expect(screen.getByText('通道')).toBeDefined(); // 分区头
    // 通道组行=应用名称优先(回退通道 id),平台图标 data-tip=飞书(目录位同款)
    expect(screen.getByText('我的飞书')).toBeDefined();
    expect(container.querySelector('[data-tip="飞书"]')).not.toBeNull();
    // 计数 chip=组内会话数
    expect(screen.getByLabelText('会话数 2')).toBeDefined();
    // 组内会话行=标准 SessionRowView(标题+右对齐相对时间,session-meta 同款)
    expect(screen.getByText('通道会话 j1')).toBeDefined();
    expect(container.querySelectorAll('.session-list .sx-session-row, .session-list li')).toHaveLength(2);
  });

  /** ⑦ 组内按聊天聚排（2026-11-25 用户裁定「希望会话能通过聊天名称分组,但别再加第三层」）:
   *  同聊天会话相邻（聊天按组内最新会话时间降序）;2026-12-07 用户裁定「一主一副」:行=会话标题主段
   *  +聊天名副段(two-part-sub,点串退役);无聊天信息退回纯标题 */
  it('⑦ 组内按聊天聚排:同聊天相邻+聊天按最近时间排序,行=会话标题主+聊天名副(一主一副)', () => {
    const { container } = renderSection([
      channelRow('a1', { chatId: 'oc_a', chatTitle: '算法组', title: '第一条', updatedAt: FIXED_TS + 10 }),
      channelRow('b1', { chatId: 'oc_b', chatTitle: '产品群', title: '周报', updatedAt: FIXED_TS + 5 }),
      channelRow('a2', { chatId: 'oc_a', chatTitle: '算法组', title: '第二条', updatedAt: FIXED_TS + 1 }),
      channelRow('c1', { title: '无聊天档', updatedAt: FIXED_TS + 20 }),
    ]);
    // 主段=会话标题(裸文本节点),副段=聊天名(two-part-sub span)——getNodeText 逐段可寻
    expect(screen.getByText('第一条')).toBeDefined();
    expect(screen.getByText('第二条')).toBeDefined();
    expect(screen.getByText('周报')).toBeDefined();
    expect(screen.getAllByText('算法组')).toHaveLength(2); // 副段×2(两行同聊天)
    expect(screen.getByText('产品群')).toBeDefined();
    expect(screen.getByText('无聊天档')).toBeDefined(); // 无 chatId/chatTitle → 纯标题(无副段)
    expect(container.querySelectorAll('.two-part-sub')).toHaveLength(3); // 副段仅聊天档在场行
    const order = [...container.querySelectorAll('.sx-session-row')].map((n) => n.textContent ?? '');
    const idx = (t: string): number => order.findIndex((x) => x.includes(t));
    // 聊天按最新会话时间降序:无聊天档(+20) → 算法组(+10) → 产品群(+5);算法组内按会话时间降序
    expect(idx('无聊天档')).toBe(0);
    expect(idx('第一条')).toBe(1);
    expect(idx('第二条')).toBe(2);
    expect(idx('周报')).toBe(3);
  });

  it('②会话行点击 → onAttach(root, journalId, updatedAt) 直寻址参数对', () => {
    const onAttach = vi.fn();
    renderSection([channelRow('j9')], { onAttach });
    fireEvent.click(screen.getByText('通道会话 j9'));
    expect(onAttach).toHaveBeenCalledWith(DOMAIN_ROOT, 'j9', FIXED_TS);
  });

  it('③空容器/装载中不渲染组(与 SUNX 常驻组分叉)', () => {
    const empty = renderSection([]);
    expect(empty.container.querySelector('.sx-side-head')).toBeNull();
    empty.unmount();
    const loading = renderSection(null);
    expect(loading.container.querySelector('.sx-side-head')).toBeNull();
  });

  it('③b 配置驱动空组(2026-11-25 用户裁定「sunx 类型通道怎么不显示了」根修):无会话的通道照显组行(名称=配置名回退 id,计数 0)', () => {
    renderSection([], {
      channels: [{ id: 'feishu-amtr8', name: '飞书八号', platform: 'feishu' }],
    });
    expect(screen.getByText('通道')).toBeDefined();
    expect(screen.getByText('飞书八号')).toBeDefined(); // 组行=配置名(无会话组照显)
    expect(screen.getByRole('button', { name: '会话数 0' })).toBeDefined();
    // name 缺席回退 id
    const rerender = renderSection([], { channels: [{ id: 'tg-1', platform: 'telegram' }] });
    expect(screen.getByText('tg-1')).toBeDefined();
    rerender.unmount();
  });

  it('④行内归档两段确认 → onArchiveRow(id, true)(T6 同款链)', () => {
    const onArchiveRow = vi.fn();
    const { container } = renderSection([channelRow('j-arch')], { onArchiveRow });
    const arm = screen.getByRole('button', { name: `归档 j-arch` });
    fireEvent.click(arm); // 武装
    const confirm = screen.getByRole('button', { name: `确认归档 j-arch` });
    fireEvent.click(confirm); // 确认
    expect(onArchiveRow).toHaveBeenCalledWith('j-arch', true);
    void container;
  });

  it('⑤归档行滤除主列表(归档行进「归档通道」专域)', () => {
    renderSection([channelRow('j-live'), channelRow('j-gone', { archived: true })]);
    expect(screen.getByText('通道会话 j-live')).toBeDefined();
    expect(screen.queryByText('通道会话 j-gone')).toBeNull();
    expect(screen.getByLabelText('会话数 1')).toBeDefined();
  });

  it('⑥组头归档箱钮 → onOpenArchive(归档通道专域入口;未配=钮不渲染)', () => {
    const onOpenArchive = vi.fn();
    const withBtn = renderSection([channelRow('j1')], { onOpenArchive });
    fireEvent.click(withBtn.container.querySelector('[aria-label="archived channels"]')!);
    expect(onOpenArchive).toHaveBeenCalledTimes(1);
    withBtn.unmount();
    const withoutBtn = renderSection([channelRow('j1')]);
    expect(withoutBtn.container.querySelector('[aria-label="archived channels"]')).toBeNull();
  });

  it('⑦计数钮点击收起/展开通道组(组开合态翻转;缺省全展开)', () => {
    const { container } = renderSection([channelRow('j1')]);
    expect(screen.getByText('通道会话 j1')).toBeDefined();
    const toggle = container.querySelector('.workspace-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByLabelText('会话数 1')); // 收起
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByLabelText('会话数 1')); // 展开
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  /** 2026-12-10 用户实测「远程项目的通道下,菜单 hover 文件加地址不对」:行 root=通道域目录(本地
   *  容器路径)只作 attach 寻址;悬浮卡工作区行改显示**通道配置绑定的项目根**——远程根行随卡补
   *  设备两行+状态(与顶栏卡/项目行同语言);'auto'/配置缺席回落域目录 workspace(既有语义) */
  it('⑧悬浮卡工作区行:通道绑定远程项目根 → 远端路径+设备行,不是通道域目录;auto 回落域 workspace', () => {
    applyDeveloperMode(true); // 信息卡 devGated(sunx 同款先例)
    try {
      const remote = renderSection([channelRow('j1')], {
        channels: [{ id: 'feishu-1', name: '我的飞书', platform: 'feishu', root: 'ssh://h1/usr/local/games' }],
        hostAddrById: { h1: 'root@192.168.10.110' },
        hostStateById: { h1: 'ready' },
        hostNameById: { h1: '192.168.10.110' },
      });
      const summary = remote.container.querySelector('.session-summary');
      expect(summary).not.toBeNull();
      fireEvent.mouseEnter(summary!);
      const card = document.body.querySelector('.sx-sess-card');
      expect(card).not.toBeNull();
      expect(card!.textContent).toContain('/usr/local/games'); // 项目远端路径(URI 剥壳)
      expect(card!.textContent).toContain('192.168.10.110'); // 设备名(hostNameById)
      expect(card!.textContent).toContain('root@192.168.10.110'); // 档案地址串
      expect(card!.textContent).not.toContain('channels/im-feishu'); // 不再是通道域目录
      fireEvent.mouseLeave(summary!);
      remote.unmount();
      // auto(自动工作区):回落域目录 workspace(旧语义保留)
      const auto = renderSection([channelRow('j2', { updatedAt: FIXED_TS + 1 })], {
        channels: [{ id: 'feishu-1', name: '我的飞书', platform: 'feishu', root: 'auto' }],
      });
      const s2 = auto.container.querySelector('.session-summary');
      fireEvent.mouseEnter(s2!);
      const cards = document.body.querySelectorAll('.sx-sess-card');
      expect(cards[cards.length - 1]!.textContent).toContain('/workspace');
      fireEvent.mouseLeave(s2!);
      auto.unmount();
    } finally {
      applyDeveloperMode(false);
    }
  });

  /** 2026-12-10 用户实测「重启后通道会话被定向到本地」:行 workRoot=旁车 meta.root 优先于通道
   *  配置 root——会话自身 cwd 恒正确(旧会话可能是绑定前的本地域 workspace),与顶栏卡同源 */
  it('⑨悬浮卡工作区行:workRoot(会话真根)优先于通道配置 root', () => {
    applyDeveloperMode(true);
    try {
      const local = renderSection([channelRow('j3', { workRoot: DOMAIN_ROOT })], {
        channels: [{ id: 'feishu-1', name: '我的飞书', platform: 'feishu', root: 'ssh://h1/usr/local/games' }],
      });
      const summary = local.container.querySelector('.session-summary');
      fireEvent.mouseEnter(summary!);
      const card = document.body.querySelector('.sx-sess-card');
      expect(card).not.toBeNull();
      expect(card!.textContent).toContain(DOMAIN_ROOT); // 真根=本地域目录(旧会话,绑定前出生)
      expect(card!.textContent).not.toContain('/usr/local/games'); // 配置 root 不再顶替
      fireEvent.mouseLeave(summary!);
      local.unmount();
    } finally {
      applyDeveloperMode(false);
    }
  });
});
