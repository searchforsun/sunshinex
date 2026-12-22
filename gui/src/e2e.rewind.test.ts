import { describe, test, expect, vi } from 'vitest';
// 语言钉 en(2026-11-11):本文件起**真 daemon**,App 挂载即拉 GET /settings——language 槽读
// process.env(SUNSHINEX_LANGUAGE),缺省未设时 GUI 模块缺省 zh(G14.104 产品缺省)与断言面
// 的英文文案('Files rewound' 等)互相踩;且 daemon 读真实用户全局 settings.json(非密闭),
// 用户设置页切过语言即漂。env 先于 daemon 装配钉死 en,断言面稳定
process.env.SUNSHINEX_LANGUAGE = 'en';
vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  Editor: () => null,
  DiffEditor: () => null,
}));
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket as NodeWebSocket } from 'ws';
import { createElement } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
// 真 daemon e2e=长任务面(§11 放宽取向):全仓并行负载下越默认超时即假失败,放宽口径同 e2e.test.ts
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });
// @ts-expect-error dist 发布形态(tsc 不发声明,同 e2e.test.ts)
import { GuiDaemon } from '../../dist/serve/daemon';
// @ts-expect-error dist 发布形态(tsc 不发声明,同 e2e.test.ts)
import { ScriptedAdapter } from '../../dist/model/adapter';
import { App } from './App';
import { applyDeveloperMode } from './developer-mode';

const write = (p: string, content: string): string => JSON.stringify({ tool: 'write', input: { path: p, content } });
const done = (reply: string): string => JSON.stringify({ done: true, reply });

/** 热切换驻留座(2026-11-18)与前台座并列挂载、驻留座 display:none——转录断言只看前台座,
 *  否则容器全文/全条目扫描会把隐藏座的旧条目一并数进来 */
const fgSeat = (container: HTMLElement): HTMLElement =>
  container.querySelector<HTMLElement>('.sx-chat-seat:not(.sx-chat-cache)') ?? container;

/** 「+ 添加工作区」经创建项目弹窗登记链(公共项目组件 Task B1,2026-12-06):菜单钮开弹窗 →
 *  「选择文件夹」大按钮(桌面壳桥桩 window.sunshinex.pickFolder 须由用例先行注入,回 env.root)
 *  → 路径行回填(name 缺省取 basename)后「创建项目」主钮启用 → 点击=登记+回欢迎页预选 */
async function addWorkspaceViaDialog(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'add workspace' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Choose a folder' }));
  const createBtn = (await screen.findByRole('button', { name: 'Create project' })) as HTMLButtonElement;
  await waitFor(() => expect(createBtn.disabled).toBe(false)); // 桥回路径落路径行后启用
  fireEvent.click(createBtn);
}
function userTexts(container: HTMLElement): string[] {
  return [...fgSeat(container).querySelectorAll('.entry-user .user-md-plain')].map((n) => n.textContent ?? '');
}

/** daemon 权威 idle 等待(2026-11-28 抖动根修):UI 帧时序与 Chat 内部状态翻转存在跨帧窗——
 *  run 条已收线但 running/awaitModelSince 尚未落定的窗口内提交,会按产品语义走 steer 排队
 *  (落插入档气泡,无编辑钮)或被发送拦截静默保留输入,后续编辑/回退链全盘错位。/sessions 行的
 *  liveSessionId 仅运行中在座(sessions-list liveSessionByJournal 谓词 status==='running'),
 *  圆点熄灭=daemon 权威 idle;测试等它熄灭再触发提交/编辑,不赌渲染帧时序。 */
async function waitDaemonIdle(port: number, root: string): Promise<void> {
  await waitFor(async () => {
    const rows = (await (await fetch(`http://127.0.0.1:${port}/sessions?root=${encodeURIComponent(root)}`)).json()) as Array<{ liveSessionId?: string }>;
    if (rows[0]?.liveSessionId !== undefined) throw new Error('status=running');
  }, { timeout: 15_000, interval: 200 });
}

/** 模型响应留出真实间隔:提交回执须先于 run 收束到达(Chat 的等待待态只认 run-open 之后的条目) */
class PacedAdapter {
  readonly provider = 'paced-e2e';
  private readonly inner: { chat(req: unknown): Promise<unknown> };
  constructor(replies: string[]) {
    this.inner = new ScriptedAdapter(replies);
  }
  async chat(req: unknown): Promise<unknown> {
    await new Promise((r) => setTimeout(r, 150));
    return this.inner.chat(req);
  }
}

