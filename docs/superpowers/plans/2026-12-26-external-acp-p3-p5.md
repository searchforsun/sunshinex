# 外置智能体 ACP 剩余能力（P3 预置 / P4 控制面 / P5 Registry）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成 external-acp spec 的剩余三期：P3 = 13 家 ACP 预置 + `ExternalAgentPreset.env` + probe env 注入；P4 = runner `openSession` + serve `/session/:id/external-sessions*` 端点 + GUI 子智能体卡控制条/新建外部会话/设置页默认值字段/快速添加去自动 `-2`；P5 = ACP Registry 安装器（fetch → npx/uvx/binary+sha256 → 安装目录）+ `externalAgents[].registry` 字段 + GUI「从 ACP Registry 添加」。

**Architecture:** P3 全部落 config/probe/GUI 呈现层（runner 零改动）；P4 在已会话化的 runner 上补 `openSession` 单入口，serve 薄封装（prompt 复用 `runner.run` 的隐式续轮），GUI 经 connection-api 两方法消费；P5 新 `config/acp-registry.ts`（fetch 可注入、sha256 校验、装 `<dataDir>/external-agents/<id>/<version>/`）+ `registry` 设置字段三面（parse/catalog/CLI/GUI）+ daemon 侧 registry 列表/安装端点。

**Tech Stack:** 既有栈（TypeScript strict CommonJS、node:test、React 18 + vitest）；新零依赖（fetch 用 node:22 内置全局；sha256 用 node:crypto）。

**Spec:** `docs/superpowers/specs/2026-12-25-external-acp-sessions-design.md`（§2.1 快速添加、§4.2 预置表、§10 GUI/serve、§11.2-5 Registry 安装器、§12 分期表 P3–P5 行）

## Global Constraints

- **在 worktree `D:\MyWorkStation\Java\program\sunshinex\.worktrees\external-acp-p3-p5`（分支 feat/external-acp-p3-p5）内工作**；dev1 属并行会话，绝不触碰。
- **工作树可能有并行会话未提交改动**：每任务只 `git add` 本任务 Files 列出的文件；提交前 `git diff --cached --stat` 核对。
- TypeScript strict（noUnusedLocals/noUnusedParameters 开）；测试与被测同目录 `*.test.ts`；提示词/链面恒英文单语；外观面 `t(en, zh)`。
- 平台：路径 `path.join/resolve`；子进程只经 ProcessSandbox；**loginHint 流入 EXTERNAL 错误（写链面）→ 恒英文**。
- 一切随机 id 走 `src/ids.ts`；GUI label 生成 `ext-<specId>-<n>` 用确定性计数（扫描既有键），不用随机。
- 主仓测试命令（worktree 根执行）：`pnpm build && node --test --require <worktree 绝对路径>/scripts/test-env.cjs dist/<path>.test.js`；GUI 测试：`cd gui && npx vitest run <file>`。
- 收尾门禁：`pnpm test && pnpm selfcheck && pnpm arch-check` 全绿（worktree 内跑）；GUI 全量 vitest。
- 提交信息中文 conventional，每任务收尾提交一次。

## 文件结构（本计划新增/修改总览）

```text
src/config/external-agents.ts        # P3-1 preset env 字段+合并+13 家预置；P5 registry 字段解析
src/config/external-agent-probe.ts   # P3-2 acp 握手 env 注入
src/config/acp-registry.ts           # P5-10 新：registry fetch/parse/install（fetch/sha256 可注入）
src/catalog/external-agents.ts       # P5-11 patch 加 registry
src/cli/commands/external-agents.ts  # P5-11 spec-file registry 键
src/harness/external-agents/runner.ts           # P4-4 openSession
src/harness/external-agents/runner.open.test.ts # P4-4 新
src/serve/session-handlers.external-sessions.ts # P4-5 新
src/serve/daemon.ts                  # P4-5 两路由 + registry 两路由(P5-12)
src/serve/daemon.external-sessions.test.ts      # P4-5 新
gui/src/ext-agent-logos.ts           # P3-3 预置对位扩展（args 特征匹配）+ 13 家
gui/src/settings/ExternalAgentsPane.tsx  # P3-3 快速添加行 20 预置；P4-9 默认值字段/去 -2；P5-12 Registry 入口
gui/src/connection-types.ts / connection-api.ts # P4-6 externalSessionsList/Op + registry 类型
gui/src/tabs/InsightTabs.tsx         # P4-7 子智能体卡控制条
gui/src/settings/...tests / gui/src/tabs/...tests  # 各任务
docs/REPO-MAP.md MANUAL.md           # P5-13 同步
```

