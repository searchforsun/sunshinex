import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsForm, SETTINGS_PANES } from '../SettingsForm';
import type { SettingsFormConn } from '../SettingsForm';
import type { SettingsKeyRow, SettingsView } from '../../connection';
import { setLanguage } from '../../i18n';
import { TOOL_OUTPUT_LIMIT_DEFAULT, TOOL_OUTPUT_PREVIEW_DEFAULT } from '../../../../src/config/tool-output-limits';

const limitsPane = SETTINGS_PANES.find((p) => p.id === 'limits')!;

function makeConn(initial: { limit?: string | null; preview?: string | null } = {}): {
  conn: SettingsFormConn;
  put: ReturnType<typeof vi.fn>;
} {
  const keys: SettingsKeyRow[] = [
    { key: 'toolOutputLimit', value: initial.limit ?? null, source: 'default', envOverride: false },
    { key: 'toolOutputPreview', value: initial.preview ?? null, source: 'default', envOverride: false },
  ];
  const view: SettingsView = {
    keys,
    permissions: { merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } },
    providers: { choices: [], apiKeyPresent: {}, warnings: [] },
  };
  const put = vi.fn((_scope: 'project' | 'global', _root: string | undefined, updates: Record<string, string | number | null>) => {
    for (const [key, v] of Object.entries(updates)) {
      const row = keys.find((k) => k.key === key);
      if (row !== undefined) {
        row.value = v === null ? null : String(v);
        row.source = 'global';
      }
    }
    return Promise.resolve();
  });
  return {
    put,
    conn: {
      settings: () => Promise.resolve(view),
      putSettings: put,
      memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }),
    },
  };
}

describe('SettingsForm 工具输出阈值', () => {
  it('上下文与限额页展示工具输出上限/预览长度，未设置时占位显示默认值', async () => {
    setLanguage('en');
    const { conn } = makeConn();
    render(<SettingsForm conn={conn} root="" pane={limitsPane} />);
    const limit = (await screen.findByLabelText('toolOutputLimit')) as HTMLInputElement;
    const preview = screen.getByLabelText('toolOutputPreview') as HTMLInputElement;
    expect(limit.placeholder).toBe(String(TOOL_OUTPUT_LIMIT_DEFAULT));
    expect(preview.placeholder).toBe(String(TOOL_OUTPUT_PREVIEW_DEFAULT));
    expect(screen.getByText('Tool output limit')).toBeDefined();
    expect(screen.getByText('Truncated preview length')).toBeDefined();
    expect(screen.getByText('Max characters in a single tool result. Longer output is truncated to the preview length and the full text is saved to disk')).toBeDefined();
    expect(screen.getByText('Leading characters kept in context when a tool result exceeds the limit. Cannot exceed the limit above')).toBeDefined();
  });

  it('编辑失焦按数字写回全局设置', async () => {
    setLanguage('en');
    const { conn, put } = makeConn();
    render(<SettingsForm conn={conn} root="" pane={limitsPane} />);
    const limit = await screen.findByLabelText('toolOutputLimit');
    fireEvent.change(limit, { target: { value: '120000' } });
    fireEvent.blur(limit);
    await waitFor(() => expect(put).toHaveBeenCalledWith('global', undefined, { toolOutputLimit: 120000 }));
    const preview = screen.getByLabelText('toolOutputPreview');
    fireEvent.change(preview, { target: { value: '12000' } });
    fireEvent.blur(preview);
    await waitFor(() => expect(put).toHaveBeenCalledWith('global', undefined, { toolOutputPreview: 12000 }));
  });
});
