import { useState } from 'react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { SecretInput, Select } from './controls';
import type { RemoteHost, RemoteHostInput } from '../connection-types';

/**
 * 「添加 SSH 连接」表单单点(remote-workspace-ssh Task 12,spec §9;Task 13 设置 pane 复用同一
 * 组件——表单语义/字段/提交链只写这一份):Name(可选,空=派生自 host @ 后段)/SSH host
 * (`user@hostname` 或 ~/.ssh/config 别名,必填)/SSH port(可选,1-65535 整数,轻校验在前、
 * 服务端 400 形状门兜底)/认证形态三值(agent|key|password)/SSH key 路径(auth=key 时)/口令
 * (密码框显隐切换,SecretInput 眼睛钮;key 口令与 password 二选一按 auth 形态——同一输入框,
 *  标签/落字段随形态切换)。提交链:onCreate(input) 落定才 onTest(id)(调用序契约,测试钉死),
 *  成功行内勾态;失败(创建 409 重名/形状 400 或测试连接失败)错误行透服务端中文(opError 纪律)。
 * 组件零 conn 依赖——操作面经 props 注入(onCreate/onTest),DirPicker 内联卡与设置 pane 各自传
 * connection 的 remoteHostCreate/remoteHostTest 即可复用。
 */

export interface RemoteHostFormProps {
  /** 创建主机档案(POST /remote/hosts 封装);失败抛 Error(服务端中文透错误行) */
  onCreate: (input: RemoteHostInput) => Promise<{ ok: true; host: RemoteHost }>;
  /** 连接测试(POST /remote/hosts/:id/test 封装);在场=创建成功后自动测试;缺席=只创建 */
  onTest?: (id: string) => Promise<{ ok: true; state: 'ready' }>;
  /** 成功回抛(create+test 全落定;宿主刷新清单/收表单自决——T12 内联卡保留勾态,T13 关弹窗) */
  onCreated?: (host: RemoteHost) => void;
  /** 收起表单(可选——T12 内联卡传,T13 弹窗面可不传) */
  onCancel?: () => void;
}

/** 认证形态选项(auth 三值;标签双语) */
const AUTH_OPTIONS: ReadonlyArray<{ v: 'agent' | 'key' | 'password'; en: string; zh: string }> = [
  { v: 'agent', en: 'Agent (ssh-agent)', zh: '代理(ssh-agent)' },
  { v: 'key', en: 'Key file', zh: '密钥文件' },
  { v: 'password', en: 'Password', zh: '密码' },
];

