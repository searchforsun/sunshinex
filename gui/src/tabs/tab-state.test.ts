import { describe, it, expect } from 'vitest';
import {
  emptyTabSession, ensureSession, openTab, closeTab, cycleTab, replaceTab, parseTabSession,
  setCollapsed, setWidth, DEFAULT_TAB_WIDTH, disambiguateTabTitles, reopenClosed, rewindSeat, adoptStaleSeats, stripTabType, type SingletonProbe,
} from './tab-state';

/** 判重/单例探针(T3 registry 提供真实现;此处 stub 同口径:file 按 path,tasks 单例) */
const probe: SingletonProbe = {
  isSingleton: (t) => t === 'tasks',
  resolveKey: (t, p) => (t === 'file' ? p.path ?? '' : t === 'web' ? p.url ?? '' : ''),
};

describe('tab-state 纯逻辑(spec §1 标签模型)', () => {
  it('ensureSession:新会话零标签空态且默认折叠(G14.27/38);已有会话原样', () => {
    const s = ensureSession({}, 's1', probe);
    expect(s.s1.tabs).toEqual([]);
    expect(s.s1.activeUid).toBeNull();
    expect(s.s1.collapsed).toBe(true);
    const again = ensureSession(s, 's1', probe);
    expect(again).toBe(s); // 引用相等=未动
  });

  it('openTab:file 按 path 判重——重开同 path 聚焦不重复', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    s = openTab(s, 's1', 'file', { path: 'b.ts' }, probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    expect(s.s1.tabs).toHaveLength(2); // a + b
    expect(s.s1.activeUid).toBe('file:a.ts');
  });

  it('openTab:单例类型(tasks)重开=聚焦既有', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    s = openTab(s, 's1', 'tasks', {}, probe);
    expect(s.s1.tabs).toHaveLength(2);
    expect(s.s1.activeUid).toBe('tasks:');
  });

  it('openTab:无参非单例(terminal)每次新开一页', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'terminal', {}, { ...probe, isSingleton: () => false, resolveKey: (t, p) => (t === 'file' ? p.path ?? '' : t === 'terminal' ? `n${s.s1.tabs.length}` : '') });
    expect(s.s1.tabs.filter((t) => t.type === 'terminal')).toHaveLength(1); // 探针给序号判重,此处验证追加行为
  });

  it('closeTab:关活动标签→右侧邻标承继;清空→null', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    s = openTab(s, 's1', 'file', { path: 'b.ts' }, probe);
    s = closeTab(s, 's1', 'file:b.ts');       // 关活动(b)→右无→左承继(a)
    expect(s.s1.activeUid).toBe('file:a.ts');
    s = closeTab(s, 's1', 'file:a.ts');
    s = closeTab(s, 's1', 'tasks:');
    expect(s.s1.tabs).toHaveLength(0);
    expect(s.s1.activeUid).toBeNull();
  });

  it('cycleTab:±1 环回;单标签不动', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    expect(cycleTab(s, 's1', 1).s1.activeUid).toBe('file:a.ts');         // 仅一页:环回自身
    expect(cycleTab(cycleTab(s, 's1', 1), 's1', -1).s1.activeUid).toBe('file:a.ts'); // 链式:去而复返
  });

  it('标签态每会话独立', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    const s2 = ensureSession(s, 's2', probe);
    expect(s2.s2.tabs).toEqual([]);
    expect(s2.s1.tabs).toHaveLength(1); // s1 未被 s2 操作扰动
  });

  it('setWidth 只钳最小 296(2026-10-24 用户裁定 440→240→208→296:终值=主对话最小宽 320−24),无最大宽;setCollapsed 切换', () => {
    const s = ensureSession({}, 's1', probe);
    expect(setWidth(s, 's1', 99).s1.width).toBe(296);
    expect(setWidth(s, 's1', 999).s1.width).toBe(999);
    expect(setWidth(s, 's1', 500).s1.width).toBe(500);
    expect(setCollapsed(s, 's1', true).s1.collapsed).toBe(true);
  });

  it('座缺席落座(2026-10-28 欢迎页侧栏打不开根修):草稿座恒不在 tabStates,开关/拖宽须以空态落座;已对齐值仍原引用', () => {
    const s: import('./tab-state').TabStates = {};
    const opened = setCollapsed(s, '@welcome', false);
    expect(opened['@welcome']!.collapsed).toBe(false);
    const widened = setWidth(opened, '@welcome', 520);
    expect(widened['@welcome']!.width).toBe(520);
    expect(setCollapsed(opened, '@welcome', false)).toBe(opened); // 未动即未变
    expect(setWidth(widened, '@welcome', 520)).toBe(widened);
  });

  it('emptyTabSession 缺省面', () => {
    const e = emptyTabSession();
    expect(e.tabs).toHaveLength(0);
    expect(e.activeUid).toBeNull();
    expect(e.collapsed).toBe(true); // G14.38:零标签新会话缺省折叠(右栏不自动打开)
    expect(e.width).toBe(DEFAULT_TAB_WIDTH);
  });

  it('disambiguateTabTitles:同名 file 标签显最小区分相对路径,无撞名保原题,非 file 不入表', () => {
    // 用户回归锚:两个 util.ts → a/util.ts、b/util.ts(chrome 同位逐级上溯)
    const s1 = openTab(openTab(ensureSession({}, 's1', probe), 's1', 'file', { path: 'src/a/util.ts' }, probe), 's1', 'file', { path: 'src/b/util.ts' }, probe);
    expect(disambiguateTabTitles(s1.s1.tabs).get(s1.s1.tabs[0]!.uid)).toBe('a/util.ts');
    expect(disambiguateTabTitles(s1.s1.tabs).get(s1.s1.tabs[1]!.uid)).toBe('b/util.ts');
    // 中间层也撞名:再上溯一层才区分(p/g.ts 撞 → x/p/g.ts、y/p/g.ts;q/g.ts 第二层即唯一)
    const paths = ['x/p/g.ts', 'y/p/g.ts', 'x/q/g.ts'];
    let s2 = ensureSession({}, 's2', probe);
    for (const p of paths) s2 = openTab(s2, 's2', 'file', { path: p }, probe);
    const labels = disambiguateTabTitles(s2.s2.tabs);
    expect(labels.get(s2.s2.tabs[0]!.uid)).toBe('x/p/g.ts');
    expect(labels.get(s2.s2.tabs[1]!.uid)).toBe('y/p/g.ts');
    expect(labels.get(s2.s2.tabs[2]!.uid)).toBe('q/g.ts');
    // 无撞名保原题;非 file 标签(tasks 单例)不进表
    let s3 = ensureSession({}, 's3', probe);
    s3 = openTab(openTab(s3, 's3', 'file', { path: 'README.md' }, probe), 's3', 'tasks', {}, probe);
    const labels3 = disambiguateTabTitles(s3.s3.tabs);
    expect(labels3.get(s3.s3.tabs[0]!.uid)).toBe('README.md');
    expect(labels3.has(s3.s3.tabs[1]!.uid)).toBe(false);
  });

  it('stripTabType:跨会话剔除指定类型开席+recentClosed;活动位承继;无变化原引用', () => {
    const agentsProbe: SingletonProbe = {
      isSingleton: (t) => t === 'tasks' || t === 'agents',
      resolveKey: (t, p) => (t === 'file' ? p.path ?? '' : ''),
    };
    let s = ensureSession({}, 's1', agentsProbe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, agentsProbe);
    s = openTab(s, 's1', 'agents', {}, agentsProbe);
    s = openTab(s, 's1', 'tasks', {}, agentsProbe);
    expect(s.s1.activeUid).toBe('tasks:');
    s = closeTab(s, 's1', 'agents:'); // 进 recentClosed
    expect(s.s1.recentClosed.some((c) => c.type === 'agents')).toBe(true);
    s = openTab(s, 's1', 'agents', {}, agentsProbe); // 再开并置活动
    expect(s.s1.activeUid).toBe('agents:');
    const stripped = stripTabType(s, 'agents');
    expect(stripped.s1.tabs.map((t) => t.type)).toEqual(['file', 'tasks']);
    expect(stripped.s1.activeUid).toBe('file:a.ts'); // 活动被剔 → 首个剩余
    expect(stripped.s1.recentClosed.some((c) => c.type === 'agents')).toBe(false);
    expect(stripTabType(stripped, 'agents')).toBe(stripped); // 无变化原引用
  });

  it('G14.2xx 标签搜索数据面:openTab 落 createdAt;closeTab 压 recentClosed 头部(cap 50);reopenClosed 按索引重开随弹随消', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    expect(typeof s.s1.tabs[0]!.createdAt).toBe('number'); // 弹窗相对时间面
    s = openTab(s, 's1', 'file', { path: 'b.ts' }, probe);
    const uidB = s.s1.tabs[1]!.uid;
    s = closeTab(s, 's1', uidB);
    expect(s.s1.tabs).toHaveLength(1);
    expect(s.s1.recentClosed).toHaveLength(1); // 关闭即入历史(新者在前)
    expect(s.s1.recentClosed[0]!.params.path).toBe('b.ts');
    expect(typeof s.s1.recentClosed[0]!.closedAt).toBe('number');
    // 重开同文件 = 判重聚焦既有 a.ts?否——path 不同新开;记录随弹随消
    s = reopenClosed(s, 's1', 0, probe);
    expect(s.s1.recentClosed).toHaveLength(0);
    expect(s.s1.tabs.map((t) => t.params.path)).toContain('b.ts');
    // 索引越界 → 原引用返回
    expect(reopenClosed(s, 's1', 5, probe)).toBe(s);
    // cap 50:关 55 个只留最近 50 条
    let c = ensureSession({}, 'c', probe);
    for (let i = 0; i < 55; i += 1) {
      c = openTab(c, 'c', 'file', { path: `f${i}.ts` }, probe);
      c = closeTab(c, 'c', c.c.tabs[c.c.tabs.length - 1]!.uid);
    }
    expect(c.c.recentClosed).toHaveLength(50);
    expect(c.c.recentClosed[0]!.params.path).toBe('f54.ts'); // 新者在前
  });
});

