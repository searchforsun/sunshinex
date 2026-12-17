import { Mic, Pencil, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { swrGet, swrSet } from '../swr-cache';
import { useAutoToast } from '../use-auto-toast';
import { ConfirmDeleteButton, EditorModal, EmptyState, ErrorBanner, ResourceCard, Switch } from './components';
import { ModalField } from '../components/modal-shell';
import { SecretInput } from '../components/controls';
import { sanitizeRequestParams, VOICE_TRANSCRIBE_RESERVED_PARAM_KEYS } from '../../../src/model/request-params';
import type { SettingsView, VoiceModelEntry, VoiceModelOpInput } from '../connection-types';

/**
 * VoicePane(语音输入独立设置页):语音输入相关设置收拢单页——总开关 + 语音模型配置卡片列表。
 * **页面即全局**(STT 端点是机器级配置——GUI 语音输入恒写全局档 voiceModels):读恒省参
 * (GET /settings 仅全局),写恒 scope='global'(PUT /settings/voice-models/op 单条目操作 +
 * PUT /settings 语义键)。
 * 门禁(「不存在语音模型配置则关闭语音输入开关」):总开关 Switch 在无 enabled 条目时禁用,
 * 提示行引导先加条目;开关语义=voiceInput 语义键(putSettings 写 null=清键归缺省 off)。
 * **配置后自动兼容性测试**:add/update 成功与启用开关拨开前,自动调
 * POST /settings/voice-models/probe 做 OpenAI 标准协议断言——不兼容 → toast 提示「不兼容」并
 * 自动 setEnabled=false 禁用该模型(不启用不生效);兼容 → toast「兼容」。代码零厂商适配。
 * 条目卡片:名称/baseUrl 副行/mode chip(stream=流式|batch=批量)+「使用中」徽标(activeBatch/
 * activeStream 命中)/启停 Switch/删除两段确认;添加/编辑 → EditorModal 居中弹窗
 * (名称/Base URL/模型 id/API key password(编辑播种已存值,留空=清槽)/mode select/
 * params JSON textarea——前端 sanitizeRequestParams 同源预检,保留键/坏 JSON 弹窗内拦截)。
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
}

export function VoicePane({ conn, refreshTick }: VoicePaneProps): JSX.Element {
  const [view, setView] = useState<SettingsView | null>(() => swrGet<SettingsView>(conn, 'settings:view:') ?? null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [modal, setModal] = useState<{ mode: 'add' | 'edit'; original?: string } | null>(null);
  const [form, setForm] = useState<VoiceForm>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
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

  const modeLabel = (mode: VoiceModelEntry['mode']): string =>
    mode === 'stream' ? t('Streaming', '流式') : t('Batch', '批量');

  return (
    <div>
      {/* 总开关行:voiceInput 语义键(putSettings null=清键归缺省 off);无 enabled 条目=禁用+门禁提示 */}
      <div className="sx-rc-head" style={{ marginBottom: 12 }}>
        <span className="sx-rc-icon" aria-hidden="true">
          <Mic />
        </span>
        <span className="sx-rc-title">{t('Voice input switch', '语音输入总开关')}</span>
        <Switch
          on={voiceInputOn}
          disabled={!hasEnabled}
          onToggle={() => {
            void conn
              .putSettings('global', undefined, { voiceInput: voiceInputOn ? null : 'on' })
              .then(load)
              .catch((err: unknown) => setActionError(errText(err)));
          }}
          ariaLabel={t('Voice input', '语音输入')}
          title={!hasEnabled ? t('Add a voice model first — the switch stays off with none configured', '请先添加语音模型——未配置任何语音模型时开关保持关闭') : undefined}
        />
      </div>
      {!hasEnabled && (
        <p className="sx-modal-field-hint" style={{ margin: '0 0 12px' }}>
          {t(
            'No voice model configured — add one below to enable voice input (batch transcribes a whole utterance; streaming dictates live via OpenAI Realtime-compatible endpoints)',
            '尚未配置语音模型——先在下方添加才能启用语音输入（批量=整句转写；流式=边说边出字，需 OpenAI Realtime 兼容端点）',
          )}
        </p>
      )}
      <div className="sx-card-actions" style={{ marginBottom: 8 }}>
        <button
          type="button"
          onClick={() => {
            setForm(EMPTY_FORM);
            setFormError('');
            setModal({ mode: 'add' });
          }}
        >
          <Plus size={14} aria-hidden="true" /> {t('Add voice model', '添加语音模型')}
        </button>
      </div>
      {loadError !== '' && <ErrorBanner text={loadError} />}
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {entries.length === 0 ? (
        <EmptyState
          text={t(
            'No voice models yet — entries are global and feed every voice input engine (streaming and batch)',
            '还没有语音模型——条目为全局配置，供全部语音输入引擎（流式与批量）使用',
          )}
        />
      ) : (
        <ul className="sx-rc-list">
          {entries.map((e) => {
            const inUse = e.name === activeBatch || e.name === activeStream;
            return (
              <ResourceCard
                key={e.name}
                icon={<Mic />}
                title={e.name}
                subtitle={e.baseUrl}
                chips={[
                  <span key="mode">{modeLabel(e.mode)}</span>,
                  ...(inUse ? [<span key="in-use">{t('In use', '使用中')}</span>] : []),
                ]}
                enabled={e.enabled}
                onToggle={() => {
                  if (e.enabled) {
                    // 停用:直接落盘(无需测试)
                    void runOp({ op: 'setEnabled', name: e.name, enabled: false });
                    return;
                  }
                  // 启用前自动兼容性测试:不兼容 → toast + 保持禁用(不落 setEnabled true)
                  void conn
                    .probeVoiceModel(e.name)
                    .then((r) => {
                      if (r.ok) {
                        void runOp({ op: 'setEnabled', name: e.name, enabled: true });
                        return;
                      }
                      showToast({ tone: 'err', text: `${t('Voice model incompatible', '语音模型不兼容')}${r.error !== undefined ? `: ${r.error}` : ''}` });
                    })
                    .catch((err: unknown) => {
                      showToast({ tone: 'err', text: `${t('Voice model incompatible', '语音模型不兼容')}: ${errText(err)}` });
                    });
                }}
                actions={
                  <>
                    <button
                      type="button"
                      aria-label={`${t('Edit', '编辑')} ${e.name}`}
                      data-tip={t('Edit', '编辑')}
                      onClick={() => {
                        setForm(formOf(e));
                        setFormError('');
                        setModal({ mode: 'edit', original: e.name });
                      }}
                    >
                      <Pencil size={14} aria-hidden="true" />
                    </button>
                    <ConfirmDeleteButton
                      ariaLabel={`${t('Delete', '删除')} ${e.name}`}
                      dataTip={t('Delete', '删除')}
                      icon
                      onConfirm={() => {
                        void runOp({ op: 'remove', name: e.name });
                      }}
                    />
                  </>
                }
              />
            );
          })}
        </ul>
      )}
      <EditorModal
        open={modal !== null}
        title={modal?.mode === 'edit' ? t('Edit voice model', '编辑语音模型') : t('Add voice model', '添加语音模型')}
        onClose={() => setModal(null)}
        onSubmit={saveForm}
      >
        <ModalField label={t('Name', '名称')} hint={t('Unique card title for this endpoint', '本端点的唯一卡片名')}>
          <input
            className="sx-setting-input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            aria-label={t('Name', '名称')}
          />
        </ModalField>
        <ModalField label={t('Base URL', 'Base URL')} hint={t('OpenAI-compatible API base, e.g. https://api.openai.com/v1', 'OpenAI 兼容 API 地址，如 https://api.openai.com/v1')}>
          <input
            className="sx-setting-input"
            value={form.baseUrl}
            onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            aria-label={t('Base URL', 'Base URL')}
            placeholder="https://"
          />
        </ModalField>
        <ModalField
          label={t('Model id', '模型 id')}
          hint={
            form.mode === 'stream'
              ? t('Realtime transcription model (e.g. gpt-4o-mini-transcribe) on an OpenAI Realtime-compatible endpoint', '流式转写模型（如 gpt-4o-mini-transcribe），需 OpenAI Realtime 兼容端点')
              : t('Audio model on an OpenAI-compatible /audio/transcriptions endpoint (e.g. glm-asr-2512)', 'OpenAI 兼容 /audio/transcriptions 端点的音频模型（如 glm-asr-2512）')
          }
        >
          <input
            className="sx-setting-input"
            value={form.model}
            onChange={(e) => setForm({ ...form, model: e.target.value })}
            aria-label={t('Model id', '模型 id')}
          />
        </ModalField>
        <ModalField label={t('API key', 'API 密钥')} hint={t('Leave empty to clear; stored with the entry, sent by the daemon only', '留空=清除；密钥随条目存放，仅 daemon 侧出站')}>
          <SecretInput value={form.apiKey} ariaLabel={t('API key', 'API 密钥')} onChange={(v) => setForm({ ...form, apiKey: v })} />
        </ModalField>
        <ModalField label={t('Mode', '模式')} hint={t('Streaming dictates live (OpenAI Realtime); batch transcribes the whole utterance', '流式=边说边出字（OpenAI Realtime）；批量=整段上传转写')}>
          <select
            className="sx-setting-input"
            value={form.mode}
            onChange={(e) => setForm({ ...form, mode: e.target.value === 'batch' ? 'batch' : 'stream' })}
            aria-label={t('Mode', '模式')}
          >
            <option value="stream">{t('Streaming', '流式')}</option>
            <option value="batch">{t('Batch', '批量')}</option>
          </select>
        </ModalField>
        <ModalField label={t('Params (JSON)', '参数（JSON）')} hint={t('Extra request parameters; invalid JSON or reserved keys are rejected', '额外请求参数；非法 JSON 或保留键会被拒绝')}>
          <textarea
            className="sx-setting-input"
            rows={4}
            value={form.paramsText}
            onChange={(e) => setForm({ ...form, paramsText: e.target.value })}
            aria-label={t('Params (JSON)', '参数（JSON）')}
            placeholder={'{ "language": "zh" }'}
          />
        </ModalField>
        {formError !== '' && <ErrorBanner text={formError} />}
      </EditorModal>
      {toast !== null && (
        <div className={`sx-toast ${toast.tone === 'ok' ? 'sx-toast-ok' : 'sx-toast-err'}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
