import { Loader2, Pencil, PlugZap, SquarePen } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { swrGet, swrSet } from '../swr-cache';
import { useAutoToast } from '../use-auto-toast';
import { ConfirmDeleteButton, EditorModal, EmptyState, ErrorBanner, Switch } from './components';
import { ModalField } from '../components/modal-shell';
import { SecretInput, Select } from '../components/controls';
import { JsonSourceEditor } from '../json-editor';
import { sanitizeRequestParams, VOICE_TRANSCRIBE_RESERVED_PARAM_KEYS } from '../../../src/model/request-params';
import type { SettingsView, VoiceModelEntry, VoiceModelOpInput } from '../connection-types';

/**
 * VoicePane(语音输入独立设置页):语音输入相关设置收拢单页——总开关 + 语音模型配置卡片列表。
 * **页面结构与「模型与提供方」页同构(sx-settings-complex)**:
 * 上部=标准设置页头 section.sx-settings-form.sx-settings-body(大标题 h2 + 设置行卡
 * sx-card/sx-card-head/sx-card-rows + 总开关行);下部=资源节 section.sx-providers(h3 节题 +
 * sx-res-toolbar 新增钮 + sx-rc-list 卡片:密钥点 sx-api-dot/标题/baseUrl 副行/操作簇
 * sx-rc-head-acts + sx-provider-chip 标签);弹窗 EditorModal + ModalField + SecretInput/Select/
 * JsonSourceEditor(ProvidersPane 同款共享件)。
 * **页面即全局**(STT 端点是机器级配置——GUI 语音输入恒写全局档 voiceModels):读恒省参
 * (GET /settings 仅全局),写恒 scope='global'(PUT /settings/voice-models/op 单条目操作 +
 * PUT /settings 语义键)。
 * 门禁(「不存在语音模型配置则关闭语音输入开关」):总开关 Switch 在无 enabled 条目时禁用,
 * 说明行引导先加条目;开关语义=voiceInput 语义键(putSettings 写 null=清键归缺省 off)。
 * **配置后自动兼容性测试**:add/update 成功与启用开关拨开前,自动调
 * POST /settings/voice-models/probe 做 OpenAI 标准协议断言——不兼容 → toast 提示「不兼容」并
 * 自动 setEnabled=false 禁用该模型(不启用不生效);兼容 → toast「兼容」。代码零厂商适配。
 * 弹窗探出配置详情;空态=EmptyState 文本行+新增钮(零占位)。
 * 测试锚:VoicePane.test.tsx(ProvidersPane.test 桩形态)。
 */

export interface VoicePaneConn {
  settings(root?: string): Promise<SettingsView>;
  putSettings(scope: 'project' | 'global', root: string | undefined, updates: Record<string, string | number | null>): Promise<void>;
  putVoiceModelsOp(input: VoiceModelOpInput): Promise<void>;
  /** 兼容性探测(配置后自动测试):OpenAI 标准协议断言,失败即结果 {ok:false,error} */
  probeVoiceModel(name: string): Promise<{ ok: boolean; error?: string }>;
}

interface VoiceForm {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  mode: 'batch' | 'stream';
  paramsText: string;
}

const EMPTY_FORM: VoiceForm = { name: '', baseUrl: '', apiKey: '', model: '', mode: 'stream', paramsText: '' };

/** 条目 → 弹窗表单(编辑播种;params 对象 → 格式化 JSON 文本) */
const formOf = (e: VoiceModelEntry): VoiceForm => ({
  name: e.name,
  baseUrl: e.baseUrl,
  apiKey: e.apiKey ?? '',
  model: e.model,
  mode: e.mode,
  paramsText: e.params !== undefined && Object.keys(e.params).length > 0 ? JSON.stringify(e.params, null, 2) : '',
});

