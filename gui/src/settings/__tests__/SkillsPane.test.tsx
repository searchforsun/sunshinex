import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SkillsPane } from '../SkillsPane';
import type { SkillsPaneConn } from '../SkillsPane';
import type { SkillsGroup } from '../../connection';

/**
 * Task 25 SkillsPane 遮蔽标注桩测:conn 全桩(skillsGroups 单面,不出网),用例沿 task brief——
 * ①遮蔽标注渲染+gating(行带 shadowedBy 字段 → 卡灰显+「被 <来源> 同名技能遮蔽」角标+sourceDir
 *   tip;无字段卡零角标零灰显——gating 契约沿 T23);②跨组同 id 去重保持(先者胜),shadowedBy
 *   随保留行透出;③refreshTick 变化触发重拉;④工具栏项目下拉=ScopeSelect v2 统一件(2026-12-16
 *   用户裁定「设置页所有项目选择复用工作区项目下拉框」)——行=全部项目|全局|注册项目(行图标/
 *   筛选/行⋯编辑族全组件);'all'(缺省)走 scope=all 数据路径且壳层不上抛(壳不下发 root,
 *   pane 自持拉取);全局/项目两态上抛同步壳 targetRoot 并按对应目标重拉;触发条带选中目标
 *   前缀图标;定宽 sx-dd-fixed。
 * 测试基准语言钉 en(test-setup G14.104),断言单语 en。
 */

type SkillsRow = SkillsGroup['skills'][number];

/** 行构造器:daemon GET /settings/skills 应答行的合法缺省,逐例覆写差面 */
const row = (id: string, over: Partial<SkillsRow> = {}): SkillsRow => ({ id, ...over });

/** conn 桩:skillsGroups 调用记录([root 归一 '', all]);首答 initial,重拉答 next;settings 桩
 *  (disabledSkills 键值可配)+ putSettings 调用记录(2026-11-07 加载开关面) */
const connOf = (
  initial: SkillsGroup[],
  opts: { next?: SkillsGroup[]; disabledSkills?: string; envOverride?: boolean } = {},
): { conn: SkillsPaneConn; calls: Array<[string, boolean]>; puts: Array<Record<string, string | number | null>> } => {
  const calls: Array<[string, boolean]> = [];
  const puts: Array<Record<string, string | number | null>> = [];
  let n = 0;
  let cur = opts.disabledSkills;
  return {
    conn: {
      skillsGroups(root?: string, all?: boolean) {
        calls.push([root ?? '', all === true]);
        return Promise.resolve({ groups: n++ === 0 || opts.next === undefined ? initial : opts.next });
      },
      settings() {
        return Promise.resolve({
          keys: [{ key: 'disabledSkills', value: cur ?? null, source: 'global', envOverride: opts.envOverride === true }],
        } as unknown as import('../../connection').SettingsView);
      },
      putSettings(_scope: 'project' | 'global', _root: string | undefined, updates: Record<string, string | number | null>) {
        puts.push(updates);
        const v = updates['disabledSkills'];
        cur = typeof v === 'string' ? v : undefined;
        return Promise.resolve();
      },
    } as SkillsPaneConn,
    calls,
    puts,
  };
};

/** 合并项目下拉触发钮(ScopeSelect v2 统一件,aria-label=Settings scope) */
const projectTrigger = (): HTMLButtonElement => screen.getByRole('button', { name: 'Settings scope' }) as HTMLButtonElement;

/** ScopeSelect 连接面桩:workspaces 注册表两行(proj/other 本地项目;可选成员缺席=编辑族降级) */
const scopeConnOf = (): object => ({
  workspaces: () =>
    Promise.resolve([
      { slug: 'w-proj', root: '/w/proj', name: 'proj', kind: 'local' },
      { slug: 'w-other', root: '/w/other', name: 'other', kind: 'local' },
    ]),
});

