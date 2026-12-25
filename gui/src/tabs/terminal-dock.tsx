import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Plus, SquareTerminal, X } from 'lucide-react';
import type { Connection } from '../connection';
import { t } from '../i18n';
import { zoomScale } from '../ui-zoom';
import { pathBasename } from '../ui-util';
import { TerminalTab } from './TerminalTab';
import { useDragSort } from '../use-drag-sort';

/**
 * 终端下栏(terminal dock,「主对话 composer 下方内嵌终端」):
 * 标签条 + 拖高把手 + 标签体三段;标签体复用右栏同款 TerminalTab(pty 记账/kill 链同一 App 单点——
 * uid 即寻址键,`dock-term-<n>` 与右栏页签 uid 空间不相交)。
 * 生命周期口径:面板关(×)只卸载不 kill(TerminalTab dispose 不 kill,重开经 ptyIdFor 重连 replay
 * 还原屏面);标签 × 走 App onCloseTab(既有 takePtyId→killPty 链)。标签清单/激活/高度/计数
 * 全落 localStorage 按会话键绑定(切会话/重启各回各档),面板重开原样恢复。
 * 改版(用户实测六条):①面板=主对话对等区(.sx-main 直子,滚条 bottom 让位)非 chat-dock 内;
 * ②页签条形样式对齐侧栏页签(.sx-tab 同形),缺省名=项目名+序号;③面板 × 右缘常显;④页签点击切换;
 * ⑤档按会话绑定;⑥入口图标 16px 对齐窗控钮。
 */

const LS_SESSIONS = 'sunshinex.terminal-dock.sessions';
const LS_HEIGHT = 'sunshinex.terminal-dock-h';

/** 会话绑定档(「页签样式持久化和会话绑定,重启/切会话保持原状」):
 *  {sessionId: {open, tabs, active}} 一档映射;高度全局一档(窗口形状相关不分会话) */
interface DockSessionState {
  open: boolean;
  tabs: DockTab[];
  active: string;
}
const loadSession = (sessionId: string): DockSessionState => {
  const all = lsRead<Record<string, DockSessionState>>(LS_SESSIONS, {});
  const hit = all[sessionId];
  if (hit !== undefined && Array.isArray(hit.tabs)) return hit;
  return { open: false, tabs: [], active: '' };
};
/** 会话档读取(Chat 挂载前取开态用) */
export function loadDockSession(sessionId: string): DockSessionState {
  return loadSession(sessionId);
}
const saveSession = (sessionId: string, state: DockSessionState): void => {
  const all = lsRead<Record<string, DockSessionState>>(LS_SESSIONS, {});
  all[sessionId] = state;
  lsWrite(LS_SESSIONS, all);
};

/** 单标签:uid=pty 记账/恢复寻址键(稳定不随改名变),name=用户可见名(可双击改名) */
interface DockTab {
  readonly uid: string;
  name: string;
}

const HEIGHT_MIN = 120;
const HEIGHT_DEFAULT = 260;

const lsRead = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};
const lsWrite = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式等写失败静默:dock 档是尽力而为的便利,不入错误面
  }
};

/** 会话首开缺省:一签,名=项目名(无编号);二签起=项目名+序号(用户裁定「不是 终端123,是项目名123」) */
const defaultTab = (root: string, n: number): DockTab => {
  const base = pathBasename(root || '') || t('Terminal', '终端');
  return { uid: `dock-term-${n}`, name: n === 1 ? base : `${base}${n}` };
};

/** 下一编号=既有 uid 序号最大值 +1(删中段不重号;持久化计数器省一条档,口径等价) */
const nextUidOf = (tabs: DockTab[]): { uid: string; n: number } => {
  let max = 0;
  for (const x of tabs) {
    const m = /^dock-term-(\d+)$/.exec(x.uid);
    if (m !== null) max = Math.max(max, Number(m[1]));
  }
  return { uid: `dock-term-${max + 1}`, n: max + 1 };
};

