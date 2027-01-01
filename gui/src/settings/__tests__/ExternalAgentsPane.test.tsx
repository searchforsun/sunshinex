import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { ExternalAgentsPane, PROBE_STORE, entryForPreset } from '../ExternalAgentsPane';
import type { ExternalAgentsPaneConn } from '../ExternalAgentsPane';
import type { Connection } from '../../connection';
import type { ExternalAgentEntryView, ExternalAgentInitializeResultView, ExternalAgentPresetView, ExternalAgentProbeView, SettingsView } from '../../connection-types';
import { EXTERNAL_AGENT_PRESETS } from '../../../../src/config/external-agent-presets';

/**
 * ExternalAgentsPane 直测（预置卡片页——20 家预置即卡片，无实例/快速添加/自定义/删除）：
 * conn 全桩零真出站。判别力：①卡片渲染（20 预置一预置一卡常驻：原厂 logo/名/描述/命令/状态点/
 * 初始化/测试连接/编辑/开关，零删除钮，零快速添加行/Custom/Registry 工具栏钮）；②绑定（同 preset
 * 条目按 preset 键归位、旧 Registry 直装条目按 registry.id 归位、非预置条目不成卡）；③开关翻面
 * （未建档 add `{id: 预置键, preset}`、已建档 setEnabled 翻面、id 被无关条目占用走随机后缀兜底）；
 * ④测试连接（有条目按 id / 未建档按 preset；toast+状态点持久化按预置键）；⑤初始化（initialize op、
 * ok 行内绿回执+warn 警示行携 loginHint、失败 actionError 横幅）；⑥编辑弹窗（类型锁定、无 id/
 * dialect/添加变体；未建档播种预置缺省且保存只落差异覆盖字段、直接保存=最小 `{preset}`；已建档
 * update 增量+model/mode/config 三键+env 播种滤除预置缺省沉淀）；⑦搜索过滤。测试基准语言钉 zh。
 */

type ExtOpInput = Parameters<Connection['putExternalAgentsOp']>[0];

/** 行构造器：GET /settings externalAgents.entries 行形（ExternalAgentEntryView）——缺省=codex 预置条目，逐例覆写差面 */
function entryOf(over: Partial<ExternalAgentEntryView> = {}): ExternalAgentEntryView {
  return {
    id: 'codex-abc',
    preset: 'codex',
    name: 'Codex',
    transport: 'cli',
    command: 'codex',
    args: ['exec', '--json', '-'],
    dialect: 'codex-jsonl',
    approval: 'ask',
    enabled: true,
    ...over,
  };
}

/** 预置行形（GET /settings externalAgents.presets——带 id 预置键） */
function presetViews(): ExternalAgentPresetView[] {
  return Object.entries(EXTERNAL_AGENT_PRESETS).map(([id, p]) => ({ id, ...p }));
}

function viewOf(entries: ExternalAgentEntryView[], warnings: string[] = []): SettingsView {
  return {
    keys: [] as SettingsView['keys'],
    permissions: { merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } },
    providers: { choices: [], apiKeyPresent: {}, warnings: [] },
    externalAgents: { entries, presets: presetViews(), warnings },
    warnings: [],
  };
}

interface ProbeTarget {
  id?: string;
  preset?: string;
}

/** conn 桩：三面调用记录（settings 首答 initial；putExternalAgentsOp/initializeExternalAgent 可编程
 *  拒；probeExternalAgent 按目标可编程答——缺省 {status:'ok'}），opCalls/probeCalls/initCalls/stats
 *  随桩回传供断言 */
