import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PromptsPane } from '../PromptsPane';
import type { PromptsPaneConn } from '../PromptsPane';
import type { PromptsListView, PromptView } from '../../connection-types';

/**
 * 提示词策略面板桩测（2026-12-14 动态提示词槽位 spec §7，Task 19）：四槽清单渲染+状态徽章
 * 推导（当前 scope 命中 → global 按 mode 分追加/替换、project=项目覆盖；无命中回落全局层、
 * 再无=内置默认）、编辑器装载（缺档=builtin 回显 / 在档=frontmatter 原文且 mode chip 禁用）、
 * 保存 PUT 携 mode+content 原文（daemon 双分支组装）、基于默认改写预填（builtin+replace）、
 * 恢复默认 DELETE+toast、「在会话中定制」上抛。数据面全桩不出网；测试基准语言钉 en（test-setup）。
 */

const BUILTIN = 'BUILTIN BODY';

/** 清单桩（registry 序 4 员；overrides 层序 global→project） */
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

const rowOf = (title: string): HTMLElement => screen.getByText(title).closest('.sx-card') as HTMLElement;

/** 清单落定等待单点：rowOf 前置（清单拉取是微任务异步面） */
async function awaitRows(): Promise<void> {
  await screen.findByText('Memory extraction');
}

describe('PromptsPane(提示词策略,上下文与记忆组)', () => {
  it('清单:四槽全列(registry 序)+状态徽章按当前 scope 推导', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await screen.findByText('Memory extraction');
    expect(screen.getByText('Memory consolidation')).toBeDefined();
    expect(screen.getByText('Skill distillation')).toBeDefined();
    expect(screen.getByText('Compaction summary')).toBeDefined();
    // 徽章:无覆盖=内置默认;仅全局覆盖(项目无)=全局追加(生效层);项目覆盖在座=项目覆盖
    expect(within(rowOf('Memory extraction')).getByText('Built-in default')).toBeDefined();
    expect(within(rowOf('Memory consolidation')).getByText('Global append')).toBeDefined();
    expect(within(rowOf('Skill distillation')).getByText('Project override')).toBeDefined();
    expect(within(rowOf('Compaction summary')).getByText('Built-in default')).toBeDefined();
    // 清单拉取:project scope 带 root
    expect(h.listCalls).toEqual(['/w/proj']);
    // 恢复默认钮:仅覆盖在座行渲染(project scope=learned-distill 一行)
    expect(within(rowOf('Skill distillation')).getByRole('button', { name: 'Restore default' })).toBeDefined();
    expect(within(rowOf('Memory extraction')).queryByRole('button', { name: 'Restore default' })).toBeNull();
  });

  it('作用域切换到全局:清单重拉(无 root)+徽章回落全局层(替换),恢复默认钮随覆盖面翻面', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await screen.findByText('Memory extraction');
    fireEvent.click(screen.getByRole('button', { name: 'Global' }));
    await waitFor(() => expect(h.listCalls.length).toBe(2));
    expect(h.listCalls[1]).toBeUndefined(); // global 省参(不留空串伪参)
    expect(within(rowOf('Skill distillation')).getByText('Global replace')).toBeDefined();
    expect(within(rowOf('Memory consolidation')).getByText('Global append')).toBeDefined();
    expect(within(rowOf('Memory consolidation')).getByRole('button', { name: 'Restore default' })).toBeDefined();
  });

  it('编辑(缺档):GET 携 scope+root,编辑器载入 builtin 回显+提示行,mode chip 可切', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Memory extraction')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe(BUILTIN));
    expect(h.getCalls).toEqual([['memory-extraction', 'project', '/w/proj']]);
    expect(screen.getByText('Built-in default shown below — saving writes an override file.')).toBeDefined();
    expect((screen.getByRole('button', { name: 'Append' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('编辑(在档):编辑器回覆盖原文(含 frontmatter),mode chip 禁用(frontmatter 生效,正文模式不介入)', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Skill distillation')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe('---\nmode: replace\n---\n\nOVERRIDE BODY\n'));
    expect((screen.getByRole('button', { name: 'Append' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Replace' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('基于默认改写在覆盖在座时恒可:frontmatter 原文被 builtin 裸文重灌,mode 翻 replace 复活(修1:预填钮不再被 frontmatter 禁用)', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Skill distillation')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe('---\nmode: replace\n---\n\nOVERRIDE BODY\n'));
    expect((screen.getByRole('button', { name: 'Rewrite from default' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite from default' }));
    expect(ta.value).toBe(BUILTIN); // builtin 裸文重灌(唯一非破坏的工厂默认查看路径)
    expect((screen.getByRole('button', { name: 'Replace' })).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('button', { name: 'Replace' }) as HTMLButtonElement).disabled).toBe(false); // frontmatter 条件随重灌解除
    fireEvent.change(ta, { target: { value: 'REBUILT FROM DEFAULT' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.putCalls).toEqual([['learned-distill', { scope: 'project', root: '/w/proj', mode: 'replace', content: 'REBUILT FROM DEFAULT' }]]),
    );
  });

  it('保存:PUT 收 [id, {scope, root, mode, content=编辑器原文}](裸正文分支,mode 随 chip)', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Memory extraction')).getByRole('button', { name: 'Edit' }));
    const ta = await screen.findByLabelText('prompts editor');
    await waitFor(() => expect(ta as HTMLTextAreaElement).toBeTruthy());
    await waitFor(() => expect((ta as HTMLTextAreaElement).value).toBe(BUILTIN));
    fireEvent.change(ta, { target: { value: 'MY OWN STRATEGY' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.putCalls).toEqual([['memory-extraction', { scope: 'project', root: '/w/proj', mode: 'append', content: 'MY OWN STRATEGY' }]]),
    );
  });

  it('基于默认改写:编辑器重灌 builtin+mode 翻 replace,保存 PUT mode=replace', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Memory extraction')).getByRole('button', { name: 'Edit' }));
    const ta = (await screen.findByLabelText('prompts editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe(BUILTIN));
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite from default' }));
    expect(ta.value).toBe(BUILTIN);
    expect((screen.getByRole('button', { name: 'Replace' })).getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(ta, { target: { value: 'TWEAKED DEFAULT' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.putCalls).toEqual([['memory-extraction', { scope: 'project', root: '/w/proj', mode: 'replace', content: 'TWEAKED DEFAULT' }]]),
    );
  });

  it('恢复默认:DELETE 携 [id, {scope, root}]+toast 恢复语义', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} root="/w/proj" />);
    await awaitRows();
    fireEvent.click(within(rowOf('Skill distillation')).getByRole('button', { name: 'Restore default' }));
    await waitFor(() => expect(h.delCalls).toEqual([['learned-distill', { scope: 'project', root: '/w/proj' }]]));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Restored to built-in default'));
  });

  it('在会话中定制:行内钮上抛 onCreateInChat', async () => {
    const h = connOf();
    const onCreate = vi.fn();
    render(<PromptsPane conn={h.conn} root="/w/proj" onCreateInChat={onCreate} />);
    await awaitRows();
    fireEvent.click(within(rowOf('Memory extraction')).getByRole('button', { name: 'Customize in chat' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('无项目上下文(root 缺省):作用域钉全局,项目钮禁用,清单拉取省参', async () => {
    const h = connOf();
    render(<PromptsPane conn={h.conn} />);
    await screen.findByText('Memory extraction');
    expect(h.listCalls).toEqual([undefined]);
    expect((screen.getByRole('button', { name: 'Global' })).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('button', { name: 'Current project' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
