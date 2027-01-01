import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { applyDeveloperMode } from '../developer-mode';
import { applyUsageStats } from '../usage-stats';
// mermaid 成功 stub(G14.122 起 zoom 钮受渲染成败门控——成功态才可开 lightbox):
// initialize/render 落定回 svg,走 onStatus(true) 正链
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(() => Promise.resolve({ svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' })),
  },
}));
// monaco 真渲染需要浏览器布局——jsdom 挂 stub(与 App.test 同款;G14.41 write 行 diff 面板)
vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  Editor: (props: { value?: string; language?: string }) => (
    <div className="mock-monaco-editor" data-language={props.language}>
      {props.value}
    </div>
  ),
  DiffEditor: (props: { original?: string; modified?: string }) => (
    <div className="mock-monaco-diff" data-original={props.original} data-modified={props.modified} />
  ),
}));
// P1 render-count 计数缝:highlightCode 是 ToolEntry exec 行体内每渲染必调的纯函数
// (ToolEntry.tsx:535 inline JSX),且 highlight.ts 零循环依赖——vi.mock 在此可靠生效。
// 被调用 ⇒ 行函数体真执行;memo 命中(任一层 bail-out)⇒ 计数不增。
// (不 mock ToolEntry 本身:ToolEntry→Chat→MessageList→ToolEntry 循环依赖使该 mock 静默失效)
vi.mock('../highlight', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../highlight')>();
  let calls = 0;
  return {
    ...mod,
    highlightCode: (code: string, filename?: string): string => {
      calls += 1;
      return mod.highlightCode(code, filename);
    },
    __calls: (): number => calls,
    __reset: (): void => { calls = 0; },
  };
});
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { setLanguage } from '../../src/i18n';
import { setExtAgentEntries } from '../ext-agent-logos';
import * as highlightMock from '../highlight';
import { Chat, expandFileRefs, rankFileHits, renderMentionSpans, tokenDeleteRange } from './Chat';
import type { ReactElement, ReactNode } from 'react';
import { mermaidCacheClear } from '../Mermaid';
import { SESSION_ARCHIVE_CHANGED_EVENT } from '../session-events';
import { DirOpenerContext } from './chat/md-render';
import type { ChatSink } from './Chat';
import type { Connection } from '../connection';
import type { SessionEvent } from '../../../src/types';
import { saveScrollPos } from './chat/scroll-mem';

/** P1 计数缝访问器:mock 工厂返回的 __calls/__reset 不在真实模块类型上,运行时经命名空间取 */
const hlCounters = highlightMock as unknown as { __calls(): number; __reset(): void };

/** G9-B3b 会话流 Codex 形:用户右胶囊(+hover 复制)/跨日居中日期分隔(DOM 契约:
 *  .entry-user>.user-bubble+.user-actions>.user-action[aria-label=Copy];.chat-day-sep[role=separator]) */

const sinkRef = { current: null as ChatSink | null };
/** 2026-11-17 模式派生默认(普通态=办公模式/简洁模式/用量统计关/终端关):本文件断言的是
 *  开发者档转录细节(展开体/折叠行/上下文圆环等),整文件以开发者模式装配,行为回到改造前基线 */
beforeEach(() => {
  localStorage.clear(); // 折叠备忘(sunshinex.run-fold.*)随会话持久——清掉防跨测试串态
  applyDeveloperMode(true);
  applyUsageStats(true); // 2026-11-17 缺省改关:本文件断言步数/tokens 面,显式开启
});
afterEach(() => {
  applyDeveloperMode(false);
  applyUsageStats(false);
});
const DAY1 = new Date(2026, 0, 10, 10).getTime();
const DAY2 = new Date(2026, 0, 11, 10).getTime();

type Seed = { seq: number; ts?: number; kind: 'user' | 'assistant' | 'run'; md?: string };

function connOf(messages: Seed[], status: 'idle' | 'running' = 'idle'): Connection {
  return {
    sessionSnapshot: () =>
      // P10:status 读内核游标——running 快照带 openRun 指向首条(视图 status 派生自游标)
      Promise.resolve({ messages, status, openRun: status === 'running' ? (messages[0]?.seq ?? 1) : -1, openSeg: -1, board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0 }),
    sessionSubmit: () => Promise.resolve(),
    sessionSteer: () => Promise.resolve(),
    sessionInterrupt: () => Promise.resolve(),
    deleteSession: () => Promise.resolve(),
    fetchDiff: () => Promise.resolve({ oldContent: '', newContent: '' }),
    replyApproval: () => Promise.resolve(),
    replyAsk: () => Promise.resolve(),
    sessionModel: () => Promise.resolve({ current: undefined, choices: [] }),
    setSessionModel: vi.fn(() => Promise.resolve()),
    setSessionMode: vi.fn(() => Promise.resolve()),
    cancelSteer: vi.fn(() => Promise.resolve()),
    runCommand: vi.fn(() => Promise.resolve()),
    commands: () => Promise.resolve({ commands: ['/status', '/compact', '/plan'], descriptions: { status: 's', compact: 'c', plan: 'p' }, supported: ['/status', '/compact'] }),
    skillsGroups: () => Promise.resolve({ groups: [] }), // / 面板技能引用行数据面(默认空;按测试覆写)
    sessionContext: () => Promise.resolve({ parts: [{ id: 'stable', tokens: 429, count: 1 }, { id: 'chain', tokens: 26, count: 3 }], chainByAction: [], total: 6577, window: 1_000_000, free: 993_423 }),
  } as unknown as Connection;
}

function mountChat(messages: Seed[]): void {
  render(<Chat conn={connOf(messages)} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
}

/** 播种落定:冲微任务使 sessionSnapshot 应答处理完毕(seeding 门开,后继 fire 直投 reducer) */
async function flushed(): Promise<void> {
  await act(async () => {});
}
/** rAF 可控 stub:记录调度数、回调入队手动 flush——归底 rAF 化(Task 4)后 jsdom 帧永不自走,
 *  断言赋值时机须显式排水;cancel 记入丢弃集供断言。restore() 还原原实现 */
function installRafStub(): { count: () => number; reset: () => void; drain: () => void; cancelled: () => number; restore: () => void } {
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;
  const queue: Array<() => void> = [];
  let scheduled = 0;
  let cancelledCount = 0;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    scheduled += 1;
    queue.push(() => cb(0));
    return scheduled;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (() => {
    cancelledCount += 1;
  }) as typeof cancelAnimationFrame;
  return {
    count: () => scheduled,
    reset: () => { scheduled = 0; }, // 计数清零(队列不动):滤除挂载期一次性 rAF(ChatRail settle 等),只量后续调度
    cancelled: () => cancelledCount,
    drain: () => {
      while (queue.length > 0) (queue.shift() as () => void)();
    },
    restore: () => {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCaf;
    },
  };
}
/** 投递本会话帧(seq 恒 1——页面不过滤 seq,连接层职责) */
let fireSeq = 0; // wire seq 单调递增(真实协议口径——按 seq 去重面要求逐帧递增,恒 1 会被幂等弃)
function fire(e: SessionEvent): void {
  fireSeq += 1;
  act(() => sinkRef.current!.on(e, fireSeq));
}

describe('Chat 会话流 Codex 形(B3b)', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      configurable: true,
    });
  });

  it('用户条目渲染右胶囊:entry-user 容器 + user-bubble 气泡 + 复制钮', async () => {
    mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
    expect((await screen.findAllByText('你好'))[0]).toBeTruthy(); // 标题回落同文——取首个(气泡)
    const entry = document.querySelector('.entry-user')!;
    expect(entry).toBeTruthy();
    expect(entry.querySelector('.user-bubble')).toBeTruthy();
    expect(entry.querySelector('button[aria-label="Copy"]')).toBeTruthy();
  });

  it('G14.156 tokenDeleteRange:token 内 Backspace/Delete 整删区间判定,明文不命中', () => {
    const text = '看一下 @src/a.ts:L30-L35 和 /plan 以及 @b';
    // 区间核算:@token=4..21,空格 21..24,/plan=24..29
    expect(tokenDeleteRange(text, 21, 'Backspace')).toEqual([4, 21]);   // 末位整删
    expect(tokenDeleteRange(text, 10, 'Backspace')).toEqual([4, 21]);   // 中间也整删
    expect(tokenDeleteRange(text, 4, 'Delete')).toEqual([4, 21]);       // 首位 Delete 整删
    expect(tokenDeleteRange(text, 2, 'Backspace')).toBeNull();          // 明文不命中
    expect(tokenDeleteRange(text, 26, 'Backspace')).toEqual([24, 29]);  // /plan 行中 skill token 同整删
    expect(tokenDeleteRange(text, 0, 'Delete')).toBeNull();             // 首位 Delete 无 token
  });

  it('G14.129 expandFileRefs:@相对路径 → [文件名](./相对) 标准格式;@文件名 经 resolve 解析,解析不到原样', () => {
    expect(expandFileRefs('看 @src/a.ts 和 @b', 'D:/ws/demo')).toBe('看 [a.ts](./src/a.ts) 和 @b');
    expect(expandFileRefs('看 @a.ts', 'D:/ws/demo', (n) => (n === 'a.ts' ? 'src/a.ts' : undefined))).toBe(
      '看 [a.ts](./src/a.ts)',
    ); // 选中记账/索引兜底解析
    expect(expandFileRefs('看 @missing.ts', 'D:/ws/demo', () => undefined)).toBe('看 @missing.ts');
    expect(expandFileRefs('无 root @src/a.ts 保持', undefined)).toBe('无 root @src/a.ts 保持');
    expect(expandFileRefs('看 @src/a.ts:L30-L35', 'D:/ws/demo')).toBe(
      '看 [a.ts L30-L35](./src/a.ts#L30-L35)',
    ); // G14.139 行锚:链接文本带行号,目标带 #L 锚
    expect(expandFileRefs('default @src/a.ts 保持', 'default')).toBe('default @src/a.ts 保持');
  });

  it('default/无根工作区:账本命中绝对路径(外部拖拽根外落账)照常展开,相对解析保持原样(2026-12-07 用户实测拖 topics 发给模型只是裸 @topics)', () => {
    // 外部拖拽(default 会话根外)→ dropRefsOf 落账绝对路径 → resolve 命中展开绝对链接
    const abs = 'C:/Users/demo/.sunshinex/projects/ws/data/memory/topics/';
    expect(expandFileRefs('看 @topics', 'default', (n) => (n === 'topics' ? abs : undefined))).toBe(
      `看 [topics](${abs.replace(/\/$/, '')}/)`,
    );
    // 无根(undefined)同口径
    expect(expandFileRefs('看 @topics', undefined, (n) => (n === 'topics' ? abs : undefined))).toBe(
      `看 [topics](${abs.replace(/\/$/, '')}/)`,
    );
    // 相对解析无根可依:保持原样(相对 ./ 链接 daemon 无从解析)
    expect(expandFileRefs('看 @topics', 'default', (n) => (n === 'topics' ? 'memory/topics/' : undefined))).toBe(
      '看 @topics',
    );
    // 带行锚形态同步展开
    expect(expandFileRefs('看 @a.ts:L30-L35', 'default', (n) => (n === 'a.ts' ? 'D:/ws/a.ts' : undefined))).toBe(
      '看 [a.ts L30-L35](D:/ws/a.ts#L30-L35)',
    );
  });

  it('目录引用展开:@src/ 尾斜杠标记 → href 保尾斜杠(黄目录渲染/Files 目录移交);resolve 命中带尾斜杠目录项同效', () => {
    // 全相对路径 + 尾斜杠(拖目录/面板选目录的直写形态)
    expect(expandFileRefs('看 @gui/src/ 结构', 'D:/ws/demo')).toBe('看 [src](./gui/src/) 结构');
    // 短写 @src/:经 resolve(选中记账/索引目录项)解析——解析不到原样保留(与文件短写同口径)
    expect(expandFileRefs('看 @src/ 结构', 'D:/ws/demo', (n) => (n === 'src' ? 'gui/src/' : undefined))).toBe(
      '看 [src](./gui/src/) 结构',
    );
    expect(expandFileRefs('看 @missing/ 保持', 'D:/ws/demo', () => undefined)).toBe('看 @missing/ 保持');
    // 文件引用行为不变(回归锚:无尾斜杠即原样文件链接)
    expect(expandFileRefs('看 @src/a.ts', 'D:/ws/demo')).toBe('看 [a.ts](./src/a.ts)');
    // 手打无斜杠短写,resolve 命中带标记目录项(尾斜杠内部标记)——同样目录 href(显示/插入无斜杠)
    expect(expandFileRefs('看 @src 结构', 'D:/ws/demo', (n) => (n === 'src' ? 'gui/src/' : undefined))).toBe(
      '看 [src](./gui/src/) 结构',
    );
    // 绝对路径目录/文件:href 不加 ./(避免 ./D:\proj\src/ 畸形)
    expect(expandFileRefs('看 @D:\\ws\\demo\\src/ 结构', 'D:/ws/other')).toBe('看 [src](D:\\ws\\demo\\src/) 结构');
    expect(expandFileRefs('看 @D:/ws/demo/a.ts', 'D:/ws/other')).toBe('看 [a.ts](D:/ws/demo/a.ts)');
  });

  it('高亮层目录芯片:@短写经 lookup 命中带标记目录项 → FileIcon folder=true(黄目录);未命中按文件', () => {
    // 芯片结构:span.hn-file → children[0]=span.hn-file-ico → children=FileIcon 元素
    const folderOf = (node: ReactNode): boolean | undefined => {
      const hn = (node as ReactElement[]).find((el) => String(el?.props?.className ?? '').includes('hn-file')) as ReactElement;
      const icoWrap = (hn.props.children as ReactElement[])[0] as ReactElement;
      return ((icoWrap.props.children as ReactElement).props as { folder?: boolean }).folder;
    };
    expect(folderOf(renderMentionSpans('@src', (n) => (n === 'src' ? 'gui/src/' : undefined)))).toBe(true);
    expect(folderOf(renderMentionSpans('@a.ts'))).toBeUndefined();
    // 人名 @ 提及不渲染成文件/文件夹 chip（2026-11-25 用户裁定「用户气泡的非文件图标不要渲染成
    // 文件夹」）:无解析面且不像路径 → 纯文本
    const person = renderMentionSpans('@Sunshinex代理人') as ReactElement[];
    expect(person.every((el) => !String(el?.props?.className ?? '').includes('hn-file'))).toBe(true);
  });

  it('G14.2xx rankFileHits:精确 basename 置顶 > 前缀 > 包含 > 子序列,同级保原序;cap 排序后再截', () => {
    // 用户实测回归锚:输 @harness 时 src/harness/ 必须置顶(回车即中),不得被
    // src/harness/tools/ 等远缘子序列命中挤出首屏
    const files = ['src/harness/context/x.ts', 'src/harness/tools/', 'src/harness/', 'src/tharness.ts', 'src/harness.ts'];
    expect(rankFileHits(files, 'harness')).toEqual([
      'src/harness/', // 精确 basename(目录尾斜杠剥后判)
      'src/harness.ts', // 前缀
      'src/tharness.ts', // basename 包含
      'src/harness/context/x.ts', // 子序列,同级保原序
      'src/harness/tools/',
    ]);
    // cap 在排序后截断:精确项不会被先到的远缘命中挤出面板
    expect(rankFileHits(['aaa/', 'aaa/b1', 'aaa/b2', 'zzz', 'zzz2'], 'aaa').slice(0, 2)).toEqual(['aaa/', 'aaa/b1']);
    // 空查询:原序前 cap
    expect(rankFileHits(['b', 'a'], '')).toEqual(['b', 'a']);
  });

  it('G14.124 md 原生超链接 → 文件引用渲染(icon+文件名),点击开侧栏;web 链接原样 <a>', async () => {
    const onOpenFile = vi.fn();
    render(
      <Chat
        conn={connOf([{ seq: 1, ts: DAY1, kind: 'assistant', md: '改 [DiffTab.tsx](gui/src/tabs/DiffTab.tsx) 与 [官网](https://example.com)' }])}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        onOpenFile={onOpenFile}
      />,
    );
    const link = await screen.findByRole('button', { name: 'DiffTab.tsx' });
    expect(link.className).toContain('file-link');
    expect(link.getAttribute('data-tip')).toBe('gui/src/tabs/DiffTab.tsx');
    fireEvent.click(link);
    expect(onOpenFile).toHaveBeenCalledWith('gui/src/tabs/DiffTab.tsx');
    const web = screen.getByText('官网').closest('a');
    expect(web?.getAttribute('href')).toBe('https://example.com'); // web 链接不受影响
  });

  it('加载技能行:技能名蓝色链接打开 SKILL.md 文件页签;展开体显示描述/版本/目录元数据与正文', async () => {
    const onOpenFile = vi.fn();
    const dir = String.raw`C:\Users\u\.sunshinex\skills\cuckoo-helper`;
    const file = String.raw`C:\Users\u\.sunshinex\skills\cuckoo-helper\SKILL.md`;
    const full = [
      '[Skill] Cuckoo Helper (id=cuckoo-helper v=0.1.0)',
      'Description: 布谷鸟领域助手。',
      `Directory: ${dir}`,
      `File: ${file}`,
      'Metadata: {"kind":"prompt","params":{"source":"learned"}}',
      '',
      '# Cuckoo',
      '正文内容',
    ].join('\n');
    const { container } = render(
      <Chat
        conn={connOf([])}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        onOpenFile={onOpenFile}
      />,
    );
    await flushed();
    fire({ type: 'tool-call', text: 'skill', ts: Date.now(), payload: { callId: 'sk1', input: { id: 'cuckoo-helper' } } });
    fire({ type: 'tool-result', text: full, ts: Date.now(), payload: { callId: 'sk1' } });
    const link = container.querySelector<HTMLElement>('.entry-tool .tool-agent-link');
    expect(link?.textContent?.trim()).toBe('cuckoo-helper');
    fireEvent.click(link!);
    expect(onOpenFile).toHaveBeenCalledWith(file);
    fireEvent.click(container.querySelector('.tool-summary')!);
    expect(await screen.findByText('布谷鸟领域助手。')).toBeDefined();
    expect(screen.getByText('v0.1.0')).toBeDefined();
    expect(screen.getByText('prompt')).toBeDefined();
    expect(screen.getByText('source: learned')).toBeDefined();
    expect(screen.getByText(dir)).toBeDefined();
    expect(container.querySelector('.sx-skill-meta')).not.toBeNull();
    expect(screen.getByText('正文内容')).toBeDefined();
  });

  it('2026-11-04 用户裁定:气泡不做 md 格式化——md 链接原文显示,不渲染可点文件引用', async () => {
    const onOpenFile = vi.fn();
    render(
      <Chat
        conn={connOf([{ seq: 1, ts: DAY1, kind: 'user', md: '再看一下 [steer-verify.txt](C:/Users/x/sunshinex-default/steer-verify.txt)' }])}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        onOpenFile={onOpenFile}
      />,
    );
    await screen.findAllByText(/steer-verify\.txt/); // 原文在场(含链接语法整段)
    expect(document.querySelector('.user-bubble .file-link')).toBeNull(); // 不做文件引用渲染
    expect(document.querySelector('.user-bubble a')).toBeNull(); // 不解析 md 链接
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it('2026-11-04 用户裁定:@/特殊 token 走 chip 高亮,但不落 code 元素、不解析 md', async () => {
    const onOpenFile = vi.fn();
    render(
      <Chat
        conn={connOf([{ seq: 1, ts: DAY1, kind: 'user', md: '看一下 @changes-bar-probe.md 就好 /plan 别的 **不加粗**' }])}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        onOpenFile={onOpenFile}
      />,
    );
    await screen.findAllByText(/changes-bar-probe\.md/);
    expect(document.querySelector('.user-bubble .file-link')).toBeNull(); // 无专属文件渲染
    expect(document.querySelectorAll('.user-bubble .hn').length).toBeGreaterThanOrEqual(2); // @token 与 /plan(skill chip)走 chip 高亮
    expect(document.querySelector('.user-bubble code')).toBeNull(); // 不落 code 元素
    expect(document.querySelector('.user-bubble strong')).toBeNull(); // md 加粗不解析
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it('用户气泡围栏不格式化:mermaid/代码块原文显示,无 code-block/mermaid 卡', async () => {
    mountChat([{
      seq: 1,
      ts: DAY1,
      kind: 'user',
      md: ['```mermaid', 'stateDiagram-v2', '[*] --> pending', '```'].join('\n'),
    }]);
    await waitFor(() => expect(document.querySelector('.user-md-plain')).not.toBeNull());
    expect(document.querySelector('.user-md-plain')!.textContent).toContain('stateDiagram-v2');
    expect(document.querySelector('.user-bubble .code-block')).toBeNull();
    expect(document.querySelector('.user-bubble .mermaid-block')).toBeNull();
    expect(document.querySelector('.user-bubble pre')).toBeNull();
  });

  it('复制钮写入剪贴板(剥 > 前缀),成功示「已复制」', async () => {
    mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('你好');
    await waitFor(() => expect(document.querySelector('.entry-user .user-actions .sx-tip')?.getAttribute('data-tip')).toBe('Copied'));
  });

  it('主对话不渲染日期分隔行(2026-12-10 用户裁定「去掉主对话日期行的写入」;跨日/同日均无)', async () => {
    const { unmount } = render(
      <Chat
        conn={connOf([
          { seq: 1, ts: DAY1, kind: 'user', md: 'a' },
          { seq: 2, ts: DAY2, kind: 'assistant', md: 'b' },
        ])}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
      />,
    );
    await screen.findByText('b');
    expect(document.querySelectorAll('.chat-day-sep')).toHaveLength(0);
    expect(screen.queryAllByRole('separator')).toHaveLength(0);
    unmount();
    mountChat([
      { seq: 1, ts: DAY1, kind: 'user', md: 'a' },
      { seq: 2, ts: DAY1, kind: 'assistant', md: 'b' },
    ]);
    await screen.findByText('b');
    expect(document.querySelectorAll('.chat-day-sep')).toHaveLength(0);
  });
});

describe('mermaid 围栏(G10-C3c)', () => {
  beforeEach(() => mermaidCacheClear()); // G14.2xx 渲染缓存是模块态——清空以复现 pending/现渲路径
  it('围栏落定后渲成 SVG(流式在途不落源码块区)', async () => {
    mountChat([{ seq: 2, ts: DAY1, kind: 'assistant', md: '图:\n\n```mermaid\ngraph TD; A-->B\n```' }]);
    await waitFor(() => expect(document.querySelector('[data-testid="mermaid-svg"]')).not.toBeNull(), { timeout: 5_000 });
    expect(document.querySelector('.mermaid-pending')).toBeNull();
    expect(document.querySelector('.mermaid-fallback')).toBeNull();
  });
});

describe('MermaidBlock(G11 §5.4)', () => {
  beforeEach(() => {
    mermaidCacheClear(); // G14.2xx 同上:前用例已缓存同源图,清空保 pending 路径
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      configurable: true,
    });
  });

  it('容器带放大/复制钮;放大开 lightbox,Esc 关闭;G14.117 +−之间百分比显形联动,方框钮复位;G14.122 浮层=克隆 SVG', async () => {    mountChat([{ seq: 2, ts: DAY1, kind: 'assistant', md: ['图:', '', '```mermaid', 'graph TD; A-->B', '```'].join('\n') }]);
    await waitFor(() => expect(document.querySelector('.mermaid-svg svg')).not.toBeNull(), { timeout: 5_000 }); // G14.2xx 防抖后等渲染落地
    await waitFor(() => expect(screen.getByRole('button', { name: 'zoom mermaid' })).toBeDefined()); // 渲染成功才在场
    fireEvent.click(screen.getByRole('button', { name: 'zoom mermaid' }));
    expect(document.querySelector('.mermaid-lightbox')).not.toBeNull();
    expect(document.querySelector('.mermaid-lb-pan svg')).not.toBeNull(); // 克隆 SVG 在浮层
    expect(document.querySelector('.mermaid-lb-zoom')?.textContent).toBe('100%'); // 缺省 100%
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(document.querySelector('.mermaid-lb-zoom')?.textContent).toBe('120%'); // 步进联动
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(document.querySelector('.mermaid-lb-zoom')?.textContent).toBe('100%'); // 方框钮复位
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.querySelector('.mermaid-lightbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'copy mermaid' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('graph TD; A-->B');
  });

  it('2026-10-25:渲染失败态复制钮=报错+源码同复制(此前报错不可复制;错误展示面不变)', async () => {
    const mermaidMod = await import('mermaid');
    const renderMock = mermaidMod.default.render as ReturnType<typeof vi.fn>;
    const original = renderMock.getMockImplementation();
    renderMock.mockImplementation(() => Promise.reject(new Error('Parse error on line 7: Expecting SQE, got SQS')));
    try {
      mountChat([{ seq: 2, ts: DAY1, kind: 'assistant', md: ['图:', '', '```mermaid', 'flowchart TD', 'A-->B', '```'].join('\n') }]);
      // 失败落定:防抖 250ms+稳定窗重试仍败——错误态(红字+原文,展示面照旧)
      expect(await screen.findByTestId('mermaid-error', {}, { timeout: 5_000 })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'copy mermaid' }));
      const copied = (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as string;
      expect(copied).toContain('Parse error on line 7'); // 报错信息在场
      expect(copied).toContain('flowchart TD'); // 源码同文(报错+源码一并复制)
    } finally {
      renderMock.mockImplementation(original ?? (() => Promise.resolve({ svg: '<svg/>' })));
    }
  });
});

