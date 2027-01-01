# Sunshinex 统一产品语言与多语言文案库设计

- 日期：2026-12-25
- 状态：**已完成：P0–P5 全部落地（i18n 统一工程收官）**
- 范围：`src/i18n/` 公共产品语言库与构建产物、`src/i18n/index.ts` 迁移期兼容桥、`gui/src/`、`src/tui/`、`src/cli/`、`src/serve/` 用户可见提示、`shell/` Electron 壳文案、`scripts/` 语料生成与检查、creator skills 的 `sunshinex i18n` 查询面、文案规范手册与测试守卫
- 关联：
  - `AGENTS.md §14`：外观双语、提示词恒英文单语
  - `AGENTS.md §10`：提示词前缀缓存不变量
  - `docs/GUI-STYLE.md`：铁律 9（提示色）与铁律 10（界面文案克制）
  - `docs/TECH-DEBT.md`：R 类文案人工评审
  - `docs/superpowers/specs/2026-12-25-creator-skills-cli-design.md`：`sunshinex i18n` 初始查询面与 creator skills

**用户裁定（2026-12-25）**：

1. 采用**方案 A：集中语义词库 + 分端渲染**；GUI 是产品语言术语、语气与呈现基准，TUI/CLI/Electron 壳/daemon 用户提示引用同一公共组件库。
2. **非模型动态生成的固定文案进入公共双语库**；模型生成的正文、思考与工具输出原样透传，不翻译、不入库。
3. daemon 用户可见提示结构化 sidecar 不进入会话链/提示词；链与模型观察继续英文单语，前缀缓存不变量不变。
4. 初始 `en`/`zh` 完整对等；语言包可扩展，新增语言不改组件。
5. Electron 壳通过构建期生成的 JSON 语料 artifact 消费词库，保持与主仓零编译期耦合。
6. 迁移期保留 `t(en, zh)` 与既有生成目录作为兼容桥；全部迁移完成后，**二期清除全部历史兼容层**，保持最终架构单一干净。
7. 本 spec 同时定稿**完整文案规范手册**：术语表、双语风格、分场景规则、符号节制与评审清单。
8. **符号节制**：非必要不得使用 `--`、`[]`、`()`、破折号、引号等特殊符号破坏句子整体性；仅用于特殊指代、特殊说明或技术语法场景。

**范围假设（用户未另行指定时的默认裁定）**：

- 覆盖 CLI、TUI、浏览器/桌面 GUI 与 Electron 壳的用户可见文案；安装器/更新器与纯开发者诊断日志暂不入库，预留后续接入接口。
- 不新增第三方 i18n 依赖；构建与测试沿用现有 Node/TypeScript 工具链。
- 提示词、工具观察、写链文本、模型产出不进入产品语言库；§14 与 §10 的现有守卫不放松。

---

## 0. 现状与目标

### 0.1 现状问题

1. **内联双语以英文原文为键**：当前 `t(en, zh)` 调用点内联双语字面量，自动生成目录在 2026-12-25 基线为 2126 组、2067 个英文 key，其中 **53 个英文 key 对应了多个中文译法**（如 `Read-only` 同时映射“只读/只读模式”，`Instructions` 存在多个语境译法，`Charter` 同时用于品性与团队章程）。英文原文作键产生歧义，也不利于无语境翻译。
2. **多端双轨维护**：GUI 走 `t(en, zh)`；CLI/TUI 各自 `t()`；daemon 固定提示恒英文单语，GUI 由 `gui/src/i18n-notice.ts` 的正则模式表二次翻译，TUI/CLI 另走各端渲染。新增或修改提示需要多端人工同步，已有 `i18n-notice.test.ts` 作为防脱节锚，但职责仍分散。
3. **零散硬编码**：Shell 菜单/托盘/对话框、部分 CLI 帮助/表格、TUI 状态、daemon 错误回执等存在未走词库的字面量；风格与术语不统一。
4. **语言扩展受限**：`t(en, zh)` 的参数形态天然只支持双语；新增第三语言需要改所有调用点；`language` 选项与部分分支写死 `en|zh`。
5. **文案质量不齐**：存在技术术语上屏、翻译腔、重复说明、错误缺少下一步、特殊符号堆叠等问题，缺少统一评审规范。

### 0.2 目标形态

```text
src/i18n/
  index.ts            # 语言状态 + msg(key, params?) 渲染入口 + 格式化辅助；迁移期保留 t(en, zh) 导出，P5 清除
  messages/
    common.ts         # 语义 key 定义 + 参数 schema + context + surface/约束
    settings.ts
    notices.ts
    errors.ts
    cli.ts / tui.ts / shell.ts
  locales/
    en.ts
    zh.ts
  catalog.ts          # key 联合类型、locale 注册表、回退策略
  render.ts           # 共享用户可见事件/错误渲染器（sidecar → legacy → 英文原文）

gui/src/i18n.ts       # GUI 适配层（复用语言状态与 useLanguage）
src/serve/            # 用户可见 notice/error 附 { key, params } sidecar（不改写链英文）
shell/                # 消费构建期 JSON 语料 artifact（零编译期耦合）
```

六条架构不变量：

- **单一产品语料来源**：所有固定用户可见文案从 `messages/` + `locales/` 取词；代码不手写用户文案。
- **模型内容不翻译**：模型生成正文、思考、工具输出原样透传。
- **写链英文单语**：会话链、提示词、模型观察仍由英文单语常量生成，产品语言 display sidecar 只在显示/传输侧。
- **前缀缓存稳定**：不得因本地化改动重写快照或向链尾注入额外显示字段。
- **机器契约稳定**：CLI `--json` 的字段、`code` 与英文 `error` 不因显示语言变化。
- **零新依赖、壳零编译期耦合**：用 TypeScript/Node 标准能力；Shell 只消费构建期 JSON artifact。

---

## 1. 目标与非目标

### 1.1 目标

1. 建立语义 key 驱动的公共产品语言库，初始 `en`/`zh` 完整对等，具备类型、占位符、复数与长度约束。
2. GUI、TUI、CLI、Electron 壳与 daemon 用户提示共用一套语料与渲染器；GUI 作为术语、语气和呈现基准。
3. daemon 对用户可见的固定 notice/错误输出结构化 `{ key, params }` sidecar；各端在渲染边界本地化，写链与模型面保持英文单语。
4. 落地完整可执行的文案规范手册：全量术语表、双语风格、分场景规则、符号节制、禁止项与评审清单。
5. 提供渐进迁移路径与机械守卫；全部迁移完成后在二期清除全部历史兼容层。
6. 新语言接入只需新增 locale 包与注册，不改组件/CLI/壳。

### 1.2 非目标

- 不翻译模型生成内容、提示词、系统提示词、工具观察、记忆与思考文本。
- 不统一或改造安装器/更新器及纯开发者日志文案（预留复用接口）。
- 不引入第三方 i18n/格式化依赖或翻译平台 SaaS。
- 不实现 RTL 布局（保留可扩展性，本期不写死方向）。
- 不翻译插件自定义提供的界面文案（插件自带文案原样展示）。
- 不在本 spec 中给出逐条实现任务拆分；实施计划由后续 writing-plans 产出。

