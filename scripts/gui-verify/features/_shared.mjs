/**
 * 驱动器共享 DOM 助手与常量（D138 收敛单点）：四 feature 驱动器逐字复制的头部助手族收编此处
 * （waitNode/waitGone/clickAria/waitReloaded/reload/settlePaint/typeGoal + 视口常量），改一处全生效。
 * 约定：evalJs/send 由 ctx 注入（CDP Runtime.evaluate 与命令包装）；aria-label 候选 en/zh 双语随语言档；
 * 助手体内字符串是发往浏览器的求值源码（单引号拼接形态），改措辞须同步两侧断言。
 */

/** 桌面验证视口（宽布局常量：窄窗进收图标/抽屉侧栏/选项条隐现态，锚点面分叉） */
export const VIEWPORT = { width: 1440, height: 900 };

/** 视口覆写单点（Emulation.setDeviceMetricsOverride 包装）：缺省=VIEWPORT 桌面档，dpr 随调用面 */
export function setViewport(send, { width = VIEWPORT.width, height = VIEWPORT.height, deviceScaleFactor = 1 } = {}) {
  return send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
}

/** 等待出现：expr 求值非空即过（节点/状态在座断言），120ms 轮询、超时抛中文定位错误 */
export const waitNode = (evalJs, expr, timeoutMs, label) =>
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

/** 等待消失：expr 求值恒空即过（行灭/面板收起/弹窗关闭断言） */
export const waitGone = (evalJs, expr, timeoutMs, label) =>
  evalJs(
    '(async () => {' +
      'const t0 = Date.now();' +
      'for (;;) {' +
        'let n = null; try { n = (' + expr + '); } catch { n = null; }' +
        'if (!n) return true;' +
        'if (Date.now() - t0 > ' + timeoutMs + ') throw new Error(' + JSON.stringify(`等待消失超时（${timeoutMs}ms）：${label}`) + ');' +
        'await new Promise((r) => setTimeout(r, 120));' +
      '}' +
    '})()',
  );

/** 按 aria-label 精确匹配点钮（labels=en/zh 双语候选；精确等值防前缀撞名——如 Delete X vs Delete X-renamed） */
export const clickAria = async (evalJs, labels, what) => {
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

/** 导航就绪轮询（reload 期 Runtime.evaluate 会暂态报错——吞掉继续轮，#root 回来即过） */
const waitReloaded = async (evalJs, timeoutMs) => {
  const t0 = Date.now();
  for (;;) {
    try {
      if (await evalJs(`document.readyState === 'complete' && !!document.querySelector('#root')`)) return;
    } catch { /* 导航中暂态 */ }
    if (Date.now() - t0 > timeoutMs) throw new Error(`页面重载就绪超时（${timeoutMs}ms）`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

/** 页面重载（reload 调度挪进 setTimeout 0——evaluate 自身不被导航打断）+ 就绪轮询 */
export const reload = async (evalJs) => {
  await evalJs(`setTimeout(() => location.reload(), 0)`);
  await waitReloaded(evalJs, 20_000);
};

/** 截图前沉淀：welcome=true 等欢迎 composer 镶边（选项条在场=壳整帧成形）；双 rAF=合成器出帧后截，
 *  防拍到启动中间帧（DOM 断言已过但最近呈现帧可能是上一态） */
export const settlePaint = async (evalJs, welcome = true) => {
  if (welcome) await waitNode(evalJs, `document.querySelector('.welcome-options-bar')`, 10_000, 'composer 镶边（选项条）');
  await evalJs(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
};

/** 受控 textarea 填值（React 受控件：原生 value 原型 setter + input 事件冒泡），回读断言 React 态真接住。
 *  消费面：welcome goal 输入（onChange 里含 '/' 即触发技能清单惰性拉取——use-welcome-slash） */
export const typeGoal = async (evalJs, value) => {
  const filled = await evalJs(
    '(() => {' +
      'const el = document.querySelector(\'textarea[aria-label="welcome goal"]\');' +
      'if (!el) throw new Error("textarea[aria-label=welcome goal] 不在场");' +
      'const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;' +
      'setter.call(el, ' + JSON.stringify(value) + ');' +
      'el.dispatchEvent(new Event("input", { bubbles: true }));' +
      'return el.value;' +
    '})()',
  );
  if (filled !== value) throw new Error(`草稿输入回读不符：期望 ${value.length} 字 实得 ${filled.length} 字`);
};
