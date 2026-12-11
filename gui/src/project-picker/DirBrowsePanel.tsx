import { useEffect, useState } from 'react';
import { Folder } from 'lucide-react';
import { t } from '../i18n';
import type { DirPickerResp } from '../connection';

/**
 * 目录浏览面板（公共项目组件 Task B1,2026-12-06——自 DirPicker 第二屏抽出的**可复用内嵌件**）:
 * 组件一 ProjectCreateDialog 的源文件夹区在「无桌面壳桥（浏览器态）/ 远程设备」两臂内嵌本面板;
 * DirPicker 两段式对外弹窗本体暂不动（NewSunxDialog/欢迎页/ScheduleConfig 消费点归下任务
 * 「组件二」收敛），本件只承载浏览态本身供新组件复用。
 *
 * 数据源经 props 注入（load）：本地=conn.dirpicker / 远程=conn.remoteDirpicker 绑定 host 后的
 * 封装——响应同形 DirPickerResp,面板对两源无感（现行 DirPicker load 单点同构）。视觉沿用
 * dirpicker 类族（dirpicker-path/dirpicker-list/dirpicker-custom/dirpicker-error）——弹窗内
 * 浏览区与现行逐级/前往/自定义路径交互逐字同语言。
 *
 * 「显示隐藏目录」toggle（远程分支出,hiddenToggle）:缺省过滤 `.` 前缀条目（纯前端过滤,
 * **零 daemon 改动**）;开启=全列。本地浏览不带 toggle(现行行为原样,含点目录)。
 *
 * 确认裁定（DirPicker 同口径）:自定义输入非空优先（不经服务端校验,由 createWorkspace/
 * newSession 的 daemon 400 面兜底）,否则取当前浏览路径（已经 load 校验在场）。组件自持浏览态,
 * props 仅 {load, onConfirm, hiddenToggle?}——挂载即首载缺省路径（远程=服务端 '/',本地=home）。
 */

export interface DirBrowsePanelProps {
  /** 取数单点:入参 path 缺省=数据源缺省起径(本地 home/远程根) */
  load: (path?: string) => Promise<DirPickerResp>;
  /** 确认:回抛所选目录(自定义非空优先);hideConfirm 臂可缺(确认上移弹窗 footer) */
  onConfirm?: (path: string) => void;
  /** 「显示隐藏目录」toggle(远程分支);缺省 false=不出 toggle 且不过滤(本地分支原样) */
  hiddenToggle?: boolean;
  /** 确认钮文案(缺省「选择此目录」) */
  confirmLabel?: string;
  /** 收起内建确认页脚(2026-12-07 独立浏览弹窗形态:确认上移到弹窗 footer,宿主经
   *  onSelectionChange 拿实时有效选中) */
  hideConfirm?: boolean;
  /** 有效选中变化上报(自定义输入非空优先,否则当前浏览路径):弹窗 footer 确认钮数据源 */
  onSelectionChange?: (path: string) => void;
  /** 初始定位路径(「更换」臂 2026-12-07 用户裁定「更换进去之后要定位到当前选择的文件夹」:
   *  宿主传入当前选中目录,挂载首载即落在该层;空/缺省=数据源缺省起径) */
  initialPath?: string;
}

