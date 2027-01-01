import { describe, it, expect } from 'vitest';
import { NEWTAB_RECENT_LIMIT, buildNewTabGroups, collectRecentArtifacts, collectRecentFiles, collectRecentWeb, newTabTypeVisible } from './newtab-catalog';
import type { ArtifactRow } from '../artifacts';
import type { ClosedTab, TabInstance } from './tab-state';

const tab = (uid: string, type: TabInstance['type'], params: TabInstance['params'], createdAt: number): TabInstance => ({ uid, type, params, createdAt });
const closed = (type: ClosedTab['type'], params: ClosedTab['params'], closedAt: number): ClosedTab => ({ type, params, closedAt, createdAt: closedAt });
const allVisibleIds = (isWelcome: boolean, dev = false, hidden?: ReadonlySet<string>): string[] =>
  buildNewTabGroups({ isWelcome, dev, hiddenTabIds: hidden }, (id) => id).flatMap((g) => g.items.map((i) => i.id));

describe('newtab-catalog 类型分组/可见性', () => {
  it('普通会话全量平铺、按作用分组(常用/审查与规划/智能体与后台/记忆与学习/工具)', () => {
    const groups = buildNewTabGroups({ isWelcome: false, dev: false }, (id) => id);
    expect(groups.map((g) => g.id)).toEqual(['common', 'review', 'agents', 'memory', 'tools']);
    expect(groups.map((g) => g.title)).toEqual(['Common', 'Review & planning', 'Agents & background', 'Memory & learning', 'Tools']);
    expect(groups.flatMap((g) => g.items.map((i) => i.id))).toEqual([
      'artifacts', 'tasks', 'sidechat', 'web', 'diff', 'goal', 'plans', 'agents', 'bgtasks', 'subagents', 'memory', 'learned', 'terminal',
    ]);
    for (const item of groups.flatMap((g) => g.items)) expect(item.description.length).toBeGreaterThan(0);
  });

  it('欢迎页只留能落地的:浏览器恒可、终端仅开发者;会话绑定类型隐藏且空组不出现', () => {
    expect(allVisibleIds(true, false)).toEqual(['web']);
    expect(allVisibleIds(true, true)).toEqual(['web', 'terminal']);
    expect(buildNewTabGroups({ isWelcome: true, dev: false }, (id) => id).map((g) => g.id)).toEqual(['common']);
    expect(newTabTypeVisible('tasks', { isWelcome: true, dev: true })).toBe(false);
    expect(newTabTypeVisible('terminal', { isWelcome: true, dev: false })).toBe(false);
  });

  it('hiddenTabIds 门禁(agentTeams 关→藏 agents)', () => {
    expect(allVisibleIds(false, false, new Set(['agents']))).not.toContain('agents');
    expect(allVisibleIds(false, false, new Set(['agents']))).toContain('subagents'); // 只藏单类
  });
});

describe('newtab-catalog 最近网页/文件(数量上限/去重/倒序)', () => {
  it('网页:打开中+最近关闭合并,按时刻倒序、url 归一判重、空 url 忽略、上限 NEWTAB_RECENT_LIMIT', () => {
    const tabs = [
      tab('web:https://a.dev', 'web', { url: 'a.dev', pageTitle: 'A' }, 300),
      tab('web:https://dup.dev', 'web', { url: 'https://dup.dev/' }, 250),
      tab('web:', 'web', {}, 240),
      tab('file:x', 'file', { path: '/w/x.ts' }, 230),
    ];
    const closedTabs = [
      closed('web', { url: 'https://dup.dev/', pageTitle: 'DUP' }, 400), // 同归一 url 胜在更新,保留新标题
      closed('web', { url: 'https://b.dev', pageIcon: 'https://b.dev/f.ico' }, 200),
    ];
    const out = collectRecentWeb(tabs, closedTabs);
    expect(out.map((w) => w.url)).toEqual(['https://dup.dev/', 'https://a.dev', 'https://b.dev']);
    expect(out[0]!.title).toBe('DUP');
    expect(out[1]!.title).toBe('A');
    expect(out[2]!.icon).toBe('https://b.dev/f.ico');

    // 上限:开 6 个不同网页只取最近 NEWTAB_RECENT_LIMIT 条
    const many = Array.from({ length: 6 }, (_, i) => tab(`web:w${i}`, 'web', { url: `https://w${i}.dev` }, i));
    const capped = collectRecentWeb(many, []);
    expect(NEWTAB_RECENT_LIMIT).toBe(4);
    expect(capped).toHaveLength(NEWTAB_RECENT_LIMIT);
    expect(capped[0]!.url).toBe('https://w5.dev'); // 最新在前
  });

  it('文件:路径分隔归一判重、标题取文件名、按时刻倒序、上限', () => {
    const tabs = [
      tab('file:a', 'file', { path: 'C:\\w\\src\\a.ts' }, 300),
      tab('file:b', 'file', { path: 'C:/w/src/b.ts' }, 200),
      tab('file:c', 'file', { path: '' }, 100),
      tab('web:x', 'web', { url: 'x.dev' }, 100),
    ];
    const closedTabs = [closed('file', { path: 'C:/w/src/a.ts' }, 400)];
    const out = collectRecentFiles(tabs, closedTabs);
    expect(out.map((f) => f.path)).toEqual(['C:/w/src/a.ts', 'C:/w/src/b.ts']);
    expect(out.map((f) => f.title)).toEqual(['a.ts', 'b.ts']);

    const many = Array.from({ length: 6 }, (_, i) => tab(`file:${i}`, 'file', { path: `/w/f${i}.ts` }, i));
    const capped = collectRecentFiles(many, []);
    expect(capped).toHaveLength(NEWTAB_RECENT_LIMIT);
    expect(capped[0]!.title).toBe('f5.ts');
  });
});

describe('newtab-catalog 最近产物(去重/上限/顺序保持)', () => {
  it('会话产物库输入保持最新在前的顺序,按 artifactKey 去重,上限 NEWTAB_RECENT_LIMIT', () => {
    const rows: ArtifactRow[] = [
      { kind: 'file', path: 'out/a.md', source: 'tool', runSeq: 5 },
      { kind: 'url', url: 'https://x.test', source: 'tool', runSeq: 4 },
      { kind: 'file', path: 'out/a.md', source: 'tool', title: 'dup', runSeq: 3 },
      { kind: 'command', command: 'npm test', source: 'tool', runSeq: 2 },
      { kind: 'file', path: 'out/b.txt', source: 'tool', runSeq: 1 },
      { kind: 'file', path: 'out/c.txt', source: 'tool', runSeq: 1 },
    ];
    const out = collectRecentArtifacts(rows);
    expect(out).toHaveLength(NEWTAB_RECENT_LIMIT);
    expect(out.map((a) => (a.kind === 'file' ? a.path : a.kind === 'url' ? a.url : a.command))).toEqual([
      'out/a.md', 'https://x.test', 'npm test', 'out/b.txt',
    ]);
    expect(out[0]).toMatchObject({ kind: 'file', path: 'out/a.md' });
  });
});