---

## Phase P3

### Task 1: `ExternalAgentPreset.env` + 预置 env 合并 + 13 家 ACP 预置

**Files:**
- Modify: `src/config/external-agents.ts`
- Test: `src/config/external-agents.test.ts`

**Interfaces:**
- Produces: `ExternalAgentPreset.env?: Record<string, string>`；`EXTERNAL_AGENT_PRESETS` 20 家（原 7 + 新 13）；env 合并语义 = preset 键为缺省、entry 键逐键覆盖（解析产物 entry.env 即合并结果，`~`/`$ENV:` 展开仍延迟 spawn 面）；`GET /settings` presets 行自动带 env。

13 家预置（command 全部 `'npx'`，args 首元素 `'-y'`；版本钉 2026-12-25 Registry 快照；loginHint 除已知两家外恒 `'sign in on first run (follow the CLI prompt)'`）：

| preset | name | args（`'-y'` 之后） | env |
|---|---|---|---|
| `claude-acp` | Claude ACP | `['@agentclientprotocol/claude-agent-acp@0.119.2']` | `{'CLAUDE_AGENT_ACP_EXPERIMENTAL_V2':'0'}` |
| `codex-acp` | Codex ACP | `['@agentclientprotocol/codex-acp@2.18.0']` | — |
| `gemini` | Gemini CLI | `['@google/gemini-cli@0.74.1','--acp']` | — |
| `copilot` | GitHub Copilot | `['@github/copilot@1.0.129','--acp']` | — |
| `qwen-code` | Qwen Code | `['@qwen-code/qwen-code@0.31.1','--acp']` | — |
| `kimi-code` | Kimi Code | `['@moonshotai/kimi-code@2.11.0','acp']` | — |
| `cline` | Cline | `['cline@3.0.77','--acp']` | — |
| `auggie` | Auggie | `['@augmentcode/auggie@1.3.1','--acp']` | `{'AUGMENT_DISABLE_AUTO_UPDATE':'1'}` |
| `droid` | Droid | `['droid@1.42.0','exec','--output-format','acp-daemon']` | `{'DROID_DISABLE_AUTO_UPDATE':'true','FACTORY_DROID_AUTO_UPDATE_ENABLED':'false'}` |
| `kilo` | Kilo Code | `['@kilocode/cli@7.8.32','acp']` | — |
| `qoder` | Qoder | `['@qoder-ai/qodercli@1.2.5','--acp']` | — |
| `pi-acp` | Pi ACP | `['pi-acp@0.36.0']` | — |
| `minimax-code` | MiniMax Code | `['@minimax-ai/code-acp@0.9.2','acp']` | — |

`claude-acp` loginHint `'claude auth login'`、`codex-acp` loginHint `'codex login'`，其余用通用提示。

- [ ] **Step 1: 失败测试**（追加 `src/config/external-agents.test.ts`）：
  ① `EXTERNAL_AGENT_PRESETS` 键集 = 原 7 + 上表 13（20 家逐一在表）；
  ② preset env 合并：`parseExternalAgentsAll([{id:'cc', preset:'claude-acp', env:{'CLAUDE_AGENT_ACP_EXPERIMENTAL_V2':'1', EXTRA:'x'}}])` → entries[0].env = `{'CLAUDE_AGENT_ACP_EXPERIMENTAL_V2':'1', EXTRA:'x'}`（entry 逐键覆盖 preset、preset 其余键保留——再配一个带两 env 键的 preset 用例验证保留侧）；
  ③ 无 preset env 的条目 env 行为不变（opencode 无 env → undefined）；
  ④ 13 家各自 args/dialect/transports='acp' 抽查（claude-acp/kimi-code/droid/kilo/minimax-code）。
- [ ] **Step 2: 跑测失败** → **Step 3: 实现**（preset 接口 + 表 + 合并逻辑：`const mergedEnv = preset?.env !== undefined || rawEnv !== undefined ? {...(preset?.env ?? {}), ...(entryEnvParsed ?? {})} : undefined`，空对象归缺席）→ **Step 4: 跑测通过 + 回归**（`dist/config/external-agents.test.js`、`dist/cli/commands/external-agents.test.js`、`dist/serve/daemon.external-agents.test.js`——daemon 测试 `presets.length === 7` 断言改 20）→ **Step 5: Commit** `feat(external-acp): 13 家 ACP 预置 + preset env 缺省/逐键合并(P3)`

