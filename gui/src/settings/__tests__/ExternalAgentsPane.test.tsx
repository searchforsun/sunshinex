import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { ExternalAgentsPane, PROBE_STORE } from '../ExternalAgentsPane';
import type { ExternalAgentsPaneConn } from '../ExternalAgentsPane';
import type { Connection } from '../../connection';
import type { AcpRegistryAgentView, AcpRegistryInstallResultView, ExternalAgentEntryView, ExternalAgentProbeView, SettingsView } from '../../connection-types';
import { EXTERNAL_AGENT_PRESETS } from '../../../../src/config/external-agent-presets';

/**
 * ExternalAgentsPane 直测(外置智能体设置页,plan Task 12 五场景 + 2026-12-19 截图评审七改+
 * 探测三改 + P4 默认值三键/快速添加去自动 -2):conn 全桩零真出站。判别力:①卡片渲染(原厂 logo/行1=名+description/行2=状态点+命令
 * 持久化状态点(sx-mcp-dot)+命令行(跟随 UI 字族),零「详情」折叠钮;probe 结果走项目三档 toast 不落卡内;
 * 开关置卡头最右;probe 失败态点 err 而非行替换);②快速添加行(server presets 全 20 家一字排开——
 * svg/同族别名/Bot+名(tip=登录提示)三形态;无同 preset 条目 → 零弹窗建 {id:presetId-<8hex>,preset};
 * 已有同 preset 条目 → 不再自动 -2,改开该条目编辑弹窗(顶注记「变体请用添加变体」,spec §2.1);
 * Custom 入口 id 预填 custom-<8hex>);
 * ③编辑弹窗(类型锁定不可改——预置回显预置名/custom 恒自定义;id 编辑锁定;approval 下拉 i18n
 * 双语 询问|拒绝|允许;dialect 仅 custom 普通字段位,高级折叠退役;model/mode/config 三键
 * 回显/编辑/布尔翻转随载荷、空缺省省略;添加变体=预填转新增态 id 随机后缀);④探测钮
 * (probeExternalAgent 调用、状态持久化 localStorage 跨渲染保持、缓存跨 refreshTick 重拉不重
 * 探测;enabled 开关翻面调 setEnabled op);⑤空态(EmptyState 一句话 + 快速添加行在座)。
 * 测试基准语言钉 zh(VoicePane.test 同款,test-setup 基准 en 由 beforeEach 翻面)。
 */

/** putExternalAgentsOp 输入形(connection.ts 内联签名提取——桩记录类型用,AgentsPane.test 同款) */
type ExtOpInput = Parameters<Connection['putExternalAgentsOp']>[0];

