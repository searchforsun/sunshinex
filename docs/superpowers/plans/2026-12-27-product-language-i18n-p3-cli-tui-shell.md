# 产品语言 P3（CLI/TUI/壳接入）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Electron 壳经构建期 JSON artifact 渲染托盘/对话框（语言随设置注册表，含对话框英文形态修复）；CLI usage 块与通用错误入词库（`{languages}` 占位符参数化，注册表驱动保持）；TUI 恢复面接 sidecar（P2 登记项收口）+ /compact 族与运行态标签走渲染器/词库；语言选项注册表化（LocaleDefinition.label 驱动 GUI 选择器）。

**Architecture:** 壳零编译期耦合不变——新增 `shell/src/lib/catalog.ts` 读 `shell-catalog.json`（打包 resourcesPath 平行位 / 开发 devRepoRoot 源位），`electron-builder.yml` 增一条 extraResources 平拷贝；壳文案键登记 `messages/shell.ts`。CLI usage 单键 `cli.usage.text`（en/zh 全文入词库，`{languages}` 占位符 + params 插值保注册表驱动）。TUI 恢复面 `entriesToChatItems` notice/error 臂接 `renderNoticeText`（KernelEntry.i18n 已就绪），`localizeCommandResultText`/`commandRunningText` 增 sidecar 通道并迁 /compact 三键。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.12、node:test、React 18 + Vite/vitest、Electron 壳（esbuild + electron-builder）；零新依赖。

