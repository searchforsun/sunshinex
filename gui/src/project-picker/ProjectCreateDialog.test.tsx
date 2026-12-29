import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { DirPickerResp, RemoteHost, RemoteHostInput } from '../connection';
import { ProjectCreateDialog } from './ProjectCreateDialog';
import type { ProjectCreateConn } from './ProjectCreateDialog';
import { openCreateInChat, setCreateInChatHandler } from '../settings/create-in-chat-bus';

/**
 * ProjectCreateDialog 桩测(公共项目组件·组件一,Task B1):弹窗结构三段/设备下拉状态点/
 * 添加远程设备→SSH 弹窗→返回选中/本机 pickFolder 桥命中(假桥)/无桥回落 web 浏览/
 * 远程浏览+隐藏目录 toggle(过滤 `.`)/创建本地(名称回填 basename)/创建远程(rename 补链)/
 * 60 码元限长。conn 全桩(不出网);App/ProjectMenu 装配链各归其档。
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

function makeConn(over: Partial<ProjectCreateConn> = {}): ProjectCreateConn & {
  createWorkspace: ReturnType<typeof vi.fn>;
  renameWorkspace: ReturnType<typeof vi.fn>;
  remoteDirpicker: ReturnType<typeof vi.fn>;
} {
  /** 主机档案池(可变):remoteHostCreate 落池——SSH 弹窗创建后清单回源可见新行(真档案语义) */
  const hostRows: RemoteHost[] = [
    mkHost({ id: 'h1', name: 'Office server', state: 'ready' }),
    mkHost({ id: 'h2', name: 'Lab box', host: 'lab.dev', port: undefined, state: 'error', lastError: 'connection refused' }),
  ];
  const conn = {
    dirpicker: vi.fn(async (path?: string): Promise<DirPickerResp> => ({ path: path ?? 'D:/home', parent: 'D:/', dirs: ['w'] })),
    createWorkspace: vi.fn(async (body: { path?: string; remote?: { hostId: string; path: string } }) =>
      body.path !== undefined
        ? { ok: true as const, root: body.path, slug: 'p-local' }
        : { ok: true as const, root: `ssh://${body.remote!.hostId}${body.remote!.path}`, slug: 'p-remote' },
    ),
    renameWorkspace: vi.fn(async () => ({ ok: true as const })),
    remoteHosts: vi.fn(async () => [...hostRows]),
    remoteDirpicker: vi.fn(async (_host: string, path?: string): Promise<DirPickerResp> => ({
      path: path ?? '/home/u',
      parent: '/home',
      dirs: ['.git', '.cache', 'proj', 'docs'],
    })),
    remoteHostCreate: vi.fn(async (input: RemoteHostInput) => {
      const host = mkHost({ id: 'h3', name: input.name, host: input.host });
      hostRows.push(host); // 落池:回源清单含新行(设备自动选中显示名可寻)
      return { ok: true as const, host };
    }),
    remoteHostTest: vi.fn(async () => ({ ok: true as const, state: 'ready' as const })),
  };
  return { ...conn, ...over } as never;
}

/** 打开设备下拉 + 选中主机行(远程臂用例共用;以行名寻址) */
async function pickHost(name: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: bi('Device', '设备') }));
  fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(name) }));
  await waitFor(() => expect(screen.getByRole('button', { name: bi('Device', '设备') }).textContent).toContain(name));
}

afterEach(() => {
  cleanup();
  delete (window as { sunshinex?: unknown }).sunshinex;
  localStorage.clear();
  setCreateInChatHandler(null);
});