describe('composer pills 与排队 chips(G10-C4)', () => {
  it('权限 pill 四项菜单:plan 置顶可选(置灰解除,task 10——arm 语义:批准落工作区编辑,拒绝保持)+分隔线+三权限档;切计划/工作区编辑调 setSessionMode', async () => {
    const setSessionMode = vi.fn(() => Promise.resolve());
    const conn = connOf([{ seq: 1, ts: DAY1, kind: 'user', md: 'a' }]);
    (conn as unknown as Record<string, unknown>).setSessionMode = setSessionMode;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    fireEvent.click(await screen.findByRole('button', { name: 'session mode' }));
    expect(screen.getAllByRole('menuitem')).toHaveLength(4); // 四项两段:plan + sep + 只读/工作区编辑/完全访问
    expect(document.querySelector('.mode-pop .mode-pop-sep')).not.toBeNull(); // 分组线沿既有样式类
    const plan = screen.getByRole('menuitem', { name: /Plan mode|计划模式/ });
    expect(plan.getAttribute('aria-disabled')).toBeNull(); // 置灰解除(阶段三 plan-arm 接通,spec §5.2)
    expect(plan.textContent).toMatch(/Plan first, execute on approval|先规划，批准后执行/); // desc 正式文案(「即将可用」退役)
    fireEvent.click(plan);
    expect(setSessionMode).toHaveBeenCalledWith('s1', 'plan'); // 单选即派发(批准后 daemon 落 acceptEdits 快照回填)
    fireEvent.click(screen.getByRole('button', { name: 'session mode' })); // 选中收口后重开菜单(旧置灰态点击不收口,故旧锚无需此步)
    fireEvent.click(screen.getByRole('menuitem', { name: /Workspace edits|工作区编辑/ })); // G14.98 双行(名称+解释)→可访问名含解释,正则匹配
    expect(setSessionMode).toHaveBeenCalledWith('s1', 'acceptEdits');
  });

  it('plan-approval 挂起:快照 pending 段重建计划确认卡(reseed 复现沿 approval 卡先例),批准回执 replyPlanApproval({approved,mode}) 并移卡(2026-11-03 三按钮)', async () => {
    const replyPlanApproval = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).replyPlanApproval = replyPlanApproval;
    let snapCalls = 0;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [],
        status: 'running',
        mode: snapCalls++ === 0 ? 'plan' : 'full-access', // 首拉=计划模式(卡在挂);批准后轻同步拉=已落完全访问
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [{ pid: 'p-plan-1', kind: 'plan-approval', req: { doc: '# 计划书', items: ['第一步', '第二步'] } }],
        lastSeq: 0,
      });
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    expect(await screen.findByText(/Plan approval|计划确认/)).toBeTruthy(); // 卡复现(快照挂起段重建)
    expect(screen.getByRole('heading', { level: 1, name: '计划书' })).toBeTruthy(); // 计划书 markdown 渲染(滚动区,items 不再独立渲染 ol)
    // 首拉 mode=plan → 只读域卡:实施双键「{图标} 实施」(可见文字同名,按 aria-label 寻址)
    fireEvent.click(screen.getByRole('button', { name: /Implement under full access|在完全访问下实施/ }));
    // 升完全访问先弹确认卡（隔离路线 5）：确认才回执
    fireEvent.click(await screen.findByRole('button', { name: /Enable full access|开启完全访问/ }));
    await waitFor(() => expect(replyPlanApproval).toHaveBeenCalledWith('p-plan-1', { approved: true, mode: 'full-access' })); // 决策体走 plan-approval 通道(带当前档)
    await waitFor(() => expect(screen.queryByText(/Plan approval|计划确认/)).toBeNull()); // 回执落定移卡(dock 还 composer)
    // 批准后 pill 即时跟档(2026-11-04 实测根修:批准后 pill 停留计划模式到下次快照)——回执落定后
    // mode-only 轻同步拉快照,pill 翻「完全访问」
    await waitFor(() => expect(screen.getByText(/Full access|完全访问/)).toBeTruthy());
  });

  it('计划模式武装:普通文本直走 sessionSubmit(不包 /plan 命令;先补 arm 竞窗,快路径幂等)', async () => {
    // 2026-11-03 修订:废除 armed 消息包 '/plan <文本>' 命令的包装(命令气泡+命令三态行=双份噪音,
    // 用户消息不被改写)——arm 竞窗经 setSessionMode('plan') 快路径收口,armed 拦截在 daemon submit 单点
    const sessionSubmit = vi.fn(() => Promise.resolve());
    const setSessionMode = vi.fn(() => Promise.resolve());
    const runCommand = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    (conn as unknown as Record<string, unknown>).setSessionMode = setSessionMode;
    (conn as unknown as Record<string, unknown>).runCommand = runCommand;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({ messages: [], status: 'idle', openRun: -1, openSeg: -1, board: { tasks: [] }, delegations: [], team: [], pending: [], mode: 'plan', lastSeq: 0 });
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const box = await screen.findByRole('textbox', { name: 'message input' });
    fireEvent.change(box, { target: { value: '帮我做X' } });
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await waitFor(() => expect(sessionSubmit).toHaveBeenCalledWith('s1', '帮我做X')); // 普通提交面,消息原文不变形
    expect(setSessionMode).toHaveBeenCalledWith('s1', 'plan'); // pill 乐观态与 daemon 的竞窗收口
    expect(runCommand).not.toHaveBeenCalled(); // 不再走命令通道(用户消息零改写)
  });

  it('排队 chips:snapshot.queued 回显渲染,撤回钮调 cancelSteer(seq)', async () => {
    const cancelSteer = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).cancelSteer = cancelSteer;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [],
        status: 'running',
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
        queued: [
          { seq: 0, text: '排队一' },
          { seq: 1, text: '排队二' },
        ],
      });
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    expect(await screen.findByText('排队一')).toBeTruthy();
    expect(screen.getByText('排队二')).toBeTruthy();
    // G14.83:删除钮(垃圾桶)撤回队列条目
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    expect(cancelSteer).toHaveBeenCalledWith('s1', 0);
  });

  it('P5 queue 帧:变更帧实时回显 chips(替代轮询);不入转录投影(零条目);队列编辑=行原地保留编辑态(仅取消编辑钮)', async () => {
    const cancelSteer = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).cancelSteer = cancelSteer;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({ messages: [], status: 'running', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [{ seq: 0, text: '排队一' }] });
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    expect(screen.getByText('排队一')).toBeTruthy();
    // queue 帧:全量列表权威回显(替换快照态)
    fire({ type: 'queue', ts: Date.now(), payload: { items: [{ seq: 0, text: '排队一改', front: false, images: ['data:image/png;base64,QQ=='] }, { seq: 1, text: '新条', front: false }] } });
    expect(await screen.findByText('排队一改')).toBeTruthy();
    expect(screen.getByText('新条')).toBeTruthy();
    expect(document.querySelector('.steer-fold')?.textContent).toContain('2');
    // 队列帧不进转录(零条目)
    expect(document.querySelectorAll('.entry-user, .entry-notice').length).toBe(0);
    // 内联编辑退役:无 Pencil 内联钮/无行内输入框(editSteer 通道随裁定下线)
    expect(screen.queryByRole('button', { name: 'Edit inline' })).toBeNull();
    expect(screen.queryByLabelText('Edit queued message')).toBeNull();
    // 队列编辑=放回输入框:文本+随行图片回填 composer;队列行原地保留并只剩取消编辑钮
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit in input box' })[0]);
    expect(ta.value).toBe('排队一改');
    expect(document.querySelector('.sx-img-strip img')).not.toBeNull();
    expect(cancelSteer).not.toHaveBeenCalled();
    const rows = [...document.querySelectorAll<HTMLElement>('.steer-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelectorAll('.steer-act')).toHaveLength(1);
    expect(rows[0]!.querySelector('.steer-act')?.getAttribute('aria-label')).toBe('Cancel edit');
    expect(rows[1]!.querySelectorAll('.steer-act')).toHaveLength(4);
  });

  it('队列编辑:暂存输入框原内容(含图片);编辑行只留取消编辑,其他行全按钮可点;点另一行编辑切换、取消回填', async () => {
    setLanguage('en');
    const cancelSteer = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).cancelSteer = cancelSteer;
    (conn as unknown as Record<string, unknown>).tree = () => Promise.resolve({ entries: [] });
    const QUEUE_IMG = 'data:image/png;base64,UVVV';
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [],
        status: 'running',
        openRun: 0,
        openSeg: -1,
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
        queued: [
          { seq: 0, text: '编辑本条', images: [QUEUE_IMG] },
          { seq: 1, text: '保留一条' },
        ],
      });
    render(<Chat conn={conn} sessionId="s-qedit" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(screen.getByText('保留一条')).toBeTruthy());
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '原有草稿' } });
    // 输入框原有图片附件
    fireEvent.click(screen.getByRole('button', { name: 'add attachment' }));
    const fileInput = document.querySelector('.sx-plus-file-input') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [new File(['orig-bytes'], 'orig.png', { type: 'image/png' })] } });
    await waitFor(() => expect(document.querySelector('.sx-img-strip img')).not.toBeNull());
    const origSrc = document.querySelector('.sx-img-strip img')!.getAttribute('src');
    expect(origSrc).toMatch(/^data:image\/png;base64,/);
    fireEvent.click(screen.getByRole('button', { name: 'add attachment' })); // 收 + 面板
    const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.steer-row')];
    // 点第一条编辑:回填队列文本+图片;本行只剩取消编辑,其他行四按钮可点
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit in input box' })[0]!);
    expect(ta.value).toBe('编辑本条');
    expect(document.querySelector('.sx-img-strip img')?.getAttribute('src')).toBe(QUEUE_IMG);
    expect(cancelSteer).not.toHaveBeenCalled();
    let rs = rows();
    expect(rs[0]!.querySelectorAll('.steer-act')).toHaveLength(1);
    expect(rs[0]!.querySelector('.steer-act')?.getAttribute('aria-label')).toBe('Cancel edit');
    expect(rs[1]!.querySelectorAll('.steer-act')).toHaveLength(4);
    expect([...rs[1]!.querySelectorAll<HTMLButtonElement>('.steer-act')].every((b) => !b.disabled)).toBe(true);
    // 点另一行编辑:切到第二行,第一行回常态四按钮,暂存原草稿不丢
    fireEvent.click(rs[1]!.querySelector<HTMLButtonElement>('button[aria-label="Edit in input box"]')!);
    expect(ta.value).toBe('保留一条');
    expect(document.querySelector('.sx-img-strip')).toBeNull();
    rs = rows();
    expect(rs[1]!.querySelectorAll('.steer-act')).toHaveLength(1);
    expect(rs[1]!.querySelector('.steer-act')?.getAttribute('aria-label')).toBe('Cancel edit');
    expect(rs[0]!.querySelectorAll('.steer-act')).toHaveLength(4);
    // 取消编辑:恢复进入编辑前输入框原文+图片
    fireEvent.click(rs[1]!.querySelector<HTMLButtonElement>('button[aria-label="Cancel edit"]')!);
    expect(ta.value).toBe('原有草稿');
    expect(document.querySelector('.sx-img-strip img')?.getAttribute('src')).toBe(origSrc);
    expect(rows().every((r) => r.querySelectorAll('.steer-act').length === 4)).toBe(true);
  });

  it('队列编辑发送:editSteer 原地提交文本+图片;发送即 loading,成功后回填暂存草稿并退出编辑态', async () => {
    setLanguage('en');
    let resolveEdit: () => void = () => undefined;
    const editSteer = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveEdit = res;
        }),
    );
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).editSteer = editSteer;
    const QUEUE_IMG = 'data:image/png;base64,UVVV';
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [],
        status: 'running',
        openRun: 0,
        openSeg: -1,
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
        queued: [
          { seq: 0, text: '编辑本条', images: [QUEUE_IMG] },
          { seq: 1, text: '保留一条' },
        ],
      });
    render(<Chat conn={conn} sessionId="s-qedit-send" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(screen.getByText('保留一条')).toBeTruthy());
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '原有草稿' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit in input box' })[0]!);
    expect(ta.value).toBe('编辑本条');
    fireEvent.keyDown(ta, { key: 'Enter' });
    await waitFor(() => expect(editSteer).toHaveBeenCalledWith('s-qedit-send', 0, '编辑本条', [QUEUE_IMG]));
    expect(document.querySelector('.send.loading')).not.toBeNull();
    expect(ta.value).toBe('编辑本条');
    resolveEdit();
    await waitFor(() => expect(ta.value).toBe('原有草稿'));
    await waitFor(() => expect(document.querySelector('.send.loading')).toBeNull());
    expect(document.querySelector('.steer-row button[aria-label="Cancel edit"]')).toBeNull();
    expect(document.querySelectorAll('.steer-row button[aria-label="Edit in input box"]').length).toBe(2);
  });

  it('编辑中队列重排:编辑目标按内容迁移新 seq,发送提交仍命中原行', async () => {
    setLanguage('en');
    const editSteer = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).editSteer = editSteer;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [],
        status: 'running',
        openRun: 0,
        openSeg: -1,
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
        queued: [
          { seq: 0, text: '甲条' },
          { seq: 1, text: '乙条' },
        ],
      });
    render(<Chat conn={conn} sessionId="s-qreorder" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(screen.getByText('甲条')).toBeTruthy());
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit in input box' })[0]!);
    expect(ta.value).toBe('甲条');
    fire({ type: 'queue', ts: Date.now(), payload: { items: [{ seq: 0, text: '乙条', front: false }, { seq: 1, text: '甲条', front: false }] } });
    await waitFor(() => expect(document.querySelectorAll('.steer-row')[1]?.querySelector('button[aria-label="Cancel edit"]')).not.toBeNull());
    fireEvent.keyDown(ta, { key: 'Enter' });
    await waitFor(() => expect(editSteer).toHaveBeenCalledWith('s-qreorder', 1, '甲条', []));
  });

  it('运行中发送进入队列:点击即 loading,入队成功后清空输入并收 loading', async () => {
    setLanguage('en');
    let resolveSteer: () => void = () => undefined;
    const sessionSteer = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveSteer = res;
        }),
    );
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).sessionSteer = sessionSteer;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [],
        status: 'running',
        openRun: 0,
        openSeg: -1,
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
        queued: [],
      });
    render(<Chat conn={conn} sessionId="s-qsend" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '排队新消息' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await waitFor(() => expect(sessionSteer).toHaveBeenCalledWith('s-qsend', '排队新消息', []));
    expect(document.querySelector('.send.loading')).not.toBeNull();
    expect(ta.value).toBe('排队新消息');
    resolveSteer();
    await waitFor(() => expect(ta.value).toBe(''));
    await waitFor(() => expect(document.querySelector('.send.loading')).toBeNull());
  });

  it('P4.1 种子 tool 条:entry 字段直映——折叠行带目标(读取+路径),不再退裸 md', async () => {
    const seed = {
      seq: 1, ts: DAY1, kind: 'tool', md: '',
      callId: 'c1', name: 'read', input: { path: 'docs/Arch-Plan.md' },
      result: { text: '{\n  "k": 1\n}\n', ok: true },
    } as unknown as Seed;
    mountChat([seed]);
    await flushed();
    const row = document.querySelector('.tool-summary')?.textContent ?? '';
    expect(row).toContain('Read'); // 折叠行动词(en=规范化标签,2026-11-05)
    expect(row).toContain('Arch-Plan.md'); // 目标路径(P11 字段单源:entry.input 直映,md 记号不回归)
  });

  it('P11 种子条三态渲染:running 单条=原生行(流光标签,2026-10-25 裁定聚合计数不小于2),done 折叠行=动词+路径(字段单源)', async () => {
    const base = { seq: 1, ts: DAY1, kind: 'tool', md: '', callId: 'c1', name: 'read', input: { path: 'docs/Arch-Plan.md' } };
    const first = render(<Chat conn={connOf([{ ...base, status: 'running' } as unknown as Seed])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    // 单条运行中=原生行(自带流光标签),不再 1 条成组(聚合计数不小于 2)
    expect(document.querySelector('.tool-group-head')).toBeNull();
    const running = document.querySelector('.seg-inner > .entry-tool .tool-summary')!;
    expect(running.querySelector('.exec-running-text')?.textContent).toContain('Reading file');
    expect(running.textContent).toContain('Arch-Plan.md');
    first.unmount();
    // done 终态(status 缺省=终态):折叠行=动词+路径——executing 读 status(非 md 占位判定),
    // 字段单源(md 退役后旧占位判定恒执行中,此断言钉死直映)
    mountChat([{ ...base, result: { text: 'ok', ok: true } } as unknown as Seed]);
    await flushed();
    const row = document.querySelector('.tool-summary')?.textContent ?? '';
    expect(row).not.toContain('Reading file'); // 不再恒执行中
    expect(row).toContain('Read'); // 动词(entry.name 直映)
    expect(row).toContain('Arch-Plan.md'); // 路径(entry.input 直映)
  });
});

describe('run 状态行(G11 §1)', () => {
  it('model-start 后 .entry-run.live 显示 Working;done 封段后 .entry-run.sealed 显示 Worked for', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    expect(document.querySelector('.entry-run.live')?.textContent).toContain('Working');
    fire({ type: 'token', text: '答', ts: Date.now() });
    fire({ type: 'done', text: '答', ts: Date.now() + 34_000 });
    expect(document.querySelector('.entry-run.sealed')?.textContent).toContain('Worked for 34s');
  });

  it('运行中可折叠(2026-11-26 终口径):收起=最后一个正文+一个工具行本体(不套折叠汇总头);再点展开=折叠行与阶段正文', async () => {
    mountChat([]);
    await flushed();
    const t0 = Date.now();
    fire({ type: 'model-start', ts: t0 });
    fire({ type: 'tool-call', text: 'read', ts: t0 + 1, payload: { callId: 'c1', input: { path: 'a.ts' } } });
    fire({ type: 'tool-result', text: 'ok', ts: t0 + 2, payload: { callId: 'c1' } });
    fire({ type: 'token', text: '阶段一。', ts: t0 + 2.5 });
    fire({ type: 'tool-call', text: 'write', ts: t0 + 3, payload: { callId: 'c2', input: { path: 'b.ts' } } });
    fire({ type: 'tool-result', text: 'ok', ts: t0 + 4, payload: { callId: 'c2' } });
    fire({ type: 'token', text: '正在收尾', ts: t0 + 5 });
    const liveRow = document.querySelector<HTMLElement>('.entry-run.live')!;
    expect(liveRow.getAttribute('role')).toBe('button');
    expect(liveRow.getAttribute('aria-expanded')).toBe('true');
    // 展开(正常运行显示):折叠行在、阶段正文在
    const headsOpen = [...document.querySelectorAll('.concise-fold')].map((n) => n.textContent ?? '').join('|');
    expect(headsOpen).toContain('Read files');
    expect(document.body.textContent).toContain('阶段一。');
    act(() => liveRow.click()); // 折叠
    expect(document.querySelector('.entry-run.live')!.getAttribute('aria-expanded')).toBe('false');
    const openSegs = [...document.querySelectorAll('.seg-collapse.open')].map((n) => n.textContent ?? '').join('|');
    expect(openSegs).toContain('b.ts'); // 最后一条工具行本体留外(不管什么形式)
    expect(openSegs).not.toContain('Read files'); // 不强行套折叠汇总头
    expect(openSegs).not.toContain('a.ts'); // 其余工具行随折
    const closedSegs = [...document.querySelectorAll('.seg-collapse:not(.open)')].map((n) => n.textContent ?? '').join('|');
    expect(closedSegs).toContain('a.ts'); // 其余工具行收进折叠区
    expect(closedSegs).toContain('阶段一。'); // 中间正文随折
    expect(document.body.textContent).toContain('正在收尾'); // 最后一段正文留外
    act(() => document.querySelector<HTMLElement>('.entry-run.live')!.click()); // 再展开
    expect(document.querySelectorAll('.seg-collapse:not(.open)').length).toBe(0);
    expect(document.body.textContent).toContain('阶段一。');
  });

  it('运行中折叠后封段:回到常规折叠——工具/折叠行全收,只留终答(2026-11-26 用户裁定「运行完了折叠还显示工具行」=bug)', async () => {
    mountChat([]);
    await flushed();
    const t0 = Date.now();
    fire({ type: 'model-start', ts: t0 });
    fire({ type: 'tool-call', text: 'read', ts: t0 + 1, payload: { callId: 'c1', input: { path: 'a.ts' } } });
    fire({ type: 'tool-result', text: 'ok', ts: t0 + 2, payload: { callId: 'c1' } });
    fire({ type: 'tool-call', text: 'write', ts: t0 + 3, payload: { callId: 'c2', input: { path: 'b.ts' } } });
    fire({ type: 'tool-result', text: 'ok', ts: t0 + 4, payload: { callId: 'c2' } });
    fire({ type: 'token', text: '全部完成', ts: t0 + 5 });
    act(() => document.querySelector<HTMLElement>('.entry-run.live')!.click());
    // 在途折叠:只留最后正文 + 一条工具行本体
    expect([...document.querySelectorAll('.seg-collapse.open')].map((n) => n.textContent ?? '').join('|')).toContain('b.ts');
    fire({ type: 'done', text: '全部完成', ts: t0 + 6 });
    expect(document.querySelector('.entry-run.sealed')).not.toBeNull();
    // 封段折叠=只留终答:不露折叠行、不露工具行(工具行整段收进不可见的闭合折叠壳)
    expect(document.querySelectorAll('.seg-collapse.open').length).toBe(0);
    expect([...document.querySelectorAll('.seg-collapse:not(.open)')].map((n) => n.textContent ?? '').join('|')).toContain('b.ts');
    expect(document.body.textContent).toContain('全部完成'); // 终答可见
  });

  it('live 行只示时长(G14.11:tokens 迁工具行尾)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'usage', payload: { turnTotal: 8400 }, ts: Date.now() });
    const live = document.querySelector('.entry-run.live')?.textContent ?? '';
    expect(live).not.toContain('tokens'); // tokens 不在状态行
    expect(live).not.toContain('8.4k');
  });

  it('模型请求重连显示次数，恢复正常后移除（运行态行与底部运行条同步）', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'model-retry', text: 'HTTP 502', ts: Date.now(), payload: { attempt: 3, max: 10, delayMs: 4000, reason: 'HTTP 502' } });
    expect(document.querySelector('.entry-run.live')?.textContent).toContain('Reconnecting 3/10');
    expect(document.querySelector('.entry-run.live')?.textContent).toContain('HTTP 502');
    expect(document.querySelector('.run-live-line')?.textContent).toContain('Reconnecting 3/10');
    fire({ type: 'model-retry', ts: Date.now(), payload: { recovered: true } });
    expect(document.querySelector('.entry-run.live')?.textContent).toContain('Working');
    expect(document.querySelector('.entry-run.live')?.textContent).not.toContain('Reconnecting');
    expect(document.querySelector('.run-live-line')?.textContent).not.toContain('Reconnecting');
  });
});

