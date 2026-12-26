# 产品语言 P1（核心词库 + GUI 先行）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 spec §4.2 术语表的公共词（动作/状态/字段/审批/权限档/档位）与英文重名冲突拆分落成语义 key，并让 GUI 核心面（controls 通用控件、AgentsPane、SettingsForm/设置导航/搜索/存储行）改用 `msg(key)`/`describe(key)`——需要解释的 key 说明随语言切换；`--labels` 查询面升级为新目录优先的并查，迁移不掉词。

**Architecture:** P0 基座（`src/i18n/`：defineMessages + locales + msg/describe + 生成器 + `--keys`）之上，按 spec 命名空间扩 `messages/`；GUI 组件从「内联 `t(en,zh)`/`BiText` 字面量」迁移到「key + 调用时求值」；设置页搜索经新 `entryTexts(key)` 访问器取双语索引文本；`sunshinex i18n --labels` 变为「新目录 en 反查（唯一命中）→ 旧目录兜底」的迁移期并查。旧 `t(en,zh)` 调用点、BiText 数据表与旧生成目录全程兼容，P4/P5 清理。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.9、node:test（主仓）+ vitest（GUI）、React 18；零新依赖。

**Spec:** `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（P1 = §5.2 P1 行；词源 = §4.2 术语表；key 规则 = §3.1；查询面 = §3.7；needsDescription = §3.2）

## 前置事实（执行者必读）

- 工作区：`D:\MyWorkStation\Java\program\sunshinex\.worktrees\i18n-p0`（分支 `i18n-p0`，P0 已落地 8 提交；本计划所有任务在此分支续做）。
- P0 已交付接口：`src/i18n/index.ts` 导出 `msg<K>(key, ...args)`、`describe<K>(key, ...args)`、`getLanguage/setLanguage/subscribeLanguage/t/parseLanguage/isLanguage/SUPPORTED_LANGUAGES/LOCALES/MESSAGES/MessageKey`；`gui/src/i18n.ts` 转出 `t, setLanguage, parseLanguage, getLanguage, msg, describe, isLanguage, SUPPORTED_LANGUAGES`；`scripts/i18n-build.mjs` 生成 `src/i18n/generated/catalog.generated.ts`（`I18N_QUERY_INDEX`）与 `shell-catalog.json`；CLI `sunshinex i18n --keys/--labels`（`src/cli/commands/i18n.ts`）。
- 现状密度（摸底）：GUI 2343 处 `t()`/159 文件、0 处 `msg()`；`gui/src/settings/SettingsForm.tsx` `KEY_DESCRIPTIONS` 48 条（`{label:{en,zh}, en, zh}`）+ `SETTINGS_PANES` 5 pane 21 个 `title:{en,zh}`；`settings-groups.ts` 25 个 `en:'`；`controls.tsx` 固定文案 4 处；`AgentsPane.tsx` 43 处 `t()`。旧目录英文重名 65 对（spec 基线 53）。
- 旧目录消费方链：`KEY_DESCRIPTIONS/SETTINGS_PANES` 的 BiText 形状被 `settings-search.ts`（搜索索引）、`StoragePane.tsx`（archiveRetentionDays 行）、`SettingsShell.tsx`（pane 分发）、5 个测试文件消费——Task 6 一次性迁完并同步改这些消费点。
- **生成物纪律**：任何迁移任务跑完 `pnpm gen:i18n` 后，`src/i18n-catalog.generated.ts`（旧目录，因 t()/BiText 增删而变）与 `src/i18n/generated/*` 都必须随任务提交；提交树过 `pnpm arch-check`（双 `--check` 链）。
- **测试语言基线**：`gui/src/test-setup.ts` 全局钉 `en`；主仓 `scripts/run-tests.js` 钉 `SUNSHINEX_LANGUAGE=en`。
- 已知预存在失败（全程裁定不阻断）：fresh worktree 的 `dist/config/plugins.test.js` 中 browser-use/computer-use 2 例（插件 server 产物未构建）；`scripts/run-tests.js` 已记载的负载时序 flake 族（重跑该分块一次再定）。

## Global Constraints

- **零新依赖**；TypeScript strict CommonJS；GUI vitest/typecheck 面照旧（`pnpm --dir gui run typecheck` / `pnpm --dir gui run test -- <file>` 或全量 `pnpm --dir gui run test`）。
- **行为兼容红线（P1）**：不迁移的调用点文案零变化；迁移调用点的渲染文本与原值逐字一致（见 Ruling：P1 逐字规则）；`--labels` 迁移后对**全部既有标签**仍可解析（并查兜底旧目录）；`--keys` JSON 字段形状不变；`--json` 机器契约、提示词/写链英文单语、前缀缓存不变。
- **P1 逐字规则（Ruling，偏离 spec §5.1「顺手打磨」）**：迁移调用的 en/zh 值从现行代码逐字搬运（含标点），或取 spec §4.2 术语表规范值（仅当该调用点此前无更具体文案）；**不在 P1 改写措辞/标点**（如「无匹配结果。」保留句号），文案打磨统一归 P4——避免测试断言大面积翻动、保持每任务 diff 可审。
- **key 纪律（spec §3.1）**：三段式小写点分、camelCase 段合法（`/^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*){2,}$/`，与 define.ts/validate.ts/generator 三处同源）；key 一经发布不改名；每个 key 必填 `params/surface/context`；需要用户解释的 key 标 `needsDescription: true` 且双语 `description` 必填。
- **调用时求值**：`msg/describe` 只能在组件渲染期/函数调用期使用，禁止模块加载期冻结文案。
- **生成物随任务提交** + 每任务收尾 `pnpm build` + 目标测试绿 + 中文 conventional 提交（只 `git add` 本任务文件，`git diff --cached --stat` 核对）。
- 主仓测试模板：`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs <dist 测试文件>`。

## 文件结构（本计划新增/修改）

