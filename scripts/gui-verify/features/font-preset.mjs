/**
 * 字体预设驱动器（人读镜像 docs/verify-gui/features/font-preset.md）。
 * 真实用户路径：设置 → 通用·外观 → 界面字体/代码字体下拉 → 预览样张含数字与符号 →
 * 选 Mona Sans / Ubuntu Mono（均为旧版缺失、本轮内置 woff2 的字族）→ 字族落根令牌并真实加载。
 * 判据：①内置字族恒在选项里 ②纯系统字族按画布探测本机安装与否过滤（缺失隐藏、已装保留）
 * ③预览样张含数字与符号 ④点选后 --font-ui/--font-mono 与预览内联字族更新
 * ⑤document.fonts.load 真返回已加载 FontFace（bundled woff2 实际可用，不是回退）。
 */
export const id = 'font-preset';
export const description = '界面/代码字体：下拉全量内置字族+系统缺失隐藏、预览数字符号、选中即加载';

import { clickAria, setViewport, waitNode } from './_shared.mjs';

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

const clickOption = async (evalJs, label) => {
  const ok = await evalJs(
    '(() => {' +
      'const btn = [...document.querySelectorAll(\'[role="option"]\')]' +
        '.find((b) => ((b.textContent || "").trim().replace("✓", "").trim()) === ' + JSON.stringify(label) + ');' +
      'if (!btn) return false;' +
      'btn.click(); return true;' +
    '})()',
  );
  if (!ok) throw new Error(`下拉选项不在场：${label}`);
};

const scrollTo = (evalJs, key) =>
  evalJs(
    '(() => {' +
      'const r = document.querySelector(\'[data-setting-key="' + key + '"]\');' +
      'if (!r) return false;' +
      'r.scrollIntoView({ block: "center" });' +
      'return true;' +
    '})()',
  );

const optionLabels = (evalJs) =>
  evalJs(
    '[...document.querySelectorAll(\'[role="option"]\')]' +
      '.map((o) => (o.textContent || "").trim().replace("✓", "").trim())',
  );

const probeFamily = (evalJs, family) =>
  evalJs(
    '(() => {' +
      'const probe = "mmmmmmmmmmlli1WM0@#";' +
      'const canvas = document.createElement("canvas");' +
      'const ctx = canvas.getContext("2d");' +
      'const bases = ["monospace", "serif", "sans-serif"];' +
      'const widths = bases.map((b) => { ctx.font = "72px " + b; return ctx.measureText(probe).width; });' +
      'return bases.some((b, i) => { ctx.font = "72px \'" + ' + JSON.stringify(family) + ' + "\', " + b; return ctx.measureText(probe).width !== widths[i]; });' +
    '})()',
  );

