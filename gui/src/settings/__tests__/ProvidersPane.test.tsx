import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProvidersPane } from '../ProvidersPane';
import type { ProvidersPaneConn } from '../ProvidersPane';
import type { Connection, ProviderEntry, SettingsKeyRow, SettingsView } from '../../connection';

/**
 * Task 26 ProvidersPane 重构桩测(提供方 ResourceCard 卡片化+op 端点写面+编辑弹窗+
 * 请求参数卡散键行退役):conn 全桩(settings/putSettings/putProviderOp 三面,不出网),
 * 用例沿 task brief——①卡片渲染含默认标记(choices[0]=默认模型)+密钥状态点+warnings;
 * ②删除调 op remove+成功重拉;③models 上移下移提交 modelMove(文件级手术+行重播种);
 * ④apiKey 提交走 setKey(服务端写条目 apiKey 字段);编辑回显已存值+眼睛显隐切换,未改动零 setKey、清空保存=setKey 空串(2026-11-22 用户裁定:密钥内联可回显,推翻零回显口径);⑤新增提交 op add
 * (密钥留空零 setKey);⑥请求参数卡无「API 地址」行/模型散键 Combo 退役;⑦请求参数卡
 * 恒全局写钉测(2026-10-29 用户裁定豁免:root 恒 ''——PUT /settings 无 root 即缺省全局,
 * 断言 putSettings 首参 global/second undefined);⑧refreshTick 重拉;⑨表单校验(空名/空
 * models)拦截零落盘;⑩空清单空态;⑪工具栏单件(2026-10-29 用户裁定:页面即全局——
 * ScopeSelect/SearchBar 撤除只留新增钮;读恒省参=仅全局清单;新增/删除恒写全局 op
 * scope=global 省参 root);⑫models 行边界禁用(首行 ↑ disabled/末行 ↓ disabled,客户端
 * 拦截零 op——2026-10-29 用户裁定);⑬op 失败透出服务端 {error,hint}(connection 层组装,
 * 行内错误条呈真因非 `-> 409` 连接层格式)。
 * 测试基准语言钉 en(test-setup G14.104),断言单语 en。
 * 注:挂载=两笔 settings 请求(内嵌 SettingsForm 表单面+卡面,均恒全局省参——页面即全局);
 * settingsCalls 断言按此计数。
 * 键行 source 钉 'global'(SettingsForm 恒全局读——daemon 无 root GET 投影即全局面,
 * 行 source=global → 写恒 global 桶)。
 */

/** putProviderOp 输入形(connection.ts 内联签名提取——桩记录类型用,McpPane.test 同款) */
type ProviderOpInputShape = Parameters<Connection['putProviderOp']>[0];

/** GET /settings providers.entries 行构造器(daemon listProviders 富化行形合法缺省——
 *  apiKeyEnv/apiKeyPresent 恒在场;apiKey=条目内联密钥回显值,2026-11-22 用户裁定推翻「值永不回传」) */
const entryOf = (over: Partial<ProviderEntry & { apiKey?: string }> = {}): ProviderEntry & { apiKey?: string } => ({
  name: 'p1',
  baseUrl: 'https://api.p1/v1',
  models: [{ model: 'm1', tier: 'large' }, { model: 'm2' }],
  apiKeyPresent: true,
  apiKey: 'sk-old-1',
  ...over });

/** 键行构造器(SettingsKeyRow 合法缺省——SettingsForm 行仅渲染 daemon 报键面;
 *  source 钉 'global':内嵌请求参数卡恒全局读) */
const keyRow = (key: string, value: string | null): SettingsKeyRow => ({ key, value, source: 'global', envOverride: false });

/** GET /settings 应答构造器:providers 面 choices+entries+apiKeyPresent+warnings 可编程;
 *  keys 面=请求参数卡两语义键(tier/reasoningEffort,global 来源——写路径钉 global 桶) */
