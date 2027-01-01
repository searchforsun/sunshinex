import { useState } from 'react';
import { Bot, Download, Pencil, PlugZap, SquarePen, Trash2 } from 'lucide-react';
import { msg } from '../i18n';
import { swrGet } from '../swr-cache';
import { EditorModal, EmptyState, ErrorBanner, SearchBar, Switch } from './components';
import { ModalField } from '../components/modal-shell';
import { SecretInput, Select } from '../components/controls';
import { BusyContent } from '../components/busy';
import { resourceCacheKey, useResourcePane } from './use-resource-pane';
import { randomUuid } from '../../../src/ids';
import { EXTERNAL_AGENT_PRESETS } from '../../../src/config/external-agent-presets';
import { useAutoToast } from '../use-auto-toast';
import { useActionError } from '../action-error';
import { createPersistedRegistry } from '../components/persisted-registry';
import { presetLogoOf, presetNameOf, setExtAgentEntries } from '../ext-agent-logos';
import type { ExternalAgentEntryView, ExternalAgentInitializeResultView, ExternalAgentPresetView, ExternalAgentProbeView, ExternalAgentsOpInput, ExternalAgentsView, SettingsView } from '../connection-types';

/**
 * ExternalAgentsPane（外置智能体设置页）：**20 家预置即卡片**——无「实例/快速添加/自定义/删除」
 * 概念，一预置一横卡常驻（图标/名称/描述/初始化/测试连接/编辑/开关）。设置条目仍存
 * settings.externalAgents（preset 键或 registry.id 绑定回预置卡片，同预置存量条目优先精确
 * id=预置键）；非预置存量条目（自填/其余 Registry 条目）不进本页（CLI/JSON 面仍可管）。
 *
 * 卡片状态：开关 on = 该预置有 enabled 条目（无条目=开关 off；开→补建 `{id: presetId, preset}`
 * 或 setEnabled true，关→setEnabled false）；描述=条目 description（缺席不显示）；第二行=
 * 探测状态点+核心命令。**初始化**（对标 Orca 主动初始化）：发 initialize op——registry 映射预置
 * 按 Registry 取安装决议回写条目（npx/uvx/binary）+ 本地预置补建 `{preset}`，随后真实 probe
 * 验活预热：ok=绿 toast「已初始化，可派发」/其余=报错弹窗（原文 status:detail — loginHint；
 * 信息性，不判失败不回滚）。**测试连接**（图标钮）：probe——有条目按 id、未建档按预置缺省（不写盘），
 * ok=info toast，非 ok/HTTP 失败=报错弹窗；状态点持久化（localStorage 跨刷新，按预置键存）。**编辑**：类型
 * 锁定预置名、无 id 字段、无「添加变体」；未建档卡片播种预置缺省且保存只落与预置缺省不同的
 * 覆盖字段（盘上最小形态），已建档条目播种条目值、保存 update 增量。env 播种滤除与预置缺省
 * 键值全等的行（spec §4.2 不把预置缺省沉淀为 entry 覆盖键）。
 *
 * **页面即全局**（externalAgents 恒全局档，spec §7）：读恒 settings() 取块，写恒
 * PUT /settings/external-agents/op；无保存回执（2026-12-19 用户裁定，生效告知由 DriftDetector
 * 尾追行承载）。**原厂 logo**：二十家预置全持官方原标（?raw 内联 fill=currentColor 随主题换色；
 * claude-acp←claude-code、codex-acp←codex 复用同族产品标）。
 */
export interface ExternalAgentsPaneConn {
  settings(root?: string): Promise<SettingsView>;
  putExternalAgentsOp(input: ExternalAgentsOpInput): Promise<void>;
  /** 安装态探测（测试连接钮）：{id} 条目 / {preset} 预置缺省（未建档卡片）；失败即结果非错误码 */
  probeExternalAgent(target: { id?: string; preset?: string }): Promise<ExternalAgentProbeView>;
  /** initialize op（预置卡片「初始化」钮）：安装/预热/验活一键，应答携 probe 信息性回执 */
  initializeExternalAgent(preset: string): Promise<ExternalAgentInitializeResultView>;
}

/** daemon AGENT_ID_RE 同款（id 词法；AgentsPane 同串从本模块 import） */
export const AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** 读面缺省块（旧 daemon 无 externalAgents 键 = 合法空态，防 undefined 散射） */
const EMPTY_VIEW: ExternalAgentsView = { entries: [], presets: [], warnings: [] };