### Task 2: probe env 注入

**Files:**
- Modify: `src/config/external-agent-probe.ts`
- Test: `src/config/external-agent-probe.test.ts`（若无则新建；daemon.external-agents.test.ts 既有 probe 用例回归）

**Interfaces:**
- Produces: `probeAcpHandshake` 的 `execInteractive` 注入 `expandExternalAgentEnv(entry.env)`（有 env 才传键）；`probeExternalAgent` 入参类型已含 env（`Pick<..., 'env'>` 扩入）。

- [ ] **Step 1: 失败测试**：fake sandbox（execInteractive 捕获 opts.env）+ entry `{transport:'acp', env:{K:'v'}}` → probe ok 且 sb.envs[0] deepEqual `{K:'v'}`；env 缺席 → opts 无 env 键。
- [ ] **Step 2: 失败** → **Step 3: 实现**（import `expandExternalAgentEnv`；spawned 调用处条件注入）→ **Step 4: 通过 + daemon probe 回归** → **Step 5: Commit** `feat(external-acp): probe 注入条目 env(展开后)——带 env 预置验真实启动环境(P3)`

### Task 3: GUI 预置对位扩展 + 快速添加行 20 家

**Files:**
- Modify: `gui/src/ext-agent-logos.ts`、`gui/src/settings/ExternalAgentsPane.tsx`（快速添加行数据源）
- Test: `gui/src/ext-agent-logos.test.ts`（新建或既有）、`gui/src/settings/__tests__/`（快速添加行渲染既有用例所在文件）

**Interfaces:**
- Produces: `presetIdOfEntry(e: { command; args? }): string | undefined`——先按 command 精确对位（7 家），command='npx' 时按 args 特征对位（`args?.[0]` 精确等于 13 家的包@版本串）；`presetLogoOfEntry` / AgentLogo 路由改走 entry 对位；快速添加行渲染 server `presets` 全 20 家（logo 缺失 → lucide Bot + name，title=登录提示）。
- 背景：13 家全走 `command:'npx'`，command→preset 一对多失效——对位必须进 args。

- [ ] **Step 1: 失败测试**：`presetIdOfEntry({command:'npx', args:['-y','@agentclientprotocol/claude-agent-acp@0.119.2']})==='claude-acp'`；codex-acp/droid 同理；`{command:'claude'}`→`'claude-code'`；未知 args→undefined；自定义 npx 条目（版本不同）→undefined（Bot 兜底）。快速添加行：mock settings 返回 20 presets → 行内渲染 20 个按钮，无 logo 预置显 Bot 图标+name。
- [ ] **Step 2-4: 红→实现→绿**（GUI 测试命令 `cd gui && npx vitest run <file>`；AgentLogo/mention 面既有用例回归）→ **Step 5: Commit** `feat(external-acp): GUI 预置对位进 args 特征+快速添加行 20 家(无 logo 预置 Bot 兜底)(P3)`

---

## Phase P4

### Task 4: runner `openSession`

**Files:**
- Modify: `src/harness/external-agents/runner.ts`
- Test: `src/harness/external-agents/runner.open.test.ts`（新建；夹具复用 runner.sessions.test.ts 的 wire/makeRunner 形态）

**Interfaces:**
- Produces: `openSession(req: { id: string; label: string; cwd?: string; sessionOptions?: ExternalSessionOptions | null; pinned?: boolean; settle?: (cwd: string) => string | undefined }): Promise<Result<ExternalSessionView>>`——语义 = runAcp 的「建会话不 prompt」：sweep → 隐式 label 查找（命中同档案存活会话→幂等返回 view；跨档案→INVALID_ARG `label "X" is bound to...`）→ admitNewSession → create + start（raceStart 同款 deadline/abort 竞速可后补：open 无 signal/deadline 入参，直接 start，dead-reopen 分支同 runAcp）→ sessions.set + rememberResumeSession → pinned/settle 记账 → view。
- sessionOptions 在 start 后 apply（configure；失败 cleanup + INVALID_ARG/EXTERNAL 透传）。