describe('computer-use 工具行专属图标', () => {
  it('工具行专属图标前缀:computer-use 全族=鼠标点击件(warn 色),他 MCP 工具=拼图件', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'tool-call', text: 'mcp__computer-use__screenshot', ts: Date.now(), payload: { callId: 'cu3', input: {} } });
    fire({ type: 'tool-result', text: 'shot', ts: Date.now(), payload: { callId: 'cu3' } });
    fire({ type: 'tool-call', text: 'mcp__browser-use__browser_click', ts: Date.now(), payload: { callId: 'bu2', input: {} } });
    const rows = Array.from(document.querySelectorAll('.tool-summary'));
    expect(rows.length).toBe(2);
    expect(rows[0]!.querySelector('.tool-icon-controlling')).not.toBeNull();
    expect(rows[1]!.querySelector('.tool-icon-controlling')).toBeNull();
    // browser-use 全族=浏览器窗件(2026-10-31 用户裁定:浏览器专用插件不吃通用拼图件)
    expect(rows[1]!.querySelector('svg.lucide-app-window')).not.toBeNull();
  });
});


  it('read 执行中:流光「正在读取」+路径同行(用户裁定);结果回后回落 名称+目录', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'read', ts: Date.now(), payload: { callId: 'cr', input: { path: 'src/a.ts' } } });
    let row = document.querySelector('.tool-summary')!;
    expect(row.textContent).toMatch(/Reading file|正在读取/);
    expect(row.querySelector('.exec-ripple-icon')).toBeNull(); // G14.88 纯流光文字(图标+波纹退役)
    expect(row.textContent).toContain('src/'); // 路径同行可见(2026-10-22 用户裁定)
    fire({ type: 'tool-result', text: 'content', ts: Date.now(), payload: { callId: 'cr' } });
    row = document.querySelector('.tool-summary')!;
    expect(row.textContent).toContain('a.ts src/'); // 完成后回落 名称+目录
  });

describe('工具行展开分型(G14:exec=$ 命令+输出,无 Input/Output 分节标)', () => {
  it('exec 展开:$ 命令行(highlight)+输出全文(entry.result 全文直映)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'c1', input: { command: 'ls -la' } } });
    fire({ type: 'tool-result', text: 'file1\nfile2', ts: Date.now(), payload: { callId: 'c1' } });
    fireEvent.click(document.querySelector('.tool-summary')!);
    const exec = document.querySelector('.tool-exec');
    expect(exec).not.toBeNull();
    // G14.50:命令+输出同块(pre.tool-io-pre 单区;$ 行命令着色,2026-10-25 tok-* 令牌)
    expect(exec?.querySelector('.tool-io-pre .exec-prompt')?.textContent).toContain('$');
    expect(exec?.querySelector('.tool-io-pre code')?.innerHTML).toContain('tok-cmd'); // 命令着色在场
    expect(exec?.querySelector('.tool-io-pre .exec-output')?.textContent).toContain('file2'); // 输出独立灰档
    expect(exec?.querySelector('.tool-io-pre')?.textContent).toContain('ls -la');
    expect(exec?.querySelector('.tool-io-pre')?.textContent).toContain('file2');
  });

  it('result 先到 call 后到(乱序)同样配对全文(read 分型折叠行点开=文件,展开面经 .tool-body)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-result', text: 'out1\nout2', ts: Date.now(), payload: { callId: 'c9' } });
    fire({ type: 'tool-call', text: 'glob', ts: Date.now(), payload: { callId: 'c9', input: { pattern: '**/*' } } });
    fireEvent.click(document.querySelector('.tool-summary')!);
    expect(document.querySelector('.tool-io-pre')?.textContent).toContain('out2');
  });
});

describe('思考行(G11 §3)', () => {
  it('折叠预览示末个非空行;展开有 open 类与内滚容器', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'reasoning', text: '第一行\n第二行', ts: Date.now() });
    expect(document.querySelector('.thinking-preview')).toBeNull(); // G14.24:末行预览退役
    expect(document.querySelector('.think-body')).not.toBeNull();
    fireEvent.click(document.querySelector('.thinking-summary')!);
    expect(document.querySelector('.entry-thinking.open')).not.toBeNull();
    expect(document.querySelector('.thinking-scroll')).not.toBeNull();
    expect(document.querySelector('.thinking-detail')?.textContent).toContain('第一行');
  });

  it('Brain 图标在场', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'reasoning', text: '想', ts: Date.now() });
    expect(document.querySelector('.entry-thinking .thinking-summary svg')).not.toBeNull();
  });
});

describe('系统行图标(G11 §4)', () => {
  it('notice 通用=Info;队友互发不上主会话;投递 lead=右侧气泡;delegation 零渲染;error=AlertCircle', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'notice', text: 'hello', ts: Date.now() });
    expect(document.querySelector('.entry-notice .entry-icon svg')).not.toBeNull();
    expect(document.querySelector('.entry-notice')?.textContent).toContain('hello');
    fire({ type: 'delegation-started', payload: { label: 'dev', delegationId: 'd1' }, ts: Date.now() });
    expect(document.querySelectorAll('.entry-notice').length).toBe(1); // 委派状态行不入主流
    fire({ type: 'agent-message', payload: { from: 'boss', to: 'dev', text: 'hi' }, ts: Date.now() });
    expect(document.querySelector('.agent-msg')).toBeNull(); // 队友互发不进 lead
    fire({ type: 'agent-message', payload: { from: 'boss', to: 'leader', text: 'hi lead' }, ts: Date.now() });
    expect(document.querySelector('.agent-msg-from')?.textContent).toBe('boss');
    expect(document.querySelector('.agent-msg-text')?.textContent).toBe('hi lead');
    fire({ type: 'error', text: 'boom', ts: Date.now() });
    expect(document.querySelector('.entry-error .entry-icon svg')).not.toBeNull();
  });

  it('主会话发给 lead 的 agent-message 气泡展示来源名，点击打开该智能体', async () => {
    const onOpenAgent = vi.fn();
    render(<Chat conn={connOf([])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenAgent={onOpenAgent} />);
    await flushed();
    fire({ type: 'agent-message', payload: { from: 'w1', to: 'leader', text: '做完了', messageId: 'm1' }, ts: Date.now() });
    expect(document.querySelector('.agent-msg-from')?.textContent).toBe('w1');
    expect(document.querySelector('.agent-msg-text')?.textContent).toBe('做完了');
    fireEvent.click(document.querySelector('.agent-msg-from')!);
    expect(onOpenAgent).toHaveBeenCalledWith('w1', 'w1', undefined, undefined);
  });
});

describe('代码块 CodeBlock(G11 §5.2)', () => {
  it('围栏代码卡:语言标+hljs 高亮+复制写剪贴板', async () => {
    mountChat([{ seq: 1, ts: DAY1, kind: 'assistant', md: ['```ts', 'const a = 1;', '```'].join('\n') }]);
    await waitFor(() => expect(document.querySelector('.code-block')).not.toBeNull());
    expect(document.querySelector('.code-lang')?.textContent).toBe('ts');
    expect(document.querySelector('.code-block code .hljs-keyword')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'copy code' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('const a = 1;');
  });

  it('预览钮位于换行钮左侧；点击开全局预览弹窗展示完整代码，Esc 关闭', async () => {
    const lines = Array.from({ length: 305 }, (_, i) => `const v${i} = ${i};`);
    mountChat([{ seq: 1, ts: DAY1, kind: 'assistant', md: ['```ts', ...lines, '```'].join('\n') }]);
    await waitFor(() => expect(document.querySelector('.code-block')).not.toBeNull());
    const actions = [...document.querySelectorAll('.code-head-actions button')].map((b) => b.getAttribute('aria-label'));
    expect(actions).toEqual(['preview code', 'toggle code wrap', 'copy code']);
    fireEvent.click(screen.getByRole('button', { name: 'preview code' }));
    const dialog = await screen.findByRole('dialog', { name: 'ts · Code preview' });
    expect(dialog.querySelector('.sx-preview-code')?.textContent).toContain('const v304 = 304;');
    // 弹窗右上角动作：复制、换行、退出；换行钮切换代码折行
    const modalActions = [...dialog.querySelectorAll('.sx-preview-actions button')].map((b) => b.getAttribute('aria-label'));
    expect(modalActions).toEqual(['copy preview content', 'toggle preview wrap', 'Close']);
    expect(dialog.querySelector('.sx-preview-code')?.classList.contains('wrap')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'toggle preview wrap' }));
    expect(dialog.querySelector('.sx-preview-code')?.classList.contains('wrap')).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('表格容器(G11 §5.3)', () => {
  it('md 表格包进 .table-wrap 横滚容器，右上角带预览与复制钮', async () => {
    const md = ['| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n');
    mountChat([{ seq: 1, ts: DAY1, kind: 'assistant', md }]);
    await waitFor(() => expect(document.querySelector('.table-wrap table')).not.toBeNull());
    expect(document.querySelector('.table-actions')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'preview table' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'copy table' })).toBeDefined();
  });

  it('表格复制输出 Markdown，预览开全局弹窗展示完整表格', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      configurable: true,
    });
    const md = ['| Name | Value |', '| --- | --- |', '| alpha | 1 |', '| beta | 2 |'].join('\n');
    mountChat([{ seq: 1, ts: DAY1, kind: 'assistant', md }]);
    await waitFor(() => expect(document.querySelector('.table-wrap table')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'copy table' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('| Name | Value |\n| --- | --- |\n| alpha | 1 |\n| beta | 2 |');
    fireEvent.click(screen.getByRole('button', { name: 'preview table' }));
    const dialog = await screen.findByRole('dialog', { name: 'Table preview' });
    expect(dialog.textContent).toContain('alpha');
    expect(dialog.textContent).toContain('beta');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('run 尾部操作条(G11 §6)', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      configurable: true,
    });
  });

  it('末条正文下挂条:复制/fork 钮与 steps/tokens/时间', async () => {
    const onFork = vi.fn();
    render(<Chat conn={connOf([])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onFork={onFork} />);
    await flushed();
    const now = Date.now();
    fire({ type: 'model-start', ts: now });
    fire({ type: 'token', text: '答', ts: now });
    fire({ type: 'done', text: '答', ts: now, payload: { tokensUsed: 8400 } });
    // 生产面 serve 收尾 runmeta 补本轮步数(GUI applyEvent 无 kernel.pump live meta 同步)
    fire({ type: 'runmeta', ts: now, payload: { steps: 12, runSteps: 12 } });
    const footer = document.querySelector('.run-footer');
    expect(footer?.textContent).toContain('12 steps');
    expect(footer?.textContent).toContain('8.4k tokens');
    fireEvent.click(screen.getByRole('button', { name: 'fork session' }));
    expect(onFork).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'copy reply' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('答');
  });

  it('run 仍在跑(流尾 streaming)不挂条', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'token', text: '写一半', ts: Date.now() });
    expect(document.querySelector('.run-footer')).toBeNull();
  });

  it('轮尾卡文件行点击 → onOpenTurnDiff(run, path) checkpoint 寻址(2026-11-12 用户实测:漏传回调恒走 callId 旧路)', async () => {
    const onOpenTurnDiff = vi.fn();
    const messages = [
      { seq: 1, ts: DAY1, kind: 'user', md: '建个文件' },
      {
        seq: 2,
        ts: DAY1,
        kind: 'run',
        md: '',
        meta: {
          runSteps: 1,
          endedTs: DAY1,
          changes: [{ path: 'a.md', status: 'untracked', added: 3, deleted: 0 }],
          turn: [{ path: 'a.md', beforeDeleted: true, after: 'h-after' }],
        },
      },
      { seq: 3, ts: DAY1, kind: 'assistant', md: '答' },
    ];
    render(<Chat conn={connOf(messages as never)} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTurnDiff={onOpenTurnDiff} />);
    await screen.findAllByText('答');
    // 展开轮尾卡 → 点文件行;断言走 run+path 寻址(run=数字)而非 callId 旧路(旧路不触发该回调)。
    // 文案双语(i18n 测试态=英文),按 DOM 结构取钮不按名
    const head = document.querySelector('.run-changes-head .run-changes-toggle') as HTMLButtonElement;
    expect(head).not.toBeNull();
    fireEvent.click(head);
    const row = document.querySelector('.run-changes-row') as HTMLButtonElement;
    expect(row?.textContent ?? '').toContain('a.md');
    fireEvent.click(row);
    expect(onOpenTurnDiff).toHaveBeenCalledTimes(1);
    const [run, path] = onOpenTurnDiff.mock.calls[0] as unknown as [number, string];
    expect(typeof run).toBe('number');
    expect(path).toBe('a.md');
  });
});

describe('用户气泡编辑卡(G11 §7)', () => {
  it('编辑:预填原文;发送=新消息(sessionSubmit+新回显条);Esc 取消回气泡', async () => {
    const sessionSubmit = vi.fn(() => Promise.resolve());
    const conn = connOf([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await screen.findAllByText('你好'); // 标题回落同文——取首个
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const box = screen.getByRole('textbox', { name: 'edit message' }) as HTMLTextAreaElement;
    expect(box.value).toBe('你好');
    fireEvent.change(box, { target: { value: '你好,再来一次' } });
    fireEvent.click(screen.getByRole('button', { name: 'send edit' }));
    expect(sessionSubmit).toHaveBeenCalledWith('s1', '你好,再来一次');
    await screen.findAllByText('你好,再来一次');
    // 发送后流内已有两条 user 气泡(原条+新回显条),各带 Edit 钮——getByRole 多元素会抛,取首条
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const cards = screen.getAllByRole('textbox', { name: 'edit message' });
    fireEvent.keyDown(cards[0], { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'edit message' })).toBeNull();
  });
});

/** 2026-11-24 用户实测「还是可以编辑」:Sunx fork/rewind 入口已关,气泡编辑重发是同族入口——
 *  submitText/rewindOps 对 sunx 整链置空(Chat 装配面),Edit 钮随 onSend 在场渲染即不出现 */
describe('Sunx 气泡编辑入口关闭', () => {
  it('kindHint=sunx:用户气泡零 Edit 钮(只剩 Copy)', async () => {
    render(<Chat conn={connOf([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} kindHint="sunx" />);
    await screen.findAllByText('你好');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDefined();
  });
  it('普通会话(缺省 kindHint)Edit 钮在(回归对照)', async () => {
    mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
    await screen.findAllByText('你好');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDefined();
  });
});

describe('exec 执行中/完成双态(G14.13)', () => {
  it('执行中(result 未回):流光文字「正在执行」+命令同行(2026-10-22 用户裁定)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'cx', input: { command: 'npm test' } } });
    const row = document.querySelector('.tool-summary')!;
    expect(row.textContent).toMatch(/Running|正在执行/); // 双语(测试默认 en)
    expect(row.querySelector('.exec-ripple-icon')).toBeNull(); // G14.88 图标+波纹退役
    expect(row.textContent).toContain('npm test'); // 命令同行可见(用户裁定)
  });

  it('完成后:exec+完整命令(可点展开 $ 命令+输出)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'cx', input: { command: 'npm test' } } });
    fire({ type: 'tool-result', text: '3 tests passed', ts: Date.now(), payload: { callId: 'cx' } });
    const row = document.querySelector('.tool-summary')!;
    expect(row.textContent).toContain('Exec');
    expect(row.textContent).toContain('npm test');
    expect(row.querySelector('.exec-ripple-icon')).toBeNull(); // 波纹退场
  });
});

describe('G14.18 上下文圆环', () => {
  // 2026-11-17 开发者模式分层:普通态隐藏上下文用量圆环(纯工程指标),开发者模式显示;
  // 本块断言圆环自身语义,按开发者模式装配;普通态不渲染由紧随其后的专测钉住
  beforeEach(() => applyDeveloperMode(true));
  afterEach(() => applyDeveloperMode(false));

  it('模型 pill 左侧渲染圆环;hover 弹层示上下文占用/轮次步数/tokens/缓存命中', async () => {
    mountChat([]);
    await flushed();
    const ring = document.querySelector('.ctx-ring')!;
    expect(ring).not.toBeNull();
    // 挂载即拉 sessionContext:bar 命中率面 = total/window
    await waitFor(() => {
      expect(ring.querySelector('.ctx-ring-bar')!.getAttribute('stroke-dasharray')).not.toBe('0 43.982300884955774');
    });
    fireEvent.mouseEnter(ring);
    const pop = document.querySelector('.ctx-pop')!;
    // G14.77 k/m 单位化;2026-10-26 裁定:数值=「tok/win(%)」括号形态、条数缀退役、
    // 「上下文组成」节标题退役改逐段百分比条
    expect(pop.textContent).toContain('6.6k/1m(0.7%)');
    expect(pop.textContent).toContain('429(6.5%)'); // 构成项=token(百分比)
    expect(pop.textContent).not.toContain('上下文组成'); // 节标题退役(en 位本无文案,防御 zh 回归)
    expect(pop.querySelectorAll('.ctx-pop-bar')).toHaveLength(1); // 2026-10-26 二轮裁定:总量一根条(不再每段一根)
    expect(pop.querySelectorAll('.ctx-dot').length).toBeGreaterThan(0); // 构成段行=彩色圆点
    expect(pop.querySelectorAll('.ctx-pop-sep').length).toBe(2); // 上下文/轮次/缓存三分区
    expect(pop.textContent).toContain('Turns / Steps');
    expect(pop.textContent).toContain('System');
    // P4d 批J 修复：chat.ctx.chain en 值 Chain→History（历史对话用语），钉面随值轮换
    expect(pop.textContent).toContain('History');
    expect(pop.textContent).not.toContain('· 3'); // 条数缀退役
    expect(pop.textContent).toMatch(/缓存命中率|Cache hit rate/);
    expect(pop.textContent).not.toContain('Model'); // 模型行去除(pill 在侧,冗余)
    fireEvent.mouseLeave(ring);
    await waitFor(() => expect(document.querySelector('.ctx-pop')).toBeNull());
  });

  it('普通态(开发者模式关)同一桩不渲染上下文圆环', async () => {
    applyDeveloperMode(false);
    mountChat([]);
    await flushed();
    expect(document.querySelector('.ctx-ring')).toBeNull();
  });
});

describe('会话流尾部窗口(D48)', () => {
  it('长会话:窗口外条目折叠为「显示更早」头(计数正确),点击步进回放且全部回放后头消失', async () => {
    vi.useFakeTimers(); // 回放兜底 32ms(2026-11-17 提频)快于真实时钟:钉假钟防泵拍中途插入污染步进断言
    try {
      const many = Array.from({ length: 620 }, (_, i) => ({ seq: i + 1, ts: DAY1, kind: 'user', md: `m${i + 1}` }));
      mountChat(many as unknown as Seed[]);
      await flushed();
      // 2026-11-13 用户裁定「切会话先进视口,更早内容空闲补齐」:入口窗口 80 条(原 600 整表同步渲染),
      // 余量由空闲分批回放;测试环境无 requestIdleCallback 走 32ms setTimeout 兜底,此处显式点按钮走手动步进
      const initial = document.querySelectorAll('.entry-user').length;
      expect(initial).toBeGreaterThan(0);
      expect(initial).toBeLessThanOrEqual(100); // 入口窗口=80(裁定量),防窗口悄然放宽回全量
      const earlier = document.querySelector('.chat-earlier')!;
      expect(earlier.textContent).toContain(String(620 - initial)); // 窗口外=N-初始窗
      fireEvent.click(earlier); // 手动步进 +300(显式动作取大批)
      await flushed();
      expect(document.querySelectorAll('.entry-user').length).toBe(initial + 300); // 步进=300 钉死
      expect(document.querySelector('.chat-earlier')).not.toBeNull(); // 620>80+300,头仍在
    } finally {
      vi.useRealTimers();
    }
  });

  it('空闲回放节奏(2026-11-17 用户实测「速度快一些,跨度小一些」):兜底 32ms 一拍 +24 条平滑爬,不再 64ms/60 大块跳', async () => {
    vi.useFakeTimers();
    try {
      const many = Array.from({ length: 620 }, (_, i) => ({ seq: i + 1, ts: DAY1, kind: 'user', md: `m${i + 1}` }));
      mountChat(many as unknown as Seed[]);
      await flushed();
      expect(document.querySelectorAll('.entry-user').length).toBe(80); // 入口窗
      await act(async () => { vi.advanceTimersByTime(32); });
      expect(document.querySelectorAll('.entry-user').length).toBe(104); // 一拍 +24(跨度缩)
      await act(async () => { vi.advanceTimersByTime(32); });
      expect(document.querySelectorAll('.entry-user').length).toBe(128); // 逐拍续爬(节奏提频)
    } finally {
      vi.useRealTimers();
    }
  });

  it('切回驻留会话窗口不重爬:首帧只挂入口窗(免长帧),后台分批补齐到上次展开宽度(2026-11-17 实测卡顿根修)', async () => {
    vi.useFakeTimers(); // 同上:钉泵拍,补齐节奏可控
    try {
      const many = Array.from({ length: 620 }, (_, i) => ({ seq: i + 1, ts: DAY1, kind: 'user', md: `m${i + 1}` }));
      const mem = new Map();
      type ChatMem = NonNullable<Parameters<typeof Chat>[0]['chatMem']>;
      const chatMem: ChatMem = { get: (k) => mem.get(k), put: (k, v) => void mem.set(k, v) };
      const mount = (): void => {
        render(<Chat conn={connOf(many as unknown as Seed[])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} chatMem={chatMem} />);
      };
      mount();
      await flushed();
      expect(document.querySelectorAll('.entry-user').length).toBe(80); // 首挂:入口窗
      fireEvent.click(document.querySelector('.chat-earlier')!); // 手动步进 +300 → 380
      await flushed();
      expect(document.querySelectorAll('.entry-user').length).toBe(380);
      cleanup(); // 卸载写回缓存(renderWindow=380 随 chatMem.put 落座)
      mount();
      await flushed();
      // 2026-11-17 实测「切回仍卡」:同步重建整段缓存窗=长帧根因(500 条≈1075ms)——重挂首帧只挂入口窗
      expect(document.querySelectorAll('.entry-user').length).toBe(80);
      // 后台空闲补齐到上次窗口 380(24/32ms 一拍,不整段同步重建)
      for (let i = 0; i < 13; i += 1) await act(async () => { vi.advanceTimersByTime(32); });
      expect(document.querySelectorAll('.entry-user').length).toBe(380); // 追平缓存窗
      expect(document.querySelector('.chat-earlier')!.textContent).toContain('240'); // 窗口外=620-380
    } finally {
      vi.useRealTimers();
    }
  });

  it('刻度条按全量模型一次画完(2026-11-18 用户裁定):挂载窗 80 时刻度数=全量用户消息数', async () => {
    // jsdom 无布局:刻度条显隐/锚点走实测门控(rect+padding)——补最小布局桩(chat 口 800×600,pad 40)
    const rect = { width: 800, height: 600, top: 0, left: 40, right: 840, bottom: 600, x: 40, y: 0, toJSON: () => ({}) } as DOMRect;
    const origGBCR = Element.prototype.getBoundingClientRect;
    const origGCS = window.getComputedStyle;
    Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      return this.classList?.contains('chat') === true ? rect : origGBCR.call(this);
    };
    window.getComputedStyle = ((el: Element, pe?: string | null): CSSStyleDeclaration => {
      const st = pe === undefined ? origGCS(el) : origGCS(el, pe);
      return el.classList?.contains('chat') === true ? ({ ...st, paddingLeft: '40px' } as CSSStyleDeclaration) : st;
    }) as typeof getComputedStyle;
    try {
      const many = Array.from({ length: 620 }, (_, i) => ({ seq: i + 1, ts: DAY1, kind: 'user' as const, md: `m${i + 1}` }));
      mountChat(many);
      await flushed();
      expect(document.querySelectorAll('.entry-user').length).toBe(80); // 挂载窗仍是入口窗
      // 首亮沉降门 350ms:等过再断言(实机即此门)
      await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
      await flushed();
      // 刻度序列=全量 entries(620 条用户消息全有刻度),不再随挂载窗分批生长
      expect(document.querySelectorAll('.sx-rail-tick').length).toBe(620);
      // 2026-11-18 用户裁定「时刻显示视口下侧所属用户气泡轮次,没有空档期」:加亮按模型前缀和算。
      // jsdom 走尾部窗口(jsdom 无布局,回退路径仍 80 条=条目 540..619);线=滚动口下缘 600-40=560,
      // 估算块高 user=96/日分隔 46 → 窗内 5 号用户块(46+96*5=526≤560<622)=全量刻度第 545 枚
      const activeTicks = document.querySelectorAll('.sx-rail-tick.active');
      expect(activeTicks.length).toBe(1);
      expect(Array.from(document.querySelectorAll('.sx-rail-tick')).indexOf(activeTicks[0]!)).toBe(545);
    } finally {
      Element.prototype.getBoundingClientRect = origGBCR;
      window.getComputedStyle = origGCS;
    }
  });

  it('非贴底读历史窗口顶冻结(2026-11-17 实测「运行中滚到上面时不时跳到底部」根因①):流式追加不再推走正在读的行', async () => {
    vi.useFakeTimers();
    try {
      const many = Array.from({ length: 620 }, (_, i) => ({ seq: i + 1, ts: DAY1, kind: 'user', md: `m${i + 1}` }));
      saveScrollPos('s1', 500); // 非贴底存档(>80 阈值)→ stick 初值 false=阅读态
      mountChat(many as unknown as Seed[]);
      await flushed();
      expect(document.querySelectorAll('.entry-user').length).toBe(80); // 入口窗
      expect(document.querySelector('.chat-earlier')!.textContent).toContain('540'); // cut=540 基线
      fire({ type: 'user', text: 'stream-1', ts: Date.now() }); // 运行中流式追加三帧
      fire({ type: 'user', text: 'stream-2', ts: Date.now() });
      fire({ type: 'user', text: 'stream-3', ts: Date.now() });
      await flushed();
      // 旧实现 cut 随 entries.length 前移(540→543):正在读的行从窗口顶掉出,视口被逐步拽向底部
      expect(document.querySelector('.chat-earlier')!.textContent).toContain('540'); // 冻结不滑
      expect(document.querySelectorAll('.entry-user').length).toBe(83); // 追加条目落在窗口尾内
    } finally {
      saveScrollPos('s1', 0); // 清存档还原贴底语义(滚动存档模块级单例跨用例存活)
      vi.useRealTimers();
    }
  });
});



