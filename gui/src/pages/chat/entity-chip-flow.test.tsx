/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import { buildMdComponents, keepUrl, MD_REHYPE_PLUGINS, MD_REMARK_PLUGINS } from './md-render';
import { FilePalette, renderMentionSpans, type AtEntityRow } from './mention';
import {
  ENTITY_DRAG_MIME,
  EntityOpenerContext,
  mintEntityToken,
  rebuildEntityTokens,
  registerSessionMetaHint,
  serializeEntityDrag,
  setEntityOpenHandler,
  setKnownSlashCommands,
  type EntityRef,
} from '../../components/entity-ref';
import { ComposerCard } from '../../composer/ComposerCard';
import { ComposerPlusPanel } from '../../composer/ComposerPlusPanel';
import { SubagentsTab } from '../../tabs/InsightTabs';
import type { Connection } from '../../connection';

afterEach(() => {
  cleanup();
});

describe('entity chip rendering & interactions', () => {
  it('renders session .jsonl paths, subagents, team members, teams, and bg commands as clickable chips in assistant markdown', () => {
    const opened: EntityRef[] = [];
    const openedFiles: string[] = [];
    const md = [
      '参考 [登录重构](session:sess_local1)，',
      '远程 [线上排查](remote:sess_rem1)，',
      'SUNX [总控](sunx:sess_sx1)，',
      '群聊 [研发群](group:grp_1)，',
      '通道 [飞书告警](channel:feishu:sess_ch1)，',
      '子智能体 [探索员](subagent:task_sub1)，',
      '团队成员 [开发](member:developer)，',
      '团队 [攻关队](team:team_1)，',
      '后台命令 [跑测试](bg:task_bg1)，',
      '团队任务 [修测试](board:t7)，',
      '原始记录 [sess_f58....jsonl](D:/MyWorkStation/sunshinex/projects/p/data/sessions/sess_raw1.jsonl) 与 [app.ts](./src/app.ts)。',
    ].join(' ');

    const { container } = render(
      <EntityOpenerContext.Provider value={(ref) => opened.push(ref)}>
        <ReactMarkdown
          remarkPlugins={MD_REMARK_PLUGINS}
          rehypePlugins={MD_REHYPE_PLUGINS}
          urlTransform={keepUrl}
          components={buildMdComponents((p) => openedFiles.push(p))}
        >
          {md}
        </ReactMarkdown>
      </EntityOpenerContext.Provider>,
    );

    const chips = container.querySelectorAll('.entity-link');
    expect(chips.length).toBe(10);
    // 2026-12-09 用户裁定「用户不关心 id,不需要 hover 显示」:实体芯片零悬浮信息(名称自明)
    for (const el of chips) expect(el.getAttribute('data-tip')).toBeNull();
    expect([...chips].map((el) => el.getAttribute('data-entity-kind'))).toEqual([
      'session',
      'remote',
      'sunx',
      'group',
      'channel',
      'subagent',
      'member',
      'team',
      'bg',
      'board',
    ]);

    for (const el of chips) fireEvent.click(el);
    expect(opened.map((r) => `${r.kind}:${r.id}`)).toEqual([
      'session:sess_local1',
      'remote:sess_rem1',
      'sunx:sess_sx1',
      'group:grp_1',
      'channel:sess_ch1',
      'subagent:task_sub1',
      'member:developer',
      'team:team_1',
      'bg:task_bg1',
      'board:t7',
    ]);

    // 普通文件（含会话 .jsonl 日志/转录——路径就是文件）仍走 onOpenFile，不被误拦截
    const fileChips = [...container.querySelectorAll('.file-link')].filter((el) => !el.classList.contains('entity-link'));
    expect(fileChips.length).toBe(2);
    for (const chip of fileChips) fireEvent.click(chip);
    expect(openedFiles).toEqual([
      'D:/MyWorkStation/sunshinex/projects/p/data/sessions/sess_raw1.jsonl',
      './src/app.ts',
    ]);
  });

  it('renders entity chips in user bubble and composer highlight with click navigation', () => {
    const clicked: EntityRef[] = [];
    const off = setEntityOpenHandler((ref) => clicked.push(ref));
    try {
      // 用户气泡：直接渲染展开后的 Markdown 链接（会话走协议;.jsonl 路径=文件）
      const { container: bubbleBox } = render(
        <div>{renderMentionSpans('请看 [排查会话](session:sess_u1) 和 [子任务](subagent:task_u2)')}</div>,
      );
      const bubbleChips = bubbleBox.querySelectorAll('.entity-link');
      expect(bubbleChips.length).toBe(2);
      fireEvent.click(bubbleChips[0]!);
      fireEvent.click(bubbleChips[1]!);
      expect(clicked.map((r) => `${r.kind}:${r.id}`)).toEqual(['session:sess_u1', 'subagent:task_u2']);

      // 输入框高亮层：渲染 ⟦   名称⟧ 为等宽 mask 图标芯片，支持点击跳转
      const ledger = new Map<string, EntityRef>();
      const tok = mintEntityToken(
        { kind: 'sunx', id: 'sess_sx9', label: '架构助手', file: 'C:/u/.sunshinex/sunx/sess_sx9/data/sessions/sess_sx9.jsonl' },
        '',
        ledger,
      );
      const { container: compBox } = render(
        <div className="sx-composer-highlight">{renderMentionSpans(`查看 ${tok}`, undefined, undefined, undefined, true, null, ledger)}</div>,
      );
      const chip = compBox.querySelector('.hn-entity-chip');
      expect(chip).not.toBeNull();
      expect(chip?.querySelector('.hn-ref-pad.ico-sunx')).not.toBeNull();
      fireEvent.click(chip!);
      expect(clicked.at(-1)).toMatchObject({ kind: 'sunx', id: 'sess_sx9' });
    } finally {
      off();
    }
  });

  it('handles entity drag-drop and pasted entity link folding in ComposerCard', () => {
    const dropped: EntityRef[] = [];
    const entityLedger = { current: new Map<string, EntityRef>() };
    let val = '';
    const onChange = vi.fn((next: string) => { val = next; });

    render(
      <ComposerCard
        label="test composer"
        value={val}
        placeholder=""
        onChange={onChange}
        onKeyDown={() => undefined}
        entityLedger={entityLedger}
        onDropEntity={(ref) => dropped.push(ref)}
      />,
    );
    const ta = screen.getByLabelText('test composer');

    // 1) 模拟从左侧菜单拖入会话
    const dragRef: EntityRef = {
      kind: 'session',
      id: 'sess_drag1',
      label: '拖入的会话',
      file: 'C:/u/.sunshinex/projects/p/data/sessions/sess_drag1.jsonl',
    };
    const dt = {
      types: [ENTITY_DRAG_MIME, 'text/plain'],
      files: [],
      getData: (type: string) => (type === ENTITY_DRAG_MIME ? serializeEntityDrag(dragRef) : ''),
    };
    fireEvent.dragOver(ta, { dataTransfer: dt });
    fireEvent.drop(ta, { dataTransfer: dt });
    expect(dropped).toEqual([dragRef]);

    // 2) 模拟粘贴实体 Markdown 链接 → 自动折叠为短 ⟦   名称⟧ chip 并登记账本
    fireEvent.paste(ta, {
      clipboardData: {
        files: [],
        getData: (type: string) =>
          type === 'text/plain' ? '参考 [粘贴会话](session:sess_p1)' : '',
      },
    });
    expect(onChange).toHaveBeenCalledWith('参考 ⟦   粘贴会话⟧');
    expect(entityLedger.current.get('⟦   粘贴会话⟧')).toMatchObject({
      kind: 'session',
      id: 'sess_p1',
    });

    // 3) 复制命令气泡的 `/status ...` 文本 → 在册命令反解析成 cmd chip（2026-12-10 用户实测）
    setKnownSlashCommands(['/status']);
    fireEvent.paste(ta, {
      clipboardData: {
        files: [],
        getData: (type: string) => (type === 'text/plain' ? '/status 1234' : ''),
      },
    });
    expect(onChange).toHaveBeenCalledWith('⟦   status⟧ 1234');
    expect([...entityLedger.current.values()].some((r) => r.kind === 'cmd' && r.id === 'status')).toBe(true);
    setKnownSlashCommands([]);
  });

  it('lists left-menu sessions and current-session entities in ComposerPlusPanel and inserts them', async () => {
    const picked: EntityRef[] = [];
    const conn = {
      commands: async () => ({ commands: [], descriptions: {}, supported: [] }),
      skillsGroups: async () => ({ groups: [] }),
      tree: async () => ({ entries: [] }),
      workspaces: async () => [
        { slug: 'app-1', root: 'D:/repo/app', mtime: 200, sessionCount: 2, name: 'App' },
      ],
      sessionsOf: async () => [
        { id: 'sess_cur', file: 'C:/u/.sunshinex/projects/app-1/data/sessions/sess_cur.jsonl', updatedAt: 300, title: '当前会话' },
        { id: 'sess_other', file: 'C:/u/.sunshinex/projects/app-1/data/sessions/sess_other.jsonl', updatedAt: 250, title: '历史讨论' },
      ],
      recentSessions: async () => [],
      sunxSessions: async () => [
        { id: 'sess_sx', file: 'C:/u/.sunshinex/sunx/sess_sx/data/sessions/sess_sx.jsonl', updatedAt: 280, title: '研发总控', kind: 'sunx' },
      ],
      sunxGroups: async () => [
        { id: 'grp_dev', name: '开发群', file: 'C:/u/.sunshinex/sunx-groups/grp_dev/room.jsonl', memberCount: 1 },
      ],
      channelSessions: async () => [
        { id: 'sess_ch', file: 'C:/u/.sunshinex/channels/im-feishu/data/sessions/sess_ch.jsonl', updatedAt: 260, title: '飞书反馈', channel: 'ch1', kind: 'channel' },
      ],
      settingsChannels: async () => ({ channels: [{ id: 'ch1', name: '飞书助手', platform: 'feishu' }] }),
    };

    render(
      <ComposerPlusPanel
        conn={conn}
        currentJournalId="sess_cur"
        bgCommands={[
          { kind: 'bg', id: 'task_cmd9', label: '运行测试' },
        ]}
        onInsert={() => undefined}
        onInsertEntity={(ref) => picked.push(ref)}
      />,
    );

    // 应排除当前会话 sess_cur，并列出其他会话与群聊
    await waitFor(() => expect(screen.getByText('研发总控')).toBeTruthy());
    expect(screen.queryByText('当前会话')).toBeNull();
    expect(screen.getByText('历史讨论')).toBeTruthy();
    expect(screen.getByText('飞书反馈')).toBeTruthy();
    expect(screen.getByText('开发群')).toBeTruthy();
    expect(screen.getByText('运行测试')).toBeTruthy();

    fireEvent.click(screen.getByText('历史讨论'));
    fireEvent.click(screen.getByText('飞书反馈'));
    fireEvent.click(screen.getByText('运行测试'));
    expect(picked).toEqual([
      {
        kind: 'session',
        id: 'sess_other',
        label: '历史讨论',
        file: 'C:/u/.sunshinex/projects/app-1/data/sessions/sess_other.jsonl',
        root: 'D:/repo/app',
      },
      {
        kind: 'channel',
        id: 'sess_ch',
        label: '飞书反馈',
        file: 'C:/u/.sunshinex/channels/im-feishu/data/sessions/sess_ch.jsonl',
        platform: 'feishu',
      },
      {
        kind: 'bg',
        id: 'task_cmd9',
        label: '运行测试',
      },
    ]);
  });

  it('highlights both sync and async rows in SubagentsTab on focus', () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    const { container } = render(
      <SubagentsTab
        conn={{ taskStop: () => Promise.resolve(), sessionInterrupt: () => Promise.resolve() } as unknown as Connection}
        sessionId="s1"
        rows={[
          { key: 'sync-key-1', name: '同步探索', origin: 'sync', status: 'done', ts: 100, endedAt: 200 },
          { key: 'task_async_1', name: '异步审查', origin: 'async', status: 'done', ts: 150, endedAt: 250 },
        ]}
        focus={{ id: '同步探索', nonce: 1 }}
      />,
    );
    const cards = container.querySelectorAll('.tb-card');
    expect(cards.length).toBe(2);
    expect(scrollSpy).toHaveBeenCalled();
    const highlighted = container.querySelector('.tb-card.jump-hl');
    expect(highlighted?.textContent).toContain('同步探索');
  });

  it('@ 面板团队任务分组(2026-12-09 用户裁定「@ 也把团队任务加进去,不然少了一个接线」):board 行渲染「团队任务」组头,点击回调实体行', () => {
    const rows: AtEntityRow[] = [
      { ref: { kind: 'board', id: 't7', label: '修测试' }, label: '修测试' },
      { ref: { kind: 'bg', id: 'task_cmd1', label: '跑构建' }, label: '跑构建' },
    ];
    const onPickEntity = vi.fn();
    const { container } = render(
      <FilePalette
        items={['src/a.ts']}
        active={0}
        onPick={() => undefined}
        onHover={() => undefined}
        entityRows={rows}
        onPickEntity={onPickEntity}
      />,
    );
    const heads = [...container.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent);
    expect(heads.length).toBe(3);
    expect(heads[0]).toMatch(/团队任务|Team tasks/);
    expect(heads[1]).toMatch(/后台命令|Background commands/);
    expect(heads[2]).toMatch(/文件|Files/);
    const entityRows = container.querySelectorAll('.file-palette-row');
    expect(entityRows.length).toBe(3);
    expect([...entityRows].map((el) => el.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']); // 全局游标落首行
    fireEvent.click(entityRows[0]!);
    expect(onPickEntity).toHaveBeenCalledWith(rows[0]);
  });
});

describe('实体链接原始协议字段不外露（自动链接/标签=目标）', () => {
  it('autolink 与 [target](target) 芯片显示回退名而非 session:/team: 原始字段', async () => {
    const { container } = render(
      <ReactMarkdown
        remarkPlugins={MD_REMARK_PLUGINS}
        rehypePlugins={MD_REHYPE_PLUGINS}
        urlTransform={keepUrl}
        components={buildMdComponents(() => undefined)}
      >
        {'<session:sess_auto1> <team:team_auto2> [skill:sunshinex:bro](skill:sunshinex:bro) <cmd:status>'}
      </ReactMarkdown>,
    );
    const chips = [...container.querySelectorAll('.entity-link')];
    expect(chips.length).toBe(4);
    const texts = chips.map((c) => c.textContent ?? '');
    expect(texts).toEqual(['sess_auto1', 'team_auto2', 'bro', 'status']);
    for (const t of texts) {
      expect(t).not.toContain('session:');
      expect(t).not.toContain('team:');
      expect(t).not.toContain('skill:');
      expect(t).not.toContain('cmd:');
      expect(t).not.toContain('sunshinex:');
    }
  });

  it('元信息标题存在时 autolink 优先用标题', () => {
    registerSessionMetaHint('sess_auto9', { title: '架构复盘' });
    const { container } = render(
      <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS} urlTransform={keepUrl} components={buildMdComponents(() => undefined)}>
        {'<session:sess_auto9>'}
      </ReactMarkdown>,
    );
    expect(container.querySelector('.entity-link')?.textContent).toBe('架构复盘');
  });
});

