
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentsPane } from '../AgentsPane';
import type { AgentsPaneConn } from '../AgentsPane';
import { setLanguage } from '../../i18n';
import type { Connection, AgentEntryView, BuiltinRole } from '../../connection';

/**
 * Task 23 AgentsPane 重构桩测(卡片化+enabled 开关+编辑弹窗+SearchBar):
 * conn 全桩(agentsView/putAgentOp/agentBody 三面,不出网),用例沿 task brief——
 * ①卡片渲染(2026-12-19 自定义卡二改:logo 槽/id·名·徽标同行/chips+描述内联,零「详情」折叠零
 *   bodyPreview/shadowed 灰显/外置条目产品 logo/builtins 预设卡+模型下拉/开关/warnings;自定义行无 enabled
 *   字段=daemon 未富化 → 开关不渲染的 gating 契约);②启停开关 op 形状(enable/disable,
 *   project 带 root/global 省参);③编辑提交形状(EditorModal 居中模态:upsert scope=卡 source;id 编辑态锁定;
 *   截断守卫兜底仍在);④SearchBar 搜索过滤(200ms 防抖);⑤refreshTick 变化触发重拉;
 * ⑥工具栏作用域下拉切换上抛+壳换发 scope 后按新作用域重拉(2026-10-29 三件套入页)。
 * (2026-10-29 去兼容清理:旧位置卡「Old location」标注与 Migrate 钮随 oldLocation 字段/op migrate
 * 一并退役——agents 只认标准两级落位,GUI 无迁移面)
 * 测试基准语言钉 en(test-setup G14.104),断言单语 en;末段产品语言迁移块(msg/describe)按例内
 * setLanguage('zh') 渲染后于用例尾恢复 en(不在 finally 恢复为既有登记的缓宽项)。
 */

/** putAgentOp 输入形(connection.ts 内联签名提取——桩记录类型用,McpPane.test McpOpInput 同款) */
type AgentsOpInput = Parameters<Connection['putAgentOp']>[0];

/** 行构造器:daemon GET /settings/agents view.entries 行形(AgentEntryView)的合法缺省,逐例覆写差面 */
const row = (over: Partial<AgentEntryView> = {}): AgentEntryView => ({
  id: 'dev',
  name: 'Developer',
  description: 'writes code',
  memory: true,
  isolation: 'worktree',
  source: 'project',
  shadowed: false,
  bodyPreview: 'You are a developer.',
  ...over,
});

/** conn 桩:三面调用记录(agentsView 首答 initial,重拉答 next——未给 next 重拉仍答 initial;
 *  putAgentOp 可编程拒;agentBody 缺省拒——G8d 全文装载失败回退预览面,给 body 则答全文;
 *  extList=外置清单(卡产品 logo 路由源)) */
const connOf = (
  initial: AgentEntryView[],
  opts: { builtins?: BuiltinRole[]; warnings?: string[]; next?: AgentEntryView[]; opReject?: Error; fullBody?: string; extList?: Array<{ id: string; name: string; description?: string; command: string }> } = {},
): {
  conn: AgentsPaneConn;
  agentsViewCalls: Array<string | undefined>;
  opCalls: AgentsOpInput[];
  bodyCalls: Array<['project' | 'global', string, string | undefined]>;
} => {
  const agentsViewCalls: Array<string | undefined> = [];
  const opCalls: AgentsOpInput[] = [];
  const bodyCalls: Array<['project' | 'global', string, string | undefined]> = [];
  let n = 0;
  return {
    conn: {
      agentsView(root?: string) {
        agentsViewCalls.push(root);
        const entries = n++ === 0 || opts.next === undefined ? initial : opts.next;
        return Promise.resolve({ builtins: opts.builtins ?? [], view: { entries, warnings: opts.warnings ?? [] } });
      },
      putAgentOp(input: AgentsOpInput) {
        opCalls.push(input); // 先记录后判拒——拒绝路径同样断言 op 形状
        if (opts.opReject !== undefined) return Promise.reject(opts.opReject);
        return Promise.resolve();
      },
      agentBody(scope, id, root) {
        bodyCalls.push([scope, id, root]);
        return opts.fullBody !== undefined
          ? Promise.resolve({ body: opts.fullBody })
          : Promise.reject(new Error(`/settings/agents/body -> 404`));
      },
      externalAgentsList() {
        return Promise.resolve(opts.extList ?? []);
      },
      agentModelMenu() {
        return Promise.resolve([]);
      },
    },
    agentsViewCalls,
    opCalls,
    bodyCalls,
  };
};