describe('冷打开禁用(2026-12-10 用户裁定「没有加载出最近的会话上下文时输入框保持禁用」)', () => {
  it('opening=true:快照落地后输入框仍禁用;冷开落定(opening=false)即恢复', async () => {
    const many = [{ seq: 1, ts: DAY1, kind: 'user' as const, md: 'hi' }];
    const view = render(<Chat conn={connOf(many)} sessionId="s1" connState="open" opening onBack={() => {}} sinkRef={sinkRef} active />);
    await flushed();
    expect((screen.getByLabelText('message input') as HTMLTextAreaElement).disabled).toBe(true);
    view.rerender(<Chat conn={connOf(many)} sessionId="s1" connState="open" opening={false} onBack={() => {}} sinkRef={sinkRef} active />);
    await flushed();
    expect((screen.getByLabelText('message input') as HTMLTextAreaElement).disabled).toBe(false);
    view.unmount();
  });
});

describe('热切换 keep-alive(2026-11-18 用户裁定「热切换必须无感」)', () => {
  it('active 翻转:转录 DOM 原样驻留(节点同实例),顶栏/输入卡仅前台渲染', async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ seq: i + 1, ts: DAY1, kind: 'user' as const, md: `m${i + 1}` }));
    const view = render(<Chat conn={connOf(many)} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} active />);
    await flushed();
    expect((screen.getByLabelText('message input') as HTMLTextAreaElement).disabled).toBe(false);
    const row = document.querySelector('.entry-user')!;
    expect(row).not.toBeNull();
    view.rerender(<Chat conn={connOf(many)} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} active={false} />);
    // 驻留态:输入卡/顶栏不渲染(免隐藏树里的重复控件与白渲),转录 DOM 原样保留
    expect(screen.queryByLabelText('message input')).toBeNull();
    expect(document.querySelector('.chat-title-text')).toBeNull();
    expect(document.querySelector('.entry-user')).toBe(row); // 同一 DOM 节点实例=零重挂
    view.rerender(<Chat conn={connOf(many)} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} active />);
    expect(screen.getByLabelText('message input')).toBeDefined(); // 切回:输入卡复原
    expect(document.querySelector('.entry-user')).toBe(row); // 转录仍未重挂
    view.unmount();
  });
});

