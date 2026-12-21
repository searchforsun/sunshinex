# 执行隔离二期（路线 2 Seatbelt + 路线 3 网络出口）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地执行隔离分析（`docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md` §6 路线 2/3 + §3 复核⑦裁定）：macOS Seatbelt 文件/网络围栏（`deny network*` + 代理端口例外，即 §5.5 的内核强制档）；网络出口策略 opt-in（本地过滤代理 + 域名 allowlist + env 注入 + 代理变量中和），Linux/Windows 如实 advisory。

**Architecture:** 纯函数规则面（`net-rules.ts`：域名归一/通配匹配/缺省注册表/loopback 缺省）→ 过滤代理（`net-proxy.ts`：`http.createServer` 绑 `127.0.0.1:0`，CONNECT 按 authority 主机名判、明文 HTTP 按 Host 判，拒则 403+英文 JSON hint，规则集经**回调现场求值**——landlockWritableRoots 同款纪律）→ 注入单点（`execEnvLocal` 尾部合并代理变量，前台 run/runLocal 与后台 `envAll` 三链自动携带，零消费方改动）→ 配置面（`networkPolicy` 平面语义键缺省 off + `permissions.additionalHosts` 结构化数组，additionalDirs 完全同款）→ Seatbelt（`seatbelt.ts` 自包含模块：profile 生成纯函数 + 探测缓存 landlock 同款契约 + `seatbeltWrap`；`resolveIsolation` 迁 sandbox.ts 增 'seatbelt' 态——平台判别逻辑收敛 §13 单文件，零模块环）。ssh 流按裁定⑦：helper 探测命中即注入 `GIT_SSH_COMMAND`（用户已设则尊重不覆盖），不命中回退引导登记，细节归 PLATFORM.md。

**Tech Stack:** TypeScript strict（CommonJS）、node:test、零新依赖（node:http/net）；GUI React 18（vitest）。

**Spec:** `docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md`（§5.5 强制力分级 / §6 路线 2·3 / §3 复核⑦ 用户裁定——**裁定内容即绑定约束**：opt-in 缺省关、loopback 显式 allowlist 缺省含 localhost/127.0.0.1、ssh 用户面单一开关、Linux 一期不落码同 Windows advisory）

## Global Constraints

- **零新依赖**：代理/隧道全用 `node:http`/`node:net`；引入任何第三方包即计划失败
- **opt-in 缺省关是产品红线**（复核⑦）：`SUNSHINEX_NETWORK_POLICY` 非 `'on'` 时零行为变化（不起代理、不注入 env、selfcheck 显示 off）；存量用户第一天逐字节不受影响
- **advisory 诚实**：非 macOS-Seatbelt 平台的代理是引导面（可绕），selfcheck/文档如实标注 advisory；**不造假的强制面**（§5.5/§9）
- **full-access 零削弱红线延续**：`execEnvLocal` 已在 full-access 返回 undefined——代理注入继承该豁免（full-access 档永不见代理 env）
- **凭据零上屏零落盘**；链行/回执/403 body 英文单语（§14）；提示词面零触碰（§10）
- **平台分支纪律**（§13）：fence 模块各自自包含（landlock.ts=linux、seatbelt.ts=darwin），跨平台判别纯函数落 sandbox.ts（resolveShellFor/detectWindowsContainerHint 先例）；**模块依赖单向**：seatbelt→landlock（sandboxEnabled）、sandbox→landlock+seatbelt（resolveIsolation 迁入后），零环
- **端口纪律**：一切测试与服务监听 `port 0` + `127.0.0.1`（daemon.contract.test 全仓先例），无固定端口
- **测试**：同目录 `*.test.ts` 裸 `test()`；子进程断言 `node -e` shell 中立；win32/Node24 单文件跑用绝对 preload `--require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs`；**全量门串行**（并行 build 清 dist/ 即假失败）
- **SEMANTIC_KEYS 纪律**（§7）：仅加 `networkPolicy` 一键（43 键钉子测试同步 + MANUAL.md 模板同步——钉子消息体强制要求）；`additionalHosts` 走 permissions 结构化面（SettingsDoc 零改动）
- 每任务收尾 `pnpm build` + 该任务测试绿 + 提交（中文 conventional，只 add 本任务文件；**工作区有并行会话未提交改动——整文件 add 前先 `git diff <file>` 核对，混有他方 hunks 时用 plumbing 精确暂存**，一期 Task 10/终审修复波先例）

