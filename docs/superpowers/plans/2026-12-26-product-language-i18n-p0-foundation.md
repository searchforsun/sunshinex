# 产品语言词库基座（P0）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立语义 key 驱动的公共产品语言库基座：`src/i18n/` 新模块、`en`/`zh` 完整对等 locale、`msg(key, params)` / `describe(key, params)`、类型与占位符/复数/说明校验、`sunshinex i18n --keys` 稳定查询面、生成查询索引与 Electron 壳 JSON 语料 artifact，同时保留旧 `t(en, zh)` 与旧 `--labels` 行为零变化。

**Architecture:** 以 `src/i18n/messages/*.ts` 的语义消息定义与 `src/i18n/locales/{en,zh}.ts` 的译文表为唯一源；`src/i18n/index.ts` 持有语言状态并在调用时求值 `msg`/`describe`，迁移期继续导出 `t()` 兼容桥。`scripts/i18n-build.mjs` 用 TypeScript AST 读取源、做结构与占位符校验并生成 `src/i18n/generated/catalog.generated.ts`（查询索引）与 `src/i18n/generated/shell-catalog.json`（壳 artifact），由 `pnpm arch-check` 做新鲜度校验。旧 `scripts/i18n-catalog.mjs`、旧 `I18N_CATALOG` 与 `--labels` 在 P0 期间保持原行为，等待 P4/P5 清除。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.9、node:test、React 18 + Vite/vitest、Electron 壳；零新依赖（仅复用现有 devDependency `typescript` 做 AST 生成）。

**Spec:** `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（P0 对应 §3.1–§3.4、§3.7、§5.2 P0 行、§6.1）

## Phase 范围说明

这份计划只实现 spec 的 **P0 词库基座**，它本身产生可独立验证、行为零变化的软件。后续阶段各自出详细计划，不混入本计划：

| 阶段 | spec 内容 | 与本计划衔接点 |
|---|---|---|
| P0 本计划 | 新 `src/i18n/` 模块、双语 locale、`msg`/`describe`、校验、生成器、`--keys`、壳 JSON artifact、旧桥保留 | 本节全部任务 |
| P1 | 核心词库 + GUI 先行（术语、动作、`needsDescription` 首批、英文重名拆分） | 直接向 `src/i18n/messages/*`、`locales/*` 增 key，GUI 改用 `msg`/`describe` |
| P2 | daemon 结构化 `i18n` sidecar + `render.ts` 共享渲染器 | 消费本计划生成的 key 与 `describe`；新增 `render.ts` |
| P3 | CLI/TUI + Electron 壳接入（壳读取 JSON artifact、语言选项注册表化） | 壳直接读取 `src/i18n/generated/shell-catalog.json`（打包时经 electron-builder 复制） |
| P4 | 全量清扫 + creator skills 迁移到 `--keys` + legacy 收缩 | creator skills 从 `--labels` 切到本计划实现的 `--keys` |
| P5 | 二期历史兼容清零（删 `t()`、旧扫描生成器、`--labels`、`i18n-notice` 正则表） | 删除本计划保留的兼容桥与旧 `i18n-catalog.mjs` |

## Global Constraints

- **工作树可能有并行会话未提交改动**（`git status` 常不干净）：每个任务只 `git add` 本任务列出的文件，提交前 `git diff --cached --stat` 核对；禁止顺手提交无关文件。
- **零新依赖**；仅复用现有 `typescript` devDependency；不修改运行时 `package.json` 依赖清单。
- **行为零变化（P0 红线）**：旧 `t(en, zh)`、`parseLanguage`（显式 `en`→en，未设/未知→zh）、旧 `--labels` 查询结果、CLI `--json` 字段、提示词/写链英文单语全部保持不变。P0 只新增能力。
- **提示词/写链恒英文（AGENTS.md §14）**：`src/i18n/` 只服务界面外观；不得用于任何 prompt/chain 文本；不得改变前缀缓存快照（AGENTS.md §10）。
- **类型与校验失败即红**：缺 key、占位符集合不符、参数类型不符、plural 变体缺失、`needsDescription` 缺对应语言 description 必须在编译或测试/生成阶段失败。
- **生成物必须同步提交**：修改 `messages/` 或 `locales/` 后运行 `pnpm gen:i18n`，把 `src/i18n/generated/catalog.generated.ts` 与 `shell-catalog.json` 一起提交；`pnpm arch-check` 会拦截陈旧生成物。
- **测试命令模板**（在仓库根执行；Windows 绝对 preload 防套件外直跑失败）：`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs <dist 测试文件>`。若本任务改了 `messages/`/`locales/`，先 `pnpm gen:i18n`（`pnpm build` 已包含）。
- **平台约束**：路径一律 `path.join/resolve`；脚本纯 node 内置 + `typescript`；无 shell 语法依赖；文件 LF（`.gitattributes` 已管）。
- **提交信息**中文 conventional，每任务收尾提交一次。

## 文件结构（本计划新增/修改）

```text
src/i18n/types.ts                       # 消息元数据、locale 值、MessageTable、QueryIndexEntry 共享类型
src/i18n/define.ts                      # defineMessages：定义期键/元数据/复数参数合法性校验
src/i18n/messages/common.ts             # P0 基础动作/字段/加载文案定义
src/i18n/messages/settings.ts           # P0 needsDescription 首批（跨会话记忆、独立工作区）
src/i18n/messages/notices.ts            # P0 复数通知样例
src/i18n/messages/errors.ts             # P0 带参错误样例
src/i18n/messages/index.ts              # MESSAGES 聚合 + MessageKey 联合类型
src/i18n/locales/en.ts                  # 英文 locale（全量覆盖 + description + 复数变体）
src/i18n/locales/zh.ts                  # 中文 locale（全量覆盖 + description + other）
src/i18n/catalog.ts                     # LOCALES 注册表、Language 类型、isLanguage、FALLBACK_LANGUAGE
src/i18n/index.ts                       # 由 src/i18n.ts 迁入：语言状态 + msg/describe + t() 兼容桥 + parseLanguage
src/i18n/validate.ts                    # validateCatalog：结构/占位符/复数/needsDescription 校验
src/i18n/format.ts                      # Intl 数字/日期/列表/复数选择辅助
src/i18n/index.test.ts                  # 语言注册表、msg、describe、运行时回退测试
src/i18n/validate.test.ts               # 校验规则正反用例
src/i18n/format.test.ts                 # Intl 格式化用例
src/i18n/generator.test.ts              # 生成器产物/陈旧检测/仓库生成物新鲜度用例
src/i18n/generated/catalog.generated.ts # 自动生成、提交：查询索引（CLI --keys 消费）
src/i18n/generated/shell-catalog.json   # 自动生成、提交：Electron 壳 JSON 语料 artifact
scripts/i18n-build.mjs                  # 新生成器（AST 解析 + 校验 + 生成 + --check）
scripts/i18n-catalog.mjs                # 修改：旧扫描器跳过新生成文件，避免误收 en/zh 对
src/cli/commands/i18n.ts                # 新增 --keys；沿用旧 --labels/旧目录不变
src/cli/commands/i18n.test.ts           # 新增 --keys 用例；旧用例显式钉语言
src/cli/invoke.ts                       # 语言校验/用法文本改由 SUPPORTED_LANGUAGES 驱动；i18n 用法行加 --keys
src/cli/flag-validation.test.ts         # 注册表语言合法性用例
gui/src/i18n.ts                         # 转出新 API + initGuiLanguage 用 isLanguage
gui/src/i18n-adapter.test.ts            # GUI 适配层转出 msg/describe/isLanguage 用例
package.json                            # gen:i18n/build/test/selfcheck/cli/arch-check 接入新生成器
AGENTS.md                               # §15 锚点表新增 P0 词库守卫行
docs/superpowers/specs/2026-12-25-product-language-i18n-design.md  # 状态行标注 P0 计划已产出
```

---

## Task 1: `src/i18n/` 模块迁移与类型/双语 locale/msg/describe 基础

**Files:**
- Create: `src/i18n/types.ts`
- Create: `src/i18n/define.ts`
- Create: `src/i18n/messages/common.ts`
- Create: `src/i18n/messages/settings.ts`
- Create: `src/i18n/messages/notices.ts`
- Create: `src/i18n/messages/errors.ts`
- Create: `src/i18n/messages/index.ts`
- Create: `src/i18n/locales/en.ts`
- Create: `src/i18n/locales/zh.ts`
- Create: `src/i18n/catalog.ts`
- Create: `src/i18n/index.ts`（内容 = 原 `src/i18n.ts` 迁移 + 新 API）
- Delete: `src/i18n.ts`
- Test: `src/i18n/index.test.ts`

**Interfaces:**
- Consumes: 现有 `src/i18n.ts` 的 `Language`、`getLanguage()`、`setLanguage(lang)`、`subscribeLanguage(fn)`、`t(en, zh)`、`parseLanguage(raw)`。
- Produces: 全部旧导出（路径 `src/i18n` 不变）+ `msg<K extends MessageKey>(key: K, ...args: MsgArgs<K>): string`、`describe<K extends MessageKey>(key: K, ...args: MsgArgs<K>): string | undefined`、`isLanguage(value: string): value is Language`、`SUPPORTED_LANGUAGES: readonly Language[]`、`LOCALES`、`MESSAGES`、`defineMessages`、`MessageKey`、`MsgParams<K>`、`FALLBACK_LANGUAGE`。

- [ ] **Step 1: 写失败测试** `src/i18n/index.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describe as describeMessage,
  getLanguage,
  isLanguage,
  msg,
  parseLanguage,
  setLanguage,
  subscribeLanguage,
  SUPPORTED_LANGUAGES,
} from './index';

test('language registry: LOCALES drives Language, parseLanguage and isLanguage', () => {
  assert.deepEqual([...SUPPORTED_LANGUAGES].sort(), ['en', 'zh']);
  assert.equal(isLanguage('en'), true);
  assert.equal(isLanguage('zh'), true);
  assert.equal(isLanguage('fr'), false);
  assert.equal(parseLanguage('en'), 'en');
  assert.equal(parseLanguage('zh'), 'zh');
  assert.equal(parseLanguage(undefined), 'zh');
  assert.equal(parseLanguage(true), 'zh');
  assert.equal(parseLanguage('fr'), 'zh');
});

test('language state: setLanguage notifies subscribers and affects later calls', () => {
  const prev = getLanguage();
  let hits = 0;
  const off = subscribeLanguage(() => {
    hits += 1;
  });
  try {
    setLanguage('en');
    assert.equal(getLanguage(), 'en');
    assert.equal(msg('common.action.save'), 'Save');
    setLanguage('zh');
    assert.equal(getLanguage(), 'zh');
    assert.equal(msg('common.action.save'), '保存');
    assert.ok(hits >= 2);
  } finally {
    off();
    setLanguage(prev);
  }
});

test('msg: interpolates params, pluralizes en, uses other for zh', () => {
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(
      msg('error.channel.duplicate', { name: 'Ops' }),
      'A channel named "Ops" already exists. Edit the existing channel or choose another name.',
    );
    assert.equal(msg('notice.chat.cleared', { count: 1 }), 'Cleared 1 queued message');
    assert.equal(msg('notice.chat.cleared', { count: 3 }), 'Cleared 3 queued messages');
    setLanguage('zh');
    assert.equal(msg('error.channel.duplicate', { name: '运维' }), '已有名为「运维」的通道。请编辑已有通道，或换一个名称。');
    assert.equal(msg('notice.chat.cleared', { count: 1 }), '已清理 1 条排队消息');
    assert.equal(msg('notice.chat.cleared', { count: 3 }), '已清理 3 条排队消息');
  } finally {
    setLanguage(prev);
  }
});

test('msg: params are typed from message metadata at compile time', () => {
  assert.equal(typeof msg('notice.chat.cleared', { count: 2 }), 'string');
  // @ts-expect-error count is declared as number
  msg('notice.chat.cleared', { count: '2' });
});

test('describe: returns localized descriptions and undefined when absent', () => {
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(
      describeMessage('settings.agent.crossSessionMemory'),
      "Keeps this role's own memory across conversations.",
    );
    assert.equal(describeMessage('settings.agent.isolatedWorkspace'), 'Runs this role in a separate Git worktree.');
    assert.equal(describeMessage('common.action.save'), undefined);
    setLanguage('zh');
    assert.equal(describeMessage('settings.agent.crossSessionMemory'), '让这个智能体跨会话保留自己的记忆。');
    assert.equal(describeMessage('settings.agent.isolatedWorkspace'), '在单独的 Git 工作树中运行。');
  } finally {
    setLanguage(prev);
  }
});

test('msg: unknown key falls back to the key and warns once', () => {
  const prev = getLanguage();
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };
  try {
    setLanguage('en');
    // @ts-expect-error unknown key is rejected by the type system
    assert.equal(msg('no.such.key'), 'no.such.key');
    // @ts-expect-error unknown key is rejected by the type system
    assert.equal(msg('no.such.key'), 'no.such.key');
    assert.equal(warnings.filter((w) => w.includes('no.such.key')).length, 1);
  } finally {
    console.warn = warn;
    setLanguage(prev);
  }
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm build`
Expected: `tsc` 失败，`src/i18n/index.test.ts` 找不到 `./index`（尚未创建目录模块）。

- [ ] **Step 3: 写共享类型与定义辅助**

`src/i18n/types.ts`:

```ts
/** 产品语言库共享类型（spec 2026-12-25 §3.2）：消息元数据、locale 值与查询索引。 */
export type ParamType = 'string' | 'number';

