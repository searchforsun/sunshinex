import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** 2026-11-17 模式派生默认(普通态=办公/简洁/用量关):本文件断言开发者档渲染细节,整文件以开发者模式装配 */
import { applyDeveloperMode } from '../../developer-mode';
import { applyComposerSuggestion } from '../../composer-suggestion';
beforeEach(() => applyDeveloperMode(true));
afterEach(() => applyDeveloperMode(false));

// mermaid/monaco stub(Chat.test 同款:jsdom 无渲染管线)
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(() => Promise.resolve({ svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' })),
  },
}));
vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  Editor: () => <div className="mock-monaco-editor" />,
  DiffEditor: () => <div className="mock-monaco-diff" />,
}));
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Chat } from '../Chat';
import { ImageLightbox } from '../../ImageLightbox';
import { ComposerPlusPanel } from '../../composer/ComposerPlusPanel';
import { ToolEntryView } from './ToolEntry';
import { ChatEntryView } from './EntryViews';
import type { ChatEntry } from '../../chat-reducer';
import type { ChatSink } from './chat-types';
import type { Connection } from '../../connection';

/** 图片附件流(2026-10-26):附件区置首(+/文件选择器)→ composer 缩略图条 → 发送随 images 贯穿;
 *  模型不支持拦截;用户气泡缩略图(快照直映)+点击开 lightbox;lightbox 倍数显形与复制/下载动作面 */

const sinkRef = { current: null as ChatSink | null };
const PNG = 'data:image/png;base64,aGVsbG8=';

export function connOf(opts?: { supportsImages?: boolean; assistantMd?: string; imageResp?: boolean }): Connection {
  return {
    readFile: () =>
      Promise.resolve(
        opts?.imageResp === false
          ? { path: 'shot.png', type: 'file', content: '' }
          : { path: 'shot.png', type: 'image', content: '', mime: 'image/png', data: PNG },
      ),
    appFile: () => Promise.resolve({ type: 'image', mime: 'image/png', data: 'aGVsbG8=' }),
    sessionSnapshot: () =>
      Promise.resolve({
        messages: [
          { seq: 1, ts: Date.now(), kind: 'user', md: '看这张图', images: [PNG] },
          { seq: 2, ts: Date.now(), kind: 'run', md: '' }, // 真实轮序:run-open 在用户条之后(非插入档)
          { seq: 3, ts: Date.now(), kind: 'assistant', md: opts?.assistantMd ?? '好的' },
        ],
        status: 'idle',
        openRun: -1,
        openSeg: -1,
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
      }),
    sessionSubmit: vi.fn(() => Promise.resolve()),
    sessionSteer: vi.fn(() => Promise.resolve()),
    sessionInterrupt: vi.fn(() => Promise.resolve()),
    deleteSession: () => Promise.resolve(),
    fetchDiff: () => Promise.resolve({ oldContent: '', newContent: '' }),
    replyApproval: () => Promise.resolve(),
    replyAsk: () => Promise.resolve(),
    sessionModel: () =>
      Promise.resolve({
        current: opts?.supportsImages === false ? 'p/text-only' : undefined,
        choices: opts?.supportsImages === false ? [{ id: 'p/text-only', model: 'text-only', supportsImages: false }] : [],
      }),
    setSessionModel: vi.fn(() => Promise.resolve()),
    setSessionMode: vi.fn(() => Promise.resolve()),
    cancelSteer: vi.fn(() => Promise.resolve()),
    runCommand: vi.fn(() => Promise.resolve()),
    commands: () => Promise.resolve({ commands: ['/status'], descriptions: { status: 's' }, supported: ['/status'] }),
    skillsGroups: () => Promise.resolve({ groups: [] }),
    tree: () => Promise.resolve({ entries: [] }),
    sessionContext: () => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1_000_000, free: 1_000_000 }),
  } as unknown as Connection;
}

async function flushed(): Promise<void> {
  await act(async () => {});
}

/** 造图片文件(jsdom FileReader 直读路径:≤1.5MB 走 dataURL 原样) */
function imgFile(name = 'shot.png'): File {
  return new File(['fake-png-bytes'], name, { type: 'image/png' });
}

beforeEach(() => {
  localStorage.clear();
  applyDeveloperMode(true); // 2026-11-17 模式派生默认:清档后重申开发者模式(本文件断言开发者档渲染细节)
});