/** nextId：恒 `base-<8位随机串>`（ids.ts randomUuid 截取，R2 单点不散写）——仅在预置键 id 被
 *  无关条目占用时的兜底命名（常态新条目 id=预置键） */
function nextId(base: string, entries: ExternalAgentEntryView[]): string {
  const ids = new Set(entries.map((e) => e.id));
  let candidate = `${base}-${randomUuid().slice(0, 8)}`;
  while (ids.has(candidate)) candidate = `${base}-${randomUuid().slice(0, 8)}`;
  return candidate;
}

/** 探测/初始化失败的报错弹窗原文：`status: detail — loginHint`（报错原文 + 登录指引） */
function probeResultText(probe: { status: string; detail?: string }, loginHint: string | undefined): string {
  const facts = [probe.status, probe.detail].filter((s) => typeof s === 'string' && s !== '').join(': ');
  const hint = loginHint !== undefined && loginHint !== '' ? ` — ${loginHint}` : '';
  return `${facts}${hint}`;
}

/** 预置卡片 ↔ 条目的绑定单点：同 preset 来源键条目优先（精确 id=预置键优先 → 首个）；无同 preset
 *  条目时回退旧 Registry 直装条目（preset 缺席且 registry.id 命中预置映射）。非预置条目返回 undefined */
export function entryForPreset(preset: ExternalAgentPresetView, entries: ExternalAgentEntryView[]): ExternalAgentEntryView | undefined {
  const same = entries.filter((e) => e.preset === preset.id);
  const exact = same.find((e) => e.id === preset.id) ?? same[0];
  if (exact !== undefined) return exact;
  if (preset.registryId !== undefined) {
    return entries.find((e) => e.preset === undefined && e.registry?.id === preset.registryId);
  }
  return undefined;
}

/** 抽屉表单态（受控单对象；预设键恒定锁定）。argsText=每行一个的 textarea 原文 */
interface ExtFormState {
  readonly editing: boolean;
  /** 编辑目标 id（op 定位主键——编辑态恒等表单原条目 id，不展示不可改） */
  readonly originalId: string;
  /** 预置键（卡片绑定——编辑态不可切） */
  preset: string;
  name: string;
  description: string;
  command: string;
  argsText: string;
  /** 会话默认档位（external-acp spec §4.1 默认值三键——model/mode 可选文本，config 键值行） */
  model: string;
  mode: string;
  /** config 行（isBool=true 时 value 存 'true'|'false'——载荷归 boolean；空 key 行不随载荷携） */
  configRows: Array<{ key: string; value: string; isBool: boolean }>;
  envRows: Array<{ key: string; value: string }>;
  approval: 'ask' | 'deny' | 'allow';
}

/** 探测状态持久化注册表（localStorage 跨刷新——2026-12-19 用户裁定「状态持久化显示」）：
 *  预置键 id → {status, version?, detail?}；形状裁决非法弃条；容量 128 截老 */
export const PROBE_STORE = createPersistedRegistry<ExternalAgentProbeView>(
  'sunshinex-external-agents-probe',
  128,
  (raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
    const r = raw as Record<string, unknown>;
    if (typeof r['status'] !== 'string') return undefined;
    return {
      status: r['status'] as ExternalAgentProbeView['status'],
      ...(typeof r['version'] === 'string' ? { version: r['version'] } : {}),
      ...(typeof r['detail'] === 'string' ? { detail: r['detail'] } : {}),
    };
  },
);

/** 测试结果 toast 语义档（项目规范:ok=绿/其余=红——ProvidersPane 同族） */
type ToastMsg = { tone: 'ok' | 'warn' | 'err'; text: string };
/** 探测状态视图缓存（预置键→probe 结果——渲染源;真身=PROBE_STORE 持久化注册表） */
type ProbeState = Record<string, ExternalAgentProbeView | undefined>;

interface ExternalAgentsPaneProps {
  readonly conn: ExternalAgentsPaneConn;
  /** config-changed tick（settings 资源——外部改动/写回信号,变化即重拉） */
  readonly refreshTick?: number;
  /** 「在会话中创建」回调（壳下发）：工具栏追加对应钮；未接不渲染钮 */
  readonly onCreateInChat?: () => void;
}