export type Surface = 'label' | 'description' | 'button' | 'error' | 'notice' | 'cli' | 'tui' | 'shell';

export interface MessageConstraints {
  readonly maxLength?: number;
}

export interface MessageDefinition {
  readonly params: Readonly<Record<string, ParamType>>;
  readonly surface: Surface;
  readonly context: string;
  readonly constraints?: MessageConstraints;
  readonly needsDescription?: boolean;
  readonly plural?: boolean;
  readonly pluralParam?: string;
}

export type MessageDefinitions = Readonly<Record<string, MessageDefinition>>;

export interface MessageTextEntry {
  readonly text: string;
  readonly description?: string;
}

export interface PluralEntry {
  readonly other: string;
  readonly one?: string;
  readonly zero?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
}

export type LocaleEntry = string | MessageTextEntry | PluralEntry;

/** 已支持 locale 必须拥有全部语义 key；索引签名允许额外 key 由运行时校验报告 */
export type MessageTable<K extends string = string> = Readonly<Record<string, LocaleEntry>> & Readonly<Record<K, LocaleEntry>>;

export interface QueryIndexEntry {
  readonly key: string;
  readonly params: Readonly<Record<string, ParamType>>;
  readonly surface: Surface;
  readonly needsDescription?: boolean;
  readonly plural?: boolean;
  readonly text: Readonly<Record<string, string>>;
  readonly description: Readonly<Record<string, string>>;
}
```

`src/i18n/define.ts`:

```ts
import type { MessageDefinition, ParamType, Surface } from './types';

const SURFACES: readonly Surface[] = ['label', 'description', 'button', 'error', 'notice', 'cli', 'tui', 'shell'];
const PARAM_TYPES: readonly ParamType[] = ['string', 'number'];

/**
 * 定义消息元数据并做定义期校验；返回原对象保留字面量 key/params 类型，
 * 供 MessageKey 联合与 msg(key, params) 参数类型推导（测试/构建期失败口径）。
 */
export function defineMessages<const T extends Readonly<Record<string, MessageDefinition>>>(defs: T): T {
  for (const [key, def] of Object.entries(defs)) {
    if (!/^[a-z][a-z0-9]*(\.[a-z0-9]+){2,}$/.test(key)) throw new Error(`invalid message key: ${key}`);
    if (!SURFACES.includes(def.surface)) throw new Error(`invalid surface for ${key}: ${String(def.surface)}`);
    if (typeof def.context !== 'string' || def.context.trim() === '') throw new Error(`missing context for ${key}`);
    for (const [param, type] of Object.entries(def.params)) {
      if (!PARAM_TYPES.includes(type)) throw new Error(`invalid param type for ${key}.${param}: ${String(type)}`);
    }
    if (def.plural === true) {
      const numbers = Object.entries(def.params)
        .filter(([, type]) => type === 'number')
        .map(([name]) => name);
      if (numbers.length === 0) throw new Error(`plural message ${key} requires a number param`);
      if (def.pluralParam !== undefined && !numbers.includes(def.pluralParam)) {
        throw new Error(`pluralParam ${def.pluralParam} is not a number param of ${key}`);
      }
    }
  }
  return defs;
}
```

- [ ] **Step 4: 写 P0 消息定义与双语 locale**

`src/i18n/messages/common.ts`:

```ts
import { defineMessages } from '../define';

export const commonMessages = defineMessages({
  'common.action.cancel': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for dismissing a form or dialog',
  },
  'common.action.close': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for closing a dialog or panel',
  },
  'common.action.save': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for committing edits',
  },
  'common.field.name': {
    params: {},
    surface: 'label',
    context: 'Generic label for a name field',
  },
  'common.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Status shown while content is loading',
  },
});
```

`src/i18n/messages/settings.ts`:

```ts
import { defineMessages } from '../define';

export const settingsMessages = defineMessages({
  'settings.agent.crossSessionMemory': {
    params: {},
    surface: 'label',
    context: "Agents form: switch label for keeping this role's own memory across conversations",
    needsDescription: true,
  },
  'settings.agent.isolatedWorkspace': {
    params: {},
    surface: 'label',
    context: 'Agents form: switch label for running this role in a separate Git worktree',
    needsDescription: true,
  },
});
```

`src/i18n/messages/notices.ts`:

```ts
import { defineMessages } from '../define';

export const noticeMessages = defineMessages({
  'notice.chat.cleared': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Chat command /clear finished; count is the number of queued messages removed',
    plural: true,
  },
});
```

`src/i18n/messages/errors.ts`:

```ts
import { defineMessages } from '../define';

export const errorMessages = defineMessages({
  'error.channel.duplicate': {
    params: { name: 'string' },
    surface: 'error',
    context: 'Creating or renaming a channel collides with an existing channel; name is the channel display name',
  },
});
```

`src/i18n/messages/index.ts`:

```ts
import type { MessageDefinitions } from '../types';
import { commonMessages } from './common';
import { errorMessages } from './errors';
import { noticeMessages } from './notices';
import { settingsMessages } from './settings';

export const MESSAGES = {
  ...commonMessages,
  ...errorMessages,
  ...noticeMessages,
  ...settingsMessages,
} as const satisfies MessageDefinitions;

export type MessageKey = keyof typeof MESSAGES;
```

`src/i18n/locales/en.ts`:

```ts
import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';

const en = {
  'common.action.cancel': 'Cancel',
  'common.action.close': 'Close',
  'common.action.save': 'Save',
  'common.field.name': 'Name',
  'common.status.loading': 'Loading…',
  'error.channel.duplicate': 'A channel named "{name}" already exists. Edit the existing channel or choose another name.',
  'notice.chat.cleared': {
    one: 'Cleared {count} queued message',
    other: 'Cleared {count} queued messages',
  },
  'settings.agent.crossSessionMemory': {
    text: 'Cross-session memory',
    description: "Keeps this role's own memory across conversations.",
  },
  'settings.agent.isolatedWorkspace': {
    text: 'Isolated workspace',
    description: 'Runs this role in a separate Git worktree.',
  },
} satisfies MessageTable<MessageKey>;

export default en;
```

`src/i18n/locales/zh.ts`:

```ts
import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';

const zh = {
  'common.action.cancel': '取消',
  'common.action.close': '关闭',
  'common.action.save': '保存',
  'common.field.name': '名称',
  'common.status.loading': '加载中…',
  'error.channel.duplicate': '已有名为「{name}」的通道。请编辑已有通道，或换一个名称。',
  'notice.chat.cleared': {
    other: '已清理 {count} 条排队消息',
  },
  'settings.agent.crossSessionMemory': {
    text: '跨会话记忆',
    description: '让这个智能体跨会话保留自己的记忆。',
  },
  'settings.agent.isolatedWorkspace': {
    text: '独立工作区',
    description: '在单独的 Git 工作树中运行。',
  },
} satisfies MessageTable<MessageKey>;

export default zh;
```

- [ ] **Step 5: 写 locale 注册表与入口（迁移旧 `src/i18n.ts`）**

`src/i18n/catalog.ts`:

```ts
import { MESSAGES } from './messages';
import en from './locales/en';
import zh from './locales/zh';
import type { MessageTable } from './types';

export interface LocaleDefinition {
  readonly code: string;
  readonly messages: MessageTable;
}

export const LOCALES = {
  en: { code: 'en', messages: en },
  zh: { code: 'zh', messages: zh },
} as const satisfies Record<string, LocaleDefinition>;

export type Language = keyof typeof LOCALES;
export const FALLBACK_LANGUAGE: Language = 'en';
export const SUPPORTED_LANGUAGES: readonly Language[] = Object.keys(LOCALES) as Language[];

export function isLanguage(value: string): value is Language {
  return Object.prototype.hasOwnProperty.call(LOCALES, value);
}

export { MESSAGES };
export type { MessageKey } from './messages';
```

`src/i18n/index.ts`（替代被删除的 `src/i18n.ts`）：

```ts
/**
 * 产品语言库入口（spec 2026-12-25 §3.3 / §5.2 P0）：
 * - 语言状态：进程缺省 en（CLI main 装配前按 --language/settings 显式 setLanguage；GUI 由
 *   use-appearance-sync 覆写；勿改初值，e2e.rewind 依赖 daemon 侧 en 缺省）；
 * - msg(key, params)：唯一产品文案渲染入口，调用时求值，禁止模块加载期冻结；
 * - describe(key, params)：取当前语言下该 key 的说明文本，无说明返回 undefined；
 * - t(en, zh)：迁移期兼容桥，新代码禁止新增，P5 二期清除。
 * - 仅用于界面外观；提示词与写链文案恒英文单语，不走本模块（AGENTS.md §14）。
 */
