import { memo, useMemo, useState } from 'react';
import { Archive, ChevronRight, Settings } from 'lucide-react';
import { t, useLanguage } from '../i18n';
import { SessionRow as SessionRowView, useConfirmOutsideCancel } from './project-menu-util';
import type { SessionEditTarget } from './project-menu-util';
import { platformMeta } from '../channel-platforms';
import { isRemoteRoot, parseRemoteRoot } from '../root-scheme';
import type { ChannelSessionRow } from './use-menu-channels';
import { sortSidebarSessions } from './sidebar-session-sort';

/**
 * 侧栏「通道」分组(channels Task 13,spec §9.1;「整体布局对齐项目——一个
 * 应用通道相当于一个项目,下面展开才显示某个会话,同样支持归档等能力,复用已有的布局,不要自己
 * 造」):ProjectsSection 同构克隆——分区头(「通道」可折叠+数量 chip)+通道组行(workspace-row
 * 族:平台图标占目录位+应用名称+计数 chip,点击展开/收起)+组内会话行=标准 SessionRowView
 * (右对齐相对时间/运行·待问·未读圆点/悬浮信息卡/行内归档两段确认,与项目会话行同件)。
 *  - 分组键=SessionRow.channel(通道配置 id);组名=应用名称(channelName)回退通道 id。
 *  - 归档行滤除主列表(archive 后由 /sessions/archived 通道域随列进「归档会话」层,撤销/删除
 *    走宿主既有 archive 链——daemon 兜底三扫 projects/sunx/channels,同裁定)。
 *  - 点击会话行 → attach(root, journalId) 直寻址重开(sunxAttach 同语义)。
 * 纯渲染件:数据/动作 props 注入,分区折叠/组开合/归档确认态本组件自持。
 */
interface ChannelsSectionProps {
  /** 通道域聚合行(跨域;null=装载中);空列=组整块不渲染 */
  readonly rows: ChannelSessionRow[] | null;
  /** 通道配置清单(「sunx 类型通道怎么不显示了」根修):组存在性改**配置
   *  驱动**——每条通道配置必有组(无会话=空组,项目组行同构),不再依赖容器会话档;可选=旧
   *  测试桩零牵连(缺席=纯会话驱动,既有语义)。root=通道绑定的项目根(悬浮卡
   *  工作区行数据源:'auto'=自动工作区回落容器 workspace) */
  readonly channels?: ReadonlyArray<{ id: string; name?: string; platform: ChannelSessionRow['platform']; root?: string }>
  readonly activeSessionId: string;
  readonly runningIds: ReadonlySet<string>;
  readonly journalOfSession: ReadonlyMap<string, string>;
  readonly isUnseen: (id: string, updatedAt: number) => boolean;
  readonly busy: boolean;
  /** 条目点击链:宿主注入 attachJournal(root, journalId) 两步链(行 root=域目录直寻址) */
  readonly onAttach: (root: string, journalId: string, journalUpdatedAt?: number) => void;
  /** 双击会话行打开重命名/编辑弹窗 */
  readonly onEditRow?: (row: SessionEditTarget) => void;
  /** 行内归档(ProjectsSection T6 同款:宿主落库+宿主重拉;确认 morph 由本组件 confirmId 承载) */
  readonly onArchiveRow: (id: string, archived: boolean) => void | Promise<unknown>;
  /** 归档通道层入口(「通道归档和 sunx 一样单独归档」:组头归档箱钮→宿主
   *  开 archiveScope='channel' 专域;可选——未配时钮不渲染,旧测试桩零牵连) */
  readonly onOpenArchive?: () => void;
  /** 通道配置页跳转(「具体应用最右侧增加配置图标,跳转对应设置页」) */
  readonly onOpenSettings?: () => void;
  /** 远程设备映射(「远程项目的通道下 hover 地址不对」:通道会话实际跑在
   *  通道配置的项目根,远程根行补设备行——与项目/sunx 行悬浮卡同语言):hostId→地址/状态/显示名 */
  readonly hostAddrById?: Record<string, string>;
  readonly hostStateById?: Record<string, 'ready' | 'idle' | 'connecting' | 'error'>;
  readonly hostNameById?: Record<string, string>;
}

