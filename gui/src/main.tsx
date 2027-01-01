import React from 'react';
import { freezeProbeInit } from './freeze-probe';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyZoom, readZoomPref, zoomScale } from './ui-zoom';
import { initGuiLanguage } from './i18n';
import { applyFontPreset, readFontPreset } from './font-preset';
import { syncPalette } from './palette';
import { installSuperellipseAA } from './superellipse-aa';
import { applyCodeFontSize, applyUiFontSize, readCodeFontSize, readUiFontSize } from './font-size';
import { applyUiMode, readUiMode } from './ui-mode';
import { applyCodeFont, readCodeFont } from './code-font';
import { applyBubbleTheme } from './bubble-theme';
import { applyCodeTheme } from './code-theme';
import { applyAppBackground } from './app-background';
import { applySpinnerPreset, readSpinnerPreset } from './spinner-preset';
import { applyUsageStats, readUsageStats } from './usage-stats';
import { applyArtifactCards, readArtifactCards } from './artifact-cards';
import { applyConciseMode, readConciseMode } from './concise-mode';
import { installTouchModeTracker, shouldShowTooltip } from './touch-hover';
import { initPillsTightObserver, initPopClampObserver } from './dom-observers';
import { installModalMotion } from './modal-motion';
import './app.css';
import './tool-io.css'; // 工具展开体 I/O 井统一单点(免触 app.css 用户在途编辑面)
import './expose-gate.css'; // 远程连接门面微调(同上:单独成文件,不触 app.css 在途编辑面)
import './modal-motion.css'; // 全局弹窗淡入/退场过渡(单点)
import './theme-presets.css'; // 配色/字体/代码/气泡预设（下拉 + 预览）
import './content-preview.css'; // md 表格操作钮 + 全局表格/代码预览弹窗
import './app-background.css'; // 全局底层背景图片 + 半透明面
import './spinner-presets.css'; // 运行中指示器样式预设（单色 SVG 字形）
import './surfaces/surfaces.css'; // A2UI 表面渲染样式
import { registerA2uiBlock } from './surfaces/blocks/register';
import { registerHtmlAppBlock } from './surfaces/html-app/register';
import 'katex/dist/katex.min.css'; // 数学公式管线(remark-math+rehype-katex):字体与排版样式全局一份

/**
 * G3 挂载点：App 自装配（无 props）——token 门面（URL ?token= / localStorage 持久）与
 * 连接装配（VITE_SERVE_URL 缺省 location.origin）都在 App 内单点；此处只挂 root。
 */
// 界面放缩先于挂载落根节点(通用·界面与外观;根 zoom 全域等比,见 ui-zoom.ts)
applyZoom(readZoomPref());
applyFontPreset(readFontPreset());
syncPalette(); // 配色先于挂载落根(data-theme 已由 index.html 引导落定)
installSuperellipseAA(); // 超椭圆低 DPR 预抗锯齿补偿 / Electron CPU 光栅化标定(见 superellipse-aa.ts)
installModalMotion(); // 全局弹窗打开/关闭过渡(退场残影单点，见 modal-motion.ts)
applyUiFontSize(readUiFontSize());
applyCodeFontSize(readCodeFontSize());
applyUiMode(readUiMode());
initGuiLanguage(); // 启动语言先于挂载(localStorage 缓存→浏览器语言;真源=daemon settings,装配后覆写,见 i18n.ts)
applyCodeFont(readCodeFont());
applyBubbleTheme();
applyCodeTheme();
applyAppBackground();
applySpinnerPreset(readSpinnerPreset());
applyUsageStats(readUsageStats());
applyArtifactCards(readArtifactCards());
applyConciseMode(readConciseMode()); // 用量统计显隐(默认开;关=圆环弹层留百分比/轮尾与运行行隐步数 tokens/会话卡隐轮次步数)
registerA2uiBlock(); // a2ui 围栏块懒加载接线（先于挂载注册，流式首帧即可命中）
registerHtmlAppBlock(); // html-app 动态 HTML 围栏块
const root = document.getElementById('root');
if (root === null) throw new Error('gui: #root not found');
createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// 开机画面收尾(index.html #boot):「全部加载到位才显内容,否则显示
// loading」——收尾由 App 壳内容就绪驱动(连接+恢复链+快照播种到位)调 __sxBootDone;
// index.html 内置 8s 兜底,应用卡死不留死屏