```text
src/i18n/messages/common.ts             # 扩充：动作/状态/字段/通用词（Task 1）
src/i18n/messages/approval.ts           # 新建：审批/询问/权限档（Task 1）
src/i18n/messages/settings.ts           # 扩充：pane/nav/effort/level/permission/field + settings.key.* 48（Task 2）
src/i18n/messages/agent.ts              # 新建：AgentsPane 迁移词（Task 2 登记 + Task 5 补全）
src/i18n/messages/sunx.ts + team.ts     # 新建：品性/章程拆分登记（Task 2）
src/i18n/locales/en.ts / zh.ts          # 对应译文（Task 1/2/5/6 随域扩充）
src/i18n/index.ts                       # + entryTexts(key) 访问器（Task 3）
gui/src/i18n.ts                         # 转出 entryTexts（Task 3）
gui/src/components/controls.tsx         # 4 处固定文案迁 msg（Task 4）
gui/src/settings/AgentsPane.tsx         # 43 处 t() 迁 msg/describe（Task 5）
gui/src/settings/SettingsForm.tsx       # KEY_DESCRIPTIONS→key 映射、SETTINGS_PANES title→key（Task 6）
gui/src/settings/settings-groups.ts     # 导航/分组标题→key（Task 6）
gui/src/settings/settings-search.ts     # 搜索索引改 entryTexts 双语（Task 6）
gui/src/settings/StoragePane.tsx        # archiveRetentionDays 行迁 msg/describe（Task 6）
src/cli/commands/i18n.ts                # --labels 并查（新目录优先+旧目录兜底+ambiguous）（Task 7）
src/cli/commands/i18n.test.ts           # 并查用例（Task 7）
src/i18n/index.test.ts + gui 侧测试     # 随任务补
AGENTS.md + spec 状态行                  # §15 锚点 + P1 状态（Task 8）
```

---

## Task 1: common 域 + approval 域词库

**Files:**
- Modify: `src/i18n/messages/common.ts`
- Create: `src/i18n/messages/approval.ts`
- Modify: `src/i18n/messages/index.ts`（聚合 approvalMessages）
- Modify: `src/i18n/locales/en.ts`、`src/i18n/locales/zh.ts`
- Test: `src/i18n/messages.coverage.test.ts`（新建，见 Step 1）

**Interfaces:**
- Consumes: P0 `defineMessages`/`MessageTable<MessageKey>`/`MESSAGES` 聚合模式。
- Produces: 下表全部 key 可被 `msg()` 渲染；`MessageKey` 联合扩大；后续任务按名引用。

- [ ] **Step 1: 写失败测试** `src/i18n/messages.coverage.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES } from './index';
import { describe, msg, setLanguage, getLanguage } from './index';

test('common/approval domains expose spec §4.2 core terms', () => {
  for (const key of [
    'common.action.save', 'common.action.cancel', 'common.action.close', 'common.action.create',
    'common.action.add', 'common.action.new', 'common.action.edit', 'common.action.configure',
    'common.action.delete', 'common.action.remove', 'common.action.uninstall', 'common.action.clear',
    'common.action.enable', 'common.action.disable', 'common.action.refresh', 'common.action.reload',
    'common.action.restoreDefault', 'common.action.reset', 'common.action.test', 'common.action.testConnection',
    'common.action.retry', 'common.action.back', 'common.action.next', 'common.action.done',
    'common.action.search', 'common.action.filter', 'common.action.copy', 'common.action.open',
    'common.action.hide', 'common.action.show',
    'common.status.loading', 'common.status.saved', 'common.status.noMatches', 'common.status.noDataYet',
    'common.status.default', 'common.status.optional', 'common.status.enabled', 'common.status.disabled',
    'common.status.running', 'common.status.idle', 'common.status.queued',
    'common.field.name', 'common.field.description', 'common.field.version', 'common.field.status',
    'common.field.type', 'common.field.source', 'common.field.model', 'common.field.mode',
    'common.field.group', 'common.field.key', 'common.field.value', 'common.field.none',
    'common.field.all', 'common.field.members',
    'approval.action.approve', 'approval.action.deny', 'approval.action.ask', 'approval.action.allow',
    'approval.action.alwaysAllow',
    'approval.status.pendingApproval', 'approval.status.pendingConfirmation',
    'settings.permission.mode', 'settings.permission.readOnly', 'settings.permission.acceptEdits',
    'settings.permission.fullAccess',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
    assert.ok(typeof (MESSAGES as Record<string, { params: Record<string, string> }>)[key].params === 'object');
  }
});

test('core terms render per language with spec §4.2 canonical values', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(msg('common.action.save'), '保存');
    assert.equal(msg('common.action.testConnection'), '测试连接');
    assert.equal(msg('common.status.noMatches'), '无匹配结果');
    assert.equal(msg('settings.permission.readOnly'), '只读');
    assert.equal(msg('settings.permission.fullAccess'), '完全访问');
    assert.equal(msg('approval.action.alwaysAllow'), '始终允许');
    setLanguage('en');
    assert.equal(msg('common.action.restoreDefault'), 'Restore default');
    assert.equal(msg('settings.permission.acceptEdits'), 'Accept edits');
  } finally {
    setLanguage(prev);
  }
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/i18n/messages.coverage.test.js`
Expected: FAIL（key 大量缺失）。

- [ ] **Step 3: 实现词库**

`src/i18n/messages/common.ts` 在现有 5 个 key 之后追加（全部 `params: {}`；`surface`：action→`'button'`、status→`'notice'`、field→`'label'`；每条 `context` 必填，一句话说明出现位置，中文注释风格与现文件一致）。key 全表（en/zh 值逐字来自 spec §4.2.2/§4.2.3 术语表）：

