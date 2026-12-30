import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PluginsPane } from '../PluginsPane';
import type { PluginsPaneConn } from '../PluginsPane';
import type { PluginRow } from '../../connection';

/**
 * Task 24 PluginsPane 重构桩测(搜索+configSchema 配置弹窗+作用域开关):conn 全桩
 * (plugins/putPlugin 两面,不出网),用例沿 task brief——①列表渲染+warnings 三出口(逐卡
 * 告警行+pane 尾聚合装载告警);②SearchBar 搜索过滤(200ms 防抖);③开关 scope 形状两级
 * (project 带 root/global 省参——旧「写死项目级」门退役,root='' 走全局可写);④配置弹窗
 * 提交形状(configSchema 键值表单+schema 外既有键透传保全);⑤无 schema「源码」Tab
 * (非法 JSON 拦截不落盘;合法 JSON 提交解析值);⑥refreshTick 变化触发重拉;
 * ⑦工具栏作用域下拉切换上抛+壳换发 scope 后按新作用域重拉(2026-10-29 三件套入页;
 * 无新增钮——插件目录扫描发现,非用户创建面)+下拉定宽(sx-dd-fixed);⑧弹窗顶部 配置|源码
 * 两 Tab(2026-10-29 用户裁定,McpPane 同构):默认 Tab 规则(无 schema 外键=配置/有=源码
 * 预填)+切 Tab 不清内容(源码非空保存 JSON 胜)。
 * 测试基准语言钉 en(test-setup G14.104),断言单语 en。
 */

/** 行构造器:daemon GET /settings/plugins 行形(PluginRow)的合法缺省,逐例覆写差面。缺省=用户插件
 *  (配置抽屉只对用户插件开放;内置插件只有开关,见末例) */
const row = (over: Partial<PluginRow> = {}): PluginRow => ({
  id: 'browser-use',
  name: 'Browser Use',
  version: '1.0.0',
  description: 'Browser automation via plugin MCP',
  source: 'user',
  enabled: true,
  platformSupported: true,
  servers: ['browser'],
  skillsCount: 0,
  config: {},
  warnings: [],
  ...over,
});

/** conn 桩:plugins 调用记录(首答 initial,重拉答 next——未给 next 重拉仍答 initial);
 *  putPlugin 调用记录 [root, id, patch](root=undefined 即全局省参写) */
const connOf = (
  initial: PluginRow[],
  next?: PluginRow[],
  viewWarnings: string[] = [],
): {
  conn: PluginsPaneConn;
  pluginsCalls: Array<string | undefined>;
  putCalls: Array<[string | undefined, string, { enabled?: boolean; config?: Record<string, unknown> }]>;
} => {
  const pluginsCalls: Array<string | undefined> = [];
  const putCalls: Array<[string | undefined, string, { enabled?: boolean; config?: Record<string, unknown> }]> = [];
  let n = 0;
  return {
    conn: {
      plugins(root?: string) {
        pluginsCalls.push(root);
        const rows = n++ === 0 || next === undefined ? initial : next;
        return Promise.resolve({ plugins: rows, warnings: viewWarnings });
      },
      putPlugin(root: string | undefined, id: string, patch: { enabled?: boolean; config?: Record<string, unknown> }) {
        putCalls.push([root, id, patch]);
        return Promise.resolve();
      },
    },
    pluginsCalls,
    putCalls,
  };
};

// Monaco json 编辑器桩(JsonSourceEditor 共享件面):textarea 形承接 value/onChange/aria-label(wrapperProps 透传)/placeholder(options)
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