describe('rewindSeat(回退换座)', () => {
  const tab = (uid: string, type: 'file' | 'diff' | 'web' | 'agent' | 'terminal' | 'tasks', createdAt: number, params = {}) => ({ uid, type, params, createdAt });
  const seat = {
    ...emptyTabSession(),
    tabs: [tab('old', 'file', 100), tab('legacy', 'web', 0), tab('late', 'diff', 300), tab('agent', 'agent', 300), tab('term', 'terminal', 300, { ptyId: 'p1' }), tab('board', 'tasks', 300)],
    activeUid: 'late',
    recentClosed: [{ type: 'file' as const, params: {}, closedAt: 400, createdAt: 300 }, { type: 'file' as const, params: {}, closedAt: 150, createdAt: 50 }],
  };

  it('丢回退点之后的内容型页签,旧档/工具面板/终端保留,终端剥 ptyId,旧座摘除', () => {
    const out = rewindSeat({ a: seat }, 'a', 'b', 200);
    expect(out.a).toBeUndefined();
    expect(out.b.tabs.map((t) => t.uid)).toEqual(['old', 'legacy', 'term', 'board']);
    expect(out.b.tabs.find((t) => t.uid === 'term')!.params.ptyId).toBeUndefined();
    expect(out.b.recentClosed).toHaveLength(1);
    expect(out.b.activeUid).toBe('board');
  });

  it('atTs 缺省不筛;活动页签幸存则不变;旧座缺席原样返回', () => {
    expect(rewindSeat({ a: seat }, 'a', 'b').b.tabs).toHaveLength(6);
    expect(rewindSeat({ a: { ...seat, activeUid: 'old' } }, 'a', 'b', 200).b.activeUid).toBe('old');
    const none = {};
    expect(rewindSeat(none, 'a', 'b', 1)).toBe(none);
  });
});