describe('编辑发送全链路:真 daemon + App(2026-11-05)', () => {
  // 真 daemon 全链重型用例:满载并发(64 文件并行 worker+各自 daemon)下耗时不可控,retry 兜底偶发超时
  test('二次确认 → 回退会话和文件 → 正文/文件/页签回到该点 → 编辑文本重发,列表只留一条会话', { retry: 2, timeout: 90_000 }, async () => {
    vi.stubGlobal('WebSocket', NodeWebSocket);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-e2e-rewind-'));
    const root = path.join(tmp, 'root');
    fs.mkdirSync(root);
    const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
    const prevLanguage = process.env.SUNSHINEX_LANGUAGE;
    process.env.SUNSHINEX_PROJECTS_DIR = path.join(tmp, 'projects');
    process.env.SUNSHINEX_LANGUAGE = 'en';
    // 机器级指针档隔离(2026-11-09:app-state 面活读 HOME,不隔离则 lastRoot 写进真实家目录——e2e.test 同修)
    const prevHome = process.env.HOME;
    const prevUserProfile = process.env.USERPROFILE;
    const home = path.join(tmp, 'home');
    fs.mkdirSync(home);
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const daemon = new GuiDaemon({ model: new PacedAdapter([write('a.txt', 'v1'), done('答一'), write('a.txt', 'v2'), write('b.txt', 'new'), done('答二'), done('答三')]) });
    const s = await daemon.start({ port: 0 });
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${s.port}`);
      // localStorage 开屏清档(2026-11-13):retry 复用同一 jsdom origin——欢迎页选择持久化
      // (sx-welcome:project)跨 retry 存活,上一把的同 basename 项目('root')会让 line-73 的
      // 「项目条显 root」就绪信号在 adoptWorkspace 落定前假真,提交落在已删的旧根上
      localStorage.clear();
      applyDeveloperMode(true); // 2026-11-17 模式派生默认:本链走完整工程链路,以开发者模式装配
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 });
      Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => root } });
      await addWorkspaceViaDialog();
      await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 15_000 });
      const goal = screen.getByLabelText('welcome goal');
      fireEvent.change(goal, { target: { value: '问一' } });
      fireEvent.keyDown(goal, { key: 'Enter' });
      await waitFor(() => expect(fgSeat(container).textContent).toContain('答一'), { timeout: 15_000 });
      await waitFor(() => expect(fgSeat(container).querySelector('.run-live-line')).toBeNull(), { timeout: 15_000 });
      // 语音输入轮(2026-12-05):运行收束改判「停止钮退场」(原 send 恒显时代的断言)。
      // 三轮裁定后语音钮「不可用不渲染」——本测 line-94 注入壳桥 window.sunshinex(桌面态),
      // 语音视为不可用恒隐,故不再断言语音钮在座。
      await waitFor(() => expect(container.querySelector('button[aria-label="stop"]')).toBeNull(), { timeout: 15_000 });
      await waitDaemonIdle(s.port, root); // 权威 idle 落定再提交问二(防 steer 排队/发送拦截竞窗)

      const input = screen.getByLabelText('message input');
      fireEvent.change(input, { target: { value: '问二' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => { if (!(fgSeat(container).textContent ?? '').includes('答二')) throw new Error('未到答二: ' + (fgSeat(container).textContent ?? '').slice(0, 400) + ' input=' + (input as HTMLTextAreaElement).value); }, { timeout: 15_000 });
      expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('v2');
      expect(fs.existsSync(path.join(root, 'b.txt'))).toBe(true);
      await waitFor(() => expect(fgSeat(container).querySelector('.run-live-line')).toBeNull(), { timeout: 15_000 });
      await waitDaemonIdle(s.port, root); // 编辑/回退链同样等权威 idle(同上竞窗)

      // 被丢弃轮打开的 Diff 页签:回退后应随时间线消失
      // 2026-11-26 简洁折叠轮末段只挂折叠头一行——先展开封段轮,工具行才挂载
      for (const run of [...fgSeat(container).querySelectorAll<HTMLElement>('.entry-run.sealed')]) fireEvent.click(run);
      const writeRow = [...fgSeat(container).querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').includes('b.txt'));
      fireEvent.click(writeRow!);
      await waitFor(() => expect(fgSeat(container).querySelector('.tool-path[aria-label="b.txt"]')).not.toBeNull(), { timeout: 15_000 });
      fireEvent.click(fgSeat(container).querySelector('.tool-path[aria-label="b.txt"]')!);
      await waitFor(() => expect([...container.querySelectorAll('.sx-tab')].some((t) => (t.textContent ?? '').includes('b.txt'))).toBe(true), { timeout: 15_000 });

      // 问二气泡须以常规(非插入)档落座才有编辑钮——等两枚 Edit 齐了再点末条(防竞窗内点中问一)
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2), { timeout: 15_000 });
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' }).at(-1)!);
      fireEvent.change(screen.getByRole('textbox', { name: 'edit message' }), { target: { value: '改后的问二' } });
      fireEvent.click(screen.getByRole('button', { name: 'send edit' }));

      // 确认前什么都没发生
      const dialog = await screen.findByRole('dialog', undefined, { timeout: 15_000 });
      await waitFor(() => expect(dialog.textContent).toContain('b.txt'), { timeout: 15_000 });
      expect(dialog.textContent).toContain('a.txt');
      expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('v2');

      fireEvent.click(screen.getByRole('button', { name: 'Rewind session and files' }));
      await waitFor(() => expect(fgSeat(container).textContent).toContain('答三'), { timeout: 15_000 });

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(userTexts(container)).toEqual(['问一', '改后的问二']);
      expect(fgSeat(container).textContent).not.toContain('答二');
      expect(fgSeat(container).textContent).toContain('Files rewound');
      expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('v1');
      expect(fs.existsSync(path.join(root, 'b.txt'))).toBe(false);

      await waitFor(
        () => expect([...container.querySelectorAll('.sx-tab')].some((t) => (t.textContent ?? '').includes('b.txt'))).toBe(false),
        { timeout: 10_000 },
      );

      const res = await fetch(`http://127.0.0.1:${s.port}/sessions?root=${encodeURIComponent(root)}`);
      const rows = (await res.json()) as Array<{ id: string; title?: string; firstUser?: string }>;
      expect(rows).toHaveLength(1);
    } finally {
      await s.close();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
      else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
      if (prevLanguage === undefined) delete process.env.SUNSHINEX_LANGUAGE;
      else process.env.SUNSHINEX_LANGUAGE = prevLanguage;
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      if (prevUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = prevUserProfile;
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});
