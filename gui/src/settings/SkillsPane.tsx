import { normalizeMarkdownLinkPaths } from '../md-link-paths';
import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Check, Copy, SquarePen } from 'lucide-react';
import { useCopyFeedback } from '../use-copy-feedback';
import { MD_REHYPE_PLUGINS, MD_REMARK_PLUGINS, keepUrl, mdComponentsPlain } from '../pages/chat/md-render';
import { msg } from '../i18n';
import type { MessageKey } from '../i18n';
import { errText } from '../ui-util';
import { swrGet, swrSet } from '../swr-cache';
import type { SkillsGroup, SettingsView } from '../connection';
import { Select } from '../components/controls';
import { SearchBar, Switch, ScopeSelect } from './components';
import type { ScopeSelectConn } from './components';
import { ModalShell } from '../components/modal-shell';
import { SkillMeta } from '../components/skill-meta';
import { parseFrontmatterFields } from '../../../src/frontmatter';

/**
 * G8c T9 技能面板(设置·技能页):技能清单视图——工具栏(两件套)前端
 * **项目下拉**+搜索(200ms 防抖,弹性)+ 来源筛选(全部来源/项目/全局/学习沉淀)。项目下拉
 * (「设置页所有项目选择复用工作区项目下拉框」)=ScopeSelect v2 统一件
 * (allowAllProjects):行=「全部项目」(跨项目视图)+'全局'+各注册项目(scopeConn=壳
 * SettingsShellConn 直传——行图标/筛选/行⋯编辑族/添加弹窗全组件;缺席=静态行降级)。
 * target 数据面三分:
 * - 'all'(缺省,即原 scope=all 跨项目全量视图):`skillsGroups(undefined, true)`——**壳层不下发
 *   root**,本面自持 scope=all 拉取(user 全局 + 注册项目域逐项目分组);拉取不带 root=无锚链,
 *   user 组遮蔽富化省字段(daemon enrichSkillsGroups 裁定:无项目上下文无从遮蔽)。
 * - ''(全局):`skillsGroups(undefined)`——仅 user 组(userSkillsDir 全局可扫)。
 * - 项目 root:`skillsGroups(root)`——该 root 链三组(project/user/learned)+遮蔽富化。
 * 切换即重拉(本面只读,无写面);'all' 态**不上抛壳层**(targetRoot 模型无 'all' 值——壳层
 * 不感知,其他页目标不受影响);'全局'/项目两态经 onScopeChange 上抛同步壳 targetRoot。
 * 跨源同 id 去重(装载序先者胜=遮蔽裁决生效源,ComposerPlusPanel 同口径;'all' 视图跨项目
 * 同 id 亦由先者胜收一张卡)。
 * Task 25 遮蔽标注:行带 daemon 富化 shadowedBy(catalog listSkills 链上裁决)→ 卡灰显 +
 * 「被 <来源> 同名技能遮蔽」角标(sourceDir 随行,id 悬停 tip;字段在场才渲染——gating 契约
 * 沿 T23,MCP/agents 遮蔽标同语言;'all' 态省字段即零标注)。
 */
export interface SkillsPaneConn {
  skillsGroups(root?: string, all?: boolean): Promise<{ groups: SkillsGroup[] }>;
  /** 停用清单读写(加载开关):settings keys 行取 disabledSkills 生效值(逗号分隔绝对
   *  路径);toggle 经 PUT scope='global' 写回(开关=全局语义,技能装载面跨项目统一) */
  settings(root?: string): Promise<SettingsView>;
  putSettings(scope: 'project' | 'global', root: string | undefined, updates: Record<string, string | number | null>): Promise<void>;
  /** SKILL.md 原文(点击描述弹窗);缺失时卡片描述不可点 */
  skillBody?(dir: string, root?: string): Promise<{ body: string }>;
}

/** 项目下拉 target:'all'=跨项目视图(原 scope=all 数据面);''=全局;其余=项目 root */
type SkillsTarget = 'all' | '' | string;

/** 来源筛选项值 */
type SourceFilter = 'all' | SkillsGroup['source'];