- [ ] **Step 1: 失败测试**：open→view ready/sessionId/catalog；同 label 二次 open→幂等同 sessionId；跨档案→INVALID_ARG；未知 id→EXTERNAL unknown；满帽（maxSessions:1+unpinned 占位）→EXTERNAL limit；sessionOptions 应用（set_mode 帧出现）。
- [ ] **Step 2-4: 红→实现→绿**（回归 runner.acp/sessions/test 三件）→ **Step 5: Commit** `feat(external-acp): runner openSession(建会话不 prompt,幂等/跨档案/帽准入)(P4)`

### Task 5: serve 端点 + daemon 路由

**Files:**
- Create: `src/serve/session-handlers.external-sessions.ts`
- Modify: `src/serve/daemon.ts`（路由表两行 + handler 接线）
- Test: `src/serve/daemon.external-sessions.test.ts`（新建；夹具沿 daemon.external-agents.test.ts 的 withDaemon）

**Interfaces:**
- Produces:
  - `GET /session/:id/external-sessions` → `{ sessions: ExternalSessionView[] }`（`runner.listSessions()`）。
  - `POST /session/:id/external-sessions/op` body `{ action, key?, specId?, prompt?, sessionOptions?, set?, approval? }`：
    - `open`：label = `ext-${specId}-${n}`（n=该 specId 既有键后缀计数+1，键扫描 runner.listSessions()）→ `openSession`；prompt 在场再 `void runner.run({ id: specId, label, prompt, deadlineAt: now+EXTERNAL_AGENT_DEFAULT_DEADLINE_MS, onEvent: (e)=>session.pump(e) })`（不 await）；返回 view。
    - `prompt`：`{key, prompt}` → 查 view 取 specId → `void runner.run({ id: specId, label: key, prompt, ...同上 })`；返回 `{ started: true, key }`。
    - `set`/`cancel`/`close`/`reopen`：`runner.control({ target: key, action, set, approval })` → view。
  - 错误：会话不存在 404；action 非法/控制面 INVALID_* → 400 `{ error }`；EXTERNAL → 409 `{ error }`。
- Handler 依赖注入形态沿 session-handlers 既有模式（io 对象带 sessionFor/pump 取面）。

- [ ] **Step 1: 失败测试**（daemon 级）：GET 空列表；open（fake backend wire 同 runner.sessions 形态）→ 200 view + GET 见行；prompt → 200 + 事件到 session pump（fake model 无关——runner 事件直接 pump）；set mode → catalog 变；close → state dead；坏 action 400；未知会话 404。
- [ ] **Step 2-4: 红→实现→绿** → **Step 5: Commit** `feat(external-acp): serve external-sessions 列表/op 端点(open/prompt/set/cancel/close/reopen)(P4)`

### Task 6: GUI connection 类型/方法

**Files:**
- Modify: `gui/src/connection-types.ts`、`gui/src/connection-api.ts`
- Test: `gui/src/connection.test.ts`（追加两方法回执形态用例，沿既有 ⑤/⑤d 风格）

**Interfaces:**
- Produces: `ExternalSessionView` 镜像类型（key/specId/state/sessionId?/approval/catalog/capabilities/startedAt/lastActivityAt/pinned/worktreeKept?）；`conn.externalSessionsList(sessionId)` / `conn.externalSessionOp(sessionId, body)`。

- [ ] Steps：失败测试（沿既有 connection.test 夹具加两路由回执）→ 实现 → 绿 → Commit `feat(external-acp): GUI connection external-sessions 两方法(P4)`

### Task 7: 子智能体卡控制条

**Files:**
- Modify: `gui/src/tabs/InsightTabs.tsx`（external 行控制条）
- Test: `gui/src/tabs/insight-external-controls.test.tsx`（新建）

**Interfaces:**
- Produces: `r.kind==='subagent' && r.externalAgent` 行追加控制条：状态点（state 映射色）、mode 下拉（catalog.modes.availableModes，缺省隐藏）、model 下拉（catalog.configOptions category==='model' 的 options，缺省隐藏）、Stop（cancel）。动作经 `conn.externalSessionOp(sessionId, {action:'set'|'cancel', ...})`；在途 loading 沿 loading-feedback 纪律（原地旋转+禁连点）；完成/失败 toast 沿页面既有错误呈现。
- 数据面：控制条需要 view（catalog/state）——InsightTabs 行数据无 view；经 conn.externalSessionsList 拉取并以 key=label 匹配（活动行懒拉，行 hover/展开时一次，缓存与分支懒加载同纪律；失败空串负缓存）。

