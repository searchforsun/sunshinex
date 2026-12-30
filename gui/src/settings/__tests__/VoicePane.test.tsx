import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { VoicePane } from '../VoicePane';
import type { VoicePaneConn } from '../VoicePane';
import type { SettingsView, VoiceModelEntry, VoiceModelOpInput } from '../../connection-types';

// Monaco json 编辑器桩（JsonSourceEditor 共享件面，ProvidersPane.test 同款）：textarea 承接
vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  Editor: (props: { value?: string; onChange?: (v: string | undefined) => void; wrapperProps?: Record<string, unknown>; options?: { placeholder?: string } }) => (
    <textarea
      className="mock-monaco-editor"
      aria-label={(props.wrapperProps as { 'aria-label'?: string } | undefined)?.['aria-label']}
      placeholder={props.options?.placeholder}
      value={props.value}
      onChange={(e) => props.onChange?.(e.target.value)}
    />
  ),
}));

/** VoicePane 直测（2026-12-17 语音输入设置页）：conn 全桩零真出站。判别力：空态无占位+门禁开关
 *  禁用/卡片 in-use 徽标与启停/两段删除确认/弹窗编辑（name/baseUrl/model/apiKey/mode/params JSON
 *  预检）/op 形状（scope 恒 global、apiKey 三态、entry 补丁）——任一失守即语音输入配置面断。 */

/** 条目构造器：缺省=合法 stream 条目 */
function entryOf(over: Partial<VoiceModelEntry> = {}): VoiceModelEntry {
  return {
    name: 'rt',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini-transcribe',
    mode: 'stream',
    enabled: true,
    apiKey: 'sk-1',
    apiKeyPresent: true,
    ...over,
  };
}

function viewOf(over?: { entries?: VoiceModelEntry[]; activeBatch?: string | null; activeStream?: string | null; voiceInput?: string }): SettingsView {
  const vm = over?.entries !== undefined || over?.activeStream !== undefined || over?.activeBatch !== undefined
    ? { entries: over?.entries ?? [], activeBatch: over?.activeBatch ?? null, activeStream: over?.activeStream ?? null, warnings: [] }
    : undefined;
  return {
    keys: [{ key: 'voiceInput', value: over?.voiceInput ?? null, source: 'global', envOverride: false } as SettingsView['keys'][number]],
    permissions: { merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } },
    providers: { choices: [], apiKeyPresent: {}, warnings: [] },
    voiceModels: vm,
    warnings: [],
  };
}

function connOf(initial: SettingsView, opts?: { opError?: string; probe?: { ok: boolean; error?: string } }): VoicePaneConn & {
  opCalls: VoiceModelOpInput[];
  putCalls: Array<Record<string, unknown>>;
  probeCalls: string[];
  settingsCalls: number;
} {
  const opCalls: VoiceModelOpInput[] = [];
  const putCalls: Array<Record<string, unknown>> = [];
  const probeCalls: string[] = [];
  let settingsCalls = 0;
  const probeResult = opts?.probe ?? { ok: true };
  const conn: VoicePaneConn = {
    settings: vi.fn(async () => {
      settingsCalls += 1;
      return initial;
    }),
    putSettings: vi.fn(async (_scope, _root, updates) => {
      putCalls.push(updates);
    }),
    putVoiceModelsOp: vi.fn(async (input: VoiceModelOpInput) => {
      if (opts?.opError !== undefined) throw new Error(opts.opError);
      opCalls.push(input);
    }),
    probeVoiceModel: vi.fn(async (name: string) => {
      probeCalls.push(name);
      return probeResult;
    }),
  };
  return Object.assign(conn, { opCalls, putCalls, probeCalls, settingsCalls });
}

beforeEach(() => {
  setLanguage('zh'); // 文案断言走中文面(test-setup 基准 en,本面按 zh 钉——use-voice-input.test 同款)
});

describe('VoicePane 空态与门禁', () => {
  it('无 voiceModels 面/空清单 → EmptyState 文本行（零占位行），总开关禁用+提示', async () => {
    const conn = connOf(viewOf());
    render(<VoicePane conn={conn} />);
    await screen.findByText('尚未配置语音模型');
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    const sw = screen.getByRole('switch', { name: '语音输入' });
    expect((sw as HTMLButtonElement).disabled).toBe(true); // 门禁:无条目=开关禁用
  });

  it('off 态点击总开关 → putSettings 写 voiceInput on', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()], activeStream: 'rt' }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    const sw = screen.getByRole('switch', { name: '语音输入' });
    expect((sw as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(sw);
    await waitFor(() => expect(conn.putCalls).toEqual([{ voiceInput: 'on' }]));
  });

  it('on 态点击总开关 → 写 null(清键归缺省 off)', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()], activeStream: 'rt', voiceInput: 'on' }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByRole('switch', { name: '语音输入' }));
    await waitFor(() => expect(conn.putCalls).toEqual([{ voiceInput: null }]));
  });
});