| key | en | zh | surface |
|---|---|---|---|
| common.action.save | Save | 保存 | button |
| common.action.cancel | Cancel | 取消 | button |
| common.action.close | Close | 关闭 | button |
| common.action.create | Create | 创建 | button |
| common.action.add | Add | 添加 | button |
| common.action.new | New | 新建 | button |
| common.action.edit | Edit | 编辑 | button |
| common.action.configure | Configure | 配置 | button |
| common.action.delete | Delete | 删除 | button |
| common.action.remove | Remove | 移除 | button |
| common.action.uninstall | Uninstall | 卸载 | button |
| common.action.clear | Clear | 清除 | button |
| common.action.enable | Enable | 启用 | button |
| common.action.disable | Disable | 停用 | button |
| common.action.refresh | Refresh | 刷新 | button |
| common.action.reload | Reload | 重新读取 | button |
| common.action.restoreDefault | Restore default | 恢复默认 | button |
| common.action.reset | Reset | 重置 | button |
| common.action.test | Test | 测试 | button |
| common.action.testConnection | Test connection | 测试连接 | button |
| common.action.retry | Retry | 重试 | button |
| common.action.back | Back | 返回 | button |
| common.action.next | Next | 下一步 | button |
| common.action.done | Done | 完成 | button |
| common.action.search | Search | 搜索 | button |
| common.action.filter | Filter | 筛选 | button |
| common.action.copy | Copy | 复制 | button |
| common.action.open | Open | 打开 | button |
| common.action.hide | Hide | 隐藏 | button |
| common.action.show | Show | 显示 | button |
| common.status.loading | Loading… | 加载中… | notice |
| common.status.saved | Saved | 已保存 | notice |
| common.status.noMatches | No matches | 无匹配结果 | notice |
| common.status.noDataYet | No data yet | 暂无数据 | notice |
| common.status.default | Default | 默认 | label |
| common.status.optional | Optional | 可选 | label |
| common.status.enabled | Enabled | 已启用 | label |
| common.status.disabled | Disabled | 已停用 | label |
| common.status.running | Running | 运行中 | label |
| common.status.idle | Idle | 空闲 | label |
| common.status.queued | Queued | 排队 | label |
| common.field.name | Name | 名称 | label |
| common.field.description | Description | 描述 | label |
| common.field.version | Version | 版本 | label |
| common.field.status | Status | 状态 | label |
| common.field.type | Type | 类型 | label |
| common.field.source | Source | 来源 | label |
| common.field.model | Model | 模型 | label |
| common.field.mode | Mode | 模式 | label |
| common.field.group | Group | 群组 | label |
| common.field.key | Key | 密钥 | label |
| common.field.value | Value | 值 | label |
| common.field.none | None | 无 | label |
| common.field.all | All | 全部 | label |
| common.field.members | Members | 成员 | label |

`src/i18n/messages/approval.ts` 新建（同模式）：

| key | en | zh | surface |
|---|---|---|---|
| approval.action.approve | Approve | 批准 | button |
| approval.action.deny | Deny | 拒绝 | button |
| approval.action.ask | Ask | 询问 | label |
| approval.action.allow | Allow | 允许 | button |
| approval.action.alwaysAllow | Always allow | 始终允许 | button |
| approval.status.pendingApproval | Pending approval | 待审批 | label |
| approval.status.pendingConfirmation | Pending confirmation | 待确认 | label |
| settings.permission.mode | Permission mode | 权限模式 | label |
| settings.permission.readOnly | Read-only | 只读 | label |
| settings.permission.acceptEdits | Accept edits | 接受编辑 | label |
| settings.permission.fullAccess | Full access | 完全访问 | label |