describe('adoptStaleSeats(同档换座收口)', () => {
  const tab = (uid: string) => ({ uid, type: 'web' as const, params: { url: `https://${uid}` }, createdAt: 1 });
  const seatWith = (...uids: string[]) => ({ ...emptyTabSession(), tabs: uids.map(tab), activeUid: uids[0] ?? null });

  it('新座空:旧座整座迁入并摘除;多个旧座只迁第一个有页签的,其余弃(常驻 webview 不再累积)', () => {
    const out = adoptStaleSeats({ r1: seatWith('a'), r2: seatWith('b'), r3: emptyTabSession() }, ['r1', 'r2'], 'r3');
    expect(Object.keys(out).sort()).toEqual(['r3']);
    expect(out.r3.tabs.map((t) => t.uid)).toEqual(['a']);
  });

  it('新座已有页签以新座为准;旧座缺席/仅自身 → 原引用返回', () => {
    const s = { r1: seatWith('a'), r2: seatWith('b') };
    expect(adoptStaleSeats(s, ['r1'], 'r2')).toEqual({ r2: s.r2 });
    expect(adoptStaleSeats(s, ['zz', 'r2'], 'r2')).toBe(s);
  });
});


describe('replaceTab(新标签页原地转换)', () => {
  it('原地同索引替换:保持页签条位置,类型/参数换成目标,新 uid 置活动', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, probe);
    s = openTab(s, 's1', 'newtab', {}, probe);
    s = openTab(s, 's1', 'tasks', {}, probe);
    expect(s.s1.tabs.map((t) => t.uid)).toEqual(['file:a.ts', 'newtab:', 'tasks:']);
    s = replaceTab(s, 's1', 'newtab:', 'web', { url: 'example.com' }, probe);
    expect(s.s1.tabs.map((t) => t.type)).toEqual(['file', 'web', 'tasks']);
    expect(s.s1.tabs[1]!.uid).toBe('web:example.com');
    expect(s.s1.tabs[1]!.params).toEqual({ url: 'example.com' });
    expect(s.s1.activeUid).toBe('web:example.com');
  });

  it('目标同判重键已存在:newtab 退场并聚焦既有,既有 params 刷新(openTab 同口径)', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'file', { path: 'a.ts', line: 1 }, probe);
    s = openTab(s, 's1', 'newtab', {}, probe);
    s = replaceTab(s, 's1', 'newtab:', 'file', { path: 'a.ts', line: 9 }, probe);
    expect(s.s1.tabs).toHaveLength(1);
    expect(s.s1.tabs[0]!.uid).toBe('file:a.ts');
    expect(s.s1.tabs[0]!.params.line).toBe(9);
    expect(s.s1.activeUid).toBe('file:a.ts');
  });

  it('目标单例已在席(tasks):newtab 退场聚焦既有;旧 uid 不在席退回 openTab 追加', () => {
    let s = ensureSession({}, 's1', probe);
    s = openTab(s, 's1', 'tasks', {}, probe);
    s = openTab(s, 's1', 'newtab', {}, probe);
    s = replaceTab(s, 's1', 'newtab:', 'tasks', {}, probe);
    expect(s.s1.tabs.map((t) => t.uid)).toEqual(['tasks:']);
    expect(s.s1.activeUid).toBe('tasks:');
    const missing = replaceTab(s, 's1', 'newtab:missing', 'web', { url: 'https://x.dev' }, probe);
    expect(missing.s1.tabs.map((t) => t.uid)).toEqual(['tasks:', 'web:https://x.dev']);
    expect(missing.s1.activeUid).toBe('web:https://x.dev');
  });

  it('盘档消毒保留 newtab 类型(重启后新标签页不丢)', () => {
    const parsed = parseTabSession({ v: 1, tabs: [{ uid: 'newtab:', type: 'newtab', params: {}, createdAt: 5 }], activeUid: 'newtab:', collapsed: false, width: 520, recentClosed: [] });
    expect(parsed?.tabs.map((t) => t.type)).toEqual(['newtab']);
  });
});