describe('G14.31 轮折叠与辅助对话全新视图', () => {
  it('Worked 行点击折叠/展开该轮工具行;chevron 元素恒在(2026-10-24 裁定:完成即自动折叠——初始收合态)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'c1', input: { command: 'ls' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'c1' } });
    fire({ type: 'done', text: 'fin', ts: Date.now(), payload: { steps: 1, tokensUsed: 10 } });
    const runRow = document.querySelector('.entry-run.sealed')!;
    expect(runRow.getAttribute('aria-expanded')).toBe('false'); // done 即自动折叠
    expect(runRow.querySelector('.run-chev')).not.toBeNull();
    // 2026-11-26 终口径:封段折叠=只留终答——折叠壳收着,不露折叠行/工具行
    expect(document.querySelector('.seg-collapse.open')).toBeNull();
    expect(document.querySelector('.seg-collapse:not(.open) .entry-tool')).not.toBeNull(); // 仍挂载(收在闭合壳内)
    fireEvent.click(runRow); // 展开
    expect(runRow.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.seg-collapse.open .entry-tool')).not.toBeNull(); // 再点展开
    fireEvent.click(runRow); // 再收合
    expect(document.querySelector('.seg-collapse.open')).toBeNull();
  });

  it('G14.166 spawn 折叠行带子智能体名(label 必传;无 label 不出名,不回退 agent_id)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'spawn', ts: Date.now(), payload: { callId: 's1', input: { prompt: 'x', label: '架构分析' } } });
    fire({ type: 'tool-call', text: 'spawn', ts: Date.now(), payload: { callId: 's2', input: { prompt: 'x', agent_id: 'reviewer' } } });
    fire({ type: 'tool-call', text: 'spawn', ts: Date.now(), payload: { callId: 's3', input: { prompt: 'x' } } });
    const rows = [...document.querySelectorAll('.entry-tool')];
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('架构分析'); // label 同源(时间线卡/委派标签)
    expect(rows[1]!.textContent).not.toContain('reviewer'); // label 必传:无 label 不回退 agent_id
    expect(rows[2]!.textContent).not.toMatch(/spawn\s+\S/); // 无名:只出动词,不编名
  });

  it('create_agent_teammate / create_agent_team 折叠行名优先(创建团队成员|创建智能体团队 {名})', async () => {
    const onOpenAgent = vi.fn();
    render(<Chat conn={connOf([])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenAgent={onOpenAgent} />);
    await flushed();
    fire({ type: 'tool-call', text: 'create_agent_teammate', ts: Date.now(), payload: { callId: 'tm1', input: { name: '分析-内核架构', prompt: 'x' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'tm1' } });
    fire({ type: 'tool-call', text: 'create_agent_teammate', ts: Date.now(), payload: { callId: 'tm2', input: { prompt: 'x' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'tm2' } });
    fire({ type: 'tool-call', text: 'create_agent_team', ts: Date.now(), payload: { callId: 'ct0', input: { name: '调研组' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'ct0' } });
    const rows = [...document.querySelectorAll('.entry-tool')];
    expect(rows).toHaveLength(3);
    expect(rows[0]!.querySelector('.tool-badge-agent-teams')).toBeNull();
    const link = rows[0]!.querySelector('.tool-agent-link');
    expect(link).not.toBeNull();
    expect(link!.textContent).toContain('分析-内核架构');
    expect(rows[0]!.textContent).toMatch(/创建团队成员|Create team member/);
    fireEvent.click(link!);
    expect(onOpenAgent).toHaveBeenCalledWith('分析-内核架构', '分析-内核架构', 'x', undefined);
    expect(rows[1]!.textContent).toMatch(/创建团队成员|Create team member/); // 无名:只出动词
    expect(rows[2]!.textContent).toContain('调研组');
    expect(rows[2]!.textContent).toMatch(/创建智能体团队|Create agent team/);
  });

  it('task_wait 后台 spawn:展示名取 spawn 行 label(2026-12-08 统一 id,回执=<uuid> started in background — 名)', async () => {
    mountChat([
      {
        seq: 1,
        kind: 'tool',
        name: 'spawn',
        input: { prompt: '算一下', label: '后台spawn测试', background: true, agent_id: null, tools: null, isolation: null },
        result: { text: 'task_2c7e81d4-6b3a-4f2e-9a8d-1b2c3d4e5f60 started in background — 后台spawn测试 (output: /tmp/x.log)', ok: true },
        md: '',
      },
    ] as never);
    await flushed();
    fire({ type: 'tool-call', text: 'task_wait', ts: Date.now(), payload: { callId: 'w1', input: { taskIds: ['task_2c7e81d4-6b3a-4f2e-9a8d-1b2c3d4e5f60'], timeoutSeconds: 1800 } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'w1' } });
    const row = [...document.querySelectorAll('.entry-tool')].find((x) => /Wait|等待|task_wait/.test(x.textContent ?? '')); // 2026-12-07 动词分型:Waiting on subagents/等待子智能体
    expect(row?.textContent).toContain('后台spawn测试');
    expect(row?.querySelector('.tool-summary')?.textContent).not.toMatch(/task_2c7e81d4/);
  });

  it('G14.167 task_wait 折叠行带等待任务名(G14.172 转录自建映射:回执 id= 本名直查 create_agent_team_task 标题;null=全部后台任务;2026-12-08 统一 id 后旧台账剥尾/剥前缀兜底退役)', async () => {
    // 历史/重启场景板投影为空——任务名从转录里的 create_agent_team_task 回执重建(id=... → 标题)
    // P11 T7/T8:标题直读 entry.input 字段;任务 id 提取读 result 回执文本(tool md 恒空——夹具 md:'' 钉字段单源)
    const bid2 = 'task_1e2d3c4b-5a69-4788-9abb-cddeeff00112';
    const bid3 = 'task_9a8b7c6d-5e4f-4332-9110-aabbccddeeff';
    mountChat([
      { seq: 1, kind: 'tool', name: 'create_agent_team_task', input: { teamId: 'team-a', title: '分析：TUI 交互面', spec: 'x', dependsOn: null, assignee: null, executor: null, retryOf: null }, result: { text: `task "分析：TUI 交互面" created (id=${bid2}); wait with agent_team_task_wait taskIds=["${bid2}"] (or other board ids)`, ok: true }, md: '' },
      { seq: 2, kind: 'tool', name: 'create_agent_team_task', input: { teamId: 'team-a', title: '分析：GUI 交互面', spec: 'y', dependsOn: null, assignee: null, executor: null, retryOf: null }, result: { text: `task "分析：GUI 交互面" created (id=${bid3}); wait with agent_team_task_wait taskIds=["${bid3}"] (or other board ids)`, ok: true }, md: '' },
    ] as never);
    await flushed();
    fire({ type: 'tool-call', text: 'task_wait', ts: Date.now(), payload: { callId: 'w1', input: { taskIds: [bid2, bid3], timeoutSeconds: 1800 } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'w1' } });
    fire({ type: 'tool-call', text: 'task_wait', ts: Date.now(), payload: { callId: 'w3', input: { taskIds: null, timeoutSeconds: 30 } } });
    fire({ type: 'tool-result', text: 'done', ts: Date.now(), payload: { callId: 'w3' } });
    const rows = [...document.querySelectorAll('.entry-tool')].filter((x) => x.getAttribute('data-tool') === 'task_wait'); // 回执含 wait 字样,文本过滤会误捕 create 行——按工具名精确锚定
    // 2026-12-07 第三轮(每目标=独立完整 entry 行):w1 两目标拆两行,行间不再合并
    expect(rows[0]!.textContent).toContain('分析：TUI 交互面'); // 板 id 直查映射
    expect(rows[0]!.textContent).not.toContain('分析：GUI 交互面'); // 各行各目标
    expect(rows[1]!.textContent).toContain('分析：GUI 交互面');
    expect(rows[0]!.querySelector('.tool-summary')?.textContent).not.toContain(bid2.slice(0, 12)); // 折叠壳不显裸 id(展开体回执自带 id,不属展示面)
    expect(rows[2]!.textContent).toMatch(/全部后台任务|all background tasks/); // null 语义本地化
  });

  it('task_* 折叠行带任务名(update_agent_team_task/task_stop/set_dependency 经 taskNameOf;task_stop 完成态取回执 label;set_dependency 双名箭头;2026-12-08 统一 id 夹具)', async () => {
    const bid1 = 'task_6f5e4d3c-2b1a-4c9d-8e7f-001122334455';
    const bid2 = 'task_aabbccdd-eeff-4a1b-8c9d-6677889900aa';
    const stopId = 'task_77aa88bb-99cc-4d2e-9f30-441122334455';
    mountChat([
      // 标题直读 entry.input;任务 id 提取读 result 回执文本(tool md 恒空)
      { seq: 1, kind: 'tool', name: 'create_agent_team_task', input: { teamId: 'team-a', title: '架构评审', spec: 'x', dependsOn: null, assignee: null, executor: null, retryOf: null }, result: { text: `task "架构评审" created (id=${bid1}); wait with agent_team_task_wait taskIds=["${bid1}"] (or other board ids)`, ok: true }, md: '' },
      { seq: 2, kind: 'tool', name: 'create_agent_team_task', input: { teamId: 'team-a', title: '用例补齐', spec: 'y', dependsOn: null, assignee: null, executor: null, retryOf: null }, result: { text: `task "用例补齐" created (id=${bid2}); wait with agent_team_task_wait taskIds=["${bid2}"] (or other board ids)`, ok: true }, md: '' },
    ] as never);
    await flushed();
    fire({ type: 'tool-call', text: 'update_agent_team_task', ts: Date.now(), payload: { callId: 'r1', input: { taskId: bid1, action: 'assign', assignee: 'w1' } } });
    fire({ type: 'tool-result', text: 'assigned', ts: Date.now(), payload: { callId: 'r1' } });
    fire({ type: 'tool-call', text: 'task_stop', ts: Date.now(), payload: { callId: 'st1', input: { taskId: stopId } } });
    fire({ type: 'tool-result', text: `${stopId} stopped — 架构分析`, ts: Date.now(), payload: { callId: 'st1' } });
    fire({ type: 'tool-call', text: 'set_dependency', ts: Date.now(), payload: { callId: 'd1', input: { taskId: bid2, dependsOn: bid1 } } });
    fire({ type: 'tool-result', text: 'dependency added', ts: Date.now(), payload: { callId: 'd1' } });
    // 行过滤用规范化 en 标签(2026-11-05)+task_stop 行以回执内 exec id 锚定(折叠壳不显,textContent 全量含)
    const rows = [...document.querySelectorAll('.entry-tool')].filter((x) => /Update team task|Set dependency|77aa88bb/.test(x.textContent ?? ''));
    expect(rows).toHaveLength(3);
    // 断言钉折叠壳(.tool-summary)——entry 全量 textContent 含隐藏展开体(原始结果行自带 id,不属折叠行展示面)
    const sum = (i: number): string => rows[i]!.querySelector('.tool-summary')?.textContent ?? '';
    expect(sum(0)).toContain('架构评审'); // 板任务名跟行(转录映射)
    expect(sum(0)).not.toContain(bid1.slice(0, 12)); // 不显裸 id
    expect(sum(1)).toContain('架构分析'); // 后台 id 走回执 label 兜底(非 board 面)
    expect(sum(1)).not.toContain('77aa88bb'); // 不显台账长 id
    expect(sum(2)).toContain('用例补齐'); // set_dependency 双名:任务 ← 依赖目标
    expect(sum(2)).toContain('←');
    expect(sum(2)).toContain('架构评审');
  });

  it('task_stop 链接开后台任务页签(bg: 前缀);板面 task_* 仍开智能体团队', async () => {
    const onOpenTask = vi.fn();
    render(
      <Chat
        conn={connOf([])}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        onOpenTask={onOpenTask}
      />,
    );
    await flushed();
    fire({ type: 'tool-call', text: 'task_stop', ts: Date.now(), payload: { callId: 'st1', input: { taskId: 'exec-1' } } });
    fire({ type: 'tool-result', text: 'task exec-1 stopped (echo hello)', ts: Date.now(), payload: { callId: 'st1' } });
    fire({ type: 'tool-call', text: 'update_agent_team_task', ts: Date.now(), payload: { callId: 'u1', input: { taskId: 't1', action: 'assign', assignee: 'w1' } } });
    fire({ type: 'tool-result', text: 'assigned', ts: Date.now(), payload: { callId: 'u1' } });
    const stopLink = document.querySelector('.entry-tool .tool-agent-link') as HTMLElement;
    // hover 提示退役(2026-11-16 用户裁定「复合直觉的就不需要再加 hover」:蓝链手型已暗示可点);
    // 定位语义由点击承接,断言 data-tip 不在场防回潜
    expect(stopLink?.getAttribute('data-tip')).toBeNull();
    fireEvent.click(stopLink);
    expect(onOpenTask).toHaveBeenCalledWith('bg:exec-1');
    const boardLinks = [...document.querySelectorAll('.entry-tool .tool-agent-link')].filter((el) =>
      /t1/.test(el.getAttribute('data-task-ref') ?? el.textContent ?? ''),
    );
    expect(boardLinks.length).toBeGreaterThan(0);
    fireEvent.click(boardLinks[0]!);
    expect(onOpenTask).toHaveBeenCalledWith('t1');
  });

  it('G14.215 相邻同类已完成工具行>1 折为聚合头;点击展开成员平级铺开(原生工具行);计数 1 不聚合', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'read', ts: Date.now(), payload: { callId: 'r1', input: { path: 'a.ts' } } });
    fire({ type: 'tool-result', text: 'aaa', ts: Date.now(), payload: { callId: 'r1' } });
    expect(document.querySelector('.tool-group-head')).toBeNull(); // 计数 1:单行保持
    expect(document.querySelectorAll('.seg-inner > .entry-tool')).toHaveLength(1);
    fire({ type: 'tool-call', text: 'read', ts: Date.now(), payload: { callId: 'r2', input: { path: 'b.ts' } } });
    fire({ type: 'tool-result', text: 'bbb', ts: Date.now(), payload: { callId: 'r2' } });
    const head = document.querySelector('.tool-group-head')!;
    expect(head.textContent).toMatch(/Read files ×2|查阅了 2 次文件/); // 聚合头计数文案(2026-11-13 taxonomy:查阅组)
    const members = document.querySelector('.tool-group-members')!;
    expect(members.classList.contains('open')).toBe(false); // 缺省收起
    expect(members.querySelectorAll('.entry-tool')).toHaveLength(2); // 成员挂载但 CSS 收起
    fireEvent.click(head);
    const open = document.querySelector('.tool-group-members.open');
    expect(open).not.toBeNull(); // 点击展开
    expect(open!.querySelectorAll('.entry-tool')).toHaveLength(2); // 成员平级铺开
    expect(open!.querySelector('.entry-tool .tool-summary')).not.toBeNull(); // 成员=原生工具行(折叠壳保持)
  });

  it('G14.215 2026-10-25 裁定:运行中单条=原生行,第二个同类出牌才成组(计数≥2,头流光)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'task_wait', ts: Date.now(), payload: { callId: 'w1', input: { taskIds: ['t1'] } } });
    // 单条等待任务=原生行(流光「正在等待任务」),不聚合
    expect(document.querySelector('.tool-group-head')).toBeNull();
    const solo = document.querySelector('.seg-inner > .entry-tool .tool-summary')!;
    expect(solo.querySelector('.exec-running-text')?.textContent).toContain('Waiting for tasks');
    fire({ type: 'tool-call', text: 'task_wait', ts: Date.now(), payload: { callId: 'w2', input: { taskIds: ['t2'] } } });
    // 第二个同类执行时才成组:计数 ×2+头流光
    const head = document.querySelector('.tool-group-head')!;
    expect(head.textContent).toMatch(/Waited on tasks ×2|等待了 2 项任务/);
    expect(head.querySelector('.exec-running-text')).not.toBeNull();
    expect(document.querySelectorAll('.tool-group-members .entry-tool')).toHaveLength(2);
    expect(document.querySelector('.tool-ghost')).toBeNull(); // 成组原地显示,无渐收过程(2026-10-27 裁定)
  });

  it('G14.215 运行中直进组(计数实时增+头流光;2026-10-22 裁定取消「执行行→归并」动作);ghost 只承载完成单行归并', async () => {
    mountChat([]);
    await flushed();
    // 2026-11-13:exec 分组读模型声明 kind——只读步骤显式声明 'inspect' 即并入查阅组
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'e1', input: { command: 'ls', kind: 'inspect' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'e1' } });
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'e2', input: { command: 'pwd', kind: 'inspect' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'e2' } });
    expect(document.querySelector('.tool-group-head')!.textContent).toMatch(/Read files ×2|查阅了 2 次文件/);
    expect(document.querySelector('.tool-ghost')).toBeNull(); // 成组原地显示,无渐收过程(2026-10-27 裁定)
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'e3', input: { command: 'cat app.log', kind: 'inspect' } } });
    // 运行中直进组:计数 ×3 实时增+头流光,无独立行无 ghost(成员行流光标签+命令同行)
    expect(document.querySelector('.tool-group-head')!.textContent).toMatch(/Read files ×3|查阅了 3 次文件/);
    expect(document.querySelector('.tool-group-head')!.querySelector('.exec-running-text')).not.toBeNull();
    expect(document.querySelectorAll('.tool-group-members .entry-tool')).toHaveLength(3);
    expect(document.querySelectorAll('.seg-inner > .entry-tool')).toHaveLength(0);
    expect(document.querySelector('.tool-ghost')).toBeNull(); // 直进组不经归并动画
    fire({ type: 'tool-result', text: 'hi', ts: Date.now(), payload: { callId: 'e3' } });
    // 完成:计数 ×3 恒定,流光退场;taxonomy 后 3 条只读 exec 仍归查阅组(2026-11-13 裁定),
    // 组名不因收束回到旧的「执行了 N 次命令」——上一条运行中断言同款
    expect(document.querySelector('.tool-group-head')!.textContent).toMatch(/Read files ×3|查阅了 3 次文件/);
    expect(document.querySelector('.tool-group-head')!.querySelector('.exec-running-text')).toBeNull();
    expect(document.querySelectorAll('.tool-group-members .entry-tool')).toHaveLength(3);
    expect(document.querySelectorAll('.seg-inner > .entry-tool')).toHaveLength(0);
  });
  it('滚动到顶自动回放(批2):scroll 事件硬顶触发步进,无需点击', async () => {
    const many = Array.from({ length: 620 }, (_, i) => ({ seq: i + 1, ts: DAY1, kind: 'user', md: `auto${i + 1}` }));
    mountChat(many as unknown as Seed[]);
    await flushed();
    const initial = document.querySelectorAll('.entry-user').length;
    expect(initial).toBeLessThanOrEqual(100); // 入口窗口=80(裁定量),非全量
    fireEvent.scroll(document.querySelector('.chat')!); // 硬顶 scrollTop=0 触发步进
    await flushed();
    // 2026-11-18:滚顶自动回放改小步(24)——单帧挂载量小=滚动不顿;手动点「显示更早」仍取大步 300
    expect(document.querySelectorAll('.entry-user').length).toBe(initial + 24);
  });

  it('G14.2xx 流式期间滚轮上翻立即脱离贴底跟随(wheel 意图直判)', async () => {
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 2000 });
    const raf = installRafStub(); // 归底 rAF 化后赋值在帧回调——排水确定性触发,不靠 jsdom 帧时钟
    try {
      mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
      await flushed();
      const el = document.querySelector('.chat') as HTMLElement;
      // 回归锚:仅改 scrollTop 未派 scroll 时 stick 仍真——重渲归底拉回
      el.scrollTop = 1450;
      fire({ type: 'token', text: '答1', ts: Date.now() });
      await flushed();
      raf.drain();
      expect(el.scrollTop).toBe(2000);
      // 滚轮上翻意图:立即放手——后续流式重渲不再拉回(scrollTop 保持用户位置);
      // 在途回调 flush 时重核 stick,放手即弃
      el.scrollTop = 1450;
      fireEvent.wheel(el, { deltaY: -100 });
      fire({ type: 'token', text: '答2', ts: Date.now() });
      await flushed();
      raf.drain();
      expect(el.scrollTop).toBe(1450);
    } finally {
      raf.restore();
      delete proto.clientHeight;
      delete proto.scrollHeight;
    }
  });

  it('贴底非对称闩:距底 50 的 scroll 即放手,流式/思考帧不再拉回(旧 80 磁区根修)', async () => {
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 2000 });
    const raf = installRafStub();
    try {
      mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
      await flushed();
      const el = document.querySelector('.chat') as HTMLElement;
      el.scrollTop = 2000;
      fireEvent.scroll(el);
      raf.drain();
      // 上滑至距底 50(<80 旧磁区会重贴):scroll 闩应放手
      el.scrollTop = 1450;
      fireEvent.scroll(el);
      fire({ type: 'reasoning', text: '想一想', ts: Date.now() });
      await flushed();
      raf.drain();
      expect(el.scrollTop).toBe(1450);
      // 真正回底(<4)才恢复跟随
      el.scrollTop = 1998;
      fireEvent.scroll(el);
      fire({ type: 'reasoning', text: '继续', ts: Date.now() });
      await flushed();
      raf.drain();
      expect(el.scrollTop).toBe(2000);
    } finally {
      raf.restore();
      delete proto.clientHeight;
      delete proto.scrollHeight;
    }
  });

  it('G14.2xx 内容帧贴底在提交后/绘制前同步落底(2026-11-20 流式尾段跳动根修);rAF 兜底同帧只调度一次', async () => {
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 2000 });
    const raf = installRafStub();
    try {
      mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
      await flushed();
      const el = document.querySelector('.chat') as HTMLElement;
      raf.drain(); // 排掉挂载期一次性归底(清在途槽),后续才能量到兜底调度
      raf.reset(); // 挂载期一次性 rAF(ChatRail settle/滚动条等)已入队,计数清零只量贴底调度
      // 同帧三次内容渲染(三次 act,均先于帧回调排水):内容帧 layout 贴底已同步生效——
      // 旧实现在 rAF flush 前恒 0,绘制帧里流式尾段留在视口外(用户实测长代码块末段上下跳)
      fire({ type: 'token', text: '一', ts: Date.now() });
      await flushed();
      expect(el.scrollTop).toBe(2000);
      fire({ type: 'token', text: '二', ts: Date.now() });
      await flushed();
      expect(el.scrollTop).toBe(2000);
      fire({ type: 'token', text: '三', ts: Date.now() });
      await flushed();
      expect(el.scrollTop).toBe(2000);
      // 兜底 rAF 路径仍在(非内容增高面),排水后贴底位不回退
      raf.drain();
      expect(el.scrollTop).toBe(2000);
    } finally {
      raf.restore();
      delete proto.clientHeight;
      delete proto.scrollHeight;
    }
  });

  it('G14.2xx 流式行结构块实时晋升:表格分隔行落定即渲染 <table>,行到行显', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'token', text: '前置段一。\n\n| 名 | 值 |\n| --- | --- |\n', ts: Date.now() });
    await flushed();
    // 表格骨架实时可见(不再等整块流完才现形)
    expect(document.querySelector('.entry-assistant table')).not.toBeNull();
    fire({ type: 'token', text: '| a | 1 |\n', ts: Date.now() });
    await flushed();
    expect(document.querySelectorAll('.entry-assistant tbody tr')).toHaveLength(1);
  });

  it('mermaid 流式 live 试渲(2026-10-30):半截围栏随流成图(无 code-block/无错误面);闭合迁头块缓存命中零重渲,后文可见', async () => {
    const renderMock = (await import('mermaid')).default.render as ReturnType<typeof vi.fn>;
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    const chart = ['stateDiagram-v2', '', '[*] --> pending', '', 'state "terminal 终态" as terminal'].join('\n');
    fire({ type: 'token', text: ['图：', '', '```mermaid', chart].join('\n'), ts: Date.now() });
    await waitFor(() => expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"]')).not.toBeNull(), { timeout: 5_000 });
    expect(document.querySelector('.entry-assistant .code-block')).toBeNull();
    expect(document.querySelector('.entry-assistant .mermaid-error')).toBeNull();
    expect(renderMock.mock.calls.at(-1)?.[1]).toBe(chart); // 全文候选优先(末行完整=零滞后)
    const calls = renderMock.mock.calls.length;
    fire({ type: 'token', text: '\n```\n\n后文说明一行', ts: Date.now() });
    await waitFor(() => expect(document.body.textContent ?? '').toContain('后文说明一行'));
    expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"]')).not.toBeNull();
    expect(document.querySelector('.entry-assistant .mermaid-draft')).toBeNull(); // 迁头块初始态命中 live 单槽缓存,零闪
    expect(renderMock.mock.calls.length).toBe(calls); // 闭合不重渲
  });

  it('mermaid 流式 live 试渲失败:半截语法落中性占位(源码零外露/零错误面/无 SVG);闭合后正式渲仍败才落错误态', async () => {
    const renderMock = (await import('mermaid')).default.render as ReturnType<typeof vi.fn>;
    const original = renderMock.getMockImplementation();
    renderMock.mockImplementation(() => Promise.reject(new Error('Parse error on line 2')));
    try {
      mountChat([]);
      await flushed();
      fire({ type: 'model-start', ts: Date.now() });
      const base = renderMock.mock.calls.length;
      fire({ type: 'token', text: ['图：', '', '```mermaid', 'stateDiagram-v2', '[*] --> pen'].join('\n'), ts: Date.now() });
      await waitFor(() => expect(renderMock.mock.calls.length).toBeGreaterThanOrEqual(base + 2), { timeout: 5_000 }); // 全文+逐行回退候选均试过
      await flushed();
      const draft = document.querySelector('.entry-assistant .mermaid-draft');
      expect(draft).not.toBeNull();
      expect(draft!.querySelector('.mermaid-pending-spin')).not.toBeNull(); // 转圈占位(2026-11-07 撤软源码,无文案)
      expect(draft!.textContent).not.toContain('stateDiagram-v2'); // 源码不外露
      expect(document.querySelector('.entry-assistant .mermaid-error')).toBeNull();
      expect(document.querySelector('.entry-assistant .mermaid-svg')).toBeNull();
      fire({ type: 'token', text: '\n```\n\n后文', ts: Date.now() });
      expect(await screen.findByTestId('mermaid-error', {}, { timeout: 5_000 })).toBeTruthy();
    } finally {
      renderMock.mockImplementation(original ?? (() => Promise.resolve({ svg: '<svg/>' })));
    }
  });

  it('mermaid 块作用域语法(erDiagram)解析荒漠期:候选逐行回退到最近可解析边界成图,图按块生长(2026-11-07 用户报障「输出时露源码」)', async () => {
    const renderMock = (await import('mermaid')).default.render as ReturnType<typeof vi.fn>;
    const original = renderMock.getMockImplementation();
    // 模拟 mermaid 语法块作用域:实体块 `{` 未闭合期间任何前缀解析失败,闭合即成功
    renderMock.mockImplementation((_id: string, src: string) =>
      src.includes('{') && !src.includes('}') ? Promise.reject(new Error('Parse error')) : Promise.resolve({ svg: '<svg/>' }),
    );
    try {
      mountChat([]);
      await flushed();
      fire({ type: 'model-start', ts: Date.now() });
      const boundary = 'erDiagram\n    ORDER ||--o{ ORDER_ITEM : "包含"'; // 块前边界(可解析)
      const desert = boundary + '\n    ORDER {\n        bigint id PK'; // 荒漠(块打开)
      fire({ type: 'token', text: ['图：', '', '```mermaid', desert].join('\n'), ts: Date.now() });
      // 全文在荒漠内失败→回退候选命中块前边界并成图(图随块边界生长,不再露源码)
      await waitFor(() => expect(renderMock.mock.calls.some((c) => c[1] === boundary)).toBeTruthy(), { timeout: 5_000 });
      await waitFor(() => expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"]')).not.toBeNull(), { timeout: 5_000 });
      expect(document.querySelector('.entry-assistant .mermaid-draft')).toBeNull();
      // 块闭合:下一窗全文成功,生长为整图
      fire({ type: 'token', text: '\n    }', ts: Date.now() });
      await waitFor(() => expect(renderMock.mock.calls.at(-1)?.[1]).toBe(desert + '\n    }'), { timeout: 5_000 });
    } finally {
      renderMock.mockImplementation(original ?? (() => Promise.resolve({ svg: '<svg/>' })));
    }
  });

  it('mermaid 失败残留清理(2026-10-30「显示不出来了」根修):mermaid 12.1 失败时把临时容器 #d<id> 留在 body——suppressErrorRendering 开+catch 兜底清,body 零残留', async () => {
    const mermaidMod = await import('mermaid');
    const renderMock = mermaidMod.default.render as ReturnType<typeof vi.fn>;
    const initMock = mermaidMod.default.initialize as ReturnType<typeof vi.fn>;
    const original = renderMock.getMockImplementation();
    renderMock.mockImplementation((id: string) => {
      const leak = document.createElement('div'); // 模拟 parse 失败:错误图容器先挂 body 再 throw(removeTempElements 在 throw 之后,永不执行)
      leak.id = `d${id}`;
      document.body.appendChild(leak);
      return Promise.reject(new Error('Parse error'));
    });
    try {
      mountChat([]);
      await flushed();
      fire({ type: 'model-start', ts: Date.now() });
      const base = renderMock.mock.calls.length;
      fire({ type: 'token', text: ['```mermaid', 'graph TD', 'A-->'].join('\n'), ts: Date.now() });
      await waitFor(() => expect(renderMock.mock.calls.length).toBeGreaterThanOrEqual(base + 2), { timeout: 5_000 }); // live 两候选均败
      fire({ type: 'token', text: '\n```\n', ts: Date.now() });
      expect(await screen.findByTestId('mermaid-error', {}, { timeout: 5_000 })).toBeTruthy(); // 闭合正式渲亦败
      expect(document.querySelectorAll('body > div[id^="dmmd-"]')).toHaveLength(0);
      expect(initMock.mock.calls.at(-1)?.[0]).toMatchObject({ suppressErrorRendering: true });
    } finally {
      renderMock.mockImplementation(original ?? (() => Promise.resolve({ svg: '<svg/>' })));
    }
  });

  it('mermaid 流式 live 试渲:后续半截语法失败保留上一成图帧,不回退源码(防图↔源码闪烁)', async () => {
    const renderMock = (await import('mermaid')).default.render as ReturnType<typeof vi.fn>;
    const original = renderMock.getMockImplementation();
    renderMock.mockImplementation((_id: string, src: string) =>
      src.includes('BROKEN') ? Promise.reject(new Error('Parse error')) : Promise.resolve({ svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' }),
    );
    try {
      mountChat([]);
      await flushed();
      fire({ type: 'model-start', ts: Date.now() });
      fire({ type: 'token', text: ['图：', '', '```mermaid', 'graph TD', 'A-->B'].join('\n'), ts: Date.now() });
      await waitFor(() => expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"]')).not.toBeNull(), { timeout: 5_000 });
      fire({ type: 'token', text: '\nBROKEN', ts: Date.now() });
      // 节流到期试渲:全文(含 BROKEN)败,退末行候选与已成图同源 → 跳过;上一帧保留
      await waitFor(() => expect(renderMock.mock.calls.some((c) => String(c[1]).includes('BROKEN'))).toBe(true), { timeout: 3_000 });
      await flushed();
      expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"]')).not.toBeNull();
      expect(document.querySelector('.entry-assistant .mermaid-draft')).toBeNull();
    } finally {
      renderMock.mockImplementation(original ?? (() => Promise.resolve({ svg: '<svg/>' })));
    }
  });

  it('mermaid 流式 live:连发 token 不作废在途渲染——流未停即成图且流停后补到最新帧(2026-10-30「只渲染一段不往下长」根修;此前每 token 清理实例,连续流式下在途全丢)', async () => {
    const renderMock = (await import('mermaid')).default.render as ReturnType<typeof vi.fn>;
    const original = renderMock.getMockImplementation();
    renderMock.mockImplementation(
      (_id: string, src: string) => new Promise((res) => setTimeout(() => res({ svg: `<svg data-lines="${src.split('\n').length}"></svg>` }), 60)),
    );
    try {
      mountChat([]);
      await flushed();
      fire({ type: 'model-start', ts: Date.now() });
      fire({ type: 'token', text: '```mermaid\ngraph TD\n', ts: Date.now() });
      let firstSvgAt = -1;
      for (let i = 0; i < 50; i += 1) {
        await new Promise((r) => setTimeout(r, 20)); // token 间隔 20ms < render 60ms:在途恒有后续 token
        fire({ type: 'token', text: `N${i}-->N${i + 1}\n`, ts: Date.now() });
        if (firstSvgAt < 0 && document.querySelector('.entry-assistant [data-testid="mermaid-svg"]') !== null) firstSvgAt = i;
      }
      expect(firstSvgAt).toBeGreaterThanOrEqual(0); // 流进行中已成图
      expect(firstSvgAt).toBeLessThan(45);
      await waitFor(
        () => {
          const svg = document.querySelector('.entry-assistant [data-testid="mermaid-svg"] svg');
          expect(Number(svg?.getAttribute('data-lines'))).toBeGreaterThanOrEqual(50); // 尾随补渲最新帧(graph TD+50 边)
        },
        { timeout: 3_000 },
      );
    } finally {
      renderMock.mockImplementation(original ?? (() => Promise.resolve({ svg: '<svg/>' })));
    }
  });

  it('mermaid 闭合零闪(2026-10-30「输出完时闪现源码再显示 svg」):末 token 与闭合同帧(live 未渲全文)→新实例以前缀帧占位,正式渲落定替换,全程无软源码', async () => {
    const renderMock = (await import('mermaid')).default.render as ReturnType<typeof vi.fn>;
    const original = renderMock.getMockImplementation();
    renderMock.mockImplementation((_id: string, src: string) => Promise.resolve({ svg: `<svg data-lines="${src.split('\n').length}"></svg>` }));
    try {
      mountChat([]);
      await flushed();
      fire({ type: 'model-start', ts: Date.now() });
      fire({ type: 'token', text: '```mermaid\ngraph TD\nA-->B', ts: Date.now() });
      await waitFor(() => expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"] svg')?.getAttribute('data-lines')).toBe('2'), { timeout: 5_000 });
      fire({ type: 'token', text: '\nB-->C\n```\n\n后文', ts: Date.now() }); // 新行+闭合同帧:live 从未渲过 3 行全文
      // fire 同步提交后、正式渲落定前:占位帧(2 行)在场,不落源码
      expect(document.querySelector('.entry-assistant .mermaid-draft')).toBeNull();
      expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"] svg')?.getAttribute('data-lines')).toBe('2');
      await flushed();
      await waitFor(() => expect(document.querySelector('.entry-assistant [data-testid="mermaid-svg"] svg')?.getAttribute('data-lines')).toBe('3'), { timeout: 5_000 }); // 正式渲替换
      expect(document.querySelector('.entry-assistant .mermaid-draft')).toBeNull();
    } finally {
      renderMock.mockImplementation(original ?? (() => Promise.resolve({ svg: '<svg/>' })));
    }
  });

  it('正文目录芯片分流(2026-10-30 用户裁定「点目录=左侧菜单对应目录定位展开;区外按打开方式外开」):尾斜杠芯片→DirOpenerContext(opener),文件芯片不走 opener', async () => {
    const opener = vi.fn();
    render(
      <DirOpenerContext.Provider value={opener}>
        <Chat
          conn={connOf([{ seq: 2, ts: DAY1, kind: 'assistant', md: '结构:[src](src/) 与 [pom](pom.xml)'}])}
          sessionId="s1"
          connState="open"
          onBack={() => {}}
          sinkRef={sinkRef}
        />
      </DirOpenerContext.Provider>,
    );
    await flushed();
    const srcChip = screen.getByText('src').closest('.file-link');
    expect(srcChip).not.toBeNull();
    fireEvent.click(srcChip!);
    expect(opener).toHaveBeenCalledTimes(1);
    expect(opener).toHaveBeenCalledWith('src/');
    fireEvent.click(screen.getByText('pom.xml').closest('.file-link')!); // 文件芯片:不开 opener(无 onOpenFile 面,零动作)
    expect(opener).toHaveBeenCalledTimes(1);
  });

  it('2026-10-25 裁定:在途尾块恒进解析器(实时渲染从上层统一定,不枚举结构前缀)——代码块/行内代码/引用行/散文逐 token 成形', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    // 未闭合代码围栏:流中即渲染 <pre><code>(此前要等空行晋升到头才高亮)
    fire({ type: 'token', text: '看代码：\n\n```ts\nconst a = ', ts: Date.now() });
    await flushed();
    expect(document.querySelector('.entry-assistant .entry-stream-tail-md pre code')).not.toBeNull();
    // 散文尾块同样走 markdown:行内代码实时成形(此前纯文本直出);引用行晋升到头后保持
    fire({ type: 'token', text: '1;\n```\n\n> 引用一行\n\n结论：用 `tailIsStructured` 已删', ts: Date.now() });
    await flushed();
    const tailCodes = Array.from(document.querySelectorAll('.entry-assistant .entry-stream-tail-md code'));
    expect(tailCodes.some((c) => c.textContent?.includes('tailIsStructured'))).toBe(true);
    expect(document.querySelector('.entry-assistant blockquote')).not.toBeNull();
    // 晋升后(done):整段终渲染,围栏块与引用保持
    fire({ type: 'done', text: '看代码：\n\n```ts\nconst a = 1;\n```\n\n> 引用一行\n\n结论：用 `tailIsStructured` 已删', ts: Date.now() });
    await flushed();
    expect(document.querySelector('.entry-assistant pre code')).not.toBeNull();
    expect(document.querySelector('.entry-assistant blockquote')).not.toBeNull();
  });

  it('流式尾块末元素 margin 收口(2026-12-19 用户实测「正文后运行态工具/思考行行距被加高」根修锚):尾包裹层内末元素与封口态直子收口同口径,段距幽灵不得悬在正文与后续行之间', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../app.css'), 'utf8');
    expect(css).toMatch(/\.entry-md-body > \.entry-stream-block:last-child > :last-child \{ margin-bottom: 0; \}/);
    expect(css).toMatch(/\.entry-md-body > \.entry-stream-block:first-child > :first-child \{ margin-top: 0; \}/);
    // 封口态既有收口(参照底):末块直挂 .entry-md-body 时 margin 归零
    expect(css).toMatch(/\.entry-md-body > :last-child \{ margin-bottom: 0; \}/);
  });

  it('2026-10-25 数学公式管线:行内 $...$ 与块级 $$...$$ 经 remark-math+rehype-katex 出 KaTeX(此前裸文)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'token', text: '质能方程 $E = mc^2$。\n\n$$ \\sum_{i=1}^{n} i = \\frac{n(n+1)}{2} $$', ts: Date.now() });
    await flushed();
    // 流式尾块即渲染(行内公式在尾块,块级随流生长)
    expect(document.querySelector('.entry-assistant .katex')).not.toBeNull();
    fire({ type: 'done', text: '质能方程 $E = mc^2$。\n\n$$ \\sum_{i=1}^{n} i = \\frac{n(n+1)}{2} $$', ts: Date.now() });
    await flushed();
    // done 终渲染:行内+块级两枚 KaTeX,定界符消失(textContent 含 MathML annotation 源码属 katex 正常结构)
    expect(document.querySelectorAll('.entry-assistant .katex').length).toBeGreaterThanOrEqual(2);
    expect(document.querySelector('.entry-assistant')?.textContent).not.toContain('$$');
    expect(document.querySelector('.entry-assistant')?.textContent?.startsWith('质能方程')).toBe(true);
  });

  it('2026-10-25 扩展语法:==高亮== 出 mark,<u> 行内 HTML 经 raw+sanitize 出 u(script 仍被滤)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'done', text: '普通文本。==高亮文本==、<u>下划线</u>。', ts: Date.now() });
    await flushed();
    expect(document.querySelector('.entry-assistant mark')?.textContent).toBe('高亮文本');
    expect(document.querySelector('.entry-assistant u')?.textContent).toBe('下划线');
    // sanitize 纪律:script 标签不落地
    expect(document.querySelector('.entry-assistant script')).toBeNull();
  });

  it('G14.215 禁止重排:非同类行切断分组,组只吃相邻同类(布局顺序=出牌顺序)', async () => {
    mountChat([]);
    await flushed();
    const fireRead = (id: string, p: string): void => {
      fire({ type: 'tool-call', text: 'read', ts: Date.now(), payload: { callId: id, input: { path: p } } });
      fire({ type: 'tool-result', text: 'x', ts: Date.now(), payload: { callId: id } });
    };
    fireRead('r1', 'a.ts');
    // exec 缺 kind(旧调用/模型未声明)=执行类,恒独立行不并入查阅组(2026-11-13)
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'e1', input: { command: 'ls' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'e1' } });
    fireRead('r2', 'b.ts');
    fireRead('r3', 'c.ts');
    const kids = [...document.querySelectorAll('.seg-inner > *')];
    expect(kids[0]!.classList.contains('entry-tool')).toBe(true); // read 单行(计数 1)
    expect(kids[1]!.classList.contains('entry-tool')).toBe(true); // exec 独立行(不被吞)
    expect(kids[2]!.classList.contains('tool-group')).toBe(true); // 相邻 read×2 成组
    expect(kids[2]!.querySelectorAll('.tool-group-members .entry-tool')).toHaveLength(2);
    expect(document.querySelectorAll('.tool-group-head')).toHaveLength(1); // 全段仅一组
  });

  it('2026-11-13 分组 taxonomy:声明 kind=inspect 的 exec 与 read/grep/glob 同类成组;webfetch/websearch 归「搜索了 N 次网页」', async () => {
    mountChat([]);
    await flushed();
    const fireTool = (id: string, name: string, input: Record<string, unknown>): void => {
      fire({ type: 'tool-call', text: name, ts: Date.now(), payload: { callId: id, input } });
      fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: id } });
    };
    fireTool('r1', 'read', { path: 'a.ts' });
    fireTool('e1', 'exec', { command: 'git status', kind: 'inspect' });
    fireTool('g1', 'grep', { pattern: 'x' });
    const head = document.querySelector('.tool-group-head')!;
    expect(head.textContent).toMatch(/Read files ×3|查阅了 3 次文件/); // 三种查阅面同类合一
    expect(document.querySelectorAll('.tool-group-head')).toHaveLength(1);
    // 搜索组:webfetch + websearch 相邻成组,与查阅组不同类(被非同类切断)
    fireTool('w1', 'websearch', { query: 'codex' });
    fireTool('w2', 'webfetch', { url: 'https://example.com' });
    const heads = [...document.querySelectorAll('.tool-group-head')];
    expect(heads).toHaveLength(2);
    expect(heads[1]!.textContent).toMatch(/Searched the web ×2|搜索了 2 次网页/);
  });

  it('G14.168 create_agent_team_task 折叠行带任务名;zh 态动词本地化(en 态规范化标签;未登记工具回退原名)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'create_agent_team_task', ts: Date.now(), payload: { callId: 'ct1', input: { teamId: 'team-a', title: '架构分析', spec: 'x', dependsOn: null, assignee: null, executor: null, retryOf: null } } });
    fire({ type: 'tool-result', text: 'created', ts: Date.now(), payload: { callId: 'ct1' } });
    let row = [...document.querySelectorAll('.entry-tool')].at(-1)!;
    expect(row.textContent).toContain('Create team task'); // en 态规范化标签(2026-11-05 裁定)
    expect(row.textContent).toContain('架构分析'); // 任务名跟行
    // zh 态:已渲染行不回溯,新入行即中文化
    setLanguage('zh');
    try {
      fire({ type: 'tool-call', text: 'create_agent_team_task', ts: Date.now(), payload: { callId: 'ct2', input: { teamId: 'team-a', title: '测试构建', spec: 'y', dependsOn: null, assignee: null, executor: null, retryOf: null } } });
      fire({ type: 'tool-result', text: 'created', ts: Date.now(), payload: { callId: 'ct2' } });
      row = [...document.querySelectorAll('.entry-tool')].at(-1)!;
      expect(row.textContent).toContain('创建团队任务');
      expect(row.querySelector('.tool-badge-agent-teams')).toBeNull();
      expect(row.textContent).toContain('测试构建');
      // 未登记工具(MCP 面)回退原名不硬翻
      fire({ type: 'tool-call', text: 'mcp_foo_bar', ts: Date.now(), payload: { callId: 'm1', input: {} } });
      fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'm1' } });
      row = [...document.querySelectorAll('.entry-tool')].at(-1)!;
    expect(row.textContent).toContain('mcp_foo_bar');
    } finally {
      setLanguage('en');
    }
  });

  it('G14.171 spawn 行子智能体名=蓝色链接,点击上抛 onOpenAgent(label, title)', async () => {
    const onOpenAgent = vi.fn();
    const first = render(<Chat conn={connOf([])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenAgent={onOpenAgent} />);
    await flushed();
    fire({ type: 'tool-call', text: 'spawn', ts: Date.now(), payload: { callId: 'sp1', input: { prompt: 'x', label: '分析：架构与运行时装配' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'sp1' } });
    const link = document.querySelector('.tool-agent-link');
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain('分析：架构与运行时装配');
    fireEvent.click(link!);
    expect(onOpenAgent).toHaveBeenCalledWith('分析：架构与运行时装配', '分析：架构与运行时装配', 'x', undefined); // G14.175 第三参=spawn prompt
    first.unmount();
    // 无 onOpenAgent(测试桩缺省):回落纯文本不渲染链接
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'spawn', ts: Date.now(), payload: { callId: 'sp2', input: { prompt: 'x', label: '分析' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'sp2' } });
    expect(document.querySelector('.tool-agent-link')).toBeNull();
  });

  it('2026-10-25 裁定:spawn 行点击上抛的 prompt 全量不截断(>2000 字任务说明原样透传,agent 页签任务带完整)', async () => {
    const onOpenAgent = vi.fn();
    render(<Chat conn={connOf([])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenAgent={onOpenAgent} />);
    await flushed();
    const longPrompt = 'A'.repeat(2500) + 'NOTE: the working tree is the source of truth';
    fire({ type: 'tool-call', text: 'spawn', ts: Date.now(), payload: { callId: 'sp3', input: { prompt: longPrompt, label: '评审' } } });
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'sp3' } });
    fireEvent.click(document.querySelector('.tool-agent-link')!);
    expect(onOpenAgent).toHaveBeenCalledWith('评审', '评审', longPrompt, undefined); // 尾段在场=未被 slice(0,2000) 截断
  });

  it('辅助对话自身记录随种子落屏(重开/重启恢复不清空)', async () => {
    render(
      <Chat
        conn={connOf([
          { seq: 1, kind: 'user', md: '旧问题' },
          { seq: 2, kind: 'assistant', md: '旧回答' },
        ])}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
      />,
    );
    await flushed();
    // side fork 档零继承转录行,种子=辅助对话自身往来,必须可见
    expect(document.body.textContent).toContain('旧问题');
    expect(document.body.textContent).toContain('旧回答');
  });
});

