import { useEffect, useState } from 'react';
import { Bot, Check, ChevronDown, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import type { AgentsView, BuiltinRole, TeamEntryView, TeamFrontmatterInput, TeamsOpInput, TeamsView } from '../connection';
import { ConfirmDeleteButton, EditorModal, EmptyState, ErrorBanner, ResourceCard } from './components';
import { ModalField } from '../components/modal-shell';
import type { SettingsScope } from './components';
import { Select } from '../components/controls';
import { BusyContent } from '../components/busy';
import { ExpandableTextarea } from '../components/expandable-textarea';
import { ClampBlock } from '../clamp-block';
import { swrGet } from '../swr-cache';
import { externalLogoOf } from '../ext-agent-logos';
import { ResourceToolbar, canWriteInScope, resourceCacheKey, useResourcePane } from './use-resource-pane';

/**
 * agents-teams P1 Task 3 TeamsPane（Settings 页「智能体团队」面，AgentsPane 逐件对应镜像）：
 * 一屏式卡片列表——写面统一走 PUT /settings/teams 的 op 四值（Task 2 serve 三端点：
 * GET 清单/PUT 表单增删改/GET body 章程全文，经 conn.teamsView/putTeamOp/teamBody）。
 *
 * 结构（Task 21 共享组件 verbatim 消费，AgentsPane 同款）：工具栏三件套（ScopeSelect 目标
 * 选择器+SearchBar（200ms 防抖过滤 id/name/description）+「+ New」钮一行）；主体 ul.sx-rc-list ×
 * ResourceCard（title=id 注册表键/subtitle=name/chips=成员逐个+shadowed 标注/badge=
 * SourceBadge/正文直显）；增改 → EditorModal 居中模态（id 编辑态锁定；写作用域随壳——无本地
 * scope select）。teams 无 builtins（serve 响应只设 view 键）——无 agents 面的内建只读段。
 *
 * 排序（ledger 裁定）：wire 序=global→project（catalog 清单序）——pane 侧排**显示副本**
 * project 先（仅显示序，不改 wire 数据语义；op 均按行 source 取参，不受显示序影响）。
 *
 * 成员编辑（ledger R3 裁定的组合形态）：已知 agent id 复选列表（=agentsView.builtins 四角色 +
 * agentsView.view.entries，行显 `id — name`——conn.agentsView 供数据源，读取失败静默降级空集，
 * 手输兜底仍在）+「额外 id（空格分隔）」文本输入（自由键入新 id）；提交时合并+逐项 trim+
 * 去重保首现；空集本地拦（daemon 400 同文案）。lead=Select，选项=当前合并 members；提交守卫
 * lead ∈ members——勾选变更致 lead 失效时不落键（catalog upsertTeam 同裁决，前端预守卫）。
 *
 * id 安全面（AMENDMENT  口径）：新增态本地校验严格 kebab（daemon isValidTeamId 同款
 * 正则与文案——id 拼目录路径，大写/下划线/点开头/路径穿越一律行内拦）；编辑态锁定。
 *
 * 启停 gating、编辑播种/截断守卫、错误面三分：沿 agents 同款口径，见下方点位注。
 * config-changed 订阅：壳下发 refreshTick（teams 资源计数）变化即重拉（外部改动信号，零轮询）。
 */

/** 团队面连接面（结构满足即收，App 传整只 Connection）；putTeamOp=Task 2 op 端点写面；
 *  agentsView=成员多选数据源（辅助面） */
export interface TeamsPaneConn {
  teamsView(root?: string): Promise<{ view: TeamsView }>;
  putTeamOp(input: TeamsOpInput): Promise<void>;
  /** 章程正文全文（team.md frontmatter 后正文；编辑播种升级面） */
  teamBody(scope: 'project' | 'global', id: string, root?: string): Promise<{ body: string }>;
  /** 成员复选数据源（builtins 四角色+注册清单；读失败静默降级——teams 主面不受牵连） */
  agentsView(root?: string): Promise<{ builtins: BuiltinRole[]; view: AgentsView }>;
  /** 外置智能体启用清单（成员卡产品 logo 路由源——externalAgent id → command 对位） */
  externalAgentsList(): Promise<Array<{ id: string; name: string; description?: string; command: string }>>;
}

/** id 安全面（daemon isValidTeamId 严格 kebab 同款，AMENDMENT ：id 拼目录路径——
 *  大写/下划线/点开头/路径穿越一律拒；较 agents 的 permissive 词法收紧） */
const TEAM_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** daemon bodyPreview 截断帽（handleTeamsGet slice(0,200) 同款）：长度触帽即原文可能被截——编辑守卫判据 */
const BODY_PREVIEW_CAP = 200;

/** 弹窗表单态（受控单对象；edit=true 时 id 锁定。seededBody=编辑播种的章程原文——截断守卫
 *  比对基线；bodyFull=true 表示已升级全文装载，守卫对该弹窗退役）。成员=组合形态两件：
 *  members=已知 agent 复选勾选集（保勾选序），extraMembers=手输额外 id（空格分隔原文） */
interface TeamFormState {
  readonly editing: boolean;
  readonly id: string;
  name: string;
  description: string;
  version: string;
  members: string[];
  extraMembers: string;
  lead: string;
  enabled: boolean;
  body: string;
  /** 编辑播种的章程原文——save 守卫判「用户是否已改写」的基线 */
  readonly seededBody: string;
  /** true = 章程已升级为 team.md 全文（teamBody 成功）——无截断风险，守卫退役 */
  readonly bodyFull: boolean;
}

/** 弹窗会话态：add=新增（source=写作用域=壳 scope）；edit=编辑某卡（source=卡 source——可写卡
 *  的 source 与壳作用域一致，见 canWrite） */
type DrawerState = { mode: 'add' | 'edit'; source: 'project' | 'global'; id: string };

/** 成员合并单点（ledger R3）：已知勾选+手输 extra（空白分隔）→ 逐项 trim、去空、去重保首现 */
function mergeMembers(checked: string[], extraText: string): string[] {
  const merged: string[] = [];
  for (const raw of [...checked, ...extraText.split(/\s+/)]) {
    const id = raw.trim();
    if (id !== '' && !merged.includes(id)) merged.push(id);
  }
  return merged;
}

interface TeamsPaneProps {
  readonly conn: TeamsPaneConn;
  /** 作用域目标项目 root（壳下发 targetRoot——下拉选哪个项目即锚哪个；'' = 全局作用域） */
  readonly root?: string;
  /** 作用域（缺省按 root 推断——非空即 project，壳缺省同款） */
  readonly scope?: SettingsScope;
  /** 工具栏 ScopeSelect 上抛口（目标选择器，状态留壳层）：上抛新目标项目 root 字符串
   *  （'' = 全局）；未接（直接渲染/桩测）时切换不回写 */
  readonly onScopeChange?: (targetRoot: string) => void;
  /** 目标选择器选项面（壳下发：全局+全部注册项目按名；未接=直渲/桩测缺省 全局+当前 root） */
  /** config-changed 订阅 tick（teams 资源计数——外部改动信号，变化即重拉） */
  readonly refreshTick?: number;
  /** 「在会话中创建」：壳下发上抛链——工具栏钮点击退设置层回欢迎页预填示例提示词
   *  （默认全局作用域，见 settings/create-in-chat.ts）；未接（直接渲染/桩测）不渲染钮 */
  readonly onCreateInChat?: () => void;
}

export function TeamsPane({ conn, root = '', scope, onScopeChange, refreshTick, onCreateInChat }: TeamsPaneProps): JSX.Element {
  const [data, setData] = useState<TeamsView | null>(
    () => swrGet<TeamsView>(conn, resourceCacheKey('teams', root, scope)) ?? null,
  );
  const [known, setKnown] = useState<{ builtins: BuiltinRole[]; view: AgentsView }>(
    () => swrGet<{ builtins: BuiltinRole[]; view: AgentsView }>(conn, resourceCacheKey('agents', root, scope)) ?? { builtins: [], view: { entries: [], warnings: [] } },
  );
  const [query, setQuery] = useState('');
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [form, setForm] = useState<TeamFormState | null>(null);
  const [formError, setFormError] = useState('');
  /** 外置智能体清单（成员卡产品 logo 路由源）——挂载即拉,读失败静默（Bot 兜底,零牵连） */
  const [extList, setExtList] = useState<Array<{ id: string; name: string; description?: string; command: string }>>([]);
  useEffect(() => {
    conn.externalAgentsList().then(setExtList, () => {});
  }, [conn]);
  /** 骨架单点（useResourcePane,D91）:作用域裁定/读面三态/refreshTick 重拉/runOp 写回收口 */
  const { myScope, load, loadError, actionError, saving, setSaving, runOp } = useResourcePane<TeamsView, TeamsOpInput>({
    root,
    scope,
    refreshTick,
    cache: { conn, resource: 'teams' },
    fetch: (fr) => {
      // 成员复选数据源（known agents）：选择器辅助面并行拉取——读失败静默降级空集（teams 主面
      // 不受牵连，复选列表空、手输 extra id 兜底仍在）
      conn.agentsView(fr).then(setKnown, () => setKnown({ builtins: [], view: { entries: [], warnings: [] } }));
      return conn.teamsView(fr).then((v) => v.view);
    },
    onData: setData,
    put: (input) => conn.putTeamOp(input),
  });
  /** 额外成员 chips(不在上方卡片中的既有 id):extraMembers 空格串存储形态不变(提交合并单点
   *  不触),chip 列表只是可视形态,摘除回写;自定义 id 添加入口按裁定移除(先到智能体页创建) */
  const customMembers = form?.extraMembers.split(/\s+/).filter((x) => x !== '') ?? [];
  /** 卡面章程详情全文缓存(详情展开=320px 固定高纵滚,编辑器同高)——
   *  key=`${source}:${id}`;展开首拍拉 teamBody 全文,失败回退 bodyPreview(防重拉循环) */
  const [bodyMap, setBodyMap] = useState<Record<string, string>>({});
  /** 详情全文拉取在途键（按钮原地 loading） */
  const [detailBusy, setDetailBusy] = useState('');
  /** 详情展开键(「左右还是没对齐」:details display:contents 的匿名内容盒使
   *  展开面宽度算错=右侧留白——改显式展开态,详情面板作为卡片内整宽块渲染) */
  const [openKey, setOpenKey] = useState<string>('');

  /** 已知 agent 面（成员卡片数据源，R3；「卡片展示信息,不要 checkbox」）：
   *  builtins 四角色先+注册清单后，按 id 去重保首现；desc=卡片描述行(builtins framing/注册 description);
   *  logo=外置条目出产品原厂 logo（externalAgent id → extList command 对位;custom/表外=Bot 兜底） */
  const seenKnown = new Set<string>();
  const knownAgents: Array<{ id: string; name: string; desc?: string; logo?: string }> = [];
  for (const b of known.builtins) {
    if (!seenKnown.has(b.role)) {
      seenKnown.add(b.role);
      knownAgents.push({ id: b.role, name: b.name, desc: b.framing });
    }
  }
  for (const e of known.view.entries) {
    if (!seenKnown.has(e.id)) {
      seenKnown.add(e.id);
      const command = e.externalAgent !== undefined ? extList.find((x) => x.id === e.externalAgent)?.command : undefined;
      const logo = command !== undefined ? externalLogoOf(command) : undefined;
      knownAgents.push({ id: e.id, name: e.name, desc: e.description, ...(logo !== undefined ? { logo } : {}) });
    }
  }

  /** 写作用域守卫（三面共用判据 canWriteInScope）：project 卡=project 作用域且有 root；global
   *  卡=global 作用域（被遮蔽卡只出现在 project 视图，天然不可写）。不可写卡：开关不下发+Edit/Delete disabled */
  const canWrite = (e: TeamEntryView): boolean => canWriteInScope(myScope, root, e.source);

  /** op 输入按卡作用域取参单点：project 带 root、global 省参（input 原文即请求体，不留空串伪参） */
  const opFor = (e: TeamEntryView, op: Extract<TeamsOpInput, { op: 'enable' | 'disable' | 'delete' }>['op']): TeamsOpInput => ({
    op,
    scope: e.source,
    ...(e.source === 'project' ? { root } : {}),
    id: e.id,
  });

  /** 启停开关渲染判据（REST 富化 gating）：enabled 恒布尔契约的字段在场才出开关——daemon 缺键
   *  不渲染（无误导态）；可写性另乘 canWrite */
  const switchOf = (e: TeamEntryView): (() => void) | undefined => {
    if (typeof e.enabled !== 'boolean' || !canWrite(e)) return undefined;
    return () => runOp(opFor(e, e.enabled === false ? 'enable' : 'disable'));
  };

  /** 全文装载（G8d-T3 同款）：teamBody(source,id,root) 成功 → 章程升级全文（用户已动手改写则
   *  不覆盖，以其输入为准）；失败 → 回退预览态（bodyPreview 已播种）+ 行内提示（截断守卫兜底
   *  生效）。晚到的装载失败不覆盖其后已示出的保存面错误——仅空错误位时落 */
  const seedFullBody = (d: DrawerState): void => {
    conn.teamBody(d.source, d.id, root === '' ? undefined : root).then(
      ({ body }) => {
        setForm((f) =>
          f !== null && f.editing && f.id === d.id && f.body === f.seededBody
            ? { ...f, body, seededBody: body, bodyFull: true }
            : f,
        );
      },
      (err: unknown) => {
        const msg = t(`Failed to load full body; fell back to preview: ${errText(err)}`, `章程全文装载失败,已回退预览:${errText(err)}`);
        setFormError((prev) => (prev === '' ? msg : prev));
      },
    );
  };

  /** 弹窗打开：add=空表单（写作用域=壳 scope；enabled 缺省 true）；edit=卡字段播种（id 锁定；
   *  成员=已知集内勾选+集外落入 extra 手输）+全文装载升级 */
  const openDrawer = (e: TeamEntryView | null): void => {
    setFormError('');
    if (e === null) {
      setForm({ editing: false, id: '', name: '', description: '', version: '', members: [], extraMembers: '', lead: '', enabled: true, body: '', seededBody: '', bodyFull: false });
      setDrawer({ mode: 'add', source: myScope, id: '' });
      return;
    }
    const knownIds = new Set(knownAgents.map((k) => k.id));
    setForm({
      editing: true,
      id: e.id,
      name: e.name,
      description: e.description ?? '',
      version: e.version ?? '',
      members: e.members.filter((m) => knownIds.has(m)),
      extraMembers: e.members.filter((m) => !knownIds.has(m)).join(' '),
      lead: e.lead ?? '',
      enabled: e.enabled !== false,
      body: e.bodyPreview,
      seededBody: e.bodyPreview,
      bodyFull: false,
    });
    const d: DrawerState = { mode: 'edit', source: e.source, id: e.id };
    setDrawer(d);
    seedFullBody(d); // 全文装载升级（失败回退预览+行内提示）
  };

  /** 弹窗保存（op upsert 单点）：id kebab 词法（新增态）/name 必填/成员合并非空/截断守卫（全文
   *  装载失败兜底）→ putTeamOp → 成功关弹窗+重拉（失败 saving 复位+行内错误条）。缺省字段不落
   *  请求体：description/version 空串省略；lead 失效（∉ members）省略——lead ∈ members 提交守卫；
   *  enabled 恒显式落（启停是一等状态，非缺省省略键） */
  const submitDrawer = (): void => {
    if (drawer === null || form === null || saving) return;
    const id = form.id.trim();
    const name = form.name.trim();
    if (!form.editing && !TEAM_ID_RE.test(id)) {
      setFormError(t('id must match /^[a-z0-9]+(-[a-z0-9]+)*$/ (used as a directory name)', 'id 须匹配 /^[a-z0-9]+(-[a-z0-9]+)*$/(用作目录名)'));
      return;
    }
    if (name === '') {
      setFormError(t('name is required (first frontmatter key)', 'name 必填(frontmatter 首键)'));
      return;
    }
    const members = mergeMembers(form.members, form.extraMembers);
    if (members.length === 0) {
      setFormError(t('frontmatter.members required (non-empty array of agent ids)', 'members 必填(非空 agent id 数组)'));
      return;
    }
    /** 截断守卫（agents 同款兜底面）：播种面是 bodyPreview（200 字切片）时，长度触帽即原文可能
     *  被截，未改章程（仍=播种值）直接保存会把截断文写盘毁掉余文；用户已改写（≠播种值）=有意
     *  重写放行。bodyFull（全文装载成功）无截断风险——守卫退役。 */
    if (form.editing && !form.bodyFull && form.seededBody.length >= BODY_PREVIEW_CAP && form.body === form.seededBody) {
      setFormError(t(`Body may exceed ${BODY_PREVIEW_CAP} chars and was preview-truncated — rewrite the full body before saving, or edit teams/${id}/team.md directly`, `原文可能超过 ${BODY_PREVIEW_CAP} 字符已被预览截断——请改写完整章程后保存,或直接编辑 teams/${id}/team.md 文件`));
      return;
    }
    const frontmatter: TeamFrontmatterInput = { name, members, enabled: form.enabled };
    if (form.description.trim() !== '') frontmatter.description = form.description.trim();
    if (form.version.trim() !== '') frontmatter.version = form.version.trim();
    if (form.lead !== '' && members.includes(form.lead)) frontmatter.lead = form.lead; // 失效 lead 不落键
    setSaving(true);
    setFormError('');
    const scopeArg = drawer.source;
    conn
      .putTeamOp({ op: 'upsert', scope: scopeArg, ...(scopeArg === 'project' ? { root } : {}), id, frontmatter, body: form.body })
      .then(() => {
        setSaving(false);
        setDrawer(null);
        setForm(null);
        load(); // 保存后重拉（两级清单+遮蔽重算）
      })
      .catch((err: unknown) => {
        setSaving(false);
        setFormError(errText(err)); // 400 校验面/409 写面原文行内
      });
  };

  const scopeTag = (source: TeamEntryView['source']): string => (source === 'project' ? t('Project', '项目') : t('Global', '全局'));

  /** 过滤面：id/name/description 大小写不敏感包含 */
  const needle = query.trim().toLowerCase();
  const match = (text: string): boolean => needle === '' || text.toLowerCase().includes(needle);
  /** 显示副本排序（ledger 裁定）：wire 序 global→project → pane 排 project 先（仅显示序；
   *  op 按行 source 取参不受影响） */
  const ordered = [...(data?.entries ?? [])].sort((a, b) => (a.source === b.source ? 0 : a.source === 'project' ? -1 : 1));
  const visible = ordered.filter((e) => match(`${e.id} ${e.name} ${e.description ?? ''}`));

  /** 卡 chips：成员逐个（missing=不在 agents 生效集 → sx-chip-missing 警示描边）+遮蔽标注 */
  const chipsOf = (e: TeamEntryView): ReactNode => (
    <>
      {e.members.map((m) => (
        <span key={m} className={e.missing.includes(m) ? 'sx-chip sx-chip-missing' : 'sx-chip'}>{m}</span>
      ))}
      {e.shadowed && <span className="sx-shadow-tag">{t('Shadowed by project', '被项目遮蔽')}</span>}
    </>
  );

  /** lead Select 选项=当前合并 members（随勾选/手输实时变——失效选项即时消失） */
  const mergedPreview = form !== null ? mergeMembers(form.members, form.extraMembers) : [];

  return (
    <section className="sx-settings-form" aria-label="settings pane teams">
      <h2>{t('Agent Teams', '智能体团队')}</h2>
      <ResourceToolbar root={root} myScope={myScope} onScopeChange={onScopeChange} query={query} onQueryChange={setQuery}
        scopeConn={conn} searchPlaceholder={t('Search teams', '搜索团队')} onNew={() => openDrawer(null)} onCreateInChat={onCreateInChat} />
      {loadError !== '' && <ErrorBanner text={loadError} />}
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {data === null && loadError === '' && <EmptyState text={t('Loading teams…', '加载团队清单…')} />}
      {data !== null && (
        <>
          {(data.entries.length === 0 || visible.length === 0) && (
            <EmptyState text={data.entries.length === 0 ? t('No teams.', '无团队。') : t('No matches.', '无匹配结果。')} />
          )}
          <ul className="sx-rc-list">
            {visible.map((e) => {
              const writable = canWrite(e);
              const toggle = switchOf(e);
              const globalTip = t('Switch to Global scope to edit', '切到全局作用域可编辑');
              return (
                <ResourceCard
                  key={`${e.source}:${e.id}`}
                  title={e.id}
                  subtitle={e.name}
                  chips={chipsOf(e)}
                  badge={{ source: e.source }}
                  enabled={typeof e.enabled === 'boolean' ? e.enabled : undefined}
                  onToggle={toggle}
                  disabled={saving}
                  actions={
                    <>
                      <button
                        type="button"
                        aria-label={`${t('Edit', '编辑')} ${e.id} ${scopeTag(e.source)}`}
                        disabled={!writable || saving}
                        data-tip={writable ? undefined : globalTip}
                        onClick={() => openDrawer(e)}
                      >
                        {t('Edit', '编辑')}
                      </button>
                      <ConfirmDeleteButton
                        ariaLabel={`${t('Delete', '删除')} ${e.id} ${scopeTag(e.source)}`}
                        disabled={!writable || saving}
                        dataTip={writable ? undefined : globalTip}
                        onConfirm={() => runOp(opFor(e, 'delete'))}
                      />
                      {/* 详情钮(裁定「详情放删除同行最右侧」+ 对齐修复):
                          展开面板改为卡片内整宽块(见下方 body),按钮只切态;章程懒加载同前 */}
                      <button
                        type="button"
                        className="sx-team-details-btn"
                        aria-expanded={openKey === `${e.source}:${e.id}`}
                        aria-busy={detailBusy === `${e.source}:${e.id}`}
                        disabled={detailBusy !== ''}
                        onClick={() => {
                          const key = `${e.source}:${e.id}`;
                          setOpenKey((cur) => (cur === key ? '' : key));
                          if (bodyMap[key] !== undefined || detailBusy === key) return;
                          setDetailBusy(key);
                          conn.teamBody(e.source, e.id, root === '' ? undefined : root).then(
                            (r) => setBodyMap((m) => ({ ...m, [key]: r.body })),
                            () => setBodyMap((m) => ({ ...m, [key]: e.bodyPreview })),
                          ).finally(() => setDetailBusy(''));
                        }}
                      >
                        <BusyContent busy={detailBusy === `${e.source}:${e.id}`}>
                          {t('Details', '详情')}
                          <ChevronDown size={16} strokeWidth={2} className={`sx-disc-chev${openKey === `${e.source}:${e.id}` ? ' open' : ''}`} aria-hidden="true" />
                        </BusyContent>
                      </button>
                    </>
                  }
                  body={
                    openKey === `${e.source}:${e.id}` ? (
                      <div className="sx-team-detail">
                        {e.description !== undefined && <p className="sx-agent-desc">{e.description}</p>}
                        <ClampBlock as="pre">{bodyMap[`${e.source}:${e.id}`] ?? e.bodyPreview}</ClampBlock>
                      </div>
                    ) : undefined
                  }
                />
              );
            })}
          </ul>
          {data.warnings.map((w) => (
            <ErrorBanner key={w} text={w} />
          ))}
        </>
      )}
      {drawer !== null && form !== null && (
        <EditorModal
          open
          title={drawer.mode === 'add' ? t('New team', '新增团队') : t(`Edit ${drawer.id}`, `编辑 ${drawer.id}`)}
          onClose={() => {
            setDrawer(null);
            setForm(null);
          }}
          onSubmit={submitDrawer}
          busy={saving}
        >
          <ModalField label={t('Id', '标识')}>
            <input className="sx-setting-input" aria-label="team id" value={form.id} readOnly={form.editing} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="core-team" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Name', '名称')}>
            <input className="sx-setting-input" aria-label="team name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Core team" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Description', '描述')}>
            <input className="sx-setting-input" aria-label="team description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t('One-line team purpose', '一句话说明团队用途')} spellCheck={false} />
          </ModalField>
          <ModalField label={t('Version', '版本')}>
            <input className="sx-setting-input" aria-label="team version" value={form.version} placeholder="0.1.0" onChange={(e) => setForm({ ...form, version: e.target.value })} spellCheck={false} />
          </ModalField>
          {/* R3 成员组合形态(「卡片式选择智能体+支持自定义 agent id」):
              已知 agent=网格卡片(名+id+描述,点击整卡切换);自定义成员=chips 行内输入(回车/添加钮
              入列,chip 摘除)——extraMembers 空格串存储形态不变,提交合并去重保首现(submitDrawer 单点) */}
          <ModalField label={t('Members', '成员')} hint={t('Choose from existing agents', '从已有智能体中选择')}>
            <div className="sx-agent-pick">
              {knownAgents.map((k) => {
                const on = form.members.includes(k.id);
                return (
                  <button
                    type="button"
                    key={k.id}
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`team member ${k.id}`}
                    className={`sx-agent-card${on ? ' on' : ''}`}
                    onClick={() => setForm({ ...form, members: on ? form.members.filter((m) => m !== k.id) : [...form.members, k.id] })}
                  >
                    <span className="sx-agent-card-head">
                      <span className="sx-agent-card-logo" aria-hidden="true">
                        {k.logo !== undefined ? <span dangerouslySetInnerHTML={{ __html: k.logo }} /> : <Bot size={16} strokeWidth={1.5} />}
                      </span>
                      <span className="sx-agent-card-name">{k.name}</span>
                      <span className="sx-agent-card-id">{k.id}</span>
                    </span>
                    {k.desc !== undefined && <span className="sx-agent-card-desc">{k.desc}</span>}
                    {on && <Check size={16} strokeWidth={2} className="sx-agent-card-check" aria-hidden="true" />}
                  </button>
                );
              })}
              {knownAgents.length === 0 && <span className="sx-agent-desc">{t('No known agents — create them on the Agents page first.', '无已知智能体——请先在「智能体」页创建。')}</span>}
            </div>
          </ModalField>
          {/* 额外成员(不在上方卡片中的既有 id,历史配置/已删智能体遗留):只读 chip 展示可摘除。
              自定义 agent id 入口是当初有意去掉的(「否则对用户不友好,只能
              通过智能体页先创建」)——新智能体请到「智能体」页创建,此处只做选择 */}
          {customMembers.length > 0 && (
            <ModalField label={t('Legacy members', '额外成员')} hint={t('Kept from the original roster', '沿自原成员名单')}>
              <div className="sx-custom-members">
                {customMembers.map((m) => (
                  <span key={m} className="sx-chip">
                    {m}
                    <button
                      type="button"
                      className="sx-custom-chip-x"
                      aria-label={`${t('Remove', '移除')} ${m}`}
                      onClick={() => setForm({ ...form, extraMembers: customMembers.filter((x) => x !== m).join(' ') })}
                    >
                      <X size={14} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            </ModalField>
          )}
          <ModalField label={t('Team leader', '团队领导者')}>
            <Select
              ariaLabel="team lead"
              value={form.lead}
              options={[{ v: '', l: t('None', '无') }, ...mergedPreview.map((m) => ({ v: m, l: m }))]}
              onChange={(v) => setForm({ ...form, lead: v })}
            />
          </ModalField>
          {/* 启用开关已移卡行（2026-12-19 用户裁定）——弹窗不再出该字段;保存播种 form.enabled
           *  （edit=卡现值,add=true）防整写重置 */}
          <ModalField label={t('Charter', '章程')}>
            <ExpandableTextarea
              ariaLabel="team body"
              modalTitle={t('Charter', '章程')}
              className="sx-team-body-editor"
              value={form.body}
              onChange={(body) => setForm({ ...form, body })}
              placeholder={t('Team charter: goals, workflow and handoff rules', '团队章程：目标、流程与交接规则')}
              spellCheck={false}
            />
          </ModalField>
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
    </section>
  );
}