**Spec:** `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（P3 = §5.2 P3 行；壳 = §3.4/§3.6；CLI = §3.6；多语言扩展 = §6.4）

## 前置事实（执行者必读，源自 P3 摸底）

- **CLI**：~180 处 t()/20 文件；usageText（src/cli/invoke.ts:59-201）单巨型 t(en,zh) 对（en 69 行/zh 68 行），:119/:188 内插 `SUPPORTED_LANGUAGES.join('|')`；:229-232 flag 非法值错误双语；`json-out.ts` emitError 不含 t()（调用方先本地化）；无统一本地化发射口。`--language` 校验已注册表驱动（invoke.ts:219 isLanguage）。
- **TUI**：~350 处 t()/15+ 文件全内联双语；chat-projection.ts:93-103 notice/error 臂已用 renderNoticeText（P2）；command-entry.ts:11-34 仅 /compact 迷你表（commandRunningText/commandActivityLabel/localizeCommandResultText），调用点 chat-projection.ts:87/:112、commands-session.ts:141；恢复面 `entriesToChatItems`（commands-session.ts:119）notice 臂 :167 原样 `e.md` 无 sidecar（P2 登记的 P3 收口项）、error 臂 :160 仅前缀双语；slashHelp()（chat-model.ts:271，~30 行卡）与 SLASH_DESCRIPTIONS（slash-commands.ts:13-49，37 条）内联双语——**本计划不动，P4 登记**。
- **壳**：用户可见串仅 3 组——TRAY_LABELS（lifecycle.ts:69-72，6 标签 en/zh 就地表）、untitledSession（:100-102）、daemon 启动失败框（main.ts:194 `dialog.showErrorBox('Sunshinex', 'daemon 启动失败: …')` **仅中文硬编码**）；语言选择 main.ts:46 `resolveUiLangFromSetting(SUNSHINEX_LANGUAGE) ?? resolveUiLang(app.getLocale())`，每次右键现取现建（main.ts:634-650）；shell/src 零主仓导入（耦合红线）；resolveDaemonPaths（lib/paths.ts:17-41）给打包/开发双根；electron-builder.yml extraResources 现有 5 条顶层；`src/i18n/generated/shell-catalog.json` 已存在（220 key，{version, locales, messages}）。
- **语言选项注册位**：GUI SettingsForm.tsx:223-226 `sel('language',[{v:'en',l:'English'},{v:'zh-CN',l:'简体中文'}])` 硬编码；CLI 已注册表驱动；shell 前缀匹配（lifecycle.ts:63-67）；settings 消费侧已走 parseLanguage。
- **锚测试**：flag-validation.test（usageText --model/--worktree 行 en/zh）、worktree-launch.test（usageText --worktree 双语）、entry-resume.test、shell lifecycle.test（托盘标签全断言 + resolveUiLang）、session.skill-command.test（slashHelp 文本）——全部保持绿（text 不变）。
- **P2 遗留接入本计划**：恢复面 sidecar（P2 终审显式登记）；render⇄index 循环序无关已由 P2 修复波保证（调用时解析），壳 esbuild 束打包 dist 同语义。
- 已知预存在失败（裁定不阻断）：superellipse-aa、Chat 编辑卡（GUI，基线继承）；e2e/serve real-daemon 并行负载 flake 族（隔离跑绿即认；rewind 成员已被 P2 轮询加固移除）。

## Global Constraints

- **壳零编译期耦合（红线）**：shell/src 不 import 主仓 TS；唯一共享 = 构建期 JSON artifact（electron-builder 平拷贝 + 开发态源路径直读）；运行时读文件失败回退内置英文兜底表（壳侧自带最小 en 兜底，防 artifact 缺失时托盘/对话框空白）。
- **--json 机器契约不变**；CLI/TUI 全部迁移位点 text 双语值逐字不变（P 逐字规则沿袭）；`--language` 行为不变。
- **零新依赖**；壳 reader 用 node:fs + JSON.parse；electron-builder 平拷贝一条；不新增生成物（shell-catalog.json 已存在，键集扩 shell.* 后 gen 再生成）。
- **生成物纪律**：改 messages/locales 必提交 `src/i18n/generated/*` + `src/i18n-catalog.generated.ts`（本计划 CLI usage 巨型对迁出旧目录 → 旧目录显著缩减，属预期，提交时核对缩减量=usage en/zh 两大行）。
- **P 逐字规则**：en/zh 值逐字搬运或取规范值；新写英文（对话框 en 形态）单列披露。
- **测试模板**：主仓 `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs <dist 测试文件>`；壳 `pnpm --filter sunshinex-shell run test`（vitest）；GUI `pnpm --dir gui run typecheck && pnpm --dir gui exec vitest run <file>`。
- 已知预存在失败清单见前置事实；每任务收尾 `pnpm build` + 目标测试绿 + 中文 conventional 提交（只 add 本任务文件）。

## 文件结构（本计划新增/修改）

```text
src/i18n/messages/shell.ts              # 新建：托盘/对话框/未命名会话键
src/i18n/messages/cli.ts                # 新建：usage 块 + flag 错误键
src/i18n/messages/tui.ts                # 新建：/compact 族 + 运行态标签键
src/i18n/messages/index.ts + locales/*  # 聚合与双语（Task 2/3/4）
src/i18n/catalog.ts                     # LocaleDefinition +label（Task 5）
src/cli/invoke.ts                       # usage 块/flag 错误迁词库（Task 3）
gui/src/settings/SettingsForm.tsx       # 语言选择器注册表化（Task 5）
shell/electron-builder.yml              # extraResources +artifact 平拷贝（Task 2）
shell/src/lib/paths.ts                  # +resolveCatalogPath（Task 2）
shell/src/lib/catalog.ts                # 新建：JSON artifact 读取器（Task 2）
shell/src/lib/lifecycle.ts              # 托盘/未命名会话迁 catalog 查询（Task 3）
shell/src/lib/lifecycle.test.ts         # 锚更新（Task 3）
shell/src/main.ts                       # 对话框双语（Task 3）
src/tui/commands-session.ts             # 恢复面 notice/error 接渲染器（Task 1）
src/tui/command-entry.ts                # /compact 族键 + sidecar 通道（Task 1）
src/tui/session.ts                      # /status 账本行迁词库（Task 4）
AGENTS.md（RULE-ANCHORS 对账归并时点=合并环节）+ spec 状态行  # Task 6
```

---

## Task 1: TUI 恢复面收口 + /compact 族键（P2 遗留）

**Files:**
- Modify: `src/tui/commands-session.ts`（entriesToChatItems :160/:167）
- Modify: `src/tui/command-entry.ts`（:11-34）
- Create: `src/i18n/messages/tui.ts` + locales 双语 + `src/i18n/messages/index.ts` 聚合
- Test: `src/tui/commands-session.resume-sidecar.test.ts`（新建，沿 entriesToChatItems 可直测形态）

**Interfaces:**
- Consumes: P2 `renderNoticeText`、KernelEntry.i18n。
- Produces: 恢复面 notice 臂 `renderNoticeText(e.md, e.i18n, (md)=>md)`（TUI 无 legacy 表，未迁移事件英文原样=现状）；error 臂正文经渲染器（`Error: ` 前缀 t() 保留）；`localizeCommandResultText(text, i18n?)`/`commandRunningText(cmd, i18n?)`/`commandActivityLabel(cmd, i18n?)` 增可选 sidecar 通道——sidecar 命中词库优先，否则落现有迷你表/原样（零行为变化）；/compact 三键登记：`tui.compact.running`（Compacting context/上下文压缩中）、`tui.compact.done`（`Context compacted (ctx {before} → {after} tokens)`/`上下文已压缩（水位 {before} → {after} tokens)`，zh 取 GUI 正则表模板逐字）、`tui.compact.failed`（`Context compaction failed: {text}`/`上下文压缩失败：{text}`，zh 新写规范）。斜杠命令条目臂（:140-147）传 entry.i18n 入 localizeCommandResultText。

- [ ] Step 1 失败测试（恢复面：带 i18n 的 notice KernelEntry 经 entriesToChatItems → zh 渲染；无 i18n → 原样；/compact done 文本 + sidecar → 渲染器 zh 优先于迷你表正则）→ Step 2 实现 → Step 3 确认（`node --test … dist/tui/commands-session.resume-sidecar.test.js dist/tui/session.skill-command.test.js dist/i18n/render.test.js dist/i18n/messages.coverage.test.js` + `pnpm test` 全量一次）→ Step 4 提交 `feat(tui): 恢复面接 sidecar 渲染器,/compact 族入词库,命令回执通道增 sidecar 优先`

---

## Task 2: 壳 catalog 读取器 + 打包接线

**Files:**
- Modify: `shell/electron-builder.yml`（extraResources 顶层增 `- from: ../src/i18n/generated/shell-catalog.json → to: i18n/shell-catalog.json`）
- Modify: `shell/src/lib/paths.ts`（+`catalogPath(isPackaged, resourcesPath, devRepoRoot)`：打包 `resourcesPath/i18n/shell-catalog.json`；开发 `devRepoRoot/src/i18n/generated/shell-catalog.json`）
- Create: `shell/src/lib/catalog.ts`
- Test: `shell/src/lib/catalog.test.ts`（新建）

**Interfaces:**
- Produces: `loadCatalog(path?): ShellCatalog | undefined`（读失败/缺文件→undefined，零抛出）；`catalogText(catalog, key, lang): string | undefined`（messages[key][lang].text；plural 取 other；缺→undefined）；`ShellUiLang = 'en' | 'zh'` 复用 lifecycle UiLang。壳侧最小 en 兜底表在本任务不建（Task 3 的托盘/对话框查询点按「catalog 缺失→现役英文/现行为」设计——现役 TRAY_LABELS 表保留为兜底，catalog 命中优先）。
- 读取器零依赖（node:fs/readFileSync + JSON.parse；`version` 校验 1）。

- [ ] Step 1 失败测试（tmp 目录写真 artifact/坏 JSON/缺文件三分支 + plural other 取值 + en/zh text）→ Step 2 实现 → Step 3 确认（`pnpm build && pnpm --filter sunshinex-shell run test`）→ Step 4 提交 `feat(shell): catalog 读取器与打包平拷贝接线(零编译期耦合,读失败零抛出)`

---

## Task 3: 壳文案迁移（托盘/未命名会话/对话框）

**Files:**
- Create: `src/i18n/messages/shell.ts` + locales 双语 + 聚合
- Modify: `shell/src/lib/lifecycle.ts`（trayMenu/untitledSession 查询点）
- Modify: `shell/src/main.ts`（:194 对话框双语）
- Modify: `shell/src/lib/lifecycle.test.ts`
- Test: 同 lifecycle.test.ts

**Interfaces:**
- Consumes: Task 2 读取器；`shell.tray.newChat/settings/shortcuts/clearCache/show/quit`、`shell.session.untitled`、`shell.dialog.daemonStartFailed`（params: message）。en/zh 值逐字取现役 TRAY_LABELS/untitledSession；对话框 en=新写规范串 `daemon failed to start: {message}`（**许可值变：修硬编码中文**，zh=现行中文逐字），main.ts 该点经 trayLang 取双语。
- 机制：lifecycle 函数签名增 `catalog?: ShellCatalog | undefined` 参数（main.ts 右键现取现建处传入 loadCatalog(catalogPath(...))；读失败传 undefined → 函数内回落现役 TRAY_LABELS 表=现行为）。lifecycle.test 既有断言保持绿（无 catalog 路径=现行为），新增 catalog 注入断言（catalog 值与现役同文，证明同源）。
- gen 提交：`messages/shell.ts` 落地后 `src/i18n/generated/*` 再生成随任务提交；旧目录预计零变化（壳文案此前不在扫描域）——若变化须查明。

- [ ] Step 1 失败测试（lifecycle.test 增 catalog 注入用例 + dialog 双语形态单测导出 `daemonStartFailedText(lang, message, catalog?)`）→ Step 2 实现 → Step 3 确认（`pnpm build && pnpm --filter sunshinex-shell run test && node --test … dist/i18n/messages.coverage.test.js dist/i18n/generator.test.js`）→ Step 4 提交 `feat(shell): 托盘/未命名会话/对话框迁 catalog 键查询,对话框补英文形态(artifact 优先,现役表兜底)`

---

## Task 4: CLI usage 块 + flag 错误迁词库

**Files:**
- Create: `src/i18n/messages/cli.ts` + locales 双语 + 聚合
- Modify: `src/cli/invoke.ts`（usageText :59-201、flag 错误 :229-232）
- Test: 既有 flag-validation/worktree-launch/entry-resume 锚保持绿（关键验收）

**Interfaces:**
- Produces: `cli.usage.text` 单键——en/zh 全文入词库，`--language=en|zh` 处以 `{languages}` 占位符承载，usageText 调用 `msg('cli.usage.text', { languages: SUPPORTED_LANGUAGES.join('|') })`（调用时求值，注册表驱动保持——新增语言即自动更新 usage 行）；`cli.error.invalidFlag`（en `Invalid flag value: {keys}. Run sunshinex help for usage.` / zh `非法的 flag 取值：{keys}。使用 sunshinex help 查看使用方法`，params keys）。
- 值纪律：en/zh 全文从现行模板**逐字**搬运，唯一差异=内插表达式→`{languages}` 占位符；旧目录巨型对迁出（旧目录缩减属预期，提交时核对）。
- 锚保持机理：flag-validation/worktree-launch 断言的行内文本在词库 en/zh 值中原样存在，usageText 输出不变→锚绿。

- [ ] Step 1 失败测试（coverage 追加：cli.usage.text 含 `{languages}` 占位符且 en/zh 各自含 `--worktree[=<name>]` 行；msg 插值后含 `--language=en|zh`）→ Step 2 实现 → Step 3 确认（`node --test … dist/cli/flag-validation.test.js dist/cli/worktree-launch.test.js dist/cli/entry-resume.test.js dist/i18n/messages.coverage.test.js dist/harness/creator-skills.test.js` + 全量一次）→ Step 4 提交 `feat(cli): usage 块与 flag 错误迁词库(languages 占位符参数化,注册表驱动保持)`

---

## Task 5: 语言选项注册表化

**Files:**
- Modify: `src/i18n/catalog.ts`（LocaleDefinition +`label: string`——语言自称，en='English'、zh='简体中文'）
- Modify: `gui/src/settings/SettingsForm.tsx`（:223-226 选项数组由 SUPPORTED_LANGUAGES+LOCALES[id].label 派生；value=locale id）
- Test: `gui/src/settings/__tests__/settings-language-registry.test.ts`（新建，或并入 settings-defaults）

**Interfaces:**
- Consumes: LOCALES/SUPPORTED_LANGUAGES（gui 已转出）。
- Produces: 选项 `{ v: id, l: LOCALES[id].label }` 派生单点；新增语言注册即出现在选择器（§6.4）；CLI 侧已注册表驱动（P1），壳侧前缀匹配保持（locale 回退语义，不在注册表化范围）。
- 注意：现选项 value='zh-CN' 而注册表 id='zh'——**值域变更**（settings 语言键存储值）：需兼容读取（parseLanguage 已把未知值回落 zh，'zh-CN' 现网存量仍工作）；选项值改为 'zh' 后新写入为 'zh'。GUI 回归点：swr-cache/App 既有 'zh-CN' 相关测试断言须随值域核对（报告列明改了哪些断言及理由）。

- [ ] Step 1 失败测试（新测试：选项由注册表派生且 label 自称；value=id）→ Step 2 实现 → Step 3 确认（GUI typecheck + `pnpm --dir gui exec vitest run src/settings/__tests__` 相关文件 + 全 GUI 一次）→ Step 4 提交 `feat(i18n): LocaleDefinition 增语言自称 label,GUI 语言选择器注册表化(值域 zh-CN→zh 兼容存量)`

---

## Task 6: TUI 运行态标签 + /status 账本行 + 守卫锚点收尾

**Files:**
- Modify: `src/tui/command-entry.ts`（commandRunningText/commandActivityLabel 迁 `tui.compact.running` 词库查询，保 /compact 判定）、`src/tui/session.ts`（:1030 /status 账本行迁键）
- Modify: `AGENTS.md`（§15 追加 P3 行——**按 worktree 现行内联表结构追加于 P2 行后**；主仓 RULE-ANCHORS 归并在合并环节处理，报告记对账义务）+ spec 状态行
- Test: 既有锚保持 + coverage 追加

**Interfaces:**
- Produces: `tui.status.ledger`（/status 行 en/zh 逐字自 session.ts:1030 现行串，params 按现拼装）；commandRunningText/commandActivityLabel 改 `msg('tui.compact.running')`/新键 `tui.compact.activity`（Compacting/压缩中，值逐字）。slashHelp/SLASH_DESCRIPTIONS/KeyHints/App.tsx 等 chrome 面 **P4 登记**（本计划不迁，报告列 backlog）。
- 守卫沿用 P2 双守卫（无新守卫；emission allowlist 不受本计划影响——TUI 面不在扫描域已披露）。

- [ ] Step 1 失败测试（coverage 追加 tui.compact.activity/tui.status.ledger 键与值；session.skill-command 锚绿）→ Step 2 实现 → Step 3 确认（`node --test … dist/tui/session.skill-command.test.js dist/i18n/messages.coverage.test.js` + `pnpm test` 全量一次 + `pnpm arch-check` + `pnpm selfcheck` + `pnpm gui:build` + `pnpm --filter sunshinex-shell run test`）→ Step 4 提交 `docs(i18n): 登记 P3 守卫锚点并推进状态行;TUI 运行态/status 账本行入词库`

---

## 自审记录（对照 spec §5.2 P3 行逐字重读）

- **CLI 人类模式**：usage 块 + flag 错误入词库（Task 4），注册表驱动保持（{languages} 参数化）；其余 ~170 处命令面 t() **P4 登记**（本计划不迁，报告列 backlog——P3 退出条件「CLI/TUI 双语验收」由既有 t() 双语 + 本计划词库接入共同满足，逐字规则保证零回归）。
- **TUI 状态与提示**：恢复面 sidecar（Task 1，P2 登记项收口）+ /compact 族 + 运行态标签 + /status 账本行（Task 1/6）；chrome 面（slashHelp/SLASH_DESCRIPTIONS/KeyHints/App）P4 登记。
- **壳**：artifact 平拷贝 + 读取器 + 托盘/未命名/对话框迁移 + 对话框英文形态修复（Task 2/3）——「壳中英文菜单/对话框可见生效」；壳验证以 lifecycle.test catalog 注入断言承载（真机眼验归 gui-verify/发版链，报告注明）。
- **语言选项注册表生成**：LocaleDefinition.label + GUI 选择器派生（Task 5）；CLI 已注册表驱动；壳前缀匹配保持（locale 回退语义）。
- **--json 契约**：本计划零 JSON 面改动。
- 类型一致性：ShellUiLang/ShellCatalog 壳内单点；cli.usage.text 占位符与 params 对应（generator 校验）；tui.compact.* 与 P2 渲染器通道签名一致。
- 已知风险内嵌：usage 巨型对迁出旧目录的缩减核对；'zh-CN'→'zh' 值域变更的存量兼容（parseLanguage 回落）；壳 artifact 缺失回落现役表。