const viewOf = (providers: Partial<SettingsView['providers']> = {}): SettingsView => ({
  keys: [keyRow('tier', 'medium'), keyRow('reasoningEffort', null)],
  permissions: {
    merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } },
  providers: {
    choices: [
      { id: 'p1/m1', provider: 'p1', model: 'm1', baseUrl: 'https://api.p1/v1' },
      { id: 'p1/m2', provider: 'p1', model: 'm2', baseUrl: 'https://api.p1/v1' },
      { id: 'p2/m9', provider: 'p2', model: 'm9', baseUrl: 'https://api.p2/v1' },
    ],
    entries: [entryOf(), entryOf({ name: 'p2', baseUrl: 'https://api.p2/v1', models: [{ model: 'm9' }], apiKeyPresent: false })],
    apiKeyPresent: { p1: true, p2: false },
    warnings: ['providers warn line'],
    ...providers },
  warnings: [] });

/** conn 桩:三面调用记录(settings 挂载=两笔消费(SettingsForm+卡面)同代答 initial,重拉答
 * next——未给 next 重拉仍答 initial);opError 在场=putProviderOp 首调即拒(错误透出钉测);
 * 测试面结果可编程(probe=源级连通/模型实测),调用参数逐笔入账 */
const connOf = (
  initial: SettingsView,
  next?: SettingsView,
  opts: { opError?: Error; probeResult?: { ok: boolean; count?: number; status?: number; error?: string }; modelTestResult?: { ok: boolean; stage?: 'config' | 'model' | 'image'; error?: string; contextWindow?: number; image?: 'ok' | 'untested' } } = {},
): {
  conn: ProvidersPaneConn;
  settingsCalls: Array<string | undefined>;
  putSettingsCalls: Array<['project' | 'global', string | undefined, Record<string, string | number | null>]>;
  opCalls: ProviderOpInputShape[];
  probeCalls: string[];
  modelTestCalls: Array<[string, string]>;
} => {
  const settingsCalls: Array<string | undefined> = [];
  const putSettingsCalls: Array<['project' | 'global', string | undefined, Record<string, string | number | null>]> = [];
  const opCalls: ProviderOpInputShape[] = [];
  const probeCalls: string[] = [];
  const modelTestCalls: Array<[string, string]> = [];
  let n = 0;
  return {
    conn: {
      settings(root?: string) {
        settingsCalls.push(root);
        const view = n < 2 || next === undefined ? initial : next;
        n += 1;
        return Promise.resolve(view);
      },
      putSettings(scope, root, updates) {
        putSettingsCalls.push([scope, root, updates]);
        return Promise.resolve();
      },
      putProviderOp(input: ProviderOpInputShape) {
        opCalls.push(input);
        return opts.opError !== undefined ? Promise.reject(opts.opError) : Promise.resolve();
      },
      probeProvider(name) {
        probeCalls.push(name);
        return Promise.resolve(opts.probeResult ?? { ok: true });
      },
      testProviderModel(name, model) {
        modelTestCalls.push([name, model]);
        return Promise.resolve(opts.modelTestResult ?? { ok: true });
      },
      memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }) },
    settingsCalls,
    putSettingsCalls,
    opCalls,
    probeCalls,
    modelTestCalls };
};


/** 2026-11-17 拆分改版用例(提供方弹窗只建源、模型列表+模型弹窗独立):
 *  ①卡渲染(名/baseUrl/模型列表/chips/密钥点/warnings/请求参数卡)
 *  ②新增提供方=op add(models 空起点)+ setKey;③编辑=op update;密钥回显已存值+眼睛切换+获取链接(2026-11-22 裁定)
 *  ④模型弹窗新增=op modelAdd(entry 含窗口/最大输出/视觉/视频/强度/等级/JSON 参数)
 *  ⑤模型弹窗编辑=op update 整组 models 原位替换;⑥模型开关=update enabled false
 *  ⑦测试连接=probeProvider 调用与结果行内;⑧更多参数非法 JSON 拦截零 op;⑨删除=remove */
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

