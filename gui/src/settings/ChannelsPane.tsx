import { useCallback, useEffect, useRef, useState } from 'react';
import { SquarePen } from 'lucide-react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { useAutoToast } from '../use-auto-toast';
import { useActionError } from '../action-error';
import { swrGet, swrSet } from '../swr-cache';
import { CHANNEL_PLATFORMS, supportsPermissionCheck } from '../channel-platforms';
import { EditorModal, EmptyState, ErrorBanner } from './components';
import { ModalShell } from '../components/modal-shell';
import { BusyContent } from '../components/busy';
import { ChannelCard } from './ChannelCard';
import { ChannelModalForm } from './ChannelModalForm';
import { ChannelQuickCreate } from './ChannelQuickCreate';
import { displayNameOf, identityOf, EMPTY_FORM, mergeDrafts, newChannelId, splitUserIds, toMsg } from './channel-drafts';
import { notifyChannelsChanged } from '../channel-platforms';
import { SESSION_DELETED_EVENT } from '../session-events';
import type { ChannelDraft, ChannelForm, ChannelModal } from './channel-drafts';
import type { ChannelConfigMsg, ChannelHealthRowMsg, ChannelPermissionRowMsg, QuickCreateBeginMsg, QuickCreatePollMsg } from '../connection-api';
import type { RemoteHost, RemoteHostInput } from '../connection-types';
import type { SunxTemplateEntry } from '../connection-types';
import type { WorkspaceRow } from '../connection';

/**
 * ChannelsPane(channels Task 15 第三版重做,** 终形态**:保留多实例 + ProvidersPane
 * 形态克隆 +  追加裁定:弃原生 select 改共享 Select 弹层控件、工作区改文件夹选择(空=聊天
 * 专属工作区)、文案只留简短主要作用、密钥内联可回显(推翻 D6)、飞书首发可测)。本件=装配与编排
 * (D112 拆分后壳):草稿引擎在 channel-drafts.ts、弹窗字段面在 ChannelModalForm.tsx、卡片簇在
 * ChannelCard.tsx。
 *
 * 页面结构:节头「通道」+ 一句简介 + 「+ 新增通道」工具栏(搜索锚 channels.add)+ 每通道一张卡片
 * (状态点+应用名称+平台副标+操作簇,ChannelCard)。卡片无内嵌表单——全部编辑走弹窗
 * (EditorModal+ChannelModalForm 字段面)。保存 → putChannels 全表(secret 随条目内联,
 * 裁定)→ 成功自动 testChannel。
 *
 * 新增弹窗双模式(「可以选择快速创建/自主创建,默认快速创建」):顶部胶囊分段
 * (sx-seg);quick=ChannelQuickCreate 扫码件+ChannelModalForm(variant quick,凭证缺席)+高级折叠;
 * manual=完整 ChannelModalForm(variant full,凭证手输)+高级折叠。扫码成功即自动保存+试连
 * (「通过后直接使用」);编辑弹窗仍 full 单形态。
 *
 * 读面/回填:挂载时 channelsView(健康)+ settingsChannels(配置)双源并行 mergeDrafts——配置行逐字段
 * 回填弹窗草稿真值,dirty 卡不覆盖,removed 墓碑防轮询复活;健康 5s 轮询只刷状态点。
 * id 自动生成(platform-<随机后缀>);启用 Switch/删除即改即写;写面在途单门(savingId)。
 */

