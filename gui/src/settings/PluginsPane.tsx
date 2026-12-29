import { useState } from 'react';
import type { ReactNode } from 'react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import type { PluginRow } from '../connection';
import { Select } from '../components/controls';
import { zhToolName } from '../tool-names';
import { pluginLabelsOf } from '../plugin-names';
import { JsonSourceEditor, formatJsonIfValid } from '../json-editor';
import { EditorModal, EmptyState, ErrorBanner, ModalTabs, ResourceCard, Switch } from './components';
import { ModalField } from '../components/modal-shell';
import type { SettingsScope } from './components';
import { swrGet } from '../swr-cache';
import { ResourceToolbar, resourceCacheKey, useResourcePane } from './use-resource-pane';

/**
 * Task 24 PluginsPane 重构(Phase F 第三面板):一屏式卡片列表——T21 共享组件
 * verbatim 消费(McpPane/T23 同款骨架)。工具栏三件套(入页):ScopeSelect
 * 作用域下拉+SearchBar(200ms 防抖过滤 id/name/description,弹性)——无新增钮(插件由目录
 * 扫描发现,安装=目录拷贝,非用户创建面,无新增 op 端点);壳下发 onCreateInChat 时工具栏
 * 追加「在会话中创建」钮(创作者技能 chip);主体 ul.sx-rc-list ×
 * ResourceCard(title=名/subtitle 无/chips=版本+平台不支持标/badge=SourceBadge(builtin|user)/
 * 开关=启停/折叠详情=ID·servers·skills 元信息+configSchema 键说明+config 原值只读——卡片详情
 * 折叠保留)。
 *
 * 「配置」钮 → EditorModal 居中模态(弹窗替换右滑抽屉)。弹窗体同日
 * 再裁定改**顶部两 Tab**(ModalTabs 共享件,McpPane 同构):「配置」=configSchema 在场键值
 * 表单(逐键播种既有 config 值,type=boolean 复选框/number 数字校验/string 文本;schema 外
 * 既有键 rest 透传保全——T22 seedRest 同纪律),「源码」=JSON 文本域。纪律不变:「源码」
 * 非空保存整对象以 JSON 为准(parse+对象形状校验);**切 Tab 不清内容**(清空源码方回表单组装)。
 * 默认 Tab:无 configSchema=「源码」(JSON 唯一编辑面,预填既有
 * config);有 schema 且存在 schema 外既有键(表单外隐藏键,沿现 rest 判断)=「源码」预填
 * 既有 config;其余=「配置」。提交统一 putPlugin(..., {config}) 整对象覆写——保存即
 * plugins.<id>.config 全量改写,弹窗提示行言明。
 *
 * 作用域语义(壳下发:scope + onScopeChange——工具栏 ScopeSelect 只上抛,状态留壳,McpPane/AgentsPane 同款):scope='project'(缺省,有 root
 * 时)读两级清单(GET 带 root)、写带 root(项目 settings.json plugins.<id> 覆写键);scope='global'
 * 读仅全局清单(GET 省参)、写省参 root(全局 settings)。root='' 恒强制 global(全局作用域
 * 开关/配置可写)。platformSupported=false 卡置灰+
 * 写面全禁(装载层只标记,装配面剔除)。开关变更「新会话生效」。
 *
 * 错误面三分(T22 同款):loadError=读面/actionError=开关写面/formError=抽屉校验与保存失败,
 * 均 ErrorBanner 行内。saving 门单点:写面在途禁再发。config-changed 订阅:壳下发 refreshTick
 * (plugins 资源计数)变化即重拉(外部改动信号,零轮询)。
 *
 * 浏览器插件卡描述行右侧「使用系统浏览器」开关:锚 id=browser-use,
 * 恒写全局档 config.useSystemBrowser 单键(桌面壳级行为,不随作用域下拉走项目级——后端
 * browserHostMode 只读全局档,builtin→default 改走系统默认浏览器,新会话生效);显示态读
 * GET 两级合并后的 config,默认关。
 */

/** 浏览器插件 id(卡片「使用系统浏览器」开关的锚面):开关落 settings 语义键
 *  plugins.browser-use.config.useSystemBrowser(全局档),后端 browserHostMode 同键消费 */