/** 行构造器:GET /settings externalAgents.entries 行形(ExternalAgentEntryView)的合法缺省(=codex 预置展开),逐例覆写差面 */
function entryOf(over: Partial<ExternalAgentEntryView> = {}): ExternalAgentEntryView {
  return {
    id: 'codex',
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

function viewOf(entries: ExternalAgentEntryView[], warnings: string[] = []): SettingsView {
  return {
    keys: [] as SettingsView['keys'],
    permissions: { merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } },
    providers: { choices: [], apiKeyPresent: {}, warnings: [] },
    externalAgents: { entries, presets: Object.values(EXTERNAL_AGENT_PRESETS), warnings },
    warnings: [],
  };
}

/** conn 桩:三面调用记录(settings 首答 initial;putExternalAgentsOp 可编程拒;probe 按 id 可编程答——
 *  缺省 {status:'ok'};registry 面可编程答/拒,P5 Task 12;install-registry 面可编程答/拒,Task 15——
 *  缺省 {ok,id,probe:{status:'ok'}}),opCalls/probeCalls/installCalls/stats 随桩回传供断言
 *  (stats.settings 计数走对象——数字按值快照不随闭包增,数组按引用 push 即活) */
function connOf(initial: SettingsView, opts: { opReject?: Error; probeById?: Record<string, ExternalAgentProbeView>; registry?: AcpRegistryAgentView[]; registryFail?: Error; installResult?: AcpRegistryInstallResultView } = {}): ExternalAgentsPaneConn & {
  opCalls: ExtOpInput[];
  probeCalls: string[];
  installCalls: string[];
  stats: { settings: number };
} {
  const opCalls: ExtOpInput[] = [];
  const probeCalls: string[] = [];
  const installCalls: string[] = [];
  const stats = { settings: 0 };
  const probeOk: ExternalAgentProbeView = { status: 'ok' }; // 缺省探测答（显式注型防收窄丢失）
  const conn: ExternalAgentsPaneConn = {
    settings: vi.fn(async () => {
      stats.settings += 1;
      return initial;
    }),
    putExternalAgentsOp: vi.fn(async (input: ExtOpInput) => {
      if (opts.opReject !== undefined) throw opts.opReject;
      opCalls.push(input);
    }),
    probeExternalAgent: vi.fn(async (id: string) => {
      probeCalls.push(id);
      return opts.probeById?.[id] ?? probeOk;
    }),
    externalRegistryList: vi.fn(async () => {
      if (opts.registryFail !== undefined) throw opts.registryFail;
      return opts.registry ?? [];
    }),
    externalRegistryInstall: vi.fn(async (registryId: string): Promise<AcpRegistryInstallResultView> => {
      if (opts.opReject !== undefined) throw opts.opReject;
      installCalls.push(registryId);
      return opts.installResult ?? { ok: true, id: registryId, probe: { status: 'ok' } };
    }),
  };
  return Object.assign(conn, { opCalls, probeCalls, installCalls, stats });
}

beforeEach(() => {
  setLanguage('zh'); // 文案断言走中文面(VoicePane.test 同款)
  localStorage.clear(); // 探测状态持久化隔离(逐用例清盘:盘+内存注册表)
  PROBE_STORE.registry.clear();
});

describe('ExternalAgentsPane 卡片渲染', () => {
  it('卡片:原厂 logo/行1 名+description(无 id·)/行2 状态点+命令/零「详情」钮/开关置最右;probe 走 toast 不落卡内;失败点 err', async () => {
    const conn = connOf(viewOf([
      entryOf(),
      entryOf({ id: 'claude-work', name: 'Claude Code', command: 'claude', args: ['-p'], dialect: 'claude-stream-json', description: 'work account', loginHint: 'claude auth login' }),
    ]), {
      probeById: { codex: { status: 'ok', version: 'codex 1.2.3' }, 'claude-work': { status: 'handshake_failed', detail: 'exited before response' } },
    });
    const { container } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    // 行1=名+description 直显,无 id/·;行2=状态点+命令(零「详情」折叠钮——2026-12-19 用户裁定)
    expect(screen.queryByText('· codex')).toBeNull();
    expect(screen.queryByText('· claude-work')).toBeNull();
    const cards = container.querySelectorAll('ul.sx-rc-list > li');
    const claudeCard = Array.from(cards).find((li) => li.textContent?.includes('Claude Code'))!;
    expect(claudeCard.querySelector('.sx-ext-line1 .sx-ext-desc')?.textContent).toBe('work account');
    expect(claudeCard.querySelector('.sx-ext-line2 .sx-ext-cmd')?.textContent).toBe('claude -p');
    expect(screen.getByText('codex exec --json -')).toBeDefined();
    expect(screen.queryByText('详情')).toBeNull();
    // 卡位原厂 logo:内联 svg(暗色主题 currentColor 适配)、40px 盒、装饰位 aria-hidden 由外层 span 承担
    expect(container.querySelectorAll('.sx-rc-icon .sx-ext-logo svg')).toHaveLength(2);
    // 开关两枚置卡头最右(acts 簇之后),enabled 缺省 true
    const card = container.querySelector('ul.sx-rc-list > li')!;
    const children = Array.from(card.children).map((el) => el.className);
    expect(children[children.length - 1]).toContain('sx-switch');
    const switches = screen.getAllByRole('switch').filter((el) => el.getAttribute('aria-label')!.startsWith('启用'));
    expect(switches).toHaveLength(2);
    expect((switches[0] as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    // 探测:结果走项目三档 toast(不落卡内),状态点持久化;codex ok → toast 绿+点 ok 携版本 tip;
    // claude-work 失败 → toast 红(点 err,loginHint 进点 tip 不进卡面文案)
    fireEvent.click(screen.getByLabelText('测试 Codex'));
    expect(await screen.findByText(/可用 · codex 1\.2\.3/)).toBeDefined();
    fireEvent.click(screen.getByLabelText('测试 Claude Code'));
    expect(await screen.findByText(/不可用（handshake_failed）/)).toBeDefined(); // 结果文案走 toast
    // loginHint 不落卡面文案——只进状态点 tip
    const okDot = container.querySelector('.sx-api-dot.present');
    expect(okDot).not.toBeNull();
    expect(okDot!.getAttribute('data-tip')).toContain('codex 1.2.3');
    const errDot = container.querySelector('.sx-api-dot.err');
    expect(errDot).not.toBeNull();
    expect(errDot!.getAttribute('data-tip')).toContain('claude auth login');
    // 状态持久化:localStorage 落盘(跨页面切换/刷新保持显示)
    expect(localStorage.getItem('sunshinex-external-agents-probe')).toContain('codex');
  });

  it('搜索过滤:id/name/description 命中保留,其余卡收起', async () => {
    const conn = connOf(viewOf([entryOf(), entryOf({ id: 'claude-work', name: 'Claude Code', command: 'claude', args: ['-p'], dialect: 'claude-stream-json' })]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.change(screen.getByLabelText('搜索'), { target: { value: 'claude' } });
    await waitFor(() => expect(screen.queryByText('Codex')).toBeNull());
    expect(screen.getByText('Claude Code')).toBeDefined();
  });
});

describe('ExternalAgentsPane 快速添加行', () => {
  it('server presets 全 20 家一字排开(无 logo 预置 Bot+名/别名预置同族 svg),无同 preset 条目 → 零弹窗建 {id:presetId-<8hex>,preset};Custom 入口 id 预填 custom-<8hex>', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    // 数据源=server presets 全量(20 家,非本地 7 家静态表);键不在行内——entry 特征对位回键
    const names = Object.values(EXTERNAL_AGENT_PRESETS).map((p) => p.name);
    expect(names).toHaveLength(20);
    const row = screen.getByRole('group', { name: '快速添加' });
    expect(row.querySelectorAll('button')).toHaveLength(21); // 20 家 + Custom
    for (const name of names) {
      expect(screen.getByLabelText(`添加 ${name}`)).toBeDefined();
    }
    // 无专属 logo 预置(13 家 npx 中 11 家):lucide Bot 图标 + 预置名文本,tip=登录提示
    const geminiBtn = screen.getByLabelText('添加 Gemini CLI');
    expect(geminiBtn.textContent).toContain('Gemini CLI');
    expect(geminiBtn.querySelector('.sx-ext-logo')).toBeNull();
    expect(geminiBtn.querySelector('svg')).not.toBeNull();
    expect(geminiBtn.getAttribute('data-tip')).toBe(EXTERNAL_AGENT_PRESETS['gemini']!.loginHint);
    // 别名复用同族 svg(claude-acp←claude-code、codex-acp←codex)
    expect(screen.getByLabelText('添加 Claude ACP').querySelector('.sx-ext-logo svg')).not.toBeNull();
    expect(screen.getByLabelText('添加 Codex ACP').querySelector('.sx-ext-logo svg')).not.toBeNull();
    // 无 logo 预置且无同 preset 条目 → 点一下建 {id:gemini-<8hex>,preset:'gemini'}(零弹窗)
    fireEvent.click(screen.getByLabelText('添加 Gemini CLI'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(1));
    expect(conn.opCalls[0]!.op).toBe('add');
    expect(conn.opCalls[0]!.id).toMatch(/^gemini-[0-9a-f]{8}$/);
    expect((conn.opCalls[0] as { entry: { preset: string } }).entry.preset).toBe('gemini');
    // Custom → 全字段弹窗,id 预填 custom-<8hex>
    fireEvent.click(screen.getByLabelText('自定义外置智能体'));
    await screen.findByText('新增外置智能体');
    const idInput = screen.getByLabelText('标识') as HTMLInputElement;
    expect(idInput.value).toMatch(/^custom-[0-9a-f]{8}$/);
    expect(screen.getByLabelText('命令')).toBeDefined();
    expect(screen.getByLabelText('参数')).toBeDefined();
  });

  it('点已存在同 preset 条目的 logo → 不再自动建 -2(op 零发),改开该条目编辑弹窗(字段预填+顶注记「变体请用添加变体」)', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('添加 Codex'));
    await screen.findByText('编辑 codex');
    expect(conn.opCalls).toHaveLength(0); // 不建新——spec §2.1 快速添加去自动 -2
    // 预填:名称/命令回条目值,id 编辑态锁定
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('Codex');
    expect((screen.getByLabelText('命令') as HTMLInputElement).value).toBe('codex');
    const idInput = screen.getByLabelText('标识') as HTMLInputElement;
    expect(idInput.value).toBe('codex');
    expect(idInput.readOnly).toBe(true);
    // 顶注记:变体走「添加变体」显式入口
    expect(screen.getByText(/要创建变体请用「添加变体」/)).toBeDefined();
  });
});

describe('ExternalAgentsPane 默认值三键与变体', () => {
  it('编辑弹窗 model/mode/config 三键:条目值回显/编辑/config 行布尔翻转随 update 载荷(精确体);添加变体预填三键随 add 载荷', async () => {
    const conn = connOf(viewOf([
      entryOf({ id: 'myacp', name: 'My Agent', command: 'myagent-acp', args: [], dialect: 'acp', model: 'sonnet', mode: 'code', config: { temperature: '0.2', sandbox: true } }),
    ]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('My Agent');
    fireEvent.click(screen.getByLabelText('编辑 My Agent'));
    await screen.findByText('编辑 myacp');
    // 三键回显:model/mode 文本框;config 两行(字符串行文本框/布尔行勾选框且已勾)
    expect((screen.getByLabelText('模型') as HTMLInputElement).value).toBe('sonnet');
    expect((screen.getByLabelText('模式') as HTMLInputElement).value).toBe('code');
    let rows = document.querySelectorAll<HTMLElement>('.sx-ext-config-row');
    expect(rows).toHaveLength(2);
    expect((within(rows[0]!).getByLabelText('配置键') as HTMLInputElement).value).toBe('temperature');
    expect((within(rows[0]!).getByLabelText('值') as HTMLInputElement).value).toBe('0.2');
    expect((within(rows[1]!).getByLabelText('值') as HTMLInputElement).checked).toBe(true);
    // 编辑:model 改 opus;新增字符串行 effort=high;新增布尔行 autoCompact 翻布尔+勾选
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
    fireEvent.click(within(document.querySelectorAll<HTMLElement>('.sx-ext-config-row')[3]!).getByLabelText('值')); // 勾选框 false→true
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      id: 'myacp',
      entry: {
        dialect: 'acp',
        name: 'My Agent',
        command: 'myagent-acp',
        model: 'opus',
        mode: 'code',
        config: { temperature: '0.2', sandbox: true, effort: 'high', autoCompact: true },
        approval: 'ask',
      },
    }]));
    // 添加变体:重开编辑弹窗 → 预填当前条目三键,id 换 base+随机后缀转新增态;保存 add 载荷携三键
    fireEvent.click(screen.getByLabelText('编辑 My Agent'));
    await screen.findByText('编辑 myacp');
    fireEvent.click(screen.getByText('添加变体'));
    await screen.findByText('新增外置智能体');
    const vid = screen.getByLabelText('标识') as HTMLInputElement;
    expect(vid.value).toMatch(/^myacp-[0-9a-f]{8}$/);
    expect(vid.readOnly).toBe(false); // 新增态 id 可编
    expect((screen.getByLabelText('模型') as HTMLInputElement).value).toBe('sonnet'); // 三键预填保留
    expect((screen.getByLabelText('模式') as HTMLInputElement).value).toBe('code');
    expect(document.querySelectorAll<HTMLElement>('.sx-ext-config-row')).toHaveLength(2);
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(2));
    expect(conn.opCalls[1]!.op).toBe('add');
    expect(conn.opCalls[1]!.id).toMatch(/^myacp-[0-9a-f]{8}$/);
    expect((conn.opCalls[1] as { entry: Record<string, unknown> }).entry).toEqual({
      dialect: 'acp',
      name: 'My Agent',
      command: 'myagent-acp',
      model: 'sonnet',
      mode: 'code',
      config: { temperature: '0.2', sandbox: true },
      approval: 'ask',
    });
  });

  it('model/mode/config 空缺省省略:未填三键的 update 载荷零三键(catalog 增量语义=未提字段不动)', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('编辑 Codex'));
    await screen.findByText('编辑 codex');
    // 三键空缺省渲染但留空:模型/模式空串、零 config 行
    expect((screen.getByLabelText('模型') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('模式') as HTMLInputElement).value).toBe('');
    expect(document.querySelectorAll<HTMLElement>('.sx-ext-config-row')).toHaveLength(0);
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(1));
    expect((conn.opCalls[0] as { entry: Record<string, unknown> }).entry).toEqual({
      preset: 'codex',
      name: 'Codex',
      command: 'codex',
      args: ['exec', '--json', '-'],
      approval: 'ask',
    }); // 零三键——载荷不含 model/mode/config
  });

  it('添加变体:弹窗转新增态(id=原 id+随机后缀可编,字段预填),保存 add 载荷携 preset 全字段', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('编辑 Codex'));
    await screen.findByText('编辑 codex');
    fireEvent.click(screen.getByText('添加变体'));
    await screen.findByText('新增外置智能体');
    const idInput = screen.getByLabelText('标识') as HTMLInputElement;
    expect(idInput.value).toMatch(/^codex-[0-9a-f]{8}$/);
    expect(idInput.readOnly).toBe(false); // 新增态 id 可编
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('Codex'); // 字段预填
    expect(screen.queryByText(/要创建变体请用「添加变体」/)).toBeNull(); // 顶注记随新增态撤
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'add',
      id: expect.stringMatching(/^codex-[0-9a-f]{8}$/),
      entry: { preset: 'codex', name: 'Codex', command: 'codex', args: ['exec', '--json', '-'], approval: 'ask' },
    }]));
  });
});

