import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RemoteHostForm } from '../RemoteHostForm';
import type { RemoteHost, RemoteHostInput } from '../../connection-types';

/**
 * RemoteHostForm 表单件桩测(remote-workspace-ssh Task 12):「添加 SSH 连接」单点表单组件
 * (gui/src/settings/RemoteHostForm.tsx)——Task 12 DirPicker 内联卡与 Task 13 设置 pane 复用
 * 同一组件,props 契约在此钉死:onCreate(input) 必选/onTest(id) 可选(在场=创建后自动连接测试,
 * 调用序 create→test)/onCreated(host) 成功回抛/onCancel 收起。字段面:Name(可选,空=派生自
 * host)/SSH host(user@hostname 或 ~/.ssh/config 别名,必填)/SSH port(可选,1-65535 整数)/
 * 认证形态三值/SSH key 路径(auth=key 时)/口令(password 框显隐切换;key 口令与 password 二选一
 * 按 auth 形态)。成功行内勾态;失败错误行透服务端中文。T13 携带清偿:切 auth 形态即清口令
 * (secret 跨形态不残留)/password 形态口令留空=行内拦缺不发;T13 编辑模式(initial 在场):
 * 逐字段预填+口令不回显(「已设置,留空保持」占位)+空串提交=patch 省参不改。
 */

/** 双语容忍正解(D37 家族,dirpicker.test 同款):测试环境钉 en,单语 zh 钉必脆——双语 regex */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

const createdHost: RemoteHost = {
  id: 'h-new', name: 'box', host: 'ops@10.0.0.8', port: 22, auth: 'key', enabled: true,
  hasPassphrase: false, hasPassword: false, state: 'idle', // T13 收窄后必有位(serve 投影恒落键)
};

/** 编辑模式预填行(T13):key 形态+已设口令(hasPassphrase=true——占位「留空保持」判据) */
const editHost: RemoteHost = {
  id: 'h-edit', name: 'box', host: 'ops@10.0.0.8', port: 22, auth: 'key', keyPath: '~/.ssh/id_ed25519',
  enabled: true, hasPassphrase: true, hasPassword: false, state: 'ready',
};

/** 认证形态切换(自绘 Select 弹层制,非原生 select):trigger 点开→option 点选 */
function pickAuth(v: 'Agent (ssh-agent)' | 'Key file' | 'Password', zh: '代理(ssh-agent)' | '密钥文件' | '密码'): void {
  fireEvent.click(screen.getByRole('button', { name: bi('Authentication', '认证方式') }));
  fireEvent.click(screen.getByRole('option', { name: bi(v, zh) }));
}

function setup(overrides?: { onTest?: (id: string) => Promise<{ ok: true; state: 'ready' }>; onCreateReject?: Error }) {
  const onCreate = vi.fn(async (_input: RemoteHostInput) => {
    if (overrides?.onCreateReject !== undefined) throw overrides.onCreateReject;
    return { ok: true as const, host: createdHost };
  });
  const onTest = overrides?.onTest !== undefined ? vi.fn(overrides.onTest) : undefined;
  const onCreated = vi.fn();
  const onCancel = vi.fn();
  render(
    <RemoteHostForm
      onCreate={onCreate}
      {...(onTest !== undefined ? { onTest } : {})}
      onCreated={onCreated}
      onCancel={onCancel}
    />,
  );
  return { onCreate, onTest, onCreated, onCancel };
}