const BROWSER_PLUGIN_ID = 'browser-use';

/** 插件行类型随本 pane 再导出(brief 产出面;本体在 connection-types——Connection.plugins 应答同源) */
export type { PluginRow };

/** 插件面连接面(结构满足即收,App 传整只 Connection);putPlugin=PUT /settings/plugins
 *  记录级写(T8/T16 交付):root 在场=项目级 <root>/.sunshinex/settings.json,缺省=全局 */
export interface PluginsPaneConn {
  plugins(root?: string): Promise<{ plugins: PluginRow[]; warnings?: string[] }>;
  putPlugin(root: string | undefined, id: string, patch: { enabled?: boolean; config?: Record<string, unknown> }): Promise<void>;
}

interface PluginsPaneProps {
  readonly conn: PluginsPaneConn;
  /** 作用域目标项目 root(壳下发 targetRoot——下拉选哪个项目即锚哪个;'' = 全局作用域) */
  readonly root: string;
  /** T21 设置壳注入:作用域(缺省按 root 推断——非空即 project,壳缺省同款) */
  readonly scope?: SettingsScope;
  /** 工具栏 ScopeSelect 上抛口(目标选择器,状态留壳层):上抛新目标项目 root
   *  字符串('' = 全局);未接(直接渲染/桩测)时切换不回写 */
  readonly onScopeChange?: (targetRoot: string) => void;
  /** 目标选择器选项面(壳下发:全局+全部注册项目按名;未接=直渲/桩测缺省 全局+当前 root) */
  /** T21 config-changed 订阅 tick(plugins 资源计数——外部改动信号,变化即重拉) */
  readonly refreshTick?: number;
  /** 「在会话中创建」回调(壳下发):工具栏追加对应钮;未接不渲染钮 */
  readonly onCreateInChat?: () => void;
}

/** 枚举值显示 label(「枚举值即说明,用 label+i18n」):值名即键,t 落中文;
 *  未命中映射原样显示(自定义值/其他插件枚举零破坏) */
function optLabelOf(key: string, o: string): string {
  const labels: Record<string, Record<string, string>> = {};
  return labels[key]?.[o] ?? o;
}

/** 弹窗 Tab 键(McpPane 同构):「配置」=schema 表单面;「工具」=缺省暴露工具开关面(
 *  manifest.exposedTools 在场才渲染);「源码」=JSON 文本域(非空保存整对象以 JSON 为准) */
type ModalTab = 'config' | 'tools' | 'source';

/** 配置抽屉表单态(受控单对象):values=schema 键的字符串态播种;rest=config 中 schema 外
 *  既有键(表单不建模——提交透传保全;disabledTools 由工具开关页专管,不入 rest 防双源);
 *  disabled=停用工具短名集(工具开关面);tab=顶部 Tab 当值;jsonText=「源码」文本 */
interface ConfigForm {
  values: Record<string, string>;
  rest: Record<string, unknown>;
  disabled: string[];
  tab: ModalTab;
  jsonText: string;
}

/** 表单字符串值 → config 片段(严格态):boolean 恒落 true/false;number 非空转数字(非有限
 *  数=校验失败);string 非空落值;空串=删键(显式清空语义) */
const buildValues = (
  values: Record<string, string>,
  schema: NonNullable<PluginRow['configSchema']>,
): { ok: true; config: Record<string, unknown> } | { ok: false; error: string } => {
  const config: Record<string, unknown> = {};
  for (const [k, raw] of Object.entries(values)) {
    const type = schema[k]?.type;
    if (type === 'boolean') {
      config[k] = raw === 'true';
    } else if (type === 'number') {
      if (raw.trim() === '') continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: t(`Invalid number for ${k}: ${raw}`, `${k} 不是合法数字: ${raw}`) };
      config[k] = n;
    } else {
      if (raw === '') continue;
      config[k] = raw;
    }
  }
  return { ok: true, config };
};

