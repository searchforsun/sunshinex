import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { resetTitleCacheForTests } from './pages/chat/use-chat-title';
import { applyDeveloperMode } from './developer-mode';
import { setLanguage } from './i18n';
// monaco 真渲染需要浏览器布局——jsdom 挂 stub(内容经 DiffPanel 根 data-* 断言)
vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  Editor: (props: { value?: string; language?: string }) =>
    createElement(
      'div',
      { className: 'mock-monaco-editor', 'data-language': props.language },
      props.value,
    ),
  DiffEditor: (props: { original?: string; modified?: string }) =>
    createElement('div', {
      className: 'mock-monaco-diff',
      'data-original': props.original,
      'data-modified': props.modified,
    }),
}));
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket as NodeWebSocket } from 'ws';
import { createElement } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
// 真 daemon e2e=长任务面(§11 放宽取向):隔离跑单例 2~5s,全仓并行负载(20 worker 抢 CPU)下
// 越默认 5s testTimeout 即假失败(「全量 4 跑 3 败」波动形态);单例超时按整链量级放宽,hook 同口径
// (beforeAll 起 daemon 等健康在负载下可 >10s)。快面回归捕捉不受影响—— waitFor 断言仍 5s 细粒度
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });
// 主仓 dist 直引(G2 装配裁定):gui pretest 先 clean+tsc 主仓,保证 dist 在场且新鲜——e2e 消费的
// 就是发布形态(dist/serve/daemon + dist/model/adapter 的 ScriptedAdapter),非 TS 源旁路
// @ts-expect-error dist 发布形态（tsc 不发声明；门禁收编 D63——被测 DOM/HTTP 面走 gui 侧真类型）
import { GuiDaemon } from '../../dist/serve/daemon';

/** G14.66:悬浮提示统一 data-tip(原生 title 退役)——组头/会话行经 data 属性定位。
 *  会话行限「展开中的组」:两份组列表共享数据源,收起副本不可点(copy 到隐藏行会挂错 root) */
/** 跨例前端态复位(2026-11-08:与 App.test 同口径补齐)——daemon 数据目录每例 mkdtemp 已隔离,但 jsdom
 *  localStorage 与模块级标题缓存在同文件用例间共享:前例收起侧栏/组展开态/界面模式经持久化防抖时序漏到
 *  后例,地标按钮缺席与组起始态不定随跑次漂移(全量 4 跑 3 败实测) */
beforeEach(() => {
  localStorage.clear();
  setLanguage('en'); // 语言模块态同属跨例共享面（G8c 场景①切 zh 后后续用例按 en 断言）
  // 2026-11-17 模式派生默认(普通态=办公/简洁/用量关):本文件走完整工程链路,整文件以开发者模式装配
  applyDeveloperMode(true);
  resetTitleCacheForTests();
});

/** 组头同步查询(waitFor 回调内用;不在场=undefined) */
function groupHeadOf(root: string): HTMLElement | undefined {
  return [...document.querySelectorAll('.sx-group-head')].find((b) => (b as HTMLElement).dataset.root === root) as HTMLElement | undefined;
}
async function findGroupByRoot(root: string): Promise<HTMLElement> {
  await waitFor(() => {
    const btn = [...document.querySelectorAll('.sx-group-head')].find((b) => (b as HTMLElement).dataset.root === root);
    expect(btn !== undefined).toBe(true);
  }, { timeout: 5_000 });
  return [...document.querySelectorAll('.sx-group-head')].find((b) => (b as HTMLElement).dataset.root === root) as HTMLElement;
}
async function findOpenSessionRow(): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelectorAll('.sx-collapse.open [data-session-row]').length).toBeGreaterThan(0), { timeout: 5_000 });
  return document.querySelectorAll('.sx-collapse.open [data-session-row]')[0] as HTMLElement;
}
/** 2026-11-17 「+」菜单普通态四常驻(tasks/artifacts/web/sidechat):非常驻项(agents/terminal 等)
 *  先点菜单末行「更多」展开,再点原目标——保留普通态用户路径,不改变原断言 */
function revealHiddenMenuItems(): void {
  // 开发者模式装配下菜单已全平铺(无「显示更多」行);普通态才需要展开
  const more = screen.queryByRole('menuitem', { name: /^(?:Show more|More|显示更多|更多)$/ });
  if (more !== null) fireEvent.click(more);
}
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
// @ts-expect-error dist 发布形态（tsc 不发声明；门禁收编 D63——被测 DOM/HTTP 面走 gui 侧真类型）
import { ScriptedAdapter } from '../../dist/model/adapter';
// @ts-expect-error dist 发布形态（tsc 不发声明；门禁收编 D63——被测 DOM/HTTP 面走 gui 侧真类型）
import type { ModelAdapter } from '../../dist/model/adapter';
// @ts-expect-error dist 发布形态（tsc 不发声明；门禁收编 D63——被测 DOM/HTTP 面走 gui 侧真类型）
import { resolveDataDir } from '../../dist/config/data-dir';
// @ts-expect-error dist 发布形态（tsc 不发声明；门禁收编 D63——被测 DOM/HTTP 面走 gui 侧真类型）
import { SessionJournal } from '../../dist/session/journal';
import type { ChatRequest, ChatResult, SessionEvent } from '../../src/types';
import { createConnection } from './connection';
import type { Connection, ConnectionState } from './connection';
import { App } from './App';

/** daemon 注册表内活跃会话 id 反查(2026-10-23 id 新方言 sun-{项目摘要}-{随机} 后不再可字面
 *  s1/s2——UI 建会话的用例经 /workspaces 扫描逐工作区 /sessions 行 liveSessionId 拿真 id;
 *  root 无关:默认锚点(sunshinex-default)与显式项目两条建会话路径都覆盖) */
async function liveSessionIds(port: number): Promise<string[]> {
  const ws = (await (await fetch(`http://127.0.0.1:${port}/workspaces`)).json()) as Array<{ root?: string }>;
  const out: string[] = [];
  for (const w of ws) {
    if (w.root === undefined) continue;
    const rows = (await (
      await fetch(`http://127.0.0.1:${port}/sessions?root=${encodeURIComponent(w.root)}`)
    ).json()) as Array<{ liveSessionId?: string }>;
    for (const r of rows) if (r.liveSessionId !== undefined) out.push(r.liveSessionId);
  }
  return out;
}

/** 当前打开会话的 daemon id:顶栏 title 的 data-session-id 属性(2026-10-25 起 tooltip 只显
 *  完整会话名,id 改走隐形属性);idle 会话不走 liveSessionId 面(liveSessionByJournal 只收
 *  running),DOM 反查 running/idle 通吃 */
function openSessionId(): string {
  const id = document.querySelector('.chat-title')?.getAttribute('data-session-id') ?? '';
  if (!/^sess_[0-9a-f]{8}-[0-9a-f]{4}/.test(id)) throw new Error(`chat-title 无 data-session-id: ${id}`);
  return id;
}

/** G10-C3 工具行图标化定位器(正则匹配 textContent) */
function toolRowRe(re: RegExp | string): HTMLButtonElement | null {
  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool-summary'));
  const norm = (r: HTMLButtonElement): string => r.textContent?.replace(/\s+/g, ' ') ?? '';
  return rows.find((r) => (typeof re === 'string' ? norm(r).includes(re) : re.test(norm(r)))) ?? null;
}

/** 展开全部封段轮(2026-11-26 简洁折叠轮末段只挂折叠头一行——工具行须先展开轮才挂载) */
function expandSealedRuns(): void {
  for (const row of Array.from(document.querySelectorAll<HTMLElement>('.entry-run.sealed'))) fireEvent.click(row);
}


/**
 * G3.5 无头验收 e2e(会话维):真 GuiDaemon(dist)→ createConnection 全链(HTTP 会话维端点 +
 * WS /events 帧挂 sessionId)→ Home 首页全链(工作区/attach 播种/DirPicker 建会话)→ App 渲染。
 * 连接层语义迁移:T2 起 daemon 无绑 root、裸端点=激活别名(无 active 409)——本套全面迁 :id 形态
 * (newSession 先建会话);重连语义=onReset+全量重放(旧 onResync 载荷路径退役,App 级重置重播种
 * 经 App.test 单测,本套覆盖连接层半边:第二次 onReset、补发帧全量再投、快照全量在场)。
 * 全链事件序:主链 create_agent_team → create_agent_teammate → create_agent_team_task →
 * 队友认领回写 success → 主链 done 收束。收敛判据 = snapshot status idle + 板/委派落位。
 */

/** 队名固定;teamId 由 create_agent_team 运行时生成(会话隔离后不再预置工作区级 registry) */
const E2E_TEAM_NAME = 'Alpha';
const E2E_WORKER = 'worker';

/** 自模型上下文捞 create_agent_team 回执中的 teamId=…(工具观察尾追) */
function teamIdFromReq(req: ChatRequest): string | undefined {
  for (let i = req.messages.length - 1; i >= 0; i--) {
    const m = req.messages[i]!;
    if (m.role !== 'tool' && m.role !== 'user' && m.role !== 'assistant') continue;
    const text = typeof m.content === 'string' ? m.content : '';
    const hit = /teamId=([a-z0-9_-]+)/i.exec(text);
    if (hit) return hit[1];
  }
  return undefined;
}

/** 板面全链适配器:建队 → 建队友 → 建任务 → done(末位粘性,队友 Reactor 与主链收口共用) */
class BoardCardsAdapter implements ModelAdapter {
  readonly provider = 'board-cards';
  private phase: 'team' | 'teammate' | 'task' | 'done' = 'team';
  private teamId: string | undefined;

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (this.phase === 'team') {
      this.phase = 'teammate';
      return {
        finish: 'tool_calls',
        content: '',
        toolCalls: [{ id: 'call_team', name: 'create_agent_team', argsJson: JSON.stringify({ name: E2E_TEAM_NAME }) }],
      };
    }
    if (this.phase === 'teammate') {
      this.teamId = teamIdFromReq(req) ?? this.teamId;
      this.phase = 'task';
      return {
        finish: 'tool_calls',
        content: '',
        toolCalls: [{
          id: 'call_tm',
          name: 'create_agent_teammate',
          argsJson: JSON.stringify({
            teamId: this.teamId,
            name: E2E_WORKER,
            prompt: 'claim board tasks and finish each',
            agent_id: null,
          }),
        }],
      };
    }
    if (this.phase === 'task') {
      this.teamId = teamIdFromReq(req) ?? this.teamId;
      this.phase = 'done';
      return {
        finish: 'tool_calls',
        content: '',
        toolCalls: [{
          id: 'call_task',
          name: 'create_agent_team_task',
          argsJson: JSON.stringify({
            teamId: this.teamId,
            title: 'Demo',
            spec: 'demo task',
            dependsOn: null,
            assignee: null,
            executor: null,
            retryOf: null,
          }),
        }],
      };
    }
    return { finish: 'stop', content: 'all done', toolCalls: [] };
  }

  async chatStream(req: ChatRequest, onDelta: (t: string) => void): Promise<ChatResult> {
    const r = await this.chat(req);
    for (const ch of r.content) onDelta(ch);
    return r;
  }
}

/** 建队+建任务(无队友 → 任务留 pending,供停钮断言);主链 done 收口,不挂起 */
class HoldDispatchAdapter implements ModelAdapter {
  readonly provider = 'hold-dispatch';
  private phase: 'team' | 'task' | 'done' = 'team';
  private teamId: string | undefined;

  /** 兼容旧调用面(finally hold.release());现无挂起态,空操作 */
  release(): void {}

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (this.phase === 'team') {
      this.phase = 'task';
      return {
        finish: 'tool_calls',
        content: '',
        toolCalls: [{ id: 'call_team', name: 'create_agent_team', argsJson: JSON.stringify({ name: E2E_TEAM_NAME }) }],
      };
    }
    if (this.phase === 'task') {
      this.teamId = teamIdFromReq(req) ?? this.teamId;
      this.phase = 'done';
      return {
        finish: 'tool_calls',
        content: '',
        toolCalls: [{
          id: 'call_0',
          name: 'create_agent_team_task',
          argsJson: JSON.stringify({
            teamId: this.teamId,
            title: 'HoldDemo',
            spec: 'hold until stop',
            dependsOn: null,
            assignee: null,
            executor: null,
            retryOf: null,
          }),
        }],
      };
    }
    return { finish: 'stop', content: 'held', toolCalls: [] };
  }

  async chatStream(req: ChatRequest, onDelta: (t: string) => void): Promise<ChatResult> {
    const r = await this.chat(req);
    for (const ch of r.content) onDelta(ch);
    return r;
  }
}

/** 每场景独立 daemon 装配:tmp 会话根 + projects 根隔离(工作区注册表扫描面 hermetic——
 *  不设 SUNSHINEX_DATA_DIR,令 resolveDataDir 走 <projectsRoot>/<slug>/data 的 T2 注册表形态)
 *  + node ws 客户端 stub;stop 幂等收口全量面。G4:model 可为工厂(收会话外 out 目录——manual 写
 *  挂起卡的目标路径需越会话 root 信任域(T1 先例),先建目录再装适配器);返回面增 out */