---

### Task 1: 域名规则纯函数 `net-rules.ts`

**Files:**
- Create: `src/harness/security/net-rules.ts`
- Test: `src/harness/security/net-rules.test.ts`

**Interfaces:**
- Produces: `normalizeHost(raw: string): string`（小写、去尾点、去 `[ ]`、去 `:port`）；`matchDomainRule(host: string, rule: string): boolean`（规则形：`*`=全放行；`**.suffix`=apex+子域；`*.suffix`=仅子域；其余精确等值——Codex profiles 同款三形）；`hostAllowed(host: string, rules: readonly string[]): boolean`（任一规则命中即放行）；`LOOPBACK_HOSTS`（`['localhost','127.0.0.1','::1']`，复核⑦缺省显式 allowlist）；`DEFAULT_ALLOWED_HOSTS`（缺省注册表：`registry.npmjs.org`/`npmjs.org`/`registry.yarnpkg.com`/`pypi.org`/`files.pythonhosted.org`/`github.com`/`api.github.com`/`objects.githubusercontent.com`/`raw.githubusercontent.com`/`*.github.com`——保守集，注释注明用户经 additionalHosts 扩）

- [ ] **Step 1: 写失败测试**（镜像 env-strip.test.ts 形态：`import { test } from 'node:test'` + `assert from 'node:assert/strict'`）

用例组：①normalizeHost：`Example.COM.` → `example.com`、`[::1]:443` → `::1`、`Host.EXAMPLE.com:8080` → `host.example.com`；②matchDomainRule：精确命中/未命中；`*.github.com` 命中 `a.github.com` 不命中 `github.com`；`**.github.com` 两者都命中；`*` 全命中；规则归一（大写规则、带端口规则）不漏判；③hostAllowed：空规则表 false、LOOPBACK_HOSTS 对 `localhost`/`127.0.0.1`/`::1` 真、DEFAULT_ALLOWED_HOSTS 对 `registry.npmjs.org` 真对 `evil.example` 假；④大小写：host `Registry.NPMJS.ORG` 命中缺省表。

- [ ] **Step 2: 跑测试确认失败**——`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/security/net-rules.test.js`，Expected: FAIL（TS2305 模块不存在）

- [ ] **Step 3: 最小实现**——文件头注释承载业务规则（规则三形语义 + loopback 显式 allowlist 是复核⑦裁定非恒放行 + 缺省注册表保守集口径）；纯函数零 process 直读（对齐 resolveShellFor 形态律）

- [ ] **Step 4: 跑测试确认通过**——Expected: PASS

- [ ] **Step 5: 提交**——`git add src/harness/security/net-rules.ts src/harness/security/net-rules.test.ts && git commit -m "feat(security): 域名规则纯函数单点——normalizeHost/matchDomainRule/hostAllowed（隔离路线 3）"`

---

### Task 2: 过滤代理 `net-proxy.ts`

**Files:**
- Create: `src/harness/security/net-proxy.ts`
- Test: `src/harness/security/net-proxy.test.ts`

**Interfaces:**
- Consumes: Task 1 `hostAllowed`/`normalizeHost`/`LOOPBACK_HOSTS`
- Produces: `startNetProxy(opts: { hosts: () => readonly string[] }): Promise<{ port: number; close(): Promise<void> }>`——`hosts` 为**回调现场求值**（landlockWritableRoots 同款纪律：授权即时生效无需重启）；`PORT` 恒 `listen(0,'127.0.0.1')`

