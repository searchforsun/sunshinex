# GUI 验证手册（VERIFY-GUI）

> gui-verify 手动验证门唯一登记（AGENTS.md §2 指针）。功能驱动器=`scripts/gui-verify/features/<id>.mjs`，
> 人读镜像=`docs/verify-gui/features/<id>.md`——文档与驱动器代码同源镜像，不一致时以代码为准并回修本文。

## 是什么

`scripts/gui-verify.mjs` 是 GUI 功能的**手动验证门**：自起一个隔离 daemon + headless 浏览器（Edge/Chrome），
经原生 CDP 驱动真实用户路径，每步 DOM 断言、每态截图，证据落仓内 `.audit/gui-verify/`。

门禁定位：起真 daemon 属重量级操作，与 `scripts/e2e-real.mjs` / `scripts/eval-run.mjs` 同先例——**手动门，
不进 `pnpm test`**。验收口径沿用实证验收纪律：PASS 必须有运行真产物的证据在档（命令输出 + 截图 + 退出码）；
失败如实写进对应功能文档的 Gotchas，永不为了通过而弱化驱动路径。功能地图（§功能地图索引）是**常维护的
验证真值源**：只驱动单一入口的证明在地图列出其他路径时视为不完整。

冷启动口径：未见过本仓的 agent 只拿本文即可独立完成一次验证（前置构建 → up → doctor → drive → down，
见 §冷启动快照）；每个功能页四节同构（是什么 / 如何到达 / 怎么驱动 / 陷阱），可执行功能的步骤从驱动器
代码逐段镜像。

## 启动方式

### 前置

运行环境：Node ≥ 22.12 + pnpm（仓根执行以下命令）。依赖安装与两步构建——daemon 跑的是编译产物，两步
构建缺一不可：

```bash
pnpm install     # 新克隆先装依赖
pnpm build       # 主仓编译 → dist/（daemon 进程 = dist/cli/index.js；dist 缺席时 daemon 提前退，daemon.log 有尾日志）
pnpm gui:build   # GUI 前端产物 → dist-gui/（daemon 服务其静态产物；缺席时 up 直接报错指路）
```

浏览器：自动探测 Edge/Chrome 标准安装路径（`scripts/gui-verify/lib.mjs` 的 `BROWSER_CANDIDATES`——
Windows/macOS/Linux 平台候选；可用 `GUI_VERIFY_BROWSER=<exe>` 显式覆盖）；无候选即报错，装 Edge 或 Chrome 任一即可。
零新增依赖（CDP over WebSocket 复用仓内 `ws`）。

### 五子命令

```bash
node scripts/gui-verify.mjs up              # 起隔离 daemon + headless 浏览器并登记（幂等：健康实例在场则提示已起）
node scripts/gui-verify.mjs doctor          # 只读探活四查：daemon / 端口 / 浏览器 / 页面就绪——全真 exit 0，任一假 exit 1
node scripts/gui-verify.mjs drive <feature> # 执行功能驱动器（<id> 见功能地图；未知 id 会列出可用清单）
node scripts/gui-verify.mjs shot <name>     # 手动截图证据 → .audit/gui-verify/<毫秒时戳>-<name>.png
node scripts/gui-verify.mjs down            # 停自起实例（daemon + 浏览器两进程按登记杀，证据保留）
```

- `drive` 与 `shot` **自带 up**（实例未起/半死时自动拉起并重登记）——单独跑一条 `drive` 也是完整链路。
- `up` 幂等且自愈：登记在但进程半死时先杀幸存者再清档重建（半起残局就地收尸，不产生孤儿进程）。
- 实例登记落 `.audit/gui-verify/instance.json`（pid / browserPid / 调试端口 / daemon 端口 / 数据域 / 起始时戳）；
  daemon 输出重定向 `.audit/gui-verify/daemon.log`（`up` 即退后查日志的唯一窗口）。
- 全部子命令退出码判过；`--help` 出用法。

### 隔离会话说明（这个验证会话是什么）

`up` 起的 daemon 是**全隔离实例**——数据面与真实 `~/.sunshinex` 零交集，这是验证会话的定义性特征：

