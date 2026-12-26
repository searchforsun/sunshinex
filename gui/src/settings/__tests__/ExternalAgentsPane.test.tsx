import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { ExternalAgentsPane, PROBE_STORE } from '../ExternalAgentsPane';
import type { ExternalAgentsPaneConn } from '../ExternalAgentsPane';
import type { Connection } from '../../connection';
import type { ExternalAgentEntryView, ExternalAgentProbeView, SettingsView } from '../../connection-types';
import { EXTERNAL_AGENT_PRESETS } from '../../../../src/config/external-agents';

/**
 * ExternalAgentsPane 直测(外置智能体设置页,plan Task 12 五场景 + 2026-12-19 截图评审七改+
 * 探测三改):conn 全桩零真出站。判别力:①卡片渲染(原厂 logo/行1=名+description/行2=状态点+命令
 * 持久化状态点(sx-mcp-dot)+命令行(跟随 UI 字族),零「详情」折叠钮;probe 结果走项目三档 toast 不落卡内;
 * 开关置卡头最右;probe 失败态点 err 而非行替换);②快速添加行(server presets 全 20 家一字排开——
 * svg/同族别名/Bot+名(tip=登录提示)三形态,点一下建 {id:presetId,preset};id 已存在自动随机后缀
 * codex-<8hex>;Custom 入口 id 预填 custom-<8hex>);
 * ③编辑弹窗(类型锁定不可改——预置回显预置名/custom 恒自定义;id 编辑锁定;approval 下拉 i18n
 * 双语 询问|拒绝|允许;dialect 仅 custom 普通字段位,高级折叠退役;保存 op 形状);④探测钮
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
  it('server presets 全 20 家一字排开(无 logo 预置 Bot+名/别名预置同族 svg),点一下建 {id:presetId,preset};id 已存在自动随机后缀 codex-<8hex>;Custom 入口 id 预填 custom-<8hex>', async () => {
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
    // 无 logo 预置点一下建 {id:gemini-<8hex>,preset:'gemini'}
    fireEvent.click(screen.getByLabelText('添加 Gemini CLI'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(1));
    expect(conn.opCalls[0]!.op).toBe('add');
    expect(conn.opCalls[0]!.id).toMatch(/^gemini-[0-9a-f]{8}$/);
    expect((conn.opCalls[0] as { entry: { preset: string } }).entry.preset).toBe('gemini');
    // 已有 'codex' 条目 → 再点 codex logo 建 codex-<4hex 随机>(2026-12-19 裁定「标识跟上随机字符串」)
    fireEvent.click(screen.getByLabelText('添加 Codex'));
    await waitFor(() => expect(conn.opCalls).toHaveLength(2));
    expect(conn.opCalls[1]!.op).toBe('add');
    expect(conn.opCalls[1]!.id).toMatch(/^codex-[0-9a-f]{8}$/);
    expect((conn.opCalls[1] as { entry: { preset: string } }).entry.preset).toBe('codex');
    // Custom → 全字段弹窗,id 预填 custom-<8hex>
    fireEvent.click(screen.getByLabelText('自定义外置智能体'));
    await screen.findByText('新增外置智能体');
    const idInput = screen.getByLabelText('标识') as HTMLInputElement;
    expect(idInput.value).toMatch(/^custom-[0-9a-f]{8}$/);
    expect(screen.getByLabelText('命令')).toBeDefined();
    expect(screen.getByLabelText('参数')).toBeDefined();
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
