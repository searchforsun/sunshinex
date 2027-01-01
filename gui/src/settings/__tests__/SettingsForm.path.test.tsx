import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsForm, SETTINGS_PANES } from '../SettingsForm';
import type { SettingsFormConn } from '../SettingsForm';
import type { SettingsKeyRow, SettingsView } from '../../connection';

/** 路径行(2026-11-07 用户裁定):目录/文件地址行右侧选择钮——桌面壳原生对话框选完即存;浏览器态
 *  目录行回落应用内目录浏览,文件行无原生桥不出钮 */

const keyRow = (key: string, value: string | null = null): SettingsKeyRow => ({ key, value, source: 'global', envOverride: false });
const view: SettingsView = {
  keys: [keyRow('projectsDir', 'D:/old'), keyRow('globalAgents'), keyRow('shell'), keyRow('language', 'en')],
  permissions: { merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } },
  providers: { choices: [], apiKeyPresent: {}, warnings: [] },
};
const connOf = (extra: Partial<SettingsFormConn> = {}): { conn: SettingsFormConn; put: ReturnType<typeof vi.fn> } => {
  const put = vi.fn(() => Promise.resolve());
  return { put, conn: { settings: () => Promise.resolve(view), putSettings: put, memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }), ...extra } };
};

afterEach(() => {
  delete (window as { sunshinex?: unknown }).sunshinex;
});

/** 路径/执行环境行独立 pane(Task 3:从通用页抽出) */
const pathsPane = SETTINGS_PANES.find((p) => p.id === 'paths')!;

describe('SettingsForm 路径行选择钮', () => {
  it('桌面壳:目录钮以现值为起点开原生对话框,选定即落库;文件行走 pickFile', async () => {
    const pickFolder = vi.fn(() => Promise.resolve('E:/new-projects'));
    const pickFile = vi.fn(() => Promise.resolve('C:/pwsh/pwsh.exe'));
    (window as { sunshinex?: unknown }).sunshinex = { pickFolder, pickFile };
    const { conn, put } = connOf();
    render(<SettingsForm conn={conn} root="" pane={pathsPane} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Browse projectsDir' }));
    expect(pickFolder).toHaveBeenCalledWith('D:/old');
    await waitFor(() => expect(put).toHaveBeenCalledWith('global', undefined, { projectsDir: 'E:/new-projects' }));
    expect((screen.getByLabelText('projectsDir') as HTMLInputElement).value).toBe('E:/new-projects');
    const shellBtn = screen.getByRole('button', { name: 'Browse shell' });
    expect(shellBtn.querySelector('svg.lucide-folder-open')).not.toBeNull(); // 图标保持既有文件夹钮
    fireEvent.click(shellBtn);
    expect(pickFile).toHaveBeenCalledWith(undefined);
    await waitFor(() => expect(put).toHaveBeenCalledWith('global', undefined, { shell: 'C:/pwsh/pwsh.exe' }));
    const shellInput = screen.getByLabelText('shell') as HTMLInputElement;
    expect(shellInput.value).toBe('C:/pwsh/pwsh.exe');
    expect(shellInput.getAttribute('data-tip')).toContain('C:/pwsh/pwsh.exe'); // 悬停可读完整命令路径
  });

  it('浏览器态:目录行有 dirpicker 即出钮(开应用内目录浏览),文件行无原生桥不出钮', async () => {
    const dirpicker = vi.fn(() => Promise.resolve({ path: 'C:/', parent: 'C:/', dirs: ['proj'] }));
    const { conn } = connOf({ dirpicker } as unknown as Partial<SettingsFormConn>);
    render(<SettingsForm conn={conn} root="" pane={pathsPane} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Browse globalAgents' }));
    await waitFor(() => expect(dirpicker).toHaveBeenCalled());
    expect(await screen.findByText('proj')).toBeDefined(); // 目录浏览弹层已开
    expect(screen.queryByRole('button', { name: 'Browse shell' })).toBeNull();
  });
});


describe('SettingsForm Shell 候选与目录行布局', () => {
  it('Shell 候选菜单：点选择钮列出本机 shell 可执行文件，选中即落库且不走系统文件框', async () => {
    const pickFile = vi.fn(() => Promise.resolve(null));
    const pickFolder = vi.fn(() => Promise.resolve(null));
    (window as { sunshinex?: unknown }).sunshinex = { pickFolder, pickFile };
    const shellCandidates = vi.fn(async () => ({
      paths: [
        'C:/Users/sunshine/AppData/Local/Microsoft/WindowsApps/pwsh.exe',
        'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
      ],
    }));
    const { conn, put } = connOf({ shellCandidates });
    render(<SettingsForm conn={conn} root="" pane={pathsPane} />);
    await waitFor(() => expect(shellCandidates).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Browse shell' }));
    const pwshItem = await screen.findByRole('menuitem', { name: /pwsh\.exe$/ });
    expect(pwshItem).not.toBeNull();
    fireEvent.click(pwshItem);
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('global', undefined, {
        shell: 'C:/Users/sunshine/AppData/Local/Microsoft/WindowsApps/pwsh.exe',
      }),
    );
    expect(pickFile).not.toHaveBeenCalled();
  });

  it('仅路径行特殊布局：独立整行且名称+描述同行；普通设置行描述仍在名称下方', async () => {
    const { conn } = connOf();
    const { container, rerender } = render(<SettingsForm conn={conn} root="" pane={pathsPane} />);
    const dirRow = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.sx-setting-row[data-setting-key="projectsDir"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(dirRow.classList.contains('sx-setting-row-path')).toBe(true);
    const title = dirRow.querySelector('.sx-setting-title')!;
    expect(title.querySelector('.sx-setting-label')?.textContent).toMatch(/Projects directory|项目目录/);
    expect(title.querySelector('.sx-setting-desc')).toBeNull(); // 描述作为同级兄弟，由路径行样式拉到同一行
    expect(dirRow.querySelector('.sx-setting-main > p.sx-setting-desc')?.textContent).toMatch(/Root directory of workspace registry|工作区注册表根目录/);
    expect(dirRow.querySelector('.sx-setting-ctl .sx-setting-path')).not.toBeNull(); // 路径输入独立行全宽
    const shellRow = container.querySelector<HTMLElement>('.sx-setting-row[data-setting-key="shell"]')!;
    expect(shellRow.classList.contains('sx-setting-row-path')).toBe(true); // Shell 文件选择同样独立一行
    expect(shellRow.querySelector('.sx-setting-main > p.sx-setting-desc')?.textContent).toMatch(/Shell used for command execution|命令执行所用 shell/);

    // 普通设置行（非路径）：名称在上、描述在下的既有行式
    const generalPane = SETTINGS_PANES.find((p) => p.id === 'general')!;
    rerender(<SettingsForm conn={conn} root="" pane={generalPane} />);
    const langRow = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.sx-setting-row[data-setting-key="language"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(langRow.classList.contains('sx-setting-row-path')).toBe(false);
    expect(langRow.querySelector('.sx-setting-title .sx-setting-desc')).toBeNull();
    expect(langRow.querySelector('.sx-setting-main > p.sx-setting-desc')).not.toBeNull();
  });
});
