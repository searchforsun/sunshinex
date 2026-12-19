import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { ExternalAgentsPane } from '../ExternalAgentsPane';
import type { ExternalAgentsPaneConn } from '../ExternalAgentsPane';
import type { Connection } from '../../connection';
import type { ExternalAgentEntryView, ExternalAgentProbeView, SettingsView } from '../../connection-types';
import { EXTERNAL_AGENT_PRESETS } from '../../../../src/config/external-agents';

/**
 * ExternalAgentsPane 直测(外置智能体设置页,plan Task 12 五场景 + 2026-12-19 截图评审七改):
 * conn 全桩零真出站。判别力:①卡片渲染(原厂 logo/名/·id/详情行内联=description+probe 状态点+
 * 命令行 mono,零「详情」折叠钮;开关置卡头最右;probe 失败态详情行整换 loginHint 错误条);
 * ②快速添加行(七家 logo 一字排开,点一下建 {id:presetId,preset};id 已存在自动后缀 -2 递进;
 *   Custom 入口开全字段弹窗);③编辑弹窗(preset 下拉预填 command/args 随 preset 带出;id 可改同
 *   preset 多实例、编辑态锁定;description 一行用途;approval 下拉 i18n 双语 询问|拒绝|允许;
 *   保存 op 形状);④探测钮(probeExternalAgent 调用与状态点刷新、缓存跨 refreshTick 重拉不重探测;
 *   enabled 开关翻面调 setEnabled op;无保存回执——2026-12-19 用户裁定);⑤空态(EmptyState 一句话 +
 *   快速添加行在座)。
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
    permissions: { merged: { deny: [], allow: [], additionalDirs: [] }, project: { deny: [], allow: [], additionalDirs: [] }, global: { deny: [], allow: [], additionalDirs: [] } },
    providers: { choices: [], apiKeyPresent: {}, warnings: [] },
    externalAgents: { entries, presets: Object.values(EXTERNAL_AGENT_PRESETS), warnings },
    warnings: [],
  };
}

/** conn 桩:三面调用记录(settings 首答 initial;putExternalAgentsOp 可编程拒;probe 按 id 可编程答——
 *  缺省 {status:'ok'}),opCalls/probeCalls/stats 随桩回传供断言(stats.settings 计数走对象——
 *  数字按值快照不随闭包增,数组按引用 push 即活) */
function connOf(initial: SettingsView, opts: { opReject?: Error; probeById?: Record<string, ExternalAgentProbeView> } = {}): ExternalAgentsPaneConn & {
  opCalls: ExtOpInput[];
  probeCalls: string[];
  stats: { settings: number };
} {
  const opCalls: ExtOpInput[] = [];
  const probeCalls: string[] = [];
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
  };
  return Object.assign(conn, { opCalls, probeCalls, stats });
}

beforeEach(() => {
  setLanguage('zh'); // 文案断言走中文面(VoicePane.test 同款)
});

