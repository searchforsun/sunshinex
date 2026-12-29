import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { RemoteHost } from '../connection';
import { ProjectSelect } from './ProjectSelect';
import type { ProjectSelectConn, ProjectSelectRow } from './ProjectSelect';

/**
 * ProjectSelect 桩测(公共项目组件·组件二 Task C2):行面前缀分流(本地 Folder/远程 Monitor/
 * 默认锚无图标)+别名优先显示/筛选含别名+Enter 唯一命中即选/后置所属=设备名称(单段,去用户)
 * (hostName 优先→档案 name→host 拆段;裸 host 无用户段只示主机名;缺 remoteHosts/join miss
 * 降级无后缀)/行菜单「重命名」(⋯→SessionRowMenu→use-rename-workspace 弹窗,预填别名/60 码元
 * maxLength/成功 onRenamed/失败错误行不关窗)+降级面(conn 缺席=无后缀无菜单无创建入口)/
 * 底部入口 onCreateProject 回抛。conn 全桩(不出网);三消费方装配链各归其档。
 */

/** 双语容忍正解(D37 家族):测试环境钉 en(test-setup),单语钉必脆——双语 regex(元字符转义) */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

/** 主机行夹具(布尔位投影全键,RemoteHost 形状) */
const mkHost = (over: Partial<RemoteHost> & { id: string; name: string }): RemoteHost => ({
  host: 'u@10.0.0.5',
  port: 22,
  auth: 'agent',
  hasPassphrase: false,
  hasPassword: false,
  enabled: true,
  state: 'ready',
  ...over,
});

function makeConn(over: Partial<ProjectSelectConn> = {}): ProjectSelectConn & {
  renameWorkspace: ReturnType<typeof vi.fn>;
  remoteHosts: ReturnType<typeof vi.fn>;
} {
  const conn: ProjectSelectConn = {
    renameWorkspace: vi.fn(async () => ({ ok: true as const })),
    remoteHosts: vi.fn(async () => [mkHost({ id: 'h1', name: 'Office server', host: 'alice@web-01.corp' })]),
  };
  return { ...conn, ...over } as never;
}

/** 行夹具:默认锚置顶/本地别名行/远程行(kind/hostId 透传) */
const baseRows = (): ProjectSelectRow[] => [
  { slug: 'ws-sunshinex-default', root: 'D:/tmp/sunshinex-default', isDefault: true, sessionCount: 1 },
  { slug: 'p1', root: 'D:/w/alpha', sessionCount: 2, name: 'Alpha 项目' },
  { slug: 'ws-rem', root: 'ssh://h1/home/u/proj', sessionCount: 3, kind: 'remote', hostId: 'h1', hostName: '' },
];

/** 受控筛选宿主(query 落 state,回源真过滤——弹层为受控件,裸渲染 onQuery 不落则筛不动) */
function QueryHarness(props: Parameters<typeof ProjectSelect>[0]) {
  const [query, setQuery] = useState(props.query);
  return (
    <ProjectSelect
      {...props}
      query={query}
      onQuery={(v) => {
        setQuery(v);
        props.onQuery(v);
      }}
    />
  );
}

function renderPop(over: Partial<Parameters<typeof ProjectSelect>[0]> = {}) {
  const onPick = vi.fn();
  const onCreateProject = vi.fn();
  const onRenamed = vi.fn();
  const onQuery = vi.fn();
  const conn = over.conn !== undefined ? over.conn : makeConn();
  const utils = render(
    <QueryHarness
      rows={baseRows()}
      picked="D:/tmp/sunshinex-default"
      query=""
      onQuery={onQuery}
      onPick={onPick}
      conn={conn}
      onCreateProject={onCreateProject}
      onRenamed={onRenamed}
      hint=""
      projRef={{ current: null }}
      {...over}
    />,
  );
  return { ...utils, onPick, onCreateProject, onRenamed, onQuery, conn };
}

afterEach(() => {
  cleanup();
});

