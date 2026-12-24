import '@xterm/xterm/css/xterm.css';
import { terminalFontSpec } from '../font-preset';
import { useEffect, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { PtySocket } from './PtySocket';
import { b64ToUtf8 } from './pty-codec';
import type { PtyFrame } from './pty-codec';
import { toWsUrl } from '../connection';
import type { Connection } from '../connection';
import { t } from '../i18n';
import { mintSnippetToken } from '../pages/chat/mention';
import { watchThemeChange } from '../theme';
import { APP_BG_EVENT } from '../app-background';
import { Check, Copy } from 'lucide-react';
import { useCopyFeedback } from '../use-copy-feedback';
import { TipButton } from '../pages/chat/RunFooter';
import { effectivePalette } from '../palette';
import type { Palette } from '../palette';
import { zoomScale } from '../ui-zoom';
import type { TabParams } from './tab-state';

/**
 * G8b 终端标签体(T6 + 裁定修复):xterm ↔ pty 专用 WS 的会话内装配。mount 序:ptyIdFor
 * (uid) 记账命中 → **重挂重连**既有 pty(server 侧 close≠kill 存活,replay 帧环形缓冲恢复
 * 屏幕——切标签往返不换壳,spec U-D5「等同本地」底线);未命中 → openPty(sessionId,
 * 80, 24) → onPtyAllocated(uid, ptyId)(App 侧 ptyIdsRef 记账——关标签链 kill 的寻址键)
 * → jsdom 守卫(容器 clientWidth/Height=0 → 降级面,xterm 需真盒子量尺寸;真浏览器走
 * xterm)→ Terminal+FitAddon+PtySocket 装配。帧面:replay/data → term.write(b64→utf8);
 * exit → 退出提示写入 term + 退出态条;error → 行内错误条;WS closed(server 侧关且非卸载
 * dispose 致关,且非 exit 后正常收尾关——G8e 终审 C 抑制:横幅词不实,重连也必 404)→ term
 * 灰字断连提示一行·一次性(G8e-T2;重连=切标签往返 replay 恢复;jsdom 降级守卫互斥无测试面,
 * e2e/人审盖)。输入 term.onData → sendInput;
 * 尺寸 fit 后 socket.resize(term.cols, term.rows),ResizeObserver 随容器续跟。
 * 卸载 socket.dispose()+term.dispose() **不 kill**——pty 生命周期属标签不属渲染(App 关
 * 标签链单点 kill);重挂经 ptyIdFor 复用同一 pty。
 * pty WS 的 ws url 以 location.origin 换前缀构造——connection.ts 的 wsUrl 是 /events 专用
 * 模块私 helper 不通用;vite dev 的 VITE_SERVE_URL 异源直连场景归 G8b-e 记档承接。
 * token 恒空串(G10 token 门面退役——本地 serve 免鉴权档,连接不携带凭证;PtySocket 子协议
 * bearer. 空串与主事件 WS 同形态)。
 */

interface TerminalTabProps {
  readonly conn: Connection;
  /** 当前会话(:id 寻址维) */
  readonly sessionId: string;
  /** 标签参数(nonce 已被 registry 判重消费;cols/rows 为备用面——起步固定 80×24,fit 后校正) */
  readonly params: TabParams;
  /** 标签实例 uid(App 注入——pty 记账键) */
  readonly uid: string;
  /** pty 记账读取(App ptyIdsRef):命中 = 该标签 pty 存活未 kill——跳过 openPty 直连同
   *  ptyId 重连(replay 恢复屏幕);未命中 = 首挂,分配新 pty */
  readonly ptyIdFor: (uid: string) => string | undefined;
  /** pty 分配落定回传(App ptyIdsRef 记账;关标签 → killPty) */
  readonly onPtyAllocated: (uid: string, ptyId: string) => void;
  /** 欢迎页全局草稿:draft=true = 不绑会话——分配走 /app/pty(root 直供 cwd),
   *  WS 寻址会话段用 '@welcome' 占位(serve 帧中继只按 ptyId 寻址,段不校验) */
  readonly draft?: boolean;
  readonly draftRoot?: string;
  /** xterm 画布底色覆写(终端下栏=--terminal-dock-bg,与右栏井色区分) */
  readonly background?: string;
  /** 选区工具条·辅助会话(「终端选中后也能添加到会话/辅助会话」):缺省不渲染该动作 */
  readonly onSideAsk?: (text: string) => void;
}

/** 亮色 ANSI 16 色谱(「白字/黄字看不见」根修):xterm 缺省谱是暗底专用的
 *  (白/亮白/亮黄在浅底近不可读;PowerShell 正文恰用 white/亮白,数字表用黄)。亮底改官方亮色系
 *  口径——body 文字(white/brightWhite)映射中灰/深灰,黄系压深,彩系取 VS Code Light 档 */
const XTERM_ANSI_LIGHT = {
  black: '#000000', red: '#cd3131', green: '#009900', yellow: '#96640a',
  blue: '#0b5cbd', magenta: '#a126b4', cyan: '#0f8a8a', white: '#585858',
  brightBlack: '#666666', brightRed: '#e05555', brightGreen: '#0a8f0a', brightYellow: '#a98600',
  brightBlue: '#3b8eea', brightMagenta: '#c586c0', brightCyan: '#29b8db', brightWhite: '#3f3f3f',
} as const;
/** 当前生效配色对应的 xterm 主题(mount 取一次;亮暗/配色切换经 watchThemeChange 热更 options.theme)。
 *  取值单源 palette.ts:bg=--surface-code / fg=--fg / cursor=--accent / selection=accent 25% 半透;
 *  亮色档 16 色平铺进主题顶层——xterm ITheme 无 ansi 嵌套字段,嵌套即整组被忽略回落暗底缺省谱
 *  (实测亮色下 PowerShell 命令名亮黄近不可读) */
const xtermThemeFor = (p: Palette, background?: string): ITheme => ({
  // 画布底色=主对话背景 surface(「侧栏终端正文也改主对话背景色」):
  // 下栏经 --terminal-dock-bg(=var(--surface) 解析值)覆写,右栏直用 tokens.surface,双面同色。
  // 「暗色代码下下栏/侧栏终端也要变暗」:effectivePalette 在亮色+暗码时返回暗色档——
  // 此时忽略 dock 传入的亮面井色(它按亮主题解析),统一取暗面 surface,双面同暗
  background: p.mode === 'dark' ? p.tokens.surface : (background ?? p.tokens.surface),
  foreground: p.tokens.fg,
  cursor: p.tokens.accent,
  selectionBackground: `${p.tokens.accent}40`,
  ...(p.mode === 'light' ? XTERM_ANSI_LIGHT : {}),
});

/** 全局背景开启时终端画布透出底层（allowTransparency + 透明背景色）；关闭时恢复主题实底 */
function terminalThemeFor(background?: string): ITheme {
  const base = xtermThemeFor(effectivePalette(), background);
  return document.documentElement.dataset.appBg === '1' ? { ...base, background: 'rgba(0, 0, 0, 0)' } : base;
}

export function TerminalTab({ conn, sessionId, uid, params, ptyIdFor, onPtyAllocated, draft = false, draftRoot = '', onSideAsk, background }: TerminalTabProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  /** jsdom 守卫落定面:无布局 → 降级(降级时 pty 已分配记账,关标签链照常 kill) */
  const [fallback, setFallback] = useState(false);
  /** pty WS error 帧 / openPty HTTP 失败的行内错误条 */
  const [socketError, setSocketError] = useState<string | null>(null);
  /** exit 帧 code(退出态条;term 内另有换行提示) */
  const [exitCode, setExitCode] = useState<number | null>(null);
  /** 选区悬浮工具条(「终端选中后添加到会话/辅助会话」):xterm 选区非空即显,
   *  位置=mouseup 落点(相对容器);双动作=原文入主对话 composer(事件同 Files 页)/辅助会话提问 */
  const [selBar, setSelBar] = useState<{ x: number; y: number; text: string } | null>(null);
  /** 选区复制回显（「终端 hover 也加复制按钮」）:项目既有
   *  TipButton+useCopyFeedback 单点,无 tooltip,图标 Copy→Check 即回执 */
  const { status: copyStatus, copy: copySelection } = useCopyFeedback();
  /** xterm 实例引用(background 到场补涂用——下栏井色 dock 挂载后才解析,装配期尚未定) */
  const termRef = useRef<Terminal | null>(null);

  /** background 最新值 ref:装配是异步链(openPty.then 里建 Terminal),闭包捕获的是挂载期旧值——
   *  下栏井色 dockBg 挂载后才解析,建实例时须读最新(画布仍 #eee 的根因) */
  const backgroundRef = useRef(background);
  backgroundRef.current = background;
  /** background 到场补涂:下栏井色 dock 挂载后才解析(dockBg 经 prop 到此),装配期 Terminal 已按
   *  缺省井色建——prop 到达即重涂 options.theme */
  useEffect(() => {
    if (termRef.current === null || background === undefined) return;
    termRef.current.options.theme = terminalThemeFor(background);
  }, [background]);

  useEffect(() => {
    let socket: PtySocket | null = null;
    let term: Terminal | null = null;
    let fit: FitAddon | null = null;
    let observer: ResizeObserver | null = null;
    /** 卸载后迟到应答守卫:openPty 慢应答不落 state/不记账(cancelled 后分配的 pty 无消费面,
     *  服务侧归 owner teardown——关标签竞态的既定让步,brief fire-and-forget 语义);兼作卸载
     *  判据——cleanup 先置位再 socket.dispose(),卸载致关的 closed 回放被吞(断连提示不误报) */
    let cancelled = false;
    /** 断连提示一次性标志(G8e-T2):closed 只写一次,防重复 */
    let disconnectShown = false;
    /** exit 帧已达标志(G8e 终审 C):exit 后 server 侧 close(1000) 属正常退出收尾——退出语义
     *  已写 code 行+态条,「连接已断开」横幅词不实(pty 已死,重连也必 404);closed 跳过 */
    let exited = false;
    /** 选区工具条附加监听卸载钩子(mouseup;重连回退轮换 term 时换挂) */
    const cleanupExtra = { current: (null as unknown as (() => void) | null) };
    /** 主题热随退订(xterm 装配期挂;effect 卸载解) */
    let unwatchTheme: (() => void) | null = null;

    /** pty 尺寸下发:行列真变才发、150ms 尾沿合并——ConPTY 每次 resize 整屏重绘,布局动画期逐帧
     *  下发会刷出几十份重绘,把回放环里的真实历史挤掉(重启续屏失效的根因之一) */
    let sentSize = '';
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const syncSize = (): void => {
      if (term === null || socket === null || fit === null) return;
      try {
        fit.fit();
      } catch {
        return; // 容器 0 尺寸/未布局时 xterm fit 抛错——跳过本次,观察器下回调再试
      }
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        if (term === null || socket === null) return;
        const size = `${term.cols}x${term.rows}`;
        if (size === sentSize) return;
        sentSize = size;
        socket.resize(term.cols, term.rows);
      }, 150);
    };

    void (async (): Promise<void> => {
      try {
        // ① pty 定址:记账命中 → 重挂重连既有 pty(close≠kill 存活,replay 恢复屏幕——切标签
        //    往返/重进会话不换壳);未命中 → 盘档 params.ptyId(G14.2xx 分配即落参数,随 gui-state
        //    持久化)——浏览器刷新后凭档直连旧 pty,replay 重建屏幕;皆无 → 首挂分配+记账。
        //    盘档 ptyId 已死(daemon 重启/超时收尸)→ error 帧+close 且零数据帧 → 一次性回退新开
        let ptyId = ptyIdFor(uid) ?? params.ptyId;
        let reused = ptyId !== undefined; // 盘档/记账直连面:死档需回退
        /** 死档 ptyId:回退新开时随分配请求上送,daemon 以其落盘回放回种新壳——重启后屏幕连续 */
        let prevPtyId: string | undefined;
        /** 分配尺寸:回退新开时取旧终端已 fit 的行列——续屏 shell 按终端报的光标位置接续,pty 与视口
         *  行数不一致则其绝对定位与前端错位 */
        let allocCols = 80;
        let allocRows = 24;
        for (;;) {
          if (cancelled) return;
          if (ptyId === undefined) {
            const allocated = draft ? await conn.openPtyAt(draftRoot, allocCols, allocRows, prevPtyId) : await conn.openPty(sessionId, allocCols, allocRows, prevPtyId);
            if (cancelled) return;
            ptyId = allocated.ptyId;
            onPtyAllocated(uid, ptyId);
            reused = false;
          }
          // ② jsdom 守卫:降级面(App.test 断言面;真浏览器 clientWidth>0 走 xterm)。
          //  「重启后终端不见了」根修:恢复的非活动页签隐藏挂载=容器 0 尺寸,
          //  原地立刻永久降级——切回该页签也不再装配。改为等布局出现(RO 观测,15s 超时护栏)
          //  再装配;jsdom 无 RO/超时仍降级(测试断言面保留)
          const container = containerRef.current;
          if (container === null) {
            setFallback(true);
            return;
          }
          if (container.clientWidth === 0 || container.clientHeight === 0) {
            const laid = await new Promise<boolean>((resolve) => {
              if (cancelled) return resolve(false);
              if (container.clientWidth > 0 && container.clientHeight > 0) return resolve(true);
              if (typeof ResizeObserver === 'undefined') return resolve(false);
              const ro = new ResizeObserver(() => {
                if (container.clientWidth > 0 && container.clientHeight > 0) {
                  ro.disconnect();
                  resolve(true);
                }
              });
              ro.observe(container);
              const timer = setTimeout(() => {
                ro.disconnect();
                resolve(false);
                // 护栏 15s=真隐藏页签等切回布局;测试环境收短——jsdom 判据「无 RO」已失效(test-setup
                // 为 React Flow 装了 observe 即回调 0 尺寸的桩),桩在场时只能靠护栏兜底,15s 等于把
                // 降级面断言拖过 waitFor 超时
              }, (import.meta as { env?: { MODE?: string } }).env?.MODE === 'test' ? 300 : 15_000);
              const watch = setInterval(() => {
                if (cancelled) {
                  clearInterval(timer);
                  clearInterval(watch);
                  ro.disconnect();
                  resolve(false);
                }
              }, 250);
            });
            if (cancelled) return;
            if (!laid) {
              // 真浏览器不给永久降级面(「为什么要显示这个」):恢复的隐藏页签
              // 布局迟到/主面瞬时 0 尺寸都等下一次 RO/重试,装配永不放弃;降级面只保留给 jsdom 测试
              if ((import.meta as { env?: { MODE?: string } }).env?.MODE !== 'test') return;
              setFallback(true);
              return;
            }
          }
          // ③ xterm + FitAddon + pty WS 装配
          const fontSpec = terminalFontSpec(); // 字体预设管线(「终端可控也跟随」):family=--font-mono 生效值,size=--f-code——canvas 接 CSS 变量字符串不解析,经 computed 取实值
          // scrollOnEraseInDisplay:清屏(ED2)把屏上内容推进滚动区而非抹除——新壳启动即发清屏,不开则
          // 回种的历史屏一出现就被抹掉(Windows Terminal/PuTTY 同款 cls 语义)
          termRef.current = term = new Terminal({ theme: terminalThemeFor(backgroundRef.current), allowTransparency: true, fontFamily: fontSpec.family, fontSize: fontSpec.size, scrollOnEraseInDisplay: true });
          // 主题热随:html[data-theme] 变更即换 theme,存活的 pty 不重连
          const unwatch = watchThemeChange(() => {
            if (term !== null) term.options.theme = terminalThemeFor(backgroundRef.current);
          });
          unwatchTheme?.(); // 回退重装配覆写前先退订上一轮(观察器滞留面)
          unwatchTheme = unwatch;
          fit = new FitAddon();
          term.loadAddon(fit);
          term.open(container);
          let seedSent = false; // 产物命令种子只写一次
          let sawFrame = false; // replay/data 任一到达 = pty 活着(回退判据)
          let dead = false; // error 帧+closed = 档键已死(回退触发)
          socket = new PtySocket({
            // draftPty 旗(欢迎页终端):/app/pty 分配的 pty 转移入会话后仍走 '@welcome'
            // 别名段(归属校验只认 @welcome↔@app 对,真会话段会 1008 拒)
            url: `${toWsUrl(location.origin)}/session/${encodeURIComponent(draft || params.draftPty === true ? '@welcome' : sessionId)}/pty/${encodeURIComponent(ptyId)}`,
            token: '', // G10 退役:免鉴权档恒空(bearer. 空子协议,主 WS 同形态)
            onFrame: (f: PtyFrame): void => {
              if (f.t === 'replay' || f.t === 'data') {
                sawFrame = true;
                term?.write(b64ToUtf8(f.b));
              } else if (f.t === 'exit') {
                sawFrame = true;
                exited = true; // 后续 close(1000) 属退出收尾,非断连——横幅抑制
                term?.write(`\r\n[${t(`Process exited with code ${f.code}`, `进程已退出 code ${f.code}`)}]`);
                setExitCode(f.code);
              } else if (f.t === 'error') {
                // 「重启后连报错条都不闪」:盘档直连且零数据帧=死档,静默回退
                // (error 条不亮);有回放=会话曾活,错误属运行期,照常显示
                if (reused && !sawFrame) dead = true;
                else setSocketError(f.message);
              }
            },
            // 状态面(G8e-T2 断连提示):server 侧关(error 后 close(1008)/掉线)且非卸载 dispose
            //  致关 → term 写一行灰色提示,一次性(disconnectShown 防重复)。cancelled 兼卸载判据:
            //  cleanup 先置位再 dispose,卸载致关的 closed 回放静默。exited:exit 后 close(1000) 属
            //  正常退出收尾,横幅词不实(重连也必 404)——跳过。重连语义既有——切标签往返即重挂
            //  重连(replay 恢复屏幕),提示语引导。jsdom 降级守卫互斥(xterm 路径无 jsdom 测试面),
            //  本分支归 e2e/人审盖
            onState: (s) => {
              // 产物 command 卡「打开」种子:WS open 即写入声明命令(行缓冲在 shell
              // 读取前安全,不带换行,用户过目后回车执行);sendInput 非 open 态静默丢——必须在
              // open 后写,连接前写会被丢(初版缺陷根因),一次性
              if (s === 'open' && !seedSent && typeof params.seedCmd === 'string' && params.seedCmd !== '') {
                seedSent = true;
                socket?.sendInput(params.seedCmd);
              }
              if (s !== 'closed' || cancelled || exited) {
                if (reused && s === 'closed' && !cancelled) dead = true; // 复用面 close 即死档信号
                return;
              }
              if (disconnectShown || term === null) return;
              disconnectShown = true;
              term.write(`\r\n\x1b[90m[${t('Disconnected — reconnect to restore', '连接已断开——重连将恢复')}]\x1b[0m`);
            },
          });
          term.onData((d) => socket?.sendInput(d));
          // 选区工具条:选区清空即隐;mouseup 落点定条位(容器相对坐标,钳制到容器内)
          const onMouseUp = (e: MouseEvent): void => {
            const sel = term?.getSelection() ?? '';
            if (sel.trim() === '') return;
            // client 坐标=视觉 px,absolute 条在 zoom 子树内样式 px=本地值——zoomScale 归一
            const z = zoomScale();
            const rect = container.getBoundingClientRect();
            setSelBar({ x: (e.clientX - rect.left) / z, y: (e.clientY - rect.top) / z, text: sel.trim() });
          };
          container.addEventListener('mouseup', onMouseUp);
          term.onSelectionChange(() => {
            if ((term?.getSelection() ?? '').trim() === '') setSelBar(null);
          });
          const offMouseUp = (): void => container.removeEventListener('mouseup', onMouseUp);
          cleanupExtra.current = offMouseUp;
          syncSize();
          observer = new ResizeObserver(syncSize);
          observer.observe(container);
          if (!reused) return; // 首挂/记账重连:既有语义(断连提示一行,无回退面)
          // G14.2xx 复用面回退等待:死档(error/close 且零数据帧)→ 弃旧换新再来一轮;
          // 活档(replay 到达)或卸载 → 原地常驻。100ms 片轮询,卸载即出
          await new Promise<void>((r) => {
            const t = setInterval(() => {
              if (cancelled || dead || sawFrame || exited) {
                clearInterval(t);
                r();
              }
            }, 100);
          });
          if (cancelled || !dead || sawFrame || exited) return;
          setSocketError(null); // 回退新开=旧档报错已兑现(「pty not found」),新会话不应再背旧错条
          if (term !== null) {
            allocCols = term.cols;
            allocRows = term.rows;
          }
          observer?.disconnect();
          socket?.dispose();
          term?.dispose();
          termRef.current = null;
          socket = null;
          term = null;
          observer = null;
          sentSize = '';
          prevPtyId = ptyId;
          ptyId = undefined;
          // loop 继续:ptyId undefined → 走首挂分配(上轮) + onPtyAllocated 记账
        }
      } catch (err) {
        if (!cancelled) setSocketError(err instanceof Error ? err.message : String(err));
      }
    })();

    // 字体预设热更(字体一致性面):预设切换重读 --font-mono/--f-code 热更选项,
    // canvas 度量随字变 → refit 重同步 pty 尺寸(不适配会错行)
    const onFontPreset = (): void => {
      if (term === null || fit === null) return;
      const spec = terminalFontSpec();
      term.options.fontFamily = spec.family;
      term.options.fontSize = spec.size;
      syncSize();
    };
    const onAppBg = (): void => {
      if (term !== null) term.options.theme = terminalThemeFor(backgroundRef.current);
    };
    window.addEventListener('sunshinex:font-preset', onFontPreset);
    window.addEventListener(APP_BG_EVENT, onAppBg);
    return () => {
      cancelled = true;
      unwatchTheme?.();
      unwatchTheme = null;
      window.removeEventListener('sunshinex:font-preset', onFontPreset);
      window.removeEventListener(APP_BG_EVENT, onAppBg);
      cleanupExtra.current?.();
      cleanupExtra.current = null;
      observer?.disconnect();
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      socket?.dispose();
      term?.dispose(); // 不 killPty——kill 归 App 关标签链(pty 生命周期属标签不属渲染)
    };
    // ptyIdFor/onPtyAllocated 由 App useCallback 稳定注入(inline 箭头会令本 effect 随 App 重渲染重跑)
  }, [conn, sessionId, uid, ptyIdFor, onPtyAllocated]);

  if (fallback) return <div className="sx-pty-fallback">{t('Terminal rendering requires a real browser window', '终端渲染需要真浏览器窗口')}</div>;
  return (
    <div className="sx-pty" style={{ height: '100%' }}>
      {socketError !== null && <div className="sx-pty-error">{socketError}</div>}
      {exitCode !== null && <div className="sx-pty-exited">{t(`Process exited (code ${exitCode})`, `进程已退出(code ${exitCode})`)}</div>}
      {/* 高度链:.sx-tabbody(flex 定高)→ .sx-pty → 容器——sx-pty-* 样式归 G8b-e(app.css 冻结),
          FitAddon 量的是容器盒,须满高才可 fit */}
      <div ref={containerRef} className="sx-pty-term" style={{ height: '100%' }} />
      {selBar !== null && (
        <div
          className="files-selbar"
          style={{ position: 'absolute', top: Math.max(0, selBar.y - 34), left: Math.max(selBar.x - 40, 8) }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => {
              // 终端片段也走简标识芯片(⟦终端片段⟧),原文入账本发送期展开;
              // 铸造走 mintSnippetToken——同类二铸 ·N,固定 token 会把先选内容互覆
              const token = mintSnippetToken('term');
              window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { kind: 'ref', token, content: selBar.text } }));
              setSelBar(null);
            }}
          >
            {t('Add to current task', '添加到当前任务')}
          </button>
          {onSideAsk !== undefined && (
            <button
              type="button"
              onClick={() => {
                onSideAsk(selBar.text);
                setSelBar(null);
              }}
            >
              {t('Ask in side chat', '在辅助会话中提问')}
            </button>
          )}
          <TipButton
            className="files-selbar-copy"
            label="copy selection"
            tip=""
            icon={copyStatus === 'ok' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => copySelection(selBar.text)}
          />
        </div>
      )}
    </div>
  );
}
