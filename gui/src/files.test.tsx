// monaco 真渲染需要浏览器布局——jsdom 挂 stub(内容经 DiffPanel 根 data-* 断言)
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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { Files } from './pages/Files';
import { DiffPanel } from './diff-panel';
import { Chat } from './pages/Chat';
import { highlightCode } from './highlight';
import { emptyBoard } from './projection';
import type { Connection, DiffResp, FileResp, SnapshotResponse } from './connection';
import { applyDeveloperMode } from './developer-mode';

/** 2026-11-17 模式派生默认(普通态=办公/简洁/用量关):本文件断言开发者档工具行展开面,整文件以开发者模式装配 */
beforeEach(() => applyDeveloperMode(true));
afterEach(() => applyDeveloperMode(false));
import type { ChatSink } from './pages/Chat';
import type { MutableRefObject } from 'react';
import type { SessionEvent } from '../../src/types';

/** G10-C3 工具行图标化后的定位器:textContent 含 verb+path 的折叠行(●/⎿ 记号退役) */
function toolRow(text: string): HTMLButtonElement | null {
  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool-summary'));
  return rows.find((r) => r.textContent?.replace(/\s+/g, ' ').includes(text)) ?? null;
}

/**
 * G6 预览+diff 组件测:Files 页（输入 Enter 加载/高亮 class/truncated 横幅/403 错误态/
 * initialPath 自动加载 + G7 请求序守卫）、DiffPanel 双列与单列形态、highlightCode 扩展映射、
 * Chat 工具条 write 展开（DiffPanel 内容 + path 按钮 → onOpenFile）与非 write 展开（result 摘要；
 * G7 起 write 展开接 conn.fetchDiff——双列/404 退单列/gen bump/reseed 后仅 result 帧条目无 input 不配对）。
 * 连接面以对象桩钉 readFile/sessionSnapshot/fetchDiff 口径（Files/Chat 只消费这三个面）。
 */

const noop = (): void => {};

/** Files 页连接桩:readFile 可编程应答;G10 面(Chat 渲染即拉)零行为桩 */
function connOf(over: Partial<Connection> = {}): Connection {
  return {
    readFile: vi.fn(() => Promise.resolve({ path: '/r/a.ts', content: 'const x = 1;\n' })),
    sessionModel: () => Promise.resolve({ current: undefined, choices: [] }),
    setSessionModel: () => Promise.resolve(),
    setSessionTier: () => Promise.resolve(),
    setSessionEffort: () => Promise.resolve(),
    setSessionMode: () => Promise.resolve(),
    cancelSteer: () => Promise.resolve(),
    rewindSession: () => Promise.resolve(),
    forkSession: () => Promise.resolve({ sessionId: 'forked' }),
    sessionAnchors: () => Promise.resolve([]),
    removeMemory: () => Promise.resolve({ removed: [], failed: [] }),
    runCommand: () => Promise.resolve(),
    commands: () => Promise.resolve({ commands: ['/status', '/compact', '/plan'], descriptions: { status: 's', compact: 'c', plan: 'p' }, supported: ['/status', '/compact'] }),
    ...over,
  } as unknown as Connection;
}

describe('highlightCode:扩展名→语言映射', () => {
  it('.ts → typescript(产出 hljs token class);未知扩展缺省 plaintext(零 token)', () => {
    const html = highlightCode('const x = 1;', 'a.ts');
    expect(html).toContain('hljs-keyword'); // const → keyword token
    const plain = highlightCode('const x = 1;', 'a.unknownext');
    expect(plain).not.toContain('hljs-');
    expect(plain).toContain('const'); // plaintext 原文透传
  });

  it('映射表覆盖面:tsx/json/md/bash 各得其所(产出 span 包裹)', () => {
    expect(highlightCode('{"a":1}', 'x.json')).toContain('hljs-attr');
    expect(highlightCode('# t', 'x.md')).toContain('hljs-section');
    expect(highlightCode('export default () => 1;', 'x.tsx')).toContain('hljs-keyword');
    expect(highlightCode('echo hi', 'x.sh')).toContain('hljs-built_in');
  });
});

