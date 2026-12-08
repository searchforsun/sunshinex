import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { DirPickerResp, RemoteHost, RemoteHostInput } from '../../connection';
import { DirPicker } from '../DirPicker';
import { remoteRootOf } from '../../root-scheme';

/**
 * DirPicker 组件桩测(G8e-T3 回迁):G8a-T5 删 home.test.tsx 时本 describe 随文件退役——组件
 * 本体尚在(NewSunxDialog/欢迎页弹层消费;2026-12-06 公共项目组件 Task B1 起主菜单「添加工作区」
 * 入口改 ProjectCreateDialog,DirPicker 对外两段式形态暂留,收敛归组件二),组件级 props/行为
 * 契约回归独立成档。conn 全桩
 * (仅 dirpicker 面,不出网),App/e2e 面的装配链各归其档。props 契约:conn(只要 dirpicker)/
 * onConfirm(path, mode)/onCancel——与 G8a 前等价(G6 mode 面起 onConfirm 带勾选态;权限档改名后
 * mode ∈ 'acceptEdits' | 'full-access',勾选=工作区编辑会话)。Task 12 两段式面见第二 describe。
 */

/** 双语容忍正解(D37 家族):产品面 t() 化后,测试环境钉 en,单语 zh 钉必脆——双语 regex(元字符转义)。
 *  Task 12 起上提模块级(两 describe 共用) */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