function connOf(initial: SettingsView, opts: { opReject?: Error; probe?: (target: ProbeTarget) => ExternalAgentProbeView; initResult?: ExternalAgentInitializeResultView; initReject?: Error } = {}): ExternalAgentsPaneConn & {
  opCalls: ExtOpInput[];
  probeCalls: ProbeTarget[];
  initCalls: string[];
  stats: { settings: number };
} {
  const opCalls: ExtOpInput[] = [];
  const probeCalls: ProbeTarget[] = [];
  const initCalls: string[] = [];
  const stats = { settings: 0 };
  const okProbe: ExternalAgentProbeView = { status: 'ok' };
  const conn: ExternalAgentsPaneConn = {
    settings: vi.fn(async () => {
      stats.settings += 1;
      return initial;
    }),
    putExternalAgentsOp: vi.fn(async (input: ExtOpInput) => {
      if (opts.opReject !== undefined) throw opts.opReject;
      opCalls.push(input);
    }),
    probeExternalAgent: vi.fn(async (target: ProbeTarget) => {
      probeCalls.push(target);
      return opts.probe?.(target) ?? okProbe;
    }),
    initializeExternalAgent: vi.fn(async (preset: string): Promise<ExternalAgentInitializeResultView> => {
      if (opts.initReject !== undefined) throw opts.initReject;
      initCalls.push(preset);
      return opts.initResult ?? { ok: true, id: preset, preset, probe: { status: 'ok' } };
    }),
  };
  return Object.assign(conn, { opCalls, probeCalls, initCalls, stats });
}

/** 卡片 li 定位（按标题文本精确匹配——预置名/条目覆盖名皆可） */
function cardOf(container: HTMLElement, title: string): HTMLElement {
  const el = Array.from(container.querySelectorAll('ul.sx-rc-list > li')).find((li) => li.querySelector('.sx-rc-title')?.textContent === title);
  expect(el, `card ${title}`).toBeDefined();
  return el as HTMLElement;
}

beforeEach(() => {
  setLanguage('zh');
  localStorage.clear();
  PROBE_STORE.registry.clear();
});

