import { useState } from 'react';
import { SquarePen } from 'lucide-react';
import { msg } from '../i18n';
import type { MessageKey } from '../i18n';
import { useActionError } from '../action-error';
import { SecretInput, Select } from './controls';
import { BusyContent } from './busy';
import type { RemoteHost, RemoteHostInput } from '../connection-types';

/**
 * 「添加远程主机」表单单点(remote-workspace-ssh Task 12,spec §9;Task 13 设置 pane 复用同一
 * 组件——表单语义/字段/提交链只写这一份):Name(可选,空=派生自 host @ 后段)/SSH 连接目标
 * 三字段拆分(「主机名+端口同行,用户名独立一行」,替代单行 `user@hostname`
 * 组合输入):主机(hostname/IP/~/.ssh/config 别名——别名需本机可直接解析,HostName/端口/私钥
 * 路径等配置应用不读取,请在表单如实填写)+ 端口(同行,主机宽列/端口窄列;可选,1-65535 整数,
 * 轻校验在前、服务端 400 形状门兜底)+ 用户名(独立整行,必填——典型 SSH 语义)。认证形态三值
 * (agent|key|password)/SSH key 路径(auth=key 时)/口令(密码框显隐切换,SecretInput 眼睛钮;
 * key 口令与 password 二选一按 auth 形态——同一输入框,标签/落字段随形态切换)。
 *
 * 提交组合(daemon/ssh2 契约零变,落档仍 `user@hostname` 形态):用户名非空 →
 * host=`${用户名}@${主机}`;为空(理论被用户名必填拦,防御仍组合裸主机)→ host=主机。port 仅
 * 非空入参。
 *
 * 提交链(创建模式):onCreate(input) 落定才 onTest(id)(调用序契约,测试钉死),成功行内勾态;
 * 失败(创建 409 重名/形状 400 或测试连接失败)错误行透服务端中文(opError 纪律)。
 *
 * 编辑模式(T13):initial 在场即编辑——name/port/auth/keyPath 逐字段预填;host 预填**拆分回填**
 * (splitHostField 按最后一个 @ 解析:`_USER@HOST` 形态 → 用户名/主机各回其位;无 @ → 用户名空+
 * 主机原样——兼容历史裸别名档,保存时须补用户名过必填拦);口令按形态**回显真值**(「ssh密码是可以回显的」,serve 投影直带明文;切形态回切各自回显),显隐眼睛钮随行——口令框留空=
 * patch 省参(不改,patchJson JSON.stringify 丢 undefined 字段,服务端 PATCH 缺省不动),输入非空=
 * 更新该口令。port 清空=省参(不改——服务端 PATCH 无 port 置空语义,1-65535 形状门不放行 null/0,
 * 编辑面如实「清不掉」)。提交链:onUpdate(patch) 落定即成功,不自动测试(pane 行有独立测试钮)。
 * 组件零 conn 依赖——操作面经 props 注入,DirPicker 内联卡(创建)与设置 pane(创建+编辑)各自传
 * connection 封装即可复用。表单纪律(②见下方提交点位注):切 auth 即清空 secret(口令不串
 * 形态);创建模式 auth=password 口令留空提交前行内拦(编辑模式 hasPassword=true 留空合法)。
 */

/** 创建模式 props(initial 缺省):onCreate 必选,T12 DirPicker 内联卡消费形 */
export interface RemoteHostCreateProps {
  /** 编辑模式预填(缺席=创建模式)——判别键 */
  initial?: undefined;
  /** 创建主机档案(POST /remote/hosts 封装);失败抛 Error(服务端中文透错误行) */
  onCreate: (input: RemoteHostInput) => Promise<{ ok: true; host: RemoteHost }>;
  /** 连接测试(POST /remote/hosts/:id/test 封装);在场=创建成功后自动测试;缺席=只创建 */
  onTest?: (id: string) => Promise<{ ok: true; state: 'ready' }>;
  /** 成功回抛(create+test 全落定;宿主刷新清单/收表单自决——T12 内联卡保留勾态,T13 关弹窗) */
  onCreated?: (host: RemoteHost) => void;
  /** 收起表单(可选——T12 内联卡传,T13 弹窗面传=关弹窗) */
  onCancel?: () => void;
  /** 「在会话中创建」入口(可选):传入即渲染按钮,点击先收起表单再上抛 */
  onCreateInChat?: () => void;
}

