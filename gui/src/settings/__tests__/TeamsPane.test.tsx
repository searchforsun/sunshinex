import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TeamsPane } from '../TeamsPane';
import type { TeamsPaneConn } from '../TeamsPane';
import type { Connection, TeamEntryView, AgentEntryView, BuiltinRole } from '../../connection';

/**
 * agents-teams P1 Task 3 TeamsPane 桩测(镜像 AgentsPane.test.tsx 的 connOf stub 模式):
 * conn 全桩(teamsView/putTeamOp/teamBody/agentsView 四面,不出网),用例沿 task brief 3e——
 * ①清单渲染(id 标题/name 副题/来源徽标/成员 chips+missing 警示 chip/shadowed 标/正文/排序
 *   显示副本 project 先/warnings/无 enabled 字段开关不渲染 gating);②启停开关 op 形状
 *   (enable/disable,project 带 root/global 省参);③编辑提交形状(EditorModal:teamBody 全文回填、
 *   members 合并去重保首现、lead ∈ members 失效 lead 不落、缺省键不落);④新增坏 id(非 kebab)
 *   行内拦+合规提交(members=勾选+extra 合并);⑤refreshTick 变化触发重拉;⑥删除两段确认。
 * 测试基准语言钉 en(test-setup G14.104),断言单语 en。
 */

/** putTeamOp 输入形(connection.ts 内联签名提取——桩记录类型用,AgentsPane.test 同款) */
type TeamsOpInput = Parameters<Connection['putTeamOp']>[0];

/** 行构造器:daemon GET /settings/teams view.entries 行形(TeamEntryView)的合法缺省,逐例覆写差面 */
const row = (over: Partial<TeamEntryView> = {}): TeamEntryView => ({
  id: 'core',
  name: 'Core Team',
  description: 'does core work',
  version: '0.1.0',
  members: ['dev', 'writer'],
  lead: 'dev',
  missing: [],
  source: 'project',
  shadowed: false,
  bodyPreview: 'Team charter.',
  ...over,
});

/** agentsView.view.entries 行构造器(成员多选数据源的注册 agent 面) */
const agentRow = (over: Partial<AgentEntryView> = {}): AgentEntryView => ({
  id: 'dev',
  name: 'Developer',
  description: 'writes code',
  source: 'project',
  shadowed: false,
  bodyPreview: 'You are a developer.',
  ...over,
});

/** conn 桩:四面调用记录(teamsView 首答 initial,重拉答 next——未给 next 重拉仍答 initial;
 *  putTeamOp 可编程拒;teamBody 缺省拒——全文装载失败回退预览面,给 body 则答全文;
 *  agentsView 恒答(成员选择器数据源) */
const connOf = (
  initial: TeamEntryView[],
  opts: { builtins?: BuiltinRole[]; agents?: AgentEntryView[]; warnings?: string[]; next?: TeamEntryView[]; opReject?: Error; fullBody?: string; extList?: Array<{ id: string; name: string; description?: string; command: string }> } = {},
): {
  conn: TeamsPaneConn;
  teamsViewCalls: Array<string | undefined>;
  agentsViewCalls: Array<string | undefined>;
  opCalls: TeamsOpInput[];
  bodyCalls: Array<['project' | 'global', string, string | undefined]>;
} => {
  const teamsViewCalls: Array<string | undefined> = [];
  const agentsViewCalls: Array<string | undefined> = [];
  const opCalls: TeamsOpInput[] = [];
  const bodyCalls: Array<['project' | 'global', string, string | undefined]> = [];
  let n = 0;
  return {
    conn: {
      teamsView(root?: string) {
        teamsViewCalls.push(root);
        const entries = n++ === 0 || opts.next === undefined ? initial : opts.next;
        return Promise.resolve({ view: { entries, warnings: opts.warnings ?? [] } });
      },
      putTeamOp(input: TeamsOpInput) {
        opCalls.push(input); // 先记录后判拒——拒绝路径同样断言 op 形状
        if (opts.opReject !== undefined) return Promise.reject(opts.opReject);
        return Promise.resolve();
      },
      teamBody(scope, id, root) {
        bodyCalls.push([scope, id, root]);
        return opts.fullBody !== undefined
          ? Promise.resolve({ body: opts.fullBody })
          : Promise.reject(new Error(`/settings/teams/body -> 404`));
      },
      agentsView(root?: string) {
        agentsViewCalls.push(root);
        return Promise.resolve({ builtins: opts.builtins ?? [], view: { entries: opts.agents ?? [], warnings: [] } });
      },
      externalAgentsList() {
        return Promise.resolve(opts.extList ?? []);
      },
    },
    teamsViewCalls,
    agentsViewCalls,
    opCalls,
    bodyCalls,
  };
};