describe('DirPicker 组件(独立 props)', () => {
  const dirConn = (dirs: DirPickerResp[]) => {
    const calls: Array<string | undefined> = [];
    const conn = {
      dirpicker: (path?: string) => {
        calls.push(path);
        const next = dirs[calls.length - 1] ?? { path: path ?? '/home', parent: '/', dirs: [] };
        return Promise.resolve(next);
      },
    };
    return { conn, calls };
  };

  it('挂载即 dirpicker()(缺省路径)渲染当前路径与子目录', async () => {
    const { conn, calls } = dirConn([{ path: '/home', parent: '/', dirs: ['dev', 'tmp'] }]);
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText('/home')).toBeDefined();
    expect(calls).toEqual([undefined]);
    expect(screen.getByRole('button', { name: 'dev' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'tmp' })).toBeDefined();
  });

  it('逐级:点子目录 dirpicker(拼接路径);「↑ 上级」dirpicker(parent)', async () => {
    const { conn, calls } = dirConn([
      { path: '/home', parent: '/', dirs: ['dev'] },
      { path: '/home/dev', parent: '/home', dirs: ['proj'] },
      { path: '/home', parent: '/', dirs: ['dev'] },
    ]);
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    await screen.findByText('/home');
    fireEvent.click(screen.getByRole('button', { name: 'dev' }));
    expect(await screen.findByText('/home/dev')).toBeDefined();
    expect(calls[1]).toBe('/home/dev');
    fireEvent.click(screen.getByRole('button', { name: bi('↑ Up', '↑ 上级') }));
    await waitFor(() => expect(calls[2]).toBe('/home'));
  });

  it('盘根形态(parent=自身):上级按钮禁用', async () => {
    const { conn: rootConn } = dirConn([{ path: '/', parent: '/', dirs: [] }]);
    render(<DirPicker conn={rootConn} onConfirm={() => {}} onCancel={() => {}} />);
    await screen.findByText('/');
    expect((screen.getByRole('button', { name: bi('↑ Up', '↑ 上级') }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('确认取值:自定义输入非空优先(不经服务端);输入空取当前浏览路径', async () => {
    const { conn } = dirConn([{ path: '/home/dev', parent: '/home', dirs: [] }]);
    const confirmed: string[] = [];
    render(<DirPicker conn={conn} onConfirm={(p) => confirmed.push(p)} onCancel={() => {}} />);
    await screen.findByText('/home/dev');
    fireEvent.click(screen.getByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed).toEqual(['/home/dev']);
    fireEvent.change(screen.getByLabelText('custom path'), { target: { value: 'D:/elsewhere' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed).toEqual(['/home/dev', 'D:/elsewhere']);
  });

  it('G6 mode 勾选:缺省不勾 → onConfirm(path, \'full-access\');勾选 → onConfirm(path, \'acceptEdits\')', async () => {
    const { conn } = dirConn([{ path: '/home/dev', parent: '/home', dirs: [] }]);
    const confirmed: Array<[string, 'acceptEdits' | 'full-access']> = [];
    render(<DirPicker conn={conn} onConfirm={(p, m) => confirmed.push([p, m])} onCancel={() => {}} />);
    await screen.findByText('/home/dev');
    const box = screen.getByLabelText(bi('Workspace edits', '工作区编辑')) as HTMLInputElement;
    expect(box.checked).toBe(false); // 缺省不勾
    fireEvent.click(screen.getByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed).toEqual([['/home/dev', 'full-access']]);
    fireEvent.click(box); // 勾选
    expect(box.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed).toEqual([
      ['/home/dev', 'full-access'],
      ['/home/dev', 'acceptEdits'],
    ]);
  });

  it('「前往」:自定义路径经服务端校验(dirpicker(typed))→ 当前路径切换', async () => {
    const { conn, calls } = dirConn([
      { path: '/home', parent: '/', dirs: [] },
      { path: 'D:/work', parent: 'D:/', dirs: ['proj'] },
    ]);
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    await screen.findByText('/home');
    fireEvent.change(screen.getByLabelText('custom path'), { target: { value: 'D:/work' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Go', '前往') }));
    expect(await screen.findByText('D:/work')).toBeDefined();
    expect(calls[1]).toBe('D:/work');
    expect(screen.getByRole('button', { name: 'proj' })).toBeDefined();
  });

  it('取消: onCancel 回调', async () => {
    const { conn } = dirConn([{ path: '/home', parent: '/', dirs: [] }]);
    let cancelled = 0;
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => (cancelled += 1)} />);
    await screen.findByText('/home');
    fireEvent.click(screen.getByRole('button', { name: bi('Cancel', '取消') }));
    expect(cancelled).toBe(1);
  });

  it('服务端 400(路径不存在):错误示出,列表停留', async () => {
    const calls: Array<string | undefined> = [];
    const conn = {
      dirpicker: (path?: string) => {
        calls.push(path);
        return calls.length === 1
          ? Promise.resolve({ path: '/home', parent: '/', dirs: [] })
          : Promise.reject(new Error('/dirpicker?path=%2Fnope -> 400'));
      },
    };
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    await screen.findByText('/home');
    fireEvent.change(screen.getByLabelText('custom path'), { target: { value: '/nope' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Go', '前往') }));
    expect(await screen.findByText('/dirpicker?path=%2Fnope -> 400')).toBeDefined();
    expect(screen.getByText('/home')).toBeDefined(); // 停留原列表
  });
});

/**
 * 两段式弹窗(remote-workspace-ssh Task 12,spec §9):第一屏源选择=计算机列表(「💻 此电脑」+
 * enabled 远程主机行(名称主行/user@host:port 副行/状态点 ●已连接 ○未连接 ⨯错误)+「＋ 添加
 * SSH 连接…」内联表单);第二屏=选定计算机的目录浏览(远程走 remoteDirpicker,本地复用现行
 * dirpicker——现行交互逐字保留),头含 ← 返回(回源选择)。记忆:localStorage
 * `sunshinex.dirpicker.last-src`(上次源直入第二屏)+ 远程源上次浏览路径;确认回抛本地路径或
 * `ssh://` URI(gui/src/root-scheme 镜像 remoteRootOf)。无远程 conn=纯本地无感(直入本地浏览,
 * 行为零变化)。
 */
describe('DirPicker 两段式(源选择 + 目录浏览;Task 12)', () => {
  beforeEach(() => {
    localStorage.clear(); // 记忆键隔离(last-src/last-path 不跨用例串档)
  });

  /** 远程能力 conn 桩:remoteHosts/remoteDirpicker/remoteHostCreate/remoteHostTest 全假件+调用记录 */
  const mkHost = (over: Partial<RemoteHost> & Pick<RemoteHost, 'id' | 'name' | 'host'>): RemoteHost => ({
    auth: 'agent', enabled: true, hasPassphrase: false, hasPassword: false, state: 'idle', // T13 收窄后必有位
    ...over,
  });
  const remoteConn = (opts?: {
    hosts?: RemoteHost[];
    hostsReject?: Error;
    remoteDirs?: DirPickerResp[];
    remoteReject?: Error;
  }) => {
    const dpCalls: Array<string | undefined> = [];
    const rdpCalls: Array<{ host: string; path?: string }> = [];
    const createCalls: RemoteHostInput[] = [];
    const testCalls: string[] = [];
    const created: RemoteHost = { id: 'h-new', name: 'newbox', host: 'u@n.example', auth: 'agent', enabled: true, hasPassphrase: false, hasPassword: false, state: 'idle' };
    const conn = {
      dirpicker: (path?: string) => {
        dpCalls.push(path);
        return Promise.resolve({ path: path ?? '/home', parent: '/', dirs: ['dev'] });
      },
      remoteHosts: () =>
        opts?.hostsReject !== undefined
          ? Promise.reject(opts.hostsReject)
          : Promise.resolve([
              ...(opts?.hosts ?? [
                mkHost({ id: 'h1', name: 'web-01', host: 'ops@10.0.0.8', port: 22, state: 'ready' }),
                mkHost({ id: 'h2', name: 'db-01', host: 'alice@db.lan', auth: 'password', state: 'error', lastError: '连接失败:all auth attempts failed' }),
                mkHost({ id: 'h3', name: 'idle-01', host: 'ci@ci.lan' }),
                mkHost({ id: 'h4', name: 'disabled', host: 'x@x.lan', enabled: false }),
              ]),
              // 添加连接成功后清单回源:已建主机行出列(服务端清单读面语义)
              ...(createCalls.length > 0 ? [{ ...created }] : []),
            ]),
      remoteDirpicker: (hostId: string, path?: string) => {
        rdpCalls.push({ host: hostId, path });
        if (opts?.remoteReject !== undefined) return Promise.reject(opts.remoteReject);
        const next = opts?.remoteDirs?.[rdpCalls.length - 1] ?? { path: path ?? '/srv', parent: '/', dirs: ['apps', 'logs'] };
        return Promise.resolve(next);
      },
      remoteHostCreate: (input: RemoteHostInput) => {
        createCalls.push(input);
        return Promise.resolve({ ok: true as const, host: created });
      },
      remoteHostTest: (id: string) => {
        testCalls.push(id);
        return Promise.resolve({ ok: true as const, state: 'ready' as const });
      },
    };
    return { conn, dpCalls, rdpCalls, createCalls, testCalls };
  };

  it('无远程 conn 仅此电脑:直入本地浏览(纯本地无感,last-src 残值不劫持),无 ← 返回无添加入口', async () => {
    // 残值场景:上次会话存了远程源,本次 conn 无远程面——回退本地浏览,不出源选择屏
    localStorage.setItem('sunshinex.dirpicker.last-src', 'h1');
    const calls: Array<string | undefined> = [];
    const conn = { dirpicker: (path?: string) => { calls.push(path); return Promise.resolve({ path: '/home', parent: '/', dirs: ['dev'] }); } };
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText('/home')).toBeDefined();
    expect(calls).toEqual([undefined]); // 行为零变化:缺省路径首载
    expect(screen.queryByRole('button', { name: bi('Add SSH connection…', '添加 SSH 连接…') })).toBeNull();
    expect(screen.queryByLabelText(bi('Back to computers', '返回计算机列表'))).toBeNull();
    expect(screen.queryByText(bi('This PC', '此电脑'))).toBeNull(); // 源选择屏不渲染
  });

  it('第一屏源选择:此电脑+enabled 主机行(禁用滤除);点此电脑进本地浏览,← 返回回源选择', async () => {
    const { conn, dpCalls } = remoteConn();
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText(bi('This PC', '此电脑'))).toBeDefined();
    // 禁用行滤除(h4 不出列)
    expect(screen.queryByText('disabled')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: bi('This PC', '此电脑') }));
    expect(await screen.findByText('/home')).toBeDefined();
    expect(dpCalls).toEqual([undefined]); // 本地取数=现行 dirpicker 缺省路径
    fireEvent.click(screen.getByLabelText(bi('Back to computers', '返回计算机列表')));
    expect(await screen.findByText(bi('This PC', '此电脑'))).toBeDefined();
  });

  it('主机行渲染:名称主行+user@host:port 副行+状态点(●ready ○缺省 ⨯error)', async () => {
    const { conn } = remoteConn();
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    await screen.findByText(bi('This PC', '此电脑'));
    // 主行名+副行(端口在场拼 :port,缺省裸 host)
    expect(screen.getByText('web-01')).toBeDefined();
    expect(screen.getByText('ops@10.0.0.8:22')).toBeDefined();
    expect(screen.getByText('db-01')).toBeDefined();
    expect(screen.getByText('alice@db.lan')).toBeDefined();
    expect(screen.getByText('idle-01')).toBeDefined();
    // 状态点:●已连接(h1)/⨯错误(h2)/○未连接(h3)
    const dots = screen.getAllByText(/^[●○⨯]$/);
    expect(dots.filter((d) => d.textContent === '●')).toHaveLength(1);
    expect(dots.filter((d) => d.textContent === '⨯')).toHaveLength(1);
    expect(dots.filter((d) => d.textContent === '○')).toHaveLength(1);
    // error 行 lastError 随行提示(title 悬浮)
    expect((screen.getByText('⨯').closest('button') as HTMLButtonElement).title).toContain('all auth attempts failed');
  });

  it('远程浏览取数:点主机行 remoteDirpicker(host);逐级/前往拼接路径续传 host;← 返回', async () => {
    const { conn, rdpCalls } = remoteConn({
      remoteDirs: [
        { path: '/srv', parent: '/', dirs: ['apps'] },
        { path: '/srv/apps', parent: '/srv', dirs: [] },
        { path: '/srv', parent: '/', dirs: ['apps'] },
        { path: '/opt', parent: '/', dirs: [] },
      ],
    });
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(await screen.findByText('web-01'));
    expect(await screen.findByText('/srv')).toBeDefined();
    expect(rdpCalls).toEqual([{ host: 'h1', path: undefined }]); // 首载缺省路径(服务端远端根)
    fireEvent.click(screen.getByRole('button', { name: 'apps' }));
    expect(await screen.findByText('/srv/apps')).toBeDefined();
    expect(rdpCalls[1]).toEqual({ host: 'h1', path: '/srv/apps' }); // host+拼接路径续传
    fireEvent.click(screen.getByRole('button', { name: bi('↑ Up', '↑ 上级') }));
    await waitFor(() => expect(rdpCalls.length).toBe(3));
    fireEvent.change(screen.getByLabelText('custom path'), { target: { value: '/opt' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Go', '前往') }));
    expect(await screen.findByText('/opt')).toBeDefined();
    expect(screen.getByLabelText(bi('Back to computers', '返回计算机列表'))).toBeDefined();
    fireEvent.click(screen.getByLabelText(bi('Back to computers', '返回计算机列表')));
    expect(await screen.findByText(bi('This PC', '此电脑'))).toBeDefined();
  });

  it('确认两形态:本地回抛裸路径;远程回抛 ssh:// URI(remoteRootOf 拼装),自定义输入优先', async () => {
    const confirmed: string[] = [];
    const { conn } = remoteConn({ remoteDirs: [{ path: '/srv/apps', parent: '/srv', dirs: [] }] });
    const { unmount } = render(<DirPicker conn={conn} showManual={false} onConfirm={(p) => confirmed.push(p)} onCancel={() => {}} />);
    fireEvent.click(await screen.findByText(bi('This PC', '此电脑')));
    fireEvent.click(await screen.findByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed).toEqual(['/home']); // 本地形态=现行裸路径
    fireEvent.click(screen.getByLabelText(bi('Back to computers', '返回计算机列表')));
    fireEvent.click(await screen.findByText('web-01'));
    fireEvent.click(await screen.findByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed[1]).toBe(remoteRootOf('h1', '/srv/apps')); // 远程形态=ssh://h1/srv/apps
    fireEvent.change(screen.getByLabelText('custom path'), { target: { value: '/home/u/x' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed[2]).toBe('ssh://h1/home/u/x'); // 自定义输入优先(不经服务端校验,daemon 400 面兜底)
    unmount();
  });

  it('记忆:进入源即写 last-src,重挂直入第二屏;远程源上次浏览路径随重挂续航;失效 last-src 回源选择', async () => {
    const { conn } = remoteConn({
      remoteDirs: [
        { path: '/srv', parent: '/', dirs: ['apps'] },
        { path: '/srv/apps', parent: '/srv', dirs: [] },
        { path: '/srv/apps', parent: '/srv', dirs: [] },
      ],
    });
    const { unmount } = render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(await screen.findByText('web-01'));
    expect(await screen.findByText('/srv')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'apps' }));
    expect(await screen.findByText('/srv/apps')).toBeDefined();
    expect(localStorage.getItem('sunshinex.dirpicker.last-src')).toBe('h1'); // 进入源即记忆
    unmount();
    // 重挂:last-src 直入第二屏+远程路径续航(首载即 /srv/apps,零点击)
    const second = remoteConn({
      remoteDirs: [
        { path: '/srv/apps', parent: '/srv', dirs: [] },
        { path: '/srv/apps', parent: '/srv', dirs: [] },
      ],
    });
    render(<DirPicker conn={second.conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText('/srv/apps')).toBeDefined();
    expect(second.rdpCalls[0]).toEqual({ host: 'h1', path: '/srv/apps' }); // 路径记忆续航
    expect(screen.queryByText(bi('This PC', '此电脑'))).toBeNull(); // 未经过源选择屏
    expect(screen.getByLabelText(bi('Back to computers', '返回计算机列表'))).toBeDefined();
    unmount();
    // 失效 last-src(主机已删):回源选择,不劫持
    localStorage.setItem('sunshinex.dirpicker.last-src', 'h-gone');
    const third = remoteConn();
    render(<DirPicker conn={third.conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText(bi('This PC', '此电脑'))).toBeDefined();
  });

  it('添加 SSH 连接 = ModalShell 弹窗(遵循仓库弹窗样式):提交 create+test 调用序,成功关弹窗+清单回源+直接进入该主机远程浏览', async () => {
    const { conn, createCalls, testCalls, rdpCalls } = remoteConn();
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Add SSH connection…', '添加 SSH 连接…') }));
    expect(screen.getByLabelText(bi('Host', '主机'))).toBeDefined(); // 弹窗(portal 到 body)内表单
    fireEvent.change(screen.getByLabelText(bi('Username', '用户名')), { target: { value: 'u' } }); // C1 拆分:用户名独立行
    fireEvent.change(screen.getByLabelText(bi('Host', '主机')), { target: { value: 'n.example' } });
    // 缺省 auth=password(2026-12-08 用户裁定「优先使用密码验证」):口令必填拦,补口令再提交
    fireEvent.change(screen.getByLabelText(bi('SSH password', 'SSH 密码')), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    await waitFor(() => expect(createCalls).toHaveLength(1));
    await waitFor(() => expect(testCalls).toEqual(['h-new'])); // create 落定才 test
    // 成功即关弹窗+直接进入该主机远程浏览(添加工作区同款顺滑流):rdp 以新 host 发起
    await waitFor(() => expect(rdpCalls.some((c) => c.host === 'h-new')).toBe(true));
    expect(screen.queryByRole('button', { name: bi('Add SSH connection…', '添加 SSH 连接…') })).toBeNull(); // 已不在源屏
    // 返回源屏:清单已回源(remoteHosts 二次拉取),新主机行出列
    fireEvent.click(await screen.findByRole('button', { name: bi('Back to computers', '返回计算机列表') }));
    expect(await screen.findByText('newbox')).toBeDefined();
  });

  it('远程取数失败:服务端中文错误行透出(未连接引导),列表停留;主机清单拉取失败降级仅此电脑', async () => {
    const { conn } = remoteConn({
      remoteReject: new Error('远程主机未连接(web-01):请先在设置中连接测试通过后再浏览目录'),
    });
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    fireEvent.click(await screen.findByText('web-01'));
    expect(await screen.findByText(/请先在设置中连接测试通过后再浏览目录/)).toBeDefined();
    // 清单拉取失败:源选择屏降级仅此电脑+错误行(不出添加入口防误操作)
    const failing = remoteConn({ hostsReject: new Error('/remote/hosts -> 500') });
    const { unmount } = render(<DirPicker conn={failing.conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText(bi('This PC', '此电脑'))).toBeDefined();
    expect(screen.queryByRole('button', { name: bi('Add SSH connection…', '添加 SSH 连接…') })).toBeNull();
    unmount();
  });

  it('文案锚:两屏标题(第一屏「选择计算机」/第二屏「选择工作区目录」)——设置表 path 字段与组件一内嵌浏览件消费面', async () => {
    // 见 welcome/NewSunxDialog.test.tsx 浏览锚(公共项目组件 C2 后其底部入口改走 ProjectCreateDialog);
    // 此处钉 DirPicker 面自身标题不变(设置表 path 字段择目录仍消费本件)
    const { conn } = remoteConn();
    render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText(bi('Choose a computer', '选择计算机'))).toBeDefined(); // 第一屏标题
    fireEvent.click(screen.getByRole('button', { name: bi('This PC', '此电脑') }));
    expect(await screen.findByText(bi('Choose a workspace directory', '选择工作区目录'))).toBeDefined(); // 第二屏标题(现行文案)
  });

  it('last-src=local 重挂直入本地浏览;G6 勾选在远程源同拍透传 mode', async () => {
    localStorage.setItem('sunshinex.dirpicker.last-src', 'local');
    const calls: Array<string | undefined> = [];
    const conn = { remoteHosts: () => Promise.resolve([mkHost({ id: 'h1', name: 'web-01', host: 'u@h' })]), remoteDirpicker: () => Promise.resolve({ path: '/srv', parent: '/', dirs: [] }), dirpicker: (path?: string) => { calls.push(path); return Promise.resolve({ path: path ?? '/home', parent: '/', dirs: [] }); } };
    const first = render(<DirPicker conn={conn} onConfirm={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText('/home')).toBeDefined(); // 直入本地,零点击
    expect(calls).toEqual([undefined]);
    first.unmount(); // 摘除首树(双树同屏会使命中多元素)
    // 清记忆残值再挂远程桩:回源选择屏(否则 last-src='local' 会再次直入本地,测不到主机行)
    localStorage.clear();
    // 远程源 G6 勾选透传(showManual 面)
    const confirmed: Array<[string, 'acceptEdits' | 'full-access']> = [];
    const second = remoteConn({ remoteDirs: [{ path: '/srv', parent: '/', dirs: [] }] });
    const { unmount } = render(<DirPicker conn={second.conn} onConfirm={(p, m) => confirmed.push([p, m])} onCancel={() => {}} />);
    fireEvent.click(await screen.findByText('web-01'));
    fireEvent.click(await screen.findByLabelText(bi('Workspace edits', '工作区编辑')));
    fireEvent.click(screen.getByRole('button', { name: bi('Choose this directory', '选择此目录') }));
    expect(confirmed).toEqual([['ssh://h1/srv', 'acceptEdits']]);
    unmount();
  });
});
