import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PermissionsPane } from '../PermissionsPane';
import type { PermissionsPaneConn } from '../PermissionsPane';
import type { PermissionsBlocks, SettingsKeyRow, SettingsView } from '../../connection';
import { setLanguage } from '../../i18n';
import { CREATOR_SKILLS } from '../create-in-chat';

/** 安全与权限页：安全围栏按实际 OS 显示生效项（Windows 隐藏命令沙箱/隔离方式；Linux 含 Landlock；
 *  macOS 含 Seatbelt）；选项描述统一用「」标注；权限模式说明/规则说明/在会话中定制钮布局。 */

const blocks = (): PermissionsBlocks => ({ deny: [], allow: [], additionalDirs: [], additionalHosts: [] });
const row = (key: string, value: string): SettingsKeyRow => ({ key, value, source: 'global', envOverride: false });
const fenceKeys = (isolation = 'auto'): SettingsKeyRow[] => [
  row('readFence', 'off'),
  row('sandbox', 'on'),
  row('isolation', isolation),
  row('networkPolicy', 'off'),
];
const viewOf = (keys: SettingsKeyRow[], isolation: SettingsView['isolation']): SettingsView => ({
  keys,
  permissions: { merged: blocks(), project: blocks(), global: blocks() },
  providers: { choices: [], apiKeyPresent: {}, warnings: [] },
  isolation,
});

const connOf = (view: SettingsView): { conn: PermissionsPaneConn; putSettingsCalls: Array<{ scope: 'project' | 'global'; root: string | undefined; updates: Record<string, string | number | null> }> } => {
  const putSettingsCalls: Array<{ scope: 'project' | 'global'; root: string | undefined; updates: Record<string, string | number | null> }> = [];
  return {
    conn: {
      settings: () => Promise.resolve(view),
      putPermissionOp: () => Promise.resolve(),
      putSettings: (scope, root, updates) => {
        putSettingsCalls.push({ scope, root, updates });
        return Promise.resolve();
      },
    },
    putSettingsCalls,
  };
};

describe('安全与权限页：安全围栏按 OS 生效项展示与文案', () => {
  it('「在会话中定制」映射内置技能 sunshinex:security-creator', () => {
    expect(CREATOR_SKILLS.permissions.id).toBe('sunshinex:security-creator');
  });

  it('Windows：隐藏命令沙箱与隔离方式；保留读取审批/网络策略；含权限模式说明与规则说明；在会话中定制钮在位', async () => {
    setLanguage('zh');
    const { conn } = connOf(viewOf(fenceKeys(), { platform: 'win32', configured: 'auto', effective: 'host', available: ['auto', 'host'] }));
    const created: number[] = [];
    render(<PermissionsPane conn={conn} root="/w/proj" title="安全与权限" onCreateInChat={() => created.push(1)} />);
    expect(await screen.findByRole('switch', { name: 'readFence' })).toBeDefined();
    expect(screen.getByRole('switch', { name: 'networkPolicy' })).toBeDefined();
    expect(screen.queryByRole('switch', { name: 'sandbox' })).toBeNull();
    expect(screen.queryByLabelText('isolation')).toBeNull();
    expect(screen.getByText('读取审批')).toBeDefined();
    expect(screen.getByText('读取工作区外的文件时先确认，无法确认则拒绝')).toBeDefined();
    expect(screen.getByText('仅允许访问本地和已放行的域名')).toBeDefined();
    // 权限模式说明卡
    expect(screen.getByText('权限模式')).toBeDefined();
    expect(screen.getByText('只读模式')).toBeDefined();
    expect(screen.getByText('工作区编辑')).toBeDefined();
    expect(screen.getByText('完全访问')).toBeDefined();
    expect(screen.getByText('未拒绝的操作自动放行；仍受「拒绝」规则、命令沙箱、文件隔离和读取审批约束；网络策略不生效')).toBeDefined();
    // 规则说明在规则与目录卡内
    expect(screen.getByText('规则与目录')).toBeDefined();
    expect(screen.getByText('命中「拒绝」直接拒绝；命中「允许」免审批执行；其余操作弹卡审批。变更对新会话生效。')).toBeDefined();
    // 在会话中定制钮
    const btn = screen.getByRole('button', { name: '在会话中定制' });
    fireEvent.click(btn);
    expect(created).toHaveLength(1);
  });

  it('Linux：显示命令沙箱与隔离方式，隔离选项含 Landlock 且描述用「」；沙箱关闭时隔离方式禁用', async () => {
    setLanguage('zh');
    const { conn, putSettingsCalls } = connOf(viewOf(fenceKeys(), { platform: 'linux', configured: 'auto', effective: 'landlock', available: ['auto', 'landlock', 'host'] }));
    render(<PermissionsPane conn={conn} root="/w/proj" title="安全与权限" />);
    expect(await screen.findByRole('switch', { name: 'sandbox' })).toBeDefined();
    const isoTrigger = (): HTMLButtonElement => {
      const el = document.querySelector<HTMLButtonElement>('button[aria-label="isolation"]');
      if (el === null) throw new Error('isolation trigger missing');
      return el;
    };
    fireEvent.click(isoTrigger());
    const opts = screen.getAllByRole('option').map((el) => el.textContent ?? '');
    expect(opts.some((t) => t.includes('自动') && t.includes('当前：「Landlock」'))).toBe(true);
    expect(opts.some((t) => t.includes('Landlock') && t.includes('用 Linux 内核限制文件写入'))).toBe(true);
    expect(opts.some((t) => t.includes('不使用隔离') && t.includes('不限制命令写入位置'))).toBe(true);
    expect(opts.some((t) => t.includes('Seatbelt'))).toBe(false);
    fireEvent.click(isoTrigger()); // 收起下拉
    // 关闭命令沙箱 → 隔离方式禁用（先开启「命令沙箱」），并写 project 档
    fireEvent.click(screen.getByRole('switch', { name: 'sandbox' }));
    await waitFor(() => expect(putSettingsCalls).toHaveLength(1));
    expect(putSettingsCalls[0]).toEqual({ scope: 'project', root: '/w/proj', updates: { sandbox: 'off' } });
    await waitFor(() => expect(isoTrigger().disabled).toBe(true));
  });

  it('macOS：隔离选项含 Seatbelt 不含 Landlock；当前配置不可用值标注不可用', async () => {
    setLanguage('en');
    const { conn } = connOf(viewOf(fenceKeys('landlock'), { platform: 'darwin', configured: 'landlock', effective: 'host', available: ['auto', 'seatbelt', 'host'] }));
    render(<PermissionsPane conn={conn} root="" title="Security & permissions" />);
    fireEvent.click(await screen.findByRole('button', { name: 'isolation' }));
    const opts = screen.getAllByRole('option').map((el) => el.textContent ?? '');
    expect(opts.some((t) => t.includes('Seatbelt') && t.includes('Limit file writes with the macOS system'))).toBe(true);
    expect(opts.some((t) => t.includes('Auto') && t.includes('Current: 「No isolation」'))).toBe(true);
    expect(opts.some((t) => t.includes('landlock (unavailable)'))).toBe(true);
    expect(opts.some((t) => t.includes('Landlock') && !t.includes('landlock (unavailable)'))).toBe(false);
  });
});
