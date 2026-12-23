import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, MutableRefObject } from 'react';
import { MessagesSquare, Search, X } from 'lucide-react';
import type { Connection } from '../../connection';
import type { SunxGroupSearchHit } from '../../connection-types';
import { t } from '../../i18n';
import { SunxIcon } from '../../sunx-icon';
import { SunxBoardTab } from '../../tabs/SunxBoardTab';
import { fmtTime } from './group-message-view';
import { MAIN_MIN_WIDTH } from '../../thread-width';
import { zoomScale } from '../../ui-zoom';
import { GROUP_SIDE_MIN_WIDTH } from '../../group-contract';

// D114 批5 拆分件（docs/TECH-DEBT-LOG.md D114；右侧双面板）：查询侧栏与 SUNX 面板自
// GroupChatPage.tsx 迁出——两面板自管态（宽度/查询词/命中列/聚焦定时器）与拖宽件、活滤去抖
// 随件走；宿主只传 conn/groupId 与跳转回调（开闭态仍宿主编排——右缘互斥与顶栏钮在页面）。

/** 侧栏拖宽（「拖动侧栏宽度要加回来」）：SUNX 面板与查询侧栏共用——
 *  复用 .sx-resizer 命中件与会话右栏同款拖拽语义（向左拖变宽/直写 --sb-w/松手落 React 态） */
