import React from 'react';
import { freezeProbeInit } from './freeze-probe';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyZoom, readZoomPref, zoomScale } from './ui-zoom';
import { applyFontPreset, readFontPreset } from './font-preset';
import { syncPalette } from './palette';
import { installSuperellipseAA } from './superellipse-aa';
import { applyCodeFontSize, applyUiFontSize, readCodeFontSize, readUiFontSize } from './font-size';
import { applyUiMode, readUiMode } from './ui-mode';
import { applyDarkBubbles, applyDarkCode, readDarkBubbles, readDarkCode } from './dark-surfaces';
import { applyUsageStats, readUsageStats } from './usage-stats';
import { applyArtifactCards, readArtifactCards } from './artifact-cards';
import { applyConciseMode, readConciseMode } from './concise-mode';
import { installTouchModeTracker, shouldShowTooltip } from './touch-hover';
import './app.css';
import './tool-io.css'; // 工具展开体 I/O 井统一单点(免触 app.css 用户在途编辑面)
import './expose-gate.css'; // 远程连接门面微调(同上:单独成文件,不触 app.css 在途编辑面)
import 'katex/dist/katex.min.css'; // 2026-10-25 数学公式管线(remark-math+rehype-katex):字体与排版样式全局一份

/**
 * G3 挂载点：App 自装配（无 props）——token 门面（URL ?token= / localStorage 持久）与
 * 连接装配（VITE_SERVE_URL 缺省 location.origin）都在 App 内单点；此处只挂 root。
 */
// 界面放缩先于挂载落根节点(通用·界面与外观;根 zoom 全域等比,见 ui-zoom.ts)
applyZoom(readZoomPref());
applyFontPreset(readFontPreset());
syncPalette(); // 配色先于挂载落根(data-theme 已由 index.html 引导落定)
installSuperellipseAA(); // 超椭圆低 DPR 预抗锯齿补偿 / Electron CPU 光栅化标定(见 superellipse-aa.ts)
applyUiFontSize(readUiFontSize());
applyCodeFontSize(readCodeFontSize());
applyUiMode(readUiMode());
applyDarkBubbles(readDarkBubbles());
applyDarkCode(readDarkCode());
applyUsageStats(readUsageStats());
applyArtifactCards(readArtifactCards());
applyConciseMode(readConciseMode()); // 用量统计显隐(默认开;关=圆环弹层留百分比/轮尾与运行行隐步数 tokens/会话卡隐轮次步数)
const root = document.getElementById('root');
if (root === null) throw new Error('gui: #root not found');
createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// 开机画面收尾(index.html #boot):2026-11-25 用户裁定「全部加载到位才显内容,否则显示
// loading」——收尾改由 App 壳内容就绪驱动(连接+恢复链+快照播种到位)调 __sxBootDone,
// 此处不再首帧自动放行(旧双 rAF=首 paint 即淡出,内容随后慢慢渗入即本轮报障根因);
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
    // tip 随根缩放(2026-10-29 用户裁定「全局 hover 弹窗跟随放大」):撤 zoom=1 豁免——新版 zoom
    // 语义下子树 used zoom 仍=根 zoom,豁免既不生效(渲染仍放大)又让两轮回测的单步补差只收敛
    // 75%(位置飞 25%,实测截图);撤豁免后 fixed 偏移吃本地 px(跨空间契约),目标视觉位 /zoomScale
    // 一次落位即精确,渲染尺寸与全 UI 同倍
    const z = zoomScale();
    tip.style.left = '0px';
    tip.style.top = '0px';
    const r = anchor.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    // 意图视觉位(与 gBCR/innerWidth 同域)
    let iv: number;
    let it: number;
    // G14.106/G14.188 data-tip-pos="right":贴侧栏右缘(主对话左缘)垂直居中——不盖会话行(用户裁定);
    // 2026-10-24 用户裁定 12→4:紧贴边线,不探入正文
    if (anchor.getAttribute('data-tip-pos') === 'right') {
      const menu = anchor.closest('.sx-menu');
      const edge = menu !== null ? menu.getBoundingClientRect().right + 4 : r.right + 8;
      iv = Math.max(8, Math.min(edge, window.innerWidth - tr.width - 8));
      it = Math.max(8, Math.min(r.top + r.height / 2 - tr.height / 2, window.innerHeight - tr.height - 8));
    } else {
      // 2026-10-24 用户裁定:默认显示在锚点上方;顶层元素(顶部无空间,下方有)翻到下方;
      // 特殊侧面位走 data-tip-pos="right"(既有)。旧实现 below 算而未用恒取 max=恒下方,此为根因
      const below = r.top < tr.height + 10;
      iv = Math.max(8, Math.min(r.left + r.width / 2 - tr.width / 2, window.innerWidth - tr.width - 8));
      it = Math.max(8, below ? r.bottom + 6 : r.top - tr.height - 6);
    }
    it = Math.max(8, Math.min(it, window.innerHeight - tr.height - 8));
    // 意图视觉位 /zoomScale 落本地 px(fixed 偏移渲染 ×根 zoom,一次除即精确落位;旧两轮回测
    // 为 zoom=1 豁免态的模型差补偿,单步只收敛 75%=位置飞 25%,随豁免一并退役)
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

