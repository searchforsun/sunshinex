/**
 * 设置·权限面板驱动器（隔离数据域内 TEST_ 数据；人读镜像 docs/verify-gui/features/settings-permissions.md）。
 * 真实用户路径：设置入口 → 权限页签 → 面板三列 + 求值说明条 + 目标选择器 →（仅全局态先经
 * 「添加工作区项目…」建项进项目态）→ 死规则草稿告警 → 死规则落 chip ⚠ → 合法规则落 chip 无 ⚠
 * → 目标切全局（项目列退只读）→ 切回项目（chip 回座）→ 信任目录浏览钮开 DirPicker 弹窗/取消
 * → 两条驱动规则按真实 × 路径清理。
 * 锚点走 aria-label/语义 class（SettingsShell.tsx 页签 / PermissionsPane.tsx 说明条·chips·校验行 /
 * components.tsx ScopeSelect 触发条 aria-label="Settings scope" 字面恒英 / ProjectCreateDialog+
 * DirBrowsePanel 浏览臂 / DirPicker.tsx dialog aria-label="choose directory" 字面恒英 实测登记），
 * 禁坐标；文案锚 en/zh 双语并匹配。每步 DOM 断言失败即 throw（drive 路由 catch 后非零退出），
 * 每态截图证据落 .audit/gui-verify/。
 */
export const id = 'settings-permissions';
export const description = '设置→权限：目标选择器/求值说明条/死规则校验与 ⚠/信任目录浏览钮';

// DOM 助手与视口常量=驱动器族共享单点（features/_shared.mjs，D138）
import { clickAria, setViewport, waitGone, waitNode } from './_shared.mjs';
import { AUDIT } from '../lib.mjs';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** 建项目录（隔离域 projects/ 下独立目录——不得用 daemon 家目录：项目 settings 与全局
 *  settings 同文件（<root>/.sunshinex ≙ <userConfigDir>），merged 视图与双列断言全混淆） */
const PROJ_DIR = path.join(AUDIT, 'projects', 'driver-proj');

/** 本驱动器的两条规则值（唯一清理锚；死规则字面必须畸形——括号不平衡即死规则的产品语义本体） */
const RULE_DEAD = 'Bash(git *';
const RULE_OK = 'Bash(pnpm test*)';

/** 按文本精确匹配点钮（导航项/菜单项/页脚钮无语义 id，textContent=双语标题） */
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

/** 叶节点文案在场断言（en/zh 双语候选；叶=children.length===0 防容器误命中；根自身入扫——
 *  说明条 <p> 的文本是直接子文本节点，querySelectorAll('*') 拿不到） */
const assertText = async (evalJs, texts, what) => {
  const ok = await evalJs(
    '(() => {' +
      'const t = ' + JSON.stringify(texts) + ';' +
      'return [...document.querySelectorAll(".sx-perms-cols, .sx-perms-note")]' +
        '.some((root) => [root, ...root.querySelectorAll("*")].some((n) => n.children.length === 0 && t.includes((n.textContent || "").trim())));' +
    '})()',
  );
  if (!ok) throw new Error(`文案不在场：${what}（候选：${texts.join(' | ')}）`);
};

/** 叶节点文案缺席断言（反面——合法规则草稿零告警） */
const assertTextGone = async (evalJs, texts, what) => {
  const ok = await evalJs(
    '(() => {' +
      'const t = ' + JSON.stringify(texts) + ';' +
      'return ![...document.querySelectorAll(".sx-perms-cols *")]' +
        '.some((n) => n.children.length === 0 && t.includes((n.textContent || "").trim()));' +
    '})()',
  );
  if (!ok) throw new Error(`文案不应在场：${what}（候选：${texts.join(' | ')}）`);
};

/** 面板 addrow 受控输入填值（原生 value 原型 setter + input 事件冒泡），回读断言 React 态真接住 */
const setPermInput = async (evalJs, labels, value) => {
  const filled = await evalJs(
    '(() => {' +
      'const el = [...document.querySelectorAll(".sx-perms-cols .sx-perm-addrow input")]' +
        '.find((i) => ' + JSON.stringify(labels) + '.includes((i.getAttribute("aria-label") || "").trim()));' +
      'if (!el) return null;' +
      'const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;' +
      'setter.call(el, ' + JSON.stringify(value) + ');' +
      'el.dispatchEvent(new Event("input", { bubbles: true }));' +
      'return el.value;' +
    '})()',
  );
  if (filled === null) throw new Error(`输入不在场：${labels.join('/')}`);
  if (filled !== value) throw new Error(`输入回读不符：${labels.join('/')} 期望 ${value} 实得 ${filled}`);
};