const loadFont = (evalJs, spec) =>
  evalJs('document.fonts.load(' + JSON.stringify(spec) + ').then((faces) => faces.length)');

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;
  const dpr = await evalJs('window.devicePixelRatio');
  await setViewport(send, { deviceScaleFactor: dpr });

  // 1. 幂等开设置 → General 面板
  const shellOpen = await evalJs(`!!document.querySelector('ul.sx-settings-nav')`);
  if (!shellOpen) await clickAria(evalJs, ['open settings'], '设置入口钮');
  await waitNode(evalJs, `document.querySelector('.sx-settings-menu')`, 8000, '设置壳侧栏');
  await clickNavText(evalJs, ['General', '通用'], '通用导航项');
  await waitNode(evalJs, `document.querySelector('[data-setting-key="font"]')`, 8000, '界面字体行');
  await waitNode(evalJs, `document.querySelector('[data-setting-key="codefont"]')`, 8000, '代码字体行');
  await scrollTo(evalJs, 'font');

  // 2. 预览样张：数字与符号（界面 + 代码两处）
  const samples = await evalJs(
    '(() => {' +
      'const ui = document.querySelector(".sx-theme-pv-font-body");' +
      'const code = document.querySelector(".sx-theme-pv-codefont");' +
      'return { ui: ui ? ui.textContent : "", code: code ? code.textContent : "" };' +
    '})()',
  );
  for (const [what, need] of [
    ['界面字体预览', ['0123456789', '!@#$%&*()[]{}<>+-=/']],
    ['代码字体预览', ['0123456789', '0O 1lI', '{}[]()', '!?@#$']],
  ]) {
    const text = what === '界面字体预览' ? samples.ui : samples.code;
    const miss = need.filter((s) => !text.includes(s));
    if (miss.length > 0) throw new Error(`${what}缺数字/符号样张：${JSON.stringify(miss)}（实测 ${text}）`);
  }
  log('预览样张 ✓ 界面与代码预览均含数字与符号');

  // 3. 界面字体下拉：内置字族恒在；系统字族按本机探测过滤（缺失隐藏）
  await clickAria(evalJs, ['UI font', '界面字体'], '界面字体下拉');
  const uiOpts = await optionLabels(evalJs);
  for (const label of ['Default', 'Inter', 'Geist', 'Roboto', 'Source Sans', 'IBM Plex Sans', 'Mona Sans', 'Atkinson Hyperlegible', 'Lora']) {
    if (!uiOpts.includes(label)) throw new Error(`界面字体内置字族不在下拉：${label}（实测 ${JSON.stringify(uiOpts)}）`);
  }
  const yaheiInstalled = await probeFamily(evalJs, 'Microsoft YaHei');
  const pingfangInstalled = await probeFamily(evalJs, 'PingFang SC');
  if ((uiOpts.includes('Microsoft YaHei')) !== yaheiInstalled) {
    throw new Error(`系统字族过滤不一致：Microsoft YaHei 已装=${yaheiInstalled} 选项在场=${uiOpts.includes('Microsoft YaHei')}`);
  }
  if ((uiOpts.includes('PingFang SC')) !== pingfangInstalled) {
    throw new Error(`系统字族过滤不一致：PingFang SC 已装=${pingfangInstalled} 选项在场=${uiOpts.includes('PingFang SC')}`);
  }
  log(`界面字体下拉 ✓ ${uiOpts.length} 项（系统字族按本机安装过滤：YaHei=${yaheiInstalled} PingFang=${pingfangInstalled}）`);

  // 4. 选 Mona Sans（旧版缺失字族）→ 根令牌 + 预览内联 + 真实加载
  await clickOption(evalJs, 'Mona Sans');
  await waitNode(
    evalJs,
    `document.documentElement.style.getPropertyValue('--font-ui').includes('Mona Sans') &&
     (document.querySelector('.sx-theme-pv-font')?.style.fontFamily || '').includes('Mona Sans')`,
    5000,
    'Mona Sans 界面字族落定',
  );
  const monaLoaded = await loadFont(evalJs, "14px 'Mona Sans'");
  if (monaLoaded < 1) throw new Error(`Mona Sans 未真实加载（document.fonts.load 返回 ${monaLoaded}）`);
  log(`Mona Sans ✓ --font-ui/预览内联更新，woff2 已加载（${monaLoaded} face）`);
  await scrollTo(evalJs, 'font');
  await shot('font-ui-mona-sans');

  // 5. 代码字体下拉：内置含 Google Sans Code/Ubuntu Mono 等；平台专属族按探测过滤
  await scrollTo(evalJs, 'codefont');
  await clickAria(evalJs, ['Code font', '代码字体'], '代码字体下拉');
  const codeOpts = await optionLabels(evalJs);
  for (const label of ['Default', 'Geist Mono', 'JetBrains Mono', 'Fira Code', 'Google Sans Code', 'Ubuntu Mono', 'Hack', 'Maple Mono', 'Monaspace']) {
    if (!codeOpts.includes(label)) throw new Error(`代码字体内置字族不在下拉：${label}（实测 ${JSON.stringify(codeOpts)}）`);
  }
  log(`代码字体下拉 ✓ ${codeOpts.length} 项`);

  // 6. 选 Ubuntu Mono（旧版缺失字族）→ 根令牌 + 预览内联 + 真实加载
  await clickOption(evalJs, 'Ubuntu Mono');
  await waitNode(
    evalJs,
    `document.documentElement.style.getPropertyValue('--font-mono').includes('Ubuntu Mono') &&
     (document.querySelector('.sx-theme-pv-codefont')?.style.fontFamily || '').includes('Ubuntu Mono')`,
    5000,
    'Ubuntu Mono 代码字族落定',
  );
  const ubuntuLoaded = await loadFont(evalJs, "12px 'Ubuntu Mono'");
  if (ubuntuLoaded < 1) throw new Error(`Ubuntu Mono 未真实加载（document.fonts.load 返回 ${ubuntuLoaded}）`);
  log(`Ubuntu Mono ✓ --font-mono/预览内联更新，woff2 已加载（${ubuntuLoaded} face）`);
  await scrollTo(evalJs, 'codefont');
  await shot('font-code-ubuntu-mono');
}