注：`settings.permission.*` 四条放 `approval.ts` 文件内（审批/权限同域），namespace 遵循 spec §3.1。`messages/index.ts` 聚合追加 `approvalMessages`。locales `en.ts`/`zh.ts` 按上表逐条补（en 普通串；zh 普通串；无 params→无占位符）。

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/i18n/messages.coverage.test.js dist/i18n/index.test.js dist/i18n/validate.test.js dist/i18n/generator.test.js`
Expected: 全 PASS（validate/generator 证明新词库结构合规、生成物已再生成）。

- [ ] **Step 5: 提交**

```bash
git add src/i18n/messages/common.ts src/i18n/messages/approval.ts src/i18n/messages/index.ts src/i18n/locales/en.ts src/i18n/locales/zh.ts src/i18n/messages.coverage.test.ts src/i18n/generated/catalog.generated.ts src/i18n/generated/shell-catalog.json
git diff --cached --stat
git commit -m "feat(i18n): 登记 common/approval 域核心术语(动作/状态/字段/审批/权限档,spec 4.2 规范值)"
```

---

## Task 2: settings 域词库（pane/nav/档位/字段）+ 实体拆分登记

**Files:**
- Modify: `src/i18n/messages/settings.ts`
- Create: `src/i18n/messages/agent.ts`、`src/i18n/messages/sunx.ts`、`src/i18n/messages/team.ts`
- Modify: `src/i18n/messages/index.ts`、`src/i18n/locales/en.ts`、`src/i18n/locales/zh.ts`
- Test: `src/i18n/messages.coverage.test.ts`（追加用例）

**Interfaces:**
- Consumes: Task 1 模式。
- Produces: Task 5/6 消费的 key：`settings.pane.*`、`settings.nav.*`、`settings.effort.*`、`settings.level.*`、`settings.field.reasoningEffort`、`agent.*` 初批、`sunx.field.charter`、`team.field.charter`、`settings.key.<id>` 48 条（Task 6 迁移时逐字搬值，本任务先登记 key 骨架与规范值，Task 6 搬运时如与现行值不一致以现行值为准回填——禁止 P1 改写措辞）。

> **settings.key.48 条的处理方式（防占位符违规）**：本任务登记 key 名与 `needsDescription: true` 元数据 + 双语占位值「NO-OP」；Task 6 从 `gui/src/settings/SettingsForm.tsx` 的 `KEY_DESCRIPTIONS` 把现行 en/zh **逐字**搬进 locales 后删除占位值。两任务间由测试钉住：`messages.coverage.test.ts` 断言 48 key 的 zh text ≠ 'NO-OP' 仅在 Task 6 之后成立——因此本任务的 coverage 断言只查 key 存在性，Task 6 追加「占位值清零」断言。

- [ ] **Step 1: 写失败测试**（追加到 `src/i18n/messages.coverage.test.ts`）

```ts
test('settings panes/nav/effort/level and entity splits registered', () => {
  for (const key of [
    'settings.pane.general', 'settings.pane.paths', 'settings.pane.limits', 'settings.pane.memory', 'settings.pane.kb',
    'settings.nav.general', 'settings.nav.providers', 'settings.nav.voice', 'settings.nav.remote', 'settings.nav.storage',
    'settings.nav.shortcuts', 'settings.nav.limits', 'settings.nav.memory', 'settings.nav.kb', 'settings.nav.global-rules',
    'settings.nav.prompts', 'settings.nav.paths', 'settings.nav.skills', 'settings.nav.mcp', 'settings.nav.plugins',
    'settings.nav.agents', 'settings.nav.external-agents', 'settings.nav.teams', 'settings.nav.permissions', 'settings.nav.raw',
    'settings.effort.none', 'settings.effort.minimal', 'settings.effort.low', 'settings.effort.medium',
    'settings.effort.high', 'settings.effort.xhigh', 'settings.effort.max',
    'settings.level.small', 'settings.level.medium', 'settings.level.large',
    'settings.field.reasoningEffort', 'settings.field.defaultModel',
    'agent.field.instructions', 'agent.field.executor', 'agent.field.presetAgents',
    'agent.field.defaultModel', 'agent.field.defaultReasoningLevel',
    'agent.scope.global', 'agent.scope.project',
    'agent.hint.switchToGlobalToEdit', 'agent.status.shadowedByProject',
    'agent.aria.enable', 'agent.aria.edit', 'agent.aria.delete',
    'sunx.field.charter', 'team.field.charter',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  // 分挡：effort 档位随语言（spec 4.2.3：不开启/最低/低/中/高/超高/最高）
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(msg('settings.effort.none'), '不开启');
    assert.equal(msg('settings.effort.xhigh'), '超高');
    assert.equal(msg('settings.level.small'), '小');
    assert.equal(msg('settings.field.reasoningEffort'), '思考强度');
    assert.equal(msg('sunx.field.charter'), '品性');
    assert.equal(msg('team.field.charter'), '团队章程');
    assert.equal(msg('agent.aria.enable', { name: 'x' }), '启用 x');
    setLanguage('en');
    assert.equal(msg('settings.effort.none'), 'None');
    assert.equal(msg('agent.aria.enable', { name: 'x' }), 'Enable x');
    assert.equal(msg('agent.field.instructions'), 'Instructions');
  } finally {
    setLanguage(prev);
  }
});
```

- [ ] **Step 2: 运行确认失败**（同 Task 1 模板，跑 coverage 文件）→ FAIL。

- [ ] **Step 3: 实现**

`settings.ts` 追加（surface 均 `'label'`，`context` 必填）：

| key | en | zh |
|---|---|---|
| settings.pane.general | General | 通用 |
| settings.pane.paths | Paths & shell | 路径与执行环境 |
| settings.pane.limits | Context & limits | 上下文与限额 |
| settings.pane.memory | Memory | 记忆 |
| settings.pane.kb | Knowledge & search | 知识库与搜索 |
| settings.nav.general | General | 通用 |
| settings.nav.providers | Models & providers | 模型与提供方 |
| settings.nav.voice | Voice input | 语音输入 |
| settings.nav.remote | Remote hosts | 远程主机 |
| settings.nav.storage | Storage | 存储 |
| settings.nav.shortcuts | Shortcuts | 快捷键 |
| settings.nav.limits | Context & limits | 上下文与限额 |
| settings.nav.memory | Memory | 记忆 |
| settings.nav.kb | Knowledge & search | 知识库与搜索 |
| settings.nav.global-rules | Global norms | 全局规范 |
| settings.nav.prompts | Prompt policies | 提示词策略 |
| settings.nav.paths | Paths & shell | 路径与执行环境 |
| settings.nav.skills | Skills | 技能 |
| settings.nav.mcp | MCP | MCP |
| settings.nav.plugins | Plugins | 插件 |
| settings.nav.agents | Agents | 智能体 |
| settings.nav.external-agents | External agents | 外置智能体 |
| settings.nav.teams | Agent Teams | 智能体团队 |
| settings.nav.permissions | Permissions | 权限 |
| settings.nav.raw | Advanced | 高级 |
| settings.effort.none | None | 不开启 |
| settings.effort.minimal | Minimal | 最低 |
| settings.effort.low | Low | 低 |
| settings.effort.medium | Medium | 中 |
| settings.effort.high | High | 高 |
| settings.effort.xhigh | XHigh | 超高 |
| settings.effort.max | Max | 最高 |
| settings.level.small | Small | 小 |
| settings.level.medium | Medium | 中 |
| settings.level.large | Large | 大 |
| settings.field.reasoningEffort | Reasoning effort | 思考强度 |
| settings.field.defaultModel | Default model | 默认模型 |

外加 `settings.key.<id>` 48 条骨架：id 集 = 现行 `gui/src/settings/SettingsForm.tsx` `KEY_DESCRIPTIONS` 的 Record 键集（language/shell/projectsDir/userSkillsDir/globalAgents/model/modelSmall/modelMedium/modelLarge 等全部 48 个，**以文件实际键集为准**）；每条 `params: {}`、`surface: 'label'`、`needsDescription: true`、context 注明「SettingsForm row <id>: label and one-sentence description」；locales 暂填占位 `{ text: 'NO-OP', description: 'NO-OP' }`（双语），Task 6 逐字回填后此占位断言清零。

`agent.ts` 新建：

| key | en | zh | params |
|---|---|---|---|
| agent.field.instructions | Instructions | 指令正文 | {} |
| agent.field.executor | Executor | 执行器 | {} |
| agent.field.presetAgents | Preset agents | 预设智能体 | {} |
| agent.field.defaultModel | Default model | 默认模型 | {} |
| agent.field.defaultReasoningLevel | Default reasoning level | 默认推理等级 | {} |
| agent.scope.global | Global | 全局 | {} |
| agent.scope.project | Project | 项目 | {} |
| agent.hint.switchToGlobalToEdit | Switch to Global scope to edit | 切到全局作用域可编辑 | {} |
| agent.status.shadowedByProject | Shadowed by project | 被项目遮蔽 | {} |
| agent.aria.enable | Enable {name} | 启用 {name} | { name: 'string' } |
| agent.aria.edit | Edit {name} | 编辑 {name} | { name: 'string' } |
| agent.aria.delete | Delete {name} | 删除 {name} | { name: 'string' } |

`sunx.ts`：`sunx.field.charter` = Charter/品性（`needsDescription: true`，description 双语 = P0 settings.agent 样例同款句式：en `Personality and rules for this Sunx.` / zh `这个 Sunx 的品性与规则。`）。
`team.ts`：`team.field.charter` = Team charter/团队章程（description：en `Goals, workflow and handoff rules for this team.` / zh `这个团队的目标、流程与交接规则。`）。
`messages/index.ts` 聚合 `agentMessages/sunxMessages/teamMessages`。

- [ ] **Step 4: 运行测试确认通过**（coverage + index/validate/generator 全绿；`pnpm gen:i18n` 已随 build 重跑，unused 报告新增为预期信息）

- [ ] **Step 5: 提交**

```bash
git add src/i18n/messages src/i18n/locales src/i18n/messages.coverage.test.ts src/i18n/generated src/i18n-catalog.generated.ts
git diff --cached --stat
git commit -m "feat(i18n): 登记 settings pane/nav/档位/字段与 agent 词、品性章程语境拆分(含 settings.key 48 骨架)"
```

---

## Task 3: `entryTexts(key)` 双语访问器

**Files:**
- Modify: `src/i18n/index.ts`
- Modify: `gui/src/i18n.ts`（转出）
- Test: `src/i18n/index.test.ts`（追加用例）

**Interfaces:**
- Consumes: P0 `LOCALES`、`MessageKey`、`LocaleEntry`。
- Produces: `interface EntryTexts { readonly text: Readonly<Record<string, string>>; readonly description: Readonly<Record<string, string>>; }`；`entryTexts(key: MessageKey): EntryTexts | undefined`（plural 取 `other`；description 仅非空收录；语言键 = LOCALES 注册码）。Task 6 的 settings-search 双语索引用。

- [ ] **Step 1: 失败测试**（追加 `src/i18n/index.test.ts`）

```ts
import { entryTexts } from './index';

test('entryTexts returns both-locale text and description for search indexing', () => {
  const e = entryTexts('settings.agent.crossSessionMemory');
  assert.ok(e);
  assert.equal(e.text.en, 'Cross-session memory');
  assert.equal(e.text.zh, '跨会话记忆');
  assert.equal(e.description.en, "Keeps this role's own memory across conversations.");
  assert.equal(e.description.zh, '让这个智能体跨会话保留自己的记忆。');
  const plain = entryTexts('common.action.save');
  assert.ok(plain);
  assert.deepEqual(plain.description, {});
  // @ts-expect-error unknown key
  assert.equal(entryTexts('no.such.key'), undefined);
});
```

- [ ] **Step 2: 确认失败** → `entryTexts` 未导出。

- [ ] **Step 3: 实现**（`src/i18n/index.ts`，中文注释说明「搜索索引需要双语文本，绕过当前语言」）

```ts
export interface EntryTexts {
  readonly text: Readonly<Record<string, string>>;
  readonly description: Readonly<Record<string, string>>;
}

/** 双语取文（设置页搜索索引等需要不受当前语言影响的成对文本）：从 LOCALES 注册表直读，plural 取 other，description 仅非空收录 */
export function entryTexts(key: MessageKey): EntryTexts | undefined {
  const text: Record<string, string> = {};
  const description: Record<string, string> = {};
  for (const lang of SUPPORTED_LANGUAGES) {
    const raw = lookupLocale(key, lang);
    if (raw === undefined) continue;
    if (typeof raw === 'string') {
      text[lang] = raw;
    } else if ('other' in raw) {
      text[lang] = raw.other;
    } else {
      text[lang] = raw.text;
      if (raw.description !== undefined && raw.description !== '') description[lang] = raw.description;
    }
  }
  if (Object.keys(text).length === 0) return undefined;
  return { text, description };
}
```

`gui/src/i18n.ts` 转出行追加 `entryTexts`。

- [ ] **Step 4: 确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/i18n/index.test.js && pnpm --dir gui run typecheck`

- [ ] **Step 5: 提交**

```bash
git add src/i18n/index.ts src/i18n/index.test.ts gui/src/i18n.ts
git diff --cached --stat
git commit -m "feat(i18n): 增加 entryTexts 双语访问器(搜索索引取文绕过当前语言)并 GUI 转出"
```

---

## Task 4: controls.tsx 固定文案迁移

**Files:**
- Modify: `gui/src/components/controls.tsx`（L220/L262/L374 三处 t()）
- Test: `gui/src/components/controls.test.tsx`（若无则新建最小渲染用例，见 Step 1）

**Interfaces:**
- Consumes: Task 1 `common.action.filter/hide/show`、`common.status.noMatches`。
- Produces: 无新接口；MultiSelect 的 `allLabel/noneLabel` props **保持 BiText 形态不动**（调用方传入，P4 随调用方迁移）。

- [ ] **Step 1: 写失败测试**（新建或追加；钉 zh 断言 + en 断言）

```tsx
import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Select } from './controls';
import { setLanguage } from '../i18n';

describe('controls fixed strings via msg()', () => {
  beforeEach(() => setLanguage('en'));

  it('filterable select renders filter placeholder and empty state per language', () => {
    setLanguage('zh');
    render(
      <Select filterable value="a" onChange={() => {}} options={[{ v: 'a', l: 'A' }]} ariaLabel="demo" />,
    );
    expect(screen.getByPlaceholderText('筛选')).toBeTruthy();
    // 打开下拉后空态行（如结构断言过脆，可直接断言组件内文案函数行为——以现有测试风格为准）
    setLanguage('en');
  });
});
```

（若 Select 渲染结构使空态行难以直达，允许把用例收窄为 placeholder 断言 + `No matches`/`无匹配结果` 经 `msg` 直接断言；以文件内现有测试风格为准，不引新测试依赖。）

- [ ] **Step 2: 确认失败**（迁前 `筛选` placeholder 来自 t()——此用例在 en 基线下应已可过；真正的失败信号 = 先把实现改为 msg 再回退？**否**：本任务为等值迁移，测试先行为化（钉住两语言渲染），迁移后必须依旧绿。若测试迁移前已绿，接受「先绿后迁」，跳过 RED，在报告注明 TDD 例外理由：等值重构无新行为。）

- [ ] **Step 3: 迁移实现**（`controls.tsx`）
  - L220 `t('Filter', '筛选')` → `msg('common.action.filter')`
  - L262 `t('No matches.', '无匹配结果。')` → `msg('common.status.noMatches')`（**渲染文本变化：'No matches.'→'No matches'、'无匹配结果。'→'无匹配结果'，P1 逐字规则的例外，取 spec 规范值**；全仓 grep `No matches\.` 断言同步更新）
  - L374 `t('Hide', '隐藏') / t('Show', '显示')` → `msg('common.action.hide') / msg('common.action.show')`
  - import 行补 `msg`（自 `../i18n`）。

- [ ] **Step 4: 确认通过**

Run: `pnpm build && pnpm --dir gui run typecheck && pnpm --dir gui run test -- src/components/controls.test.tsx`（另跑 `grep -rn "No matches\." gui/src src` 清零残留断言）

- [ ] **Step 5: 提交**

```bash
git add gui/src/components/controls.tsx gui/src/components/controls.test.tsx
git diff --cached --stat
git commit -m "feat(gui): controls 固定文案迁语义 key(筛选/无匹配结果/隐藏显示)"
```

---

## Task 5: AgentsPane 迁移（43 处 t() → msg/describe）

**Files:**
- Modify: `gui/src/settings/AgentsPane.tsx`
- Modify: `gui/src/settings/__tests__/AgentsPane.test.tsx`（断言随迁移更新；新增 describe() 双语用例）
- Modify: `src/i18n/messages/agent.ts`、`src/i18n/locales/*`（迁移中发现缺失的 key 按命名规则补入：`agent.<field|action|status|aria>.<name>`，值逐字搬运）
- Test: 同上 AgentsPane.test.tsx

**Interfaces:**
- Consumes: P0 `settings.agent.crossSessionMemory/isolatedWorkspace`（text + description）；Task 1/2 keys。
- Produces: AgentsPane 全部用户可见文案走 `msg()`；两个开关 hint 走 `describe()`（「需要解释的 key 说明随语言切换」旗舰验证）。

- [ ] **Step 1: 迁移规则（brief 内为完整规格）**
  1. chips（L261-269）：`t('Cross-session memory','跨会话记忆')`/`t('Isolated workspace','独立工作区')` → `msg('settings.agent.crossSessionMemory')`/`msg('settings.agent.isolatedWorkspace')`；`t('Shadowed by project','被项目遮蔽')` → `msg('agent.status.shadowedByProject')`。
  2. 开关行（L414-436）：aria/label 同 chips key；**hint 改 `describe()`**：memory hint → `describe('settings.agent.crossSessionMemory')`、isolation hint → `describe('settings.agent.isolatedWorkspace')`（describe 返回 undefined 时渲染空串，结构不变）。
  3. 其余 t() 逐处迁移：先在已登记 key 集内取名（Task 1/2 表 + `common.field.*`）；无对应 key 的按命名规则补 `agent.*`（值逐字搬运，含标点；`aria` 拼接类改带 `{name}` 参数的 key）。L319 `t('Model','模型')`→`msg('common.field.model')`；L324/L379 Enable aria→`msg('agent.aria.enable',{name})`；L364 Edit aria→`msg('agent.aria.edit',{name:e.id})`（原文含 scopeTag 尾缀的保持模板拼接结构）；L340 提示→`msg('agent.hint.switchToGlobalToEdit')`；scopeTag→`msg('agent.scope.global'/'agent.scope.project')`。
  4. 禁止改任何非 i18n 逻辑；禁止改 DOM 结构/class。

- [ ] **Step 2: 测试更新**（`AgentsPane.test.tsx`）
  - 既有断言按迁移后渲染等值修正（en 基线不变，理论上零断言变化；如 key 值与旧文有差异以测试红点为准逐个核对）。
  - 追加双语 describe 用例：

```tsx
it('switch hints render localized descriptions via describe()', () => {
  setLanguage('zh');
  render(<AgentsPane {...minimalProps} />);
  expect(screen.getByText('让这个智能体跨会话保留自己的记忆。')).toBeTruthy();
  expect(screen.getByText('在单独的 Git 工作树中运行。')).toBeTruthy();
  setLanguage('en');
});
```

（`minimalProps` 按该测试文件既有构造惯例；无 conn 依赖的最小渲染路径照文件内现有用例。）

- [ ] **Step 3: 运行确认通过**

Run: `pnpm build && pnpm --dir gui run typecheck && pnpm --dir gui run test -- src/settings/__tests__/AgentsPane.test.tsx && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/i18n/messages.coverage.test.js dist/harness/prompt-language.plugins.test.js`

- [ ] **Step 4: 提交**（含 messages/agent.ts、locales、两 gui 文件、再生成目录两件）

```bash
git add gui/src/settings/AgentsPane.tsx gui/src/settings/__tests__/AgentsPane.test.tsx src/i18n/messages src/i18n/locales src/i18n/generated src/i18n-catalog.generated.ts
git diff --cached --stat
git commit -m "feat(gui): AgentsPane 全量迁语义 key,跨会话记忆/独立工作区说明改 describe 随语言切换"
```

---

## Task 6: SettingsForm/导航/搜索/存储行迁移（BiText → key）

**Files:**
- Modify: `gui/src/settings/SettingsForm.tsx`（KEY_DESCRIPTIONS、SETTINGS_PANES、行渲染 L747/L755、rowMatches L198）
- Modify: `gui/src/settings/settings-groups.ts`、`gui/src/settings/settings-search.ts`、`gui/src/settings/StoragePane.tsx`
- Modify: `gui/src/settings/SettingsShell.tsx`（若 pane title 消费点在渲染处，改 `msg(pane.title)`）
- Modify tests: `gui/src/settings/__tests__/settings-defaults.test.ts`、`settings-search.storage.test.ts`、`swr-cache.test.tsx`（如引用 title 文本）、`SettingsForm.path.test.tsx`/`SettingsForm.palette.test.tsx`（如引用 title 文本）
- Modify: `src/i18n/locales/*`（settings.key 48 条回填现行值）

**Interfaces:**
- Consumes: Task 2 `settings.pane.*`/`settings.nav.*`/`settings.key.*` 骨架、Task 3 `entryTexts`。
- Produces: `SettingsPaneDef.title: MessageKey`（原 `{en,zh}`）；`KEY_DESCRIPTIONS: Record<string, MessageKey>`（原 `{label:{en,zh},en,zh}`）——两个导出形状变更，全部消费点在本任务内改完。

- [ ] **Step 1: 形状与迁移规则（完整规格）**
  1. `KEY_DESCRIPTIONS[id]` → 直接存 catalog key 字符串 `settings.key.<id>`；行渲染 L747/L755：标题 `msg(key)`、说明 `describe(key)`；键名 data-tip 机制不变。
  2. 48 条值逐字回填：从迁移前 `SettingsForm.tsx` 的 KEY_DESCRIPTIONS 现行 en/zh 搬运（label→text、说明→description；git 历史可 diff，搬完删占位 'NO-OP'）。
  3. `SETTINGS_PANES` title → `msg` key（`settings.pane.<id>`）；SettingsShell/搜索等渲染点改 `msg(pane.title)`。
  4. `settings-groups.ts` 导航项 title → `settings.nav.<id>`（值 = Task 2 表，逐字一致）；分组节标题（文件内其余 ~5 个 BiText）→ 新 key `settings.nav.section.<slug>`（slug 取节标题 en 小写连字符；值逐字搬运）并登记进 settings.ts。
  5. `settings-search.ts` 搜索索引：标签/说明改经 `entryTexts(key)` 取双语（en+zh 全进索引，语言无关检索）；匹配逻辑/锚点结构不变。
  6. `StoragePane.tsx` archiveRetentionDays 行：label `msg('settings.key.archiveRetentionDays')`、说明 `describe(...)`。
  7. `settings-defaults.test.ts` 的描述规范断言（SPECIAL_SYMBOLS/DEFAULT_WORDS）改为遍历 48 个 `settings.key.*` 的 `entryTexts` 双语文本执行（规则不变：描述不含 （）()[]—– 、不含 default/默认/缺省）；placeholder/数字 min 断言不动（placeholder 仍 BiText）。
  8. 语言选项 `{v:'en',l:'English'},{v:'zh-CN',l:'简体中文'}` 保持裸字面量（语言自称不自译）。

- [ ] **Step 2: 测试先行**（`settings-defaults.test.ts` 改造即红：旧断言读 KEY_DESCRIPTIONS 形状——先改测试到新形状 + catalog 校验，运行确认因迁移未完成而红，再实现）

- [ ] **Step 3: 实现 + 确认通过**

Run: `pnpm build && pnpm --dir gui run typecheck && pnpm --dir gui run test -- src/settings/__tests__/settings-defaults.test.ts src/settings/__tests__/settings-search.storage.test.ts src/settings/__tests__/SettingsForm.path.test.tsx src/settings/__tests__/SettingsForm.palette.test.tsx src/swr-cache.test.tsx src/settings/__tests__/SettingsForm.actual-values.test.tsx src/settings/__tests__/SettingsForm.artifactcards.test.tsx src/settings/__tests__/SettingsForm.tool-output.test.tsx src/settings/__tests__/SettingsForm.subagent-model.test.tsx && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/i18n/messages.coverage.test.js`

- [ ] **Step 4: GUI 全量回归**（`pnpm --dir gui run test` 全量一次，红点逐个核对——迁移面波及所有设置页渲染）

- [ ] **Step 5: 提交**

```bash
git add gui/src/settings/SettingsForm.tsx gui/src/settings/settings-groups.ts gui/src/settings/settings-search.ts gui/src/settings/StoragePane.tsx gui/src/settings/SettingsShell.tsx gui/src/settings/__tests__ gui/src/swr-cache.test.tsx src/i18n/messages/settings.ts src/i18n/locales src/i18n/generated src/i18n-catalog.generated.ts
git diff --cached --stat
git commit -m "feat(gui): 设置表单/导航/搜索/存储行迁语义 key,48 条设置说明入双语词库随语言切换"
```

---

## Task 7: `--labels` 并查（新目录优先 + 旧目录兜底）

**Files:**
- Modify: `src/cli/commands/i18n.ts`
- Modify: `src/cli/commands/i18n.test.ts`

**Interfaces:**
- Consumes: `I18N_QUERY_INDEX`（Task 7 语义：en 反查仅 `surface === 'label'` 的词条）、旧 `I18N_CATALOG`。
- Produces: `--labels` 解析序：①新目录 en 文本（大小写不敏感）精确反查 `surface:'label'` 词条——唯一命中→返回该 key 的当前语言 text（有 description 则附 `descriptions`）；多命中→该标签进 `ambiguous` 数组（可判定，不静默选一个）；②未命中→旧目录精确匹配（现行为）；③都未命中→`missing`。`--keys` 路径不变。

- [ ] **Step 1: 失败测试**（追加）

```ts
test('i18n --labels resolves via new catalog first with legacy fallback and ambiguity', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    // 新目录命中（迁移过的标签，跨会话记忆已从 AgentsPane 迁入新目录）
    const zh = runCli(['--language=zh', 'i18n', '--json', '--labels=Cross-session memory'], home);
    assert.equal(zh.status, 0, zh.stderr);
    const zj = JSON.parse(zh.stdout ?? '') as { ok: boolean; terms: Record<string, string>; descriptions?: Record<string, string> };
    assert.equal(zj.terms['Cross-session memory'], '跨会话记忆');
    assert.equal(zj.descriptions?.['Cross-session memory'], '让这个智能体跨会话保留自己的记忆。');

    // 旧目录兜底（未迁移标签仍可解析；旧目录真值：'记忆提取策略'）
    const legacy = runCli(['--language=zh', 'i18n', '--json', '--labels=Memory extraction'], home);
    const lj = JSON.parse(legacy.stdout ?? '') as { ok: boolean; terms: Record<string, string>; missing?: string[] };
    assert.equal(lj.terms['Memory extraction'], '记忆提取策略');
    assert.equal(lj.missing, undefined);

    // 歧义：人为构造同 en 文本双 label 词条不可行（fixture 即真仓），改用不存在的标签验证 missing
    const none = runCli(['--language=zh', 'i18n', '--json', '--labels=No Such Label Anywhere'], home);
    const nj = JSON.parse(none.stdout ?? '') as { ok: boolean; missing?: string[] };
    assert.deepEqual(nj.missing, ['No Such Label Anywhere']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
```

（注：`Memory extraction` 的 zh 值以旧目录实际值为准——写用例前先 `node -e` 查一次旧目录取真值再钉断言。ambiguous 分支以单元级断言为替代：直接 import `runI18n` 不可行（子进程 CLI），改由 fixture 注入不可行时，允许在测试内对导出的纯函数（若实现拆出 `lookupLabel` 纯函数）做直测——实现时把并查逻辑抽为导出纯函数 `lookupLabel(labels, language)` 并对它做 ambiguous 直测。）

- [ ] **Step 2: 确认失败** → 新目录命中分支未实现（当前旧目录直查 'Cross-session memory' 已命中旧对——迁移 Task 5 后旧对消失，此时该分支天然红；若 Task 5 已使旧对消失则 RED 自动成立）。

- [ ] **Step 3: 实现**（`lookupTerms` 重构为 `lookupLabel` 并查 + `runI18n` 接线；JSON 输出新增 `ambiguous?: string[]` 仅在非空时出现；`I18N_FLAG_KEYS` 不变）

- [ ] **Step 4: 确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/cli/commands/i18n.test.js dist/harness/creator-skills.test.js`

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/i18n.ts src/cli/commands/i18n.test.ts
git diff --cached --stat
git commit -m "feat(cli): i18n --labels 升级新目录优先并查(唯一命中+ambiguous 可判定+旧目录兜底),迁移不掉词"
```

---

## Task 8: 锚点登记与全量验证收尾

**Files:**
- Modify: `AGENTS.md`（§15 加 P1 行）、`docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（状态行）

- [ ] **Step 1: AGENTS.md §15 追加行**

```markdown
| 产品语言 P1（核心词库+GUI 先行）：common/approval/settings/agent/sunx/team 域 key、controls/AgentsPane/SettingsForm/导航/搜索迁 msg 与 describe、entryTexts 双语访问器、--labels 新目录优先并查 | `src/i18n/messages.coverage.test.ts` + `src/i18n/index.test.ts` + `src/cli/commands/i18n.test.ts` + `gui/src/settings/__tests__/settings-defaults.test.ts` + `gui/src/i18n-adapter.test.ts` | P1 逐字迁移规则（不改写措辞）由 Ruling 记录；文案打磨归 P4 |
```

- [ ] **Step 2: spec 状态行** → `- 状态：**实施中：P0 已落地，P1 核心词库+GUI 先行计划已产出**（plans/2026-12-26-product-language-i18n-p1-core-gui.md）`

- [ ] **Step 3: 全量验证**

```bash
pnpm build
node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/i18n/messages.coverage.test.js dist/i18n/index.test.js dist/i18n/validate.test.js dist/i18n/format.test.js dist/i18n/generator.test.js dist/i18n.test.js dist/cli/commands/i18n.test.js dist/cli/flag-validation.test.js dist/harness/creator-skills.test.js
pnpm arch-check
pnpm selfcheck
pnpm --dir gui run typecheck
pnpm --dir gui run test
pnpm gui:build
pnpm test
```

Expected: 全绿（预存在 2 插件失败与已知 flake 族除外）。

- [ ] **Step 4: 提交**

```bash
git add AGENTS.md docs/superpowers/specs/2026-12-25-product-language-i18n-design.md
git diff --cached --stat
git commit -m "docs(i18n): 登记 P1 核心词库+GUI 先行守卫锚点,spec 状态推进"
```

---

## 自审记录

- Spec P1 退出条件对照：「核心共享词不再手写」→ Task 1/2 词库 + Task 4/5/6 迁移；「需要解释的 key 说明随语言切换」→ Task 5 describe() 旗舰 + Task 6 48 条说明入词库；「GUI 中英文切换回归通过」→ Task 6 Step 4 全量 + Task 8 全量；「旧生成目录仍兼容」→ 全程不动旧 t() 面（迁移点除外）+ Task 7 并查兜底 + 每任务提交旧目录再生成物。
- 「按语境拆分英文重名冲突」→ Task 2 拆分登记（品性/章程、指令正文、只读/权限模式等）；完整 65 对拆分随 P4 调用点迁移逐个落地，P1 拆已迁移面的冲突。
- P1 逐字规则与 spec §5.1「顺手打磨」的偏离已在 Global Constraints 立 Ruling（打磨归 P4，防测试翻动）。
- 类型一致性：`MessageKey` 随 MESSAGES 扩大自动收编新 key；`SettingsPaneDef.title`/`KEY_DESCRIPTIONS` 形状变更与其全部消费点同任务内完成；`entryTexts` 返回形状与 settings-search 消费一致；`--labels` 并查输出新增 `ambiguous` 仅非空出现，不影响 `--keys` 契约。
- 已知风险已内嵌处置：MultiSelect allLabel/noneLabel props 保持 BiText（调用方面 P4）；placeholder 保持 BiText；语言选项裸字面量保留；'No matches.' 例外取规范值（grep 清残留断言）。