describe('AgentsPane(卡片化+启停)', () => {
  it('卡片渲染(外置智能体横卡同构):logo 槽(Bot 兜底)/id 标题·名·来源徽标同行/属性 chips+描述内联(零「详情」折叠零 bodyPreview)/shadowed 灰显/builtins 预设卡+模型下拉/开关/warnings;自定义行无 enabled 字段 → 开关不渲染(gating 契约)', async () => {
    const { conn, agentsViewCalls } = connOf(
      [row(), row({ id: 'shared', name: 'Shared G', description: undefined, memory: undefined, isolation: undefined, executor: undefined, source: 'global', shadowed: true, bodyPreview: '全局版。' })],
      {
        builtins: [{ role: 'builder', name: 'Builder', framing: 'implements plan steps' }],
        warnings: ['agents/broken/agent.md: frontmatter parse failed'],
      },
    );
    const { container } = render(<AgentsPane conn={conn} root="/w/proj" />);
    expect(await screen.findByText('Developer')).toBeDefined(); // 卡标题=name(去 id)
    expect(screen.queryByText('dev')).toBeNull(); // id 不再上屏
    expect(screen.getByText('Project')).toBeDefined(); // SourceBadge en 钉(项目来源仍标)
    expect(screen.queryByText('Global')).toBeNull(); // 全局标签退役
    expect(screen.getByText('writes code')).toBeDefined(); // 描述内联(行2 chips 后)
    expect(screen.getByText('Cross-session memory')).toBeDefined(); // 属性 chips(用户可读文案)
    expect(screen.getByText('Isolated workspace')).toBeDefined();
    expect(screen.getByText('Shadowed by project')).toBeDefined(); // shadowed 标注沿现数据
    expect(screen.getByText('Builder')).toBeDefined(); // 预设智能体卡(name+framing 同行)
    expect(screen.getByText('implements plan steps')).toBeDefined();
    expect(screen.queryByText('builder')).toBeNull(); // role id 不再上屏
    // 预设行右侧:模型下拉（跟随主对话）+启停开关（2026-12-19 用户裁定）——自定义卡行不带 enabled
    // 字段仍零开关(gating 契约只对自定义卡;预设行走全局覆写,恒渲染)
    expect(screen.getByLabelText('Model Builder')).toBeDefined();
    expect(screen.getByRole('switch', { name: 'Enable Builder' })).not.toBeNull();
    expect(screen.getByText('Preset agents')).toBeDefined();
    expect(screen.getByText('Custom agents')).toBeDefined();
    const devLi = container.querySelectorAll('ul.sx-rc-list > li')[0]!;
    expect(devLi.querySelector('button[role="switch"]')).toBeNull();
    expect(screen.getByText(/frontmatter parse failed/)).toBeDefined(); // warnings 告警条
    expect(agentsViewCalls).toEqual(['/w/proj']); // 读面带参(project 作用域两级清单)
    // gating 契约(自定义卡):行不带 enabled 字段 → 卡内零开关(诚实休眠,富化后自动点亮);
    // 预设行恒带模型下拉+启停开关(全局覆写,2026-12-19 用户裁定)
    expect(container.querySelector('ul.sx-rc-list > li button[role="switch"]')).toBeNull();
    expect(container.querySelector('.sx-agent-builtins button[role="switch"]')).not.toBeNull();
    // 2026-12-19 二改卡形:logo 槽 28px(Bot 兜底 svg 在场)+行内描述,零「详情」折叠零 bodyPreview
    expect(devLi.querySelector('.sx-agent-row-icon svg')).not.toBeNull();
    expect(devLi.querySelector('.sx-ext-line2 .sx-agent-desc')?.textContent).toBe('writes code');
    expect(devLi.querySelector('details')).toBeNull();
    expect(devLi.querySelector('pre')).toBeNull();
    expect(devLi.querySelector('.sx-rc-head-acts .sx-iconbtn')).not.toBeNull(); // Edit 图标钮簇
  });

  it('外置执行条目卡出产品原厂 logo(externalAgent id → command 对位);custom/表外=Bot 兜底', async () => {
    const { conn } = connOf(
      [row({ id: 'cc', name: 'Claude Dev', executor: undefined, memory: undefined, isolation: undefined, externalAgent: 'cc-1' }), row({ id: 'plain', name: 'Plain', executor: undefined, memory: undefined, isolation: undefined })],
      { extList: [{ id: 'cc-1', name: 'Claude Code', command: 'claude' }] },
    );
    const { container } = render(<AgentsPane conn={conn} root="/w/proj" />);
    expect(await screen.findByText('Claude Dev')).toBeDefined();
    const lis = container.querySelectorAll('ul.sx-rc-list > li');
    // 外置条目:预置 logo 内联 svg(claude 官方原标);非外置:Bot 兜底(lucide svg)
    expect(lis[0]!.querySelector('.sx-agent-row-icon .sx-ext-logo svg')).not.toBeNull();
    expect(lis[1]!.querySelector('.sx-agent-row-icon .sx-ext-logo')).toBeNull();
    expect(lis[1]!.querySelector('.sx-agent-row-icon svg')).not.toBeNull();
  });

  it('启停开关 op 形状:enabled:true 卡切停 → {op:disable, scope:project, root, id};重拉后再切 → {op:enable,...}', async () => {
    const { conn, opCalls } = connOf([row({ enabled: true })], { next: [row({ enabled: false })] });
    render(<AgentsPane conn={conn} root="/w/proj" />);
    const sw = (await screen.findByRole('switch', { name: 'Enable dev' })) as HTMLButtonElement;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    await waitFor(() => expect(opCalls).toEqual([{ op: 'disable', scope: 'project', root: '/w/proj', id: 'dev' }]));
    // 重拉(next enabled:false)后开关态翻转为 off → 再切 = op enable
    const sw2 = (await screen.findByRole('switch', { name: 'Enable dev' })) as HTMLButtonElement;
    expect(sw2.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw2);
    await waitFor(() => expect(opCalls).toEqual([{ op: 'disable', scope: 'project', root: '/w/proj', id: 'dev' }, { op: 'enable', scope: 'project', root: '/w/proj', id: 'dev' }]));
  });

  it('启停开关 global 作用域:scope=global 下清单省参,开关 op scope=global 省参 root', async () => {
    const { conn, agentsViewCalls, opCalls } = connOf([row({ source: 'global', enabled: false })]);
    render(<AgentsPane conn={conn} root="/w/proj" scope="global" />);
    const sw = await screen.findByRole('switch', { name: 'Enable dev' });
    await waitFor(() => expect(agentsViewCalls).toEqual([undefined])); // 仅全局清单
    fireEvent.click(sw);
    await waitFor(() => expect(opCalls).toEqual([{ op: 'enable', scope: 'global', id: 'dev' }])); // 省参 root
  });

  it('编辑提交形状:EditorDrawer(Edit dev)id 锁定 → Save = putAgentOp {op:upsert, scope:project, root, id, frontmatter, body};缺省键不落', async () => {
    const { conn, opCalls, agentsViewCalls, bodyCalls } = connOf([row({ bodyPreview: 'short body', isolation: undefined, executor: undefined })], { fullBody: 'full body text' });
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit dev(Project)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Developer' }); // 2026-12-19 标题显名称(非 id)
    expect(dialog).toBeDefined();
    const idInput = screen.getByLabelText('agent id') as HTMLInputElement;
    expect(idInput.value).toBe('dev');
    expect(idInput.readOnly).toBe(true); // id 编辑态锁定(目录名)
    expect(idInput.disabled).toBe(true); // 编辑态同时 disabled(灰显禁用,值仍留 state)
    fireEvent.change(screen.getByLabelText('agent name'), { target: { value: 'Dev renamed' } });
    fireEvent.change(screen.getByLabelText('agent description'), { target: { value: '  docs  ' } });
    fireEvent.change(screen.getByLabelText('agent body'), { target: { value: '正文内容' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        {
          op: 'upsert',
          scope: 'project',
          root: '/w/proj',
          id: 'dev',
          frontmatter: { name: 'Dev renamed', description: 'docs', memory: true },
          body: '正文内容',
        },
      ]),
    );
    // G8d 全文装载面保留:编辑钮即拉 agentBody 播种全文(成功后守卫退役)
    await waitFor(() => expect(bodyCalls).toEqual([['project', 'dev', '/w/proj']]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); // 成功关抽屉
    await waitFor(() => expect(agentsViewCalls).toEqual(['/w/proj', '/w/proj'])); // 保存后重拉
  });

  it('截断守卫兜底:agentBody 拒(404)回退 200 字预览播种,未改写正文保存 → 行内示错+零 op;改写正文放行', async () => {
    const { conn, opCalls } = connOf([row({ description: undefined, bodyPreview: 'x'.repeat(200) })]);
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit dev(Project)' }));
    await screen.findByRole('dialog', { name: 'Edit Developer' });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByRole('alert')).toBeDefined(); // 截断守卫行内示错
    expect(opCalls).toEqual([]); // 零 op 落盘
    fireEvent.change(screen.getByLabelText('agent body'), { target: { value: '改写后的完整正文' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(opCalls).toHaveLength(1));
    expect(opCalls[0]).toMatchObject({ op: 'upsert', scope: 'project', root: '/w/proj', id: 'dev', body: '改写后的完整正文' });
  });

  it('新增:+ New → EditorDrawer(New agent)id 可编辑 → Save = upsert op(缺省 isolation/executor 不落);坏 id 行内拦', async () => {
    const { conn, opCalls } = connOf([]);
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New' }));
    await screen.findByRole('dialog', { name: 'New agent' });
    fireEvent.change(screen.getByLabelText('agent id'), { target: { value: '../evil' } });
    fireEvent.change(screen.getByLabelText('agent name'), { target: { value: 'Writer' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByRole('alert')).toBeDefined(); // id 安全面行内拦(路径穿越)
    expect(opCalls).toEqual([]);
    fireEvent.change(screen.getByLabelText('agent id'), { target: { value: 'writer' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([{ op: 'upsert', scope: 'project', root: '/w/proj', id: 'writer', frontmatter: { name: 'Writer' }, body: '' }]),
    );
  });

  it('执行器下拉带筛选框:输入过滤外置实例选项并按选中落 external:<id>', async () => {
    const { conn, opCalls } = connOf([], {
      extList: [
        { id: 'cc', name: 'Claude Code', description: 'claude code 专业本地智能体', command: 'claude' },
        { id: 'codex', name: 'Codex', description: 'codex cli', command: 'codex' },
        { id: 'gemini', name: 'Gemini', description: 'gemini cli', command: 'gemini' },
      ],
    });
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New' }));
    await screen.findByRole('dialog', { name: 'New agent' });
    fireEvent.change(screen.getByLabelText('agent id'), { target: { value: 'writer' } });
    fireEvent.change(screen.getByLabelText('agent name'), { target: { value: 'Writer' } });
    fireEvent.click(screen.getByRole('button', { name: 'agent executor' }));
    const filter = screen.getByLabelText('Filter executors') as HTMLInputElement;
    expect(filter.closest('.sx-dd-filter')).not.toBeNull();
    fireEvent.change(filter, { target: { value: 'codex' } });
    expect(screen.getByRole('option', { name: /Codex/ })).toBeDefined();
    expect(screen.queryByRole('option', { name: /Claude Code/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /Gemini/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Codex/ }));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        { op: 'upsert', scope: 'project', root: '/w/proj', id: 'writer', frontmatter: { name: 'Writer', executor: 'external:codex' }, body: '' },
      ]),
    );
  });

  it('执行器下拉下方空间不足时翻转到上方（共享 Select useDropUp）', async () => {
    const { conn } = connOf([]);
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this.classList.contains('sx-dd')) {
        return { ...orig.call(this), top: 120, bottom: window.innerHeight } as DOMRect;
      }
      return orig.call(this);
    };
    try {
      render(<AgentsPane conn={conn} root="/w/proj" />);
      fireEvent.click(await screen.findByRole('button', { name: '+ New' }));
      await screen.findByRole('dialog', { name: 'New agent' });
      fireEvent.click(screen.getByRole('button', { name: 'agent executor' }));
      await waitFor(() => expect(document.querySelector('.sx-editor-modal-backdrop .sx-dd-pop.sx-dd-pop-up')).not.toBeNull());
    } finally {
      HTMLElement.prototype.getBoundingClientRect = orig;
    }
  });

  it('跨会话记忆/独立工作区开关与执行器 Select:开启落 memory/isolation;默认执行器不落键', async () => {
    const { conn, opCalls } = connOf([]);
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New' }));
    await screen.findByRole('dialog', { name: 'New agent' });
    fireEvent.change(screen.getByLabelText('agent id'), { target: { value: 'writer' } });
    fireEvent.change(screen.getByLabelText('agent name'), { target: { value: 'Writer' } });
    const memory = screen.getByRole('switch', { name: 'Cross-session memory' });
    const isolated = screen.getByRole('switch', { name: 'Isolated workspace' });
    expect(memory.getAttribute('aria-checked')).toBe('false');
    expect(isolated.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/own memory across conversations/)).toBeDefined();
    expect(screen.getByText(/separate Git worktree/)).toBeDefined();
    fireEvent.click(memory);
    fireEvent.click(isolated);
    expect(memory.getAttribute('aria-checked')).toBe('true');
    expect(isolated.getAttribute('aria-checked')).toBe('true');
    // 执行器语义(2026-12-19 重定义):默认（内置智能体）+ 外置实例 external:<id>;选默认 → executor/model 键不落
    fireEvent.click(screen.getByRole('button', { name: 'agent executor' }));
    fireEvent.click(screen.getByRole('option', { name: /Default \(built-in agent\)/ }));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        { op: 'upsert', scope: 'project', root: '/w/proj', id: 'writer', frontmatter: { name: 'Writer', memory: true, isolation: 'worktree' }, body: '' },
      ]),
    );
  });

  it('编辑态关闭跨会话记忆/独立工作区:保存不再落 memory/isolation 键', async () => {
    const { conn, opCalls } = connOf([row({ bodyPreview: 'short body' })]);
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit dev(Project)' }));
    await screen.findByRole('dialog', { name: 'Edit Developer' });
    const memory = screen.getByRole('switch', { name: 'Cross-session memory' });
    const isolated = screen.getByRole('switch', { name: 'Isolated workspace' });
    expect(memory.getAttribute('aria-checked')).toBe('true');
    expect(isolated.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(memory);
    fireEvent.click(isolated);
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        { op: 'upsert', scope: 'project', root: '/w/proj', id: 'dev', frontmatter: { name: 'Developer', description: 'writes code' }, body: 'short body' },
      ]),
    );
  });

  it('搜索过滤:SearchBar 200ms 防抖后按 id/name 过滤,清空恢复', async () => {
    const { conn } = connOf([row(), row({ id: 'writer', name: 'Scribe', description: undefined })]);
    render(<AgentsPane conn={conn} root="/w/proj" />);
    expect(await screen.findByText('Developer')).toBeDefined();
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'scri' } });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.queryByText('Developer')).toBeNull(); // 不匹配卡滤除
      expect(screen.getByText('Scribe')).toBeDefined();
      fireEvent.change(screen.getByLabelText('Search'), { target: { value: '' } });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText('Developer')).toBeDefined(); // 清空恢复
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshTick 变化触发重拉(config-changed 外部改动信号)', async () => {
    const { conn, agentsViewCalls } = connOf([row()]);
    const { rerender } = render(<AgentsPane conn={conn} root="/w/proj" refreshTick={0} />);
    await screen.findByText('Developer');
    expect(agentsViewCalls).toEqual(['/w/proj']);
    rerender(<AgentsPane conn={conn} root="/w/proj" refreshTick={1} />);
    await waitFor(() => expect(agentsViewCalls).toEqual(['/w/proj', '/w/proj']));
  });

  it('工具栏作用域下拉(2026-10-29 目标选择器):切换上抛目标 root 字符串(\'\'=全局);壳换发 root+scope 后按新目标重拉(global 省参)', async () => {
    const { conn, agentsViewCalls } = connOf([row({ source: 'global' })]);
    const raised: string[] = [];
      const { rerender } = render(<AgentsPane conn={conn} root="/w/proj" scope="project" onScopeChange={(v) => raised.push(v)} />);
    await screen.findByText('Developer');
    await waitFor(() => expect(agentsViewCalls).toEqual(['/w/proj']));
    fireEvent.click(screen.getByRole('button', { name: 'Settings scope' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Global' }));
    expect(raised).toEqual(['']); // 只上抛(''=全局,状态留壳层)
    // 壳回写 targetRoot('')后随 props 回流(scope=global+root=''):读面按新目标重拉(global 省参)
    rerender(<AgentsPane conn={conn} root="" scope="global" onScopeChange={(v) => raised.push(v)} />);
    await waitFor(() => expect(agentsViewCalls).toEqual(['/w/proj', undefined]));
  });
});

describe('AgentsPane 产品语言迁移(msg/describe 随语言切换)', () => {
  it('开关说明随语言切换(describe):zh 渲染跨会话记忆/独立工作区的注册说明文本,恢复 en 收尾', () => {
    setLanguage('zh');
    const { conn } = connOf([]);
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(screen.getByRole('button', { name: '+ 新增' }));
    expect(screen.getByText('让这个智能体跨会话保留自己的记忆。')).toBeTruthy();
    expect(screen.getByText('在单独的 Git 工作树中运行。')).toBeTruthy();
    setLanguage('en');
  });

  it('chips 经 msg() 随语言(zh):跨会话记忆/独立工作区/被项目遮蔽 中文渲染,恢复 en 收尾', async () => {
    setLanguage('zh');
    const { conn } = connOf(
      [row(), row({ id: 'shared', name: 'Shared G', description: undefined, memory: undefined, isolation: undefined, executor: undefined, source: 'global', shadowed: true, bodyPreview: '全局版。' })],
    );
    render(<AgentsPane conn={conn} root="/w/proj" />);
    expect(await screen.findByText('Developer')).toBeDefined(); // 清单异步落位后再钉 chips
    expect(screen.getByText('跨会话记忆')).toBeTruthy();
    expect(screen.getByText('独立工作区')).toBeTruthy();
    expect(screen.getByText('被项目遮蔽')).toBeTruthy();
    setLanguage('en');
  });

  it('开关说明 en 钉注册规范值:独立工作区说明含 this role(迁移前旧文无——P1 规范值 RED 信号)', () => {
    const { conn } = connOf([]);
    render(<AgentsPane conn={conn} root="/w/proj" />);
    fireEvent.click(screen.getByRole('button', { name: '+ New' }));
    expect(screen.getByText("Keeps this role's own memory across conversations.")).toBeTruthy();
    expect(screen.getByText('Runs this role in a separate Git worktree.')).toBeTruthy();
  });
});