describe('RemoteHostForm(添加 SSH 连接表单件;T12 内联卡/T13 设置 pane 单点)', () => {
  it('字段在场:Name 可选/SSH host/port/认证三值;auth=key 时 key 路径出现且口令标签=密钥口令', async () => {
    setup();
    expect(screen.getByLabelText(bi('Name (optional)', '名称(可选)'))).toBeDefined();
    expect(screen.getByLabelText(bi('SSH host', 'SSH 主机'))).toBeDefined();
    expect(screen.getByLabelText(bi('SSH port (optional)', 'SSH 端口(可选)'))).toBeDefined();
    expect(screen.getByLabelText(bi('Authentication', '认证方式'))).toBeDefined();
    // 缺省 auth=agent(零配置最少);key 路径不在场
    expect(screen.queryByLabelText(bi('SSH key path (optional)', 'SSH 私钥路径(可选)'))).toBeNull();
    // 切 auth=key:key 路径出现,口令=密钥口令;切 auth=password:口令=SSH 密码
    pickAuth('Key file', '密钥文件');
    expect(screen.getByLabelText(bi('SSH key path (optional)', 'SSH 私钥路径(可选)'))).toBeDefined();
    expect(screen.getByLabelText(bi('Key passphrase (optional)', '密钥口令(可选)'))).toBeDefined();
    pickAuth('Password', '密码');
    expect(screen.queryByLabelText(bi('SSH key path (optional)', 'SSH 私钥路径(可选)'))).toBeNull();
    expect(screen.queryByLabelText(bi('Key passphrase (optional)', '密钥口令(可选)'))).toBeNull();
    expect(screen.getByLabelText(bi('SSH password', 'SSH 密码'))).toBeDefined();
    // 口令框显隐切换(SecretInput 眼睛钮):type password ↔ text
    const secret = screen.getByLabelText(bi('SSH password', 'SSH 密码')) as HTMLInputElement;
    expect(secret.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: bi('Show SSH password', '显示 SSH 密码') }));
    expect((screen.getByLabelText(bi('SSH password', 'SSH 密码')) as HTMLInputElement).type).toBe('text');
  });

  it('提交=create+test 调用序,载荷按 auth 形态组装;Name 空=派生自 host(@ 后段);成功行内勾态+onCreated', async () => {
    const { onCreate, onTest, onCreated } = setup({ onTest: async () => ({ ok: true, state: 'ready' }) });
    fireEvent.change(screen.getByLabelText(bi('SSH host', 'SSH 主机')), { target: { value: 'ops@10.0.0.8' } });
    fireEvent.change(screen.getByLabelText(bi('SSH port (optional)', 'SSH 端口(可选)')), { target: { value: '2222' } });
    pickAuth('Key file', '密钥文件');
    fireEvent.change(screen.getByLabelText(bi('SSH key path (optional)', 'SSH 私钥路径(可选)')), { target: { value: '~/.ssh/id_ed25519' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate).toHaveBeenCalledWith({
      name: '10.0.0.8', // Name 留空=派生自 host(@ 后段)
      host: 'ops@10.0.0.8',
      port: 2222,
      auth: 'key',
      keyPath: '~/.ssh/id_ed25519',
    });
    // 调用序:create 落定才 test(测试序锚);成功勾态+onCreated 回抛
    await waitFor(() => expect(onTest).toHaveBeenCalledWith('h-new'));
    expect(onTest!.mock.invocationCallOrder[0]).toBeGreaterThan(onCreate.mock.invocationCallOrder[0]);
    expect(await screen.findByText(bi('Added — connection OK', '已添加——连接正常'))).toBeDefined();
    expect(onCreated).toHaveBeenCalledWith(createdHost);
  });

  it('auth=password 时口令进 password 字段;key 口令(auth=key)进 keyPassphrase——二选一按形态', async () => {
    const { onCreate } = setup();
    fireEvent.change(screen.getByLabelText(bi('SSH host', 'SSH 主机')), { target: { value: 'ali@example.com' } });
    pickAuth('Password', '密码');
    fireEvent.change(screen.getByLabelText(bi('SSH password', 'SSH 密码')), { target: { value: 'p@ss' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({ name: 'example.com', host: 'ali@example.com', auth: 'password', password: 'p@ss' }));
    pickAuth('Key file', '密钥文件');
    fireEvent.change(screen.getByLabelText(bi('Key passphrase (optional)', '密钥口令(可选)')), { target: { value: 'phrase' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    await waitFor(() => expect(onCreate).toHaveBeenLastCalledWith({ name: 'example.com', host: 'ali@example.com', auth: 'key', keyPassphrase: 'phrase' }));
  });

  it('缺 onTest 只创建不测试;失败错误行透服务端中文(onCreate reject);host 空/端口坏=行内校验不发', async () => {
    const { onCreate, onCreated } = setup({ onCreateReject: new Error('同名主机档案已存在:box') });
    // host 空:行内校验,不发
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    expect(screen.getByText(bi('SSH host is required', 'SSH 主机必填'))).toBeDefined();
    expect(onCreate).not.toHaveBeenCalled();
    // 端口坏:行内校验
    fireEvent.change(screen.getByLabelText(bi('SSH host', 'SSH 主机')), { target: { value: 'box' } });
    fireEvent.change(screen.getByLabelText(bi('SSH port (optional)', 'SSH 端口(可选)')), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    expect(screen.getByText(bi('Port must be an integer between 1 and 65535', '端口必须是 1-65535 的整数'))).toBeDefined();
    expect(onCreate).not.toHaveBeenCalled();
    // 合法提交但服务端 409 中文:错误行透原文,onCreated 不回调
    fireEvent.change(screen.getByLabelText(bi('SSH port (optional)', 'SSH 端口(可选)')), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    expect(await screen.findByText('同名主机档案已存在:box')).toBeDefined();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('onCancel 在场=取消钮回调(内联卡收起归宿主);提交中 busy 锁(双击只发一次)', async () => {
    const onCancel = vi.fn();
    const onCreated = vi.fn();
    // busy:submit 落定前钮禁用(慢 test 挂起期双击不重发)
    let releaseTest: ((v: { ok: true; state: 'ready' }) => void) | undefined;
    const gate = new Promise<{ ok: true; state: 'ready' }>((res) => { releaseTest = res; });
    const slow = vi.fn(async (_id: string) => gate);
    const onCreate = vi.fn(async (_input: RemoteHostInput) => ({ ok: true as const, host: createdHost }));
    render(
      <RemoteHostForm onCreate={onCreate} onTest={slow} onCreated={onCreated} onCancel={onCancel} />,
    );
    fireEvent.click(screen.getByRole('button', { name: bi('Cancel', '取消') }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText(bi('SSH host', 'SSH 主机')), { target: { value: 'slow@box' } });
    const submit = screen.getByRole('button', { name: bi('Add and test', '添加并测试') }) as HTMLButtonElement;
    fireEvent.click(submit);
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect((screen.getByRole('button', { name: bi('Adding…', '添加中…') }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: bi('Adding…', '添加中…') }));
    releaseTest?.({ ok: true, state: 'ready' });
    await waitFor(() => expect(screen.getByText(bi('Added — connection OK', '已添加——连接正常'))).toBeDefined());
    expect(slow).toHaveBeenCalledTimes(1); // 双击只发一次
  });

  // ---- T13 携带清偿(secret 跨形态残留/password 行内拦缺)+编辑模式(initial 预填/空串=不改) ----

  it('T13 携带①:切 auth 形态即清口令——旧形态口令不串进新形态载荷', async () => {
    const { onCreate } = setup();
    fireEvent.change(screen.getByLabelText(bi('SSH host', 'SSH 主机')), { target: { value: 'x@box' } });
    pickAuth('Password', '密码');
    fireEvent.change(screen.getByLabelText(bi('SSH password', 'SSH 密码')), { target: { value: 'p@ss' } });
    pickAuth('Key file', '密钥文件'); // 切走:secret 清空
    pickAuth('Password', '密码'); // 切回:口令框应为空
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    expect(await screen.findByText(bi('SSH password is required for password auth', '密码认证必须填写 SSH 密码'))).toBeDefined();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('T13 携带②:auth=password 口令留空=行内拦缺(不发)——create 成功 test 必败主机不再出生', async () => {
    const { onCreate } = setup();
    fireEvent.change(screen.getByLabelText(bi('SSH host', 'SSH 主机')), { target: { value: 'x@box' } });
    pickAuth('Password', '密码');
    fireEvent.click(screen.getByRole('button', { name: bi('Add and test', '添加并测试') }));
    expect(screen.getByText(bi('SSH password is required for password auth', '密码认证必须填写 SSH 密码'))).toBeDefined();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('编辑模式:initial 逐字段预填+口令不回显(「已设置,留空保持」占位);空串提交=patch 省参不改', async () => {
    const onUpdate = vi.fn(async (_patch: Partial<RemoteHostInput>) => ({
      ok: true as const,
      host: { ...editHost, name: 'box-renamed' },
    }));
    const onCreated = vi.fn();
    render(<RemoteHostForm initial={editHost} onUpdate={onUpdate} onCreated={onCreated} />);
    // 预填:name/host/port/keyPath 回填投影真值;口令框恒空(serve 无明文凭据)
    expect((screen.getByLabelText(bi('Name (optional)', '名称(可选)')) as HTMLInputElement).value).toBe('box');
    expect((screen.getByLabelText(bi('SSH host', 'SSH 主机')) as HTMLInputElement).value).toBe('ops@10.0.0.8');
    expect((screen.getByLabelText(bi('SSH port (optional)', 'SSH 端口(可选)')) as HTMLInputElement).value).toBe('22');
    expect((screen.getByLabelText(bi('SSH key path (optional)', 'SSH 私钥路径(可选)')) as HTMLInputElement).value).toBe('~/.ssh/id_ed25519');
    const phrase = screen.getByLabelText(bi('Key passphrase (optional)', '密钥口令(可选)')) as HTMLInputElement;
    expect(phrase.value).toBe('');
    expect(phrase.placeholder).toMatch(bi('Set — leave blank to keep', '口令已设置,留空保持'));
    // 空串提交=不改:patch 无 keyPassphrase 键(PATCH 缺省不动;改 name 走通全链)
    fireEvent.change(screen.getByLabelText(bi('Name (optional)', '名称(可选)')), { target: { value: 'box-renamed' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate).toHaveBeenCalledWith({ name: 'box-renamed', host: 'ops@10.0.0.8', auth: 'key', port: 22, keyPath: '~/.ssh/id_ed25519' });
    expect((onUpdate.mock.calls[0]![0] as Partial<RemoteHostInput>).keyPassphrase).toBeUndefined();
    expect(await screen.findByText(bi('Saved', '已保存'))).toBeDefined();
    expect(onCreated).toHaveBeenCalledWith({ ...editHost, name: 'box-renamed' });
  });

  it('编辑模式:输入口令=入 patch 对应字段;提交钮=保存/保存中(无测试钮链)', async () => {
    const onUpdate = vi.fn(async (_patch: Partial<RemoteHostInput>) => ({ ok: true as const, host: editHost }));
    render(<RemoteHostForm initial={editHost} onUpdate={onUpdate} />);
    fireEvent.change(screen.getByLabelText(bi('Key passphrase (optional)', '密钥口令(可选)')), { target: { value: 'new-phrase' } });
    const submit = screen.getByRole('button', { name: bi('Save', '保存') }) as HTMLButtonElement;
    fireEvent.click(submit);
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ keyPassphrase: 'new-phrase' }));
    const patch = onUpdate.mock.calls[0]![0] as Partial<RemoteHostInput>;
    expect(patch.password).toBeUndefined(); // key 口令不串 password 字段
    expect(submit.textContent).toMatch(bi('Save', '保存')); // 编辑钮=保存(无「添加并测试」链)
  });
});