function startPanelResize(e: ReactMouseEvent<HTMLDivElement>, ref: MutableRefObject<HTMLElement | null>, width: number, setWidth: (v: number) => void): void {
  e.preventDefault();
  const el = e.currentTarget;
  el.classList.add('active');
  const shell = ref.current?.closest('.sx-shell');
  shell?.classList.add('sx-dragging', 'sx-sb-drag'); // 停用宽度过渡:逐帧跟手,不收尾橡皮筋
  const startX = e.clientX;
  /** 上界按群页实际可用宽（已扣左菜单 --menu-occ）算:满宽拖到主对话 MAIN_MIN_WIDTH 即停 */
  const cap = (): number => {
    const host = ref.current?.parentElement;
    const avail = host !== undefined && host !== null && host.clientWidth > 0 ? host.clientWidth : window.innerWidth / zoomScale();
    return Math.max(GROUP_SIDE_MIN_WIDTH, avail - MAIN_MIN_WIDTH);
  };
  let next = width;
  const onMove = (ev: MouseEvent): void => {
    next = Math.max(GROUP_SIDE_MIN_WIDTH, Math.min(cap(), width + (startX - ev.clientX) / zoomScale()));
    ref.current?.style.setProperty('--sb-w', `${next}px`);
  };
  const stop = (): void => {
    el.classList.remove('active');
    shell?.classList.remove('sx-dragging', 'sx-sb-drag');
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', stop);
    ref.current?.style.removeProperty('--sb-w');
    setWidth(next);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', stop);
}

/** SUNX 面板：右侧栏复用 SUNX 总览页（SunxBoardTab），按本群
 *  过滤=群隔离；全应用唯一入口就是群聊顶栏面板钮。与查询侧栏互斥（宿主编排）。
 *  头行顶置（SUNX+X 紧随+分割线,旧 sx-side-head 行退役）,
 *  侧栏拖宽加回（.sx-resizer 同查询侧栏）。 */
export function GroupSunxPanel({ conn, groupId, onClose, onOpenMember, onOpenSession }: {
  conn: Connection;
  groupId: string;
  onClose: () => void;
  onOpenMember: (journalId: string) => void;
  onOpenSession: (sessionId: string, root: string) => void;
}): JSX.Element {
  /** SUNX 面板宽度（「拖动侧栏宽度要加回来」）：与查询侧栏同一 .sx-resizer 件 */
  const [sunxPanelWidth, setSunxPanelWidth] = useState(GROUP_SIDE_MIN_WIDTH);
  const sunxPanelRef = useRef<HTMLElement | null>(null);
  return (
    <aside
      ref={sunxPanelRef}
      className="sx-sidebar sx-group-sunx-panel"
      style={{ '--sb-w': `${sunxPanelWidth}px` } as CSSProperties}
      aria-label={t('Sunx panel', 'SUNX 面板')}
    >
      <div
        className="sx-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('Resize panel', '调整侧栏宽度')}
        data-tip={t('Drag to resize', '拖动调整宽度')}
        onMouseDown={(e) => startPanelResize(e, sunxPanelRef, sunxPanelWidth, setSunxPanelWidth)}
      />
      <div className="sx-panel-head">
        <span className="sx-panel-head-title">{t('Sunx', 'SUNX')}</span>
        <button type="button" className="sx-iconbtn" aria-label="close sunx panel" onClick={onClose}><X size={14} /></button>
      </div>
      <SunxBoardTab
        conn={conn}
        groupId={groupId}
        onOpenInstance={(target) => {
          if (target.journalId !== undefined) onOpenMember(target.journalId);
          else if (target.sessionId !== undefined) onOpenSession(target.sessionId, target.root);
        }}
      />
    </aside>
  );
}

/** 查询侧栏（「查询侧栏」）：关键词活滤（250ms 去抖,Enter 立即,清词即清）、
 *  命中行点击经 revealSeq 定位原气泡（高亮归属宿主 activeSeq）、聚焦定时器随挂载自管——
 *  查询词/命中/宽度三态随件走，宿主只编排开闭（右缘互斥见宿主 effect）。 */
export function GroupSearchPanel({ conn, groupId, onClose, onError, revealSeq, activeSeq }: {
  conn: Connection;
  groupId: string;
  onClose: () => void;
  onError: (message: string) => void;
  revealSeq: (seq: number) => Promise<void>;
  activeSeq: number | null;
}): JSX.Element {
  const [searchQ, setSearchQ] = useState('');
  const [searchHits, setSearchHits] = useState<SunxGroupSearchHit[]>([]);
  /** 查询侧栏宽度=项目右栏同款可拖宽件（「查询侧栏，动态调整宽度」） */
  const [searchWidth, setSearchWidth] = useState(420);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLElement | null>(null);

  const runSearch = async (q: string): Promise<void> => {
    const query = q.trim();
    if (query === '') {
      setSearchHits([]);
      return;
    }
    try {
      const r = await conn.sunxGroupSearch(groupId, query, 50);
      setSearchHits(r.results);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  // 关键词活滤（「还没有真正实现消息筛选，请排查」）：后端 /search 本就
  // 大小写不敏感子串匹配,GUI 此前仅 Enter 触发=看起来"不会筛"——改为输入即查（250ms 去抖），
  // Enter 仍立即；清词即清结果。
  useEffect(() => {
    if (searchQ.trim() === '') {
      setSearchHits([]);
      return;
    }
    const id = window.setTimeout(() => { void runSearch(searchQ); }, 250);
    return () => window.clearTimeout(id);
  }, [searchQ]); // runSearch 按 groupId 闭包直呼（conn/groupId 变化=面板重挂,无需入 deps）

  // 聚焦定时器随挂载自管（宿主原 effect 的 30ms 聚焦半臂；快关后不空转）
  useEffect(() => {
    const id = window.setTimeout(() => searchInputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <aside
      ref={searchRef}
      className="sx-sidebar sx-group-search"
      style={{ '--sb-w': `${searchWidth}px` } as CSSProperties}
      aria-label={t('Search group messages', '查询群消息')}
    >
      <div
        className="sx-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('Resize search panel', '调整查询侧栏宽度')}
        data-tip={t('Drag to resize', '拖动调整宽度')}
        onMouseDown={(e) => startPanelResize(e, searchRef, searchWidth, setSearchWidth)}
      />
      {/* 头行顶置（「顶部同样位置显示 查询群消息 X 分割线」）：与 SUNX
          面板同款 .sx-panel-head,占 toolbar 条高,X 紧跟标题,分割线在行下 */}
      <div className="sx-panel-head">
        <span className="sx-panel-head-title">{t('Search group messages', '查询群消息')}</span>
        <button type="button" className="sx-iconbtn" aria-label="close search" onClick={onClose}><X size={14} /></button>
      </div>
      {/* 关键词活滤（「筛选框 输入关键词查询,去掉后面查询按钮」）：
          输入即查（250ms 去抖,见上方 effect）,Enter 立即。
          「查找图标应该在内部最左侧,和全局搜索一致」：改用全局搜索同款
          输入行皮肤(.sx-search-input-wrap=放大镜在框内左缘+裸输入,旧 sx-setting-input 退役) */}
      <div className="sx-group-search-bar">
        <div className="sx-search-input-wrap">
          <Search size={14} strokeWidth={1.75} aria-hidden="true" className="sx-search-glyph" />
          <input
            ref={searchInputRef}
            value={searchQ}
            aria-label={t('Type to search', '输入关键词查询')}
            placeholder={t('Type to search', '输入关键词查询')}
            onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(searchQ); }}
          />
        </div>
      </div>
      <div className="sx-search-modal-list">
        {searchHits.length === 0 && (
          <div className="sx-search-empty">
            {t('No matches', '无匹配结果')}
          </div>
        )}
        {searchHits.map((h) => (
          <button
            key={h.id}
            type="button"
            className={`sx-search-row${activeSeq === h.seq ? ' sx-kbd-active' : ''}`}
            onClick={() => { void revealSeq(h.seq); }}
          >
            {h.from.kind === 'group' ? <MessagesSquare size={14} strokeWidth={1.75} /> : <SunxIcon size={14} />}
            <span className="sx-search-label">{h.text}</span>
            <span className="sx-search-meta">{h.from.kind === 'group' ? t('Owner', '群主') : h.from.name} · {fmtTime(h.ts)}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