export function ExternalAgentsPane({ conn, refreshTick, onCreateInChat }: ExternalAgentsPaneProps): JSX.Element {
  const [data, setData] = useState<ExternalAgentsView | null>(
    () => swrGet<ExternalAgentsView>(conn, resourceCacheKey('external-agents', '', 'global')) ?? null,
  );
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<ExtFormState | null>(null);
  const [formError, setFormError] = useState('');
  /** 探测状态（持久化注册表回灌——跨页面切换/刷新保持显示） */
  const [probeState, setProbeState] = useState<ProbeState>(() => Object.fromEntries(PROBE_STORE.registry));
  /** 探测在途 map（测试连接钮 per-预置 spinner；布尔表——多钮可并发探测,互不占位） */
  const [probing, setProbing] = useState<Record<string, boolean>>({});
  /** 初始化在途 map（初始化钮 per-预置 spinner 禁连点） */
  const [initBusy, setInitBusy] = useState<Record<string, boolean>>({});
  /** 测试结果 toast（info 成功提示走 toast；主动报错走统一报错弹窗） */
  const { toast, showToast } = useAutoToast<ToastMsg>();
  /** 主动报错弹窗（初始化/测试/保存失败 → 原文弹窗 + 在会话中解决/复制报错） */
  const { showActionError, showActionErrorFrom, actionErrorDialog } = useActionError('external-agents');

  /** 骨架单点（useResourcePane,AgentsPane 同款）:读面三态/refreshTick 重拉/runOp 写回收口。
   *  页面即全局:root=''（fetchRoot 恒 undefined）,写面无回执行（2026-12-19 用户裁定） */
  const { load, loadError, saving, setSaving, runOp, actionErrorDialog: opErrorDialog } = useResourcePane<ExternalAgentsView, ExternalAgentsOpInput>({
    root: '',
    refreshTick,
    errorTarget: 'external-agents',
    cache: { conn, resource: 'external-agents' },
    fetch: () =>
      conn.settings(undefined).then((v) => {
        // 外置注册表同步（id→{preset,command,args} 轻量镜像;子智能体页签/转录头 logo 路由消费,ext-agent-logos 单点）
        setExtAgentEntries((v.externalAgents?.entries ?? []).map((e) => ({
          id: e.id,
          ...(e.preset !== undefined ? { preset: e.preset } : {}),
          command: e.command,
          args: e.args,
        })));
        return v.externalAgents ?? EMPTY_VIEW;
      }),
    onData: setData,
    put: (input) => conn.putExternalAgentsOp(input),
  });

  /** 开关翻面：无条目→补建 `{id: 预置键, preset}`（id 被无关条目占用时 nextId 兜底）；有条目→
   *  setEnabled 翻面（禁用保留条目,不删） */
  const togglePreset = (preset: ExternalAgentPresetView, entry: ExternalAgentEntryView | undefined): void => {
    if (saving) return;
    if (entry === undefined) {
      const entries = data?.entries ?? [];
      const id = entries.some((e) => e.id === preset.id) ? nextId(preset.id, entries) : preset.id;
      void runOp({ op: 'add', id, entry: { preset: preset.id } });
      return;
    }
    void runOp({ op: 'setEnabled', id: entry.id, enabled: !(entry.enabled !== false) });
  };

  /** 弹窗打开：未建档卡片播种预置缺省（保存只落与预置缺省不同的覆盖字段）；已建档条目播种条目值
   *  （env 播种滤除与预置缺省键值全等的行,spec §4.2 不把预置缺省沉淀为 entry 覆盖键） */
  const openForm = (preset: ExternalAgentPresetView, entry: ExternalAgentEntryView | undefined): void => {
    setFormError('');
    if (entry === undefined) {
      setForm({
        editing: false,
        originalId: '',
        preset: preset.id,
        name: preset.name,
        description: '',
        command: preset.command,
        argsText: preset.args.join('\n'),
        model: '',
        mode: '',
        configRows: [],
        envRows: [],
        approval: 'ask',
      });
      return;
    }
    const presetEnv = EXTERNAL_AGENT_PRESETS[preset.id]?.env;
    setForm({
      editing: true,
      originalId: entry.id,
      preset: preset.id,
      name: entry.name,
      description: entry.description ?? '',
      command: entry.command,
      argsText: entry.args.join('\n'),
      model: entry.model ?? '',
      mode: entry.mode ?? '',
      configRows: Object.entries(entry.config ?? {}).map(([key, value]) => ({ key, value: String(value), isBool: typeof value === 'boolean' })),
      envRows: Object.entries(entry.env ?? {})
        .filter(([key, value]) => presetEnv?.[key] !== value)
        .map(([key, value]) => ({ key, value })),
      approval: entry.approval ?? 'ask',
    });
  };

  /** 弹窗保存（op add/update 单点）：新增态（未建档卡片配置）只携与预置缺省不同的覆盖字段（最小形态
   *  ——含 approval 仅非 ask）;编辑态携非空字段（显式可改回预置值）。成功关弹窗+重拉;服务端失败走
   *  报错弹窗（表单校验提示仍行内） */
  const submitForm = (): void => {
    if (form === null || saving) return;
    const presetDef = EXTERNAL_AGENT_PRESETS[form.preset];
    if (presetDef === undefined) {
      setFormError(msg('agent.external.error.unknownPreset'));
      return;
    }
    const name = form.name.trim();
    const description = form.description.trim();
    const command = form.command.trim();
    const args = form.argsText.split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== '');
    const env: Record<string, string> = {};
    for (const row of form.envRows) {
      if (row.key.trim() !== '') env[row.key.trim()] = row.value;
    }
    const model = form.model.trim();
    const mode = form.mode.trim();
    const config: Record<string, string | boolean> = {};
    for (const row of form.configRows) {
      if (row.key.trim() === '') continue;
      config[row.key.trim()] = row.isBool ? row.value === 'true' : row.value;
    }
    const entry: NonNullable<ExternalAgentsOpInput['entry']> = { preset: form.preset };
    if (form.editing) {
      if (name !== '') entry.name = name;
      if (description !== '') entry.description = description;
      if (command !== '') entry.command = command;
      if (args.length > 0) entry.args = args;
      if (Object.keys(env).length > 0) entry.env = env;
      if (model !== '') entry.model = model;
      if (mode !== '') entry.mode = mode;
      if (Object.keys(config).length > 0) entry.config = config;
      entry.approval = form.approval;
    } else {
      if (name !== '' && name !== presetDef.name) entry.name = name;
      if (description !== '') entry.description = description;
      if (command !== '' && command !== presetDef.command) entry.command = command;
      if (args.length > 0 && JSON.stringify(args) !== JSON.stringify(presetDef.args)) entry.args = args;
      if (Object.keys(env).length > 0) entry.env = env;
      if (model !== '') entry.model = model;
      if (mode !== '') entry.mode = mode;
      if (Object.keys(config).length > 0) entry.config = config;
      if (form.approval !== 'ask') entry.approval = form.approval;
    }
    const entries = data?.entries ?? [];
    const id = form.editing ? form.originalId : (entries.some((e) => e.id === form.preset) ? nextId(form.preset, entries) : form.preset);
    setSaving(true);
    setFormError('');
    conn
      .putExternalAgentsOp({ op: form.editing ? 'update' : 'add', id, entry })
      .then(() => {
        setSaving(false);
        setForm(null);
        load(); // 保存后重拉
      })
      .catch((err: unknown) => {
        setSaving(false);
        showActionErrorFrom(err); // 400 校验面/409 写面原文弹窗
      });
  };

  /** 初始化（initialize op 单点，安装即初始化）：成功 → 状态点持久化+pane 重拉；probe ok=info toast
   *  「已初始化，可派发」、非 ok=报错弹窗（原文 status:detail — loginHint）；op 失败（400/409/502）=
   *  报错弹窗 */
  const initialize = (preset: ExternalAgentPresetView): void => {
    if (initBusy[preset.id] === true || saving) return;
    setInitBusy((m) => ({ ...m, [preset.id]: true }));
    conn
      .initializeExternalAgent(preset.id)
      .then((r) => {
        setInitBusy((m) => ({ ...m, [preset.id]: false }));
        PROBE_STORE.registry.set(preset.id, r.probe);
        PROBE_STORE.persist();
        setProbeState((m) => ({ ...m, [preset.id]: r.probe }));
        if (r.probe.status === 'ok') {
          showToast({ tone: 'ok', text: msg('agent.external.initialize.ok') });
        } else {
          showActionError(probeResultText(r.probe, r.probe.loginHint ?? preset.loginHint));
        }
        load(); // 初始化可能建档/回写 registry 元信息 → 重拉
      })
      .catch((err: unknown) => {
        setInitBusy((m) => ({ ...m, [preset.id]: false }));
        showActionErrorFrom(err);
      });
  };

  /** 测试连接：有条目按 id 探测、未建档按预置缺省（{preset}）——ok=info toast；非 ok/HTTP 失败=报错
   *  弹窗；状态持久化注册表（按预置键,点色跨刷新） */
  const probe = (preset: ExternalAgentPresetView, entry: ExternalAgentEntryView | undefined): void => {
    if (probing[preset.id] === true) return;
    const name = entry?.name ?? preset.name;
    setProbing((m) => ({ ...m, [preset.id]: true }));
    conn
      .probeExternalAgent(entry !== undefined ? { id: entry.id } : { preset: preset.id })
      .then((r) => {
        setProbing((m) => ({ ...m, [preset.id]: false }));
        PROBE_STORE.registry.set(preset.id, r);
        PROBE_STORE.persist();
        setProbeState((m) => ({ ...m, [preset.id]: r }));
        if (r.status === 'ok') {
          const ver = r.version !== undefined ? ` · ${r.version}` : '';
          showToast({ tone: 'ok', text: msg('agent.external.probe.ok', { name, version: ver }) });
        } else {
          showActionError(probeResultText(r, entry?.loginHint ?? preset.loginHint));
        }
      })
      .catch((err: unknown) => {
        setProbing((m) => ({ ...m, [preset.id]: false }));
        showActionErrorFrom(err);
      });
  };

  /** 过滤面：预置键/名/条目名/描述/命令 大小写不敏感包含 */
  const needle = query.trim().toLowerCase();
  const match = (text: string): boolean => needle === '' || text.toLowerCase().includes(needle);
  const entries = data?.entries ?? [];
  const visible = (data?.presets ?? []).filter((p) => {
    if (needle === '') return true;
    const entry = entryForPreset(p, entries);
    return match(`${p.id} ${p.name} ${entry?.name ?? ''} ${entry?.description ?? ''} ${p.command} ${p.args.join(' ')}`);
  });

  return (
    <section className="sx-settings-form sx-ext" aria-label="settings pane external-agents">
      <h2>{msg('settings.nav.external-agents')}</h2>
      {/* 工具栏仅搜索（页面即全局,零作用域下拉）+「在会话中创建」（壳下发） */}
      <div className="sx-res-toolbar">
        <SearchBar value={query} onChange={setQuery} placeholder={msg('agent.external.search.placeholder')} />
        {onCreateInChat !== undefined && (
          <button type="button" className="sx-add-button sx-create-in-chat" aria-label={msg('common.action.createInChat')} onClick={onCreateInChat}>
            <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
            {msg('common.action.createInChat')}
          </button>
        )}
      </div>
      {loadError !== '' && <ErrorBanner text={loadError} />}
      {data === null && loadError === '' && <EmptyState text={msg('agent.external.status.loading')} />}
      {data !== null && visible.length === 0 && <EmptyState text={msg('mcp.status.noMatches')} />}
      <ul className="sx-rc-list">
        {visible.map((p) => {
          const entry = entryForPreset(p, entries);
          const name = entry?.name ?? p.name;
          const cmd = `${entry?.command ?? p.command} ${(entry?.args ?? p.args).join(' ')}`;
          const st = probeState[p.id];
          // 项目状态点规范(语音卡 sx-api-dot 同款 6px 几何):ok=绿(present)/其余=红(err)/未探测=灰
          const dotCls = st === undefined ? 'sx-api-dot missing' : st.status === 'ok' ? 'sx-api-dot present' : 'sx-api-dot err';
          const dotTip = st === undefined ? msg('agent.external.status.notProbed') : st.status === 'ok' ? (st.version ?? 'ok') : (entry?.loginHint ?? p.loginHint ?? st.detail ?? st.status);
          const logo = presetLogoOf(p.id);
          const busyInit = initBusy[p.id] === true;
          return (
            <li key={p.id} className="sx-rc">
              <span className="sx-rc-icon" aria-hidden="true">
                {logo !== undefined ? <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} /> : <Bot size={40} strokeWidth={1.5} aria-hidden="true" />}
              </span>
              <div className="sx-ext-mid">
                <div className="sx-ext-line1">
                  <span className="sx-rc-title">{name}</span>
                  {entry?.description !== undefined && (
                    <span className="sx-ext-desc" title={entry.description}>
                      {entry.description}
                    </span>
                  )}
                </div>
                <div className="sx-ext-line2">
                  <span className="sx-ext-cmdline">
                    <span className={dotCls} data-tip={dotTip} aria-hidden="true" />
                    <code className="sx-ext-cmd" title={cmd}>
                      {cmd}
                    </code>
                  </span>
                </div>
              </div>
              <span className="sx-rc-head-acts">
                <button
                  type="button"
                  className="sx-add-button sx-ext-init-btn"
                  aria-label={msg('agent.external.aria.initialize', { name })}
                  data-tip={msg('agent.external.hint.initialize')}
                  aria-busy={busyInit}
                  disabled={busyInit}
                  onClick={() => initialize(p)}
                >
                  <BusyContent busy={busyInit}>
                    <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                    {msg('agent.external.action.initialize')}
                  </BusyContent>
                </button>
                <button
                  type="button"
                  className="sx-iconbtn"
                  aria-label={msg('common.aria.testConnection', { name })}
                  data-tip={msg('common.action.testConnection')}
                  disabled={probing[p.id] === true}
                  onClick={() => probe(p, entry)}
                >
                  <BusyContent busy={probing[p.id] === true}>
                    <PlugZap size={14} strokeWidth={1.75} aria-hidden="true" />
                  </BusyContent>
                </button>
                <button type="button" className="sx-iconbtn" aria-label={msg('agent.aria.edit', { name })} data-tip={msg('common.action.edit')} onClick={() => openForm(p, entry)}>
                  <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </span>
              <Switch on={entry !== undefined && entry.enabled !== false} onToggle={() => togglePreset(p, entry)} ariaLabel={msg('agent.aria.enable', { name })} />
            </li>
          );
        })}
      </ul>
      {(data?.warnings ?? []).map((w) => (
        <ErrorBanner key={w} text={w} />
      ))}
      {form !== null && (
        <EditorModal
          open
          title={((): string => {
            const label = form.name.trim() !== '' ? form.name.trim() : (presetNameOf(form.preset) ?? form.preset);
            return form.editing ? msg('agent.aria.edit', { name: label }) : msg('agent.external.modal.configure', { name: label });
          })()}
          onClose={() => setForm(null)}
          onSubmit={submitForm}
          busy={saving}
        >
          {/* 单列纵排（与其他编辑弹窗对齐）：基础信息 → 启动（命令/参数）→ 会话默认（模型/模式/审批）
              → 环境变量 → 配置；env/config 的「+ 新增」全宽行在各自行列表下方 */}
          <ModalField label={msg('common.field.type')}>
            {/* 类型锁定（2026-12-19 用户裁定:编辑不可更改;一预置一卡片,类型即卡片产品） */}
            <Select
              ariaLabel={msg('common.field.type')}
              value={form.preset}
              disabled
              options={[{
                v: form.preset,
                l: presetNameOf(form.preset) ?? form.preset,
              }]}
              onChange={() => {}}
            />
          </ModalField>
          <ModalField label={msg('common.field.name')}>
            <input className="sx-setting-input" aria-label={msg('common.field.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Codex" spellCheck={false} />
          </ModalField>
          <ModalField label={msg('common.field.description')}>
            {/* 一行用途——模型侧条目选择说明（spec §8 装配注入逐条目行消费） */}
            <input className="sx-setting-input" aria-label={msg('common.field.description')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={msg('agent.external.hint.descriptionPlaceholder')} spellCheck={false} />
          </ModalField>
          <ModalField label={msg('common.field.command')}>
            <input className="sx-setting-input" aria-label={msg('common.field.command')} value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="codex" spellCheck={false} />
          </ModalField>
          <ModalField label={msg('agent.external.field.args')}>
            {/* 每行一个 argv 段（{prompt}/{promptFile} 占位符语义见 config/external-agents.ts 头注） */}
            <textarea aria-label={msg('agent.external.field.args')} value={form.argsText} onChange={(e) => setForm({ ...form, argsText: e.target.value })} rows={3} placeholder={'exec\n--json\n-'} spellCheck={false} />
          </ModalField>
          <ModalField label={msg('common.field.model')} hint={msg('agent.external.hint.acpSessionDefault')}>
            <input className="sx-setting-input" aria-label={msg('common.field.model')} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="claude-sonnet-4-5" spellCheck={false} />
          </ModalField>
          <ModalField label={msg('common.field.mode')} hint={msg('agent.external.hint.acpSessionDefault')}>
            <input className="sx-setting-input" aria-label={msg('common.field.mode')} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} placeholder="code" spellCheck={false} />
          </ModalField>
          <ModalField label={msg('agent.external.field.approval')}>
            {/* ACP 审批策略闭集（spec §5.4;缺省 ask 路由主对话审批卡）;CLI 面权限归各家自身。
             *  选项 i18n 双语（2026-12-19 用户裁定）——值闭集 ask|deny|allow 不变 */}
            <Select
              ariaLabel={msg('agent.external.field.approval')}
              value={form.approval}
              options={[
                { v: 'ask', l: msg('approval.action.ask') },
                { v: 'deny', l: msg('approval.action.deny') },
                { v: 'allow', l: msg('approval.action.allow') },
              ]}
              onChange={(v) => setForm({ ...form, approval: v === 'deny' ? 'deny' : v === 'allow' ? 'allow' : 'ask' })}
            />
          </ModalField>
          <ModalField label={msg('agent.external.field.env')}>
            {form.envRows.map((row, i) => (
              <div key={i} className="sx-ext-env-row">
                <input className="sx-setting-input" aria-label={msg('agent.external.field.envKey')} value={row.key} onChange={(e) => setForm({ ...form, envRows: form.envRows.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)) })} placeholder="API_KEY" spellCheck={false} />
                <SecretInput ariaLabel={msg('agent.external.field.envValue')} value={row.value} autoComplete="off" placeholder={msg('common.field.value')} onChange={(v) => setForm({ ...form, envRows: form.envRows.map((r, j) => (j === i ? { ...r, value: v } : r)) })} />
                <button
                  type="button"
                  className="sx-iconbtn"
                  aria-label={`${msg('common.action.remove')} ${row.key.trim() === '' ? msg('agent.external.field.env') : row.key}`}
                  data-tip={msg('common.action.remove')}
                  onClick={() => setForm({ ...form, envRows: form.envRows.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            ))}
            <button type="button" className="sx-add-button sx-ext-edit-addbtn" onClick={() => setForm({ ...form, envRows: [...form.envRows, { key: '', value: '' }] })}>
              {msg('agent.external.action.addEnv')}
            </button>
          </ModalField>
          <ModalField label={msg('agent.external.field.config')} hint={msg('agent.external.hint.acpSessionOptions')}>
            {/* config 键值行（external-acp spec §4.1 默认值三键）:string|boolean 逐行切型——
             *  布尔行值编辑器=勾选框（ProvidersPane 表单布尔同款） */}
            {form.configRows.map((row, i) => (
              <div key={i} className="sx-ext-config-row">
                <input className="sx-setting-input" aria-label={msg('agent.external.field.configKey')} value={row.key} onChange={(e) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)) })} placeholder="sandbox" spellCheck={false} />
                <Select
                  ariaLabel={msg('agent.external.field.valueType')}
                  value={row.isBool ? 'bool' : 'string'}
                  options={[
                    { v: 'string', l: msg('agent.external.option.text') },
                    { v: 'bool', l: msg('agent.external.option.boolean') },
                  ]}
                  onChange={(v) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, isBool: v === 'bool' } : r)) })}
                />
                {row.isBool ? (
                  <input type="checkbox" aria-label={msg('common.field.value')} checked={row.value === 'true'} onChange={(e) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, value: e.target.checked ? 'true' : 'false' } : r)) })} />
                ) : (
                  <input className="sx-setting-input" aria-label={msg('common.field.value')} value={row.value} onChange={(e) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)) })} placeholder={msg('common.field.value')} spellCheck={false} />
                )}
                <button
                  type="button"
                  className="sx-iconbtn"
                  aria-label={`${msg('common.action.remove')} ${row.key.trim() === '' ? msg('agent.external.field.config') : row.key}`}
                  data-tip={msg('common.action.remove')}
                  onClick={() => setForm({ ...form, configRows: form.configRows.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            ))}
            <button type="button" className="sx-add-button sx-ext-edit-addbtn" onClick={() => setForm({ ...form, configRows: [...form.configRows, { key: '', value: '', isBool: false }] })}>
              {msg('agent.external.action.addConfig')}
            </button>
          </ModalField>
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
      {opErrorDialog}
      {actionErrorDialog}
      {toast !== null && (
        <div className={`sx-toast ${toast.tone === 'ok' ? 'sx-toast-ok' : toast.tone === 'warn' ? 'sx-toast-warn' : 'sx-toast-err'}`} role="status">
          {toast.text}
        </div>
      )}
    </section>
  );
}