describe('ExternalAgentsPane env 播种滤除（spec §4.2 预置缺省不沉淀）', () => {
  it('预置条目合并 env 与预置缺省键值全等的行不播种（编辑弹窗零行/update 载荷零 env 键）;用户新增覆盖行只携该键', async () => {
    const conn = connOf(viewOf([
      entryOf({
        id: 'claude-acp-main', name: 'Claude ACP', transport: 'acp', command: 'npx',
        args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'], dialect: 'acp',
        // GET /settings 面合并 env（预置缺省+用户覆盖）——此例纯预置缺省（quick-add 后原样编辑的最常见形态）
        env: { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '0' },
      }),
    ]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Claude ACP');
    fireEvent.click(screen.getByLabelText('编辑 Claude ACP'));
    await screen.findByText('编辑 claude-acp-main');
    // 预置缺省行不播种：弹窗 env 零行（旧行为把 '0' 当用户覆盖回写=沉淀,预置缺省改版被陈旧落盘键遮蔽）
    expect(document.querySelectorAll<HTMLElement>('.sx-ext-env-row')).toHaveLength(0);
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      id: 'claude-acp-main',
      entry: { preset: 'claude-acp', name: 'Claude ACP', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'], approval: 'ask' },
    }])); // 载荷零 env 键——未提字段不动（catalog 增量语义）
    // 用户新增覆盖行 → 只该键随载荷
    fireEvent.click(screen.getByLabelText('编辑 Claude ACP'));
    await screen.findByText('编辑 claude-acp-main');
    fireEvent.click(screen.getByText('+ 新增环境变量'));
    fireEvent.change(screen.getByLabelText('变量名'), { target: { value: 'MY_API_KEY' } });
    fireEvent.change(screen.getByLabelText('变量值'), { target: { value: 'sk-1' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(2));
    expect((conn.opCalls[1] as { entry: { env?: Record<string, string> } }).entry.env).toEqual({ MY_API_KEY: 'sk-1' });
  });

  it('同键异值覆盖与表外键都播种;custom 条目（预置特征解析失败）env 全行播种', async () => {
    const conn = connOf(viewOf([
      entryOf({
        id: 'auggie-main', name: 'Auggie', transport: 'acp', command: 'npx',
        args: ['-y', '@augmentcode/auggie@1.3.1', '--acp'], dialect: 'acp',
        env: { AUGMENT_DISABLE_AUTO_UPDATE: '0', MY_TOKEN: 'abc' }, // 同键异值覆盖（'0'≠预置缺省 '1'）+表外新增键
      }),
      entryOf({ id: 'my-agent', name: 'My Agent', transport: 'acp', command: 'myagent-acp', args: [], dialect: 'acp', env: { FOO: 'bar' } }),
    ]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByLabelText('编辑 Auggie'); // 卡片装载完成（「Auggie」文本与快速添加行按钮重名,以编辑钮为锚）
    fireEvent.click(screen.getByLabelText('编辑 Auggie'));
    await screen.findByText('编辑 auggie-main');
    expect(document.querySelectorAll<HTMLElement>('.sx-ext-env-row')).toHaveLength(2);
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(1));
    expect((conn.opCalls[0] as { entry: { env?: Record<string, string> } }).entry.env).toEqual({ AUGMENT_DISABLE_AUTO_UPDATE: '0', MY_TOKEN: 'abc' });
    // custom 条目预置特征解析失败 → env 全行播种（无预置缺省可比,spec §4.2 只约束预置条目）
    fireEvent.click(screen.getByLabelText('编辑 My Agent'));
    await screen.findByText('编辑 my-agent');
    expect(document.querySelectorAll<HTMLElement>('.sx-ext-env-row')).toHaveLength(1);
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(2));
    expect((conn.opCalls[1] as { entry: { env?: Record<string, string> } }).entry.env).toEqual({ FOO: 'bar' });
  });
});

describe('ExternalAgentsPane 编辑弹窗', () => {
  it('类型锁定:预置条目回显预置名且不可改;approval 下拉 i18n 双语 询问|拒绝|允许;保存 op 形状', async () => {
    const conn = connOf(viewOf([entryOf({ id: 'claude-work', name: 'Claude Code', command: 'claude', args: ['-p'], dialect: 'claude-stream-json' })]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Claude Code');
    fireEvent.click(screen.getByLabelText('编辑 Claude Code'));
    await screen.findByText('编辑 claude-work');
    // 类型锁定(编辑不可更改,2026-12-19 用户裁定):disabled Select 回显预置名
    const typeSelect = screen.getByLabelText('类型');
    expect((typeSelect as HTMLButtonElement).disabled).toBe(true);
    expect(typeSelect.textContent).toBe('Claude Code'); // 类型回显=预置名
    // approval 下拉 i18n 双语闭集
    fireEvent.click(screen.getByLabelText('审批'));
    expect(screen.getByRole('option', { name: '询问' })).toBeDefined();
    expect(screen.getByRole('option', { name: '拒绝' })).toBeDefined();
    expect(screen.getByRole('option', { name: '允许' })).toBeDefined();
    fireEvent.click(screen.getByRole('option', { name: '拒绝' }));
    // dialect 无独立字段面(预置条目方言单一真源在预置表);高级折叠退役
    expect(screen.queryByLabelText('方言')).toBeNull();
    expect(screen.queryByText('高级')).toBeNull();
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      id: 'claude-work',
      entry: { preset: 'claude-code', name: 'Claude Code', command: 'claude', args: ['-p'], approval: 'deny' },
    }]));
  });

  it('custom 条目:类型恒「自定义」锁定不可切预置;dialect 四值闭集普通字段位;选 acp → entry 携 dialect', async () => {
    const conn = connOf(viewOf([]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('尚未配置外置智能体');
    fireEvent.click(screen.getByLabelText('自定义外置智能体'));
    await screen.findByText('新增外置智能体');
    // 类型恒「自定义」锁定（不支持弹窗切预置——预置实例走快速添加行,2026-12-19 用户裁定）;
    // 高级折叠退役（dialect 普通字段位,probeArgs 字段退役）
    const typeBtn = screen.getByLabelText('类型') as HTMLButtonElement;
    expect(typeBtn.disabled).toBe(true);
    expect(typeBtn.textContent).toBe('自定义');
    expect(screen.queryByText('高级')).toBeNull();
    fireEvent.click(screen.getByLabelText('方言'));
    for (const v of ['text', 'claude-stream-json', 'codex-jsonl', 'acp']) {
      expect(screen.getByRole('option', { name: v })).toBeDefined();
    }
    fireEvent.click(screen.getByRole('option', { name: 'acp' }));
    const idInput = screen.getByLabelText('标识') as HTMLInputElement;
    expect(idInput.value).toMatch(/^custom-[0-9a-f]{8}$/);
    fireEvent.change(screen.getByLabelText('命令'), { target: { value: 'myagent-acp' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(1));
    expect((conn.opCalls[0] as { entry: { dialect: string } }).entry.dialect).toBe('acp');
  });

  it('编辑已有条目:id 锁定;保存 op:update(entry 补丁形状)', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('编辑 Codex'));
    await screen.findByText('编辑 codex');
    const idInput = screen.getByLabelText('标识') as HTMLInputElement;
    expect(idInput.value).toBe('codex');
    expect(idInput.readOnly).toBe(true); // 编辑态 id 锁定
    fireEvent.click(screen.getByLabelText('审批'));
    fireEvent.click(screen.getByRole('option', { name: '允许' }));
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'update',
      id: 'codex',
      // 类型锁定后 preset 键随更新重发(整写面单源——preset 条目恒携,spec §3.3)
      entry: { preset: 'codex', name: 'Codex', command: 'codex', args: ['exec', '--json', '-'], approval: 'allow' },
    }]));
  });
});