import { FALLBACK_LANGUAGE, LOCALES, MESSAGES, SUPPORTED_LANGUAGES, isLanguage, type Language, type MessageKey } from './catalog';
import type { LocaleEntry, MessageDefinition, PluralEntry } from './types';

export type { Language, MessageKey };
export { FALLBACK_LANGUAGE, LOCALES, MESSAGES, SUPPORTED_LANGUAGES, isLanguage };
export { defineMessages } from './define';
export type { LocaleEntry, MessageDefinition, MessageTable, ParamType, PluralEntry, QueryIndexEntry, Surface } from './types';

let current: Language = 'en';

export function getLanguage(): Language {
  return current;
}

const languageListeners = new Set<() => void>();

export function setLanguage(lang: Language): void {
  current = lang;
  for (const fn of languageListeners) fn();
}

/** 语言变更订阅（GUI useLanguage 响应面）；调用时求值保证热切换 */
export function subscribeLanguage(fn: () => void): () => void {
  languageListeners.add(fn);
  return () => {
    languageListeners.delete(fn);
  };
}

/** 迁移期兼容桥：旧调用点保持行为不变；新代码一律 msg(key)（P5 删除） */
export function t(en: string, zh: string): string {
  return current === 'zh' ? zh : en;
}

/**
 * CLI/settings 语言值解析：注册表内语言原样接受；未设置或未知值按产品主用户群回落 zh
 * （G14.104 行为保持）。新增语言注册进 LOCALES 即可被接受，调用点无感知。
 */
export function parseLanguage(raw: string | boolean | undefined): Language {
  if (typeof raw === 'string') {
    const normalized = raw.trim();
    if (isLanguage(normalized)) return normalized;
  }
  return isLanguage('zh') ? 'zh' : FALLBACK_LANGUAGE;
}

type ParamMap<K extends MessageKey> = (typeof MESSAGES)[K]['params'];

export type MsgParams<K extends MessageKey> = {
  readonly [P in keyof ParamMap<K>]: ParamMap<K>[P] extends 'number' ? number : string;
};

type MsgArgs<K extends MessageKey> = keyof MsgParams<K> extends never ? [] : [params: MsgParams<K>];

type RuntimeParams = Readonly<Record<string, string | number>>;

const warnedMissing = new Set<string>();

function lookupLocale(key: string, lang: Language): LocaleEntry | undefined {
  const table = LOCALES[lang].messages;
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

function resolveEntry(key: string, lang: Language): LocaleEntry | undefined {
  const own = lookupLocale(key, lang);
  if (own !== undefined) return own;
  return lang === FALLBACK_LANGUAGE ? undefined : lookupLocale(key, FALLBACK_LANGUAGE);
}

function interpolate(template: string, params: RuntimeParams): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

function pluralForm(entry: PluralEntry, category: string): string | undefined {
  switch (category) {
    case 'zero': return entry.zero;
    case 'one': return entry.one;
    case 'two': return entry.two;
    case 'few': return entry.few;
    case 'many': return entry.many;
    default: return entry.other;
  }
}

function pluralParamName(def: MessageDefinition): string | undefined {
  if (def.pluralParam !== undefined) return def.pluralParam;
  for (const [name, type] of Object.entries(def.params)) {
    if (type === 'number') return name;
  }
  return undefined;
}

function renderRawEntry(raw: LocaleEntry, def: MessageDefinition, params: RuntimeParams, lang: Language): string {
  if (typeof raw === 'string') return raw;
  if ('other' in raw) {
    const paramName = pluralParamName(def);
    const rawCount = paramName === undefined ? 0 : params[paramName];
    const count = typeof rawCount === 'number' ? rawCount : Number(rawCount ?? 0);
    const category = new Intl.PluralRules(lang).select(Number.isFinite(count) ? count : 0);
    return pluralForm(raw, category) ?? raw.other;
  }
  return raw.text;
}

function warnMissing(key: string, locale: Language): void {
  const tag = `${locale}:${key}`;
  if (warnedMissing.has(tag)) return;
  warnedMissing.add(tag);
  console.warn(`[i18n] missing ${locale} message: ${key}`);
}

/** 渲染产品文案：语义 key + 参数，调用时按当前语言求值；locale 缺条目回退 en，en 也缺显示 key */
export function msg<K extends MessageKey>(key: K, ...args: MsgArgs<K>): string {
  const params = ((args as readonly unknown[])[0] ?? {}) as RuntimeParams;
  const raw = resolveEntry(key, current);
  if (raw === undefined) {
    warnMissing(key, current);
    return key;
  }
  const def = MESSAGES[key] as unknown as MessageDefinition;
  return interpolate(renderRawEntry(raw, def, params, current), params);
}

/** 取当前语言下该 key 的用户说明文本；未提供 description 时返回 undefined */
export function describe<K extends MessageKey>(key: K, ...args: MsgArgs<K>): string | undefined {
  const params = ((args as readonly unknown[])[0] ?? {}) as RuntimeParams;
  const raw = resolveEntry(key, current);
  if (raw === undefined) {
    warnMissing(key, current);
    return undefined;
  }
  if (typeof raw === 'string' || !('text' in raw)) return undefined;
  if (raw.description === undefined || raw.description === '') return undefined;
  return interpolate(raw.description, params);
}
```

- [ ] **Step 6: 删除旧入口文件**

Run: `git rm src/i18n.ts`
Expected: `src/i18n.ts` 不存在；`src/i18n/index.ts` 成为唯一 `src/i18n` 入口，所有既有 `import ... from '../i18n'` 路径不变。

- [ ] **Step 7: 运行构建与测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/i18n/index.test.js dist/i18n.test.js`
Expected: `tsc` 零报错；`src/i18n/index.test.ts` 6 个用例全过；旧 `dist/i18n.test.js` 3 个用例全过。

- [ ] **Step 8: 提交**

```bash
git add src/i18n/types.ts src/i18n/define.ts src/i18n/messages src/i18n/locales src/i18n/catalog.ts src/i18n/index.ts src/i18n/index.test.ts
git rm src/i18n.ts
git diff --cached --stat
git commit -m "feat(i18n): 建立语义 key 词库基座(消息定义/双语 locale/msg 与 describe/语言注册表),旧 t() 桥与 import 路径保持兼容"
```

---

## Task 2: 词库校验器 `validateCatalog`

**Files:**
- Create: `src/i18n/validate.ts`
- Test: `src/i18n/validate.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `MessageDefinitions`、`MessageTable`、`LocaleEntry`、`PluralEntry`、`defineMessages`、`MESSAGES`、`en`/`zh` locale。
- Produces: `validateCatalog(messages: MessageDefinitions, locales: Readonly<Record<string, MessageTable>>): ValidationIssue[]`；`ValidationIssue` 含 `code`（`INVALID_KEY | INVALID_SURFACE | MISSING_CONTEXT | BAD_PARAMS | MISSING_LOCALE_KEY | UNKNOWN_LOCALE_KEY | EMPTY_TEXT | BAD_ENTRY_SHAPE | PLACEHOLDER_MISMATCH | MISSING_PLURAL_FORM | MISSING_DESCRIPTION | EMPTY_DESCRIPTION`）、`key`、`locale?`、`detail`。

- [ ] **Step 1: 写失败测试** `src/i18n/validate.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defineMessages } from './define';
import { validateCatalog } from './validate';
import { MESSAGES } from './messages';
import en from './locales/en';
import zh from './locales/zh';
import type { LocaleEntry, MessageDefinitions, MessageTable } from './types';

const baseDefs = (): MessageDefinitions =>
  defineMessages({
    'demo.field.name': { params: {}, surface: 'label', context: 'Demo field label', needsDescription: true },
    'demo.notice.count': { params: { count: 'number' }, surface: 'notice', context: 'Demo plural notice', plural: true },
    'demo.error.failed': { params: { name: 'string' }, surface: 'error', context: 'Demo save error' },
  });

function baseLocales(): Record<string, MessageTable> {
  return {
    en: {
      'demo.field.name': { text: 'Name', description: 'Name of the item.' },
      'demo.notice.count': { one: '{count} item', other: '{count} items' },
      'demo.error.failed': 'Could not save "{name}".',
    },
    zh: {
      'demo.field.name': { text: '名称', description: '项的名称。' },
      'demo.notice.count': { other: '{count} 项' },
      'demo.error.failed': '无法保存「{name}」。',
    },
  };
}

test('real catalog passes full validation', () => {
  assert.deepEqual(validateCatalog(MESSAGES, { en, zh }), []);
});

test('valid fixture passes (zh only needs other for plural)', () => {
  assert.deepEqual(validateCatalog(baseDefs(), baseLocales()), []);
});

test('missing and unknown locale keys are reported', () => {
  const base = baseLocales();
  const zhTable: Record<string, LocaleEntry> = { ...base.zh, 'demo.extra.unknown': '多余' };
  delete zhTable['demo.error.failed'];
  const issues = validateCatalog(baseDefs(), { ...base, zh: zhTable });
  assert.ok(issues.some((i) => i.code === 'MISSING_LOCALE_KEY' && i.locale === 'zh' && i.key === 'demo.error.failed'));
  assert.ok(issues.some((i) => i.code === 'UNKNOWN_LOCALE_KEY' && i.locale === 'zh' && i.key === 'demo.extra.unknown'));
});

test('placeholder mismatch in text and description fails', () => {
  const base = baseLocales();
  const enText: Record<string, LocaleEntry> = { ...base.en, 'demo.error.failed': 'Could not save.' };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enText }).some((i) => i.code === 'PLACEHOLDER_MISMATCH' && i.key === 'demo.error.failed'));

  const enDesc: Record<string, LocaleEntry> = { ...base.en, 'demo.field.name': { text: 'Name', description: 'Shows {missing}.' } };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enDesc }).some((i) => i.code === 'PLACEHOLDER_MISMATCH' && i.key === 'demo.field.name'));
});

test('needsDescription requires a non-empty description in every locale', () => {
  const base = baseLocales();
  const zhString: Record<string, LocaleEntry> = { ...base.zh, 'demo.field.name': '名称' };
  assert.ok(validateCatalog(baseDefs(), { ...base, zh: zhString }).some((i) => i.code === 'MISSING_DESCRIPTION' && i.locale === 'zh'));

  const enEmpty: Record<string, LocaleEntry> = { ...base.en, 'demo.field.name': { text: 'Name', description: '' } };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enEmpty }).some((i) => i.code === 'EMPTY_DESCRIPTION' && i.locale === 'en'));
});