| 注入面 | 值 | 效果 |
|--------|----|------|
| `HOME` / `USERPROFILE` | `.audit/gui-verify/home` | 家目录钉扎：settings/凭据/MCP/技能/插件全不装配，GUI 配置写路径全落钉扎域（providers 写进 `.audit/gui-verify/home/.sunshinex/settings.json`），真实用户配置零触碰；served providers 清单**缺省恒空**（前提见下方预检说明） |
| `SUNSHINEX_USER_CONFIG_DIR` | 剥除（中和） | runner 继承该变量时用户配置面会绕过 HOME 钉扎——验证会话启动前删除并记入隔离横幅 `userConfigDirOverride=neutralized` |
| `SUNSHINEX_DATA_DIR` | `.audit/gui-verify/data` | 会话域 + daemon 状态档 + retention state 全假档化 |
| `SUNSHINEX_PROJECTS_DIR` | `.audit/gui-verify/projects` | 项目数据域隔离 |
| `SUNSHINEX_SUNX_DIR` | `.audit/gui-verify/sunx` | Sunx 容器隔离（boot 舰队扫只见隔离域，恒空=合法空态） |
| `SUNSHINEX_CHANNELS_DIR` | `.audit/gui-verify/channels` | IM 通道域隔离 |
| `SUNSHINEX_ARCHIVE_RETENTION_DAYS` | `0` | retention 清扫短路禁用（双保险） |
| 凭据 env 槽 | 剥除七槽 | `SUNSHINEX_API_KEY` / `SUNSHINEX_BASE_URL` / `SUNSHINEX_MODEL` + `EMBEDDING_` 同族三槽 + `SUNSHINEX_BING_API_KEY`（websearch 直读）——即使 runner 导出了真钥，验证会话也走确定性的 not-configured 错误路径，零真实 API 调用（前提同下方预检） |

**项目层 settings 预检（fail-fast）**：daemon 以 cwd=仓库根启动，CLI 装载链 `loadSettingsChain(process.cwd())`
会读 `<REPO>/.sunshinex/settings.json`（项目层，gitignored、可含真实 providers/apiKey），其值按
「已导出环境变量 > 项目 settings > 全局 settings」在 env 剥除之后重新武装槽位——家目录钉扎与凭据剥离
双双可被绕过。因此该文件在场时 `up` 预检直接拒起（移走或临时改名后重试）；上方「恒空 / 零真实 API 调用」
两行保证以此为前提。

隔离横幅落在 daemon.log 首行：`[gui-verify] isolation env: … credentialEnvSlots=stripped(7) userConfigDirOverride=neutralized`——注入在场的
可回查证据。审计根可用 `GUI_VERIFY_AUDIT_DIR` 重定向（wiring 测试隔离专用约定）。

### 冷启动快照（完整链，逐行可复制）

```bash
pnpm install
pnpm build
pnpm gui:build
node scripts/gui-verify.mjs up
node scripts/gui-verify.mjs doctor        # 四查全 true → exit 0
node scripts/gui-verify.mjs drive settings-providers
node scripts/gui-verify.mjs down
ls .audit/gui-verify/                     # 五态截图在档 = 验证完成
```

## 证据规范

- 证据根=`.audit/gui-verify/`（仓内相对路径，gitignore 在册，**永不入库**；`GUI_VERIFY_AUDIT_DIR` 可重定向）。
- 目录布局：`instance.json`（实例登记）、`daemon.log`（daemon 输出 + 隔离横幅）、`browser-profile/`
  （headless 浏览器档案，每次 up 重置）、`home/`（钉扎家目录）、`data|projects|sunx|channels/`（隔离数据面）、
  `*.png`（截图证据）。
- 截图命名：`shot <name>` → `<毫秒时戳>-<name>.png`；`drive` 内 `ctx.shot(name)` →
  `<毫秒时戳>-<功能id>-<name>.png`。毫秒时戳保证多轮证据并存不覆盖。
- **`down` 不删证据**：只杀登记的两个进程并清 `instance.json`，截图/日志/数据域原样保留——跨轮次证据
  可回溯对比。
- 证据纪律：声称 PASS 前先 `ls .audit/gui-verify/` 确认本跑截图在档；截图目检（关键态人工看一眼）是
  验收的一部分。

## 功能地图索引