describe('DiffPanel:Monaco DiffEditor 装载(G14.5 data-* 面)', () => {
  it('old+new:双态入参在根 data-* 上逐字保留', () => {
    render(<DiffPanel oldStr="旧内容" newStr="新内容" path="x.ts" />);
    expect(screen.getByLabelText('diff')).toBeDefined();
    const panel = document.querySelector('.diff-panel')!;
    expect(panel.getAttribute('data-diff-old')).toBe('旧内容');
    expect(panel.getAttribute('data-diff-new')).toBe('新内容');
  });

  it('无 oldStr:data-diff-old 为空串(新建文件形态)', () => {
    render(<DiffPanel newStr="唯一内容" />);
    expect(document.querySelector('.diff-panel')!.getAttribute('data-diff-old')).toBe('');
    expect(document.querySelector('.diff-panel')!.getAttribute('data-diff-new')).toBe('唯一内容');
  });
});

describe('Files 页:输入加载/高亮/横幅/错误态/请求序守卫', () => {
  it('initialPath 加载(2026-10-30 空态输入行/加载钮卸载,入口=跳转面):conn.readFile(sessionId, path) → 高亮渲染(hljs class 在场)', async () => {
    const conn = connOf();
    render(<Files conn={conn} sessionId="s1" initialPath="src/a.ts" />);
    await waitFor(() => expect(conn.readFile).toHaveBeenCalledWith('s1', 'src/a.ts'));
    await waitFor(() => expect(screen.getByLabelText('file content')).toBeDefined());
    expect(document.querySelector('.mock-monaco-editor')!.getAttribute('data-language')).toBe('typescript'); // G14.5 monaco 面
    expect(screen.getByText('a.ts')).toBeDefined(); // 面包屑末级文件名
    expect(document.querySelector('.files-truncated')).toBeNull(); // 未截断无横幅
  });

  it('G7 请求序守卫:连续加载下慢旧应答不覆写新请求结果(过期应答丢弃)', async () => {
    // 逐次发号的可控应答:两次 readFile 各持一个 resolver,后发先至再旧迟到
    const resolvers: Array<(f: FileResp) => void> = [];
    const conn = connOf({ readFile: vi.fn(() => new Promise<FileResp>((res) => { resolvers.push(res); })) });
    const { rerender } = render(<Files conn={conn} sessionId="s1" initialPath="a.unknown" />);
    rerender(<Files conn={conn} sessionId="s1" initialPath="b.unknown" />); // 跳转面连发两次(initialPath 变更即拉)
    expect(resolvers).toHaveLength(2);
    // 新请求先应答(unknown 扩展→plaintext 原文透传,断言可读)
    await act(async () => {
      resolvers[1]!({ path: '/r/b.unknown', content: 'BBB-新请求' });
    });
    await waitFor(() => expect(screen.getByLabelText('file content').textContent).toContain('BBB-新请求'));
    // 慢旧应答迟到:序已过期,丢弃——不覆写
    await act(async () => {
      resolvers[0]!({ path: '/r/a.unknown', content: 'AAA-旧请求' });
    });
    expect(screen.getByLabelText('file content').textContent).toContain('BBB-新请求');
    expect(screen.getByLabelText('file content').textContent).not.toContain('AAA-旧请求');
  });

  it('truncated 横幅:truncated:true 回执 → 截断标记在场', async () => {
    const conn = connOf({ readFile: vi.fn(() => Promise.resolve({ path: '/r/big.txt', content: 'x', truncated: true } as FileResp)) });
    render(<Files conn={conn} sessionId="s1" initialPath="big.txt" />);
    // 双语容忍正解(第十一轮 App.test 同款):横幅文案已 t() 化(K2),测试环境缺省 en——钉 512KB 数值锚双语
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/512 KB|512KB/));
  });

  it('G14.119 面包屑锚点:工作区内文件锚到工作区名显相对路径,区外才显绝对路径', async () => {
    const conn = connOf({
      readFile: vi.fn((_: string, p: string) =>
        Promise.resolve({ path: p, content: 'x' } as FileResp)),
    });
    const { rerender } = render(
      <Files conn={conn} sessionId="s1" initialPath="D:\\ws\\demo\\src\\main.java" root="D:\\ws\\demo" />,
    );
    await waitFor(() => expect(screen.getByLabelText('file content')).toBeDefined());
    expect([...document.querySelectorAll('.files-crumb')].map((c) => c.textContent)).toEqual([
      'demo', 'src', 'main.java',
    ]); // 区内:工作区名 + 相对段
    rerender(<Files conn={conn} sessionId="s1" initialPath="C:/other/x.ts" root="D:\\ws\\demo" />);
    await waitFor(() => expect(screen.getByText('x.ts')).toBeDefined());
    expect([...document.querySelectorAll('.files-crumb')].map((c) => c.textContent)).toEqual([
      'C:', 'other', 'x.ts',
    ]); // 区外:绝对段原样
  });

  it('403 错误态:readFile 拒绝 → 普通黑字人话说明(2026-11-14 用户裁定「不要暴露错误信息,不要红框」)', async () => {
    const conn = connOf({ readFile: vi.fn(() => Promise.reject(new Error('/session/s1/file?path=../x -> 403'))) });
    render(<Files conn={conn} sessionId="s1" initialPath="x" />);
    await waitFor(() => expect(screen.getByText('This path cannot be previewed.')).toBeDefined());
    expect(screen.queryByText('/session/s1/file?path=../x -> 403')).toBeNull(); // 原始报文不露出
    expect(document.querySelector('.files-view')).toBeNull(); // 无内容面
  });

  it('503 错误态:远程主机未连接 → 人话说明(不露原始报文;2026-12-10 重启首读根修)', async () => {
    const conn = connOf({ readFile: vi.fn(() => Promise.reject(new Error('/session/s1/file?path=x -> 503'))) });
    render(<Files conn={conn} sessionId="s1" initialPath="x" />);
    await waitFor(() => expect(screen.getByText('Remote host not connected — check the connection and reopen the file.')).toBeDefined());
    expect(screen.queryByText('/session/s1/file?path=x -> 503')).toBeNull();
  });

  it('initialPath 到场自动加载(跳转面)', async () => {
    const conn = connOf();
    render(<Files conn={conn} sessionId="s1" initialPath="src/jump.ts" />);
    await waitFor(() => expect(conn.readFile).toHaveBeenCalledWith('s1', 'src/jump.ts'));
    await waitFor(() => expect(screen.getByText('a.ts')).toBeDefined()); // 面包屑末级=文件名(应答 path 决定;G14.5 无常驻输入行)
    // (getByText 须在播种渲染后断言——上方 waitFor 只保证 readFile 调用,不保证状态落位)
  });
});

