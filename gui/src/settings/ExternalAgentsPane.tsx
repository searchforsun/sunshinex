import { useState } from 'react';
import { Bot, Loader2, Pencil, PlugZap, SquarePen, Trash2 } from 'lucide-react';
import { msg } from '../i18n';
import { errText } from '../ui-util';
import { swrGet } from '../swr-cache';
import { ConfirmDeleteButton, EditorModal, EmptyState, ErrorBanner, SearchBar, Switch } from './components';
import { ModalField } from '../components/modal-shell';
import { SecretInput, Select } from '../components/controls';
import { BusyContent } from '../components/busy';
import { resourceCacheKey, useResourcePane } from './use-resource-pane';
import { randomUuid } from '../../../src/ids';
import { useAutoToast } from '../use-auto-toast';
import { createPersistedRegistry } from '../components/persisted-registry';
import { PRESET_LOGOS, presetIdOfCommand, setExtAgentEntries } from '../ext-agent-logos';
import type { ExternalAgentEntryView, ExternalAgentProbeView, ExternalAgentsOpInput, ExternalAgentsView, SettingsView } from '../connection-types';

/**
 * ExternalAgentsPane（外置智能体设置页,external-agents spec §6 / plan Task 12;2026-12-19 截图
 * 评审七改定稿）：一行一 agent 横卡,自建 li.sx-rc（VoicePane 同款,ResourceCard 的 actions 独立行
 * 形态装不下「图标+开关置卡头最右」）——卡结构 = logo 40px / 中列两行（行1 名·id;行2 内联详情:
 * description+核心命令+probe 状态点,probe 失败态整行换 loginHint）/ 右侧动作图标簇(Test/Edit/
 * Delete,`sx-rc-head-acts`)+enabled 开关置最右。零「详情」折叠钮。
 *
 * **页面即全局**（externalAgents 恒全局档——项目档声明本机命令=供应链攻击面,spec §7）：读恒
 * settings() 取 externalAgents 块,写恒 PUT /settings/external-agents/op（无 scope/root 参数）。
 * useResourcePane 骨架照 AgentsPane（root=''/scope='global' 钉死,fetchRoot 恒 undefined）;
 * 工具栏仅 SearchBar（页面即全局,零作用域下拉）。**无保存回执行**（2026-12-19 用户裁定;
 * 生效告知由 DriftDetector 尾追行承载,GUI 不重复）。
 *
 * **快速添加行**（空态与列表顶部同位）：七家预置 logo 一字排开,点一下即建
 * `{id: nextId(presetId), entry: {preset: presetId}}`（缺省展开属装载面,盘上落最小形态;
 * 多实例裁定 spec §3.3——id 已存在自动后缀 -2 递进）;Custom 入口开全字段弹窗。
 *
 * **原厂 logo**：资产 = 官方原标路径（codex<-simple-icons OpenAI、claude-code<-simple-icons Claude
 * 有机星芒、opencode<-simple-icons OpenCode、dsh<-simple-icons DeepSeek、antigravity<-四角星、grok<-
 * LobeHub 官方 Grok 环刃、glm<-LobeHub Z.ai 分段 Z）,文件内 fill=currentColor 随主题换色（裸字形,
 * 无瓷贴——?raw 内联渲染使 svg 吃宿主 currentColor）;custom 条目兜底 lucide Bot。
 *
 * **探测**（2026-12-19 用户裁定三改）：Test 钮 → POST /settings/external-agents/probe——结果走
 * 项目规范 toast（ok=绿/其余=红）,卡内不显示结果文案;状态点持久化
 * （createPersistedRegistry localStorage 跨刷新,绿 ok/红 err,未探测=灰点——项目点规范
 * sx-mcp-dot 同族）,详情行恒 = description+状态点+核心命令。探测参数恒用 `--version` 缺省——
 * probeArgs 字段已从 GUI 退役（配置键保留供手编）。
 *
 * **编辑弹窗**：preset 下拉 → id（编辑态锁定）→ name/description/command/args → env 键值行
 * → 审批 Select（选项 i18n 双语:询问/拒绝/允许）→ dialect Select（仅 custom 条目
 * 显示,四值闭集,普通字段位——高级折叠已退役）。config-changed 订阅: refreshTick.settings 变化
 * 即重拉（写内 notify resource='settings',零轮询）。
 */