describe('G14.41 write 行 diffstat 保留', () => {
  it('write 行:路径省略时 +N -M 仍在行尾(宽度保留,不随省略消失)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'tool-call', text: 'write', ts: Date.now(), payload: { callId: 'w1', input: { path: 'D:/very/long/path/demo-repo-path.md', content: 'x' } } });
    fire({ type: 'tool-result', text: 'written +1 -0', ts: Date.now(), payload: { callId: 'w1' } });
    expect(document.querySelector('.tool-stat-add')?.textContent).toContain('+1');
    expect(document.querySelector('.tool-stat-del')?.textContent).toContain('-0');
    // 路径省略(ellipsis 类在场)不影响 stat 渲染
    expect(document.querySelector('.tool-file-base')?.className).toContain('tool-file-base');
  });
});


describe('G14.177 顶栏动态计数按钮', () => {
  // 2026-11-17 开发者模式减法:普通态顶栏计数组整体收起,本块断言的是计数组自身语义
  // (团队开关/待办计数/收尾快照),按开发者模式装配;普通态收起由 ChatTopbar.developer-gate 专测钉住
  // 断言面按中文标签书写:显式钉 zh,afterEach 复位 en(不污染后续用例)
  beforeEach(() => { setLanguage('zh'); applyDeveloperMode(true); });
  afterEach(() => { applyDeveloperMode(false); setLanguage('en'); });

  it('agentTeamsOn=false → 团队任务计数钮不渲染(待办钮仍可显)', async () => {
    const onOpenTab = vi.fn();
    const board = {
      tasks: { t1: { id: 't1', title: 'A', status: 'running', createdAt: 1 } },
      dependencies: {},
    } as never;
    render(
      <Chat
        conn={connOf([], 'running')}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        onOpenTab={onOpenTab}
        board={board}
        agentTeamsOn={false}
      />,
    );
    await flushed();
    expect(document.querySelector('.chat-dyn-btn')).toBeNull(); // 仅团队任务在跑 → 整组隐
    expect(onOpenTab).not.toHaveBeenCalled();
  });

  it('运行中+待办未完成>0 → 显「N 待办」按钮,点击 onOpenTab(tasks);全完成(0)不渲染;G14.213 轮次收束即隐(未完结也隐)', async () => {
    const onOpenTab = vi.fn();
    const seeds = [
      { seq: 1, kind: 'tool', md: '', name: 'todo_write', input: { todos: [{ text: '已完成项', status: 'completed' }, { text: '进行中项', status: 'in_progress' }, { text: '等待项', status: 'pending' }] }, result: { text: 'ok', ok: true } },
    ] as never;
    const first = render(<Chat conn={connOf(seeds, 'running')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />);
    await flushed();
    const btn = document.querySelector('.chat-dyn-btn');
    expect(btn?.textContent).toContain('1/3'); // 已完成 1/3
    expect(btn?.textContent).toContain('待办');
    fireEvent.click(btn!);
    expect(onOpenTab).toHaveBeenCalledWith('tasks');
    // 全完成:末批 1 项 → 数量 1 仍显示(完整数量口径)
    first.unmount();
    const done = [
      { seq: 1, kind: 'tool', md: '', name: 'todo_write', input: { todos: [{ text: '已完成项', status: 'completed' }] }, result: { text: 'ok', ok: true } },
    ] as never;
    const second = render(<Chat conn={connOf(done, 'running')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />);
    await flushed();
    expect(document.querySelector('.chat-dyn-btn')?.textContent).toContain('1/1'); // 2026-11-11 用户裁定:完成/总数
    first.unmount();
    second.unmount();
    const third = render(<Chat conn={connOf(seeds, 'idle')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />);
    await flushed();
    // 2026-11-11 改版:idle 会话显示转录末批待办总量(「最后生效块」语义——历史会话打开也能看到)
    expect(third.container.querySelector('.chat-dyn-btn')?.textContent).toContain('1/3');
    expect(third.container.querySelector('.chat-dyn-btn')?.className).toContain('dyn-done');
  });

  it('2026-11-11 改版:轮收尾快照持久(idle 显「完成 2 待办」,点击开待办页签);中断轮标「中断」;0 不显示', async () => {
    const onOpenTab = vi.fn();
    const seeds = [
      { seq: 1, kind: 'tool', md: '', name: 'todo_write', input: { todos: [{ text: 'a', status: 'in_progress' }, { text: 'b', status: 'pending' }] }, result: { text: 'ok', ok: true } },
    ] as never;
    // 先运行再收束:收尾快照捕获待办计数 → idle 持久显示「完成」态
    const first = render(<Chat conn={connOf(seeds, 'running')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />);
    await flushed();
    first.rerender(<Chat conn={connOf(seeds, 'idle')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />);
    await flushed();
    const btn = document.querySelector('.chat-dyn-btn');
    expect(btn?.textContent).toContain('2');
    expect(btn?.textContent).toContain('待办');
    expect(btn?.className).toContain('dyn-done');
    fireEvent.click(btn!);
    expect(onOpenTab).toHaveBeenCalledWith('tasks');
    first.unmount();
    // 中断轮:stopped run → 快照态=中断
    const stopped = [
      { seq: 1, kind: 'run', md: '', meta: { stopped: true } },
      { seq: 2, kind: 'tool', md: '', name: 'todo_write', input: { todos: [{ text: 'a', status: 'in_progress' }] }, result: { text: 'ok', ok: true } },
    ] as never;
    const second = render(<Chat conn={connOf(stopped, 'running')} sessionId="s2" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />);
    await flushed();
    second.rerender(<Chat conn={connOf(stopped, 'idle')} sessionId="s2" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />);
    await flushed();
    expect(document.querySelector('.chat-dyn-btn')?.className).toContain('dyn-done'); // 中断不再单独示态(2026-11-11 简化)
    second.unmount();
  });

  it('子智能体钮常驻(2026-12-08 用户裁定):有运行=转圈+运行数,无运行=Bot图标+已完成数;计数面缺场沿用旧行为', async () => {
    const onOpenTab = vi.fn();
    const first = render(
      <Chat conn={connOf([], 'idle')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} subagentCounts={{ running: 2, done: 3 }} />,
    );
    await flushed();
    const runBtn = document.querySelector('.chat-dyn-btn.dyn-running');
    expect(runBtn?.textContent).toContain('2'); // 运行中的数量
    expect(runBtn?.querySelector('.run-spinner')).not.toBeNull(); // 运行图标(转圈)
    expect(runBtn?.textContent).toContain('子智能体');
    fireEvent.click(runBtn!);
    expect(onOpenTab).toHaveBeenCalledWith('subagents');
    // 无运行中 → 子智能体图标+已完成数(dyn-done,无转圈)
    first.rerender(
      <Chat conn={connOf([], 'idle')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} subagentCounts={{ running: 0, done: 3 }} />,
    );
    await flushed();
    const doneBtn = document.querySelector('.chat-dyn-btn.dyn-done');
    expect(doneBtn?.textContent).toContain('3');
    expect(doneBtn?.querySelector('.run-spinner')).toBeNull();
    first.unmount();
    // 零史(0/0)不显(2026-12-08 用户实测「0 子智能体」圈红):从无子智能体的会话不挂 0 计数钮
    const zero = render(
      <Chat conn={connOf([], 'idle')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} subagentCounts={{ running: 0, done: 0 }} />,
    );
    await flushed();
    expect(zero.container.querySelector('.chat-dyn-btn')).toBeNull();
    zero.unmount();
    // 计数面缺场(App 旁路挂载/旧测试桩)+无在跑 → 沿用旧行为:不凭空常驻
    const legacy = render(
      <Chat conn={connOf([], 'idle')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={onOpenTab} />,
    );
    await flushed();
    expect(legacy.container.querySelector('.chat-dyn-btn')).toBeNull();
    legacy.unmount();
  });

  it('顶栏计数标签随语言(2026-12-22 i18n 排查):en 显 Todos/Sub-agents,不钉死中文', async () => {
    setLanguage('en');
    const seeds = [
      { seq: 1, kind: 'tool', md: '', name: 'todo_write', input: { todos: [{ text: 'a', status: 'pending' }] }, result: { text: 'ok', ok: true } },
    ] as never;
    const { unmount } = render(
      <Chat conn={connOf(seeds, 'idle')} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onOpenTab={() => {}} subagentCounts={{ running: 0, done: 2 }} />,
    );
    await flushed();
    const labels = [...document.querySelectorAll('.chat-dyn-btn')].map((b) => b.textContent ?? '').join(' | ');
    expect(labels).toContain('Todos');
    expect(labels).toContain('Sub-agents');
    expect(labels).not.toContain('待办');
    expect(labels).not.toContain('子智能体');
    unmount();
  });

  it('live 帧按 wire seq 幂等去重(2026-12-09 错序二轮):环形补发重放帧(同 seq)整帧弃,结构行不双应用', async () => {
    mountChat([] as never);
    await flushed();
    const s1 = fireSeq + 1;
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'c1', input: { command: 'echo x' } } });
    const s2 = fireSeq + 1;
    fire({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'c1' } });
    await flushed();
    const before = document.querySelectorAll('.entry-tool').length;
    expect(before).toBeGreaterThan(0);
    // WS 重连环形补发:同 seq 同帧原样再达——整帧弃(行数不变),不在案的新 seq 帧照常应用
    act(() => sinkRef.current!.on({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'c1', input: { command: 'echo x' } } }, s1));
    act(() => sinkRef.current!.on({ type: 'tool-result', text: 'ok', ts: Date.now(), payload: { callId: 'c1' } }, s2));
    await flushed();
    expect(document.querySelectorAll('.entry-tool').length).toBe(before);
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'c2', input: { command: 'echo y' } } });
    await flushed();
    expect(document.querySelectorAll('.entry-tool').length).toBe(before + 1); // 新 seq 帧不受去重影响
  });
});

describe('G14.181 用户气泡限高折叠', () => {
  it('超高默认折叠+底部浮钮,点击展开/收起;短气泡不受影响', async () => {
    const longMd = '很长的用户输入。'.repeat(120);
    // jsdom 无布局:钉 scrollHeight=500 触发量测(>168+8)
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 500 });
    try {
      const first = render(<Chat conn={connOf([{ seq: 1, kind: 'user', md: longMd } as never])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
      await flushed();
      expect(document.querySelector('.user-bubble-clamped')).not.toBeNull(); // 默认折叠
      expect(document.querySelector('.user-bubble-toggle-row')).not.toBeNull(); // 气泡下侧展开钮行(G14.202)
      expect(document.querySelector('.user-bubble-float')).toBeNull(); // 复制钮归 user-actions 行(浮钮组退役,G14.202)
      fireEvent.click(screen.getByLabelText('Expand'));
      expect(document.querySelector('.user-bubble-clamped')).toBeNull(); // 展开
      expect(document.querySelector('.user-bubble-open')).not.toBeNull(); // G14.206e 展开态气泡底部留位(浮钮内侧不遮末行)
      fireEvent.click(screen.getByLabelText('Collapse'));
      expect(document.querySelector('.user-bubble-clamped')).not.toBeNull(); // 再收起
      expect(document.querySelector('.user-bubble-open')).toBeNull(); // 收起后留位撤销
      first.unmount();
    } finally {
      delete (HTMLElement.prototype as unknown as { scrollHeight?: unknown }).scrollHeight;
    }
    // 短气泡:无折叠无浮钮
    render(<Chat conn={connOf([{ seq: 1, kind: 'user', md: '继续' } as never])} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    expect(document.querySelector('.user-bubble-clamped')).toBeNull();
    expect(document.querySelector('.sx-clamp-toggle')).toBeNull();
  });

  it('队友消息长气泡同款限高折叠', async () => {
    const longText = '需求文档已完成。'.repeat(80);
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 500 });
    try {
      mountChat([]);
      await flushed();
      fire({ type: 'agent-message', payload: { from: '需求分析师', to: 'leader', text: longText }, ts: Date.now() });
      expect(document.querySelector('.agent-msg .user-bubble-clamped')).not.toBeNull();
      expect(document.querySelector('.agent-msg .user-bubble-toggle-row')).not.toBeNull();
      fireEvent.click(screen.getByLabelText('Expand'));
      expect(document.querySelector('.agent-msg .user-bubble-clamped')).toBeNull();
    } finally {
      delete (HTMLElement.prototype as unknown as { scrollHeight?: unknown }).scrollHeight;
    }
  });
});