export function DirBrowsePanel({ load, onConfirm, hiddenToggle = false, confirmLabel, hideConfirm = false, onSelectionChange, initialPath }: DirBrowsePanelProps): JSX.Element {
  const [current, setCurrent] = useState<DirPickerResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [custom, setCustom] = useState('');
  /** 隐藏目录显隐(仅 hiddenToggle 在场消费):缺省过滤 `.` 前缀,开=全列 */
  const [showHidden, setShowHidden] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    // 初始定位(更换臂):宿主传入当前选中目录则首载该层,否则数据源缺省起径(本机 home/远程根)
    load(initialPath !== undefined && initialPath !== '' ? initialPath : undefined).then(
      (resp) => {
        if (!alive) return;
        setCurrent(resp);
        setLoading(false);
      },
      (err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 挂载首载一次(换源由宿主重挂本面板)
  }, []);

  /** 逐级/前往/上级共用取数(现行 load 单点同构;失败列表停留+错误行) */
  const loadAt = (path?: string): void => {
    setLoading(true);
    setError('');
    load(path).then(
      (resp) => {
        setCurrent(resp);
        setLoading(false);
      },
      (err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      },
    );
  };

  const atRoot = current !== null && current.parent === current.path;
  const canConfirm = current !== null || custom.trim() !== '';
  // 隐藏目录过滤(纯前端):hiddenToggle 在场且未开启=滤 `.` 前缀;其余(本地分支/已开启)=全列
  const hideDots = hiddenToggle && !showHidden;
  // 恒滤 '.'/'..'(2026-12-07 实机:部分 sshd READDIR 吐相对条目,曾把 '..' 当目录渲染;上级导航
  // 走「↑ 上级」行,与「显示隐藏目录」开关无关——开关只管 `.` 前缀的普通隐藏目录)
  const dirs = (current?.dirs ?? [])
    .filter((d) => d !== '.' && d !== '..')
    .filter((d) => (hideDots ? !d.startsWith('.') : true));
  const filteredCount = hideDots && (current?.dirs.length ?? 0) !== dirs.length;
  // 合并路径行(2026-12-07 用户裁定「布局参考示意图」):单输入框=当前路径(可改)+跳转+显示
  // 隐藏目录(文字按,非胶囊)——旧「当前路径展示行+自定义行+胶囊开关行」三段合并;手输未跳转时
  // 输入框内容优先(确认面沿用 custom 非空优先语义)
  const inputPath = custom !== '' ? custom : (current?.path ?? '');
  const go = (): void => {
    const target = inputPath.trim();
    if (target === '') return;
    loadAt(target);
    setCustom(''); // 装载成功后清手输,输入框回落显示新当前路径
  };
  // 有效选中(自定义非空优先):弹窗 footer 确认钮数据源——上报经 effect(装载首载/逐级/前往/
  // 手输全部收敛到 custom/current 两 state,单一 effect 覆盖全变化源)
  const effective = custom.trim() !== '' ? custom.trim() : (current?.path ?? '');
  useEffect(() => {
    if (onSelectionChange !== undefined && effective !== '') onSelectionChange(effective);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 上报回调不追(宿主 setState 稳定)
  }, [effective]);

  return (
    <div className="dirbrowse-panel">
      <div className="dirpicker-custom">
        <input
          aria-label={t('Directory path', '目录路径')}
          value={inputPath}
          placeholder={t('or type an absolute path', '或输入绝对路径')}
          spellCheck={false}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && inputPath.trim() !== '') {
              e.preventDefault();
              go();
            }
          }}
        />
        <button type="button" disabled={inputPath.trim() === '' || loading} onClick={go}>
          {t('Jump', '跳转')}
        </button>
        {hiddenToggle && (
          <button
            type="button"
            className="dir-toggle"
            aria-pressed={showHidden}
            onClick={() => setShowHidden((v) => !v)}
          >
            {showHidden ? t('Collapse hidden directories', '收起隐藏目录') : t('Show hidden directories', '显示隐藏目录')}
          </button>
        )}
      </div>
      {error !== '' && (
        <p className="dirpicker-error" role="alert">
          {error}
        </p>
      )}
      <ul className="dirpicker-list" aria-label="directory listing">
        {current !== null && (
          <li>
            {/* 上级行与其他条目同形:文件夹图标 + ..(2026-12-07 用户裁定) */}
            <button type="button" className="dir-parent" disabled={atRoot} onClick={() => loadAt(current.parent)}>
              <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
              {t('..', '..')}
            </button>
          </li>
        )}
        {dirs.map((d) => (
          <li key={d}>
            <button
              type="button"
              className="dir-entry"
              disabled={loading}
              onClick={() => loadAt(current!.path === '' ? d : `${current!.path}/${d}`)}
            >
              <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
              {d}
            </button>
          </li>
        ))}
        {current !== null && dirs.length === 0 && (
          <li className="dir-empty">
            {filteredCount
              ? t('No visible subdirectories — toggle hidden directories', '无可见子目录——可开启「显示隐藏目录」')
              : t('No subdirectories', '无子目录')}
          </li>
        )}
        {current === null && loading && (
          <li className="dir-empty">{t('Loading…', '加载中…')}</li>
        )}
      </ul>
      {!hideConfirm && (
        <footer className="dirpicker-foot">
          <button type="button" className="primary" disabled={!canConfirm} onClick={() => onConfirm?.(custom.trim() !== '' ? custom.trim() : (current?.path ?? ''))}>
            {confirmLabel ?? t('Choose this directory', '选择此目录')}
          </button>
        </footer>
      )}
    </div>
  );
}
