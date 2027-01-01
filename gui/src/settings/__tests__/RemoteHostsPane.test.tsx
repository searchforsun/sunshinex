import { describe, it, expect, vi } from 'vitest';
import * as assert from 'node:assert/strict';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RemoteHostsPane } from '../RemoteHostsPane';
import type { RemoteHostsPaneConn } from '../RemoteHostsPane';
import type { RemoteHost, RemoteHostInput } from '../../connection-types';

/**
 * RemoteHostsPane 桩测(remote-workspace-ssh Task 13):设置页「远程主机」管理面——列表行渲染
 * (name 主行/host:port 副行/状态点 ●○⨯ 同 DirPicker 形态/error 行最近错误随列)/添加表单提交
 * (弹窗=create+test 调用序,成功关弹窗+重拉)/编辑预填与空串不改语义(口令占位「留空保持」,
 * patch 无口令键)/删除 409 文案透错误行(「仍有工作区引用...」服务端原文)/测试钮行级 loading 态
 * (测试中...禁再发)+成败结果/config-changed 收帧重拉(refreshTick 变化=重拉)。
 */

/** 双语容忍正解(D37 家族):测试环境钉 en,单语 zh 钉必脆——双语 regex */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

/** 行卡装配(T13 收窄后 hasPassphrase/hasPassword/state 必有位恒落键,对齐 serve 投影) */
const mkHost = (over: Partial<RemoteHost> & Pick<RemoteHost, 'id' | 'name' | 'host'>): RemoteHost => ({
  auth: 'agent', enabled: true, hasPassphrase: false, hasPassword: false, state: 'idle',
  ...over,
});

const hostsFixture: RemoteHost[] = [
  mkHost({ id: 'h1', name: 'web-01', host: 'ops@10.0.0.8', port: 22, state: 'ready' }),
  mkHost({ id: 'h2', name: 'db-01', host: 'alice@db.lan', auth: 'password', hasPassword: true, state: 'error', lastError: '连接失败:all auth attempts failed' }),
  mkHost({ id: 'h3', name: 'idle-01', host: 'ci@ci.lan' }),
  mkHost({ id: 'h4', name: 'storage', host: 'x@x.lan', enabled: false }),
];

/** 带阶段台账行(2026-12-08 用户裁定「点击测试连接有一个过程显示各个阶段测试结果,从上到下」) */
const stagesFixture: RemoteHost[] = [
  mkHost({
    id: 'h9', name: 'fresh-box', host: 'root@10.9.9.9', state: 'ready',
    stages: [
      { msg: '建立 SSH 连接...', level: 'ok', ts: 1 },
      { msg: 'SSH 连接与认证成功', level: 'ok', ts: 2 },
      { msg: '下载 Node.js v22.14.0(x64)发行包...', level: 'run', ts: 3 },
    ],
  }),
];

/** conn 桩:五方法全假件+调用记录(hosts 可编程重拉断言/update patch 捕获/test/delete 可编程拒) */
function setup(opts?: {
  hosts?: RemoteHost[];
  hostsReject?: Error;
  deleteReject?: Error;
  testReject?: Error;
}) {
  const hostsCalls: number[] = [];
  const createCalls: RemoteHostInput[] = [];
  const testCalls: string[] = [];
  const deleteCalls: string[] = [];
  const updateCalls: Array<[string, Partial<RemoteHostInput>]> = [];
  const conn: RemoteHostsPaneConn = {
    remoteHosts: () => {
      hostsCalls.push(hostsCalls.length);
      if (opts?.hostsReject !== undefined) return Promise.reject(opts.hostsReject);
      return Promise.resolve(opts?.hosts ?? hostsFixture);
    },
    remoteHostCreate: (input: RemoteHostInput) => {
      createCalls.push(input);
      return Promise.resolve({ ok: true as const, host: mkHost({ id: 'h-new', name: input.name, host: input.host, auth: input.auth, state: 'idle' }) });
    },
    remoteHostTest: (id: string) => {
      testCalls.push(id);
      if (opts?.testReject !== undefined) return Promise.reject(opts.testReject);
      return Promise.resolve({ ok: true as const, state: 'ready' as const });
    },
    remoteHostDelete: (id: string) => {
      deleteCalls.push(id);
      if (opts?.deleteReject !== undefined) return Promise.reject(opts.deleteReject);
      return Promise.resolve({ ok: true as const });
    },
    remoteHostUpdate: (id: string, patch: Partial<RemoteHostInput>) => {
      updateCalls.push([id, patch]);
      return Promise.resolve({ ok: true as const, host: mkHost({ id, name: (patch.name as string) ?? 'x', host: 'n@h' }) });
    },
  };
  render(<RemoteHostsPane conn={conn} />);
  return { conn, hostsCalls, createCalls, testCalls, deleteCalls, updateCalls };
}

