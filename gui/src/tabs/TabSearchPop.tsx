import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search, X, FileText } from 'lucide-react';
import { msg } from '../i18n';
import { zoomScale } from '../ui-zoom';
import { FileIcon, hasFileTypeIcon } from '../file-icon';
import { TAB_ICONS, tabEntry } from './registry';
import { disambiguateTabTitles } from './tab-state';
import type { ClosedTab, TabInstance } from './tab-state';
import { SearchCatBar, SearchSectionHead, useSearchListNav } from '../search-kit';

/**
 * G14.2xx 标签搜索弹窗(chrome「搜索标签页」同位,用户裁定纵向形态):搜索框过滤 +
 * 「打开的标签页」(图标/消歧标题/相对时间/×关)+「最近关闭的标签页」(点击重开)。
 * 纯受控渲染件:开合与数据全部上抛(TabStrip 触发,App 持 recentClosed/reopen)。
 * 「所有搜索框下边可以置顶分类,搜索出来内容可以进行合理跳转」:
 * 搜索框下常驻 全部/打开的标签页/最近关闭 分类条,分组头吸顶;↑↓/Enter 直达(打开项切过去,
 * 最近关闭项重开)。
 */

type TabCat = 'all' | 'open' | 'closed';

interface OpenHit {
  readonly kind: 'open';
  readonly tab: TabInstance;
  readonly title: string;
}
interface ClosedHit {
  readonly kind: 'closed';
  readonly closed: ClosedTab;
  readonly index: number;
  readonly title: string;
}
type TabHit = OpenHit | ClosedHit;

interface TabSearchPopProps {
  readonly tabs: readonly TabInstance[];
  readonly activeUid: string | null;
  readonly recentClosed: readonly ClosedTab[];
  readonly onSelect: (uid: string) => void;
  readonly onCloseTab: (uid: string) => void;
  readonly onReopen: (index: number) => void;
  /** 收口(选单/Esc/外点)——TabStrip 据此落 searchOpen=false */
  readonly onDone: () => void;
}

/** 相对时间(chrome 同位):刚刚/N分/N小时/N天;无时刻(历史档)留空 */
function fmtAge(ts: number | undefined, now: number): string {
  if (ts === undefined || ts <= 0) return ''; // 0=盘档未知时刻:留空
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return msg('tabs.tabsearch.justNow');
  const m = Math.floor(s / 60);
  if (m < 60) return msg('tabs.tabsearch.ageMinutes', { m });
  const h = Math.floor(m / 60);
  if (h < 24) return msg('tabs.tabsearch.ageHours', { h });
  return msg('tabs.tabsearch.ageDays', { d: Math.floor(h / 24) });
}