test('plural forms follow locale plural categories and required shape', () => {
  const base = baseLocales();
  const enMissingOne: Record<string, LocaleEntry> = { ...base.en, 'demo.notice.count': { other: '{count} items' } };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enMissingOne }).some((i) => i.code === 'MISSING_PLURAL_FORM' && i.locale === 'en'));

  const zhFlat: Record<string, LocaleEntry> = { ...base.zh, 'demo.notice.count': '{count} 项' };
  assert.ok(validateCatalog(baseDefs(), { ...base, zh: zhFlat }).some((i) => i.code === 'BAD_ENTRY_SHAPE' && i.locale === 'zh'));
});

test('empty text and invalid metadata are reported', () => {
  const base = baseLocales();
  const enEmpty: Record<string, LocaleEntry> = { ...base.en, 'demo.error.failed': '  ' };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enEmpty }).some((i) => i.code === 'EMPTY_TEXT' && i.key === 'demo.error.failed'));

  const badKey = { 'Bad Key': { params: {}, surface: 'label', context: 'x' } } as unknown as MessageDefinitions;
  assert.ok(validateCatalog(badKey, {}).some((i) => i.code === 'INVALID_KEY'));
  const badSurface = { 'demo.bad.surface': { params: {}, surface: 'nope', context: 'x' } } as unknown as MessageDefinitions;
  assert.ok(validateCatalog(badSurface, {}).some((i) => i.code === 'INVALID_SURFACE'));
  const noContext = { 'demo.bad.context': { params: {}, surface: 'label', context: ' ' } } as unknown as MessageDefinitions;
  assert.ok(validateCatalog(noContext, {}).some((i) => i.code === 'MISSING_CONTEXT'));
});

test('defineMessages rejects invalid key, context, surface and plural metadata', () => {
  assert.throws(
    () => defineMessages({ 'Bad Key': { params: {}, surface: 'label', context: 'x' } }),
    /invalid message key/,
  );
  assert.throws(
    () => defineMessages({ 'demo.bad.context': { params: {}, surface: 'label', context: '  ' } }),
    /missing context/,
  );
  assert.throws(
    () => defineMessages({ 'demo.bad.plural': { params: {}, surface: 'notice', context: 'x', plural: true } }),
    /requires a number param/,
  );
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm build`
Expected: `tsc` 失败，`src/i18n/validate.ts` 不存在。

- [ ] **Step 3: 实现校验器** `src/i18n/validate.ts`

```ts
import type { LocaleEntry, MessageDefinitions, MessageTable, MessageTextEntry, PluralEntry } from './types';

export type ValidationIssueCode =
  | 'INVALID_KEY'
  | 'INVALID_SURFACE'
  | 'MISSING_CONTEXT'
  | 'BAD_PARAMS'
  | 'MISSING_LOCALE_KEY'
  | 'UNKNOWN_LOCALE_KEY'
  | 'EMPTY_TEXT'
  | 'BAD_ENTRY_SHAPE'
  | 'PLACEHOLDER_MISMATCH'
  | 'MISSING_PLURAL_FORM'
  | 'MISSING_DESCRIPTION'
  | 'EMPTY_DESCRIPTION';

export interface ValidationIssue {
  readonly code: ValidationIssueCode;
  readonly key: string;
  readonly locale?: string;
  readonly detail: string;
}

const KEY_RE = /^[a-z][a-z0-9]*(\.[a-z0-9]+){2,}$/;
const SURFACES = new Set(['label', 'description', 'button', 'error', 'notice', 'cli', 'tui', 'shell']);
const PARAM_TYPES = new Set(['string', 'number']);
const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;

function placeholders(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER_RE)) found.add(match[1]!);
  return [...found].sort();
}