describe('Chat 工具条:write 展开 DiffPanel(G7 接 fetchDiff) + path 按钮;其他工具展开 result', () => {
  /** 空快照形态(reseed 断言基线) */
  const emptySnap = (): SnapshotResponse & { lastSeq: number } => ({
    messages: [],
    board: emptyBoard(),
    delegations: [],
    status: 'idle',
    lastSeq: 0,
  });

  /** Chat 直挂连接桩:sessionSnapshot/fetchDiff 可编程(fetchDiff 缺省拒——退单列现内容);G10 面零行为桩 */
  const chatConn = (over: Partial<Connection> = {}): Connection =>
    ({
      sessionSnapshot: vi.fn(() => Promise.resolve(emptySnap())),
      fetchDiff: vi.fn(() => Promise.reject(new Error('/session/s1/diff?callId=c1 -> 404'))),
      sessionModel: () => Promise.resolve({ current: undefined, choices: [] }),
      setSessionModel: () => Promise.resolve(),
      setSessionTier: () => Promise.resolve(),
      setSessionEffort: () => Promise.resolve(),
      setSessionMode: () => Promise.resolve(),
      cancelSteer: () => Promise.resolve(),
      rewindSession: () => Promise.resolve(),
      forkSession: () => Promise.resolve({ sessionId: 'forked' }),
      sessionAnchors: () => Promise.resolve([]),
      removeMemory: () => Promise.resolve({ removed: [], failed: [] }),
      runCommand: () => Promise.resolve(),
      commands: () => Promise.resolve({ commands: ['/status', '/compact'], descriptions: { status: 's', compact: 'c' }, supported: ['/status', '/compact'] }),
      ...over,
    }) as unknown as Connection;

  /** 挂载 Chat 并等待播种落定(输入启用),返回 sink 转投面(plain ref 对象——非组件内 useRef) */
  async function mountChat(opts: { conn?: Connection; onOpenFile?: (p: string) => void; onSeeded?: (s: SnapshotResponse) => void } = {}): Promise<{
    sinkRef: MutableRefObject<ChatSink | null>;
    unmount: () => void;
  }> {
    const sinkRef: MutableRefObject<ChatSink | null> = { current: null } as MutableRefObject<ChatSink | null>;
    const { unmount } = render(
      <Chat conn={opts.conn ?? chatConn()} sessionId="s1" connState="open" onBack={noop} sinkRef={sinkRef} onOpenFile={opts.onOpenFile} onSeeded={opts.onSeeded} />,
    );
    await waitFor(() => expect((screen.getByLabelText('message input') as HTMLInputElement).disabled).toBe(false));
    return { sinkRef, unmount };
  }

  let ts = 0;
  const ev = (type: SessionEvent['type'], text?: string, payload?: Record<string, unknown>): SessionEvent => ({ type, text, payload, ts: ++ts });

  /** write tool-call 帧(batch-runner 实发形态:text=工具名,payload.input={path,content})+result 配对 */
  const writeCall = (path: string, content: string): SessionEvent =>
    ev('tool-call', 'write', { input: { path, content }, callId: 'c1', status: 'pending' });

  it('write 条目:折叠=文件名+相对路径(+stat);点击展开自绘行级 diff(404 退新文件全行 add)', async () => {
    const { sinkRef, unmount } = await mountChat();
    act(() => {
      sinkRef.current!.on(writeCall('src/a.ts', '新文件体'), 1);
      sinkRef.current!.on(ev('tool-result', 'written +1 -0', { tool: 'write', callId: 'c1', status: 'completed' }), 2);
    });
    const row = toolRow('Write a.ts src/ +1 -0')!;
    expect(row).toBeDefined(); // 折叠一行:文件名 强调 + 相对路径 弱色 + stat
    // G11 §2 折叠壳常挂载:diff 行块恒在 DOM,折叠由 CSS 收起(.tool-body 无 open 类 + aria-hidden)
    expect(document.querySelector('.tool-body')?.classList.contains('open')).toBe(false);
    expect(document.querySelector('.tool-body')?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('.diff-lines')).not.toBeNull(); // 常挂载:diff 行块在场(不可见)
    fireEvent.click(row);
    // 加载期先示右列现内容(行块即刻在场),404 应答落定后退新文件形态——行块不变
    expect(document.querySelector('.diff-lines')).not.toBeNull();
    await waitFor(() => expect(document.querySelector('.diff-line.add')?.textContent).toContain('新文件体'));
    unmount();
  });

  it('G7 write 展开:fetchDiff 成功 → DiffLines 行级 del/add(oldContent/newContent)+ 调用 (sessionId, callId)', async () => {
    const fetchDiff = vi.fn(() =>
      Promise.resolve({ path: '/r/src/a.ts', oldContent: '写前旧文', newContent: '磁盘现文件' } as DiffResp),
    );
    const { sinkRef, unmount } = await mountChat({ conn: chatConn({ fetchDiff }) });
    act(() => {
      sinkRef.current!.on(writeCall('src/a.ts', '调用入参内容'), 1);
      sinkRef.current!.on(ev('tool-result', 'written', { tool: 'write', callId: 'c1', status: 'completed' }), 2);
    });
    fireEvent.click(toolRow('Write a.ts src/')!);
    await waitFor(() => expect(fetchDiff).toHaveBeenCalledWith('s1', 'c1', 'src/a.ts')); // G14.4:path 随参
    await waitFor(() => {
      expect(document.querySelector('.diff-line.del')?.textContent).toContain('写前旧文'); // pre-image 行
      expect(document.querySelector('.diff-line.add')?.textContent).toContain('磁盘现文件'); // 现文件行
    });
    unmount();
  });

  it('write 展开:path 文本按钮 → onOpenFile(path);折叠行文件名可点直达(G14.8)', async () => {
    const onOpenFile = vi.fn();
    const { sinkRef, unmount } = await mountChat({ onOpenFile });
    act(() => {
      sinkRef.current!.on(writeCall('src/b.ts', 'body'), 1);
      sinkRef.current!.on(ev('tool-result', 'written', { tool: 'write', callId: 'c1', status: 'completed' }), 2);
    });
    // 折叠行文件名可点直达文件预览(stopPropagation,不触发展开)
    fireEvent.click(screen.getByText('b.ts', { selector: '.tool-file-link' })!);
    expect(onOpenFile).toHaveBeenCalledWith('src/b.ts');
    expect(document.querySelector('.entry-tool.open')).toBeNull();
    fireEvent.click(toolRow('Write b.ts src/')!);
    fireEvent.click(screen.getByRole('button', { name: 'src/b.ts' }));
    expect(onOpenFile).toHaveBeenCalledWith('src/b.ts');
    unmount();
  });

  it('read 条目(G14 分型):整行=打开文件标签(不展开,无 DiffPanel)', async () => {
    const onOpenFile = vi.fn();
    const { sinkRef, unmount } = await mountChat({ onOpenFile });
    act(() => {
      sinkRef.current!.on(ev('tool-call', 'read', { input: { path: 'src/c.ts' }, callId: 'c2', status: 'pending' }), 1);
      sinkRef.current!.on(ev('tool-result', 'file content here', { tool: 'read', callId: 'c2', status: 'completed' }), 2);
    });
    fireEvent.click(toolRow('Read c.ts src/')!);
    expect(onOpenFile).toHaveBeenCalledWith('src/c.ts'); // 整行点击 = 侧栏文件预览
    expect(document.querySelector('.diff-panel')).toBeNull(); // read 无 diff 面
    unmount();
  });

  it('G7 gen bump:unmount(seedGenRef++)后在途快照应答 then 早退——onSeeded 不被陈旧快照再调(backHome→重开防串)', async () => {
    const onSeeded = vi.fn();
    // 第二次 sessionSnapshot(reseed)应答悬挂可控:unmount 后才落定
    let releaseHeld: (s: SnapshotResponse & { lastSeq: number }) => void = () => {};
    const held = new Promise<SnapshotResponse & { lastSeq: number }>((res) => {
      releaseHeld = res;
    });
    let calls = 0;
    const conn = chatConn({ sessionSnapshot: vi.fn(() => (calls++ === 0 ? Promise.resolve(emptySnap()) : held)) });
    const { sinkRef, unmount } = await mountChat({ conn, onSeeded });
    expect(onSeeded).toHaveBeenCalledTimes(1); // 首播种正常回调
    act(() => {
      sinkRef.current!.reset(); // 重连/首连同路径:reseed → 第二次快照在途(held)
    });
    unmount(); // backHome 等价:Chat 卸毁,cleanup 里 seedGenRef.current++
    // 陈旧应答此刻落定:gen 已被 cleanup 抬走 → then 回调早退,onSeeded(污染面)不再被调
    await act(async () => {
      releaseHeld({ ...emptySnap(), messages: [{ seq: 9, ts: 1, kind: 'user', md: '陈旧会话内容' }] });
      await Promise.resolve();
    });
    expect(onSeeded).toHaveBeenCalledTimes(1);
  });

  it('G7 reseed 清:reseed 后仅 result 帧补投的条目无 input 字段(展开退 result 摘要,无 DiffPanel)', async () => {
    // 第一代:write c9 经内核 callId 配对成条(input 随条目字段);reseed 后投影整替清
    let calls = 0;
    const conn = chatConn({
      sessionSnapshot: vi.fn(() =>
        Promise.resolve(calls++ === 0 ? emptySnap() : { ...emptySnap(), lastSeq: 2 }),
      ),
    });
    const { sinkRef, unmount } = await mountChat({ conn });
    act(() => {
      sinkRef.current!.on(ev('tool-call', 'write', { input: { path: 'src/x.ts', content: '旧代内容' }, callId: 'c9', status: 'pending' }), 1);
      sinkRef.current!.on(ev('tool-result', 'written', { tool: 'write', callId: 'c9', status: 'completed' }), 2);
    });
    expect(toolRow('Write x.ts src/')).toBeDefined();
    act(() => {
      sinkRef.current!.reset(); // reseed(第二快照 lastSeq 2):投影清
    });
    await waitFor(() => expect((screen.getByLabelText('message input') as HTMLInputElement).disabled).toBe(false));
    // 种子窗后:仅 tool-result(callId c9)补投(seq 5 > lastSeq 2)——result-first 条目(verb ...,
    // 无 name/input 字段),不呈现 write DiffPanel(P11 T7 起无旁路暂存可误配,字段缺面即单列)
    act(() => {
      sinkRef.current!.on(ev('tool-result', 'late result line', { tool: 'write', callId: 'c9', status: 'completed' }), 5);
    });
    fireEvent.click(document.querySelector('.tool-summary')!);
    expect(screen.getByText('late result line')).toBeDefined(); // 展开 result 摘要(非 write 面板)
    expect(document.querySelector('.diff-panel')).toBeNull(); // input 字段缺面——无 DiffPanel
    unmount();
  });

it('折叠行=提交计划+计划名蓝色链接(回放合成行带 path),点击 onOpenFile 开侧栏计划文件;展开体示裁决文本', async () => {
  const onOpenFile = vi.fn();
  const { sinkRef, unmount } = await mountChat({ onOpenFile });
  act(() => {
    // 回放合成行形态:tool-call 入参 {name,path}（宿主 appendChain 时注入,不含 doc）
    sinkRef.current!.on(ev('tool-call', 'exit_plan', { input: { name: '重构认证模块', path: 'D:/data/sessions/j1.plan.md' }, callId: 'c9', status: 'pending' }), 1);
    sinkRef.current!.on(ev('tool-result', 'decision: implement via workspace edits', { tool: 'exit_plan', callId: 'c9', status: 'completed' }), 2);
  });
  const row = toolRow('Submit plan 重构认证模块') ?? toolRow('exit_plan 重构认证模块');
  expect(row).toBeDefined();
  const link = document.querySelector('.tool-agent-link');
  expect(link?.textContent).toContain('重构认证模块');
  fireEvent.click(link!);
  expect(onOpenFile).toHaveBeenCalledWith('D:/data/sessions/j1.plan.md');
  fireEvent.click(row!); // 展开:裁决文本（ask-answer 同款三态面）
  expect(document.querySelector('.ask-answer')?.textContent).toContain('decision: implement via workspace edits');
  unmount();
});

it('live fork 帧（无 path）:计划名降级纯文本不可点,点击入口归确认卡头链接', async () => {
  const onOpenFile = vi.fn();
  const { sinkRef, unmount } = await mountChat({ onOpenFile });
  act(() => {
    // live 帧=模型出牌原文 {name,doc}（无 path）
    sinkRef.current!.on(ev('tool-call', 'exit_plan', { input: { name: '重构认证模块', doc: '# 计划' }, callId: 'c10', status: 'completed' }), 1);
    sinkRef.current!.on(ev('tool-result', 'plan presented: 重构认证模块', { tool: 'exit_plan', callId: 'c10', status: 'completed' }), 2);
  });
  // 无 path:计划名仍蓝色(tool-agent-link 面)但不可点——点击入口归确认卡头链接
  const liveLink = document.querySelector('.tool-summary .tool-agent-link');
  expect(liveLink?.textContent).toContain('重构认证模块');
  fireEvent.click(liveLink!);
  expect(onOpenFile).not.toHaveBeenCalled(); // 无 path 零回调(不可点)
  unmount();
});
});