---

## 2. 范围与职责边界

### 2.1 覆盖范围

| 面 | 覆盖内容 |
|---|---|
| GUI | 浏览器与桌面端全部设置页、聊天页、侧栏、弹窗、toast、空态、按钮、字段、审批卡、通知；语言切换热更新 |
| TUI | 界面 chrome、命令帮助、状态行、审批/询问卡、提示与通知、错误恢复引导 |
| CLI | 人类模式帮助、用法、表格头、进度、成功/错误/警告输出；`--json` 机器契约保持英文稳定 |
| daemon | 用户可见的固定 notice/错误回执（通过 sidecar）；HTTP 错误信封可选 sidecar；写链英文不变 |
| Electron 壳 | 应用菜单、托盘菜单、窗口标题、系统对话框、系统通知 |
| Creator skills 查询 | `sunshinex i18n` 查询新词库；`--keys` 稳定查询，迁移期保留 `--labels` |

### 2.2 职责矩阵

- **GUI**：产品语言术语、语气与视觉呈现的基准；组件只传 key + 参数，不手写用户可见字符串；组件不自行拼接句子片段。
- **TUI / CLI**：复用公共语料；仅当终端布局/长度确有需要时使用 `tui.*` / `cli.*` 专用 key 或其短变体，不另写同义译文。
- **daemon**：只产生规范英文 `text`/`error` 与结构化显示描述符 `{ key, params }`，不做本地化；不依赖当前界面语言。
- **渲染边界（GUI/TUI/CLI 人类模式）**：决定实际显示语言并按词库渲染；`--json` 机器输出不由显示语言改写。
- **Electron 壳**：消费构建产物 JSON，不直接 import 主仓 TS。
- **词库**：持有语言无关的语义 key、上下文/约束元数据和各 locale 文案。

---

## 3. 体系设计

### 3.1 key 命名空间与稳定规则

- 命名空间：`common`、`settings`、`agent`、`team`、`mcp`、`provider`、`voice`、`prompt`、`rules`、`channel`、`project`、`host`、`expose`、`sunx`、`chat`、`approval`、`notice`、`error`、`cli`、`tui`、`shell`。
- key 形态：`<namespace>.<subject>.<part>`，小写点分段，例如 `settings.agent.name`、`common.action.save`、`error.channel.duplicate`、`notice.plan.on`。
- 规则：
  - key 表达语义，不使用英文原文作 key；
  - 同英文不同语境/译法使用不同 key（如只读权限档与只读权限检查分别归 `settings.permission.readOnly`、`channel.permission.readOnly` 或合适的语义 key）；
  - 同值键惯例（P4d 批E 终局裁定）：双语值对 (en, zh) 全等的键组，canonical 共享键为正——同一语义角色（表头对表头、行标签对行标签、回执对回执、按钮对按钮）且存在可承载共享语义的 canonical（通用族键或跨组件消费键）时并回 canonical：调用点全迁、被并键五面删除；认可域孪生（指称物异、特殊消费族 Record 键表、描述承载键、跨面角色异）为例外，双键并存且逐组登记理由于语料账（docs/superpowers/plans/2026-12-28-product-language-i18n-p4d-inputs.md §二 终态清单），生成器构建输出以 `same-value key pairs: N` 提示行披露（非门禁）；
  - key 一经发布不改名、不复用旧含义；文案修改只改 locale 值；
  - 平台专用 key 仅用于布局/长度差异；通用标签不复制到各平台命名空间；
  - 删除 key 同步删除全部引用与测试；未使用 key 由检查脚本报告。

### 3.2 消息定义与 locale 表

`src/i18n/messages/<domain>.ts` 登记消息定义，元数据至少包括：

```ts
defineMessages({
  'settings.agent.name': {
    params: {},
    surface: 'label',          // label | description | button | error | notice | cli | tui | shell
    context: 'Agents settings form: label for the agent name input',
    constraints: { maxLength: 24 }, // 可选：长度/大小写/标点约束
  },
  'settings.agent.crossSessionMemory': {
    params: {},
    surface: 'label',
    context: "Agents form: switch enabling the role's own cross-session memory",
    needsDescription: true,    // 需要用户解释时：每个 locale 必须提供对应语言 description
  },
});
```

```ts
// src/i18n/locales/zh.ts
export default {
  'settings.agent.name': '名称',
  'settings.agent.crossSessionMemory': {
    text: '跨会话记忆',
    description: '让这个智能体跨会话保留自己的记忆。',
  },
} satisfies MessageTable;

// src/i18n/locales/en.ts
'settings.agent.crossSessionMemory': {
  text: 'Cross-session memory',
  description: "Keeps this role's own memory across conversations.",
}
```

- `params` 声明命名参数及类型（`string` / `number`）；`context` 必填，说明出现位置、作用、动态参数含义；`surface` 决定默认文案风格与校验规则。
- **对应语言描述说明**：locale 值可为字符串，或 `{ text, description? }`。标注 `needsDescription: true` 的 key 表示该术语/字段需要向用户解释，**必须在每个已支持 locale 提供非空 `description`**（与该语言主文案同一风格，不是翻译 `context`）；未标注的 key 也可自愿提供 `description`。`description` 用**一句话**解释用途/后果，默认与名称同行展示（如开关名后面同一行），不写长段落。缺 description、占位符与参数声明不一致、参数类型不符在编译或测试失败。`context` 仅给译者/维护者看，`description` 才是按当前语言展示给用户的说明。
- `src/i18n/locales/en.ts`、`zh.ts` 导出按 key 的文案表，并通过类型系统强制覆盖全部 key；缺 key、占位符集合与定义不一致、参数类型不符在编译或测试失败。
- 复数消息在 locale 中提供 `one` / `other`（可扩展 `zero` 等）变体；中文取 `other`；渲染用 `Intl.PluralRules` 选择，无第三方库。
- `en` 为最终回退语言；已支持语言（初始 `en`/`zh`）必须全量覆盖，不允许用回退掩盖缺译。

### 3.3 运行时 API 与语言状态

- `src/i18n/index.ts` 继续统一持有（P0 将原 `src/i18n.ts` 迁入该目录入口，`import '../i18n'` 路径不变）：
  - `getLanguage()`、`setLanguage(lang)`、`subscribeLanguage(fn)`（保持 GUI `useLanguage` 热切换语义）；
  - `msg(key, params?)`：唯一产品文案渲染入口，调用时求值；禁止模块加载期冻结文案（沿用现行约束）。
  - `describe(key, params?)`：返回当前语言下该 key 的 `description`（用户说明文本）；没有描述时返回 `undefined`。需要解释的标签/字段由它统一取说明，禁止组件/技能另写一份本地化说明。
  - 迁移期保留 `t(en, zh)` 兼容导出；P5 删除该导出及全部残留调用点。
  - 格式化辅助：数字/日期走 `Intl.NumberFormat` / `Intl.DateTimeFormat`，复数选择走 `Intl.PluralRules`，列表连接走 `formatList(items)`（现实现 en `', '` / zh `'、'`，调用时按当前语言求值；旧 `Intl.ListFormat` 辅助已删除）；**格式化域单点豁免**——连接符/日期/数字格式规则不进词库，新增语言需在 `formatList` 单点扩展；禁止手拼单位/分隔符。