describe('ProjectSelect(公共项目组件·组件二)行面', () => {
  it('前缀分流:默认锚行 Monitor 前置图标且常驻第一(2026-12-08 用户裁定),本地行 Folder,远程行 Cloud;别名优先显示,选中行 active', async () => {
    renderPop();
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    const defRow = within(menu).getByRole('menuitem', { name: bi('Default workspace', '默认工作区') });
    expect(defRow.querySelector('svg')).not.toBeNull(); // 默认锚行 Monitor(此电脑语义,2026-12-08 裁定)
    expect(defRow.className).toContain('active'); // picked 锚定行高亮
    expect(within(menu).getAllByRole('menuitem')[0]).toBe(defRow); // 默认工作区常驻第一
    const aliasRow = within(menu).getByRole('menuitem', { name: 'Alpha 项目' }); // 别名优先(非 basename)
    expect(aliasRow.querySelector('svg')).not.toBeNull();
    expect(aliasRow.querySelector('.proj-remote')).toBeNull(); // 本地行无远程屏标
    const remRow = within(menu).getByRole('menuitem', { name: 'proj' }); // 远程行 basename 显示
    expect(remRow.querySelector('.proj-remote')).not.toBeNull(); // 前缀 Cloud(远程)
  });

  it('筛选:别名片段命中别名行;Enter 唯一命中即选,多命中选首个;无命中=空态且 Enter 不动作', async () => {
    const { onPick, rerender } = renderPop();
    // 别名筛选(行改动点②:别名也是项目名)
    fireEvent.change(screen.getByLabelText(bi('Filter projects', '筛选项目')), { target: { value: 'alpha' } });
    expect(screen.getByRole('menuitem', { name: 'Alpha 项目' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'proj' })).toBeNull();
    fireEvent.keyDown(screen.getByLabelText(bi('Filter projects', '筛选项目')), { key: 'Enter' });
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('D:/w/alpha')); // 唯一命中即选
    // 多命中=选首个(默认锚置顶)
    rerender(<QueryHarness rows={baseRows()} picked="D:/tmp/sunshinex-default" query="o" onQuery={() => undefined} onPick={onPick} conn={makeConn()} onCreateProject={vi.fn()} hint="" projRef={{ current: null }} />);
    fireEvent.change(screen.getByLabelText(bi('Filter projects', '筛选项目')), { target: { value: 'o' } });
    fireEvent.keyDown(screen.getByLabelText(bi('Filter projects', '筛选项目')), { key: 'Enter' });
    await waitFor(() => expect(onPick).toHaveBeenLastCalledWith('D:/tmp/sunshinex-default'));
    // 无命中=空态文案,Enter 不动作
    fireEvent.change(screen.getByLabelText(bi('Filter projects', '筛选项目')), { target: { value: 'zzz' } });
    expect(screen.getByText(bi('No matching project', '无匹配项目'))).toBeDefined();
    fireEvent.keyDown(screen.getByLabelText(bi('Filter projects', '筛选项目')), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledTimes(2); // 空列表不动作
  });

  it('后置所属=设备名称(2026-12-07 用户裁定「只含设备名,不含用户名」;hostName 优先→档案 name→host 尾段;本地/默认行无后缀)', async () => {
    const { rerender } = renderPop();
    let menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    // hostName 空 → 回档案 name;host=alice@web-01.corp 只示 name(用户段退役)
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'proj' }).textContent).toContain('Office server'));
    expect(within(menu).getByRole('menuitem', { name: 'proj' }).textContent).not.toContain('alice');
    expect(within(menu).getByRole('menuitem', { name: bi('Default workspace', '默认工作区') }).querySelector('.proj-own')).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: 'Alpha 项目' }).querySelector('.proj-own')).toBeNull();
    // hostName 优先:行带 hostName 时覆盖档案 name
    const rows = baseRows();
    rows[2] = { ...rows[2]!, hostName: '办公机' };
    rerender(<ProjectSelect rows={rows} picked="D:/tmp/sunshinex-default" query="" onQuery={() => undefined} onPick={vi.fn()} conn={makeConn()} hint="" projRef={{ current: null }} />);
    menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'proj' }).textContent).toContain('办公机'));
    expect(within(menu).getByRole('menuitem', { name: 'proj' }).textContent).not.toContain('alice');
    // 裸 host 档(无 @;行 hostName 空):回 host 尾段
    const bare = makeConn({ remoteHosts: vi.fn(async () => [mkHost({ id: 'h1', name: '', host: 'lab.dev' })]) });
    rerender(<ProjectSelect rows={baseRows()} picked="" query="" onQuery={() => undefined} onPick={vi.fn()} conn={bare} hint="" projRef={{ current: null }} />);
    menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'proj' }).textContent).toContain('lab.dev'));
    expect(within(menu).getByRole('menuitem', { name: 'proj' }).textContent).not.toContain(' · ');
  });

  it('后置所属降级:conn 缺 remoteHosts=无后缀;join miss(hostId 无档案)=无后缀(静默降级)', async () => {
    const { rerender } = renderPop({ conn: makeConn({ remoteHosts: undefined }) });
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    expect(within(menu).getByRole('menuitem', { name: 'proj' }).querySelector('.proj-own')).toBeNull();
    // 档案清单无 h1 → join miss → 无后缀(已删主机行降级可见)
    const miss = makeConn({ remoteHosts: vi.fn(async () => [mkHost({ id: 'h9', name: 'Other', host: 'a@b' })]) });
    rerender(<ProjectSelect rows={baseRows()} picked="" query="" onQuery={() => undefined} onPick={vi.fn()} conn={miss} hint="" projRef={{ current: null }} />);
    await waitFor(() => expect(miss.remoteHosts).toHaveBeenCalled());
    expect(within(menu).getByRole('menuitem', { name: 'proj' }).querySelector('.proj-own')).toBeNull();
  });
});