describe('ExternalAgentsPane 探测与开关', () => {
  it('探测钮:调 probeExternalAgent,状态持久化跨 refreshTick 重拉/重渲染保持零重探测;开关翻面调 setEnabled op;无保存回执', async () => {
    const conn = connOf(viewOf([entryOf()]), { probeById: { codex: { status: 'ok', version: 'codex 1.2.3' } } });
    const { container, rerender, unmount } = render(<ExternalAgentsPane conn={conn} refreshTick={0} />);
    await screen.findByText('Codex');
    expect(container.querySelector('.sx-api-dot.present')).toBeNull(); // 未探测:灰点(无 ok)
    fireEvent.click(screen.getByLabelText('测试 Codex'));
    await waitFor(() => expect(conn.probeCalls).toEqual(['codex']));
    expect(container.querySelector('.sx-api-dot.present')).not.toBeNull();
    // 缓存:refreshTick 变化重拉(settings 二调),探测零重发、状态点仍在
    rerender(<ExternalAgentsPane conn={conn} refreshTick={1} />);
    await waitFor(() => expect(conn.stats.settings).toBe(2));
    expect(conn.probeCalls).toEqual(['codex']);
    expect(container.querySelector('.sx-api-dot.present')).not.toBeNull();
    // 持久化:卸载重挂(全新 pane 实例,注册表回灌)→ 状态点保持,零重探测
    unmount();
    const fresh = render(<ExternalAgentsPane conn={conn} refreshTick={2} />);
    await screen.findByText('Codex');
    expect(conn.probeCalls).toEqual(['codex']); // 零重探测
    expect(fresh.container.querySelector('.sx-api-dot.present')).not.toBeNull();
    // 开关翻面 → setEnabled op → 零回执行(生效告知由 DriftDetector 尾追承载,GUI 不重复)
    fireEvent.click(screen.getByRole('switch', { name: '启用 Codex' }));
    await waitFor(() => expect(conn.opCalls).toEqual([{ op: 'setEnabled', id: 'codex', enabled: false }]));
    expect(screen.queryByText('下个轮次生效')).toBeNull();
  });

  it('删除两段确认 → remove op', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('删除 Codex')); // 两段式:首击武装
    fireEvent.click(screen.getByLabelText('删除 Codex')); // 再击确认
    await waitFor(() => expect(conn.opCalls).toEqual([{ op: 'remove', id: 'codex' }]));
  });
});

