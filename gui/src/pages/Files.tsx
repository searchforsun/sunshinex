import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Editor } from '@monaco-editor/react';
import ReactMarkdown from 'react-markdown';
import { Check, ChevronRight, CodeXml, Copy, Download, Eye, ExternalLink, MoreHorizontal, WrapText } from 'lucide-react';
import type { Connection } from '../connection';
import type { FileResp } from '../connection';
import { zoomScale } from '../ui-zoom';
import { monacoLangOf, useSxTheme } from '../monaco-setup';
import { monacoCodeFontOptions } from '../font-preset';
import { t } from '../i18n';
import { FileIcon } from '../file-icon';
import { isAbsPath, isRemoteExpose, joinWsPath, normRel, OPEN_DEFAULT_KEY, pathBasename, remoteAbsOf, isWinAbs, JUMP_HIGHLIGHT_MS } from '../ui-util';
import { isRemoteRoot } from '../root-scheme';
import { MdImageContext } from './chat/md-render';
import { normalizeMarkdownLinkPaths } from '../md-link-paths';
import { useCopyFeedback } from '../use-copy-feedback';
import { useAutoToast } from '../use-auto-toast';
import { TipButton } from './chat/RunFooter';
import { SessionRowMenu } from '../components/session-row-menu';
import { buildMdComponents, keepUrl, MD_REHYPE_PLUGINS, MD_REMARK_PLUGINS } from './Chat';
import { BoardEmptyState } from '../tabs/tab-bits';

/**
 * G6 Files 页（会话内文件只读预览）——G14.5 起 VSCode 形态（用户裁定）：**顶部文件路径面包屑**
 * （逐级段名+分隔符，免路径图标——图标只保留在气泡/正文引用面）+ **Monaco 只读源码视图**（原生行号/高亮/主题跟随）。
 * 无常驻输入行/加载钮（加载入口=目录树点击/工具行/Diff 跳转，均经 initialPath 自动加载）；
 * 裸开档（新标签页无路径开档（旧 +菜单「文件」））示空态引导+路径输入（Enter/加载钮，仅空态/错误态在场）。
 * G7 请求序守卫保持：requestIdRef 单调发号，慢旧应答不覆写。
 * G14.119 面包屑工作区锚点（root 注入）：区内文件锚到工作区目录名显相对路径。
 * G14.121 md 预览：右上悬浮 眼睛/复制 钮——眼睛切格式化渲染，再点 </> 回源码；复制写原文剪贴板。
 * G14.125 md 内标准超链接跳内部文件标签页（不开浏览器页）：href 相对当前 md 所在目录解析，
 * web 链接仍新窗浏览器。
 */

interface FilesProps {
  conn: Connection;
  /** 当前会话（:id 寻址维） */
  sessionId: string;
  /** 到场自动加载的路径（跳转注入；undefined = 空态待选） */
  initialPath?: string;
  /** 行段锚(「文件预览支持 #L40-L57 查询同款」):开签即定位到起始行,
   *  lineEnd(可选)=高亮整段;lineNonce 每点一次换号→同段重复点击也重新定位 */
  initialLine?: number;
  initialLineEnd?: number;
  lineNonce?: number;
  /** 工作区根（G14.119 面包屑锚点）：区内文件锚到工作区目录名显相对路径，区外才显绝对路径 */
  root?: string;
  /** md 预览内链点击（G14.125）：href 已解析为绝对路径，App 注入开 file 标签 */
  onOpenFile?: (path: string) => void;
  /** G14.2xx 目录路径移交(输入目录 → 目录页签定位展开;undefined = 宿主不支持) */
  /** 目录探测命中后自关本页签(「文件夹禁止从右侧栏打开,从菜单栏定位到
   *  指定行就可以」):file 页签只会开在目录路径上时闪一下,移交左侧树定位后即自关;缺省不自关 */
  closeSelf?: () => void;
  /** G14.154 选区「在辅助对话中提问」：携带 @引用 文本,App 注入 fork+开辅助标签 */
  onSideAsk?: (insert: string) => void;
}

/** 一次加载的三态：file=成功面（含 truncated 标）；error=失败面（HTTP 错误消息）；loading 在途 */
interface LoadState {
  file: FileResp | null;
  error: string | null;
  loading: boolean;
}

/** FileResp 载荷转 Blob（图片 base64 解码；文本 UTF-8）——本地另存为与远程浏览器下载共用 */
function fileBlobOf(f: FileResp): Blob {
  if (f.type === 'image' && typeof f.data === 'string') {
    const bin = atob(f.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: f.mime ?? 'application/octet-stream' });
  }
  return new Blob([f.content], { type: 'text/plain;charset=utf-8' });
}

