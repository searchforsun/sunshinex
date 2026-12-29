import { useState } from 'react';
import { Bot, Download, Loader2, Pencil, PlugZap, SquarePen, Store, Trash2 } from 'lucide-react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { swrGet } from '../swr-cache';
import { ConfirmDeleteButton, EditorModal, EmptyState, ErrorBanner, SearchBar, Switch } from './components';
import { ModalField, ModalShell } from '../components/modal-shell';
import { SecretInput, Select } from '../components/controls';
import { BusyContent } from '../components/busy';
import { resourceCacheKey, useResourcePane } from './use-resource-pane';
import { randomUuid } from '../../../src/ids';
import { EXTERNAL_AGENT_PRESETS } from '../../../src/config/external-agent-presets';
import { useAutoToast } from '../use-auto-toast';
import { createPersistedRegistry } from '../components/persisted-registry';
import { presetIdOfEntry, presetLogoOf, presetLogoOfEntry, presetNameOf, setExtAgentEntries } from '../ext-agent-logos';
import type { AcpRegistryAgentView, AcpRegistryInstallResultView, ExternalAgentEntryView, ExternalAgentProbeView, ExternalAgentsOpInput, ExternalAgentsView, SettingsView } from '../connection-types';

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
 * **快速添加行**（空态与列表顶部同位）：server presets 全 20 家一字排开（7 家 svg / claude-acp、
 * codex-acp 别名复用同族 svg / 其余 lucide Bot + 预置名）。**多实例收口**（external-acp spec §2.1）：
 * 无同 preset 条目 → 点一下即建 `{id: nextId(presetId), entry: {preset: presetId}}`（零弹窗,
 * 缺省展开属装载面,盘上落最小形态）;**已有同 preset 条目 → 不再自动后缀复制**,改开该条目
 * 编辑弹窗（顶注记:变体走「添加变体」显式入口）。preset 键不在 server 行内——行按 entry 特征
 * （command / npx args 包@版本串）对位回键,GUI 镜像未覆盖的表外预置不渲染（Custom 弹窗仍可建）。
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
 * **编辑弹窗**：preset 下拉 → id（编辑态锁定）→ name/description/command/args → 会话默认档位
 * model/mode（可选,仅 acp 传输消费）→ env 键值行（播种滤除与预置缺省键值全等的行,spec §4.2
 * 不把预置缺省沉淀为 entry 覆盖键）→ config 键值行（string|boolean 逐行切型,
 * external-acp spec §4.1 默认值三键）→ 审批 Select（选项 i18n 双语:询问/拒绝/允许）→ dialect
 * Select（仅 custom 条目显示,四值闭集,普通字段位——高级折叠已退役）。**添加变体**（spec §2.1
 * 显式变体入口）：编辑态按钮,预填当前条目全字段,id 换 base+随机后缀转新增态,保存即 add。
 * config-changed 订阅: refreshTick.settings 变化即重拉（写内 notify resource='settings',零轮询）。
 *
 * **从 ACP Registry 添加**（P5 Task 12;Task 15 初始化闭环）：工具栏钮 → ModalShell 弹窗列 daemon
 * 侧取回的 ACP 官方 registry 清单（GET /settings/external-agents/registry）——行=name+version+
 * description,逐行「初始化」钮发 install-registry op（**安装即初始化**:安装+首跑预热/验活一键,
 * Task 14 三形全装——binary 下载解包落可执行绝对路径,npx/uvx 直返命令行;仅 installKind 缺席行
 * 滤除=无可用 install info,服务端 400 同口径）。op 应答携初始化 probe 回执（**信息性**:登录缺失/
 * 握手失败是 CLI 首跑常态,不判失败不回滚）→ 行内回执区呈现（ok=绿「已初始化,可派发」;其余=警示行
 * 携 status+detail+loginHint 登录指引）,成功 pane 重拉,弹窗保持开让用户看到结果。弹窗取数/初始化
 * 错误落弹窗行内 ErrorBanner（弹窗不关可重试）;在途钮原地 spinner 禁连点（loading-feedback 规范:
 * 工具栏钮与逐行初始化钮同律）。
 */