describe('ExternalAgentsPane 空态', () => {
  it('EmptyState 一句话 + 快速添加行在座', async () => {
    const conn = connOf(viewOf([]));
    const { container } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('尚未配置外置智能体');
    expect(screen.getByLabelText('添加 Codex')).toBeDefined();
    expect(screen.getByLabelText('自定义外置智能体')).toBeDefined();
    expect(container.querySelectorAll('ul.sx-rc-list > li')).toHaveLength(0);
  });
});

/* ---------- ACP Registry 弹窗（P5 Task 12;Task 15 初始化钮+行内 probe 回执）：工具栏钮 → 弹窗列 registry → 初始化 → 行内回执+pane 重拉 ---------- */

/** registry fixture（GET /settings/external-agents/registry 行形——npx/uvx/binary 三 kind 代表） */
function registryAgents(): AcpRegistryAgentView[] {
  return [
    { id: 'reg-npx', name: 'Reg Npx', version: '1.2.3', description: 'npx form agent', installKind: 'npx' },
    { id: 'reg-uvx', name: 'Reg Uvx', description: 'uvx form agent', installKind: 'uvx' },
    { id: 'reg-bin', name: 'Reg Bin', version: '9.9.9', installKind: 'binary' },
  ];
}

describe('ExternalAgentsPane ACP Registry 弹窗', () => {
  it('工具栏钮 → 弹窗列三形全行(npx/uvx/binary 均带初始化钮——T14 binary 闸已废)+version/description 回显;初始化成功 → 弹窗不关+行内 ok 回执+pane 重拉', async () => {
    const conn = connOf(viewOf([]), { registry: registryAgents() });
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('尚未配置外置智能体');
    fireEvent.click(screen.getByLabelText('从 ACP Registry 添加'));
    // 行=三形全在座(binary 形 T14 起可装——installKind 缺席行仍滤),版本/描述回显
    expect(await screen.findByText('Reg Npx')).toBeDefined();
    expect(screen.getByText('Reg Uvx')).toBeDefined();
    expect(screen.getByText('Reg Bin')).toBeDefined();
    expect(screen.getByText('1.2.3')).toBeDefined();
    expect(screen.getByText('npx form agent')).toBeDefined();
    // 逐行「初始化」钮三形全在座(主动初始化=安装+首跑预热/验活一键);旧「安装」钮退役
    expect(screen.getByLabelText('初始化 Reg Npx')).toBeDefined();
    expect(screen.getByLabelText('初始化 Reg Uvx')).toBeDefined();
    expect(screen.getByLabelText('初始化 Reg Bin')).toBeDefined();
    expect(screen.queryByLabelText('安装 Reg Npx')).toBeNull();
    fireEvent.click(screen.getByLabelText('初始化 Reg Npx'));
    await waitFor(() => expect(conn.installCalls).toEqual(['reg-npx']));
    // 成功 → 弹窗不关(Task 15:行内回执承载初始化结果)+行内 ok 回执行+pane 清单重拉
    expect(await screen.findByText('已初始化，可派发')).toBeDefined();
    expect(screen.getByText('Reg Npx')).toBeDefined();
    expect(conn.stats.settings).toBeGreaterThanOrEqual(2);
  });

  it('初始化回执 warn 态:probe handshake_failed → 行内警示行携 status+detail+loginHint(登录指引),ok 文案不在座', async () => {
    const conn = connOf(viewOf([]), {
      registry: registryAgents(),
      installResult: { ok: true, id: 'reg-npx', probe: { status: 'handshake_failed', detail: 'exited before response', loginHint: 'run codex login to authenticate' } },
    });
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('尚未配置外置智能体');
    fireEvent.click(screen.getByLabelText('从 ACP Registry 添加'));
    await screen.findByText('Reg Npx');
    fireEvent.click(screen.getByLabelText('初始化 Reg Npx'));
    // probe 信息性:安装成功但验活未过 → 行内警示行(状态+detail+登录指引),非错误横幅
    expect(await screen.findByText(/初始化检查未通过/)).toBeDefined();
    expect(screen.getByText(/handshake_failed/)).toBeDefined();
    expect(screen.getByText(/exited before response/)).toBeDefined();
    expect(screen.getByText(/run codex login to authenticate/)).toBeDefined();
    expect(screen.queryByText('已初始化，可派发')).toBeNull();
    expect(conn.stats.settings).toBeGreaterThanOrEqual(2); // 安装面仍成功,pane 重拉不受 probe 拖累
  });

  it('初始化失败(409 duplicate):错误横幅落弹窗行内,弹窗不关可重试', async () => {
    const conn = connOf(viewOf([]), { registry: registryAgents(), opReject: new Error('duplicate external agent id') });
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('尚未配置外置智能体');
    fireEvent.click(screen.getByLabelText('从 ACP Registry 添加'));
    await screen.findByText('Reg Npx');
    fireEvent.click(screen.getByLabelText('初始化 Reg Npx'));
    expect(await screen.findByText('duplicate external agent id')).toBeDefined();
    expect(screen.getByText('Reg Npx')).toBeDefined(); // 弹窗不关
    expect(screen.getByLabelText('初始化 Reg Npx')).toBeDefined(); // 可重试
    expect(screen.queryByText(/初始化检查未通过/)).toBeNull(); // 失败面无回执行
  });

  it('registry 取数失败:错误横幅落弹窗(行不渲染)', async () => {
    const conn = connOf(viewOf([]), { registryFail: new Error('acp registry fetch failed: HTTP 503') });
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('尚未配置外置智能体');
    fireEvent.click(screen.getByLabelText('从 ACP Registry 添加'));
    expect(await screen.findByText('acp registry fetch failed: HTTP 503')).toBeDefined();
    expect(screen.queryByText('Reg Npx')).toBeNull();
  });
});