async function startDaemon(
  model: ModelAdapter | ((outDir: string) => ModelAdapter),
  staticRoot?: string,
): Promise<{ port: number; root: string; out: string; projects: string; stop(): Promise<void> }> {
  vi.stubGlobal('WebSocket', NodeWebSocket);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-g35-e2e-'));
  const root = path.join(tmp, 'root'); // 会话根(New session/DirPicker 确认目标)
  fs.mkdirSync(root, { recursive: true });
  const out = path.join(tmp, 'out'); // 会话外目录(写工具挂起目标:越信任域)
  fs.mkdirSync(out, { recursive: true });
  const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
  process.env.SUNSHINEX_PROJECTS_DIR = path.join(tmp, 'projects');
  // 语言钉 en(2026-10-22 用户档语言泄漏观察项落地):开发者 ~/.sunshinex/settings.json 的
  // language 键经 daemon settings 下发 App 会翻转渲染语言,断言面机器相关——显式钉 en 去机器相关
  const prevLanguage = process.env.SUNSHINEX_LANGUAGE;
  process.env.SUNSHINEX_LANGUAGE = 'en';
  // 机器级指针档隔离(2026-11-09 用户实测缺陷:lastRoot 指向 e2e 临时目录,真机恢复现场落空)——
  // app-state 面活读 HOME(appGuiStateFile=userConfigDir/gui/ui-state.json),不隔离则开/关会话
  // 把指针写进真实家目录;与 daemon.test withSettingsDaemon 同口径双钉 HOME/USERPROFILE
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const home = path.join(tmp, 'home');
  fs.mkdirSync(home, { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  const m = typeof model === 'function' ? model(out) : model;
  const daemon = new GuiDaemon({ model: m, ...(staticRoot !== undefined ? { staticRoot } : {}) });
  const s = await daemon.start({ port: 0 });
  return {
    port: s.port,
    root,
    out,
    /** projects 注册表根(G14.2xx 重启+attach 回归用:第二 daemon 指回同一注册表) */
    projects: path.join(tmp, 'projects'),
    stop: async () => {
      await s.close();
      if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
      else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
      if (prevLanguage === undefined) delete process.env.SUNSHINEX_LANGUAGE;
      else process.env.SUNSHINEX_LANGUAGE = prevLanguage;
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      if (prevUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = prevUserProfile;
      // Windows cwd 锁迟滞兜底(G8b pty 场景引入,daemon.test rmTmp 同款):pty shell 以 tmp 为
      // cwd,teardown killAllFor 后句柄释放可迟于本拍(EPERM)——先让出数拍等 conpty 退出异步
      // 释放(全量并发下 2s 内建重试实测不够),最终失败按尽力而为收口:残留 %TEMP% 目录留系统
      // 清理,teardown 不炸测试(D124,2026-12-08)
      for (let i = 0; i < 5; i++) {
        try {
          fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        /* 句柄仍未释放(T4 Windows 收割取舍)——best-effort,测试不红 */
      }
    },
  };
}

/** 工作区造场:workspace.json(root 反解档,Home 可 attach 判据)+ 历史 v3 journal(首条用户 seg 行,
 *  裸文——P11 v3 装载零归一;v2 档已被版本守卫拒载)——首页列表/attach 播种全链的盘面;回 journal id */
function seedWorkspace(root: string, userText: string): string {
  const dataDir = resolveDataDir(root);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify({ root }) + '\n', 'utf8');
  const j = new SessionJournal(dataDir);
  j.start(3);
  const id = j.currentId!;
  j.log({ t: 'seg', kind: 'user', md: userText, ts: Date.now(), seq: 1 });
  return id;
}

/** G14.38:右栏缺省折叠——面板外跳转前先展开(钮在 Chat 顶栏;已展开则空转) */
async function expandPanel(): Promise<void> {
  // 右栏缺席才点右上窗控簇 [|] 钮(toggle side panel;全局唯一切换钮,点它=展开)
  if (document.querySelector('.sx-sidebar') === null) {
    fireEvent.click(screen.getByRole('button', { name: 'toggle side panel' }));
    await new Promise((r) => setTimeout(r, 300));
  }
}

describe('G2 无头验收(会话维迁移):真 daemon 全链 → sessionSnapshot → 帧挂 sessionId', () => {
  let conn: Connection;
  let env: { port: number; root: string; stop(): Promise<void> };
  const frames: Array<{ sessionId: string; e: SessionEvent }> = [];

  beforeAll(async () => {
    // jsdom 自带 WebSocket 对 subprotocol 握手语义不可靠,以 node ws 客户端替换 globalThis——
    // 连接层代码面仍只依赖 WHATWG WebSocket 形态(new WebSocket(url, protocols))
    env = await startDaemon(new BoardCardsAdapter());
    conn = createConnection({
      baseUrl: `http://127.0.0.1:${env.port}`,
      onEvent: (sessionId, e) => frames.push({ sessionId, e }),
      onReset: () => {},
    });
  }, 30_000);

  afterAll(async () => {
    conn?.close();
    await env?.stop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('全链:newSession → 初始空 snapshot → sessionSubmit → 事件流至 done(idle 收敛)→ 转录/板/委派落位;帧全挂 sessionId', async () => {
    // —— 建会话(T2:无 root 预选,daemon 空注册表起步——首会话经 POST /session/new)——
    const { sessionId: s1 } = await conn.newSession(env.root);
    expect(s1).toMatch(/^sess_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); // 2026-12-08 统一 id:sess_<uuid>

    // —— 初始 snapshot:空板空转录 idle(连接装配的冷启动面)——
    const snap0 = await conn.sessionSnapshot(s1);
    expect(snap0.messages).toEqual([]);
    expect(snap0.board.tasks).toEqual({});
    expect(snap0.delegations).toEqual([]);
    expect(snap0.status).toBe('idle');

    // —— submit 起跑(:id 形态)——
    await conn.sessionSubmit(s1, 'run demo');

    // —— 等事件流至 done 且影子态收敛(超时 10s;idle 判据见文件头注释:fork done 在先,主链 done 收尾)——
    const deadline = Date.now() + 10_000;
    let snap1 = await conn.sessionSnapshot(s1);
    const settled = (): boolean =>
      frames.some((f) => f.e.type === 'done') &&
      snap1.status === 'idle' &&
      Object.keys(snap1.board.tasks).length > 0 &&
      snap1.delegations.length > 0;
    while (!settled()) {
      if (Date.now() > deadline) {
        throw new Error(`全链未收敛: events=${JSON.stringify(frames.map((f) => f.e.type))} snap=${JSON.stringify(snap1)}`);
      }
      await new Promise((r) => setTimeout(r, 25));
      snap1 = await conn.sessionSnapshot(s1);
    }

    // —— 转录(粗粒度三类):user 提交回显 / assistant 终答 / tool 配对条 ——
    expect(snap1.messages.some((m) => m.kind === 'user' && m.md === 'run demo')).toBe(true); // P11:user 裸文(v3 零前缀)
    expect(snap1.messages.some((m) => m.kind === 'assistant' && m.md === 'all done')).toBe(true);
    const tool = snap1.messages.find((m) => m.kind === 'tool' && m.name === 'create_agent_team_task');
    expect(tool).toBeDefined();
    expect(tool!.md).toBe(''); // P11:tool md 恒空(字段单源 name/input/result)

    // —— 板:任务在场(板 id 不透明方言,从快照捕获),fork 完成回写 success,归属预置队伍 ——
    const taskId = Object.keys(snap1.board.tasks)[0]!;
    expect(snap1.board.tasks[taskId]?.title).toBe('Demo');
    expect(snap1.board.tasks[taskId]?.status).toBe('success');
    const teamId = snap1.board.tasks[taskId]?.teamId;
    expect(teamId).toBeTruthy();
    expect(snap1.teams?.some((t) => t.teamId === teamId && t.name === E2E_TEAM_NAME)).toBe(true);

    // —— 委派:create_agent_team_task 经板派发 fork,delegation 事件流经影子投影(delegationId=dispatchTag(板 id))——
    const del = snap1.delegations.find((d) => d.id === taskId);
    expect(del).toBeDefined();
    expect(del!.kind).toBe('subagent');
    expect(del!.status).toBe('done');

    // —— WS 事件面(subprotocol 鉴权路径)全链在场,帧全挂 sessionId(T1 会话维)——
    const types = frames.map((f) => f.e.type);
    expect(types).toContain('task-created');
    expect(types).toContain('delegation-started');
    expect(types).toContain('delegation-ended');
    expect(types).toContain('done');
    expect(frames.every((f) => f.sessionId === s1)).toBe(true);
  }, 30_000);
});

describe('G3.5 首页全链:Home 工作区/attach 播种/会话维提交(App 渲染)', () => {
  // 真 daemon 全链重型用例:满载并发下耗时不可控,retry 兜底(e2e.rewind 同款)
  it('工作区列表 → 展开 → Attach(newSession+attach 两步)→ 播种渲染 → UI 提交 → done 收束', { retry: 2, timeout: 30_000 }, async () => {
    const env = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"attach 后答复"}']));
    try {
      seedWorkspace(env.root, '历史第一句'); // workspace.json + 历史 journal(attach 播种源)
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      localStorage.clear(); // 同文件在前用例留有的欢迎页项目持久化清档(e2e.rewind 同款)
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— Home:工作区行(title=root 在场,可 attach)→ 展开会话列表 → Attach ——
      fireEvent.click(await findGroupByRoot(env.root));
      fireEvent.click(await findOpenSessionRow());
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

      // —— 播种:journal 首条用户输入经 attach → sessionSnapshot 基线 → blockquote 渲染 ——
      await waitFor(
        () => expect(container.querySelector('.entry-user')?.textContent?.trim()).toContain('历史第一句'), // P11:v3 user 裸文直映(零剥前缀)
        { timeout: 5_000 },
      );

      // —— UI 提交(会话维 :id):done 收束渲染(输入启用 = 播种落定后)——
      const input = screen.getByLabelText('message input');
      await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
      fireEvent.change(input, { target: { value: 'attach 后提交' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(container.querySelector('.entry-assistant')?.textContent).toContain('attach 后答复'), { timeout: 10_000 });
      expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(); // 仍在会话(路由态)
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

describe('T4δ 会话切换独立:两 Chat 先后打开投影隔离 + 经 UI 返回 s1 转录在场(App 渲染)', () => {
  // 真 daemon 全链重型用例:满载并发下耗时不可控,retry 兜底(e2e.rewind 同款)
  it('attach s1 提交→back→New s2 提交→s2 转录不含 s1 条目;经 UI 重开 s1 journal 转录在场且不含 s2', { retry: 2, timeout: 45_000 }, async () => {
    const env = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"s1 终答"}', '{"done":true,"reply":"s2 终答"}']));
    try {
      // s1 的 journal(预置历史句;attach 续挂——后续 run 的 chain 行续落同档,重开即可回读)
      const s1Journal = seedWorkspace(env.root, '历史第一句');
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      localStorage.clear(); // 同文件在前用例留有的欢迎页项目持久化清档(e2e.rewind 同款)
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      const submit = async (goal: string): Promise<void> => {
        const input = screen.getByLabelText('message input');
        await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
        fireEvent.change(input, { target: { value: goal } });
        fireEvent.keyDown(input, { key: 'Enter' });
      };
      const backHome = async (): Promise<void> => {
        fireEvent.click(screen.getByRole('button', { name: /new chat/i }));
        await screen.findByLabelText('welcome', {}, { timeout: 5_000 }); // G8a:Home 退役,返回=欢迎空态
      };

      // —— s1:工作区行展开 → Attach(journal 播种)→ UI 提交 → done ——
      fireEvent.click(await findGroupByRoot(env.root));
      fireEvent.click(await findOpenSessionRow());
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      // attach 落定锚(2026-11-29):播种转录首句渲染=attach 完成且会话视图在座——标题帧先到、
      // 播种后至的窗口内提交会被弹回 HOME(实测),不赌帧序
      await waitFor(() => expect(container.textContent).toContain('历史第一句'), { timeout: 10_000 });
      await submit('s1 目标');
      await waitFor(() => expect(container.textContent).toContain('s1 终答'), { timeout: 10_000 });

      // —— back → s2:「+ 添加工作区」(DirPicker 同 root 第二会话)→ UI 提交 → done ——
      await backHome();
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      await submit('s2 目标');
      await waitFor(() => expect(container.textContent).toContain('s2 终答'), { timeout: 10_000 });
      // s2 投影独立:不含 s1 条目(Chat unmount 本地态销毁,无跨会话串扰)
      // (G13:断言收窄到 chat 主区——侧栏 Recents 自摘要落库起合法出现「s1 目标」,全壳断言误伤)
      const chatMainText = (container.querySelector('main.sx-main') ?? container).textContent ?? '';
      expect(chatMainText).not.toContain('s1 目标');
      expect(chatMainText).not.toContain('s1 终答');
      expect(chatMainText).not.toContain('历史第一句');

      // —— 经 UI 返回 s1:back → 组重展开收放(sx 壳常驻:组仍展开但列表为展开时快照——收起再
      //    展开触发 sessionsOf 重拉,s1/s2 档齐)→ Attach 同一 journal(两步壳)→ 转录播种在场 ——
      // (T2 起新建会话即挂 journal——列表 s1/s2 两档各一行;G13 起摘要自链首 task 步回源,
      //  行定位仍以 journal id 定:session-meta 含 id 文本,不依赖摘要文案)
      await backHome();
      // 组展开即可收齐 s1/s2:展开组的会话行由 recentVersion bump(run 起止)自动重拉——不再以「收起再
      // 展开」强制重拉:ProjectMenu 的 activeRoot 组自动展开 effect 依赖 rows,清单刷新会把测试刚收起的
      // 组重新展开,两下点击与之赛跑可停在收起态(0 行,2026-11-08 实测确定性复现)。仅收起态时点开
      await waitFor(() => {
        const head = groupHeadOf(env.root);
        expect(head).toBeDefined();
        if (head!.getAttribute('aria-expanded') !== 'true') fireEvent.click(head!);
        expect(head!.getAttribute('aria-expanded')).toBe('true');
      }, { timeout: 5_000, interval: 300 });
      // P1 Task 7:活查询轮询(冻结快照数组观察不到 sessionsOf 重拉——30ms 合帧扰动暴露的
      // 测试固有竞态;断言语义不变:列表最终收齐 s1 播种档 + s2 新建档)
      await waitFor(
        () => expect(screen.getByRole('list', { name: 'sessions' }).querySelectorAll('[data-session-row]').length).toBeGreaterThanOrEqual(2),
        { timeout: 5_000 },
      ); // s1 播种档 + s2 新建档(T2 即挂)
      const rows = [...screen.getByRole('list', { name: 'sessions' }).querySelectorAll('[data-session-row]')];
      // G8f:journal id 在摘要 title——定位走 summary title
      const s1Row = rows.find(
        (r) => r.querySelector('.session-summary')?.getAttribute('data-id')?.includes(s1Journal),
      );
      expect(s1Row).toBeDefined();
      fireEvent.click(s1Row!);
      await waitFor(
        () => expect(container.querySelector('.entry-user')?.textContent?.trim()).toContain('历史第一句'), // P11:v3 user 裸文直映(零剥前缀)
        { timeout: 10_000 },
      );
      // 重开转录在场(journal msg 行播种);run 面是 chain 行——restore 入 history 不入转录(daemon
      // T2 契约:msg 行不续写),故 's1 目标/终答' 不在重开转录;关键断言:无 s2 条目串入(会话隔离)
      expect(container.textContent).not.toContain('s2 目标');
      expect(container.textContent).not.toContain('s2 终答');
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

/* ============================================================
 * G3 冒烟验收(会话维迁移):①提交→流式渲染→done 收段(经首页 New session+DirPicker)
 * ②steer 运行中 ③断线重连恢复(daemon 真链路:onReset+全量重放)④静态挂载回 html。
 * 每场景独立 daemon,适配器按场景注入。
 * ============================================================ */

/** 场景①+② 适配器(e2e 测试桩):chatStream 首帧 token 增量后悬挂(gate)——流式中间态
 *  (streaming 条)可被确定性观测;release 后以 stop 终稿收束,终稿与已累积增量互为前缀
 *  (reducer mergeFinal 语义:收段后 md = 终稿全文)。ScriptedAdapter 现场核实为逐字符
 *  分帧发射(adapter.chatStream),但同步爆发不可断言 DOM 中间态——本桩等价分帧 + 受控节拍。 */
class HangingStreamAdapter implements ModelAdapter {
  readonly provider = 'hanging-e2e';
  private resolveGate: () => void = () => {};
  readonly gate: Promise<void> = new Promise<void>((resolve) => {
    this.resolveGate = resolve;
  });
  release(): void {
    this.resolveGate();
  }
  async chatStream(_req: ChatRequest, onDelta: (t: string) => void): Promise<ChatResult> {
    onDelta('终稿');
    await this.gate;
    return { finish: 'stop', content: '终稿答复', toolCalls: [] };
  }
  async chat(): Promise<ChatResult> {
    throw new Error('hanging-e2e is stream-only');
  }
}

describe('G3 冒烟①②:首页 New session(DirPicker)→ 提交流式渲染 → done 收段;steer 运行中 200', () => {
  // 真 daemon 全链重型用例:满载并发下耗时不可控,retry 兜底(e2e.rewind 同款);daemon/连接移入
  // 用例体(挂起轮随尝试隔离,describe 级共享座在 retry 下残留挂起 run 会 409 锁死重试)
  it('New session(DirPicker 自定义路径)→ chat → 欢迎接力提交流式 → steer 200 → done 收段', { retry: 2, timeout: 60_000 }, async () => {
    const model = new HangingStreamAdapter();
    const events: SessionEvent[] = [];
    const env = await startDaemon(model);
    const conn = createConnection({
      baseUrl: `http://127.0.0.1:${env.port}`,
      onEvent: (_sessionId, e) => events.push(e),
      onReset: () => {},
    });
    try {
    // App 挂载:token 门面 + baseUrl 经 stubEnv 注入;初始路由 home(空注册表 → 空态引导)
    vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
    // localStorage 开屏清档:同文件在前用例(e2e 同 origin)留有的欢迎页项目持久化,会让
    // 「项目条显 root」就绪信号在 adoptWorkspace 落定前假真,提交落在死会话上(e2e.rewind 同款)
    localStorage.clear();
    const { container } = render(createElement(App));
    await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

    // —— 「+ 添加工作区」(G8a:DirPicker 流经左栏添加面,桌面壳 IPC 桩回路径)→ 欢迎页目标提交:
    //    G10 接力单源——welcome goal 经 Chat 播种落定自动提交(本地回显裸文,v3 user 零前缀),
    //    不再另走会话输入二段提交(会撞 run 锁 409)——
        Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
    await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '流式冒烟' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
    await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

    // —— 流式中间态:接力提交 → token 增量分帧到场(连接层事件 + DOM streaming 条),run 确在进行中 ——
    await waitFor(() => expect(container.querySelector('.entry-assistant.streaming')?.textContent).toContain('终稿'), { timeout: 10_000 });
    expect(events.some((e) => e.type === 'token' && e.text === '终稿')).toBe(true);
    const [g3Sid] = await liveSessionIds(env.port);
    expect((await conn.sessionSnapshot(g3Sid!)).status).toBe('running');
    expect(container.querySelector('.status-running')).toBeDefined();

    // —— steer 运行中(hanging 模型轮内):经 conn.sessionSteer POST /session/:id/steer,200 不炸 ——
    await conn.sessionSteer(g3Sid!, '运行中插话');

    // —— release → 模型轮收束 → done 事件 → streaming 收段:md 终稿全文在场、无流式残留、idle ——
    model.release();
    await waitFor(() => expect(container.querySelector('.entry-assistant:not(.streaming)')?.textContent).toContain('终稿答复'), { timeout: 10_000 });
    expect(container.querySelector('.streaming')).toBeNull();
    expect(container.querySelector('.status-idle')).toBeDefined();
    expect(events.some((e) => e.type === 'done' && e.text === '终稿答复')).toBe(true);
    // 接力目标本地回显(G14.51 daemon 不广播 user 事件,回显在提交侧补);P10 前缀投影层剥除
    expect(container.querySelector('.entry-user')?.textContent?.trim()).toContain('流式冒烟');
    } finally {
      model.release(); // 兜底:失败路径也释挂起轮,daemon 可关
      conn.close();
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

describe('G3 冒烟③:断线重连恢复(daemon 真链路,onReset+全量重放)', () => {
  let connB: Connection;
  let env: { port: number; root: string; stop(): Promise<void> };
  const events: Array<{ sessionId: string; e: SessionEvent }> = [];
  const states: ConnectionState[] = [];
  let resets = 0;

  beforeAll(async () => {
    // 两张单 done 牌:首轮与重连后续各一次模型轮(无 fork 面,事件序干净)
    env = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"首轮答复"}', '{"done":true,"reply":"重连后续答"}']));
    connB = createConnection({
      baseUrl: `http://127.0.0.1:${env.port}`,
      onEvent: (sessionId, e) => events.push({ sessionId, e }),
      onReset: () => {
        resets += 1;
      },
      onStateChange: (s) => states.push(s),
      backoffBaseMs: 1, // 重连退避注入(App 自装配连接无法注入——本连接为测试自建,裁定见任务简报)
    });
  }, 30_000);

  afterAll(async () => {
    connB?.close();
    await env?.stop();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('底层 socket 断 → reconnecting → 第二次 onReset(基线清零)→ 补发帧全量再投 → 续 sessionSubmit 全链恢复', async () => {
    const doneOf = (text: string): number => events.filter((f) => f.e.type === 'done' && f.e.text === text).length;
    // —— 建会话 + 首连 open(第一次 onReset)+ 首轮 run 收束 ——
    const { sessionId: s1 } = await connB.newSession(env.root);
    await waitFor(() => expect(connB.state()).toBe('open'), { timeout: 10_000 });
    expect(resets).toBe(1);
    await connB.sessionSubmit(s1, 'goal one');
    await waitFor(() => expect(doneOf('首轮答复')).toBe(1), { timeout: 10_000 });

    // —— 显式断底层 socket(非 conn.close 的显式收口)→ 掉线语义 → 退避重连 ——
    const sock = connB.debug.socket();
    expect(sock).toBeDefined();
    sock!.close();
    await waitFor(() => expect(states).toContain('reconnecting'), { timeout: 5_000 });
    await waitFor(() => expect(connB.state()).toBe('open'), { timeout: 10_000 });

    // —— 第二次 onReset(重连=重置投影+全量重放:连接层清每会话基线,上层清投影后重拉快照)——
    expect(resets).toBe(2);
    // 全量重放:daemon 补发缓冲帧全部再投(done 第二次到场——上层 onReset 清零后重播不双应用;
    // App 级清零+重播种经 App.test onReset 单测覆盖,此处覆盖连接层半边)
    await waitFor(() => expect(doneOf('首轮答复')).toBe(2), { timeout: 5_000 });
    expect(events.every((f) => f.sessionId === s1)).toBe(true);

    // —— 快照全量在场(上层重拉基线的载荷:首轮 user/assistant 全在)——
    const snap = await connB.sessionSnapshot(s1);
    expect(snap.messages.some((m) => m.kind === 'user' && m.md === 'goal one')).toBe(true); // P11:user 裸文(v3 零前缀)
    expect(snap.messages.some((m) => m.kind === 'assistant' && m.md === '首轮答复')).toBe(true);

    // —— 重连后续提交(:id):第二张牌 → done 经恢复后的连接送达 ——
    await connB.sessionSubmit(s1, 'goal two');
    await waitFor(() => expect(doneOf('重连后续答')).toBe(1), { timeout: 10_000 });
    expect(events.filter((f) => f.e.type === 'done').length).toBe(3); // 首轮×2(直播+全量重放)+ 续答×1
  }, 30_000);
});

/** 真实 vite build 产物根(gui cwd → 仓库根 dist-gui;test:e2e 的 prebuild 保证在场,普通 test 缺场跳过) */
const DIST_GUI = path.resolve(process.cwd(), '..', 'dist-gui');
const guiAssetsBuilt = fs.existsSync(path.join(DIST_GUI, 'index.html'));

describe('G3 冒烟④:静态挂载(daemon staticRoot 指 dist-gui)', () => {
  let env: { port: number; root: string; stop(): Promise<void> } | undefined;

  beforeAll(async () => {
    if (!guiAssetsBuilt) return; // 未 build(普通 test):本组整体跳过
    env = await startDaemon(new ScriptedAdapter([]), DIST_GUI);
  }, 30_000);

  afterAll(async () => {
    await env?.stop();
    vi.unstubAllGlobals();
  });

  (guiAssetsBuilt ? it : it.skip)('GET / 免鉴权回 index.html(text/html + 产物资源引用)', async () => {
    const res = await fetch(`http://127.0.0.1:${env!.port}/`); // 无 authorization 头——GUI 壳非密钥材料(G3 裁定)
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('<div id="root"');
    expect(html).toMatch(/\/assets\/[^"]+\.js/); // 真实 build 产物的哈希资源引用(非桩文件)
  }, 15_000);
});

/* ============================================================
 * G4 无头验收(spec §12 G4 行:工作区编辑档审批闭环经 HTTP 回执)——UI 全链:
 * ①工作区编辑(acceptEdits)会话经 G6 UI 真面建立:欢迎页审批选择器切「Workspace edits」
 *   → newSession(root, 'acceptEdits')(G6 前的 fetch body 注入包装器退役——mode 字段由真 UI 面
 *   发出;本套仅保留不改写任何请求的观察 spy 钉 body 断言);
 * ②ScriptedAdapter write envelope(目标=会话外第二 tmp 真文件——越信任域才触发链侧 ask,
 *   T1 先例)→ acceptEdits 挂起 → approval 帧经 WS → ApprovalCard 渲染;
 * ③Allow 按钮即 HTTP 回执(Chat.sendApproval 经 App 连接 POST /approval/:pid,寻址帧顶层
 *   pid)→ 回执 200 后卡移除 + run 续进:写落盘 + notice 归档 + done 终答 + idle。
 * delete 流(轻)见下一 describe。
 * ============================================================ */

describe('G4/G6 工作区编辑审批闭环:UI 切 Workspace edits 建会话 → 挂起卡 → Allow 回执 → 写落盘/done/卡消失', () => {
  it('New session(切 Workspace edits)→ newSession body mode:acceptEdits → 提交挂起 → ApprovalCard → Allow → 落盘 + done 收束', async () => {
    const WRITE_NAME = 'g4-e2e-approval.txt';
    const WRITE_CONTENT = 'acceptEdits-allow-payload';
    const env = await startDaemon(
      (out: string) =>
        new ScriptedAdapter([
          JSON.stringify({ tool: 'write', input: { path: path.join(out, WRITE_NAME), content: WRITE_CONTENT } }),
          '{"done":true,"reply":"审批放行后收束"}',
        ]),
    );
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      // 观察面(零改写):记录 /session/new body——真 UI 选择链的 mode:'acceptEdits' 断言;
      // 请求原样透传(非 G6 前的 body 注入包装器)
      const realFetch = globalThis.fetch.bind(globalThis);
      const newBodies: Array<Record<string, unknown>> = [];
      vi.stubGlobal(
        'fetch',
        (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          const req: RequestInfo = typeof input === 'string' ? input : input instanceof URL ? input.href : input;
          const url = typeof req === 'string' ? req : req.url;
          if (init?.method === 'POST' && url.endsWith('/session/new') && typeof init.body === 'string') {
            newBodies.push(JSON.parse(init.body) as Record<string, unknown>);
          }
          return realFetch(req, init);
        },
      );
      // —— 项目档案 render 前直建(原生选择器在 jsdom 无原生面;GUI mount loadWorkspaces 即拉取)——
      await realFetch(`http://127.0.0.1:${env.port}/workspace/create`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: env.root }),
      });
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 工作区编辑会话经 UI 真面建立:项目下拉选测试工作区 → 审批选择器切「Workspace edits」(acceptEdits)
      //    → 目标提交。提交前等注册表就绪(picked 落定,G14.51:过早 Enter 会因 target='' 早退)——
      await waitFor(() => expect(screen.getByText('Default workspace', { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
      fireEvent.click(screen.getByLabelText('Choose workspace project'));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'root' })); // env.root 尾段=测试工作区行
      fireEvent.click(screen.getByLabelText('approval mode'));
      fireEvent.click(await screen.findByText(/Workspace edits|工作区编辑/));
      const goal = screen.getByLabelText('welcome goal');
      fireEvent.change(goal, { target: { value: '工作区编辑 写一个文件' } });
      fireEvent.keyDown(goal, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      expect(newBodies.some((b) => b.mode === 'acceptEdits' && b.root === env.root)).toBe(true); // newSession body mode 断言

      // —— 首轮模型轮 → write envelope 越信任域 → acceptEdits 挂起 → approval 帧经 WS → ApprovalCard ——
      await waitFor(() => expect(container.querySelector('.approval-card')).not.toBeNull(), { timeout: 10_000 });
      const title = container.querySelector('.approval-card .card-title');
      expect(title?.textContent?.startsWith('[approval write]')).toBe(true); // req.kind=write(链侧 ask 形态)
      expect(title?.textContent).toContain(WRITE_NAME); // subject=写目标路径
      expect(container.querySelector('.approval-card .card-reason')).not.toBeNull();
      expect(screen.getByRole('button', { name: 'Allow' })).toBeDefined();
      expect(screen.getByRole('button', { name: 'Deny' })).toBeDefined();
      expect(screen.getByRole('button', { name: 'Always' })).toBeDefined();

      // —— Allow 按钮 = HTTP 回执(经 App 连接 POST /approval/:pid)→ 回执 200 后卡移除 ——
      fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
      await waitFor(() => expect(container.querySelector('.approval-card')).toBeNull(), { timeout: 5_000 });

      // —— run 续进:第二张 done 牌 → 终答 + idle;写工具真执行(会话外 out 真文件)——
      await waitFor(
        () => expect(container.querySelector('.entry-assistant')?.textContent).toContain('审批放行后收束'),
        { timeout: 10_000 },
      );
      expect(fs.readFileSync(path.join(env.out, WRITE_NAME), 'utf8')).toBe(WRITE_CONTENT);
      // 回执 notice 归档(daemon pump 事件帧 → 转录 notice 条,转录可见面)
      await waitFor(
        () => expect(container.querySelector('.entry-notice')?.textContent).toContain('resolved: allow'),
        { timeout: 5_000 },
      );
      expect(container.querySelector('.pending-cards')).toBeNull(); // 卡区整体退场
      expect(container.querySelector('.status-idle')).toBeDefined();
      expect(container.querySelector('.entry-user')?.textContent?.trim()).toContain('工作区编辑 写一个文件'); // P10 前缀剥除
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 45_000);
});

describe('2026-10-21 受控删除:归档态 journalId 直调 daemon API → 真清文件', () => {
  it('两会话 idle → s2 先归档(未归档删除 409 门禁)→ 直调 daemon 删除 API→ 200 → 回 home;daemon 会话 404/s2 档真清 s1 保留', async () => {
    const env = await startDaemon(
      new ScriptedAdapter(['{"done":true,"reply":"第一会话完成"}', '{"done":true,"reply":"第二会话完成"}']),
    );
    const H: Record<string, string> = {};
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      const openByPicker = async (): Promise<void> => {
                Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
        await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      };
      const runOnce = async (goal: string, reply: string): Promise<void> => {
        const input = screen.getByLabelText('message input');
        await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
        fireEvent.change(input, { target: { value: goal } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await waitFor(() => expect(container.querySelector('.entry-assistant')?.textContent).toContain(reply), { timeout: 10_000 });
      };

      // —— 两会话先后建+跑+idle(s2 留在会话页——顶栏 Delete 的现场);id 新方言后经 /sessions 反查 ——
      await openByPicker();
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      await runOnce('第一会话目标', '第一会话完成');
      fireEvent.click(screen.getByRole('button', { name: /new chat/i }));
      await screen.findByLabelText('welcome', {}, { timeout: 5_000 }); // G8a:Home 退役,返回=欢迎空态
      await openByPicker();
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      await runOnce('第二会话目标', '第二会话完成');
      const delSid2 = openSessionId(); // 当前打开=第二会话(顶栏 title tip 反查;idle 会话不走 liveSessionId 面)

      // —— 2026-10-21 受控删除门禁:未归档拒删(409)→ 先归档 s2;归档列表反查 s2 journalId(删除
      //    后主列表已滤除,此处主列表尚含两档但归档面单行——确定性键)——
      const denied = await fetch(`http://127.0.0.1:${env.port}/session/${delSid2}/delete`, { method: 'POST' });
      expect(denied.status).toBe(409); // 未归档拒删:'archive the session before deleting'
      const arch = await fetch(`http://127.0.0.1:${env.port}/session/${delSid2}/archive`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(arch.status).toBe(200);
      const archived = (await (await fetch(`http://127.0.0.1:${env.port}/sessions/archived`)).json()) as Array<{ id: string }>;
      expect(archived.length).toBe(1);
      const s2Jid = archived[0]!.id;

      // —— G14.28:顶栏 ⋯ 菜单退役,删除改直调 daemon API(回收断言面保留)——
      const del = await fetch(`http://127.0.0.1:${env.port}/session/${delSid2}/delete`, { method: 'POST' });
      expect(del.status).toBe(200);

      // —— daemon 侧受控删除:s2 移出注册表(:id 访问 404);归档态 purgeSession 真清全家——
      //    sessions 目录 s2 前缀伴生档(journal/meta/transcript)清零,未删的 s1 journal 保留 ——
      const gone = await fetch(`http://127.0.0.1:${env.port}/session/${delSid2}/snapshot`, { headers: H });
      expect(gone.status).toBe(404);
      const sessionsDir = path.join(resolveDataDir(env.root), 'sessions');
      expect(fs.readdirSync(sessionsDir).filter((f) => f.startsWith(`${s2Jid}.`)).length).toBe(0); // s2 档全家真清(purgeSession)
      const keptJournals = fs
        .readdirSync(sessionsDir)
        .filter((f) => f.endsWith('.jsonl') && !f.endsWith('.transcript.jsonl'));
      expect(keptJournals.length).toBe(1); // s1 journal 保留(未删会话磁盘档案不动)
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

/* ============================================================
 * G6 Board GUI-e2e:真 daemon + HoldDispatchAdapter。create_agent_team_task 绑定预置队伍,
 * fork 挂起使任务停在 pending|running。队卡卡头为队名;列表与 DAG 为五态点色;
 * 停钮走 board/stop,任务进入 cancelled(标题划线)。无审批行。
 * ============================================================ */

describe('G6 Board 全链:队卡 + 五态行 → DAG 节点 → Stop → cancelled', () => {
  it('提交建任务 → 队卡 Alpha → 列表/DAG 为 pending|running 且无审批 → Stop → cancelled 划线', async () => {
    const hold = new HoldDispatchAdapter();
    const env = await startDaemon(hold);
    const frames: SessionEvent[] = [];
    const conn = createConnection({
      baseUrl: `http://127.0.0.1:${env.port}`,
      onEvent: (_sessionId, e) => frames.push(e),
      onReset: () => {},
    });
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 });

      Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
      await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
      const goalInput = screen.getByLabelText('welcome goal');
      fireEvent.change(goalInput, { target: { value: '新的任务' } });
      fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      const input = screen.getByLabelText('message input');
      await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
      fireEvent.change(input, { target: { value: 'run hold demo' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      await waitFor(() => expect(frames.some((e) => e.type === 'task-created')).toBe(true), { timeout: 10_000 });
      const taskId = (frames.find((e) => e.type === 'task-created')!.payload as { taskId: string }).taskId;

      await expandPanel();
      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      await screen.findByRole('menu', { name: 'new tab types' }, { timeout: 5_000 });
      revealHiddenMenuItems();
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Agent teams', '智能体团队') }));
      const openLabel = new RegExp(`^${taskId} \\[(pending|running)\\] HoldDemo$`);
      await waitFor(() => expect(screen.getByRole('button', { name: openLabel })).toBeDefined(), { timeout: 10_000 });
      expect(container.querySelector('.tb-team-name')?.textContent).toBe(E2E_TEAM_NAME);
      expect(container.querySelector('.tb-card')?.getAttribute('data-team-id')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Deny/ })).toBeNull();
      expect(container.querySelector('.sx-badge.sx-badge-warn')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: bi('Orchestration', '编排') }));
      await waitFor(() => expect(container.querySelector('.tb-dag-wrap')).not.toBeNull(), { timeout: 5_000 });
      await waitFor(() => expect(screen.getByLabelText(openLabel)).not.toBeNull(), { timeout: 10_000 });
      expect(screen.getByRole('button', { name: `Stop ${taskId}` })).toBeDefined();

      fireEvent.click(screen.getByRole('button', { name: bi('Tasks', '任务') }));
      // 二段确认:首击武装、再击执行
      fireEvent.click(screen.getByRole('button', { name: `Stop ${taskId}` }));
      fireEvent.click(screen.getByRole('button', { name: `Stop ${taskId}` }));
      await waitFor(() => expect(screen.getByRole('button', { name: `${taskId} [cancelled] HoldDemo` })).toBeDefined(), { timeout: 10_000 });
      expect(container.querySelector('.tb-task-title.tb-struck')?.textContent).toBe('HoldDemo');
      expect(container.querySelector('.tb-task-row.task-status-cancelled')).not.toBeNull();
      expect(screen.queryByRole('button', { name: `Stop ${taskId}` })).toBeNull();
    } finally {
      hold.release();
      conn.close();
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

/* ============================================================
 * G7 收口 e2e 两场景(spec §12 G7 行):①write 执行 → 工具条展开 → fetchDiff 双列
 * (full-access 域内直写——判界内写信任域直放,无挂起;预置 tmp 文件 old 内容 → 模型 write
 * envelope 新内容 → 展开断言 old=pre-image blob/new=磁盘现文件双列);②挂起中断线重连 →
 * 卡恢复(工作区编辑会话 + 越域 write 挂起,挂起点经 gate 钉在断线窗内——approval 广播零客户端,
 * 卡不可能在断线前到达;重连后在场即恢复面实证:daemon 挂起重发帧与 snapshot.pending req
 * 双源合流,addCard pid 防重;单源钉死在 App.test 桩面)→ Allow 回执闭环。
 * ============================================================ */

describe('G7 write 执行 + fetchDiff 双列:full-access 域内写(预置旧文件)→ 工具条展开 → old/new 双内容', () => {
  it('预置 old → 模型 write 域内直写 → done → 展开工具条 → diff 面板 old/new 双列', async () => {
    const REL = 'g7-e2e-diff.txt'; // 相对会话 root(域内)——write 信任域直放,无挂起卡
    const OLD = 'old body line'; // pre-image 源(写前态 blob)
    const NEW = 'new body line'; // 模型 write envelope 新内容
    const env = await startDaemon(
      new ScriptedAdapter([
        JSON.stringify({ tool: 'write', input: { path: REL, content: NEW } }),
        '{"done":true,"reply":"写完收束"}',
      ]),
    );
    try {
      fs.writeFileSync(path.join(env.root, REL), OLD, 'utf8'); // 预置旧文件(写前态)
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— full-access 会话经 UI 真面建立(缺省档,不勾工作区编辑;G8a:经「+ 添加工作区」)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

      // —— 提交 → run:write 域内直执行(无挂起)→ done 收束 ——
      const input = screen.getByLabelText('message input');
      await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
      fireEvent.change(input, { target: { value: '改写这个文件' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(
        () => expect(container.querySelector('.entry-assistant')?.textContent).toContain('写完收束'),
        { timeout: 10_000 },
      );
      expect(fs.readFileSync(path.join(env.root, REL), 'utf8')).toBe(NEW); // 磁盘现文件 = 新内容
      expect(container.querySelector('.approval-card')).toBeNull(); // full-access 域内写零挂起
      expect(container.querySelector('.status-idle')).toBeDefined();

      // —— 工具条展开(实时帧 callId 配对面)→ fetchDiff → DiffLines 行级 old/new 双行 ——
      expandSealedRuns(); // 封段轮默认折叠:先展开轮,工具行才挂载
      fireEvent.click(toolRowRe(`Write ${REL} `)!);
      await waitFor(
        () => expect(container.querySelector('.diff-line.del')?.textContent).toContain(OLD),
        { timeout: 5_000 },
      );
      expect(container.querySelector('.diff-line.add')?.textContent).toContain(NEW);
      expect(container.querySelector('.tool-path')?.getAttribute('aria-label')).toBe(REL); // 角标钮(diff 标签入口)
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 45_000);
});

/** 场景② 适配器:首轮 chat 挂起(gate)——提交后测试先断 App 底层 socket 再放行,把 write 挂起点
 *  钉在断线窗内(approval 广播零客户端——卡不可能在断线前到达,重连后在场即恢复面实证);后续轮
 *  直通内嵌 ScriptedAdapter(末位牌重复供牌语义不变) */
class GatedFirstRoundAdapter implements ModelAdapter {
  readonly provider = 'gated-e2e';
  private readonly inner: ScriptedAdapter;
  private resolveGate: () => void = () => {};
  readonly gate: Promise<void> = new Promise<void>((resolve) => {
    this.resolveGate = resolve;
  });
  private first = true;
  constructor(cards: string[]) {
    this.inner = new ScriptedAdapter(cards);
  }
  release(): void {
    this.resolveGate();
  }
  async chat(req: ChatRequest): Promise<ChatResult> {
    if (this.first) {
      this.first = false;
      await this.gate;
    }
    return this.inner.chat(req);
  }
}

/** 场景② 断线注入面:App 自装配连接无法注入 backoff/取 socket(debug.socket 是连接实例面)——以可
 *  追踪 WebSocket 桩记录全部客户端实例,测试对 App 的底层 socket 施加 .close()(等价 G3 冒烟③
 *  conn.debug.socket().close() 的断链语义:非显式 close → 掉线重连路径) */
function trackSockets(): { sockets: NodeWebSocket[] } {
  const sockets: NodeWebSocket[] = [];
  class TrackedWebSocket extends NodeWebSocket {
    constructor(
      address: ConstructorParameters<typeof NodeWebSocket>[0],
      protocols?: ConstructorParameters<typeof NodeWebSocket>[1],
    ) {
      super(address, protocols);
      sockets.push(this);
    }
  }
  vi.stubGlobal('WebSocket', TrackedWebSocket);
  return { sockets };
}

describe('G7 挂起中断线重连恢复:manual 越域 write 挂起(断线窗内)→ 重连 reseed → 卡恢复 → Allow 闭环', () => {
  it('提交挂起(gate)→ 断 App socket → 放行(广播零客户端)→ 重连 → 卡恢复(req 内容)→ Allow 落盘+done', async () => {
    const NAME = 'g7-e2e-reconnect.txt';
    const CONTENT = 'recovered-allow-payload';
    let gated: GatedFirstRoundAdapter | undefined;
    const env = await startDaemon(
      (out: string) =>
        (gated = new GatedFirstRoundAdapter([
          JSON.stringify({ tool: 'write', input: { path: path.join(out, NAME), content: CONTENT } }),
          '{"done":true,"reply":"恢复后收束"}',
        ])),
    );
    try {
      const { sockets } = trackSockets(); // App 的 WS 实例可寻(断线注入)
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      // 项目档案 render 前直建(同 G4/G6:pickAndAdd 自动会话会抢占 chat)
      await fetch(`http://127.0.0.1:${env.port}/workspace/create`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: env.root }),
      });
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 工作区编辑会话经 UI 真面建立:审批模式选「工作区编辑」→ 欢迎页目标提交(mode:acceptEdits 随会话带出)——
      //    首轮模型轮挂在 Gated adapter 的 gate 上(run 进行中)。提交前等注册表就绪
      //    (picked 落定,G14.51:过早 Enter 会因 target='' 早退)——
      await waitFor(() => expect(screen.getByText('Default workspace', { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
      fireEvent.click(screen.getByRole('button', { name: 'approval mode' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: /工作区编辑|workspace edits/i }));
      const goal = screen.getByLabelText('welcome goal');
      fireEvent.change(goal, { target: { value: '挂起重连目标' } });
      fireEvent.keyDown(goal, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

      // —— 断线注入:App 自装配连接的底层 socket(挂起广播前的零客户端窗)——
      const appSock = sockets[sockets.length - 1]!;
      appSock.close();
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:重连就绪以 home 钮代之

      // —— 放行:write envelope 越域 → acceptEdits 挂起 → approval 广播零客户端 ——
      gated!.release();
      const H = {} as Record<string, string>;
      const [reconnectSid] = await liveSessionIds(env.port);
      const deadline = Date.now() + 10_000;
      let snap = (await (
        await fetch(`http://127.0.0.1:${env.port}/session/${reconnectSid}/snapshot`, { headers: H })
      ).json()) as {
        status: string;
        pending: Array<{ pid: string; kind: string; req: { kind?: string; subject?: string } }>;
      };
      while (snap.pending.length === 0) {
        if (Date.now() > deadline) throw new Error(`挂起未落定: ${JSON.stringify(snap)}`);
        await new Promise((r) => setTimeout(r, 50));
        snap = (await (await fetch(`http://127.0.0.1:${env.port}/session/${reconnectSid}/snapshot`, { headers: H })).json()) as typeof snap;
      }
      expect(snap.status).toBe('running'); // 挂起中(run 停在 asker)
      expect(snap.pending[0]!.kind).toBe('approval');
      expect(snap.pending[0]!.req.kind).toBe('write'); // G7 req 直序列化(卡恢复的内容源)
      expect(snap.pending[0]!.req.subject).toContain(NAME);

      // —— 重连(缺省退避 1s)→ onReset → reseed(快照重播种)→ 挂起重发帧/快照 pending 双源合流 → 卡恢复 ——
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之
      await waitFor(() => expect(container.querySelector('.approval-card')).not.toBeNull(), { timeout: 10_000 });
      const title = container.querySelector('.approval-card .card-title');
      expect(title?.textContent).toContain('[approval write]'); // 卡内容自 req(kind/subject 透传)
      expect(title?.textContent).toContain(NAME);
      // reseed 落定:快照转录重播种(用户行在场)
      await waitFor(
        () => expect(container.querySelector('.entry-user')?.textContent?.trim()).toContain('挂起重连目标'), // P10 前缀剥除
        { timeout: 5_000 },
      );

      // —— Allow 回执闭环:卡移除 → run 续进 → 写落盘 + done + notice + idle ——
      fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
      await waitFor(() => expect(container.querySelector('.approval-card')).toBeNull(), { timeout: 5_000 });
      await waitFor(
        () => expect(container.querySelector('.entry-assistant')?.textContent).toContain('恢复后收束'),
        { timeout: 10_000 },
      );
      expect(fs.readFileSync(path.join(env.out, NAME), 'utf8')).toBe(CONTENT);
      await waitFor(
        () => expect(container.querySelector('.entry-notice')?.textContent).toContain('resolved: allow'),
        { timeout: 5_000 },
      );
      expect(container.querySelector('.status-idle')).toBeDefined();
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

/* ============================================================
 * G8a-T6 标签运行时接线两场景(spec §1「新会话默认开『任务』一页」+ Chat write 工具
 * path 钮开标签):场景A(G8d-T6 重写——T2 起 path 钮主通道开 Diff 标签,旧文件标签
 * 断言随接线退役)——建会话即右栏缺省「任务」单例页且活动;Chat write 条目 path 钮
 * (G7 场景的卡片/展开复用)→ 开 **Diff** 标签(title=path)置活动 → DiffTab mount 拉
 * fetchDiff 双列;重复点同 path(同 callId)判重聚焦不重复;文件标签原覆盖保——另走
 * +菜单「文件」裸开 + 路径输入加载。场景B——既有 taskboard 卡片流(CARDS 同款)落板,
 * 经标签条切回任务标签消费(行文本 = 既有 Board 断言面)。
 * ============================================================ */

/** 双语容忍正解(D37 家族):产品面 t() 化后,测试环境钉 en(setLanguage('en')),单语 zh 钉必脆
 *  ——可访问名/可见文案断言一律双语 regex,zh|en 任一渲染态都过;字面经 regex 元字符转义 */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

/** 标签条 title 寻位(TabStrip pill 的 title 属性 = tabEntry.title(params));registry 标题
 *  经 t() 双语化,标题断言传 bi() regex,文件名等字面 title 传 string 精确匹配 */
const tabsByTitle = (container: HTMLElement, title: string | RegExp): Element[] =>
  Array.from(container.querySelectorAll('.sx-tab')).filter((el) => {
    const t = el.getAttribute('data-title') ?? '';
    return typeof title === 'string' ? t === title : title.test(t);
  });

describe('G8a-T6 场景A(G8d-T6 重写;G14.27 零标签空态→菜单开任务页) + write 条目 path 钮开 Diff 标签(判重聚焦;文件标签面走左菜单目录树)', () => {
  it('建会话 → 「任务」默认在场且活动 → write path 钮 → Diff 标签开且活动(title=文件名)→ 双列 → 再点同 path 判重 → +菜单「文件」+路径输入补文件预览', async () => {
    const REL = 'g8d-e2e-diff-tab.txt'; // 会话 root 域内相对路径(full-access 直写,无挂起卡)
    const OLD = 'diff tab old line'; // pre-image 源(G7 fixture 复用:真 daemon write 影子快照的 old 列)
    const NEW = 'diff tab new line'; // 模型 write envelope 新内容(磁盘现文件/new 列)
    const env = await startDaemon(
      new ScriptedAdapter([
        JSON.stringify({ tool: 'write', input: { path: REL, content: NEW } }),
        '{"done":true,"reply":"写完收束"}',
      ]),
    );
    try {
      fs.writeFileSync(path.join(env.root, REL), OLD, 'utf8'); // 预置旧文件(写前态——Diff 双列的 old 面)
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话(「+ 添加工作区」DirPicker 缺省 auto)→ chat ——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

      // —— G14.27/38:零标签缺省折叠——展开右栏后空态(推荐卡片)在场,再经「+」菜单开「任务」——
      await expandPanel();
      await waitFor(() => expect(container.querySelector('.sx-tab-empty')).not.toBeNull(), { timeout: 5_000 });
      expect(tabsByTitle(container, bi('Agent teams', '智能体团队')).length).toBe(0); // 不再默认开

      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      await screen.findByRole('menu', { name: 'new tab types' }, { timeout: 5_000 });
      revealHiddenMenuItems();
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Agent teams', '智能体团队') }));
      await waitFor(() => expect(tabsByTitle(container, bi('Agent teams', '智能体团队')).length).toBe(1), { timeout: 5_000 });
      expect(tabsByTitle(container, bi('Agent teams', '智能体团队'))[0]!.className).toContain('active'); // sx-tab active
      expect(tabsByTitle(container, REL).length).toBe(0); // Diff 标签未开
      // 任务标签体在场:标签体渲染 tabEntry('tasks').render = Board(既有看板面)
      // 轮询判据(2026-10-27 技术债轮:registry lazy+keep-alive 下标签体异步挂载,直读断言在
      // -t 选择跑/模块图时序漂移下必抖——归因在案 HEAD 同红)
      // 懒挂载等待放宽(满核并发下 registry lazy+keep-alive 标签体异步挂载 >5s 实测)
      await waitFor(() => expect(container.querySelector('.sx-tabbody .taskboard-cards')).not.toBeNull(), { timeout: 20_000 }); // 空板:容器在场(G10-C12/G14.174)

      // —— write 域内直写(G7 场景复用)→ done 收束 → 工具条目在场 ——
      const input = screen.getByLabelText('message input');
      await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
      fireEvent.change(input, { target: { value: '写标签文件' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(
        () => expect(container.querySelector('.entry-assistant')?.textContent).toContain('写完收束'),
        { timeout: 10_000 },
      );
      expect(fs.readFileSync(path.join(env.root, REL), 'utf8')).toBe(NEW); // 真落盘

      // —— 展开 write 条目(G7 定位复用)→ 点 path 钮 → **Diff 标签**开且活动(title=path)——
      //    (G8d T2 语义变更:callId 在场主通道 onOpenDiff;旧断言面 Files/.files-view 随接线退役)
      expandSealedRuns(); // 封段轮默认折叠:先展开轮,工具行才挂载
      fireEvent.click(toolRowRe(`Write ${REL} `)!);
      const pathBtn = container.querySelector<HTMLButtonElement>('.tool-path');
      expect(pathBtn?.getAttribute('aria-label')).toBe(REL);
      // 双语容忍正解(2026-10-27 技术债轮 K2:openDiffTitle t() 化,测试环境缺省 en);diff→改动 文案统一(2026-11-11)
      expect(pathBtn?.getAttribute('data-tip')).toMatch(/^打开改动标签$|^Open changes tab$/); // 主通道标识(缺场回落面才示「在文件标签预览」)
      fireEvent.click(pathBtn!);
      await waitFor(() => expect(tabsByTitle(container, REL).length).toBe(1), { timeout: 5_000 });
      expect(tabsByTitle(container, REL)[0]!.className).toContain('active'); // Diff 标签活动
      expect(tabsByTitle(container, bi('Agent teams', '智能体团队'))[0]!.className).not.toContain('active'); // 任务失活
      expect(container.querySelectorAll('.sx-tab').length).toBe(2); // 任务 + Diff

      // —— turndiff 标签体(2026-11-10 用户裁定:write 跳转复用本轮单文件 diff 页签,不再落审查页;
      //    callId 寻址 /diff 端点 → DiffLines 行级)——
      await waitFor(
        () => expect(container.querySelector('.sx-tabbody .sx-turn-diff')).not.toBeNull(),
        { timeout: 5_000 },
      );
      expect(container.querySelector('.sx-tabbody .sx-turn-diff-badge')?.textContent).not.toBe('');
      expect(container.querySelector('.sx-tabbody .files-view')).toBeNull(); // 标签体是 diff 面,非 Files 面

      // —— 判重聚焦:再点同 path 钮(同 callId 重开)→ Diff 标签数恰 1(聚焦既有,不重复)——
      fireEvent.click(container.querySelector<HTMLButtonElement>('.tool-path')!);
      expect(tabsByTitle(container, REL).length).toBe(1);
      expect(tabsByTitle(container, REL)[0]!.className).toContain('active'); // 聚焦保持
      expect(container.querySelectorAll('.sx-tab').length).toBe(2); // 标签总数不变

      // —— 文件标签面(2026-10-27 目录树入左菜单):左菜单树文件行开档 → files-view 载磁盘
      //    现文件;目录树非页签(dirview 常驻左菜单),文件标签开且活动 ——
      fireEvent.click(screen.getByRole('button', { name: /^open directory / }));
      await waitFor(() => expect(container.querySelector('.sx-dirview .sx-tree')).not.toBeNull(), { timeout: 5_000 });
      const fileRow = await waitFor(
        () => {
          const rows = [...container.querySelectorAll('.sx-dirview .sx-tree-row')].filter((x) => x.textContent.trim() === REL);
          if (rows.length === 0) throw new Error('not yet');
          return rows[0];
        },
        { timeout: 5_000 },
      );
      fireEvent.click(fileRow);
      await waitFor(
        () => expect(container.querySelector('.sx-tabbody [aria-label="file content"]')?.textContent).toContain(NEW),
        { timeout: 5_000 },
      );
      expect(container.querySelectorAll('.sx-tab').length).toBe(3); // 任务 + Diff + 文件
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

describe('G8a-T6 场景B(看板消费·任务标签):CARDS 全链 → 切任务标签 → 任务行在场', () => {
  it('提交 CARDS → done 收束 → 开待办页签(任务失活)→ 切回「任务」标签 → 任务行/委派落位', async () => {
    const env = await startDaemon(new BoardCardsAdapter());
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话 → chat(任务页改经「+」菜单显式开)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      // G14.27:不再默认开「任务」——经「+」菜单显式打开(后续「切回任务标签」现场需要)
      await expandPanel();
      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      await screen.findByRole('menu', { name: 'new tab types' }, { timeout: 5_000 });
      revealHiddenMenuItems();
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Agent teams', '智能体团队') }));
      await waitFor(() => expect(tabsByTitle(container, bi('Agent teams', '智能体团队')).length).toBe(1), { timeout: 5_000 });

      // —— 板面全链(建队→队友→任务):提交 → done 收束 → 板/委派投影落位 ——
      const input = screen.getByLabelText('message input');
      await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
      fireEvent.change(input, { target: { value: 'run demo' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(
        () => expect(container.querySelector('.entry-assistant')?.textContent).toContain('all done'),
        { timeout: 15_000 },
      );

      // —— 任务标签失活现场:开待办页签即可(任务失活;2026-10-27 目录页签退役)——
      await expandPanel();
      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      await screen.findByRole('menu', { name: 'new tab types' }, { timeout: 5_000 });
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Todos', '待办') }));
      await waitFor(() => expect(tabsByTitle(container, bi('Todos', '待办')).length).toBe(1), { timeout: 5_000 });
      expect(tabsByTitle(container, bi('Todos', '待办'))[0]!.className).toContain('active');
      expect(tabsByTitle(container, bi('Agent teams', '智能体团队'))[0]!.className).not.toContain('active');
      expect(container.querySelector('.sx-tabbody .taskboard-cards')?.closest('.sx-tabbody')?.getAttribute('inert')).toBe(''); // keep-alive:隐藏保留

      // —— 切回「任务」标签 → 看板消费:任务行文本在场(既有 Board 断言面)+ 委派侧栏 ——
      fireEvent.click(container.querySelector<HTMLButtonElement>('.sx-tab[data-title="智能体团队"], .sx-tab[data-title="Agent teams"]')!);
      // 板 id 不透明方言:行名 `${id} [success] Demo` 正则定位,id 自 aria-label 捕获
      await waitFor(() => expect(screen.getByRole('button', { name: /\[success\] Demo$/ })).toBeDefined(), { timeout: 10_000 });
      expect(container.querySelector('.tb-team-name')?.textContent).toBe(E2E_TEAM_NAME);
      const demoRow = screen.getByRole('button', { name: /\[success\] Demo$/ });
      const taskId = (demoRow.getAttribute('aria-label') ?? demoRow.textContent ?? '').split(' ')[0]!;
      expect(tabsByTitle(container, bi('Agent teams', '智能体团队'))[0]!.className).toContain('active');
      // 委派面:队友认领落任务行内执行体徽标;状态面已在行名 [success] 断过;id 在 data-task-id
      expect(container.querySelector(`[data-task-id="${taskId}"]`)).not.toBeNull();
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

/* ============================================================
 * G8b e2e 两场景(spec §12 G8b 行·终端/目录):场景①——fixture 造 dirA/fileA.ts(内容
 * 标记串)→ 建会话进 chat → +菜单开目录标签(menuitem 目录)→ mount 惰拉 root → 根行
 * dirA 在场 → 展开拉单层 → 点 fileA.ts 文件行 → 文件标签开且活动(title=文件名,G14.114)
 * → Files 经 initialPath 自动加载标记串。场景②——App 内 +菜单开终端标签 → jsdom 降级面
 * 在场(xterm 渲染需真浏览器窗口,渲染面不造假——App.test 断言面 e2e 复钉一次);pty 链路
 * 以裸 node ws 验,鉴权走子协议 bearer.<token>(gui PtySocket 的浏览器形态,与 daemon.test
 * 的 Bearer 头形态互补):POST /session/:id/pty 分配 → 连入首帧 replay(新分配可空)→
 * in 帧下发标记命令(win32 powershell 可执行形态)→ 轮询 data 帧含标记 → 断线重连首帧
 * replay 解码含标记(64KB 环形缓冲重放,U-D5)→ DELETE kill(kill 同步注销)→ 新 ws
 * 连入收 error 'pty not found'。
 * ============================================================ */

describe('G8b 场景①:目录树开文件——fixture dirA/fileA.ts → 左菜单树(dirview)→ 展开 → 点文件 → 文件标签活动+内容自动加载', () => {
  it('建会话 → 左菜单目录树(dirview)→ 根行 dirA → 展开 fileA.ts → 点开 → title=fileA.ts 活动且 Files 载标记串', async () => {
    const MARKER = 'g8b-dir-tree-file-marker';
    const env = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"目录场景无需模型轮"}']));
    try {
      // fixture:会话 root 内 dirA/fileA.ts(标记串内容)——tree 单层列举/文件行跳转/Files 预览的盘面
      fs.mkdirSync(path.join(env.root, 'dirA'), { recursive: true });
      fs.writeFileSync(path.join(env.root, 'dirA', 'fileA.ts'), MARKER, 'utf8');
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话(「+ 添加工作区」DirPicker 缺省 auto)→ chat(默认「任务」标签活动)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

      // —— 目录树入左菜单(2026-10-27):组行目录钮开左菜单 dirview → 根行 dirA 在场 ——
      await expandPanel();
      fireEvent.click(screen.getByRole('button', { name: /^open directory / }));
      await waitFor(() => expect(container.querySelector('.sx-dirview .sx-tree')).not.toBeNull(), { timeout: 5_000 }); // 树容器在场
      const dirRow = await screen.findByRole('button', { name: 'dirA' }, { timeout: 5_000 }); // 根层目录行
      expect(dirRow.className).toContain('sx-tree-dir');

      // —— 展开 dirA → 惰拉单层(tree?path=dirA)→ fileA.ts 文件行在场 ——
      fireEvent.click(dirRow);
      const fileRow = await screen.findByRole('button', { name: 'fileA.ts' }, { timeout: 5_000 });
      expect(fileRow.className).toContain('sx-tree-file'); // 文件行分型(目录行 sx-tree-dir 相对)

      // —— 点 fileA.ts → openTab('file',{path:'dirA/fileA.ts'})→ 文件标签开且活动(title=G14.114
      //    只显文件名);Files 经 initialPath 自动加载 → 标记串(磁盘真内容)渲染 ——
      fireEvent.click(fileRow);
      await waitFor(() => expect(tabsByTitle(container, 'fileA.ts').length).toBe(1), { timeout: 5_000 });
      expect(tabsByTitle(container, 'fileA.ts')[0]!.className).toContain('active'); // 文件标签活动
      await waitFor(
        () => expect(container.querySelector('.sx-tabbody [aria-label="file content"]')?.textContent).toContain(MARKER),
        { timeout: 5_000 },
      );
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

/** pty 专用 WS 的 S→C 帧宽松形(replay/data 携 b;exit 携 code;error 携 message) */
interface E2ePtyFrame {
  readonly t: 'replay' | 'data' | 'exit' | 'error';
  readonly b?: string;
  readonly code?: number;
  readonly message?: string;
}

/** pty 专用 WS 开连接+帧收集(子协议 bearer.<token> 鉴权——gui PtySocket 的浏览器形态;
 *  message 监听构造后立刻挂:首帧 replay 可与握手响应同 TCP 段到,等 open 再挂会丢帧) */
function openPtyWs(url: string, token?: string): Promise<{ ws: NodeWebSocket; frames: E2ePtyFrame[] }> {
  return new Promise((resolve, reject) => {
    const ws = new NodeWebSocket(url, [`bearer.${token}`]);
    const frames: E2ePtyFrame[] = [];
    ws.on('message', (data) => {
      frames.push(JSON.parse(data.toString()) as E2ePtyFrame);
    });
    ws.once('open', () => resolve({ ws, frames }));
    ws.once('error', reject);
  });
}

/** data 帧流拼接解码(UTF-8)——终端输出文本的断言面(daemon.test ⑩ 同口径) */
const ptyDataText = (frames: readonly E2ePtyFrame[]): string =>
  frames.filter((f) => f.t === 'data').map((f) => Buffer.from(f.b ?? '', 'base64').toString('utf8')).join('');

/** 单帧 b 载荷解码(replay 重放断言面) */
const ptyDecode = (f: E2ePtyFrame): string => Buffer.from(f.b ?? '', 'base64').toString('utf8');

/** 轮询直至谓词真(裸链轮询收帧用;超时抛带说明) */
async function waitUntil(pred: () => boolean, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error(`e2e pty 链等待超时: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('G8b 场景②:pty 全链——终端标签降级面(App)+ 裸 WS 分配/回环/重连重放/kill 注销', () => {
  it('App 开终端标签 → 降级面在场;裸链:分配→replay→in 标记→data 含标记→重连 replay 含标记→DELETE kill→error not found', async () => {
    const MARKER = 'pty-link-ok';
    const env = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"终端场景无需模型轮"}']));
    const H: Record<string, string> = {};
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话 → +菜单开终端标签(tools 节「终端」):openPty 真分配(conpty 真进程)→ jsdom
      //    无布局(clientWidth=0)→ 降级面在场(渲染面不造假;链路面归下方裸 ws 验证)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      await expandPanel();
      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      await screen.findByRole('menu', { name: 'new tab types' }, { timeout: 5_000 });
      revealHiddenMenuItems();
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Terminal', '终端') }));
      // 终端标签题=项目名(44a4b0a:basename(root),单终端不带序号)——fixture 工作区尾段 'root'
      await waitFor(() => expect(tabsByTitle(container, 'root').length).toBe(1), { timeout: 5_000 });
      expect(tabsByTitle(container, 'root')[0]!.className).toContain('active'); // 终端标签开且活动
      // 降级面:openPty 落定后守卫触发(分配先行,降级不吞分配——关标签 kill 链照常可寻址)
      await waitFor(() => expect(screen.getByText(bi('Terminal rendering requires a real browser window', '终端渲染需要真浏览器窗口'))).toBeDefined(), { timeout: 15_000 });

      // —— 裸链 1) 分配:POST /session/:id/pty {cols,rows} → 200 {ptyId}(pty-<n> 方言)——
      const base = `http://127.0.0.1:${env.port}`;
      const wsBase = `ws://127.0.0.1:${env.port}`;
      const ptySid = openSessionId(); // 终端所在会话=当前打开会话(顶栏 tip 反查)
      const alloc = await fetch(`${base}/session/${ptySid}/pty`, {
        method: 'POST',
        headers: H,
        body: JSON.stringify({ cols: 80, rows: 24 }),
      });
      expect(alloc.status).toBe(200);
      const { ptyId } = (await alloc.json()) as { ptyId: string };
      expect(/^pty-[0-9a-f-]{36}-\d+$/.test(ptyId)).toBe(true); // ptyBoot=统一随机单点 randomUuid(1d6e9626,36 位含连字符;旧 3 字节 hex 钉形退役)

      // —— 2) 连入:首帧恒 replay(新分配可空)→ in 帧下发标记命令(win32 powershell 可执行形态)
      //    → data 帧流 base64 解码含标记(shell 回环真链路)——
      const a = await openPtyWs(`${wsBase}/session/${ptySid}/pty/${ptyId}`);
      try {
        await waitUntil(() => a.frames.length > 0, 10_000, '连入首帧 replay');
        expect(a.frames[0]!.t).toBe('replay');
        const cmd = `node -e "process.stdout.write('${MARKER}')"\r`;
        a.ws.send(JSON.stringify({ t: 'in', b: Buffer.from(cmd, 'utf8').toString('base64') }));
        await waitUntil(() => ptyDataText(a.frames).includes(MARKER), 30_000, 'data 帧含标记');
      } finally {
        a.ws.close();
      }
      await waitUntil(() => a.ws.readyState === NodeWebSocket.CLOSED, 5_000, '首连 ws 关闭');

      // —— 3) 断线重连(close≠kill 进程保活):新 ws 连入 → 首帧 replay 解码含标记(环形缓冲重放)——
      const b = await openPtyWs(`${wsBase}/session/${ptySid}/pty/${ptyId}`);
      try {
        await waitUntil(() => b.frames.length > 0, 10_000, '重连首帧 replay');
        expect(b.frames[0]!.t).toBe('replay');
        expect(ptyDecode(b.frames[0]!).includes(MARKER)).toBe(true);
      } finally {
        b.ws.close();
      }

      // —— 4) DELETE kill(kill 同步注销:has→false 立即)→ 新 ws 连入收 error 'pty not found'
      //    后 close(1008)(daemon.test ⑩ 的 Bearer 头 kill 面在此以子协议形态复验)——
      const kill = await fetch(`${base}/session/${ptySid}/pty/${ptyId}`, { method: 'DELETE', headers: H });
      expect(kill.status).toBe(200);
      expect(await kill.json()).toEqual({ ok: true });
      const c = await openPtyWs(`${wsBase}/session/${ptySid}/pty/${ptyId}`);
      try {
        await waitUntil(() => c.frames.length > 0, 10_000, 'kill 后连入帧');
        expect(c.frames[0]!.t).toBe('error');
        expect(c.frames[0]!.message).toBe('pty not found');
        await waitUntil(() => c.ws.readyState === NodeWebSocket.CLOSED, 5_000, 'error 后 close(1008)');
      } finally {
        c.ws.close();
      }
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 90_000);
});

/* ============================================================
 * G8c e2e 两场景(spec §7 G8c 行·设置全链终验):场景①——设置改键全链:DirPicker 建会话 →
 * ProjectMenu 底栏设置钮入设置态 → 通用面板改 language 键 → 保存 → toast「Applied — takes effect for new sessions」在场 →
 * GET /settings?root= 直连 fetch 断言 value 新值+source='project' → stop daemon → 同 root
 * 重启新 daemon 实例 → GET 仍 project 新值(<root>/.sunshinex/settings.json 磁盘持久化+新
 * 实例装载链)。root 需存活跨两次 daemon 生命周期——本组弃 startDaemon(其 stop 收口 rm tmp),
 * 就地装配同款 tmp root/projects 隔离面,收口归场景末统一 rm。场景②——MCP 探测失败态+agents
 * 增删改:<root>/.sunshinex/mcp.json 预造 bad(stdio 命令缺席)→ 设置态 MCP 面 bad 卡在场 →
 * 「测试连接」→ ok:false 错误行内;切智能体面 → 新增表单(scope=project/id/name)→ 保存 →
 * 清单含 e2e-agent → 删除 → 清单空;「← 返回」回会话态 Chat 在场如常。
 * ============================================================ */

describe('G8c 场景①:设置改键全链——通用面板改 language 保存 → toast → 直连 GET project 新值 → 重启 daemon 仍新值', () => {
  it('建会话 → 设置钮 → 改 language → 保存 toast（Applied — takes effect for new sessions） → GET /settings?root= project 新值 → stop → 新 daemon 实例 → GET 仍 project 新值', async () => {
    const NEW_LANG = 'zh'; // 语言选择器值域注册表化:选项 value=locale id(存量 'zh-CN' 经 parseLanguage 回落兼容)
    // 就地装配:startDaemon 的 stop 会 rm tmp——本组 root 要跨两段 daemon 存活,隔离面(tmp root+
    // projects 注册表)同款自建,场景末统一收口(rm 重试参数沿 startDaemon Windows 迟滞兜底惯例)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-g8c-e2e-'));
    const root = path.join(tmp, 'root');
    fs.mkdirSync(root, { recursive: true });
    // 预置项目级 language(设置重构轮:逐项写回来源文件——language source=project 才写回项目档,
    // 缺省键改值写全局用户档;场景主题=项目级持久化,故预置 project 面锚定写回目标)
    fs.mkdirSync(path.join(root, '.sunshinex'), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'settings.json'), JSON.stringify({ version: 1, language: 'en' }), 'utf8');
    const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
    process.env.SUNSHINEX_PROJECTS_DIR = path.join(tmp, 'projects');
    /** 单段 daemon 装配(不带 tmp 收口;模型单 done 牌——本场景无模型轮) */
    const boot = async (): Promise<{ port: number; stop(): Promise<void> }> => {
      vi.stubGlobal('WebSocket', NodeWebSocket);
      const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"设置场景无需模型轮"}']) });
      const s = await daemon.start({ port: 0 });
      return { port: s.port, stop: () => s.close() };
    };
    /** GET /settings?root= 直连取单键行(断言面:value+source 两列) */
    const settingsRow = async (port: number, key: string): Promise<{ value: string | null; source: string }> => {
      const res = await fetch(`http://127.0.0.1:${port}/settings?root=${encodeURIComponent(root)}`, {
        headers: {},
      });
      expect(res.status).toBe(200);
      const view = (await res.json()) as { keys: Array<{ key: string; value: string | null; source: string }> };
      const row = view.keys.find((k) => k.key === key);
      expect(row, `settings 视图应含键 ${key}`).toBeDefined();
      return { value: row!.value, source: row!.source };
    };
    let d1: { port: number; stop(): Promise<void> } | undefined;
    let d2: { port: number; stop(): Promise<void> } | undefined;
    let unmount: (() => void) | undefined;
    // 机器级指针档隔离(同 startDaemon 注):本场景开/关会话写 lastRoot,不隔离则落真实家目录
    const prevHome = process.env.HOME;
    const prevUserProfile = process.env.USERPROFILE;
    const home = path.join(tmp, 'home');
    fs.mkdirSync(home, { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    try {
      d1 = await boot();
      // 语言槽让位:startDaemon 钉 en(防机器泄漏)与设置重构轮的 envOverride 禁编相克——env 覆盖行
      // Select 恒 disabled,本场景主题即改 language,摘槽后行回 project 来源可编;env.stop() 恢复
      delete process.env.SUNSHINEX_LANGUAGE;
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${d1.port}`);
      unmount = render(createElement(App)).unmount;
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话(「+ 添加工作区」桌面壳桩回路径 → 登记即回欢迎页预选该项目;G10-C16 起
      //    组内 + 的 mode 弹层面由欢迎页审批选择器取代,缺省档=full-access)→ 目标提交 → chat。
      //    等选择条示项目名(picked 落定)再提交——过早 Enter 会因 target='' 早退(G14.51)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => root } });
      await addWorkspaceViaDialog();
      await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 }); // root 尾段
      const goal = await screen.findByLabelText('welcome goal');
      fireEvent.change(goal, { target: { value: '设置冒烟' } });
      fireEvent.keyDown(goal, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

      // —— 设置态(ProjectMenu 底栏设置钮)→ 通用面板(缺省)→ 改 language 键(自绘下拉:触发钮
      //    aria-label=language → 选项 role=option;自动生效轮:换项即存,无保存钮)→ toast「已生效」——
      fireEvent.click(screen.getByRole('button', { name: 'open settings' }));
      await screen.findByLabelText('settings pane general', {}, { timeout: 5_000 });
      fireEvent.click(await screen.findByLabelText('language', {}, { timeout: 5_000 }));
      fireEvent.click(screen.getByRole('option', { name: '简体中文' }));
      await screen.findByText(/Applied — takes effect for new sessions|已生效：新建会话起/, {}, { timeout: 5_000 }); // toast(3s 自隐,即拍在场;上一步已切 zh,渲染中文面——钉双语容忍,App.test 第十一轮同解)
      // 保存后重拉:language 触发钮显新值标签(来源归因 project——写回项目档)
      await waitFor(() => expect(screen.getByLabelText('language').textContent).toContain('简体中文'), { timeout: 5_000 }); // 触发钮显语言自称标签(label 与 value=id 值域分离,断言面是展示标签非存储值)

      // —— GET /settings?root= 直连 fetch 断言:language 新值 + source='project'(写盘+槽重载链)——
      const after1 = await settingsRow(d1.port, 'language');
      expect(after1.value).toBe(NEW_LANG);
      expect(after1.source).toBe('project');

      // —— stop → 同 root 重启新 daemon 实例 → GET 仍 project 新值(持久化+新实例装载链);
      //    App 先卸(conn.close 收口,免后台重连噪声)——
      unmount();
      unmount = undefined;
      await d1.stop();
      d1 = undefined;
      d2 = await boot();
      const after2 = await settingsRow(d2.port, 'language');
      expect(after2.value).toBe(NEW_LANG);
      expect(after2.source).toBe('project');
      // 落盘实证:<root>/.sunshinex/settings.json 含 language 新值(PUT 结构化写目标)
      const onDisk = JSON.parse(fs.readFileSync(path.join(root, '.sunshinex', 'settings.json'), 'utf8')) as Record<string, unknown>;
      expect(onDisk.language).toBe(NEW_LANG);
      await d2.stop();
      d2 = undefined;
    } finally {
      unmount?.();
      await d1?.stop();
      await d2?.stop();
      if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
      else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      if (prevUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = prevUserProfile;
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

describe('G8c 场景②:MCP 探测失败态 + 智能体增删改——bad 卡测试连接错误行内;e2e-agent 新增/删除;返回 Chat', () => {
  it('预造 mcp.json bad → 设置态 MCP 面 bad 卡 → 测试连接 ok:false 错误行内 → 智能体面新增/删除 e2e-agent → 返回会话态 Chat 在场', async () => {
    const env = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"设置场景无需模型轮"}']));
    try {
      // 预造项目级 mcp.json(建会话前写盘):bad = stdio 命令缺席 → 探测失败态的确定性现场
      fs.mkdirSync(path.join(env.root, '.sunshinex'), { recursive: true });
      fs.writeFileSync(
        path.join(env.root, '.sunshinex', 'mcp.json'),
        JSON.stringify({ mcpServers: { bad: { name: 'bad', command: 'definitely-missing-xyz' } } }),
        'utf8',
      );
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话(项目 root,DirPicker 流)→ chat → 设置态(底栏设置钮,settingsRoot=root)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      fireEvent.click(screen.getByRole('button', { name: 'open settings' }));

      // —— MCP 面(导航项):bad 卡在场(两级清单读 <root>/.sunshinex/mcp.json;命令行示出)——
      // 2026-11-14 设置导航分层后 MCP 归高级组;2026-11-17 本文件整文件已装配开发者模式(beforeEach),
      // 此处不再点开关(再点一次=关掉,导航反而不渲染)——只等导航项落定
      await waitFor(() => expect(screen.getByRole('button', { name: 'MCP' })).toBeDefined(), { timeout: 5_000 });
      fireEvent.click(screen.getByRole('button', { name: 'MCP' }));
      await screen.findByLabelText('settings pane MCP', {}, { timeout: 5_000 });
      // MCP 面 2026-10-28 T21 骨架重构:ResourceCard(.sx-rc,title=服务端名);命令行落 details 内 meta
      await waitFor(() => expect(container.querySelector('.sx-rc .sx-rc-title')?.textContent).toBe('bad'), { timeout: 5_000 });
      expect(container.querySelector('.sx-rc')?.textContent).toContain('definitely-missing-xyz');

      // —— 「测试连接」→ probe 真探测(spawn 缺席命令)→ ok:false → 卡内错误行(daemon.test
      //    ghost 同口径:connection failed 前缀/ENOENT/spawn 任一即可——平台 spawn 报文差异容差)——
      fireEvent.click(screen.getByRole('button', { name: /^(?:Test connection|测试连接) bad$/ }));
      await waitFor(
        () =>
          expect(container.querySelector('.sx-rc .home-error')?.textContent ?? '').toMatch(
            /connection failed \(bad\)|ENOENT|spawn|not found in merged manifest/i,
          ),
        { timeout: 15_000 },
      );

      // —— 智能体面(导航项):「+ 新增」→ 弹窗 id/name(写作用域=壳 scope,project 缺省)→ 保存 →
      //    卡片清单含 E2E（.sx-rc title=name；id 落操作按钮 aria 面）——
      fireEvent.click(screen.getByRole('button', { name: bi('Agents', '智能体') }));
      await screen.findByLabelText('settings pane agents', {}, { timeout: 5_000 });
      fireEvent.click(screen.getByRole('button', { name: bi('+ New', '+ 新增') }));
      await screen.findByLabelText('agent id', {}, { timeout: 5_000 });
      fireEvent.change(screen.getByLabelText('agent id'), { target: { value: 'e2e-agent' } });
      fireEvent.change(screen.getByLabelText('agent name'), { target: { value: 'E2E' } });
      fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
      await waitFor(() => expect(container.querySelector('.sx-rc .sx-rc-title')?.textContent).toBe('E2E'), { timeout: 10_000 });
      expect(screen.getByRole('button', { name: /^(?:Delete|删除) e2e-agent\((?:Project|项目)\)$/ })).toBeDefined(); // id 落操作按钮 aria 面

      // —— 删除(两段式确认原地两击;op:delete)→ 清单空(「无自定义智能体。」空态回归)——
      fireEvent.click(screen.getByRole('button', { name: /^(?:Delete|删除) e2e-agent\((?:Project|项目)\)$/ }));
      fireEvent.click(screen.getByRole('button', { name: /^(?:Delete|删除) e2e-agent\((?:Project|项目)\)$/ }));
      await waitFor(
        () => {
          expect(screen.getByText(bi('No custom agents.', '无自定义智能体。'))).toBeDefined();
          expect(container.querySelector('.sx-rc-list')?.textContent ?? '').not.toContain('e2e-agent');
        },
        { timeout: 10_000 },
      );

      // —— 「返回」回会话态:Chat 重挂在场(输入面/连接态如常)——
      fireEvent.click(screen.getByRole('button', { name: 'back to sessions' }));
      await waitFor(() => expect(screen.getByLabelText('message input')).toBeDefined(), { timeout: 10_000 });
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 90_000);
});

/* ============================================================
 * G8d-T6 e2e 收官两新场景(场景A 重写见上 G8a-T6 位——path 钮主通道 Diff 标签):
 * 场景B——Agents 标签 live 卡:既有 taskboard 卡片流(CARDS 同款)跑出委派,board
 * P1 fork 路径(executeOne → runner.runSubagent label=task-<id>)子 Reactor 事件经
 * tagger 打 payload.subagent 标签(harness/subagent.ts L537;daemon 会话泵零过滤广播)
 * → App onEvent 另轨 applyAgentEvent 归约(不投 chat,与标签开关无关)→ +菜单开
 * Agents 标签 → 卡在场(label/终态文案)+ 点卡头 mini 转录折叠展开(末位 done 牌
 * token 逐字符流 = 行面)。
 * 场景C——Web 标签:+菜单裸开(空态引导)→ url 输入(localhost——真外站零拉取;
 * jsdom 不渲染 iframe 内容,断言框架属性面)回车 → iframe title=active/sandbox 四值
 * → 外开钮 window.open stub 断言实参(_blank + noopener 隔离 opener)→ 刷新 nonce
 * bump 入 iframe key 强制重挂(新 DOM 节点)。
 * ============================================================ */

describe('G8d-T6 场景B(Agents live 卡·标签聚合):CARDS fork 子智能体事件聚合 → 开标签 → 卡在场 + mini 转录展开', () => {
  it('提交 CARDS → done 收束 → +菜单开 Agents 标签 → 任务卡(label/完成)+ 点卡转录行在场 → 再点收起', async () => {
    const env = await startDaemon(new BoardCardsAdapter());
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话 → chat(默认「任务」标签活动;Agents 聚合是 App 态另轨,不依赖标签在场)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });

      // —— 板面全链:提交 → 队友认领派发 → 主链 done 收束 ——
      const input = screen.getByLabelText('message input');
      await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false), { timeout: 5_000 });
      fireEvent.change(input, { target: { value: 'run demo' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(
        () => expect(container.querySelector('.entry-assistant')?.textContent).toContain('all done'),
        { timeout: 15_000 },
      );

      // —— +菜单开任务板标签(agents 页签 id,G14.174 重定位;session 节,每会话单例):开且活动 ——
      await expandPanel();
      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      await screen.findByRole('menu', { name: 'new tab types' }, { timeout: 5_000 });
      revealHiddenMenuItems();
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Agent teams', '智能体团队') }));
      await waitFor(() => expect(tabsByTitle(container, bi('Agent teams', '智能体团队')).length).toBe(1), { timeout: 5_000 });
      expect(tabsByTitle(container, bi('Agent teams', '智能体团队'))[0]!.className).toContain('active');
      await waitFor(() => expect(container.querySelector('.sx-tabbody .taskboard-cards')).not.toBeNull(), { timeout: 5_000 }); // 任务板页签体挂载(lazy 轮询判据,同 G8a 归因)

      // —— 委派投影(G14.213 任务板重构:旧板 .delegation-main 行退役):fork 委派落任务行内
      //    执行子智能体徽标(agentOfTask 按委派标签命中)——板 id 不透明方言,行名正则定位+id 捕获
      await waitFor(() => expect(screen.getByRole('button', { name: /\[success\] Demo$/ })).toBeDefined(), { timeout: 10_000 });
      expect(container.querySelector('.tb-team-name')?.textContent).toBe(E2E_TEAM_NAME);
      const demoRow = screen.getByRole('button', { name: /\[success\] Demo$/ });
      const taskId = (demoRow.getAttribute('aria-label') ?? demoRow.textContent ?? '').split(' ')[0]!;
      expect(container.querySelector(`[data-task-id="${taskId}"]`)).not.toBeNull();

      // —— 点任务行开只读转录页(行内 onOpenAgent 跳转,辅助对话式单独打开无输入框):转录行含终稿全文 ——
      fireEvent.click(demoRow);
      await waitFor(() => expect(container.querySelector('.sx-tabbody .sx-agent-page')).not.toBeNull(), { timeout: 20_000 }); // 同上:负载下懒挂载放宽
      expect(container.querySelector('.sx-agent-thread')?.textContent).toContain('all done');
      expect(container.querySelector('.sx-agent-page textarea')).toBeNull(); // 只读:无输入面
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

describe('G8d-T6 场景C:Web 标签——+菜单裸开 → url 输入 localhost → webview(src)/外开 stub(M1 融合档)', () => {
  it('建会话 → +菜单「Web」→ 标签开且活动 → 空态引导 → url 输入回车 → webview(src)→ 外开 window.open 实参 → 刷新节点不换', async () => {
    const env = await startDaemon(new ScriptedAdapter(['{"done":true,"reply":"web 场景无需模型轮"}']));
    const TARGET = 'http://localhost:8123/'; // localhost 目标(真外站零拉取;含 :// 不补 scheme)
    try {
      vi.stubEnv('VITE_SERVE_URL', `http://127.0.0.1:${env.port}`);
      const { container } = render(createElement(App));
      await waitFor(() => expect(screen.getByRole('button', { name: 'add workspace' })).toBeDefined(), { timeout: 10_000 }); // 连接点退役:以 home 就绪信号代之

      // —— 建会话(标签条需会话在场才可用)→ +菜单「浏览器」裸开档(G14.2xx 浏览器原生化:裸开档 title=浏览器)——
            Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => env.root } });
      await addWorkspaceViaDialog();
    await waitFor(() => expect(screen.getByText((c) => c.includes('root'), { selector: '.choose-project-bar span' })).toBeDefined(), { timeout: 5_000 });
    const goalInput = screen.getByLabelText('welcome goal');
    fireEvent.change(goalInput, { target: { value: '新的任务' } });
    fireEvent.keyDown(goalInput, { key: 'Enter' });
      await waitFor(() => expect(screen.getByText(/./, { selector: '.chat-title-text' })).toBeDefined(), { timeout: 5_000 });
      await expandPanel();
      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      await screen.findByRole('menu', { name: 'new tab types' }, { timeout: 5_000 });
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Browser', '浏览器') }));
      await waitFor(() => expect(tabsByTitle(container, bi('Browser', '浏览器')).length).toBe(1), { timeout: 5_000 });
      expect(tabsByTitle(container, bi('Browser', '浏览器'))[0]!.className).toContain('active');

      // —— 裸开档空态:引导文案 + url 输入在场(占位符锚)——
      await waitFor(() => expect(container.querySelector('.sx-web-empty')).not.toBeNull(), { timeout: 5_000 }); // lazy 标签体 chunk 解析
      const urlInput = screen.getByLabelText('web url input');
      expect(urlInput.getAttribute('placeholder')).toMatch(/网址|URL/); // G14.6 Simple Browser 占位(双语)
      fireEvent.change(urlInput, { target: { value: TARGET } });
      fireEvent.keyDown(urlInput, { key: 'Enter' });

      // —— webview 落定(M1 融合:真实嵌入页面,src 原样;jsdom 下为未知自定义元素)——
      const wv1 = container.querySelector('webview');
      expect(wv1?.getAttribute('src')).toBe(TARGET);
      expect(container.querySelector('.sx-web-empty')).toBeNull();
      // jsdom 无 Electron webview API:reload 平台方法由测试桩承载(原生刷新语义,见下方刷新步)
      const reloadSpy = vi.fn();
      if (wv1) (wv1 as HTMLElement & { reload: () => void }).reload = reloadSpy;

      // —— 外开钮:window.open stub(jsdom noop)→ 点击断言实参(_blank + noopener 隔离 opener)——
      // (2026-10-31 起外开入口在 ⋯ 更多操作菜单内)
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      fireEvent.click(screen.getByRole('button', { name: bi('More actions', '更多操作') }));
      fireEvent.click(screen.getByRole('menuitem', { name: bi('Open in system browser', '在默认浏览器中打开') }));
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith(TARGET, '_blank', 'noopener,noreferrer');
      openSpy.mockRestore();

      // —— 刷新(builtin webview 档):原生 reload 语义,节点不重挂 src 不变 ——
      const before = container.querySelector('webview');
      fireEvent.click(screen.getByRole('button', { name: bi('Reload', '刷新') }));
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      const after = container.querySelector('webview');
      expect(after).toBe(before);
      expect(after?.getAttribute('src')).toBe(TARGET);
    } finally {
      await env.stop();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  }, 45_000);
});

/** G14.2xx 断线重连 resilience(真 daemon 全链):create_agent_team_task run 落档(board/delegation 影子行随泵
 *  入 journal)→ 停第一 daemon → journal 数据迁入新 projects 根(等价真实迁移)→ 新 daemon 同 root
 *  起服 → newSession+attach 两步 → snapshot.board 含 t1 且委派在场——重启后板面/委派不再空。 */
describe('G14.2xx daemon 重启+attach → 板面/委派影子回种', () => {
  it('run 收束落档 → 重启(数据迁移)→ attach → snapshot.board 回种任务、delegations 非空', async () => {
    vi.stubGlobal('WebSocket', NodeWebSocket);
    const mkPost = (base: string) => async (p: string, body: unknown): Promise<Record<string, unknown>> =>
      (await (await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as Record<string, unknown>;
    // —— 第一 daemon:板面全链(建队→队友→任务 → 认领收束)——
    const fx = await startDaemon(new BoardCardsAdapter());
    const base = `http://127.0.0.1:${fx.port}`;
    const post = mkPost(base);
    try {
      const ns = (await post('/session/new', { root: fx.root })) as { sessionId: string };
      await post(`/session/${ns.sessionId}/submit`, { goal: 'create demo task' });
      // 收敛判据=快照 idle 且板面已见任务(提交后 run 起跑有窗:种子态即 idle,只等 idle 会在
      // 起跑前竞态通过——create_agent_team_task 落板是「run 真跑过」的实证,再等 idle 才是收束)
      await waitFor(
        async () => {
          const snap = (await (await fetch(`${base}/session/${ns.sessionId}/snapshot`)).json()) as {
            status?: string;
            board?: { tasks?: Record<string, unknown> };
          };
          return snap.status === 'idle' && Object.keys(snap.board?.tasks ?? {}).length > 0;
        },
        { timeout: 20_000 },
      );
      const journals = (await (await fetch(`${base}/sessions?root=${encodeURIComponent(fx.root)}`)).json()) as Array<{ id: string }>;
      const journalId = journals[0]!.id;
      const slug = fs.readdirSync(fx.projects).filter((n) => fs.existsSync(path.join(fx.projects, n, 'data')))[0]!;
      // 迁移前等档:内存板面随事件即时可见,journal 落盘有滞后窗——以磁盘出现 board 行为迁移前提
      // (否则拷贝截在出生写,attach 回种恒空——本用例注释的「旧 daemon 此处恒空」假象来源)
      const srcFile = path.join(fx.projects, slug, 'data', 'sessions', `${journalId}.jsonl`);
      await waitFor(() => expect(fs.readFileSync(srcFile, 'utf8')).toContain('"t":"board"'), { timeout: 10_000 });
      const carried = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-g35-e2e2-'));
      const projects2 = path.join(carried, 'projects');
      fs.mkdirSync(projects2, { recursive: true });
      fs.cpSync(path.join(fx.projects, slug), path.join(projects2, slug), { recursive: true });
      await fx.stop();
      // —— 第二 daemon:同 root、迁移后的注册表数据——
      fs.mkdirSync(fx.root, { recursive: true }); // fx.stop 清了 tmp1:root 目录重建(同路径=同 slug,journal 可寻址)
      const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
      process.env.SUNSHINEX_PROJECTS_DIR = projects2;
      // fx.stop 已还原 HOME——第二 daemon 窗口重新隔离(fx 同款 tmp/home),attach 写指针不落真实家目录
      const prevHome2 = process.env.HOME;
      const prevUserProfile2 = process.env.USERPROFILE;
      const home2 = path.join(carried, 'home');
      fs.mkdirSync(home2, { recursive: true });
      process.env.HOME = home2;
      process.env.USERPROFILE = home2;
      const daemon2 = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"attach 后答复"}']) });
      const s2 = await daemon2.start({ port: 0 });
      try {
        const post2 = mkPost(`http://127.0.0.1:${s2.port}`);
        const ns2 = (await post2('/session/new', { root: fx.root })) as { sessionId: string };
        const at = await post2(`/session/${ns2.sessionId}/attach`, { journalId });
        expect(at.error).toBeUndefined();
        const snap = (await (await fetch(`http://127.0.0.1:${s2.port}/session/${ns2.sessionId}/snapshot`)).json()) as {
          board?: { tasks?: Record<string, unknown> };
          delegations?: unknown[];
        };
        expect(Object.keys(snap.board?.tasks ?? {}).length).toBeGreaterThan(0); // 板面回种(旧 daemon 此处恒空)
        expect((snap.delegations ?? []).length).toBeGreaterThan(0); // 委派回种
      } finally {
        await s2.close();
        if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
        else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
        if (prevHome2 === undefined) delete process.env.HOME;
        else process.env.HOME = prevHome2;
        if (prevUserProfile2 === undefined) delete process.env.USERPROFILE;
        else process.env.USERPROFILE = prevUserProfile2;
        fs.rmSync(carried, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    } finally {
      vi.unstubAllGlobals();
    }
  }, 40_000);
});