describe('ProjectCreateDialog(公共项目组件·组件一)', () => {
  it('弹窗结构三段(项目名称/设备/源文件夹)+footer(取消/创建项目):未选源文件夹时创建钮禁用;纯本地桩设备下拉坍缩仅此电脑', async () => {
    const conn = makeConn({ remoteHosts: undefined, remoteDirpicker: undefined, remoteHostCreate: undefined, renameWorkspace: undefined });
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByLabelText(bi('Project name', '项目名称'))).toBeDefined(); // 项目名称段
    fireEvent.click(screen.getByRole('button', { name: bi('Device', '设备') })); // 设备段下拉
    expect(screen.getByRole('menuitem', { name: bi('This PC', '此电脑') })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: /Add remote device/ })).toBeNull(); // 缺 remoteHostCreate=入口不渲染(只读桩降级)
    const create = screen.getByRole('button', { name: bi('Create project', '创建项目') }) as HTMLButtonElement;
    expect(create.disabled).toBe(true); // 源文件夹未选:创建禁用
    expect(screen.getByRole('button', { name: bi('Cancel', '取消') })).toBeDefined();
  });

  it('设备下拉含状态点(●已连接 ○降级 ⨯错误,dp-src-dot 令牌)+host:port 副行;「＋ 添加远程设备...」入口在场', async () => {
    const conn = makeConn();
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Device', '设备') }));
    expect(await screen.findByRole('menuitem', { name: /Office server/ })).toBeDefined();
    expect(document.querySelector('.dp-src-dot.is-ready')!.textContent).toBe('●'); // ready=●
    expect(document.querySelector('.dp-src-dot.is-error')!.textContent).toBe('⨯'); // error=⨯
    expect(screen.getByRole('menuitem', { name: /Office server/ }).textContent).toContain('u@10.0.0.5:22'); // host:port 副行
    expect(screen.getByRole('menuitem', { name: bi('Add remote device...', '添加远程设备...') })).toBeDefined();
    expect(document.querySelector('.proj-pop .proj-rows-scroll')).not.toBeNull(); // 设备行区 138px=4 行内滚(2026-12-07 用户裁定「参考项目选择」)
  });

  it('添加远程设备→既有「添加远程主机」ModalShell(RemoteHostForm)→成功=关 SSH 弹窗+设备自动选中新设备(创建完自动返回)', async () => {
    const conn = makeConn();
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Device', '设备') }));
    fireEvent.click(await screen.findByRole('menuitem', { name: bi('Add remote device...', '添加远程设备...') }));
    // SSH 弹窗(portal)展开 RemoteHostForm——表单字段圈定弹窗内(2026-12-07 字段名改「设备」,
    // 与外层创建弹窗设备条同名,须 within 圈定)
    const sshDlg = await screen.findByRole('dialog', { name: bi('Add remote host', '添加远程主机') });
    fireEvent.change(within(sshDlg).getByLabelText(bi('Device', '设备')), { target: { value: 'New box' } });
    fireEvent.change(within(sshDlg).getByLabelText(bi('Username', '用户名')), { target: { value: 'u' } }); // C1 拆分:用户名独立行
    fireEvent.change(within(sshDlg).getByLabelText(bi('Host', '主机')), { target: { value: '10.0.0.9' } });
    // 缺省 auth=password(2026-12-08 用户裁定「优先使用密码验证」):口令必填拦,补口令再提交
    fireEvent.change(within(sshDlg).getByLabelText(bi('SSH password', 'SSH 密码')), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    // 成功:SSH 弹窗收+清单回源+设备下拉自动选中新设备
    await waitFor(() => expect(screen.queryByRole('dialog', { name: bi('Add remote host', '添加远程主机') })).toBeNull());
    expect(screen.getByRole('button', { name: bi('Device', '设备') }).textContent).toContain('New box');
    expect(conn.remoteHosts).toHaveBeenCalledTimes(2); // 挂载拉取+创建成功回源
  });

  it('本机+桌面壳:pickFolder 桥命中(假桥)→系统资源管理器回全路径→路径行回填+名称缺省取 basename', async () => {
    const conn = makeConn();
    Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: vi.fn(async () => 'D:/x/web-shop') } });
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    await waitFor(() => expect(screen.getByText('D:/x/web-shop')).toBeDefined()); // 选中回填路径行
    expect(conn.dirpicker).not.toHaveBeenCalled(); // 桥在场:不开内嵌浏览
    expect((screen.getByLabelText(bi('Project name', '项目名称')) as HTMLInputElement).value).toBe('web-shop'); // 缺省=目录 basename
    expect(screen.getByRole('button', { name: bi('Change', '更换') })).toBeDefined(); // 选中态可重选(无省略号,2026-12-07 用户裁定)
    fireEvent.click(screen.getByRole('button', { name: bi('Change', '更换') })); // 重选:定位到当前目录(桥臂 defaultPath)
    expect((window.sunshinex as unknown as { pickFolder: ReturnType<typeof vi.fn> }).pickFolder).toHaveBeenCalledWith('D:/x/web-shop');
  });

  it('本机+浏览器(无桥):回落内嵌 web 目录浏览(现行 dirpicker 数据源)→逐级→确认回填路径行', async () => {
    const conn = makeConn();
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    // 合并路径行(2026-12-07):输入框=当前路径(可改)
    const pathInput = () => screen.getByLabelText(bi('Directory path', '目录路径')) as HTMLInputElement;
    await waitFor(() => expect(pathInput().value).toBe('D:/home')); // 面板首载缺省起径
    fireEvent.click(screen.getByRole('button', { name: 'w' })); // 逐级
    await waitFor(() => expect(pathInput().value).toBe('D:/home/w'));
    fireEvent.click(screen.getByRole('button', { name: bi('Choose folder', '选择文件夹') }));
    await waitFor(() => expect(screen.getByText('D:/home/w')).toBeDefined()); // 回填路径行
    expect((screen.getByLabelText(bi('Project name', '项目名称')) as HTMLInputElement).value).toBe('w'); // basename 回填
    expect(screen.queryByText(bi('SunshineX can read and edit these folders', 'SunshineX 可读取和编辑这些文件夹'))).toBeNull(); // 大按钮区退役=选中态
  });

  it('远程设备:内嵌远程目录浏览(remoteDirpicker)+「显示隐藏目录」toggle——缺省过滤 `.` 前缀,开=全列(纯前端过滤)', async () => {
    const conn = makeConn();
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    await pickHost('Office server');
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    await waitFor(() => expect((screen.getByLabelText(bi('Directory path', '目录路径')) as HTMLInputElement).value).toBe('/home/u'));
    expect(conn.remoteDirpicker).toHaveBeenCalledWith('h1', undefined); // 绑定所选主机
    expect(screen.queryByRole('button', { name: '.git' })).toBeNull(); // 缺省:点目录过滤(纯前端)
    expect(screen.getByRole('button', { name: 'proj' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Show hidden directories', '显示隐藏目录') })); // toggle 开(文字按)
    expect(screen.getByRole('button', { name: '.git' })).toBeDefined(); // 开=全列
    expect(screen.getByRole('button', { name: '.cache' })).toBeDefined();
    // 文案随态切换:开=「收起隐藏目录」+压态(2026-12-07 用户裁定)
    expect(screen.getByRole('button', { name: bi('Collapse hidden directories', '收起隐藏目录') }).getAttribute('aria-pressed')).toBe('true');
  });

  it('更换定位(2026-12-07 用户裁定「更换进去之后要定位到当前选择的文件夹」):浏览弹窗重开 initialPath=当前选中路径', async () => {
    const conn = makeConn();
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    await pickHost('Office server');
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    const pathInput = () => screen.getByLabelText(bi('Directory path', '目录路径')) as HTMLInputElement;
    await waitFor(() => expect(pathInput().value).toBe('/home/u'));
    fireEvent.click(screen.getByRole('button', { name: 'proj' })); // 逐级到 /home/u/proj
    await waitFor(() => expect(pathInput().value).toBe('/home/u/proj'));
    fireEvent.click(screen.getByRole('button', { name: bi('Choose folder', '选择文件夹') }));
    await waitFor(() => expect(screen.getByText('/home/u/proj')).toBeDefined()); // 路径行回填
    fireEvent.click(screen.getByRole('button', { name: bi('Change', '更换') })); // 重开浏览弹窗
    expect(conn.remoteDirpicker).toHaveBeenCalledWith('h1', '/home/u/proj'); // 首载=当前选中层(非远程根)
    await waitFor(() => expect(pathInput().value).toBe('/home/u/proj'));
  });

  it('创建本地(名称回填 basename):createWorkspace({path}) **不传 name**(daemon 注册面不收)→零补链→onConfirm(root, basename)', async () => {
    const conn = makeConn();
    const onConfirm = vi.fn();
    Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: vi.fn(async () => 'D:/x/web-shop') } });
    render(<ProjectCreateDialog conn={conn} onConfirm={onConfirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    await waitFor(() => expect(screen.getByText('D:/x/web-shop')).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: bi('Create project', '创建项目') }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(conn.createWorkspace).toHaveBeenCalledWith({ path: 'D:/x/web-shop' }); // 逐字段:无 name 键
    expect(conn.renameWorkspace).not.toHaveBeenCalled(); // 名=basename:零冗余别名落档
    expect(onConfirm).toHaveBeenCalledWith('D:/x/web-shop', 'web-shop');
  });

  it('创建远程(rename 补链):createWorkspace({remote:{hostId,path}})+非 basename 名经 renameWorkspace(slug,name) 补链→onConfirm(ssh:// 真根, 手改名)', async () => {
    const conn = makeConn();
    const onConfirm = vi.fn();
    render(<ProjectCreateDialog conn={conn} onConfirm={onConfirm} onCancel={() => {}} />);
    await pickHost('Office server');
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    const pathInput = () => screen.getByLabelText(bi('Directory path', '目录路径')) as HTMLInputElement;
    await waitFor(() => expect(pathInput().value).toBe('/home/u'));
    fireEvent.click(screen.getByRole('button', { name: 'proj' }));
    await waitFor(() => expect(pathInput().value).toBe('/home/u/proj'));
    fireEvent.click(screen.getByRole('button', { name: bi('Choose folder', '选择文件夹') }));
    await waitFor(() => expect(screen.getByText('/home/u/proj')).toBeDefined()); // 路径行回填
    // 手改名称(nameDirty 闩:此后换名不再被 basename 覆盖)
    const nameInput = screen.getByLabelText(bi('Project name', '项目名称')) as HTMLInputElement;
    expect(nameInput.value).toBe('proj'); // 远端路径 basename 先回填
    fireEvent.change(nameInput, { target: { value: 'My proj' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create project', '创建项目') }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(conn.createWorkspace).toHaveBeenCalledWith({ remote: { hostId: 'h1', path: '/home/u/proj' } }); // T7 形态
    expect(conn.renameWorkspace).toHaveBeenCalledWith('p-remote', 'My proj'); // Task A rename 面补链
    expect(onConfirm).toHaveBeenCalledWith('ssh://h1/home/u/proj', 'My proj'); // root=daemon 应答真根(GUI 零手拼)
  });

  it('补链失败面:renameWorkspace 拒=错误行可见+onConfirm 不发(项目已建,重按=幂等 create+rename 重试)', async () => {
    const conn = makeConn({ renameWorkspace: vi.fn(async () => { throw new Error('显示名含非法控制字符'); }) });
    const onConfirm = vi.fn();
    Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: vi.fn(async () => 'D:/x/custom') } });
    render(<ProjectCreateDialog conn={conn} onConfirm={onConfirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    await waitFor(() => expect(screen.getByText('D:/x/custom')).toBeDefined());
    fireEvent.change(screen.getByLabelText(bi('Project name', '项目名称')), { target: { value: 'badname' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create project', '创建项目') }));
    await waitFor(() => expect(screen.getByText('显示名含非法控制字符')).toBeDefined());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(conn.createWorkspace).toHaveBeenCalledTimes(1); // 项目已建(create 成功)
  });

  it('名称上限 60 UTF-16 码元:输入框 maxLength=60(native 计数与后端 name.length 对齐)', () => {
    const conn = makeConn();
    render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    const input = screen.getByLabelText(bi('Project name', '项目名称')) as HTMLInputElement;
    expect(input.maxLength).toBe(60); // 属性面(非「码点」量纲——progress.md 携带项)
  });

  it('onCreateInChat 在会话中创建入口:缺省不渲染;传入后点击=先关弹窗再触发 project 目标', () => {
    const conn = makeConn();
    const absent = render(<ProjectCreateDialog conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.queryByRole('button', { name: bi('Create in chat', '在会话中创建') })).toBeNull();
    absent.unmount();
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    const onCancel = vi.fn();
    render(
      <ProjectCreateDialog
        conn={conn}
        onConfirm={() => {}}
        onCancel={onCancel}
        onCreateInChat={() => openCreateInChat('project')}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: bi('Create in chat', '在会话中创建') }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('project');
  });
});