describe('ExternalAgentsPane 预置卡片渲染', () => {
  it('20 预置一预置一卡常驻：图标/名/描述/命令/初始化/测试连接/编辑/开关；零删除钮、零快速添加行/Custom/Registry 工具栏钮', async () => {
    const conn = connOf(viewOf([entryOf({ description: 'work account' })]));
    const { container } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    const cards = container.querySelectorAll('ul.sx-rc-list > li');
    expect(cards).toHaveLength(20);
    // 全部 20 家预置卡片在座（编辑钮 aria-label 按显示名）
    for (const p of Object.values(EXTERNAL_AGENT_PRESETS)) {
      expect(screen.getByLabelText(`编辑 ${p.name}`)).toBeDefined();
    }
    // 行1=名+description；行2=状态点+核心命令；动作簇=初始化/测试连接/编辑 + 开关最右
    const codex = cardOf(container, 'Codex');
    expect(codex.querySelector('.sx-ext-line1 .sx-ext-desc')?.textContent).toBe('work account');
    expect(codex.querySelector('.sx-ext-cmd')?.textContent).toBe('codex exec --json -');
    expect(within(codex).getByLabelText('初始化 Codex')).toBeDefined();
    // 测试连接=图标钮（PlugZap，与编辑/开关同簇——非文字链）
    const testBtn = within(codex).getByLabelText('测试连接 Codex');
    expect(testBtn.className).toContain('sx-iconbtn');
    expect(testBtn.querySelector('svg')).not.toBeNull();
    expect(testBtn.textContent).toBe('');
    expect(within(codex).getByLabelText('编辑 Codex')).toBeDefined();
    const children = Array.from(codex.children).map((el) => el.className);
    expect(children[children.length - 1]).toContain('sx-switch');
    // 开关状态：已建档 enabled=true → on；未建档 → off
    expect((within(codex).getByRole('switch', { name: '启用 Codex' }) as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('switch', { name: '启用 Gemini CLI' }) as HTMLButtonElement).getAttribute('aria-checked')).toBe('false');
    // 原厂 logo：二十家预置全持官方原标（claude-acp/codex-acp 复用同族标）
    expect(container.querySelectorAll('.sx-rc-icon .sx-ext-logo svg')).toHaveLength(20);
    // 无删除钮（用户裁定）与旧添加面
    expect(screen.queryByLabelText(/删除/)).toBeNull();
    expect(screen.queryByLabelText('从 ACP Registry 添加')).toBeNull();
    expect(screen.queryByLabelText('自定义外置智能体')).toBeNull();
    expect(screen.queryByRole('group', { name: '快速添加' })).toBeNull();
  });

  it('绑定：同 preset 条目按 preset 键归位、旧 Registry 直装条目按 registry.id 归位、非预置条目不成卡', async () => {
    const conn = connOf(viewOf([
      entryOf({ id: 'codex-abc', preset: 'codex', name: 'My Codex', description: 'preset bound' }),
      entryOf({ id: 'auggie', preset: undefined, name: 'Auggie CLI', transport: 'acp', command: 'npx', args: ['-y', '@augmentcode/auggie@1.3.1', '--acp'], dialect: 'acp', registry: { id: 'auggie', version: '1.3.1' }, description: 'registry bound' }),
      entryOf({ id: 'cursor', preset: undefined, name: 'Cursor', transport: 'acp', command: 'npx', args: ['-y', 'cursor'], dialect: 'acp', registry: { id: 'cursor', version: '1.0.0' }, enabled: false }),
    ]));
    const { container } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('My Codex');
    expect(cardOf(container, 'My Codex').querySelector('.sx-ext-desc')?.textContent).toBe('preset bound');
    // 旧 Registry 直装条目归位到对应预置卡片（auggie → Auggie 卡，条目名/描述/开关随条目）
    const auggie = cardOf(container, 'Auggie CLI');
    expect(auggie.querySelector('.sx-ext-desc')?.textContent).toBe('registry bound');
    expect((within(auggie).getByRole('switch', { name: '启用 Auggie CLI' }) as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    // 非预置条目（cursor）不成卡，卡片总数恒 20
    expect(screen.queryByText('Cursor')).toBeNull();
    expect(container.querySelectorAll('ul.sx-rc-list > li')).toHaveLength(20);
  });

  it('entryForPreset 绑定顺序：同 preset 精确 id=预置键优先 → 首个同 preset → registry 回退', () => {
    const presets = presetViews();
    const gemini = presets.find((p) => p.id === 'gemini')!;
    const auggie = presets.find((p) => p.id === 'auggie')!;
    const a = entryOf({ id: 'gemini-1', preset: 'gemini' });
    const b = entryOf({ id: 'gemini', preset: 'gemini' });
    expect(entryForPreset(gemini, [a, b])?.id).toBe('gemini');
    expect(entryForPreset(gemini, [a])?.id).toBe('gemini-1');
    const reg = entryOf({ id: 'auggie', preset: undefined, registry: { id: 'auggie', version: '1' } });
    expect(entryForPreset(auggie, [reg])?.id).toBe('auggie');
    expect(entryForPreset(gemini, [])).toBeUndefined();
  });
});

describe('ExternalAgentsPane 开关翻面', () => {
  it('未建档 → add {id: 预置键, preset}；已建档 enabled → setEnabled false；disabled → setEnabled true', async () => {
    const conn = connOf(viewOf([
      entryOf({ id: 'codex-abc', preset: 'codex' }),
      entryOf({ id: 'claude-work', preset: 'claude-code', name: 'Claude Code', command: 'claude', args: ['-p'], dialect: 'claude-stream-json', enabled: false }),
    ]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByRole('switch', { name: '启用 Gemini CLI' }));
    await waitFor(() => expect(conn.opCalls).toEqual([{ op: 'add', id: 'gemini', entry: { preset: 'gemini' } }]));
    fireEvent.click(screen.getByRole('switch', { name: '启用 Codex' }));
    await waitFor(() => expect(conn.opCalls).toHaveLength(2));
    expect(conn.opCalls[1]).toEqual({ op: 'setEnabled', id: 'codex-abc', enabled: false });
    // disabled 条目回开 → setEnabled true
    fireEvent.click(screen.getByRole('switch', { name: '启用 Claude Code' }));
    await waitFor(() => expect(conn.opCalls).toHaveLength(3));
    expect(conn.opCalls[2]).toEqual({ op: 'setEnabled', id: 'claude-work', enabled: true });
  });

  it('预置键 id 被无关条目占用 → 新建走随机后缀兜底（不覆盖无关条目）', async () => {
    const conn = connOf(viewOf([entryOf({ id: 'gemini', preset: undefined, name: 'Custom Gemini', command: 'x', args: [], dialect: 'acp' })]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Gemini CLI');
    fireEvent.click(screen.getByRole('switch', { name: '启用 Gemini CLI' }));
    await waitFor(() => expect(conn.opCalls).toHaveLength(1));
    expect(conn.opCalls[0]!.op).toBe('add');
    expect(conn.opCalls[0]!.id).toMatch(/^gemini-[0-9a-f]{8}$/);
    expect((conn.opCalls[0] as { entry: { preset: string } }).entry.preset).toBe('gemini');
  });

  it('开关写入在途不级联禁用全列表控件（不抖动）：初始化/测试/编辑/开关均保持可用', async () => {
    const conn = connOf(viewOf([entryOf({ id: 'codex-abc', preset: 'codex' })]));
    let release: (() => void) | undefined;
    (conn.putExternalAgentsOp as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<void>((res) => { release = res; }));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByRole('switch', { name: '启用 Gemini CLI' }));
    // 在途期（saving=true）：同行与全列表的已渲染按钮/开关均不被 disabled（无 opacity 0.5 闪动）
    expect((screen.getByLabelText('初始化 Codex') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText('测试连接 Codex') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText('编辑 Codex') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('switch', { name: '启用 Codex' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('switch', { name: '启用 Gemini CLI' }) as HTMLButtonElement).disabled).toBe(false);
    // 在途期的二次开关点击被 saving 门吞掉（不重复发 op）
    fireEvent.click(screen.getByRole('switch', { name: '启用 Codex' }));
    expect(conn.stats.settings).toBe(1);
    release?.();
    await waitFor(() => expect(conn.stats.settings).toBe(2)); // 写后重拉
  });
});

describe('ExternalAgentsPane 测试连接与状态持久化', () => {
  it('有条目按 id 探测 / 未建档按预置缺省探测；toast 三档+状态点持久化按预置键；refreshTick 重拉与卸载重挂零重探测', async () => {
    const conn = connOf(viewOf([entryOf({ id: 'codex-abc', preset: 'codex' })]), {
      probe: (t) => t.id === 'codex-abc' ? { status: 'ok', version: 'codex 1.2.3' } : { status: 'handshake_failed', detail: 'exited before response' },
    });
    const { container, rerender, unmount } = render(<ExternalAgentsPane conn={conn} refreshTick={0} />);
    await screen.findByText('Codex');
    expect(container.querySelector('.sx-api-dot.present')).toBeNull();
    fireEvent.click(screen.getByLabelText('测试连接 Codex'));
    await waitFor(() => expect(conn.probeCalls).toEqual([{ id: 'codex-abc' }]));
    expect(await screen.findByText(/可用 · codex 1\.2\.3/)).toBeDefined();
    expect(container.querySelector('.sx-api-dot.present')).not.toBeNull();
    expect(localStorage.getItem('sunshinex-external-agents-probe')).toContain('codex');
    // 未建档卡片：按预置缺省探测（{preset}）——不写盘；非 ok 走报错弹窗（原文+双按钮）
    fireEvent.click(screen.getByLabelText('测试连接 Gemini CLI'));
    await waitFor(() => expect(conn.probeCalls).toEqual([{ id: 'codex-abc' }, { preset: 'gemini' }]));
    const dlg = await screen.findByRole('dialog', { name: '操作失败' });
    expect(dlg.textContent).toContain('handshake_failed: exited before response — sign in on first run (follow the CLI prompt)');
    expect(within(dlg).getByRole('button', { name: '在会话中解决' })).toBeDefined();
    expect(within(dlg).getByRole('button', { name: '复制报错' })).toBeDefined();
    fireEvent.click(within(dlg).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(conn.opCalls).toHaveLength(0);
    // refreshTick 重拉零重探测
    rerender(<ExternalAgentsPane conn={conn} refreshTick={1} />);
    await waitFor(() => expect(conn.stats.settings).toBe(2));
    expect(conn.probeCalls).toHaveLength(2);
    // 卸载重挂：持久化状态回灌（按预置键），零重探测
    unmount();
    const fresh = render(<ExternalAgentsPane conn={conn} refreshTick={2} />);
    await screen.findByText('Codex');
    expect(conn.probeCalls).toHaveLength(2);
    expect(fresh.container.querySelector('.sx-api-dot.present')).not.toBeNull();
  });
});

describe('ExternalAgentsPane 初始化', () => {
  it('初始化钮 → initializeExternalAgent(预置键)；ok 回执行内绿「已初始化，可派发」+状态点持久化+pane 重拉', async () => {
    const conn = connOf(viewOf([]));
    const { container } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('初始化 Gemini CLI'));
    await waitFor(() => expect(conn.initCalls).toEqual(['gemini']));
    expect(await screen.findByText('已初始化，可派发')).toBeDefined();
    expect(container.querySelector('.sx-api-dot.present')).not.toBeNull();
    expect(conn.stats.settings).toBeGreaterThanOrEqual(2); // 初始化后重拉
  });

  it('初始化回执 warn 态：handshake_failed → 报错弹窗携 status+detail+loginHint，ok 文案不在座；op 失败同样报错弹窗', async () => {
    const conn = connOf(viewOf([]), {
      initResult: { ok: true, id: 'gemini', preset: 'gemini', probe: { status: 'handshake_failed', detail: 'exited before response', loginHint: 'sign in on first run (follow the CLI prompt)' } },
    });
    const { unmount } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('初始化 Gemini CLI'));
    const dlg = await screen.findByRole('dialog', { name: '操作失败' });
    expect(dlg.textContent).toContain('handshake_failed: exited before response — sign in on first run (follow the CLI prompt)');
    expect(within(dlg).getByRole('button', { name: '在会话中解决' })).toBeDefined();
    expect(within(dlg).getByRole('button', { name: '复制报错' })).toBeDefined();
    expect(screen.queryByText('已初始化，可派发')).toBeNull();
    fireEvent.click(within(dlg).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    unmount();
    // 失败面：op 抛错 → 报错弹窗透报错原文
    const bad = connOf(viewOf([]), { initReject: new Error('acp registry fetch failed: HTTP 503') });
    render(<ExternalAgentsPane conn={bad} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('初始化 Gemini CLI'));
    const dlg2 = await screen.findByRole('dialog', { name: '操作失败' });
    expect(dlg2.textContent).toContain('acp registry fetch failed: HTTP 503');
  });
});

describe('ExternalAgentsPane 编辑弹窗（预置卡片）', () => {
  it('未建档卡片：类型锁定预置名、无 id/dialect/添加变体；播种预置缺省，直接保存=最小 add {preset}', async () => {
    const conn = connOf(viewOf([]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('编辑 Gemini CLI'));
    await screen.findByText('配置 Gemini CLI');
    const typeBtn = screen.getByLabelText('类型') as HTMLButtonElement;
    expect(typeBtn.disabled).toBe(true);
    expect(typeBtn.textContent).toBe('Gemini CLI');
    expect(screen.queryByLabelText('标识')).toBeNull();
    expect(screen.queryByLabelText('方言')).toBeNull();
    expect(screen.queryByText('添加变体')).toBeNull();
    // 单列纵排顺序（与其他编辑弹窗对齐）：类型 → 名称 → 描述 → 命令 → 参数 → 模型 → 模式 → 审批
    // → 环境变量 → 配置；新增钮为各自列表下方的全宽行按钮
    const names = Array.from(document.querySelectorAll('.sx-modal-field-name')).map((el) => el.textContent);
    expect(names).toEqual(['类型', '名称', '描述', '命令', '参数', '模型', '模式', '审批', '环境变量', '配置']);
    const addBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.sx-ext-edit-addbtn')).map((b) => b.textContent);
    expect(addBtns).toEqual(['+ 新增环境变量', '+ 新增配置']);
    // 播种预置缺省
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('Gemini CLI');
    expect((screen.getByLabelText('命令') as HTMLInputElement).value).toBe('npx');
    expect((screen.getByLabelText('参数') as HTMLTextAreaElement).value).toBe('-y\n@google/gemini-cli@0.74.1\n--acp');
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{ op: 'add', id: 'gemini', entry: { preset: 'gemini' } }]));
  });

  it('未建档卡片：只落与预置缺省不同的覆盖字段（description/model/approval 等）', async () => {
    const conn = connOf(viewOf([]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('编辑 Gemini CLI'));
    await screen.findByText('配置 Gemini CLI');
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'My Gemini' } });
    fireEvent.change(screen.getByLabelText('描述'), { target: { value: 'fast research agent' } });
    fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'flash' } });
    fireEvent.click(screen.getByLabelText('审批'));
    fireEvent.click(screen.getByRole('option', { name: '允许' }));
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'add',
      id: 'gemini',
      entry: { preset: 'gemini', name: 'My Gemini', description: 'fast research agent', model: 'flash', approval: 'allow' },
    }]));
  });

  it('已建档条目：编辑弹窗播种条目值（model/mode/config 三键回显/编辑/布尔翻转），保存 update 增量', async () => {
    const conn = connOf(viewOf([
      entryOf({ id: 'myacp', preset: 'dsh', name: 'My Agent', description: 'dsh work', command: 'myagent-acp', args: [], dialect: 'acp', model: 'sonnet', mode: 'code', config: { temperature: '0.2', sandbox: true } }),
    ]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('My Agent');
    fireEvent.click(screen.getByLabelText('编辑 My Agent'));
    await screen.findByText('编辑 My Agent');
    expect((screen.getByLabelText('模型') as HTMLInputElement).value).toBe('sonnet');
    expect((screen.getByLabelText('模式') as HTMLInputElement).value).toBe('code');
    let rows = document.querySelectorAll<HTMLElement>('.sx-ext-config-row');
    expect(rows).toHaveLength(2);
    expect((within(rows[0]!).getByLabelText('配置键') as HTMLInputElement).value).toBe('temperature');
    expect((within(rows[0]!).getByLabelText('值') as HTMLInputElement).value).toBe('0.2');
    expect((within(rows[1]!).getByLabelText('值') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'opus' } });
    fireEvent.click(screen.getByText('+ 新增配置'));
    fireEvent.change(within(document.querySelectorAll<HTMLElement>('.sx-ext-config-row')[2]!).getByLabelText('配置键'), { target: { value: 'effort' } });
    fireEvent.change(within(document.querySelectorAll<HTMLElement>('.sx-ext-config-row')[2]!).getByLabelText('值'), { target: { value: 'high' } });
    fireEvent.click(screen.getByText('+ 新增配置'));
    rows = document.querySelectorAll<HTMLElement>('.sx-ext-config-row');
    expect(rows).toHaveLength(4);
    fireEvent.change(within(rows[3]!).getByLabelText('配置键'), { target: { value: 'autoCompact' } });
    fireEvent.click(within(rows[3]!).getByLabelText('值类型'));
    fireEvent.click(screen.getByRole('option', { name: '布尔' }));
    fireEvent.click(within(document.querySelectorAll<HTMLElement>('.sx-ext-config-row')[3]!).getByLabelText('值'));
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      id: 'myacp',
      entry: {
        preset: 'dsh',
        name: 'My Agent',
        description: 'dsh work',
        command: 'myagent-acp',
        model: 'opus',
        mode: 'code',
        config: { temperature: '0.2', sandbox: true, effort: 'high', autoCompact: true },
        approval: 'ask',
      },
    }]));
  });

  it('审批下拉 i18n 双语：选拒绝 → update 载荷 approval=deny；类型回显预置名', async () => {
    const conn = connOf(viewOf([entryOf({ id: 'claude-work', preset: 'claude-code', name: 'Claude Code', command: 'claude', args: ['-p'], dialect: 'claude-stream-json' })]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Claude Code');
    fireEvent.click(screen.getByLabelText('编辑 Claude Code'));
    await screen.findByText('编辑 Claude Code');
    expect((screen.getByLabelText('类型') as HTMLButtonElement).textContent).toBe('Claude Code');
    fireEvent.click(screen.getByLabelText('审批'));
    expect(screen.getByRole('option', { name: '询问' })).toBeDefined();
    expect(screen.getByRole('option', { name: '拒绝' })).toBeDefined();
    expect(screen.getByRole('option', { name: '允许' })).toBeDefined();
    fireEvent.click(screen.getByRole('option', { name: '拒绝' }));
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      id: 'claude-work',
      entry: { preset: 'claude-code', name: 'Claude Code', command: 'claude', args: ['-p'], approval: 'deny' },
    }]));
  });

  it('env 播种滤除预置缺省沉淀（spec §4.2）：全等行不播种/update 载荷零 env 键；同键异值+用户新增行随载荷', async () => {
    const conn = connOf(viewOf([
      entryOf({
        id: 'claude-acp-main', preset: 'claude-acp', name: 'Claude ACP', transport: 'acp', command: 'npx',
        args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'], dialect: 'acp',
        env: { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '0' },
      }),
      entryOf({
        id: 'auggie-main', preset: 'auggie', name: 'Auggie', transport: 'acp', command: 'npx',
        args: ['-y', '@augmentcode/auggie@1.3.1', '--acp'], dialect: 'acp',
        env: { AUGMENT_DISABLE_AUTO_UPDATE: '0', MY_TOKEN: 'abc' },
      }),
    ]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Claude ACP');
    fireEvent.click(screen.getByLabelText('编辑 Claude ACP'));
    await screen.findByText('编辑 Claude ACP');
    expect(document.querySelectorAll<HTMLElement>('.sx-ext-env-row')).toHaveLength(0);
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      id: 'claude-acp-main',
      entry: { preset: 'claude-acp', name: 'Claude ACP', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'], approval: 'ask' },
    }]));
    // 用户新增覆盖行 → 只该键随载荷
    fireEvent.click(screen.getByLabelText('编辑 Claude ACP'));
    await screen.findByText('编辑 Claude ACP');
    fireEvent.click(screen.getByText('+ 新增环境变量'));
    fireEvent.change(screen.getByLabelText('变量名'), { target: { value: 'MY_API_KEY' } });
    fireEvent.change(screen.getByLabelText('变量值'), { target: { value: 'sk-1' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(2));
    expect((conn.opCalls[1] as { entry: { env?: Record<string, string> } }).entry.env).toEqual({ MY_API_KEY: 'sk-1' });
    // 同键异值覆盖 + 表外键 → 两行都播种并随载荷
    fireEvent.click(screen.getByLabelText('编辑 Auggie'));
    await screen.findByText('编辑 Auggie');
    expect(document.querySelectorAll<HTMLElement>('.sx-ext-env-row')).toHaveLength(2);
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(3));
    expect((conn.opCalls[2] as { entry: { env?: Record<string, string> } }).entry.env).toEqual({ AUGMENT_DISABLE_AUTO_UPDATE: '0', MY_TOKEN: 'abc' });
  });
});

describe('ExternalAgentsPane 搜索过滤', () => {
  it('按预置/条目字段过滤，其余卡片收起；无匹配空态', async () => {
    const conn = connOf(viewOf([entryOf({ id: 'codex-abc', preset: 'codex' })]));
    const { container } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.change(screen.getByLabelText('搜索'), { target: { value: 'claude' } });
    await waitFor(() => expect(container.querySelectorAll('ul.sx-rc-list > li')).toHaveLength(2));
    expect(screen.getByText('Claude Code')).toBeDefined();
    expect(screen.getByText('Claude ACP')).toBeDefined();
    expect(screen.queryByText('Codex')).toBeNull();
    fireEvent.change(screen.getByLabelText('搜索'), { target: { value: 'zzz-nothing' } });
    await waitFor(() => expect(screen.getByText('无匹配结果。')).toBeDefined());
    expect(container.querySelectorAll('ul.sx-rc-list > li')).toHaveLength(0);
  });
});
