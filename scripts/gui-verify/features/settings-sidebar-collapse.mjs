/**
 * 设置侧栏收窄折叠驱动器（scripts/cdp-scan.mjs 等九个一次性 CDP 探针的迁移落点；人读镜像 docs/verify-gui/features/settings-sidebar-collapse.md）。
 * 真实用户路径：设置入口 → 设置壳侧栏 → 视口宽度阶跃扫一遍 → 断点带断言 → 收起/展开双态截图。
 * 判据源=SettingsShell.tsx:179-191（COLLAPSE_AT=1002=THREAD_FILL_MAX_PX+220；滞回 +120=1122 才翻回展开；
 * 中间带 [1002,1122) 保持现态=容忍带；RO 锚=document.documentElement contentRect×zoomScale）。
 * 断言失败阈值沿用 cdp-scan.mjs expect 逻辑：iw≥1122 期望展开 / iw<1002 期望收起 / 中间带不判。
 * 锚点走语义 class（SettingsShell.tsx:333 nav.sx-settings-menu / sx-settings-collapsed 收起类），
 * 禁坐标；每采样 DOM 断言失败即 throw（drive 路由 catch 后非零退出）；
 * expanded/collapsed/re-expanded 三态截图证据落 .audit/gui-verify/。
 */
export const id = 'settings-sidebar-collapse';
export const description = '设置侧栏：宽度阶跃扫描断点带（≥1122 展开 / <1002 收起 / 滞回带容忍）+ 双态截图';

/** 等待出现：expr 求值非空即过，页内轮询（awaitPromise 单往返），超时 throw */
const waitNode = (evalJs, expr, timeoutMs, label) =>
  evalJs(
    '(async () => {' +
      'const t0 = Date.now();' +
      'for (;;) {' +
        'let n = null; try { n = (' + expr + '); } catch { n = null; }' +
        'if (n) return true;' +
        'if (Date.now() - t0 > ' + timeoutMs + ') throw new Error(' + JSON.stringify(`等待出现超时（${timeoutMs}ms）：${label}`) + ');' +
        'await new Promise((r) => setTimeout(r, 120));' +
      '}' +
    '})()',
  );

/** 按 aria-label 精确匹配点钮（labels=en/zh 双语候选） */
const clickAria = async (evalJs, labels, what) => {
  const ok = await evalJs(
    '(() => {' +
      'const btn = [...document.querySelectorAll("button")].find((b) => ' +
        JSON.stringify(labels) + '.includes((b.getAttribute("aria-label") || "").trim()));' +
      'if (!btn) return false;' +
      'btn.click(); return true;' +
    '})()',
  );
  if (!ok) throw new Error(`按钮不在场：${what}（aria-label 候选：${labels.join(' | ')}）`);
};

/** 读侧栏实时面（iw/nav 类/导航宽）——cdp-scan.mjs 采样表达式原样迁移 */
const sampleOf = (evalJs) =>
  evalJs(
    '(() => {' +
      'const nav = document.querySelector(".sx-settings-menu");' +
      'return nav ? { iw: Math.round(innerWidth), collapsed: nav.className.includes("collapsed"), navW: Math.round(nav.getBoundingClientRect().width) } : null;' +
    '})()',
  );

/** 等侧栏折叠态落定到期望值（RO→setState→重渲异步链；轮询至满足，超时 throw 带末采样） */
const waitCollapsed = async (evalJs, expect, timeoutMs, label) => {
  const t0 = Date.now();
  for (;;) {
    const s = await sampleOf(evalJs);
    if (s !== null && s.collapsed === expect) return s;
    if (Date.now() - t0 > timeoutMs) {
      throw new Error(`侧栏折叠态未落定：${label}（期望 collapsed=${expect}，末采样 ${JSON.stringify(s)}）`);
    }
    await new Promise((r) => setTimeout(r, 120));
  }
};

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;

  // 0. 起始稳定宽视口（宽布局常量：窄窗锚点面分叉）；dpr 回读沿用 cdp-scan 原样
  const dpr = await evalJs('window.devicePixelRatio');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: dpr, mobile: false });

  // 1. 打开设置（前次半程壳已在场则幂等跳过；判壳用 ul.sx-settings-nav——壳根 nav.sx-settings-menu
  //    收起类本身就待测，不能当就绪信号）
  const shellOpen = await evalJs(`!!document.querySelector('ul.sx-settings-nav')`);
  if (!shellOpen) {
    await clickAria(evalJs, ['open settings'], '设置入口钮');
    await waitNode(evalJs, `document.querySelector('ul.sx-settings-nav')`, 8000, '设置壳导航');
  }
  // 侧栏在场且宽视口下展开态落定（1440 ≥ 1122 → 必展开；不展开即判据已坏）
  await waitNode(evalJs, `document.querySelector('.sx-settings-menu')`, 8000, '设置侧栏 nav.sx-settings-menu');
  await waitCollapsed(evalJs, false, 4000, '起始 1440 宽应展开');

  // 2. 宽度阶跃扫描（序列沿用 cdp-scan.mjs 原样：先降后升，覆盖滞回带双向穿越）。
  //    每档：Emulation 置宽 → 期望为布尔时轮询折叠态落定（RO 异步链，等满即断言）；
  //    期望为带（band）时只停留记录不判（滞回带按设计保持现态）。任一样本越带即 throw。
  let sawCollapsed = false;
  let shotExpanded = false;
  let shotCollapsed = false;
  let shotReExpanded = false;
  const widths = [1203, 1150, 1122, 1090, 1040, 1002, 990, 980, 950, 900, 980, 1040, 1090, 1122, 1150, 1203, 1400];
  for (const w of widths) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: dpr, mobile: false });
    const expect = w >= 1122 ? false : w < 1002 ? true : 'band';
    let s;
    if (expect === 'band') {
      await new Promise((r) => setTimeout(r, 300)); // 带内停留：现态保持即合法，只记录
      s = await sampleOf(evalJs);
      if (s === null) throw new Error(`带内采样丢失 .sx-settings-menu（set=${w}）`);
    } else {
      s = await waitCollapsed(evalJs, expect, 3000, `set=${w}`);
    }
    log(`set=${w}  iw=${s.iw}  collapsed=${s.collapsed}  navW=${s.navW}  expect=${expect === 'band' ? 'band' : expect}  ${expect === 'band' || s.collapsed === expect ? 'OK' : '<<< WRONG'}`);
    if (s.collapsed === true && !sawCollapsed) {
      sawCollapsed = true;
      await shot('collapsed'); // 首个收起样本（含图标态侧栏全貌）
    }
    if (!shotExpanded && s.collapsed === false) {
      shotExpanded = true;
      await shot('expanded'); // 首个展开样本（下行起点，宽侧栏全貌）
    }
    if (sawCollapsed && !shotReExpanded && s.collapsed === false && w > 1002) {
      shotReExpanded = true;
      await shot('re-expanded'); // 上行穿越 1122 滞回翻回展开（滞回正确性证据）
    }
  }
  // 下行必曾收起、上行必曾翻回展开——序列走完仍无收起样本=断点带整体失效
  if (!sawCollapsed) throw new Error('扫描全程未出现收起态（<1002 带断言未生效）');
  if (!shotReExpanded) throw new Error('扫描上行未观测到滞回翻回展开（≥1122 带断言未生效）');

  // 3. 复位视口（覆盖扫描尾档 override，留给后续 drive 一个确定的宽视口态）
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: dpr, mobile: false });
}
