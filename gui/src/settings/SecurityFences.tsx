import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { Select } from '../components/controls';
import type { SelectOption } from '../components/controls';
import { Switch } from './components';
import { KEY_DESCRIPTIONS } from './SettingsForm';
import type { SettingsKeyRow, SettingsView } from '../connection';

/**
 * 安全围栏卡（权限页内）：读取审批 / 命令沙箱 / 隔离方式 / 网络策略。
 * 只渲染当前操作系统真实生效的控件：无原生隔离后端（Windows）时整行隐藏命令沙箱与隔离方式；
 * 隔离方式选项由 GET /settings isolation.available 按实际系统过滤（Linux 含 Landlock / macOS 含 Seatbelt /
 * 容器非可选后端），选项描述统一用「」标出所选项名称。读取审批与网络策略全平台生效。
 */
const FENCE_KEYS = ['readFence', 'sandbox', 'isolation', 'networkPolicy'] as const;
type FenceKey = (typeof FENCE_KEYS)[number];

export interface SecurityFencesConn {
  putSettings(scope: 'project' | 'global', root: string | undefined, updates: Record<string, string | number | null>): Promise<void>;
}

interface SecurityFencesProps {
  readonly conn: SecurityFencesConn;
  /** '' = 全局；项目 root = 项目级（与权限页目标选择器同锚） */
  readonly root: string;
  readonly view: SettingsView;
  /** 保存成功后通知父级重拉（权限页 settings 视图单点） */
  readonly onReload?: () => void;
}

interface IsolationChoice {
  readonly v: string;
  readonly en: string;
  readonly zh: string;
  readonly descEn: string;
  readonly descZh: string;
}

const ISOLATION_CHOICES: Readonly<Record<string, IsolationChoice>> = {
  auto: {
    v: 'auto',
    en: 'Auto',
    zh: '自动',
    descEn: '',
    descZh: '',
  },
  landlock: {
    v: 'landlock',
    en: 'Landlock',
    zh: 'Landlock',
    descEn: 'Limit file writes with the Linux kernel',
    descZh: '用 Linux 内核限制文件写入',
  },
  seatbelt: {
    v: 'seatbelt',
    en: 'Seatbelt',
    zh: 'Seatbelt',
    descEn: 'Limit file writes with the macOS system',
    descZh: '用 macOS 系统限制文件写入',
  },
  host: {
    v: 'host',
    en: 'No isolation',
    zh: '不使用隔离',
    descEn: 'Do not limit where commands write',
    descZh: '不限制命令写入位置',
  },
};

const EFFECTIVE_LABEL: Readonly<Record<string, { en: string; zh: string }>> = {
  landlock: { en: 'Landlock', zh: 'Landlock' },
  seatbelt: { en: 'Seatbelt', zh: 'Seatbelt' },
  container: { en: 'Container', zh: '容器环境' },
  host: { en: 'No isolation', zh: '不使用隔离' },
};

function fenceRowsOf(view: SettingsView): Record<string, SettingsKeyRow> {
  const out: Record<string, SettingsKeyRow> = {};
  for (const key of FENCE_KEYS) {
    const row = view.keys.find((k) => k.key === key);
    if (row !== undefined) out[key] = row;
  }
  return out;
}

/** 隔离方式选项：按当前系统能力面过滤；当前配置值不在可用集时前插并标注不可用 */
export function isolationOptionsForView(view: SettingsView, value: string): SelectOption[] {
  const isolation = view.isolation;
  const ids = isolation !== undefined ? isolation.available : ['auto', 'landlock', 'seatbelt', 'host'];
  const options: SelectOption[] = [];
  for (const id of ids) {
    const choice = ISOLATION_CHOICES[id];
    if (choice === undefined) continue;
    if (id === 'auto') {
      if (isolation !== undefined) {
        const eff = EFFECTIVE_LABEL[isolation.effective] ?? EFFECTIVE_LABEL['host']!;
        options.push({ v: id, l: t(choice.en, choice.zh), desc: t(`Current: 「${eff.en}」`, `当前：「${eff.zh}」`) });
      } else {
        options.push({ v: id, l: t(choice.en, choice.zh) });
      }
      continue;
    }
    options.push({ v: id, l: t(choice.en, choice.zh), desc: t(choice.descEn, choice.descZh) });
  }
  if (value !== '' && !options.some((o) => o.v === value)) {
    options.unshift({ v: value, l: t(`${value} (unavailable)`, `${value}（不可用）`) });
  }
  return options;
}