/** 外置智能体面连接面（结构满足即收,App 传整只 Connection） */
export interface ExternalAgentsPaneConn {
  settings(root?: string): Promise<SettingsView>;
  putExternalAgentsOp(input: ExternalAgentsOpInput): Promise<void>;
  /** 安装态探测（设置页测试钮）：状态闭集失败即结果非错误码 */
  probeExternalAgent(id: string): Promise<ExternalAgentProbeView>;
  /** ACP registry 清单（「从 ACP Registry 添加」弹窗数据源,P5 Task 12）：上游失败以 HTTP 失败抛错 */
  externalRegistryList(): Promise<AcpRegistryAgentView[]>;
  /** install-registry op（Registry 弹窗「初始化」钮,Task 14 安装即初始化）：三形全装+真实 probe
   *  验活预热,应答携 probe 信息性回执;失败（400/409/502）以 HTTP 失败抛错（{error} 原文） */
  externalRegistryInstall(registryId: string): Promise<AcpRegistryInstallResultView>;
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
  /** 会话默认档位（external-acp spec §4.1 默认值三键——model/mode 可选文本,config 键值行） */
  model: string;
  mode: string;
  /** config 行（isBool=true 时 value 存 'true'|'false'——载荷归 boolean;空 key 行不随载荷携） */
  configRows: Array<{ key: string; value: string; isBool: boolean }>;
  envRows: Array<{ key: string; value: string }>;
  /** 快速添加命中既有条目打开（弹窗顶注记:变体用「添加变体」——spec §2.1） */
  variantHint: boolean;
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
        // 外置注册表同步（id→{command,args} 轻量镜像;子智能体页签/转录头 logo 路由消费,ext-agent-logos 单点）
        setExtAgentEntries((v.externalAgents?.entries ?? []).map((e) => ({ id: e.id, command: e.command, args: e.args })));
        return v.externalAgents ?? EMPTY_VIEW;
      }),
    onData: setData,
    put: (input) => conn.putExternalAgentsOp(input),
  });

  /** 快速添加（external-acp spec §2.1 多实例收口）:无同 preset 条目 → 点一下即建
   *  {id: nextId(presetId), entry:{preset}}（零弹窗;缺省展开属装载面）;已有同 preset 条目 →
   *  不再自动后缀复制,改开该条目编辑弹窗（顶注记:变体走「添加变体」显式入口） */
  const [addingPreset, setAddingPreset] = useState('');
  const quickAdd = (presetId: string): void => {
    if (saving || addingPreset !== '') return;
    const existing = (data?.entries ?? []).find((e) => presetIdOfEntry(e) === presetId);
    if (existing !== undefined) {
      openForm(existing, true);
      return;
    }
    setAddingPreset(presetId);
    void runOp({ op: 'add', id: nextId(presetId, data?.entries ?? []), entry: { preset: presetId } }).finally(() => setAddingPreset(''));
  };

  /** 弹窗打开:add=空表单;edit=卡字段播种（id 锁定;preset 按 command 对位回显）;variantHint=
   *  快速添加命中既有条目打开（顶注记:变体用「添加变体」） */
  const openForm = (e: ExternalAgentEntryView | null, variantHint = false): void => {
    setFormError('');
    if (e === null) {
      // Custom 创建:类型恒「自定义」（2026-12-19 用户裁定,不支持弹窗切预置——预置实例走快速添加行）,
      // id 随机串预填（custom-<8 位>,可改）
      setForm({ editing: false, originalId: '', preset: '', id: `custom-${randomUuid().slice(0, 8)}`, name: '', description: '', command: '', argsText: '', model: '', mode: '', configRows: [], envRows: [], variantHint: false, approval: 'ask', dialect: 'text' });
      return;
    }
    // env 播种滤除预置缺省沉淀（spec §4.2）：GET 面条目 env 是合并产物（预置缺省+用户覆盖）——
    // 键值与预置缺省全等的行是装载面合成产物,随保存回写即沉淀成 entry 覆盖键（未来预置缺省改版
    // 被陈旧落盘键遮蔽）;只播种用户真实覆盖（键不在预置缺省,或同键异值）。custom/表外/版本漂移
    // 条目预置解析失败（presetIdOfEntry undefined）无缺省可比 → 全行播种
    const presetId = presetIdOfEntry(e);
    const presetEnv = presetId !== undefined ? EXTERNAL_AGENT_PRESETS[presetId]?.env : undefined;
    setForm({
      editing: true,
      originalId: e.id,
      preset: presetId ?? '',
      id: e.id,
      name: e.name,
      description: e.description ?? '',
      command: e.command,
      argsText: e.args.join('\n'),
      model: e.model ?? '',
      mode: e.mode ?? '',
      configRows: Object.entries(e.config ?? {}).map(([key, value]) => ({ key, value: String(value), isBool: typeof value === 'boolean' })),
      envRows: Object.entries(e.env ?? {})
        .filter(([key, value]) => presetEnv?.[key] !== value)
        .map(([key, value]) => ({ key, value })),
      variantHint,
      approval: e.approval ?? 'ask',
      dialect: e.dialect,
    });
  };

  /** 「添加变体」显式入口（external-acp spec §2.1）：编辑态按钮——预填当前条目全字段,id 换
   *  base+随机后缀（nextId 单点）,弹窗转新增态（id 可编）;保存即 add op 建变体 */
  const openVariantForm = (): void => {
    if (form === null || !form.editing) return;
    setForm({ ...form, editing: false, originalId: '', id: nextId(form.originalId, data?.entries ?? []), variantHint: false });
  };

  /** 弹窗保存（op add/update 单点）：id 词法（新增态）/「preset 或 command 其一」前置校验 →
   *  putExternalAgentsOp → 成功关弹窗+重拉（无回执）;失败 saving 复位+弹窗行内错误条。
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
    // 会话默认档位三键（external-acp spec §4.1）:空缺省省略=未提字段不动（catalog 增量语义同 env）;
    // config 布尔行 value ('true'|'false') 归 boolean,空 key 行不携
    const model = form.model.trim();
    if (model !== '') entry.model = model;
    const mode = form.mode.trim();
    if (mode !== '') entry.mode = mode;
    const config: Record<string, string | boolean> = {};
    for (const row of form.configRows) {
      if (row.key.trim() === '') continue;
      config[row.key.trim()] = row.isBool ? row.value === 'true' : row.value;
    }
    if (Object.keys(config).length > 0) entry.config = config;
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
          showToast({ tone: 'ok', text: t(`${e.name} connected${ver}`, `${e.name} 可用${ver}`) });
        } else {
          showToast({ tone: 'err', text: t(`${e.name} unavailable (${r.status})${r.detail !== undefined ? `: ${r.detail}` : ''}`, `${e.name} 不可用（${r.status}）${r.detail !== undefined ? `: ${r.detail}` : ''}`) });
        }
      })
      .catch((err: unknown) => {
        setProbing((m) => ({ ...m, [e.id]: false }));
        setActionError(errText(err));
      });
  };

  /* ---------- 从 ACP Registry 添加（P5 Task 12）---------- */

  /** registry 弹窗态：开合/清单（null=装载中）/行内错误/逐行初始化在途（per-id 同 probe 在途位）/
   *  逐行初始化回执（Task 15——probe 信息性行内承载,弹窗不关让用户看到结果） */
  const [registryOpen, setRegistryOpen] = useState(false);
  const [registryAgents, setRegistryAgents] = useState<AcpRegistryAgentView[] | null>(null);
  const [registryError, setRegistryError] = useState('');
  const [registryBusy, setRegistryBusy] = useState<Record<string, boolean>>({});
  const [registryProbe, setRegistryProbe] = useState<Record<string, AcpRegistryInstallResultView['probe'] | undefined>>({});
  const [registryFetching, setRegistryFetching] = useState(false);

  /** 开弹窗即拉清单（每次打开重拉——registry 是上游活清单,不缓存陈旧面）;失败落弹窗横幅可关闭重开 */
  const openRegistry = (): void => {
    if (registryFetching) return;
    setRegistryOpen(true);
    setRegistryAgents(null);
    setRegistryError('');
    setRegistryBusy({});
    setRegistryProbe({});
    setRegistryFetching(true);
    conn
      .externalRegistryList()
      .then((agents) => {
        setRegistryAgents(agents);
        setRegistryFetching(false);
      })
      .catch((err: unknown) => {
        setRegistryAgents(null);
        setRegistryError(errText(err));
        setRegistryFetching(false);
      });
  };

  /** registry 初始化（install-registry op 单点,Task 15 安装即初始化）：成功 → probe 回执进行内
   *  回执区（弹窗保持开——结果承载在行;pane 重拉,config-changed notify 亦触发 refreshTick 重拉,
   *  双走幂等）;失败错误落弹窗横幅,弹窗不关可重试（per-row 在途位复位） */
  const installFromRegistry = (agent: AcpRegistryAgentView): void => {
    if (registryBusy[agent.id] === true) return;
    setRegistryBusy((m) => ({ ...m, [agent.id]: true }));
    setRegistryError('');
    conn
      .externalRegistryInstall(agent.id)
      .then((r) => {
        setRegistryBusy((m) => ({ ...m, [agent.id]: false }));
        setRegistryProbe((m) => ({ ...m, [agent.id]: r.probe }));
        load(); // 安装后重拉条目清单
      })
      .catch((err: unknown) => {
        setRegistryBusy((m) => ({ ...m, [agent.id]: false }));
        setRegistryError(errText(err));
      });
  };

  /** 可装行过滤（Task 14 三形全装——npx/uvx/binary 全进座;仅滤 installKind 缺席行=无可用 install
   *  info,装了必 400 的行不出钮,服务端安装面同口径） */
  const registryInstallable = (registryAgents ?? []).filter((a) => a.installKind !== undefined);

  /** 行内初始化回执（Task 15 安装即初始化呈现,probe 信息性）：ok=绿「已初始化,可派发」;其余状态=
   *  警示行携 status+detail+loginHint（登录指引——登录缺失/握手失败是 CLI 首跑常态,不判失败,
   *  走警示行不走错误横幅）。未初始化行返回 null */
  const registryProbeLineOf = (a: AcpRegistryAgentView): JSX.Element | null => {
    const p = registryProbe[a.id];
    if (p === undefined) return null;
    if (p.status === 'ok') {
      return <div className="sx-ext-registry-probe ok" role="status">{t('Initialized — ready to dispatch', '已初始化，可派发')}</div>;
    }
    const facts = [p.status, p.detail].filter((s) => typeof s === 'string' && s !== '').join(': ');
    const hint = p.loginHint !== undefined && p.loginHint !== '' ? ` — ${p.loginHint}` : '';
    return <div className="sx-ext-registry-probe warn" role="status">{`${t('Init check did not pass', '初始化检查未通过')}: ${facts}${hint}`}</div>;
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
    const dotTip = st === undefined ? t('Not probed', '未探测') : st.status === 'ok' ? (st.version ?? 'ok') : (e.loginHint ?? st.detail ?? st.status);
    return (
      <span className="sx-ext-cmdline">
        <span className={dotCls} data-tip={dotTip} aria-hidden="true" />
        <code className="sx-ext-cmd" title={cmd}>
          {cmd}
        </code>
      </span>
    );
  };

  /** 卡 icon：原厂 logo（entry 特征对位——npx 家族按 args 命中,claude-acp/codex-acp 别名复用同族
   *  svg）或 lucide Bot 兜底（custom 条目） */
  const iconOf = (e: ExternalAgentEntryView): JSX.Element => {
    const logo = presetLogoOfEntry(e);
    if (logo !== undefined) return <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />;
    return <Bot size={40} strokeWidth={1.5} aria-hidden="true" />;
  };

  return (
    <section className="sx-settings-form sx-ext" aria-label="settings pane external-agents">
      <h2>{t('External agents', '外置智能体')}</h2>
      {/* 工具栏仅搜索——页面即全局（externalAgents 恒全局档,零作用域下拉）;Registry 钮=P5 Task 12
          「从 ACP Registry 添加」入口（在途原地 spinner 禁连点,loading-feedback 规范） */}
      <div className="sx-res-toolbar">
        <SearchBar value={query} onChange={setQuery} placeholder={t('Search external agents', '搜索外置智能体')} />
        <button
          type="button"
          className="sx-add-button sx-create-in-chat"
          aria-label={t('Add from ACP Registry', '从 ACP Registry 添加')}
          aria-busy={registryFetching}
          disabled={registryFetching}
          onClick={openRegistry}
        >
          <BusyContent busy={registryFetching}>
            <Store size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('Add from ACP Registry', '从 ACP Registry 添加')}
          </BusyContent>
        </button>
        {onCreateInChat !== undefined && (
          <button type="button" className="sx-add-button sx-create-in-chat" aria-label={t('Create in chat', '在会话中创建')} onClick={onCreateInChat}>
            <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('Create in chat', '在会话中创建')}
          </button>
        )}
      </div>
      {loadError !== '' && <ErrorBanner text={loadError} />}
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {/* 快速添加行（空态与列表顶部同位）:server presets 全 20 家一字排开点一下即建 + Custom 全字段弹窗入口。
          preset 键不在 server 行内——行按 entry 特征对位回键;GUI 镜像未覆盖的表外预置不渲染（Custom 仍可建） */}
      <div className="sx-ext-add" role="group" aria-label={t('Quick add', '快速添加')}>
        {(data?.presets ?? []).map((p) => {
          const key = presetIdOfEntry(p);
          if (key === undefined) return null;
          const logo = presetLogoOf(key);
          return (
            <button
              key={key}
              type="button"
              className={logo !== undefined ? 'sx-ext-add-btn' : 'sx-ext-add-btn sx-ext-add-nologo'}
              aria-label={`${t('Add', '添加')} ${p.name}`}
              aria-busy={addingPreset === key}
              data-tip={logo !== undefined ? `${t('Add', '添加')} ${p.name}` : p.loginHint}
              disabled={saving || addingPreset !== ''}
              onClick={() => quickAdd(key)}
            >
              <BusyContent busy={addingPreset === key}>
                {logo !== undefined ? (
                  <span className="sx-ext-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />
                ) : (
                  <>
                    <Bot size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>{p.name}</span>
                  </>
                )}
              </BusyContent>
            </button>
          );
        })}
        <button type="button" className="sx-ext-add-btn sx-ext-add-custom" aria-label={t('Custom external agent', '自定义外置智能体')} data-tip={t('Custom', '自定义')} disabled={saving} onClick={() => openForm(null)}>
          <Bot size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('Custom', '自定义')}</span>
        </button>
      </div>
      {data === null && loadError === '' && <EmptyState text={t('Loading external agents...', '加载外置智能体清单...')} />}
      {data !== null && entries.length === 0 && <EmptyState text={t('No external agents yet', '尚未配置外置智能体')} />}
      {data !== null && entries.length > 0 && visible.length === 0 && <EmptyState text={t('No matches.', '无匹配结果。')} />}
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
            </span>
            <Switch on={e.enabled !== false} onToggle={() => runOp({ op: 'setEnabled', id: e.id, enabled: !e.enabled })} ariaLabel={`${t('Enable', '启用')} ${e.name}`} disabled={saving} />
          </li>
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
          busy={saving}
        >
          {/* 快速添加命中既有条目打开的顶注记（spec §2.1）：变体走「添加变体」显式入口 */}
          {form.variantHint && (
            <p className="sx-ext-variant-note" role="note">
              {t('This preset already has a profile entry — to create a variant of it, use "Add variant".', '该预置已有档案——要创建变体请用「添加变体」。')}
            </p>
          )}
          <ModalField label={t('Type', '类型')}>
            {/* 类型锁定（2026-12-19 用户裁定:编辑不可更改;custom 创建恒「自定义」不支持切预置——
             *  预置实例走快速添加行,id 随机串后缀）。disabled Select 单值回显 */}
            <Select
              ariaLabel={t('Type', '类型')}
              value={form.preset}
              disabled
              options={[{
                v: form.preset,
                l: form.preset === '' ? t('Custom', '自定义') : (presetNameOf(form.preset) ?? form.preset),
              }]}
              onChange={() => {}}
            />
          </ModalField>
          <ModalField label={t('Id', '标识')}>
            <input className="sx-setting-input" aria-label={t('Id', '标识')} value={form.id} readOnly={form.editing} disabled={form.editing} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="codex-2" spellCheck={false} />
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
          <ModalField label={t('Model', '模型')} hint={t('Session default, ACP entries only', '会话默认档,仅 ACP 条目消费')}>
            <input className="sx-setting-input" aria-label={t('Model', '模型')} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="claude-sonnet-4-5" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Mode', '模式')} hint={t('Session default, ACP entries only', '会话默认档,仅 ACP 条目消费')}>
            <input className="sx-setting-input" aria-label={t('Mode', '模式')} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} placeholder="code" spellCheck={false} />
          </ModalField>
          <ModalField label={t('Env', '环境变量')}>
            {form.envRows.map((row, i) => (
              <div key={i} className="sx-ext-env-row">
                <input className="sx-setting-input" aria-label={t('Env key', '变量名')} value={row.key} onChange={(e) => setForm({ ...form, envRows: form.envRows.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)) })} placeholder="API_KEY" spellCheck={false} />
                <SecretInput ariaLabel={t('Env value', '变量值')} value={row.value} autoComplete="off" placeholder={t('Value', '值')} onChange={(v) => setForm({ ...form, envRows: form.envRows.map((r, j) => (j === i ? { ...r, value: v } : r)) })} />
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
          <ModalField label={t('Config', '配置')} hint={t('Session default options, ACP entries only', '会话默认选项,仅 ACP 条目消费')}>
            {/* config 键值行（external-acp spec §4.1 默认值三键）:string|boolean 逐行切型——
             *  布尔行值编辑器=勾选框（ProvidersPane 表单布尔同款） */}
            {form.configRows.map((row, i) => (
              <div key={i} className="sx-ext-config-row">
                <input className="sx-setting-input" aria-label={t('Config key', '配置键')} value={row.key} onChange={(e) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)) })} placeholder="sandbox" spellCheck={false} />
                <Select
                  ariaLabel={t('Value type', '值类型')}
                  value={row.isBool ? 'bool' : 'string'}
                  options={[
                    { v: 'string', l: t('Text', '文本') },
                    { v: 'bool', l: t('Boolean', '布尔') },
                  ]}
                  onChange={(v) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, isBool: v === 'bool' } : r)) })}
                />
                {row.isBool ? (
                  <input type="checkbox" aria-label={t('Value', '值')} checked={row.value === 'true'} onChange={(e) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, value: e.target.checked ? 'true' : 'false' } : r)) })} />
                ) : (
                  <input className="sx-setting-input" aria-label={t('Value', '值')} value={row.value} onChange={(e) => setForm({ ...form, configRows: form.configRows.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)) })} placeholder={t('Value', '值')} spellCheck={false} />
                )}
                <button
                  type="button"
                  className="sx-iconbtn"
                  aria-label={`${t('Remove', '移除')} ${row.key.trim() === '' ? t('Config', '配置') : row.key}`}
                  data-tip={t('Remove', '移除')}
                  onClick={() => setForm({ ...form, configRows: form.configRows.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            ))}
            <button type="button" className="sx-add-button" onClick={() => setForm({ ...form, configRows: [...form.configRows, { key: '', value: '', isBool: false }] })}>
              {t('+ Add config', '+ 新增配置')}
            </button>
          </ModalField>
          <ModalField label={t('Approval', '审批')}>
            {/* ACP 审批策略闭集（spec §5.4;缺省 ask 路由主对话审批卡）;CLI 面权限归各家自身。
             *  选项 i18n 双语（2026-12-19 用户裁定）——值闭集 ask|deny|allow 不变 */}
            <Select
              ariaLabel={t('Approval', '审批')}
              value={form.approval}
              options={[
                { v: 'ask', l: t('Ask', '询问') },
                { v: 'deny', l: t('Deny', '拒绝') },
                { v: 'allow', l: t('Allow', '允许') },
              ]}
              onChange={(v) => setForm({ ...form, approval: v === 'deny' ? 'deny' : v === 'allow' ? 'allow' : 'ask' })}
            />
          </ModalField>
          {/* dialect 仅 custom 开放（preset 态隐藏——方言随预置表展开;普通字段位,高级折叠已退役） */}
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
          {/* 「添加变体」显式入口（spec §2.1）——仅编辑态（新增态 id 本就可编,无变体语义） */}
          {form.editing && (
            <button type="button" className="sx-add-button" onClick={openVariantForm}>
              {t('Add variant', '添加变体')}
            </button>
          )}
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
      {registryOpen && (
        <ModalShell
          title={t('Add from ACP Registry', '从 ACP Registry 添加')}
          onClose={() => setRegistryOpen(false)}
          modifier="sx-ext-registry"
          portal
        >
          <div className="sx-editor-modal-fields">
            {registryError !== '' && <ErrorBanner text={registryError} />}
            {registryAgents === null && registryError === '' && <EmptyState text={t('Loading registry…', '加载 Registry 清单…')} />}
            {registryAgents !== null && registryInstallable.length === 0 && (
              <EmptyState text={t('No installable agents in the registry', 'Registry 中暂无可安装的智能体')} />
            )}
            {/* 行卡复用 .sx-rc 骨架（行向布局/图标盒随 .sx-ext 卡同形——.sx-ext-registry 修饰类 app.css 承接） */}
            {registryInstallable.length > 0 && (
              <ul className="sx-rc-list">
                {registryInstallable.map((a) => (
                  <li key={a.id} className="sx-rc">
                    <span className="sx-rc-icon" aria-hidden="true">
                      <Bot size={40} strokeWidth={1.5} />
                    </span>
                    <div className="sx-ext-mid">
                      <div className="sx-ext-line1">
                        <span className="sx-rc-title">{a.name}</span>
                        {a.version !== undefined && <span className="sx-ext-desc">{a.version}</span>}
                      </div>
                      <div className="sx-ext-line2">
                        <span className="sx-ext-desc" title={a.description ?? a.id}>
                          {a.description ?? a.id}
                        </span>
                      </div>
                      {/* 行内初始化回执（Task 15）：安装+首跑验活一键的结果承载,弹窗不关让用户看到 */}
                      {registryProbeLineOf(a)}
                    </div>
                    <span className="sx-rc-head-acts">
                      <button
                        type="button"
                        className="sx-add-button"
                        aria-label={`${t('Initialize', '初始化')} ${a.name}`}
                        aria-busy={registryBusy[a.id] === true}
                        disabled={registryBusy[a.id] === true}
                        onClick={() => installFromRegistry(a)}
                      >
                        <BusyContent busy={registryBusy[a.id] === true}>
                          <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                          {t('Initialize', '初始化')}
                        </BusyContent>
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </ModalShell>
      )}
      {toast !== null && (
        <div className={`sx-toast ${toast.tone === 'ok' ? 'sx-toast-ok' : toast.tone === 'warn' ? 'sx-toast-warn' : 'sx-toast-err'}`} role="status">
          {toast.text}
        </div>
      )}
    </section>
  );
}