interface VoicePaneProps {
  readonly conn: VoicePaneConn;
  /** config-changed tick(settings 资源——外部改动/写回信号,变化即重拉) */
  readonly refreshTick?: number;
  /** 「在会话中创建」回调(壳下发):工具栏追加对应钮;未接不渲染钮 */
  readonly onCreateInChat?: () => void;
}

export function VoicePane({ conn, refreshTick, onCreateInChat }: VoicePaneProps): JSX.Element {
  const [view, setView] = useState<SettingsView | null>(() => swrGet<SettingsView>(conn, 'settings:view:') ?? null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [voiceSwitchBusy, setVoiceSwitchBusy] = useState(false);
  const [modelToggle, setModelToggle] = useState('');
  const [modal, setModal] = useState<{ mode: 'add' | 'edit'; original?: string } | null>(null);
  const [form, setForm] = useState<VoiceForm>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  /** 测试连接在途条目名(测试连接图标 spinner;空=闲) */
  const [testing, setTesting] = useState('');
  /** 兼容性测试结果 toast(ok=兼容 / err=不兼容;3s 自隐) */
  const { toast, showToast } = useAutoToast<{ tone: 'ok' | 'err'; text: string }>();

  const load = useCallback((): void => {
    conn.settings(undefined).then(
      (v) => {
        swrSet(conn, 'settings:view:', v);
        setView(v);
        setLoadError('');
      },
      (err: unknown) => setLoadError(errText(err)),
    );
  }, [conn]);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  /** 写面收口:统一 saving 门 + 错误行内 + 成功重拉(ProvidersPane runOp 同款);
   *  返回 boolean 供调用方区分成败(自动兼容性测试只在写成功后跑) */
  const runOp = (input: Omit<VoiceModelOpInput, 'scope' | 'root'>): Promise<boolean> => {
    if (saving) return Promise.resolve(false);
    setSaving(true);
    setActionError('');
    return conn
      .putVoiceModelsOp({ ...input, scope: 'global' })
      .then(() => {
        setSaving(false);
        load();
        return true;
      })
      .catch((err: unknown) => {
        setSaving(false);
        setActionError(errText(err));
        return false;
      });
  };

  /** 配置后自动兼容性测试(「不兼容 → toast 提示并默认禁用该模型」):探测失败即 setEnabled=false
   *  落盘禁用(不生效、不进 active 解析);探测本身异常也按不兼容处理并禁用,防坏配置被启用 */
  const autoProbe = (name: string): void => {
    void conn
      .probeVoiceModel(name)
      .then((r) => {
        if (r.ok) {
          showToast({ tone: 'ok', text: t('Voice model compatible', '语音模型兼容，已启用') });
          return;
        }
        showToast({ tone: 'err', text: `${t('Voice model incompatible', '语音模型不兼容')}${r.error !== undefined ? `: ${r.error}` : ''}` });
        void runOp({ op: 'setEnabled', name, enabled: false });
      })
      .catch((err: unknown) => {
        showToast({ tone: 'err', text: `${t('Voice model incompatible', '语音模型不兼容')}: ${errText(err)}` });
        void runOp({ op: 'setEnabled', name, enabled: false });
      });
  };

  const entries = view?.voiceModels?.entries ?? [];
  const activeBatch = view?.voiceModels?.activeBatch ?? null;
  const activeStream = view?.voiceModels?.activeStream ?? null;
  /** 门禁判据:无 enabled 条目=总开关强制关(GUI Switch 禁用+提示;daemon /transcribe 与
   *  /voice-stream 双闸兜底) */
  const hasEnabled = entries.some((e) => e.enabled);
  const voiceInputOn = view?.keys.find((k) => k.key === 'voiceInput')?.value === 'on';

  const openAddModal = (): void => {
    setForm(EMPTY_FORM);
    setFormError('');
    setModal({ mode: 'add' });
  };
  const openEditModal = (e: VoiceModelEntry): void => {
    setForm(formOf(e));
    setFormError('');
    setModal({ mode: 'edit', original: e.name });
  };

  /** 弹窗保存:add|update(密钥三态——'' =清槽;表单恒携,未改动值 catalog 零变化不落盘) */
  const saveForm = (): void => {
    const name = form.name.trim();
    const baseUrl = form.baseUrl.trim();
    const model = form.model.trim();
    if (name === '') {
      setFormError(t('Name is required', '名称必填'));
      return;
    }
    if (baseUrl === '') {
      setFormError(t('Base URL is required', 'Base URL 必填'));
      return;
    }
    if (model === '') {
      setFormError(t('Model is required', '模型 id 必填'));
      return;
    }
    let params: Record<string, unknown> | undefined;
    if (form.paramsText.trim() !== '') {
      try {
        const parsed: unknown = JSON.parse(form.paramsText);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setFormError(t('Params must be a JSON object', '参数须为 JSON 对象'));
          return;
        }
        const sanitized = sanitizeRequestParams(parsed, VOICE_TRANSCRIBE_RESERVED_PARAM_KEYS);
        if (sanitized.problems.length > 0) {
          setFormError(sanitized.problems[0]!);
          return;
        }
        if (Object.keys(sanitized.params).length > 0) params = sanitized.params as Record<string, unknown>;
      } catch {
        setFormError(t('Params must be valid JSON', '参数须为合法 JSON'));
        return;
      }
    }
    const entry = {
      ...(modal?.mode === 'edit' && form.name.trim() !== modal.original ? { name } : {}),
      baseUrl,
      model,
      mode: form.mode,
      apiKey: form.apiKey,
      ...(modal?.mode === 'edit' ? { params: params ?? {} } : params !== undefined ? { params } : {}),
    };
    const op = modal?.mode === 'edit' ? 'update' : 'add';
    void runOp({ op, name: modal?.original ?? name, entry }).then((ok) => {
      if (!ok) return;
      setModal(null);
      autoProbe(name); // 配置后自动兼容性测试（改名后的新键名）
    });
  };

  /** 连接测试(行内测试连接图标,ProvidersPane 同款):daemon 侧按 OpenAI 标准协议探测 voiceModels 条目 */
  const testConnection = (name: string): void => {
    if (testing !== '') return;
    setTesting(name);
    conn
      .probeVoiceModel(name)
      .then((r) => {
        setTesting('');
        if (r.ok) {
          showToast({ tone: 'ok', text: t(`${name} connected`, `${name} 连接正常`) });
          return;
        }
        showToast({ tone: 'err', text: `${t('Voice model incompatible', '语音模型不兼容')}${r.error !== undefined ? `: ${r.error}` : ''}` });
      })
      .catch((err: unknown) => {
        setTesting('');
        showToast({ tone: 'err', text: `${name}: ${errText(err)}` });
      });
  };

  const modeLabel = (mode: VoiceModelEntry['mode']): string =>
    mode === 'stream' ? t('Streaming', '流式') : t('Batch', '批量');

  return (
    <div className="sx-settings-complex">
      {/* 上部:标准设置页头(h2 标题 + 设置行卡)——对齐「模型与提供方」页 SettingsForm 与存储页卡片 */}
      <section className="sx-settings-form sx-settings-body" aria-label="settings pane voice-input">
        <h2>{t('Voice input', '语音输入')}</h2>
        <div className="sx-card sx-settings-card">
          <div className="sx-card-head">
            <span className="sx-card-title">{t('Voice input', '语音输入')}</span>
          </div>
          <div className="sx-card-rows">
            <div className="sx-setting-row">
              <div className="sx-setting-main">
                <div className="sx-setting-title">
                  <span className="sx-setting-label">{t('Voice input switch', '语音输入总开关')}</span>
                </div>
                <p className="sx-setting-desc">
                  {!hasEnabled
                    ? t(
                        'Add and enable a voice model first',
                        '请先添加并启用语音模型',
                      )
                    : t(
                        'Show the voice button in the message box; streaming dictates live and batch transcribes the whole utterance',
                        '在输入框显示语音按钮，流式边说边出字，批量整段转写',
                      )}
                </p>
              </div>
              <div className="sx-setting-ctl">
                <Switch
                  on={voiceInputOn}
                  disabled={!hasEnabled || voiceSwitchBusy}
                  onToggle={() => {
                    if (voiceSwitchBusy) return;
                    setVoiceSwitchBusy(true);
                    void conn
                      .putSettings('global', undefined, { voiceInput: voiceInputOn ? null : 'on' })
                      .then(load)
                      .catch((err: unknown) => setActionError(errText(err)))
                      .finally(() => setVoiceSwitchBusy(false));
                  }}
                  ariaLabel={t('Voice input', '语音输入')}
                />
              </div>
            </div>
          </div>
        </div>
      </section>
      {/* 语音模型节:与「模型与提供方」页提供方节同构(h3 节题 + toolbar 新增钮 + 卡片列表) */}
      <section className="sx-providers" aria-label="voice-models">
        <h3>{t('Voice models', '语音模型')}</h3>
        <div className="sx-res-toolbar">
          <button type="button" className="sx-add-button" onClick={openAddModal}>
            {t('+ Add voice model', '+ 新增语音模型')}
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
        {entries.length === 0 ? (
          <EmptyState
            text={t(
              'No voice models yet',
              '尚未配置语音模型',
            )}
          />
        ) : (
          <ul className="sx-rc-list">
            {entries.map((e) => {
              const inUse = e.name === activeBatch || e.name === activeStream;
              return (
                <li key={e.name} className="sx-rc">
                  <div className="sx-rc-head">
                    <span
                      className={`sx-api-dot ${e.apiKeyPresent ? 'present' : 'missing'}`}
                      data-tip={e.apiKeyPresent ? t('Key configured', '已配置密钥') : t('No key configured', '未配置密钥')}
                      aria-hidden="true"
                    />
                    <span className="sx-rc-title">{e.name}</span>
                    <span className="sx-rc-subtitle">{e.baseUrl}</span>
                    <span className="sx-rc-head-acts">
                      <ConfirmDeleteButton
                        icon
                        ariaLabel={`${t('Delete', '删除')} ${e.name}`}
                        dataTip={t('Delete', '删除')}
                        disabled={saving}
                        onConfirm={() => runOp({ op: 'remove', name: e.name })}
                      />
                      <button
                        type="button"
                        className="sx-iconbtn"
                        aria-label={`${t('Test connection', '测试连接')} ${e.name}`}
                        data-tip={t('Test connection', '测试连接')}
                        disabled={testing !== '' || saving}
                        onClick={() => testConnection(e.name)}
                      >
                        {testing === e.name ? (
                          <Loader2 size={14} strokeWidth={1.75} style={{ animation: 'sx-spin 1s linear infinite' }} aria-hidden="true" />
                        ) : (
                          <PlugZap size={14} strokeWidth={1.75} aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        className="sx-iconbtn"
                        aria-label={`${t('Edit', '编辑')} ${e.name}`}
                        data-tip={t('Edit', '编辑')}
                        disabled={saving}
                        onClick={() => openEditModal(e)}
                      >
                        <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <Switch
                        on={e.enabled}
                        ariaLabel={`${t('Enable', '启用')} ${e.name}`}
                        disabled={saving || modelToggle !== ''}
                        onToggle={() => {
                          if (modelToggle !== '') return;
                          setModelToggle(e.name);
                          if (e.enabled) {
                            // 停用:直接落盘(无需测试)
                            void runOp({ op: 'setEnabled', name: e.name, enabled: false }).finally(() => setModelToggle(''));
                            return;
                          }
                          // 启用前自动兼容性测试:不兼容 → toast + 保持禁用(不落 setEnabled true)
                          void conn
                            .probeVoiceModel(e.name)
                            .then((r) => {
                              if (r.ok) {
                                return runOp({ op: 'setEnabled', name: e.name, enabled: true });
                              }
                              showToast({ tone: 'err', text: `${t('Voice model incompatible', '语音模型不兼容')}${r.error !== undefined ? `: ${r.error}` : ''}` });
                              return undefined;
                            })
                            .catch((err: unknown) => {
                              showToast({ tone: 'err', text: `${t('Voice model incompatible', '语音模型不兼容')}: ${errText(err)}` });
                            })
                            .finally(() => setModelToggle(''));
                        }}
                      />
                    </span>
                  </div>
                  <div className="sx-rc-chips">
                    <span className="sx-provider-chip">{modeLabel(e.mode)}</span>
                    <span className="sx-provider-chip">{e.model}</span>
                    {inUse && <span className="sx-provider-chip">{t('In use', '使用中')}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {(view?.voiceModels?.warnings ?? []).map((w) => (
          <p key={w} className="sx-provider-warn" role="alert">
            {w}
          </p>
        ))}
      </section>
      {modal !== null && (
        <EditorModal
          open
          title={modal.mode === 'edit' ? t('Edit voice model', '编辑语音模型') : t('Add voice model', '添加语音模型')}
          onClose={() => setModal(null)}
          onSubmit={saveForm}
          busy={saving}
        >
          <ModalField label={t('Name', '名称')}>
            <input
              className="sx-setting-input"
              aria-label={t('Name', '名称')}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Whisper"
              spellCheck={false}
            />
          </ModalField>
          <ModalField label={t('Base URL', 'Base URL')}>
            <input
              className="sx-setting-input"
              aria-label={t('Base URL', 'Base URL')}
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              spellCheck={false}
              placeholder="https://"
            />
          </ModalField>
          <ModalField
            label={t('Model ID', '模型标识')}
            hint={
              form.mode === 'stream'
                ? t('Realtime transcription model', '流式转写模型')
                : t('Batch transcription model', '批量转写模型')
            }
          >
            <input
              className="sx-setting-input"
              aria-label={t('Model ID', '模型标识')}
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
              placeholder="whisper-1"
              spellCheck={false}
            />
          </ModalField>
          <ModalField label={t('API key', 'API 密钥')}>
            <SecretInput
              ariaLabel={t('API key', 'API 密钥')}
              value={form.apiKey}
              autoComplete="new-password"
              placeholder="sk-..."
              onChange={(v) => setForm({ ...form, apiKey: v })}
            />
          </ModalField>
          <ModalField
            label={t('Mode', '模式')}
            hint={t('Streaming dictates live; batch transcribes the whole utterance', '流式边说边出字，批量整段转写')}
          >
            <Select
              ariaLabel={t('Mode', '模式')}
              value={form.mode}
              options={[
                { v: 'stream', l: t('Streaming', '流式') },
                { v: 'batch', l: t('Batch', '批量') },
              ]}
              onChange={(v) => setForm({ ...form, mode: v === 'batch' ? 'batch' : 'stream' })}
            />
          </ModalField>
          <ModalField label={t('More parameters (JSON)', '更多参数（JSON）')}>
            {/* JsonSourceEditor 共享件(「JSON 高亮+保存自动格式化」;ProvidersPane 更多参数同款) */}
            <JsonSourceEditor
              label={t('More parameters', '更多参数')}
              value={form.paramsText}
              onChange={(v) => setForm({ ...form, paramsText: v })}
              height={140}
              placeholder={'{ "language": "zh" }'}
            />
          </ModalField>
          {formError !== '' && <ErrorBanner text={formError} />}
        </EditorModal>
      )}
      {toast !== null && (
        <div className={`sx-toast ${toast.tone === 'ok' ? 'sx-toast-ok' : 'sx-toast-err'}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