describe('SkillsPane(遮蔽标注)', () => {
  it('遮蔽标注:行带 shadowedBy → 卡灰显+角标+sourceDir tip;无字段卡零角标零灰显(gating 契约);跨组同 id 去重保持(先者胜)', async () => {
    // user 行 alpha 带 shadowedBy(current root 链上被同名 project 技能遮蔽);project 组同名 alpha
    // 被去重滤除(先者=user 行胜)——保留行透出遮蔽标注;无字段行 solo 恒素卡
    const { conn, calls } = connOf([
      { source: 'user', skills: [row('alpha', { name: 'Alpha User', shadowedBy: 'project', sourceDir: '/u/.sunshinex/skills/alpha' })] },
      { source: 'project', project: 'proj', skills: [row('alpha', { name: 'Alpha Native' }), row('solo', { name: 'Solo' })] },
    ]);
    const { container } = render(<SkillsPane conn={conn} title="Skills" />);
    expect((await screen.findAllByText('alpha'))[0]).toBeDefined();
    expect(calls[0]).toEqual(['', true]); // 缺省 target='all' → scope=all 跨项目视图(壳层不下发 root)
    // 2026-11-07 用户裁定「项目名无法区分,需要绝对路径」:跨组不再按 id 去重——user alpha 与
    // project alpha 各一张卡(遮蔽标注仍随富化行表达优先级),solo 第三张
    expect(screen.getAllByText('alpha')).toHaveLength(2);
    const shadowed = container.querySelectorAll('.sx-skill-card.shadowed');
    expect(shadowed).toHaveLength(1);
    expect(shadowed[0].textContent).toContain('alpha');
    expect(screen.getByText('Shadowed by project')).toBeDefined(); // 短提示(字段在场才渲染)
    // gating:无 shadowedBy 字段的卡零角标零灰显
    expect(screen.queryByText('Shadowed by global')).toBeNull();
    // 分节排序(项目节先于全局节)下卡片序不再固定——按类计数:非遮蔽卡 2 张(alpha 原生+solo)
    const plainCards = container.querySelectorAll('.sx-skill-card:not(.shadowed)');
    expect(plainCards).toHaveLength(2);
    // sourceDir 悬停 tip 随富化行透出(分节排序后卡序不定——tip 含该路径的卡恰一张);无字段行无 tip
    const tips = screen.getAllByText('alpha').map((el) => el.getAttribute('data-tip'));
    expect(tips.filter(Boolean)).toEqual(['/u/.sunshinex/skills/alpha']);
    expect(screen.getByText('solo').getAttribute('data-tip')).toBeNull();
  });

  it('refreshTick 变化触发重拉(config-changed 外部改动信号)', async () => {
    const { conn, calls } = connOf([{ source: 'user', skills: [row('alpha')] }]);
    const { rerender } = render(<SkillsPane conn={conn} title="Skills" refreshTick={0} />);
    await screen.findByText('alpha');
    expect(calls).toEqual([['', true]]);
    rerender(<SkillsPane conn={conn} title="Skills" refreshTick={1} />);
    await waitFor(() => expect(calls).toEqual([['', true], ['', true]]));
  });

  it('工具栏项目下拉=ScopeSelect v2 统一件(2026-12-16 裁定「设置页所有项目选择复用工作区项目下拉框」):全部项目(缺省,scope=all 数据路径,不上抛壳层)|全局|注册项目各走对应目标重拉;触发条带选中目标前缀图标;定宽', async () => {
    const { conn, calls } = connOf([{ source: 'user', skills: [row('alpha')] }]);
    const raised: string[] = [];
    render(<SkillsPane conn={conn} title="Skills" scopeConn={scopeConnOf()} onScopeChange={(v) => raised.push(v)} />);
    await screen.findByText('alpha');
    // 只读面:无添加钮;搜索入工具栏(SearchBar 统一入口)
    expect(screen.queryByRole('button', { name: '+ Add' })).toBeNull();
    expect(screen.getByLabelText('Search')).toBeDefined();
    // 统一件触发钮:缺省当值=全部项目+前缀图标(svg 在座);定宽类挂包裹层(sx-dd-fixed)
    expect(projectTrigger().textContent).toContain('All projects');
    expect(projectTrigger().querySelector('svg')).not.toBeNull();
    expect(projectTrigger().closest('.sx-dd')!.className).toContain('sx-dd-fixed');
    expect(calls).toEqual([['', true]]); // 缺省 scope=all 数据路径(不带 root)
    // 弹层=工作区项目下拉全组件:topPicks(全部项目/全局)+注册项目行(scopeConn 惰性拉取)
    fireEvent.click(projectTrigger());
    expect(await screen.findByRole('menuitem', { name: 'other' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: 'All projects' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: 'Global' })).toBeDefined();
    // 选全局:上抛 ''(同步壳 targetRoot)+按全局目标重拉(仅 user 组,不带 all)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Global' }));
    expect(raised).toEqual(['']);
    await waitFor(() => expect(calls).toEqual([['', true], ['', false]]));
    expect(projectTrigger().textContent).toContain('Global');
    // 选注册项目:上抛 root 字符串+按该项目重拉(带 root,不带 all)
    fireEvent.click(projectTrigger());
    fireEvent.click(await screen.findByRole('menuitem', { name: 'other' }));
    expect(raised).toEqual(['', '/w/other']);
    await waitFor(() => expect(calls).toEqual([['', true], ['', false], ['/w/other', false]]));
    expect(projectTrigger().textContent).toContain('other');
  });

  it("选回'全部项目':壳层不上抛('all' 非壳 targetRoot 值——壳不下发 root,pane 自持 scope=all 拉取)+回落 scope=all 数据路径", async () => {
    const { conn, calls } = connOf([{ source: 'user', skills: [row('alpha')] }]);
    const raised: string[] = [];
    render(<SkillsPane conn={conn} title="Skills" scopeConn={scopeConnOf()} onScopeChange={(v) => raised.push(v)} />);
    await screen.findByText('alpha');
    fireEvent.click(projectTrigger());
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Global' }));
    await waitFor(() => expect(calls).toEqual([['', true], ['', false]]));
    fireEvent.click(projectTrigger());
    fireEvent.click(await screen.findByRole('menuitem', { name: 'All projects' }));
    expect(raised).toEqual(['']); // 'all' 不上抛(壳层不感知)
    await waitFor(() => expect(calls).toEqual([['', true], ['', false], ['', true]])); // 回 scope=all 路径
    expect(projectTrigger().textContent).toContain('All projects');
  });

  it('加载开关(2026-11-07 用户裁定「项目标签换开关,默认开启」):卡片带 role=switch 默认开;关态随 disabled 标注;切换 PUT 全局档 disabledSkills(路径 CSV 落点);来源标签退役,路径行承担区分', async () => {
    const dirA = '/w/proj/.sunshinex/skills/test-skill';
    const dirB = '/other/.sunshinex/skills/test-skill';
    const { conn, puts } = connOf(
      [
        { source: 'project', project: 'proj', skills: [row('test-skill', { description: '演示', sourceDir: dirA })] },
        { source: 'project', project: 'other', skills: [row('test-skill', { description: '他项目同名', sourceDir: dirB, disabled: true })] },
      ],
      { disabledSkills: dirB },
    );
    const { container } = render(<SkillsPane conn={conn} title="Skills" />);
    // 同名两卡并存(路径身份),各带开关;默认开,disabled 行关
    await screen.findAllByText('test-skill');
    expect(screen.getAllByText('test-skill')).toHaveLength(2);
    const switches = screen.getAllByRole('switch', { name: 'Load skill test-skill' });
    expect(switches).toHaveLength(2);
    expect(switches[0].getAttribute('aria-checked')).toBe('true');
    expect(switches[1].getAttribute('aria-checked')).toBe('false');
    // 项目名标签退役;路径行在场(区分同名技能的唯一显示)
    expect(container.querySelectorAll('.sx-skill-src')).toHaveLength(0);
    expect(container.querySelectorAll('.sx-skill-dir')).toHaveLength(2);
    // 拨第一卡(开→关):PUT 全局档,updates=两路径 CSV(集合序不保证,按序无关比较)
    const csvOf = (v: unknown): string => String(v).split(',').map((x) => x.trim()).sort().join(',');
    fireEvent.click(switches[0]);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(csvOf(puts[0]['disabledSkills'])).toBe(csvOf(`${dirA},${dirB}`));
    // 落定后开关翻面(以 disabledDirs 权威源渲染,乐观即翻;回读对账同值)
    await waitFor(() => expect(switches[0].getAttribute('aria-checked')).toBe('false'));
    // 再拨回(关→开):CSV 只剩 dirB
    fireEvent.click(screen.getAllByRole('switch', { name: 'Load skill test-skill' })[0]);
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]['disabledSkills']).toBe(dirB);
  });

  it('技能预览弹窗显示元数据(描述/版本/目录)与正文', async () => {
    const { conn } = connOf([{ source: 'user', skills: [row('alpha', { name: 'Alpha Name', description: '卡片描述', sourceDir: '/u/skills/alpha' })] }]);
    conn.skillBody = vi.fn(async () => ({
      body: ['---', 'name: Alpha Name', 'description: >-', '  Frontmatter 描述', 'version: 2.3.0', 'kind: prompt', 'metadata:', '  ai-meego:', '    skill-type: disposal_skill', '---', '# 正文标题', '正文内容'].join('\n'),
    }));
    const { container } = render(<SkillsPane conn={conn} title="Skills" />);
    fireEvent.click(await screen.findByText('卡片描述'));
    expect(await screen.findByText('Frontmatter 描述')).toBeDefined();
    expect(screen.getByText('v2.3.0')).toBeDefined();
    expect(screen.getByText('prompt')).toBeDefined();
    expect(screen.getByText(/skill-type: disposal_skill/)).toBeDefined();
    expect(container.querySelector('.sx-skill-meta-dir')?.textContent).toBe('/u/skills/alpha');
    expect(screen.getByText('正文标题')).toBeDefined();
  });

  it('开关默认开(无 disabledSkills 配置)且 env 覆盖行禁编', async () => {
    const { conn } = connOf([{ source: 'user', skills: [row('alpha', { sourceDir: '/u/skills/alpha' })] }], { envOverride: true });
    const { container } = render(<SkillsPane conn={conn} title="Skills" />);
    const sw = await screen.findByRole('switch', { name: 'Load skill alpha' });
    expect(sw.getAttribute('aria-checked')).toBe('true'); // 缺省=开启
    expect((sw as HTMLButtonElement).disabled).toBe(true); // env 覆盖=只读
    expect(container.querySelectorAll('.sx-skill-src')).toHaveLength(0);
  });

  it('开关写在途不级联禁用其余技能开关（不闪动）：二次点击被 busyId 门吞', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const { conn } = connOf([
      { source: 'user', skills: [row('alpha', { sourceDir: '/u/skills/alpha' }), row('beta', { sourceDir: '/u/skills/beta' })] },
    ]);
    let putCount = 0;
    conn.putSettings = () => {
      putCount += 1;
      return gate;
    };
    render(<SkillsPane conn={conn} title="Skills" />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('switch', { name: 'Load skill alpha' }));
    expect(putCount).toBe(1);
    for (const sw of screen.getAllByRole('switch') as HTMLButtonElement[]) expect(sw.disabled).toBe(false);
    fireEvent.click(screen.getByRole('switch', { name: 'Load skill beta' }));
    expect(putCount).toBe(1); // busyId 门吞二次
    await act(async () => {
      release?.();
    });
  });
});