- 语言类型从 locale 注册表推导（初始 `'en' | 'zh'`）；语言选择器、`--language` 校验与设置读取从注册表取值。
- 缺失处理：
  - 测试/构建期：缺 key、缺参数、占位符不一致、复数变体缺失、`needsDescription` 缺对应语言 description 直接失败；
  - 运行期：locale 缺条目回退 `en`；`en` 也缺则显示 key 并在开发诊断中可见；不得返回空串导致界面消失。
- 旧 `t(en, zh)` 在迁移期继续工作（实现位于兼容桥，复用同一语言状态）；新代码禁止新增 `t(en, zh)` 调用。

### 3.4 构建产物与依赖边界

- 构建期从 `messages/` + `locales/` 生成：
  1. TypeScript key/参数类型与运行时注册表（直接编译进主仓）；
  2. `sunshinex i18n` 查询索引（含 text 与 description）；
  3. 供 Electron 壳打包的 JSON 语料 artifact（如 `dist/i18n/shell-catalog.json`），包含注册的 locale 及该语料子集/全量（含 description）；壳打包时复制到 resources，壳运行期读取该 JSON。
- Shell 不 import 主仓 TS/JS；artifact 是唯一共享方式，构建命令统一生成，防止手改漂移。
- `arch-check` 增加语料新鲜度检查（生成物与源一致）；不改运行时依赖清单，不新增第三方依赖。

### 3.5 daemon 结构化显示协议

原则：**daemon 不本地化；链与模型面英文不变；显示层按侧车本地化。**

- 规范英文 `text`/`error` 继续存在，用于：写链与模型观察（§14）、journal 审计、`--json` 机器契约、日志、旧端兜底。
- 对用户可见的固定 notice、系统回执与固定错误，新增可选显示描述符：

```json
{
  "text": "Plan mode on — submissions will be planned first",
  "i18n": { "key": "notice.plan.on", "params": {} }
}
```

- 规则：
  - `i18n.key` 必须是公共词库注册 key；`params` 为动态值（名称、数量、模式等），动态值不翻译；
  - sidecar 不写入会话链、提示词、模型上下文，也不改变前缀缓存快照；
  - 若事件/journal 需持久化，`i18n` 作为可选旁车字段随用户可见事件保存，便于回放本地化；写链记录仍只有英文 observation；
  - 错误响应：`{ ok:false, code, error, i18n?: {key, params} }`；`code`/`error` 保持稳定英文，CLI `--json` 不因语言变化；
  - 动态/自由文本（模型产出、用户输入、命令原始输出、文件路径）不构造 sidecar，原样显示。
- 统一渲染器（`src/i18n/render.ts` 的 `renderUserEvent` / `renderErrorMessage`）解析顺序：
  1. 有效 `i18n` sidecar → 按当前 locale 查词库渲染；
  2. 旧事件无 sidecar → 迁移期 legacy 提示映射表；
  3. 仍未命中或缺少 key → 英文原文 `text`/`error` 兜底。
- `gui/src/i18n-notice.ts` 现有正则模式表在迁移期降级为 legacy 兼容表：不再新增条目；迁移到 sidecar 的提示同步删除其正则条目；测试保证新 daemon 固定提示必带 sidecar。

### 3.6 三端与壳接入

- **GUI**：所有用户可见字面量使用 `msg(key, params)`；`useLanguage` 订阅保持热切换；toast/错误/notice 通过共享渲染器或 sidecar 渲染；保留 GUI-STYLE 铁律 9 的四档提示色与铁律 10 的克制规则。
- **TUI**：事件/回执通过共享渲染器；命令帮助、状态、卡片标签走词库；宽度不足时换行或使用明确的 `tui.*` 短 key，不截断半句。
- **CLI**：
  - 人类模式：帮助、用法、表头、成功/错误/警告走词库；错误前缀 `error:` 属技术语法保留；命令/参数/路径/占位符原样不翻译；
  - `--json`：字段形状、`code`、英文 `error` 保持稳定；如需本地化显示，可增加可选 `i18n` 字段，脚本可忽略。
- **Electron 壳**：菜单/托盘/对话框/通知读取 JSON artifact；菜单项打开弹窗加 `…`；系统通知短句结果；语言来源与 GUI/设置保持一致。
- **迁移期 legacy 逻辑**：旧 `t(en,zh)`、旧正则映射表、旧组件文案兜底并存但不再扩张；所有新代码直接走新词库。

### 3.7 `sunshinex i18n` 查询面演进

- 词库成为唯一数据源后，命令直接读取新词库（不再扫描 `t(en,zh)` 源码）。
- 新增 `--keys=settings.agent.name,settings.agent.crossSessionMemory`：
  ```json
  {
    "ok": true,
    "language": "zh",
    "terms": { "settings.agent.name": "名称", "settings.agent.crossSessionMemory": "跨会话记忆" },
    "descriptions": { "settings.agent.crossSessionMemory": "让这个智能体跨会话保留自己的记忆。" }
  }
  ```
  `descriptions` 只收录有 `description` 的词条；key 不存在返回 `missing`；skill 优先使用稳定 key，并可同时用 description 向用户解释字段/选项，不再自己翻译或硬写说明。
- 迁移期保留 `--labels=English,...`：按默认英文文案反查当前语言；仅 `surface: 'label'` 且英文默认文案唯一的词条可被反查；重名时返回可判定的 `ambiguous` 列表而非静默选一个；有 description 的标签同样返回 `descriptions`。
- creator skills 在 P4 迁移到 `--keys`（或规范化无歧义标签）；P5 移除 `--labels` 别名。

---

## 4. 完整文案规范手册

> 适用范围：所有非模型动态生成的用户可见文案，包括 GUI、TUI、CLI 人类模式、Electron 壳、daemon 系统提示与错误、帮助与空态。模型生成的正文/思考/工具输出、提示词与写链英文单语不在本手册范围。

### 4.1 总则

1. **用户视角**：说会发生什么、用户得到什么、下一步做什么；不描述内部实现（不出现 daemon、快照、槽位、链、缓存键、字段名、原始错误码等）。
2. **克制**：遵守 `GUI-STYLE.md` 铁律 10——只保留操作与状态必需的文字；不重复标题/控件名/当前状态，不加无信息增量的副标题与说明。
3. **一致**：一个概念只用术语表中的一个词；同一动作在三端使用同一动词；不因平台不同写两套同义译文。
4. **像人话**：中文自然流畅、去翻译腔；英文简洁主动；错误与确认给出具体对象、后果与下一步；不甩锅、不恐吓、不空泛。
5. **语义清楚优先于礼貌套话**：少用“请”“成功”“出错了”；直接说结果、条件和动作。
6. **符号节制**：非必要不得使用 `--`、`[]`、`()`、破折号、引号等特殊符号破坏句子整体性；仅用于特殊指代、特殊说明或技术语法场景（详见 4.5）。