export function SecurityFences({ conn, root, view, onReload }: SecurityFencesProps): JSX.Element | null {
  const [rows, setRows] = useState<Record<string, SettingsKeyRow>>(() => fenceRowsOf(view));
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setRows(fenceRowsOf(view));
  }, [view]);

  const isolation = view.isolation;
  const hasNativeFence = isolation === undefined || isolation.available.some((v) => v === 'landlock' || v === 'seatbelt');
  if (FENCE_KEYS.every((key) => rows[key] === undefined)) return null;

  const persist = (key: FenceKey, value: string): void => {
    const row = rows[key];
    if (row === undefined || row.envOverride || saving !== '') return;
    const previous = rows;
    setRows((cur) => ({ ...cur, [key]: { ...row, value } }));
    setSaving(key);
    setError('');
    const scope = root === '' ? 'global' : 'project';
    const targetRoot = root === '' ? undefined : root;
    conn.putSettings(scope, targetRoot, { [key]: value }).then(
      () => {
        setSaving('');
        onReload?.();
      },
      (err: unknown) => {
        setRows(previous);
        setSaving('');
        setError(errText(err));
      },
    );
  };

  const sandboxOn = (rows.sandbox?.value ?? '') === 'on';
  const visibleKeys = FENCE_KEYS.filter((key) => {
    if (rows[key] === undefined) return false;
    if ((key === 'sandbox' || key === 'isolation') && !hasNativeFence) return false;
    return true;
  });
  if (visibleKeys.length === 0) return null;

  const renderControl = (key: FenceKey): JSX.Element => {
    const row = rows[key]!;
    const disabled = row.envOverride || saving === key;
    const envTitle = row.envOverride ? t('Overridden by env — read-only', 'env 覆盖中，改文件不生效') : undefined;
    if (key === 'isolation') {
      const lockedBySandbox = !sandboxOn;
      const value = row.value ?? '';
      return (
        <Select
          ariaLabel={key}
          value={value}
          options={isolationOptionsForView(view, value)}
          disabled={disabled || lockedBySandbox}
          title={row.envOverride ? envTitle : lockedBySandbox ? t('Turn on 「Command sandbox」 first', '先开启「命令沙箱」') : undefined}
          onChange={(v) => persist(key, v)}
        />
      );
    }
    const on = (row.value ?? '') === 'on';
    return (
      <Switch
        on={on}
        onToggle={() => persist(key, on ? 'off' : 'on')}
        ariaLabel={key}
        disabled={disabled}
        title={envTitle}
      />
    );
  };

  return (
    <>
      {error !== '' && <p className="home-error" role="alert">{error}</p>}
      <div className="sx-card sx-settings-card" aria-label={t('Safety fences', '安全围栏')}>
        <div className="sx-card-head">
          <span className="sx-card-title">{t('Safety fences', '安全围栏')}</span>
        </div>
        <div className="sx-card-rows">
          <div className="sx-setting-row">
            <div className="sx-setting-main">
              <div className="sx-setting-title">
                <span className="sx-setting-label">{t('Applies to', '生效范围')}</span>
              </div>
              <p className="sx-setting-desc">
                {t(
                  'Applies in 「Read-only」, 「Workspace edits」 and 「Full access」; 「Network policy」 does not apply in 「Full access」.',
                  '对「只读模式」「工作区编辑」「完全访问」均生效；「网络策略」在「完全访问」下不生效。',
                )}
              </p>
            </div>
          </div>
          {visibleKeys.map((key) => {
          const desc = KEY_DESCRIPTIONS[key]!;
          return (
            <div key={key} className="sx-setting-row" data-setting-key={key}>
              <div className="sx-setting-main">
                <div className="sx-setting-title">
                  <span className="sx-setting-label" data-tip={key}>{t(desc.label.en, desc.label.zh)}</span>
                </div>
                <p className="sx-setting-desc">{t(desc.en, desc.zh)}</p>
              </div>
              <div className="sx-setting-ctl">{renderControl(key)}</div>
            </div>
          );
        })}
        </div>
      </div>
    </>
  );
}