/** 编辑模式 props(initial 在场):预填+onUpdate(patch)——T13 设置 pane 编辑复用同一字段面 */
export interface RemoteHostEditProps {
  /** 编辑模式预填行(serve 投影——口令只有布尔位,永不回显) */
  initial: RemoteHost;
  /** 部分更新(PATCH /remote/hosts/:id 封装;缺省字段不动);失败抛 Error(409 重名/400 形状) */
  onUpdate: (patch: Partial<RemoteHostInput>) => Promise<{ ok: true; host: RemoteHost }>;
  /** 编辑模式不自动测试(pane 行独立测试钮)——形参留位与创建模式对齐,现无消费方 */
  onTest?: undefined;
  /** 成功回抛(与创建模式同名同形——宿主刷新清单/收弹窗) */
  onCreated?: (host: RemoteHost) => void;
  onCancel?: () => void;
  /** 「在会话中创建」入口(可选):传入即渲染按钮,点击先收起表单再上抛 */
  onCreateInChat?: () => void;
}

export type RemoteHostFormProps = RemoteHostCreateProps | RemoteHostEditProps;

/** host 档拆分单点(ProjectSelect hostOwn 同消费):按**最后一个 @** 解析 `_USER@HOST` 形态(用户名/主机各回其位;用户名段本身
 *  可含 @ 的罕见形态也正确取尾段为主机);无 @ → 用户名空+主机原样(兼容历史裸别名档) */
export function splitHostField(host: string): { user: string; hostname: string } {
  const at = host.lastIndexOf('@');
  return at === -1 ? { user: '', hostname: host } : { user: host.slice(0, at), hostname: host.slice(at + 1) };
}

/** 认证形态选项(auth 三值;标签走 remote.host.auth.* 词库)。密码置顶(「优先使用密码验证」) */
const AUTH_OPTIONS: ReadonlyArray<{ v: 'agent' | 'key' | 'password'; key: MessageKey }> = [
  { v: 'password', key: 'remote.host.auth.password' },
  { v: 'key', key: 'remote.host.auth.keyFile' },
  { v: 'agent', key: 'remote.host.auth.agentSsh' },
];