describe('PlusPanel 附件区(置首)', () => {
  it('附件区第一:「Images...」行触发隐藏 input;onChange 承接文件列表', () => {
    const onAttach = vi.fn();
    const conn = {
      commands: () => Promise.resolve({ commands: [], descriptions: {}, supported: [] }),
      skillsGroups: () => Promise.resolve({ groups: [] }),
      tree: () => Promise.resolve({ entries: [] }),
    };
    render(<ComposerPlusPanel conn={conn} onInsert={() => {}} onAttachImages={onAttach} />);
    // 附件区标题在命令区之前(面板第一个 section)
    const secs = document.querySelectorAll('.sx-plus-sec');
    expect(secs[0]!.textContent).toBe('Attach');
    const input = document.querySelector('.sx-plus-file-input') as HTMLInputElement;
    expect(input.accept).toContain('image/png');
    fireEvent.change(input, { target: { files: [imgFile()] } });
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect((onAttach.mock.calls[0]![0] as File[]).length).toBe(1);
    // 未配 onAttachImages(欢迎页可降级):附件区不渲染
    const { container } = render(<ComposerPlusPanel conn={conn} onInsert={() => {}} />);
    expect(container.querySelector('.sx-plus-file-input')).toBeNull();
  });
});

describe('Chat 图片流', () => {
  it('附件选择 → 缩略图条 → 发送:sessionSubmit 收到 images(dataURL),发送即清条', async () => {
    const conn = connOf();
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getByRole('button', { name: 'add attachment' }));
    const input = document.querySelector('.sx-plus-file-input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [imgFile()] } });
    await waitFor(() => expect(document.querySelector('.sx-img-strip img')).not.toBeNull());
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '看图说话' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await waitFor(() => expect(conn.sessionSubmit).toHaveBeenCalled());
    expect((conn.sessionSubmit as ReturnType<typeof vi.fn>).mock.calls[0]![2]).toEqual([expect.stringMatching(/^data:image\/png;base64,/)]);
    expect((ta.value === '' || ta.value === '看图说话') && document.querySelector('.sx-img-strip img') === null).toBe(true);
  });

  it('模型声明不支持(supportsImages:false):附件被拦+提示条,发送不带图', async () => {
    const conn = connOf({ supportsImages: false });
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getByRole('button', { name: 'add attachment' }));
    const input = document.querySelector('.sx-plus-file-input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [imgFile()] } });
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(document.querySelector('.sx-img-strip')).toBeNull();
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '纯文本' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    await waitFor(() => expect(conn.sessionSubmit).toHaveBeenCalled());
    expect((conn.sessionSubmit as ReturnType<typeof vi.fn>).mock.calls[0]![2]).toBeUndefined();
  });

  it('编辑卡宽度对齐 composer 随界面放缩归一(2026-11-07 用户实测 110% 编辑卡超出视口):视觉量测 /zoom 落本地 px', async () => {
    document.documentElement.style.zoom = '1.25';
    const rect = (left: number, width: number): DOMRect => ({ left, width, right: left + width, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.classList.contains('chat-composer')) return rect(100, 500);
      if (this.classList.contains('user-edit-composer')) return rect(60, 0);
      return rect(0, 0);
    });
    try {
      render(<Chat conn={connOf()} sessionId="se-zoom" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
      await flushed();
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
      const card = document.querySelector('.user-edit-composer') as HTMLElement;
      expect(card.style.width).toBe('400px'); // 500 视觉 / 1.25
      expect(card.style.marginLeft).toBe('32px'); // (100-60) 视觉 / 1.25
    } finally {
      spy.mockRestore();
      document.documentElement.style.zoom = '';
    }
  });

  it('编辑卡:预填原条图片(可移除)+重发随行 images;纯图空文亦可发送', async () => {
    const conn = connOf();
    const r1 = render(<Chat conn={conn} sessionId="se1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    // 编辑卡预填原条图片缩略图;移除后发送不带 images
    expect(document.querySelectorAll('.user-edit-composer .sx-img-thumb').length).toBe(1);
    fireEvent.click(document.querySelector('.user-edit-composer .sx-img-remove')!);
    expect(document.querySelectorAll('.user-edit-composer .sx-img-thumb').length).toBe(0);
    const ta = screen.getByLabelText('edit message') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '改后文本' } });
    fireEvent.click(screen.getByRole('button', { name: 'send edit' }));
    await waitFor(() => expect(conn.sessionSubmit).toHaveBeenCalled());
    expect((conn.sessionSubmit as ReturnType<typeof vi.fn>).mock.calls.at(-1)![2]).toBeUndefined();
    r1.unmount();
    // 不移除原样发送 → sessionSubmit 收到原 images
    const conn2 = connOf();
    const r2 = render(<Chat conn={conn2} sessionId="se2" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const ta2 = screen.getByLabelText('edit message') as HTMLTextAreaElement;
    fireEvent.change(ta2, { target: { value: '带图重发' } });
    fireEvent.click(screen.getByRole('button', { name: 'send edit' }));
    await waitFor(() => expect(conn2.sessionSubmit).toHaveBeenCalled());
    expect((conn2.sessionSubmit as ReturnType<typeof vi.fn>).mock.calls.at(-1)![2]).toEqual([PNG]);
    r2.unmount();
    // 纯图空文编辑:文本清空仅留图 → 亦可发送(图片即消息)
    const conn3 = connOf();
    render(<Chat conn={conn3} sessionId="se3" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const ta3 = screen.getByLabelText('edit message') as HTMLTextAreaElement;
    fireEvent.change(ta3, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'send edit' }));
    await waitFor(() => expect(conn3.sessionSubmit).toHaveBeenCalled());
    expect((conn3.sessionSubmit as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1]).toBe('');
    expect((conn3.sessionSubmit as ReturnType<typeof vi.fn>).mock.calls.at(-1)![2]).toEqual([PNG]);
  });

  it('队列编辑:images-cache 路径图片回显为 dataURL 缩略图;提交 editSteer 保留原队列路径引用', async () => {
    const conn = connOf();
    const imgPath = 'D:/data/images-cache/20261228T140000Z-11aa22bb33cc.png';
    const editSteer = vi.fn(() => Promise.resolve());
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
        queued: [{ seq: 0, text: '带图队列', images: [imgPath] }],
      });
    render(<Chat conn={conn} root="/sx-qimg-test" sessionId="s-qimg-path" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(screen.getByText('带图队列')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Edit in input box' }));
    await waitFor(() => expect(document.querySelector('.sx-img-strip img')?.getAttribute('src')).toBe(PNG));
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.keyDown(ta, { key: 'Enter' });
    await waitFor(() => expect(editSteer).toHaveBeenCalledWith('s-qimg-path', 0, '带图队列', [imgPath]));
  });

  it('用户气泡编辑:images-cache 路径回显 dataURL;重发提交面材料化 dataURL（HTTP 只收 dataURL）', async () => {
    const conn = connOf();
    const imgPath = 'D:/data/images-cache/20261228T140001Z-44dd55ee66ff.png';
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [
          { seq: 1, ts: Date.now(), kind: 'user', md: '原图消息', images: [imgPath] },
          { seq: 2, ts: Date.now(), kind: 'run', md: '' },
          { seq: 3, ts: Date.now(), kind: 'assistant', md: '好的' },
        ],
        status: 'idle',
        openRun: -1,
        openSeg: -1,
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
      });
    render(<Chat conn={conn} root="/sx-uimg-test" sessionId="s-uimg-path" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    await waitFor(() => expect(document.querySelector('.user-edit-composer .sx-img-thumb img')?.getAttribute('src')).toBe(PNG));
    const ta = screen.getByLabelText('edit message') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '改后带图重发' } });
    fireEvent.click(screen.getByRole('button', { name: 'send edit' }));
    await waitFor(() => expect(conn.sessionSubmit).toHaveBeenCalled());
    const call = (conn.sessionSubmit as ReturnType<typeof vi.fn>).mock.calls.at(-1)!;
    expect(call[1]).toBe('改后带图重发');
    expect(call[2]).toEqual([PNG]);
  });

  it('图片条独立于气泡外(2026-10-26 用户裁定:图与气泡分离)+点击开 lightbox(倍数显形/复制/下载动作面)', async () => {
    render(<Chat conn={connOf()} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    const entry = document.querySelector('.entry-user')!;
    const strip = entry.querySelector('.user-img-strip')!;
    const bubble = entry.querySelector('.user-bubble')!;
    expect(strip.querySelector('img')).not.toBeNull();
    // 图片条在气泡外且先于气泡渲染(CollapsibleBubble 外层是 user-bubble-wrap);气泡不再含图
    expect(strip.nextElementSibling!.querySelector('.user-bubble')).toBe(bubble);
    expect(bubble.querySelector('.user-img-strip')).toBeNull();
    fireEvent.click(strip.querySelector('img')!);
    const lb = await waitFor(() => document.querySelector('.sx-lightbox')!);
    expect(lb.querySelector('.sx-lightbox-pct')?.textContent).toBe('100%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(lb.querySelector('.sx-lightbox-pct')?.textContent).toBe('125%');
    expect(lb.querySelector('a[aria-label="Download"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.querySelector('.sx-lightbox')).toBeNull();
  });
});

describe('正文 md 图片(2026-10-26 正文支持显示图片)', () => {
  it('工作区路径图片语法:readFile 解析成 dataURL 直显(合理尺寸),点击开灯箱', async () => {
    render(<Chat conn={connOf({ assistantMd: '截图如下\n\n![截图](shot.png)' })} sessionId="md1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(document.querySelectorAll('.entry-assistant').length).toBeGreaterThan(0));
    const img = (await waitFor(() => {
      const el = document.querySelector('.entry-assistant .md-image') as HTMLImageElement | null;
      expect(el).not.toBeNull();
      return el;
    }, { timeout: 5000 })) as HTMLImageElement;
    expect(img.getAttribute('src')!.startsWith('data:image/png;base64,')).toBe(true);
    fireEvent.click(img);
    expect(await waitFor(() => document.querySelector('.sx-lightbox'))).not.toBeNull();
  });

  it('切回驻留会话正文图片不重拉:会话座缓存跨重挂命中(2026-11-18 切回卡顿实测轮)', async () => {
    const calls: string[] = [];
    const base = connOf({ assistantMd: '![截图](shot.png)' });
    const conn = {
      ...base,
      readFile: (sid: string, p: string) => {
        calls.push(p);
        return base.readFile(sid, p);
      },
    } as unknown as Connection;
    const view = render(<Chat conn={conn} sessionId="img-seat" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(document.querySelector('.entry-assistant .md-image')).not.toBeNull(), { timeout: 5000 });
    expect(calls.length).toBe(1);
    view.unmount(); // 切走
    render(<Chat conn={conn} sessionId="img-seat" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(document.querySelector('.entry-assistant .md-image')).not.toBeNull(), { timeout: 5000 });
    expect(calls.length).toBe(1); // 切回:会话座桶命中已落定 dataURL,零 readFile 零闪烁
  });

  it('web 形态直通不解析;解析失败回落文件 chip', async () => {
    const r = render(<Chat conn={connOf({ assistantMd: '![w](https://example.com/x.png)' })} sessionId="md2" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const web = (await waitFor(() => {
      const el = document.querySelector('.entry-assistant .md-image') as HTMLImageElement | null;
      expect(el).not.toBeNull();
      return el;
    }, { timeout: 5000 })) as HTMLImageElement;
    expect(web.getAttribute('src')).toBe('https://example.com/x.png');
    r.unmount();
    render(<Chat conn={connOf({ assistantMd: '![bad](shot.png)', imageResp: false })} sessionId="md3" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(document.querySelector('.entry-assistant .md-image-miss')).not.toBeNull(), { timeout: 5000 });
    expect(document.querySelector('.entry-assistant .md-image')).toBeNull();
  });
});

describe('ImageLightbox 单挂(缩放边界与倍数显形)', () => {
  it('放大至 800% 封顶;缩小至 25% 封底;下载锚带原 dataURL', () => {
    render(<ImageLightbox src={PNG} onClose={() => {}} />);
    const pct = (): string => document.querySelector('.sx-lightbox-pct')!.textContent!;
    expect(pct()).toBe('100%');
    for (let i = 0; i < 30; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(pct()).toBe('800%');
    for (let i = 0; i < 40; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(pct()).toBe('25%');
    const dl = document.querySelector('a[aria-label="Download"]') as HTMLAnchorElement;
    expect(dl.getAttribute('href')).toBe(PNG);
  });
});

describe('工具行结果图片(2026-10-26 插件体系图片通道:条目 images → 缩略行+lightbox)', () => {
  const toolEntry = (): ChatEntry => ({
    key: 'k2',
    kind: 'tool',
    md: '',
    name: 'mcp__cu__screenshot',
    images: [PNG],
    result: { text: 'shot', ok: true },
  });

  it('entry.images 非空:折叠行下缩略行直出;点击开 lightbox,关闭即清', async () => {
    render(<ToolEntryView entry={toolEntry()} conn={{} as unknown as Connection} sessionId="s1" />);
    const strip = document.querySelector('.tool-images')!;
    expect(strip.querySelectorAll('img.tool-image-thumb')).toHaveLength(1);
    expect(document.querySelector('.tool-images img')!.getAttribute('src')).toBe(PNG);
    // 点缩略图开浮层;行不展开(tool-body 不 open)——缩略行在折叠壳外直出
    fireEvent.click(document.querySelector('.tool-image-thumb')!);
    expect(await waitFor(() => document.querySelector('.sx-lightbox'))).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.querySelector('.sx-lightbox')).toBeNull();
  });

  it('无图条目不渲染缩略行(回归钉)', () => {
    const e = toolEntry();
    delete e.images;
    render(<ToolEntryView entry={e} conn={{} as unknown as Connection} sessionId="s1" />);
    expect(document.querySelector('.tool-images')).toBeNull();
  });
});

describe('正文图片流式(2026-11-07 用户报障「中间出现 md 链接原文」)', () => {
  it('在途半截 ![alt](路径 → 占位框,不外露原文;闭合后成图', async () => {
    const entry: ChatEntry = { key: 'a1', kind: 'assistant', md: '截图如下:\n\n![桌面截图](C:\Users\a\sh', streaming: true };
    const r = render(<ChatEntryView entry={entry} />);
    const body = document.querySelector('.entry-assistant')!;
    expect(body.textContent).not.toContain('![');
    expect(body.textContent).not.toContain('C:\Users');
    expect(body.querySelector('.md-image-loading')).not.toBeNull();
    r.rerender(<ChatEntryView entry={{ ...entry, md: '截图如下:\n\n![桌面截图](https://example.com/x.png)', streaming: false }} />);
    await waitFor(() => expect(document.querySelector('.entry-assistant .md-image')?.getAttribute('src')).toBe('https://example.com/x.png'));
    expect(document.querySelector('.entry-assistant .md-image-loading')).toBeNull();
  });
});

describe('输入框上下文建议(Codex Composer predictions 同向)', () => {
  function suggestionConn(messages: Array<{ seq: number; kind: string; md: string }>): {
    conn: Connection;
    push: (delta: string) => void;
    finish: (text: string) => void;
    signals: AbortSignal[];
    suggest: ReturnType<typeof vi.fn>;
  } {
    const conn = connOf();
    let onDelta: ((delta: string) => void) | null = null;
    let done: ((r: { text: string }) => void) | null = null;
    let reject: ((e: unknown) => void) | null = null;
    const signals: AbortSignal[] = [];
    const suggest = vi.fn((_id: string, cb: (delta: string) => void, signal?: AbortSignal) => {
      onDelta = cb;
      if (signal !== undefined) {
        signals.push(signal);
        signal.addEventListener('abort', () => reject?.(new Error('aborted')));
      }
      return new Promise<{ text: string }>((resolve, rej) => {
        done = resolve;
        reject = rej;
      });
    });
    (conn as unknown as Record<string, unknown>).sessionSuggest = suggest;
    (conn as unknown as Record<string, unknown>).sessionSnapshot = () =>
      Promise.resolve({
        messages: [
          ...messages.map((m, i) => ({ ts: Date.now() + i, ...m })),
        ],
        status: 'idle',
        openRun: -1,
        openSeg: -1,
        board: { tasks: [] },
        delegations: [],
        team: [],
        pending: [],
        lastSeq: 0,
      });
    return {
      conn,
      signals,
      suggest,
      push: (delta) => { onDelta?.(delta); },
      finish: (text) => { done?.({ text }); },
    };
  }

  it('assistant 回复后空输入流式生成浅色建议(末尾按 Tab 接受提示);Tab 只填入草稿不发送', async () => {
    const env = suggestionConn([
      { seq: 1, kind: 'user', md: '帮我检查登录模块' },
      { seq: 2, kind: 'run', md: '' },
      { seq: 3, kind: 'assistant', md: '登录模块已检查，发现过期时间过长。' },
    ]);
    const view = render(<Chat conn={env.conn} sessionId="s-suggest-tab" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    await waitFor(() => expect(env.suggest).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    expect(env.suggest.mock.calls[0]![0]).toBe('s-suggest-tab');
    act(() => env.push('把过期时间'));
    expect(document.querySelector('.sx-composer-ghost-text')?.textContent).toBe('把过期时间');
    // ghost 流式文本复用正文同款 .sx-stream-chunk 时间片渐显（100ms 片首延迟）
    const firstSpan = document.querySelector('.sx-composer-ghost-text .sx-stream-chunk') as HTMLElement | null;
    expect(firstSpan?.textContent).toBe('把过期时间');
    expect(firstSpan?.style.animationDelay).toBe('100ms');
    act(() => env.push('改为 2 小时'));
    expect(document.querySelector('.sx-composer-ghost-text')?.textContent).toBe('把过期时间改为 2 小时');
    expect(document.querySelector('.sx-composer-ghost-text .sx-stream-chunk')).toBe(firstSpan);
    expect(document.querySelector('.sx-composer-ghost-hint')?.textContent).toBe('Press Tab to accept');
    act(() => env.finish('把过期时间改为 2 小时'));
    await waitFor(() => expect(document.querySelector('.sx-composer-ghost-text')?.textContent).toBe('把过期时间改为 2 小时'));
    const ta = screen.getByLabelText('message input') as HTMLTextAreaElement;
    expect(ta.placeholder).toBe('');
    fireEvent.keyDown(ta, { key: 'Tab' });
    expect(ta.value).toBe('把过期时间改为 2 小时');
    expect(document.querySelector('.sx-composer-ghost')).toBeNull();
    expect(env.conn.sessionSubmit).not.toHaveBeenCalled();
    view.unmount();
  });

  it('Esc 取消建议；开始输入即隐藏并 abort，清空输入同轮不重发请求', async () => {
    const env1 = suggestionConn([
      { seq: 1, kind: 'user', md: '问题一' },
      { seq: 2, kind: 'assistant', md: '回答一' },
    ]);
    const v1 = render(<Chat conn={env1.conn} sessionId="s-suggest-esc" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    await waitFor(() => expect(env1.suggest).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    act(() => env1.push('建议一'));
    expect(document.querySelector('.sx-composer-ghost')).not.toBeNull();
    const ta1 = screen.getByLabelText('message input') as HTMLTextAreaElement;
    fireEvent.keyDown(ta1, { key: 'Escape' });
    expect(document.querySelector('.sx-composer-ghost')).toBeNull();
    expect(env1.signals[0]?.aborted).toBe(true);
    v1.unmount();

    const env2 = suggestionConn([
      { seq: 1, kind: 'user', md: '问题二' },
      { seq: 2, kind: 'assistant', md: '回答二' },
    ]);
    render(<Chat conn={env2.conn} sessionId="s-suggest-type" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    await waitFor(() => expect(env2.suggest).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    act(() => env2.push('建议二'));
    const ta2 = screen.getByLabelText('message input') as HTMLTextAreaElement;
    expect(document.querySelector('.sx-composer-ghost')).not.toBeNull();
    fireEvent.change(ta2, { target: { value: '我' } });
    expect(document.querySelector('.sx-composer-ghost')).toBeNull();
    expect(env2.signals[0]?.aborted).toBe(true);
    fireEvent.change(ta2, { target: { value: '' } });
    await new Promise((r) => setTimeout(r, 30));
    expect(env2.suggest).toHaveBeenCalledTimes(1);
  });

  it('设置关闭输入建议：不请求模型；重新打开后才流式生成', async () => {
    applyComposerSuggestion(false);
    const env = suggestionConn([
      { seq: 1, kind: 'user', md: '问题三' },
      { seq: 2, kind: 'assistant', md: '回答三' },
    ]);
    const view = render(<Chat conn={env.conn} sessionId="s-suggest-off" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await flushed();
    await new Promise((r) => setTimeout(r, 40));
    expect(env.suggest).not.toHaveBeenCalled();
    act(() => { applyComposerSuggestion(true); });
    await waitFor(() => expect(env.suggest).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    act(() => env.push('重新打开的建议'));
    expect(document.querySelector('.sx-composer-ghost')?.textContent).toContain('重新打开的建议');
    view.unmount();
  });
});
