import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PromptsPane } from '../PromptsPane';
import type { PromptsPaneConn } from '../PromptsPane';
import type { PromptsListView, PromptView } from '../../connection-types';

/**
/**
 * 提示词策略面板桩测（动态提示词槽位 spec §7）：七槽清单渲染+工具栏三件套（ScopeSelect 作用域
 * 下拉/SearchBar 筛选/在会话中定制上抛）+ 恢复默认 DELETE+toast + 编辑弹窗（缺档=builtin 回显 /
 * 在档=frontmatter 原文）+ 保存 PUT 原文 verbatim（mode 恒 append）+ 保存成功收弹窗。
 * 数据面全桩不出网；测试基准语言钉 en（test-setup）。
 */

const BUILTIN = 'BUILTIN BODY';

/** 清单桩（registry 序 7 员；overrides 层序 global→project） */
const SLOT_ROWS: PromptsListView = [
  { id: 'memory-extraction', titleEn: 'Memory extraction', titleZh: '记忆提取策略', timing: 'call-time', overrides: [] },
  {
    id: 'memory-consolidation',
    titleEn: 'Memory consolidation',
    titleZh: '记忆整理策略',
    timing: 'call-time',
    overrides: [{ scope: 'global', path: '/h/prompts/memory-consolidation.md', mode: 'append' }],
  },
  {
    id: 'learned-distill',
    titleEn: 'Skill distillation',
    titleZh: '技能沉淀策略',
    timing: 'call-time',
    overrides: [
      { scope: 'global', path: '/h/prompts/learned-distill.md', mode: 'replace' },
      { scope: 'project', path: '/w/.sunshinex/prompts/learned-distill.md', mode: 'replace' },
    ],
  },
  { id: 'compaction', titleEn: 'Compaction summary', titleZh: '压缩摘要策略', timing: 'call-time', overrides: [] },
  { id: 'init-guide', titleEn: '/init writing norms', titleZh: '/init 写法策略', timing: 'call-time', overrides: [] },
  { id: 'scheduler-guide', titleEn: '/scheduler task guide', titleZh: '/scheduler 定时任务策略', timing: 'call-time', overrides: [] },
  { id: 'agent-team-guide', titleEn: '/agent-team team guide', titleZh: '/agent-team 建队策略', timing: 'call-time', overrides: [] },
  { id: 'swarm-guide', titleEn: '/swarm collaboration guide', titleZh: '/swarm 协作策略', timing: 'call-time', overrides: [] },
  { id: 'plan-doc', titleEn: 'Plan document structure', titleZh: '计划书结构策略', timing: 'chain-tail', overrides: [] },
  { id: 'sunx-strategy', titleEn: 'Sunx orchestration strategy', titleZh: 'Sunx 编排策略', timing: 'session-frozen', overrides: [] },
];

type GetFor = (id: string, scope: 'project' | 'global') => PromptView;

/** 缺省 GET 桩：清单 overrides 推导存在性；在档回原文（含 frontmatter），缺档空串+builtin */
const defaultGetFor: GetFor = (id, scope) => {
  const row = SLOT_ROWS.find((r) => r.id === id)!;
  const ov = row.overrides.find((o) => o.scope === scope);
  return {
    id,
    exists: ov !== undefined,
    path: ov?.path ?? `/builtin/${id}.md`,
    content: ov !== undefined ? `---\nmode: ${ov.mode}\n---\n\nOVERRIDE BODY\n` : '',
    mode: ov?.mode ?? 'append',
    builtin: BUILTIN,
  };
};

const connOf = (opts: { rows?: PromptsListView; getFor?: GetFor } = {}): {
  conn: PromptsPaneConn;
  listCalls: Array<string | undefined>;
  getCalls: Array<[string, 'project' | 'global', string | undefined]>;
  putCalls: Array<[string, { scope: 'project' | 'global'; root?: string; mode: string; content: string }]>;
  delCalls: Array<[string, { scope: 'project' | 'global'; root?: string }]>;
} => {
  const listCalls: Array<string | undefined> = [];
  const getCalls: Array<[string, 'project' | 'global', string | undefined]> = [];
  const putCalls: Array<[string, { scope: 'project' | 'global'; root?: string; mode: string; content: string }]> = [];
  const delCalls: Array<[string, { scope: 'project' | 'global'; root?: string }]> = [];
  const getFor = opts.getFor ?? defaultGetFor;
  return {
    conn: {
      promptsList(root) {
        listCalls.push(root);
        return Promise.resolve(opts.rows ?? SLOT_ROWS);
      },
      promptGet(id, scope, root) {
        getCalls.push([id, scope, root]);
        return Promise.resolve(getFor(id, scope));
      },
      promptPut(id, body) {
        putCalls.push([id, body]);
        return Promise.resolve();
      },
      promptDelete(id, body) {
        delCalls.push([id, body]);
        return Promise.resolve();
      },
    },
    listCalls,
    getCalls,
    putCalls,
    delCalls,
  };
};