describe('顶栏 ⋯ 会话操作菜单(2026-10-22)', () => {
  it('⋯ 钮弹菜单:归档会话项调 archiveSession(true) 且徽标换面;已归档时项变取消归档', async () => {
    const archiveSession = vi.fn(() => Promise.resolve());
    const snapOf = (archived: boolean): unknown => ({
      messages: [],
      status: 'idle',
      openRun: -1,
      openSeg: -1,
      board: { tasks: [] },
      delegations: [],
      team: [],
      pending: [],
      lastSeq: 0,
      archived,
    });
    const appPins = vi.fn(async () => ({ pins: [] }));
    const saveAppPins = vi.fn(async () => undefined);
    // —— 未归档(快照 archived:false):⋯ 钮 → 菜单「Archive session」→ archiveSession(id,true) + 徽标换面 ——
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).archiveSession = archiveSession;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () => Promise.resolve(snapOf(false));
    (conn as unknown as Record<string, unknown>).appPins = appPins;
    (conn as unknown as Record<string, unknown>).saveAppPins = saveAppPins;
    const first = render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed(); // 播种落定(archived 播种已应用,确认击不发播种竞态)
    fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
    expect((screen.getByRole('menuitem', { name: 'Pin session' }) as HTMLButtonElement).disabled).toBe(false); // 未归档:置顶可调节
    fireEvent.click(screen.getByText('Archive session'));
    fireEvent.click(screen.getByText('Confirm archive')); // 二次弹窗确认(2026-10-23 用户裁定)
    expect(archiveSession).toHaveBeenCalledWith('s1', true);
    // 本地 archived 同步 → 菜单项即刻换面(顶栏「已归档」徽标 2026-11-07 用户裁定退役)
    fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
    expect(await screen.findByText('Unarchive session')).toBeTruthy();
    expect(document.querySelector('.sx-archived-badge')).toBeNull();
    first.unmount();
    // —— 已归档(快照 archived:true):菜单项为「Unarchive session」→ archiveSession(id,false) ——
    const conn2 = connOf([]);
    (conn2 as unknown as Record<string, unknown>).archiveSession = archiveSession;
    (conn2 as unknown as Record<string, unknown>).sessionSnapshot = () => Promise.resolve(snapOf(true));
    (conn2 as unknown as Record<string, unknown>).appPins = appPins;
    (conn2 as unknown as Record<string, unknown>).saveAppPins = saveAppPins;
    render(<Chat conn={conn2} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
    // 侧栏/归档层撤销归档 → 归档态变更事件同步顶栏(菜单项随之换回「Archive session」)
    act(() => { window.dispatchEvent(new CustomEvent(SESSION_ARCHIVE_CHANGED_EVENT, { detail: { id: 's1', archived: false } })); });
    expect(await screen.findByText('Archive session')).toBeTruthy();
    act(() => { window.dispatchEvent(new CustomEvent(SESSION_ARCHIVE_CHANGED_EVENT, { detail: { id: 's1', archived: true } })); });
    expect(await screen.findByText('Unarchive session')).toBeTruthy();
    // 已归档冻结置顶态(2026-10-22 用户裁定):Pin session 项禁用,取消归档后才可调节
    expect((screen.getByRole('menuitem', { name: 'Pin session' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('Unarchive session'));
    expect(archiveSession).toHaveBeenCalledWith('s1', false);
  });

  it('置顶即已读(2026-10-23 用户裁定):已读戳与钉档同刻写入,钉组不再亮未读', async () => {
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).appPins = vi.fn(async () => ({ pins: [] }));
    (conn as unknown as Record<string, unknown>).saveAppPins = vi.fn(async () => undefined);
    const saveAppSeen = vi.fn(async () => undefined);
    (conn as unknown as Record<string, unknown>).saveAppSeen = saveAppSeen;
    render(<Chat conn={conn} sessionId="s1" journalId="j1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
    fireEvent.click(screen.getByText('Pin session'));
    await flushed();
    await flushed(); // 置顶链多代微任务(pins PUT → seen PUT)
    const seen = JSON.parse(window.localStorage.getItem('sunshinex.seen-sessions') ?? '{}') as Record<string, number>;
    expect(typeof seen.j1).toBe('number'); // 已读戳已压到钉档时刻
    // 2 次=挂载 journalId 到位压读(2026-11-07 升级链未读根修)+置顶压读——双写落底层
    expect(saveAppSeen).toHaveBeenCalledTimes(2);
  });
});

describe('P1 行级 memo render-count(Task 3):token 突发/交错帧已落位 tool 行零重渲染', () => {
  it('token 突发期间已落位 tool 行零重渲染', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'tool-call', text: 'read', ts: Date.now(), payload: { callId: 'c1', input: { path: 'src/a.ts' } } });
    fire({ type: 'tool-result', text: 'content', ts: Date.now(), payload: { callId: 'c1' } });
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'c2', input: { command: 'ls' } } });
    fire({ type: 'tool-result', text: 'file1', ts: Date.now(), payload: { callId: 'c2' } });
    await flushed();
    expect(document.querySelectorAll('.tool-summary').length).toBe(2); // 两行已落位(exec 行=计数缝载体)
    hlCounters.__reset();
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        fire({ type: 'token', text: `答案第${i}段。`, ts: Date.now() });
      });
    }
    expect(hlCounters.__calls()).toBe(0); // memo 全程 bail-out——exec 行体内的 highlightCode 零调用
  });

  it('流式中折叠 run 后续 token 帧不击穿隐藏 tool 行 memo(交错帧)', async () => {
    mountChat([]);
    await flushed();
    fire({ type: 'model-start', ts: Date.now() });
    fire({ type: 'tool-call', text: 'exec', ts: Date.now(), payload: { callId: 'c1', input: { command: 'ls' } } });
    fire({ type: 'tool-result', text: 'file1', ts: Date.now(), payload: { callId: 'c1' } });
    fire({ type: 'token', text: '前文。', ts: Date.now() });
    await act(async () => {
      fire({ type: 'done', ts: Date.now(), payload: { steps: 2 } });
    });
    await flushed();
    await flushed(); // sealed 自动折叠(useAutoCollapseRuns)落定
    // 2026-11-26 终口径:封段折叠=只留终答(工具行收进闭合折叠壳,不露折叠行)
    expect(document.querySelector('.seg-collapse.open')).toBeNull();
    hlCounters.__reset();
    fire({ type: 'model-start', ts: Date.now() }); // 新成员帧:骨架重算但折叠组身份不变
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        fire({ type: 'token', text: `次轮${i}。`, ts: Date.now() });
      });
    }
    expect(hlCounters.__calls()).toBe(0); // 折叠隐藏的 exec 行不因后续帧重渲染
  });
});

describe('命令面板(/ 面板,2026-11-05 技能引用行回归——用户裁定)', () => {
  it('`/` 面板=内置命令(supported 过滤)在前 + 技能引用行(kind=skill)在后;点击技能行补全 `/id `', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).skillsGroups = vi.fn(() =>
      Promise.resolve({ groups: [{ source: 'project', skills: [{ id: 'pdf', description: 'pdf 工具' }] }] }),
    );
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '/' } });
    await screen.findByRole('listbox', { name: '命令面板' }); // 面板开
    await screen.findByText('/pdf'); // 技能引用行异步落位
    const names = (): Array<string | null> => [...document.querySelectorAll('.cmd-palette .cmd-name')].map((el) => el.textContent);
    // GUI 本地命令 /btw /side 并入功能段(/compact 前);/plan 不在 supported 不列,技能行在后
    expect(names()).toEqual(['/status', '/btw', '/side', '/compact', '/pdf']);
    const skillRow = [...document.querySelectorAll('.cmd-palette .cmd-name')].find((el) => el.textContent === '/pdf');
    fireEvent.click(skillRow!.closest('button')!);
    expect(ta.value).toBe('⟦   pdf⟧ '); // 2026-12-10 协议统一：技能行插 skill 实体 chip（发送期展开 skill: mdlink）
  });

  it('/btw 带参=开辅助会话并自动直发首问(onSideChat 收展开问题+autoSend);裸命令仅开签', async () => {
    setLanguage('zh');
    localStorage.clear(); // 草稿/图片持久化跨测试残留会让 hasImages 误真→拦截面跳过(先行测试污染防护)
    const onSideChat = vi.fn();
    const sessionSubmit = vi.fn((_id: string, _text: string) => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    render(<Chat conn={conn} sessionId="s-btw" connState="open" onBack={() => {}} sinkRef={sinkRef} onSideChat={onSideChat} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    // 带参:问题文本随 onSideChat 直发首问（主链零提交——sessionSubmit 不触）
    fireEvent.change(ta, { target: { value: '/btw 这个函数是干嘛的' } });
    console.log('[btw-probe] after change:', JSON.stringify(ta.value), 'caret =', ta.selectionStart, 'palette =', document.querySelector('.cmd-palette') !== null);
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    console.log('[btw-probe] after enter: palette =', document.querySelector('.cmd-palette') !== null, 'value =', JSON.stringify(ta.value), 'calls =', onSideChat.mock.calls.length);
    expect(onSideChat).toHaveBeenCalledTimes(1);
    expect(onSideChat.mock.calls[0]?.[0]).toBe('这个函数是干嘛的');
    expect(onSideChat.mock.calls[0]?.[2]).toEqual({ autoSend: true });
    expect(sessionSubmit).not.toHaveBeenCalled(); // 主链零污染
    // 裸命令:三段走(第一段面板确认插入 `/btw `,第二段提交→面板已关,拦截仅开签)
    fireEvent.change(ta, { target: { value: '/btw' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    expect(onSideChat).toHaveBeenCalledTimes(1); // 第一段=确认选择,零开签
    expect(ta.value).not.toBe('/btw');
    console.log('[btw-dbg] value after confirm =', JSON.stringify(ta.value));
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    console.log('[btw-dbg] after 2nd enter value =', JSON.stringify(ta.value), 'calls =', onSideChat.mock.calls.length);
    expect(onSideChat).toHaveBeenCalledTimes(2);
    expect(onSideChat.mock.calls[1]?.[0]).toBeUndefined();
  });

  it('技能行 Enter 有参=普通发送落软引用(kind=skill 不回命令通道,零 runCommand)', async () => {
    setLanguage('zh');
    const runCommand = vi.fn(() => Promise.resolve());
    const sessionSubmit = vi.fn((_id: string, _text: string) => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).skillsGroups = vi.fn(() =>
      Promise.resolve({ groups: [{ source: 'user', skills: [{ id: 'pdf', description: 'pdf 工具' }] }] }),
    );
    (conn as unknown as Record<string, unknown>).runCommand = runCommand;
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '/pdf 处理报告' } }); // 有参:token 离开 caret 端=面板自动关
    expect(document.querySelector('.cmd-palette')).toBeNull();
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    expect(runCommand).not.toHaveBeenCalled(); // 零命令派发(P0 口径不变)
    expect(sessionSubmit.mock.calls[0]?.[1]).toBe('/pdf 处理报告'); // 纯文本软引用照发
  });

  it('无参命令带参数=非法→普通文本(/status 1234 不进命令通道,2026-11-06 用户裁定终版)', async () => {
    setLanguage('zh');
    const runCommand = vi.fn(() => Promise.resolve());
    const sessionSubmit = vi.fn((_id: string, _text: string) => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).runCommand = runCommand;
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    (conn as unknown as Record<string, unknown>).commands = vi.fn(() => Promise.resolve({ commands: ['/status'], descriptions: {}, supported: ['/status'], argless: ['/status'] }));
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '/status 1234' } }); // 无参命令带参数=整行非法
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    expect(runCommand).not.toHaveBeenCalled(); // 不截取 /status 派发
    expect(sessionSubmit.mock.calls[0]?.[1]).toBe('/status 1234'); // 普通文本发布
  });

  it('接力窗 /commands 未达:门控等清单落定再判,/status 仍走命令通道(2026-11-24 用户实测「发 / 系统命令不立即生效」根修)', async () => {
    setLanguage('zh');
    const runCommand = vi.fn(() => Promise.resolve());
    const sessionSubmit = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).runCommand = runCommand;
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    let resolveCmds!: (v: { commands: string[]; descriptions: Record<string, string>; supported: string[] }) => void;
    (conn as unknown as Record<string, unknown>).commands = vi.fn(() => new Promise((res) => { resolveCmds = res; }));
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '/status' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    expect(runCommand).not.toHaveBeenCalled(); // 清单在途:挂起等待,不静默降级纯文本
    expect(sessionSubmit).not.toHaveBeenCalled();
    await act(async () => {
      resolveCmds({ commands: ['/status'], descriptions: {}, supported: ['/status'] });
    });
    await flushed();
    expect(runCommand).toHaveBeenCalledWith('s1', '/status'); // 清单落定后照走命令通道
    expect(sessionSubmit).not.toHaveBeenCalled();
  });

  it('接力窗 /commands 未达:普通文本不等待照发(本地回显时序不变)', async () => {
    setLanguage('zh');
    const runCommand = vi.fn(() => Promise.resolve());
    const sessionSubmit = vi.fn((_id: string, _text: string) => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).runCommand = runCommand;
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    (conn as unknown as Record<string, unknown>).commands = vi.fn(() => new Promise(() => undefined)); // 永不落定
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '帮我做X' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    expect(sessionSubmit.mock.calls[0]?.[1]).toBe('帮我做X'); // 纯文本零等待
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('无参命令两段回车:第一段确认选择(插入不执行),第二段才走命令通道(2026-12-26 用户裁定「第一个回车应该确认选择,不是直接发出命令」)', async () => {
    setLanguage('zh');
    const runCommand = vi.fn(() => Promise.resolve());
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).runCommand = runCommand;
    (conn as unknown as Record<string, unknown>).commands = vi.fn(() => Promise.resolve({ commands: ['/status'], descriptions: {}, supported: ['/status'] }));
    const sessionSubmit = vi.fn((_id: string, _text: string) => Promise.resolve());
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '/status' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    expect(runCommand).not.toHaveBeenCalled(); // 第一段回车=确认选择(插入,零派发)
    expect(ta.value).not.toBe('/status'); // 已插入 cmd 芯片形态
    fireEvent.keyDown(ta, { key: 'Enter' });
    await flushed();
    // 第二段回车=普通提交,daemon 系统层拦整条 cmd 协议链接执行(commandLineFromProtocol)
    expect(sessionSubmit.mock.calls[0]?.[1]).toBe('[status](cmd:status)');
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('技能清单现拉(2026-12-18 用户实测「+ 实时识别新装技能,/ 不识别」):挂载后新装技能在 / 面板首次打开即现', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    let calls = 0;
    (conn as unknown as Record<string, unknown>).skillsGroups = vi.fn(() =>
      Promise.resolve({ groups: [{ source: 'project', skills: calls++ === 0 ? [{ id: 'pdf', description: 'pdf 工具' }] : [{ id: 'pdf', description: 'pdf 工具' }, { id: 'fresh-skill', description: '新装技能' }] }] }),
    );
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '/' } });
    await screen.findByText('/fresh-skill');
  });

  it('行中 `/` 也要弹——仅技能池(2026-11-05 用户二次裁定:命令面板只在行首);无匹配=自动关', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).skillsGroups = vi.fn(() =>
      Promise.resolve({ groups: [{ source: 'project', skills: [{ id: 'pdf', description: 'pdf 工具' }] }] }),
    );
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '前文 /' } });
    await screen.findByRole('listbox', { name: '命令面板' }); // 行中也弹
    const names = (): Array<string | null> => [...document.querySelectorAll('.cmd-palette .cmd-name')].map((el) => el.textContent);
    expect(names()).toEqual(['/pdf']); // 仅技能行,零命令行(命令面板只在行首)
    fireEvent.change(ta, { target: { value: '前文 /z' } }); // 无匹配 → 面板自动关
    expect(document.querySelector('.cmd-palette')).toBeNull();
  });
});

describe('@ 面板实体组(会话上下文)', () => {
  it('IME 组字期 Enter 提交后自动选中高亮行(单次 Enter;无面板时组字 Enter 不误发送)', async () => {
    setLanguage('en');
    const conn = connOf([]);
    const sessionSubmit = vi.fn(() => Promise.resolve());
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    (conn as unknown as Record<string, unknown>).workspaceFiles = vi.fn(() => Promise.resolve({ files: [{ path: 'src/alpha.ts', mtime: 1 }] }));
    render(<Chat conn={conn} sessionId="s1" root="/w" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '@al' } });
    await screen.findByText('alpha.ts');
    // 组字期首击 Enter:先交输入法提交组字,不当场选中
    fireEvent.keyDown(ta, { key: 'Enter', isComposing: true });
    expect(ta.value).toBe('@al');
    // 组字提交完成(compositionend)→ 补发 Enter 选中当前高亮行
    fireEvent.compositionEnd(ta);
    await waitFor(() => expect(ta.value).toBe('@alpha.ts '));
    // Chromium 组字期 key='Process' + code='Enter' 同判
    fireEvent.change(ta, { target: { value: '@al' } });
    await screen.findByText('alpha.ts');
    fireEvent.keyDown(ta, { key: 'Process', code: 'Enter', isComposing: true });
    fireEvent.compositionEnd(ta);
    await waitFor(() => expect(ta.value).toBe('@alpha.ts '));
    // 无面板时组字 Enter 提交后不得补发 Enter 触发发送
    fireEvent.change(ta, { target: { value: '普通消息' } });
    fireEvent.keyDown(ta, { key: 'Enter', isComposing: true });
    fireEvent.compositionEnd(ta);
    await new Promise((r) => setTimeout(r, 20));
    expect(sessionSubmit).not.toHaveBeenCalled();
  });

  it('@ 面板临时分配子智能体(后台账本)入实体组；外置智能体出产品图标；点击插 subagent chip', async () => {
    setLanguage('en');
    setExtAgentEntries([{ id: 'claude-1', command: 'claude' }]);
    try {
      const conn = connOf([]);
      render(
        <Chat
          conn={conn}
          sessionId="s1"
          connState="open"
          onBack={() => {}}
          sinkRef={sinkRef}
          bgTasks={[{ id: 'task_sub1', kind: 'subagent', label: 'xalert raw', title: 'xalert分析 720', status: 'running', startedAt: 1, externalAgent: 'claude-1' }]}
        />,
      );
      const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
      fireEvent.change(ta, { target: { value: '@xalert' } });
      await screen.findByText('xalert分析 720');
      expect([...document.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent)).toContain('Sub-agents');
      const row = [...document.querySelectorAll('.file-palette-row')].find((el) => el.textContent?.includes('xalert分析 720'));
      expect(row?.querySelector('.sx-ext-logo svg')).not.toBeNull();
      fireEvent.click(row!);
      expect(ta.value).toBe('⟦   xalert分析 720⟧ ');
    } finally {
      setExtAgentEntries([]);
    }
  });

  it('@ 面板子智能体定义组(2026-12-22 用户裁定):目录条目独立「子智能体定义」分组,在临时分配实例之后', async () => {
    setLanguage('en');
    const conn = connOf([]);
    const c = conn as unknown as Record<string, unknown>;
    c.agentsView = vi.fn(() =>
      Promise.resolve({
        builtins: [{ role: 'planner', name: 'Planner' }],
        view: { entries: [{ id: 'devx', name: 'Dev X', bodyPreview: '', shadowed: false, source: 'project' }], warnings: [] },
      }),
    );
    c.teamsView = vi.fn(() => Promise.resolve({ view: { entries: [], warnings: [] } }));
    render(
      <Chat
        conn={conn}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        bgTasks={[{ id: 'task_run1', kind: 'subagent', label: 'raw-run', title: '临时实例甲', status: 'running', startedAt: 1 }]}
      />,
    );
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '@' } });
    await screen.findByText('临时实例甲');
    const heads = [...document.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent);
    expect(heads).toContain('Sub-agent definitions'); // 定义组独立成组(与临时分配实例分列)
    expect(heads.indexOf('Sub-agent definitions')).toBeGreaterThan(heads.indexOf('Sub-agents')); // 实例在前定义在后
    await screen.findByText('Planner'); // 内置角色入列
    await screen.findByText('Dev X'); // 注册条目入列
  });

  it('输入 @ 展示会话实体行(项目分组)且位于文件组之前', async () => {
    setLanguage('en');
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).recentSessions = vi.fn(() => Promise.resolve([
      { id: 'sess_other', title: '另一会话', root: '/w/repo', slug: 'repo', updatedAt: 100, file: '/data/sessions/sess_other.jsonl' },
    ]));
    (conn as unknown as Record<string, unknown>).workspaceFiles = vi.fn(() => Promise.resolve({ files: [{ path: 'src/a.ts', mtime: 1 }] }));
    render(<Chat conn={conn} sessionId="s1" journalId="sess_self" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '@' } });
    await screen.findByText('另一会话');
    const heads = [...document.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent);
    expect(heads[0]).toBe('Projects');
    expect(heads).toContain('Files');
  });
});

describe('发送 loading 与输入保留契约(2026-12-28)', () => {
  it('点击发送即 loading;用户气泡落屏才清输入;run-open 落地才收 loading', async () => {
    setLanguage('zh');
    let resolveSubmit: () => void = () => undefined;
    const sessionSubmit = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveSubmit = res;
        }),
    );
    const conn = connOf([{ seq: 1, ts: DAY1, kind: 'user', md: '你好' }]);
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await screen.findAllByText('你好');
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '再来一条' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    // 点击发送即 loading(提交尚未 resolve),输入框内容保留等待用户气泡落屏
    expect(document.querySelector('.send.loading')).not.toBeNull();
    expect(ta.value).toBe('再来一条');
    expect(document.querySelectorAll('.entry-user').length).toBe(1);
    resolveSubmit();
    // 乐观回显用户气泡落屏→输入清空;loading 持续到运行中时间线出现
    await waitFor(() => expect(document.querySelectorAll('.entry-user').length).toBe(2));
    expect(ta.value).toBe('');
    expect(document.querySelector('.send.loading')).not.toBeNull();
    // run-open 落地(model-start 建 run 条)→loading 收
    fire({ type: 'model-start', ts: Date.now() });
    await waitFor(() => expect(document.querySelector('.send.loading')).toBeNull());
  });

  it('接力目标(辅助会话/欢迎页):挂载即 loading,原文先留输入框,用户气泡落屏才清空,run 出现才收', async () => {
    setLanguage('zh');
    let resolveSubmit: () => void = () => undefined;
    const sessionSubmit = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveSubmit = res;
        }),
    );
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    (conn as unknown as Record<string, unknown>).state = () => 'open';
    const onPendingGoalDone = vi.fn();
    render(
      <Chat
        conn={conn}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        pendingGoal={{ root: '/w', goal: 'go', rawText: '辅助问题' }}
        onPendingGoalDone={onPendingGoalDone}
      />,
    );
    await waitFor(() => expect(sessionSubmit).toHaveBeenCalledWith('s1', 'go'));
    expect(document.querySelector('.send.loading')).not.toBeNull();
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    expect(ta.value).toBe('辅助问题');
    resolveSubmit();
    await waitFor(() => expect(document.querySelectorAll('.entry-user').length).toBe(1));
    expect(ta.value).toBe('');
    expect(document.querySelector('.send.loading')).not.toBeNull();
    fire({ type: 'model-start', ts: Date.now() });
    await waitFor(() => expect(document.querySelector('.send.loading')).toBeNull());
    expect(onPendingGoalDone).toHaveBeenCalledTimes(1);
  });
});

describe('自动压缩提交顺序（compacting 回执）', () => {
  it('先显示压缩流光行，压缩完成后才落用户气泡（气泡在提示下方）', async () => {
    setLanguage('en');
    const sessionSubmit = vi.fn(() => Promise.resolve({ compacting: true }));
    const conn = connOf([]);
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await screen.findByLabelText('message input');
    await act(async () => {});
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '压缩后消息' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await act(async () => {});
    expect(sessionSubmit).toHaveBeenCalledWith('s1', '压缩后消息');
    expect(document.querySelector('.entry-user')).toBeNull(); // 压缩完成前不显示用户气泡
    const ts = Date.now();
    act(() => sinkRef.current!.on({ type: 'tool-call', text: '/compact', payload: { input: {}, callId: 'cmd-1', status: 'pending' }, ts }, 10));
    await waitFor(() => expect(document.querySelector('.cmd-entry')?.getAttribute('data-state')).toBe('running'));
    expect(document.querySelector('.entry-user')).toBeNull();
    act(() => {
      sinkRef.current!.on({ type: 'tool-result', text: 'Context compacted (ctx 100 → 20 tokens)', payload: { callId: 'cmd-1', status: 'completed', ok: true }, ts: ts + 1 }, 11);
      sinkRef.current!.on({ type: 'user', text: '压缩后消息', ts: ts + 2 }, 12);
    });
    await waitFor(() => expect(document.querySelector('.entry-user')).not.toBeNull());
    const order = [...document.querySelectorAll('.cmd-entry, .entry-user')].map((el) => (el.classList.contains('cmd-entry') ? 'cmd' : 'user'));
    expect(order).toEqual(['cmd', 'user']);
  });
});

