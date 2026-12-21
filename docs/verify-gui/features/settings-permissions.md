# settings-permissions · 设置·权限面板（目标选择器/校验/浏览钮）

驱动器：`scripts/gui-verify/features/settings-permissions.mjs`（本文与其同源镜像）。

## 是什么

设置壳「权限」面板：permissions {deny, allow, additionalDirs} 三列（merged 只读汇总 + project/global 两级
chips 增删）+ 顶部 ScopeSelect 目标选择器（资源页同款，2026-12-21 权限页入目标选择器形态）+ 求值说明条 +
规则死规则校验（草稿告警 + 存量 chip ⚠）+ 信任目录浏览钮（DirPicker）。

## 如何到达（用户 POV）

1. 侧栏底栏齿轮钮（`aria-label="open settings"`）打开设置壳（**需开发者模式**——权限页属「高级」组，
   高级组仅开发者模式渲染）。
2. 左侧导航点「Permissions / 权限」页签，右侧落权限面板（`.sx-perms-cols` 三列）。
3. 标题下 ScopeSelect 触发条（`aria-label="Settings scope"`，字面恒英）切换目标项目/全局。
4. deny/allow 输入行实时校验：死规则（括号不平衡/路径前导斜杠）落橙色告警；存量死规则 chip 挂 ⚠。
5. additionalDirs 行「浏览…」钮开 DirPicker 弹窗，确认回填草稿。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive settings-permissions
```

驱动步骤（镜像驱动器代码）：

1. 视口钉 1440×900；隔离档 localStorage 写 `sunshinex.developer-mode=1`（高级组导航可见性门）。
2. 幂等开设置 → 切「Permissions / 权限」页签 → 等 `.sx-perms-cols` → 断言求值说明条文案 + ScopeSelect
   触发条在座 → 截图 `pane`。
3. 项目域就绪（自适应）：隔离实例 fresh 起于仅全局（projects 注册表空 → 哨兵解析落 `''`，项目列按
   canWrite 正确退只读）——项目列 add 输入行缺席时经 ScopeSelect「添加工作区项目…」真用户路径建项：
   创建弹窗 → 「选择文件夹」→ DirBrowsePanel 浏览臂（headless 无 `window.sunshinex` 桥）→ 路径输入跳转到
   预建独立目录 `<AUDIT>/projects/driver-proj` → 浏览壳页脚「选择文件夹」→ 「Create project」→ 经
   onScopeChange 上抛目标即项目态 → 截图 `project-ready`。
4. 残留清理（可重入）：两条驱动规则值（`Bash(git *` / `Bash(pnpm test*)`）任何残留 chip 按真实
   `.sx-perm-chip-x` 路径清掉（去重门前置——不清则本跑 Add 撞重值禁用）。
5. 死规则草稿告警：deny 项目列输入 `Bash(git *`（括号不平衡）→ 告警条文案在座 → 截图 `warn`。
6. 死规则落 chip ⚠：点 Add 提交 → chip 在座且挂 `.sx-perm-chip-warn`（data-tip 带原因）→ 截图 `chip-warn`。
7. 合法规则：allow 项目列输入 `Bash(pnpm test*)` → 断言草稿零告警（三类文案反面断言）→ 提交 → chip 在座
   且无 ⚠ → 截图 `added`。
8. 目标切「全局」：点触发条 → 弹层（`.proj-pop`）「Global / 全局」行 → 项目列 add 输入行灭（只读翻转）
   → 截图 `scope-global`。
9. 切回项目：触发条 → 第一条 `.proj-row-wrap` 项目行 → 输入行回座 + 两条 chip 回座（切域重拉）→ 说明条
   仍在 → 截图 `back`。
10. 浏览钮：点 `browse additionalDirs (project)` → `.dirpicker[aria-label="choose directory"]`（字面恒英）
    在座 → 截图 `dirpicker` → 点「Cancel / 取消」→ 弹窗灭。
11. 收尾清理：两条规则按真实 × 路径删除 → 面板零 `.home-error` → 截图 `clean`。

证据产物（`.audit/gui-verify/`）：`*-settings-permissions-pane.png` / `-project-ready.png` / `-warn.png` /
`-chip-warn.png` / `-added.png` / `-scope-global.png` / `-back.png` / `-dirpicker.png` / `-clean.png` 十态各
一张；PASS 声明 = `drive settings-permissions: PASS` 输出行 + 十图在档。

## 陷阱（Gotchas）

- **高级组导航需开发者模式**：权限页属「Advanced/高级」组（SettingsShell 按 `sunshinex.developer-mode`
  过滤导航）——驱动器开壳前先写隔离档 localStorage，漏写则导航项不存在。
- **建项目录不得用 daemon 家目录**：家目录作项目根时 `<root>/.sunshinex/settings.json` ≙
  `<userConfigDir>/settings.json`——项目级与全局级写同一文件，merged 视图与双列断言全混淆。驱动器预建
  `<AUDIT>/projects/driver-proj` 独立目录并经路径跳转选中。
- **创建弹窗浏览臂的确认钮上移**：`hideConfirm` + `onSelectionChange` 回报选中——面板内建确认不渲染，
  确认在浏览壳页脚（`.sx-pcd-browse-shell .sx-pcd-foot`）；zh 下「选择文件夹」与触发钮同名，匹配必须
  圈定壳内 + 等 browseSel 回报（primary 非禁用）再点。
- **死规则可提交是产品语义**：告警不阻断 Add——第 6 步正面断言这一点（chip ⚠），不要「修」成阻断；死
  规则字面必须保持畸形（`Bash(git *` 少右括号），那是被校验的本体。
- **切域后 chip 断言要等重拉**：全局→项目回切走 load 异步重拉，输入行回座与 chip 回座是两个独立信号，
  各自 waitNode；只等输入行会拍到空列。
- **残留清理按精确值走真实路径**：两条驱动规则值即清理锚（不设 TEST- 前缀——死规则字面畸形是语义本体，
  前缀约定装不下）；清理点 `.sx-perm-chip-x` 与用户删除同一操作，半程中断重跑自愈。
- **双语锚是必要条件**：headless 首访无 localStorage，GUI 语言随浏览器 `navigator.language`——文案锚
  en/zh 双语并匹配；`Settings scope` 与 `choose directory` 两个 aria-label 是字面量恒英，不分叉。
- 隔离域写路径：项目级规则落 `.audit/gui-verify/projects/driver-proj/.sunshinex/settings.json`，全局级落
  `.audit/gui-verify/home/.sunshinex/settings.json`，真实 `~/.sunshinex` 零触碰；跑完清理步双域均无残留。
