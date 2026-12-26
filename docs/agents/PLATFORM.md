# 平台兼容性与部署条件

> 本文自 README.md 迁出：README 聚焦项目定位、架构与快速开始；平台兼容性与部署运维细节在此维护。

一份代码，三平台部署：安装、构建、自检与 CLI 基础命令在 Windows / macOS / Linux 全平台可用；工具 `exec` 的命令执行面以 POSIX sh 为基线，Windows 经 Git Bash 原生支持（`resolveShell()` 自动探测；无 Git Bash 时回落 PowerShell，末位 `ComSpec` 兜底。WSL 内按 Linux 口径）。

| 能力 | Linux | macOS | Windows |
|------|-------|-------|---------|
| 安装 / 构建 / 自检 | 支持 | 支持 | 支持 |
| CLI（selfcheck / run / pipeline / serve / skills install / kb-index / plugins / agents / providers / mcp / settings；TUI 由裸命令或路径形态进入） | 支持 | 支持 | 支持（单行命令） |
| 工具 exec 命令执行面 | 支持 | 支持 | 支持（Git Bash 自动探测；无 Git 时 PowerShell，末位 cmd 兜底） |
| exec 内核级写围栏（Landlock） | 支持（可选原生依赖；包缺失/内核不支持自动降级直跑） | 不适用 | 不适用 |
| exec 网络出口策略（opt-in 过滤代理） | advisory（代理 env 引导级，可绕过） | enforced（总闸 on 方有围栏：Seatbelt 在座 + `deny network*` 内核强制档；Seatbelt 缺席降级 advisory） | advisory（代理 env 引导级，可绕过） |
| GUI 浏览器模式（`serve` daemon + web 前端） | 支持 | 支持 | 支持 |
| GUI 桌面端（Electron 壳 + 安装包） | 待验证 | 待验证 | 支持（NSIS 安装包，x64；命名含系统/架构以便扩 arm64/macOS；发版链附静默装冒烟门禁） |
| 内置插件 | browser-use 可用；computer-use 不支持（manifest 平台声明置灰） | 同 Linux | browser-use / computer-use 均可用（两束均单文件内联〔browser-use 含宿主束 host.js〕，目标机零补装；浏览器形态按环境定：桌面=内置侧栏页签 / serve=系统默认浏览器 / TUI·CLI=无头〔系统已装 Chrome〕） |

部署条件（三平台通用）：