行为契约：
- **CONNECT**（`server.on('connect')`）：authority 段取 `host:port` → `normalizeHost` → `hostAllowed(hosts())` 真：`net.connect(target)` 建洞、回应 `HTTP/1.1 200 Connection Established`、双向 pipe、任一侧 error/close 即双清；假：写回 `HTTP/1.1 403 Forbidden` + `Content-Type: application/json` + body `{"error":"net-proxy: destination host is not allowed","host":"<host>","hint":"add it to permissions additionalHosts (project/global settings) and start a new session, or grant at runtime via /add-host <host>"}` 后毁 socket——英文单语可读 reason 入观察（§5.1 可升级口径的代理侧承载）
- **明文 HTTP**（绝对 URI 形态）：URL 解析取 hostname → 判定同上；拒：`res` 403 同款 JSON；放：`http.request` 转发（透传 method/headers 去掉 hop-by-hop，pipe 响应）
- 相对 URI/无 Host 的坏请求：400 JSON（英文）

- [ ] **Step 1: 写失败测试**（镜像 `src/serve/config-handlers.model-test.test.ts:54-78` withProvider 骨架：`http.createServer` → `listen(0,'127.0.0.1')` → 真 fetch/真 socket 断言 → finally close；**端口纪律 port 0**）

用例组：①CONNECT 拒——对未列主机发 `CONNECT evil.example:443`（客户端用 `http.request({method:'CONNECT'})`），断言响应 403 且 body JSON 含 `error`/`host`/`hint` 三键；②CONNECT 放——hosts 回调含 `127.0.0.1`，CONNECT 到测试内自起的目标 server（先例 providers.test.ts「先起后关必闭端口」技法），断言 200 且洞可达（向洞写一段 HTTP 请求收到目标响应）；③明文 HTTP 拒/放——proxy 正向请求 `http://127.0.0.1:<target>/path`（绝对 URI 形态），拒则 403 JSON、放则透传目标响应体；④规则现场求值——起代理时 hosts 返回空 → CONNECT 拒 → 变更回调底层数组加域名 → 同主机 CONNECT 放（无重启）；⑤通配——hosts 含 `*.github.com` → `a.github.com` 放、`github.com` 拒；⑥loopback 缺省——hosts 回调拼 `LOOPBACK_HOSTS` 后 `localhost:PORT` 可达；⑦坏请求 400。

- [ ] **Step 2: 跑测试确认失败**——Expected: FAIL（TS2305）

- [ ] **Step 3: 最小实现**——文件头注释：opt-in 闸在调用方（Task 6 装配），本模块只做过滤与转发；advisory 口径（可绕性如实标注，指向 §5.5）；`server.on('error')` 挂监听防宿主崩（execBackground stdin EPIPE belt 同款先例）

- [ ] **Step 4: 跑测试确认通过**——Expected: PASS（7 组全绿）

- [ ] **Step 5: 提交**——`git add src/harness/security/net-proxy.ts src/harness/security/net-proxy.test.ts && git commit -m "feat(security): 本地过滤代理——CONNECT/明文按主机名判 + 403 可读 hint + 规则现场求值（隔离路线 3）"`

---

### Task 3: Seatbelt 模块 `seatbelt.ts`

**Files:**
- Create: `src/harness/security/seatbelt.ts`
- Test: `src/harness/security/seatbelt.test.ts`

**Interfaces:**
- Consumes: `sandboxEnabled` from `./landlock`（**单向依赖 seatbelt→landlock**，零环——landlock 不 import seatbelt）
- Produces: `seatbeltUsable(): Promise<boolean>`（darwin 且 `/usr/bin/sandbox-exec` 在场；**探测缓存 landlock 同款契约**：成功 Promise 常驻固化、失败不缓存可重探、`resetSeatbeltProbe()` 测试复位、`configureSeatbeltExists(fn)` 测试注入口——mirror landlock.ts:35-63）；`seatbeltProfile(writableRoots: readonly string[], proxyPort: number | null): string`（**纯函数**，跨平台可断言）；`seatbeltWrap(writableRoots: string[], proxyPort: number | null): Promise<Wrap | null>`（`Wrap = { file: string; args: string[] }` 结构同 landlock）