const clampHeight = (h: number): number => {
  // 上限=主对话高度一半(「任何放大缩小下,下栏只占主对话一半高度」):
  // 视口视觉高 /zoom 归一成布局 px 再取半;窗口 resize 由调用方重钳
  const vh = typeof window === 'undefined' ? 720 : window.innerHeight / zoomScale();
  const ceiling = Math.max(HEIGHT_MIN, Math.floor(vh / 2));
  return Math.min(ceiling, Math.max(HEIGHT_MIN, h));
};

interface TerminalDockProps {
  readonly conn: Connection;
  readonly sessionId: string;
  /** pty 记账读写(App usePtyRegistry 同一单点;dock uid 与右栏页签 uid 不相交) */
  readonly ptyIdFor: (uid: string) => string | undefined;
  readonly onPtyAllocated: (uid: string, ptyId: string) => void;
  /** 标签 ×:App 侧既有 kill 链(takePtyId→killPty)——面板 × 不走此(保 pty 活) */
  readonly onCloseTab: (uid: string) => void;
  /** 项目根(缺省页签名=项目名,「不是 终端123,是项目名123」) */
  readonly root?: string;
  /** 高度上报(Chat 滚动条让位 bottomOffset 用) */
  readonly onHeightChange: (h: number) => void;
  /** 面板 ×:宿主(Chat)收面板态——只卸载不 kill,标签档/pty 全保 */
  readonly onHide: () => void;
}