/** 外置智能体面连接面（结构满足即收,App 传整只 Connection） */
export interface ExternalAgentsPaneConn {
  settings(root?: string): Promise<SettingsView>;
  putExternalAgentsOp(input: ExternalAgentsOpInput): Promise<void>;
  /** 安装态探测（设置页测试钮）：状态闭集失败即结果非错误码 */
  probeExternalAgent(id: string): Promise<ExternalAgentProbeView>;
}

/** daemon AGENT_ID_RE 同款（id 词法,AgentsPane 面同串） */
export const AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** 读面缺省块（旧 daemon 无 externalAgents 键 = 合法空态,防 undefined 散射） */
const EMPTY_VIEW: ExternalAgentsView = { entries: [], presets: [], warnings: [] };

/** nextId：恒 `base-<8位随机串>`（ids.ts randomUuid 截取,R2 单点不散写;2026-12-19 用户裁定
 *  「第一个就要支持随机字符串,随机字符串再长一些」——首例即随机,语义化前缀+随机尾,撞名循环避让） */
function nextId(base: string, entries: ExternalAgentEntryView[]): string {
  const ids = new Set(entries.map((e) => e.id));
  let candidate = `${base}-${randomUuid().slice(0, 8)}`;
  while (ids.has(candidate)) candidate = `${base}-${randomUuid().slice(0, 8)}`;
  return candidate;
}

/** 条目 → 预置 id（按 command 对位;custom/自填 command = 无预置 → Bot 兜底） */
function presetIdOfEntry(e: ExternalAgentEntryView): string | undefined {
  return presetIdOfCommand(e.command);
}

/** 抽屉表单态（受控单对象;editing=true 时 id 锁定）。argsText=每行一个的 textarea 原文 */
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
}