/** 来源筛选项(值恒定;标签渲染期 msg() 求值——G14.213 设置面 i18n,模块常量不冻结文案) */
const SOURCE_FILTER_OPTIONS: ReadonlyArray<{ v: SourceFilter; key: MessageKey }> = [
  { v: 'all', key: 'settings.skills.filter.all' },
  { v: 'project', key: 'agent.scope.project' },
  { v: 'user', key: 'agent.scope.global' },
  { v: 'learned', key: 'settings.skills.source.learned' },
  { v: 'plugin', key: 'settings.nav.plugins' },
];
const sourceFilterOptions = (): Array<{ v: SourceFilter; l: string }> =>
  SOURCE_FILTER_OPTIONS.map((o) => ({ v: o.v, l: msg(o.key) }));

interface SkillRow {
  readonly id: string;
  readonly name?: string;
  readonly desc: string;
  readonly source: SkillsGroup['source'];
  /** 项目归属显示名('all' 视图的 project/learned 行;user 行无) */
  readonly project?: string;
  /** T25 遮蔽标注(daemon 富化):同 id 被更高优先来源遮蔽的胜者来源名——字段在场才灰显+角标 */
  readonly shadowedBy?: string;
  /** 条目落盘目录绝对路径(逐行携带):加载开关落点键+卡片路径行(id 跨源撞名,路径唯一) */
  readonly sourceDir?: string;
  /** 停用标注(disabledSkills 绝对路径命中;true=开关关=不装载) */
  readonly disabled?: boolean;
}

interface SkillsPaneProps {
  readonly conn: SkillsPaneConn;
  /** 作用域选择器连接面(统一件):壳 SettingsShellConn 直传(ResourceToolbar 同款
   *  object 收窄直转 ScopeSelectConn);缺席=ScopeSelect 静态行降级(直渲/桩测) */
  readonly scopeConn?: object;
  /** 导航标题(aria-label/标题行) */
  readonly title: string;
  /** 项目下拉上抛口('全局'/项目两态同步壳 targetRoot;'all' 态不上抛——壳层
   *  targetRoot 无 'all' 值,本面自持;未接(直接渲染/桩测)时切换不回写) */
  readonly onScopeChange?: (targetRoot: string) => void;
  /** T21 config-changed 订阅 tick(skills 资源计数——外部改动信号,变化即重拉;未消费可忽略) */
  readonly refreshTick?: number;
  /** 「在会话中创建」：壳下发上抛链——工具栏钮点击退设置层回欢迎页预填示例提示词
   *  （默认全局作用域，见 settings/create-in-chat.ts）；未接（直接渲染/桩测）不渲染钮 */
  readonly onCreateInChat?: () => void;
}