### 4.2 全量术语表

> 术语/字段不自明时（例如“跨会话记忆”“独立工作区”），除登记术语与 key 外，还须为该 key 设 `needsDescription: true`，并在每个已支持语言提供对应语言的 `description`（一句话说明用途/后果），由 `describe(key)` 与 `sunshinex i18n` 统一提供；组件/技能不得另写一份硬编码说明。

> 规范优先：界面/提示/错误/帮助中出现以下概念时使用右列规范词；迁移旧文案时按此收敛。标注“保留原样”的技术专名不做翻译。

#### 4.2.1 核心概念

| 概念 | 中文规范 | English 规范 | 说明与避免 |
|---|---|---|---|
| 产品 | Sunshinex | Sunshinex | 产品名不再全大写；CLI 命令写 `sunshinex` |
| Sunx | Sunx | Sunx | 品牌统一 `Sunx`，不写 `SUNX`；中文界面亦用 `Sunx` |
| 工作区项目 | 工作区项目 | Workspace project | 已登记项目条目：显示名 + 设备 + 源文件夹；不单说“项目”混淆 |
| 工作区 | 工作区 | Workspace | 默认工作区；远程工作区 |
| 会话 | 会话 | Session | 持久化会话；新会话；不用“对话”泛指会话 |
| 智能体 | 智能体 | Agent | 子智能体 Subagent；内置角色用角色名 |
| 智能体团队 | 智能体团队 | Agent Teams | 团队领导者 Team leader；成员 Members；团队章程 |
| 外置智能体 | 外置智能体 | External agent | 不用“外部智能体” |
| 群组 / 群聊 | 群组 / 群聊 | Group / Group chat | 群组是实体；群聊是界面；默认群组 |
| 通道 | 通道 | Channel | 机器人通道；聊天通道；平台 |
| Sunx 品性 | 品性 | Charter | 仅 Sunx 用“品性”；团队用“章程” |
| 团队章程 | 团队章程 | Team charter | 目标、流程与交接规则 |
| 指令正文 | 指令正文 | Instructions | 不叫“指令快照” |
| MCP 服务器 | MCP 服务器 | MCP server | MCP 保持大写 |
| 模型提供方 | 提供方 | Provider | 不用“供应商/服务商” |
| 提示词策略 | 提示词策略 | Prompt policies | 不用“提示词政策” |
| 全局规范 | 全局规范 | Global norms | 全局规范（AGENTS.md） |
| 技能 / 插件 / 工具 | 技能 / 插件 / 工具 | Skill / Plugin / Tool | 插件“启用/停用”，不说“开启/关闭插件” |
| 定时任务 | 定时任务 | Scheduled task | 任务板 Task board |
| 后台任务 / 后台命令 | 后台任务 / 后台命令 | Background task / command | 不暴露任务文件路径 |

#### 4.2.2 通用动作与状态

| 中文规范 | English 规范 | 说明 |
|---|---|---|
| 保存 / 取消 / 关闭 | Save / Cancel / Close | 按钮无结尾标点 |
| 创建 / 添加 / 新建 | Create / Add / New | 对象明确时用动词+对象：新建会话、添加模型 |
| 编辑 / 配置 | Edit / Configure | 设置=Settings，配置=Config |
| 删除 / 移除 / 卸载 / 清除 | Delete / Remove / Uninstall / Clear | 删除=持久对象；移除=从名单摘除；卸载=插件/应用；清除=清空凭据或配置 |
| 启用 / 停用 / 已启用 / 已停用 | Enable / Disable / Enabled / Disabled | 不再用“禁用/关闭”作设置态 |
| 刷新 / 重新读取 / 恢复默认 / 重置 | Refresh / Reload / Restore default / Reset | 刷新=重新拉取；重新读取=重新读盘；重置=清空为初始 |
| 已保存 | Saved | 优先结果+对象：如“通道已保存”，不用“操作成功” |
| 测试 / 测试连接 | Test / Test connection | 不写“检测一下” |
| 重试 / 返回 / 下一步 / 完成 | Retry / Back / Next / Done | |
| 搜索 / 筛选 | Search / Filter | |
| 加载中… | Loading… | 省略号用单个 `…`；不写“加载数据中…” |
| 无匹配结果 / 暂无数据 | No matches / No data yet | 空态规则见 4.6 |
| 默认 / 可选 | Default / Optional | 中文统一“默认”，不上屏“缺省” |
| 名称 / 描述 / 版本 / 状态 | Name / Description / Version / Status | |
| 复制 / 打开 | Copy / Open | |

#### 4.2.3 设置与资源

| 中文规范 | English 规范 | 说明 |
|---|---|---|
| 显示名称 / 模型标识 | Display name / Model ID | 模型标识是 API 参数名时保留说明 |
| Base URL / API 密钥 / 模型 / 模型列表 | Base URL / API key / Model / Models | Base URL 保留原样；API 密钥 |
| 上下文窗口 / 最大输出 tokens | Context window / Max output tokens | 数字由 Intl 格式化 |
| 图片输入 / 视频输入 / 更多参数 | Image input / Video input / More parameters | |
| 思考强度 | Reasoning effort | 档位：不开启 / 最低 / 低 / 中 / 高 / 超高 / 最高 |
| 默认模型 / 默认思考强度 / 默认推理等级 | Default model / Default reasoning effort / Default reasoning level | 档位：小 / 中 / 大 |
| 语音模型 / 语音输入 | Voice models / Voice input | 流式 / 批量；流式转写模型 / 批量转写模型 |
| 传输 / 命令 / 参数 / 环境变量 / 请求头 | Transport / Command / Args / Env / Header keys | 环境变量键值对；不展示密钥值 |
| 工具开关 / 配置 / 源码 | Tool toggles / Config / Source | 插件与 MCP 设置 |
| 预设智能体 / 方言 | Preset agents / Dialect | |
| 跨会话记忆 / 独立工作区 / 执行器 | Cross-session memory / Isolated workspace / Executor | 跨会话记忆为角色跨会话保留自己的记忆，与主对话记忆分开；独立工作区为在单独 Git 工作树中运行，不干扰当前工作区；两者 `needsDescription: true` 且 en/zh 双语 description；不再用“自有记忆/隔离”作界面名称 |
| 记忆 / 记忆索引 | Memory / Memory index | 不暴露环境变量槽名 |
| 模型与提供方 | Models & providers | Provider 设置页标题 |

#### 4.2.4 权限、审批与会话控制