describe('实体链接原始协议字段不外露（自动链接/标签=目标）', () => {
  it('编辑回填 rebuildEntityTokens 对 [session:id](session:id) 落短名 token，不把原始协议字段当显示名', () => {
    const ledger = new Map<string, EntityRef>();
    const folded = rebuildEntityTokens('看 [session:sess_raw2](session:sess_raw2)', ledger);
    expect(folded).toContain('sess_raw2');
    expect(folded).not.toContain('session:');
    expect([...ledger.values()][0]).toMatchObject({ kind: 'session', id: 'sess_raw2' });
    expect([...ledger.values()][0]!.label).not.toContain('session:');
  });
});

describe('未知协议/原始目标标签不外露字段', () => {
  it('未知 scheme 链接显示标签;原始路径标签文件 chip 显示末段文件名', () => {
    const { container } = render(
      <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS} urlTransform={keepUrl} components={buildMdComponents(() => undefined)}>
        {'[查看节点](node:abc) 与 [D:/a/b.txt](D:/a/b.txt)'}
      </ReactMarkdown>,
    );
    const chips = [...container.querySelectorAll('.file-link')];
    expect(chips.map((c) => c.textContent)).toEqual(['查看节点', 'b.txt']);
    expect(container.textContent).not.toContain('node:abc');
  });

  it('标签=未知协议目标时也取末段名；用户气泡原始路径/协议标签不裸显', () => {
    const { container } = render(
      <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS} urlTransform={keepUrl} components={buildMdComponents(() => undefined)}>
        {'[node:xyz](node:xyz) [obsidian://open?vault=notes](obsidian://open?vault=notes)'}
      </ReactMarkdown>,
    );
    expect([...container.querySelectorAll('.file-link')].map((c) => c.textContent)).toEqual(['xyz', 'open']);
    expect(container.textContent).not.toContain('node:xyz');
    expect(container.textContent).not.toContain('obsidian:');
    const bubble = render(
      <div>{renderMentionSpans('[D:/a/my file.md](D:/a/my%20file.md) [foo:bar](foo:bar) [session:sess_raw](session:sess_raw)')}</div>,
    );
    const chips = [...bubble.container.querySelectorAll('.hn-mdlink, .entity-link')];
    expect(chips.map((c) => c.textContent)).toEqual(['my file.md', 'bar', 'sess_raw']);
    expect(bubble.container.textContent).not.toContain('foo:bar');
    expect(bubble.container.textContent).not.toContain('session:');
  });
});

