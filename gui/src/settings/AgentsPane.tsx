import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot, Pencil } from 'lucide-react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import type { AgentEntryView, AgentFrontmatterInput, AgentsOpInput, AgentsView, BuiltinRole } from '../connection';
import { ConfirmDeleteButton, EditorModal, EmptyState, ErrorBanner, Switch } from './components';
import { ExpandableTextarea } from '../components/expandable-textarea';
import { ModalField } from '../components/modal-shell';
import type { SettingsScope } from './components';
import { Select } from '../components/controls';
import { SubagentModelControl } from './SubagentModelControl';
import type { ModelMenuChoice } from '../model-menu';
import { swrGet } from '../swr-cache';
import { externalLogoOf } from '../ext-agent-logos';
import { AGENT_ID_RE } from './ExternalAgentsPane';
import { SourceBadge } from './SourceBadge';
import { ResourceToolbar, canWriteInScope, resourceCacheKey, useResourcePane } from './use-resource-pane';

/**
 * Task 23 AgentsPane（Phase F 第二面板）：一屏式卡片列表——写面统一走
 * PUT /settings/agents 的 op 四值（经 conn.putAgentOp）。
 *
 * 结构（2026-12-19 自定义卡二改,外置智能体横卡同构）：工具栏三件套（ScopeSelect 作用域
 * 下拉+SearchBar（200ms 防抖过滤 id/name/description，弹性）+「+ New」钮一行）；预设段=ul.sx-agent-builtins
 * 横行（模型下拉+启停开关同行居中）;自定义段=ul.sx-rc-list × 自建 li.sx-rc（外置智能体页同构横卡:
 * logo 28px 槽——外置条目出产品原厂 logo/其余 lucide Bot + 中列两行（行1 id·名·SourceBadge;行2 属性
 * chips+描述内联,零「详情」折叠零 bodyPreview）+ 右侧动作图标簇（Edit/Delete sx-iconbtn）+开关置最右;
 * shadowed 卡灰显）;增改 → EditorModal 居中模态（id 编辑态锁定，写作用域随壳；字段面=ModalField
 * 表单行+共享 Select 闭集,模型=SubagentModelControl 复用,规则见下方 JSX 点位注）。
 *
 * 作用域语义（壳下发：scope + onScopeChange，状态留壳）：scope='project'（缺省，有 root 时）
 * 读两级清单（项目先全局后）；scope='global' 仅全局；root='' 恒强制 global。卡可写判据
 * （McpPane 同款）：project 卡=project 作用域且有 root，global 卡=global 作用域（被遮蔽卡只
 * 在 project 视图，天然不可写）。
 *
 * 启停 gating 与编辑播种/截断守卫/错误面三分：见下方 switchOf、播种装载与守卫点位注。
 * config-changed 订阅：壳下发 refreshTick（agents 资源计数）变化即重拉（外部改动信号，零轮询）。
 */

/** 智能体面连接面（结构满足即收，App 传整只 Connection）；putAgentOp=T15 op 端点写面 */
export interface AgentsPaneConn {
  agentsView(root?: string): Promise<{ builtins: BuiltinRole[]; view: AgentsView }>;
  putAgentOp(input: AgentsOpInput): Promise<void>;
  /** G8d-T3 正文全文（agent.md frontmatter 后正文；编辑播种升级面） */
  agentBody(scope: 'project' | 'global', id: string, root?: string): Promise<{ body: string }>;
  /** 外置智能体启用清单（执行器下拉选项源——id+名，2026-12-19 用户裁定「执行器=外置实例」） */
  externalAgentsList(): Promise<Array<{ id: string; name: string; description?: string; command: string }>>;
  /** 模型菜单选项清单（预设行与编辑器 SubagentModelControl 源——providers choices 原行,结构满足 ModelMenuChoice） */
  agentModelMenu(): Promise<ModelMenuChoice[]>;
}

/** daemon bodyPreview 截断帽（subagent.ts slice(0,200) 同款）：长度触帽即原文可能被截——编辑守卫判据 */
const BODY_PREVIEW_CAP = 200;