| 中文规范 | English 规范 | 说明 |
|---|---|---|
| 权限模式 | Permission mode | 统一英文为 Permission mode；Access mode 退出界面文案；中文不写“访问模式” |
| 只读 / 接受编辑 / 完全访问 | Read-only / Accept edits / Full access | 同屏统一；中文不写“只读模式/编辑模式”混用 |
| 审批 / 批准 / 拒绝 | Approval / Approve / Deny | |
| 询问 / 允许 / 始终允许 | Ask / Allow / Always allow | 不使用含糊的 OK |
| 待审批 / 待确认 | Pending approval / Pending confirmation | 仅用于状态标签 |
| 计划模式 / 计划书 | Plan mode / Plan document | 计划书结构策略 |
| 上下文压缩 | Context compaction | 用户面不显示“压缩块/链/槽位” |
| 持久记忆 / 本会话开启 / 关闭 | Persistent memory / On for this session / Off | 不暴露环境变量槽名 |

#### 4.2.5 应用与远程资源

| 中文规范 | English 规范 | 说明 |
|---|---|---|
| 设备 / 此电脑 / 源文件夹 | Device / This PC / Source folder | 工作区项目三要素 |
| 远程主机 / 主机名或 IP / 用户名 / 可选端口 | Remote hosts / Hostname or IP / Username / Optional port | 不再写“端口（可选）”等括号形式 |
| 认证方式 / 代理 / 密钥文件 / 密码 / 可选 SSH 私钥路径 / 可选密钥口令 / SSH 密码 | Authentication / Agent / Key file / Password / Optional SSH key path / Optional key passphrase / SSH password | 凭据只显示已配置，不显示明文 |
| 远程访问 / 自定义域名 / 自定义域名隧道 | Remote access / Custom domain / Custom domain tunnel | |
| Cloudflare 隧道 token / 本机服务地址 | Cloudflare tunnel token / Local service URL | 不输出 token |
| 启用自定义域名 / 停用自定义域名 / 刷新链接 / 停止远程访问 / 手机扫码 / 手机已连接 | Enable custom domain / Disable custom domain / Refresh link / Stop remote access / Phone scan / Phone connected | |
| 平台 / 飞书 / Telegram | Platform / Feishu / Telegram | Telegram 原样 |
| 应用名称 / App ID / App Secret / Bot Token | App name / App ID / App Secret / Bot Token | 保留技术名；值不回显 |
| 会话模式 / 普通会话 / Sunx 编排 | Session mode / Standard chat / Sunx orchestration | |
| 准入 / 仅首次对话用户 / 自定义白名单 / 不限 / 白名单 userIds | Admission / First respondent only / Custom allow-list / Open to everyone / Allowed user IDs | 不写 open access 等混杂 |
| 聊天命令 / 创建方式 / 快速创建 / 自主创建 | Chat commands / Create method / Quick create / Manual setup | |
| 权限检查 / 已开通 / 缺失 / 需自行确认 / 必须 / 可选 | Permissions / Granted / Missing / Unverified / Required / Optional | |
| 删除通道 | Delete channel | 破坏性按钮直接用动作 |
| 默认群组 / 新建群组 / 群组名称 / 群聊设置 | Default group / New group / Group name / Group settings | |
| 工作区项目 / 创建项目 / 项目名称 / 选择文件夹 / 添加远程设备… | Workspace project / Create project / Project name / Choose folder / Add remote device… | 打开弹窗的菜单项带 `…` |

#### 4.2.6 技术专名与保留原样

- 产品与协议：`Sunshinex`、`sunshinex`、`Sunx`、`MCP`、`API`、`URL`、`ID`、`JSON`、`SSH`、`HTTP`、`CLI`、`GUI`、`TUI`、`Cloudflare`、`Feishu`、`Telegram`、`AGENTS.md`。
- 用户配置字段：`Base URL`、`App ID`、`App Secret`、`Bot Token`、`Cloudflare tunnel token`；密钥值永不回显。
- 命令/参数/路径/代码语法在中文句子中保持原样，不与中文粘连，必要时用反引号或独立行展示。
- 不把内部名（daemon、snapshot、slot、chain、steer、env 行、config-changed、slug、spec 字段名）上屏。

### 4.3 中文风格规则

- **语气**：直接、自然、平和；用无主语祈使句或“你”，不使用“您”；不装可爱、不训斥、不空泛道歉。
- **句式**：动词优先（“保存”而非“进行保存”）；去翻译腔（少用“被…所”“该功能”“将会”“进行一个…”）；先说结果/条件，再说限制；长条件拆成两句。
- **标点**：完整中文句子用全角标点 `，。！？：；`；标签、按钮、表头不加结尾标点；省略号用单个 `…`；中英文/数字之间加半角空格（如 `MCP 服务器`、`3 个会话`）；中文文案中不堆叠括号与破折号（见 4.5）。
- **数字与单位**：数字走 `Intl.NumberFormat`；时间/文件大小等带单位用自然中文（“3 秒”“12 个会话”），不写 `3s`。
- **错误**：具体对象 + 原因/影响 + 可操作下一步；写“无法保存，缺少 API 密钥”，不写“保存失败”“出错了”。

### 4.4 English 风格规则

- **大小写**：标签、按钮、菜单、表头用 sentence case（只首词及专名/缩写大写）；专名与缩写按 4.2.6。
- **语气**：直接祈使句或第二人称 `you`；主动语态；不用 `Please` 填充；不写 `the user`；少用空泛 `Successful`。
- **标点**：标签/按钮/表头不加句号；完整句子结尾加 `.`；省略号单个 `…`；不主动使用破折号，确需转折/解释时拆句；不用感叹号。
- **数字与格式**：数字/日期走 `Intl`，列表走 `formatList`；不手拼复数（`1 session` / `2 sessions` 由复数变体处理）。
- **错误**：说明什么没能完成、为什么/影响、下一步怎么做；例如 `Couldn't save because the API key is missing. Enter a key and try again.`

### 4.5 符号使用规则（硬性）

- **总则**：非必要不得使用 `--`、`[]`、`()`、破折号 `—`/`——`、斜杠链 `/` 等特殊符号破坏句子整体性；引号仅用于特殊指代。
- **允许的例外（仅三类）**：
  1. **特殊指代**：精确引用对象名、字段名、用户输入名或界面标签时，使用引号（中文用 `「」`，英文用双引号 `""`）；不用于强调、不叠加其他符号。
  2. **特殊说明**：确需括号的限定（单位、缩写、技术例外）优先改写为自然语序；例如写“可选端口”“可选 SSH 私钥路径”，不写“端口（可选）”；英文写 `Optional port`，不写 `Port (optional)`。只有无法自然改写时才用括号。
  3. **技术语法**：CLI 命令与 flag（如 `--json`）、代码、JSON、数组/类型语法、Markdown 链接 `[]()` 等本身依赖符号的场景原样保留。
- **禁止**：
  - 用 `--`/`——` 串接多层解释或插入吐槽；改用逗号、句号或拆句；
  - 用 `[]` 包裹说明、状态、标签提示；
  - 用括号塞重复说明、语气词或补充注释；
  - 用斜杠把多个选择串成一句（写“保存或取消”，不写“保存/取消”；文件路径、单位除外）；
  - 同一句叠加引号、括号、破折号、省略号；装饰性表情符号不进固定产品文案。
- **省略号**：仅用 `…` 表示加载中/截断/打开弹窗，不写 `...`。

### 4.6 分场景写作规范

