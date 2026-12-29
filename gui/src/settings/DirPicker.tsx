import { useCallback, useEffect, useState } from 'react';
import type { DirPickerResp, RemoteHost, RemoteHostInput } from '../connection';
import { t } from '../i18n';
import { remoteRootOf } from '../root-scheme';
import { RemoteHostForm } from '../components/remote-host-form';
import { ModalShell } from '../components/modal-shell';
import { openCreateInChat } from './create-in-chat-bus';

/**
 * 服务端目录选择器(G3.5 首页会话创建入口)——两段式统一弹窗(remote-workspace-ssh Task 12,
 * spec §9;「先选计算机、再选目录」,候选「下拉内二级菜单」落选留档):
 * 第一屏源选择 = 计算机列表——「💻 此电脑」(进第二屏本地浏览,现行交互逐字保留)+ 各 enabled
 * 远程主机行(名称主行 / `user@host:port` 副行 / 状态点 ●已连接 ○未连接 ⨯错误,state/lastError
 * 驱动)+「＋ 添加远程主机...」ModalShell 弹窗展开 RemoteHostForm(gui/src/settings 单点表单件,Task 13 起;改正经弹窗退役内联贴边卡)
 * 设置 pane 复用;提交即 remoteHostCreate+remoteHostTest,成功行内勾态,失败透服务端中文);
 * 第二屏 = 选定计算机的目录浏览(远程走 remoteDirpicker 通道枚举,本地复用现行 dirpicker 数据源
 * 与现行逐级/前往/自定义路径交互),头含 ← 返回(回源选择)。
 *
 * / 自定义绝对路径输入(「前往」经服务端校验存在性)/ 确认回抛所选路径。组件自持浏览态,
 * props 仅 {conn, onConfirm, onCancel}——可独立桩测;遮罩层归调用方。
 * 确认取值裁定:自定义输入非空优先(不经服务端校验,由 newSession 的 daemon 400 面兜底),
 * 否则取当前浏览路径(已经 dirpicker 校验在场);**远程源回抛 `ssh://<hostId>/<path>` URI**
 * (gui/src/root-scheme 镜像 remoteRootOf 拼装,禁手拼——daemon 注册/建会话全链同形态)。
 * G6 mode 面(权限档改名对齐):确认面板增「工作区编辑」checkbox(缺省不勾)——勾选即 onConfirm
 * 第二参 mode='acceptEdits'(工作区编辑会话的 UI 入口),不勾回 'full-access'(serve 缺省档)。
 *
 * 向后兼容裁定(纯本地无感):conn 缺远程面(remoteHosts/remoteDirpicker 任一缺席)=第一屏坍缩,
 * 直入第二屏本地浏览——现行行为逐字节零变化(既有消费点测试/交互锚全绿不动);记忆 IO(last-src/
 * 路径)仅在远程面在场时发生。localStorage 记忆:`sunshinex.dirpicker.last-src`(上次源,重挂
 * 直入第二屏;失效主机 id 回源选择不劫持)+ `sunshinex.dirpicker.last-path.<hostId>`(远程源
 * 上次浏览路径,重挂续航)。**本地路径不记忆**(此电脑「行为零变化」裁定优先——起径恒 daemon
 * 缺省 home,逐级/前往/确认交互原样)。
 */

export interface DirPickerConn {
  dirpicker(path?: string): Promise<DirPickerResp>;
  /** 远程主机清单(enabled 过滤在组件面做):缺席=纯本地无感(向后兼容锚) */
  remoteHosts?(): Promise<RemoteHost[]>;
  /** 远程目录浏览(spec §8 通道 readdir 面):与 remoteHosts 同时在场才出远程源行 */
  remoteDirpicker?(host: string, path?: string): Promise<DirPickerResp>;
  /** 添加远程主机表单写面(缺席=「＋ 添加远程主机...」入口不渲染,清单只读降级) */
  remoteHostCreate?(input: RemoteHostInput): Promise<{ ok: true; host: RemoteHost }>;
  /** 连接测试(缺席=表单只创建不测试) */
  remoteHostTest?(id: string): Promise<{ ok: true; state: 'ready' }>;
}