describe('ProjectSelect 行菜单「重命名」(行改动点④)', () => {
  it('行 hover ⋯ → SessionRowMenu → 重命名弹窗(预填别名,60 码元 maxLength)→ 提交 renameWorkspace → onRenamed', async () => {
    const { conn, onRenamed } = renderPop();
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    const more = within(menu).getByRole('menuitem', { name: 'Project actions Alpha 项目' });
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole('menuitem', { name: bi('Edit workspace project', '编辑工作区项目') }));
    const dialog = await screen.findByRole('dialog', { name: bi('Edit project', '编辑项目') });
    const input = within(dialog).getByLabelText(bi('Project name', '项目名称')) as HTMLInputElement;
    expect(input.value).toBe('Alpha 项目'); // 预填=别名优先
    expect(input.maxLength).toBe(60); // UTF-16 码元限长(native maxLength)
    fireEvent.change(input, { target: { value: '改后名' } });
    fireEvent.click(within(dialog).getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(conn.renameWorkspace).toHaveBeenCalledWith('p1', '改后名'));
    await waitFor(() => expect(onRenamed).toHaveBeenCalledTimes(1)); // 宿主重拉清单
    expect(screen.queryByRole('dialog', { name: bi('Edit project', '编辑项目') })).toBeNull(); // 成功即关
  });

  it('重命名失败:错误行可见+弹窗不关(重按重试),onRenamed 不发', async () => {
    const { conn, onRenamed } = renderPop({
      conn: makeConn({ renameWorkspace: vi.fn(async () => Promise.reject(new Error('显示名含非法控制字符'))) }),
    });
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Project actions Alpha 项目' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: bi('Edit workspace project', '编辑工作区项目') }));
    const dialog = await screen.findByRole('dialog', { name: bi('Edit project', '编辑项目') });
    fireEvent.click(within(dialog).getByRole('button', { name: bi('Save', '保存') }));
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.getByRole('dialog', { name: bi('Edit project', '编辑项目') })).toBeDefined(); // 弹窗停留
    expect(onRenamed).not.toHaveBeenCalled();
    expect(conn.renameWorkspace).toHaveBeenCalledTimes(1);
  });

  it('ARIA 形态(review M-2):⋯ 钮=menuitem+haspopup/expanded 级联子菜单形,行包装 div=presentation(menu 子项全 menuitem 族)', async () => {
    renderPop();
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    const more = within(menu).getByRole('menuitem', { name: 'Project actions Alpha 项目' });
    expect(more.getAttribute('aria-haspopup')).toBe('menu');
    expect(more.getAttribute('aria-expanded')).toBe('false'); // 行菜单未开
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true'); // 子菜单在座(expanded 跟随)
    // 行包装 div=presentation:定位锚不入 menu 子项语义(menu 直接可及子项保持 menuitem 族)
    expect(within(menu).getByRole('menuitem', { name: 'Alpha 项目' }).closest('.proj-row-wrap')!.getAttribute('role')).toBe('presentation');
  });

  it('降级:conn 缺 renameWorkspace=行无 ⋯;默认锚行永无 ⋯(conn 在场也不出);conn 缺席=无后缀无菜单无底部入口', async () => {
    const { rerender } = renderPop({ conn: makeConn({ renameWorkspace: undefined, remoteHosts: undefined }) });
    let menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    expect(within(menu).queryByRole('menuitem', { name: /^Project actions/ })).toBeNull(); // 行菜单降级
    expect(within(menu).getByRole('menuitem', { name: 'proj' }).querySelector('.proj-own')).toBeNull(); // 缺 remoteHosts 无后缀
    // conn 在场:默认锚行无 ⋯(非实体项目),普通行有
    rerender(<ProjectSelect rows={baseRows()} picked="" query="" onQuery={() => undefined} onPick={vi.fn()} conn={makeConn()} hint="" projRef={{ current: null }} />);
    menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    expect(within(menu).queryByRole('menuitem', { name: new RegExp('^Project actions (?:Default workspace|默认工作区)$') })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: 'Project actions proj' })).not.toBeNull();
    // conn 缺席(纯本地桩):无后缀无 ⋯ 无创建入口
    rerender(<ProjectSelect rows={baseRows()} picked="" query="" onQuery={() => undefined} onPick={vi.fn()} conn={undefined} hint="网络异常" projRef={{ current: null }} />);
    menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    expect(within(menu).queryByRole('menuitem', { name: /^Project actions/ })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: bi('Add workspace project...', '添加工作区项目...') })).toBeNull();
    expect(screen.getByText('网络异常')).toBeDefined(); // hint 槽位照常
  });

  it('底部入口:conn+onCreateProject 在场=「添加工作区项目...」出列,点击回抛宿主(开 ProjectCreateDialog)', async () => {
    const { onCreateProject } = renderPop();
    fireEvent.click(await screen.findByRole('menuitem', { name: bi('Add workspace project...', '添加工作区项目...') }));
    expect(onCreateProject).toHaveBeenCalledTimes(1);
  });
});