export function PluginsPane({ conn, root, scope, onScopeChange, refreshTick, onCreateInChat }: PluginsPaneProps): JSX.Element {
  const cachedPlugins = swrGet<{ plugins: PluginRow[]; warnings?: string[] }>(conn, resourceCacheKey('plugins', root, scope));
  const [rows, setRows] = useState<PluginRow[] | null>(() => cachedPlugins?.plugins ?? null);
  /** 装载聚合警告(pane 尾展开;可选防旧 daemon——GET 载荷恒带,结构面留宽) */
  const [viewWarnings, setViewWarnings] = useState<string[]>(() => cachedPlugins?.warnings ?? []);
  const [query, setQuery] = useState('');
  const [drawer, setDrawer] = useState<PluginRow | null>(null);
  const [form, setForm] = useState<ConfigForm | null>(null);
  const [formError, setFormError] = useState('');
  /** 骨架单点（useResourcePane,D91）:作用域裁定/读面三态/refreshTick 重拉/开关 runOp——
   *  写面 putPlugin(root,id,patch) 单发,patch 由开关/配置提交两流各自组装;写面取参随 op
   *  载荷传入（put 闭包在 hook 实参位,不可回指本解构——fr 由调用面填当前 fetchRoot） */
  const { myScope, fetchRoot, load, loadError, actionError, saving, setSaving, runOp } = useResourcePane<{ plugins: PluginRow[]; warnings?: string[] }, { fr: string | undefined; id: string; patch: { enabled?: boolean; config?: Record<string, unknown> } }>({
    root,
    scope,
    refreshTick,
    cache: { conn, resource: 'plugins' },
    fetch: (fr) => conn.plugins(fr),
    onData: (v) => {
      setRows(v.plugins);
      setViewWarnings(v.warnings ?? []);
    },
    put: (input) => conn.putPlugin(input.fr, input.id, input.patch),
  });

  /** 开关切换:PUT 语义键(显式布尔)按作用域落位,成功后重拉(新会话生效);
   *  失败行内错误条(actionError,pane 顶)。saving 门/错误条/重拉全在 runOp 单点(D91) */
  const toggle = (p: PluginRow): void => {
    if (!p.platformSupported) return;
    runOp({ fr: fetchRoot, id: p.id, patch: { enabled: !p.enabled } });
  };

  /** 浏览器插件「使用系统浏览器」开关:开=桌面端浏览器自动化不再驱动
   *  内置侧栏浏览器,改在系统默认浏览器进行(后端 browserHostMode builtin→default,新会话生效)。
   *  恒写全局档(fr 省参)——桌面壳级行为,不随作用域下拉走项目级;config 单键整对象覆写(内置
   *  插件 config 其余键是死面, 裁定,无有效键可丢);显示态读 GET 两级合并后的 config */
  const toggleSystemBrowser = (p: PluginRow): void => {
    if (!p.platformSupported) return;
    runOp({ fr: undefined, id: p.id, patch: { config: { useSystemBrowser: p.config?.useSystemBrowser !== true } } });
  };

  /** 抽屉打开:schema 键逐键播种既有 config 值(String 化;缺省空串=未设);schema 外既有键
   *  收进 rest(提交透传保全——T22 seedRest 同纪律)。默认 Tab(McpPane
   *  同构):无 schema=「源码」+预填既有 config(JSON 唯一编辑面);有 schema 且存在 schema
   *  外既有键(表单外隐藏键)=「源码」+预填既有 config;其余=「配置」(jsonText 空=表单组装
   *  生效) */
  const openDrawer = (p: PluginRow): void => {
    setFormError('');
    const schemaKeys = Object.keys(p.configSchema ?? {});
    const values: Record<string, string> = {};
    for (const k of schemaKeys) {
      const v = p.config?.[k];
      values[k] = v === undefined ? '' : String(v);
    }
    // rest=config 中 schema 外既有键(透传保全)——disabledTools 由工具开关页专管,不入 rest(防双源)
    const rest: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p.config ?? {})) {
      if (!schemaKeys.includes(k) && k !== 'disabledTools') rest[k] = v;
    }
    const rawDisabled = p.config?.disabledTools;
    const disabled = Array.isArray(rawDisabled) ? rawDisabled.filter((x): x is string => typeof x === 'string') : [];
    const sourceDefault = schemaKeys.length === 0 || Object.keys(rest).length > 0;
    setForm({
      values,
      rest,
      disabled,
      tab: sourceDefault ? 'source' : 'config',
      jsonText: sourceDefault ? JSON.stringify(p.config ?? {}, null, 2) : '',
    });
    setDrawer(p);
  };

  /** 「源码」Tab 切换(T22 预填语义沿袭,**切 Tab 不清内容**——):
   *  入「源码」且文本空 → 按当前表单+rest 预填整对象(逐键按 schema type lenient 转换——
   *  非法数字回落原串,预览不篡改类型);源码非空留存=提交仍以 JSON 为准,清空方回表单组装 */
  const switchTab = (next: ModalTab): void => {
    setForm((f) => {
      if (f === null || f.tab === next) return f;
      if (next === 'source' && f.jsonText.trim() === '') {
        const seeded: Record<string, unknown> = { ...f.rest };
        for (const [k, raw] of Object.entries(f.values)) {
          if (raw === '') continue;
          const type = drawer?.configSchema?.[k]?.type;
          if (type === 'boolean') seeded[k] = raw === 'true';
          else if (type === 'number') {
            const n = Number(raw);
            seeded[k] = Number.isFinite(n) ? n : raw;
          } else seeded[k] = raw;
        }
        if (f.disabled.length > 0) seeded.disabledTools = f.disabled; // 工具停用并入源码预览
        return { ...f, tab: next, jsonText: JSON.stringify(seeded, null, 2) };
      }
      return { ...f, tab: next };
    });
  };

  /** 抽屉保存:「JSON 源码」非空 → 整对象以 JSON 为准(parse+对象形状门);否则表单组装
   *  (rest 透传+schema 键类型化值)→ putPlugin(..., {config}) 整对象覆写 → 成功关抽屉+重拉 */
  const submitDrawer = (): void => {
    if (drawer === null || form === null || saving) return;
    const schema = drawer.configSchema ?? {};
    let config: Record<string, unknown>;
    if (form.jsonText.trim() !== '') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(form.jsonText);
      } catch (e) {
        setFormError(t(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`, `JSON 非法: ${e instanceof Error ? e.message : String(e)}`));
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setFormError(t('Config must be a JSON object', '配置必须是 JSON 对象'));
        return;
      }
      const formattedJson = formatJsonIfValid(form.jsonText);
      if (formattedJson !== form.jsonText) setForm((f) => (f === null ? f : { ...f, jsonText: formattedJson })); // 保存即格式化(合法 parse 面)
      config = parsed as Record<string, unknown>;
    } else {
      const built = buildValues(form.values, schema);
      if (!built.ok) {
        setFormError(built.error);
        return;
      }
      config = { ...form.rest, ...built.config };
    }
    if (form.disabled.length > 0) config = { ...config, disabledTools: form.disabled }; // 工具停用随提交落 config(装配期 client 逐工具不注册)
    setSaving(true);
    setFormError('');
    conn.putPlugin(fetchRoot, drawer.id, { config }).then(
      () => {
        setSaving(false);
        setDrawer(null);
        setForm(null);
        load();
      },
      (err: unknown) => {
        setSaving(false);
        setFormError(errText(err)); // 400 形状面/409 写面原文行内
      },
    );
  };

  /** 过滤面:id/name/description 大小写不敏感包含 */
  const needle = query.trim().toLowerCase();
  const visible = (rows ?? []).filter((p) => {
    if (needle === '') return true;
    const labels = pluginLabelsOf(p);
    return `${p.id} ${labels.name} ${labels.description}`.toLowerCase().includes(needle);
  });

  /** 卡副题行(「去掉这种标签,直接显示」):版本+工具计数纯文本 */
  const chipsOf = (p: PluginRow): ReactNode => (
    <span className="sx-rc-subtitle">
      {t(`v${p.version}`, `v${p.version}`)}
      {p.exposedTools !== undefined && p.exposedTools.length > 0
        ? t(` · tools ×${p.exposedTools.length}`, ` · 工具 ×${p.exposedTools.length}`)
        : ''}
      {!p.platformSupported ? t(' · platform not supported', ' · 平台不支持') : ''}
    </span>
  );

  /** 卡面(「不用现在的详情显示等」):描述+逐插件 warnings 行内直出(罕见
   *  诊断面不再折叠藏详情),配置与工具开关全部进「配置」弹窗。浏览器插件描述行右侧加
   *  「使用系统浏览器」开关(描述行左右布局——左描述右开关) */
  const cardBodyOf = (p: PluginRow, description: string): ReactNode => (
    <>
      {(description !== '' || p.id === BROWSER_PLUGIN_ID) && (
        <div className="sx-plugin-desc-row">
          {description !== '' && <p className="sx-agent-desc">{description}</p>}
          {p.id === BROWSER_PLUGIN_ID && (
            <label className="sx-plugin-sysbrowser">
              <span className="sx-plugin-sysbrowser-label">{t('Use system browser', '使用系统浏览器')}</span>
              <Switch
                on={p.config?.useSystemBrowser === true}
                onToggle={() => toggleSystemBrowser(p)}
                ariaLabel={t('Use system browser', '使用系统浏览器')}
                disabled={!p.platformSupported || saving}
              />
            </label>
          )}
        </div>
      )}
      {p.warnings.length > 0 && (
        <div role="alert">
          {p.warnings.map((w, i) => (
            <p key={i} className="sx-agent-warn">
              {w}
            </p>
          ))}
        </div>
      )}
    </>
  );

  return (
    <section className="sx-settings-form" aria-label="settings pane plugins">
      <h2>{t('Plugins', '插件')}</h2>
      <ResourceToolbar root={root} myScope={myScope} onScopeChange={onScopeChange} query={query} onQueryChange={setQuery}
        scopeConn={conn} searchPlaceholder={t('Search plugins', '搜索插件')} onCreateInChat={onCreateInChat} />
      {loadError !== '' && <ErrorBanner text={loadError} />}
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {rows === null && loadError === '' && <EmptyState text={t('Loading plugins...', '加载插件清单...')} />}
      {rows !== null && rows.length === 0 && loadError === '' && <EmptyState text={t('No plugins.', '无已装载插件。')} />}
      {rows !== null && rows.length > 0 && visible.length === 0 && <EmptyState text={t('No matches.', '无匹配结果。')} />}
      {visible.length > 0 && (
        <ul className="sx-rc-list">
          {visible.map((p) => {
            const writable = p.platformSupported;
            const labels = pluginLabelsOf(p);
            return (
              <ResourceCard
                key={p.id}
                title={labels.name}
                chips={chipsOf(p)}
                enabled={p.enabled}
                onToggle={writable ? () => toggle(p) : undefined}
                disabled={saving}
                body={cardBodyOf(p, labels.description)}
                // 内置插件只有开关:不出「配置」入口
                actions={p.source === 'builtin' ? undefined : (
                  <button
                    type="button"
                    aria-label={`${t('Configure', '配置')} ${labels.name}`}
                    disabled={!writable || saving}
                    data-tip={!writable ? t('Platform not supported', '平台不支持') : undefined}
                    onClick={() => openDrawer(p)}
                  >
                    {t('Configure', '配置')}
                  </button>
                )}
              />
            );
          })}
        </ul>
      )}
      {/* pane 尾聚合装载告警:整插件被跳过(manifest 非法等)在此展开原因——spec §6 异常可见性出口 */}
      {viewWarnings.length > 0 && (
        <details className="sx-mcp-probe">
          <summary>{t(`${viewWarnings.length} plugin load warning(s)`, `${viewWarnings.length} 条插件装载告警`)}</summary>
          {viewWarnings.map((w, i) => (
            <p key={i} className="sx-agent-warn">
              {w}
            </p>
          ))}
        </details>
      )}
      {drawer !== null && form !== null && (
        <EditorModal
          open
          title={t(`Configure ${pluginLabelsOf(drawer).name}`, `配置 ${pluginLabelsOf(drawer).name}`)}
          onClose={() => {
            setDrawer(null);
            setForm(null);
          }}
          onSubmit={submitDrawer}
          busy={saving}
        >
          <ModalTabs
            tabs={[
              { id: 'config', label: t('Config', '配置') },
              ...(drawer.exposedTools !== undefined && drawer.exposedTools.length > 0
                ? [{ id: 'tools' as const, label: t('Tools', '工具') }]
                : []),
              { id: 'source', label: t('Source', '源码') },
            ]}
            active={form.tab}
            onChange={(id) => switchTab(id === 'source' ? 'source' : id === 'tools' ? 'tools' : 'config')}
          />
          {form.tab === 'source' ? (
            /* JsonSourceEditor 共享件(「JSON 高亮+保存自动格式化」) */
            <JsonSourceEditor label={t('Config JSON', '配置 JSON')} value={form.jsonText} onChange={(v) => setForm({ ...form, jsonText: v })} height={280} />
          ) : form.tab === 'tools' ? (
            /* 工具开关页(「配置弹窗控制哪些工具可用」):manifest 缺省暴露清单
               逐具开关——开=注册进模型工具面,关=装配期不注册(模型不可见);落 config.disabledTools */
            <div className="sx-plugin-tools" role="group" aria-label={t('Tool toggles', '工具开关')}>
              {drawer.exposedTools!.map((name) => {
                const off = form.disabled.includes(name);
                return (
                  <div key={name} className="sx-plugin-tool-row">
                    <span className="sx-plugin-tool-name">{zhToolName(`mcp__${drawer.id}__${name}`)}</span>
                    <span className="sx-plugin-tool-id">{name}</span>
                    <Switch
                      on={!off}
                      onToggle={() =>
                        setForm((f) =>
                          f === null ? f : { ...f, disabled: off ? f.disabled.filter((x) => x !== name) : [...f.disabled, name] },
                        )
                      }
                      ariaLabel={name}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <>
          {/*  schema 键值表单改 ModalField 表单行; 
              「能用下拉的,不要用自由输入」——options 枚举键=下拉(单选)/勾选组(multi 逗号多选),
              仅无 options 键(自由路径等)保持文本输入;显示面按「生效默认」(config ?? configDefaults)
              —未设置的键勾选/下拉显示缺省态而非空白;提交形状零变化(未触碰=不落键) */}
          {Object.entries(drawer.configSchema ?? {}).map(([k, s]) => {
            const effDefault = drawer.configDefaults?.[k];
            const value = form.values[k] ?? '';
            const checked = value !== '' ? value === 'true' : effDefault === true;
            return s.type === 'boolean' ? (
              <ModalField key={k} label={k} hint={s.description}>
                <div className="sx-switch-row">
                  <Switch on={checked} onToggle={() => setForm({ ...form, values: { ...form.values, [k]: checked ? 'false' : 'true' } })} ariaLabel={k} />
                </div>
              </ModalField>
            ) : s.options !== undefined && s.options.length > 0 && s.multi === true ? (
              <ModalField key={k} label={k} hint={s.description}>
                <div className="sx-plugin-opt-row" role="group" aria-label={k}>
                  {s.options.map((o) => {
                    const picked = value.split(',').map((x) => x.trim()).filter((x) => x !== '');
                    const on = picked.includes(o);
                    return (
                      <button
                        key={o}
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        aria-label={`${k}:${o}`}
                        className={`sx-chip-toggle${on ? ' on' : ''}`}
                        onClick={() => {
                          const next = on ? picked.filter((x) => x !== o) : [...picked, o];
                          setForm({ ...form, values: { ...form.values, [k]: next.join(',') } });
                        }}
                      >
                        {optLabelOf(k, o)}
                      </button>
                    );
                  })}
                </div>
              </ModalField>
            ) : s.options !== undefined && s.options.length > 0 ? (
              <ModalField key={k} label={k} hint={s.description}>
                <Select
                  ariaLabel={k}
                  value={value !== '' ? value : typeof effDefault === 'string' && effDefault !== '' ? effDefault : ''}
                  /* 无独立「默认」项(「直接显示成对应实际值」):未设置时直接选中
                     schema 缺省值实际项;无缺省才落空选 */
                  options={s.options.map((o) => ({ v: o, l: optLabelOf(k, o) }))}
                  onChange={(v) => setForm({ ...form, values: { ...form.values, [k]: v } })}
                />
              </ModalField>
            ) : (
              <ModalField key={k} label={k} hint={s.description}>
                <input
                  className="sx-setting-input"
                  aria-label={k}
                  value={value}
                  placeholder={s.type === 'number' ? '0' : t('Enter value', '输入值')}
                  spellCheck={false}
                  onChange={(e) => setForm({ ...form, values: { ...form.values, [k]: e.target.value } })}
                />
              </ModalField>
            );
          })}
            </>
          )}
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
    </section>
  );
}