| id | 功能 | 驱动状态 | 门控条件与归属 |
|----|------|----------|----------------|
| `settings-providers` | 设置·供应商面板 CRUD 四态与校验 | **可执行** | — |
| `settings-permissions` | 设置·权限面板（目标选择器/求值说明条/死规则校验 ⚠/信任目录浏览钮） | **可执行** | — |
| `settings-sidebar-collapse` | 设置侧栏宽度断点带折叠（滞回） | **可执行** | — |
| `font-preset` | 界面/代码字体下拉：内置字族全量可选 + 系统缺失隐藏 + 预览数字符号 + 选中真实加载 woff2 | **可执行** | — |
| `welcome-composer` | 欢迎页 composer 草稿持久化 + 发送错误可见态 | **可执行** | — |
| `chat-entity-chips` | 会话流实体芯片（`/` `$` `#` `@` 引用面板） | **可执行**（skill-chip 路径） | 隔离实例技能行来自内置插件（`plugins/*/skills/`，live 目录数据源，无需模型）；`@file` 芯片需非空工作区文件索引（隔离域默认空 scratch）——弱门控保留，不在驱动器覆盖面，判定与人工准备路径见功能页 |
| `goal-mode` | /goal 目标模式（命令气泡/顶栏芯片/目标页签/调整弹窗/重进持久化） | **可执行**（无 provider 路径） | /goal 命令通道派发后走适配器错误路径收口 goal 帧，不等也不依赖模型回复 |
| `task-dag` | 智能体团队编排图（DAG 渲染） | 门控 | 需 agentTeams 板数据（真模型跑团队任务产出，花 token）；交互逻辑已有 jsdom e2e 覆盖 |
| `sunx-fleet-groups` | Sunx 舰队与群组 | 门控 | 需 sunx 会话/消息流量（模型相关）；跨实例对等还需 ≥2 实例 |
| `remote-ssh` | 远程工作区（SSH 主机/部署/远程会话） | 门控（手动门中门） | 需可达真实 SSH 主机 + 真实凭据；无主机单测面已有 testkit 覆盖 |
| `browser-tabs` | 内嵌浏览器页签（Electron `<webview>`） | 架构性门控 | 纯浏览器 CDP 不可达（headless 无 webview 实现）；壳面归 `pnpm shell:smoke`，池逻辑归 jsdom 测试 |

各功能页：`docs/verify-gui/features/<id>.md`（四节同构：是什么 / 如何到达 / 怎么驱动 / 陷阱）。

## 驱动器约定

### 模块形态与 ctx 契约

驱动器落 `scripts/gui-verify/features/<id>.mjs`，ESM 具名导出三件：

```js
export const id = '<id>';                 // 与文件名、地图行、文档名三方一致
export const description = '一句话描述';    // drive 时上屏
export async function drive(ctx) { /* … */ }
```

`ctx` 五原语（`gui-verify.mjs` drive 路由装配）：

| 原语 | 签名 | 语义 |
|------|------|------|
| `port` | `number` | daemon 端口（可直连 HTTP 面） |
| `send` | `(method, params) => Promise<result>` | 裸 CDP 命令（如 `Emulation.setDeviceMetricsOverride` 钉视口） |
| `evalJs` | `(expression) => Promise<value>` | 页内 `Runtime.evaluate`（`returnByValue` + `awaitPromise`；页内异常原样 throw） |
| `shot` | `(name) => Promise<void>` | 截图 → `.audit/gui-verify/<时戳>-<id>-<name>.png` |
| `log` | `(msg) => void` | 缩进上屏（进入审计输出流） |

### 锚点与等待纪律

- 锚点走 **aria-label（精确等值）/ 语义 class / localStorage 键 / 双语可见文案精确匹配**，禁坐标定位。
- 文案锚 **en/zh 双语并匹配**：headless 首访无 localStorage 缓存，GUI 语言随 `navigator.language`（本机
  中文环境实测渲染中文）——双语匹配是驱动器可移植的前提；恒英字面量锚（如 `open settings`）无语言分叉。
- 等待走轮询（页内 `awaitPromise` 单往返或宿主侧 `evalJs` 轮询，典型步进 120–300ms，超时 throw 带 label）；
  固定 sleep 仅用于滞回带停留/合成器出帧观察，不作同步断言手段。
- 每步 DOM 断言失败即 throw → drive 路由 catch → 非零退出；PASS 声明以 `drive <id>: PASS` 输出行为准。
- **可重入**：驱动器自带残留清理（前次半程遗留的 TEST- 数据按真实用户路径清掉）与壳在场幂等（入口点击
  跳过）——失败半程后直接重跑即从空态开始。

### 新增驱动器流程

1. **读源取锚**：读 GUI 源码，登记「源文件:行 → selector/判据」锚点表（用户 POV 的真实操作路径先走通
   一遍，锚点从源码核实而非猜）。
2. **写驱动器**：`scripts/gui-verify/features/<id>.mjs`，按上节形态与纪律；视口恒钉 1440×900 宽布局常量。
3. **镜像文档**：`docs/verify-gui/features/<id>.md` 四节（是什么 / 如何到达（用户 POV）/ 怎么驱动（步骤
   从驱动器代码逐段镜像 + 证据产物清单）/ 陷阱（Gotchas——含门控条件与人工准备路径））。
4. **实跑三证**：`up → doctor → drive <id> → down` 全链跑通，留命令输出 + 截图 + 退出码三证；截图目检。
5. **地图加行**：本文功能地图索引表追加一行（id / 状态 / 门控条件）。
