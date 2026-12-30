import { useEffect, useRef, useState } from 'react';
import { t } from './i18n';
import { errText } from './ui-util';
import { useAutoToast } from './use-auto-toast';
import { useActionError } from './action-error';
import type { CreatorTarget } from './settings/create-in-chat';

/**
 * raw 文本编辑面共享 hook（D92 收敛， 续轮七）：GlobalRulesPane 与 RawPane 原
 * 「readGenRef 代际竞态回显+save+toast 3s（useAutoToast）+textarea 自增长 ≥320+保存禁用
 * loaded 门」全同构双写，差异仅端点与重读清场语义——本 hook 参数化承载：
 * - read/write：各面端点（agentsDocGet/Put vs settingsRaw/putSettingsRaw）
 * - readDeps：自动回显依赖面（mount + 各面信号：refreshTick / 文件切换）
 * - resetBeforeAutoRead：自动回显前清场（Raw 切文件面 content/loaded 清零保存禁用——陈旧
 *   内容不跨文件写；GlobalRules 原文保留在途换新=「重新读取以磁盘为准」语义）
 * 手动「重新读取」恒不清场（两面同：编辑中途弃改回磁盘现值，代守卫弃迟到应答）。
 */
export interface RawEditorOpts {
  read: () => Promise<{ content: string | null }>;
  write: (content: string) => Promise<void>;
  /** 自动回显 effect 依赖面（mount + 各面信号） */
  readDeps: readonly unknown[];
  /** 自动回显前清场（见头注）；缺省 false（原文保留在途换新） */
  resetBeforeAutoRead?: boolean;
  /** 主动报错弹窗目标（设置页创作者技能）：在场时保存失败走统一报错弹窗，缺席保持 saveError 行内 */
  errorTarget?: CreatorTarget;
}

export function useRawEditor(opts: RawEditorOpts): {
  content: string;
  setContent: (v: string) => void;
  loaded: boolean;
  loadError: string;
  saveError: string;
  saving: boolean;
  /** 读取在途（mount 自动回显/手动「重新读取」共用; 「重新读取点击后要转圈」） */
  reading: boolean;
  toast: string | null;
  editorRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  /** 手动「重新读取」（不清场） */
  readNow: () => void;
  save: () => void;
  /** 主动报错弹窗节点（errorTarget 在场且已触发时非 null；消费面渲染进 JSX） */
  actionErrorDialog: JSX.Element | null;
  /** 主动报错上报单点（errorTarget 在场走报错弹窗，否则回落 saveError 行内） */
  reportErrorFrom: (err: unknown) => void;
} {
  const { read, write, readDeps, resetBeforeAutoRead = false } = opts;
  const [content, setContent] = useState('');
  /** 未读取态判据（保存禁用门）：mount/切档重读在途——陈旧内容不写 */
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  /** 读取在途面(mount 自动回显/手动重读共用) */
  const [reading, setReading] = useState(false);
  /** toast 3s 自隐（useAutoToast 单点） */
  const { toast, showToast, clearToast } = useAutoToast<string>();
  const actionErr = useActionError(opts.errorTarget);
  const reportErrorFrom = (err: unknown): void => {
    if (opts.errorTarget !== undefined) actionErr.showActionErrorFrom(err);
    else setSaveError(errText(err));
  };
  /** read 代计数（在途竞态守卫，镜像 SettingsForm loadGenRef）：重读发起即递增，迟到应答弃 */
  const readGenRef = useRef(0);
  /** 卸载守卫：转圈最短时长 timer/迟到应答不向已卸载面 setState */
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      readGenRef.current += 1;
    };
  }, []);
  /** 编辑器自增长锚（高度随原文撑开，下限 320，滚动交外层面） */
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  // 自增长:content 变化即重算高度(scrollHeight 撑开,下限 320);先置 auto 归零防旧高钳制
  useEffect(() => {
    const el = editorRef.current;
    if (el === null) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight + 2, 320)}px`;
  }, [content]);

  const fetchInto = (reset: boolean): void => {
    const gen = ++readGenRef.current;
    if (reset) {
      setContent('');
      setLoaded(false);
    }
    setReading(true); // 在途面(转圈)
    setLoadError('');
    setSaveError('');
    clearToast();
    // 转圈最短时长(「还是不会转」:本地读取毫秒级,一帧未画即归位=感知不到;
    // 500ms 下限保反馈可见,期间新读在途(代升级)不归位)
    const startedAt = Date.now();
    const settleReading = (): void => {
      const wait = Math.max(0, 500 - (Date.now() - startedAt));
      setTimeout(() => {
        if (mountedRef.current && readGenRef.current === gen) setReading(false);
      }, wait);
    };
    read().then(
      (v) => {
        settleReading();
        if (!mountedRef.current || readGenRef.current !== gen) return; // 卸载/陈旧代:不置 loaded/不装内容
        setContent(v.content ?? ''); // null = 缺文件:空编辑器（首存建档）
        setLoaded(true);
      },
      (err: unknown) => {
        settleReading();
        if (!mountedRef.current || readGenRef.current !== gen) return; // 卸载/陈旧代:错误也不落
        setLoadError(errText(err));
      },
    );
  };

  // 自动回显:mount 与 readDeps 变化即重读（读中清错误/toast）
  useEffect(() => {
    fetchInto(resetBeforeAutoRead === true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, readDeps);

  const readNow = (): void => fetchInto(false);

  const save = (): void => {
    if (saving || !loaded) return;
    setSaving(true);
    setSaveError('');
    write(content).then(
      () => {
        setSaving(false);
        showToast(t('Saved — applies to new sessions', '已保存：新建会话起'));
      },
      (err: unknown) => {
        setSaving(false);
        reportErrorFrom(err); // errorTarget 在场走报错弹窗；否则 400 解析错误原文行内（raw 严格口径在服务端）
      },
    );
  };

  return { content, setContent, loaded, loadError, saveError, saving, reading, toast, editorRef, readNow, save, actionErrorDialog: actionErr.actionErrorDialog, reportErrorFrom };
}
