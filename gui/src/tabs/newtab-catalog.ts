import { msg } from '../i18n';
import type { MessageKey } from '../i18n';
import { pathBasename } from '../ui-util';
import { artifactKey, type Artifact, type ArtifactRow } from '../artifacts';
import { normalizeWebUrl, webPageName } from './tab-meta';
import type { ClosedTab, TabInstance, TabParams, TabTypeId } from './tab-state';

/** 新标签页最近记录卡片每类最大数量(「有最大数量限制」——网页/文件各限 4 张) */
export const NEWTAB_RECENT_LIMIT = 4;

interface NewTabGroupDef {
  readonly id: string;
  readonly label: MessageKey;
  readonly ids: readonly TabTypeId[];
}

/** 新标签页页签类型分组(按作用分组;与旧「+」菜单分组同源意图,页内全量平铺不设「显示更多」) */
export const NEWTAB_GROUPS: readonly NewTabGroupDef[] = [
  { id: 'common', label: 'tabs.newtab.group.common', ids: ['artifacts', 'tasks', 'sidechat', 'web'] },
  { id: 'review', label: 'tabs.newtab.group.review', ids: ['diff', 'goal', 'plans'] },
  { id: 'agents', label: 'tabs.newtab.group.agents', ids: ['agents', 'bgtasks', 'subagents'] },
  { id: 'memory', label: 'tabs.newtab.group.memory', ids: ['memory', 'learned'] },
  { id: 'tools', label: 'tabs.newtab.group.tools', ids: ['terminal'] },
];

/** 每类页签的简短描述(「图标 名称 简短描述 打开」;语言随当前语言求值) */
export const NEWTAB_DESCRIPTIONS: Readonly<Partial<Record<TabTypeId, MessageKey>>> = {
  artifacts: 'tabs.newtab.desc.artifacts',
  tasks: 'tabs.newtab.desc.tasks',
  sidechat: 'tabs.newtab.desc.sidechat',
  web: 'tabs.newtab.desc.web',
  diff: 'tabs.newtab.desc.diff',
  goal: 'tabs.newtab.desc.goal',
  plans: 'tabs.newtab.desc.plans',
  agents: 'tabs.newtab.desc.agents',
  bgtasks: 'tabs.newtab.desc.bgtasks',
  subagents: 'tabs.newtab.desc.subagents',
  memory: 'tabs.newtab.desc.memory',
  learned: 'tabs.newtab.desc.learned',
  terminal: 'tabs.newtab.desc.terminal',
};

export interface NewTabTypeItem {
  readonly id: TabTypeId;
  readonly title: string;
  readonly description: string;
}

export interface NewTabGroupView {
  readonly id: string;
  readonly title: string;
  readonly items: readonly NewTabTypeItem[];
}

export interface NewTabVisibilityOpts {
  readonly isWelcome: boolean;
  readonly dev: boolean;
  readonly hiddenTabIds?: ReadonlySet<string>;
}

/** 新标签页类型可见性单点(纯函数):普通会话全量(受 hiddenTabIds 门禁,如 agentTeams 关→藏
 *  agents);欢迎页只留能落地的(浏览器恒可、终端仅开发者模式——会话绑定型页签草稿座不可用)。 */
export function newTabTypeVisible(id: TabTypeId, opts: NewTabVisibilityOpts): boolean {
  if (opts.hiddenTabIds?.has(id) === true) return false;
  if (opts.isWelcome) {
    if (id === 'web') return true;
    if (id === 'terminal') return opts.dev;
    return false;
  }
  return true;
}

/** 组装新标签页类型分组视图(空组不出现);titleOf 由调用方注入注册表标题(tabEntry(id).title({})) */
export function buildNewTabGroups(opts: NewTabVisibilityOpts, titleOf: (id: TabTypeId) => string): NewTabGroupView[] {
  const out: NewTabGroupView[] = [];
  for (const group of NEWTAB_GROUPS) {
    const items: NewTabTypeItem[] = [];
    for (const id of group.ids) {
      if (!newTabTypeVisible(id, opts)) continue;
      const desc = NEWTAB_DESCRIPTIONS[id];
      items.push({ id, title: titleOf(id), description: desc === undefined ? '' : msg(desc) });
    }
    if (items.length > 0) out.push({ id: group.id, title: msg(group.label), items });
  }
  return out;
}

export interface RecentWebItem {
  readonly url: string;
  readonly title: string;
  readonly icon?: string;
}

export interface RecentFileItem {
  readonly path: string;
  readonly title: string;
}

interface RawRecent {
  readonly type: TabTypeId;
  readonly params: TabParams;
  readonly ts: number;
}

/** 打开中页签 + 最近关闭历史拍平,按时刻倒序(打开签按开档时刻,关闭签按关闭时刻) */
function rawRecents(tabs: readonly TabInstance[], recentClosed: readonly ClosedTab[]): RawRecent[] {
  const rows: RawRecent[] = [];
  for (const tab of tabs) rows.push({ type: tab.type, params: tab.params, ts: tab.createdAt });
  for (const closed of recentClosed) rows.push({ type: closed.type, params: closed.params, ts: closed.closedAt > 0 ? closed.closedAt : closed.createdAt });
  return rows.sort((a, b) => b.ts - a.ts);
}

/** 最近打开的网页(打开中 + 最近关闭;url 归一判重;上限 NEWTAB_RECENT_LIMIT) */
export function collectRecentWeb(tabs: readonly TabInstance[], recentClosed: readonly ClosedTab[], limit = NEWTAB_RECENT_LIMIT): RecentWebItem[] {
  const seen = new Set<string>();
  const out: RecentWebItem[] = [];
  for (const row of rawRecents(tabs, recentClosed)) {
    if (out.length >= limit) break;
    if (row.type !== 'web') continue;
    const raw = row.params.url;
    if (raw === undefined || raw.trim() === '') continue;
    const url = normalizeWebUrl(raw);
    if (seen.has(url)) continue;
    seen.add(url);
    const title = row.params.pageTitle !== undefined && row.params.pageTitle !== '' ? row.params.pageTitle : webPageName(url);
    out.push({ url, title, ...(row.params.pageIcon !== undefined && row.params.pageIcon !== '' ? { icon: row.params.pageIcon } : {}) });
  }
  return out;
}

/** 最近打开的文件(打开中 + 最近关闭;路径分隔归一判重;上限 NEWTAB_RECENT_LIMIT) */
export function collectRecentFiles(tabs: readonly TabInstance[], recentClosed: readonly ClosedTab[], limit = NEWTAB_RECENT_LIMIT): RecentFileItem[] {
  const seen = new Set<string>();
  const out: RecentFileItem[] = [];
  for (const row of rawRecents(tabs, recentClosed)) {
    if (out.length >= limit) break;
    if (row.type !== 'file') continue;
    const path = row.params.path;
    if (path === undefined || path.trim() === '') continue;
    const key = path.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, title: pathBasename(path) });
  }
  return out;
}

/** 最近产物(会话产物库 GET /session/:id/artifacts 逆序输入;按 artifactKey 去重,上限 NEWTAB_RECENT_LIMIT) */
export function collectRecentArtifacts(rows: readonly ArtifactRow[], limit = NEWTAB_RECENT_LIMIT): Artifact[] {
  const seen = new Set<string>();
  const out: Artifact[] = [];
  for (const row of rows) {
    if (out.length >= limit) break;
    const key = artifactKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}
