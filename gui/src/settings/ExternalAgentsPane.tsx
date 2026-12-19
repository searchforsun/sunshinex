import { useState } from 'react';
import { Bot, Loader2, Pencil, PlugZap, Trash2 } from 'lucide-react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { swrGet } from '../swr-cache';
import { AdvancedCollapse, ConfirmDeleteButton, EditorModal, EmptyState, ErrorBanner, ResourceCard, SearchBar } from './components';
import { ModalField } from '../components/modal-shell';
import { SecretInput, Select } from '../components/controls';
import { resourceCacheKey, useResourcePane } from './use-resource-pane';
import type { ExternalAgentEntryView, ExternalAgentProbeView, ExternalAgentsOpInput, ExternalAgentsView, ExternalAgentPresetView, SettingsView } from '../connection-types';
import codexLogo from '../assets/agents/codex.svg?raw';
import claudeCodeLogo from '../assets/agents/claude-code.svg?raw';
import opencodeLogo from '../assets/agents/opencode.svg?raw';
import dshLogo from '../assets/agents/dsh.svg?raw';
import antigravityLogo from '../assets/agents/antigravity.svg?raw';
import grokLogo from '../assets/agents/grok.svg?raw';
import glmLogo from '../assets/agents/glm.svg?raw';

/**
 * ExternalAgentsPane（外置智能体设置页,external-agents spec §6 / plan Task 12）：一行一 agent
 * 横卡——ResourceCard 复用,横排由 pane 级 class（.sx-ext）调;原厂 logo 40px、命令行 mono 单行
 * 省略、probe 失败态该行换 loginHint 错误条。
 *
 * **页面即全局**（externalAgents 恒全局档——项目档声明本机命令=供应链攻击面,spec §7）：读恒
 * settings() 取 externalAgents 块,写恒 PUT /settings/external-agents/op（无 scope/root 参数）。
 * useResourcePane 骨架照 AgentsPane（root=''/scope='global' 钉死,fetchRoot 恒 undefined）;
 * 工具栏仅 SearchBar（页面即全局,零作用域下拉）。
 *
 * **快速添加行**（空态与列表顶部同位）：七家预置 logo 一字排开,点一下即建
 * `{id: nextId(presetId), entry: {preset: presetId}}`（缺省展开属装载面,盘上落最小形态;
 * 多实例裁定 spec §3.3——id 已存在自动后缀 -2 递进）;Custom 入口开全字段弹窗。
 *
 * **原厂 logo**：资产 = simple-icons 官方标准 glyph（codex←openai、claude-code←anthropic、
 * antigravity←google、dsh←deepseek、grok←x、opencode←opencode;glm 未收录 → 字标 monogram 兜底）,
 * 文件内 fill=currentColor 随主题换色（缺省暗色主题下黑 glyph 不可见——img 隔离文档不吃宿主
 * color,故以 ?raw 内联渲染,几何为官方原标）;custom 条目兜底 lucide Bot。
 *
 * **探测**：Test 钮 → POST /settings/external-agents/probe,结果缓存于 pane 会话态
 * （id→status map——refreshTick 重拉/重渲染不重探测）;ok=状态点携版本 tip,失败态 chips 行整换
 * loginHint 错误条（登录态不预判,spec §7）。
 *
 * 保存成功回执一句「下个轮次生效」（外观双语,文案克制——2026-12-18 裁定）。config-changed 订阅:
 * refreshTick.settings 变化即重拉（写内 notify resource='settings',零轮询）。
 */

/** 外置智能体面连接面（结构满足即收,App 传整只 Connection） */
export interface ExternalAgentsPaneConn {
  settings(root?: string): Promise<SettingsView>;
  putExternalAgentsOp(input: ExternalAgentsOpInput): Promise<void>;
  /** 安装态探测（设置页测试钮）：状态闭集失败即结果非错误码 */
  probeExternalAgent(id: string): Promise<ExternalAgentProbeView>;
}

/** 七家预置注册单点（与主仓 EXTERNAL_AGENT_PRESETS 键序同序）：preset id + 显示名 + logo 原文。
 *  预置缺省值（command/args/dialect）不在 GUI 侧复刻——modal 预填经 settings.presets 行
 *  按 command 对位取服务端真值 */