profile 语义（生成文本逐段断言）：`(version 1)` + `(allow default)` + `(deny network*)` + `(allow network-outbound (to ip * 127.0.0.1 <port>))` + `(allow network-outbound (to ip * ::1 <port>))`（proxyPort null 时两行 network-outbound 缺席——纯文件围栏形态）+ `(deny file-write*)` + 每可写根一行 `(allow file-write* (subpath "<root>"))` + `(allow file-write* (subpath "/dev/null"))`。`deny` 类 + 范围化 `allow` 覆写是 Chromium 系 profile 标准形（deny 类内 scoped allow 生效）。

- [ ] **Step 1: 写失败测试**：①profile 含 `deny network*`；proxyPort 给定时含两行 `network-outbound ... 127.0.0.1 <p>`/`::1 <p>`，null 时不含 `network-outbound`；②profile 含 `deny file-write*` 且每个可写根都有对应 `subpath "<root>"` 行、含 `/dev/null`；③`seatbeltWrap`：非 darwin（`configureSeatbeltExists` 注入 platform 恒 linux 形态——实现若用 process.platform 判定则注入缝以 `seatbeltUsable` 内部 platform 参数承载，测试经 exists/configure 注入）→ null；darwin+exists 真 → `{ file: '/usr/bin/sandbox-exec', args: ['-p', profile] }`（argv 接缝 `[-p, profile]` 与 `--` 的相容性属 macOS 眼验项——报告与 PLATFORM.md 登记，不在本测断言范围）；根全不存在 → null（landlock :88-89 同款空根防线）；`SUNSHINEX_SANDBOX=off` → null；④探测缓存：成功固化（第二次不再调 exists——计数器断言）、失败可重探、`resetSeatbeltProbe` 复位。

- [ ] **Step 2: 跑测试确认失败**——Expected: FAIL（TS2305）

- [ ] **Step 3: 最小实现**——文件头注释：seatbelt 接缝单点（spec 路线 2）；门复用 `SUNSHINEX_SANDBOX`（经 landlock 的 sandboxEnabled，单向 import）；「darwin 真机不可得——profile 文本为契约，激活相容性（含 `--` 与 deny/allow 语义）归 macOS 眼验项」如实登记；`--` 不适配时的 argv 修正留眼验后（本计划不预设）

- [ ] **Step 4: 跑测试确认通过**；**Step 5: 提交**——`git add ... && git commit -m "feat(security): Seatbelt 接缝单点——profile 生成纯函数 + 探测缓存 + wrap（隔离路线 2）"`

---

### Task 4: `resolveIsolation` 迁 sandbox.ts + 'seatbelt' 态

**Files:**
- Modify: `src/harness/security/landlock.ts`（删 resolveIsolation :96-106，其余不动）
- Modify: `src/harness/security/sandbox.ts`（文件尾新增 resolveIsolation，detectWindowsContainerHint 邻位）
- Modify: `src/cli/commands/selfcheck.ts:9`（import 改自 `../../harness/security/sandbox`）
- Modify: `src/harness/security/landlock.test.ts`（isolation 相关用例迁移/改 import——读该文件定位 resolveIsolation 用例块整体搬至新 `src/harness/security/sandbox.isolation.test.ts` 或并入既有 sandbox 测试文件，二选一以「既有用例逐字保留 + 新 seatbelt 用例追加」为准）
- Test: 上述测试文件 + 追加 seatbelt 态用例

**Interfaces:**
- Produces: `resolveIsolation(): Promise<'landlock' | 'seatbelt' | 'container' | 'host'>`——`SUNSHINEX_ISOLATION` 显式声明联合同步加 `'seatbelt'`；auto 序 = landlock usable → seatbelt usable → `/.dockerenv` → host（§5.5 分级的探测承载）；实现 imports `{ usable } from './landlock'` + `{ seatbeltUsable } from './seatbelt'`（sandbox→双向安全，零环）

- [ ] **Step 1: 写失败测试**——新/迁用例追加：①`SUNSHINEX_ISOLATION='seatbelt'` → `'seatbelt'`；②darwin+exists 真（经 seatbelt 注入缝）+ landlock 不可用 → `'seatbelt'`；③既有 landlock/container/host 三态用例全绿（迁移后）；④selfcheck 行对四态格式兼容（`isolation : seatbelt` 不破坏既有 indexOf 断言）
- [ ] **Step 2: 确认失败**；**Step 3: 实现**（迁移 + 扩态，landlock.ts 删函数留 export 面零残渣——grep 确认无残留引用）；**Step 4: 全绿**（含 selfcheck.test.ts 回归）；**Step 5: 提交**——`git commit -m "feat(security): resolveIsolation 迁 sandbox 增 seatbelt 态——平台判别收敛 §13 单点（隔离路线 2）"`

