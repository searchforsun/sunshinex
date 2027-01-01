import { useEffect, useState } from 'react';
import { describe, msg } from '../i18n';
import type { MessageKey } from '../i18n';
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
  readonly label: MessageKey;
  readonly desc: MessageKey | undefined;
}

const ISOLATION_CHOICES: Readonly<Record<string, IsolationChoice>> = {
  auto: {
    v: 'auto',
    label: 'settings.securityFences.isolation.auto',
    desc: undefined,
  },
  landlock: {
    v: 'landlock',
    label: 'settings.securityFences.isolation.landlock',
    desc: 'settings.securityFences.isolation.landlockDesc',
  },
  seatbelt: {
    v: 'seatbelt',
    label: 'settings.securityFences.isolation.seatbelt',
    desc: 'settings.securityFences.isolation.seatbeltDesc',
  },
  host: {
    v: 'host',
    label: 'settings.securityFences.isolation.host',
    desc: 'settings.securityFences.isolation.hostDesc',
  },
};

const EFFECTIVE_LABEL: Readonly<Record<string, MessageKey>> = {
  landlock: 'settings.securityFences.isolation.landlock',
  seatbelt: 'settings.securityFences.isolation.seatbelt',
  container: 'settings.securityFences.isolation.container',
  host: 'settings.securityFences.isolation.host',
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
        options.push({ v: id, l: msg(choice.label), desc: msg('settings.securityFences.current', { name: msg(eff) }) });
      } else {
        options.push({ v: id, l: msg(choice.label) });
      }
      continue;
    }
    options.push({
      v: id,
      l: msg(choice.label),
      ...(choice.desc !== undefined ? { desc: msg(choice.desc) } : {}),
    });
  }
  if (value !== '' && !options.some((o) => o.v === value)) {
    options.unshift({ v: value, l: msg('settings.securityFences.unavailable', { value }) });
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
    const envTitle = row.envOverride ? msg('settings.securityFences.envOverride') : undefined;
    if (key === 'isolation') {
      const lockedBySandbox = !sandboxOn;
      const value = row.value ?? '';
      return (
        <Select
          ariaLabel={key}
          value={value}
          options={isolationOptionsForView(view, value)}
          disabled={disabled || lockedBySandbox}
          title={row.envOverride ? envTitle : lockedBySandbox ? msg('settings.securityFences.isolationLocked') : undefined}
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
      <div className="sx-card sx-settings-card" aria-label={msg('settings.group.safetyFences')}>
        <div className="sx-card-head">
          <span className="sx-card-title">{msg('settings.group.safetyFences')}</span>
          <p className="sx-card-desc">
            {msg('settings.securityFences.applies')}
          </p>
        </div>
        <div className="sx-card-rows">
          {visibleKeys.map((key) => {
          const desc = KEY_DESCRIPTIONS[key]!;
          return (
            <div key={key} className="sx-setting-row" data-setting-key={key}>
              <div className="sx-setting-main">
                <div className="sx-setting-title">
                  <span className="sx-setting-label" data-tip={key}>{msg(desc)}</span>
                </div>
                <p className="sx-setting-desc">{describe(desc) ?? ''}</p>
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