describe('VoicePane 卡片列表', () => {
  it('条目卡片:名称/baseUrl 副行/mode chip/「使用中」徽标(activeStream 命中);停用条目 Switch off', async () => {
    const conn = connOf(viewOf({
      entries: [entryOf(), entryOf({ name: 'glm', baseUrl: 'https://gw/v4', model: 'glm-asr-2512', mode: 'batch', enabled: false, apiKey: undefined, apiKeyPresent: false })],
      activeStream: 'rt',
    }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    expect(screen.getByText('https://api.openai.com/v1')).toBeDefined();
    expect(screen.getByText('流式')).toBeDefined();
    expect(screen.getByText('使用中')).toBeDefined();
    expect(screen.getByText('批量')).toBeDefined();
    const switches = screen.getAllByRole('switch').filter((el) => el.getAttribute('aria-label')!.startsWith('启用'));
    expect(switches).toHaveLength(2);
    expect((switches[0] as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    expect((switches[1] as HTMLButtonElement).getAttribute('aria-checked')).toBe('false');
  });

  it('启停翻转 → setEnabled op(scope 恒 global);删除两段确认 → remove op', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()], activeStream: 'rt' }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByRole('switch', { name: '启用 rt' }));
    await waitFor(() => expect(conn.opCalls).toEqual([{ op: 'setEnabled', scope: 'global', name: 'rt', enabled: false }]));
    fireEvent.click(screen.getByLabelText('删除 rt')); // 两段式:首击武装
    fireEvent.click(screen.getByLabelText('删除 rt')); // 再击确认
    await waitFor(() => expect(conn.opCalls).toEqual([
      { op: 'setEnabled', scope: 'global', name: 'rt', enabled: false },
      { op: 'remove', scope: 'global', name: 'rt' },
    ]));
  });

  it('op 失败 → 错误条行内回显', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()] }), { opError: 'HTTP 409 invalid' });
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByRole('switch', { name: '启用 rt' }));
    await screen.findByText('HTTP 409 invalid');
  });
});

describe('VoicePane 弹窗编辑', () => {
  it('添加:填 name/baseUrl/model/mode=stream → add op(entry 补丁形状;apiKey 空串透传=清语义;params 省略)', async () => {
    const conn = connOf(viewOf({ entries: [], activeStream: null }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('尚未配置语音模型');
    fireEvent.click(screen.getByText('+ 新增语音模型'));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'rt' } });
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://api.openai.com/v1' } });
    fireEvent.change(screen.getByLabelText('模型标识'), { target: { value: 'gpt-4o-mini-transcribe' } });
    fireEvent.change(screen.getByLabelText('更多参数'), { target: { value: '{ "language": "zh" }' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'add',
      scope: 'global',
      name: 'rt',
      entry: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe', mode: 'stream', apiKey: '', params: { language: 'zh' } },
    }]));
  });

  it('编辑播种(含 apiKey 回显)→ update op(patch.name 仅改名时携);params 非法 JSON 弹窗内拦截零 op', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()], activeStream: 'rt' }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByLabelText('编辑 rt'));
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('rt'); // 播种
    expect((screen.getByLabelText('API 密钥') as HTMLInputElement).value).toBe('sk-1'); // 密钥回显播种
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'rt2' } }); // 改名
    fireEvent.change(screen.getByLabelText('更多参数'), { target: { value: '{ bad json' } });
    fireEvent.click(screen.getByText('保存'));
    await screen.findByText('参数须为合法 JSON'); // 前置拦截
    expect(conn.opCalls).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('更多参数'), { target: { value: '{ "prompt": "术语" }' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      scope: 'global',
      name: 'rt',
      entry: { name: 'rt2', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe', mode: 'stream', apiKey: 'sk-1', params: { prompt: '术语' } },
    }]));
  });

  it('编辑清空 params textarea → update 携带 params:{}（服务端空对象删键归默认）', async () => {
    const conn = connOf(viewOf({ entries: [entryOf({ params: { language: 'zh' } })] }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByLabelText('编辑 rt'));
    expect((screen.getByLabelText('更多参数') as HTMLTextAreaElement).value).toContain('language');
    fireEvent.change(screen.getByLabelText('更多参数'), { target: { value: '' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      scope: 'global',
      name: 'rt',
      entry: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe', mode: 'stream', apiKey: 'sk-1', params: {} },
    }]));
  });

  it('必填校验:name/baseUrl/model 空即弹窗内报错零 op', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()] }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByLabelText('编辑 rt'));
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: '' } });
    fireEvent.click(screen.getByText('保存'));
    await screen.findByText('Base URL 必填');
    expect(conn.opCalls).toHaveLength(0);
  });
});

