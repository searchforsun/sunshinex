import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ImagePlus } from 'lucide-react';
import { msg } from '../i18n';
import { useDeveloperMode } from '../developer-mode';
import { cmdDescOf } from '../CommandPalette';
import { IMAGE_ACCEPT } from '../images';
import { FileIcon } from '../file-icon';
import { EntityChipIcon, type EntityRef } from '../components/entity-ref';
import { noteSubagentExternal } from '../ext-agent-logos';
import { subagentStatusLabel, useSessionPicks, type SessionPicksConn, type SubagentRun } from '../components/use-session-picks';

/**
 * 「+」附加面板(G12 统一 composer):浮在输入卡上方、与卡同宽(absolute left/right 0,锚
 * `.sx-composer`,经 ComposerCard overlays 槽渲染)。分区列表:
 * - 附件(图片功能,置首):图片选择——系统文件资源管理器,多选;欢迎页不传不渲染;
 * - 会话:左侧菜单同源全域会话+群聊(use-session-picks 单点),带筛选,点击插实体芯片;
 * - 子智能体/智能体团队(目录面; 「提前」恒显):agentsView/teamsView
 *   生效集,点击插 `$<id> `/`#<id> ` 软引用(模型契约不变);
 * - 后台命令(「单独分出」):本会话运行实例,点击插实体芯片开右栏页签;
 * - 命令/技能(普通态收起,/ 键盘直达不变);
 * - 文件:仅会话内(sessionId 在场);欢迎页无会话不渲染此区。
 * 插入即收口:调用面 onInsert/onInsertEntity 负责落文本/芯片+关面板+焦点回输入框。
 */
interface PlusPanelConn extends SessionPicksConn {
  commands(): Promise<{ commands: string[]; descriptions: Record<string, string>; supported: string[] }>;
  skillsGroups(root?: string): Promise<{
    groups: Array<{ source: string; project?: string; skills: Array<{ id: string; name?: string; description?: string; disabled?: boolean }> }>;
  }>;
  /** 智能体/团队区数据源(可选——桩面未挂即区块不渲染) */
  agentsView?(root?: string): Promise<{ builtins: Array<{ role: string; name: string }>; view: { entries: Array<{ id: string; name: string; shadowed?: boolean; externalAgent?: string }>; warnings: string[] } }>;
  teamsView?(root?: string): Promise<{ view: { entries: Array<{ id: string; name: string; shadowed?: boolean }>; warnings: string[] } }>;
  tree(sessionId: string, path?: string): Promise<{ entries: Array<{ name: string; kind: 'dir' | 'file' }>; truncated?: boolean }>;
  /** G14.128 工作区文件索引(文件区平铺:名+相对目录,最近改动优先);缺省回落 tree 浏览 */
  workspaceFiles?(root: string): Promise<{ files: Array<{ path: string; mtime: number }> }>;
}

function parentOf(path: string): string {
  const parts = path.split('/');
  parts.pop();
  return parts.join('/');
}

/** 内置命令描述 zh 面已上移 CommandPalette.cmdDescOf 单源(两面板同数据源同口径,
 *  渲染期 msg 求值随语言切换——原 getLanguage() 装载期取词在切换后滞后,一并退役) */

/** 组内筛选行(「+ 中所有组超过一定数量都支持内部筛选」):>6 行现身,与会话/技能既有
 *  筛选同款(.sx-plus-search);keydown stopPropagation=composer 键链不接管筛选输入 */