const rowOf = (title: string): HTMLElement => screen.getByText(title).closest('li.sx-rc') as HTMLElement;

/** 清单落定等待单点：rowOf 前置（清单拉取是微任务异步面） */
async function awaitRows(): Promise<void> {
  await screen.findByText('Memory extraction');
}

/** 作用域下拉开合单点：trigger 钮（aria-label=Settings scope）点击弹出 listbox 选项 */
const openScopeSelect = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Settings scope' }));
};

describe('PromptsPane(提示词策略,上下文与记忆组)', () => {
  it('清单:七槽全列(registry 序)+工具栏三件套;恢复默认钮仅覆盖在座渲染(状态徽章退役)', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await screen.findByText('Memory extraction');
    expect(screen.getByText('Memory consolidation')).toBeDefined();
    expect(screen.getByText('Skill distillation')).toBeDefined();
    expect(screen.getByText('Compaction summary')).toBeDefined();
    expect(screen.getByText('/init writing norms')).toBeDefined();
    expect(screen.getByText('Plan document structure')).toBeDefined();
    expect(screen.getByText('Sunx orchestration strategy')).toBeDefined();
    // 工具栏三件套:作用域下拉+筛选(在会话中定制钮未接线不渲染——见专项用例);无新增钮(不可增删)
    expect(screen.getByRole('button', { name: 'Settings scope' })).toBeDefined();
    expect(screen.getByRole('textbox', { name: 'Search' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Customize in chat' })).toBeNull();
    // 槽位一行说明(SLOT_DESC id 键映射;全十槽含任务配方三槽)
    expect(within(rowOf('Memory extraction')).getByText('Picks out user preferences, project facts and lessons worth remembering from a conversation.')).toBeDefined();
    expect(within(rowOf('Memory consolidation')).getByText('Merges and tidies existing memories, removing duplicates and outdated entries.')).toBeDefined();
    expect(within(rowOf('Skill distillation')).getByText('Turns repeatable ways of working into reusable skills.')).toBeDefined();
    expect(within(rowOf('Compaction summary')).getByText('Summarizes earlier parts of a long conversation into a clear brief.')).toBeDefined();
    expect(within(rowOf('/init writing norms')).getByText('Analyzes the project and writes a project guide for future collaboration.')).toBeDefined();
    expect(within(rowOf('/scheduler task guide')).getByText('Turns a scheduling request into a clear task that can run on its own when the time comes.')).toBeDefined();
    expect(within(rowOf('/agent-team team guide')).getByText('Chooses whether to reuse or create a team and lays out roles and tasks clearly.')).toBeDefined();
    expect(within(rowOf('/swarm collaboration guide')).getByText('Splits work into pieces that can run in parallel, coordinates members and combines the results.')).toBeDefined();
    expect(within(rowOf('Plan document structure')).getByText('Describes what the plan document should cover when proposing a plan in plan mode.')).toBeDefined();
    expect(within(rowOf('Sunx orchestration strategy')).getByText('Decides how Sunx splits the work, when to ask you, and otherwise proceeds on its own.')).toBeDefined();
    // 恢复默认钮:仅覆盖在座行渲染(project scope=learned-distill 一行)
    expect(within(rowOf('Skill distillation')).getByRole('button', { name: 'Restore default' })).toBeDefined();
    expect(within(rowOf('Memory extraction')).queryByRole('button', { name: 'Restore default' })).toBeNull();
    // 清单拉取:project scope 带 root
    expect(h.listCalls).toEqual(['/w/proj']);
  });

  it('工具栏作用域下拉上抛 onScopeChange;受控切全局后清单重拉(无 root)+恢复默认钮随覆盖面翻面', async () => {
    const h = connOf();
    const onScopeChange = vi.fn();
    const { rerender } = render(<PromptsPane conn={h.conn} root="/w/proj" scope="project" onScopeChange={onScopeChange} />);
    await screen.findByText('Memory extraction');
    openScopeSelect();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Global' }));
    expect(onScopeChange).toHaveBeenCalledWith('');
    // 壳换发 scope(目标选择器状态留壳层)→ 清单重拉 global 省参(不留空串伪参)
    rerender(<PromptsPane conn={h.conn} root="/w/proj" scope="global" onScopeChange={onScopeChange} />);
    await waitFor(() => expect(h.listCalls.length).toBe(2));
    expect(h.listCalls[1]).toBeUndefined();
    expect(within(rowOf('Skill distillation')).getByRole('button', { name: 'Restore default' })).toBeDefined();
    expect(within(rowOf('Memory consolidation')).getByRole('button', { name: 'Restore default' })).toBeDefined();
    expect(within(rowOf('Memory extraction')).queryByRole('button', { name: 'Restore default' })).toBeNull();
  });

  it('筛选词过滤行(标题/槽位 id 包含,大小写不敏感)', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'compaction' } });
    await waitFor(() => expect(screen.queryByText('Memory extraction')).toBeNull());
    expect(screen.getByText('Compaction summary')).toBeDefined();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'consolidation' } });
    await waitFor(() => expect(screen.getByText('Memory consolidation')).toBeDefined());
    expect(screen.queryByText('Compaction summary')).toBeNull();
  });

  it('编辑(缺档):弹窗开,GET 携 scope+root,编辑器载入 builtin 回显', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Memory extraction')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe(BUILTIN));
    expect(h.getCalls).toEqual([['memory-extraction', 'project', '/w/proj']]);
  });

  it('编辑(在档):编辑器回覆盖原文(含 frontmatter),保存 verbatim 走 daemon raw 分支(mode 分段退役)', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Skill distillation')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe('---\nmode: replace\n---\n\nOVERRIDE BODY\n'));
    expect(screen.queryByRole('button', { name: 'Append' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rewrite from default' })).toBeNull();
  });

  it('保存:PUT 收 [id, {scope, root, mode=append, content=编辑器原文}],成功即收弹窗', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Memory extraction')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe(BUILTIN));
    fireEvent.change(ta, { target: { value: 'MY OWN STRATEGY' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.putCalls).toEqual([['memory-extraction', { scope: 'project', root: '/w/proj', mode: 'append', content: 'MY OWN STRATEGY' }]]),
    );
    await waitFor(() => expect(screen.queryByLabelText('prompts editor')).toBeNull());
  });

  it('重新读取:弹窗内弃改回磁盘现值', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Memory extraction')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe(BUILTIN));
    fireEvent.change(ta, { target: { value: 'DIRTY EDIT' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Reload' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect((screen.getByLabelText('prompts editor') as HTMLTextAreaElement).value).toBe(BUILTIN));
    expect(h.putCalls).toEqual([]);
  });

  it('恢复默认:DELETE 携 [id, {scope, root}]+toast 恢复语义', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Skill distillation')).getByRole('button', { name: 'Restore default' }));
    await waitFor(() => expect(h.delCalls).toEqual([['learned-distill', { scope: 'project', root: '/w/proj' }]]));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Restored to built-in default'));
  });

  it('在会话中定制:工具栏钮上抛 onCreateInChat', async () => {
    const h = connOf();
    const onCreate = vi.fn();
    render(<PromptsPane conn={h.conn} root="/w/proj" onCreateInChat={onCreate} />);
    await awaitRows();
    fireEvent.click(screen.getByRole('button', { name: 'Customize in chat' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('无项目上下文(root 缺省):作用域钉全局,下拉仅全局一项,清单拉取省参', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} />);
    await screen.findByText('Memory extraction');
    expect(h.listCalls).toEqual([undefined]);
    openScopeSelect();
    expect(screen.getByRole('menuitem', { name: 'Global' })).toBeDefined();
    expect(screen.queryByRole('option', { name: 'proj' })).toBeNull();
  });
});