/** 探测状态持久化注册表（localStorage 跨刷新——2026-12-19 用户裁定「状态持久化显示」）:
 *  id → {status, version?, detail?};形状裁决非法弃条;容量 128 截老 */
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
/** 探测状态视图缓存（id→probe 结果——渲染源;真身=PROBE_STORE 持久化注册表） */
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
  /** 探测在途 map（Test 钮 per-id spinner;布尔表——多钮可并发探测,互不占位） */
  const [probing, setProbing] = useState<Record<string, boolean>>({});
  /** 测试结果 toast（项目规范三档;结果信息走 toast,卡内只留持久化状态点） */
  const { toast, showToast } = useAutoToast<ToastMsg>();

  /** 骨架单点（useResourcePane,AgentsPane 同款）:读面三态/refreshTick 重拉/runOp 写回收口。
   *  页面即全局:root=''（fetchRoot 恒 undefined）,写面无回执行（2026-12-19 用户裁定） */
  const { load, loadError, actionError, setActionError, saving, setSaving, runOp } = useResourcePane<ExternalAgentsView, ExternalAgentsOpInput>({
    root: '',
    refreshTick,
    cache: { conn, resource: 'external-agents' },
    fetch: () =>
      conn.settings(undefined).then((v) => {
        // 外置注册表同步（id→command 轻量镜像;子智能体页签/转录头 logo 路由消费,ext-agent-logos 单点）
        setExtAgentEntries((v.externalAgents?.entries ?? []).map((e) => ({ id: e.id, command: e.command })));
        return v.externalAgents ?? EMPTY_VIEW;
      }),
    onData: setData,
    put: (input) => conn.putExternalAgentsOp(input),
  });

  /** 快速添加:点一下即建 {id: nextId(presetId), entry:{preset}}（零弹窗;缺省展开属装载面） */
  const [addingPreset, setAddingPreset] = useState('');
  const quickAdd = (presetId: string): void => {
    if (saving || addingPreset !== '') return;
    setAddingPreset(presetId);
    void runOp({ op: 'add', id: nextId(presetId, data?.entries ?? []), entry: { preset: presetId } }).finally(() => setAddingPreset(''));
  };

  /** 弹窗打开:add=空表单;edit=卡字段播种（id 锁定;preset 按 command 对位回显） */
  const openForm = (e: ExternalAgentEntryView | null): void => {
    setFormError('');
    if (e === null) {
      // Custom 创建:类型恒「自定义」（2026-12-19 用户裁定,不支持弹窗切预置——预置实例走快速添加行）,
      // id 随机串预填（custom-<8 位>,可改）
      setForm({ editing: false, originalId: '', preset: '', id: `custom-${randomUuid().slice(0, 8)}`, name: '', description: '', command: '', argsText: '', envRows: [], approval: 'ask', dialect: 'text' });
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
    });
  };

  /** 弹窗保存（op add/update 单点）：id 词法（新增态）/「preset 或 command 其一」前置校验 →
   *  putExternalAgentsOp → 成功关弹窗+重拉（无回执）;失败 saving 复位+弹窗行内错误条。
   *  补丁形状=显式字段即提交（空串省略=未提字段不动,catalog 增量语义）;approval 恒携（Select 恒有值） */
  const submitForm = (): void => {
    if (form === null || saving) return;
    const id = form.id.trim();
    const command = form.command.trim();
    if (!form.editing && !AGENT_ID_RE.test(id)) {
      setFormError(msg('agent.external.hint.idFormat'));
      return;
    }
    if (form.preset === '' && command === '') {
      setFormError(msg('agent.external.error.presetOrCommandRequired'));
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
    setSaving(true);
    setFormError('');
    conn
      .putExternalAgentsOp({ op: form.editing ? 'update' : 'add', id: form.editing ? form.originalId : id, entry })
      .then(() => {
        setSaving(false);
        setForm(null);
        load(); // 保存后重拉
      })
      .catch((err: unknown) => {
        setSaving(false);
        setFormError(errText(err)); // 400 校验面/409 写面原文行内
      });
  };

  /** 探测:POST probe → 结果进项目规范 toast（绿/黄/红）+ 状态持久化注册表（点色随状态跨刷新）;
   *  HTTP 面失败（404 未知 id 等）走 actionError 行内。per-id 在途位:同 id 在途不重发,他钮不受占位 */
  const probe = (e: ExternalAgentEntryView): void => {
    if (probing[e.id] === true) return;
    setProbing((m) => ({ ...m, [e.id]: true }));
    conn
      .probeExternalAgent(e.id)
      .then((r) => {
        setProbing((m) => ({ ...m, [e.id]: false }));
        PROBE_STORE.registry.set(e.id, r);
        PROBE_STORE.persist();
        setProbeState((m) => ({ ...m, [e.id]: r }));
        const ver = r.version !== undefined ? ` · ${r.version}` : '';
        if (r.status === 'ok') {
          showToast({ tone: 'ok', text: msg('agent.external.probe.ok', { name: e.name, version: ver }) });
        } else {
          showToast({ tone: 'err', text: msg('agent.external.probe.unavailable', { name: e.name, status: r.status, detail: r.detail !== undefined ? `: ${r.detail}` : '' }) });
        }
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

  /** 卡第二行（零折叠钮）：持久化状态点（项目点规范 sx-mcp-dot:绿 ok/黄 warn/红 err,未探测=灰）+
   *  核心命令（跟随 UI 字族,窄宽折行,不截断）。描述在第一行名后直接显示（2026-12-19 用户裁定:去 id 与 ·）。
   *  结果文案走 toast 不落卡内 */
  const detailOf = (e: ExternalAgentEntryView): JSX.Element => {
    const st = probeState[e.id];
    const cmd = `${e.command} ${e.args.join(' ')}`;
    // 项目状态点规范(语音卡 sx-api-dot 同款 6px 几何):ok=绿(present)/其余=红(err)/未探测=灰
    const dotCls = st === undefined ? 'sx-api-dot missing' : st.status === 'ok' ? 'sx-api-dot present' : 'sx-api-dot err';
    const dotTip = st === undefined ? msg('agent.external.status.notProbed') : st.status === 'ok' ? (st.version ?? 'ok') : (e.loginHint ?? st.detail ?? st.status);
    return (
      <span className="sx-ext-cmdline">
        <span className={dotCls} data-tip={dotTip} aria-hidden="true" />
        <code className="sx-ext-cmd" title={cmd}>
          {cmd}
        </code>
      </span>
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
      <h2>{msg('settings.nav.external-agents')}</h2>
      {/* 工具栏仅搜索——页面即全局（externalAgents 恒全局档,零作用域下拉） */}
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
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {/* 快速添加行（空态与列表顶部同位）:七家 logo 一字排开点一下即建 + Custom 全字段弹窗入口 */}
      <div className="sx-ext-add" role="group" aria-label={msg('agent.external.quickAdd')}>
        {PRESET_LOGOS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="sx-ext-add-btn"
            aria-label={msg('agent.external.aria.add', { name: p.name })}
            aria-busy={addingPreset === p.id}
            data-tip={msg('agent.external.aria.add', { name: p.name })}
            disabled={saving || addingPreset !== ''}
            onClick={() => quickAdd(p.id)}
          >
            <BusyContent busy={addingPreset === p.id}>
              <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: p.svg }} />
            </BusyContent>
          </button>
        ))}
        <button type="button" className="sx-ext-add-btn sx-ext-add-custom" aria-label={msg('agent.external.aria.addCustom')} data-tip={msg('agent.external.label.custom')} disabled={saving} onClick={() => openForm(null)}>
          <Bot size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>{msg('agent.external.label.custom')}</span>
        </button>
      </div>
      {data === null && loadError === '' && <EmptyState text={msg('agent.external.status.loading')} />}
      {data !== null && entries.length === 0 && <EmptyState text={msg('agent.external.status.empty')} />}
      {data !== null && entries.length > 0 && visible.length === 0 && <EmptyState text={msg('mcp.status.noMatches')} />}
      <ul className="sx-rc-list">
        {/* 自建 li（VoicePane 同款结构）——动作图标簇+开关置卡头最右,详情第二行内联零折叠 */}
        {visible.map((e) => (
          <li key={e.id} className="sx-rc">
            <span className="sx-rc-icon" aria-hidden="true">
              {iconOf(e)}
            </span>
            <div className="sx-ext-mid">
              <div className="sx-ext-line1">
                <span className="sx-rc-title">{e.name}</span>
                {e.description !== undefined && (
                  <span className="sx-ext-desc" title={e.description}>
                    {e.description}
                  </span>
                )}
              </div>
              <div className="sx-ext-line2">{detailOf(e)}</div>
            </div>
            <span className="sx-rc-head-acts">
              <button
                type="button"
                className="sx-iconbtn"
                aria-label={msg('agent.external.aria.test', { name: e.name })}
                data-tip={msg('common.action.test')}
                disabled={probing[e.id] === true || saving}
                onClick={() => probe(e)}
              >
                {probing[e.id] === true ? (
                  <Loader2 size={14} strokeWidth={1.75} style={{ animation: 'sx-spin 1s linear infinite' }} aria-hidden="true" />
                ) : (
                  <PlugZap size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
              <button type="button" className="sx-iconbtn" aria-label={msg('agent.aria.edit', { name: e.name })} data-tip={msg('common.action.edit')} disabled={saving} onClick={() => openForm(e)}>
                <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <ConfirmDeleteButton
                icon
                ariaLabel={msg('agent.aria.delete', { name: e.name })}
                dataTip={msg('common.action.delete')}
                disabled={saving}
                onConfirm={() => runOp({ op: 'remove', id: e.id })}
              />
            </span>
            <Switch on={e.enabled !== false} onToggle={() => runOp({ op: 'setEnabled', id: e.id, enabled: !e.enabled })} ariaLabel={msg('agent.aria.enable', { name: e.name })} disabled={saving} />
          </li>
        ))}
      </ul>
      {(data?.warnings ?? []).map((w) => (
        <ErrorBanner key={w} text={w} />
      ))}
      {form !== null && (
        <EditorModal
          open
          title={form.editing ? msg('agent.aria.edit', { name: form.originalId }) : msg('agent.external.modal.new')}
          onClose={() => setForm(null)}
          onSubmit={submitForm}
          busy={saving}
        >
          <ModalField label={msg('common.field.type')}>
            {/* 类型锁定（2026-12-19 用户裁定:编辑不可更改;custom 创建恒「自定义」不支持切预置——
             *  预置实例走快速添加行,id 随机串后缀）。disabled Select 单值回显 */}
            <Select
              ariaLabel={msg('common.field.type')}
              value={form.preset}
              disabled
              options={[{
                v: form.preset,
                l: form.preset === '' ? msg('agent.external.label.custom') : (PRESET_LOGOS.find((p) => p.id === form.preset)?.name ?? form.preset),
              }]}
              onChange={() => {}}
            />
          </ModalField>
          <ModalField label={msg('agent.field.id')}>
            <input className="sx-setting-input" aria-label={msg('agent.field.id')} value={form.id} readOnly={form.editing} disabled={form.editing} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="codex-2" spellCheck={false} />
          </ModalField>
          <ModalField label={msg('common.field.name')}>
            <input className="sx-setting-input" aria-label={msg('common.field.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Codex" spellCheck={false} />
          </ModalField>
          <ModalField label={msg('common.field.description')}>
            {/* 一行用途——模型侧实例选择说明（spec §8 装配注入逐实例行消费） */}
            <input className="sx-setting-input" aria-label={msg('common.field.description')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={msg('agent.external.hint.descriptionPlaceholder')} spellCheck={false} />
          </ModalField>
          <ModalField label={msg('common.field.command')}>
            <input className="sx-setting-input" aria-label={msg('common.field.command')} value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="codex" spellCheck={false} />
          </ModalField>
          <ModalField label={msg('agent.external.field.args')}>
            {/* 每行一个 argv 段（{prompt}/{promptFile} 占位符语义见 config/external-agents.ts 头注） */}
            <textarea aria-label={msg('agent.external.field.args')} value={form.argsText} onChange={(e) => setForm({ ...form, argsText: e.target.value })} rows={4} placeholder={'exec\n--json\n-'} spellCheck={false} />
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
            <button type="button" className="sx-add-button" onClick={() => setForm({ ...form, envRows: [...form.envRows, { key: '', value: '' }] })}>
              {msg('agent.external.action.addEnv')}
            </button>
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
          {/* dialect 仅 custom 开放（preset 态隐藏——方言随预置表展开;普通字段位,高级折叠已退役） */}
          {form.preset === '' && (
            <ModalField label={msg('agent.external.field.dialect')}>
              <Select
                ariaLabel={msg('agent.external.field.dialect')}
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
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
      {toast !== null && (
        <div className={`sx-toast ${toast.tone === 'ok' ? 'sx-toast-ok' : toast.tone === 'warn' ? 'sx-toast-warn' : 'sx-toast-err'}`} role="status">
          {toast.text}
        </div>
      )}
    </section>
  );
}