// G14.74b 全局悬浮提示：单例 fixed 气泡（完全不参与布局——伪元素气泡在 hover 期参与布局，
// 会把滚动容器撑出假滚动条）。随锚点视口定位：上方优先、放不下翻下方、左右夹持不出窗；
// 滚动/改窗即隐；data-tip 变化（如复制→已复制）经 MutationObserver 实时跟字
(() => {
  installTouchModeTracker();
  let tip: HTMLDivElement | null = null;
  let anchor: Element | null = null;
  let suppressAnchor: Element | null = null;
  let obs: MutationObserver | null = null;
  const showFor = (t: Element): void => {
    hide();
    anchor = t;
    tip = document.createElement('div');
    tip.id = 'global-tip';
    document.body.appendChild(tip);
    place();
    obs = new MutationObserver(place);
    obs.observe(t, { attributes: true, attributeFilter: ['data-tip'] });
  };
  const place = (): void => {
    if (tip === null || anchor === null) return;
    tip.textContent = anchor.getAttribute('data-tip') ?? '';
    // tip 随根缩放(「全局 hover 弹窗跟随放大」):fixed 偏移吃本地 px
    // (跨空间契约),目标视觉位 /zoomScale 一次落位即精确,渲染尺寸与全 UI 同倍
    const z = zoomScale();
    tip.style.left = '0px';
    tip.style.top = '0px';
    const r = anchor.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    // 意图视觉位(与 gBCR/innerWidth 同域)
    let iv: number;
    let it: number;
    // G14.106/G14.188 data-tip-pos="right":贴侧栏右缘(主对话左缘)垂直居中——不盖会话行(用户裁定);
    //  12→4:紧贴边线,不探入正文
    if (anchor.getAttribute('data-tip-pos') === 'right') {
      const menu = anchor.closest('.sx-menu');
      const edge = menu !== null ? menu.getBoundingClientRect().right + 4 : r.right + 8;
      iv = Math.max(8, Math.min(edge, window.innerWidth - tr.width - 8));
      it = Math.max(8, Math.min(r.top + r.height / 2 - tr.height / 2, window.innerHeight - tr.height - 8));
    } else {
      // :默认显示在锚点上方;顶层元素(顶部无空间,下方有)翻到下方;
      // 特殊侧面位走 data-tip-pos="right"(既有)
      const below = r.top < tr.height + 10;
      iv = Math.max(8, Math.min(r.left + r.width / 2 - tr.width / 2, window.innerWidth - tr.width - 8));
      it = Math.max(8, below ? r.bottom + 6 : r.top - tr.height - 6);
    }
    it = Math.max(8, Math.min(it, window.innerHeight - tr.height - 8));
    // 意图视觉位 /zoomScale 落本地 px(fixed 偏移渲染 ×根 zoom,一次除即精确落位)
    tip.style.left = `${Math.round(iv / z)}px`;
    tip.style.top = `${Math.round(it / z)}px`;
  };
  const hide = (): void => {
    if (tip !== null) tip.remove();
    tip = null;
    anchor = null;
    obs?.disconnect();
    obs = null;
  };
  document.addEventListener('mouseover', (e) => {
    const t = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
    if (t === null || t.getAttribute('data-tip') === '' || t === anchor) return;
    if (t === suppressAnchor) {
      suppressAnchor = null;
      return;
    }
    if (!shouldShowTooltip(t)) return; // 触摸模式下交互控件(按钮/菜单/跳转行)不弹 hover 提示，避免覆盖点击结果
    showFor(t);
  });
  document.addEventListener('pointerdown', (e) => {
    const el = e.target instanceof Element ? e.target : null;
    const hit = el?.closest('[data-tip]') ?? null;
    if (tip !== null) {
      // 点击外部或交互控件一律先收旧 tip；再次点击同一纯信息项则收起并抑制紧随的合成 mouseover 复弹
      if (hit === anchor) suppressAnchor = anchor;
      hide();
      return;
    }
    // 触摸模式点击纯 hover 信息项（如顶栏会话名称）：主动弹出（兼容 iOS/微信点击裸 span 不发合成 mouseover）
    if (e.pointerType === 'touch' && hit !== null && hit.getAttribute('data-tip') !== '' && shouldShowTooltip(hit)) {
      if (hit === suppressAnchor) {
        suppressAnchor = null;
        return;
      }
      showFor(hit);
    }
  }, true);
  document.addEventListener('mouseout', (e) => {
    const from = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
    const to = e.relatedTarget instanceof Element ? e.relatedTarget.closest('[data-tip]') : null;
    if (from !== null && from === anchor && to !== anchor) hide();
  });
  window.addEventListener('scroll', hide, { capture: true, passive: true });
  window.addEventListener('resize', hide);
  // G14.201 锚点卸载残留:悬停中锚点被 React 移除(展开侧边栏后按钮卸载)时 mouseout 不可靠——
  // DOM 一变即校验锚点是否仍在文档,不在即隐(否则 tooltip 残留盖内容)
  const domObs = new MutationObserver(() => {
    if (anchor !== null && !anchor.isConnected) hide();
  });
  domObs.observe(document.body, { childList: true, subtree: true });
})();