---

### Task 5: settings 面——`networkPolicy` 平面键 + `permissions.additionalHosts`

**Files:**
- Modify: `src/config/settings.ts:19-79`（SEMANTIC_KEYS 加 `networkPolicy: 'SUNSHINEX_NETWORK_POLICY'`）
- Modify: `src/config/settings.test.ts:287-299`（钉子 42→43）
- Modify: `docs/MANUAL.md`（settings 模板表加行——读文件定位语义键模板段）
- Modify: `src/config/permissions.ts`（`PermissionsConfig` + `EMPTY` + `readLevel` strArr + `loadPermissions` 合并，四点加 `additionalHosts: string[]`）
- Modify: `src/config/settings.permissions.test.ts`（additionalHosts 结构化用例追加：两级合并去重 + 坏形状 warning）
- Test: 上述测试文件

**Interfaces:**
- Produces: 槽 `SUNSHINEX_NETWORK_POLICY`（值 `'on'` 启用，其余含缺席=关——**opt-in 红线**）；`PermissionsConfig.additionalHosts: string[]`；消费 reader 在 Task 6 落地（本任务只落配置面）

- [ ] **Step 1: 写失败测试**——settings.test.ts 钉子改 43 并加 `networkPolicy` 槽名断言；settings.permissions.test.ts 追加：①两级 settings 各带 additionalHosts → loadPermissions 去重合并；②`additionalHosts: "not-array"` → warning 且回空数组（strArr 既有告警机制带上新名）；③`SEMANTIC_KEYS['permissions']` 仍不存在（结构化键不进平面表——负向形态约束保持）
- [ ] **Step 2: 确认失败**；**Step 3: 实现**（七点接线照 A 路清单：表行/钉子/MANUAL.md/permissions.ts 四点/结构化测试；daemon/CLI 面自动生效零改动）；**Step 4: 全绿**（settings 全族测试 + build）；**Step 5: 提交**——`git commit -m "feat(security): networkPolicy 语义键 + permissions.additionalHosts 配置面（隔离路线 3）"`

---

### Task 6: 链集成——代理注入单点 + additionalHosts 链面 + 装配/生命周期

**Files:**
- Modify: `src/harness/security/net-rules.ts`（如需 `sshProxyCommand` helper 纯函数则落此或 sandbox.ts——二选一以「域名域规则归 net-rules、平台/进程探测归 sandbox.ts」划界；建议落 sandbox.ts：`sshProxyHelper(platform, env, exists): { command: string } | null`——探测序 Git Bash `connect.exe`（PATH 上 mingw64/bin）→ POSIX `nc`）
- Modify: `src/harness/security/chain.ts`（execEnvLocal 尾部合并代理变量；`additionalHosts` 链面照 additionalDirs 全链模板：字段+setter+`addAdditionalHost`+克隆族抄写（:450 邻位）+只读视图 getter；`networkProxyPort` 字段+setter+克隆抄写）
- Modify: `src/harness/index.ts`（装配：policy on 且非远程 → `void startNetProxy({ hosts: () => this.safety.defaultNetHostsView() })` → `setNetworkProxyPort(port)`；Harness `dispose()` 关代理）
- Modify: 会话收口挂 dispose（实现步骤先 grep SessionRuntime 收口路径——close/archive/destroy；命中即挂，**全无则如实登记进程级绑定并在 PLATFORM.md 注明**，不臆造收口点）
- Test: `src/harness/security/chain.test.ts`（追加）+ `src/harness/security/net-policy.test.ts`（新，本任务先落 env 注入断言组，Task 9 扩对抗组）