- [ ] Steps：失败测试（mock conn：行渲染控制条/动作发正确 op/loading 态/无 catalog 时下拉隐藏）→ 实现 → 绿 + 既有 InsightTabs 用例回归 → Commit `feat(external-acp): 子智能体卡外置控制条(状态/mode/model/Stop)(P4)`

### Task 8: 「新建外部会话」入口 + 续轮

**Files:**
- Modify: `gui/src/tabs/InsightTabs.tsx`（页头「新建外部会话」按钮 + 弹窗）或独立小组件文件（如 `gui/src/tabs/new-external-session-dialog.tsx`）
- Test: 与 Task 7 同测试文件或新建

**Interfaces:**
- Produces: 入口（Agents 页头，外置条目非空才显示）→ 弹窗：档案下拉（externalAgentsList）+ 首条消息 textarea + 会话选项折叠（可选）；提交 → `externalSessionOp(sessionId, {action:'open', specId, prompt, sessionOptions?})` → 成功刷新列表并聚焦新行；`prompt` 动作亦从控制条暴露（「发消息」续轮入口，行内输入）——可并入 Task 7 控制条（追加输入行），或本任务一并实现。

- [ ] Steps：失败测试（弹窗渲染/提交发 open/成功刷新/档案空禁用）→ 实现 → 绿 → Commit `feat(external-acp): 新建外部会话入口+续轮 prompt(P4)`

### Task 9: 设置页默认值字段 + 快速添加去自动 `-2`

**Files:**
- Modify: `gui/src/settings/ExternalAgentsPane.tsx`
- Test: `gui/src/settings/__tests__/`（ExternalAgentsPane 既有测试文件扩展）

**Interfaces:**
- Produces: 编辑弹窗加 `model` / `mode` 可选字段 + `config` 简单键值行编辑（string|boolean）；op add/update 载荷带三键；**快速添加**：点已存在同 preset 条目的 logo → 不再 `nextId` 建 `-2`，改为打开该条目编辑弹窗（标题注明「变体请用添加变体」）；「添加变体」显式入口 = 编辑弹窗内按钮（预填 preset+后缀 id）。
- 依据 spec §2.1 + §4.1（GUI 措辞「档案 / 变体」）。

- [ ] Steps：失败测试（默认值字段编辑回写载荷；点已有 preset logo 开编辑不建新；添加变体按钮预填）→ 实现 → 绿 + 既有用例回归（quickAdd 相关断言按新行为改写）→ Commit `feat(external-acp): 设置页默认值三键+快速添加去自动 -2/显式变体(P4)`

---

## Phase P5

### Task 10: `AcpRegistrySource`（fetch/parse/install）

**Files:**
- Create: `src/config/acp-registry.ts`
- Test: `src/config/acp-registry.test.ts`

**Interfaces:**
- Produces:
  - `fetchRegistry(deps?: { fetch?: typeof fetch; timeoutMs?: number }): Promise<Result<AcpRegistryAgent[]>>`——GET `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`（默认 fetch；测试注入），5s 超时，宽容解析：顶层 `{ agents: [...] }`（形状坏 → EXTERNAL）；每 agent 净化 `{ id, name, version?, description?, install?: { command?, args?, ... } }`（以实际 JSON 字段为准——先真实 fetch 一次记录形态再钉解析，字段名以抓包为准，不得臆造）。
  - `installRegistryAgent(agent, deps: { dataDir; fetch?; now? }): Promise<Result<{ command; args; installDir? }>>`——npx 形（install.command 含 `npx`）→ 返回 `{ command:'npx', args:['-y', <pkg@ver>] }` 不落盘；uvx 同理；binary 形 → 下载到 `<dataDir>/external-agents/<id>/<version>/<file>` + sha256 校验（`node:crypto`，install 声明的 hash 不符 → EXTERNAL 'checksum mismatch' + 删残留）。
- Registry 实际形态未知 → **Step 0（探测）**：真实 fetch 一次保存样本到测试夹具（`src/config/acp-registry.fixture.json`），解析器以样本钉定；网络不可用则按 Orca 已知形态（id/name/version/installs）+ 宽容解析写用例并在报告标注待真机校准。