describe('VoicePane 配置后自动兼容性测试', () => {
  it('add 成功 → 自动探测(键名)→ 不兼容:toast 提示不兼容 + 自动 setEnabled false 禁用', async () => {
    const conn = connOf(viewOf({ entries: [] }), { probe: { ok: false, error: 'parse parameters failed' } });
    render(<VoicePane conn={conn} />);
    await screen.findByText('尚未配置语音模型');
    fireEvent.click(screen.getByText('+ 新增语音模型'));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'bad' } });
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://gw/v1' } });
    fireEvent.change(screen.getByLabelText('模型标识'), { target: { value: 'm' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.probeCalls).toEqual(['bad'])); // 保存后自动测试
    await screen.findByText(/语音模型不兼容.*parse parameters failed/); // toast 提示不兼容
    await waitFor(() => expect(conn.opCalls).toContainEqual({ op: 'setEnabled', scope: 'global', name: 'bad', enabled: false })); // 默认禁用
  });

  it('add 成功 → 探测兼容:toast 兼容,零禁用 op;编辑成功同样触发探测(新键名)', async () => {
    const okConn = connOf(viewOf({ entries: [] }));
    render(<VoicePane conn={okConn} />);
    await screen.findByText('尚未配置语音模型');
    fireEvent.click(screen.getByText('+ 新增语音模型'));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'good' } });
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://gw/v1' } });
    fireEvent.change(screen.getByLabelText('模型标识'), { target: { value: 'm' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(okConn.probeCalls).toEqual(['good']));
    await screen.findByText('语音模型兼容，已启用');
    expect(okConn.opCalls.some((o) => o.op === 'setEnabled')).toBe(false);

    const editConn = connOf(viewOf({ entries: [entryOf()] }));
    render(<VoicePane conn={editConn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByLabelText('编辑 rt'));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'rt2' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(editConn.probeCalls).toEqual(['rt2'])); // 改名后按新键名探测
  });

  it('禁用条目拨开开关前先探测:不兼容 → toast + 不落 setEnabled true(保持禁用)', async () => {
    const conn = connOf(viewOf({ entries: [entryOf({ enabled: false })] }), { probe: { ok: false, error: 'HTTP 404' } });
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByRole('switch', { name: '启用 rt' }));
    await waitFor(() => expect(conn.probeCalls).toEqual(['rt']));
    await screen.findByText(/语音模型不兼容.*HTTP 404/);
    expect(conn.opCalls.some((o) => o.op === 'setEnabled' && o.enabled === true)).toBe(false);
  });

  it('禁用条目拨开开关:兼容 → 落 setEnabled true', async () => {
    const conn = connOf(viewOf({ entries: [entryOf({ enabled: false })] }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByRole('switch', { name: '启用 rt' }));
    await waitFor(() => expect(conn.opCalls).toEqual([{ op: 'setEnabled', scope: 'global', name: 'rt', enabled: true }]));
  });
});

describe('VoicePane 测试连接图标', () => {
  it('点测试连接 → probeVoiceModel → 成功 toast「连接正常」', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()] }));
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByLabelText('测试连接 rt'));
    await waitFor(() => expect(conn.probeCalls).toEqual(['rt']));
    await screen.findByText('rt 连接正常');
  });

  it('点测试连接失败 → toast 提示不兼容（不自动禁用,仅提示）', async () => {
    const conn = connOf(viewOf({ entries: [entryOf()] }), { probe: { ok: false, error: 'HTTP 404' } });
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByLabelText('测试连接 rt'));
    await screen.findByText(/语音模型不兼容.*HTTP 404/);
    expect(conn.opCalls.some((o) => o.op === 'setEnabled')).toBe(false);
  });

  it('开关写在途不级联禁用其余开关/操作钮（不闪动）：二次点击被门吞', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const conn = connOf(viewOf({ entries: [entryOf(), entryOf({ name: 'rt2' })] }));
    let opCount = 0;
    conn.putVoiceModelsOp = () => {
      opCount += 1;
      return gate;
    };
    render(<VoicePane conn={conn} />);
    await screen.findByText('rt');
    fireEvent.click(screen.getByRole('switch', { name: '启用 rt' }));
    expect(opCount).toBe(1);
    for (const sw of screen.getAllByRole('switch') as HTMLButtonElement[]) expect(sw.disabled).toBe(false);
    expect((screen.getByLabelText('编辑 rt2') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText('测试连接 rt2') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('switch', { name: '启用 rt2' }));
    expect(opCount).toBe(1);
    await act(async () => {
      release?.();
    });
  });
});
