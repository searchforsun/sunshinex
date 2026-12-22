/**
 * 字体预设卡驱动器（人读镜像 docs/verify-gui/features/font-preset.md）。
 * 真实用户路径：设置 → 通用·界面与外观 → 字体预设行 → 四卡字格样本断言 → 点选衬线 → 字重/字族断言 → 截图。
 * 判据源=font-preset.ts（默认 Codex 系统字栈/代码等宽 Geist Mono 单栈/--fw-body 500/四预设节奏轴）
 * + settings-rows.tsx FontRow（工具行内联字族/字重钉标本）+ app.css 预览三行（版式钉死=字格样本）。
 * 断言：①四卡在场 ②四卡代码行 computed font-family 逐卡相等且含 Geist Mono（--font-mono :root 单源）且工具行字族/字重=各卡正文预设（--font-ui/--fw-body 随预设）
 * ③共享一行的卡（cardTop 分组）工具行/代码行 rect.top 组内相等（≤1px，槽高包络成行；
 * 列数随容器宽自适应（auto-fit minmax(230px,1fr)），判据按行动态分组、不假设列数）
 * ④预设个性（初始采样即可判，标本不吃全局继承）：默认卡=系统字栈（-apple-system/Segoe UI）+400、
 * 衬线卡 Georgia+500、终端卡 JetBrains Mono 且行高 < default、roomy Inter 且行高 > 衬线 > default
 * ⑤点选衬线卡后 aria-pressed 翻 true（交互真生效）。
 * 断言失败即 throw（drive 路由 catch 后非零退出）；截图证据落 .audit/gui-verify/。
 */
export const id = 'font-preset';
export const description = '字体预设：四卡字格样本成行断言 + 衬线选中字重 500 断言 + 截图';

import { clickAria, setViewport, waitNode } from './_shared.mjs';

/** 按文本精确匹配点设置导航项（导航项无语义 aria，textContent=双语标题；同 settings-permissions 惯例） */
const clickNavText = async (evalJs, texts, what) => {
  const ok = await evalJs(
    '(() => {' +
      'const btn = [...document.querySelectorAll("button.sx-settings-nav-item")]' +
        '.find((b) => ' + JSON.stringify(texts) + '.includes((b.textContent || "").trim()));' +
      'if (!btn) return false;' +
      'btn.click(); return true;' +
    '})()',
  );
  if (!ok) throw new Error(`导航项不在场：${what}（文本候选：${texts.join(' | ')}）`);
};

/** 字体行滚入视口居中（表单容器滚动链；返回行 rect 供可视断言） */
const scrollRowIntoView = (evalJs) =>
  evalJs(
    '(() => {' +
      'const r = document.querySelector(\'[data-setting-key="font"]\');' +
      'if (!r) return null;' +
      'r.scrollIntoView({ block: "center" });' +
      'const b = r.getBoundingClientRect();' +
      'return { top: Math.round(b.top), bottom: Math.round(b.bottom), vh: Math.round(innerHeight) };' +
    '})()',
  );

/** 等行可视（滚入视口成功：行底 ≤ 视口高且行顶 ≥0；React 渲染/滚动异步链轮询，超时 throw） */
const waitRowVisible = async (evalJs, timeoutMs) => {
  const t0 = Date.now();
  for (;;) {
    const r = await scrollRowIntoView(evalJs);
    if (r !== null && r.top >= 0 && r.bottom <= r.vh) return r;
    if (Date.now() - t0 > timeoutMs) {
      throw new Error(`字体预设行不可视：scrollIntoView 后 rect=${JSON.stringify(r)}`);
    }
    await new Promise((r2) => setTimeout(r2, 150));
  }
};