describe('ProvidersPane(拆分弹窗改版)', () => {
  it('卡片渲染:名/baseUrl 副行/模型列表/特点 chips/密钥状态点/warnings/请求参数卡', async () => {
    const { conn, settingsCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    expect(await screen.findByText('p1')).toBeDefined();
    expect(screen.getByText('p2')).toBeDefined();
    expect(screen.getByText('https://api.p1/v1')).toBeDefined();
    expect(screen.getByText('m1')).toBeDefined(); // 模型列表行
    expect(screen.getByText('m2')).toBeDefined();
    expect(screen.getByText('m9')).toBeDefined();
    expect(document.querySelector('.sx-api-dot.present')).not.toBeNull();
    expect(document.querySelectorAll('.sx-api-dot.missing')).toHaveLength(1);
    expect(screen.getByText('providers warn line')).toBeDefined();
    expect(screen.getAllByText('Models').length).toBeGreaterThan(0); // 模型列表标题
    expect(screen.getAllByText('+ Add model')).toHaveLength(2); // 每卡一个添加模型钮
    await waitFor(() => expect(settingsCalls).toEqual([undefined, undefined]));
    expect(screen.getByRole('button', { name: 'tier' })).toBeDefined();
  });

  it('新增提供方:op add(models 空起点,支持先建源后加模型)+ 密钥 setKey;恒写全局', async () => {
    const { conn, opCalls } = connOf(viewOf({ entries: [], choices: [], apiKeyPresent: {} }));
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByText('+ Add provider'));
    await screen.findByRole('dialog', { name: 'New provider' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'p3' } });
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://api.p3/v1' } });
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-3' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        { op: 'add', scope: 'global', name: 'p3', provider: { baseUrl: 'https://api.p3/v1', models: [] } },
        { op: 'setKey', scope: 'global', name: 'p3', apiKey: 'sk-3' },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New provider' })).toBeNull());
  });

  it('编辑提供方:密钥回显(entries apiKey)+眼睛显隐切换;未改动零 setKey、改动才 setKey', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit p1' }));
    await screen.findByRole('dialog', { name: 'Edit p1' });
    // 回显(2026-11-22 用户裁定:密钥可回显,推翻「编辑播种恒空串」):值从 GET entries 带出
    const keyInput = () => screen.getByLabelText('API key') as HTMLInputElement;
    expect(keyInput().value).toBe('sk-old-1');
    expect(keyInput().type).toBe('password');
    // 眼睛显隐切换:显示 → text,再切回 password
    fireEvent.click(screen.getByRole('button', { name: 'Show API key' }));
    expect(keyInput().type).toBe('text');
    expect(screen.getByRole('button', { name: 'Hide API key' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Hide API key' }));
    expect(keyInput().type).toBe('password');
    // 「获取 API Key」链接已移除(2026-11-23 用户裁定)
    expect(screen.queryByRole('link', { name: 'Get API key' })).toBeNull();
    // 未改动保存:只 update,零 setKey(同值不重写)
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([{ op: 'update', scope: 'global', name: 'p1', provider: { baseUrl: 'https://api.p1/v1' } }]),
    );
    // 改动保存:setKey 落新值(服务端写条目 apiKey 字段)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit p1' }));
    fireEvent.change(await screen.findByLabelText('API key'), { target: { value: 'sk-new' } });
    fireEvent.click(screen.getByText('Save'));
    // setKey 链在 update resolve 之后的下一拍落账——直接对目标位重试断言(防中间态竞态)
    // setKey 链在 update resolve 之后的下一拍落账,且前次未改保存的 update 占 [0]——断言末位(防中间态竞态)
    await waitFor(() => expect(opCalls[opCalls.length - 1]).toEqual({ op: 'setKey', scope: 'global', name: 'p1', apiKey: 'sk-new' }));
  });

  it('编辑提供方:清空密钥保存 → setKey 空串(清除条目 apiKey 字段)', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit p1' }));
    await screen.findByRole('dialog', { name: 'Edit p1' });
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(opCalls[opCalls.length - 1]).toEqual({ op: 'setKey', scope: 'global', name: 'p1', apiKey: '' }));
  });

  it('新增模型:纵向字段 → op modelAdd(entry 含窗口/最大输出/视觉+视频/强度/等级/JSON 参数)', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click((await screen.findAllByText('+ Add model'))[0]!);
    await screen.findByRole('dialog', { name: 'New model' });
    fireEvent.change(screen.getByLabelText('Model ID'), { target: { value: 'm3' } });
    fireEvent.change(screen.getByLabelText('Context tokens'), { target: { value: '128000' } });
    fireEvent.change(screen.getByLabelText('Max output tokens'), { target: { value: '8192' } });
    fireEvent.click(screen.getByLabelText('Image input'));
    fireEvent.click(screen.getByLabelText('Video input'));
    fireEvent.change(screen.getByLabelText('More parameters'), { target: { value: '{"cache":true}' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(opCalls).toEqual([
        {
          op: 'modelAdd',
          scope: 'global',
          name: 'p1',
          entry: {
            model: 'm3',
            contextWindow: 128000,
            maxOutputTokens: 8192,
            supportsImages: true,
            supportsVideo: true,
            params: { cache: true } } },
      ]),
    );
  });

  it('编辑模型:op update 整组 models 原位替换(其余条目原样)', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit model m1' }));
    await screen.findByRole('dialog', { name: 'Edit m1' });
    fireEvent.change(screen.getByLabelText('Context tokens'), { target: { value: '64000' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => {
      const call = opCalls[0]!;
      expect(call.op).toBe('update');
      const models = (call.provider as { models: Array<Record<string, unknown>> }).models;
      expect(models.map((m) => m['model'])).toEqual(['m1', 'm2']);
      expect(models[0]).toEqual({ model: 'm1', contextWindow: 64000, tier: 'large' });
      expect(models[1]).toEqual({ model: 'm2' });
    });
  });

  it('模型开关:关 → op update 该条 enabled:false(其余条目保留)', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Enable model m2' }));
    await waitFor(() => {
      const call = opCalls[0]!;
      expect(call.op).toBe('update');
      const models = (call.provider as { models: Array<Record<string, unknown>> }).models;
      expect(models[0]).toEqual({ model: 'm1', tier: 'large' });
      expect(models[1]).toEqual({ model: 'm2', enabled: false });
    });
  });

  it('删除模型:行内垃圾箱两段确认 → op modelRemove', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete model m2' }));
    expect(opCalls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete model m2' }));
    await waitFor(() => expect(opCalls).toEqual([{ op: 'modelRemove', scope: 'global', name: 'p1', model: 'm2' }]));
  });

  it('提供方测试连接:独立图标 → probeProvider(源名),成功走绿色语义 toast', async () => {
    const { conn, probeCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection p1' }));
    await waitFor(() => expect(probeCalls).toEqual(['p1']));
    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('connected');
    expect(toast.className).toContain('sx-toast-ok');
  });

  it('提供方测试失败(401):报错弹窗(密钥无效原文 + 在会话中解决/复制报错)', async () => {
    const { conn } = connOf(viewOf(), undefined, { probeResult: { ok: false, status: 401 } });
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection p1' }));
    const dlg = await screen.findByRole('dialog', { name: 'Operation failed' });
    expect(dlg.textContent).toContain('API key rejected');
    expect(dlg.textContent).toContain('Resolve in chat');
    expect(dlg.textContent).toContain('Copy error');
  });

  it('模型行测试:testProviderModel(源,模型),成功 toast 带上下文/图片结论(绿色)', async () => {
    const { conn, modelTestCalls } = connOf(viewOf(), undefined, { modelTestResult: { ok: true, contextWindow: 128000, image: 'ok' } });
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test model m1' }));
    await waitFor(() => expect(modelTestCalls).toEqual([['p1', 'm1']]));
    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('p1/m1');
    expect(toast.textContent).toContain('OK');
    expect(toast.textContent).toContain('128K');
    expect(toast.textContent).toContain('vision ok');
    expect(toast.className).toContain('sx-toast-ok');
  });

  it('模型测试失败:报错弹窗显示阶段+原文', async () => {
    const { conn } = connOf(viewOf(), undefined, { modelTestResult: { ok: false, stage: 'config', error: 'max output tokens (200000) must be smaller than the context window (128000)' } });
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test model m1' }));
    const dlg = await screen.findByRole('dialog', { name: 'Operation failed' });
    expect(dlg.textContent).toContain('config error');
    expect(dlg.textContent).toContain('max output tokens (200000)');
  });

  it('更多参数非法 JSON:行内报错且零 op', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click((await screen.findAllByText('+ Add model'))[0]!);
    await screen.findByRole('dialog', { name: 'New model' });
    fireEvent.change(screen.getByLabelText('Model ID'), { target: { value: 'm4' } });
    fireEvent.change(screen.getByLabelText('More parameters'), { target: { value: '{oops' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText(/valid JSON/)).toBeDefined();
    expect(opCalls).toEqual([]);
  });

  it('删除提供方:两段确认 → op remove', async () => {
    const { conn, opCalls } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete p1' }));
    expect(opCalls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete p1' }));
    await waitFor(() => expect(opCalls).toEqual([{ op: 'remove', scope: 'global', name: 'p1' }]));
  });

  it('开关在途不级联禁用全列表控件/拖拽（不闪动）：其余开关与操作钮保持可用，二次点击被门吞', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const base = connOf(viewOf());
    const opCalls: ProviderOpInputShape[] = [];
    base.conn.putProviderOp = (input) => {
      opCalls.push(input);
      return gate;
    };
    render(<ProvidersPane conn={base.conn} />);
    await screen.findByText('p1');
    fireEvent.click(screen.getByRole('switch', { name: 'Enable p1' }));
    expect(opCalls).toHaveLength(1);
    expect((screen.getByRole('switch', { name: 'Enable p1' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('switch', { name: 'Enable model m1' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Edit p1' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Test connection p1' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText('m1').closest('li')?.getAttribute('draggable')).toBe('true');
    fireEvent.click(screen.getByRole('switch', { name: 'Enable model m2' }));
    expect(opCalls).toHaveLength(1); // saving 门吞掉二次 op
    await act(async () => {
      release?.();
    });
  });

  it('思考强度下拉七档英文标签唯一且 minimal 为 Minimal（与 effort-slider 单源，防撞名回归）', async () => {
    const { conn } = connOf(viewOf());
    render(<ProvidersPane conn={conn} />);
    const cardBtn = await screen.findByRole('button', { name: 'reasoningEffort' });
    fireEvent.click(cardBtn);
    const readOptions = (btn: HTMLElement): string[] => {
      const box = document.getElementById(btn.getAttribute('aria-controls') ?? '')!;
      return Array.from(box.querySelectorAll('[role="option"]')).map((el) => (el.textContent ?? '').replace(/✓/g, '').trim());
    };
    const cardLabels = readOptions(cardBtn);
    expect(cardLabels).toEqual(['Off', 'Minimal', 'Low', 'Medium', 'High', 'XHigh', 'Max']);
    expect(new Set(cardLabels).size).toBe(cardLabels.length);
    fireEvent.click((await screen.findAllByText('+ Add model'))[0]!);
    await screen.findByRole('dialog', { name: 'New model' });
    const modalBtn = screen.getByRole('button', { name: 'Default reasoning effort' });
    fireEvent.click(modalBtn);
    const modalLabels = readOptions(modalBtn);
    expect(modalLabels).toEqual(['Default', 'Off', 'Minimal', 'Low', 'Medium', 'High', 'XHigh', 'Max']);
    expect(new Set(modalLabels).size).toBe(modalLabels.length);
  });
});