describe('PluginsPane(搜索+配置抽屉+作用域开关)', () => {
  it('插件卡渲染:名称/版本/来源徽标/开关;逐卡 warnings 行内告警+pane 尾聚合装载告警;root=\'\' 可写(旧项目级写死门退役)', async () => {
    const { conn, pluginsCalls, putCalls } = connOf(
      [row({ warnings: ['[user:broken] plugin.json 非法 JSON: Unexpected token'] })],
      undefined,
      ['[user:broken] plugin skipped: manifest invalid'],
    );
    render(<PluginsPane conn={conn} root="" />);
    expect(await screen.findByText('Browser Use')).toBeDefined();
    expect(screen.getByText('v1.0.0')).toBeDefined();
    expect(screen.queryByText('Builtin')).toBeNull(); // 来源徽章退役(2026-10-31 用户裁定:标签直接显示,内置/用户徽章去除)
    expect(screen.getByText('Browser automation via plugin MCP')).toBeDefined();
    // 读面省参(root='' 恒全局清单)
    await waitFor(() => expect(pluginsCalls).toEqual([undefined]));
    // 旧「root='' 开关禁用」写死门退役:global 作用域可写,切换走全局省参写
    const sw = screen.getByRole('switch', { name: 'Enable Browser Use' }) as HTMLButtonElement;
    expect(sw.disabled).toBe(false);
    fireEvent.click(sw);
    await waitFor(() => expect(putCalls).toEqual([[undefined, 'browser-use', { enabled: false }]]));
    // warnings 三出口:逐卡行内告警条(role=alert)+pane 尾聚合展开面
    expect(screen.getByText('[user:broken] plugin.json 非法 JSON: Unexpected token')).toBeDefined();
    expect(screen.getByText('1 plugin load warning(s)')).toBeDefined();
    expect(screen.getByText('[user:broken] plugin skipped: manifest invalid')).toBeDefined();
  });

  it('搜索过滤:SearchBar 200ms 防抖后按名过滤,清空恢复全列表', async () => {
    const { conn } = connOf([row(), row({ id: 'web-cap', name: 'Web Capture' })]);
    render(<PluginsPane conn={conn} root="/w/proj" />);
    expect(await screen.findByText('Browser Use')).toBeDefined();
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'web' } });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.queryByText('Browser Use')).toBeNull(); // 不匹配卡滤除
      expect(screen.getByText('Web Capture')).toBeDefined();
      fireEvent.change(screen.getByLabelText('Search'), { target: { value: '' } });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText('Browser Use')).toBeDefined(); // 清空恢复
    } finally {
      vi.useRealTimers();
    }
  });

  it('开关 scope 两级(project):切换 → putPlugin(root, id, {enabled}) 显式布尔+成功重拉', async () => {
    const { conn, pluginsCalls, putCalls } = connOf([row()], [row({ enabled: false })]);
    render(<PluginsPane conn={conn} root="/w/proj" />);
    const sw = await screen.findByRole('switch', { name: 'Enable Browser Use' });
    expect((sw as HTMLButtonElement).disabled).toBe(false);
    expect(pluginsCalls).toEqual(['/w/proj']); // project 作用域读带 root
    fireEvent.click(sw);
    await waitFor(() => expect(putCalls).toEqual([['/w/proj', 'browser-use', { enabled: false }]]));
    // 成功后重拉:第二答 enabled=false → aria-checked 翻 false
    await waitFor(() => {
      expect(pluginsCalls.length).toBe(2);
      expect(screen.getByRole('switch', { name: 'Enable Browser Use' }).getAttribute('aria-checked')).toBe('false');
    });
  });

  it('开关 scope 两级(global):scope=global → putPlugin(undefined, id, {enabled}) 省参 root', async () => {
    const { conn, pluginsCalls, putCalls } = connOf([row({ enabled: false })]);
    render(<PluginsPane conn={conn} root="/w/proj" scope="global" />);
    const sw = await screen.findByRole('switch', { name: 'Enable Browser Use' });
    await waitFor(() => expect(pluginsCalls).toEqual([undefined])); // global 作用域读省参
    fireEvent.click(sw);
    await waitFor(() => expect(putCalls).toEqual([[undefined, 'browser-use', { enabled: true }]]));
  });

  it('配置抽屉提交形状(configSchema 键值表单):Save → putPlugin(root, id, {config}) 数字转换+schema 外既有键透传保全;存在 schema 外键默认落「源码」Tab,清空方回表单组装(切 Tab 不清内容)', async () => {
    const { conn, putCalls, pluginsCalls } = connOf([
      row({
        config: { level: 1, extra: 'keep' },
        configSchema: { level: { type: 'number', description: 'Verbosity level' }, label: { type: 'string' } },
      }),
    ]);
    render(<PluginsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Configure Browser Use' }));
    await screen.findByRole('dialog', { name: 'Configure Browser Use' });
    // schema 外既有键(extra)在 → 默认「源码」Tab 预填既有 config(2026-10-29 用户裁定);
    // 清空源码(解除 JSON 接管)→ 切「配置」Tab 表单可编
    expect(screen.getByLabelText('Config JSON')).toBeDefined();
    fireEvent.change(screen.getByLabelText('Config JSON'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Config' }));
    const level = screen.getByLabelText('level') as HTMLInputElement;
    expect(level.value).toBe('1'); // 既有 config 播种
    fireEvent.change(level, { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('label'), { target: { value: 'fast' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(putCalls).toEqual([['/w/proj', 'browser-use', { config: { extra: 'keep', level: 2, label: 'fast' } }]]));
    // 成功后关抽屉+重拉
    await waitFor(() => expect(pluginsCalls.length).toBe(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('默认 Tab 规则+切 Tab 不清内容(2026-10-29 用户裁定,McpPane 同构):无 schema 外键默认「配置」;入「源码」预填,切回「配置」改字段,保存仍 JSON 胜;清空源码方回表单组装', async () => {
    const { conn, putCalls } = connOf([
      row({ config: { level: 1 }, configSchema: { level: { type: 'number' } } }),
    ]);
    render(<PluginsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Configure Browser Use' }));
    await screen.findByRole('dialog', { name: 'Configure Browser Use' });
    // 无 schema 外键 → 默认「配置」(JSON 面不在)
    expect(screen.getByLabelText('level')).toBeDefined();
    expect(screen.queryByLabelText('Config JSON')).toBeNull();
    // 入「源码」:空文本预填整对象;切回「配置」改字段,保存仍以 JSON 为准(切 Tab 不清内容)
    fireEvent.click(screen.getByRole('tab', { name: 'Source' }));
    const json = screen.getByLabelText('Config JSON') as HTMLTextAreaElement;
    expect(JSON.parse(json.value)).toEqual({ level: 1 });
    fireEvent.click(screen.getByRole('tab', { name: 'Config' }));
    fireEvent.change(screen.getByLabelText('level'), { target: { value: '9' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(putCalls).toEqual([['/w/proj', 'browser-use', { config: { level: 1 } }]])); // JSON 胜(表单改动不接管)
  });

  it('无 schema JSON 文本域:非法 JSON 提交被拦(行内报错零落盘);合法 JSON → putPlugin config 解析值', async () => {
    const { conn, putCalls } = connOf([row({ id: 'raw', name: 'Raw', configSchema: undefined, config: { a: 1 } })]);
    render(<PluginsPane conn={conn} root="/w/proj" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Configure Raw' }));
    const json = await screen.findByLabelText('Config JSON');
    fireEvent.change(json, { target: { value: '{ not json' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByRole('alert')).toBeDefined(); // 行内报错
    expect(putCalls).toEqual([]); // 零落盘
    fireEvent.change(json, { target: { value: '{"a":2}' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(putCalls).toEqual([['/w/proj', 'raw', { config: { a: 2 } }]]));
  });

  it('refreshTick 变化触发重拉(config-changed 外部改动信号)', async () => {
    const { conn, pluginsCalls } = connOf([row()]);
    const { rerender } = render(<PluginsPane conn={conn} root="/w/proj" refreshTick={0} />);
    await screen.findByText('Browser Use');
    expect(pluginsCalls).toEqual(['/w/proj']);
    rerender(<PluginsPane conn={conn} root="/w/proj" refreshTick={1} />);
    await waitFor(() => expect(pluginsCalls).toEqual(['/w/proj', '/w/proj']));
  });

  it('工具栏作用域下拉(2026-10-29 目标选择器,只读发现面无添加钮):切换上抛目标 root 字符串(\'\'=全局);壳换发 root+scope 后按新目标重拉(global 省参)', async () => {
    const { conn, pluginsCalls } = connOf([row()]);
    const raised: string[] = [];
      const { rerender } = render(<PluginsPane conn={conn} root="/w/proj" scope="project" onScopeChange={(v) => raised.push(v)} />);
    await screen.findByText('Browser Use');
    await waitFor(() => expect(pluginsCalls).toEqual(['/w/proj']));
    expect(screen.queryByRole('button', { name: '+ Add' })).toBeNull(); // 无新增钮(目录发现面)
    // 作用域下拉定宽(2026-10-29 用户裁定:sx-dd-fixed 150px 不随内容伸缩)
    expect(screen.getByRole('button', { name: 'Settings scope' }).closest('.sx-dd')!.className).toContain('sx-dd-fixed');
    fireEvent.click(screen.getByRole('button', { name: 'Settings scope' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Global' }));
    expect(raised).toEqual(['']); // 只上抛(''=全局,状态留壳层)
    // 壳回写 targetRoot('')后随 props 回流(scope=global+root=''):读面按新目标重拉(global 省参)
    rerender(<PluginsPane conn={conn} root="" scope="global" onScopeChange={(v) => raised.push(v)} />);
    await waitFor(() => expect(pluginsCalls).toEqual(['/w/proj', undefined]));
  });
  it('内置插件只有开关(2026-11-03 用户裁定):卡片无「配置」入口,开关仍可用', async () => {
    const { conn } = connOf([row({ source: 'builtin' }), row({ id: 'mine', name: 'Mine' })]);
    render(<PluginsPane conn={conn} root="" />);
    await screen.findByRole('button', { name: 'Configure Mine' });
    expect(screen.queryByRole('button', { name: 'Configure Browser Use' })).toBeNull();
  });

  it('浏览器插件「使用系统浏览器」开关(2026-11-30):描述行右侧常驻;恒写全局档(root 省参,config 单键覆写);显示态随 GET 合并 config 翻转', async () => {
    const { conn, putCalls, pluginsCalls } = connOf(
      [row({ source: 'builtin', config: {} })],
      [row({ source: 'builtin', config: { useSystemBrowser: true } })],
    );
    render(<PluginsPane conn={conn} root="/w/proj" />);
    const sw = await screen.findByRole('switch', { name: 'Use system browser' });
    expect(sw.getAttribute('aria-checked')).toBe('false'); // 缺省关(2026-11-30 用户裁定「默认关闭」)
    fireEvent.click(sw);
    // 恒写全局档:fr=undefined(不随作用域下拉走项目级),config 只落 useSystemBrowser 单键
    await waitFor(() => expect(putCalls).toEqual([[undefined, 'browser-use', { config: { useSystemBrowser: true } }]]));
    // 成功重拉(第二答 config.useSystemBrowser=true)→ 显示态翻转
    await waitFor(() => {
      expect(pluginsCalls.length).toBe(2);
      expect(screen.getByRole('switch', { name: 'Use system browser' }).getAttribute('aria-checked')).toBe('true');
    });
  });

  it('「使用系统浏览器」开关非浏览器插件不渲染(锚 id=browser-use)', async () => {
    const { conn } = connOf([row({ id: 'other', name: 'Other', source: 'builtin' })]);
    render(<PluginsPane conn={conn} root="" />);
    await screen.findByText('Other');
    expect(screen.queryByRole('switch', { name: 'Use system browser' })).toBeNull();
  });

  it('开关写入在途不级联禁用全列表控件（不闪动）：其余行开关/配置钮保持可用，二次点击被门吞', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const putCalls: Array<[string | undefined, string, { enabled?: boolean; config?: Record<string, unknown> }]> = [];
    const conn: PluginsPaneConn = {
      plugins: () => Promise.resolve({
        plugins: [row({ id: 'user-a', name: 'User A' }), row({ id: 'user-b', name: 'User B' })],
        warnings: [],
      }),
      putPlugin: (root, id, patch) => {
        putCalls.push([root, id, patch]);
        return gate;
      },
    };
    render(<PluginsPane conn={conn} root="" />);
    await screen.findByText('User A');
    fireEvent.click(screen.getByRole('switch', { name: 'Enable User A' }));
    for (const sw of screen.getAllByRole('switch') as HTMLButtonElement[]) expect(sw.disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Configure User B' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('switch', { name: 'Enable User B' }));
    expect(putCalls).toHaveLength(1);
    await act(async () => {
      release?.();
    });
  });
});