describe('命令实体气泡/队列面图标芯片(2026-12-27 用户复裁定「系统命令 chip 渲染成图标」——纯文本态退役)', () => {
  // 服务端命令行落档 mdlink 形态与 ⟦token⟧ 队列/退回形态在气泡/队列面统一 EntityLinkChip 图标芯片
  // (⌘ 图标+名称);手打斜杠 token 臂同渲 14px 内联图标+词;输入框高亮层 cmd 实体=/ 字形透明占位+
  // 14px 绝对图标(去 / 渲染成图标);模型输出 md 芯片照旧
  it('mdlink 与 ⟦token⟧ 两形态均渲染图标芯片(⌘ 图标在座),气泡/队列两态同构', () => {
    const bubble = render(<div>{renderMentionSpans('[status](cmd:status)')}</div>);
    const chip = bubble.container.querySelector('.entity-link');
    expect(chip).not.toBeNull(); // 图标芯片(mdlink 臂直出芯片,兄弟节点)
    expect(chip?.querySelector('.entity-chip-ico')).not.toBeNull(); // ⌘ 图标(EntityChipIcon cmd)
    expect(chip?.textContent).toContain('status');
    const ledger = new Map<string, EntityRef>();
    const tok = mintEntityToken({ kind: 'cmd', id: 'status', label: 'status' }, '', ledger);
    const queued = render(<div>{renderMentionSpans(tok, undefined, undefined, undefined, false, null, ledger)}</div>);
    expect(queued.container.querySelector('.entity-link .entity-chip-ico')).not.toBeNull();
  });

  it('手打斜杠 token(带参)气泡=14px 内联图标+词;输入框=/ 字形透明占位+14px 绝对图标(去 / 渲染成图标)', () => {
    setKnownSlashCommands(['/goal', '/status'], []); // knownSlashKinds 注册(图标判型数据面)
    const bubble = render(<div>{renderMentionSpans('/goal 把 src 下所有 .ts 文件的行数统计写入报告')}</div>);
    const hn = bubble.container.querySelector('.hn-cmd');
    expect(hn).not.toBeNull();
    expect(hn?.querySelector('.hn-sym-ico svg')).not.toBeNull(); // 14px 内联图标
    expect(hn?.textContent).toContain('goal');
    const comp = render(
      <div className="sx-composer-highlight">{renderMentionSpans('/status 查看状态', undefined, undefined, undefined, true)}</div>,
    );
    const abs = comp.container.querySelector('.hn-cmd.hn-ico-abs');
    expect(abs).not.toBeNull();
    expect(abs?.querySelector('.hn-sym-t-abs')).not.toBeNull(); // / 字形透明占位保 advance
    expect(abs?.querySelector('.hn-sym-ico-abs svg')).not.toBeNull(); // 14px 绝对图标
  });

  it('模型输出 md(md-render 面)命令芯片照旧——图标芯片语言全消息面一致', () => {
    const modelMd = render(
      <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS} urlTransform={keepUrl} components={buildMdComponents(() => undefined)}>
        {'<cmd:status>'}
      </ReactMarkdown>,
    );
    expect(modelMd.container.querySelector('.entity-link')?.textContent).toBe('status');
  });
});
