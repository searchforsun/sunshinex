import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PermissionsPane } from '../PermissionsPane';
import type { PermissionsPaneConn } from '../PermissionsPane';
import type { ScopeSelectConn } from '../components';
import type { PermissionOpInput, PermissionsBlocks, SettingsView } from '../../connection';

/**
 * Task 25 PermissionsPane 结构化增删桩测:conn 全桩(settings/putPermissionOp 两面,不出网),
 * 用例沿 task brief——①两列渲染(project/global 列 deny/allow/additionalDirs/
 * additionalHosts 四组 chips+输入行增删);②增删 op 形状(project 带 root、global 省参;add 值 trim);③去重门
 * (输入空/已存在 → Add 禁用零 op);④错误面(op 拒 → 行内 alert,saving 复位可续操作);
 * ⑤root=''(仅全局):project 列只读;⑥refreshTick 变化触发重拉。
 * 测试基准语言钉 en(test-setup G14.104),断言单语 en。
 */

/** blocks 构造器 */
const blocks = (deny: string[] = [], allow: string[] = [], additionalDirs: string[] = [], additionalHosts: string[] = []): PermissionsBlocks => ({
  deny,
  allow,
  additionalDirs,
  additionalHosts,
});

/** GET /settings 应答构造器(权限三面默认值,逐例覆写) */
const viewOf = (over: { merged?: PermissionsBlocks; project?: PermissionsBlocks; global?: PermissionsBlocks } = {}): SettingsView => ({
  keys: [],
  permissions: {
    merged: over.merged ?? blocks(['Bash(curse *)'], ['Read'], ['/opt']),
    project: over.project ?? blocks(['Bash(rm -rf /*)']),
    global: over.global ?? blocks([], ['Read(**)'], ['/tmp/playground']),
  },
  providers: { choices: [], apiKeyPresent: {}, warnings: [] },
});

/** conn 桩:settings 调用记录;首答 initial,重拉答 next(未给重拉仍答 initial);
 *  putPermissionOp 记录后可编程拒——拒绝路径同样断言 op 形状;dirpicker 可选注入(浏览钮用例) */
const connOf = (
  initial: SettingsView,
  opts: { next?: SettingsView; opReject?: Error; putReject?: Error; dirpicker?: PermissionsPaneConn['dirpicker'] } = {},
): {
  conn: PermissionsPaneConn;
  settingsCalls: Array<string | undefined>;
  opCalls: PermissionOpInput[];
  putSettingsCalls: Array<{ scope: 'project' | 'global'; root: string | undefined; updates: Record<string, string | number | null> }>;
} => {
  const settingsCalls: Array<string | undefined> = [];
  const opCalls: PermissionOpInput[] = [];
  const putSettingsCalls: Array<{ scope: 'project' | 'global'; root: string | undefined; updates: Record<string, string | number | null> }> = [];
  let n = 0;
  return {
    conn: {
      settings(root?: string) {
        settingsCalls.push(root);
        return Promise.resolve(n++ === 0 || opts.next === undefined ? initial : opts.next);
      },
      putPermissionOp(input: PermissionOpInput) {
        opCalls.push(input); // 先记录后判拒
        if (opts.opReject !== undefined) return Promise.reject(opts.opReject);
        return Promise.resolve();
      },
      putSettings(scope, root, updates) {
        putSettingsCalls.push({ scope, root, updates });
        if (opts.putReject !== undefined) return Promise.reject(opts.putReject);
        return Promise.resolve();
      },
      ...(opts.dirpicker !== undefined ? { dirpicker: opts.dirpicker } : {}),
    },
    settingsCalls,
    opCalls,
    putSettingsCalls,
  };
};

