/**
 * 设置·供应商面板 CRUD 驱动器（隔离数据域内 TEST_ 数据；人读镜像 docs/verify-gui/features/settings-providers.md）。
 * 真实用户路径：设置入口 → 供应商页签 → 空表单校验态 → 新增→保存→行在 → 编辑改名→行更新 → 两段式删除→行灭。
 * 锚点全部走 aria-label/语义 class（ProjectMenu.tsx 设置入口 / SettingsShell.tsx 页签 / ProvidersPane.tsx 面板 CRUD
 * / components.tsx EditorModal+ConfirmDeleteButton 实测登记），禁坐标；文案锚 en/zh 双语并匹配（GUI 语言随
 * 浏览器/daemon settings，断言对两语均成立）。每步 DOM 断言失败即 throw（drive 路由 catch 后非零退出），
 * 每态截图证据落 .audit/gui-verify/（pane/validation/added/edited/deleted）。
 */
export const id = 'settings-providers';
export const description = '设置→供应商：新增/保存/编辑/删除四态与表单校验';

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

/** 等待消失：expr 求值恒空即过（行灭/弹窗关闭断言） */
const waitGone = (evalJs, expr, timeoutMs, label) =>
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

/** 按文本精确匹配点钮（导航项无语义 id，textContent=双语标题） */
const clickText = async (evalJs, scopeSel, texts, what) => {
  const ok = await evalJs(
    '(() => {' +
      'const btn = [...document.querySelectorAll(' + JSON.stringify(scopeSel) + ')]' +
        '.find((b) => ' + JSON.stringify(texts) + '.includes((b.textContent || "").trim()));' +
      'if (!btn) return false;' +
      'btn.click(); return true;' +
    '})()',
  );
  if (!ok) throw new Error(`元素不在场：${what}（文本候选：${texts.join(' | ')}）`);
};

/** 供应商行标题元素表达式（行在/行灭断言的单点） */
const rowTitle = (name) =>
  '[...document.querySelectorAll("section.sx-providers .sx-rc-title")]' +
    '.find((n) => (n.textContent || "").trim() === ' + JSON.stringify(name) + ') || null';

/** 面板无错误条断言（loadError/actionError 走 ErrorBanner 行内呈现于 section.sx-providers） */
const assertNoActionError = async (evalJs) => {
  const clean = await evalJs(`!document.querySelector('section.sx-providers .sx-error-banner')`);
  if (!clean) {
    const text = await evalJs(
      '(() => { const el = document.querySelector("section.sx-providers .sx-error-banner"); return el ? el.textContent : ""; })()',
    );
    throw new Error(`面板出现错误条：${text}`);
  }
};

/** 弹窗受控输入填值（React 受控件：原生 value 原型 setter + input 事件冒泡），回读断言 React 态真接住 */
const setInput = async (evalJs, labels, value) => {
  const filled = await evalJs(
    '(() => {' +
      'const inputs = [...document.querySelectorAll(".sx-editor-modal-body input")];' +
      'const el = inputs.find((i) => ' + JSON.stringify(labels) + '.includes((i.getAttribute("aria-label") || "").trim()));' +
      'if (!el) throw new Error(' + JSON.stringify(`弹窗输入不在场：${labels.join('/')}`) +
        ' + "（现有 aria-label：" + inputs.map((i) => i.getAttribute("aria-label")).join(", ") + "）");' +
      'const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;' +
      'setter.call(el, ' + JSON.stringify(value) + ');' +
      'el.dispatchEvent(new Event("input", { bubbles: true }));' +
      'return el.value;' +
    '})()',
  );
  if (filled !== value) throw new Error(`输入回读不符：${labels.join('/')} 期望 ${value} 实得 ${filled}`);
  // 受控回写确认：React 若未接住 onChange，重渲染会把 DOM 值弹回——轮询至稳定等于期望值
  await waitNode(
    evalJs,
    '(() => {' +
      'const el = [...document.querySelectorAll(".sx-editor-modal-body input")]' +
        '.find((i) => ' + JSON.stringify(labels) + '.includes((i.getAttribute("aria-label") || "").trim()));' +
      'return el && el.value === ' + JSON.stringify(value) + ' ? el : null;' +
    '})()',
    2000,
    `${labels.join('/')} 受控值确认`,
  );
};

/** 点弹窗保存（EditorModal 尾栏 submit 钮） */
const clickModalSave = async (evalJs) => {
  const ok = await evalJs(
    '(() => {' +
      'const btn = document.querySelector(".sx-editor-modal-body button[type=submit]");' +
      'if (!btn) return false;' +
      'btn.click(); return true;' +
    '})()',
  );
  if (!ok) throw new Error('弹窗保存钮不在场（.sx-editor-modal-body button[type=submit]）');
};