/** 读字体行实时面（四卡几何/computed 面；null=行未挂载） */
const sampleOf = (evalJs) =>
  evalJs(
    '(() => {' +
      'const row = document.querySelector(\'[data-setting-key="font"]\');' +
      'if (!row) return null;' +
      'const cards = [...row.querySelectorAll(".sx-font-preset-card")];' +
      'const cs = (n) => getComputedStyle(n);' +
      'return {' +
        'count: cards.length,' +
        'cards: cards.map((c) => {' +
          'const body = c.querySelector(".sx-font-pv-body");' +
          'const tool = c.querySelector(".sx-font-pv-tool");' +
          'const code = c.querySelector(".sx-font-pv-code");' +
          'return {' +
            'label: c.getAttribute("aria-label"),' +
            'pressed: c.getAttribute("aria-pressed") === "true",' +
            'bodyFamily: cs(body).fontFamily,' +
            'bodyWeight: cs(body).fontWeight,' +
            'bodyLH: parseFloat(cs(body).lineHeight),' +
            'toolFamily: cs(tool).fontFamily,' +
            'toolWeight: cs(tool).fontWeight,' +
            'codeFamily: cs(code).fontFamily,' +
            'toolTop: Math.round(tool.getBoundingClientRect().top * 10) / 10,' +
            'cardTop: Math.round(c.getBoundingClientRect().top * 10) / 10,' +
            'codeTop: Math.round(code.getBoundingClientRect().top * 10) / 10,' +
          '};' +
        '}),' +
      '};' +
    '})()',
  );