1. Node.js ≥ 22.12（下限登记于 `package.json` `engines`），实测基线 22 LTS 与 24.x。
2. `dist/` 不入库：新检出须先 `pnpm install` + `pnpm build`（`pnpm cli` 已内置自动构建，可直接执行）。
3. 写入 `~/.sunshinex/settings.json`（语义键 + providers 条目 `apiKey` / 通道条目 `secret` 内联密钥，模板见 MANUAL.md 第二节）；未配置密钥时可用 `--model stub` 先验证链路。
4. 包管理器统一 pnpm（`packageManager` 钉版，corepack 启用后自动对齐版本）；`.npmrc` 已将 store 固定在仓内 `.pnpm-store`，依赖安装与缓存随仓库走。
5. GUI 面（可选）：`node-pty` 为原生模块，六平台/架构 prebuilds 随包分发（缺失才回落 node-gyp 编译；serve 与终端标签依赖）；桌面端安装包经 `pnpm shell:dist` 产出（esbuild daemon 束 + node-pty 预编译产物装配，见 `scripts/prepare-pty-resource.mjs`）。打包与安装包冒烟不在 CI，在发版链 `scripts/release.mjs`：`shell:dist` 出 NSIS win-x64 单安装包 → `scripts/shell-dist-smoke.mjs` 静默装冒烟门禁（win-only，跨架构包由对应平台冒烟）；打包矩阵当前仅 Windows。
6. 内置插件（可选启用）：两插件束均单文件内联（依赖内联，目标机零补装——npm 打包恒剔除 node_modules 亦无碍；browser-use 含宿主束 host.js 即 manifest 启动入口）；浏览器形态按环境定：桌面端内置侧栏页签 / serve 系统默认浏览器 / TUI·CLI 无头（系统已装 Chrome 通道）；computer-use 仅 Windows（持久 PowerShell worker 执行器）。
7. Linux 沙箱（可选）：Landlock 写围栏依赖 optionalDependencies `@deepseek-ai/node-addon-landlock-run`（缺失不阻断安装）；包缺失/内核不支持自动降级直跑，`SUNSHINEX_SANDBOX=off` 一键关；隔离四态 `landlock | seatbelt | container | host` auto 探测，`selfcheck` 上屏 `isolation`（known-issue 见 MANUAL）。Windows 上 `selfcheck` 另有 `isolation hint:` 行——wsl2/docker 可用性引导探测（`detectWindowsContainerHint` 单点 sandbox.ts），仅作引导不改执行口径（执行面恒 host + ask 兜底）。
8. 执行隔离与网络出口策略（spec `docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md` 路线 2/3）：隔离四态 auto 探测序 = Landlock（linux）→ Seatbelt（darwin）→ `/.dockerenv` 容器标记 → host，显式 `SUNSHINEX_ISOLATION` 闭集声明优先（`resolveIsolation` 单点 sandbox.ts）。macOS 围栏 = sandbox-exec Seatbelt（`security/seatbelt.ts` 单点，`-p` profile 注入形）：`(deny network*)` + `(deny file-write*)` 后每可写根一行 scoped allow（`/dev/null` 恒放行）；网络策略代理端口在座时追加 `127.0.0.1`/`::1` 两行 loopback 放行。包裹以 networkPolicy 总闸为前置（opt-in 即围栏总闸）：policy off 时 darwin 不包裹——deny 形态含 `deny network*`，包裹即全网络阻断，违反「policy off 与一期逐字节一致」红线；policy on 方包裹在座、形态随档：非-full-access = deny 一体形态（`deny network*` + 代理端口 loopback 放行；端口箱缺席的启动窗=fail-closed，装配面注如实接受），full-access = file-only 形态（零网络段、网络全开放——零削弱，见上文 full-access 条）。网络出口策略 opt-in 缺省关（`networkPolicy` 语义键，off 时零代理变量注入、存量用户零影响）：本地过滤代理恒听 `127.0.0.1:0`（端口系统分配、只收回环不外指）；开启后子进程注入 `HTTP(S)_PROXY`/`ALL_PROXY`/npm_config(_https)_proxy 十字段（`NO_PROXY` 显式清空防宿主继承旁路直连；npm_config 两名同 URL 覆写——npm 优先读它们，防 npm 域静默旁路）导向代理；域名 allowlist = loopback 显式表（localhost/127.0.0.1/::1）∪ 缺省注册表（常用包 registry 与 github 主面，宁缺勿滥）∪ `permissions.additionalHosts`（项目+全局两级；运行期 `/add-host` 即时生效，无需重启代理）；拒答为三键 JSON（`error`/`host`/`hint`，hint 指向 additionalHosts 授权口）。ssh 流单一开关：`GIT_SSH_COMMAND` 未设时经 `sshProxyHelper` 探测（win32 = Git for Windows `connect.exe`，PATH 直命中 → git.exe 目录两级祖先反推 `<root>\mingw64\bin`；其余平台 = `nc`，PATH + `/usr/bin`、`/bin`、`/usr/local/bin` 固定位），命中注入 ProxyCommand、未命中不注入并登记 https 回退引导。强制力如实分级（`selfcheck` `net-policy :` 行三态上屏）：macOS Seatbelt 探测命中且总闸在座 = `on (enforced: seatbelt)`（`deny network*` 与代理端口例外成对落地的内核强制档）；Linux（Landlock 无网络段）与 Windows（host 口径）= `on (advisory)`——代理 env 可被目标进程绕过（`--noproxy '*'` / unset / 原生 socket 直连），作引导与观测用，不作无人值守免批依据；full-access 档网络面随档关闭（代理 env 零注入；macOS profile 转 file-only 形态——零网络段、网络全开放，一期零削弱红线：低档反而更受限即倒挂；文件围栏保留=landlock 对等）。macOS 眼验项登记（darwin 真机不可得，profile 文本为契约）：sandbox-exec `--` argv 相容性、deny 类内 scoped allow 覆写语义（Chromium 系 profile 标准形）、ssh helper ProxyCommand 注入实测——眼验后如需 argv 修正在 `seatbelt.ts` 单点收敛。已知限制（加固候选）：DNS rebinding 面——allowlist 按名称判定，allowlisted 域名解析到私网/回环地址的出站不被拒（代理按名称放行后按解析结果直连，不校验解析落点 IP）；收紧候选=解析落点校验或代理侧二次判定。

平台契约的机器强制（声明即须可执行）：