| 场景 | 规则 | 反例 → 正例 |
|---|---|---|
| 字段标签 | 名词短语；不加冒号/句号；可选用自然前缀（可选端口）；英文 sentence case | `Name：` → `名称`；`Port (optional)` → `可选端口` / `Optional port` |
| 按钮/操作 | 动词+对象，对象明确；破坏性按钮直接写动作，不用“确定”；异步按钮保持原名+loading，不换字 | `确定` → `删除通道` |
| 说明/hint | 只写不可从界面推导的后果或限制；不复述标签；完整句加句号，短语不加；尽量不用括号 | `点击保存按钮保存设置` → `保存后对新会话生效` |
| 状态/成功回执 | 具体结果+对象；不用空泛“成功” | `操作成功` → `通道已保存` |
| 错误 | 原因/影响 + 下一步；字段错误就近说明；不贴原始错误码、堆栈、内部路径；支持参数占位 | `HTTP 409: CONFLICT` → `已有同名通道，请直接编辑已有通道，或换一个名称` |
| 确认/破坏性操作 | 标题写动作；正文写具体对象、不可逆/影响范围、恢复可能；确认按钮重复动作；高风险二次确认 | `确定要删除吗？` → `删除通道「研发群」？聊天绑定和工作区会话记录会一并移除，此操作无法撤销。` |
| 警告/风险 | 说明风险、作用范围和用户能做的控制；不夸大不隐瞒 | `该操作有风险` → `完全访问允许聊天在该工作区执行命令并写文件，不再逐条确认。` |
| 空态/加载/不可用 | 空态：缺什么 + 一个下一步动作（可无）；加载：`加载中…`；不可用：原因 + 可做动作；无匹配：说明可调整什么 | `出错了` → `加载失败，请检查网络后重试` |
| 审批/询问 | 展示具体操作、对象、范围；选项用明确语义（批准/拒绝/始终允许）；给出风险理由 | `允许？` → `是否允许运行此命令？` + 操作摘要 |
| CLI | 帮助用命令原型+一行说明；人类模式错误 `error: <原因与下一步>`；表格头简短；命令/参数/路径不翻译；`--json` 机器字段稳定英文 | `保存失败` → `error: cannot save because the API key is missing` |
| TUI | 复用同一术语和错误结构；按终端宽度换行/精简，不另造同义译文；状态行短句 | 长句堆叠 → 一行结果 + 缩进下一步 |
| 壳/通知 | 同双语规则；系统通知一句结果 + 可识别对象；打开对话框的菜单项加 `…` | `Something went wrong` → `无法打开 Sunshinex 窗口，请重试` |

### 4.7 错误文案结构

- 结构：**对象/操作 + 原因或影响 + 下一步**（可省略不影响理解的部分）。
- 校验错误：就近字段说明，直接给约束；不责备用户（写“端口必须是 1 到 65535 的整数”，不写“你输入错了”）。
- 网络/服务错误：说明无法连接/超时及可检查项（网络、Base URL、密钥、服务状态）。
- 冲突/状态错误：说明已有什么、怎样继续（编辑已有、换名、先归档再删除）。
- 权限/安全错误：说明被什么规则阻止、如何调整权限或配置；不透露内部检测实现。
- 未知兜底：`操作未完成，请稍后重试。` / `That didn't work. Try again.`；禁止直接显示 stack、exit code、内部 code。
- 若需排障 ID，后续由专门诊断字段承载，不塞进用户句子。

### 4.8 禁止项

- 不把内部实现词/标识上屏：`daemon`、`config-changed`、快照/冻结/槽位/链/缓存键、字段名、内部 slash id、错误码、退出码、临时文件路径、`spec`、`slug`、`env` 行、`NOT_IN_CATALOG` 等。
- 不翻译模型生成正文、思考、工具输出、提示词与写链文本。
- 不把句子片段跨 key 字符串拼接（语序随语言变化）：整句进 key，动态值走参数；列表用 `formatList`（连接符属格式化域单点豁免，不入词库）。
- 不手写数字/日期/复数单位；走 `Intl`。
- 不靠截断适配布局：先写短，必要时提供专用短 key 或换行，不静默截断半句。
- 不混用同义词：默认/缺省、启用/开启、停用/禁用、删除/清除/移除、Sunx/SUNX、品性/章程等按术语表。
- 不违反 4.5 符号节制。

### 4.9 评审清单

1. 是否只保留必需信息？删掉后用户会失去操作或误判后果吗？
2. 术语是否符合术语表？三端动词是否一致？
3. 中文是否自然无翻译腔；英文是否 sentence case、主动、简洁？
4. 错误是否有下一步？确认/警告是否说清对象与后果？按钮是否明确动作？
5. 是否暴露内部术语/ID/路径/原始错误？
6. 动态值是否全部走参数？中英文占位符是否对等？长度是否在约束内？
7. 是否存在不必要的 `--`、`[]`、`()`、破折号、斜杠、引号或符号叠加？是否可用自然语序改写？
8. 对需要解释的术语/字段，是否已设 `needsDescription: true` 并在每个支持语言写好 `description`？界面/技能是否通过 `describe(key)` 或 `sunshinex i18n` 获取，而不是在组件/技能里另写一份说明？

### 4.10 与现有规则衔接

- 与 `GUI-STYLE.md` 铁律 9（四档提示色）和铁律 10（界面文案克制）同向；产品语言规范补充术语、语气、句式与双语规则。
- 与 `AGENTS.md §14` 隔离：本手册只管外观文案；提示词与写链英文单语守卫不缩小。
- 旧文案迁移时按本手册逐条打磨，不做一次性全量重写；历史截图与旧文档不追改。
- 新概念先登记术语表与 key，再写文案；不先造词再补表。

---

## 5. 迁移路线与二期兼容清零

### 5.1 迁移原则

- 小步、按领域、双轨兼容；不一次性替换现有 `t(en, zh)`。
- 新代码只用新词库；旧调用点按领域迁移，迁移一块顺手按第 4 节打磨一块。
- 提示词/写链英文单语、前缀缓存不变量、`--json` 机器契约、壳零编译期耦合全程不变。
- 每阶段可独立发布与回退；迁移不混入无关重构；测试中的旧文案断言随同域迁移更新。
- P0–P4 为一期迁移；P5 为**二期历史兼容清零**，在全部迁移完成且兼容窗结束后执行。

### 5.2 分阶段路线