- [ ] **Step 0: 真实抓样** → **Step 1: 失败测试**（parse：样本钉形 + 坏形 EXTERNAL；npx install 返回；binary 下载+sha256 好/坏（注入 fetch 返回固定字节流）；超时 EXTERNAL）→ **Step 2-4: 红→实现→绿** → **Step 5: Commit** `feat(external-acp): AcpRegistrySource(fetch/宽容解析/npx-uvx/binary+sha256 安装)(P5)`

### Task 11: `externalAgents[].registry` 字段

**Files:**
- Modify: `src/config/external-agents.ts`（KNOWN_ENTRY_KEYS + registry 解析 `{id, version}` 双非空串）、`src/catalog/external-agents.ts`（patch）、`src/cli/commands/external-agents.ts`（SPEC_KEYS + 校验 + patchFromSpec）
- Test: 三处既有测试文件扩展

**Interfaces:**
- Produces: `ExternalAgentSpec.registry?: { id: string; version: string }`；写面校验 `registry must be an object with non-empty string id and version`。

- [ ] Steps：三面失败测试 → 实现 → 绿 → Commit `feat(external-acp): externalAgents[].registry 字段(解析/写面/CLI)(P5)`

### Task 12: daemon registry 列表/安装端点 + GUI「从 ACP Registry 添加」

**Files:**
- Modify: `src/serve/config-handlers.external-agents.ts`（`GET /settings/external-agents/registry` 列表 + op 扩 `'install-registry'`）、`src/serve/daemon.ts`（路由）、`gui/src/settings/ExternalAgentsPane.tsx` + connection-api/types
- Test: `src/serve/daemon.external-agents.test.ts` 扩（注入 fetch 的 registry）、GUI 测试

**Interfaces:**
- Produces: 列表端点（daemon 侧 fetchRegistry，注入 fetch 缝在 daemon 构造或 handler io——沿 configIo 模式加 `registryFetch?`）；`install-registry` op `{ registryId }` → fetchRegistry 找 agent → installRegistryAgent → `upsertExternalAgent(id=<registryId>, { name, command, args, dialect:'acp', transport:'acp', registry:{id,version} })`（已存在同 id → 409 duplicate）。GUI：设置页「从 ACP Registry 添加」按钮 → 弹窗列表（name/description/version）→ 安装钮 → 成功后刷新条目列表。
- [ ] Steps：daemon 失败测试（注入假 fetch）→ 实现 → GUI 失败测试 → 实现 → 绿 → Commit `feat(external-acp): Registry 列表/安装端点+GUI 从 Registry 添加(P5)`

### Task 13: 文档同步 + 全量门禁

**Files:** `docs/REPO-MAP.md`、`MANUAL.md`（外置智能体专节：20 家预置/registry 字段/控制条与新建会话/Registry 安装）、spec 头部状态行（P3–P5 计划已产出+已实现）

- [ ] **Step 1: 文档同步** → **Step 2: 全量门禁**（worktree 内 `pnpm test && pnpm selfcheck && pnpm arch-check` + GUI 全量 vitest 全绿）→ **Step 3: Commit** `docs(external-acp): P3-P5 同步 REPO-MAP/MANUAL/spec`

## 测试与验收总表

| 域 | 文件 | 要点 |
|---|---|---|
| 预置/env | external-agents.test.ts | 20 家表、env 合并、probe env、CLI/daemon 回归 |
| openSession | runner.open.test.ts | 幂等/跨档案/帽/sessionOptions |
| serve | daemon.external-sessions.test.ts | 列表/open/prompt/set/cancel/close/reopen/错误码 |
| GUI 控制面 | insight-external-controls + ExternalAgentsPane 测试 | 控制条/新建弹窗/默认值/去 -2/Registry 入口 |
| Registry | acp-registry.test.ts + daemon.external-agents.test.ts | 样本钉解析/npx/binary+sha256/坏形/超时/安装 op |
| 门禁 | worktree 全量 + selfcheck + arch-check + GUI 全量 | 全绿 |

## 留给 builder 的决定

- Registry JSON 真实字段名（Task 10 Step 0 真实抓样钉定；网络不可用按宽容形态并标注）。
- binary 安装的 unpack 形态（若 registry binary 目标是压缩包——样本落地后再定，先只支持单文件 + sha256）。
- GUI 控制条 view 拉取的触发时机（hover/展开/定时——沿分支懒加载纪律选一）。