// 2026-10-24 用户裁定(实测驱动,无固定切割线):composer 底栏溢出管理器——三处 composer
// (主 dock/欢迎/辅助对话同走 ComposerCard 的 .sx-composer-foot)统一监听:溢出>1px 挂
// 弹层视口钳位器(2026-10-24 用户裁定「弹窗尽量动态显示在视口内,可左右移动」):开出的
// 弹层(.sx-menu-pop/.pill-pop/.proj-pop)若越出视口缘,水平 translate 平移回视口内(动态左右
// 移动,不改锚定语义);关开/缩窗经 MO+resize 重扫,复位不残留。
(() => {
  // 2026-11-09 用户实测「分支弹窗还是被侧栏挤走」根修:右栏是兄弟层压在主对话区上(非裁剪祖先),
  // 只钳视口=弹窗可越过主区右缘被侧栏盖住——可用区改=视口∩最近 .sx-main(缺席回退视口);
  // 主区宽度变化(开合侧栏/拖宽)经 RO 即重扫(此前只听 DOM 插入与 window resize,侧栏开合两不沾)。
  // 量测前清上次 translate(与组件自身 transform 独立属性,残留即污染量测)
  const clampPop = (el: Element): void => {
    const h = el as HTMLElement;
    h.style.translate = '';
    const b = h.getBoundingClientRect();
    if (b.width === 0) return;
    // 宿主面板边界(2026-11-09 用户实测审查页分支下拉仍挤走):主对话区或右侧栏——审查页分支下拉
    // 锚在右栏内,closest('.sx-main') 为空=只钳视口,既不缩宽也不左移
    const panel = h.closest('.sx-main, .sx-sidebar')?.getBoundingClientRect();
    let left = 4;
    let right = window.innerWidth - 4;
    if (panel !== undefined) {
      left = Math.max(left, panel.left + 4);
      right = Math.min(right, panel.right - 4);
    }
    let dx = 0;
    if (b.right > right) dx = right - b.right;
    if (b.left + dx < left) dx = left - b.left;
    h.style.translate = dx !== 0 ? `${Math.round(dx)}px 0` : '';
  };
  const scan = (): void => {
    document.querySelectorAll('.sx-menu-pop, .pill-pop, .proj-pop').forEach(clampPop);
  };
  const mo = new MutationObserver(() => scan());
  mo.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', scan);
  const ro = new ResizeObserver(scan);
  ro.observe(document.documentElement);
  const observeMains = (): void => {
    document.querySelectorAll('.sx-main, .sx-sidebar').forEach((m) => ro.observe(m));
  };
  observeMains();
  const mo2 = new MutationObserver(observeMains);
  mo2.observe(document.body, { childList: true, subtree: true });
  scan();
})();

// pills-tight(收「完全访问」标签/箭头与 effort 徽标,模型名转右缘渐隐省略);无溢出且距上次
// 切换>400ms 时试摘——试摘前隐藏克隆量「展开态实际宽度」,展开装得下才真摘(否则塌缩态装得
// 下→摘→复溢→重挂 400ms 频闪;旧「靠下一帧 RO 回收」在 foot 自身盒不变时恒成立不了)。
(() => {
  const managed = new WeakSet<Element>();
  let lastToggle = 0;
  const ro = new ResizeObserver((entries) => {
    for (const entry of entries) judge(entry.target as HTMLElement);
  });
  /** 展开态(摘 pills-tight)内容实际宽:克隆脱流 max-content 量宽——scrollWidth 只对可见
   *  flex 线有意义,塌缩态下量不出展开宽;position:absolute+width:max-content 解除容器钳 */
  const expandedOverflows = (el: HTMLElement): boolean => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.classList.remove('pills-tight');
    clone.setAttribute('aria-hidden', 'true');
    clone.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:max-content;left:0;top:0;';
    el.parentElement?.appendChild(clone);
    const w = clone.scrollWidth;
    clone.remove();
    return w > el.clientWidth + 1;
  };
  const judge = (el: HTMLElement): void => {
    const lbl = el.querySelector<HTMLElement>('.model-pill .pill-label');
    const lblClipped = lbl !== null && lbl.scrollWidth > lbl.clientWidth + 1;
    const over = el.scrollWidth - el.clientWidth;
    const tight = el.classList.contains('pills-tight');
    if (!tight && (over > 1 || lblClipped)) {
      el.classList.add('pills-tight');
      lastToggle = Date.now();
    } else if (tight && over <= 1 && !lblClipped && Date.now() - lastToggle > 400 && !expandedOverflows(el)) {
      el.classList.remove('pills-tight'); // 展开确能装下才摘(400ms 最小保持防抖)
      lastToggle = Date.now();
    }
  };
  const scan = (): void => {
    for (const foot of document.querySelectorAll<HTMLElement>('.sx-composer-foot')) {
      if (!managed.has(foot)) {
        managed.add(foot);
        ro.observe(foot);
      }
      // 异步模型名/语言加载只变子节点文本不变 foot 盒宽(RO 不触发):每次 DOM 变更顺带重判,
      // 避免手机端模型名加载后 pills-tight 漏挂把发送钮顶出右缘
      judge(foot);
    }
  };
  let rafId = 0;
  const scheduleScan = (): void => {
    if (rafId !== 0) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      scan();
    });
  };
  // 不监听 attributes,切换 pills-tight 不会回环触发 MutationObserver
  const mo = new MutationObserver(scheduleScan);
  mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  scan();
})();
freezeProbeInit(); // 冻结探针(localStorage 门控,默认关)