export function TabSearchPop({ tabs, activeUid, recentClosed, onSelect, onCloseTab, onReopen, onDone }: TabSearchPopProps): JSX.Element {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<TabCat>('all');
  const [now, setNow] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  /**
   * 视口钳制(「搜索页面不要超过视口,对应缩窄」):浮层锚在右栏页签条左侧、
   * 向右展开,窄窗/右栏靠右时右缘越出视口被裁。按「视口右界 − 面板左缘」缩宽(常规宽 360,
   * 下限 220;可用宽不足时整体左移保读),高度取视口底与 70vh 的较小者;窗口/右栏尺寸变化重算。
   * 与分支弹层(use-branch fit)同口径:先清旧内联值再量,避免状态回环。
   */
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el === null) return;
    const fit = (): void => {
      el.style.width = '';
      el.style.maxHeight = '';
      el.style.translate = '';
      const b = el.getBoundingClientRect();
      if (b.width === 0) return; // jsdom/未布局:保持 CSS 缺省
      const pad = 8;
      const z = zoomScale(); // 视觉 px → 本地 px 归一(根 zoom 下 gBCR 是视觉值,样式宽是本地值)
      const leftBound = pad;
      const rightBound = window.innerWidth - pad;
      const leftLocal = b.left / z;
      const rightBoundLocal = rightBound / z;
      const available = rightBoundLocal - leftLocal;
      // 能装下常规宽就 360;否则缩到可用宽(下限 160,再窄则整体左移)
      let width = Math.min(360, Math.max(160, available));
      if (available < 160) width = Math.min(360, rightBoundLocal - pad / z);
      el.style.width = `${Math.round(width)}px`;
      const r = el.getBoundingClientRect(); // 宽度落定后重测右缘
      let dx = 0;
      if (r.right > rightBound) dx = rightBound - r.right;
      if (r.left + dx < leftBound) dx = leftBound - r.left;
      if (dx !== 0) el.style.translate = `${Math.round(dx / z)}px 0`;
      const availH = window.innerHeight - r.top - pad;
      if (availH > 0) el.style.maxHeight = `${Math.round(Math.max(160, Math.min(window.innerHeight * 0.7, availH)) / z)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(document.documentElement);
    const host = el.closest('.sx-sidebar');
    if (host !== null) ro?.observe(host);
    return () => {
      window.removeEventListener('resize', fit);
      ro?.disconnect();
    };
  }, []);
  // 挂载即聚焦搜索框;开席期 30s tick 刷新相对时间(刚刚→N分 不冻结)
  useEffect(() => {
    inputRef.current?.focus();
    const iv = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(iv);
  }, []);
  // 新标签页是选型入口而非实际内容页,不进标签搜索(打开/最近关闭两栏同滤)
  const openTabs = useMemo(() => tabs.filter((tab) => tab.type !== 'newtab'), [tabs]);
  const titles = useMemo(() => disambiguateTabTitles(openTabs), [openTabs]);
  const needle = q.trim().toLowerCase();
  const hit = (title: string): boolean => needle === '' || title.toLowerCase().includes(needle);
  const openRows: OpenHit[] = openTabs
    .map((tab) => ({ kind: 'open' as const, tab, title: titles.get(tab.uid) ?? tabEntry(tab.type).title(tab.params) }))
    .filter((r) => hit(r.title));
  const closedRows: ClosedHit[] = recentClosed
    .map((closed, index) => ({ kind: 'closed' as const, closed, index, title: tabEntry(closed.type).title(closed.params) }))
    .filter((r) => r.closed.type !== 'newtab' && hit(r.title));
  const showOpen = cat !== 'closed';
  const showClosed = cat !== 'open';
  const entries: TabHit[] = [...(showOpen ? openRows : []), ...(showClosed ? closedRows : [])];
  const pick = (index: number): void => {
    const entry = entries[index];
    if (entry === undefined) return;
    if (entry.kind === 'open') onSelect(entry.tab.uid);
    else onReopen(entry.index);
    onDone();
  };
  const nav = useSearchListNav<HTMLDivElement>({ count: entries.length, onPick: pick, resetKey: q + '|' + cat });
  const closedOffset = showOpen ? openRows.length : 0;
  const pickCat = (id: string): void => {
    setCat(id as TabCat);
    inputRef.current?.focus(); // 分类点击后回搜索框:方向键/Enter 连续可用
  };
  const iconOf = (type: TabInstance['type'], path: string | undefined): JSX.Element => {
    if (path !== undefined && hasFileTypeIcon(path)) return <FileIcon path={path} size={16} />;
    const Icon = TAB_ICONS[type] ?? FileText;
    return <Icon size={16} strokeWidth={1.75} />;
  };
  return (
    <div ref={rootRef} className="sx-tabsearch" role="dialog" aria-label={msg('tabs.strip.searchTabs')}>
      <div className="sx-tabsearch-head">
        <Search size={14} strokeWidth={1.75} aria-hidden="true" />
        <input
          ref={inputRef}
          value={q}
          placeholder={msg('tabs.tabsearch.searchPlaceholder')}
          aria-label={msg('tabs.strip.searchTabs')}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onDone();
              return;
            }
            nav.onKeyDown(e);
          }}
        />
      </div>
      <SearchCatBar
        cats={[
          { id: 'all', label: msg('common.field.all') },
          { id: 'open', label: msg('tabs.tabsearch.catOpen') },
          { id: 'closed', label: msg('tabs.tabsearch.catClosed') },
        ]}
        active={cat}
        onPick={pickCat}
      />
      <div className="sx-tabsearch-body">
        {showOpen && openRows.length > 0 && <SearchSectionHead label={msg('tabs.tabsearch.catOpen')} />}
        {showOpen && openRows.map(({ tab, title }, i) => (
          <div
            key={tab.uid}
            ref={i === nav.active ? nav.activeRef : undefined}
            role="button"
            tabIndex={0}
            className={`sx-tabsearch-row${tab.uid === activeUid ? ' active' : ''}${i === nav.active ? ' sx-kbd-active' : ''}`}
            onMouseEnter={() => nav.setActive(i)}
            onClick={() => pick(i)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') pick(i);
            }}
          >
            {iconOf(tab.type, tab.params.path)}
            <span className="sx-tabsearch-name" data-tip={title}>{title}</span>
            <span className="sx-tabsearch-time">{fmtAge(tab.createdAt, now)}</span>
            <span
              role="button"
              aria-label={`${msg('tabs.tabsearch.closeTab')} ${title}`}
              className="sx-tabsearch-close"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab(tab.uid);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.stopPropagation();
                  onCloseTab(tab.uid);
                }
              }}
            >
              <X size={14} strokeWidth={1.75} />
            </span>
          </div>
        ))}
        {showClosed && closedRows.length > 0 && <SearchSectionHead label={msg('tabs.tabsearch.closedHead')} />}
        {showClosed && closedRows.map(({ closed, index, title }, i) => {
          const idx = closedOffset + i;
          return (
            <div
              key={`${closed.closedAt}:${index}`}
              ref={idx === nav.active ? nav.activeRef : undefined}
              role="button"
              tabIndex={0}
              className={`sx-tabsearch-row${idx === nav.active ? ' sx-kbd-active' : ''}`}
              data-tip={title}
              onMouseEnter={() => nav.setActive(idx)}
              onClick={() => pick(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') pick(idx);
              }}
            >
              {iconOf(closed.type, closed.params.path)}
              <span className="sx-tabsearch-name">{title}</span>
              <span className="sx-tabsearch-time">{fmtAge(closed.closedAt, now)}</span>
            </div>
          );
        })}
        {entries.length === 0 && <div className="sx-tabsearch-empty">{msg('tabs.tabsearch.noMatches')}</div>}
      </div>
    </div>
  );
}