/** 远程/浏览器态直接浏览器下载：Blob URL + a[download] */
function browserDownloadFile(f: FileResp): void {
  const url = URL.createObjectURL(fileBlobOf(f));
  const a = document.createElement('a');
  a.href = url;
  a.download = pathBasename(f.path) || 'download';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const EMPTY_LOAD: LoadState = { file: null, error: null, loading: false };

/** 面包屑项：label=显示段；dir=该段为目录时的绝对(或相对)目录路径（末段文件无 dir） */
export interface FilesBreadcrumbItem { readonly label: string; readonly dir?: string; }

/** G14.119 面包屑分段（并带目录路径供点击定位）：path 在工作区内 → [工作区目录名, ...相对段]；
 *  区外 → 绝对段（原样）。win/posix 双分隔归一后再比对（daemon 回路径分隔符随平台）。 */
export function breadcrumbItems(path: string, root: string | undefined): FilesBreadcrumbItem[] {
  const norm = path.replace(/\\/g, '/');
  const sep = path.includes('\\') ? '\\' : '/';
  if (root !== undefined && root !== '') {
    const rootNorm = root.replace(/\\/g, '/').replace(/\/+$/, '');
    if (norm === rootNorm || norm.startsWith(rootNorm + '/')) {
      const ws = rootNorm.split('/').filter(Boolean).pop() ?? rootNorm;
      const rootBase = root.replace(/[\\/]+$/, '') || root;
      const rootSep = root.includes('\\') ? '\\' : '/';
      const rel = norm === rootNorm ? '' : norm.slice(rootNorm.length + 1);
      const relParts = rel.split('/').filter(Boolean);
      const items: FilesBreadcrumbItem[] = [];
      let cur = rootBase;
      items.push({ label: ws, ...(relParts.length > 0 ? { dir: cur } : {}) });
      relParts.forEach((part, idx) => {
        cur = cur === '' ? part : `${cur}${rootSep}${part}`;
        const isLast = idx === relParts.length - 1;
        items.push({ label: part, ...(isLast ? {} : { dir: cur }) });
      });
      return items;
    }
  }
  const parts = norm.split('/').filter(Boolean);
  let cur = norm.startsWith('//') ? '//' : norm.startsWith('/') ? '/' : '';
  return parts.map((part, idx) => {
    const isLast = idx === parts.length - 1;
    if (cur === '' || cur.endsWith('/')) cur = `${cur}${part}`;
    else cur = `${cur}/${part}`;
    let dirNorm = cur;
    if (idx === 0 && /^[a-zA-Z]:$/.test(part) && !isLast) dirNorm = `${part}/`;
    const dir = isLast ? undefined : (sep === '\\' ? dirNorm.replace(/\//g, '\\') : dirNorm);
    return { label: part, ...(dir !== undefined ? { dir } : {}) };
  });
}

/** 目录路径补尾分隔符：registry 文件开签按尾斜杠识别目录并转 openDirectoryPath（左树定位/区外外开） */
function dirOpenPath(dir: string): string {
  return /[\\/]$/.test(dir) ? dir : `${dir}${dir.includes('\\') ? '\\' : '/'}`;
}

/** G14.125 md 内相对 href → 绝对路径（相对当前 md 所在目录解析，支持 ./ 与 ../；绝对 href 原样）。
 *  「md 文件里的相对路径不能跳转」根修：目录截取必须先归一化再找分隔符——
 *  Windows 下 daemon 回的是反斜杠绝对路径，直接 lastIndexOf('/') 会截空目录、href 被当工作区
 *  根相对路径打开（项目根下不存在=404），跳转静默落空。 */
export function resolveHref(mdPath: string, href: string): string {
  if (/^[a-zA-Z]:[\\/]/.test(href) || href.startsWith('/')) return href;
  const norm = mdPath.replace(/\\/g, '/');
  const dir = norm.slice(0, Math.max(norm.lastIndexOf('/'), 0));
  const out: string[] = [];
  for (const seg of `${dir}/${href}`.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

export function Files({ conn, sessionId, initialPath, initialLine, initialLineEnd, lineNonce, root, onOpenFile, closeSelf, onSideAsk }: FilesProps): JSX.Element {
  const [load, setLoad] = useState<LoadState>(EMPTY_LOAD);
  /** 远程工作区根(Task 14,spec §9):ssh:// 形态会话根——「外部打开」钮不渲染(daemon editors
   *  直调对远程根 400 拒[T10 面],前端隐藏=双保险);本地路径/缺省零变化 */
  const rootRemote = root !== undefined && root !== '' && isRemoteRoot(root);
  /** G7 请求序守卫：发号单调节点——发请求 ++,应答落定时号不匹配即过期丢弃 */
  const requestIdRef = useRef(0);
  /** 远程连接未就绪重试记账（重启首读根修）：target → 已重试次数，成功/超限即清 */
  const retryRef = useRef(new Map<string, number>());
  const theme = useSxTheme();
  /** G14.121 md 格式化预览态（换路径/换文件即回源码） */
  const [preview, setPreview] = useState(false);
  const { status: copied, copy: writeCopy } = useCopyFeedback();
  /** G14.2xx 自动换行(正文代码块同款交互):源码视图默认横向滚动,开启后 wordWrap 纵向排布(无横向滚动条) */
  const [wrap, setWrap] = useState(false);
  /** 路径行右侧 ⋯ 菜单(复制相对/绝对路径)+外部打开钮(应用=左侧选中方式) */
  const [pathMenu, setPathMenu] = useState<{ x: number; y: number } | null>(null);
  const [pathCopied, setPathCopied] = useState('');
  const pathCopiedTimer = useRef<number | null>(null);
  const copyPath = (text: string, tag: string): void => {
    void navigator.clipboard?.writeText(text).then(() => setPathCopied(tag), () => setPathCopied(''));
    // 连续复制防叠跑:前一次的归位 timer 先清(不清则提前掐掉后一次的 ✓ 尾标)
    if (pathCopiedTimer.current !== null) clearTimeout(pathCopiedTimer.current);
    pathCopiedTimer.current = window.setTimeout(() => setPathCopied(''), 1500);
  };
  const relOf = (): string => {
    const p = (load.file?.path ?? '').replace(/\\/g, '/');
    const rn = (root ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (rn !== '' && p.startsWith(rn + '/')) return p.slice(rn.length + 1);
    return p;
  };
  /** 外部打开=打开当前文件本体(非工作区根;explorer 打开其所在位置,
   *  Code/Cursor 等编辑器直接开文件)。失败可见化:load.error 面承接(文件已删/应用探测后被
   *  卸载的 spawn 失败走 daemon 侧 error 事件,HTTP 面可能仍 200——此处只接 HTTP 拒绝面) */
  const openExternally = (): void => {
    const target = load.file?.path ?? '';
    if (target === '') return;
    void conn
      .openInEditor(target, localStorage.getItem(OPEN_DEFAULT_KEY) ?? 'explorer')
      .catch((err: unknown) => setLoad((prev) => ({ ...prev, error: err instanceof Error ? err.message : String(err) })));
  };

  /** G14.139 选区加引用:Monaco 实例/当前文件/选区信息 ref(回调闭包免陈旧)+悬浮钮显隐 */
  const editorRef = useRef<import('monaco-editor').editor.IStandaloneCodeEditor | null>(null);
  const filePathRef = useRef<string>('');
  filePathRef.current = load.file?.path ?? '';
  const rootRef = useRef(root);
  rootRef.current = root;
  /** G14.211 选区载荷=rel+行锚(两种显形派生:短写 @文件名:L 进当前任务[账本解析],全路径 @rel:L 进辅助对话) */
  const selRef = useRef<{ rel: string; lines: string } | null>(null);
  const selRangeRef = useRef<{ line: number } | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** G14.154 悬浮工具条状态(绝对定位 React 面,跟随选区;弃 monaco overlay——其位置不随选区重算) */
  const [selBar, setSelBar] = useState<{ top: number; left: number; rel: string; lines: string; text: string } | null>(null);
  /** 选区复制回显（「添加到会话的 hover 右侧要加复制按钮」）:项目既有
   *  TipButton+useCopyFeedback,无 tooltip,图标 Copy→Check 即回执;与顶部文件复制各自独立 */
  const { status: selCopied, copy: copySelection } = useCopyFeedback();
  /** Monaco RO 同帧 layout(果冻残余根修):RO 句柄随编辑器卸载断开 */
  const monoRoRef = useRef<ResizeObserver | null>(null);
  useEffect(() => () => {
    editorRef.current = null;
    monoRoRef.current?.disconnect();
    monoRoRef.current = null;
  }, []);
  /** 文件行锚高亮与跳转落点同款：3s 自熄，点击文档内容立即熄灭（不再常驻） */
  const lineDecoRef = useRef<string[]>([]);
  const lineHlTimerRef = useRef<number | null>(null);
  const clearLineFocus = useCallback((): void => {
    if (lineHlTimerRef.current !== null) {
      window.clearTimeout(lineHlTimerRef.current);
      lineHlTimerRef.current = null;
    }
    const ed = editorRef.current;
    if (ed === null || lineDecoRef.current.length === 0) return;
    try {
      lineDecoRef.current = ed.deltaDecorations(lineDecoRef.current, []);
    } catch {
      lineDecoRef.current = []; // 编辑器已卸载/销毁：仅清本地账本
    }
  }, []);
  useEffect(() => () => {
    if (lineHlTimerRef.current !== null) {
      window.clearTimeout(lineHlTimerRef.current);
      lineHlTimerRef.current = null;
    }
  }, []);
  // 字体预设热更:Monaco 数字面只在挂载取一次,切换预设须 updateOptions(字族/字号/行高)
  useEffect(() => {
    const apply = (): void => {
      editorRef.current?.updateOptions(monacoCodeFontOptions());
    };
    window.addEventListener('sunshinex:font-preset', apply);
    return () => window.removeEventListener('sunshinex:font-preset', apply);
  }, []);

  /** 加载单点：trim 空 no-op；请求期间保留旧文（切换不闪空）,失败倒错误态不静默 */
  /** 文件读取单点(欢迎页全局草稿):无会话(欢迎页草稿座)走 /app/file(root 信任域),
   *  有会话走既有 /session/:id/file。「点击正文文件打不开,主要是远程主机,
   *  相对路径无法定位到远程主机文件夹」:404 时按变体重试——①剥 root 尾段前缀(链接形态
   *  games/README.md,root=/usr/local/games → README.md);②root join(裸相对补全)。
   *  「从目录树还是无法打开文件,是不是有 ssh 前缀」:入参先 remoteAbsOf
   *  归一——树开签产物 `ssh://<hostId>/root/gitproj/a.py` 剥成远端绝对 `/root/gitproj/a.py`
   *  (daemon 远端分支 remoteJoin 对 / 开头 q 按远端绝对命中;ssh:// 原样直发会被当相对段拼穿)。 */
  const readFileOf = useCallback(
    async (p: string): Promise<FileResp> => {
      const rootTail = (() => {
        const r = (root ?? '').replace(/[\\/]+$/, '');
        const i = Math.max(r.lastIndexOf('/'), r.lastIndexOf('\\'));
        return i >= 0 ? r.slice(i + 1) : r;
      })();
      const pn = remoteAbsOf(p.replace(/\\/g, '/'));
      // 设备形状判机（「正文中的绝对路径...本地和远程都能打开」）：远程会话里
      // ① 盘符/UNC=宿主机绝对路径——远端 remoteJoin 会把它拼穿成杂交串，直走本机读（/app/file
      //    root 空分支对绝对 path 无边界）；② POSIX /...=先会话设备（远端 sftp），404 落本机回退
      //    （只读无害；POSIX 守护机形态同样被覆盖）。仅远程会话分叉，本地形态零变化。
      const hostLocal = rootRemote === true && isWinAbs(pn);
      try {
        if (hostLocal) return await conn.appFile('', pn);
        return await (sessionId === '' ? conn.appFile(root ?? '', pn) : conn.readFile(sessionId, pn));
      } catch (e) {
        if (rootRemote === true && !hostLocal && /->\s*404$/.test(e instanceof Error ? e.message : String(e))) {
          try {
            return await conn.appFile('', pn); // 远端没有→本机回退（宿主机数据目录/转录镜像等）
          } catch {
            // 本机也没有：落既有变体重试/上抛
          }
        }
        const variants: string[] = [];
        if (rootTail !== '' && pn.startsWith(`${rootTail}/`)) variants.push(pn.slice(rootTail.length + 1));
        if (root !== undefined && root !== '' && !isAbsPath(p)) variants.push(joinWsPath(root, p));
        for (const v of variants) {
          try {
            return await (sessionId === '' ? conn.appFile(root ?? '', v) : conn.readFile(sessionId, v));
          } catch {
            // 变体也 404:继续下一变体
          }
        }
        throw e;
      }
    },
    [conn, sessionId, root],
  );
  const fetchFile = useCallback(
    (p: string): void => {
      // 绝对路径原样(跨项目树开签);相对才走 normRel——避免 posix /ws/... 被剥头成相对 404
      const target = isAbsPath(p) ? p.trim() : normRel(p);
      if (target === '') return;
      const rid = ++requestIdRef.current;
      setLoad((prev) => ({ file: prev.file, error: null, loading: true }));
      void readFileOf(target).then(
        (f) => {
          if (rid !== requestIdRef.current) return; // 过期应答:丢弃
          retryRef.current.delete(target);
          if (f.type === 'directory') {
            // 文件夹不作右侧标签(「文件夹禁止从右侧栏打开」):尾斜杠回抛→
            // App 左侧树定位/外开,随后自关本签
            setLoad(EMPTY_LOAD);
            if (onOpenFile !== undefined) {
              onOpenFile(/[\\/]$/.test(target) ? target : `${target}/`);
              closeSelf?.();
            }
            return;
          }
          setLoad({ file: f, error: null, loading: false });
        },
        (err: unknown) => {
          if (rid !== requestIdRef.current) return; // 过期应答:丢弃
          const msg = err instanceof Error ? err.message : String(err);
          // 远程主机未连/重连中(daemon 读面 503; 「一重启远程文件都不可达」):
          // 有限退避重试——连接落成后自愈,免「切换一下会话才显示」。仅 503 重试,真 404 照旧立报
          const retries = retryRef.current.get(target) ?? 0;
          if (rootRemote === true && /->\s*503$/.test(msg) && retries < 4) {
            retryRef.current.set(target, retries + 1);
            window.setTimeout(() => {
              if (rid !== requestIdRef.current) return; // 已被切换/重载作废
              fetchFile(target);
            }, 1000);
            return; // 保持 loading 态,不闪错误
          }
          retryRef.current.delete(target);
          setLoad({ file: null, error: msg, loading: false });
        },
      );
    },
    [readFileOf, onOpenFile, closeSelf, rootRemote],
  );

  /** initialPath 到场自动加载（跳转面：依赖含 initialPath——已挂载时新跳转同样触发）。
   *  keep-alive 去重:同路径不重拉——keep-alive 下隐藏标签随上游回调身份变化
   *  重渲染,无去重即 fetch 风暴(实测 a.ts×3);跨实例互不影响(ref 为实例私有) */
  const lastFetchedRef = useRef<string | null>(null);
  useEffect(() => {
    if (initialPath === undefined || initialPath === '') return;
    if (lastFetchedRef.current === initialPath) return;
    lastFetchedRef.current = initialPath;
    fetchFile(initialPath);
  }, [initialPath, fetchFile]);

  // 磁盘变更感知(「侧栏页签打开的文件,磁盘改了要刷新到」):3s 轮询现路径,
  // 内容(dataURL/文本)与现显不同才落态——预览面只读零输入态可丢;过期应答守卫沿用 requestIdRef
  // (readFileOf 单点口径,会话/欢迎页两态同享);轮询失败静默(文件暂不可读不顶掉现有内容)
  const diskWatchPath = load.file?.path;
  useEffect(() => {
    if (diskWatchPath === undefined || diskWatchPath === '') return;
    const timer = window.setInterval(() => {
      // 应用不可见/页签非活动时不轮询(「多页签+多会话卡顿」):keep-alive 下 N 个
      // 文件页签各 1 次/3s 请求会叠加;回窗即续,最多延迟一个周期
      if (document.visibilityState !== 'visible') return;
      const rid = ++requestIdRef.current; // 与用户切换同一守卫:在途轮询被新请求(切换/重载)作废
      void readFileOf(diskWatchPath).then(
        (f) => {
          if (f.type === 'directory') return;
          if (rid !== requestIdRef.current) return; // 过期应答:丢弃
          setLoad((prev) => (prev.file !== null && prev.file.path === f.path && prev.file.content === f.content && prev.file.data === f.data ? prev : { file: f, error: null, loading: false }));
        },
        () => undefined,
      );
    }, 3000);
    return () => window.clearInterval(timer);
  }, [diskWatchPath, readFileOf]);

  // G14.121 换文件即回源码形态(预览态不跨文件延续);行段锚在场同样回源码(预览态是渲染后
  // 文档,源码行号无从定位—— 「#L40-L57 预览支持」)
  useEffect(() => {
    setPreview(false);
  }, [load.file?.path, lineNonce, initialLine]);

  /** 行段锚定位(「#L123/#L123-L235 可以定位到开头一行」):内容就绪后滚到
   *  起始行并整段高亮(lineEnd 缺省=单行);lineNonce 换号=同段重复点击也重新定位;
   *  高亮 3s 自熄、点击文档内容即熄（与 markJumpHighlight 同节拍） */
  const [editorTick, setEditorTick] = useState(0);
  useEffect(() => {
    if (initialLine === undefined || initialLine <= 0) return;
    const ed = editorRef.current;
    const model = ed?.getModel();
    if (ed === null || ed === undefined || model === null || model === undefined) return;
    if (load.file === null || load.file.type === 'directory') return;
    const count = model.getLineCount();
    const start = Math.min(Math.max(1, initialLine), count);
    const end = Math.min(Math.max(start, initialLineEnd ?? start), count);
    clearLineFocus();
    ed.revealLineInCenter(start);
    // 只打整行装饰高亮,不设文本选区——选区高亮在装饰熄灭后仍会残留(用户实测「高亮消失还有高亮」);
    // 定位滚动由 revealLineInCenter 承担,装饰是唯一高亮载体(3s 自熄/点击即熄一并清干净)
    lineDecoRef.current = ed.deltaDecorations(
      lineDecoRef.current,
      [{ range: { startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: 1 }, options: { isWholeLine: true, className: 'files-line-focus' } }],
    );
    lineHlTimerRef.current = window.setTimeout(() => {
      lineHlTimerRef.current = null;
      const cur = editorRef.current;
      if (cur === null || lineDecoRef.current.length === 0) return;
      try {
        lineDecoRef.current = cur.deltaDecorations(lineDecoRef.current, []);
      } catch {
        lineDecoRef.current = [];
      }
    }, JUMP_HIGHLIGHT_MS);
    // editorTick=Monaco onMount 后自增(首开时 editorRef 尚未就绪,等挂载再定位)
  }, [initialLine, initialLineEnd, lineNonce, load.file?.path, editorTick, clearLineFocus]);

  const breadcrumb = load.file !== null ? breadcrumbItems(load.file.path, root) : [];
  const isMd = load.file !== null && /\.md$/i.test(load.file.path);
  /** 侧栏预览:图片扩展名(type=image 载荷)→ dataURL 直显替代源码视图 */
  const isImage = load.file !== null && load.file.type === 'image' && typeof load.file.mime === 'string' && typeof load.file.data === 'string';
  /** G14.125 预览组件面:md 内标准超链接按当前 md 目录解析为绝对路径后开内部 file 标签 */
  /** 正文 md 图片同口径:md 预览里图片语法的工作区路径经 readFile 解析直显 */
  const mdImageLoader = useCallback(
    (p: string) => readFileOf(p),
    [conn, sessionId],
  );
  const previewComponents = useMemo(
    () =>
      buildMdComponents((href) => {
        if (onOpenFile === undefined || load.file === null) return;
        onOpenFile(resolveHref(load.file.path, href));
      }),
    [onOpenFile, load.file?.path],
  );
  const copyContent = (): void => {
    if (load.file === null) return;
    writeCopy(load.file.content);
  };
  const { toast: saveToast, showToast: showSaveToast } = useAutoToast<string>();
  /** 另存为：本地走系统保存对话框（File System Access 原生 picker）；远程或浏览器态直接浏览器下载 */
  const saveAs = (): void => {
    const f = load.file;
    if (f === null) return;
    const name = pathBasename(f.path) || 'download';
    const fallback = (): void => {
      browserDownloadFile(f);
      showSaveToast(t('Download started', '已开始下载'));
    };
    if (rootRemote || typeof window.showSaveFilePicker !== 'function') {
      fallback();
      return;
    }
    void (async () => {
      try {
        const handle = await window.showSaveFilePicker!({ suggestedName: name });
        const writable = await handle.createWritable();
        await writable.write(fileBlobOf(f));
        await writable.close();
        showSaveToast(
          f.truncated === true
            ? t('Saved preview (truncated at 512 KB)', '已保存预览内容（截断至 512KB）')
            : t('Saved', '已保存'),
        );
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        fallback();
      }
    })();
  };

  return (
    <div className="files" aria-label="files">
      {load.file !== null ? (
        <>
          {/* 顶部文件路径面包屑(VSCode 同形)+⋯ 菜单(预览/换行/复制与路径复制全收口) */}
          <div className="files-head">
            <div className="files-breadcrumb" aria-label="file path">
              {breadcrumb.map((item, i) => (
                <span key={`${item.label}:${i}`} className="files-crumb">
                  {i > 0 && <ChevronRight size={14} strokeWidth={1.75} className="files-crumb-sep" aria-hidden="true" />}
                  {/*  末段文件名前补回文件图标(面包屑曾一度丢失) */}
                  {i === breadcrumb.length - 1 && i > 0 && load.file !== null && (
                    <span className="files-crumb-ico" aria-hidden="true">
                      <FileIcon path={load.file.path} />
                    </span>
                  )}
                  {item.dir !== undefined && onOpenFile !== undefined ? (
                    <button
                      type="button"
                      className="files-crumb-seg files-crumb-dir"
                      aria-label={t(`Open folder ${item.label}`, `打开文件夹 ${item.label}`)}
                      onClick={() => onOpenFile(dirOpenPath(item.dir!))}
                    >
                      {item.label}
                    </button>
                  ) : (
                    <span className={i === breadcrumb.length - 1 ? 'files-crumb-name' : 'files-crumb-seg'}>{item.label}</span>
                  )}
                </span>
              ))}
            </div>
            <div className="files-head-actions">
              <button
                type="button"
                className="sx-iconbtn"
                aria-label="path actions"
                data-tip={t('More actions', '更多操作')}
                onClick={(e) => {
                  e.stopPropagation();
                  const b = e.currentTarget.getBoundingClientRect();
                  setPathMenu({ x: b.right, y: b.bottom + 2 });
                }}
              >
                <MoreHorizontal size={14} strokeWidth={1.75} />
              </button>
              {/* 远程工作区根不渲染(Task 14):外部打开走本机桌面应用,远端路径不可达 */}
              {!isRemoteExpose() && !rootRemote && (
                <button
                  type="button"
                  className="sx-iconbtn"
                  aria-label="open externally"
                  data-tip={t('Open externally', '外部打开')}
                  onClick={openExternally}
                >
                  <ExternalLink size={14} strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
          {pathMenu !== null && load.file !== null && (
            <SessionRowMenu
              x={pathMenu.x}
              y={pathMenu.y}
              onClose={() => setPathMenu(null)}
              items={[
                // 预览/换行/复制三动作收进 ⋯ 菜单(2026-12-22 用户裁定:内容区右上悬浮三图标钮
                // hover 在 Monaco/正文重渲面反复闪,嵌文中不再成立——菜单行=图标+文字)
                ...(isMd
                  ? [
                      {
                        id: 'preview-toggle',
                        label: preview ? t('Source', '源码') : t('Preview', '预览'),
                        icon: preview ? <CodeXml size={14} strokeWidth={1.75} /> : <Eye size={14} strokeWidth={1.75} />,
                        onSelect: () => setPreview((v) => !v),
                      },
                    ]
                  : []),
                ...(!isImage && !(isMd && preview)
                  ? [
                      {
                        id: 'wrap-toggle',
                        label: wrap ? t('Overflow scroll', '横向滚动') : t('Wrap long lines', '自动换行'),
                        icon: <WrapText size={14} strokeWidth={1.75} className={wrap ? 'code-wrap-on' : undefined} />,
                        active: wrap,
                        onSelect: () => setWrap((v) => !v),
                      },
                    ]
                  : []),
                ...(!isImage
                  ? [
                      {
                        id: 'copy-content',
                        // 复制反馈=前置复制图标换 ✓(keepOpen 留显,全局同款)
                        label: copied === 'ok' ? t('Copied', '已复制') : t('Copy', '复制'),
                        icon: copied === 'ok' ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.75} />,
                        keepOpen: true,
                        onSelect: copyContent,
                      },
                    ]
                  : []),
                {
                  id: 'save-as',
                  label: t('Save as...', '另存为...'),
                  icon: <Download size={14} strokeWidth={1.75} />,
                  onSelect: saveAs,
                },
                { id: 'path-sep', divider: true, label: '', onSelect: () => undefined },
                {
                  id: 'copy-abs',
                  label: t('Copy absolute path', '复制绝对路径'),
                  // 复制反馈=前置复制图标换 ✓(全局同款)
                  icon: pathCopied === 'abs' ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.75} />,
                  keepOpen: true,
                  onSelect: () => copyPath(load.file!.path, 'abs'),
                },
                {
                  id: 'copy-rel',
                  label: t('Copy relative path', '复制相对路径'),
                  icon: pathCopied === 'rel' ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.75} />,
                  keepOpen: true,
                  onSelect: () => copyPath(relOf(), 'rel'),
                },
              ]}
            />
          )}
          {load.file.truncated === true && (
            <div className="files-truncated" role="status">
              {t('File exceeds 512 KB — preview truncated to the first 512 KB', '文件超过 512KB,已截断为首 512KB 预览')}
            </div>
          )}
          <div className="files-body" ref={bodyRef}>
          {/* G14.154 选区悬浮工具条(双动作):跟随选区上方;mousedown 保焦防先卸载 */}
          {selBar !== null && !preview && (
            <div
              className="files-selbar"
              style={{ top: selBar.top, left: Math.max(selBar.left, 8) }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <button
                type="button"
                onClick={() => {
                  // G14.211 短写插入:@文件名:L(芯片短、光标贴);全相对路径随事件入会话侧
                  // pickRelRef 账本,发送期 expandFileRefs 据此展开为完整 md 链接
                  const base = selBar.rel.split(/[\\/]/).pop() ?? selBar.rel;
                  window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { text: `@${base}:${selBar.lines}`, rel: selBar.rel } }));
                  setSelBar(null);
                }}
              >
                {t('Add to current chat', '添加到当前会话')}
              </button>
              <button
                type="button"
                onClick={() => {
                  // 辅助对话无会话侧账本:保持全路径 token(路径直解析,不依赖记账)
                  onSideAsk?.(`@${selBar.rel}:${selBar.lines}`);
                  setSelBar(null);
                }}
              >
                {t('Ask in side chat', '在辅助对话中提问')}
              </button>
              <TipButton
                className="files-selbar-copy"
                label="copy selection"
                tip=""
                icon={selCopied === 'ok' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => copySelection(selBar.text)}
              />
            </div>
          )}
          {/* 预览/换行/复制三动作已收进 ⋯ 菜单(2026-12-22 用户裁定,见上方 items 注) */}
          {isImage ? (
              /*  侧栏预览:棋盘格垫底铺满整个预览区(PS 画布口径),图片视口
                 双向居中其上——透明像素与图片范围由整面棋盘格衬出 */
              <div
                aria-label="file content"
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  minHeight: 'calc(100vh - 200px)', padding: 12,
                  backgroundImage: 'conic-gradient(#00000016 0 25%, transparent 0 50%, #00000016 0 75%, transparent 0)', // arch-check-allow(R5): 棋盘格垫底纹样（2026-10-26 用户裁定，PS 画布口径）——图形纹理非主题色，黑白低透明度明暗两态同相
                  backgroundSize: '16px 16px',
                }}
              >
                <img
                  src={`data:${load.file.mime};base64,${load.file.data}`}
                  alt={load.file.path}
                  loading="lazy"
                  decoding="async"
                  style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 260px)', objectFit: 'contain', display: 'block' }}
                />
              </div>
            ) : preview && isMd ? (
              /* G14.125 md 格式化渲染:mermaid/代码块/表格与正文同源;标准超链接跳内部文件标签
               * (href 相对当前 md 所在目录解析为绝对路径),web 链接新窗浏览器 */
              <div className="files-md" aria-label="file content">
                <MdImageContext.Provider value={mdImageLoader}>
                <ReactMarkdown
                  remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS}
                  urlTransform={keepUrl}
                  components={previewComponents}
                >
                  {normalizeMarkdownLinkPaths(load.file.content)}
                </ReactMarkdown>
                </MdImageContext.Provider>
              </div>
            ) : (
              <div className="files-editor" aria-label="file content" onContextMenu={(e) => e.preventDefault()}>
                <Editor
                  value={load.file.content}
                  language={monacoLangOf(load.file.path)}
                  theme={theme}
                  onMount={(ed) => {
                    // G14.139/154/158 选区工具条:React 绝对定位面,跟随选区;
                    // 位置=monaco getScrolledVisiblePosition(任意行可用)+编辑器/容器 rect 差换算;
                    // mousedown preventDefault 保选区;双动作:添加到当前会话/在辅助对话中提问
                    editorRef.current = ed;
                    setEditorTick((v) => v + 1); // 行段锚定位 effect 依赖(挂载后首次可定位)
                    // 右缘缩放布局同步(果冻三轮根修):
                    // ①e19e1de 的 RO+120ms 尾沿防抖:连续拖动中定时器每帧重置=拖动全程零重排,恒按
                    //   旧宽绘制(变宽右侧留白带/旧折行溢出多出纵横条/停手一次性 snap)——已出局;
                    // ②RO+rAF 中转:stale 收敛到单帧,但相位差恒在——容器边缘纯 CSS 当帧走,内容
                    //   下一帧才重排,快速拖动内容边缘拖 ~16px 弹性尾——一并出局;
                    // ③本版=RO 回调内同步 layout+强制同步渲染:RO 触发点在当帧布局后、绘制前,
                    //   layout 后再打 View.render(now=true)(_flushAccumulatedAndRenderNow)把新布局
                    //   的文字像素同帧写上 DOM——layout 只管几何,文字本走 Monaco 下一帧 rAF 渲染批
                    //   (边框到位文字晚一帧=拖尾残余),now=true 消掉它。私有路径 _modelData.view 以
                    //   可选链守卫,monaco 升级断链时静默回退渲染批(仅剩一帧拖尾不致错乱);与 monaco
                    //   内建 automaticLayout 相比多补了这刀(内建同样吃渲染批的晚一帧)。首帧即刻 layout
                    ed.layout();
                    const monoRo = new ResizeObserver(() => {
                      if (editorRef.current === null) return; // 卸载守卫(disconnect 后无迟到回调)
                      editorRef.current.layout();
                      (editorRef.current as unknown as {
                        _modelData?: { view?: { render?: (now: boolean, everything: boolean) => void } };
                      })._modelData?.view?.render?.(true, false);
                    });
                    monoRo.observe(ed.getContainerDomNode());
                    monoRoRef.current = monoRo;
                    const hide = (): void => {
                      selRef.current = null;
                      selRangeRef.current = null;
                      setSelBar(null);
                    };
                    const place = (startLine: number): void => {
                      const pos = ed.getScrolledVisiblePosition({ lineNumber: startLine, column: 1 });
                      const dom = ed.getDomNode()?.getBoundingClientRect() ?? null;
                      const body = bodyRef.current?.getBoundingClientRect() ?? null;
                      if (pos === undefined || pos === null || dom === null || body === null) return;
                      // dom/body 是视觉 px(gBCR),pos 是 monaco 本地 px——视觉差除以根放缩再与本地相加(ui-zoom.ts 契约)
                      const z = zoomScale();
                      setSelBar((b) =>
                        b !== null
                          ? { ...b, top: (dom.top - body.top) / z + pos.top - 35, left: Math.max((dom.left - body.left) / z + pos.left, 8) }
                          : b,
                      );
                    };
                    const refresh = (): void => {
                      if (selRangeRef.current === null) return;
                      place(selRangeRef.current.line);
                    };
                    ed.onDidChangeCursorSelection(() => {
                      const sel = ed.getSelection();
                      const model = ed.getModel();
                      const file = filePathRef.current;
                      if (sel === null || model === null || file === '' || !ed.hasTextFocus()) {
                        hide();
                        return;
                      }
                      const text = model.getValueInRange(sel);
                      if (text.trim() === '') {
                        hide();
                        return;
                      }
                      const s = sel.startLineNumber;
                      const e2 = sel.endLineNumber;
                      const lines = s === e2 ? `L${s}` : `L${s}-L${e2}`;
                      // 相对工作区路径(区内),区外回落绝对——与 @ 展开口径一致
                      let rel = file.replace(/\\/g, '/');
                      const rootNorm = (rootRef.current ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
                      if (rootNorm !== '' && rel.startsWith(rootNorm + '/')) rel = rel.slice(rootNorm.length + 1);
                      selRef.current = { rel, lines };
                      selRangeRef.current = { line: s };
                      setSelBar({ rel, lines, text, top: 0, left: 8 });
                      place(s);
                    });
                    ed.onDidScrollChange(refresh);
                    // G14.152 编辑器失焦即隐藏(点击外部/他标签不再常驻;悬浮条 mousedown 已保焦不受影响)
                    ed.onDidBlurEditorText(hide);
                    // 主动点击文档内容立即熄灭行锚高亮（与点击已亮行同款，不常驻）
                    ed.onMouseDown(() => clearLineFocus());
                  }}
                  options={{
                    readOnly: true,
                    contextmenu: false, // G14.60:禁用自带右键菜单(外层拦浏览器菜单);Ctrl+C 系统复制保留
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    lineNumbersMinChars: 3,
                    stickyScroll: { enabled: false }, //  「方法头覆盖右上角复制/换行钮」:只读预览器不需要 IDE 贴顶方法头(monaco 新版默认开),覆盖面退役
                    // 歧义字符横幅退役(「去掉源文件上面的提示」):中文注释即触发,纯噪音
                    unicodeHighlight: { ambiguousCharacters: false, invisibleCharacters: false, nonBasicASCII: false },
                    ...monacoCodeFontOptions(), // 字体预设:字号/字族/行高随 --f-code(热更见上)
                    wordWrap: wrap ? 'on' : 'off', // G14.2xx 自动换行:开启即纵向排布,横向滚动条消失
                    automaticLayout: false, //  改 RO 回调内同步手动 layout(onMount 内,零相位差见彼注);内建 automaticLayout 时序等同故无需开启
                    renderLineHighlight: 'none',
                    editContext: false,
                    overviewRulerLanes: 0,
                    scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8, useShadows: false },
                  }}
                />
              </div>
            )}
          </div>
          {load.loading && <div className="files-loading" role="status">{t('Loading...', '加载中...')}</div>}
        </>
      ) : (
        /*  「目录占位提示卡卸载」:空态只余加载/错误面(目录点击已分流左侧树
         *  定位/外开,不再落此;常驻输入行同卸——注释口径「无常驻输入行/加载钮」本就如此) */
        <div className="files-empty">
          {load.loading && <div className="sx-tab-loading" role="status">{t('Loading...', '加载中...')}</div>}
          {load.error !== null && (() => {
            /*  「无法预览的文件用普通黑色文字说明即可,不要暴露错误信息,不要红框」:
             *  常见状态码人话一句(404 不存在/403 越界/415 过大),其余一律归「不支持预览」——
             *  原始报文(HTTP 端点路径/状态码)不再露出 */
            const m = /-> (\d{3})\s*$/.exec(load.error);
            const status = m?.[1];
            const notice =
              status === '404' ? t('File not found — it may have been moved or deleted.', '文件不存在，可能已被移动或删除。')
              : status === '503' ? t('Remote host not connected — check the connection and reopen the file.', '远程主机未连接，请检查连接后重新打开。')
              : status === '403' ? t('This path cannot be previewed.', '该路径不支持预览。')
              : status === '415' ? t('File too large to preview.', '文件过大，无法预览。')
              : t('This file type does not support preview.', '该文件类型不支持预览。');
            return <BoardEmptyState title={notice} />;
          })()}
          {!load.loading && load.error === null && (
            <BoardEmptyState
              title={t('No file selected', '未选择文件')}
              hint={t('Pick a file from the directory tree to preview it.', '从目录树选择文件即可预览。')}
            />
          )}
        </div>
      )}
      {saveToast !== null && <div className="sx-toast" role="status">{saveToast}</div>}
    </div>
  );
}