describe('PermissionsPane(结构化增删)', () => {
  it('两列渲染:project/global 列四组 chips+remove 钮+add 输入行(无 merged 生效视图列)', async () => {
    const { conn, settingsCalls } = connOf(viewOf());
    const { container } = render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    expect(await screen.findByText('Bash(rm -rf /*)')).toBeDefined(); // project deny chip
    expect(screen.getByText('Read(**)')).toBeDefined(); // global allow chip
    expect(screen.getByText('/tmp/playground')).toBeDefined(); // global additionalDirs chip
    expect(settingsCalls).toEqual(['/w/proj']);
    // 八条 add 输入行(4 列表 × project/global 两级)
    for (const list of ['deny', 'allow', 'additionalDirs', 'additionalHosts']) {
      expect(screen.getByLabelText(`add ${list} (project)`)).toBeDefined();
      expect(screen.getByLabelText(`add ${list} (global)`)).toBeDefined();
    }
    // remove 钮只在 project/global chips 上
    const removeLabels = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label]')].map((b) => b.getAttribute('aria-label'));
    expect(removeLabels).toContain('remove deny (project) Bash(rm -rf /*)');
    expect(removeLabels).toContain('remove allow (global) Read(**)');
    expect(removeLabels).toContain('remove additionalDirs (global) /tmp/playground');
    expect(removeLabels.filter((l) => (l ?? '').startsWith('remove')).every((l) => l!.includes('(project)') || l!.includes('(global)'))).toBe(true);
  });

  it('add op 形状:project 带 root;值 trim;成功后重拉(next 面板含新值)', async () => {
    const { conn, opCalls, settingsCalls } = connOf(viewOf(), { next: viewOf({ project: blocks(['Bash(rm -rf /*)', 'X']) }) });
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    const input = (await screen.findByLabelText('add deny (project)')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  X  ' } });
    fireEvent.click(screen.getByLabelText('+ Add deny (project)'));
    await waitFor(() => expect(opCalls).toEqual([{ op: 'add', scope: 'project', root: '/w/proj', list: 'deny', value: 'X' }]));
    expect(settingsCalls).toEqual(['/w/proj', '/w/proj']); // 成功后重拉
    await screen.findByText('X'); // 重拉面板渲染新 chip
    expect((screen.getByLabelText('add deny (project)') as HTMLInputElement).value).toBe(''); // 草稿清空
  });

  it('add op 形状 global:scope=global 省参 root;additionalDirs 同通路', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    fireEvent.change(await screen.findByLabelText('add additionalDirs (global)'), { target: { value: '/opt/w' } });
    fireEvent.click(screen.getByLabelText('+ Add additionalDirs (global)'));
    await waitFor(() => {
      expect(opCalls).toEqual([{ op: 'add', scope: 'global', list: 'additionalDirs', value: '/opt/w' }]);
      expect(opCalls[0]).not.toHaveProperty('root'); // global 省参不留空串伪参
    });
  });

  it('remove op 形状:chip × 钮 → {op:remove, scope, root?, list, value}', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    fireEvent.click(await screen.findByRole('button', { name: 'remove deny (project) Bash(rm -rf /*)' }));
    await waitFor(() => expect(opCalls).toEqual([{ op: 'remove', scope: 'project', root: '/w/proj', list: 'deny', value: 'Bash(rm -rf /*)' }]));
  });

  it('去重门:输入空/与既有 chip 重值 → Add 禁用,点击零 op', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    const input = (await screen.findByLabelText('add deny (project)')) as HTMLInputElement;
    const add = screen.getByLabelText('+ Add deny (project)') as HTMLButtonElement;
    expect(add.disabled).toBe(true); // 空输入禁用
    fireEvent.click(add);
    expect(opCalls).toEqual([]);
    fireEvent.change(input, { target: { value: 'Bash(rm -rf /*)' } }); // 与既有 chip 重值
    expect(add.disabled).toBe(true);
    fireEvent.click(add);
    expect(opCalls).toEqual([]);
  });

  it('错误面:op 拒 → 行内 alert 示错,saving 复位后续操作可发', async () => {
    const { conn, opCalls } = connOf(viewOf(), { opReject: new Error('/settings/permissions/op -> 409') });
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    fireEvent.change(await screen.findByLabelText('add allow (global)'), { target: { value: 'Web(y)' } });
    fireEvent.click(screen.getByLabelText('+ Add allow (global)'));
    expect(await screen.findByRole('alert')).toBeDefined(); // 错误条行内示出(不弹全局)
    // saving 复位:remove 钮恢复可点,第二笔 op 照发
    fireEvent.click(screen.getByRole('button', { name: 'remove deny (project) Bash(rm -rf /*)' }));
    await waitFor(() =>
      expect(opCalls).toEqual([
        { op: 'add', scope: 'global', list: 'allow', value: 'Web(y)' },
        { op: 'remove', scope: 'project', root: '/w/proj', list: 'deny', value: 'Bash(rm -rf /*)' },
      ]),
    );
  });

  it('root 为空(仅全局):project 列只读(零增删件),global 列照常可写;settings 省参', async () => {
    const { conn, settingsCalls } = connOf(viewOf({ project: blocks() }));
    const { container } = render(<PermissionsPane conn={conn} root="" title="Permissions" />);
    expect(await screen.findByText('Read(**)')).toBeDefined();
    expect(settingsCalls).toEqual([undefined]); // 仅全局面省参
    expect(screen.queryByLabelText('add deny (project)')).toBeNull();
    expect(screen.getByLabelText('add allow (global)')).toBeDefined();
    const removeLabels = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label]')].map((b) => b.getAttribute('aria-label'));
    expect(removeLabels.some((l) => (l ?? '').includes('(project)'))).toBe(false);
    expect(removeLabels).toContain('remove allow (global) Read(**)');
  });

  it('refreshTick 变化触发重拉(config-changed 外部改动信号)', async () => {
    const { conn, settingsCalls } = connOf(viewOf());
    const { rerender } = render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" refreshTick={0} />);
    await screen.findByText('Bash(rm -rf /*)');
    expect(settingsCalls).toEqual(['/w/proj']);
    rerender(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" refreshTick={1} />);
    await waitFor(() => expect(settingsCalls).toEqual(['/w/proj', '/w/proj']));
  });

  it('说明条与双语列表标签上屏;scopeConn 缺席不出目标选择器', async () => {
    const { conn } = connOf(viewOf());
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    expect(
      await screen.findByText('Deny blocks outright, allow runs without approval, anything else asks for approval. Changes apply to new sessions.'),
    ).toBeDefined();
    expect(screen.queryByText('Effective view')).toBeNull(); // merged 生效视图列已撤(2026-12-23 用户裁定)
    expect(screen.getAllByText('Deny').length).toBe(2); // project/global 两列各一 dt
    expect(screen.getAllByText('Allow').length).toBe(2);
    expect(screen.getAllByText('Trusted directories').length).toBe(2);
    expect(screen.getAllByText('Allowed hosts').length).toBe(2);
    expect(screen.queryByLabelText('Settings scope')).toBeNull();
  });

  it('目标选择器:ScopeSelect 在座,弹层选「全局」上抛 onScopeChange("")', async () => {
    const onScopeChange = vi.fn();
    const scopeConn = {
      workspaces: async () => [{ slug: 'proj', root: '/w/proj', name: 'proj', kind: 'local' }],
    } as unknown as ScopeSelectConn;
    const { conn } = connOf(viewOf());
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" scopeConn={scopeConn} onScopeChange={onScopeChange} />);
    const trigger = await screen.findByLabelText('Settings scope');
    await act(async () => {}); // workspaces 挂载拉取落定(消 setRows 越界告警)
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Global' }));
    expect(onScopeChange).toHaveBeenCalledTimes(1);
    expect(onScopeChange).toHaveBeenCalledWith('');
  });

  it('规则校验:syntax/lead-slash/empty-spec 告警随草稿实时出现与消失,不自动提交', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    const input = (await screen.findByLabelText('add deny (project)')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Bash(git *' } });
    expect(screen.getByText('Not a Tool(specifier) rule — it never matches anything')).toBeDefined();
    fireEvent.change(input, { target: { value: 'Bash(git *)' } });
    expect(screen.queryByText('Not a Tool(specifier) rule — it never matches anything')).toBeNull();
    fireEvent.change(input, { target: { value: 'Read(/docs/**)' } });
    expect(screen.getByText('Path rules never start with / — use repo-relative (docs/**) or drive-absolute (D:/docs/**)')).toBeDefined();
    fireEvent.change(input, { target: { value: 'Bash()' } });
    expect(screen.getByText('Empty specifier matches every action of this tool')).toBeDefined();
    expect(opCalls).toEqual([]); // 校验面零副作用
  });

  it('additionalDirs 相对路径软提示;绝对路径无提示', async () => {
    const { conn } = connOf(viewOf());
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    const input = (await screen.findByLabelText('add additionalDirs (project)')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'foo/bar' } });
    expect(screen.getByText('Prefer an absolute path (relative paths resolve against the daemon working directory)')).toBeDefined();
    fireEvent.change(input, { target: { value: 'D:\\abs' } });
    expect(screen.queryByText('Prefer an absolute path (relative paths resolve against the daemon working directory)')).toBeNull();
  });

  it('存量死规则 chip 挂 ⚠(data-tip 带原因);合法规则 chip 无标记;additionalHosts 域名串零误报', async () => {
    const { conn } = connOf(viewOf({ project: blocks(['Read(/docs/**)', 'Bash(git *)'], [], [], ['registry.internal', 'weird(paren.host']) }));
    const { container } = render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    await screen.findByText('Read(/docs/**)');
    const warns = container.querySelectorAll('.sx-perm-chip-warn');
    expect(warns.length).toBe(1); // 告警只属 deny/allow 规则串——additionalHosts 含括号不误报死规则
    expect(warns[0]!.getAttribute('data-tip')).toContain('never start with');
    expect(container.textContent).toContain('Bash(git *)');
  });

  it('信任目录浏览钮:DirPicker 确认回填草稿沿 add 管道提交;弹窗随确认关闭', async () => {
    const { conn, opCalls } = connOf(viewOf(), { dirpicker: async () => ({ path: '/w', parent: '', dirs: ['extra'] }) });
    render(<PermissionsPane conn={conn} root="/w/proj" title="Permissions" />);
    fireEvent.click(await screen.findByLabelText('browse additionalDirs (project)'));
    expect(await screen.findByRole('dialog', { name: 'choose directory' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Choose this directory' }));
    const input = screen.getByLabelText('add additionalDirs (project)') as HTMLInputElement;
    expect(input.value).toBe('/w'); // 草稿回填(confirm 抛 current.path)
    expect(screen.queryByRole('dialog', { name: 'choose directory' })).toBeNull();
    fireEvent.click(screen.getByLabelText('+ Add additionalDirs (project)'));
    await waitFor(() =>
      expect(opCalls).toEqual([{ op: 'add', scope: 'project', root: '/w/proj', list: 'additionalDirs', value: '/w' }]),
    );
  });
});