/** addrow 输入在座/不在场表达式单点（项目列只读翻转断言共用） */
const projInputExpr = (labels) =>
  '(() => { return [...document.querySelectorAll(".sx-perms-cols .sx-perm-addrow input")]' +
    '.find((i) => ' + JSON.stringify(labels) + '.includes((i.getAttribute("aria-label") || "").trim())) || null; })()';

/** 值精确匹配 chip 探针（waitNode/waitGone 门槛与移除定位共用单点） */
const chipExpr = (value) =>
  '(() => { return [...document.querySelectorAll(".sx-perms-cols .sx-perm-chips .sx-chip")]' +
    '.find((n) => (n.querySelector(".sx-perm-chip-text") || { textContent: "" }).textContent.trim() === ' +
    JSON.stringify(value) + ') || null; })()';

/** 按值清一条规则 chip（点该 chip 的 .sx-perm-chip-x 走真实删除路径）；不在场即空操作 */
const removeChip = async (evalJs, value) => {
  for (;;) {
    const clicked = await evalJs(
      '(() => {' +
        'const chip = ' + chipExpr(value) + ';' +
        'if (!chip) return false;' +
        'const btn = chip.querySelector(".sx-perm-chip-x");' +
        'if (!btn || btn.disabled) throw new Error("chip 移除钮不在场/禁用：' + value + '");' +
        'btn.click(); return true;' +
      '})()',
    );
    if (!clicked) return;
    await waitGone(evalJs, chipExpr(value), 8000, `chip 灭（${value}）`);
  }
};

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;

  // 0. 稳定视口 1440x900（_shared 桌面档）：宽布局常量——快照前覆写
  await setViewport(send);

  // 0.5 开发者模式开启（隔离档 localStorage，profile 每次 up 重置）：权限页属「高级」组——
  //     高级组仅开发者模式渲染（SettingsShell 导航过滤 dev 门），不开则导航项不存在
  await evalJs(`(() => { try { localStorage.setItem('sunshinex.developer-mode', '1'); } catch {} return true; })()`);

  // 1. 幂等开设置（壳根判据 ul.sx-settings-nav 与 providers 驱动器同源）
  const shellOpen = await evalJs(`!!document.querySelector('ul.sx-settings-nav')`);
  if (!shellOpen) {
    await clickAria(evalJs, ['open settings'], '设置入口钮');
    await waitNode(evalJs, `document.querySelector('ul.sx-settings-nav')`, 8000, '设置壳导航');
  }

  // 2. 切「权限」页签 → 面板三列在座；求值说明条 + 目标选择器两事实同拍断言
  await clickText(evalJs, 'button.sx-settings-nav-item', ['Permissions', '权限'], 'Permissions 导航项');
  await waitNode(evalJs, `document.querySelector('.sx-perms-cols')`, 8000, '权限面板三列');
  await assertText(evalJs, [
    'Deny blocks outright, allow runs without approval, anything else asks for approval. Changes apply to new sessions.',
    '命中「拒绝」直接拒绝；命中「允许」免审批执行；其余操作弹卡审批。变更对新会话生效。',
  ], '求值说明条');
  await waitNode(evalJs, `document.querySelector('button[aria-label="Settings scope"]')`, 5000, '目标选择器触发条');
  await shot('pane');

  // 1.5 残留清理（可重入）：前次半程遗留的两条规则 chip 按真实 × 路径清掉（去重门前置——
  //     不清则本跑 Add 撞重值禁用）。项目列可能不可写（见 2.5）——残留只在项目列，先建项再清。
  // 2.5 项目域就绪（自适应）：隔离实例 fresh 起于仅全局（projects 注册表空 → 哨兵解析落 ''，
  //     项目列按 canWrite 正确退只读）。项目列 add 输入行缺席时经 ScopeSelect「添加工作区项目…」
  //     真用户路径建一个——headless 无 window.sunshinex 桥 → DirBrowsePanel 浏览臂（选 daemon 家
  //     目录），建毕 onChange 上抛 onScopeChange 换发目标即项目态。已有项目上下文（重入）则跳过。
  const projEditable = await evalJs(
    projInputExpr(['add deny (project)', '添加 deny (project)']) + ' !== null',
  );
  if (!projEditable) {
    log('仅全局态：经「添加工作区项目…」建项进项目态');
    await clickAria(evalJs, ['Settings scope'], '目标选择器触发条');
    await waitNode(evalJs, `document.querySelector('.proj-pop')`, 5000, '选择器弹层');
    await clickText(evalJs, '.proj-pop button.sx-menuitem', ['Add workspace project…', '添加工作区项目…'], '添加工作区项目入口');
    await waitNode(evalJs, `document.querySelector('input[aria-label="Project name"], input[aria-label="项目名称"]')`, 8000, '创建项目弹窗');
    await clickText(evalJs, 'button.sx-pcd-src', ['Choose a folder', '选择文件夹'], '选择文件夹钮');
    await waitNode(evalJs, `document.querySelector('ul[aria-label="directory listing"]')`, 8000, '浏览面板列表');
    // 路径跳转到预建独立目录(缺省起径=daemon 家目录——项目根=家目录即项目/全局 settings 同文件,
    // merged 视图混淆;见 PROJ_DIR 注)。输入受控件走原生 setter,Jump 后列表落该层
    fs.mkdirSync(PROJ_DIR, { recursive: true });
    const jumped = await evalJs(
      '(() => {' +
        'const el = document.querySelector(\'input[aria-label="Directory path"], input[aria-label="目录路径"]\');' +
        'if (!el) return false;' +
        'const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;' +
        'setter.call(el, ' + JSON.stringify(PROJ_DIR) + ');' +
        'el.dispatchEvent(new Event("input", { bubbles: true }));' +
        'return true;' +
      '})()',
    );
    if (!jumped) throw new Error('浏览面板路径输入不在场（Directory path）');
    await clickText(evalJs, 'button', ['Jump', '跳转'], '浏览面板跳转');
    // 确认钮上移在浏览壳页脚(hideConfirm + onSelectionChange 回报选中——面板确认钮不渲染);zh 下
    // 「选择文件夹」与触发钮同名,必须圈定 .sx-pcd-browse-shell 内点 primary 且等 browseSel 回报(非禁用)
    await waitNode(
      evalJs,
      '(() => { return [...document.querySelectorAll(".sx-pcd-browse-shell .sx-pcd-foot button.primary")]' +
        '.find((b) => !b.disabled) || null; })()',
      8000,
      '浏览壳页脚确认(选中回报后启用)',
    );
    await clickText(evalJs, '.sx-pcd-browse-shell .sx-pcd-foot button', ['Choose folder', '选择文件夹'], '浏览壳确认');
    await waitGone(evalJs, `document.querySelector('.sx-pcd-browse-shell')`, 5000, '浏览壳收');
    await clickText(evalJs, 'button.primary', ['Create project', '创建项目'], '创建项目提交');
    await waitGone(evalJs, `document.querySelector('input[aria-label="Project name"], input[aria-label="项目名称"]')`, 15_000, '创建项目弹窗关');
    await waitNode(evalJs, projInputExpr(['add deny (project)', '添加 deny (project)']), 10_000, '项目列输入行(建项后)');
    await shot('project-ready');
  }

  // 残留清理（项目列已可写）：两条驱动规则任何残留先清（可重入 + 去重门前置）
  await removeChip(evalJs, RULE_DEAD);
  await removeChip(evalJs, RULE_OK);

  // 3. 死规则草稿告警：`Bash(git *`（括号不平衡）→ 输入行下告警条实时在座
  await setPermInput(evalJs, ['add deny (project)', '添加 deny (project)'], RULE_DEAD);
  await assertText(evalJs, [
    'Not a Tool(specifier) rule — it never matches anything',
    '非 Tool(specifier) 形态——该规则永不生效',
  ], '死规则告警文案');
  await shot('warn');

  // 4. 死规则落 chip ⚠：告警不阻断 Add——提交后 chip 在座且挂 sx-perm-chip-warn(data-tip 带原因)
  await clickAria(evalJs, ['+ Add deny (project)', '+ 添加 deny (project)'], 'Add deny (project)');
  await waitNode(
    evalJs,
    '(() => { const chip = ' + chipExpr(RULE_DEAD) + ';' +
      'return chip && chip.querySelector(".sx-perm-chip-warn") ? chip : null; })()',
    8000,
    '死规则 chip ⚠ 标记',
  );
  await shot('chip-warn');

  // 5. 合法规则落 chip 无 ⚠：allow 项目列 `Bash(pnpm test*)`——草稿零告警（反面断言）+ 提交后 chip 无 ⚠
  await setPermInput(evalJs, ['add allow (project)', '添加 allow (project)'], RULE_OK);
  await assertTextGone(evalJs, [
    'Not a Tool(specifier) rule — it never matches anything',
    '非 Tool(specifier) 形态——该规则永不生效',
    'Path rules never start with / — use repo-relative (docs/**) or drive-absolute (D:/docs/**)',
    '路径规则不以 / 开头——用仓库相对（docs/**）或盘符绝对（D:/docs/**）形态',
    'Empty specifier matches every action of this tool',
    '空 specifier 匹配该工具全部操作',
  ], '合法规则草稿告警');
  await clickAria(evalJs, ['+ Add allow (project)', '+ 添加 allow (project)'], 'Add allow (project)');
  await waitNode(
    evalJs,
    '(() => { const chip = ' + chipExpr(RULE_OK) + ';' +
      'return chip && !chip.querySelector(".sx-perm-chip-warn") ? chip : null; })()',
    8000,
    '合法规则 chip(无 ⚠)',
  );
  await shot('added');

  // 6. 目标切「全局」：ScopeSelect 弹层 → Global 行 → 项目列退只读（add 输入行灭）
  await clickAria(evalJs, ['Settings scope'], '目标选择器触发条');
  await waitNode(evalJs, `document.querySelector('.proj-pop button.sx-menuitem')`, 5000, '选择器弹层行');
  await clickText(evalJs, 'button.sx-menuitem', ['Global', '全局'], '「全局」行');
  await waitGone(evalJs, projInputExpr(['add deny (project)', '添加 deny (project)']), 8000, '全局态项目列只读(输入行灭)');
  await shot('scope-global');

  // 7. 切回项目：触发条 → 第一条 .proj-row-wrap 项目行（topPicks 全局行不在其内）→ 输入行与 chip 回座
  await clickAria(evalJs, ['Settings scope'], '目标选择器触发条(回切)');
  await waitNode(evalJs, `document.querySelector('.proj-row-wrap button.sx-menuitem')`, 5000, '项目行');
  await evalJs(`(() => { const b = document.querySelector('.proj-row-wrap button.sx-menuitem'); b.click(); return true; })()`);
  await waitNode(evalJs, projInputExpr(['add deny (project)', '添加 deny (project)']), 8000, '项目列输入行回座');
  await waitNode(evalJs, chipExpr(RULE_DEAD), 8000, '死规则 chip 回座(切域重拉)');
  await waitNode(evalJs, chipExpr(RULE_OK), 8000, '合法规则 chip 回座(切域重拉)');
  await assertText(evalJs, [
    'Deny blocks outright, allow runs without approval, anything else asks for approval. Changes apply to new sessions.',
    '命中「拒绝」直接拒绝；命中「允许」免审批执行；其余操作弹卡审批。变更对新会话生效。',
  ], '说明条(切域仍在)');
  await shot('back');

  // 8. 信任目录浏览钮：DirPicker 弹窗开 → 取消关（真实选择落草稿面由 jsdom 桩测覆盖，此处驱动开/关真路径）
  await clickAria(evalJs, ['browse additionalDirs (project)', '浏览 additionalDirs (project)'], '浏览钮');
  await waitNode(evalJs, `document.querySelector('.dirpicker[aria-label="choose directory"]')`, 5000, 'DirPicker 弹窗');
  await shot('dirpicker');
  await clickText(evalJs, '.dirpicker-foot button', ['Cancel', '取消'], 'DirPicker 取消');
  await waitGone(evalJs, `document.querySelector('.dirpicker[aria-label="choose directory"]')`, 5000, 'DirPicker 弹窗关');

  // 9. 收尾清理：两条规则按真实 × 路径删除 → 面板零错误条 → 空态截图
  await removeChip(evalJs, RULE_DEAD);
  await removeChip(evalJs, RULE_OK);
  const errFree = await evalJs(`!document.querySelector('.sx-settings-body .home-error')`);
  if (!errFree) throw new Error('面板出现错误条（.home-error）');
  await shot('clean');
}