- **CI 矩阵** `.github/workflows/ci.yml`：`ubuntu-latest + windows-latest` × Node `22`/`24`，步骤为 `pnpm install --frozen-lockfile` → `pnpm test` → `pnpm --filter sunshinex-gui test`（GUI 全量，含真 daemon e2e）→ `pnpm selfcheck`；`fail-fast: false`，避免一个组合失败掩盖其余组合（平台差异的价值恰在「哪个平台挂了」）。Windows runner 预装 Git for Windows，故 `selfcheck` 会真实走通 `resolveShell()` 的 Git Bash 命中路径；**PowerShell 一级与 ComSpec 末位在 CI 上不会被真实命中**（runner 恒有 Git Bash），其判别力全部由 `resolveShellFor` 注入式用例承载（POSIX 上亦断言 Windows 决议序）——两条分支的端到端行为如实登记为「无机器闸门，仅开发机手工验证」。
- **发版门禁** `scripts/release.mjs`：全量验证（主仓全量 + selfcheck + GUI test/e2e〔e2e 阶段级 retry 3〕 + 壳单测 + `shell-smoke` 开发态冒烟 + `shell-dist-smoke` 安装包静默装冒烟）→ npm tgz + GUI 安装包同 Release 多附件上传；上传通道三选一（开头即决议）：gh CLI → `GITHUB_TOKEN` → git 凭据助手；非 Windows 主机无 wine 出不了 win 安装包，`--no-gui` 只发 tgz。壳单测与两级冒烟同样不在 CI，由发版链承载。
- **流水线未覆盖项（如实登记，勿误以为已覆盖）**：真实模型验证为手动门 `scripts/e2e-real.mjs` + `scripts/eval-run.mjs`（依赖外部 API、花真金 token，开发机手动执行）；macOS 语义与 Linux 同源（POSIX），runner 成本约为 Linux 十倍，按性价比省略——其专属风险面「不区分大小写但保留大小写的文件系统」已由 `windows-latest` 的同名面覆盖。
- **文本契约**：`.gitattributes`（`* text=auto eol=lf`；二进制与 `*.snap` 显式排除转换）管入库/检出字节，`.editorconfig`（`end_of_line = lf`）管编辑器落盘字节。二者缺一不可——Git for Windows 缺省 `core.autocrlf=true`，只靠文档纪律时 Windows 侧一次提交即可引入整文件 CRLF 重写。
- **路径判界单点** `src/paths.ts` 的 `isWithin(root, target)`：安全链 root 判界、dataDir 判界、记忆路径分类三处共用，禁止再手写 `startsWith(root + path.sep)`。该原语**刻意不做大小写归一**——POSIX 区分大小写，不敏感比较会把越界目标判为根内（fail-open 真缺口）；Windows/macOS 虽不区分，但比较双方同由 `realpath` 产出（libuv 经 `GetFinalPathNameByHandleW` 返回磁盘规范大小写），天然一致故无需归一。契约：两侧须**口径同源**（都归一或都不归一）。
- **子进程启动形态**：`.cmd`/`.bat` 经 `spawn(ComSpec, ['/c', cmd, ...args])` 显式启动，不用 `shell: true` 与 `args` 并用（Node ≥ 22.15 弃用，DEP0190）。
- **编码强制的工程约束（AGENTS §13 外迁）**：路径一律 `path.join/resolve/relative` 禁手拼分隔符；子树包含判定走 `isWithin`（`src/paths.ts`）；glob 匹配与产物统一 `/` 分隔；pnpm scripts 零 shell 语法依赖（仅 `&&`）；新增平台相关行为须在本文登记差异与结论。

Windows 注意事项：