function PlusGroupFilter(props: { label: string; placeholder: string; value: string; onValue: (v: string) => void }): JSX.Element {
  return (
    <div className="sx-plus-search-wrap">
      <input
        type="text"
        className="sx-plus-search"
        aria-label={props.label}
        placeholder={props.placeholder}
        value={props.value}
        onChange={(e) => props.onValue(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </div>
  );
}

/** 组内筛选谓词单点(小写 includes:名称/说明/id 混查) */
const groupHit = (q: string, ...fields: Array<string | undefined>): boolean =>
  q === '' || fields.some((f) => (f ?? '').toLowerCase().includes(q));

export function ComposerPlusPanel({
  conn,
  sessionId,
  root,
  onInsert,
  onInsertEntity,
  currentJournalId,
  bgCommands,
  runtimeSubagents,
  onAttachImages,
  excludeCommands,
  extraCommands,
  atHint,
}: {
  conn: PlusPanelConn;
  /** 在场 = 会话内:文件区可浏览(tree);欢迎页不传 → 文件区不渲染 */
  sessionId?: string;
  /** 工作区 root(skills 的 project 组源);缺省只拉 user/learned */
  root?: string;
  onInsert: (text: string) => void;
  /** 选择会话 / 群聊 / 本会话后台命令，插入可点实体 chip */
  onInsertEntity?: (ref: EntityRef) => void;
  /** 当前会话 journalId（会话选择列表自动排除自身） */
  currentJournalId?: string;
  /** 当前会话后台命令清单（bgCommands 独立分区数据源；子智能体/团队引用由 $/# 面板承载） */
  bgCommands?: readonly EntityRef[];
  /** 当前会话临时分配的子智能体运行实例（sync spawn + 后台账本 spawn 同源；与目录定义分区隔离） */
  runtimeSubagents?: readonly SubagentRun[];
  /** 图片附件(置首区):文件选择承接(装载+钳制在调用面);未配不渲染附件区 */
  onAttachImages?: (files: File[]) => void;
  /** 命令区剔除项（群聊页 Sunx 无计划模式：'/plan' 不进 + 面板；普通会话缺省零变化） */
  excludeCommands?: readonly string[];
  /** 群聊专用命令（/stop /clear /continue）：daemon /commands 不列，由调用面补入面板；
   *  描述继续走 cmdDescOf 内置双语表。 */
  extraCommands?: readonly string[];
  /** 脚行 @ 提示文案（群聊裁定「@文件 换成 @群成员」）：缺省=添加文件 */
  atHint?: string;
}): JSX.Element {
  const [cmds, setCmds] = useState<Array<{ name: string; desc: string }> | null>(null);
  const [skills, setSkills] = useState<Array<{ id: string; desc: string; pluginId?: string }> | null>(null);
  /** 文件浏览当前目录('' = 会话 root)与目录项;null = 加载中 */
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<Array<{ name: string; kind: 'dir' | 'file' }> | null>(null);
  const [truncated, setTruncated] = useState(false);
  const filePickRef = useRef<HTMLInputElement | null>(null);
  /** 普通态(开发者模式关)命令/技能/子智能体/团队四区收起,面板内记忆展开态(裁定) */
  const dev = useDeveloperMode();
  const [showTools, setShowTools] = useState(false);

  useEffect(() => {
    let alive = true;
    conn.commands().then(
      (r) => {
        if (!alive) return;
        // G14.145 只列可用命令(supported 在场即过滤)+行内说明(descriptions 键不带斜杠,双键兼容)
        const supported = Array.isArray(r.supported) ? r.supported : [];
        const listed = r.commands
          .filter((c) => (supported.length === 0 || supported.includes(c)) && !(excludeCommands?.includes(c) ?? false))
          .map((c) => { const bare = c.replace(/^\//, ''); return { name: c, desc: r.descriptions[c] ?? r.descriptions[bare] ?? '' }; });
        // 群聊专用控制命令不在 daemon /commands 清单：调用面补入（去重/剔排除项）
        const names = new Set(listed.map((c) => c.name));
        const extra = (extraCommands ?? [])
          .filter((c) => !names.has(c) && !(excludeCommands?.includes(c) ?? false))
          .map((c) => ({ name: c, desc: '' }));
        setCmds([...listed, ...extra]);
      },
      () => {
        if (alive) setCmds([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, excludeCommands, extraCommands]);

  useEffect(() => {
    let alive = true;
    conn.skillsGroups(root).then(
      (r) => {
        if (!alive) return;
        const seen = new Set<string>(); // 跨源同 id 去重(面板单列,遮蔽裁决属装配面)
        const rows: Array<{ id: string; desc: string; pluginId?: string }> = [];
        for (const g of r.groups) {
          // 插件组行携带插件 id——描述行呈「插件 id·描述」，显示名恒裸名（用户面零前缀）
          const pluginId = g.source === 'plugin' && g.project !== undefined ? g.project : undefined;
          for (const s of g.skills) {
            if (s.disabled === true) continue; // 停用技能(加载开关)不进 + 面板技能区
            if (seen.has(s.id)) continue;
            seen.add(s.id);
            rows.push({ id: s.id, desc: s.description ?? s.name ?? '', ...(pluginId !== undefined ? { pluginId } : {}) });
          }
        }
        if (alive) setSkills(rows);
      },
      () => {
        if (alive) setSkills([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, root]);

  useEffect(() => {
    if (sessionId === undefined) return;
    let alive = true;
    setEntries(null);
    conn.tree(sessionId, path).then(
      (r) => {
        if (!alive) return;
        setEntries(r.entries);
        setTruncated(r.truncated === true);
      },
      () => {
        if (alive) setEntries([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, sessionId, path]);

  /** 智能体/团队区数据:内置四角色+生效集(builtin-first 去重,shadowed 行剔除);
   *  失败静默空列(区块显示「暂无」,不拖垮其余分区)。root 同 Chat 守卫(空/'default'=全局) */
  const [agents, setAgents] = useState<Array<{ id: string; name: string; externalAgent?: string }> | null>(null);
  const [teams, setTeams] = useState<Array<{ id: string; name: string }> | null>(null);
  useEffect(() => {
    if (conn.agentsView === undefined || conn.teamsView === undefined) return;
    const refRoot = root !== undefined && root !== '' && root !== 'default' ? root : undefined;
    let alive = true;
    void Promise.all([conn.agentsView(refRoot), conn.teamsView(refRoot)]).then(
      ([a, tv]) => {
        if (!alive) return;
        const defs: Array<{ id: string; name: string; externalAgent?: string }> = [
          ...a.builtins.map((b) => ({ id: b.role, name: b.name })),
          ...a.view.entries.filter((e) => e.shadowed !== true).map((e) => ({ id: e.id, name: e.name, ...(e.externalAgent !== undefined ? { externalAgent: e.externalAgent } : {}) })),
        ].filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i);
        for (const d of defs) {
          if (d.externalAgent !== undefined && d.externalAgent !== '') {
            noteSubagentExternal(d.id, d.externalAgent);
            if (d.name !== '') noteSubagentExternal(d.name, d.externalAgent);
          }
        }
        setAgents(defs);
        setTeams(tv.view.entries.filter((e) => e.shadowed !== true).map((e) => ({ id: e.id, name: e.name })));
      },
      () => {
        if (!alive) return;
        setAgents([]);
        setTeams([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, root]);

  /** G14.128 文件区平铺(工作区索引):名+相对目录后缀,最近改动优先;root 缺场回落 tree 浏览 */
  const [indexed, setIndexed] = useState<Array<{ rel: string; base: string; dir: string }> | null>(null);
  useEffect(() => {
    if (root === undefined || root === '' || conn.workspaceFiles === undefined) {
      setIndexed(null);
      return;
    }
    let alive = true;
    conn.workspaceFiles(root).then(
      (r) => {
        if (!alive) return;
        setIndexed(
          r.files.slice(0, 60).map((f) => {
            const si = f.path.lastIndexOf('/');
            return {
              rel: f.path,
              base: si < 0 ? f.path : f.path.slice(si + 1),
              dir: si < 0 ? '' : f.path.slice(0, si + 1),
            };
          }),
        );
      },
      () => {
        if (alive) setIndexed(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, root]);

  /** 左侧菜单会话清单（use-session-picks 共享 hook 单点：＋ 面板与 @ 面板同源） */
  const sessionPicks = useSessionPicks(conn, currentJournalId);
  const [sessionQuery, setSessionQuery] = useState('');
  /** 技能筛选(「技能下面也要添加一行筛选框」) */
  const [skillQuery, setSkillQuery] = useState('');
  /** 组内筛选态(2026-12-22 裁定「+ 中所有组超过一定数量都支持内部筛选」):>6 行现身 */
  const [runtimeQuery, setRuntimeQuery] = useState('');
  const [defsQuery, setDefsQuery] = useState('');
  const [teamQuery, setTeamQuery] = useState('');
  const [bgQuery, setBgQuery] = useState('');
  const [cmdQuery, setCmdQuery] = useState('');
  const [fileQuery, setFileQuery] = useState('');
  const filteredSessions = useMemo(() => {
    if (sessionPicks === null) return null;
    const q = sessionQuery.trim().toLowerCase();
    if (q === '') return sessionPicks.slice(0, 40);
    return sessionPicks
      .filter((it) => it.ref.label.toLowerCase().includes(q) || it.source.toLowerCase().includes(q) || it.ref.id.toLowerCase().includes(q))
      .slice(0, 40);
  }, [sessionPicks, sessionQuery]);

  /** 高度不足量测(「不足以展示全部弹窗高度就把输入框整体覆盖」):锚上方空间
   *  < 满高 360 即挂 cover 类——面板整体下移覆盖 composer,不再向上裁切 */
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [cover, setCover] = useState(false);
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (el === null) return;
    const r = el.getBoundingClientRect();
    if (r.top < 8) {
      // 不止挂 cover:面板底边钉到 composer 卡底——完全覆盖,卡体任何部分不得从面板下露出
      // (「要完全覆盖,还不够就再往下露出」:foot 行漏出即红)
      setCover(true);
      el.style.bottom = '0px';
    } else setCover(false);
  }, []);
  return (
    <div ref={panelRef} className={'sx-plus-panel' + (cover ? ' cover' : '')} role="menu" aria-label={msg('composer.plus.panelAria')}>
      <div className="sx-plus-scroll">
      {/* 附件区(置首):图片选择开系统文件资源管理器;隐藏 input 承接 onChange */}
      {onAttachImages !== undefined && (
        <>
          <div className="sx-plus-sec">{msg('composer.plus.attach')}</div>
          <button
            type="button"
            role="menuitem"
            className="sx-plus-row"
            data-tip={msg('composer.plus.pickImagesTip')}
            onClick={() => filePickRef.current?.click()}
          >
            <ImagePlus size={14} strokeWidth={1.75} aria-hidden="true" />
            <span className="sx-plus-name">{msg('composer.plus.pickImages')}</span>
          </button>
          <input
            ref={filePickRef}
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            className="sx-plus-file-input"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = ''; // 重置:同批文件可重复选择
              if (files.length > 0) onAttachImages(files);
            }}
          />
        </>
      )}
      {/*  会话引用区（普通态常显，use-session-picks 单点聚合，点击插入可点芯片） */}
      {onInsertEntity !== undefined && sessionPicks !== null && (
        <>
          <div className="sx-plus-sec">{msg('sidebar.section.sessions')}</div>
          {sessionPicks !== null && sessionPicks.length > 6 && (
            <PlusGroupFilter label={msg('composer.plus.filterSessions')} placeholder={msg('composer.plus.filterSessionsPh')} value={sessionQuery} onValue={setSessionQuery} />
          )}
          {filteredSessions === null && <div className="sx-plus-empty">{msg('common.status.loading')}</div>}
          {filteredSessions !== null && filteredSessions.length === 0 && (
            <div className="sx-plus-empty">{msg('sidebar.group.noSessions')}</div>
          )}
          {filteredSessions?.map((it) => (
            <button
              key={`${it.ref.kind}:${it.ref.id}`}
              type="button"
              role="menuitem"
              className="sx-plus-row"
              onClick={() => onInsertEntity(it.ref)}
            >
              <EntityChipIcon kind={it.ref.kind} platform={it.ref.platform} agent={it.ref.label !== '' ? it.ref.label : it.ref.id} />
              <span className="sx-plus-name">{it.ref.label}</span>
              {it.source !== '' && <span className="sx-plus-desc">{it.source}</span>}
            </button>
          ))}
        </>
      )}
      {/*  临时分配的子智能体运行实例（右栏子智能体页签同源：sync spawn + 后台账本 spawn）：
          与下方目录定义分区隔离；外置智能体按 externalAgent 出官方产品图标（内置 Bot 兜底） */}
      {onInsertEntity !== undefined && runtimeSubagents !== undefined && runtimeSubagents.length > 0 && (
        <>
          <div className="sx-plus-sec">{msg('composer.plus.subagents')}</div>
          {runtimeSubagents.length > 6 && (
            <PlusGroupFilter label={msg('composer.plus.filterSubagents')} placeholder={msg('composer.plus.filterSubagentsPh')} value={runtimeQuery} onValue={setRuntimeQuery} />
          )}
          {runtimeSubagents
            .filter((r) => groupHit(runtimeQuery.trim().toLowerCase(), r.label))
            .map((r) => (
            <button
              key={`run:${r.key}`}
              type="button"
              role="menuitem"
              className="sx-plus-row"
              onClick={() => {
                onInsertEntity({
                  kind: 'subagent',
                  id: r.key,
                  label: r.label,
                  ...(r.externalAgent !== undefined && r.externalAgent !== '' ? { externalAgent: r.externalAgent } : {}),
                });
              }}
            >
              <EntityChipIcon kind="subagent" agent={r.label} external={r.externalAgent} />
              <span className="sx-plus-name">{r.label}</span>
              {r.status !== undefined && <span className="sx-plus-desc">{subagentStatusLabel(r.status)}</span>}
            </button>
            ))}
        </>
      )}
      {/*  「+ 中已有子智能体和团队,将他们提前,后台命令单独分出」：
          目录子智能体定义/智能体团队分区提前至会话区后（恒显,不再折叠）；行只显显示名——
          id 不上屏(「用户不关心 id」)。 协议统一：点击插 ⟦  名称⟧ 实体
          chip（发送期展开 subagent:/team: mdlink，与气泡同件）。 */}
      {conn.agentsView !== undefined && (
        <>
          <div className="sx-plus-sec">{msg('sidebar.subagent.definitions')}</div>
          {agents === null && <div className="sx-plus-empty">{msg('common.status.loading')}</div>}
          {agents !== null && agents.length === 0 && <div className="sx-plus-empty">{msg('composer.plus.noSubagentDefs')}</div>}
          {agents !== null && agents.length > 6 && (
            <PlusGroupFilter label={msg('composer.plus.filterSubagentDefs')} placeholder={msg('composer.plus.filterSubagentDefsPh')} value={defsQuery} onValue={setDefsQuery} />
          )}
          {agents
            ?.filter((a) => groupHit(defsQuery.trim().toLowerCase(), a.name, a.id))
            .map((a) => (
            <button
              key={`$${a.id}`}
              type="button"
              role="menuitem"
              className="sx-plus-row"
              onClick={() => {
                if (onInsertEntity !== undefined) {
                  onInsertEntity({
                    kind: 'subagent',
                    id: a.id,
                    label: a.name !== '' ? a.name : a.id,
                    ...(a.externalAgent !== undefined && a.externalAgent !== '' ? { externalAgent: a.externalAgent } : {}),
                  });
                } else onInsert(`$${a.id} `);
              }}
            >
              <EntityChipIcon kind="subagent" agent={a.id} external={a.externalAgent} />
              <span className="sx-plus-name">{a.name}</span>
            </button>
            ))}
        </>
      )}
      {conn.teamsView !== undefined && (
        <>
          <div className="sx-plus-sec">{msg('settings.nav.teams')}</div>
          {teams === null && <div className="sx-plus-empty">{msg('common.status.loading')}</div>}
          {teams !== null && teams.length === 0 && <div className="sx-plus-empty">{msg('composer.plus.noTeams')}</div>}
          {teams !== null && teams.length > 6 && (
            <PlusGroupFilter label={msg('composer.plus.filterTeams')} placeholder={msg('composer.plus.filterTeamsPh')} value={teamQuery} onValue={setTeamQuery} />
          )}
          {teams
            ?.filter((tm) => groupHit(teamQuery.trim().toLowerCase(), tm.name, tm.id))
            .map((tm) => (
            <button
              key={`#${tm.id}`}
              type="button"
              role="menuitem"
              className="sx-plus-row"
              onClick={() => {
                if (onInsertEntity !== undefined) onInsertEntity({ kind: 'team', id: tm.id, label: tm.name !== '' ? tm.name : tm.id });
                else onInsert(`#${tm.id} `);
              }}
            >
              <EntityChipIcon kind="team" />
              <span className="sx-plus-name">{tm.name}</span>
            </button>
            ))}
        </>
      )}
      {/* 后台命令独立分区：本会话运行实例 entity chip，点击开右栏后台命令页签；
          子智能体运行实例在独立「临时分配的子智能体」区（与目录定义分区隔离） */}
      {onInsertEntity !== undefined && bgCommands !== undefined && bgCommands.length > 0 && (
        <>
          <div className="sx-plus-sec">{msg('tabs.registry.bgtasks')}</div>
          {bgCommands.length > 6 && (
            <PlusGroupFilter label={msg('composer.plus.filterBgCommands')} placeholder={msg('composer.plus.filterBgCommandsPh')} value={bgQuery} onValue={setBgQuery} />
          )}
          {bgCommands
            .filter((ent) => groupHit(bgQuery.trim().toLowerCase(), ent.label, ent.id))
            .map((ent) => (
            <button
              key={`${ent.kind}:${ent.id}`}
              type="button"
              role="menuitem"
              className="sx-plus-row"
              onClick={() => onInsertEntity(ent)}
            >
              <EntityChipIcon kind={ent.kind} platform={ent.platform} agent={ent.label} external={ent.externalAgent} />
              <span className="sx-plus-name">{ent.label}</span>
            </button>
            ))}
        </>
      )}
      {/*  裁定:命令/技能分区普通态收起(逃生面:/ 键盘直达不变;子智能体/团队已提前恒显) */}
      {!dev && (
        <button type="button" role="menuitem" className="sx-plus-row" aria-expanded={showTools} onClick={() => setShowTools((v) => !v)}>
          {showTools ? <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" /> : <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />}
          <span className="sx-plus-name">{showTools ? msg('composer.plus.hideTools') : msg('composer.plus.browseTools')}</span>
        </button>
      )}
      {/* 引用区已退役(改为技能区后的 智能体/智能体团队 实体分组——见下) */}
      {(dev || showTools) && (
        <>
      <div className="sx-plus-sec">{msg('composer.plus.commands')}</div>
      {cmds === null && <div className="sx-plus-empty">{msg('common.status.loading')}</div>}
      {cmds !== null && cmds.length === 0 && <div className="sx-plus-empty">{msg('composer.plus.noCommands')}</div>}
      {cmds !== null && cmds.length > 6 && (
        <PlusGroupFilter label={msg('composer.plus.filterCommands')} placeholder={msg('composer.plus.filterCommandsPh')} value={cmdQuery} onValue={setCmdQuery} />
      )}
      {cmds
        ?.filter((c) => groupHit(cmdQuery.trim().toLowerCase(), c.name, c.desc))
        .map((c) => (
        <button
          key={c.name}
          type="button"
          role="menuitem"
          className="sx-plus-row"
          data-tip={cmdDescOf(c.name, c.desc)}
          onClick={() => {
            if (onInsertEntity !== undefined) {
              const bare = c.name.replace(/^\//, '');
              onInsertEntity({ kind: 'cmd', id: bare, label: bare });
            } else onInsert(c.name + ' ');
          }}
        >
          <EntityChipIcon kind="cmd" />
          {/*  「+ 中的命令应该去掉 /,有图标了」:行显裸命令词(类型由 ⌘ 图标
              表达;插入面仍用 c.name 原形,显示层单点剥斜杠,主对话/欢迎页/辅助对话/编辑卡全入口生效) */}
          <span className="sx-plus-name">{c.name.replace(/^\//, '')}</span>
          <span className="sx-plus-desc">{cmdDescOf(c.name, c.desc)}</span>
        </button>
        ))}
      <div className="sx-plus-sec">{msg('settings.nav.skills')}</div>
      {/*  「技能下面也要添加一行筛选框」:清单 >6 行才弹(零噪音,会话区同口径) */}
      {skills !== null && skills.length > 6 && (
        <PlusGroupFilter label={msg('composer.plus.filterSkills')} placeholder={msg('composer.plus.filterSkillsPh')} value={skillQuery} onValue={setSkillQuery} />
      )}
      {skills === null && <div className="sx-plus-empty">{msg('common.status.loading')}</div>}
      {skills !== null && skills.length === 0 && <div className="sx-plus-empty">{msg('composer.plus.noSkills')}</div>}
      {skills
        ?.filter((s) => skillQuery.trim() === '' || s.id.toLowerCase().includes(skillQuery.trim().toLowerCase()) || s.desc.toLowerCase().includes(skillQuery.trim().toLowerCase()) || (s.pluginId ?? '').toLowerCase().includes(skillQuery.trim().toLowerCase()))
        .map((s) => (
          <button
            key={s.id}
            type="button"
            role="menuitem"
            className="sx-plus-row"
            data-tip={s.pluginId !== undefined ? `${s.pluginId} · ${s.desc}` : s.desc}
            onClick={() => {
              // B-P1：插入实体 id 恒全名（用户面显示裸名，双击/模型侧解析走全名）；纯文本回落行同样全名
              if (onInsertEntity !== undefined) onInsertEntity({ kind: 'skill', id: s.id, label: s.id.split(':').pop() ?? s.id });
              else onInsert(`/${s.id} `);
            }}
          >
            <EntityChipIcon kind="skill" />
            <span className="sx-plus-name">{s.id.split(':').pop() ?? s.id}</span>
            <span className="sx-plus-desc">{s.pluginId !== undefined ? `${s.pluginId} · ${s.desc}` : s.desc}</span>
          </button>
        ))}
        </>
      )}
      {/* G14.128 文件区:root 索引在场即渲染(欢迎页也可用);否则会话内回落 tree 浏览 */}
      {(indexed !== null || sessionId !== undefined) && (
        <>
          <div className="sx-plus-sec">{msg('composer.plus.addFile')}</div>
          {indexed !== null ? (
            <>
              {/* G14.128 平铺索引:名+相对目录后缀(@ 同源),点击插入 @相对路径 */}
              {indexed.length === 0 && <div className="sx-plus-empty">{msg('settings.permissions.state.empty')}</div>}
              {indexed.length > 6 && (
                <PlusGroupFilter label={msg('composer.plus.filterFiles')} placeholder={msg('composer.plus.filterFilesPh')} value={fileQuery} onValue={setFileQuery} />
              )}
              {indexed
                .filter((f) => groupHit(fileQuery.trim().toLowerCase(), f.base, f.rel, f.dir))
                .map((f) => (
                <button key={f.rel} type="button" role="menuitem" className="sx-plus-row" onClick={() => onInsert(`@${f.rel} `)}>
                  <FileIcon path={f.rel} />
                  <span className="sx-plus-name">{f.base}</span>
                  {f.dir !== '' && <span className="sx-plus-desc">{f.dir}</span>}
                </button>
                ))}
            </>
          ) : (
            <>
              {path !== '' && (
                <button
                  type="button"
                  role="menuitem"
                  className="sx-plus-row"
                  onClick={() => setPath(parentOf(path))}
                >
                  <span className="sx-plus-name">../</span>
                  <span className="sx-plus-desc">{path}</span>
                </button>
              )}
              {entries === null && <div className="sx-plus-empty">{msg('common.status.loading')}</div>}
              {entries !== null && entries.length === 0 && <div className="sx-plus-empty">{msg('settings.permissions.state.empty')}</div>}
              {entries?.map((e) => {
                const rel = path === '' ? e.name : `${path}/${e.name}`;
                return e.kind === 'dir' ? (
                  <button key={rel} type="button" role="menuitem" className="sx-plus-row" onClick={() => setPath(rel)}>
                    <FileIcon path={rel} folder />
                    <span className="sx-plus-name">{e.name}/</span>
                  </button>
                ) : (
                  <button key={rel} type="button" role="menuitem" className="sx-plus-row" onClick={() => onInsert(`@${rel} `)}>
                    <FileIcon path={rel} />
                    <span className="sx-plus-name">{e.name}</span>
                  </button>
                );
              })}
              {truncated && <div className="sx-plus-empty">{msg('composer.plus.truncated')}</div>}
            </>
          )}
        </>
      )}
      </div>
      {/* 快捷键提示脚行:钉底恒显——@ 添加文件(atHint 可换,群聊=群成员) / 选择命令或技能 / $ # 引用 / Ctrl+V 粘贴图片 */}
      <div className="sx-plus-foot">
        <span className="sx-plus-hint"><kbd>@</kbd>{atHint ?? msg('welcome.composer.addContext')}</span>
        <span className="sx-plus-hint"><kbd>/</kbd>{msg('composer.plus.pickCmdOrSkill')}</span>
        <span className="sx-plus-hint"><kbd>$</kbd>{msg('composer.plus.subagents')}</span>
        <span className="sx-plus-hint"><kbd>#</kbd>{msg('tabs.registry.agentTeams')}</span>
        <span className="sx-plus-hint"><kbd>Ctrl+V</kbd>{msg('composer.plus.pasteImage')}</span>
      </div>
    </div>
  );
}