describe('ExternalAgentsPane 卡片渲染', () => {
  it('卡片:原厂 logo(40px aria-hidden)/名/·id/详情行内联(description+命令行 mono+状态点)/开关置最右;零「详情」折叠钮;probe 失败态整行换 loginHint', async () => {
    const conn = connOf(viewOf([
      entryOf(),
      entryOf({ id: 'claude-work', name: 'Claude Code', command: 'claude', args: ['-p'], dialect: 'claude-stream-json', description: 'work account', loginHint: 'claude auth login' }),
    ]), {
      probeById: { codex: { status: 'ok', version: 'codex 1.2.3' }, 'claude-work': { status: 'handshake_failed', detail: 'exited before response' } },
    });
    const { container } = render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    expect(screen.getByText('· codex')).toBeDefined(); // 行1 副题=· id
    expect(screen.getByText('· claude-work')).toBeDefined();
    // 行2 详情内联:description 一句 + 命令行 mono(零「详情」折叠钮——2026-12-19 用户裁定)
    expect(screen.getByText('work account')).toBeDefined();
    expect(screen.getByText('codex exec --json -')).toBeDefined();
    expect(screen.getByText('claude -p')).toBeDefined();
    expect(screen.queryByText('详情')).toBeNull();
    // 卡位原厂 logo:内联 svg(暗色主题 currentColor 适配)、40px 盒、装饰位 aria-hidden 由外层 span 承担
    expect(container.querySelectorAll('.sx-rc-icon .sx-ext-logo svg')).toHaveLength(2);
    // 开关两枚置卡头最右(acts 簇之后),enabled 缺省 true
    const card = container.querySelector('ul.sx-rc-list > li')!;
    const children = Array.from(card.children).map((el) => el.className);
    expect(children[children.length - 1]).toContain('sx-switch'); // 开关=卡内最后一个元素(最右)
    const switches = screen.getAllByRole('switch').filter((el) => el.getAttribute('aria-label')!.startsWith('启用'));
    expect(switches).toHaveLength(2);
    expect((switches[0] as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    // 探测:codex ok → 状态点 ok 携版本 tip;claude-work 失败 → 详情行整换 loginHint 错误条(点不渲染)
    fireEvent.click(screen.getByLabelText('测试 Codex'));
    fireEvent.click(screen.getByLabelText('测试 Claude Code'));
    await screen.findByText('claude auth login');
    const okDot = container.querySelector('.sx-ext-dot.ok');
    expect(okDot).not.toBeNull();
    expect(okDot!.getAttribute('data-tip')).toContain('codex 1.2.3');
    expect(container.querySelector('.sx-ext-dot.fail')).toBeNull(); // 失败态整行替换,无 fail 点
    expect(screen.queryByText('claude -p')).toBeNull(); // 失败卡详情行被 loginHint 替换
  });

  it('搜索过滤:id/name/description 命中保留,其余卡收起', async () => {
    const conn = connOf(viewOf([entryOf(), entryOf({ id: 'claude-work', name: 'Claude Code', command: 'claude', args: ['-p'], dialect: 'claude-stream-json' })]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.change(screen.getByLabelText('搜索'), { target: { value: 'claude' } });
    await waitFor(() => expect(screen.queryByText('· codex')).toBeNull());
    expect(screen.getByText('· claude-work')).toBeDefined();
  });
});

describe('ExternalAgentsPane 快速添加行', () => {
  it('七家 logo 一字排开,点一下建 {id:presetId,preset};id 已存在自动后缀 -2 递进;Custom 入口开全字段弹窗', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    for (const name of ['Codex', 'Claude Code', 'OpenCode', 'DeepSeek Harness', 'Antigravity', 'Grok Build', 'GLM Agent']) {
      expect(screen.getByLabelText(`添加 ${name}`)).toBeDefined();
    }
    expect(screen.getByLabelText('自定义外置智能体')).toBeDefined();
    // 已有 'codex' 条目 → 再点 codex logo 建 codex-2(preset 键随 entry 下发,缺省展开属装载面)
    fireEvent.click(screen.getByLabelText('添加 Codex'));
    await waitFor(() => expect(conn.opCalls).toEqual([{ op: 'add', id: 'codex-2', entry: { preset: 'codex' } }]));
    // Custom → 全字段弹窗
    fireEvent.click(screen.getByLabelText('自定义外置智能体'));
    expect(await screen.findByText('新增外置智能体')).toBeDefined();
    expect(screen.getByLabelText('标识')).toBeDefined();
    expect(screen.getByLabelText('命令')).toBeDefined();
    expect(screen.getByLabelText('参数')).toBeDefined();
  });
});

describe('ExternalAgentsPane 编辑弹窗', () => {
  it('preset 下拉预填(command/args 随 preset 带出);id 可改(同 preset 多实例);description 一行用途;approval 下拉 i18n 双语 询问|拒绝|允许', async () => {
    const conn = connOf(viewOf([entryOf()]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('Codex');
    fireEvent.click(screen.getByLabelText('自定义外置智能体'));
    await screen.findByText('新增外置智能体');
    // 选 preset claude-code → command=claude 预填、args 随 preset 带出(每行一个)、id 默认 nextId('claude-code')
    fireEvent.click(screen.getByLabelText('预置'));
    fireEvent.click(screen.getByRole('option', { name: 'Claude Code' }));
    expect((screen.getByLabelText('命令') as HTMLInputElement).value).toBe('claude');
    expect((screen.getByLabelText('参数') as HTMLTextAreaElement).value).toBe('-p\n--output-format\nstream-json\n--verbose');
    expect((screen.getByLabelText('标识') as HTMLInputElement).value).toBe('claude-code');
    // id 可改(同 preset 多实例裁定)
    fireEvent.change(screen.getByLabelText('标识'), { target: { value: 'claude-work' } });
    fireEvent.change(screen.getByLabelText('描述'), { target: { value: 'work account' } });
    // approval 下拉 i18n 双语闭集(2026-12-19 用户裁定:选项走 t(),值闭集 ask|deny|allow 不变)
    fireEvent.click(screen.getByLabelText('审批'));
    expect(screen.getByRole('option', { name: '询问' })).toBeDefined();
    expect(screen.getByRole('option', { name: '拒绝' })).toBeDefined();
    expect(screen.getByRole('option', { name: '允许' })).toBeDefined();
    fireEvent.click(screen.getByRole('option', { name: '拒绝' }));
    // dialect Select 随 preset 选中隐藏（方言单一真源在预置表,GUI 不复刻）;高级折叠已退役
    expect(screen.queryByLabelText('方言')).toBeNull();
    expect(screen.queryByText('高级')).toBeNull();
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'add',
      id: 'claude-work',
      entry: { preset: 'claude-code', description: 'work account', command: 'claude', args: ['-p', '--output-format', 'stream-json', '--verbose'], approval: 'deny' },
    }]));
    const saved = conn.opCalls[0]!;
    expect(saved.entry).not.toHaveProperty('dialect'); // preset 条目零 dialect 键
  });

  it('custom 条目 dialect Select(custom 才开放,普通字段位,四值闭集):选 acp → add entry 携 dialect', async () => {
    const conn = connOf(viewOf([]));
    render(<ExternalAgentsPane conn={conn} />);
    await screen.findByText('尚未配置外置智能体');
    fireEvent.click(screen.getByLabelText('自定义外置智能体'));
    await screen.findByText('新增外置智能体');
    // custom 态（preset 未选）:dialect 普通字段位在座(高级折叠退役——2026-12-19 用户裁定),四值闭集
    expect(screen.queryByText('高级')).toBeNull();
    fireEvent.click(screen.getByLabelText('方言'));
    for (const v of ['text', 'claude-stream-json', 'codex-jsonl', 'acp']) {
      expect(screen.getByRole('option', { name: v })).toBeDefined();
    }
    fireEvent.click(screen.getByRole('option', { name: 'acp' }));
    fireEvent.change(screen.getByLabelText('标识'), { target: { value: 'myagent' } });
    fireEvent.change(screen.getByLabelText('命令'), { target: { value: 'myagent-acp' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(conn.opCalls).toEqual([{
      op: 'add',
      id: 'myagent',
      entry: { command: 'myagent-acp', dialect: 'acp', approval: 'ask' },
    }]));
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
      entry: { preset: 'codex', name: 'Codex', command: 'codex', args: ['exec', '--json', '-'], approval: 'allow' },
    }]));
  });
});

describe('ExternalAgentsPane 探测与开关', () => {
  it('探测钮:调 probeExternalAgent 刷新状态点,缓存跨 refreshTick 重拉不重探测;开关翻面调 setEnabled op;无保存回执(2026-12-19 裁定)', async () => {
    const conn = connOf(viewOf([entryOf()]), { probeById: { codex: { status: 'ok', version: 'codex 1.2.3' } } });
    const { container, rerender } = render(<ExternalAgentsPane conn={conn} refreshTick={0} />);
    await screen.findByText('Codex');
    expect(container.querySelector('.sx-ext-dot.ok')).toBeNull(); // 未知态:无点
    fireEvent.click(screen.getByLabelText('测试 Codex'));
    await waitFor(() => expect(conn.probeCalls).toEqual(['codex']));
    expect(container.querySelector('.sx-ext-dot.ok')).not.toBeNull();
    // 缓存:refreshTick 变化重拉(settings 二调),探测零重发、状态点仍在
    rerender(<ExternalAgentsPane conn={conn} refreshTick={1} />);
    await waitFor(() => expect(conn.stats.settings).toBe(2));
    expect(conn.probeCalls).toEqual(['codex']);
    expect(container.querySelector('.sx-ext-dot.ok')).not.toBeNull();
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