| 阶段 | 内容 | 退出条件 |
|---|---|---|
| **P0 词库基座** | 建 `src/i18n/` 新模块：消息注册表、`en`/`zh` locale 包、`msg(key, params)`、类型与占位符/复数校验、构建生成壳 JSON 与查询索引；旧 `t()` 桥保留 | 类型/占位符/全量 key 覆盖测试通过；build、selfcheck、arch-check 通过；行为零变化 |
| **P1 核心词库 + GUI 先行** | 落地公共术语、常用动作/状态/审批/错误 key；GUI 核心设置页与通用组件先用新词库；需要用户解释的标签登记 `needsDescription` 与双语 description（首批含跨会话记忆、独立工作区）；按语境拆分英文重名冲突 | 核心共享词不再手写；需要解释的 key 说明随语言切换；GUI 中英文切换回归通过；旧生成目录仍兼容 |
| **P2 daemon 结构化提示** | notice/错误回执增加可选 `i18n` sidecar（key+params），写链英文不变；GUI/TUI/CLI 共用渲染器；逐批迁移固定提示，旧正则表冻结不再新增 | 新固定提示无 sidecar 即测试失败；旧 journal 兜底通过；GUI/TUI 同事件渲染一致 |
| **P3 CLI/TUI + Electron 壳** | CLI 人类模式帮助/表格/错误、TUI 状态与提示接入新词库；壳消费构建期 JSON artifact 渲染菜单/托盘/对话框/通知；语言选项从 locale 注册表生成 | CLI/TUI 双语验收；壳中英文菜单/对话框可见生效；`--json` 机器契约不变 |
| **P4 全量清扫 + 查询面切换** | 按领域迁移剩余硬编码与 `t()`；组件里散写的说明文案迁入对应 key 的 `description`；creator skills 迁移到 `sunshinex i18n --keys`；旧扫描生成器与 legacy 正则表按兼容窗收缩 | 硬编码清单清零或有据豁免；需要解释的 key 无组件内硬写说明；新代码禁止内联 `t()`/裸用户文案；`arch-check` 全过 |
| **P5 二期：历史兼容清零** | 等所有迁移完成且旧数据兼容窗结束后，删除全部迁移桥与历史兼容层（清单见 5.3） | 单一系统运行，无 legacy 分支/映射表/双语文案 API；全部测试与门禁通过 |

### 5.3 P5 二期历史兼容清零清单（完成后移除）

以下均为迁移期临时物，迁移完成后在二期一次性清除，不保留双轨：

1. `src/i18n/index.ts` 中旧 `t(en, zh)` 双字面量导出及全部残留调用点；所有代码只使用 `msg(key, params)`。
2. `src/i18n-catalog.generated.ts` 与 `scripts/i18n-catalog.mjs` 静态 `t(en, zh)` 扫描生成器及 package scripts 中的对应调用；由新词库构建生成器替代。
3. `sunshinex i18n --labels` 兼容别名与英文反查索引；只保留 `--keys`（以及必要的显式分页/全量列举），creator skills 全部改用稳定 key 或词库查询结果。
4. `gui/src/i18n-notice.ts` 正则提示映射表及旧事件 legacy 匹配分支；daemon 新提示全部携带 sidecar。
5. 迁移期旧事件/旧 journal 的 legacy 映射兜底（保留期结束后）；旧持久事件如缺 sidecar 仅显示规范英文原文，不保留历史翻译表。
6. 迁移期允许清单/豁免：`arch-check` 中的内联 `t()`、硬编码用户文案、legacy 正则条目的临时豁免项；所有临时豁免清空。
7. 旧重复目录/旧语言分支：任何以 `language === 'zh'` 判定显示文案的散写分支、旧生成目录查询路径与相关测试夹具。

**清零回执（2027-01-01，P5 收官）**

| # | 清单项 | 批次 / 提交 | 结果 |
|---|---|---|---|
| 1 | `t(en, zh)` 导出与残留调用点 | 批A `834ca23a` | 导出与调用点删除，只余 `msg(key, params)` |
| 2 | 旧 KV 目录与静态扫描器 | 批C `2b0273ce` | `src/i18n-catalog.generated.ts`、`scripts/i18n-catalog.mjs` 删除，`scanFile` 内联 sweep |
| 3 | `--labels` 别名与英文反查索引 | 批B `c8bd1719` | `lookupLabel` 与 `--labels` 分支删除，只留 `--keys` |
| 4 | `gui/src/i18n-notice.ts` 正则表与 legacy 分支 | 批D `3512f729` | 整文件删除；`renderNoticeText` legacy 臂退役；`/context` 整块回英文原文 |
| 5 | 旧事件/旧 journal 的 legacy 映射兜底 | 批D `3512f729` | 缺 sidecar 或未知 key → 英文原文（§5.4） |
| 6 | 迁移期允许清单/临时豁免 | 随各批清退 | sweep 位点只余 2 处注释/模板串伪影（`src/config/settings.ts`、`src/tui/session.ts`），`exempt` 恒空；旧模式表终值锚随文件删除 |
| 7 | 旧重复目录/`language === 'zh'` 散写分支 | 批C `2b0273ce` + 批F `e4a21936` | 旧目录删除；显示分支迁词库，格式域/数据契约/wire 回落/语法尾段登记豁免 |

- 保留的非兼容单点未动：链/模型观察与 `--json` 机器字段规范英文、sidecar 缺失/未知 key 时英文原文运行时兜底、Electron 壳构建期 JSON artifact 与语言注册表。
- 已删除：`t(en, zh)` 桥、`--labels` 别名、`i18n-catalog` 旧目录与扫描器、`i18n-notice` 正则表整文件。

**保留的非兼容单点（不属于历史兼容）**：

- 链/模型观察与 `--json` 机器字段中的规范英文（§14 与自动化契约要求）。
- sidecar 缺失或 key 渲染失败时的单一运行时兜底：显示规范英文 `text`/`error`，以及缺失 locale 时的 `en` 回退与缺失 key 的 key 诊断。它们是运行安全网，不是第二套翻译系统。
- Electron 壳消费的构建期 JSON artifact 与语言注册表（正式架构）。

### 5.4 兼容与数据边界

- sidecar 为可选增量字段：旧客户端忽略；旧 daemon 无 sidecar 事件在迁移期可经 legacy 表显示；新客户端可兼容旧 daemon 与新 daemon。
- 写链/模型观察保持英文单语，不因显示语言变化；前缀缓存与压缩/恢复快照字节稳。
- 迁移期间 `--labels` 与 `--keys` 并存；P5 删除 `--labels` 后 creator skills 已不依赖它。
- 旧会话/journal 回放：迁移期按 sidecar → legacy 表 → 英文原文；P5 后旧事件无 sidecar 显示英文原文，不做历史翻译重建。
- P5 后现状（2027-01-01）：无历史翻译重建，缺 sidecar 一律显英文原文；`t(en, zh)` 桥、`--labels`、`i18n-catalog` 目录/扫描器与 `i18n-notice` 正则表均已删除（清零回执见 §5.3）。

---

## 6. 守卫、测试与多语言扩展

### 6.1 词库自检

- key 唯一、合法命名空间、元数据 `context`/`surface`/`params` 必填。
- `en`/`zh` 全量对等覆盖；占位符集合与参数 schema 一致；复数变体齐全；`needsDescription: true` 的 key 在所有支持 locale 具备非空 `description` 且占位符一致；无未使用 key 报告（按阶段清理）。
- 有词库 description 的 key，组件/CLI/TUI/壳不得另写一份同义说明；`describe(key)` 与 `sunshinex i18n` 的 `descriptions` 结果一致。
- 构建物（类型、查询索引、壳 JSON）与源一致；`arch-check` 校验不新鲜即失败。