export function RemoteHostForm({ onCreate, onTest, onCreated, onCancel }: RemoteHostFormProps): JSX.Element {
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [auth, setAuth] = useState<'agent' | 'key' | 'password'>('agent');
  const [keyPath, setKeyPath] = useState('');
  /** 口令(auth=password → SSH password;auth=key → key passphrase;agent 无口令不渲染) */
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  /** 提交:行内校验(host 必填/port 形态)→ 组装载荷(空字段省参,语义同 PATCH 空串=不动)→
   *  create→test 调用序 → 勾态+onCreated。Name 空=派生自 host @ 后段(服务端 create 必备 name,
   *  派生规则与「SSH host 形态」自洽:别名/hostname 原样,`u@h` 取 h 段) */
  const submit = (): void => {
    if (busy) return;
    const hostTrim = host.trim();
    if (hostTrim === '') {
      setError(t('SSH host is required', 'SSH 主机必填'));
      return;
    }
    const portTrim = port.trim();
    let portNum: number | undefined;
    if (portTrim !== '') {
      const n = Number(portTrim);
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        setError(t('Port must be an integer between 1 and 65535', '端口必须是 1-65535 的整数'));
        return;
      }
      portNum = n;
    }
    const nameTrim = name.trim();
    const input: RemoteHostInput = {
      name: nameTrim !== '' ? nameTrim : (hostTrim.split('@').pop() ?? hostTrim),
      host: hostTrim,
      auth,
      ...(portNum !== undefined ? { port: portNum } : {}),
      ...(auth === 'key' && keyPath.trim() !== '' ? { keyPath: keyPath.trim() } : {}),
      ...(auth === 'password' && secret !== '' ? { password: secret } : {}),
      ...(auth === 'key' && secret !== '' ? { keyPassphrase: secret } : {}),
    };
    setBusy(true);
    setError('');
    setDone(false);
    onCreate(input).then(
      (created) => {
        const afterTest = onTest !== undefined ? onTest(created.host.id) : Promise.resolve({ ok: true as const, state: 'ready' as const });
        afterTest.then(
          () => {
            setBusy(false);
            setDone(true);
            onCreated?.(created.host);
          },
          (e: unknown) => {
            // 档案已建成、测试连接失败:错误行透服务端归一化中文(主机不回滚——宿主清单里可见可改)
            setBusy(false);
            setError(errText(e));
          },
        );
      },
      (e: unknown) => {
        setBusy(false);
        setError(errText(e));
      },
    );
  };

  return (
    <div className="sx-remote-host-form" aria-label={t('Add SSH connection', '添加 SSH 连接')}>
      <label className="sx-remote-host-field">
        <span>{t('Name (optional)', '名称(可选)')}</span>
        <input
          aria-label={t('Name (optional)', '名称(可选)')}
          value={name}
          maxLength={80}
          placeholder={t('e.g. Office server', '如:办公室服务器')}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="sx-remote-host-field">
        <span>{t('SSH host', 'SSH 主机')}</span>
        <input
          aria-label={t('SSH host', 'SSH 主机')}
          value={host}
          placeholder="user@hostname"
          spellCheck={false}
          onChange={(e) => setHost(e.target.value)}
        />
      </label>
      <label className="sx-remote-host-field">
        <span>{t('SSH port (optional)', 'SSH 端口(可选)')}</span>
        <input
          aria-label={t('SSH port (optional)', 'SSH 端口(可选)')}
          value={port}
          inputMode="numeric"
          placeholder="22"
          spellCheck={false}
          onChange={(e) => setPort(e.target.value)}
        />
      </label>
      <div className="sx-remote-host-field">
        <span>{t('Authentication', '认证方式')}</span>
        <Select
          ariaLabel={t('Authentication', '认证方式')}
          value={auth}
          options={AUTH_OPTIONS.map((o) => ({ v: o.v, l: t(o.en, o.zh) }))}
          onChange={(v) => setAuth(v as 'agent' | 'key' | 'password')}
        />
      </div>
      {auth === 'key' && (
        <label className="sx-remote-host-field">
          <span>{t('SSH key path (optional)', 'SSH 私钥路径(可选)')}</span>
          <input
            aria-label={t('SSH key path (optional)', 'SSH 私钥路径(可选)')}
            value={keyPath}
            placeholder="~/.ssh/id_ed25519"
            spellCheck={false}
            onChange={(e) => setKeyPath(e.target.value)}
          />
        </label>
      )}
      {auth === 'password' && (
        <div className="sx-remote-host-field">
          <span>{t('SSH password', 'SSH 密码')}</span>
          <SecretInput ariaLabel={t('SSH password', 'SSH 密码')} value={secret} onChange={setSecret} autoComplete="new-password" />
        </div>
      )}
      {auth === 'key' && (
        <div className="sx-remote-host-field">
          <span>{t('Key passphrase (optional)', '密钥口令(可选)')}</span>
          <SecretInput ariaLabel={t('Key passphrase (optional)', '密钥口令(可选)')} value={secret} onChange={setSecret} />
        </div>
      )}
      {error !== '' && (
        <p className="dirpicker-error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="sx-remote-host-done" role="status">
          <span aria-hidden="true">✓</span> <span>{t('Added — connection OK', '已添加——连接正常')}</span>
        </p>
      )}
      <div className="sx-remote-host-actions">
        {onCancel !== undefined && (
          <button type="button" disabled={busy} onClick={onCancel}>
            {t('Cancel', '取消')}
          </button>
        )}
        <button type="button" className="primary" disabled={busy} onClick={submit}>
          {busy ? t('Adding…', '添加中…') : t('Add and test', '添加并测试')}
        </button>
      </div>
    </div>
  );
}