const PRESET_LOGOS: ReadonlyArray<{ readonly id: string; readonly name: string; readonly svg: string }> = [
  { id: 'codex', name: 'Codex', svg: codexLogo },
  { id: 'claude-code', name: 'Claude Code', svg: claudeCodeLogo },
  { id: 'opencode', name: 'OpenCode', svg: opencodeLogo },
  { id: 'dsh', name: 'DeepSeek Harness', svg: dshLogo },
  { id: 'antigravity', name: 'Antigravity', svg: antigravityLogo },
  { id: 'grok', name: 'Grok Build', svg: grokLogo },
  { id: 'glm', name: 'GLM Agent', svg: glmLogo },
];

/** daemon AGENT_ID_RE 同款（id 词法,AgentsPane 面同串） */
const AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** 读面缺省块（旧 daemon 无 externalAgents 键 = 合法空态,防 undefined 散射） */
const EMPTY_VIEW: ExternalAgentsView = { entries: [], presets: [], warnings: [] };

/** nextId：preset id 已存在则 -2 递进取首个空位（codex → codex-2 → codex-3…;spec §3.3 多实例） */
function nextId(base: string, entries: ExternalAgentEntryView[]): string {
  const ids = new Set(entries.map((e) => e.id));
  if (!ids.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!ids.has(candidate)) return candidate;
  }
}

/** 预置 id → 服务端预置行（按 command 对位——七家 command 两两不同;缺席=旧 daemon/表外,预填跳过） */
function presetRowOf(id: string, presets: ExternalAgentPresetView[]): ExternalAgentPresetView | undefined {
  const command = PRESET_COMMANDS[id];
  return command === undefined ? undefined : presets.find((p) => p.command === command);
}

/** 预置 id → 特征 command（服务端 EXTERNAL_AGENT_PRESETS 的对位键;仅用于把 presets 数组行
 *  映回预置 id——数组行不含键名） */
const PRESET_COMMANDS: Readonly<Record<string, string>> = {
  codex: 'codex',
  'claude-code': 'claude',
  opencode: 'opencode',
  dsh: 'dsh',
  antigravity: 'antigravity',
  grok: 'grok',
  glm: 'glm-acp-agent',
};

/** 条目 → 预置 id（按 command 对位;custom/自填 command = 无预置 → Bot 兜底） */
function presetIdOfEntry(e: ExternalAgentEntryView): string | undefined {
  return Object.keys(PRESET_COMMANDS).find((id) => PRESET_COMMANDS[id] === e.command);
}

/** 抽屉表单态（受控单对象;editing=true 时 id 锁定）。argsText/probeArgsText=每行一个的 textarea 原文 */
interface ExtFormState {
  readonly editing: boolean;
  /** 编辑目标 id（op 定位主键——编辑态恒等表单 id,锁定不可改） */
  readonly originalId: string;
  preset: string;
  id: string;
  name: string;
  description: string;
  command: string;
  argsText: string;
  envRows: Array<{ key: string; value: string }>;
  approval: 'ask' | 'deny' | 'allow';
  /** 输出行解析方言（spec §3.2 闭集）——仅 custom 条目随补丁携（preset 条目方言单一真源在预置表） */
  dialect: 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp';
  probeArgsText: string;
}

/** 探测结果缓存条目（pane 会话态——状态点与失败行渲染源） */
type ProbeState = Record<string, ExternalAgentProbeView | undefined>;

interface ExternalAgentsPaneProps {
  readonly conn: ExternalAgentsPaneConn;
  /** config-changed tick（settings 资源——外部改动/写回信号,变化即重拉） */
  readonly refreshTick?: number;
}