// (实测驱动,无固定切割线):composer 底栏溢出管理器——三处 composer
// (主 dock/欢迎/辅助对话同走 ComposerCard 的 .sx-composer-foot)统一监听:溢出>1px 挂
// 弹层视口钳位器(「弹窗尽量动态显示在视口内,可左右移动」):开出的
// 弹层(.sx-menu-pop/.pill-pop/.proj-pop)若越出视口缘,水平 translate 平移回视口内(动态左右
// 移动,不改锚定语义);弹层开关经 MO 重扫,侧栏开合/缩窗经面板 RO 与 resize 重扫,复位不残留。
// 「分支弹窗还是被侧栏挤走」根修:可用区=视口∩最近 .sx-main/.sx-sidebar
// (右栏是兄弟层压在主对话区上,只钳视口=弹窗可被侧栏盖住);量测前清上次 translate 防污染。
// 4A-1 实现迁至 ./dom-observers.ts 单点可测:流式转录不再触发全文档弹层扫描
// (MO 只认新增弹层节点,尺寸变化只听面板级 RO,rAF 合并批量钳位)。
initPopClampObserver();

// pills-tight(收「完全访问」标签/模型 pill 箭头,模型名转右缘渐隐省略;思考强度恒显——
// 名字按 flex 实际空间收缩,);无溢出且距上次
// 切换>400ms 时试摘——试摘前隐藏克隆量「展开态实际宽度」,展开装得下才真摘(否则塌缩态装得
// 下→摘→复溢→重挂 400ms 频闪;旧「靠下一帧 RO 回收」在 foot 自身盒不变时恒成立不了)。
// 4A-1 实现迁至 ./dom-observers.ts 单点可测:监听收窄到 foot 局部 MO+RO(per-foot 状态),
// 探针期 probe-lock + 溢出宽缓存彻底关死塌缩态 60fps 克隆量宽回路;异步模型名/语言加载
// 只变 foot 子节点文本(RO 不触发)仍由 foot 局部 MO 顺带重判,手机端不漏挂。
initPillsTightObserver();

freezeProbeInit(); // 冻结探针(localStorage 门控,默认关)