/** 域目录 → 聊天工作区完整路径（「悬浮卡既要显示会话 id,也要显示工作目录」）:
 *  `<域目录>/workspace`（channelChatWorkspaceRoot 铸造面;分隔符随行 root 形态）——仅悬浮卡展示,
 *  行 attach 寻址仍用域目录(root,resolveDataDir 归约回 <域>/data)。空根守卫=undefined(工作区行缺席) */
const workspaceOf = (domainDir: string | undefined): string | undefined => {
  if (domainDir === undefined || domainDir === '') return undefined;
  const sep = domainDir.includes('\\') ? '\\' : '/';
  return domainDir.endsWith('\\') || domainDir.endsWith('/') ? `${domainDir}workspace` : `${domainDir}${sep}workspace`;
};

export const ChannelsSection = memo(function ChannelsSection(props: ChannelsSectionProps): JSX.Element | null {
  useLanguage(); // memo 响应面:语言同步(en→zh)强制重渲染,区块头标签随 t() 调用时求值归位
  const { rows, channels, activeSessionId, runningIds, journalOfSession, isUnseen, busy, onAttach, onArchiveRow, onOpenArchive, onOpenSettings, hostAddrById, hostStateById, hostNameById, onEditRow } = props;
  /** 分区折叠(本组件自持) */
  const [open, setOpen] = useState(true);
  /** 通道组开合(项目式布局:缺省全展开,收起集自持——与项目 openSlugs 缺省收起刻意
   *  分叉:通道数少且 IM 会话常以最新一条为关注点,展开态免一次点击) */
  const [closedKeys, setClosedKeys] = useState<ReadonlySet<string>>(new Set());
  const toggleGroup = (key: string): void => {
    setClosedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  /** T6 行内归档确认 morph:存确认中的行 id(''=无;行级单份,他行点击即换位) */
  const [confirmId, setConfirmId] = useState('');
  useConfirmOutsideCancel(confirmId, () => setConfirmId('')); // 点外部取消归档确认(用户裁定)
  /** 通道分组(纯派生):归档行滤除→按通道配置 id 聚组→组内/组间 updatedAt 降序 */
  const groups = useMemo(() => {
    if (rows === null) return null;
    const byKey = new Map<string, { key: string; name: string; platform?: ChannelSessionRow['platform']; sessions: ChannelSessionRow[] }>();
    // 配置驱动播种：每条通道配置必有组（空组=尚无聊天会话,照显;组序沉底由 updatedAt 排序承载）
    for (const c of channels ?? []) {
      byKey.set(c.id, { key: c.id, name: c.name !== undefined && c.name !== '' ? c.name : c.id, platform: c.platform, sessions: [] });
    }
    for (const r of rows) {
      if (r.archived === true) continue; // 归档行进归档层(见组件注),组列表滤除
      const key = r.channel !== undefined && r.channel !== '' ? r.channel : r.channelLabel;
      const g = byKey.get(key) ?? { key, name: r.channelLabel, platform: r.platform, sessions: [] };
      if (r.channelName !== undefined) g.name = r.channelName;
      if (r.platform !== undefined) g.platform = r.platform;
      g.sessions.push(r);
      byKey.set(key, g);
    }
    const list = [...byKey.values()];
    // 组内按聊天聚排（「希望会话能通过聊天名称分组,但别再加第三层」）:
    // 同一聊天的会话相邻成组——先按侧栏统一会话序(24h 活跃按首次活跃定位,不随最新活动跳序),
    // 再按首次出现的聊天分桶:聊天按组内最高序位排、聊天内保持统一序;零新增层级
    const chatKeyOf = (s: ChannelSessionRow): string => s.chatId ?? s.chatTitle ?? '';
    for (const g of list) {
      const byChat = new Map<string, ChannelSessionRow[]>();
      for (const s of sortSidebarSessions(g.sessions)) {
        const ck = chatKeyOf(s);
        const arr = byChat.get(ck);
        if (arr === undefined) byChat.set(ck, [s]);
        else arr.push(s);
      }
      g.sessions = [...byChat.values()].flat();
    }
    list.sort((a, b) => Math.max(...b.sessions.map((s) => s.updatedAt)) - Math.max(...a.sessions.map((s) => s.updatedAt)));
    return list;
  }, [rows]);
  // 空容器不渲染组(channels Task 13 裁定③;装载中 null 同口径整块不渲染——通道域按需出现,
  // 零通道零噪音,与 SUNX「常驻+空态行」是刻意分叉)
  if (groups === null || groups.length === 0) return null;
  return (
    <>
      <div
        className="sx-side-head sx-side-head-row sx-side-head-btn"
        role="button"
        aria-expanded={open}
        tabIndex={0}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
      >
        <span>{t('Channels', '通道')}</span>
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className={`sx-side-chev${open ? ' open' : ''}`} />
        <span className="sx-side-head-actions">
          {/* 计数 chip 在图标钮**左**(「数字显示在行图标按钮前面,和其他保持一致」) */}
          <span className="sx-sunx-count" aria-label="channel count">{groups.length}</span>
          {/* 归档通道层入口(项目组头归档箱钮同款;「通道归档单独成域」) */}
          {onOpenArchive !== undefined && (
            <button type="button" className="sx-iconbtn" data-tip={t('Archived channels', '归档通道')}
              aria-label="archived channels"
              onClick={(e) => { e.stopPropagation(); onOpenArchive(); }}>
              <Archive size={14} strokeWidth={1.75} />
            </button>
          )}
        </span>
      </div>
      <div className={`sx-collapse sx-collapse-sunx${open ? ' open' : ''}`}>
        <ul className="workspace-list sx-groups" aria-label="channel groups">
          {groups.map((g) => {
            const meta = platformMeta(g.platform);
            const PlatformIcon = meta.Icon;
            const gOpen = !closedKeys.has(g.key);
            return (
              <li key={g.key} className="workspace-item" style={{ position: 'relative' }}>
                <div className="workspace-row" style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="workspace-toggle sx-group-head sx-channel-group-head"
                    aria-expanded={gOpen}
                    onClick={() => toggleGroup(g.key)}
                  >
                    <span className="sx-ws-folder" aria-hidden="true" data-tip={t(meta.en, meta.zh)}>
                      <PlatformIcon size={16} strokeWidth={1.75} />
                    </span>
                    <span className="ws-slug sx-ws-name">{g.name}</span>
                    {/* 展开/收起指示(「不要常显示,和'项目'一致贴在文字右侧」):
                        默认隐,行悬停显形+紧跟应用名(CSS .sx-group-head .sx-side-chev 规则;随组开合
                        旋转,收起=向右,展开=向下,与分区头同款) */}
                    <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className={`sx-side-chev${gOpen ? ' open' : ''}`} />
                  </button>
                  {/* 行尾簇(计数在图标钮左,最右=通道配置跳转钮) */}
                  <span className="ws-row-actions">
                    <button
                      type="button"
                      className="ws-count sx-count"
                      aria-label={`${t('Sessions', '会话数')} ${g.sessions.length}`}
                      onClick={() => toggleGroup(g.key)}
                    >
                      {g.sessions.length}
                    </button>
                    {onOpenSettings !== undefined && (
                      <button
                        type="button"
                        aria-label={`${t('Channel settings', '通道设置')} ${g.key}`}
                        className="sx-iconbtn"
                        data-tip={t('Channel settings', '通道设置')}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenSettings();
                        }}
                      >
                        <Settings size={14} strokeWidth={1.75} />
                      </button>
                    )}
                  </span>
                </div>
                <div className={`sx-collapse${gOpen ? ' open' : ''}`}>
                  <ul className="session-list" aria-label="channel sessions">
                    {g.sessions.map((sr) => {
                      // G14.2xx running 身份按会话记(与项目组行同口径)
                      const active =
                        activeSessionId !== '' &&
                        (sr.liveSessionId === activeSessionId || journalOfSession.get(activeSessionId) === sr.id);
                      // 非当前打开的通道行按 daemon 权威 status 显运行态（
                      // 「后台任务执行中,不是主 agent 执行,不应该显示运行中图标」）——「live
                      // 即转圈」会把活着的空闲会话全部假运行
                      const running = active ? runningIds.has(activeSessionId) : sr.status === 'running';
                      const title = sr.title ?? sr.firstUser ?? t('New session', '新会话');
                      // 行=一主一副(「全局 · 分隔改一主一副;通道:会话名称{聊天名称}」):
                      // 主=会话标题,副=聊天名称(小号暗色,labelSub)——旧「聊天名 · 会话标题」点串退役;
                      // 悬浮卡头行只显主段(同日「hover 不要显示聊天名」)
                      const chatName = sr.chatTitle ?? sr.chatId;
                      const label = title;
                      const labelSub = chatName !== undefined && chatName !== '' ? chatName : undefined;
                      // 悬浮卡工作区行(「远程项目的通道下,菜单 hover 文件加地址不对,
                      // 顶栏地址对」):行 root=通道域目录(本地容器路径)只作 attach 寻址;展示面用**通道
                      // 配置绑定的项目根**(cfgRoot)——远程根行随卡补设备两行+状态标,与顶栏卡/项目行同形;
                      // 'auto'(自动工作区)或配置缺席时回落域目录 workspace(既有语义)
                      const cfgRoot = sr.channel !== undefined ? channels?.find((c) => c.id === sr.channel)?.root : undefined;
                      // 真根优先(daemon 行 workRoot=旁车 meta.root,与顶栏卡/执行面同源):
                      // 会话自身 cwd 恒正确;旧 daemon 缺席回退通道配置 root(非 auto),再退域 workspace
                      const displayRoot = (sr.workRoot !== undefined && sr.workRoot !== '' ? sr.workRoot : undefined)
                        ?? (cfgRoot !== undefined && cfgRoot !== '' && cfgRoot !== 'auto' ? cfgRoot : workspaceOf(sr.root));
                      const remoteHost = (() => {
                        if (displayRoot === undefined || !isRemoteRoot(displayRoot)) return {};
                        try {
                          const hid = parseRemoteRoot(displayRoot).hostId;
                          const addr = hostAddrById?.[hid];
                          const st = hostStateById?.[hid];
                          const nm = hostNameById?.[hid];
                          return {
                            ...(nm !== undefined && nm !== '' ? { hostName: nm } : {}),
                            ...(addr !== undefined ? { deviceAddr: addr } : {}),
                            ...(st !== undefined ? { deviceState: st } : {}),
                          };
                        } catch {
                          return {};
                        }
                      })();
                      return (
                        <SessionRowView
                          key={sr.id}
                          rowId={sr.id}
                          label={label}
                          {...(labelSub !== undefined ? { labelSub } : {})}
                          {...(sr.goal !== undefined ? { goal: sr.goal } : {})}
                          info={{
                            runs: sr.runs,
                            steps: sr.steps,
                            createdAt: sr.createdAt,
                            chatId: sr.chatId, // 平台聊天会话标识(悬浮卡回退显示+复制)
                            chatTitle: sr.chatTitle, // 聊天名称(「hover 显示聊天名称」:单聊=人名/群聊=群名,缺席回落 chatId)
                            rootPath: displayRoot, // 悬浮卡工作区行=通道绑定的项目根(远程根行补设备行;attach 仍走 sr.root 域目录)
                            ...remoteHost,
                          }}
                          updatedAt={sr.updatedAt}
                          {...(sr.runStartedAt !== undefined ? { runStartedAt: sr.runStartedAt } : {})}
                          active={active}
                          running={running}
                          awaiting={sr.awaiting === true}
                          unseen={isUnseen(sr.id, sr.updatedAt)}
                          busy={busy}
                          onOpen={() => {
                            if (busy) return;
                            onAttach(sr.root, sr.id, sr.updatedAt); // 条目点击=attach(root, journalId) 直寻址链
                          }}
                          onEdit={onEditRow !== undefined ? () => onEditRow({
                            id: sr.id, label, root: sr.root, kind: sr.kind ?? 'channel',
                            ...(sr.liveSessionId !== undefined ? { liveSessionId: sr.liveSessionId } : {}),
                          }) : undefined}
                          confirmId={confirmId}
                          onArm={() => setConfirmId(sr.id)}
                          onConfirm={() => { setConfirmId(''); return onArchiveRow(sr.id, true); }}
                          dragEntity={{
                            kind: 'channel',
                            id: sr.id,
                            label,
                            ...(sr.file !== undefined && sr.file !== '' ? { file: sr.file } : {}),
                            ...(sr.platform !== undefined ? { platform: sr.platform } : {}),
                            ...(sr.root !== undefined && sr.root !== '' ? { root: sr.root } : {}),
                          }}
                        />
                      );
                    })}
                  </ul>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
});