/** 「口令已设置,留空保持」占位(remote.host.hint.secretKeep;编辑模式 hasPassword/hasPassphrase 布尔驱动) */
export function RemoteHostForm(props: RemoteHostFormProps): JSX.Element {
  /** 编辑模式判别:initial 在场即编辑(props 二臂判别单点) */
  const editing = props.initial !== undefined;
  const initial = props.initial;
  const onCreate = 'onCreate' in props ? props.onCreate : undefined;
  const onUpdate = 'onUpdate' in props ? props.onUpdate : undefined;
  const onTest = props.onTest;
  const onCreated = props.onCreated;
  const onCancel = props.onCancel;
  const onCreateInChat = props.onCreateInChat;
  // 预填:编辑模式逐字段回填投影真值(port 缺省=未设,空串呈现);创建模式全空。host 档拆分回填
  // (splitHostField 按最后一个 @):`_USER@HOST` → 用户名/主机各归其位;裸别名档 → 用户名空。
  // 口令回显(「ssh密码是可以回显的」,推翻旧「凭据不回显」——单机自有工具,
  // serve 投影直接带出明文,眼睛可见;按当前形态预填对应字段,切形态回切各自回显)
  const [name, setName] = useState(initial?.name ?? '');
  const hostPrefill = splitHostField(initial?.host ?? '');
  const [hostName, setHostName] = useState(hostPrefill.hostname);
  const [userName, setUserName] = useState(hostPrefill.user);
  const [port, setPort] = useState(initial?.port !== undefined ? String(initial.port) : '');
  const [auth, setAuth] = useState<'agent' | 'key' | 'password'>(initial?.auth ?? 'password'); // 缺省密码优先
  const [keyPath, setKeyPath] = useState(initial?.keyPath ?? '');
  /** 口令(auth=password → SSH password;auth=key → key passphrase;agent 无口令不渲染)。
   *  编辑模式按形态回显真值(投影 password/keyPassphrase);切形态回切各自回显值 */
  const secretPrefill = initial?.auth === 'password' ? (initial?.password ?? '') : (initial?.keyPassphrase ?? '');
  const [secret, setSecret] = useState(secretPrefill);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const { showActionErrorFrom, actionErrorDialog } = useActionError('remote-hosts');

  /** 提交:行内校验(主机必填/用户名必填/port 形态/password 形态口令非空[编辑已设=留空合法])
   *  → 组合 host(`用户名@主机`;daemon 档仍 user@hostname 形态,契约零变)→ 组装载荷(空字段
   *  省参:创建=不落该字段;编辑=PATCH 缺省不动「空串=不改」)→ 创建模式 create→test 调用序/
   *  编辑模式单腿 update → 勾态+onCreated。Name 空=派生自组合后 host @ 后段(服务端 create 必备
   *  name,派生规则与「SSH host 形态」自洽:别名/hostname 原样,`u@h` 取 h 段) */
  const submit = (): void => {
    if (busy) return;
    const hostTrim = hostName.trim();
    if (hostTrim === '') {
      setError(msg('remote.host.error.hostRequired'));
      return;
    }
    const userTrim = userName.trim();
    if (userTrim === '') {
      setError(msg('remote.host.error.usernameRequired'));
      return;
    }
    // 提交组合:用户名非空 → `用户名@主机`;为空理论被上方必填拦,防御仍组合裸主机
    const composedHost = userTrim !== '' ? `${userTrim}@${hostTrim}` : hostTrim;
    const portTrim = port.trim();
    let portNum: number | undefined;
    if (portTrim !== '') {
      const n = Number(portTrim);
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        setError(msg('remote.host.error.portInvalid'));
        return;
      }
      portNum = n;
    }
    // T13 携带②:password 形态口令留空=拦在提交前(省参会让 create 成功而 test 必败,主机留
    // error 态);编辑模式已设口令(hasPassword)时留空合法=保持旧值
    if (auth === 'password' && secret === '' && !(initial !== undefined && initial.hasPassword)) {
      setError(msg('remote.host.error.passwordRequired'));
      return;
    }
    const nameTrim = name.trim();
    const derivedName = nameTrim !== '' ? nameTrim : (composedHost.split('@').pop() ?? composedHost);
    if (editing && onUpdate !== undefined) {
      // 编辑 patch(空串=不改裁定):name/host/auth 恒带(必填字段 trim 回写);port/keyPath/
      // 口令非空才入参——留空=省参=服务端不动;secret 只落当前形态对应字段(切形态已清空,
      // 不串字段)
      const patch: Partial<RemoteHostInput> = { name: derivedName, host: composedHost, auth };
      if (portNum !== undefined) patch.port = portNum;
      if (auth === 'key' && keyPath.trim() !== '') patch.keyPath = keyPath.trim();
      if (auth === 'password' && secret !== '') patch.password = secret;
      if (auth === 'key' && secret !== '') patch.keyPassphrase = secret;
      setBusy(true);
      setError('');
      setDone(false);
      onUpdate(patch).then(
        (updated) => {
          setBusy(false);
          setDone(true);
          onCreated?.(updated.host);
        },
        (e: unknown) => {
          setBusy(false);
          showActionErrorFrom(e);
        },
      );
      return;
    }
    if (onCreate === undefined) return; // 二臂判别兜底(类型上不可达)
    const input: RemoteHostInput = {
      name: derivedName,
      host: composedHost,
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
            // 档案已建成、测试连接失败:报错弹窗(主机不回滚——宿主清单里可见可改)
            setBusy(false);
            showActionErrorFrom(e);
          },
        );
      },
      (e: unknown) => {
        setBusy(false);
        showActionErrorFrom(e);
      },
    );
  };

  /** 「口令已设置,留空保持」占位判据:编辑模式且当前形态对应布尔位为真 */
  const secretKeep = initial !== undefined && (auth === 'password' ? initial.hasPassword : initial.hasPassphrase);

  return (
    <div className="sx-remote-host-form" aria-label={editing ? msg('remote.host.aria.editForm') : msg('remote.host.title.add')}>
      <label className="sx-remote-host-field">
        <span>{msg('common.field.device')}</span>
        <input
          aria-label={msg('common.field.device')}
          value={name}
          maxLength={60}
          placeholder={msg('remote.host.placeholder.device')}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {/* 主机+端口同行(主机宽列/端口窄列,css 网格双列) */}
      <div className="sx-remote-host-row">
        <label className="sx-remote-host-field">
          <span>{msg('remote.host.field.host')}</span>
          <input
            aria-label={msg('remote.host.field.host')}
            value={hostName}
            placeholder={msg('remote.host.placeholder.host')}
            spellCheck={false}
            onChange={(e) => setHostName(e.target.value)}
          />
        </label>
        <label className="sx-remote-host-field">
          <span>{msg('remote.host.field.port')}</span>
          <input
            aria-label={msg('remote.host.field.port')}
            value={port}
            inputMode="numeric"
            placeholder="22"
            spellCheck={false}
            onChange={(e) => setPort(e.target.value)}
          />
        </label>
      </div>
      {/* 用户名独立整行(必填——典型 SSH 语义;提交时与主机组合为 `用户名@主机` 落档) */}
      <label className="sx-remote-host-field">
        <span>{msg('remote.host.field.username')}</span>
        <input
          aria-label={msg('remote.host.field.username')}
          value={userName}
          placeholder="root"
          spellCheck={false}
          onChange={(e) => setUserName(e.target.value)}
        />
      </label>
      <div className="sx-remote-host-field">
        <span>{msg('remote.host.field.auth')}</span>
        <Select
          ariaLabel={msg('remote.host.field.auth')}
          value={auth}
          options={AUTH_OPTIONS.map((o) => ({ v: o.v, l: msg(o.key) }))}
          onChange={(v) => {
            // 切形态:口令框回切各自回显值(编辑模式两形态各有投影真值,
            // 不再互串也不清空;创建模式无投影,清空保持纯净)
            setAuth(v as 'agent' | 'key' | 'password');
            setSecret(initial?.auth === undefined ? '' : v === 'password' ? (initial?.password ?? '') : (initial?.keyPassphrase ?? ''));
          }}
        />
      </div>
      {auth === 'key' && (
        <label className="sx-remote-host-field">
          <span>{msg('remote.host.field.keyPath')}</span>
          <input
            aria-label={msg('remote.host.field.keyPath')}
            value={keyPath}
            placeholder="~/.ssh/id_ed25519"
            spellCheck={false}
            onChange={(e) => setKeyPath(e.target.value)}
          />
        </label>
      )}
      {auth === 'password' && (
        <div className="sx-remote-host-field">
          <span>{msg('remote.host.field.password')}</span>
          <SecretInput
            ariaLabel={msg('remote.host.field.password')}
            value={secret}
            placeholder={secretKeep ? msg('remote.host.hint.secretKeep') : msg('remote.host.placeholder.password')}
            onChange={setSecret}
            autoComplete="new-password"
          />
        </div>
      )}
      {auth === 'key' && (
        <div className="sx-remote-host-field">
          <span>{msg('remote.host.field.keyPassphrase')}</span>
          <SecretInput
            ariaLabel={msg('remote.host.field.keyPassphrase')}
            value={secret}
            placeholder={secretKeep ? msg('remote.host.hint.secretKeep') : msg('remote.host.placeholder.keyPassphrase')}
            onChange={setSecret}
          />
        </div>
      )}
      {error !== '' && (
        <p className="dirpicker-error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="sx-remote-host-done" role="status">
          <span aria-hidden="true">✓</span>{' '}
          <span>{editing ? msg('common.status.saved') : msg('remote.host.status.addedOk')}</span>
        </p>
      )}
      {actionErrorDialog}
      <div className="sx-remote-host-actions">
        {onCreateInChat !== undefined && (
          <button
            type="button"
            className="sx-add-button sx-create-in-chat"
            aria-label={msg('common.action.createInChat')}
            disabled={busy}
            onClick={() => {
              onCancel?.();
              onCreateInChat();
            }}
          >
            <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
            {msg('common.action.createInChat')}
          </button>
        )}
        {onCancel !== undefined && (
          <button type="button" disabled={busy} onClick={onCancel}>
            {msg('common.action.cancel')}
          </button>
        )}
        <button type="button" className="primary" disabled={busy} aria-busy={busy} onClick={submit}>
          <BusyContent busy={busy}>
            {editing
              ? busy
                ? msg('common.status.saving')
                : msg('common.action.save')
              : busy
                ? msg('remote.host.status.adding')
                : msg('remote.host.action.addAndTest')}
          </BusyContent>
        </button>
      </div>
    </div>
  );
}