describe('TeamsPane(卡片化+成员下拉筛选+启停)', () => {
  it('清单渲染:同智能体卡样式(id 标题/name 副题/描述行/来源徽标/shadowed 标/无详情/成员不列)/warnings;排序=显示副本 project 先;无 enabled 字段开关不渲染(gating)', async () => {
    const { conn, teamsViewCalls, agentsViewCalls } = connOf(
      [
        // wire 序=global→project(catalog 清单序):global 行在前;成员面逐行相异(断言可单点寻址)
        row({ id: 'g-team', name: 'Global Team', description: undefined, version: undefined, lead: undefined, source: 'global', members: ['alpha'], bodyPreview: '全局章程。' }),
        row({ id: 'shared', name: 'Shadowed Team', description: undefined, version: undefined, lead: undefined, source: 'global', shadowed: true, members: ['beta'], bodyPreview: '被遮蔽章程。' }),
        row({ members: ['dev', 'writer', 'ghost'], missing: ['ghost'] }),
      ],
      {
        warnings: ['teams/broken/team.md: frontmatter parse failed'],
      },
    );
    const { container } = render(<TeamsPane conn={conn} root="/w/proj" />);
    expect(await screen.findByText('core')).toBeDefined(); // 卡标题=id(注册表键)
    expect(screen.getByText('Core Team')).toBeDefined(); // 副题=name
    expect(screen.getByText('Project')).toBeDefined(); // SourceBadge en 钉(项目来源仍标)
    expect(screen.queryByText('Global')).toBeNull(); // 全局标签退役
    expect(screen.getByText('does core work')).toBeDefined(); // 描述行直显（替代原成员 chips）
    expect(screen.getByText('Shadowed by project')).toBeDefined(); // shadowed 标注沿现数据
    expect(screen.getByText(/frontmatter parse failed/)).toBeDefined(); // warnings 告警条
    // 详情入口移除；成员不再在卡面列出
    expect(screen.queryByRole('button', { name: /Details/ })).toBeNull();
    expect(screen.queryByText('ghost')).toBeNull();
    // 同智能体卡结构：首列图标 + 中列两行 + 右侧图标动作簇（编辑/删除在开关左侧）
    const card = container.querySelector('.sx-rc.sx-rc-row')!;
    expect(card.querySelector('.sx-agent-row-icon svg')).not.toBeNull();
    expect(card.querySelector('.sx-ext-mid')).not.toBeNull();
    expect(card.querySelector('.sx-rc-head-acts button[aria-label="Edit core Project"]')).not.toBeNull();
    expect(card.querySelector('.sx-rc-head-acts button[aria-label="Delete core Project"]')).not.toBeNull();
    // 显示副本排序:project 行先、global 行后(wire 序反转仅显示;ledger R 裁定)
    const titles = [...container.querySelectorAll('.sx-rc-title')].map((el) => el.textContent);
    expect(titles).toEqual(['core', 'g-team', 'shared']);
    expect(teamsViewCalls).toEqual(['/w/proj']); // 读面带参(project 作用域两级清单)
    expect(agentsViewCalls).toEqual(['/w/proj']); // 成员选择器数据源同 root
    // gating 契约:行不带 enabled 字段 → 开关不渲染(诚实休眠)
    expect(container.querySelector('button[role="switch"]')).toBeNull();
  });

  it('启停开关 op 形状:enabled:true 卡切停 → {op:disable, scope:project, root, id};重拉翻转后再切 → {op:enable,...}', async () => {
    const { conn, opCalls } = connOf([row({ enabled: true })], { next: [row({ enabled: false })] });
    render(<TeamsPane conn={conn} root="/w/proj" />);
    const sw = (await screen.findByRole('switch', { name: 'Enable core' })) as HTMLButtonElement;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    await waitFor(() => expect(opCalls).toEqual([{ op: 'disable', scope: 'project', root: '/w/proj', id: 'core' }]));
    // 重拉(next enabled:false)后开关态翻转为 off → 再切 = op enable
    const sw2 = (await screen.findByRole('switch', { name: 'Enable core' })) as HTMLButtonElement;
    expect(sw2.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw2);
    await waitFor(() =>
      expect(opCalls).toEqual([
        { op: 'disable', scope: 'project', root: '/w/proj', id: 'core' },
        { op: 'enable', scope: 'project', root: '/w/proj', id: 'core' },
      ]),
    );
  });

  it('启停 global 作用域:scope=global 下清单省参,开关 op scope=global 省参 root', async () => {
    const { conn, teamsViewCalls, opCalls } = connOf([row({ source: 'global', enabled: false })]);
    render(<TeamsPane conn={conn} root="/w/proj" scope="global" />);
    const sw = await screen.findByRole('switch', { name: 'Enable core' });
    await waitFor(() => expect(teamsViewCalls).toEqual([undefined])); // 仅全局清单
    fireEvent.click(sw);
    await waitFor(() => expect(opCalls).toEqual([{ op: 'enable', scope: 'global', id: 'core' }])); // 省参 root
  });

  it('编辑提交形状:id 锁定/teamBody 全文回填/成员复选+builtins∪entries 数据源(`id — name`)/Save = upsert(members 合并去重、lead ∈ members、缺省键不落、enabled 显式落)/保存后重拉', async () => {
    const { conn, opCalls, teamsViewCalls, bodyCalls } = connOf(
      [row({ bodyPreview: 'short' })],
      {
        builtins: [{ role: 'builder', name: 'Builder', framing: 'implements plan steps' }],
        agents: [agentRow(), agentRow({ id: 'writer', name: 'Scribe' })],
        fullBody: 'full charter text',
      },
    );
    render(<TeamsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit core Project' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit core' });
    expect(dialog).toBeDefined();
    const idInput = screen.getByLabelText('team id') as HTMLInputElement;
    expect(idInput.value).toBe('core');
    expect(idInput.readOnly).toBe(true); // id 编辑态锁定(目录名)
    // G8d 同款全文装载:编辑钮即拉 teamBody 播种全文(成功后截断守卫退役)
    await waitFor(() => expect(bodyCalls).toEqual([['project', 'core', '/w/proj']]));
    const bodyArea = screen.getByLabelText('team body') as HTMLTextAreaElement;
    await waitFor(() => expect(bodyArea.value).toBe('full charter text'));
    // 成员=已选卡片（可移除）+ 下拉筛选选择器（已选项 ✓）
    expect(screen.getByRole('button', { name: 'Remove dev' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Remove writer' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    const devOpt = screen.getByLabelText('team member dev');
    expect(devOpt.getAttribute('aria-selected')).toBe('true'); // 已选下拉显 ✓
    expect(devOpt.querySelector('.sx-dd-opt-check')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    expect(screen.getByText('Scribe')).toBeDefined();
    fireEvent.change(screen.getByLabelText('team name'), { target: { value: 'Core renamed' } });
    fireEvent.change(screen.getByLabelText('team description'), { target: { value: '  docs  ' } });
    fireEvent.change(screen.getByLabelText('team version'), { target: { value: '0.2.0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove dev' })); // 卡片移除 dev(原 lead)
    fireEvent.click(screen.getByRole('button', { name: 'team lead' })); // lead Select 选项=当前 members（图标+名称）
    const leadOpt = screen.getByRole('option', { name: /Scribe/ }); // 选项名=智能体名称(+id 描述)
    expect(leadOpt.querySelector('.sx-dd-opt-leading')).not.toBeNull(); // 领导者选项带图标
    expect(leadOpt.querySelector('.sx-dd-opt-desc')?.textContent).toBe('writer');
    fireEvent.click(leadOpt);
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        {
          op: 'upsert',
          scope: 'project',
          root: '/w/proj',
          id: 'core',
          frontmatter: { name: 'Core renamed', description: 'docs', version: '0.2.0', members: ['writer'], lead: 'writer', enabled: true },
          body: 'full charter text',
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); // 成功关弹窗
    await waitFor(() => expect(teamsViewCalls).toEqual(['/w/proj', '/w/proj'])); // 保存后重拉

    // 失效 lead 守卫:复开移除原 lead(dev) 且不改 lead 选择 → 提交不带 lead 键(lead ∈ members)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit core Project' }));
    await screen.findByRole('dialog', { name: 'Edit core' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove dev' }));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls[1]).toEqual({
        op: 'upsert',
        scope: 'project',
        root: '/w/proj',
        id: 'core',
        // toEqual 整体精配——frontmatter 无 lead 键即断言失效 lead 不落(lead ∈ members 守卫)
        frontmatter: { name: 'Core Team', description: 'does core work', version: '0.1.0', members: ['writer'], enabled: true },
        body: 'full charter text',
      }),
    );
  });

  it('新增:坏 id(非 kebab)行内拦零 op;合规提交 = upsert(members=下拉筛选添加卡片合并、去重保首现;空缺省键不落)', async () => {
    const { conn, opCalls } = connOf([], {
      builtins: [{ role: 'builder', name: 'Builder', framing: 'implements plan steps' }],
      agents: [agentRow()],
    });
    render(<TeamsPane conn={conn} root="/w/proj" />);
    expect(await screen.findByText('No teams.')).toBeDefined(); // 空清单空态
    fireEvent.click(screen.getByRole('button', { name: '+ New' }));
    await screen.findByRole('dialog', { name: 'New team' });
    fireEvent.change(screen.getByLabelText('team id'), { target: { value: 'Core_Team' } }); // 大写+下划线≠kebab
    fireEvent.change(screen.getByLabelText('team name'), { target: { value: 'Core Team' } });
    // 下拉筛选：输入过滤后选中 builder，再选 dev(第二次打开重置筛选)
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    fireEvent.change(screen.getByLabelText('Filter members'), { target: { value: 'builder' } });
    expect(screen.getByLabelText('team member builder')).toBeDefined();
    expect(screen.queryByLabelText('team member dev')).toBeNull(); // 筛选命中仅 builder
    fireEvent.click(screen.getByLabelText('team member builder'));
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    fireEvent.click(screen.getByLabelText('team member dev'));
    expect(screen.getByText('Builder')).toBeDefined();
    expect(screen.getByText('Developer')).toBeDefined();
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByRole('alert')).toBeDefined(); // kebab 词法行内拦(daemon 400 同文案)
    expect(opCalls).toEqual([]);
    fireEvent.change(screen.getByLabelText('team id'), { target: { value: 'core-team' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        {
          op: 'upsert',
          scope: 'project',
          root: '/w/proj',
          id: 'core-team',
          frontmatter: { name: 'Core Team', members: ['builder', 'dev'], enabled: true },
          body: '',
        },
      ]),
    );
  });

  it('refreshTick 变化触发重拉(config-changed teams 键外部改动信号)', async () => {
    const { conn, teamsViewCalls } = connOf([row()]);
    const { rerender } = render(<TeamsPane conn={conn} root="/w/proj" refreshTick={0} />);
    await screen.findByText('core');
    expect(teamsViewCalls).toEqual(['/w/proj']);
    rerender(<TeamsPane conn={conn} root="/w/proj" refreshTick={1} />);
    await waitFor(() => expect(teamsViewCalls).toEqual(['/w/proj', '/w/proj']));
  });

  it('删除两段确认:同 aria-label 武装+确认 → {op:delete, scope:project, root, id}', async () => {
    const { conn, opCalls } = connOf([row()]);
    render(<TeamsPane conn={conn} root="/w/proj" />);
    await screen.findByRole('button', { name: 'Delete core Project' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete core Project' })); // 武装
    fireEvent.click(screen.getByRole('button', { name: 'Delete core Project' })); // 确认(段名恒定)
    await waitFor(() => expect(opCalls).toEqual([{ op: 'delete', scope: 'project', root: '/w/proj', id: 'core' }]));
  });

  it('团队卡同智能体样式:去掉详情,编辑/删除图标在开关左侧,描述替代成员列表', async () => {
    const { conn } = connOf([row({ enabled: true })]);
    const { container } = render(<TeamsPane conn={conn} root="/w/proj" />);
    await screen.findByText('core');
    const card = container.querySelector('.sx-rc.sx-rc-row')!;
    const acts = card.querySelector('.sx-rc-head-acts')!;
    const sw = card.querySelector('button[role="switch"]')!;
    expect(acts.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // 动作簇在开关左侧
    expect(acts.querySelectorAll('button')).toHaveLength(2); // 编辑/删除图标钮
    expect(screen.queryByRole('button', { name: /Details/ })).toBeNull();
    expect(screen.queryByText('Team charter.')).toBeNull();
    expect(screen.getByText('does core work')).toBeDefined();
    expect(card.querySelector('.sx-agent-row-icon')).not.toBeNull();
  });

  it('成员下拉筛选:输入筛选/选中加卡/卡可移除/已选✓;领导者显示图标+名称', async () => {
    const { conn } = connOf(
      [row({ members: ['dev'], lead: 'dev' })],
      {
        builtins: [{ role: 'builder', name: 'Builder', framing: 'implements plan steps' }],
        agents: [agentRow(), agentRow({ id: 'writer', name: 'Scribe', description: 'writes docs' })],
      },
    );
    render(<TeamsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit core Project' }));
    await screen.findByRole('dialog', { name: 'Edit core' });
    expect(screen.getByRole('button', { name: 'Remove dev' })).toBeDefined(); // 已选成员卡
    const addTrigger = screen.getByRole('button', { name: 'Add member' });
    expect(addTrigger.textContent).toBe('Select an agent'); // 占位不带省略号
    fireEvent.click(addTrigger);
    const devOpt = screen.getByLabelText('team member dev');
    expect(devOpt.getAttribute('aria-selected')).toBe('true');
    expect(devOpt.querySelector('.sx-dd-opt-check')).not.toBeNull(); // 已选下拉 ✓
    expect(screen.getByLabelText('team member builder')).toBeDefined();
    expect(screen.getByLabelText('team member writer')).toBeDefined();
    const filterInput = screen.getByLabelText('Filter members');
    expect(filterInput.getAttribute('placeholder')).toBe('Filter members'); // 筛选占位不带省略号
    expect(filterInput.closest('.sx-dd-filter')).not.toBeNull();
    const pop = document.querySelector('.sx-member-pop')!;
    expect(pop.querySelector(':scope > .sx-dd-filter')).not.toBeNull(); // 筛选头固定在滚动列表外(纵向条不越过搜索区)
    expect(pop.querySelector(':scope > .sx-dd-options')).not.toBeNull();
    // 输入筛选
    fireEvent.change(filterInput, { target: { value: 'scr' } });
    expect(screen.getByLabelText('team member writer')).toBeDefined();
    expect(screen.queryByLabelText('team member dev')).toBeNull();
    expect(screen.queryByLabelText('team member builder')).toBeNull();
    // 选中一个 → 添加卡片（弹层收起，筛选清空）
    fireEvent.click(screen.getByLabelText('team member writer'));
    expect(screen.queryByRole('listbox', { name: 'Members' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove writer' })).toBeDefined();
    // 卡片移除
    fireEvent.click(screen.getByRole('button', { name: 'Remove dev' }));
    expect(screen.queryByRole('button', { name: 'Remove dev' })).toBeNull();
    // 领导者下拉=图标+名称（trigger 选中后同显）
    fireEvent.click(screen.getByRole('button', { name: 'team lead' }));
    const scribe = screen.getByRole('option', { name: /Scribe/ });
    expect(scribe.querySelector('.sx-dd-opt-leading')).not.toBeNull(); // 领导者=图标+名称+描述(同成员下拉)
    expect(scribe.querySelector('.sx-dd-opt-desc')?.textContent).toBe('writer');
    fireEvent.click(scribe);
    const leadTrigger = screen.getByRole('button', { name: 'team lead' });
    expect(leadTrigger.querySelector('.sx-dd-opt-leading')).not.toBeNull();
    expect(leadTrigger.textContent).toContain('Scribe');
  });

  it('成员下拉下方空间不足时翻转到上方', async () => {
    const { conn } = connOf([row({ members: ['dev'] })], { agents: [agentRow()] });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this.classList.contains('sx-member-picker')) {
        return { ...orig.call(this), top: 120, bottom: window.innerHeight } as DOMRect;
      }
      return orig.call(this);
    };
    try {
      render(<TeamsPane conn={conn} root="/w/proj" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Edit core Project' }));
      await screen.findByRole('dialog', { name: 'Edit core' });
      fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
      await waitFor(() => expect(document.querySelector('.sx-member-pop.sx-dd-pop-up')).not.toBeNull());
    } finally {
      HTMLElement.prototype.getBoundingClientRect = orig;
    }
  });

  it('成员下拉高度约 4 项（224px）：下方够放时保持在下方展开', async () => {
    const { conn } = connOf([row({ members: ['dev'] })], { agents: [agentRow()] });
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origOH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this.classList.contains('sx-member-picker')) {
        return { ...origRect.call(this), top: 300, bottom: window.innerHeight - 250 } as DOMRect;
      }
      return origRect.call(this);
    };
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('sx-member-pop') ? 224 : 0;
      },
    });
    try {
      render(<TeamsPane conn={conn} root="/w/proj" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Edit core Project' }));
      await screen.findByRole('dialog', { name: 'Edit core' });
      fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
      await waitFor(() => expect(document.querySelector('.sx-member-pop.sx-dd-filter-pop')).not.toBeNull());
      await new Promise((r) => setTimeout(r, 50)); // 等 useDropUp rAF 判定（下方 250px ≥ 224+16）
      expect(document.querySelector('.sx-member-pop.sx-dd-pop-up')).toBeNull();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      if (origOH !== undefined) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOH);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
    }
  });
});