interface DirPickerProps {
  conn: DirPickerConn;
  /** 确认:回抛所选目录(本地=绝对路径 / 远程=ssh:// URI)+ 审批勾选态(G6 mode 面) */
  onConfirm: (path: string, mode: 'acceptEdits' | 'full-access') => void;
  onCancel: () => void;
  /** G14.51 工作区登记复用(欢迎页浏览/侧栏添加工作区):审批模式另有选择器,藏 G6 勾选 */
  showManual?: boolean;
}

/** 记忆键单点(last-src=上次源 'local'|hostId;last-path.<hostId>=远程源上次浏览路径) */
const LAST_SRC_KEY = 'sunshinex.dirpicker.last-src';
const lastPathKey = (src: string): string => `sunshinex.dirpicker.last-path.${src}`;
/** localStorage 读写收口(隐私模式抛错吞掉——记忆是增强非依赖) */
function readLS(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLS(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 隐私模式忽略 */
  }
}

export function DirPicker({ conn, onConfirm, onCancel, showManual = true }: DirPickerProps): JSX.Element {
  /** 远程能力(conn 可选面双成员同时在场才出远程源——部分注入桩的降级守卫) */
  const remoteCapable = conn.remoteHosts !== undefined && conn.remoteDirpicker !== undefined;
  const [stage, setStage] = useState<'source' | 'browse'>('source');
  /** 当前源:'local' | 主机 id */
  const [source, setSource] = useState<string>('local');
  /** enabled 主机行(null=清单拉取中);hostError=清单拉取失败(降级仅此电脑+错误行) */
  const [hosts, setHosts] = useState<RemoteHost[] | null>(null);
  const [hostError, setHostError] = useState('');
  /** 「＋ 添加远程主机...」内联表单展开态 */
  const [showAdd, setShowAdd] = useState(false);
  // ---- 第二屏浏览态(现行字段原样) ----
  const [current, setCurrent] = useState<DirPickerResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [custom, setCustom] = useState('');
  /** G6 mode 勾选(缺省不勾):工作区编辑会话的 UI 开关 */
  const [acceptEdits, setAcceptEdits] = useState(false);

  /** 取数单点:本地走 dirpicker,远程走 remoteDirpicker(响应同形 DirPickerResp);远程每次
   *  成功落定写路径记忆(本地不写——行为零变化裁定,见头注) */
  const load = useCallback(
    (src: string, path?: string): void => {
      setLoading(true);
      setError('');
      const p = src === 'local' || conn.remoteDirpicker === undefined ? conn.dirpicker(path) : conn.remoteDirpicker(src, path);
      p.then(
        (resp) => {
          setCurrent(resp);
          setLoading(false);
          if (src !== 'local') writeLS(lastPathKey(src), resp.path);
        },
        (err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        },
      );
    },
    [conn],
  );

  /** 进源单点(源选择行/last-src 直入跳转共用):写源记忆+切第二屏+首载(远程=记忆路径续航,
   *  本地=daemon 缺省 home——行为零变化) */
  const enterSource = useCallback(
    (src: string, path?: string): void => {
      writeLS(LAST_SRC_KEY, src);
      setSource(src);
      setStage('browse');
      setCustom('');
      setError('');
      load(src, path);
    },
    [load],
  );

  /** 挂载装配:无远程面=直入本地浏览(纯本地无感,零记忆 IO——向后兼容锚);有远程面=拉清单
   *  (enabled 过滤)+ last-src 有效即直入第二屏(上次源直入裁定),失效/无记忆停留源选择 */
  useEffect(() => {
    if (!remoteCapable) {
      setSource('local');
      setStage('browse');
      load('local');
      return;
    }
    let alive = true;
    conn.remoteHosts!().then(
      (list) => {
        if (!alive) return;
        const enabled = list.filter((h) => h.enabled);
        setHosts(enabled);
        const last = readLS(LAST_SRC_KEY);
        if (last === 'local') enterSource('local');
        else if (last !== null && enabled.some((h) => h.id === last)) {
          enterSource(last, readLS(lastPathKey(last)) ?? undefined);
        }
      },
      () => {
        if (alive) setHostError(t('Failed to load remote hosts', '远程主机清单读取失败'));
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remoteCapable 由 conn 派生;装配仅挂载跑一次
  }, [conn, load, enterSource]);

  /** 主机清单静默回源(添加连接成功后新行即时出列;失败保旧清单) */
  const refreshHosts = useCallback((): void => {
    if (conn.remoteHosts === undefined) return;
    conn.remoteHosts().then(
      (list) => setHosts(list.filter((h) => h.enabled)),
      () => undefined,
    );
  }, [conn]);

  /** ← 返回源选择:清浏览态+收添加卡(重进同源时由记忆/缺省重载) */
  const backToSource = useCallback((): void => {
    setStage('source');
    setCurrent(null);
    setCustom('');
    setError('');
    setShowAdd(false);
  }, []);

  /** 确认:自定义输入非空优先(路径分隔符/存在性由服务端 newSession 校验兜底)+ 审批勾选态;
   *  远程源拼 `ssh://` URI(root-scheme 镜像单点,禁手拼) */
  const confirm = (): void => {
    const typed = custom.trim();
    const chosen = typed !== '' ? typed : (current?.path ?? '');
    onConfirm(source === 'local' ? chosen : remoteRootOf(source, chosen), acceptEdits ? 'acceptEdits' : 'full-access');
  };

  const atRoot = current !== null && current.parent === current.path;
  const canConfirm = current !== null || custom.trim() !== '';

  // ---- 源选择屏(第一屏) ----
  if (stage === 'source') {
    return (
      <div className="dirpicker" role="dialog" aria-label="choose directory">
        <header className="dirpicker-head">
          <span>{t('Choose a computer', '选择计算机')}</span>
          <button type="button" aria-label="close picker" onClick={onCancel}>
            ✕
          </button>
        </header>
        <ul className="dirpicker-list dirpicker-src" aria-label="computer list">
          <li>
            {/* 此电脑行:进现行本地浏览(交互零变化);图标 aria-hidden 保可及名=「此电脑」 */}
            <button type="button" className="dp-src-row" onClick={() => enterSource('local')}>
              <span className="dp-src-icon" aria-hidden="true">💻</span>
              <span className="dp-src-main">{t('This PC', '此电脑')}</span>
            </button>
          </li>
          {(hosts ?? []).map((h) => {
            const dot = h.state === 'ready' ? '●' : h.state === 'error' ? '⨯' : '○';
            const dotCls = h.state === 'ready' ? 'is-ready' : h.state === 'error' ? 'is-error' : 'is-idle';
            return (
              <li key={h.id}>
                {/* 主机行:名称主行+`user@host:port` 副行+状态点(state/lastError 池观测投影);
                    lastError 随 title 悬浮(错误行主因) */}
                <button
                  type="button"
                  className="dp-src-row"
                  title={h.lastError}
                  onClick={() => enterSource(h.id, readLS(lastPathKey(h.id)) ?? undefined)}
                >
                  <span className={`dp-src-dot ${dotCls}`} aria-hidden="true">
                    {dot}
                  </span>
                  <span className="dp-src-main">{h.name}</span>
                  <span className="dp-src-sub">{`${h.host}${h.port !== undefined ? `:${h.port}` : ''}`}</span>
                </button>
              </li>
            );
          })}
          {hosts === null && hostError === '' && <li className="dir-empty">{t('Loading...', '加载中...')}</li>}
        </ul>
        {hostError !== '' && (
          <p className="dirpicker-error" role="alert">
            {hostError}
          </p>
        )}
        {/* 「＋ 添加远程主机...」→ ModalShell 正经弹窗(遵循仓库既有弹窗
            样式,内联贴边卡退役;与设置页 pane 同款 ModalShell+RemoteHostForm 组合,portal 脱离
            本遮罩层)。成功即关弹窗+清单回源+直接进入该主机远程目录浏览(添加工作区同款顺滑流);
            清单拉取失败降级不渲染(防误操作);缺 remoteHostCreate=入口不渲染(只读桩降级) */}
        {conn.remoteHostCreate !== undefined && hostError === '' && (
          showAdd ? (
            <ModalShell
              title={t('Add remote host', '添加远程主机')}
              portal
              backdropClose={false}
              onClose={() => setShowAdd(false)}
            >
              <RemoteHostForm
                onCreate={conn.remoteHostCreate}
                {...(conn.remoteHostTest !== undefined ? { onTest: conn.remoteHostTest } : {})}
                onCreateInChat={() => {
                  onCancel();
                  openCreateInChat('remote-hosts');
                }}
                onCreated={(h: RemoteHost) => {
                  refreshHosts();
                  setShowAdd(false);
                  enterSource(h.id);
                }}
                onCancel={() => setShowAdd(false)}
              />
            </ModalShell>
          ) : (
            <button type="button" className="dp-src-row dp-add-row" onClick={() => setShowAdd(true)}>
              <span className="dp-src-icon" aria-hidden="true">＋</span>
              <span className="dp-src-main">{t('Add remote host...', '添加远程主机...')}</span>
            </button>
          )
        )}
        <footer className="dirpicker-foot">
          <button type="button" onClick={onCancel}>
            {t('Cancel', '取消')}
          </button>
        </footer>
      </div>
    );
  }

  // ---- 目录浏览屏(第二屏;本地分支=现行 JSX 逐字保留) ----
  return (
    <div className="dirpicker" role="dialog" aria-label="choose directory">
      <header className="dirpicker-head">
        {remoteCapable && (
          <button type="button" className="dp-back" aria-label={t('Back to computers', '返回计算机列表')} onClick={backToSource}>
            ←
          </button>
        )}
        <span>{t('Choose a workspace directory', '选择工作区目录')}</span>
        <button type="button" aria-label="close picker" onClick={onCancel}>
          ✕
        </button>
      </header>
      <div className="dirpicker-path" aria-label="current path">
        {current?.path ?? (loading ? t('Loading...', '加载中...') : '')}
      </div>
      {error !== '' && (
        <p className="dirpicker-error" role="alert">
          {error}
        </p>
      )}
      <ul className="dirpicker-list" aria-label="directory listing">
        {current !== null && (
          <li>
            <button type="button" className="dir-parent" disabled={atRoot} onClick={() => load(source, current.parent)}>
              {t('↑ Up', '↑ 上级')}
            </button>
          </li>
        )}
        {current?.dirs.map((d) => (
          <li key={d}>
            <button
              type="button"
              className="dir-entry"
              disabled={loading}
              onClick={() => load(source, current.path === '' ? d : `${current.path}/${d}`)}
            >
              {d}
            </button>
          </li>
        ))}
        {current !== null && current.dirs.length === 0 && <li className="dir-empty">{t('No subdirectories', '无子目录')}</li>}
      </ul>
      <div className="dirpicker-custom">
        <input
          aria-label="custom path"
          value={custom}
          placeholder={t('or type an absolute path', '或输入绝对路径')}
          onChange={(e) => setCustom(e.target.value)}
        />
        <button
          type="button"
          disabled={custom.trim() === ''}
          onClick={() => {
            const typed = custom.trim();
            if (typed !== '') load(source, typed);
          }}
        >
          {t('Go', '前往')}
        </button>
      </div>
      {showManual && (
        <div className="dirpicker-mode">
          <label className="mode-option">
            <input
              type="checkbox"
              checked={acceptEdits}
              onChange={(e) => setAcceptEdits(e.target.checked)}
            />
            <span>{t('Workspace edits', '工作区编辑')}</span>
          </label>
          <p className="mode-hint">{t('Workspace-edit session: approvals/questions wait for a human decision', '工作区编辑会话：审批/问询挂起等待人工裁决')}</p>
        </div>
      )}
      <footer className="dirpicker-foot">
        <button type="button" onClick={onCancel}>
          {t('Cancel', '取消')}
        </button>
        <button type="button" className="primary" disabled={!canConfirm} onClick={confirm}>
          {t('Choose this directory', '选择此目录')}
        </button>
      </footer>
    </div>
  );
}