/** 通道页连接面(Task 11/12/15 面,结构满足即收,App 传整只 Connection) */
export interface ChannelsPaneConn {
  channelsView(): Promise<{ channels: ChannelHealthRowMsg[] }>;
  /** GET /settings/channels:全局档 channels 配置读端点——已有通道弹窗回填真值的数据源 */
  settingsChannels(): Promise<{ channels: ChannelConfigMsg[]; warnings: string[] }>;
  putChannels(channels: ChannelConfigMsg[]): Promise<{ ok: true; warnings: string[] }>;
  testChannel(id: string): Promise<{ ok: boolean; botId?: string; error?: string }>;
  /** DELETE /channels/:id(「真正的删除各种配置和目录」):条目移除+解绑+聊天域目录真删 */
  deleteChannel(id: string): Promise<{ ok: true; removedSessionIds?: string[] }>;
  /** GET /models:全局模型清单(「可以选择默认的模型和强度」)——弹窗缺省档数据源 */
  models(): Promise<{ choices: Array<{ id: string; model: string; displayName?: string }> }>;
  /** GET /settings/sunx-templates(通道支持 Sunx 模式):品性模板清单,弹窗
   *  模式=Sunx 时「写入默认品性」钮数据源;可选——旧桩缺省时写入钮隐藏,textarea 直填不受影响 */
  sunxTemplates?(): Promise<{ entries: SunxTemplateEntry[]; warnings: string[] }>;
  workspaces(): Promise<WorkspaceRow[]>;
  /** 远程主机清单(公共项目组件 C2+:通道高级设置工作区字段换 ProjectSelect 的后置所属数据源;
   *  可选——旧桩缺席时后缀降级) */
  remoteHosts?(): Promise<RemoteHost[]>;
  /** 公共项目组件完整能力(「通道工作区选择直接复用已有组件」:行 ⋯ 编辑+
   *  常驻添加入口+创建弹窗;可选——缺席=对应能力降级隐藏)。App 实传整只 Connection 结构性满足 */
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
  createWorkspace?(body: { path?: string; remote?: { hostId: string; path: string } }): Promise<{ ok: true; root: string; slug: string }>;
  dirpicker?(path?: string): Promise<import('../connection').DirPickerResp>;
  remoteDirpicker?(host: string, path?: string): Promise<import('../connection').DirPickerResp>;
  remoteHostCreate?(input: RemoteHostInput): Promise<{ ok: true; host: RemoteHost }>;
  remoteHostTest?(id: string): Promise<{ ok: true; state: 'ready' }>;
  /** 项目引用面/注销(「通道项目下拉行菜单删除项」;可选缺席=删除项降级) */
  workspaceRefs?(slug: string): Promise<{ sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> }>;
  deleteWorkspace?(slug: string): Promise<{ ok: true }>;
  /** GET /channels/:id/permissions（「创建通道时主动检测缺少哪些权限,给弹窗
   *  说明,卡片一个按钮」）:可选——旧测试桩缺席时按钮/自动检测静默跳过 */
  channelPermissions?(id: string): Promise<{ ok: boolean; rows: ChannelPermissionRowMsg[]; error?: string }>;
  /** 飞书快速创建(「扫码创建应用,默认快速创建」):可选——旧测试桩缺席时
   *  快速面板显「不支持」提示,引导切自主创建 */
  quickCreateBegin?(): Promise<QuickCreateBeginMsg>;
  quickCreatePoll?(deviceCode: string): Promise<QuickCreatePollMsg>;
}

/** 健康徽标轮询窗(毫秒;brief §12 裁定 5s 一次) */
const HEALTH_POLL_MS = 5_000;
/** 首次加载超时兜底（防弹窗重挂时请求挂起永久停在「加载通道...」） */
const LOAD_TIMEOUT_MS = 8_000;

/** 按 conn 实例隔离的通道快照缓存（远程访问弹窗关闭即卸载，重开首帧直接出上次数据零闪烁，
 *  后台静默刷新；swr-cache 连接级单点同族，键面本面板私有） */
const CHANNELS_CACHE_KEY = 'channels-pane';
interface ChannelsCacheShape { drafts: ChannelDraft[]; health: ChannelHealthRowMsg[]; warnings: string[] }

/** 应用名称长度上限(spec §8 终形态:1..80,trim) */
const NAME_MAX = 80;

interface ChannelsPaneProps {
  readonly conn: ChannelsPaneConn;
  /** 远程控制弹窗快捷创建入口（「支持飞书和 telegram 快速创建入口」）：非空时
   *  开一次新增弹窗并钉创建方式/平台，随即 onAutoOpenConsumed 归零——seq 递增=宿主每击一次新
   *  指令（同值重击也生效），pane 按 seq 去重不重复消费。feishu-quick=扫码快速创建（平台钉飞书）；
   *  telegram-manual=自主创建预选 Telegram（Telegram 应用创建在 BotFlow 无设备流协议，快建入口=
   *  预选好的手动表单） */
  readonly autoOpen?: { kind: 'feishu-quick' | 'telegram-manual'; seq: number } | null;
  readonly onAutoOpenConsumed?: () => void;
  /** embedded：远程控制弹窗右列嵌入形态——撤页头/简介/「+ 新增通道」工具栏
   *  （快建入口两钮即创建面，冗余内容不再重复），列表/空态/弹窗/toast 原样 */
  readonly variant?: 'pane' | 'embedded';
  /** 「在会话中创建」入口(可选):工具条按钮点击上抛；embedded 形态在通道体顶部保留入口 */
  readonly onCreateInChat?: () => void;
}