export function ExternalAgentsPane({ conn, refreshTick }: ExternalAgentsPaneProps): JSX.Element {
  const [data, setData] = useState<ExternalAgentsView | null>(
    () => swrGet<ExternalAgentsView>(conn, resourceCacheKey('external-agents', '', 'global')) ?? null,
  );
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<ExtFormState | null>(null);
  const [formError, setFormError] = useState('');
  /** 探测结果缓存（pane 会话态 map id→status——重拉/重渲染不重探测） */
  const [probeState, setProbeState] = useState<ProbeState>({});
  /** 探测在途 map（Test 钮 per-id spinner;布尔表——多钮可并发探测,互不占位） */
  const [probing, setProbing] = useState<Record<string, boolean>>({});
  /** 保存成功回执（一句「下个轮次生效」,下一写面起笔即清——文案克制零多余描述） */
  const [receipt, setReceipt] = useState('');

  /** 骨架单点（useResourcePane,AgentsPane 同款）:读面三态/refreshTick 重拉/runOp 写回收口。
   *  页面即全局:root=''（fetchRoot 恒 undefined）,写面经 put 包装挂回执起落 */
  const { load, loadError, actionError, setActionError, saving, setSaving, runOp } = useResourcePane<ExternalAgentsView, ExternalAgentsOpInput>({
    root: '',
    refreshTick,
    cache: { conn, resource: 'external-agents' },
    fetch: () => conn.settings(undefined).then((v) => v.externalAgents ?? EMPTY_VIEW),
    onData: setData,
    put: (input) => {
      setReceipt('');
      return conn.putExternalAgentsOp(input).then(() => setReceipt(t('Takes effect next turn', '下个轮次生效')));
    },
  });

  /** 快速添加:点一下即建 {id: nextId(presetId), entry:{preset}}（零弹窗;缺省展开属装载面） */
  const quickAdd = (presetId: string): void => {
    runOp({ op: 'add', id: nextId(presetId, data?.entries ?? []), entry: { preset: presetId } });
  };

  /** 弹窗打开:add=空表单;edit=卡字段播种（id 锁定;preset 按 command 对位回显） */
  const openForm = (e: ExternalAgentEntryView | null): void => {
    setFormError('');
    if (e === null) {
      setForm({ editing: false, originalId: '', preset: '', id: '', name: '', description: '', command: '', argsText: '', envRows: [], approval: 'ask', dialect: 'text', probeArgsText: '' });
      return;
    }
    setForm({
      editing: true,
      originalId: e.id,
      preset: presetIdOfEntry(e) ?? '',
      id: e.id,
      name: e.name,
      description: e.description ?? '',
      command: e.command,
      argsText: e.args.join('\n'),
      envRows: Object.entries(e.env ?? {}).map(([key, value]) => ({ key, value })),
      approval: e.approval ?? 'ask',
      dialect: e.dialect,
      probeArgsText: (e.probeArgs ?? []).join('\n'),
    });
  };

  /** preset 下拉选点:预填 command/args 随 preset 带出（dialect 经 entry.preset 键由装载面展开,
   *  GUI 不复刻缺省表）;id 空位时默认 nextId(presetId)（可改——同 preset 多实例） */
  const pickPreset = (presetId: string): void => {
    setForm((f) => {
      if (f === null) return f;
      const row = presetRowOf(presetId, data?.presets ?? []);
      return {
        ...f,
        preset: presetId,
        ...(row !== undefined ? { command: row.command, argsText: row.args.join('\n') } : {}),
        ...(f.id === '' ? { id: nextId(presetId, data?.entries ?? []) } : {}),
      };
    });
  };

  /** 弹窗保存（op add/update 单点）：id 词法（新增态）/「preset 或 command 其一」前置校验 →
   *  putExternalAgentsOp → 成功关弹窗+重拉+回执;失败 saving 复位+弹窗行内错误条。
   *  补丁形状=显式字段即提交（空串省略=未提字段不动,catalog 增量语义）;approval 恒携（Select 恒有值） */
  const submitForm = (): void => {
    if (form === null || saving) return;
    const id = form.id.trim();
    const command = form.command.trim();
    if (!form.editing && !AGENT_ID_RE.test(id)) {
      setFormError(t('id must match /^[A-Za-z0-9][A-Za-z0-9_-]*$/', 'id 须匹配 /^[A-Za-z0-9][A-Za-z0-9_-]*$/'));
      return;
    }
    if (form.preset === '' && command === '') {
      setFormError(t('Pick a preset or fill in command', '须选择预置或填写 command'));
      return;
    }
    const entry: NonNullable<ExternalAgentsOpInput['entry']> = {};
    if (form.preset !== '') entry.preset = form.preset;
    // dialect 仅 custom 条目随补丁携（add/update 同径）——preset 条目零 dialect 键,方言单一真源在
    // 预置表（GUI 不复刻防漂移;custom 兜底缺省 'text' 与解析面 dialectOf 归一同值）
    if (form.preset === '') entry.dialect = form.dialect;
    if (form.name.trim() !== '') entry.name = form.name.trim();
    if (form.description.trim() !== '') entry.description = form.description.trim();
    if (command !== '') entry.command = command;
    const args = form.argsText.split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== '');
    if (args.length > 0) entry.args = args;
    const env: Record<string, string> = {};
    for (const row of form.envRows) {
      if (row.key.trim() !== '') env[row.key.trim()] = row.value;
    }
    if (Object.keys(env).length > 0) entry.env = env;
    entry.approval = form.approval;
    const probeArgs = form.probeArgsText.split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== '');
    if (probeArgs.length > 0) entry.probeArgs = probeArgs;
    setSaving(true);
    setFormError('');
    setReceipt('');
    conn
      .putExternalAgentsOp({ op: form.editing ? 'update' : 'add', id: form.editing ? form.originalId : id, entry })
      .then(() => {
        setSaving(false);
        setForm(null);
        setReceipt(t('Takes effect next turn', '下个轮次生效'));
        load(); // 保存后重拉
      })
      .catch((err: unknown) => {
        setSaving(false);
        setFormError(errText(err)); // 400 校验面/409 写面原文行内
      });
  };

  /** 探测:POST probe → 结果落会话态缓存（ok=状态点,失败=chips 行换 loginHint）;HTTP 面失败
   *  （404 未知 id 等）走 actionError 行内。per-id 在途位:同 id 在途不重发,他钮不受占位 */
  const probe = (e: ExternalAgentEntryView): void => {
    if (probing[e.id] === true) return;
    setProbing((m) => ({ ...m, [e.id]: true }));
    conn
      .probeExternalAgent(e.id)
      .then((r) => {
        setProbing((m) => ({ ...m, [e.id]: false }));
        setProbeState((m) => ({ ...m, [e.id]: r }));
      })
      .catch((err: unknown) => {
        setProbing((m) => ({ ...m, [e.id]: false }));
        setActionError(errText(err));
      });
  };

  /** 过滤面：id/name/description 大小写不敏感包含（AgentsPane 同款） */
  const needle = query.trim().toLowerCase();
  const match = (text: string): boolean => needle === '' || text.toLowerCase().includes(needle);
  const entries = data?.entries ?? [];
  const visible = entries.filter((e) => match(`${e.id} ${e.name} ${e.description ?? ''}`));

  /** 卡 chips：probe ok=状态点+命令行 mono;失败态整行换 loginHint 错误条;未探测=未知点+命令行 */
  const chipsOf = (e: ExternalAgentEntryView): JSX.Element => {
    const st = probeState[e.id];
    if (st !== undefined && st.status !== 'ok') {
      return <span className="sx-error-banner">{e.loginHint ?? st.detail ?? st.status}</span>;
    }
    const cmd = `${e.command} ${e.args.join(' ')}`;
    return (
      <>
        {st !== undefined && st.status === 'ok' ? (
          <span className="sx-ext-dot ok" data-tip={st.version ?? st.status} aria-hidden="true" />
        ) : (
          <span className="sx-ext-dot" data-tip={t('Not probed', '未探测')} aria-hidden="true" />
        )}
        <code className="sx-ext-cmd" title={cmd}>{cmd}</code>
      </>
    );
  };

  /** 卡 icon：原厂 logo（预置 command 对位）或 lucide Bot 兜底（custom 条目） */
  const iconOf = (e: ExternalAgentEntryView): JSX.Element => {
    const presetId = presetIdOfEntry(e);
    const logo = presetId !== undefined ? PRESET_LOGOS.find((p) => p.id === presetId)?.svg : undefined;
    if (logo !== undefined) return <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />;
    return <Bot size={40} strokeWidth={1.5} aria-hidden="true" />;
  };

  return (
    <section className="sx-settings-form sx-ext" aria-label="settings pane external-agents">
      <h2>{t('External agents', '外置智能体')}</h2>
      {/* 工具栏仅搜索——页面即全局（externalAgents 恒全局档,零作用域下拉） */}
      <div className="sx-res-toolbar">
        <SearchBar value={query} onChange={setQuery} placeholder={t('Search external agents', '搜索外置智能体')} />
      </div>
      {loadError !== '' && <ErrorBanner text={loadError} />}
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {receipt !== '' && (
        <p className="sx-ext-receipt" role="status">
          {receipt}
        </p>
      )}
      {/* 快速添加行（空态与列表顶部同位）:七家 logo 一字排开点一下即建 + Custom 全字段弹窗入口 */}
      <div className="sx-ext-add" role="group" aria-label={t('Quick add', '快速添加')}>
        {PRESET_LOGOS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="sx-ext-add-btn"
            aria-label={`${t('Add', '添加')} ${p.name}`}
            data-tip={`${t('Add', '添加')} ${p.name}`}
            disabled={saving}
            onClick={() => quickAdd(p.id)}
          >
            <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: p.svg }} />
          </button>
        ))}
        <button type="button" className="sx-ext-add-btn sx-ext-add-custom" aria-label={t('Custom external agent', '自定义外置智能体')} data-tip={t('Custom', '自定义')} disabled={saving} onClick={() => openForm(null)}>
          <Bot size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('Custom', '自定义')}</span>
        </button>
      </div>
      {data === null && loadError === '' && <EmptyState text={t('Loading external agents…', '加载外置智能体清单…')} />}
      {data !== null && entries.length === 0 && <EmptyState text={t('No external agents yet', '尚未配置外置智能体')} />}
      {data !== null && entries.length > 0 && visible.length === 0 && <EmptyState text={t('No matches.', '无匹配结果。')} />}
      <ul className="sx-rc-list">
        {visible.map((e) => (
          <ResourceCard
            key={e.id}
            icon={iconOf(e)}
            title={e.name}
            subtitle={`· ${e.id}`}
            chips={chipsOf(e)}
            enabled={e.enabled}
            onToggle={() => runOp({ op: 'setEnabled', id: e.id, enabled: !e.enabled })}
            actions={
              <>
                <button
                  type="button"
                  className="sx-iconbtn"
                  aria-label={`${t('Test', '测试')} ${e.name}`}
                  data-tip={t('Test', '测试')}
                  disabled={probing[e.id] === true || saving}
                  onClick={() => probe(e)}
                >
                  {probing[e.id] === true ? (
                    <Loader2 size={14} strokeWidth={1.75} style={{ animation: 'sx-spin 1s linear infinite' }} aria-hidden="true" />
                  ) : (
                    <PlugZap size={14} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
                <button type="button" className="sx-iconbtn" aria-label={`${t('Edit', '编辑')} ${e.name}`} data-tip={t('Edit', '编辑')} disabled={saving} onClick={() => openForm(e)}>
                  <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <ConfirmDeleteButton
                  icon
                  ariaLabel={`${t('Delete', '删除')} ${e.name}`}
                  dataTip={t('Delete', '删除')}
                  disabled={saving}
                  onConfirm={() => runOp({ op: 'remove', id: e.id })}
                />
              </>
            }
          >
            {e.description !== undefined && <p className="sx-agent-desc">{e.description}</p>}
          </ResourceCard>
        ))}
      </ul>
      {(data?.warnings ?? []).map((w) => (
        <ErrorBanner key={w} text={w} />
      ))}
      {form !== null && (
        <EditorModal
          open
          title={form.editing ? t(`Edit ${form.originalId}`, `编辑 ${form.originalId}`) : t('New external agent', '新增外置智能体')}
          onClose={() => setForm(null)}
          onSubmit={submitForm}
        >
          <ModalField label={t('Preset', '预置')}>
            <Select
              ariaLabel={t('Preset', '预置')}
              value={form.preset}
              options={[{ v: '', l: t('Custom', '自定义') }, ...PRESET_LOGOS.map((p) => ({ v: p.id, l: p.name }))]}
              onChange={pickPreset}
            />
          </ModalField>
          <ModalField label={t('Id', '标识')}>
            <input className="sx-setting-input" aria-label={t('Id', '标识')} value={form.id} readOnly={form.editing} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="codex-2" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Name', '名称')}>
            <input className="sx-setting-input" aria-label={t('Name', '名称')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Codex" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Description', '描述')}>
            {/* 一行用途——模型侧实例选择说明（spec §8 装配注入逐实例行消费） */}
            <input className="sx-setting-input" aria-label={t('Description', '描述')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t('One-line usage for the model to pick instances', '一句话用途,供模型选实例')} spellCheck={false} />
          </ModalField>
          <ModalField label={t('Command', '命令')}>
            <input className="sx-setting-input" aria-label={t('Command', '命令')} value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="codex" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Args', '参数')}>
            {/* 每行一个 argv 段（{prompt}/{promptFile} 占位符语义见 config/external-agents.ts 头注） */}
            <textarea aria-label={t('Args', '参数')} value={form.argsText} onChange={(e) => setForm({ ...form, argsText: e.target.value })} rows={4} placeholder={'exec\n--json\n-'} spellCheck={false} />
          </ModalField>
          <ModalField label={t('Env', '环境变量')}>
            {form.envRows.map((row, i) => (
              <div key={i} className="sx-ext-env-row">
                <input className="sx-setting-input" aria-label={t('Env key', '变量名')} value={row.key} onChange={(e) => setForm({ ...form, envRows: form.envRows.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)) })} placeholder="API_KEY" spellCheck={false} />
                <SecretInput ariaLabel={t('Env value', '变量值')} value={row.value} autoComplete="off" onChange={(v) => setForm({ ...form, envRows: form.envRows.map((r, j) => (j === i ? { ...r, value: v } : r)) })} />
                <button
                  type="button"
                  className="sx-iconbtn"
                  aria-label={`${t('Remove', '移除')} ${row.key.trim() === '' ? t('Env', '环境变量') : row.key}`}
                  data-tip={t('Remove', '移除')}
                  onClick={() => setForm({ ...form, envRows: form.envRows.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            ))}
            <button type="button" className="sx-add-button" onClick={() => setForm({ ...form, envRows: [...form.envRows, { key: '', value: '' }] })}>
              {t('+ Add env', '+ 新增环境变量')}
            </button>
          </ModalField>
          <ModalField label={t('Approval', '审批')}>
            {/* ACP 审批策略闭集（spec §5.4;缺省 ask 路由主对话审批卡）;CLI 面权限归各家自身 */}
            <Select
              ariaLabel={t('Approval', '审批')}
              value={form.approval}
              options={[
                { v: 'ask', l: 'ask' },
                { v: 'deny', l: 'deny' },
                { v: 'allow', l: 'allow' },
              ]}
              onChange={(v) => setForm({ ...form, approval: v === 'deny' ? 'deny' : v === 'allow' ? 'allow' : 'ask' })}
            />
          </ModalField>
          <AdvancedCollapse label={t('Advanced', '高级')}>
            {/* dialect 仅 custom 开放（spec §6 wording;preset 态隐藏——方言随预置表展开） */}
            {form.preset === '' && (
              <ModalField label={t('Dialect', '方言')}>
                <Select
                  ariaLabel={t('Dialect', '方言')}
                  value={form.dialect}
                  options={[
                    { v: 'text', l: 'text' },
                    { v: 'claude-stream-json', l: 'claude-stream-json' },
                    { v: 'codex-jsonl', l: 'codex-jsonl' },
                    { v: 'acp', l: 'acp' },
                  ]}
                  onChange={(v) => setForm({ ...form, dialect: v as ExtFormState['dialect'] })}
                />
              </ModalField>
            )}
            <ModalField label={t('Probe args', '探测参数')}>
              {/* 登录态探测参数（缺省 --version;每行一个）——daemon probe cli 分支消费 */}
              <textarea aria-label={t('Probe args', '探测参数')} value={form.probeArgsText} onChange={(e) => setForm({ ...form, probeArgsText: e.target.value })} rows={2} placeholder="--version" spellCheck={false} />
            </ModalField>
          </AdvancedCollapse>
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
    </section>
  );
}