/** 两段式删除一行（ConfirmDeleteButton：首击武装 sx-del-confirm，再击确认；aria-label 恒定两段同名） */
const deleteRow = async (evalJs, name) => {
  await clickAria(evalJs, [`Delete ${name}`, `删除 ${name}`], `删除钮（${name}）`);
  // 武装段是 React 重渲染产物（首击 setState）——同拍双击两段都读旧闭包 armed=false，必须等换段再击
  await waitNode(evalJs, `document.querySelector("button.sx-del-confirm")`, 3000, `删除武装段（${name}）`);
  await clickAria(evalJs, [`Delete ${name}`, `删除 ${name}`], `删除确认（${name}）`);
  await waitGone(evalJs, rowTitle(name), 10_000, `行灭（${name}）`);
};

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;

  // 0. 稳定视口 1440x900：宽布局常量（窄窗会进抽屉侧栏/导航收图标态，锚点面分叉）——快照前覆写
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  // 1. 打开设置（前次半程壳已在场则幂等跳过；入口钮 aria-label 为字面量恒英，无语言分叉。
  //    壳根=nav.sx-settings-menu，导航列表=ul.sx-settings-nav——判壳用后者）
  const shellOpen = await evalJs(`!!document.querySelector('ul.sx-settings-nav')`);
  if (!shellOpen) {
    await clickAria(evalJs, ['open settings'], '设置入口钮');
    await waitNode(evalJs, `document.querySelector('ul.sx-settings-nav')`, 8000, '设置壳导航');
  }

  // 2. 切「模型与提供方」页签（providers 组恒显非高级组），面板 section.sx-providers 在场即落点
  await clickText(evalJs, 'button.sx-settings-nav-item', ['Models & providers', '模型与提供方'], 'Providers 导航项');
  await waitNode(evalJs, `document.querySelector('section.sx-providers')`, 8000, '供应商面板');
  await shot('pane');

  // 2.5 残留清理：前次半程遗留的 TEST-provider-1* 行按真实删除路径清掉，本跑从空态开始（可重入）
  for (;;) {
    const stale = await evalJs(
      '(() => {' +
        'const el = [...document.querySelectorAll("section.sx-providers .sx-rc-title")]' +
          '.find((n) => /^TEST-provider-1/.test((n.textContent || "").trim()));' +
        'return el ? el.textContent.trim() : null;' +
      '})()',
    );
    if (!stale) break;
    log(`清理前次残留行：${stale}`);
    await deleteRow(evalJs, stale);
  }

  // 3. 新增：空表单先验校验态（保存被 formError 拦截、弹窗不关），再填 TEST_ 三字段保存
  const addOk = await evalJs(
    '(() => {' +
      'const btn = document.querySelector("section.sx-providers .sx-res-toolbar .sx-add-button");' +
      'if (!btn) return false;' +
      'btn.click(); return true;' +
    '})()',
  );
  if (!addOk) throw new Error('新增提供方钮不在场（section.sx-providers .sx-res-toolbar .sx-add-button）');
  await waitNode(evalJs, `document.querySelector('.sx-editor-modal-body')`, 5000, '新增供应商弹窗');
  await clickModalSave(evalJs);
  await waitNode(evalJs, `document.querySelector('.sx-editor-modal-body .sx-error-banner')`, 4000, '空名校验错误条');
  await shot('validation');
  await setInput(evalJs, ['Name', '名称'], 'TEST-provider-1');
  await setInput(evalJs, ['Base URL'], 'https://TEST.example.invalid');
  await setInput(evalJs, ['API key', 'API 密钥'], 'TEST-key');
  await clickModalSave(evalJs);
  await waitGone(evalJs, `document.querySelector('.sx-editor-modal-body')`, 10_000, '保存后弹窗关闭');
  await waitNode(evalJs, rowTitle('TEST-provider-1'), 10_000, '新增行 TEST-provider-1');
  const subtitle = await evalJs(
    '(() => { const row = ' + rowTitle('TEST-provider-1') + ';' +
      'return row ? (row.parentElement.querySelector(".sx-rc-subtitle") || {}).textContent ?? "" : ""; })()',
  );
  if (subtitle !== 'https://TEST.example.invalid') throw new Error(`行副标题（baseUrl）不符：期望 https://TEST.example.invalid 实得 ${subtitle}`);
  await assertNoActionError(evalJs);
  await shot('added');

  // 4. 编辑：改名为 TEST-provider-1-renamed，旧行灭新行在
  await clickAria(evalJs, ['Edit TEST-provider-1', '编辑 TEST-provider-1'], '编辑钮（TEST-provider-1）');
  await waitNode(evalJs, `document.querySelector('.sx-editor-modal-body')`, 5000, '编辑供应商弹窗');
  await setInput(evalJs, ['Name', '名称'], 'TEST-provider-1-renamed');
  await clickModalSave(evalJs);
  await waitGone(evalJs, `document.querySelector('.sx-editor-modal-body')`, 10_000, '改名后弹窗关闭');
  await waitGone(evalJs, rowTitle('TEST-provider-1'), 10_000, '旧名行灭');
  await waitNode(evalJs, rowTitle('TEST-provider-1-renamed'), 10_000, '新名行在');
  await assertNoActionError(evalJs);
  await shot('edited');

  // 5. 删除：两段式原地确认（武装→确认），行灭回空态
  await deleteRow(evalJs, 'TEST-provider-1-renamed');
  await assertNoActionError(evalJs);
  await shot('deleted');
}
