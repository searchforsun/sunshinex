# browser-use — sunshinex 内置插件（浏览器操作）

Playwright MCP（`@playwright/mcp`）驱动的浏览器自动化：以可访问性快照（a11y snapshot）为主线供模型读页与操作（导航/点击/填表/截图/PDF 等 `mcp__browser-use__*` 工具），无需视觉模型即可稳定驱动页面；`caps` 配置可按需开启 vision 等能力组兜底。

## 缺省与形态

- 缺省**未启用**（`defaultEnabled: false`）：在 settings 语义键 `plugins.browser-use.enabled: true` 后生效。
- 宿主形态随运行环境定（`src/harness/plugin-host.ts` `browserHostMode`），用户不可配：
  - **桌面壳**=内置侧栏浏览器（会话隔离：每会话一个 Electron 分区 `persist:sx-<key>`）；
  - **桌面壳 + 设置卡「使用系统浏览器」开关**=系统默认浏览器有头实例（见下「常驻档案」）；
  - **sunshinex serve（网页端）**=系统默认浏览器有头实例；
  - **TUI/CLI**=无头 chrome（按会话 storageState 隔离，Cookie/本地存储落 `<dataDir>/plugins/browser-use/state/`）。

## 常驻档案（系统浏览器档,2026-12-01）

「使用系统浏览器」档=**常驻专用档案**（业界缺省形态,Playwright MCP/chrome-devtools-mcp 缺省同款）：登录一次永久保留、跨会话跨重启;全部会话=同一真实浏览器里的多页签（不再按会话隔离）。档案位 `<userConfigDir>/plugins/browser-use/profile`（用户一份身份,不随项目分档;应用退出收割与 lockfile 探测同位覆盖）。关窗即进程退场（Local State 预置 `background_mode.enabled=false`,规避 Windows Chrome 关窗驻留进程让「已关掉的浏览器」在下次工具调用凭空弹窗）;下次浏览器工具干净重拉,档案还在,登录态不丢。

## Profile 与安全注记（spec §4.3）

浏览器 profile 即**高价值凭据面**：常驻档案内含登录态 cookie 与站点凭据，页面内脚本理论上可触达同域凭据——专用档案刻意**不与日常浏览器 profile 混用**（共享真实档案的 cookie 需浏览器扩展形态,且 Chrome 136+ 已禁止在默认档案上开调试口,故不提供）。该插件未声明 safety 三类，全部工具走通用 MCP 审批问线（fail-closed 兜底）；`browser_run_code_unsafe`（server 进程任意 JS，RCE 等价）与 `browser_evaluate` 在不受信场景建议入 `permissions.deny`（见技能正文示例）。

## 随附技能

`skills/web-testing/`：面向模型的 Web 测试教程技能（snapshot→按 ref 定位→操作→verify 标准循环、caps 能力组、敏感面 deny 示例），插件启用后经技能装载链自动并入清单（id `web-testing`）。

server 已**单文件束化**（2026-10-27：@playwright/mcp 全图内联进 `server/host.js`，manifest 同路径直启；2026-11-03 起为按会话隔离的宿主束，旧裸 CLI 束 index.js 零启动方已拆除）——tgz/exe 装机形态目标机**零补装**，系统 Chrome/Edge 品牌通道即用；开发机构建 `node build.mjs`（esbuild 束，发版链现构建），依赖仅开发面（workspace `pnpm install`）。详细使用文档见 MANUAL.md 插件章节；插件开发规范见 PLUGIN-DEV.md。