**Interfaces:**
- Consumes: Task 1/2/5 全部产物 + 一期 `execEnvLocal`（chain.ts:490-498）
- Produces: `execEnvLocal` 在 policy on + 代理端口在座时合并注入 `HTTP_PROXY/HTTPS_PROXY/http_proxy/https_proxy = http://127.0.0.1:<port>`、`NO_PROXY/no_proxy = ''`（**显式清空防继承绕过**）、`ALL_PROXY/all_proxy` 同 URL 覆盖（防 socks 绕行）；`sshProxyHelper` 命中且 `process.env.GIT_SSH_COMMAND` 未设时注入 `GIT_SSH_COMMAND = ssh -o ProxyCommand=<helper 形态>`（**用户已设即尊重**）；`defaultNetHostsView(): readonly string[]`（`[...LOOPBACK_HOSTS, ...DEFAULT_ALLOWED_HOSTS, ...additionalHosts]`）

- [ ] **Step 1: 写失败测试**（chain.test.ts 形态：真 ProcessSandbox + 真 `node -e` 子进程；net-policy.test.ts 镜像 sandbox.test.ts:356-371 execBackground 形态）：①policy off（缺省）→ 子进程不见任何代理变量（**opt-in 红线锚**）；②policy on + setNetworkProxyPort → 前台 run 子进程见 `HTTP_PROXY=http://127.0.0.1:<p>` 且 `NO_PROXY=''`；③继承中和：`process.env.ALL_PROXY='socks5://x'` 预设 → 子进程见覆盖值非 socks；④full-access 豁免：policy on + full-access → 无代理变量（一期红线延续锚）；⑤GIT_SSH_COMMAND：未设+helper 命中（exists 注入）→ 见注入；已设 → 原值保持；⑥additionalHosts 链面：setAdditionalHosts/addAdditionalHost → defaultNetHostsView 含之；克隆族（withRoot）携带
- [ ] **Step 2: 确认失败**；**Step 3: 实现**（注入合并放 execEnvLocal 尾部——`childEnvOf(process.env)` 之后覆写，三链自动携带零消费方改动；装配序照 index.ts:349-362 先例；dispose 挂接按上面 bounded 步骤）；**Step 4: 全绿**（chain/net-policy 测试 + build）；**Step 5: 提交**——`git commit -m "feat(security): 网络策略链集成——代理变量注入单点 + additionalHosts 链面 + 装配与收口（隔离路线 3）"`

---

### Task 7: selfcheck `net-policy :` 姿态行（§5.5 强制力上屏）

**Files:**
- Modify: `src/cli/commands/selfcheck.ts`（isolation/env-strip 行后追加）
- Test: `src/cli/commands/selfcheck.test.ts`（回归零破坏 + 新行断言）

行为：`net-policy : off`（缺省）| `on (advisory)`（非 darwin-seatbelt）| `on (enforced: seatbelt)`（darwin 且 seatbeltUsable）——行格式英文单语模板；追加行不动既有行（Task 5 一期先例：条件/追加行零锚破坏）。

- [ ] Steps：失败测试（off 断言 + darwin 注入断言）→ 实现（读槽 + `seatbeltUsable` + 平台判定）→ 全绿（selfcheck.test + build）→ 提交 `feat(security): selfcheck 网络策略姿态行——advisory/enforced 如实分级（隔离路线 3 §5.5）`

---

### Task 8: GUI 面——SettingsForm 开关 + PermissionsPane additionalHosts 组

**Files:**
- Modify: `gui/src/settings/SettingsForm.tsx`（SETTINGS_PANES + SELECT_DEFAULT_VALUES 加 `networkPolicy: 'off'` + on/off select——:200-217/:222-224 先例形态）
- Modify: `gui/src/settings/PermissionsPane.tsx`（第四组接线——B 路 16 点清单的 GUI 侧五点：PERM_LISTS/permListLabel/permListTip/draftWarn 分支（域名串不走 ruleWarnKind 路径告警，placeholder 文案「example.com 或 *.example.com」）/DirPicker 不适用）
- Modify: `gui/src/connection-types.ts`（`PermissionsBlocks` + `PermissionOpInput.list` 联合加 `additionalHosts`——:503-507/:1012）
- Modify: `src/serve/config-handlers.ts`（:662-666 list 守卫加名+错误文案、:111-117/:148 merged 合并加段）
- Modify: `src/catalog/permissions.ts`（:37 EMPTY、:64 PermissionList、:52-60 merged 合并；mutatePermission 参数化复用零改动）
- Test: GUI vitest 直跑 + daemon settings 族测试（config-handlers/catalog 既有测试回归）