### 6.2 运行时行为测试

- 缺失 key/参数/必要 description：测试失败；生产回退 `en` → key 诊断，不返回空串；`describe(key)` 无描述时返回 `undefined`。
- 语言切换：`setLanguage` 触发订阅（GUI/壳）；调用时求值，不被模块加载期冻结；`msg` 与 `describe` 随语言同步切换。
- sidecar 解析优先级：sidecar → legacy（迁移期）→ 英文原文；缺 key 的 sidecar 回退英文原文；动态参数原样保留。
- daemon 事件/journal 回放：新事件带 sidecar 本地化，旧事件兜底；写链 observation 始终英文。
- CLI：人类模式按语言渲染；`--json` 字段与英文 `error` 不随语言变化；壳 JSON artifact 语言切换与菜单渲染。
- Creator 查询：`--keys` 命中/缺失/歧义；迁移期 `--labels` 兼容测试。

### 6.3 机械门禁（并入 `arch-check` 或独立 copy-check，随迁移收紧）

- 新增用户可见文案必须引用词库 key；禁止新增硬编码用户文案与内联 `t(en, zh)`；旧调用点允许清单只减不增。
- 需要解释的 key 必须有 `needsDescription` + 全 locale `description`；禁止在组件/技能内另写该键的本地化说明（检查同义说明字面量/硬编码 hint）。
- daemon 固定用户提示必须带 `i18n` sidecar；禁止向 legacy 映射表新增条目。
- 禁用内部术语上屏扫描（daemon、config-changed、快照、槽位、slug、原始错误码等；技术专名与配置字段例外）：守卫①已落地 `scripts/i18n-guards.mjs`——扫 `src/i18n/locales/*.ts` 值字符串（键名/注释不扫，`{param}` 占位符剥除后匹配），词表 = §4.2.6 内部名 + Task 4 裁定术语（快照/槽位/压缩块/会话链/系统段/SUNX/姓名），§4.2.6「spec 字段名」无固定词形不设词表（人工评审面）；命中须逐条登记 `BANNED_EXEMPTIONS`（key + 词 + locale + 理由，禁通配），豁免清单双向相等（未登记即红 + 未使用即红）；随 `scripts/i18n-sweep-coverage.mjs --check` 单入口执行。
- gui/src 裸双语字面量扫描：守卫②已落地 `scripts/i18n-guards.mjs`——扫非 test 源的双侧字符串字面量 `{ en: …, zh: … }` 对象（`texts?.text.en ?? key` 类词库取值构造不算），阈值 = 基线数（当前 0，只许降不许升）；同随 `scripts/i18n-sweep-coverage.mjs --check` 执行。
- 符号节制机械检查：用户文案与 description 中禁止装饰性 `--`、`[]`、括号堆叠、斜杠链等（命令/代码/JSON/Markdown 链接例外）。
- 既有守卫不退化：`prompt-language` 英文单语与插件技能守卫、前缀缓存稳定用例、`i18n-notice` 同源锚保留并随迁移更新。

### 6.4 多语言扩展

- 新增语言步骤：新增 `locales/<lang>.ts`（覆盖全量 key 与复数规则）→ 注册 locale → 补充该语言风格备注与术语对应表；不改组件/CLI/TUI/壳。
- locale 注册表驱动语言选择器、`--language` 校验、设置选项与回退链；`en` 为最终回退。
- 数字、日期、复数走 `Intl`，列表连接走 `formatList`（现实现 en `', '` / zh `'、'`，旧 `Intl.ListFormat` 辅助已删除）；**格式化域单点豁免**——连接符/日期/数字格式规则不进词库，新增语言需在 `formatList` 单点扩展；不写死 `en|zh` 分支（语言选择/回退/legacy 清理后仅存注册表逻辑）。
- 本期不实现 RTL，但布局不写死文本方向与字符拼接；为未来 RTL locale 预留。
- `sunshinex i18n --keys` 对任意已注册 locale 可用。
- 翻译输入包含 key、context、surface、参数与长度约束、术语表、已有 `description`；需要解释的 key 新增语言时必须补齐该语言 description；不是裸英文原文。

### 6.5 人工评审

- 新/改文案按 4.9 清单评审；GUI-STYLE 铁律 10 继续执行；术语表与新概念登记同步更新。
- 每个迁移域的验收需有实际界面/CLI/TUI 截图或输出证据，不以“编译通过”代替文案验收。

---

## 7. 风险、回退与验收

### 7.1 风险与应对

| 风险 | 应对 |
|---|---|
| 协议改动影响现网 daemon/GUI 通信 | sidecar 为可选增量；渲染器保留英文原文兜底；分阶段启用；旧端忽略新字段 |
| key 命名失误或语义漂移 | key 稳定不复用；强制 context 元数据；发布后不重命名，确需废弃走别名迁移 |
| 双语漂移/风格反弹 | 占位符与全覆盖测试、术语/禁用词/符号门禁、评审清单 |
| 大迁移冲突与回归 | 按领域小批迁移；允许清单只减不增；不与无关重构混提；每域同步更新测试 |
| 旧断言/截图/事件兼容回归 | 迁移同提交更新测试与视觉验收；旧事件兜底测试；P5 前保留兼容窗 |
| 壳与主仓耦合破坏 | 只通过构建期 JSON artifact 共享；构建新鲜度检查 |

### 7.2 回退策略

- P0–P4 每阶段均为增量：新词库与旧 `t()` 并存；出现问题时可按域回退到旧调用点，sidecar 可被渲染器忽略回退英文原文，壳可不用新 artifact。
- P2 sidecar 渲染异常时保留 legacy/英文原文兜底，不阻断会话。
- P5 历史兼容清零仅在 P0–P4 全部完成且验证通过后执行；执行后以测试与 `arch-check` 防止旧模式回流。

### 7.3 总体验收（Done 定义）

1. 固定用户文案统一收口到语义 key 词库，`en`/`zh` 完整对等，三端 + 壳 + daemon 显示提示均共用；英文重名歧义消除。
2. 第 4 节完整规范手册落地，包含术语表、双语风格、分场景规则、符号节制与评审清单；迁移域通过人工验收。
3. daemon 固定用户提示全部带结构化 sidecar；legacy 正则表不再新增并在 P5 清除。
4. 需要用户解释的 key 全部标注 `needsDescription: true` 并在每个支持语言提供 `description`，由 `describe(key)` / `sunshinex i18n` 统一提供；组件与技能无重复硬写说明。
5. 提示词与写链英文单语、前缀缓存稳定、`--json` 契约、壳零编译期耦合均不破坏。
6. 新增语言只需 locale 包 + 注册 + 风格备注，不改组件；用测试 locale 验证通过。
7. **P5 完成后**：`t(en, zh)` 兼容桥、旧生成目录/扫描器、`--labels` 别名、`i18n-notice.ts` 正则表、迁移允许清单与历史兜底全部移除，仓库只保留单一产品语言系统。
8. `pnpm build`、`pnpm test`、`pnpm arch-check`、`pnpm gui:build` 全绿；`pnpm selfcheck` 正常。