export function SkillsPane({ conn, scopeConn, title, onScopeChange, refreshTick, onCreateInChat }: SkillsPaneProps): JSX.Element {
  /** 平铺技能行(null = 加载中) */
  const [skills, setSkills] = useState<SkillRow[] | null>(() => swrGet<SkillRow[]>(conn, 'settings:skills:all') ?? null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  /** 项目下拉 target(本面自持;'all'=缺省跨项目视图,即原 scope=all 数据面。壳 targetRoot
   *  不感知 'all'——切到 全局/项目 才上抛同步壳状态) */
  const [target, setTarget] = useState<SkillsTarget>('all');
  /** 停用清单(加载开关):绝对路径集;envLock=键来自真导出环境变量(GUI 禁编惯例,开关禁点) */
  const [disabledDirs, setDisabledDirs] = useState<ReadonlySet<string>>(new Set());
  const [envLocked, setEnvLocked] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** SKILL.md 弹窗:id+元数据+正文(null=加载中);Esc/遮罩/× 关闭 */
  const [preview, setPreview] = useState<{
    id: string; name?: string; description?: string; version?: string; sourceDir?: string;
    metadata?: Record<string, unknown>; body: string | null;
  } | null>(null);
  const openPreview = (row: SkillRow): void => {
    if (conn.skillBody === undefined || row.sourceDir === undefined) return;
    setPreview({
      id: row.id,
      ...(row.name !== undefined ? { name: row.name } : {}),
      ...(row.desc !== '' ? { description: row.desc } : {}),
      sourceDir: row.sourceDir,
      body: null,
    });
    conn.skillBody(row.sourceDir, target === 'all' || target === '' ? undefined : target).then(
      (r) => {
        const fields = parseFrontmatterFields(r.body);
        const strOf = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
        const body = r.body.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '');
        setPreview((p) => (p !== null && p.id === row.id ? {
          ...p,
          ...(strOf(fields.name) !== undefined ? { name: strOf(fields.name) } : {}),
          ...(strOf(fields.description) !== undefined ? { description: strOf(fields.description) } : {}),
          ...(strOf(fields.version) !== undefined ? { version: strOf(fields.version) } : {}),
          metadata: fields as Record<string, unknown>,
          body,
        } : p));
      },
      (err: unknown) => setPreview((p) => (p !== null && p.id === row.id ? { ...p, body: `> ${errText(err)}` } : p)),
    );
  };

  /** settings 视图 → 停用集合+env 锁态(初态拉取与切换落定回读两面共用单点) */
  const applyDisabledView = (view: SettingsView): void => {
    const row = view.keys.find((k) => k.key === 'disabledSkills');
    const raw = typeof row?.value === 'string' ? row.value : '';
    setDisabledDirs(new Set(raw.split(',').map((p) => p.trim()).filter((p) => p !== '')));
    setEnvLocked(row?.envOverride === true);
  };
  /** 设置值拉取(开关初态):settings keys 行 disabledSkills;失败静默(全开缺省,开关仍可写) */
  useEffect(() => {
    let alive = true;
    conn.settings().then(
      (view) => {
        if (alive) applyDisabledView(view);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [conn, refreshTick]);

  /** 开关切换:乐观翻面+PUT 全局档写回(值=全清单 CSV,空=删键),落定后回读 settings 对账;
   *  失败回读兜底恢复真值。写回值用路径原文(后台归一 win32 大小写) */
  const toggleSkill = (row: SkillRow): void => {
    if (row.sourceDir === undefined || busyId !== null || envLocked) return;
    // 方向以 disabledDirs 权威源判定(行 disabled 标注只在拉取时落一次,拨完不回流——双向都看集合)
    const isOff = disabledDirs.has(row.sourceDir);
    const next = new Set(disabledDirs);
    if (isOff) next.delete(row.sourceDir);
    else next.add(row.sourceDir);
    setDisabledDirs(next);
    setBusyId(row.id);
    const csv = [...next].join(',');
    void conn
      .putSettings('global', undefined, { disabledSkills: csv === '' ? null : csv })
      .catch(() => undefined)
      .then(() => conn.settings())
      .then(applyDisabledView)
      .catch(() => undefined)
      .finally(() => setBusyId(null));
  };

  useEffect(() => {
    let alive = true;
    // target 数据面三分(头注):'all'=scope=all 不带 root(壳层不下发 root,本面自持拉取);
    // ''=仅全局;项目 root=该链三组
    const fetchRoot = target === 'all' || target === '' ? undefined : target;
    conn.skillsGroups(fetchRoot, target === 'all' ? true : undefined).then(
      (v) => {
        if (!alive) return;
        //  「项目名无法区分,需要绝对路径」:跨组不再按 id 去重——同名技能跨
        // 项目/跨来源各是各的卡(各带路径行+独立加载开关),遮蔽关系由 shadowedBy 角标表达;
        // 组内去重仍由 daemon 装载序承担(先者胜)
        const seen = new Set<string>();
        const rows: SkillRow[] = [];
        for (const g of v.groups) {
          for (const s of g.skills) {
            const key = `${g.source}|${g.project ?? ''}|${s.sourceDir ?? s.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            rows.push({
              id: s.id,
              ...(s.name !== undefined ? { name: s.name } : {}),
              desc: s.description ?? s.name ?? '',
              source: g.source,
              ...(g.project !== undefined ? { project: g.project } : {}),
              // T25 富化字段透传(字段在场才带——gating 契约沿 T23,无富化行零标注)
              ...(s.shadowedBy !== undefined ? { shadowedBy: s.shadowedBy } : {}),
              ...(s.sourceDir !== undefined ? { sourceDir: s.sourceDir } : {}),
            });
          }
        }
        swrSet(conn, `settings:skills:${target}`, rows);
        setSkills(rows);
        setLoadError('');
      },
      (err: unknown) => {
        if (alive) setLoadError(errText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, target, refreshTick]); // refreshTick 变化=外部改动信号 → 重拉(config-changed 订阅消费面)

  /** 搜索+来源叠加:id/描述大小写不敏感包含;空查询/全部=不限(项目维度已由 target 收窄) */
  const filtered = useMemo(() => {
    if (skills === null) return null;
    const q = query.trim().toLowerCase();
    return skills.filter(
      (s) => (sourceFilter === 'all' || s.source === sourceFilter) && (q === '' || s.id.toLowerCase().includes(q) || s.desc.toLowerCase().includes(q)),
    );
  }, [skills, query, sourceFilter]);

  /** 分节展示(「用不同的开头分组分开展示」):按来源(+项目)分组各成节——
   *  项目(逐项目)/全局/学习沉淀,节头=来源标签+项目名+条数;节序 project→user→learned(与
   *  装载优先级链一致;'all' 视图 payload 为 user 先行,此处统一归序);空节(搜索/来源过滤后
   *  无匹配)不渲染 */
  const sections = useMemo(() => {
    if (filtered === null) return null;
    const rank: Record<SkillsGroup['source'], number> = { project: 0, user: 1, learned: 2, plugin: 3 };
    const map = new Map<string, { rank: number; label: string; rows: SkillRow[] }>();
    for (const s of filtered) {
      const key = `${s.source}|${s.project ?? ''}`;
      let sec = map.get(key);
      if (sec === undefined) {
        const srcLabel = s.source === 'project' ? msg('agent.scope.project') : s.source === 'user' ? msg('agent.scope.global') : s.source === 'plugin' ? msg('settings.nav.plugins') : msg('settings.skills.source.learned');
        sec = { rank: rank[s.source], label: s.project !== undefined ? `${srcLabel} · ${s.project}` : srcLabel, rows: [] };
        map.set(key, sec);
      }
      sec.rows.push(s);
    }
    return [...map.values()].sort((a, b) => a.rank - b.rank);
  }, [filtered]);

  /** 项目下拉选择:'all' 只落本面(壳层不下发 root);其余上抛同步壳 targetRoot */
  const pickTarget = (v: string): void => {
    setTarget(v);
    if (v !== 'all') onScopeChange?.(v);
  };

  return (
    <section className="sx-settings-form sx-settings-body" aria-label={`settings pane ${title}`}>
      <h2>{title}</h2>
      {loadError !== '' && <p className="home-error" role="alert">{loadError}</p>}
      <div className="sx-res-toolbar">
        {/* 项目下拉=ScopeSelect v2 统一件(裁定「设置页所有项目选择复用工作区项目下拉
            框」):allowAllProjects=「全部项目」跨项目视图行;触发条前缀图标随选中目标;行编辑族/
            添加弹窗随 scopeConn 在座 */}
        <ScopeSelect root={target} onChange={pickTarget} allowAllProjects conn={scopeConn as ScopeSelectConn | undefined} />
        <SearchBar value={query} onChange={setQuery} placeholder={msg('settings.skills.search.placeholder')} />
        <div className="sx-skills-filter">
          <Select
            ariaLabel="skills source"
            value={sourceFilter}
            options={sourceFilterOptions()}
            onChange={(v) => setSourceFilter(v as SourceFilter)}
          />
        </div>
        {/* 「在会话中创建」(与 Agents/Teams/Mcp 工具栏同款钮):退设置层回欢迎页
            预填示例提示词(默认全局作用域);本面无「+ 新增」——此钮即本面唯一创建入口 */}
        {onCreateInChat !== undefined && (
          <button type="button" className="sx-add-button sx-create-in-chat" aria-label={msg('common.action.createInChat')} onClick={onCreateInChat}>
            <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
            {msg('common.action.createInChat')}
          </button>
        )}
      </div>
      {filtered === null && loadError === '' && <p className="home-loading">{msg('settings.skills.status.loading')}</p>}
      {filtered !== null && filtered.length === 0 && (
        <p className="home-loading">
          {query.trim() === '' && sourceFilter === 'all' ? msg('settings.skills.status.empty') : msg('settings.skills.status.noMatches')}
        </p>
      )}
      {sections !== null && sections.length > 0 && sections.map((sec) => (
        <section key={`${sec.rank}:${sec.label}`} className="sx-skill-section" aria-label={sec.label}>
          <h3 className="sx-skill-section-head">
            {sec.label}
            <span className="sx-skill-section-count">{msg('settings.skills.status.count', { count: sec.rows.length })}</span>
          </h3>
          <div className="sx-skill-grid">
            {sec.rows.map((s) => (
              // 开关态以 disabledDirs 集合为权威源(乐观翻面+落定回读都落在这里;行 disabled 标注仅
              // 无路径行的静态兜底)
              (() => {
                const off = s.sourceDir !== undefined ? disabledDirs.has(s.sourceDir) : s.disabled === true;
                return (
              <div key={s.id} className={`sx-card sx-skill-card${s.shadowedBy !== undefined ? ' shadowed' : ''}`}>
              <div className="sx-skill-head">
                <span className="sx-skill-id" data-tip={s.sourceDir}>{s.id}</span>
                {s.shadowedBy !== undefined && (
                  <span className="sx-shadow-tag">
                    {s.shadowedBy === 'project'
                      ? msg('agent.status.shadowedByProject')
                      : s.shadowedBy === 'user'
                        ? msg('settings.skills.state.shadowedByGlobal')
                        : s.shadowedBy === 'learned'
                          ? msg('settings.skills.state.shadowedByLearned')
                          : s.shadowedBy === 'plugin'
                            ? msg('settings.skills.state.shadowedByPlugin')
                            : msg('settings.skills.state.shadowedBySource', { source: s.shadowedBy })}
                  </span>
                )}
                {/* 加载开关(「项目标签位置换开关,控制是否加载,默认开启」):
                    落点=sourceDir 绝对路径;env 覆盖行禁编(设置页惯例);写回=全局档 disabledSkills */}
                <Switch
                  on={!off}
                  onToggle={() => toggleSkill(s)}
                  ariaLabel={msg('settings.skills.aria.load', { id: s.id })}
                  title={envLocked ? msg('settings.skills.hint.envLocked') : off ? msg('settings.skills.state.disabled') : msg('settings.skills.state.loaded')}
                  disabled={envLocked || busyId !== null || s.sourceDir === undefined}
                />
              </div>
              {s.desc !== '' && (conn.skillBody !== undefined && s.sourceDir !== undefined ? (
                <button type="button" className="sx-skill-desc sx-skill-desc-btn" data-tip={s.desc} onClick={() => openPreview(s)}>
                  {s.desc}
                </button>
              ) : (
                <span className="sx-skill-desc">{s.desc}</span>
              ))}
              {s.sourceDir !== undefined && (
                <span className="sx-skill-dir" data-tip={s.sourceDir}>{s.sourceDir}</span>
              )}
            </div>
              );
            })()
            ))}
          </div>
        </section>
      ))}
      {preview !== null && (
        <SkillPreviewModal
          id={preview.id}
          name={preview.name}
          description={preview.description}
          version={preview.version}
          sourceDir={preview.sourceDir}
          metadata={preview.metadata}
          body={preview.body}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}

/** SKILL.md 预览弹窗(只读):宽 min(92vw,760px)、高 ≤80vh,正文区纵向滚动;frontmatter 已剥但
 *  元数据(版本/描述/目录)在正文上方独立呈现(与 skill 工具展开体同款 SkillMeta)。
 *  正文与侧栏 md 预览同源(files-md 排版+md-render 代码块/mermaid/表格),头部复制钮同侧栏 files-act 款。
 *  壳面走 ModalShell 组合（D96：原手写落焦+Esc+backdrop 退役） */
function SkillPreviewModal({
  id, name, description, version, sourceDir, metadata, body, onClose,
}: {
  id: string; name?: string; description?: string; version?: string; sourceDir?: string;
  metadata?: Record<string, unknown>; body: string | null; onClose: () => void;
}): JSX.Element {
  const { status: copied, copy } = useCopyFeedback();
  return (
    <ModalShell
      title={id}
      onClose={onClose}
      modifier="sx-skill-preview"
      headerActions={
        body !== null && (
          <button type="button" className="files-act" aria-label={copied === 'ok' ? 'copied' : 'copy content'} data-tip={copied === 'ok' ? msg('common.status.copied') : msg('common.action.copy')} onClick={() => copy(body)}>
            {copied === 'ok' ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.75} />}
          </button>
        )
      }
    >
      <div className="sx-skill-preview-body files-md">
        <SkillMeta id={id} {...(name !== undefined ? { name } : {})} {...(version !== undefined ? { version } : {})}
          {...(description !== undefined ? { description } : {})} {...(sourceDir !== undefined ? { directory: sourceDir } : {})}
          {...(metadata !== undefined ? { metadata } : {})} />
        {body === null ? (
          <p className="home-loading">{msg('common.status.loading')}</p>
        ) : (
          <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS} urlTransform={keepUrl} components={mdComponentsPlain}>
            {normalizeMarkdownLinkPaths(body)}
          </ReactMarkdown>
        )}
      </div>
    </ModalShell>
  );
}