/** 抽屉表单态（受控单对象；edit=true 时 id 锁定。seededBody=编辑播种的正文原文——截断守卫
 *  比对基线；bodyFull=true 表示已升级全文装载，守卫对该抽屉退役） */
interface AgentFormState {
  readonly editing: boolean;
  readonly id: string;
  name: string;
  description: string;
  memory: boolean;
  isolation: string;
  executor: string;
  /** 角色专属模型覆写（''=跟随主对话；仅执行器=默认时生效，spec §4.6 模型下拉） */
  model: string;
  /** 角色专属思考强度覆写（''=跟随主对话档；仅执行器=默认时生效，与 model 同门） */
  effort: string;
  /** 显式启停（upsert 整写面必携——缺行会丢既有 enabled:false 复活条目；编辑播种取条目现值） */
  enabled: boolean;
  body: string;
  /** 编辑播种的正文原文——save 守卫判「用户是否已改写」的基线 */
  readonly seededBody: string;
  /** true = 正文已升级为 agent.md 全文（agentBody 成功）——无截断风险，守卫退役 */
  readonly bodyFull: boolean;
}

/** 抽屉会话态：add=新增（source=写作用域=壳 scope）；edit=编辑某卡（source=卡 source——可写卡
 *  的 source 与壳作用域一致，见 canWrite）；name=卡显示名（标题「编辑 <名>」用，2026-12-19 用户裁定） */
type DrawerState = { mode: 'add' | 'edit'; source: 'project' | 'global'; id: string; name: string };

interface AgentsPaneProps {
  readonly conn: AgentsPaneConn;
  /** 作用域目标项目 root（壳下发 targetRoot——下拉选哪个项目即锚哪个；'' = 全局作用域） */
  readonly root: string;
  /** T21 设置壳注入：作用域（缺省按 root 推断——非空即 project，壳缺省同款） */
  readonly scope?: SettingsScope;
  /** 工具栏 ScopeSelect 上抛口（目标选择器，状态留壳层）：上抛新目标项目 root
   *  字符串（'' = 全局）；未接（直接渲染/桩测）时切换不回写 */
  readonly onScopeChange?: (targetRoot: string) => void;
  /** 目标选择器选项面（壳下发：全局+全部注册项目按名；未接=直渲/桩测缺省 全局+当前 root） */
  /** T21 config-changed 订阅 tick（agents 资源计数——外部改动信号，变化即重拉） */
  readonly refreshTick?: number;
  /** 「在会话中创建」：壳下发上抛链——工具栏钮点击退设置层回欢迎页预填示例提示词
   *  （默认全局作用域，见 settings/create-in-chat.ts）；未接（直接渲染/桩测）不渲染钮 */
  readonly onCreateInChat?: () => void;
}