export function TerminalDock({ conn, sessionId, root, ptyIdFor, onPtyAllocated, onCloseTab, onHide, onHeightChange }: TerminalDockProps): JSX.Element {
  /** 会话绑定档:挂载/切会话即从会话键恢复(重启=localStorage 持久,切会话=各回各档);空档给缺省签 */
  const [tabs, setTabs] = useState<DockTab[]>(() => {
    const saved = loadSession(sessionId).tabs.filter((x) => typeof x.uid === 'string' && typeof x.name === 'string');
    return saved.length > 0 ? saved : [defaultTab(root ?? '', 1)];
  });
  const [active, setActive] = useState<string>(() => {
    const saved = loadSession(sessionId);
    return saved.active !== '' && saved.tabs.some((x) => x.uid === saved.active) ? saved.active : (saved.tabs[0]?.uid ?? '');
  });
  const [height, setHeight] = useState<number>(() => clampHeight(lsRead<number>(LS_HEIGHT, HEIGHT_DEFAULT)));
  /** 双击改名进行中:renaming=编辑目标 uid,renameDraft=输入框值(Esc 回退) */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);
  /** 下栏井色实际值(--terminal-dock-bg 解析)→ xterm 画布底色覆写,栏体/正文同色一体 */
  const [dockBg, setDockBg] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--terminal-dock-bg').trim();
    if (v !== '') setDockBg(v);
  }, []);
  /** 页签名截断隐现(「不是省略,是隐现,同侧栏」):同 TabStrip G14.2xx 口径——
   *  逐名量溢出打 data-cut,右缘 12px 渐隐标识被截;无省略号。ResizeObserver 盯页签滚区(拖宽/增删签) */
  const stripRef = useRef<HTMLDivElement | null>(null);
  /** 滚区溢出→+ 钮 sticky 贴右（宽裕时跟随末签后）；面板 × 恒在滚区外常显 */
  const [plusPinned, setPlusPinned] = useState(false);
  // 「拖动排序要顺滑」:页签可拖动重排(拖动让位共享 use-drag-sort)——
  // drop 允许面=整条页签条(容器级,页签同款报障:源签滑到指针下方,只逐签放行松手会落空);
  // 落序=本地 tabs 数组,持久化走既有 saveSession effect 自动落档
  const sort = useDragSort('x');
  const nameRefs = useRef(new Map<string, HTMLSpanElement>());
  /** 激活页签滚动入滚区可视（窄栏多签溢出时,新开/切换页签不被隐藏） */
  useEffect(() => {
    if (renaming !== null) return;
    const el = stripRef.current?.querySelector<HTMLElement>('.terminal-dock-tab.active');
    if (el !== null && el !== undefined && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  }, [active, tabs.length, renaming]);
  /** 改名态把输入框滚入滚区可视（溢出容器里展开的编辑页签不被右缘/固定 + 遮住） */
  useLayoutEffect(() => {
    if (renaming === null) return;
    const el = stripRef.current?.querySelector<HTMLInputElement>('.terminal-dock-rename');
    if (el !== null && el !== undefined && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  }, [renaming]);
  useLayoutEffect(() => {
    const mark = (): void => {
      for (const [, el] of nameRefs.current) {
        if (el.scrollWidth > el.clientWidth + 1) el.setAttribute('data-cut', '');
        else el.removeAttribute('data-cut');
      }
      const el = stripRef.current;
      if (el !== null) setPlusPinned(el.scrollWidth > el.clientWidth + 1);
    };
    mark();
    const el = stripRef.current;
    if (el === null) return;
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tabs, renaming, renameDraft]);

  useEffect(() => saveSession(sessionId, { open: true, tabs, active }), [sessionId, tabs, active]);
  useEffect(() => lsWrite(LS_HEIGHT, height), [height]);
  /** 高度上报:回宿主(Chat 持有下栏壳开合高度与过渡动画) */
  useEffect(() => {
    onHeightChange(height);
  }, [height, onHeightChange]);
  /** 窗口 resize 重钳:上限随窗口收,主对话 ≥~320px 保底不破 */
  useEffect(() => {
    const reclamp = (): void => setHeight((h) => clampHeight(h));
    window.addEventListener('resize', reclamp);
    return () => window.removeEventListener('resize', reclamp);
  }, []);

  const activeTab = tabs.find((x) => x.uid === active) ?? tabs[0];

  /** + 追加新签并激活(uid 序号续号,名字 t() 随语言) */
  const addTab = useCallback((): void => {
    const { uid, n } = nextUidOf(tabs);
    setTabs((cur) => [...cur, defaultTab(root ?? '', n)]);
    setActive(uid);
  }, [tabs, root]);

  /** 标签 ×:App kill 链保 pty 不泄漏;最后一条删掉即补新签(终端 dock 恒 ≥1) */
  const removeTab = useCallback((uid: string): void => {
    onCloseTab(uid);
    const rest = tabs.filter((x) => x.uid !== uid);
    if (rest.length === 0) {
      const { uid: uid2, n } = nextUidOf(tabs);
      setTabs([defaultTab(root ?? '', n)]);
      setActive(uid2);
      return;
    }
    setTabs(rest);
    if (uid === active) setActive(rest[0]!.uid);
  }, [tabs, active, onCloseTab, root]);

  const commitRename = useCallback((): void => {
    if (renaming === null) return;
    const uid = renaming;
    const name = renameDraft.trim().slice(0, 40) || t('Terminal', '终端');
    setRenaming(null);
    setTabs((cur) => cur.map((x) => (x.uid === uid ? { ...x, name } : x)));
  }, [renaming, renameDraft]);

  /** 拖高把手:pointer capture 跟手;起点锚定(startY/startH)免累积漂移;向上拖=增高 */
  const onHandlePointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startH: height };
  };
  const onHandlePointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    setHeight(clampHeight(drag.startH + (drag.startY - e.clientY)));
  };
  const onHandlePointerUp = (): void => {
    dragRef.current = null;
  };

  return (
    <div className="terminal-dock" style={{ height, boxSizing: 'border-box' }}>
      {/* 拖高把手:6px 带,row-resize;主对话最小高度钳在 clampHeight(含 resize 重钳) */}
      <div
        className="terminal-dock-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('Resize terminal dock', '拖动调整终端下栏高度')}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerUp}
      />
      <div
        className="terminal-dock-strip"
        onDragOver={(e) => {
          if (sort.drag !== null) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const range = sort.drop();
          if (range === null || range.from === range.to) return;
          setTabs((cur) => {
            const arr = [...cur];
            const [moved] = arr.splice(range.from, 1);
            arr.splice(range.to, 0, moved);
            return arr;
          });
        }}
      >
        {/* 区域标识(「页签行最左侧加终端图标」):下栏=终端专属区域,
            图标只标区不交互(与会话页签列图标同亮度口径) */}
        <span className="terminal-dock-mark" aria-hidden="true">
          <SquareTerminal size={14} strokeWidth={1.75} />
        </span>
        {/* 页签滚区(同侧栏 TabStrip 口径):宽裕时 + 跟末签后,溢出时 + sticky 贴右常显,
            页签溢出隐藏/横滚而不把 +/× 挤出租;面板 × 恒在滚区外 */}
        <div className="terminal-dock-strip-scroll" ref={stripRef}>
        {tabs.map((x, ti) => (
          <div
            key={x.uid}
            className={'terminal-dock-tab' + (x.uid === activeTab?.uid ? ' active' : '') + (renaming === x.uid ? ' renaming' : '')}
            role="tab"
            aria-selected={x.uid === activeTab?.uid}
            data-sort-item=""
            style={sort.style(ti)}
            draggable={renaming === null}
            onDragStart={(e) => {
              if (renaming !== null) {
                e.preventDefault();
                return;
              }
              sort.start(ti, stripRef.current);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/terminal-dock-uid', x.uid);
            }}
            onDragOver={() => {
              if (sort.drag !== null && sort.drag.from !== ti) sort.hover(ti); // 落点=最后经过的页签位
            }}
            onDragEnd={() => sort.revert()}
            onClick={() => setActive(x.uid)}
          >
            {renaming === x.uid ? (
              <input
                className="terminal-dock-rename"
                autoFocus
                value={renameDraft}
                maxLength={40}
                aria-label={t('Rename terminal tab', '重命名终端标签')}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  else if (e.key === 'Escape') setRenaming(null);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span
                className="terminal-dock-tab-name"
                data-tip={x.name}
                ref={(el) => {
                  if (el !== null) nameRefs.current.set(x.uid, el);
                  else nameRefs.current.delete(x.uid);
                }}
                onDoubleClick={() => {
                  setRenaming(x.uid);
                  setRenameDraft(x.name);
                }}
              >
                {x.name}
              </span>
            )}
            <button
              type="button"
              className="sx-iconbtn terminal-dock-tab-close"
              aria-label={`close terminal ${x.name}`}
              data-tip={t('Close tab', '关闭标签')}
              onClick={() => removeTab(x.uid)}
            >
              <X size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ))}
        <span className={`terminal-dock-newtab${plusPinned ? ' is-pinned' : ''}`}>
          <button type="button" className="sx-iconbtn terminal-dock-add" aria-label="add terminal" data-tip={t('New terminal', '新建终端')} onClick={addTab}>
            <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </span>
        </div>
        {/* 面板 ×:只收面板不 kill pty/不清标签档——再点入口原样恢复(同 uid 重连 replay) */}
        <button
          type="button"
          className="sx-iconbtn terminal-dock-close"
          aria-label="close terminal dock"
          data-tip={t('Hide terminal', '收起终端')}
          onClick={() => {
            setRenaming(null);
            onHide();
          }}
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      <div className="terminal-dock-body">
        {activeTab !== undefined && (
          <TerminalTab
            key={activeTab.uid}
            conn={conn}
            sessionId={sessionId}
            uid={activeTab.uid}
            background={dockBg}
            params={{}}
            ptyIdFor={ptyIdFor}
            onPtyAllocated={onPtyAllocated}
          />
        )}
      </div>
    </div>
  );
}