export function ChannelsPane({ conn, autoOpen = null, onAutoOpenConsumed, variant = 'pane', onCreateInChat }: ChannelsPaneProps): JSX.Element {
  const cached = swrGet<ChannelsCacheShape>(conn, CHANNELS_CACHE_KEY);
  /** 工作区行清单(公共项目组件 C2+:通道弹窗工作区字段换 ProjectSelect;挂载拉取一次,失败空降;
   *  起可刷新——改名/新建后回源) */
  const [wsRows, setWsRows] = useState<WorkspaceRow[]>([]);
  const loadWsRows = useCallback((): void => {
    conn.workspaces?.().then((r) => setWsRows(r)).catch(() => setWsRows([]));
  }, [conn]);
  useEffect(() => {
    loadWsRows();
  }, [loadWsRows]);
  const [drafts, setDrafts] = useState<ChannelDraft[] | null>(() => cached?.drafts ?? null);
  const [health, setHealth] = useState<ChannelHealthRowMsg[]>(() => cached?.health ?? []);
  const [loadError, setLoadError] = useState('');
  /** 写面在途门(单通道在途:保存/删除/试连/Switch 共用——禁再发) */
  const [savingId, setSavingId] = useState('');
  /** 试连在途通道 id（卡头测试图标原地 loading；与通用写门分开，避免开关等操作误亮） */
  const [testingId, setTestingId] = useState('');
  /** 测试结果 toast(居中 toast 3s 自隐;四档色——成功绿/异常红,四档
   *  提示色规范见 CLAUDE.md;useAutoToast 单点,D113——原手写 timer 克隆退役) */
  const { toast: testToast, showToast } = useAutoToast<{ tone: 'ok' | 'warn' | 'err'; text: string }>();
  const { showActionError, showActionErrorFrom, actionErrorDialog } = useActionError('channel');
  const [modal, setModal] = useState<ChannelModal | null>(null);
  const [formState, setForm] = useState<ChannelForm>(EMPTY_FORM); // 状态名 formState:submitChannel(override) 内以局部 form=合并覆写值承接,防同名遮蔽混淆
  const [formError, setFormError] = useState('');
  /** 本会话已删通道 id 墓碑(mergeDrafts 防复活面) */
  const removedRef = useRef<Set<string>>(new Set());
  /** 配置读面双源 ref(两响应到达次序不定——各落 ref 后 applySources 单点重算草稿) */
  const healthRef = useRef<ChannelHealthRowMsg[]>(cached?.health ?? []);
  const cfgRef = useRef<ChannelConfigMsg[]>([]);
  /** 配置读面 warnings(读面宽容语义:warning 跳过不致命——行内提示,不阻断编辑) */
  const [cfgWarnings, setCfgWarnings] = useState<string[]>(() => cached?.warnings ?? []);
  const aliveRef = useRef(true);
  const loadedRef = useRef(cached !== undefined);
  const loadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearLoadTimer = useCallback((): void => {
    if (loadTimerRef.current !== null) {
      clearTimeout(loadTimerRef.current);
      loadTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      clearLoadTimer();
    };
  }, [clearLoadTimer]);
  /** 任何读/写落定即同步缓存，下次重开远程访问弹窗零闪烁直显 */
  useEffect(() => {
    if (drafts !== null) swrSet<ChannelsCacheShape>(conn, CHANNELS_CACHE_KEY, { drafts, health, warnings: cfgWarnings });
  }, [conn, drafts, health, cfgWarnings]);
  /** 全局模型清单(「可以选择默认的模型和强度」):弹窗模型下拉数据源;
   *  拉取失败静默=空列(强度档静态不受影响) */
  const [modelChoices, setModelChoices] = useState<Array<{ id: string; model: string; displayName?: string }>>([]);
  /** 品性模板清单(通道 Sunx 模式;弹窗开启时拉取一次,连接面缺席=空列写入钮隐藏) */
  const [sunxTemplates, setSunxTemplates] = useState<SunxTemplateEntry[]>([]);
  const applySources = useCallback((): void => {
    if (!aliveRef.current) return;
    loadedRef.current = true;
    clearLoadTimer();
    setHealth(healthRef.current);
    setDrafts((prev) => mergeDrafts(prev ?? [], healthRef.current, cfgRef.current, removedRef.current));
  }, [clearLoadTimer]);

  /** 读面装载:健康快照 + 配置读面双源并行,各自先落 ref 再统一 applySources 重算草稿 */
  const load = useCallback((): void => {
    clearLoadTimer();
    if (!loadedRef.current) {
      loadTimerRef.current = setTimeout(() => {
        if (aliveRef.current && !loadedRef.current) {
          setLoadError(t('Loading channels timed out. Please retry.', '加载通道超时，请重试。'));
        }
      }, LOAD_TIMEOUT_MS);
    }
    conn.channelsView().then(
      (v) => {
        if (!aliveRef.current) return;
        healthRef.current = v.channels;
        applySources();
        setLoadError('');
      },
      (err: unknown) => {
        if (!aliveRef.current) return;
        clearLoadTimer();
        setLoadError(errText(err));
      },
    );
    conn.settingsChannels().then(
      (v) => {
        if (!aliveRef.current) return;
        cfgRef.current = v.channels;
        setCfgWarnings(v.warnings);
        applySources();
      },
      () => {
        /* 配置读面缺位/失败:草稿维持健康缺省播种,不打断编辑主流程 */
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn, applySources, clearLoadTimer]);

  useEffect(() => {
    load();
    conn.models().then(
      (v) => setModelChoices(v.choices),
      () => setModelChoices([]),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn]);

  /** 5s 健康轮询:只刷状态点,不扰弹窗草稿;卸载 clearInterval */
  useEffect(() => {
    const timer = setInterval(() => {
      conn.channelsView().then((v) => {
        healthRef.current = v.channels;
        setHealth(v.channels);
      }, () => {});
    }, HEALTH_POLL_MS);
    return () => clearInterval(timer);
  }, [conn]);

  /** 全表写收口:统一在途门 + 错误行内 + 成功落草稿并重拉(ProvidersPane runOp 同语义) */
  const writeAll = (next: ChannelDraft[], opId: string): void => {
    if (savingId !== '') return;
    setSavingId(opId);
    conn
      .putChannels(next.map(toMsg))
      .then(() => {
        setSavingId('');
        setDrafts(next);
        load();
      })
      .catch((err: unknown) => {
        setSavingId('');
        showActionErrorFrom(err);
      });
  };

  /** 卡头启停 Switch:即改即写(全表 enabled 翻转;置 dirty——回拉不回退用户操作) */
  const toggleCard = (d: ChannelDraft): void => {
    if (savingId !== '' || drafts === null) return;
    const next = drafts.map((x) => (x.id === d.id ? { ...x, enabled: !x.enabled, dirty: true } : x));
    setDrafts(next);
    writeAll(next, d.id);
  };

  /** 删除确认弹窗态(「删除增加弹窗确认,不是原地二次确认」):id+展示名 */
  const [delAsk, setDelAsk] = useState<{ id: string; name: string } | null>(null);
  /** 权限自检弹窗态（「创建通道时主动检测缺少哪些权限,给弹窗说明,卡片一个
   *  按钮」）:loading=探测中;rows=平台无关口径(scope/label/required/granted/fallback) */
  const [permAsk, setPermAsk] = useState<{
    id: string;
    name: string;
    loading: boolean;
    rows: ChannelPermissionRowMsg[];
    error?: string;
  } | null>(null);
  /** 权限自检单点（卡片按钮与创建成功后自动调用同源） */
  const checkPermissions = (id: string, name: string): void => {
    if (typeof conn.channelPermissions !== 'function') return; // 旧桩缺席:静默跳过
    setPermAsk({ id, name, loading: true, rows: [] });
    conn.channelPermissions(id).then(
      (r) => setPermAsk((prev) => (prev !== null && prev.id === id ? { ...prev, loading: false, rows: r.rows, ...(r.ok ? {} : { error: r.error ?? '' }) } : prev)),
      (err: unknown) => setPermAsk((prev) => (prev !== null && prev.id === id ? { ...prev, loading: false, rows: [], error: errText(err) } : prev)),
    );
  };
  /** 删除钮:开确认弹窗(真删除不可恢复,文案明示) */
  // 确认文案用**真名或内部 id**(未命名不套平台占位):删除不可逆,须精确指认是哪一条
  const askDelete = (d: ChannelDraft): void => {
    if (savingId !== '') return;
    setDelAsk({ id: d.id, name: d.name !== '' ? d.name : d.id });
  };
  /** 弹窗确认 → DELETE /channels/:id 真删除(条目+绑定+聊天域目录)→ 本地摘卡+墓碑+重拉 */
  const confirmDelete = (): void => {
    if (delAsk === null || savingId !== '') return;
    const id = delAsk.id;
    setSavingId(id);
    conn
      .deleteChannel(id)
      .then((r) => {
        setSavingId('');
        setDelAsk(null);
        removedRef.current.add(id);
        setDrafts((prev) => (prev ?? []).filter((d) => d.id !== id));
        // 被清会话通知（「删除后回来直接掉欢迎页+404」）:SESSION_DELETED_EVENT
        // 卸载该会话页签池/常驻 webview(App 对正开着的会话 deliberate 回欢迎页—— 既有裁定)
        for (const sid of r.removedSessionIds ?? []) {
          if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SESSION_DELETED_EVENT, { detail: sid }));
        }
        notifyChannelsChanged(); // 侧栏通道组立即重拉(「删除后要立即隐藏」)
        load();
      }, (err: unknown) => {
        setSavingId('');
        setDelAsk(null);
        showActionErrorFrom(err);
      });
  };

  /** 试连结果落槽单点(手动测试与保存后自动试连同路径;成功回显 botId,失败简洁化——去内部细节)。
   *  失败档按结构化 code 映射(D111:免 daemon 文案子串耦合);旧 daemon/未知码回落自由文本首段 */
  const recordTest = (_id: string, r: { ok: boolean; botId?: string; error?: string; code?: string }): void => {
    if (r.ok) {
      showToast({ tone: 'ok', text: `${t('Test passed', '测试通过')} · ${r.botId ?? ''}` });
    } else {
      const brief =
        r.code === 'secret-missing'
          ? t('No secret configured', '未配置密钥')
          : r.code === 'ident-invalid'
            ? t('Invalid App ID', 'App ID 无效')
            : r.code === 'connect-failed'
              ? t('Connection failed', '连接失败')
              : (r.error ?? '').split('——')[0]!.split('（')[0]!;
      showActionError(`${t('Test failed', '测试失败')}：${brief}${r.error !== undefined && r.error !== '' && r.error !== brief ? ` — ${r.error}` : ''}`);
    }
  };

  /** 卡头「测试连接」(dry-run,不动在座表) */
  const testOnly = (id: string): void => {
    if (savingId !== '') return;
    setSavingId(id);
    setTestingId(id);
    conn
      .testChannel(id)
      .then((r) => {
        setSavingId('');
        setTestingId('');
        recordTest(id, r);
      })
      .catch((err: unknown) => {
        setSavingId('');
        setTestingId('');
        recordTest(id, { ok: false, error: errText(err) });
      });
  };

  /** 新增弹窗创建方式(「默认快速创建」):quick=扫码(平台钉飞书,凭证协议回传);
   *  manual=自主(平台自选,凭证手输)。编辑弹窗不受此态影响(恒 full) */
  const [createMode, setCreateMode] = useState<'quick' | 'manual'>('quick');
  /** 快捷创建入口消费游标：seq 单调去重——宿主每击一次递增 seq，pane 只消费
   *  见过的新 seq（同一渲染周期内 prop 复归 null 的重复渲染不重复触发） */
  const autoOpenSeqRef = useRef(0);
  useEffect(() => {
    if (autoOpen === null || autoOpen.seq === autoOpenSeqRef.current) return;
    autoOpenSeqRef.current = autoOpen.seq;
    openModal(null); // 新增弹窗缺省=quick+空表单（重开即清上一态）
    if (autoOpen.kind === 'telegram-manual') {
      setCreateMode('manual');
      setForm((f) => ({ ...f, platform: 'telegram' }));
    } else {
      setForm((f) => ({ ...f, platform: 'feishu' })); // feishu-quick：钉飞书（openModal 缺省已对齐，显式防漂）
    }
    onAutoOpenConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openModal 非 memo（本件装配面惯例）；触发面=autoOpen.seq 变更
  }, [autoOpen, onAutoOpenConsumed]);
  /** 打开弹窗:add=写面缺省草稿(平台待选);edit=卡片草稿逐字段回填(settingsChannels 真值已
   *  经 mergeDrafts 回填进草稿;secret 回显已存值—— 内联可回显裁定) */
  const openModal = (d: ChannelDraft | null): void => {
    if (savingId !== '') return;
    setFormError('');
    if (d === null) {
      setForm(EMPTY_FORM);
      setCreateMode('quick'); // 默认快速创建
      setModal({ mode: 'add' });
    } else {
      setForm({ platform: d.platform, name: d.name, secret: d.secret, appId: d.appId, rootText: d.rootText, mode: d.mode, model: d.model, effort: d.effort, sessionKind: d.sessionKind, charter: d.charter, commands: d.commands, allowKind: d.allowKind, userIdsText: d.userIdsText });
      setModal({ mode: 'edit', id: d.id });
    }
    // 品性模板拉取(尽力而为:连接面缺席/失败=空列,写入钮隐藏,textarea 直填不受影响)
    void conn.sunxTemplates?.().then(
      (v) => setSunxTemplates(v.entries.filter((e) => !e.shadowed)),
      () => setSunxTemplates([]),
    );
  };

  /** 弹窗保存:putChannels 全表读改写(secret 随条目内联, 裁定)→ 成功关弹窗 + 重拉 +
   *  自动 testChannel 一次。id 新增时自动生成;编辑保留原 id(平台锁定同因)。
   *  在途门全程闭合(D112:原中途 setSavingId('')→取名腿再置 savingId 有空窗,试连期可再触发写
   *  与回填写竞态)——单链收口,save/试连/自动取名全程 busy,收尾统一放门。
   *  override(快速创建):扫码成功即携协议回传凭证自动走本链——「通过后直接使用」;
   *  缺省=表单当前值(手动保存) */
  const submitChannel = (override?: Partial<ChannelForm>): void => {
    if (modal === null || savingId !== '' || drafts === null) return;
    const form = { ...formState, ...override };
    const platform = CHANNEL_PLATFORMS.find((p) => p.v === form.platform);
    if (modal.mode === 'add' && (platform === undefined || !platform.supports)) {
      setFormError(t('Choose a platform', '请选择平台'));
      return;
    }
    const name = form.name.trim();
    if (name.length > NAME_MAX) {
      setFormError(t(`App name must be at most ${NAME_MAX} characters`, `应用名称至多 ${NAME_MAX} 字`));
      return;
    }
    const base = modal.mode === 'edit' ? drafts.find((d) => d.id === modal.id) : undefined;
    if (modal.mode === 'edit' && base === undefined) {
      setFormError(t('Channel not found', '通道不存在'));
      return;
    }
    if (form.allowKind === 'list' && splitUserIds(form.userIdsText).length === 0) {
      setFormError(t('Allow-list needs at least one user id', '白名单准入至少需要一个 userId'));
      return;
    }
    // 快速创建手动保存门:扫码未完成凭证为空——显式提示,不落死通道
    if (modal.mode === 'add' && createMode === 'quick' && override === undefined && (form.appId.trim() === '' || form.secret === '')) {
      setFormError(t('Scan the QR code with Feishu first, or switch to manual setup.', '请先用飞书扫码完成创建，或切换到「自主创建」。'));
      return;
    }
    // 唯一标识去重(「根据 AppID 去重,其他应用也根据唯一标识去重,保存时
    // warn toast 提示」)：feishu=App ID/telegram=Bot Token;同标识他通道在场(排除自身)即拦下
    const identity = identityOf(form.platform, form.appId.trim(), form.secret);
    const selfId = modal.mode === 'edit' ? modal.id : undefined; // 编辑=排除自身
    if (identity !== undefined && drafts.some((d) => d.id !== selfId && identityOf(d.platform, d.appId, d.secret) === identity)) {
      showToast({ tone: 'warn', text: t('This app is already connected.', '该通道应用已接入。') });
      return;
    }
    const id = modal.mode === 'edit' ? modal.id! : newChannelId(platform!.v, drafts);
    const saved: ChannelDraft = {
      id,
      platform: (modal.mode === 'edit' ? base!.platform : platform!.v) as ChannelDraft['platform'],
      name,
      enabled: modal.mode === 'edit' ? base!.enabled : true,
      secret: form.secret,
      rootText: form.rootText,
      mode: form.mode,
      model: form.model,
      effort: form.effort,
      appId: form.appId.trim(),
      ident: base?.ident,
      sessionKind: form.sessionKind,
      charter: form.sessionKind === 'sunx' ? form.charter : '',
      commands: form.commands,
      allowKind: form.allowKind,
      userIdsText: form.userIdsText,
      dirty: false, // 已落盘:读面真值即本地值,回拉重播种不回退
    };
    const next = modal.mode === 'edit' ? drafts.map((d) => (d.id === id ? saved : d)) : [...drafts, saved];
    setSavingId(id);
    setFormError('');
    conn
      .putChannels(next.map(toMsg))
      .then(() => {
        notifyChannelsChanged(); // 侧栏组名/增删立即重拉(同上)
        setDrafts(next);
        setModal(null);
        setForm(EMPTY_FORM);
        load();
        // 创建通道时主动检测权限（「创建通道时主动检测缺少哪些权限,给弹窗
        // 说明」）:新增后自动探一次并弹说明（编辑保存不打扰）;非 feishu 平台该面空列=不弹
        if (modal.mode === 'add' && supportsPermissionCheck(saved.platform)) checkPermissions(id, displayNameOf(saved));
        // 自动取名(「保存时自动获取飞书的应用名称做占位」):应用名称留空
        // 且试连拿到平台侧应用名 → 静默回填 name=botId 再落一次(全表写,门保持闭合)
        return conn.testChannel(id).then(
          (r) => {
            recordTest(id, r);
            const botName = r.ok && saved.name === '' ? r.botId?.trim() : undefined;
            if (botName !== undefined && botName !== '' && botName.length <= NAME_MAX) {
              const named = next.map((d) => (d.id === id ? { ...d, name: botName } : d));
              setDrafts(named);
              return conn.putChannels(named.map(toMsg)).then(
                () => {
                  load();
                },
                (err: unknown) => showActionErrorFrom(err), // 回填写失败:报错弹窗
              );
            }
            return undefined;
          },
          (err: unknown) => recordTest(id, { ok: false, error: errText(err) }),
        );
      })
      .catch((err: unknown) => {
        showActionErrorFrom(err); // 首腿失败:报错弹窗（弹窗未关）
      })
      .finally(() => setSavingId(''));
  };

  const loading = drafts === null && loadError === '';
  const editingDraft = modal?.mode === 'edit' ? drafts?.find((d) => d.id === modal.id) : undefined;
  const createInChatButton = onCreateInChat !== undefined ? (
    <button
      type="button"
      className="sx-add-button sx-create-in-chat"
      aria-label={t('Create in chat', '在会话中创建')}
      onClick={() => onCreateInChat()}
    >
      <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
      {t('Create in chat', '在会话中创建')}
    </button>
  ) : null;
  return (
    <section className="sx-settings-form" aria-label="settings pane channels">
      {/* embedded 变体撤页头/简介/新增工具栏——宿主快建入口即创建面 */}
      {variant === 'pane' && <h2>{t('Channels', '通道')}</h2>}
      {/* 一句简介(本页主要作用; 文案精简裁定——仅此一句,无内部术语) */}
      {variant === 'pane' && (
        <p className="sx-provider-hint">
          {t('Connect third-party apps (e.g. Feishu, WeCom) to Sunshinex.', '把三方应用（如飞书，企业微信）接入 Sunshinex。')}
        </p>
      )}
      {variant === 'pane' && (
        <div className="sx-res-toolbar" data-setting-key="channels.add">
          <button type="button" className="sx-add-button" onClick={() => openModal(null)}>
            {t('+ New channel', '+ 新增通道')}
          </button>
          {createInChatButton}
        </div>
      )}
      {variant === 'embedded' && createInChatButton !== null && (
        <div className="sx-res-toolbar">{createInChatButton}</div>
      )}
      {loadError !== '' && (
        <>
          <ErrorBanner text={loadError} />
          {drafts === null && (
            <div className="sx-card-actions">
              <button
                type="button"
                onClick={() => {
                  setLoadError('');
                  load();
                }}
              >
                {t('Retry', '重试')}
              </button>
            </div>
          )}
        </>
      )}
      {actionErrorDialog}
      {cfgWarnings.map((w) => (
        <ErrorBanner key={w} text={w} />
      ))}
      {loading && <EmptyState text={t('Loading channels...', '加载通道...')} />}
      {!loading && drafts !== null && drafts.length === 0 && <EmptyState text={t('No channels yet.', '暂无通道。')} />}
      {/* 卡片列表(ProvidersPane sx-rc 克隆;卡簇 ChannelCard 单点) */}
      <ul className="sx-rc-list">
        {(drafts ?? []).map((d) => (
          <ChannelCard
            key={d.id}
            d={d}
            healthRow={health.find((r) => r.id === d.id)}
            pendingAction={testingId === d.id ? 'test' : permAsk?.id === d.id && permAsk.loading ? 'permissions' : undefined}
            onDelete={() => askDelete(d)}
            onTest={() => testOnly(d.id)}
            onCheckPermissions={() => checkPermissions(d.id, displayNameOf(d))}
            onEdit={() => openModal(d)}
            onToggle={() => toggleCard(d)}
          />
        ))}
      </ul>
      {/* 新增/编辑弹窗:标题=应用名称(「应用名称是飞书1,编辑 feishu-1 是什么」
          ;未命名回退平台默认名占位——与卡面同源 displayNameOf);字段面
          ChannelModalForm 单点。新增=双创建方式分段(「默认快速创建」):
          quick=扫码件(凭证协议回传,成功即自动保存)+quick 表单(平台钉飞书);manual=full 表单;
          编辑=full 单形态(无分段) */}
      {modal !== null && (
        <EditorModal
          open
          title={modal.mode === 'add'
            ? t('Create bot channel', '创建机器人通道')
            : t(`Edit bot channel · ${editingDraft !== undefined ? displayNameOf(editingDraft) : (modal.id ?? '')}`, `编辑机器人通道 · ${editingDraft !== undefined ? displayNameOf(editingDraft) : (modal.id ?? '')}`)}
          onClose={() => setModal(null)}
          onSubmit={() => submitChannel()}
          busy={savingId !== ''}
          modifier="sx-channel-add" // 新增/编辑恒钉同高(「弹窗高度要固定,不要上下抖动」+「编辑也要同高度,不要变低」)
        >
          {modal.mode === 'add' && (
            <div className="sx-seg" role="tablist" aria-label={t('Create method', '创建方式')}>
              <button
                type="button"
                role="tab"
                aria-selected={createMode === 'quick'}
                className={`sx-seg-item${createMode === 'quick' ? ' active' : ''}`}
                onClick={() => {
                  setCreateMode('quick');
                  setForm((f) => ({ ...f, platform: 'feishu' })); // 快速=钉飞书
                  setFormError('');
                }}
              >
                {t('Quick create', '快速创建')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={createMode === 'manual'}
                className={`sx-seg-item${createMode === 'manual' ? ' active' : ''}`}
                onClick={() => {
                  setCreateMode('manual');
                  setFormError('');
                }}
              >
                {t('Manual setup', '自主创建')}
              </button>
            </div>
          )}
          {modal.mode === 'add' && createMode === 'quick' && (
            <ChannelQuickCreate
              conn={conn}
              onCredentials={(appId, secret) => {
                // 扫码成功即自动落库+试连(「通过后直接使用」):凭证并入表单
                // 走既有保存链(自动权限检测/自动取名/测试回执全继承)
                setForm((f) => ({ ...f, appId, secret }));
                submitChannel({ appId, secret, platform: 'feishu' });
              }}
            />
          )}
          <ChannelModalForm modal={modal} form={formState} setForm={setForm} formError={formError} modelChoices={modelChoices} sunxTemplates={sunxTemplates} variant={modal.mode === 'add' && createMode === 'quick' ? 'quick' : 'full'} workspaceRows={wsRows} {...(conn.remoteHosts !== undefined ? { remoteHosts: conn.remoteHosts } : {})} {...(conn.dirpicker !== undefined && conn.createWorkspace !== undefined && conn.renameWorkspace !== undefined ? { project: { conn: { dirpicker: conn.dirpicker, createWorkspace: conn.createWorkspace, renameWorkspace: conn.renameWorkspace, ...(conn.remoteHosts !== undefined ? { remoteHosts: conn.remoteHosts } : {}), ...(conn.remoteDirpicker !== undefined ? { remoteDirpicker: conn.remoteDirpicker } : {}), ...(conn.remoteHostCreate !== undefined ? { remoteHostCreate: conn.remoteHostCreate } : {}), ...(conn.remoteHostTest !== undefined ? { remoteHostTest: conn.remoteHostTest } : {}), ...(conn.workspaceRefs !== undefined ? { workspaceRefs: conn.workspaceRefs } : {}), ...(conn.deleteWorkspace !== undefined ? { deleteWorkspace: conn.deleteWorkspace } : {}) }, refreshRows: loadWsRows } } : {})} />
        </EditorModal>
      )}
      {/* 删除确认弹窗(「弹窗确认,不是原地二次确认」):文案明示真删除
          范围(应用+相关会话记录+数据目录)不可恢复;确认=DELETE /channels/:id 真删除 */}
      {delAsk !== null && (
        <ModalShell title={t('Delete channel', '删除通道')} onClose={() => { if (savingId !== delAsk.id) setDelAsk(null); }} modifier="sx-turn-confirm">
          <form
            id="sx-channel-del-form"
            className="sx-turn-confirm-body"
            onSubmit={(e) => {
              e.preventDefault();
              confirmDelete();
            }}
          >
            <p className="sx-provider-warn" role="alert">
              {t(
                `This will permanently delete "${delAsk.name}" and ALL its chat session records and data directories. This cannot be undone.`,
                `即将删除「${delAsk.name}」以及它的全部会话记录和数据目录，此操作不可恢复。`,
              )}
            </p>
          </form>
          {/* 按钮位(「按钮离边框太远,和其他弹窗不一致」):actions 移出 body
              form 成弹窗直接子级(sx-turn-confirm-actions 同构 EditorModal 尾栏——22px 侧衬/
              全出血分隔线);提交钮经 form 属性关联上方表单,回车提交不变 */}
          <div className="sx-turn-confirm-actions">
            <button type="button" disabled={savingId === delAsk.id} onClick={() => setDelAsk(null)}>
              {t('Cancel', '取消')}
            </button>
            <button type="submit" form="sx-channel-del-form" className="sx-danger-solid" disabled={savingId === delAsk.id} aria-busy={savingId === delAsk.id}>
              <BusyContent busy={savingId === delAsk.id}>{savingId === delAsk.id ? t('Deleting...', '删除中...') : t('Delete', '删除')}</BusyContent>
            </button>
          </div>
        </ModalShell>
      )}
      {/* 权限自检弹窗:列出必开/可选权限、当前状态与缺失时的兜底表现 */}
      {permAsk !== null && (
        <ModalShell title={`${t('Permissions', '权限检查')} · ${permAsk.name}`} onClose={() => setPermAsk(null)} modifier="sx-turn-confirm">
          <div className="sx-turn-confirm-body">
            {permAsk.loading && <p>{t('Checking permissions...', '正在检测权限...')}</p>}
            {permAsk.error !== undefined && permAsk.error !== '' && <ErrorBanner text={permAsk.error} />}
            {!permAsk.loading && permAsk.error === undefined && permAsk.rows.length === 0 && (
              <p>{t('This platform has no permission probe.', '该平台暂无可检测的权限项。')}</p>
            )}
            {permAsk.rows.length > 0 && (
              <ul className="sx-perm-list">
                {permAsk.rows.map((r) => (
                  <li key={r.scope} className="sx-perm-row">
                    <div className="sx-perm-head">
                      <span className="sx-perm-label">{r.label}</span>
                      <span className={`sx-perm-chip ${r.granted === true ? 'ok' : r.granted === false ? 'miss' : 'unknown'}`}>
                        {r.granted === true
                          ? t('Granted', '已开通')
                          : r.granted === false
                            ? t('Missing', '缺失')
                            : t('Unverified', '需自行确认')}
                      </span>
                    </div>
                    <div className="sx-perm-scope">{r.scope}{r.required ? ` · ${t('Required', '必须')}` : ` · ${t('Optional', '可选')}`}</div>
                    {r.granted !== true && <div className="sx-perm-fallback">{r.fallback}</div>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="sx-turn-confirm-actions">
            <button type="button" onClick={() => setPermAsk(null)}>{t('Close', '关闭')}</button>
          </div>
        </ModalShell>
      )}
      {testToast !== null && (
        <div className={`sx-toast ${testToast.tone === 'ok' ? 'sx-toast-ok' : testToast.tone === 'warn' ? 'sx-toast-warn' : 'sx-toast-err'}`} role="status">
          {testToast.text}
        </div>
      )}
    </section>
  );
}