describe('RemoteHostsPane(设置页远程主机管理面;Task 13)', () => {
  it('列表渲染:name 主行/连接目标/认证/状态点 ●○⨯;连接态错误不铺文案只落状态点(⨯,原因悬停可见);停用行带「已停用」', async () => {
    setup();
    expect(await screen.findByText('web-01')).toBeDefined();
    expect(screen.getByText('ops@10.0.0.8:22')).toBeDefined(); // 连接目标值
    expect(screen.getByText('alice@db.lan')).toBeDefined(); // 无 port=host 裸值
    expect(screen.getByText('idle-01')).toBeDefined();
    // 状态点三形态(DirPicker 同款字符):●ready ○缺省 ⨯error
    expect(screen.getByText('●')).toBeDefined();
    expect(screen.getByText('⨯')).toBeDefined();
    expect(screen.getAllByText('○').length).toBe(2); // idle + 停用行(缺省态)
    // 连接态错误不铺文案(2026-12-07 用户裁定「只显示状态标」);原因在状态标 title 悬停
    const errBadge = screen.getByText('⨯').closest('.sx-remote-status');
    expect(errBadge?.getAttribute('title')).toBe('连接失败:all auth attempts failed');
    expect(screen.queryByText('连接失败:all auth attempts failed')).toBeNull();
    expect(screen.getByText(bi('Disabled', '已停用'))).toBeDefined(); // 停用行标
  });

  it('添加表单提交:「+ 添加主机」开弹窗→create+test 调用序(用户名+主机组合 `用户名@主机`)→成功关弹窗+清单重拉', async () => {
    const { createCalls, testCalls, hostsCalls } = setup();
    fireEvent.click(screen.getByRole('button', { name: bi('+ New host', '+ 添加主机') }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeDefined();
    fireEvent.change(screen.getByLabelText(bi('Username', '用户名')), { target: { value: 'ops' } });
    fireEvent.change(screen.getByLabelText(bi('Host', '主机')), { target: { value: '10.0.0.8' } });
    // 缺省 auth=password(2026-12-08 用户裁定「优先使用密码验证」):口令必填,补齐再提交
    fireEvent.change(screen.getByLabelText(bi('SSH password', 'SSH 密码')), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    await waitFor(() => expect(createCalls).toEqual([{ name: '10.0.0.8', host: 'ops@10.0.0.8', auth: 'password', password: 'pw' }])); // 组合形态+缺省密码形态
    await waitFor(() => expect(testCalls).toEqual(['h-new'])); // create 落定才 test(pane 编排:关弹窗→清单重拉→初始化)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); // 成功关弹窗
    expect(hostsCalls.length).toBeGreaterThanOrEqual(2); // onCreated → 清单重拉
  });

  it('编辑预填与空串不改:弹窗逐字段回填投影真值;口令不回显+「留空保持」占位;patch 无口令键', async () => {
    const { updateCalls } = setup();
    expect(await screen.findByText('db-01')).toBeDefined();
    // 行操作=图标钮(2026-12-07 用户裁定「三个图标,参考模型配置」):aria-label 资源名后缀
    fireEvent.click(screen.getByRole('button', { name: bi('Edit web-01', '编辑 web-01') }));
    // 弹窗标题=编辑主机 · web-01(textContent 含表单标签,用 contain 不用锚定 regex)
    expect((await screen.findByRole('dialog')).textContent).toContain('Edit host · web-01');
    expect((screen.getByLabelText(bi('Device', '设备')) as HTMLInputElement).value).toBe('web-01');
    expect((screen.getByLabelText(bi('Username', '用户名')) as HTMLInputElement).value).toBe('ops'); // host 档拆分回填
    expect((screen.getByLabelText(bi('Host', '主机')) as HTMLInputElement).value).toBe('10.0.0.8');
    expect((screen.getByLabelText(bi('Port (optional)', '端口(可选)')) as HTMLInputElement).value).toBe('22');
    // db-01 行(auth=password,hasPassword=true):口令框空+占位语义(密码形态拦缺被已设布尔豁免)
    fireEvent.click(screen.getByRole('button', { name: bi('Edit db-01', '编辑 db-01') }));
    await screen.findByRole('dialog');
    const pwd = screen.getByLabelText(bi('SSH password', 'SSH 密码')) as HTMLInputElement;
    expect(pwd.value).toBe('');
    expect(pwd.placeholder).toMatch(bi('Set — leave blank to keep', '口令已设置,留空保持'));
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') })); // 全留空提交=不改
    await waitFor(() => expect(updateCalls).toHaveLength(1));
    const [id, patch] = updateCalls[0]!;
    expect(id).toBe('h2');
    expect(patch.password).toBeUndefined(); // 空串=不改:口令键省参(PATCH 缺省不动)
    expect(patch.name).toBe('db-01');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); // 保存成功关弹窗
  });

  it('删除 409:单击删除图标即弹确认 ModalShell;确认时带引用拒绝=弹窗转阻断列表(逐行项目名+「知道了」),行不摘', async () => {
    const refsErr = Object.assign(new Error('仍有工作区引用该主机(web-a、web-b):请先移除或切换相关工作区后再删除'), { refs: ['web-a', 'web-b'] });
    const { deleteCalls } = setup({ deleteReject: refsErr });
    expect(await screen.findByText('web-01')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Delete web-01', '删除 web-01') })); // 单击即弹(两段红钮退役)
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain('web-01'); // 确认面带目标主机名
    expect(screen.getByRole('button', { name: bi('Delete', '删除') })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Delete', '删除') })); // 确认面真删
    await waitFor(() => expect(deleteCalls).toEqual(['h1']));
    // 409 refs 在座=弹窗转阻断态:逐行项目名(alias 名单)+仅「知道了」
    expect(await screen.findByText('web-a')).toBeDefined();
    expect(screen.getByText('web-b')).toBeDefined();
    expect(screen.getByRole('button', { name: bi('Got it', '知道了') })).toBeDefined();
    expect(screen.queryByRole('button', { name: bi('Delete', '删除') })).toBeNull();
    expect(screen.getByText('web-01')).toBeDefined(); // 409=档案未删,行留列
  });

  it('删除二次确认(单击图标即弹 ModalShell):取消关闭零请求;再开确认真删+关弹窗', async () => {
    const { deleteCalls } = setup();
    expect(await screen.findByText('web-01')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Delete web-01', '删除 web-01') }));
    const dlg = await screen.findByRole('dialog');
    expect(screen.getByRole('button', { name: bi('Delete', '删除') })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Cancel', '取消') }));
    expect(deleteCalls).toEqual([]); // 取消不发
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: bi('Delete web-01', '删除 web-01') }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: bi('Delete', '删除') }));
    await waitFor(() => expect(deleteCalls).toEqual(['h1']));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    void dlg;
  });

  it('测试钮:图标钮行级禁用(在途禁再发)→成功重拉刷状态点', async () => {
    // 慢 test 挂起期行钮禁用(双击只发一次),落定后重拉(状态点随池观测刷新)
    let releaseTest: (() => void) | undefined;
    const gate = new Promise<{ ok: true; state: 'ready' }>((res) => { releaseTest = () => res({ ok: true, state: 'ready' }); });
    const testSpy = vi.fn((_id: string) => gate);
    const hostsCalls: number[] = [];
    const conn: RemoteHostsPaneConn = {
      remoteHosts: () => {
        hostsCalls.push(hostsCalls.length);
        return Promise.resolve(hostsFixture);
      },
      remoteHostCreate: () => Promise.resolve({ ok: true as const, host: hostsFixture[0]! }),
      remoteHostUpdate: () => Promise.resolve({ ok: true as const, host: hostsFixture[0]! }),
      remoteHostDelete: () => Promise.resolve({ ok: true as const }),
      remoteHostTest: (id: string) => testSpy(id),
    };
    render(<RemoteHostsPane conn={conn} />);
    await screen.findByText('web-01');
    const testBtn = screen.getByRole('button', { name: bi('Rebuild connection web-01', '重建连接 web-01') }) as HTMLButtonElement;
    fireEvent.click(testBtn);
    // 在途期不 disabled（不再整列/自身 opacity 0.5 闪动）；防重入由 busyId 门承担
    expect(testBtn.disabled).toBe(false);
    expect(testBtn.getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: bi('Edit web-01', '编辑 web-01') }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(testBtn); // 双击只发一次
    releaseTest!();
    await waitFor(() => expect(testBtn.getAttribute('aria-busy')).not.toBe('true'));
    expect(testSpy).toHaveBeenCalledTimes(1);
    expect(hostsCalls.length).toBeGreaterThanOrEqual(2); // 成功 → 清单重拉(池观测 ready 刷点)
  });

  it('测试钮失败:只落状态标不铺错误文案(2026-12-07 用户裁定;池 error 投影经重拉上卡,原因悬停状态点可见)', async () => {
    setup({ testReject: new Error('连接失败:认证方式全部尝试失败') });
    await screen.findByText('web-01');
    fireEvent.click(screen.getByRole('button', { name: bi('Rebuild connection web-01', '重建连接 web-01') }));
    await waitFor(() => expect((screen.getByRole('button', { name: bi('Rebuild connection web-01', '重建连接 web-01') }) as HTMLButtonElement).getAttribute('aria-busy')).not.toBe('true'));
    // 卡内不出现测试失败文案(连接态错误只落状态点;db-01 fixture 的池观测 error 行不涉此文案)
    expect(screen.queryAllByRole('alert').some((a) => a.textContent?.includes('连接失败:认证方式全部尝试失败'))).toBe(false);
  });

  it('阶段台账渲染(2026-12-08 用户裁定「各个阶段测试结果从上到下」):✓/•/✗ 逐行,run 行在列', async () => {
    setup({ hosts: stagesFixture });
    expect(await screen.findByText('fresh-box')).toBeDefined();
    const list = screen.getByLabelText('Test stages fresh-box');
    expect(list.querySelectorAll('.sx-remote-stage')).toHaveLength(3);
    // 从上到下顺序=台账序;进行中(run)行与完成(ok)行并存
    const marks = [...list.querySelectorAll('.sx-remote-stage-mark')].map((n) => n.textContent);
    assert.deepEqual(marks, ['✓', '✓', '•']);
    expect(list.textContent).toContain('下载 Node.js v22.14.0');
  });

  it('阶段行 sidecar 本地化(P4a Task 5):i18n 增量字段在场=词库值胜出(参数回填+进行中省略号按原始行尾补回);无旁车旧档行原样透出', async () => {
    const sidecarHost: RemoteHost = mkHost({
      id: 'h10', name: 'sidecar-box', host: 'root@10.10.10.10', state: 'ready',
      stages: [
        // 原始行与词库 en 值形态分歧用例:渲染出走词库即证 sidecar 通道在用(非 raw 透传)
        { msg: 'raw-unmatched-progress...', level: 'run', ts: 1, i18n: { key: 'notice.remote.downloading', params: { version: 'v22.14.0', asset: 'x64' } } },
        { msg: '建立 SSH 连接与认证', level: 'ok', ts: 2 },
      ],
    });
    setup({ hosts: [sidecarHost] });
    expect(await screen.findByText('sidecar-box')).toBeDefined();
    const list = screen.getByLabelText('Test stages sidecar-box');
    const msgs = [...list.querySelectorAll('.sx-remote-stage-msg')].map((n) => n.textContent);
    // en 测试环境出词库 en 通道值;进度省略号按原始行尾态补回(词库值不带省略号,补回恰一次)
    assert.equal(msgs[0], 'Downloading Node.js v22.14.0 x64...');
    // 无旁车行:legacy 表已清零,原样透出(旧档 §5.4 取舍)
    assert.equal(msgs[1], '建立 SSH 连接与认证');
  });

  it('config-changed 收帧重拉:refreshTick 递增=外部改动信号 → remoteHosts 重拉(零轮询)', async () => {
    const hostsCalls: number[] = [];
    const conn: RemoteHostsPaneConn = {
      remoteHosts: () => {
        hostsCalls.push(hostsCalls.length);
        return Promise.resolve(hostsFixture);
      },
      remoteHostCreate: () => Promise.resolve({ ok: true as const, host: hostsFixture[0]! }),
      remoteHostUpdate: () => Promise.resolve({ ok: true as const, host: hostsFixture[0]! }),
      remoteHostDelete: () => Promise.resolve({ ok: true as const }),
      remoteHostTest: () => Promise.resolve({ ok: true as const, state: 'ready' as const }),
    };
    const { rerender } = render(<RemoteHostsPane conn={conn} refreshTick={0} />);
    await screen.findByText('web-01');
    expect(hostsCalls.length).toBe(1); // 挂载首拉
    rerender(<RemoteHostsPane conn={conn} refreshTick={1} />); // 'remote-hosts' 帧合并后 tick+1
    await waitFor(() => expect(hostsCalls.length).toBe(2)); // 收帧重拉
  });
});