- [ ] Steps：实现（无新测试文件——面板交互面，权威判定在 Task 6 链侧）→ `pnpm gui:build` 零报错 → GUI vitest 直跑绿（注意：官方 `pnpm --dir gui run test` 入口依赖 typecheck，SettingsShell 预存损坏期间用 `npx vitest run` 直跑）→ daemon 全量串行绿 → 提交 `feat(gui): 网络策略开关与 additionalHosts 面板组（隔离路线 3）`

---

### Task 9: 对抗回归集 `net-policy.test.ts` 扩组

**Files:**
- Modify: `src/harness/security/net-policy.test.ts`（Task 6 已建，扩对抗组）
- Test: 同文件

用例组（spec §6 验收口径「对抗夹具断言被拦或升级」的 phase-2 切片）：
- [ ] ①代理拒矩阵：未列主机 CONNECT/明文双形态 403 + hint 三键（Task 2 用例回归汇总至此命名）——**绕过面如实断言**：`--noproxy`/原生 socket 直连在 host 平台**不被拦**（advisory 语义的行为锚——测试注释明写「此即 §5.5 advisory 的诚实含义，内核拦绕过=macOS Seatbelt 档」）
- [ ] ②注入中和矩阵：继承 `HTTP_PROXY/HTTPS_PROXY/ALL_PROXY/NO_PROXY` 全套预设 → 子进程所见全为注入值（继承绕行零余量）；凭据形态变量（`*_PROXY` 不属凭据形——正向断言代理 URL 值不被 childEnvOf 误剥）
- [ ] ③授权闭环：settings additionalHosts → hosts 视图含 → CONNECT 放（配 upsert 场景）
- [ ] ④ssh helper 纯函数：win32 connect.exe 命中/未命中、posix nc 命中/未命中、用户已设 GIT_SSH_COMMAND → null
- [ ] ⑤Seatbelt profile 对抗断言（纯文本）：deny network* 在场、非代理端口无 network-outbound 放行行、可写根逐根在册
- [ ] 实现前先写测试（RED）→ 全绿 → 提交 `test(security): 网络策略对抗回归集——拒矩阵/中和矩阵/授权闭环/辅助探测（隔离路线 3 验收）`

---

### Task 10: 簿记 + 全量门

**Files:**
- Modify: `AGENTS.md`（§15 锚点行：net-rules/net-proxy/seatbelt/net-policy 测试锚；§13 平台登记：seatbelt 模块 darwin 自包含、代理 127.0.0.1:0 纪律、ssh helper 探测）
- Modify: `docs/PLATFORM.md`（网络策略 opt-in/advisory 分级/Seatbelt enforced 档/ssh ProxyCommand 探测与回退——复核⑦「细节归 PLATFORM.md」的落点）
- Modify: `docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md`（状态行：路线 1/4/5 一期已落地 + 路线 2/3 二期已落地 + 残留 roadmap：Windows AppContainer、Linux 内核段、env passthrough settings 键）

- [ ] 四门串行全绿（build/test/arch-check/selfcheck；selfcheck 应见 `net-policy : off`）→ 提交 `docs(security): 执行隔离二期簿记——§15/§13/PLATFORM/spec 状态`

---

## 验收口径（spec §6 验收 + §3 复核⑦）

- **opt-in 红线**：Task 6 用例①（off 时零代理变量）——存量用户零影响
- **可读可升级**：403 JSON 三键（error/host/hint）+ `/add-host` 运行期授权即时生效（Task 2 用例④）
- **full-access 零削弱延续**：Task 6 用例④
- **强制力如实**：selfcheck `net-policy :` 三态行 + 对抗组①的 advisory 行为锚
- **macOS 眼验项登记**（真机不可得，PLATFORM.md/报告承载）：sandbox-exec `--` 相容性、deny/allow 覆写语义、ssh helper 注入实测