/** 等字体行四卡就绪（设置壳渲染异步链；轮询至满足，超时 throw 带末采样） */
const waitFontRow = async (evalJs, timeoutMs) => {
  const t0 = Date.now();
  for (;;) {
    const s = await sampleOf(evalJs);
    if (s !== null && s.count === 4) return s;
    if (Date.now() - t0 > timeoutMs) {
      throw new Error(`字体预设行未就绪（期望 4 卡，末采样 ${JSON.stringify(s)}）`);
    }
    await new Promise((r) => setTimeout(r, 120));
  }
};

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;
  const dpr = await evalJs('window.devicePixelRatio');
  await setViewport(send, { deviceScaleFactor: dpr });

  // 1. 幂等开设置（判壳用 ul.sx-settings-nav）→ 显式进「通用」面板（字体行所在卡组）
  const shellOpen = await evalJs(`!!document.querySelector('ul.sx-settings-nav')`);
  if (!shellOpen) {
    await clickAria(evalJs, ['open settings'], '设置入口钮');
  }
  await waitNode(evalJs, `document.querySelector('.sx-settings-menu')`, 8000, '设置壳侧栏');
  await clickNavText(evalJs, ['General', '通用'], '通用导航项');

  // 2. 等四卡就绪 → 滚入视口并可视落定（滚动先于采样——此前滚早于面板渲染=静默 no-op）
  await waitFontRow(evalJs, 8000);
  await waitRowVisible(evalJs, 5000);

  // 3. 字体预设管线：四卡代码行 computed font-family 逐卡相等且含 Geist Mono（--font-mono :root 单源，
  //    Codex 代码缺省栈）；四卡工具行字族/字重=各自正文预设（标本不吃当前激活全局继承）
  const s = await sampleOf(evalJs);
  const families = [...new Set(s.cards.map((c) => c.codeFamily))];
  if (families.length !== 1) {
    throw new Error(`mono 单栈破断：四卡代码行字族不一（${JSON.stringify(families)}）`);
  }
  if (!/geist mono/i.test(families[0])) {
    throw new Error(`Codex 代码栈破断：期望含 Geist Mono，实测 ${families[0]}`);
  }
  const toolDrift = s.cards.filter((c) => c.toolFamily !== c.bodyFamily || c.toolWeight !== c.bodyWeight);
  if (toolDrift.length > 0) {
    throw new Error(`工具行未跟随字体预设：${JSON.stringify(toolDrift.map((c) => ({ label: c.label, tool: `${c.toolFamily}/${c.toolWeight}`, body: `${c.bodyFamily}/${c.bodyWeight}` })))}`);
  }
  log(`字体管线 ✓ 四卡代码行同族: ${families[0].slice(0, 60)}…；四卡工具行=正文预设字族/字重`);

  // 4. 字格样本成行：cardTop 分组（20px 容差组键）=共享一行，组内工具行/代码行 rect.top 相等（≤1px）
  const byRow = new Map();
  for (const c of s.cards) {
    const key = Math.round(c.cardTop / 20);
    if (!byRow.has(key)) byRow.set(key, []);
    byRow.get(key).push(c);
  }
  for (const [key, group] of byRow) {
    if (group.length < 2) continue; // 独行卡无对齐对象（换行合法态）
    for (const key2 of ['toolTop', 'codeTop']) {
      const tops = group.map((c) => c[key2]);
      if (Math.max(...tops) - Math.min(...tops) > 1) {
        throw new Error(`预览行错位：行 ${key} 的 ${key2} 组内差 ${Math.max(...tops) - Math.min(...tops)}px（${JSON.stringify(tops)}，卡 ${JSON.stringify(group.map((c) => c.label))}）`);
      }
    }
  }
  log(`字格成行 ✓ ${byRow.size} 行分组组内 toolTop/codeTop 相等（≤1px）`);

  // 5. 预设个性断言（在点选前的初始采样上即可判——标本不吃全局继承）：默认卡=Codex 系统字栈、
  //    衬线卡 500+Georgia、终端卡 JetBrains Mono 且更紧、roomy Inter 且更疏
  const monoCard = s.cards.find((c) => /终端|Terminal/i.test(c.label));
  const roomy = s.cards.find((c) => /宽松|Roomy/i.test(c.label));
  const serifCard = s.cards.find((c) => /衬线|Serif/i.test(c.label));
  const dfltCard = s.cards.find((c) => /默认|Default/i.test(c.label));
  if (!monoCard || !roomy || !serifCard || !dfltCard) {
    throw new Error(`卡片标签缺失（${JSON.stringify(s.cards.map((c) => c.label))}）`);
  }
  if (!/-apple-system/i.test(dfltCard.bodyFamily) || !/segoe ui/i.test(dfltCard.bodyFamily) || /\binter\b/i.test(dfltCard.bodyFamily)) {
    throw new Error(`Codex 默认字栈破断：期望系统字栈（-apple-system/Segoe UI），实测 ${dfltCard.bodyFamily}`);
  }
  if (!/jetbrains/i.test(monoCard.bodyFamily)) throw new Error(`终端脸破断：mono 卡正文期望等宽栈，实测 ${monoCard.bodyFamily}`);
  if (!/inter\b/i.test(roomy.bodyFamily)) throw new Error(`宽松字族破断：期望含 Inter，实测 ${roomy.bodyFamily}`);
  if (!/georgia/i.test(serifCard.bodyFamily)) throw new Error(`衬线字族破断：期望含 Georgia，实测 ${serifCard.bodyFamily}`);
  if (serifCard.bodyWeight !== '500') throw new Error(`衬线字重破断：期望 500，实测 ${serifCard.bodyWeight}`);
  if (dfltCard.bodyWeight !== '400') throw new Error(`默认字重破断：期望 400，实测 ${dfltCard.bodyWeight}`);
  if (!(monoCard.bodyLH < dfltCard.bodyLH)) throw new Error(`行距区分破断：mono ${monoCard.bodyLH}px 应 < default ${dfltCard.bodyLH}px`);
  if (!(roomy.bodyLH > serifCard.bodyLH && serifCard.bodyLH > dfltCard.bodyLH)) {
    throw new Error(`行距梯度破断：期望 roomy > serif > default，实测 ${roomy.bodyLH}/${serifCard.bodyLH}/${dfltCard.bodyLH}`);
  }
  log(`预设个性 ✓ 默认=${dfltCard.bodyFamily.slice(0, 24)}… ${dfltCard.bodyLH}px；mono ${monoCard.bodyLH}px；衬线 ${serifCard.bodyLH}px/${serifCard.bodyWeight}；roomy ${roomy.bodyLH}px`);

  // 6. 点选衬线卡（en/zh 双语 aria 候选）→ 断言选中态落定（标本断言已毕，此处验交互真生效）
  await clickAria(evalJs, ['Serif reading', '衬线阅读'], '衬线阅读预设卡');
  const s2 = await waitFontRow(evalJs, 8000);
  const serif = s2.cards.find((c) => /衬线|Serif/i.test(c.label));
  if (!serif.pressed) throw new Error(`衬线卡未选中（aria-pressed=false）`);
  log(`衬线选中 ✓ aria-pressed=true`);

  // 7. 截图证据（滚回行居中可视再拍）
  await waitRowVisible(evalJs, 5000);
  await new Promise((r) => setTimeout(r, 300));
  await shot('grid-serif-active');
}