describe('$/# 引用面板(agents-teams P1 Task 4,spec §3.2)', () => {
  /** agentsView/teamsView 桩(挂到 connOf 桩上;entries 行带 shadowed/source 全字段——装配面投影
   *  id+name 且剔 shadowed 行,同 id 两级行只留生效者) */
  function withCatalog(conn: Connection, agents: Array<{ id: string; name: string; source?: string; shadowed?: boolean }>, teams: Array<{ id: string; name: string }>): void {
    const c = conn as unknown as Record<string, unknown>;
    c.agentsView = vi.fn(() =>
      Promise.resolve({
        builtins: [],
        view: { entries: agents.map((a) => ({ bodyPreview: '', shadowed: false, source: 'project', ...a })), warnings: [] },
      }),
    );
    c.teamsView = vi.fn(() =>
      Promise.resolve({ view: { entries: teams.map((tm) => ({ ...tm, members: [], missing: [], bodyPreview: '', shadowed: false, source: 'project' })), warnings: [] } }),
    );
  }

  it('输入 $ 面板出现($ 单域,无组头文字),Enter 插入 $devx (尾随空格)并关闭;懒加载单次+shadowed 行剔除', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    withCatalog(
      conn,
      [
        { id: 'devx', name: 'Dev X' },
        { id: 'planner', name: 'Planner' },
        { id: 'devx', name: 'Dev X', source: 'global', shadowed: true }, // 同 id 被遮蔽行:面板不重复列
      ],
      [{ id: 'core-team', name: 'Core' }],
    );
    render(<Chat conn={conn} sessionId="s-ref-1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '$' } });
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' }); // 面板开
    const names = (): Array<string | null> => [...document.querySelectorAll('.ref-palette-name')].map((el) => el.textContent);
    expect(names()).toEqual(['Dev X', 'Planner']); // $ 单域=仅智能体(2026-11-05 裁定:teams 不混列);shadowed devx 不重复列
    expect([...document.querySelectorAll('.ref-palette .sx-plus-sec')].map((el) => el.textContent)).toEqual(['子智能体']); // 分组头(2026-11-05 裁定:无符号首行,组头直接打头)
    const agentsView = (conn as unknown as Record<string, unknown>).agentsView as ReturnType<typeof vi.fn>;
    expect(agentsView).toHaveBeenCalledTimes(1); // 首触懒加载单次
    fireEvent.keyDown(ta, { key: 'Enter' });
    expect(ta.value).toBe('⟦   Dev X⟧ '); // 2026-12-10 协议统一：插入实体 chip（发送期展开 subagent: mdlink）
    expect(document.querySelector('.ref-palette')).toBeNull(); // 面板关闭
  });

  it('↑↓ 单域循环导航:↓ 循环回卷首,↑ 可逆,Enter 插入所选(评审锚:键面不重置游标;$ 单域)', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    withCatalog(conn, [{ id: 'devx', name: 'Dev X' }, { id: 'planner', name: 'Planner' }], [{ id: 'core-team', name: 'Core' }]);
    render(<Chat conn={conn} sessionId="s-ref-6" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '$' } });
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' });
    const activeName = (): string => document.querySelector('.ref-palette-row.active .ref-palette-name')?.textContent ?? '';
    expect(activeName()).toBe('Dev X'); // 游标起点=首行
    fireEvent.keyDown(ta, { key: 'ArrowDown' });
    expect(activeName()).toBe('Planner');
    fireEvent.keyDown(ta, { key: 'ArrowDown' });
    expect(activeName()).toBe('Dev X'); // 单域尾行循环回卷首($/# 拆开后无跨组编号)
    fireEvent.keyDown(ta, { key: 'ArrowUp' });
    expect(activeName()).toBe('Planner'); // 回退可逆
    fireEvent.keyDown(ta, { key: 'Enter' });
    expect(ta.value).toBe('⟦   Planner⟧ '); // 实体 chip（名称含空格也整枚 token）
    expect(document.querySelector('.ref-palette')).toBeNull();
  });

  it('# 触发单域=仅团队行(智能体不混列,2026-11-05 裁定),Enter 插入 #core-team ', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    withCatalog(conn, [{ id: 'devx', name: 'Dev X' }], [{ id: 'core-team', name: 'Core' }]);
    render(<Chat conn={conn} sessionId="s-ref-2" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '#' } });
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' });
    expect([...document.querySelectorAll('.ref-palette-name')].map((el) => el.textContent)).toEqual(['Core']); // devx 不混列
    expect(document.querySelectorAll('.ref-palette-row')[0]?.querySelector('.ref-palette-sym svg')).not.toBeNull(); // 图标前缀行自明(2026-12-09 裁定,无组头文字)
    fireEvent.keyDown(ta, { key: 'Enter' });
    // 2026-12-10 协议统一：实体 chip（发送期展开 team: mdlink）
    expect(ta.value).toBe('⟦   Core⟧ ');
    expect(document.querySelector('.ref-palette')).toBeNull();
  });

  it('点击面板行插入名称 token(发送期还原 id)并收面板', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    withCatalog(conn, [{ id: 'devx', name: 'Dev X' }, { id: 'planner', name: 'Planner' }], []);
    render(<Chat conn={conn} sessionId="s-ref-7" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '$' } });
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' });
    const rows = [...document.querySelectorAll('.ref-palette-row')];
    fireEvent.click(rows[1]!); // 第二行 planner
    expect(ta.value).toBe('⟦   Planner⟧ '); // 实体 chip（2026-12-10 协议统一）
    expect(document.querySelector('.ref-palette')).toBeNull();
  });

  it('Esc 关闭面板不插入', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    withCatalog(conn, [{ id: 'devx', name: 'Dev X' }], []);
    render(<Chat conn={conn} sessionId="s-ref-3" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '$' } });
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' });
    fireEvent.keyDown(ta, { key: 'Escape' });
    expect(document.querySelector('.ref-palette')).toBeNull();
    expect(ta.value).toBe('$'); // 原文不动
  });

  it('未知引用提示:发送含未知 $token 聚合一条 transient 提示(role=status),原文照发', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    const sessionSubmit = vi.fn((_id: string, _text: string) => Promise.resolve());
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    withCatalog(conn, [{ id: 'devx', name: 'Dev X' }], [{ id: 'core-team', name: 'Core' }]);
    render(<Chat conn={conn} sessionId="s-ref-4" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '$' } }); // 先开一次面板 → entries 缓存落位
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' });
    fireEvent.change(ta, { target: { value: '叫 $ghost 上场,拉 #phantom' } }); // 未命中条目
    fireEvent.keyDown(ta, { key: 'Enter' });
    const hint = document.querySelector('.sx-img-hint');
    expect(hint).not.toBeNull();
    expect(hint!.getAttribute('role')).toBe('status');
    expect(hint!.textContent).toBe('$ghost #phantom 未匹配到在册条目——已按原文发送'); // 聚合一处
    await act(async () => {}); // 排水提交 promise
    expect(sessionSubmit).toHaveBeenCalledTimes(1);
    expect(sessionSubmit.mock.calls[0]?.[1]).toBe('叫 $ghost 上场,拉 #phantom'); // 照发原文,不改写
  });

  it('entries 从未拉过(palette 未开)=跳过未知引用检查,不为提示补拉(R5)', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    const sessionSubmit = vi.fn(() => Promise.resolve());
    (conn as unknown as Record<string, unknown>).sessionSubmit = sessionSubmit;
    withCatalog(conn, [{ id: 'devx', name: 'Dev X' }], []);
    render(<Chat conn={conn} sessionId="s-ref-5" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '叫 $ghost 上场' } }); // 直接发送,面板从未打开
    fireEvent.keyDown(ta, { key: 'Enter' });
    expect(document.querySelector('.sx-img-hint')).toBeNull(); // 零提示(检查被跳过)
    await act(async () => {});
    expect(sessionSubmit).toHaveBeenCalledTimes(1); // 照发原文
    const agentsView = (conn as unknown as Record<string, unknown>).agentsView as ReturnType<typeof vi.fn>;
    expect(agentsView).not.toHaveBeenCalled(); // 不为此发网络请求
  });

  it('内置四角色进候选池(2026-11-05 用户实测):零注册目录 $ 仍列出内置;同 id 注册行不重复列(builtin-first)', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    const c = conn as unknown as Record<string, unknown>;
    c.agentsView = vi.fn(() =>
      Promise.resolve({
        builtins: [
          { role: 'planner', name: 'Planner' },
          { role: 'developer', name: 'Dev' },
          { role: 'tester', name: 'Tester' },
        ],
        view: { entries: [{ id: 'planner', name: 'Planner', bodyPreview: '', shadowed: false, source: 'project' }], warnings: [] },
      }),
    );
    c.teamsView = vi.fn(() => Promise.resolve({ view: { entries: [], warnings: [] } }));
    render(<Chat conn={conn} sessionId="s-ref-8" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '$' } });
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' });
    expect([...document.querySelectorAll('.ref-palette-name')].map((el) => el.textContent)).toEqual([
      'Planner',
      'Dev',
      'Tester',
    ]); // 内置在前;同 id 注册行去重(keep-first=内置优先,registry builtin-first 同口径)
  });

  it('零目录空态引导(2026-11-05 用户实测):面板不再静默隐藏——$ 弹空态指路行,Esc 照关', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    withCatalog(conn, [], []);
    render(<Chat conn={conn} sessionId="s-ref-9" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '$' } });
    await screen.findByRole('listbox', { name: '子智能体与智能体团队' }); // 面板开(空态不再自隐)
    expect(document.querySelector('.ref-palette-empty')?.textContent).toContain('尚无在册'); // 指路设置面
    fireEvent.keyDown(ta, { key: 'Escape' });
    expect(document.querySelector('.ref-palette')).toBeNull(); // Esc 照关
    expect(ta.value).toBe('$'); // 原文不动
  });

  it('+ 面板智能体/团队实体分组(2026-11-05 用户裁定:技能后同构分区)——点击行插实体 chip,引用面板不开', async () => {
    setLanguage('zh');
    const conn = connOf([]);
    withCatalog(conn, [{ id: 'devx', name: 'Dev X' }], [{ id: 'core-team', name: 'Core' }]);
    (conn as unknown as Record<string, unknown>).skillsGroups = vi.fn(() => Promise.resolve({ groups: [] })); // 技能区桩
    (conn as unknown as Record<string, unknown>).tree = vi.fn(() => Promise.resolve({ entries: [] })); // 文件区桩(sessionId 在场即拉)
    render(<Chat conn={conn} sessionId="s-ref-10" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.click(screen.getByLabelText('add attachment')); // + pill → 附加面板
    // 2026-11-17 普通态四分区收起:有收起行则先展开(开发者模式装配时四区直接在座;本测断言的是分区自身语义)
    const disclosure = screen.queryByText('浏览命令与技能');
    if (disclosure !== null) fireEvent.click(disclosure);
    await screen.findByText('Dev X'); // 智能体/团队区数据异步落位(2026-12-09 行显名不显 id;分区提前恒显)
    const secs = (): Array<string | null> => [...document.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent);
    expect(secs()).toContain('子智能体定义'); // 目录定义分区在座(临时分配实例另区)
    expect(secs()).toContain('智能体团队');
    const agentRow = [...document.querySelectorAll('.sx-plus-row')].find((el) => el.querySelector('.sx-plus-name')?.textContent === 'Dev X');
    fireEvent.click(agentRow!);
    expect(ta.value).toBe('⟦   Dev X⟧ '); // 2026-12-10 协议统一：实体 chip（发送期展开 subagent: mdlink）
    expect(document.querySelector('.ref-palette')).toBeNull(); // 完整 token 不触发引用面板
  });
});

describe('编辑发送=二次确认后回退(2026-11-05)', () => {
  beforeEach(() => setLanguage('en'));

  /** 真实轮序:用户发问 → 内核 run-open → 回复(run 条在场 = 常规用户消息,非轮内插入;
   *  2026-11-19 起插入档气泡无编辑入口,夹具须与生产投影同形,否则被 isMidRunInsert 判成插入) */
  const seeds: Seed[] = [
    { seq: 1, ts: DAY1, kind: 'user', md: '问一' },
    { seq: 2, ts: DAY1, kind: 'run', md: '' },
    { seq: 3, ts: DAY1, kind: 'assistant', md: '答一' },
    { seq: 4, ts: DAY1, kind: 'user', md: '问二' },
    { seq: 5, ts: DAY1, kind: 'run', md: '' },
    { seq: 6, ts: DAY1, kind: 'assistant', md: '答二' },
  ];

  async function openDialog(status: 'idle' | 'running', files: Array<{ path: string; deleted: boolean }>): Promise<{ onRewind: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn>; restorePlan: ReturnType<typeof vi.fn> }> {
    const onRewind = vi.fn(() => Promise.resolve());
    const submit = vi.fn(() => Promise.resolve());
    const restorePlan = vi.fn(() => Promise.resolve({ files }));
    const conn = { ...connOf(seeds, status), sessionSubmit: submit, restorePlan, sessionAnchors: () => Promise.resolve([]) } as unknown as Connection;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} onRewind={onRewind} />);
    await flushed();
    // 编辑第一条用户消息(其后还有一条)
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    fireEvent.change(screen.getByRole('textbox', { name: 'edit message' }), { target: { value: '改后的问一' } });
    fireEvent.click(screen.getByRole('button', { name: 'send edit' }));
    await flushed();
    return { onRewind, submit, restorePlan };
  }

  it('点发送只开弹窗不提交;倒序寻址并列出受影响文件', async () => {
    const { onRewind, submit, restorePlan } = await openDialog('idle', [{ path: 'a.txt', deleted: false }, { path: 'b.txt', deleted: true }]);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
    expect(onRewind).not.toHaveBeenCalled();
    expect(restorePlan).toHaveBeenCalledWith('s1', { userFromEnd: 1 });
    expect(screen.getByText('a.txt')).toBeTruthy();
    expect(screen.getByText('will be deleted')).toBeTruthy();
  });

  it('取消:关弹窗,编辑卡与草稿保留,零回退', async () => {
    const { onRewind } = await openDialog('idle', []);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByRole('textbox', { name: 'edit message' }) as HTMLTextAreaElement).value).toBe('改后的问一');
    expect(onRewind).not.toHaveBeenCalled();
  });

  it('回退会话 / 回退会话和文件:参数正确且带编辑文本', async () => {
    const { onRewind } = await openDialog('idle', [{ path: 'a.txt', deleted: false }]);
    fireEvent.click(screen.getByRole('button', { name: 'Rewind session and files' }));
    await flushed();
    expect(onRewind).toHaveBeenCalledWith({ target: { userFromEnd: 1 }, restoreFiles: true, resend: { text: '改后的问一' } });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('回退会话:restoreFiles=false', async () => {
    const { onRewind } = await openDialog('idle', []);
    fireEvent.click(screen.getByRole('button', { name: 'Rewind session' }));
    await flushed();
    expect(onRewind).toHaveBeenCalledWith({ target: { userFromEnd: 1 }, restoreFiles: false, resend: { text: '改后的问一' } });
  });

  it('无文件改动记录:「回退会话和文件」置灰', async () => {
    await openDialog('idle', []);
    expect((screen.getByRole('button', { name: 'Rewind session and files' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Rewind session' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('运行中:不开弹窗,提示先停止,草稿保留', async () => {
    const { onRewind } = await openDialog('running', []);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Stop it');
    expect((screen.getByRole('textbox', { name: 'edit message' }) as HTMLTextAreaElement).value).toBe('改后的问一');
    expect(onRewind).not.toHaveBeenCalled();
  });

  it('回退失败:关弹窗,编辑卡草稿保留', async () => {
    const { onRewind } = await openDialog('idle', []);
    onRewind.mockImplementationOnce(() => Promise.reject(new Error('boom')));
    fireEvent.click(screen.getByRole('button', { name: 'Rewind session' }));
    await flushed();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByRole('textbox', { name: 'edit message' }) as HTMLTextAreaElement).value).toBe('改后的问一');
  });

  it('未配 onRewind(辅助对话):退回追加发送,不开弹窗', async () => {
    const submit = vi.fn(() => Promise.resolve());
    render(<Chat conn={{ ...connOf(seeds), sessionSubmit: submit } as unknown as Connection} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'send edit' }));
    await flushed();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(submit).toHaveBeenCalled();
  });
});

describe('leader 链接定位(2026-11-08 成员转录页点 leader → 主对话定位,不开页签)', () => {
  const seeds = [
    { seq: 1, ts: DAY1, kind: 'user', md: 'q' },
    { seq: 2, ts: DAY1, kind: 'notice', md: '[w1 → leader] 去跑测试' },
    { seq: 3, ts: DAY1, kind: 'notice', md: '[w2 → leader] 另一条' },
    { seq: 4, ts: DAY1, kind: 'tool', md: '', name: 'send_agent_team_message', input: { to: 'w2', text: '请复核' }, result: { ok: true, text: 'message m1 delivered to w2' } },
  ] as unknown as Parameters<typeof connOf>[0];
  it('toLeader:命中该成员且正文匹配的消息气泡(定位只滚动,无闪光)', async () => {
    const conn = connOf(seeds); // 同一 conn(真实使用 conn 恒稳定;每渲染新 conn 会触发重新播种替换 DOM)
    const r = render(<Chat conn={conn} sessionId="lf1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await act(async () => {});
    await waitFor(() => expect(document.querySelectorAll('.agent-msg').length).toBe(2));
    r.rerender(<Chat conn={conn} sessionId="lf1" connState="open" onBack={() => {}} sinkRef={sinkRef} leaderFocus={{ member: 'w1', text: '去跑测试', dir: 'toLeader', nonce: 1 }} />);
    // 定位只滚动(2026-11-08 撤全局湛蓝闪光):气泡在场即命中面,无任何闪光类
    expect(document.querySelectorAll('.agent-msg').length).toBe(2);
    expect(document.querySelector('.entry-locate')).toBeNull();
    r.unmount();
  });
  it('fromLeader:命中收件人为该成员的发送团队消息工具行(定位只滚动,无闪光)', async () => {
    const conn = connOf(seeds);
    const r = render(<Chat conn={conn} sessionId="lf2" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await act(async () => {});
    await waitFor(() => expect(document.querySelector('.entry-tool[data-tool="send_agent_team_message"]')).not.toBeNull());
    r.rerender(<Chat conn={conn} sessionId="lf2" connState="open" onBack={() => {}} sinkRef={sinkRef} leaderFocus={{ member: 'w2', text: '请复核', dir: 'fromLeader', nonce: 2 }} />);
    expect(document.querySelectorAll('.entry-tool[data-tool="send_agent_team_message"]').length).toBe(1);
    expect(document.querySelector('.entry-locate')).toBeNull();
    r.unmount();
  });
  it('生成期写入行=真实三态工具行:入参增量同条目更新、可展开看流式 diff;执行完成原位不换行', async () => {
    mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '写个文件' }]);
    await flushed();
    fire({ type: 'reasoning', text: 'thinking about it', ts: Date.now() } as SessionEvent);
    const think = document.querySelector('.entry-thinking');
    expect(think).not.toBeNull();
    expect(think!.className).toContain('streaming');
    // 首片 tool-args 封思考段；pending tool-call 出生真实工具行（later skill: 正常三态）
    fire({ type: 'tool-args', payload: { index: 0, tool: 'write', path: 'docs/design.md', lines: 1 }, ts: Date.now() } as SessionEvent);
    const thinkSealed = document.querySelector('.entry-thinking');
    expect(thinkSealed!.className).not.toContain('streaming');
    expect(thinkSealed!.textContent).toMatch(/Thought for|思考了/);
    fire({ type: 'tool-call', text: 'write', payload: { callId: 'step:1-idx:0', input: { path: 'docs/design.md', content: 'line1' }, status: 'pending' }, ts: Date.now() });
    let rows = document.querySelectorAll('.entry-tool[data-tool="write"]');
    expect(rows.length).toBe(1);
    const row = rows[0]!;
    expect(row.querySelector('.tool-verb.exec-running')).not.toBeNull();
    expect(row.textContent).toContain('Writing file');
    expect(row.textContent).toContain('design.md');
    expect(row.querySelector('.tool-stat-add')?.textContent?.trim()).toBe('+1');
    expect(row.querySelector('.tool-stat-del')?.textContent?.trim()).toBe('-0');
    // 流式中展开：当前入参即出 diff 行
    fireEvent.click(row.querySelector('.tool-summary')!);
    expect(row.classList.contains('open')).toBe(true);
    expect(row.querySelector('.diff-line.add')?.textContent).toContain('line1');
    // 后续增量（同 callId textDelta）：同一行原地更新，不新增行、不丢展开态
    fire({ type: 'tool-args', payload: { index: 0, tool: 'write', callId: 'step:1-idx:0', path: 'docs/design.md', lines: 2, textDelta: '\nline2' }, ts: Date.now() } as SessionEvent);
    rows = document.querySelectorAll('.entry-tool[data-tool="write"]');
    expect(rows.length).toBe(1);
    expect(rows[0]!.classList.contains('open')).toBe(true);
    expect(rows[0]!.textContent).toContain('line2');
    expect(rows[0]!.querySelector('.tool-stat-add')?.textContent?.trim()).toBe('+2');
    // 执行起点/结果同 callId 原位更新：同一行，保持展开，完成态统计以回执为准
    fire({ type: 'tool-call', text: 'write', payload: { callId: 'step:1-idx:0', input: { path: 'docs/design.md', content: 'line1\nline2' }, status: 'running' }, ts: Date.now() });
    fire({ type: 'tool-result', text: 'written +2 -0', payload: { callId: 'step:1-idx:0', ok: true, tool: 'write' }, ts: Date.now() });
    rows = document.querySelectorAll('.entry-tool[data-tool="write"]');
    expect(rows.length).toBe(1);
    expect(rows[0]!.textContent).toContain('+2');
    expect(rows[0]!.classList.contains('open')).toBe(true);
    expect(rows[0]!.querySelector('.diff-lines')?.textContent).toContain('line2');
  });
  it('生成期多编辑调用：按 callId 各自成行原地追加，展开可见替换 diff', async () => {
    mountChat([{ seq: 1, ts: DAY1, kind: 'user', md: '改文件' }]);
    await flushed();
    fire({ type: 'tool-call', text: 'edit', payload: { callId: 'step:1-idx:0', input: { path: 'b.ts', oldString: 'old\nline', newString: 'new' }, status: 'pending' }, ts: Date.now() });
    fire({ type: 'tool-call', text: 'edit', payload: { callId: 'step:1-idx:1', input: { path: 'b.ts', oldString: 'a', newString: 'b' }, status: 'pending' }, ts: Date.now() });
    expect(document.querySelectorAll('.entry-tool[data-tool="edit"]').length).toBe(2);
    fire({ type: 'tool-args', payload: { index: 0, tool: 'edit', callId: 'step:1-idx:0', path: 'b.ts', lines: 2, textDelta: '\nline2' }, ts: Date.now() });
    const row0 = document.querySelectorAll('.entry-tool[data-tool="edit"]')[0]!;
    expect(row0.textContent).toContain('Editing file');
    expect(row0.querySelector('.tool-stat-add')?.textContent?.trim()).toBe('+2');
    expect(row0.querySelector('.tool-stat-del')?.textContent?.trim()).toBe('-2');
    fireEvent.click(row0.querySelector('.tool-summary')!);
    expect(row0.querySelector('.diff-line.del')?.textContent).toContain('old');
    expect(row0.querySelector('.diff-line.add')?.textContent).toContain('new');
  });
});