- README 中 CLI 示例均为单行，PowerShell/cmd 直接粘贴可用；bash 风格续行符 `\` 在 PowerShell 中无效。
- `exec` 命令执行面由 `resolveShell()` 按序解析：`SUNSHINEX_SHELL` 覆盖（契约：须 POSIX 兼容 shell，配 `-c` 调用；指向 cmd.exe 等非 POSIX shell 属未定义行为）→ 探测 Git Bash → 无 Git Bash 时探测 PowerShell（`-NoProfile -Command`；候选序 pwsh 各来源整体先于 powershell.exe——对齐 Claude Code native Windows 口径：无 Git for Windows 时以其作 shell 工具，而非退回 cmd.exe）→ 皆无则 `ComSpec` 末位兜底（`/c`，仅保证不崩，sh 语义命令不保证可用）。
- Git Bash 探测为多来源（`windowsBashCandidates`）：安装环境变量（`ProgramFiles` / `ProgramW6432` / `ProgramFiles(x86)` / `LOCALAPPDATA\Programs` 下的 `Git` 根）→ PATH 上 `git.exe` 所在目录及其祖先根反推 → PATH 上直接暴露的 `bash.exe`（msys2/cygwin 形态）；每个根取 `<root>\bin\bash.exe` 与 `<root>\usr\bin\bash.exe` 两种安装布局。仅探测到 bash.exe 才采用（不复用 sh 不可靠的其它壳）。**`bash.exe` 这个名字不是 MSYS 家族专有**：Windows 自带同名的 WSL 启动器（`%SystemRoot%\System32`、`SysWOW64`、`Sysnative`，以及 `%LOCALAPPDATA%\Microsoft\WindowsApps` 应用执行别名目录），而 System32 恒在 PATH 上、按文件名字符匹配恰是最靠前的候选，故由 `isWslBashLauncherDir()` 锚定 SystemRoot 显式排除（不靠目录名猜，避免误拒用户自建的同名路径）。误选一次错三处：PATH 不继承（宿主侧 node/npm 在发行版里一律 `command not found`）、路径变 `/mnt/<盘>/…`（与调用方的 Windows 路径口径不符）、首次调用要等发行版 VM 冷启动（实测 24–32 秒）且其持有 Windows 目录句柄致测试清理 EBUSY。**确要 WSL 当 shell 时**用 `SUNSHINEX_SHELL` 显式指向（`C:\Windows\System32\bash.exe`）：显式指定即跳过自动探测，上述 PATH 与路径口径差异由指定方自行承担。
- PowerShell 探测同为多来源（`windowsPowerShellCandidates`）：PATH 逐目录 → pwsh 固定安装位（`<ProgramFiles>\PowerShell\7`、`%LOCALAPPDATA%\Microsoft\WindowsApps`）→ Windows PowerShell 的 PATH 目录与 in-box 位置 `%SystemRoot%\System32\WindowsPowerShell\v1.0`。
- 决议产物带来源标签（`override` / `git-bash` / `powershell` / `comspec` / `posix`）：`sunshinex selfcheck` 输出 `shell : <file> <args> (<source>)` 一行——引号语义与命令集随 shell 命中来源而异，观测面由此可循。
- 推荐安装 Git for Windows 后直接使用（自动探测生效）；WSL 内按 Linux 口径亦完整可用。便携版/自定义安装位置若未被自动发现（如未挂 PATH 且不在标准安装根下）：设置环境变量 `SUNSHINEX_SHELL` 指向 `bash.exe`/`sh.exe` 即可。
- **命令形态建议**：`exec` 在既无 Git Bash 又无 PowerShell 时才回落 `cmd /c`，此时命令集与引号语义与 sh 相差最远（`ls`/`cat` 不可用、`node -e "…"` 的引号会被当字面量、退出码不反映实际）；命中 PowerShell 时命令须按 PowerShell 语义书写（非 sh 语义）。要跨平台稳定，用脚本文件承载逻辑（`node script.js`）或安装 Git for Windows。
- **测试口径**：仓库测试不得依赖宿主 shell 方言（不以 `ls`/`cat`/内联 `node -e` 作断言前提），shell 语义用例集中在 `src/harness/security/sandbox.test.ts`。
- **子进程执行收敛面**：工具命令执行（模型可调命令）单点 `ProcessSandbox`（`src/harness/security/sandbox.ts`，平台分支唯一落点）；登记的宿主/基础设施面直调例外——①工具型 git 直调：`cli/commands/skills-install.ts`（浅克隆）/`harness/worktree.ts`（execGit 助手）/`serve/session-changes.ts`（git()）/`serve/file-handlers.ts`（`git check-ignore` 批量忽略探测），均参数数组零 shell 拼接（安装期/工作区簿记用途，经沙箱闸门无增益）；②GUI 终端 pty 接缝：`serve/pty.ts`（node-pty 宿主）——PTY 是终端仿真非沙箱命令，不可经 ProcessSandbox（§5 依赖台账在册），其 shell 选择（`pty-handlers.ts` powershell→SHELL→/bin/bash）与 win32 收口闸属该接缝域；③serve 面扫描根平台分支（`workspace-handlers.ts` win32 跳过 home）——目录枚举非命令执行，不在沙箱规则射程；④宿主侧生命周期与外设托管面（非模型可调命令，参数数组零 shell 拼接）：`harness/mcp/client.ts` killProcessTree（stdio 子进程树终结兜底）/`harness/plugin-host.ts`（插件 MCP server 单宿主子进程拉起与收割）/`security/sandbox.ts` killBackground/`serve/builtin-browser.ts` reapBuiltinBrowsers（内置浏览器兜底收割）/`serve/expose.ts`（cloudflared 隧道子进程托管）/`serve/editors-handlers.ts`（where/reg/本机应用探测与 detached 拉起）/`serve/remote/server/main.ts`（远端自部署代理包内执行器）/`tui/clipboard-image.ts`（OS 剪贴板图片探针）——平台分支各随其宿主域维护。