function samePlaceholders(actual: string[], declared: Readonly<Record<string, unknown>>): boolean {
  const expected = Object.keys(declared).sort();
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

function pluralFormOf(entry: PluralEntry, category: string): string | undefined {
  switch (category) {
    case 'zero': return entry.zero;
    case 'one': return entry.one;
    case 'two': return entry.two;
    case 'few': return entry.few;
    case 'many': return entry.many;
    default: return entry.other;
  }
}

export function validateCatalog(
  messages: MessageDefinitions,
  locales: Readonly<Record<string, MessageTable>>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (code: ValidationIssueCode, key: string, detail: string, locale?: string): void => {
    issues.push({ code, key, detail, ...(locale !== undefined ? { locale } : {}) });
  };

  for (const [key, def] of Object.entries(messages)) {
    if (!KEY_RE.test(key)) add('INVALID_KEY', key, 'key must be lowercase dot segments in <namespace>.<subject>.<part> form');
    if (!SURFACES.has(def.surface)) add('INVALID_SURFACE', key, `unknown surface: ${String(def.surface)}`);
    if (typeof def.context !== 'string' || def.context.trim() === '') add('MISSING_CONTEXT', key, 'context is required');
    for (const [param, type] of Object.entries(def.params)) {
      if (!PARAM_TYPES.has(type)) add('BAD_PARAMS', key, `param ${param} has invalid type ${String(type)}`);
    }
    if (def.plural === true) {
      const numberParams = Object.entries(def.params)
        .filter(([, type]) => type === 'number')
        .map(([name]) => name);
      if (numberParams.length === 0) add('BAD_PARAMS', key, 'plural message requires at least one number param');
      if (def.pluralParam !== undefined && !numberParams.includes(def.pluralParam)) {
        add('BAD_PARAMS', key, `pluralParam ${def.pluralParam} must be a number param`);
      }
    }
  }

  for (const [locale, table] of Object.entries(locales)) {
    for (const key of Object.keys(table)) {
      if (!Object.prototype.hasOwnProperty.call(messages, key)) {
        add('UNKNOWN_LOCALE_KEY', key, `locale ${locale} defines a key that is not declared in messages`, locale);
      }
    }
    for (const [key, def] of Object.entries(messages)) {
      if (!Object.prototype.hasOwnProperty.call(table, key)) {
        add('MISSING_LOCALE_KEY', key, `locale ${locale} is missing a translation`, locale);
        continue;
      }
      const entry = table[key];
      if (def.plural === true) {
        if (typeof entry === 'string' || !('other' in entry)) {
          add('BAD_ENTRY_SHAPE', key, 'plural message must provide plural forms', locale);
          continue;
        }
        const forms = entry as PluralEntry;
        const required = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
        for (const category of required) {
          const text = pluralFormOf(forms, category);
          if (typeof text !== 'string' || text.trim() === '') {
            add('MISSING_PLURAL_FORM', key, `missing plural form ${category}`, locale);
          }
        }
        for (const [form, text] of Object.entries(forms)) {
          if (typeof text !== 'string') continue;
          if (text.trim() !== '' && !samePlaceholders(placeholders(text), def.params)) {
            add('PLACEHOLDER_MISMATCH', key, `plural form ${form} placeholders must match declared params`, locale);
          }
          if (text.trim() === '' && !required.includes(form)) {
            add('EMPTY_TEXT', key, `plural form ${form} must not be empty`, locale);
          }
        }
        continue;
      }
      if (typeof entry === 'string') {
        if (entry.trim() === '') add('EMPTY_TEXT', key, 'text must not be empty', locale);
        else if (!samePlaceholders(placeholders(entry), def.params)) add('PLACEHOLDER_MISMATCH', key, 'placeholders must match declared params', locale);
        if (def.needsDescription === true) add('MISSING_DESCRIPTION', key, 'needsDescription requires { text, description } in every locale', locale);
        continue;
      }
      if ('other' in entry) {
        add('BAD_ENTRY_SHAPE', key, 'non-plural message must not use plural forms', locale);
        continue;
      }
      const textEntry = entry as MessageTextEntry;
      if (textEntry.text.trim() === '') add('EMPTY_TEXT', key, 'text must not be empty', locale);
      else if (!samePlaceholders(placeholders(textEntry.text), def.params)) add('PLACEHOLDER_MISMATCH', key, 'placeholders must match declared params', locale);
      if (textEntry.description !== undefined) {
        if (textEntry.description.trim() === '') add('EMPTY_DESCRIPTION', key, 'description must not be empty', locale);
        else if (!samePlaceholders(placeholders(textEntry.description), def.params)) {
          add('PLACEHOLDER_MISMATCH', key, 'description placeholders must match declared params', locale);
        }
      }
      if (def.needsDescription === true && (textEntry.description === undefined || textEntry.description.trim() === '')) {
        add('MISSING_DESCRIPTION', key, 'needsDescription requires a non-empty description in every locale', locale);
      }
    }
  }
  return issues;
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/i18n/validate.test.js`
Expected: `validate.test.js` 全部用例通过。

- [ ] **Step 5: 提交**

```bash
git add src/i18n/validate.ts src/i18n/validate.test.ts
git diff --cached --stat
git commit -m "feat(i18n): 增加词库结构校验(占位符/复数变体/needsDescription 双语说明/元数据)"
```

---

## Task 3: Intl 格式化辅助 `format.ts`

**Files:**
- Create: `src/i18n/format.ts`
- Modify: `src/i18n/index.ts`（追加 re-export）
- Test: `src/i18n/format.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `Language` 类型。
- Produces: `formatNumber(value: number, lang: Language): string`、`formatDate(value: Date | number, lang: Language, options?: Intl.DateTimeFormatOptions): string`、`formatList(items: readonly string[], lang: Language, options?: Intl.ListFormatOptions): string`、`pluralCategory(count: number, lang: Language): Intl.LDMLPluralRule`；经 `src/i18n/index.ts` 转出。

- [ ] **Step 1: 写失败测试** `src/i18n/format.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatList, formatNumber, pluralCategory } from './format';

test('formatNumber uses Intl grouping for registered locales', () => {
  assert.equal(formatNumber(1234567, 'en'), '1,234,567');
  assert.equal(formatNumber(1234567, 'zh'), '1,234,567');
});

test('formatDate uses Intl locale formatting', () => {
  const d = new Date('2026-01-15T00:00:00Z');
  const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' };
  assert.equal(formatDate(d, 'en', opts), 'Jan 15, 2026');
  assert.match(formatDate(d, 'zh', opts), /2026.*1.*15/);
});

test('formatList joins items with locale list rules', () => {
  assert.equal(formatList(['a', 'b'], 'en'), 'a and b');
  assert.equal(formatList(['a', 'b', 'c'], 'en', { type: 'disjunction' }), 'a, b, or c');
  assert.match(formatList(['a', 'b'], 'zh'), /a.*b/);
});

test('pluralCategory maps counts through Intl.PluralRules', () => {
  assert.equal(pluralCategory(1, 'en'), 'one');
  assert.equal(pluralCategory(2, 'en'), 'other');
  assert.equal(pluralCategory(1, 'zh'), 'other');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm build`
Expected: `tsc` 失败，`src/i18n/format.ts` 不存在。

- [ ] **Step 3: 实现格式化辅助并在入口转出**

`src/i18n/format.ts`:

```ts
import type { Language } from './catalog';

export function formatNumber(value: number, lang: Language): string {
  return new Intl.NumberFormat(lang).format(value);
}

export function formatDate(
  value: Date | number,
  lang: Language,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(lang, options).format(value);
}

export function formatList(
  items: readonly string[],
  lang: Language,
  options?: Intl.ListFormatOptions,
): string {
  return new Intl.ListFormat(lang, options).format(items);
}

export function pluralCategory(count: number, lang: Language): Intl.LDMLPluralRule {
  return new Intl.PluralRules(lang).select(count);
}
```

在 `src/i18n/index.ts` 的导出区追加一行：

```ts
export { formatDate, formatList, formatNumber, pluralCategory } from './format';
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/i18n/format.test.js`
Expected: `format.test.js` 4 个用例全过。

- [ ] **Step 5: 提交**

```bash
git add src/i18n/format.ts src/i18n/format.test.ts src/i18n/index.ts
git diff --cached --stat
git commit -m "feat(i18n): 增加 Intl 数字/日期/列表与复数选择辅助并转出"
```

---

## Task 4: 语料生成器 `scripts/i18n-build.mjs` 与生成物/门禁接线

**Files:**
- Create: `scripts/i18n-build.mjs`
- Create: `src/i18n/generator.test.ts`
- Create (generated): `src/i18n/generated/catalog.generated.ts`
- Create (generated): `src/i18n/generated/shell-catalog.json`
- Modify: `scripts/i18n-catalog.mjs`（跳过新生成文件，防旧扫描器误收 `{ en, zh }` 对象）
- Modify: `package.json`（脚本接线）

**Interfaces:**
- Consumes: Task 1 的 `src/i18n/messages/*.ts`（`defineMessages({...})`）与 `src/i18n/locales/*.ts`（`export default {...} satisfies MessageTable`）。
- Produces: `scripts/i18n-build.mjs [--root <dir>] [--check]`；`src/i18n/generated/catalog.generated.ts` 导出 `I18N_LOCALES: readonly string[]` 与 `I18N_QUERY_INDEX: readonly QueryIndexEntry[]`（key 排序；`text[locale]` 含复数取 `other`；`description[locale]` 仅含非空 description）；`src/i18n/generated/shell-catalog.json` 形如 `{ "version": 1, "locales": ["en","zh"], "messages": { "<key>": { "<locale>": "<string>" | { "text": "...", "description": "..." } | { "other": "...", "one": "..." } } } }`。

- [ ] **Step 1: 写失败测试** `src/i18n/generator.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'i18n-build.mjs');

const MESSAGES_TS = `import { defineMessages } from '../define';
export const demoMessages = defineMessages({
  'demo.field.name': {
    params: {},
    surface: 'label',
    context: 'Demo field label',
    needsDescription: true,
  },
  'demo.notice.count': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Demo plural notice',
    plural: true,
  },
});
`;

const EN_TS = `import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';
const en = {
  'demo.field.name': { text: 'Name', description: 'Name of the item.' },
  'demo.notice.count': { one: '{count} item', other: '{count} items' },
} satisfies MessageTable<MessageKey>;
export default en;
`;

const ZH_TS = `import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';
const zh = {
  'demo.field.name': { text: '名称', description: '项的名称。' },
  'demo.notice.count': { other: '{count} 项' },
} satisfies MessageTable<MessageKey>;
export default zh;
`;

function fixture(overrides: Record<string, string> = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-build-'));
  const files: Record<string, string> = {
    'src/i18n/messages/demo.ts': MESSAGES_TS,
    'src/i18n/locales/en.ts': EN_TS,
    'src/i18n/locales/zh.ts': ZH_TS,
    ...overrides,
  };
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, 'utf8');
  }
  return root;
}

function run(root?: string, extra: string[] = []): { status: number | null; out: string } {
  const args = root === undefined ? [SCRIPT, ...extra] : [SCRIPT, '--root', root, ...extra];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('generates query index and shell catalog; --check detects stale output', () => {
  const root = fixture();
  try {
    const first = run(root);
    assert.equal(first.status, 0, first.out);
    const tsOut = fs.readFileSync(path.join(root, 'src/i18n/generated/catalog.generated.ts'), 'utf8');
    assert.match(tsOut, /"key":"demo\.field\.name"/);
    assert.match(tsOut, /"description":\{"en":"Name of the item\.","zh":"项的名称。"\}/);
    const shell = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/generated/shell-catalog.json'), 'utf8')) as {
      version: number;
      locales: string[];
      messages: Record<string, Record<string, unknown>>;
    };
    assert.equal(shell.version, 1);
    assert.deepEqual(shell.locales, ['en', 'zh']);
    assert.deepEqual(shell.messages['demo.field.name']?.en, { text: 'Name', description: 'Name of the item.' });
    assert.deepEqual(shell.messages['demo.notice.count']?.zh, { other: '{count} 项' });

    const check = run(root, ['--check']);
    assert.equal(check.status, 0, check.out);

    fs.writeFileSync(path.join(root, 'src/i18n/locales/en.ts'), EN_TS.replace('Name of the item.', 'Item name.'), 'utf8');
    const stale = run(root, ['--check']);
    assert.notEqual(stale.status, 0);
    assert.match(stale.out, /stale/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects placeholder mismatch with a clear error', () => {
  const root = fixture({
    'src/i18n/locales/en.ts': EN_TS.replace('{count} items', '{total} items'),
  });
  try {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /placeholders mismatch/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('committed catalog artifacts are fresh', () => {
  const r = run(undefined, ['--check']);
  assert.equal(r.status, 0, r.out);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm build`
Expected: `generator.test.js` 运行失败（`scripts/i18n-build.mjs` 不存在 / 生成物不存在）。

- [ ] **Step 3: 实现生成器** `scripts/i18n-build.mjs`

```js
#!/usr/bin/env node
/**
 * 产品语言语料生成器（P0）：
 * 读取 src/i18n/messages/*.ts 与 src/i18n/locales/*.ts（TypeScript 源），做结构/占位符/复数/
 * needsDescription 校验，并生成：
 *   - src/i18n/generated/catalog.generated.ts  （sunshinex i18n --keys 查询索引）
 *   - src/i18n/generated/shell-catalog.json    （Electron 壳构建期语料 artifact）
 * 用法：node scripts/i18n-build.mjs [--root <dir>] [--check]
 *   --check：只比较生成物与源是否一致，陈旧即退出码 1（pnpm arch-check 消费）
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGV = process.argv.slice(2);
const ROOT_IDX = ARGV.indexOf('--root');
const ROOT = ROOT_IDX >= 0 && ARGV[ROOT_IDX + 1] !== undefined ? path.resolve(ARGV[ROOT_IDX + 1]) : REPO;
const CHECK = ARGV.includes('--check');
const MESSAGE_DIR = path.join(ROOT, 'src', 'i18n', 'messages');
const LOCALE_DIR = path.join(ROOT, 'src', 'i18n', 'locales');
const OUT_TS = path.join(ROOT, 'src', 'i18n', 'generated', 'catalog.generated.ts');
const OUT_JSON = path.join(ROOT, 'src', 'i18n', 'generated', 'shell-catalog.json');

const KEY_RE = /^[a-z][a-z0-9]*(\.[a-z0-9]+){2,}$/;
const SURFACES = new Set(['label', 'description', 'button', 'error', 'notice', 'cli', 'tui', 'shell']);
const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;

function parseTs(file) {
  const source = fs.readFileSync(file, 'utf8');
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function propName(prop) {
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) return prop.name.text;
  return undefined;
}

function unwrap(node) {
  let cur = node;
  while (
    cur !== undefined &&
    (ts.isSatisfiesExpression(cur) || ts.isAsExpression(cur) || ts.isParenthesizedExpression(cur))
  ) {
    cur = cur.expression;
  }
  return cur;
}

function stringLiteral(node) {
  const n = unwrap(node);
  return n !== undefined && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;
}

function booleanLiteral(node) {
  const n = unwrap(node);
  if (n === undefined) return undefined;
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

function objectLiteral(node) {
  const n = unwrap(node);
  return n !== undefined && ts.isObjectLiteralExpression(n) ? n : undefined;
}

function propertiesOf(obj) {
  const out = new Map();
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const name = propName(prop);
    if (name !== undefined) out.set(name, prop.initializer);
  }
  return out;
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function readMessages() {
  if (!fs.existsSync(MESSAGE_DIR)) throw new Error(`missing message directory: ${MESSAGE_DIR}`);
  const files = fs
    .readdirSync(MESSAGE_DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'index.ts')
    .sort();
  const defs = new Map();
  for (const file of files) {
    const sf = parseTs(path.join(MESSAGE_DIR, file));
    walk(sf, (node) => {
      if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'defineMessages') return;
      const obj = objectLiteral(node.arguments[0]);
      if (obj === undefined) throw new Error(`${file}: defineMessages expects an object literal`);
      for (const [key, init] of propertiesOf(obj)) {
        if (defs.has(key)) throw new Error(`duplicate message key: ${key}`);
        const defObj = objectLiteral(init);
        if (defObj === undefined) throw new Error(`${file}: ${key} definition must be an object literal`);
        const props = propertiesOf(defObj);
        const paramsInit = props.get('params');
        if (paramsInit === undefined) throw new Error(`${file}: ${key} missing params`);
        const paramsObj = objectLiteral(paramsInit);
        if (paramsObj === undefined) throw new Error(`${file}: ${key}.params must be an object literal`);
        const params = {};
        for (const [name, pInit] of propertiesOf(paramsObj)) {
          const type = stringLiteral(pInit);
          if (type !== 'string' && type !== 'number') throw new Error(`${key}: param ${name} must be "string" or "number"`);
          params[name] = type;
        }
        const def = {
          params,
          surface: stringLiteral(props.get('surface')),
          context: stringLiteral(props.get('context')),
        };
        if (props.has('constraints')) {
          const cObj = objectLiteral(props.get('constraints'));
          if (cObj !== undefined) {
            const maxLen = unwrap(propertiesOf(cObj).get('maxLength'));
            if (maxLen !== undefined && ts.isNumericLiteral(maxLen)) def.constraints = { maxLength: Number(maxLen.text) };
          }
        }
        if (booleanLiteral(props.get('needsDescription')) === true) def.needsDescription = true;
        if (booleanLiteral(props.get('plural')) === true) def.plural = true;
        const pluralParam = stringLiteral(props.get('pluralParam'));
        if (pluralParam !== undefined) def.pluralParam = pluralParam;
        defs.set(key, def);
      }
    });
  }
  return defs;
}

function resolveObjectNode(node, sf) {
  const n = unwrap(node);
  const direct = objectLiteral(n);
  if (direct !== undefined) return direct;
  if (n === undefined || !ts.isIdentifier(n)) return undefined;
  let found;
  walk(sf, (child) => {
    if (found !== undefined) return;
    if (
      ts.isVariableDeclaration(child) &&
      ts.isIdentifier(child.name) &&
      child.name.text === n.text &&
      child.initializer !== undefined
    ) {
      const obj = objectLiteral(child.initializer);
      if (obj !== undefined) found = obj;
    }
  });
  return found;
}

function readLocales() {
  if (!fs.existsSync(LOCALE_DIR)) throw new Error(`missing locale directory: ${LOCALE_DIR}`);
  const files = fs
    .readdirSync(LOCALE_DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'index.ts')
    .sort();
  const locales = new Map();
  for (const file of files) {
    const code = file.slice(0, -3);
    const sf = parseTs(path.join(LOCALE_DIR, file));
    let table;
    walk(sf, (node) => {
      if (!ts.isExportAssignment(node) || node.isExportEquals) return;
      const obj = resolveObjectNode(node.expression, sf);
      if (obj !== undefined) table = obj;
    });
    if (table === undefined) throw new Error(`${file}: expected export default object literal`);
    const entries = new Map();
    for (const [key, init] of propertiesOf(table)) {
      if (entries.has(key)) throw new Error(`${code}: duplicate key ${key}`);
      const direct = stringLiteral(init);
      if (direct !== undefined) {
        entries.set(key, { kind: 'text', text: direct });
        continue;
      }
      const obj = objectLiteral(init);
      if (obj === undefined) throw new Error(`${code}: ${key} must be a string or object literal`);
      const props = propertiesOf(obj);
      if (props.has('text')) {
        const text = stringLiteral(props.get('text'));
        if (text === undefined) throw new Error(`${code}: ${key}.text must be a string`);
        const description = stringLiteral(props.get('description'));
        entries.set(key, {
          kind: 'text',
          text,
          ...(description !== undefined ? { description } : {}),
        });
      } else if (props.has('other')) {
        if (props.has('description')) throw new Error(`${code}: ${key} plural entry cannot have description`);
        const forms = {};
        for (const [form, fInit] of props) {
          const fText = stringLiteral(fInit);
          if (fText === undefined) throw new Error(`${code}: ${key}.${form} must be a string`);
          forms[form] = fText;
        }
        entries.set(key, { kind: 'plural', forms });
      } else {
        throw new Error(`${code}: ${key} must have text or other`);
      }
    }
    locales.set(code, entries);
  }
  return locales;
}

function placeholders(text) {
  const found = new Set();
  for (const match of text.matchAll(PLACEHOLDER_RE)) found.add(match[1]);
  return [...found].sort();
}

function sameList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function validate(defs, locales) {
  const issues = [];
  for (const [key, def] of defs) {
    if (!KEY_RE.test(key)) issues.push(`${key}: invalid key format`);
    if (!SURFACES.has(def.surface)) issues.push(`${key}: invalid or missing surface`);
    if (typeof def.context !== 'string' || def.context.trim() === '') issues.push(`${key}: missing context`);
    for (const [param, type] of Object.entries(def.params)) {
      if (type !== 'string' && type !== 'number') issues.push(`${key}: invalid param type for ${param}`);
    }
    if (def.plural === true) {
      const numbers = Object.entries(def.params)
        .filter(([, type]) => type === 'number')
        .map(([name]) => name);
      if (numbers.length === 0) issues.push(`${key}: plural message needs a number param`);
      if (def.pluralParam !== undefined && !numbers.includes(def.pluralParam)) {
        issues.push(`${key}: pluralParam ${def.pluralParam} is not a number param`);
      }
    }
  }
  for (const [code, entries] of locales) {
    for (const key of entries.keys()) {
      if (!defs.has(key)) issues.push(`${code}: unknown key ${key}`);
    }
    for (const [key, def] of defs) {
      const entry = entries.get(key);
      if (entry === undefined) {
        issues.push(`${code}: missing key ${key}`);
        continue;
      }
      const declared = Object.keys(def.params).sort();
      if (def.plural === true) {
        if (entry.kind !== 'plural') {
          issues.push(`${code}: ${key} must provide plural forms`);
          continue;
        }
        const required = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
        for (const category of required) {
          const text = entry.forms[category];
          if (typeof text !== 'string' || text.trim() === '') issues.push(`${code}: ${key} missing plural form ${category}`);
        }
        for (const [form, text] of Object.entries(entry.forms)) {
          if (typeof text !== 'string' || text === '') issues.push(`${code}: ${key}.${form} must be non-empty`);
          else if (!sameList(placeholders(text), declared)) issues.push(`${code}: ${key}.${form} placeholders mismatch`);
        }
      } else {
        if (entry.kind !== 'text') {
          issues.push(`${code}: ${key} must not use plural forms`);
          continue;
        }
        if (entry.text.trim() === '') issues.push(`${code}: ${key} text must be non-empty`);
        else if (!sameList(placeholders(entry.text), declared)) issues.push(`${code}: ${key} placeholders mismatch`);
        if (def.needsDescription === true && (typeof entry.description !== 'string' || entry.description.trim() === '')) {
          issues.push(`${code}: ${key} missing description`);
        }
        if (entry.description !== undefined) {
          if (entry.description.trim() === '') issues.push(`${code}: ${key} description must be non-empty`);
          else if (!sameList(placeholders(entry.description), declared)) issues.push(`${code}: ${key} description placeholders mismatch`);
        }
      }
    }
  }
  if (issues.length > 0) throw new Error(`catalog validation failed:\n  - ${issues.join('\n  - ')}`);
}

function toShellEntry(entry) {
  if (entry.kind === 'plural') return { ...entry.forms };
  return { text: entry.text, ...(entry.description !== undefined ? { description: entry.description } : {}) };
}

function buildArtifacts(defs, locales) {
  const localeCodes = [...locales.keys()].sort();
  const keys = [...defs.keys()].sort();
  const entries = keys.map((key) => {
    const def = defs.get(key);
    const params = Object.fromEntries(
      Object.entries(def.params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    const text = {};
    const description = {};
    for (const code of localeCodes) {
      const entry = locales.get(code).get(key);
      if (entry.kind === 'plural') text[code] = entry.forms.other;
      else {
        text[code] = entry.text;
        if (entry.description !== undefined && entry.description !== '') description[code] = entry.description;
      }
    }
    return {
      key,
      params,
      surface: def.surface,
      ...(def.needsDescription === true ? { needsDescription: true } : {}),
      ...(def.plural === true ? { plural: true } : {}),
      text,
      description,
    };
  });
  const shell = {
    version: 1,
    locales: localeCodes,
    messages: Object.fromEntries(
      keys.map((key) => [
        key,
        Object.fromEntries(localeCodes.map((code) => [code, toShellEntry(locales.get(code).get(key))])),
      ]),
    ),
  };
  return { localeCodes, entries, shell };
}

function collectReferencedKeys(keys) {
  const keySet = new Set(keys);
  const refs = new Set();
  const walkDir = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name.startsWith('.')) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walkDir(p);
      else if (/\.(ts|tsx)$/.test(ent.name) && !/\.test\.(ts|tsx)$/.test(ent.name)) {
        const src = fs.readFileSync(p, 'utf8');
        for (const m of src.matchAll(/(?:\bmsg|\bdescribe)\s*\(\s*['"]([a-z][a-z0-9]*(?:\.[a-z0-9]+){2,})['"]/g)) {
          if (keySet.has(m[1])) refs.add(m[1]);
        }
      }
    }
  };
  walkDir(path.join(ROOT, 'src'));
  walkDir(path.join(ROOT, 'gui', 'src'));
  return refs;
}

function renderTs(localeCodes, entries) {
  return [
    '// AUTO-GENERATED by scripts/i18n-build.mjs — do not edit by hand; run `pnpm gen:i18n`.',
    '// Source: src/i18n/messages/*.ts and src/i18n/locales/*.ts.',
    "import type { QueryIndexEntry } from '../types';",
    '',
    `export const I18N_LOCALES: readonly string[] = ${JSON.stringify(localeCodes)};`,
    '',
    'export const I18N_QUERY_INDEX: readonly QueryIndexEntry[] = [',
    ...entries.map((entry) => `  ${JSON.stringify(entry)},`),
    '];',
    '',
  ].join('\n');
}

function main() {
  const defs = readMessages();
  const locales = readLocales();
  validate(defs, locales);
  const { localeCodes, entries, shell } = buildArtifacts(defs, locales);
  const tsOut = renderTs(localeCodes, entries);
  const jsonOut = `${JSON.stringify(shell, null, 2)}\n`;
  if (CHECK) {
    const prevTs = fs.existsSync(OUT_TS) ? fs.readFileSync(OUT_TS, 'utf8') : '';
    const prevJson = fs.existsSync(OUT_JSON) ? fs.readFileSync(OUT_JSON, 'utf8') : '';
    if (prevTs !== tsOut || prevJson !== jsonOut) {
      console.error('i18n catalog artifacts are stale — run `pnpm gen:i18n` and commit src/i18n/generated/');
      process.exit(1);
    }
    console.log(`i18n catalog ok (${entries.length} keys, ${localeCodes.length} locales)`);
    return;
  }
  fs.mkdirSync(path.dirname(OUT_TS), { recursive: true });
  const changed = [OUT_TS, OUT_JSON].filter((file, index) => {
    const expected = index === 0 ? tsOut : jsonOut;
    return !fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== expected;
  });
  fs.writeFileSync(OUT_TS, tsOut, 'utf8');
  fs.writeFileSync(OUT_JSON, jsonOut, 'utf8');
  const refs = collectReferencedKeys([...defs.keys()]);
  const unused = [...defs.keys()].filter((key) => !refs.has(key)).sort();
  console.log(
    `i18n catalog ${changed.length > 0 ? 'written' : 'unchanged'} (${entries.length} keys, ${localeCodes.length} locales)` +
      (unused.length > 0 ? `; unused keys (migration backlog): ${unused.join(', ')}` : '; unused keys: none'),
  );
}

try {
  main();
} catch (err) {
  console.error(`i18n build failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
```

- [ ] **Step 4: 旧扫描器跳过新生成文件**

修改 `scripts/i18n-catalog.mjs` 的 `SKIP_FILE`：

```js
const SKIP_FILE = /\.test\.(ts|tsx)$|\.d\.ts$|i18n-catalog\.generated\.ts$|catalog\.generated\.ts$/;
```

原因：旧扫描器会把对象字面量 `{ en: '...', zh: '...' }` 当界面词对收集；新生成查询索引里的 `text: { en, zh }` 会被误收。

- [ ] **Step 5: 接线 package scripts**

修改 `package.json` 的 scripts：

```json
    "arch-check": "node scripts/i18n-catalog.mjs --check && node scripts/i18n-build.mjs --check && node scripts/arch-check.mjs",
    "gen:i18n": "node scripts/i18n-catalog.mjs && node scripts/i18n-build.mjs",
    "build": "node scripts/i18n-catalog.mjs && node scripts/i18n-build.mjs && node scripts/clean-dist.js && tsc -p tsconfig.json && node scripts/bundle-remote-server.mjs",
    "test": "node scripts/i18n-catalog.mjs && node scripts/i18n-build.mjs && node scripts/clean-dist.js && tsc -p tsconfig.json && node scripts/run-tests.js",
    "selfcheck": "node scripts/i18n-catalog.mjs && node scripts/i18n-build.mjs && node scripts/clean-dist.js && tsc -p tsconfig.json && node dist/cli/index.js selfcheck",
    "cli": "node scripts/i18n-catalog.mjs && node scripts/i18n-build.mjs && tsc -p tsconfig.json && node dist/cli/index.js",
```

- [ ] **Step 6: 生成并运行测试确认通过**

Run: `pnpm gen:i18n && pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/i18n/generator.test.js dist/harness/creator-skills.test.js`
Expected: `gen:i18n` 产出 `src/i18n/generated/catalog.generated.ts` 与 `shell-catalog.json`（旧目录输出 `unchanged` 或仅因新内容合理更新）；`generator.test.js` 3 个用例全过；`creator-skills.test.js` 仍全过（旧词表未被生成物污染）。

- [ ] **Step 7: 提交**

```bash
git add scripts/i18n-build.mjs scripts/i18n-catalog.mjs src/i18n/generator.test.ts src/i18n/generated/catalog.generated.ts src/i18n/generated/shell-catalog.json package.json
git diff --cached --stat
git commit -m "feat(i18n): 增加语料生成器(查询索引+壳 JSON artifact+新鲜度检查),旧扫描器跳过新生成物并接入构建门禁"
```

---

## Task 5: `sunshinex i18n --keys` 稳定语义 key 查询面

**Files:**
- Modify: `src/cli/commands/i18n.ts`
- Modify: `src/cli/commands/i18n.test.ts`
- Modify: `src/cli/invoke.ts`（usageText 中 `i18n` 行补 `--keys` 说明）

**Interfaces:**
- Consumes: Task 4 生成的 `I18N_QUERY_INDEX`；Task 1 的 `Language` 类型。
- Produces: `sunshinex i18n [--keys=<key,...>] [--labels=<English UI label,...>] [--json]`；`--keys` JSON 输出 `{ ok: true, language, terms: Record<string,string>, descriptions?: Record<string,string>, missing?: string[] }`；`I18N_FLAG_KEYS = ['json', 'keys', 'labels']`。

- [ ] **Step 1: 更新/新增失败测试** `src/cli/commands/i18n.test.ts`

把现有 zh/en 调用显式钉上语言（测试环境可能带 `SUNSHINEX_LANGUAGE=en`，避免依赖父环境），并追加 `--keys` 用例；文件完整内容：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

function runCli(args: string[], home: string) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'),
      SUNSHINEX_DATA_DIR: path.join(home, 'data'),
      SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'),
      SUNSHINEX_CLI_SHIM: 'off',
    },
  });
}

test('i18n --labels keeps legacy UI-label lookup (zh/en) and reports missing labels', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    const zh = runCli(['--language=zh', 'i18n', '--json', '--labels=Name,Model,Reasoning effort,No Such Label'], home);
    assert.equal(zh.status, 0, zh.stderr);
    const zj = JSON.parse(zh.stdout ?? '') as { ok: boolean; language: string; terms: Record<string, string>; missing?: string[] };
    assert.equal(zj.ok, true);
    assert.equal(zj.language, 'zh');
    assert.equal(zj.terms['Name'], '名称');
    assert.equal(zj.terms['Model'], '模型');
    assert.equal(zj.terms['Reasoning effort'], '思考强度');
    assert.deepEqual(zj.missing, ['No Such Label']);

    const en = runCli(['--language=en', 'i18n', '--json', '--labels=Name,Model,Memory extraction'], home);
    assert.equal(en.status, 0, en.stderr);
    const ej = JSON.parse(en.stdout ?? '') as { ok: boolean; language: string; terms: Record<string, string> };
    assert.equal(ej.language, 'en');
    assert.equal(ej.terms['Name'], 'Name');
    assert.equal(ej.terms['Model'], 'Model');
    assert.equal(ej.terms['Memory extraction'], 'Memory extraction');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('i18n --keys returns semantic keys, current-language text and descriptions', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    const zh = runCli(
      ['--language=zh', 'i18n', '--json', '--keys=common.action.save,settings.agent.crossSessionMemory,missing.key.here'],
      home,
    );
    assert.equal(zh.status, 0, zh.stderr);
    const zj = JSON.parse(zh.stdout ?? '') as {
      ok: boolean;
      language: string;
      terms: Record<string, string>;
      descriptions?: Record<string, string>;
      missing?: string[];
    };
    assert.equal(zj.ok, true);
    assert.equal(zj.language, 'zh');
    assert.equal(zj.terms['common.action.save'], '保存');
    assert.equal(zj.terms['settings.agent.crossSessionMemory'], '跨会话记忆');
    assert.equal(zj.descriptions?.['settings.agent.crossSessionMemory'], '让这个智能体跨会话保留自己的记忆。');
    assert.equal(zj.descriptions?.['common.action.save'], undefined);
    assert.deepEqual(zj.missing, ['missing.key.here']);

    const en = runCli(['--language=en', 'i18n', '--json', '--keys=settings.agent.isolatedWorkspace'], home);
    assert.equal(en.status, 0, en.stderr);
    const ej = JSON.parse(en.stdout ?? '') as {
      ok: boolean;
      language: string;
      terms: Record<string, string>;
      descriptions?: Record<string, string>;
    };
    assert.equal(ej.language, 'en');
    assert.equal(ej.terms['settings.agent.isolatedWorkspace'], 'Isolated workspace');
    assert.equal(ej.descriptions?.['settings.agent.isolatedWorkspace'], 'Runs this role in a separate Git worktree.');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('i18n rejects unexpected positional arguments', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    const r = runCli(['i18n', 'unexpected', '--json'], home);
    assert.equal(r.status, 1);
    assert.match(r.stdout ?? '', /"ok": false/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/i18n.test.js`
Expected: `--keys` 用例失败（`parseSubArgs` 未识别 `--keys`，返回 `INVALID_ARG` 或按空标签处理）。

- [ ] **Step 3: 实现 `--keys` 并保持 `--labels` 旧行为**

`src/cli/commands/i18n.ts` 完整内容：

```ts
/**
 * sunshinex i18n（界面词表查询面，离线）：
 * - --keys=<key,...>：读新语义词库查询索引（src/i18n/generated/catalog.generated.ts），返回稳定
 *   语义 key 的当前语言文本与 description；creator skills 的稳定查询面（spec P0/P4 演进）；
 * - --labels=<English UI label,...>：迁移期兼容旧自动生成 t(en,zh) 目录（P5 清除）；
 * - 两者数据源独立：P0 阶段 --labels 结果保持零变化，--keys 走新词库。
 */
import { getLanguage, t, type Language } from '../../i18n';
import { I18N_CATALOG } from '../../i18n-catalog.generated';
import { I18N_QUERY_INDEX } from '../../i18n/generated/catalog.generated';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

export const I18N_FLAG_KEYS: readonly string[] = ['json', 'keys', 'labels'];

function lookupTerms(labels: string[], language: Language): { terms: Record<string, string>; missing: string[] } {
  const terms: Record<string, string> = {};
  const missing: string[] = [];
  if (labels.length === 0) {
    for (const e of I18N_CATALOG) {
      if (terms[e.en] === undefined) terms[e.en] = language === 'zh' ? e.zh : e.en;
    }
    return { terms, missing };
  }
  for (const raw of labels) {
    const wanted = raw.trim();
    if (wanted === '') continue;
    const wantedLc = wanted.toLowerCase();
    const hit = I18N_CATALOG.find((e) => e.en.toLowerCase() === wantedLc);
    if (hit === undefined) {
      if (!missing.includes(wanted)) missing.push(wanted);
      continue;
    }
    if (terms[hit.en] === undefined) terms[hit.en] = language === 'zh' ? hit.zh : hit.en;
  }
  return { terms, missing };
}

function lookupKeys(
  keys: string[],
  language: Language,
): { terms: Record<string, string>; descriptions: Record<string, string>; missing: string[] } {
  const byKey = new Map(I18N_QUERY_INDEX.map((entry) => [entry.key, entry]));
  const terms: Record<string, string> = {};
  const descriptions: Record<string, string> = {};
  const missing: string[] = [];
  const wanted = keys.length === 0 ? I18N_QUERY_INDEX.map((entry) => entry.key) : keys;
  for (const raw of wanted) {
    const key = raw.trim();
    if (key === '') continue;
    const entry = byKey.get(key);
    if (entry === undefined) {
      if (!missing.includes(key)) missing.push(key);
      continue;
    }
    terms[key] = entry.text[language] ?? entry.text.en ?? key;
    const description = entry.description[language] ?? entry.description.en;
    if (description !== undefined && description !== '') descriptions[key] = description;
  }
  return { terms, descriptions, missing };
}

export function runI18n(args: string[]): number {
  const p = parseSubArgs(args, { value: ['labels', 'keys'], bool: ['json'] });
  const json = p.flags.json === true;
  const hasLabels = typeof p.flags.labels === 'string';
  const hasKeys = typeof p.flags.keys === 'string';
  if (p.bad || p.positional.length > 0 || (hasLabels && hasKeys)) {
    return emitError('INVALID_ARG', 'usage: sunshinex i18n [--keys=<key,...>] [--labels=<English UI label,...>] [--json]', json);
  }
  const language = getLanguage();
  if (hasKeys) {
    const rawKeys = p.flags.keys as string;
    const keys = rawKeys === '' ? [] : rawKeys.split(',').map((s) => s.trim()).filter((s) => s !== '');
    const { terms, descriptions, missing } = lookupKeys(keys, language);
    if (json) {
      emitJson({
        ok: true,
        language,
        terms,
        ...(Object.keys(descriptions).length > 0 ? { descriptions } : {}),
        ...(missing.length > 0 ? { missing } : {}),
      });
    } else {
      for (const [key, text] of Object.entries(terms)) console.log(`${key} = ${text}`);
      for (const [key, description] of Object.entries(descriptions)) console.log(`${key}.description = ${description}`);
      if (missing.length > 0) console.error(t(`unknown keys: ${missing.join(', ')}`, `未知键：${missing.join('、')}`));
    }
    return 0;
  }
  const rawLabels = typeof p.flags.labels === 'string' ? p.flags.labels : '';
  const labels = rawLabels === '' ? [] : rawLabels.split(',').map((s) => s.trim()).filter((s) => s !== '');
  const { terms, missing } = lookupTerms(labels, language);
  if (json) {
    emitJson({ ok: true, language, terms, ...(missing.length > 0 ? { missing } : {}) });
  } else {
    for (const [en, localized] of Object.entries(terms)) console.log(`${en} = ${localized}`);
    if (missing.length > 0) console.error(t(`unknown labels: ${missing.join(', ')}`, `未知标签：${missing.join('、')}`));
  }
  return 0;
}
```

- [ ] **Step 4: 更新 CLI 用法文本**

修改 `src/cli/invoke.ts` 的英文用法行：

```text
  sunshinex i18n [--keys=<key,key,...>] [--labels=<en,en,...>] [--json]
                                          look up current-language UI text and descriptions (--keys: semantic catalog; --labels: legacy UI labels)
```

中文用法行：

```text
  sunshinex i18n [--keys=<键,键,...>] [--labels=<en,en,...>] [--json]
                                          按当前界面语言查询文本与说明（--keys 查语义词库；--labels 为旧界面标签兼容查询）
```

- [ ] **Step 5: 运行测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/i18n.test.js`
Expected: 3 个用例全过（含旧 `--labels` 双语/缺失用例与新 `--keys` 用例）。

- [ ] **Step 6: 提交**

```bash
git add src/cli/commands/i18n.ts src/cli/commands/i18n.test.ts src/cli/invoke.ts
git diff --cached --stat
git commit -m "feat(cli): i18n 查询新增 --keys 稳定语义 key 与 descriptions,旧 --labels 行为保持不变"
```

---

## Task 6: 语言注册表驱动 CLI 校验与 GUI 入口

**Files:**
- Modify: `src/cli/invoke.ts`
- Modify: `src/cli/flag-validation.test.ts`
- Modify: `gui/src/i18n.ts`
- Test: `gui/src/i18n-adapter.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `isLanguage`、`SUPPORTED_LANGUAGES`、`msg`、`describe`。
- Produces: `--language` 取值校验与用法文案由 `SUPPORTED_LANGUAGES` 驱动；`gui/src/i18n.ts` 转出 `msg`/`describe`/`isLanguage`/`SUPPORTED_LANGUAGES`，`initGuiLanguage` 用 `isLanguage` 校验缓存语言。

- [ ] **Step 1: 写失败测试**

在 `src/cli/flag-validation.test.ts` 顶部 import 改为：

```ts
import { setLanguage, parseLanguage, SUPPORTED_LANGUAGES } from '../i18n';
```

追加用例：

```ts
test('--language 从 locale 注册表取值：每个已注册语言均合法，未注册值拒绝', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    assert.doesNotThrow(() => assertValidFlagValues(parseArgs([`--language=${lang}`])));
  }
  assert.throws(
    () => assertValidFlagValues(parseArgs(['--language=not-registered'])),
    /Invalid flag value/,
  );
});
```

新建 `gui/src/i18n-adapter.test.ts`：

```ts
import { describe, expect, it } from 'vitest';
import { setLanguage, msg, describe as describeText, isLanguage, SUPPORTED_LANGUAGES } from './i18n';

describe('gui i18n adapter re-exports the product language API', () => {
  it('exposes msg/describe/isLanguage/SUPPORTED_LANGUAGES from src/i18n', () => {
    setLanguage('zh');
    expect(msg('common.action.save')).toBe('保存');
    expect(describeText('settings.agent.crossSessionMemory')).toBe('让这个智能体跨会话保留自己的记忆。');
    expect(isLanguage('zh')).toBe(true);
    expect(SUPPORTED_LANGUAGES).toContain('zh');
    setLanguage('en');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm build && pnpm --dir gui run test -- src/i18n-adapter.test.ts`
Expected: CLI 测试暂未变红（旧硬编码仍兼容 en/zh），GUI 测试因 `gui/src/i18n.ts` 尚未转出 `msg`/`describe` 而失败（类型检查/导入报错）。

> 说明：CLI 的注册表驱动用例是对行为等价的加固守卫（现有 en/zh 硬编码已满足），本任务先红在 GUI 转出面。

- [ ] **Step 3: 实现注册表驱动校验与用法**

`src/cli/invoke.ts`：
1. import 行改为 `import { SUPPORTED_LANGUAGES, isLanguage, t } from '../i18n';`
2. `assertValidFlagValues` 中语言校验由：

```ts
  const language = single(args.flags.language);
  if (language !== undefined && language !== 'en' && language !== 'zh') invalid.push(`--language=${language}`);
```

改为：

```ts
  const language = single(args.flags.language);
  if (language !== undefined && !isLanguage(language)) invalid.push(`--language=${language}`);
```

3. 英文/中文 usage 文本中的 `--language=en|zh` 两处替换为 `${SUPPORTED_LANGUAGES.join('|')}`：

```text
  --language=${SUPPORTED_LANGUAGES.join('|')}                        UI language (default en)
```

```text
  --language=${SUPPORTED_LANGUAGES.join('|')}                        界面语言（缺省 en）
```

`gui/src/i18n.ts`：
1. 顶部 import / re-export 改为：

```ts
import { useSyncExternalStore } from 'react';
import { getLanguage, isLanguage, setLanguage, subscribeLanguage } from '../../src/i18n';
import type { Language } from '../../src/i18n';

export { t, setLanguage, parseLanguage, getLanguage, msg, describe, isLanguage, SUPPORTED_LANGUAGES } from '../../src/i18n';
```

2. `initGuiLanguage` 中缓存判断由：

```ts
    const saved = localStorage.getItem(LANG_CACHE_KEY);
    if (saved === 'zh' || saved === 'en') {
      setLanguage(saved);
      return;
    }
```

改为：

```ts
    const saved = localStorage.getItem(LANG_CACHE_KEY);
    if (saved !== null && isLanguage(saved)) {
      setLanguage(saved);
      return;
    }
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/flag-validation.test.js && pnpm --dir gui run typecheck && pnpm --dir gui run test -- src/i18n-adapter.test.ts`
Expected: `flag-validation.test.js` 全过（含新注册表用例）；GUI typecheck 零报错（`../../src/i18n` 目录入口解析正常）；`i18n-adapter.test.ts` 通过。

- [ ] **Step 5: 提交**

```bash
git add src/cli/invoke.ts src/cli/flag-validation.test.ts gui/src/i18n.ts gui/src/i18n-adapter.test.ts
git diff --cached --stat
git commit -m "feat(i18n): CLI 语言校验与用法、GUI i18n 入口改由 locale 注册表驱动并转出 msg/describe"
```

---

## Task 7: 锚点登记、全量验证与收尾

**Files:**
- Modify: `AGENTS.md`（§15 规则↔守卫锚点表新增一行）
- Modify: `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（状态行标注 P0 计划已产出/实施中）

**Interfaces:**
- Consumes: Tasks 1–6 全部导出、生成物、脚本与测试。
- Produces: 机械守卫登记到 AGENTS.md §15；P0 验收证据（build/test/arch-check/selfcheck/gui:build）。

- [ ] **Step 1: 登记 §15 锚点表**

在 `AGENTS.md` §15 表格末尾追加一行：

```markdown
| 产品语言词库基座（P0）：语义 key/消息元数据/双语全量覆盖/占位符与复数变体/needsDescription 双语 description/查询索引与壳 JSON 新鲜度 | `src/i18n/index.test.ts` + `src/i18n/validate.test.ts` + `src/i18n/format.test.ts` + `src/i18n/generator.test.ts`；生成器新鲜度 `node scripts/i18n-build.mjs --check` 接入 `pnpm arch-check` | 旧 `t(en, zh)` 桥、旧 `I18N_CATALOG` 扫描器与 `--labels` 在 P0 保留，P4/P5 清除 |
```

- [ ] **Step 2: 更新 spec 状态行**

`docs/superpowers/specs/2026-12-25-product-language-i18n-design.md` 第 4 行由：

```markdown
- 状态：**用户裁定已确认，待实施**
```

改为：

```markdown
- 状态：**实施中：P0 词库基座计划已产出**（`docs/superpowers/plans/2026-12-26-product-language-i18n-p0-foundation.md`）
```

- [ ] **Step 3: 全量验证**

Run:

```bash
pnpm build
node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/i18n/index.test.js dist/i18n/validate.test.js dist/i18n/format.test.js dist/i18n/generator.test.js dist/i18n.test.js dist/cli/commands/i18n.test.js dist/cli/flag-validation.test.js dist/harness/creator-skills.test.js
pnpm arch-check
pnpm selfcheck
pnpm gui:build
```

Expected:
- `pnpm build` 零 tsc 报错；`i18n-catalog.mjs` 与 `i18n-build.mjs` 成功。
- 目标测试文件全部通过（`i18n.test.js` 3 例、`index.test.js` 6 例、`validate.test.js` 8 例、`format.test.js` 4 例、`generator.test.js` 3 例、`i18n.test.js` CLI 3 例、`flag-validation.test.js` 全过、`creator-skills.test.js` 全过）。
- `pnpm arch-check` 输出 `i18n catalog ok (...)` 与 `arch-check: 0 违规（R1–R5 全过）`。
- `pnpm selfcheck` 正常退出 0。
- `pnpm gui:build` 构建成功（验证 `gui/src` 对 `../../src/i18n` 目录入口的解析）。

- [ ] **Step 4: 提交**

```bash
git add AGENTS.md docs/superpowers/specs/2026-12-25-product-language-i18n-design.md
git diff --cached --stat
git commit -m "docs(i18n): 登记 P0 词库基座守卫锚点并标记 spec 进入 P0 实施阶段"
```

---

## 自审记录（写计划时对照 spec）

- Spec §3.1 命名空间/key 规则：`defineMessages` 与 `validateCatalog` 双守卫 key 形态；key 表达语义；未使用 key 由生成器报告迁移 backlog。
- Spec §3.2 消息定义/locale：`params`/`surface`/`context` 必填；`needsDescription` 强制每种 locale 提供非空 `description`；占位符集合必须等于声明 params；复数变体按 `Intl.PluralRules` 的 plural categories 校验（`en` 需 `one`/`other`，`zh` 需 `other`）。
- Spec §3.3 运行时 API：`msg`/`describe` 调用时求值；locale 缺条目回退 `en`、`en` 缺失显示 key 并一次性诊断；`Language` 由 `LOCALES` 推导；`t(en, zh)` 兼容桥保留；Intl 格式化辅助可用。
- Spec §3.4 构建产物：生成查询索引（`catalog.generated.ts`）与壳 JSON（`shell-catalog.json`）；`arch-check` 增加 `i18n-build.mjs --check` 新鲜度；零新依赖；壳仍不 import 主仓 TS。
- Spec §3.7 查询面：`--keys` 返回 `terms`/`descriptions`/`missing`；旧 `--labels` 保持兼容；creator skills 在 P4 再切换。
- Spec §5.2 P0 行与 §5.3 P5 清单：本计划保留旧 `t()`、旧目录/扫描器、`--labels`、`i18n-notice` 正则表，全部留待 P4/P5，不在 P0 混入迁移。
- Spec §6.1 词库自检：P0 落地 key 唯一/命名/元数据必填、双语全覆盖、占位符与参数一致、复数变体齐全、needsDescription 双语 description、生成物新鲜度；未引用 key 仅报告不阻断（P0 首批 key 正在等待 P1/P2 消费）。
- Spec §4 文案规范：本计划只放首批基础词条与两条 `needsDescription` 范例，完整术语表迁移属 P1/P4，未提前写死未定稿文案。
- 类型一致性核对：`MessageKey`/`MsgParams` 由 `MESSAGES` 推导；`QueryIndexEntry` 与生成器输出字段一致；`validateCatalog` 参数/返回码与测试一致；`I18N_QUERY_INDEX` 字段被 `lookupKeys` 按 `text[language]`/`description[language]` 消费；`I18N_FLAG_KEYS` 含 `keys` 供 `headless.ts` backfill。