export function AgentsPane({ conn, root, scope, onScopeChange, refreshTick, onCreateInChat }: AgentsPaneProps): JSX.Element {
  const [data, setData] = useState<{ builtins: BuiltinRole[]; view: AgentsView } | null>(
    () => swrGet<{ builtins: BuiltinRole[]; view: AgentsView }>(conn, resourceCacheKey('agents', root, scope)) ?? null,
  );
  const [query, setQuery] = useState('');
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [form, setForm] = useState<AgentFormState | null>(null);
  const [formError, setFormError] = useState('');
  /** 外置智能体清单（执行器下拉选项源+卡 logo 路由源）与模型菜单（预设行+编辑器共用）——挂载即拉,零轮询 */
  const [extList, setExtList] = useState<Array<{ id: string; name: string; description?: string; command: string }>>([]);
  const [modelChoices, setModelChoices] = useState<ModelMenuChoice[]>([]);
  useEffect(() => {
    conn.externalAgentsList().then(setExtList, () => {});
    conn.agentModelMenu().then(setModelChoices, () => {});
  }, [conn]);

  /** 预设行写面（全局覆写 upsert 单点——目录注册制遮蔽内建,spec §4.6）：patch.model/effort/enabled
   *  显式携现值防整写丢键（upsert 缺行=键不落,enabled:false 行会被丢;''=跟随主对话=键不落） */
  const writeBuiltinOverride = (b: BuiltinRole, patch: { model?: string; effort?: string; enabled: boolean }): void => {
    const frontmatter: AgentFrontmatterInput = { name: b.name, enabled: patch.enabled };
    if (patch.model !== undefined && patch.model !== '') frontmatter.model = patch.model;
    if (patch.effort !== undefined && patch.effort !== '') frontmatter.effort = patch.effort;
    runOp({ op: 'upsert', scope: 'global', id: b.role, frontmatter, body: b.framing });
  };

  /** 预设行现值源（全局覆写行——model/enabled 的当前值;无覆写=跟随/启用） */
  const overrideOf = (role: string): AgentEntryView | undefined =>
    (data?.view.entries ?? []).find((e) => e.id === role && e.source === 'global' && e.shadowed !== true);

  /** 骨架单点（useResourcePane,D91）:作用域裁定/读面三态/refreshTick 重拉/runOp 写回收口 */
  const { myScope, load, loadError, actionError, saving, setSaving, runOp } = useResourcePane<{ builtins: BuiltinRole[]; view: AgentsView }, AgentsOpInput>({
    root,
    scope,
    refreshTick,
    cache: { conn, resource: 'agents' },
    fetch: (fr) => conn.agentsView(fr),
    onData: setData,
    put: (input) => conn.putAgentOp(input),
  });

  /** 写作用域守卫（三面共用判据 canWriteInScope）：project 卡=project 作用域且有 root；global
   *  卡=global 作用域（被遮蔽卡只出现在 project 视图，天然不可写）。不可写卡：开关不下发+Edit/Delete disabled */
  const canWrite = (e: AgentEntryView): boolean => canWriteInScope(myScope, root, e.source);

  /** op 输入按卡作用域取参单点：project 带 root、global 省参（input 原文即请求体，不留空串伪参） */
  const opFor = (e: AgentEntryView, op: Extract<AgentsOpInput, { op: 'enable' | 'disable' | 'delete' }>['op']): AgentsOpInput =>
    op === 'delete'
      ? { op: 'delete', scope: e.source, ...(e.source === 'project' ? { root } : {}), id: e.id }
      : { op, scope: e.source, ...(e.source === 'project' ? { root } : {}), id: e.id };

  /** 启停开关渲染判据（REST 富化 gating）：enabled 恒布尔契约的字段在场才出开关——现 daemon
   *  （缺键）不渲染（无误导态），富化 daemon 落地即自动点亮；可写性另乘 canWrite */
  const switchOf = (e: AgentEntryView): (() => void) | undefined => {
    if (typeof e.enabled !== 'boolean' || !canWrite(e)) return undefined;
    return () => runOp(opFor(e, e.enabled === false ? 'enable' : 'disable'));
  };

  /** G8d-T3 全文装载：agentBody(source,id,root) 成功 → 正文升级全文（用户已动手改写则不覆盖，
   *  以其输入为准）；失败 → 回退预览态（bodyPreview 已播种）+ 行内提示（截断守卫兜底生效）。 */
  const seedFullBody = (d: DrawerState): void => {
    conn.agentBody(d.source, d.id, root === '' ? undefined : root).then(
      ({ body }) => {
        setForm((f) =>
          f !== null && f.editing && f.id === d.id && f.body === f.seededBody
            ? { ...f, body, seededBody: body, bodyFull: true }
            : f,
        );
      },
      (err: unknown) => {
        // 晚到的装载失败不覆盖其后已示出的保存面错误（截断守卫/服务端 400）——仅空错误位时落
        const msg = t(`Failed to load full body; fell back to preview: ${errText(err)}`, `正文全文装载失败,已回退预览:${errText(err)}`);
        setFormError((prev) => (prev === '' ? msg : prev));
      },
    );
  };

  /** 抽屉打开：add=空表单（写作用域=壳 scope）；edit=卡字段播种（id 锁定）+全文装载升级 */
  const openDrawer = (e: AgentEntryView | null): void => {
    setFormError('');
    if (e === null) {
      setForm({ editing: false, id: '', name: '', description: '', memory: false, isolation: '', executor: '', model: '', effort: '', enabled: true, body: '', seededBody: '', bodyFull: false });
      setDrawer({ mode: 'add', source: myScope, id: '', name: '' });
      return;
    }
    setForm({
      editing: true,
      id: e.id,
      name: e.name,
      description: e.description ?? '',
      memory: e.memory === true,
      isolation: e.isolation ?? '',
      executor: e.executor ?? '',
      model: e.model ?? '',
      effort: e.effort ?? '',
      enabled: e.enabled !== false,
      body: e.bodyPreview,
      seededBody: e.bodyPreview,
      bodyFull: false,
    });
    const d: DrawerState = { mode: 'edit', source: e.source, id: e.id, name: e.name };
    setDrawer(d);
    seedFullBody(d); // G8d-T3：全文装载升级（失败回退预览+行内提示）
  };

  /** 抽屉保存（op upsert 单点）：id 安全面（新增态）/name 必填/截断守卫（全文装载失败兜底）→
   *  putAgentOp → 成功关抽屉+重拉（失败 saving 复位+行内错误条）。缺省字段不落请求体：可选键
   *  空串省略、memory 仅 true 落（daemon 单行 KV 词法约束） */
  const submitDrawer = (): void => {
    if (drawer === null || form === null || saving) return;
    const id = form.id.trim();
    const name = form.name.trim();
    if (!form.editing && !AGENT_ID_RE.test(id)) {
      setFormError(t('id must match /^[A-Za-z0-9][A-Za-z0-9_-]*$/ (used as directory name)', 'id 须匹配 /^[A-Za-z0-9][A-Za-z0-9_-]*$/(用作目录名)'));
      return;
    }
    if (name === '') {
      setFormError(t('name is required (first frontmatter key)', 'name 必填(frontmatter 首键)'));
      return;
    }
    /** G8c 终审 A 截断守卫（全文装载失败的兜底面）：播种面是 bodyPreview（200 字切片）时，长度
     *  触帽即原文可能被截，未改正文（仍=播种值）直接保存会把截断文写盘毁掉余文；用户已改写
     *  （≠播种值）=有意重写放行。bodyFull（全文装载成功）无截断风险——守卫退役。 */
    if (form.editing && !form.bodyFull && form.seededBody.length >= BODY_PREVIEW_CAP && form.body === form.seededBody) {
      setFormError(t(`Body may exceed ${BODY_PREVIEW_CAP} chars and was preview-truncated — rewrite the full body before saving, or edit agents/${id}/agent.md directly`, `原文可能超过 ${BODY_PREVIEW_CAP} 字符已被预览截断——请改写完整正文后保存,或直接编辑 agents/${id}/agent.md 文件`));
      return;
    }
    const frontmatter: AgentFrontmatterInput = { name };
    if (form.description.trim() !== '') frontmatter.description = form.description.trim();
    if (form.memory) frontmatter.memory = true;
    if (form.isolation.trim() !== '') frontmatter.isolation = form.isolation.trim();
    if (form.executor.trim() !== '') frontmatter.executor = form.executor.trim();
    if (form.executor.trim() === '' && form.model.trim() !== '') frontmatter.model = form.model.trim();
    if (form.executor.trim() === '' && form.effort.trim() !== '') frontmatter.effort = form.effort.trim();
    if (!form.enabled) frontmatter.enabled = false; // 整写面恒携启停——缺行=复活既有停用条目
    setSaving(true);
    setFormError('');
    const scopeArg = drawer.source;
    conn
      .putAgentOp({ op: 'upsert', scope: scopeArg, ...(scopeArg === 'project' ? { root } : {}), id, frontmatter, body: form.body })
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

  const scopeTag = (source: AgentEntryView['source']): string => (source === 'project' ? t('Project', '项目') : t('Global', '全局'));

  /** 过滤面：id/name/description 大小写不敏感包含（builtins 按 role/name 同径过滤） */
  const needle = query.trim().toLowerCase();
  const match = (text: string): boolean => needle === '' || text.toLowerCase().includes(needle);
  const builtins = (data?.builtins ?? []).filter((b) => match(`${b.role} ${b.name}`));
  const visible = (data?.view.entries ?? []).filter((e) => match(`${e.id} ${e.name} ${e.description ?? ''}`));

  /** 卡 chips：memory/isolation/executor 属性 + 遮蔽标注（shadowed 沿现数据;外置归属由产品
   *  logo 承载,2026-12-19 用户裁定 `外置:<id>` chip 退役） */
  const chipsOf = (e: AgentEntryView): ReactNode => (
    <>
      {e.memory === true && <span className="sx-chip">{t('Cross-session memory', '跨会话记忆')}</span>}
      {e.isolation !== undefined && <span className="sx-chip">{t('Isolated workspace', '独立工作区')}</span>}
      {e.executor !== undefined && e.externalAgent === undefined && <span className="sx-chip">{`executor:${e.executor}`}</span>}
      {e.model !== undefined && <span className="sx-chip">{`model:${e.model}`}</span>}
      {e.shadowed && <span className="sx-shadow-tag">{t('Shadowed by project', '被项目遮蔽')}</span>}
    </>
  );

  /** 卡 icon：外置执行条目出产品原厂 logo（externalAgent id → extList command 对位 → 预置 logo;
   *  custom/表外=undefined）,其余 lucide Bot 兜底——28px 槽(sx-agent-row-icon),外置智能体页卡头同构 */
  const iconOfEntry = (e: AgentEntryView): JSX.Element => {
    if (e.externalAgent !== undefined) {
      const command = extList.find((x) => x.id === e.externalAgent)?.command;
      const logo = command !== undefined ? externalLogoOf(command) : undefined;
      if (logo !== undefined) return <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />;
    }
    return <Bot size={28} strokeWidth={1.5} aria-hidden="true" />;
  };

  return (
    <section className="sx-settings-form" aria-label="settings pane agents">
      <h2>{t('Agents', '智能体')}</h2>
      <ResourceToolbar root={root} myScope={myScope} onScopeChange={onScopeChange} query={query} onQueryChange={setQuery}
        scopeConn={conn} searchPlaceholder={t('Search agents', '搜索智能体')} onNew={() => openDrawer(null)} onCreateInChat={onCreateInChat} />
      {loadError !== '' && <ErrorBanner text={loadError} />}
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {data === null && loadError === '' && <EmptyState text={t('Loading agents…', '加载智能体清单…')} />}
      {data !== null && (
        <>
          <h3 className="sx-settings-sec">
            {t('Preset agents', '预设智能体')}
          </h3>
          {builtins.length === 0 && <EmptyState text={t('No preset agents match.', '无匹配的预设智能体。')} />}
          <ul className="sx-agent-builtins">
            {builtins.map((b) => {
              const ov = overrideOf(b.role);
              const curModel = ov?.model ?? '';
              const curEffort = ov?.effort ?? '';
              const curEnabled = ov?.enabled ?? true;
              return (
                <li key={b.role} className="sx-agent-builtin">
                  <div className="sx-agent-builtin-main">
                    {/* 行1=名+描述（去 role id；窄宽描述折行）——与智能体页自定义卡/外置卡同构 */}
                    <div className="sx-agent-head sx-agent-builtin-head">
                      <span className="sx-agent-name">{b.name}</span>
                      <span className="sx-agent-desc" title={b.framing}>{b.framing}</span>
                    </div>
                  </div>
                  {/* 右列:模型/强度选择器（复用 SubagentModelControl,缺省=跟随主对话）+启停开关同行居中
                      ——全局覆写 upsert 携现值防丢键（2026-12-19 用户裁定） */}
                  <div className="sx-agent-builtin-acts">
                    <SubagentModelControl
                      value={curModel}
                      effort={curEffort}
                      choices={modelChoices}
                      disabled={saving}
                      ariaLabel={`${t('Model', '模型')} ${b.name}`}
                      onPickModel={(m) => writeBuiltinOverride(b, { model: m, effort: curEffort, enabled: curEnabled })}
                      onPickEffort={(ef) => writeBuiltinOverride(b, { model: curModel, effort: ef, enabled: curEnabled })}
                      onFollow={() => writeBuiltinOverride(b, { model: '', effort: '', enabled: curEnabled })}
                    />
                    <Switch on={curEnabled} onToggle={() => writeBuiltinOverride(b, { model: curModel, effort: curEffort, enabled: !curEnabled })} ariaLabel={`${t('Enable', '启用')} ${b.name}`} disabled={saving} />
                  </div>
                </li>
              );
            })}
          </ul>
          <h3 className="sx-settings-sec">
            {t('Custom agents', '自定义智能体')}
          </h3>
          {(data.view.entries.length === 0 || visible.length === 0) && (
            <EmptyState text={data.view.entries.length === 0 ? t('No custom agents.', '无自定义智能体。') : t('No matches.', '无匹配结果。')} />
          )}
          <ul className="sx-rc-list">
            {visible.map((e) => {
              const writable = canWrite(e);
              const toggle = switchOf(e);
              const globalTip = t('Switch to Global scope to edit', '切到全局作用域可编辑');
              return (
                <li key={`${e.source}:${e.id}`} className={`sx-rc sx-rc-row${e.shadowed ? ' shadowed' : ''}`}>
                  <span className="sx-agent-row-icon" aria-hidden="true">
                    {iconOfEntry(e)}
                  </span>
                  <div className="sx-ext-mid">
                    <div className="sx-ext-line1">
                      <span className="sx-rc-title">{e.name}</span>
                      <SourceBadge source={e.source} />
                    </div>
                    <div className="sx-ext-line2">
                      {chipsOf(e)}
                      {e.description !== undefined && (
                        <span className="sx-agent-desc" title={e.description}>
                          {e.description}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="sx-rc-head-acts">
                    <button
                      type="button"
                      className="sx-iconbtn"
                      aria-label={`${t('Edit', '编辑')} ${e.id}(${scopeTag(e.source)})`}
                      disabled={!writable || saving}
                      data-tip={writable ? undefined : globalTip}
                      onClick={() => openDrawer(e)}
                    >
                      <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                    <ConfirmDeleteButton
                      icon
                      ariaLabel={`${t('Delete', '删除')} ${e.id}(${scopeTag(e.source)})`}
                      dataTip={writable ? undefined : globalTip}
                      disabled={!writable || saving}
                      onConfirm={() => runOp(opFor(e, 'delete'))}
                    />
                  </span>
                  {toggle !== undefined && <Switch on={e.enabled !== false} onToggle={toggle} ariaLabel={`${t('Enable', '启用')} ${e.id}`} disabled={saving} />}
                </li>
              );
            })}
          </ul>
        {data.view.warnings.map((w) => (
            <ErrorBanner key={w} text={w} />
          ))}
        </>
      )}
      {drawer !== null && form !== null && (
        <EditorModal
          open
          title={drawer.mode === 'add' ? t('New agent', '新增智能体') : t(`Edit ${drawer.name}`, `编辑 ${drawer.name}`)}
          onClose={() => {
            setDrawer(null);
            setForm(null);
          }}
          onSubmit={submitDrawer}
          busy={saving}
        >
          {/*  弹窗字段面改 ModalField 表单行(标签行+控件行纵向,对齐主设置面);
              memory/isolation 改带说明开关(「跨会话记忆」「独立工作区」,用户可读语义);
              executor 走共享 Select(闭集=daemon 写面枚举守卫同域: executor 仅
              external:<agent-id>——catalog/agents.ts 写面即拒越型值;''=Unset 显式项保
              「清空即键不落」提交形状零变化; isolation 开关值 ''|worktree 同口径) */}
          <ModalField label={t('Id', '标识')}>
            <input className="sx-setting-input" aria-label="agent id" value={form.id} readOnly={form.editing} disabled={form.editing} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="writer" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Name', '名称')}>
            <input className="sx-setting-input" aria-label="agent name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Writer" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Description', '描述')}>
            <input className="sx-setting-input" aria-label="agent description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t('One-line role for the model to pick this agent', '一句话职责，供模型选用该智能体')} spellCheck={false} />
          </ModalField>
          {/* 布尔项统一开关行:标签+一句后果说明(不再用「自有记忆/隔离」抽象词) */}
          <div className="sx-switch-row sx-switch-row-lead sx-switch-row-hinted">
            <Switch
              on={form.memory}
              onToggle={() => setForm({ ...form, memory: !form.memory })}
              ariaLabel={t('Cross-session memory', '跨会话记忆')}
            />
            <div className="sx-switch-row-body">
              <span className="sx-switch-row-label">{t('Cross-session memory', '跨会话记忆')}</span>
              <span className="sx-switch-row-hint">
                {t("Remember this role's notes across conversations, separate from the main conversation.", '让这个智能体跨会话记住自己的内容，与主对话记忆分开。')}
              </span>
            </div>
          </div>
          <div className="sx-switch-row sx-switch-row-lead sx-switch-row-hinted">
            <Switch
              on={form.isolation === 'worktree'}
              onToggle={() => setForm({ ...form, isolation: form.isolation === 'worktree' ? '' : 'worktree' })}
              ariaLabel={t('Isolated workspace', '独立工作区')}
            />
            <div className="sx-switch-row-body">
              <span className="sx-switch-row-label">{t('Isolated workspace', '独立工作区')}</span>
              <span className="sx-switch-row-hint">
                {t('Run in a separate Git worktree so changes stay out of the current workspace.', '在单独的 Git 工作树中运行，不干扰当前工作区的改动。')}
              </span>
            </div>
          </div>
          <ModalField label={t('Executor', '执行器')}>
            {/* 2026-12-19 用户裁定语义重定义:默认（内置智能体）+ 外置实例（{logo}{名称}{描述}）——
             *  external:<id> 派发路由外置 runner（指令 roleLine 作前置简报） */}
            <Select
              ariaLabel="agent executor"
              filterable
              filterPlaceholder={t('Filter executors', '筛选执行器')}
              value={form.executor}
              options={[
                { v: '', l: t('Default (built-in agent)', '默认（内置智能体）'), desc: t('Runs in this harness with the model below', '在本 harness 内以下方模型运行') },
                ...extList.map((x) => ({
                  v: `external:${x.id}`,
                  l: x.name,
                  desc: x.description,
                  leading: <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: externalLogoOf(x.command) ?? '' }} />,
                })),
              ]}
              onChange={(v) => setForm({ ...form, executor: v })}
            />
          </ModalField>
          {form.executor === '' && (
            <ModalField label={t('Model', '模型')}>
              {/* 角色专属模型/强度覆写（缺省=跟随主对话;外置执行器的模型归外置 agent 自身管,不在此列）。
                  2026-12-19 复用 SubagentModelControl(主对话同款 ModelMenu:provider 分组/搜索/强度条)——
                  effort 与 model 同门落 frontmatter（upsert 整写面三键透传） */}
              <SubagentModelControl
                value={form.model}
                effort={form.effort}
                choices={modelChoices}
                onPickModel={(m) => setForm({ ...form, model: m })}
                onPickEffort={(ef) => setForm({ ...form, effort: ef })}
                onFollow={() => setForm({ ...form, model: '', effort: '' })}
              />
            </ModalField>
          )}
          <ModalField label={t('Instructions', '指令正文')}>
            <ExpandableTextarea
              ariaLabel="agent body"
              modalTitle={t('Instructions', '指令正文')}
              value={form.body}
              onChange={(body) => setForm({ ...form, body })}
              rows={6}
              placeholder={t('Role, responsibilities and working style', '角色、职责与工作方式')}
              spellCheck={false}
            />
          </ModalField>
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
    </section>
  );
}
