# A2UI 内联可视化界面子系统 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Sunshinex GUI 中以 A2UI v1.0 标准渲染助手输出的声明式交互界面，支持流式渐进渲染、本地即时交互、标准动作回传与安全降级。

**Architecture:** 助手 Markdown 的 `a2ui` 围栏承载 A2UI v1.0 JSONL；通用 `BlockRendererRegistry` 把围栏分发到懒加载的 `A2uiBlock`；`SurfaceRuntime` 适配 `@a2ui/web_core` 的 `MessageProcessor`，`@a2ui/react` 绑定 Sunshinex 自写的 Basic Catalog React 视觉实现；`SurfaceHostBridge` 把标准 `action` 复用现有 `submitText` 提交流程。Chat / EntryViews / md-render 不出现 A2UI 专属分支。

**Tech Stack:** TypeScript strict、React 18、Vite、Vitest + Testing Library、`@a2ui/web_core@0.19.1`、`@a2ui/react@0.17.3`（Apache-2.0）。

**Spec:** `docs/superpowers/specs/2026-12-30-a2ui-surfaces-design.md`

## Global Constraints

- 工作区可能已有他人未提交改动：**只 `git add` 本任务列出的精确路径**，禁止 `git add -A` / `git add .`。
- TypeScript strict（gui tsconfig `noUnusedLocals` / `noUnusedParameters` 开启）：禁止无理由 `any`；外部类型不确定用 `unknown` + 显式收窄/带注释的受控断言。
- 测试与被测文件同目录（`*.test.ts` / `*.test.tsx`）；GUI 用例放 `gui/src/surfaces/` 或现有 `gui/src/pages/chat/`。
- 快速单测命令：`pnpm --dir gui exec vitest run <path>`；类型检查：`pnpm --dir gui run typecheck`；完整 GUI 测试：`pnpm --dir gui run test`（pretest 会 typecheck 并编译主仓）。
- 界面固定文案用 `t(en, zh)`；进入模型上下文的转写文本（`a2ui-action` 文案）英文单语；模型生成文案原样透传。
- GUI 视觉铁律：22px 圆角走 `--radius-*`、界面字号 ≥ `calc(14px * var(--fz))`、四档语义色、禁原生 `title`（用 `data-tip`）、折叠/弹窗平滑过渡、超椭圆圆角不回归正圆（`docs/agents/GUI-STYLE.md`）。
- 不执行模型 JS/JSX/HTML/CSS；不用 `dangerouslySetInnerHTML` 渲染表面内容；不新增模型工具；不改 session/journal/wire 字段；A2UI SDK 必须在懒加载 chunk 中，不得进主包首屏。
- 协议使用 A2UI v1.0，Basic Catalog id 固定为 `https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`；标准 ComponentApi/Function 定义直接取 `@a2ui/web_core/v1_0`，不复制 schema。
- 提交前跑本任务的定向测试；最终任务跑 `pnpm build`、`pnpm test`、`pnpm selfcheck`、`pnpm --dir gui run test`、`pnpm gui:build`。

---

### Task 1: A2UI SDK 依赖与契约冒烟

**Files:**
- Modify: `gui/package.json`、`pnpm-lock.yaml`（由 pnpm 写入）
- Modify: `docs/agents/DEPS-LEDGER.md`、`docs/agents/GUI-STYLE.md`
- Test: `gui/src/surfaces/sdk-contract.test.ts`

**Interfaces:**
- Consumes: 无
- Produces: `@a2ui/web_core@0.19.1` / `@a2ui/react@0.17.3` 可导入；确认 `basicCatalog.withEntries` + `createComponentImplementation` + `MessageProcessor` + `<A2uiSurface>` 可跑通。

- [ ] **Step 1: 安装依赖并确认版本**

Run:
```bash
pnpm --filter sunshinex-gui add @a2ui/web_core@0.19.1 @a2ui/react@0.17.3
```
Expected: `gui/package.json` 的 dependencies 出现 `@a2ui/web_core` 与 `@a2ui/react`，`pnpm-lock.yaml` 更新；安装命令成功退出。

- [ ] **Step 2: 写失败契约测试**

创建 `gui/src/surfaces/sdk-contract.test.ts`：
```tsx
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { A2uiSurface, createComponentImplementation } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, TextApi, basicCatalog } from '@a2ui/web_core/v1_0';

const TextProbe = createComponentImplementation(TextApi, ({ props }) => {
  const p = props as unknown as { text?: unknown };
  return <span data-testid="probe">{String(p.text ?? '')}</span>;
});

describe('A2UI SDK contract', () => {
  it('basicCatalog v1.0 exposes standard id, 18 components and standard functions', () => {
    expect(basicCatalog.id).toBe('https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json');
    expect(basicCatalog.protocolVersion).toBe('1.0');
    expect(basicCatalog.components.size).toBe(18);
    for (const name of ['formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'required', 'regex', 'length', 'numeric', 'email', 'openUrl', 'and', 'or', 'not']) {
      expect(basicCatalog.functions.has(name)).toBe(true);
    }
  });

  it('withEntries accepts React implementations and A2uiSurface renders a v1.0 surface', () => {
    const custom = basicCatalog.withEntries([TextProbe] as never, BASIC_FUNCTIONS);
    const processor = new MessageProcessor([custom as never], undefined, { version: '1.0', reportErrorsOnly: true });
    processor.processMessages([
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'probe-surface',
          catalogId: custom.id,
          components: [{ id: 'root', component: 'Text', text: 'Hello A2UI' }],
        },
      },
    ] as never);
    const surface = processor.getSurface('probe-surface');
    expect(surface).toBeDefined();
    render(<A2uiSurface surface={surface as never} />);
    expect(screen.getByTestId('probe').textContent).toBe('Hello A2UI');
  });
});
```

- [ ] **Step 3: 运行测试确认失败原因**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/sdk-contract.test.ts
```
Expected: 依赖已装情况下若 API/类型假设有差异，测试编译或断言失败；按实际 SDK 导出调整导入路径（以 `@a2ui/web_core/v1_0` 的 `index.d.ts` 为准），直到契约测试真正验证通过。

- [ ] **Step 4: 让契约测试通过**

若 Step 3 仅因 `withEntries` 参数类型/`A2uiSurface` 类型断言报错，按 SDK 实际类型调整测试里的受控断言（不要引入 `any`）；若是 API 行为差异，记录到实现注释并调整到实际行为。测试目标是验证 SDK 可完成：导入、构造 v1 catalog、处理 `createSurface`、渲染 React component。

- [ ] **Step 5: 登记依赖台账与 GUI 组件选型**

在 `docs/agents/DEPS-LEDGER.md`「已引入依赖的收敛边界与回退预案」表追加一行：
```markdown
| @a2ui/web_core + @a2ui/react（GUI） | A2UI v1.0 声明式 UI 协议处理/React binder/校验，收敛于 `gui/src/surfaces/runtime.ts` + `catalog-registry.ts` 适配边界；catalog 视觉实现由 Sunshinex 自写 | 依 spec §8 回退阶梯：仅保留 `@a2ui/web_core` + 自写 React 绑定；或按 A2UI v1.0 公开 schema 在 `SurfaceRuntime` 接口内自实现最小合规 runtime |
```
在 `docs/agents/GUI-STYLE.md`「组件选型登记」表追加一行：
```markdown
| GUI 内联交互界面 | @a2ui/web_core + @a2ui/react | 已引入 | A2UI v1.0 声明式 surface；收敛 `gui/src/surfaces/runtime.ts` / `catalog/`，懒加载 chunk（不进主包首屏） |
```

- [ ] **Step 6: 运行契约测试与 typecheck**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/sdk-contract.test.ts
pnpm --dir gui run typecheck
```
Expected: 测试 PASS；typecheck exit 0。

- [ ] **Step 7: 提交**

```bash
git add gui/package.json pnpm-lock.yaml docs/agents/DEPS-LEDGER.md docs/agents/GUI-STYLE.md gui/src/surfaces/sdk-contract.test.ts
git commit -m "feat(gui): 引入 A2UI v1.0 SDK 与契约冒烟"
```

---

### Task 2: 通用嵌入块注册表与 md-render 围栏分发

**Files:**
- Create: `gui/src/pages/chat/md-blocks.tsx`
- Modify: `gui/src/pages/chat/md-render.tsx`
- Test: `gui/src/pages/chat/md-blocks.test.tsx`

**Interfaces:**
- Produces:
  - `FenceInfo { lang?: string; code: string }`
  - `MdBlockScope { entryKey: string; viewScope?: string; sessionId?: string; blockKey?: string }`
  - `MdBlockRenderProps { info: FenceInfo; draft: boolean; blockKey: string }`
  - `MdBlockStreaming = 'fade' | 'live' | 'after-close' | 'incremental'`
  - `MdBlockRenderer { id; match(info): boolean; streaming; Component }`
  - `registerBlockRenderer(r)` / `resolveBlockRenderer(info)`
  - `MdBlockScopeContext` / `MdBlockDraftContext`
- Consumes: 无

- [ ] **Step 1: 写失败测试**

创建 `gui/src/pages/chat/md-blocks.test.tsx`：
```ts
import { describe, expect, it } from 'vitest';
import { registerBlockRenderer, resolveBlockRenderer } from './md-blocks';

function TestBlock(): JSX.Element {
  return <div />;
}

describe('MdBlockRenderer registry', () => {
  it('resolves the first matching renderer and returns undefined for unmatched fences', () => {
    registerBlockRenderer({ id: 'test-lang-a', match: (i) => i.lang === 'lang-a', streaming: 'after-close', Component: TestBlock });
    registerBlockRenderer({ id: 'test-lang-b', match: (i) => i.lang === 'lang-b', streaming: 'incremental', Component: TestBlock });
    expect(resolveBlockRenderer({ lang: 'lang-a', code: '' })?.id).toBe('test-lang-a');
    expect(resolveBlockRenderer({ lang: 'lang-b', code: '' })?.id).toBe('test-lang-b');
    expect(resolveBlockRenderer({ lang: 'unknown', code: '' })).toBeUndefined();
  });

  it('rejects duplicate renderer ids', () => {
    registerBlockRenderer({ id: 'test-dup', match: () => false, streaming: 'fade', Component: TestBlock });
    expect(() => registerBlockRenderer({ id: 'test-dup', match: () => false, streaming: 'fade', Component: TestBlock })).toThrow(/duplicate/i);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/pages/chat/md-blocks.test.tsx
```
Expected: FAIL——`./md-blocks` 不存在。

- [ ] **Step 3: 实现注册表**

创建 `gui/src/pages/chat/md-blocks.tsx`：
```tsx
import { createContext } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';

/** 围栏信息（md-render 提取单点产物）。 */
export interface FenceInfo {
  lang?: string;
  code: string;
}

/** 嵌入块作用域：EntryViews 注入（静态块无 blockKey，由围栏源位置兜底）。 */
export interface MdBlockScope {
  entryKey: string;
  viewScope?: string;
  sessionId?: string;
  blockKey?: string;
}

export const MdBlockScopeContext = createContext<MdBlockScope>({ entryKey: '' });
/** 流式草稿态（尾块生成中）；A2UI 增量消费/占位用，静态块恒 false。 */
export const MdBlockDraftContext = createContext(false);

export interface MdBlockRenderProps {
  info: FenceInfo;
  draft: boolean;
  blockKey: string;
}

export type MdBlockStreaming = 'fade' | 'live' | 'after-close' | 'incremental';

export interface MdBlockRenderer {
  id: string;
  match(info: FenceInfo): boolean;
  streaming: MdBlockStreaming;
  Component: ComponentType<MdBlockRenderProps> | LazyExoticComponent<ComponentType<MdBlockRenderProps>>;
}

const renderers: MdBlockRenderer[] = [];

export function registerBlockRenderer(renderer: MdBlockRenderer): void {
  if (renderers.some((r) => r.id === renderer.id)) {
    throw new Error(`duplicate block renderer: ${renderer.id}`);
  }
  renderers.push(renderer);
}

export function resolveBlockRenderer(info: FenceInfo): MdBlockRenderer | undefined {
  return renderers.find((r) => r.match(info));
}
```

- [ ] **Step 4: 改造 md-render.tsx 使用注册表**

在 `gui/src/pages/chat/md-render.tsx`：

1. 顶部 React import 增加 `Suspense`：
```tsx
import { memo, cloneElement, createContext, isValidElement, useContext, useEffect, useMemo, useRef, useState, Suspense } from 'react';
```
2. 新增导入：
```tsx
import {
  MdBlockDraftContext,
  MdBlockScopeContext,
  registerBlockRenderer,
  resolveBlockRenderer,
  type FenceInfo,
  type MdBlockRenderProps,
  type MdBlockStreaming,
} from './md-blocks';
```
3. 将 `interface FenceStreamInfo { mermaid: boolean; code: string; lang?: string }` 与 `fenceStreamInfo` 改为：
```tsx
interface FenceStreamInfo extends FenceInfo {
  streaming: MdBlockStreaming;
}

/** 从 pre>code 提取语言与净代码（剥离围栏尾换行）。 */
function baseFenceInfo(props: { children?: ReactNode }): FenceInfo {
  const child = Array.isArray(props.children) ? props.children[0] : props.children;
  const el = child as { props?: { className?: string; children?: unknown } } | null;
  const cls = el?.props?.className ?? '';
  const raw = el?.props?.children;
  const code = (typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('') : String(raw ?? '')).replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const m = /language-([\w-]+)/.exec(cls);
  return { code, ...(m?.[1] !== undefined ? { lang: m[1] } : {}) };
}

function fenceStreamInfo(props: { children?: ReactNode }): FenceStreamInfo {
  const info = baseFenceInfo(props);
  return { ...info, streaming: resolveBlockRenderer(info)?.streaming ?? 'fade' };
}
```
4. `collectStreamText` 中把 `if (!pre.mermaid && pre.code.length > 0) out.push(pre.code);` 改为：
```tsx
if (pre.streaming === 'fade' && pre.code.length > 0) out.push(pre.code);
```
5. `wrapStreamText` 中把 `if (pre.mermaid || pre.code.length === 0) return node;` 改为：
```tsx
if (pre.streaming !== 'fade' || pre.code.length === 0) return node;
```
6. `buildMdComponents` 的 `preComponent` 改为：
```tsx
const preComponent = (props: { children?: ReactNode; streamFade?: readonly StreamFadeSegment[]; node?: { position?: { start?: { offset?: number } } } }): JSX.Element => {
  const draft = useContext(MdBlockDraftContext);
  const scope = useContext(MdBlockScopeContext);
  const info = baseFenceInfo(props);
  const renderer = resolveBlockRenderer(info);
  if (renderer === undefined) {
    return <CodeBlock code={info.code} lang={info.lang} streamFade={props.streamFade} />;
  }
  const blockKey = scope.blockKey ?? `${scope.entryKey}:p${props.node?.position?.start?.offset ?? 0}`;
  const Block = renderer.Component;
  return (
    <Suspense fallback={null}>
      <Block info={info} draft={draft} blockKey={blockKey} />
    </Suspense>
  );
};
```
7. 在 `md-render.tsx` 文件末尾（`MermaidBlock` 等定义之后）注册 Mermaid：
```tsx
/** Mermaid 注册项：draft 语义由 MermaidDraftContext 提供（未闭合围栏 live 试渲）。 */
function MermaidFenceBlock({ info }: MdBlockRenderProps): JSX.Element {
  const mermaidDraft = useContext(MermaidDraftContext);
  return <MermaidBlock chart={info.code} draft={mermaidDraft} />;
}

registerBlockRenderer({
  id: 'mermaid',
  match: (i) => (i.lang ?? '').toLowerCase() === 'mermaid',
  streaming: 'live',
  Component: MermaidFenceBlock,
});
```
注意：`MermaidDraftContext` 在文件中声明在 `MermaidBlock` 前；若函数定义顺序导致 TS 使用前不可见，把 `registerBlockRenderer` 调用放到 `MermaidBlock` 之后即可。

- [ ] **Step 5: 运行定向测试确认通过**

Run:
```bash
pnpm --dir gui exec vitest run src/pages/chat/md-blocks.test.tsx src/pages/chat/md-render-code.test.tsx src/pages/chat/stream-fade.test.tsx
```
Expected: 全 PASS；既有 Mermaid/代码块/流式渐显用例无回归。

- [ ] **Step 6: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/pages/chat/md-blocks.tsx gui/src/pages/chat/md-render.tsx gui/src/pages/chat/md-blocks.test.tsx
git commit -m "refactor(gui): 围栏块渲染器注册表（mermaid 注册化）"
```

---

### Task 3: Surface 协议、资源上限、JSONL 读取与 Runtime 适配

**Files:**
- Create: `gui/src/surfaces/protocol.ts`
- Create: `gui/src/surfaces/limits.ts`
- Create: `gui/src/surfaces/jsonl.ts`
- Create: `gui/src/surfaces/runtime.ts`
- Test: `gui/src/surfaces/runtime.test.ts`、`gui/src/surfaces/jsonl.test.ts`

**Interfaces:**
- Produces:
  - `A2UI_PROTOCOL_VERSION = '1.0'`
  - `A2UI_BASIC_CATALOG_ID`
  - `SurfaceErrorInfo { code; message; surfaceId? }`
  - `SurfaceOrigin { sessionId?; viewScope?; entryKey; blockKey }`
  - `A2uiActionEnvelope { version: '1.0'; action: { name; surfaceId; sourceComponentId; timestamp; context?; userMessage?; catalogId?; metadata? } }`
  - `SurfaceDataModelPayload { surfaceId; dataModel }`
  - `SURFACE_LIMITS { maxBlockBytes; maxMessagesPerBlock; maxComponentsPerSurface; maxRenderDepth }`
  - `JsonlLineBuffer { push(chunk); finish(); takeParsableTail(); get messageCount() }`
  - `SurfaceRuntime { supportedCatalogIds; applyLine(line); getSurfaces(); getDataModel(surfaceId); dispose() }`
  - `createSurfaceRuntime(opts)` / `toActionEnvelope(action)`

- [ ] **Step 1: 写失败测试**

创建 `gui/src/surfaces/jsonl.test.ts`：
```ts
import { describe, expect, it } from 'vitest';
import { JsonlLineBuffer } from './jsonl';
import { SURFACE_LIMITS } from './limits';

describe('JsonlLineBuffer', () => {
  it('buffers partial lines across pushes and ignores blank lines', () => {
    const buf = new JsonlLineBuffer();
    expect(buf.push('{"a":').lines).toEqual([]);
    expect(buf.push('1}\n\n{"b":2}\n').lines).toEqual(['{"a":1}', '{"b":2}']);
    expect(buf.finish().lines).toEqual([]);
  });

  it('takeParsableTail only consumes valid complete JSON from draft tail', () => {
    const buf = new JsonlLineBuffer();
    buf.push('{"version":"1.0"');
    expect(buf.takeParsableTail().lines).toEqual([]);
    buf.push('}');
    expect(buf.takeParsableTail().lines).toEqual(['{"version":"1.0"}']);
  });

  it('rejects blocks over byte/line limits', () => {
    const buf = new JsonlLineBuffer();
    const err = buf.push('x'.repeat(SURFACE_LIMITS.maxBlockBytes + 1)).error;
    expect(err?.code).toBe('LIMIT_EXCEEDED');
  });
});
```
创建 `gui/src/surfaces/runtime.test.ts`：
```ts
import { describe, expect, it, vi } from 'vitest';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import { createSurfaceRuntime, toActionEnvelope } from './runtime';

function makeRuntime(onError = vi.fn()) {
  return createSurfaceRuntime({ catalogs: [basicCatalog], onError });
}

describe('SurfaceRuntime (A2UI v1.0 adapter)', () => {
  it('applies createSurface/updateComponents/updateDataModel in order', () => {
    const runtime = makeRuntime();
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id } }))).toBeNull();
    expect(runtime.applyLine(JSON.stringify({
      version: '1.0',
      updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: { '@path': '/title' } }] },
    }))).toBeNull();
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', updateDataModel: { surfaceId: 's1', path: '/title', value: 'Hello' } }))).toBeNull();
    expect(runtime.getSurfaces()).toHaveLength(1);
    expect(runtime.getSurfaces()[0]!.dataModel.get('/title')).toBe('Hello');
    runtime.dispose();
  });

  it('rejects invalid JSON, unsupported envelopes and returns errors', () => {
    const runtime = makeRuntime();
    expect(runtime.applyLine('not-json')?.code).toBe('INVALID_JSON');
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', callRendererFunction: { functionCallId: 'f', callFunction: { '@call': 'x' } } }))?.code).toBe('UNSUPPORTED_MESSAGE');
    const dup = runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id } }));
    expect(dup).toBeNull();
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id } }))).not.toBeNull();
    runtime.dispose();
  });

  it('returns data model only for sendDataModel surfaces', () => {
    const runtime = makeRuntime();
    runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id, sendDataModel: true, dataModel: { n: 2 } } }));
    expect(runtime.getDataModel('s1')).toEqual({ surfaceId: 's1', dataModel: { n: 2 } });
    runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's2', catalogId: basicCatalog.id } }));
    expect(runtime.getDataModel('s2')).toBeUndefined();
    runtime.dispose();
  });

  it('normalizes ActionPayload to a standard A2UI v1.0 action envelope', () => {
    const envelope = toActionEnvelope({
      name: 'confirm', surfaceId: 's1', sourceComponentId: 'btn', timestamp: '2026-01-01T00:00:00.000Z',
      context: { x: 1 }, userMessage: 'Go', catalogId: basicCatalog.id,
    });
    expect(envelope).toEqual({
      version: '1.0',
      action: { name: 'confirm', surfaceId: 's1', sourceComponentId: 'btn', timestamp: '2026-01-01T00:00:00.000Z', context: { x: 1 }, userMessage: 'Go', catalogId: basicCatalog.id },
    });
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/jsonl.test.ts src/surfaces/runtime.test.ts
```
Expected: FAIL——模块不存在。

- [ ] **Step 3: 实现 protocol / limits / jsonl / runtime**

创建 `gui/src/surfaces/protocol.ts`：
```ts
export const A2UI_PROTOCOL_VERSION = '1.0' as const;
export const A2UI_BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

export interface SurfaceErrorInfo {
  code: string;
  message: string;
  surfaceId?: string;
}

export interface SurfaceOrigin {
  sessionId?: string;
  viewScope?: string;
  entryKey: string;
  blockKey: string;
}

export interface A2uiActionEnvelope {
  version: '1.0';
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context?: Record<string, unknown>;
    userMessage?: string;
    catalogId?: string;
    metadata?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

export interface SurfaceDataModelPayload {
  surfaceId: string;
  dataModel: unknown;
}
```

创建 `gui/src/surfaces/limits.ts`：
```ts
export const SURFACE_LIMITS = {
  /** 单块源码字节上限（UTF-16 code unit 近似） */
  maxBlockBytes: 128 * 1024,
  maxMessagesPerBlock: 500,
  maxComponentsPerSurface: 200,
  maxRenderDepth: 32,
} as const;
```

创建 `gui/src/surfaces/jsonl.ts`：
```ts
import { SURFACE_LIMITS } from './limits';
import type { SurfaceErrorInfo } from './protocol';

export interface JsonlFeedResult {
  lines: string[];
  error?: SurfaceErrorInfo;
}

/** 按行切分 A2UI JSONL；半行留缓冲，空行忽略；字节/消息数超限即报错。 */
export class JsonlLineBuffer {
  private buffer = '';
  private bytes = 0;
  private lines = 0;

  push(chunk: string): JsonlFeedResult {
    if (this.bytes + chunk.length > SURFACE_LIMITS.maxBlockBytes) {
      return { lines: [], error: { code: 'LIMIT_EXCEEDED', message: `UI source exceeds ${SURFACE_LIMITS.maxBlockBytes} bytes` } };
    }
    this.bytes += chunk.length;
    this.buffer += chunk;
    const out: string[] = [];
    let idx = this.buffer.indexOf('\n');
    while (idx >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (line !== '') {
        this.lines += 1;
        if (this.lines > SURFACE_LIMITS.maxMessagesPerBlock) {
          return { lines: out, error: { code: 'LIMIT_EXCEEDED', message: `More than ${SURFACE_LIMITS.maxMessagesPerBlock} UI messages in one block` } };
        }
        out.push(line);
      }
      idx = this.buffer.indexOf('\n');
    }
    return { lines: out };
  }

  finish(): JsonlFeedResult {
    const line = this.buffer.trim();
    this.buffer = '';
    if (line === '') return { lines: [] };
    this.lines += 1;
    if (this.lines > SURFACE_LIMITS.maxMessagesPerBlock) {
      return { lines: [], error: { code: 'LIMIT_EXCEEDED', message: `More than ${SURFACE_LIMITS.maxMessagesPerBlock} UI messages in one block` } };
    }
    return { lines: [line] };
  }

  /** 草稿态尝试消费无换行结尾的完整 JSON 行；不完整则保留在缓冲。 */
  takeParsableTail(): JsonlFeedResult {
    const line = this.buffer.trim();
    if (line === '') return { lines: [] };
    try {
      JSON.parse(line);
    } catch {
      return { lines: [] };
    }
    this.buffer = '';
    this.lines += 1;
    if (this.lines > SURFACE_LIMITS.maxMessagesPerBlock) {
      return { lines: [], error: { code: 'LIMIT_EXCEEDED', message: `More than ${SURFACE_LIMITS.maxMessagesPerBlock} UI messages in one block` } };
    }
    return { lines: [line] };
  }

  get messageCount(): number {
    return this.lines;
  }

  reset(): void {
    this.buffer = '';
    this.bytes = 0;
    this.lines = 0;
  }
}
```

创建 `gui/src/surfaces/runtime.ts`：
```ts
import type { ActionPayload, Catalog, ComponentApi, FunctionImplementation, SurfaceModel } from '@a2ui/web_core';
import { MessageProcessor } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import { SURFACE_LIMITS } from './limits';
import type { A2uiActionEnvelope, SurfaceDataModelPayload, SurfaceErrorInfo } from './protocol';

export interface SurfaceRuntimeOptions {
  catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  onAction?: (action: ActionPayload) => void | Promise<void>;
  onError?: (err: SurfaceErrorInfo) => void;
  onSurfaceListChange?: () => void;
}

export interface SurfaceRuntime {
  readonly supportedCatalogIds: readonly string[];
  applyLine(line: string): SurfaceErrorInfo | null;
  getSurfaces(): readonly SurfaceModel<ReactCatalogComponent>[];
  subscribe(listener: () => void): () => void;
  getDataModel(surfaceId: string): SurfaceDataModelPayload | undefined;
  dispose(): void;
}

const SUPPORTED_KEYS = new Set(['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface']);

function isSupportedEnvelope(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const msg = value as Record<string, unknown>;
  if (msg.version !== '1.0') return false;
  const keys = Object.keys(msg).filter((k) => k !== 'version');
  return keys.length === 1 && SUPPORTED_KEYS.has(keys[0]!);
}

function asError(value: unknown, fallback = 'A2UI error'): SurfaceErrorInfo {
  if (typeof value !== 'object' || value === null) return { code: 'A2UI_ERROR', message: fallback };
  const obj = value as Record<string, unknown>;
  const code = typeof obj.code === 'string' ? obj.code : 'A2UI_ERROR';
  const message = typeof obj.message === 'string' ? obj.message : fallback;
  return typeof obj.surfaceId === 'string' ? { code, message, surfaceId: obj.surfaceId } : { code, message };
}

function maxDepth(childrenOf: (id: string) => string[], rootId: string): number {
  let max = 0;
  const stack: Array<[string, number]> = [[rootId, 1]];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const [id, depth] = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    if (depth > max) max = depth;
    for (const child of childrenOf(id)) stack.push([child, depth + 1]);
  }
  return max;
}

export function createSurfaceRuntime(opts: SurfaceRuntimeOptions): SurfaceRuntime {
  const processor = new MessageProcessor(opts.catalogs, opts.onAction, {
    version: '1.0',
    reportErrorsOnly: true,
  });
  let surfaces: readonly SurfaceModel<ReactCatalogComponent>[] = [];
  const listeners = new Set<() => void>();
  let disposed = false;
  const refresh = (): void => {
    if (disposed) return;
    surfaces = Array.from(processor.getSurfaces().values()) as unknown as SurfaceModel<ReactCatalogComponent>[];
    for (const listener of listeners) listener();
    opts.onSurfaceListChange?.();
  };
  processor.onSurfaceCreated(() => refresh());
  processor.onSurfaceDeleted(() => refresh());
  return {
    supportedCatalogIds: opts.catalogs.map((c) => c.id),
    applyLine(line) {
      const trimmed = line.trim();
      if (trimmed === '') return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        const err: SurfaceErrorInfo = { code: 'INVALID_JSON', message: 'A2UI message line is not valid JSON' };
        opts.onError?.(err);
        return err;
      }
      if (!isSupportedEnvelope(parsed)) {
        const err: SurfaceErrorInfo = { code: 'UNSUPPORTED_MESSAGE', message: 'Unsupported A2UI message envelope' };
        opts.onError?.(err);
        return err;
      }
      let errors: SurfaceErrorInfo[] = [];
      try {
        const result = processor.processMessagesWithErrors(parsed as never);
        errors = result.map((e) => asError((e as unknown as { error?: unknown }).error));
      } catch (e) {
        errors = [asError(e)];
      }
      for (const surface of processor.getSurfaces().values()) {
        const tooMany = surface.componentsModel.size > SURFACE_LIMITS.maxComponentsPerSurface;
        const tooDeep = maxDepth((id) => surface.componentsModel.getChildIds(id), surface.rootId) > SURFACE_LIMITS.maxRenderDepth;
        if (tooMany || tooDeep) {
          const err: SurfaceErrorInfo = {
            code: 'LIMIT_EXCEEDED',
            message: tooMany
              ? `Surface exceeds ${SURFACE_LIMITS.maxComponentsPerSurface} components`
              : `Surface exceeds ${SURFACE_LIMITS.maxRenderDepth} render depth`,
            surfaceId: surface.id,
          };
          errors = [...errors, err];
          processor.model.deleteSurface(surface.id);
        }
      }
      for (const err of errors) opts.onError?.(err);
      refresh();
      return errors[0] ?? null;
    },
    getSurfaces: () => surfaces,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getDataModel(surfaceId) {
      const surface = processor.getSurface(surfaceId);
      if (surface === undefined || !surface.sendDataModel) return undefined;
      return { surfaceId, dataModel: surface.dataModel.get('/') };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      processor.dispose();
    },
  };
}

export function toActionEnvelope(action: ActionPayload): A2uiActionEnvelope {
  const { name, surfaceId, sourceComponentId, timestamp, context, userMessage, catalogId, metadata } = action;
  return {
    version: '1.0',
    action: {
      name,
      surfaceId,
      sourceComponentId,
      timestamp,
      ...(context !== undefined ? { context } : {}),
      ...(userMessage !== undefined ? { userMessage } : {}),
      ...(catalogId !== undefined ? { catalogId } : {}),
      ...(metadata !== undefined ? { metadata: metadata as Record<string, unknown> } : {}),
    },
  };
}
```
说明：`processMessagesWithErrors` 返回 `RendererErrorMessage[]`，其 `.error` 字段是 `A2uiRendererError`；若 SDK 实际字段路径不同，按 d.ts 调整 `asError((e as unknown as { error?: unknown }).error)`。

- [ ] **Step 4: 运行测试确认通过**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/jsonl.test.ts src/surfaces/runtime.test.ts
```
Expected: 全 PASS。

- [ ] **Step 5: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/surfaces/protocol.ts gui/src/surfaces/limits.ts gui/src/surfaces/jsonl.ts gui/src/surfaces/runtime.ts gui/src/surfaces/runtime.test.ts gui/src/surfaces/jsonl.test.ts
git commit -m "feat(gui): A2UI v1.0 runtime 适配与 JSONL/资源护栏"
```

---

### Task 4: Surface 块控制器与 runtime LRU

**Files:**
- Create: `gui/src/surfaces/block-controller.ts`
- Create: `gui/src/surfaces/runtime-store.ts`
- Test: `gui/src/surfaces/block-controller.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `SurfaceRuntime` / `createSurfaceRuntime` / `JsonlLineBuffer` / `toActionEnvelope`；Task 5 未建前的 bridge 类型在本任务先用最小 `SurfaceActionSink` 接口，Task 5 再对齐 `SurfaceHostBridge`。
- Produces:
  - `SurfaceBlockSnapshot { version; surfaces; errors; fatal; pendingAction; source; draft }`
  - `SurfaceBlockController { feed(code, draft); getSnapshot(); subscribe(fn); getRuntime(); updateHost(origin, bridge); dispose() }`
  - `acquireSurfaceBlock(key, opts)` / `resetSurfaceBlockStoreForTest()` / `surfaceBlockStoreSize()`

- [ ] **Step 1: 写失败测试**

创建 `gui/src/surfaces/block-controller.test.ts`：
```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import { SurfaceBlockController } from './block-controller';
import { acquireSurfaceBlock, resetSurfaceBlockStoreForTest, surfaceBlockStoreSize } from './runtime-store';
import type { A2uiActionEnvelope, SurfaceOrigin } from './protocol';

const origin: SurfaceOrigin = { entryKey: 'k1', blockKey: 'k1:0', sessionId: 's', viewScope: 'v' };
const bridge = {
  readOnly: false,
  supportedCatalogIds: [basicCatalog.id],
  submitAction: vi.fn(async (_input: { origin: SurfaceOrigin; action: A2uiActionEnvelope }) => {}),
  openUrl: vi.fn(),
};
const opts = { catalogs: [basicCatalog], origin, bridge };

afterEach(() => {
  resetSurfaceBlockStoreForTest();
  vi.clearAllMocks();
});

describe('SurfaceBlockController', () => {
  it('processes incremental JSONL lines and keeps trailing line buffered', () => {
    const ctrl = new SurfaceBlockController(opts);
    ctrl.feed('{"version":"1.0","createSurface":{"surfaceId":"s1","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}\n', true);
    expect(ctrl.getSnapshot().surfaces).toHaveLength(1);
    ctrl.feed(JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: 'Hi' }] } }), true);
    expect(ctrl.getSnapshot().surfaces[0]!.componentsModel.size).toBe(1);
    ctrl.dispose();
  });

  it('finalizes trailing line and reports malformed JSON as fatal', () => {
    const ctrl = new SurfaceBlockController(opts);
    ctrl.feed('not json', false);
    const snap = ctrl.getSnapshot();
    expect(snap.fatal).toBe(true);
    expect(snap.errors[0]?.code).toBe('INVALID_JSON');
    ctrl.dispose();
  });

  it('invokes bridge.submitAction for actions and toggles pendingAction', async () => {
    let resolve!: () => void;
    const submit = vi.fn(() => new Promise<void>((r) => { resolve = r; }));
    const ctrl = new SurfaceBlockController({ ...opts, bridge: { ...bridge, submitAction: submit } });
    const call = ctrl.handleAction({
      name: 'go', surfaceId: 's1', sourceComponentId: 'btn', timestamp: 't', context: { x: 1 }, userMessage: 'Go',
    });
    expect(ctrl.getSnapshot().pendingAction).toBe(true);
    await Promise.resolve();
    expect(submit).toHaveBeenCalledTimes(1);
    resolve();
    await call;
    expect(ctrl.getSnapshot().pendingAction).toBe(false);
    ctrl.dispose();
  });

  it('stores controllers in a bounded LRU and disposes on eviction', () => {
    const first = acquireSurfaceBlock('key-a', opts);
    expect(surfaceBlockStoreSize()).toBe(1);
    for (let i = 0; i < 32; i += 1) acquireSurfaceBlock(`key-${i}`, opts);
    expect(surfaceBlockStoreSize()).toBe(32);
    expect(first.getSnapshot().fatal).toBe(false);
    // 证明 key-a 已被淘汰：再次 acquire 为新实例
    expect(acquireSurfaceBlock('key-a', opts)).not.toBe(first);
  });
});
```
说明：`handleAction` 是 controller 的公开动作入口（runtime 的 `onAction` 回调与测试共用），负责 pending 守卫、`submitAction` 调用与错误回落。

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/block-controller.test.ts
```
Expected: FAIL——模块不存在。

- [ ] **Step 3: 实现 block-controller**

创建 `gui/src/surfaces/block-controller.ts`：
```ts
import type { ActionPayload, Catalog, ComponentApi, FunctionImplementation, SurfaceModel } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import { JsonlLineBuffer } from './jsonl';
import type { A2uiActionEnvelope, SurfaceErrorInfo, SurfaceOrigin } from './protocol';
import { createSurfaceRuntime, toActionEnvelope, type SurfaceRuntime } from './runtime';

export interface SurfaceBlockSnapshot {
  version: number;
  surfaces: readonly SurfaceModel<ReactCatalogComponent>[];
  errors: readonly SurfaceErrorInfo[];
  fatal: boolean;
  pendingAction: boolean;
  source: string;
  draft: boolean;
}

export interface SurfaceBlockBridge {
  readonly readOnly: boolean;
  submitAction(input: { origin: SurfaceOrigin; action: A2uiActionEnvelope; dataModel?: { surfaceId: string; dataModel: unknown } }): Promise<void>;
  onError?(err: unknown): void;
}

export interface SurfaceBlockControllerOptions {
  catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  origin: SurfaceOrigin;
  bridge: SurfaceBlockBridge;
}

export class SurfaceBlockController {
  private readonly catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  private origin: SurfaceOrigin;
  private bridge: SurfaceBlockBridge;
  private runtime: SurfaceRuntime;
  private readonly lines = new JsonlLineBuffer();
  private readonly listeners = new Set<() => void>();
  private snapshot: SurfaceBlockSnapshot = { version: 0, surfaces: [], errors: [], fatal: false, pendingAction: false, source: '', draft: false };

  constructor(opts: SurfaceBlockControllerOptions) {
    this.catalogs = opts.catalogs;
    this.origin = opts.origin;
    this.bridge = opts.bridge;
    this.runtime = this.createRuntime();
  }

  private createRuntime(): SurfaceRuntime {
    return createSurfaceRuntime({
      catalogs: this.catalogs,
      onAction: (action) => this.handleAction(action),
      onError: (err) => this.pushError(err),
      onSurfaceListChange: () => this.refreshSurfaces(),
    });
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private pushError(err: SurfaceErrorInfo): void {
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, errors: [...this.snapshot.errors, err] };
    this.emit();
  }

  private refreshSurfaces(): void {
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, surfaces: this.runtime.getSurfaces() };
    this.emit();
  }

  private resetRuntime(): void {
    this.runtime.dispose();
    this.runtime = this.createRuntime();
    this.lines.reset();
    this.snapshot = { version: this.snapshot.version + 1, surfaces: [], errors: [], fatal: false, pendingAction: false, source: '', draft: false };
  }

  private static isFatalCode(code: string): boolean {
    return code === 'INVALID_JSON' || code === 'UNSUPPORTED_MESSAGE' || code === 'LIMIT_EXCEEDED';
  }

  feed(nextCode: string, draft: boolean): void {
    if (this.snapshot.fatal) return;
    if (!nextCode.startsWith(this.snapshot.source)) this.resetRuntime();
    const added = nextCode.slice(this.snapshot.source.length);
    let fatal = false;
    if (added !== '') {
      const pushed = this.lines.push(added);
      if (pushed.error !== undefined) {
        this.pushError(pushed.error);
        fatal = true;
      }
      for (const line of pushed.lines) {
        const err = this.runtime.applyLine(line);
        if (err !== null && SurfaceBlockController.isFatalCode(err.code)) fatal = true;
      }
    }
    if (!fatal && !draft) {
      const tail = this.lines.finish();
      if (tail.error !== undefined) {
        this.pushError(tail.error);
        fatal = true;
      }
      for (const line of tail.lines) {
        const err = this.runtime.applyLine(line);
        if (err !== null && SurfaceBlockController.isFatalCode(err.code)) fatal = true;
      }
    } else if (!fatal && draft) {
      const tail = this.lines.takeParsableTail();
      if (tail.error !== undefined) {
        this.pushError(tail.error);
        fatal = true;
      }
      for (const line of tail.lines) {
        const err = this.runtime.applyLine(line);
        if (err !== null) fatal = fatal || SurfaceBlockController.isFatalCode(err.code);
      }
    }
    this.snapshot = {
      ...this.snapshot,
      version: this.snapshot.version + 1,
      source: nextCode,
      fatal: this.snapshot.fatal || fatal,
      draft,
      surfaces: this.runtime.getSurfaces(),
    };
    this.emit();
  }

  async handleAction(action: ActionPayload): Promise<void> {
    if (this.snapshot.pendingAction) return;
    if (this.bridge.readOnly) {
      this.bridge.onError?.(new Error('UI actions are unavailable in read-only view'));
      return;
    }
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, pendingAction: true };
    this.emit();
    try {
      await this.bridge.submitAction({
        origin: this.origin,
        action: toActionEnvelope(action),
        dataModel: this.runtime.getDataModel(action.surfaceId),
      });
    } catch (err) {
      this.bridge.onError?.(err);
    } finally {
      this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, pendingAction: false };
      this.emit();
    }
  }

  updateHost(origin: SurfaceOrigin, bridge: SurfaceBlockBridge): void {
    this.origin = origin;
    this.bridge = bridge;
  }

  getRuntime(): SurfaceRuntime {
    return this.runtime;
  }

  getSnapshot = (): SurfaceBlockSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  dispose(): void {
    this.runtime.dispose();
    this.listeners.clear();
  }
}
```
注意：`JsonlLineBuffer.reset()` 已在 Task 3 定义；`resetRuntime()` 同时重置快照，避免旧 surfaces/errors 残留。

- [ ] **Step 4: 实现 runtime-store**

创建 `gui/src/surfaces/runtime-store.ts`：
```ts
import { LruMap } from '../lru-map';
import { SurfaceBlockController, type SurfaceBlockControllerOptions } from './block-controller';

const STORE_CAP = 32;
const controllers = new LruMap<string, SurfaceBlockController>(STORE_CAP, (_key, controller) => controller.dispose());

export function acquireSurfaceBlock(key: string, opts: SurfaceBlockControllerOptions): SurfaceBlockController {
  const existing = controllers.get(key);
  if (existing !== undefined) {
    existing.updateHost(opts.origin, opts.bridge);
    return existing;
  }
  const created = new SurfaceBlockController(opts);
  controllers.set(key, created);
  return created;
}

export function surfaceBlockStoreSize(): number {
  return controllers.size;
}

export function resetSurfaceBlockStoreForTest(): void {
  for (const [, controller] of controllers.entries()) controller.dispose();
  controllers.clear();
}
```
说明：`resetSurfaceBlockStoreForTest` 仅测试消费。

- [ ] **Step 5: 运行测试确认通过**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/block-controller.test.ts
```
Expected: 全 PASS。

- [ ] **Step 6: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/surfaces/block-controller.ts gui/src/surfaces/runtime-store.ts gui/src/surfaces/block-controller.test.ts gui/src/surfaces/jsonl.ts
git commit -m "feat(gui): A2UI 块控制器与 runtime 缓存"
```

---

### Task 5: Host Bridge、交互上下文与动作文本

**Files:**
- Create: `gui/src/surfaces/host-bridge.tsx`
- Create: `gui/src/surfaces/action-text.ts`
- Test: `gui/src/surfaces/action-text.test.tsx`

**Interfaces:**
- Consumes: Task 3 `protocol.ts`
- Produces:
  - `SurfaceHostBridge { readOnly; supportedCatalogIds; submitAction({origin,action,dataModel?}); openUrl(url); onError? }`
  - `SurfaceHostProvider` / `useSurfaceHost` / `SURFACE_HOST_DEFAULT` / `createChatSurfaceHost`
  - `SurfaceInteractionProvider` / `useSurfaceInteraction` → `{pending,readOnly}`
  - `registerSurfaceHost(surface, bridge)` / `hostOfSurface(surface)`
  - `actionToUserMessage(envelope, dataModel?)`

- [ ] **Step 1: 写失败测试**

创建 `gui/src/surfaces/action-text.test.tsx`：
```tsx
import { describe, expect, it, vi } from 'vitest';
import { actionToUserMessage } from './action-text';
import { SURFACE_HOST_DEFAULT, createChatSurfaceHost, hostOfSurface, registerSurfaceHost } from './host-bridge';
import { A2UI_BASIC_CATALOG_ID, type A2uiActionEnvelope, type SurfaceOrigin } from './protocol';

const origin: SurfaceOrigin = { entryKey: 'e1', blockKey: 'e1:0', sessionId: 's1', viewScope: 'v1' };
const envelope: A2uiActionEnvelope = {
  version: '1.0',
  action: {
    name: 'confirm_booking',
    surfaceId: 'booking',
    sourceComponentId: 'submit_btn',
    timestamp: '2026-12-30T00:00:00.000Z',
    context: { outboundPax: 2 },
    userMessage: 'Confirmed for 2 passengers',
  },
};

describe('A2UI action -> user turn text', () => {
  it('renders userMessage first and embeds standard action JSON in details', () => {
    const text = actionToUserMessage(envelope, { surfaceId: 'booking', dataModel: { outboundPax: 2 } });
    expect(text.startsWith('Confirmed for 2 passengers\n\n<details><summary>UI action details</summary>')).toBe(true);
    expect(text).toContain('```a2ui-action');
    expect(text).toContain('"name": "confirm_booking"');
    expect(text).toContain('```a2ui-data-model');
    expect(text).toContain('"surfaceId": "booking"');
    expect(text).toContain('</details>');
  });

  it('falls back to UI action name and omits data model when absent', () => {
    const text = actionToUserMessage({ version: '1.0', action: { ...envelope.action, userMessage: undefined } });
    expect(text.startsWith('UI action: confirm_booking')).toBe(true);
    expect(text).not.toContain('a2ui-data-model');
  });

  it('chat host bridge routes submitAction through submitText', async () => {
    const submit = vi.fn(async (_text: string) => {});
    const bridge = createChatSurfaceHost(submit);
    expect(bridge.readOnly).toBe(false);
    expect(bridge.supportedCatalogIds).toEqual([A2UI_BASIC_CATALOG_ID]);
    await bridge.submitAction({ origin, action: envelope });
    expect(submit).toHaveBeenCalledTimes(1);
    const sent = submit.mock.calls[0]![0];
    expect(sent).toContain('Confirmed for 2 passengers');
    expect(sent).toContain('```a2ui-action');
  });

  it('default provider is readOnly and rejects submitAction', async () => {
    expect(SURFACE_HOST_DEFAULT.readOnly).toBe(true);
    await expect(SURFACE_HOST_DEFAULT.submitAction({ origin, action: envelope })).rejects.toThrow();
  });

  it('surface host registry maps surface objects', () => {
    const surface = {};
    const off = registerSurfaceHost(surface, SURFACE_HOST_DEFAULT);
    expect(hostOfSurface(surface)).toBe(SURFACE_HOST_DEFAULT);
    off();
    expect(hostOfSurface(surface)).toBeUndefined();
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/action-text.test.tsx
```
Expected: FAIL——模块不存在。

- [ ] **Step 3: 实现 action-text.ts**

创建 `gui/src/surfaces/action-text.ts`：
```ts
import type { A2uiActionEnvelope, SurfaceDataModelPayload } from './protocol';

/** 把标准 A2UI action 转写为可回放的用户消息文本（进入模型上下文：固定词英文单语）。 */
export function actionToUserMessage(envelope: A2uiActionEnvelope, dataModel?: SurfaceDataModelPayload): string {
  const action = envelope.action;
  const head = typeof action.userMessage === 'string' && action.userMessage.trim() !== ''
    ? action.userMessage.trim()
    : `UI action: ${action.name}`;
  const lines = [
    head,
    '',
    '<details><summary>UI action details</summary>',
    '',
    '```a2ui-action',
    JSON.stringify(envelope, null, 2),
    '```',
  ];
  if (dataModel !== undefined) {
    lines.push('', '```a2ui-data-model', JSON.stringify(dataModel), '```');
  }
  lines.push('', '</details>');
  return lines.join('\n');
}
```

- [ ] **Step 4: 实现 host-bridge.tsx**

创建 `gui/src/surfaces/host-bridge.tsx`：
```tsx
import { createContext, useContext } from 'react';
import { t } from '../i18n';
import { openExternalUrl } from '../ui-util';
import { actionToUserMessage } from './action-text';
import { A2UI_BASIC_CATALOG_ID, type A2uiActionEnvelope, type SurfaceDataModelPayload, type SurfaceOrigin } from './protocol';

export interface SurfaceHostBridge {
  readonly readOnly: boolean;
  readonly supportedCatalogIds: readonly string[];
  submitAction(input: { origin: SurfaceOrigin; action: A2uiActionEnvelope; dataModel?: SurfaceDataModelPayload }): Promise<void>;
  openUrl(url: string): void;
  onError?(err: unknown): void;
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export const SURFACE_HOST_DEFAULT: SurfaceHostBridge = {
  readOnly: true,
  supportedCatalogIds: [A2UI_BASIC_CATALOG_ID],
  submitAction: async () => {
    throw new Error(t('Interactive actions are unavailable here', '此处不可执行交互动作'));
  },
  openUrl(url) {
    if (isHttpUrl(url)) openExternalUrl(url);
  },
};

export function createChatSurfaceHost(submitText: (text: string) => Promise<void>, onError?: (err: unknown) => void): SurfaceHostBridge {
  return {
    readOnly: false,
    supportedCatalogIds: [A2UI_BASIC_CATALOG_ID],
    async submitAction({ action, dataModel }) {
      await submitText(actionToUserMessage(action, dataModel));
    },
    openUrl(url) {
      if (isHttpUrl(url)) openExternalUrl(url);
    },
    ...(onError !== undefined ? { onError } : {}),
  };
}

const SurfaceHostContext = createContext<SurfaceHostBridge>(SURFACE_HOST_DEFAULT);
export const SurfaceHostProvider = SurfaceHostContext.Provider;
export function useSurfaceHost(): SurfaceHostBridge {
  return useContext(SurfaceHostContext);
}

export interface SurfaceInteractionState {
  pending: boolean;
  readOnly: boolean;
}
const SurfaceInteractionContext = createContext<SurfaceInteractionState>({ pending: false, readOnly: true });
export const SurfaceInteractionProvider = SurfaceInteractionContext.Provider;
export function useSurfaceInteraction(): SurfaceInteractionState {
  return useContext(SurfaceInteractionContext);
}

const surfaceHosts = new WeakMap<object, SurfaceHostBridge>();
export function registerSurfaceHost(surface: object, bridge: SurfaceHostBridge): () => void {
  surfaceHosts.set(surface, bridge);
  return () => {
    if (surfaceHosts.get(surface) === bridge) surfaceHosts.delete(surface);
  };
}
export function hostOfSurface(surface: unknown): SurfaceHostBridge | undefined {
  return typeof surface === 'object' && surface !== null ? surfaceHosts.get(surface) : undefined;
}
```

- [ ] **Step 5: 运行测试确认通过**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/action-text.test.tsx
```
Expected: 全 PASS。

- [ ] **Step 6: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/surfaces/host-bridge.tsx gui/src/surfaces/action-text.ts gui/src/surfaces/action-text.test.tsx
git commit -m "feat(gui): A2UI 宿主桥与动作文本转写"
```

---

### Task 6: Basic Catalog 视觉层一：布局与展示组件

**Files:**
- Create: `gui/src/surfaces/catalog/basic/helpers.tsx`
- Create: `gui/src/surfaces/catalog/basic/views-media.tsx`
- Create: `gui/src/surfaces/catalog/basic/views-layout.tsx`
- Create: `gui/src/surfaces/surfaces.css`
- Test: `gui/src/surfaces/catalog/basic/views-media.test.tsx`、`gui/src/surfaces/catalog/basic/views-layout.test.tsx`

**Interfaces:**
- Consumes: `@a2ui/react` `createComponentImplementation`、`@a2ui/web_core/v1_0` 的 Basic Catalog `*Api`、Task 5 host context、现有 `MarkdownCached`/`MdImage`/`ModalShell`。
- Produces: `SUNSHINE_MEDIA_COMPONENTS`、`SUNSHINE_LAYOUT_COMPONENTS`（12 个标准组件实现：Text、Image、Icon、Video、AudioPlayer、Row、Column、List、Card、Tabs、Modal、Divider）与 `helpers.tsx` 共用工具。

- [ ] **Step 1: 写失败测试**

创建 `gui/src/surfaces/catalog/basic/views-layout.test.tsx`：
```tsx
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { A2uiSurface } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_LAYOUT_COMPONENTS } from './views-layout';
import { SUNSHINE_MEDIA_COMPONENTS } from './views-media';

function renderSurface(components: unknown[], dataModel: Record<string, unknown> = {}, catalogId?: string) {
  const catalog = basicCatalog.withEntries([...SUNSHINE_LAYOUT_COMPONENTS, ...SUNSHINE_MEDIA_COMPONENTS] as never, BASIC_FUNCTIONS);
  const processor = new MessageProcessor([catalog as never], undefined, { version: '1.0', reportErrorsOnly: true });
  processor.processMessages([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'test',
        catalogId: catalogId ?? catalog.id,
        components,
        dataModel,
      },
    },
  ] as never);
  const surface = processor.getSurface('test');
  if (surface === undefined) throw new Error('surface not created');
  render(<A2uiSurface surface={surface as never} />);
}

describe('Basic Catalog layout views', () => {
  it('renders Card > Column > [Text, Divider]', () => {
    renderSurface([
      { id: 'root', component: 'Card', child: 'col' },
      { id: 'col', component: 'Column', children: ['title', 'div'] },
      { id: 'title', component: 'Text', text: 'Title' },
      { id: 'div', component: 'Divider' },
    ]);
    expect(screen.getByText('Title')).toBeDefined();
    expect(document.querySelector('.sx-a2ui-card')).not.toBeNull();
    expect(document.querySelector('.sx-a2ui-divider')).not.toBeNull();
  });

  it('renders Tabs with local active tab state', () => {
    renderSurface([
      { id: 'root', component: 'Tabs', tabs: [{ title: 'One', child: 'a' }, { title: 'Two', child: 'b' }] },
      { id: 'a', component: 'Text', text: 'Tab A' },
      { id: 'b', component: 'Text', text: 'Tab B' },
    ]);
    expect(screen.getByText('Tab A')).toBeDefined();
    expect(screen.queryByText('Tab B')).toBeNull();
    screen.getByRole('tab', { name: 'Two' }).click();
    expect(screen.getByText('Tab B')).toBeDefined();
  });
});
```
创建 `gui/src/surfaces/catalog/basic/views-media.test.tsx`：
```tsx
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { A2uiSurface } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_MEDIA_COMPONENTS } from './views-media';
import { SUNSHINE_LAYOUT_COMPONENTS } from './views-layout';

function renderMedia(components: unknown[]) {
  const catalog = basicCatalog.withEntries([...SUNSHINE_MEDIA_COMPONENTS, ...SUNSHINE_LAYOUT_COMPONENTS] as never, BASIC_FUNCTIONS);
  const processor = new MessageProcessor([catalog as never], undefined, { version: '1.0', reportErrorsOnly: true });
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 'm', catalogId: catalog.id, components } }] as never);
  const surface = processor.getSurface('m');
  if (surface === undefined) throw new Error('surface not created');
  render(<A2uiSurface surface={surface as never} />);
}

describe('Basic Catalog media views', () => {
  it('renders Text markdown and escapes HTML scripts', () => {
    renderMedia([{ id: 'root', component: 'Text', text: 'Hello **world** <script>alert(1)</script>' }]);
    expect(screen.getByText('world')).toBeDefined();
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('.sx-a2ui-text')).not.toBeNull();
  });

  it('rejects non-http media URLs and renders Icon whitelist', () => {
    renderMedia([
      { id: 'root', component: 'Column', children: ['icon', 'video'] },
      { id: 'icon', component: 'Icon', name: 'check' },
      { id: 'video', component: 'Video', url: 'javascript:alert(1)' },
    ]);
    expect(document.querySelector('.sx-a2ui-icon')).not.toBeNull();
    expect(document.querySelector('.sx-a2ui-media-error')).not.toBeNull();
  });
});
```
注意：media 测试只覆盖展示组件；`Column` 通过同目录的 layout 实现提供，测试内合并两份实现以构造完整子集 catalog。

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/catalog/basic/views-media.test.tsx src/surfaces/catalog/basic/views-layout.test.tsx
```
Expected: FAIL——组件模块不存在。

- [ ] **Step 3: 实现 helpers.tsx**

创建 `gui/src/surfaces/catalog/basic/helpers.tsx`：
```tsx
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { createComponentImplementation } from '@a2ui/react';
import type { ComponentApi } from '@a2ui/web_core';

export type BasicProps = Record<string, unknown>;

export interface BasicRenderArgs {
  props: BasicProps;
  buildChild: (id: string, basePath?: string) => ReactNode;
  accessibilityRef?: (el: Element | null) => void;
  validationErrorsRef?: (el: Element | null) => void;
}

export type BasicView = (args: BasicRenderArgs) => JSX.Element;

export function basicImpl(api: ComponentApi, view: BasicView) {
  return createComponentImplementation(api, (args) => view({
    props: args.props as unknown as BasicProps,
    buildChild: args.buildChild as unknown as (id: string, basePath?: string) => ReactNode,
    accessibilityRef: args.accessibilityRef,
    validationErrorsRef: args.validationErrorsRef,
  }));
}

function refKey(child: unknown, fallback: number): string {
  if (typeof child === 'string') return child;
  if (typeof child === 'object' && child !== null && 'id' in child) return String((child as { id: unknown }).id);
  return String(fallback);
}

export function renderChild(buildChild: (id: string, basePath?: string) => ReactNode, child: unknown): ReactNode {
  if (child === null || child === undefined || child === '') return null;
  if (Array.isArray(child)) {
    return child.map((item, i) => <Fragment key={`${refKey(item, i)}:${i}`}>{renderChild(buildChild, item)}</Fragment>);
  }
  if (typeof child === 'string') return buildChild(child);
  if (typeof child === 'object' && 'id' in child) {
    const ref = child as { id: string; basePath?: string };
    return buildChild(ref.id, ref.basePath);
  }
  return null;
}

export function renderChildren(buildChild: (id: string, basePath?: string) => ReactNode, children: unknown): ReactNode {
  return renderChild(buildChild, Array.isArray(children) ? children : []);
}

export function weightStyle(weight: unknown): CSSProperties | undefined {
  return typeof weight === 'number' && weight > 0 ? { flexGrow: weight } : undefined;
}

export function flexValue(value: unknown): string | undefined {
  if (value === 'start') return 'flex-start';
  if (value === 'end') return 'flex-end';
  if (value === 'center') return 'center';
  if (value === 'spaceBetween') return 'space-between';
  if (value === 'stretch') return 'stretch';
  return undefined;
}

export function Errors({ props, refFn }: { props: BasicProps; refFn?: (el: Element | null) => void }): JSX.Element | null {
  const raw = props.validationErrors;
  const errors = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x !== '') : [];
  if (errors.length === 0) return null;
  return <div className="sx-a2ui-errors" role="alert" ref={(el) => refFn?.(el)}>{errors.join(' ')}</div>;
}

export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
```

- [ ] **Step 4: 实现 views-media.tsx**

创建 `gui/src/surfaces/catalog/basic/views-media.tsx`：
```tsx
import { AudioPlayerApi, IconApi, ImageApi, TextApi, VideoApi } from '@a2ui/web_core/v1_0';
import { Circle, Check, Info, Star, TriangleAlert, X } from 'lucide-react';
import { MarkdownCached, MdImage, mdComponentsPlain } from '../../../pages/chat/md-render';
import { t } from '../../../i18n';
import { basicImpl, isHttpUrl, weightStyle, type BasicProps } from './helpers';

const ICONS: Record<string, typeof Circle> = {
  check: Check,
  close: X,
  error: TriangleAlert,
  info: Info,
  star: Star,
  warning: TriangleAlert,
};

function stringOf(props: BasicProps, key: string): string {
  const value = props[key];
  return typeof value === 'string' ? value : '';
}

export const SUNSHINE_MEDIA_COMPONENTS = [
  basicImpl(TextApi, ({ props }) => (
    <div
      className={`sx-a2ui-text sx-a2ui-text-${props.variant === 'caption' ? 'caption' : 'body'}`}
      style={weightStyle(props.weight)}
    >
      <MarkdownCached md={stringOf(props, 'text')} components={mdComponentsPlain} />
    </div>
  )),
  basicImpl(ImageApi, ({ props, accessibilityRef }) => {
    const url = stringOf(props, 'url');
    const alt = stringOf(props, 'description');
    return (
      <div className="sx-a2ui-image" style={weightStyle(props.weight)}>
        <div ref={(el) => accessibilityRef?.(el)}>
          <MdImage src={url} alt={alt} />
        </div>
      </div>
    );
  }),
  basicImpl(IconApi, ({ props, accessibilityRef }) => {
    const name = stringOf(props, 'name').toLowerCase();
    const Icon = ICONS[name] ?? Circle;
    return (
      <span className="sx-a2ui-icon" style={weightStyle(props.weight)} ref={(el) => accessibilityRef?.(el)} aria-label={name || t('Icon', '图标')}>
        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
      </span>
    );
  }),
  basicImpl(VideoApi, ({ props, accessibilityRef }) => {
    const url = stringOf(props, 'url');
    const poster = stringOf(props, 'posterUrl');
    if (!isHttpUrl(url)) {
      return <div className="sx-a2ui-media-error" role="alert">{t('Unsupported media URL', '不支持的媒体地址')}</div>;
    }
    return (
      <div className="sx-a2ui-video" style={weightStyle(props.weight)}>
        <video ref={(el) => accessibilityRef?.(el)} controls src={url} poster={isHttpUrl(poster) ? poster : undefined} />
      </div>
    );
  }),
  basicImpl(AudioPlayerApi, ({ props, accessibilityRef }) => {
    const url = stringOf(props, 'url');
    if (!isHttpUrl(url)) {
      return <div className="sx-a2ui-media-error" role="alert">{t('Unsupported media URL', '不支持的媒体地址')}</div>;
    }
    return (
      <div className="sx-a2ui-audio" style={weightStyle(props.weight)}>
        <audio ref={(el) => accessibilityRef?.(el)} controls src={url} aria-label={stringOf(props, 'description')} />
      </div>
    );
  }),
];
```

- [ ] **Step 5: 实现 views-layout.tsx**

创建 `gui/src/surfaces/catalog/basic/views-layout.tsx`：
```tsx
import { useId, useState } from 'react';
import { CardApi, ColumnApi, DividerApi, ListApi, ModalApi, RowApi, TabsApi } from '@a2ui/web_core/v1_0';
import { ModalShell } from '../../../components/modal-shell';
import { t } from '../../../i18n';
import { basicImpl, flexValue, renderChild, renderChildren, weightStyle } from './helpers';

interface TabEntry {
  title?: unknown;
  child?: unknown;
}

export const SUNSHINE_LAYOUT_COMPONENTS = [
  basicImpl(RowApi, ({ props, buildChild }) => (
    <div
      className="sx-a2ui-row"
      style={{ ...weightStyle(props.weight), justifyContent: flexValue(props.justify), alignItems: flexValue(props.align) }}
    >
      {renderChildren(buildChild, props.children)}
    </div>
  )),
  basicImpl(ColumnApi, ({ props, buildChild }) => (
    <div
      className="sx-a2ui-column"
      style={{ ...weightStyle(props.weight), justifyContent: flexValue(props.justify), alignItems: flexValue(props.align) }}
    >
      {renderChildren(buildChild, props.children)}
    </div>
  )),
  basicImpl(ListApi, ({ props, buildChild }) => (
    <div
      className={`sx-a2ui-list sx-a2ui-list-${props.direction === 'horizontal' ? 'horizontal' : 'vertical'}`}
      style={{ ...weightStyle(props.weight), alignItems: flexValue(props.align) }}
    >
      {renderChildren(buildChild, props.children)}
    </div>
  )),
  basicImpl(CardApi, ({ props, buildChild }) => (
    <div className="sx-a2ui-card" style={weightStyle(props.weight)}>
      {renderChild(buildChild, props.child)}
    </div>
  )),
  basicImpl(DividerApi, ({ props }) => (
    <div
      className={`sx-a2ui-divider sx-a2ui-divider-${props.axis === 'vertical' ? 'vertical' : 'horizontal'}`}
      role="separator"
      style={weightStyle(props.weight)}
    />
  )),
  basicImpl(TabsApi, ({ props, buildChild, accessibilityRef }) => {
    const tabs = Array.isArray(props.tabs) ? (props.tabs as TabEntry[]) : [];
    const [active, setActive] = useState(0);
    const baseId = useId();
    if (tabs.length === 0) return <></>;
    const idx = active < tabs.length ? active : 0;
    const activeTab = tabs[idx];
    return (
      <div className="sx-a2ui-tabs" style={weightStyle(props.weight)}>
        <div className="sx-a2ui-tab-bar" role="tablist" ref={(el) => accessibilityRef?.(el)}>
          {tabs.map((tab, i) => (
            <button
              key={`${baseId}-${i}`}
              type="button"
              role="tab"
              className={`sx-a2ui-tab${i === idx ? ' active' : ''}`}
              aria-selected={i === idx}
              aria-controls={`${baseId}-panel`}
              onClick={() => setActive(i)}
            >
              {typeof tab.title === 'string' ? tab.title : ''}
            </button>
          ))}
        </div>
        <div className="sx-a2ui-tab-panel" role="tabpanel" id={`${baseId}-panel`}>
          {activeTab !== undefined ? renderChild(buildChild, activeTab.child) : null}
        </div>
      </div>
    );
  }),
  basicImpl(ModalApi, ({ props, buildChild, accessibilityRef }) => {
    const [open, setOpen] = useState(false);
    return (
      <div className="sx-a2ui-modal" style={weightStyle(props.weight)}>
        <div className="sx-a2ui-modal-trigger" onClick={() => setOpen(true)}>
          {renderChild(buildChild, props.trigger)}
        </div>
        {open ? (
          <ModalShell title={t('Details', '详情')} onClose={() => setOpen(false)} portal>
            <div ref={(el) => accessibilityRef?.(el)}>{renderChild(buildChild, props.content)}</div>
          </ModalShell>
        ) : null}
      </div>
    );
  }),
];
```

- [ ] **Step 6: 写 CSS**

创建 `gui/src/surfaces/surfaces.css`（全部只消费应用令牌；界面字号不小于 14px）：
```css
.sx-surface { display: flex; flex-direction: column; gap: 12px; margin: 8px 0; }
.sx-a2ui-surface { min-width: 0; }
.sx-a2ui-block { min-width: 0; }
.sx-a2ui-skeleton { height: 72px; border-radius: var(--radius-lg); background: var(--surface-soft); opacity: 0.55; margin: 8px 0; }
.sx-a2ui-error,
.sx-a2ui-media-error { color: var(--err); font-size: calc(14px * var(--fz)); margin: 6px 0; }
.sx-a2ui-errors { color: var(--err); font-size: calc(14px * var(--fz)); margin-top: 4px; }
.sx-a2ui-text { color: var(--fg); font-size: calc(14px * var(--fz)); line-height: 1.6; min-width: 0; }
.sx-a2ui-text-caption { color: var(--fg-secondary); font-size: calc(14px * var(--fz)); }
.sx-a2ui-text p { margin: 0; }
.sx-a2ui-row { display: flex; flex-direction: row; gap: 12px; align-items: stretch; min-width: 0; flex-wrap: wrap; }
.sx-a2ui-column { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.sx-a2ui-list { display: flex; gap: 10px; min-width: 0; }
.sx-a2ui-list-vertical { flex-direction: column; }
.sx-a2ui-list-horizontal { flex-direction: row; flex-wrap: wrap; }
.sx-a2ui-card { background: var(--surface-elevated); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 14px; min-width: 0; overflow: hidden; }
.sx-a2ui-divider-horizontal { width: 100%; height: 1px; background: var(--border); }
.sx-a2ui-divider-vertical { width: 1px; align-self: stretch; background: var(--border); }
.sx-a2ui-tabs { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.sx-a2ui-tab-bar { display: flex; gap: 6px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.sx-a2ui-tab { padding: 6px 12px; border-radius: var(--radius-sm); color: var(--fg-secondary); font-size: calc(14px * var(--fz)); }
.sx-a2ui-tab:hover { color: var(--fg); background: color-mix(in srgb, var(--fg) 8%, transparent); }
.sx-a2ui-tab.active { color: var(--fg); background: color-mix(in srgb, var(--fg) 8%, transparent); }
.sx-a2ui-tab-panel { min-width: 0; }
.sx-a2ui-modal-trigger { display: inline-flex; }
.sx-a2ui-image img { max-width: 100%; border-radius: var(--radius-md); display: block; }
.sx-a2ui-video video { max-width: 100%; border-radius: var(--radius-md); display: block; }
.sx-a2ui-audio { width: 100%; }
.sx-a2ui-icon { display: inline-flex; align-items: center; justify-content: center; color: var(--fg-icon); min-width: 24px; min-height: 24px; }
```

- [ ] **Step 7: 运行测试确认通过**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/catalog/basic/views-media.test.tsx src/surfaces/catalog/basic/views-layout.test.tsx
```
Expected: 全 PASS；若 `MarkdownCached` 的 `components` 类型不接受 `mdComponentsPlain`，改用 `mdComponentsPlain as unknown as Components`（从 `react-markdown` 引入 type）。

- [ ] **Step 8: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/surfaces/catalog/basic/helpers.tsx gui/src/surfaces/catalog/basic/views-media.tsx gui/src/surfaces/catalog/basic/views-layout.tsx gui/src/surfaces/surfaces.css gui/src/surfaces/catalog/basic/views-media.test.tsx gui/src/surfaces/catalog/basic/views-layout.test.tsx
git commit -m "feat(gui): A2UI Basic Catalog 布局与展示组件"
```

---

### Task 7: Basic Catalog 视觉层二：输入组件、函数与目录装配

**Files:**
- Create: `gui/src/surfaces/catalog/basic/views-input.tsx`
- Create: `gui/src/surfaces/catalog/basic/functions.ts`
- Create: `gui/src/surfaces/catalog/basic/index.ts`
- Create: `gui/src/surfaces/catalog-registry.ts`
- Modify: `gui/src/surfaces/surfaces.css`（追加输入组件样式）
- Test: `gui/src/surfaces/catalog/basic/views-input.test.tsx`、`gui/src/surfaces/catalog-registry.test.ts`

**Interfaces:**
- Consumes: Task 5 `useSurfaceHost`/`useSurfaceInteraction`/`hostOfSurface`，Task 6 helpers，`@a2ui/web_core/v1_0` 函数 API。
- Produces:
  - `SUNSHINE_INPUT_COMPONENTS`（Button、TextField、CheckBox、ChoicePicker、Slider、DateTimeInput）
  - `SUNSHINE_BASIC_COMPONENTS`（18 个组件）
  - `SUNSHINE_BASIC_FUNCTIONS`（标准函数 + Sunshinex `openUrl` 替换）
  - `createSunshinexBasicCatalog()` / `sunshinexBasicCatalog` / `SURFACE_CATALOGS` / `supportedCatalogIds()`

- [ ] **Step 1: 写失败测试**

创建 `gui/src/surfaces/catalog-registry.test.ts`：
```ts
import { describe, expect, it } from 'vitest';
import { A2UI_BASIC_CATALOG_ID } from './protocol';
import { sunshinexBasicCatalog, supportedCatalogIds } from './catalog-registry';

describe('Sunshinex Basic Catalog registry', () => {
  it('assembles all 18 standard components under the standard basic catalog id', () => {
    expect(sunshinexBasicCatalog.id).toBe(A2UI_BASIC_CATALOG_ID);
    expect(sunshinexBasicCatalog.protocolVersion).toBe('1.0');
    expect(sunshinexBasicCatalog.components.size).toBe(18);
    for (const name of ['Text', 'Image', 'Icon', 'Video', 'AudioPlayer', 'Row', 'Column', 'List', 'Card', 'Tabs', 'Modal', 'Divider', 'Button', 'TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput']) {
      expect(sunshinexBasicCatalog.components.has(name)).toBe(true);
    }
    for (const fn of ['formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'required', 'regex', 'length', 'numeric', 'email', 'openUrl', 'and', 'or', 'not']) {
      expect(sunshinexBasicCatalog.functions.has(fn)).toBe(true);
    }
    expect(supportedCatalogIds()).toEqual([A2UI_BASIC_CATALOG_ID]);
  });
});
```
创建 `gui/src/surfaces/catalog/basic/views-input.test.tsx`：
```tsx
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { A2uiSurface } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_BASIC_COMPONENTS } from './index';
import { SurfaceHostProvider, type SurfaceHostBridge } from '../../host-bridge';

function renderInput(
  components: unknown[],
  dataModel: Record<string, unknown>,
  opts?: { bridge?: SurfaceHostBridge; onAction?: (action: unknown) => void },
) {
  const catalog = basicCatalog.withEntries([...SUNSHINE_BASIC_COMPONENTS] as never, BASIC_FUNCTIONS);
  const processor = new MessageProcessor([catalog as never], opts?.onAction as never, { version: '1.0', reportErrorsOnly: true });
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 'f', catalogId: catalog.id, components, dataModel } }] as never);
  const surface = processor.getSurface('f');
  if (surface === undefined) throw new Error('surface not created');
  const tree = <A2uiSurface surface={surface as never} />;
  render(opts?.bridge === undefined ? tree : <SurfaceHostProvider value={opts.bridge}>{tree}</SurfaceHostProvider>);
}

describe('Basic Catalog input views', () => {
  it('TextField two-way binding updates local data model and derived Text without host action', () => {
    const submit = vi.fn(async () => {});
    const bridge: SurfaceHostBridge = { readOnly: false, supportedCatalogIds: [], submitAction: submit, openUrl: vi.fn() };
    renderInput([
      { id: 'root', component: 'Column', children: ['name', 'greeting'] },
      { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } },
      { id: 'greeting', component: 'Text', text: { '@call': 'formatString', args: { value: 'Hello ${/name}' } } },
    ], { name: 'Ada' }, { bridge });
    expect(screen.getByText('Hello Ada')).toBeDefined();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Grace' } });
    expect(screen.getByText('Hello Grace')).toBeDefined();
    expect(submit).not.toHaveBeenCalled();
  });

  it('Button dispatches a standard action payload once', async () => {
    const received: unknown[] = [];
    renderInput([
      { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', userMessage: 'Go' } } },
      { id: 'label', component: 'Text', text: 'Run' },
    ], {}, { onAction: (action) => received.push(action) });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({ name: 'go', userMessage: 'Go' });
  });

  it('disables Button when @checks fails', () => {
    renderInput([
      { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', userMessage: 'Go' } }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Required' }] },
      { id: 'label', component: 'Text', text: 'Run' },
    ], { name: '' });
    expect((screen.getByRole('button', { name: 'Run' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
```
注意：`ActionPayload` 形状以 SDK 的实际事件为准（含 `name`、`surfaceId`、`sourceComponentId`、`timestamp`、`context`、`userMessage`）；完整 `submitAction` 链路在 Task 9 验证。

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/catalog-registry.test.ts src/surfaces/catalog/basic/views-input.test.tsx
```
Expected: FAIL——模块不存在。

- [ ] **Step 3: 实现 views-input.tsx**

创建 `gui/src/surfaces/catalog/basic/views-input.tsx`：
```tsx
import { useMemo, useState } from 'react';
import { ButtonApi, CheckBoxApi, ChoicePickerApi, DateTimeInputApi, SliderApi, TextFieldApi } from '@a2ui/web_core/v1_0';
import { t } from '../../../i18n';
import { useSurfaceHost, useSurfaceInteraction } from '../../host-bridge';
import { basicImpl, Errors, renderChild, weightStyle, type BasicProps } from './helpers';

function stringOf(props: BasicProps, key: string): string {
  const value = props[key];
  return typeof value === 'string' ? value : '';
}

function numberOf(props: BasicProps, key: string, fallback: number): number {
  const value = props[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function boolOf(props: BasicProps, key: string): boolean {
  return props[key] === true;
}

function setProp(props: BasicProps, key: string, value: unknown): void {
  const setter = props[`set${key.charAt(0).toUpperCase()}${key.slice(1)}`];
  if (typeof setter === 'function') (setter as (v: unknown) => void)(value);
}

interface OptionEntry {
  label?: unknown;
  value?: unknown;
}

export const SUNSHINE_INPUT_COMPONENTS = [
  basicImpl(ButtonApi, ({ props, buildChild, accessibilityRef, validationErrorsRef }) => {
    const host = useSurfaceHost();
    const interaction = useSurfaceInteraction();
    const variant = props.variant === 'primary' || props.variant === 'borderless' ? props.variant : 'default';
    const disabled = props.isValid === false || host.readOnly || interaction.readOnly || interaction.pending;
    const action = props.action;
    return (
      <div className="sx-a2ui-button-wrap" style={weightStyle(props.weight)}>
        <button
          type="button"
          className={`sx-a2ui-button sx-a2ui-button-${variant}`}
          ref={(el) => accessibilityRef?.(el)}
          disabled={disabled}
          aria-busy={interaction.pending || undefined}
          onClick={() => {
            if (disabled || typeof action !== 'function') return;
            void (action as () => Promise<void> | void)();
          }}
        >
          {renderChild(buildChild, props.child)}
        </button>
        <Errors props={props} refFn={validationErrorsRef} />
      </div>
    );
  }),
  basicImpl(TextFieldApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const variant = props.variant === 'longText' || props.variant === 'number' || props.variant === 'obscured' ? props.variant : 'shortText';
    const label = stringOf(props, 'label');
    const value = stringOf(props, 'value');
    const placeholder = stringOf(props, 'placeholder');
    const common = {
      ref: (el: Element | null) => accessibilityRef?.(el),
      'aria-label': label,
      value,
      placeholder,
      onChange: (e: { target: { value: string } }) => setProp(props, 'value', e.target.value),
      className: 'sx-a2ui-input',
    };
    return (
      <label className="sx-a2ui-field" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        {variant === 'longText'
          ? <textarea {...common} rows={3} />
          : <input {...common} type={variant === 'obscured' ? 'password' : variant === 'number' ? 'number' : 'text'} />}
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
  basicImpl(CheckBoxApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const label = stringOf(props, 'label');
    return (
      <label className="sx-a2ui-checkbox" style={weightStyle(props.weight)}>
        <input
          type="checkbox"
          ref={(el) => accessibilityRef?.(el)}
          checked={boolOf(props, 'value')}
          onChange={(e) => setProp(props, 'value', e.target.checked)}
        />
        <span>{label}</span>
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
  basicImpl(ChoicePickerApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const multiple = props.variant === 'multipleSelection';
    const options = Array.isArray(props.options) ? (props.options as OptionEntry[]) : [];
    const value = Array.isArray(props.value) ? props.value.filter((x): x is string => typeof x === 'string') : [];
    const [query, setQuery] = useState('');
    const visible = useMemo(() => options.filter((o) => stringOf(o as BasicProps, 'label').toLowerCase().includes(query.toLowerCase())), [options, query]);
    const label = stringOf(props, 'label');
    const display = props.displayStyle === 'chips' ? 'chips' : 'checkbox';
    const toggle = (v: string): void => {
      if (multiple) setProp(props, 'value', value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
      else setProp(props, 'value', value.includes(v) ? [] : [v]);
    };
    return (
      <div className="sx-a2ui-choice" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        {boolOf(props, 'filterable') && <input className="sx-a2ui-input" aria-label={t('Filter options', '筛选选项')} value={query} onChange={(e) => setQuery(e.target.value)} />}
        <div className={`sx-a2ui-choice-options sx-a2ui-choice-${display}`} role="group" ref={(el) => accessibilityRef?.(el)}>
          {visible.map((opt, i) => {
            const rawValue = opt.value;
            const optValue = typeof rawValue === 'string' ? rawValue : String(i);
            const optLabel = typeof opt.label === 'string' ? opt.label : '';
            const checked = value.includes(optValue);
            return (
              <button
                key={optValue}
                type="button"
                className={`sx-a2ui-choice-item${checked ? ' active' : ''}`}
                aria-pressed={checked}
                onClick={() => toggle(optValue)}
              >
                {optLabel}
              </button>
            );
          })}
        </div>
        <Errors props={props} refFn={validationErrorsRef} />
      </div>
    );
  }),
  basicImpl(SliderApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const min = numberOf(props, 'min', 0);
    const max = numberOf(props, 'max', 100);
    const value = numberOf(props, 'value', min);
    const steps = typeof props.steps === 'number' && props.steps > 0 ? props.steps : undefined;
    const step = steps !== undefined && max > min ? (max - min) / steps : 'any';
    const label = stringOf(props, 'label');
    return (
      <label className="sx-a2ui-field sx-a2ui-slider" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        <input
          type="range"
          ref={(el) => accessibilityRef?.(el)}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => setProp(props, 'value', Number(e.target.value))}
        />
        <span className="sx-a2ui-slider-value">{String(value)}</span>
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
  basicImpl(DateTimeInputApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const enableDate = boolOf(props, 'enableDate');
    const enableTime = boolOf(props, 'enableTime');
    const type = enableDate && enableTime ? 'datetime-local' : enableTime ? 'time' : 'date';
    const value = stringOf(props, 'value');
    const label = stringOf(props, 'label');
    const inputValue = type === 'datetime-local' && value.length > 16 ? value.slice(0, 16) : value;
    return (
      <label className="sx-a2ui-field" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        <input
          className="sx-a2ui-input"
          type={type}
          ref={(el) => accessibilityRef?.(el)}
          value={inputValue}
          min={stringOf(props, 'min') || undefined}
          max={stringOf(props, 'max') || undefined}
          onChange={(e) => setProp(props, 'value', e.target.value)}
        />
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
];
```

- [ ] **Step 4: 实现 functions.ts**

创建 `gui/src/surfaces/catalog/basic/functions.ts`：
```ts
import { BASIC_FUNCTIONS, OpenUrlApi, createFunctionImplementation } from '@a2ui/web_core/v1_0';
import { openExternalUrl } from '../../../ui-util';
import { hostOfSurface } from '../../host-bridge';

const SunshinexOpenUrl = createFunctionImplementation(OpenUrlApi, (args, context) => {
  const url = String(args.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('openUrl allows http/https URLs only');
  }
  const host = hostOfSurface(context.surface);
  if (host !== undefined) host.openUrl(url);
  else openExternalUrl(url);
});

export const SUNSHINE_BASIC_FUNCTIONS = BASIC_FUNCTIONS.map((fn) => (fn.name === 'openUrl' ? SunshinexOpenUrl : fn));
```
说明：`args.url` 类型由 `OpenUrlApi` schema 推断为 string 或可能动态解析后的 string；若 SDK 类型只接受字符串，使用 `const url = String(args.url ?? '').trim()` 并保持上述校验。

- [ ] **Step 5: 实现 index.ts 与 catalog-registry.ts**

创建 `gui/src/surfaces/catalog/basic/index.ts`：
```ts
import { SUNSHINE_INPUT_COMPONENTS } from './views-input';
import { SUNSHINE_LAYOUT_COMPONENTS } from './views-layout';
import { SUNSHINE_MEDIA_COMPONENTS } from './views-media';
import { SUNSHINE_BASIC_FUNCTIONS } from './functions';

export const SUNSHINE_BASIC_COMPONENTS = [
  ...SUNSHINE_MEDIA_COMPONENTS,
  ...SUNSHINE_LAYOUT_COMPONENTS,
  ...SUNSHINE_INPUT_COMPONENTS,
];
export { SUNSHINE_BASIC_FUNCTIONS };
```
创建 `gui/src/surfaces/catalog-registry.ts`：
```ts
import type { Catalog, ComponentApi, FunctionImplementation } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import { A2UI_BASIC_CATALOG_ID, A2UI_PROTOCOL_VERSION } from './protocol';
import { SUNSHINE_BASIC_COMPONENTS, SUNSHINE_BASIC_FUNCTIONS } from './catalog/basic';

export function createSunshinexBasicCatalog(): Catalog<ComponentApi, FunctionImplementation> {
  const catalog = basicCatalog.withEntries(SUNSHINE_BASIC_COMPONENTS as never, SUNSHINE_BASIC_FUNCTIONS) as unknown as Catalog<ComponentApi, FunctionImplementation>;
  return catalog;
}

export const sunshinexBasicCatalog = createSunshinexBasicCatalog();
export const SURFACE_CATALOGS = [sunshinexBasicCatalog] as const;
export function supportedCatalogIds(): readonly string[] {
  return SURFACE_CATALOGS.map((c) => c.id);
}
```
测试断言 `catalog.id === A2UI_BASIC_CATALOG_ID`、`protocolVersion === A2UI_PROTOCOL_VERSION`。

- [ ] **Step 6: 追加输入组件 CSS**

在 `gui/src/surfaces/surfaces.css` 末尾追加：
```css
.sx-a2ui-button-wrap { display: inline-flex; flex-direction: column; min-width: 0; }
.sx-a2ui-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; padding: 6px 14px; border-radius: var(--radius-md); border: 1px solid var(--border); background: var(--surface-soft); color: var(--fg); font-size: calc(14px * var(--fz)); }
.sx-a2ui-button:hover:not(:disabled) { border-color: var(--border-strong); }
.sx-a2ui-button-primary { background: var(--accent); color: var(--fg-on-solid); border-color: transparent; }
.sx-a2ui-button-borderless { border-color: transparent; background: transparent; color: var(--accent); padding: 4px 6px; }
.sx-a2ui-button:disabled { opacity: 0.5; cursor: not-allowed; }
.sx-a2ui-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: calc(14px * var(--fz)); color: var(--fg); }
.sx-a2ui-field-label { color: var(--fg-secondary); font-size: calc(14px * var(--fz)); }
.sx-a2ui-input { width: 100%; min-height: 32px; padding: 5px 10px; border-radius: var(--radius-md); border: 1px solid var(--border); background: var(--surface-soft); color: var(--fg); font: calc(14px * var(--fz)) var(--font-ui); }
.sx-a2ui-input:focus { border-color: var(--accent); }
.sx-a2ui-checkbox { display: inline-flex; align-items: center; gap: 8px; font-size: calc(14px * var(--fz)); color: var(--fg); }
.sx-a2ui-choice { display: flex; flex-direction: column; gap: 6px; }
.sx-a2ui-choice-options { display: flex; flex-wrap: wrap; gap: 6px; }
.sx-a2ui-choice-item { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 5px 10px; color: var(--fg-secondary); font-size: calc(14px * var(--fz)); background: transparent; }
.sx-a2ui-choice-item:hover { color: var(--fg); border-color: var(--border-strong); }
.sx-a2ui-choice-item.active { color: var(--fg); background: color-mix(in srgb, var(--fg) 8%, transparent); border-color: var(--border-strong); }
.sx-a2ui-slider input[type='range'] { width: 100%; accent-color: var(--accent); }
.sx-a2ui-slider-value { color: var(--fg-secondary); font-size: calc(14px * var(--fz)); font-variant-numeric: tabular-nums; }
```

- [ ] **Step 7: 运行测试确认通过**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/catalog-registry.test.ts src/surfaces/catalog/basic/views-input.test.tsx src/surfaces/catalog/basic/views-media.test.tsx src/surfaces/catalog/basic/views-layout.test.tsx
```
Expected: 全 PASS（如输入测试的 Button 断言为 processor actionHandler 版本，按实际传入 handler 调整）。

- [ ] **Step 8: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/surfaces/catalog/basic/views-input.tsx gui/src/surfaces/catalog/basic/functions.ts gui/src/surfaces/catalog/basic/index.ts gui/src/surfaces/catalog-registry.ts gui/src/surfaces/catalog-registry.test.ts gui/src/surfaces/catalog/basic/views-input.test.tsx gui/src/surfaces/surfaces.css
git commit -m "feat(gui): A2UI Basic Catalog 输入组件与目录装配"
```

---

### Task 8: SurfaceHost、A2uiBlock 与块渲染接线

**Files:**
- Create: `gui/src/surfaces/render/SurfaceHost.tsx`
- Create: `gui/src/surfaces/blocks/A2uiBlock.tsx`
- Create: `gui/src/surfaces/blocks/register.ts`
- Modify: `gui/src/main.tsx`（引入样式 + 注册）
- Test: `gui/src/surfaces/blocks/A2uiBlock.test.tsx`

**Interfaces:**
- Consumes: Task 2 注册表与 scope/draft context；Task 4 controller/store；Task 5 host bridge；Task 7 catalog registry。
- Produces: `A2uiBlock({info,draft,blockKey})`、`SurfaceHost({runtime,pending})`、`registerA2uiBlock()`（懒加载 `sx-a2ui` chunk）。

- [ ] **Step 1: 写失败测试**

创建 `gui/src/surfaces/blocks/A2uiBlock.test.tsx`：
```tsx
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MdBlockDraftContext, MdBlockScopeContext } from '../../pages/chat/md-blocks';
import { mdComponentsPlain, renderMdCached } from '../../pages/chat/md-render';
import { registerA2uiBlock } from './register';
import { resetSurfaceBlockStoreForTest } from '../runtime-store';
import { A2UI_BASIC_CATALOG_ID } from '../protocol';
import { setLanguage } from '../../i18n';

setLanguage('en');

const surface = (text: string): string => [
  '```a2ui',
  JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } }),
  JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text }] } }),
  '```',
].join('\n');

function renderMd(md: string, draft = false) {
  return render(
    <MdBlockScopeContext.Provider value={{ entryKey: 'e1', viewScope: 'v1' }}>
      <MdBlockDraftContext.Provider value={draft}>
        {renderMdCached(md, mdComponentsPlain)}
      </MdBlockDraftContext.Provider>
    </MdBlockScopeContext.Provider>,
  );
}

afterEach(() => resetSurfaceBlockStoreForTest());

describe('A2uiBlock', () => {
  it('renders an a2ui fence through the generic block registry', async () => {
    registerA2uiBlock();
    renderMd(surface('Hello from A2UI'));
    expect(await screen.findByText('Hello from A2UI')).toBeDefined();
  });

  it('shows a skeleton while draft has no surface yet and renders after complete lines', async () => {
    registerA2uiBlock();
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } });
    const { container, rerender } = render(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached('```a2ui\n', mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    await waitFor(() => expect(container.querySelector('.sx-a2ui-skeleton')).not.toBeNull());
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    // 有 surface 后不再显示骨架（即使内容为空）
    await waitFor(() => expect(container.querySelector('.sx-a2ui-block')).not.toBeNull());
  });

  it('falls back to code block + localized error on malformed final JSON', async () => {
    registerA2uiBlock();
    const { container } = renderMd('```a2ui\nnot-json\n```', false);
    await waitFor(() => expect(container.querySelector('.sx-a2ui-error')).not.toBeNull());
    expect(container.querySelector('pre code')?.textContent).toContain('not-json');
  });
});
```
说明：`renderMdCached` 每次调用返回新的组件树；`rerender` 更新时 `MarkdownCached` 内部 block scope 与 key 需保持一致（本测试用同一 `entryKey` 且围栏源位置相同）。

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/blocks/A2uiBlock.test.tsx
```
Expected: FAIL——模块不存在。

- [ ] **Step 3: 实现 SurfaceHost.tsx**

创建 `gui/src/surfaces/render/SurfaceHost.tsx`：
```tsx
import { Component, useEffect, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react';
import type { SurfaceModel } from '@a2ui/web_core';
import { t } from '../../i18n';
import { SurfaceInteractionProvider, registerSurfaceHost, useSurfaceHost } from '../host-bridge';
import type { SurfaceRuntime } from '../runtime';

class SurfaceErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidCatch(_err: unknown, _info: ErrorInfo): void {
    // 渲染异常由边界卡片承载；不向控制台泄露模型内容
  }
  render(): ReactNode {
    if (this.state.failed) {
      return <div className="sx-a2ui-error" role="alert">{t('Unable to render this interface.', '无法渲染此界面。')}</div>;
    }
    return this.props.children;
  }
}

function SurfaceEntry({ surface, pending }: { surface: SurfaceModel<ReactCatalogComponent>; pending: boolean }): JSX.Element {
  const bridge = useSurfaceHost();
  useEffect(() => registerSurfaceHost(surface, bridge), [surface, bridge]);
  return (
    <SurfaceErrorBoundary>
      <SurfaceInteractionProvider value={{ pending, readOnly: bridge.readOnly }}>
        <div className="sx-a2ui-surface" data-surface-id={surface.id}>
          <A2uiSurface surface={surface} />
        </div>
      </SurfaceInteractionProvider>
    </SurfaceErrorBoundary>
  );
}

export function SurfaceHost({ runtime, pending }: { runtime: SurfaceRuntime; pending: boolean }): JSX.Element {
  const surfaces = useSyncExternalStore(runtime.subscribe, runtime.getSurfaces);
  if (surfaces.length === 0) return <></>;
  return (
    <div className="sx-surface">
      {surfaces.map((surface) => (
        <SurfaceEntry key={surface.id} surface={surface} pending={pending} />
      ))}
    </div>
  );
}
```
`SurfaceRuntime` 需增加 `subscribe(listener: () => void): () => void` 方法（Task 3 runtime 实现补上：listeners 集合 + onSurfaceListChange 通知；`getSurfaces` 方法引用需稳定；在 runtime 返回对象上调用 `runtime.subscribe` / `runtime.getSurfaces` 时需绑定闭包）。在 `runtime.ts` 返回对象中补：
```ts
subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
},
```
并让 `surfaces` 快照只在 `refresh()` 更新。

- [ ] **Step 4: 实现 A2uiBlock.tsx 与 register.ts**

创建 `gui/src/surfaces/blocks/A2uiBlock.tsx`：
```tsx
import { useEffect, useMemo, useSyncExternalStore, useContext } from 'react';
import { MdBlockDraftContext, MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { CodeBlock } from '../../pages/chat/md-render';
import { t } from '../../i18n';
import { useSurfaceHost } from '../host-bridge';
import { acquireSurfaceBlock } from '../runtime-store';
import { SURFACE_CATALOGS } from '../catalog-registry';
import { SurfaceHost } from '../render/SurfaceHost';

export function A2uiBlock({ info, blockKey }: MdBlockRenderProps): JSX.Element {
  const scope = useContext(MdBlockScopeContext);
  const draft = useContext(MdBlockDraftContext);
  const bridge = useSurfaceHost();
  const origin = useMemo(
    () => ({ sessionId: scope.sessionId, viewScope: scope.viewScope, entryKey: scope.entryKey, blockKey }),
    [scope.sessionId, scope.viewScope, scope.entryKey, blockKey],
  );
  const controller = useMemo(
    () => acquireSurfaceBlock(`${scope.viewScope ?? ''}\u0000${scope.entryKey}\u0000${blockKey}`, { catalogs: [...SURFACE_CATALOGS], origin, bridge }),
    [scope.viewScope, scope.entryKey, blockKey, origin, bridge],
  );
  useEffect(() => {
    controller.updateHost(origin, bridge);
  }, [controller, origin, bridge]);
  useEffect(() => {
    controller.feed(info.code, draft);
  }, [controller, info.code, draft]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const lastError = snapshot.errors[snapshot.errors.length - 1];
  if (snapshot.fatal) {
    return (
      <div className="sx-a2ui-block">
        <div className="sx-a2ui-error" role="alert">{lastError?.message ?? t('Unable to render this interface.', '无法渲染此界面。')}</div>
        <CodeBlock code={info.code} lang="a2ui" />
      </div>
    );
  }
  if (snapshot.surfaces.length === 0) {
    if (draft || (snapshot.errors.length === 0 && snapshot.source === '')) {
      return <div className="sx-a2ui-skeleton" aria-label={t('Loading interface...', '正在加载界面...')} />;
    }
    return (
      <div className="sx-a2ui-block">
        <div className="sx-a2ui-error" role="alert">{lastError?.message ?? t('Unable to render this interface.', '无法渲染此界面。')}</div>
        <CodeBlock code={info.code} lang="a2ui" />
      </div>
    );
  }
  return (
    <div className="sx-a2ui-block">
      {snapshot.errors.length > 0 && !draft && <div className="sx-a2ui-error" role="alert">{lastError?.message ?? ''}</div>}
      <SurfaceHost runtime={controller.getRuntime()} pending={snapshot.pendingAction} />
    </div>
  );
}
```
注意：`SurfaceHost` 需要 `runtime.subscribe`；在 Task 3/4 补上并导出。

创建 `gui/src/surfaces/blocks/register.ts`：
```tsx
import { lazy } from 'react';
import { registerBlockRenderer } from '../../pages/chat/md-blocks';

const A2uiBlockLazy = lazy(() => import('./A2uiBlock').then((m) => ({ default: m.A2uiBlock })));

let registered = false;

export function registerA2uiBlock(): void {
  if (registered) return;
  registered = true;
  registerBlockRenderer({
    id: 'a2ui',
    match: (info) => (info.lang ?? '').toLowerCase() === 'a2ui',
    streaming: 'incremental',
    Component: A2uiBlockLazy,
  });
}
```
在 `gui/src/main.tsx` 顶部/初始化处添加：
```tsx
import './surfaces/surfaces.css';
import { registerA2uiBlock } from './surfaces/blocks/register';
...
registerA2uiBlock();
```
（放在 `createRoot(...).render` 之前；样式 import 与现有 CSS import 同区。）

- [ ] **Step 5: 运行 A2uiBlock 测试确认通过**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/blocks/A2uiBlock.test.tsx
```
Expected: 全 PASS；若 Suspense/lazy 加载时序导致首帧 null，用 `findByText` 等待（测试已如此）。

- [ ] **Step 6: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/surfaces/render/SurfaceHost.tsx gui/src/surfaces/blocks/A2uiBlock.tsx gui/src/surfaces/blocks/register.ts gui/src/main.tsx gui/src/surfaces/runtime.ts gui/src/surfaces/blocks/A2uiBlock.test.tsx
git commit -m "feat(gui): A2UI SurfaceHost 与 a2ui 围栏块懒加载接线"
```

---

### Task 9: EntryViews 流式作用域与 Chat 宿主桥接线

**Files:**
- Modify: `gui/src/pages/chat/EntryViews.tsx`
- Modify: `gui/src/pages/Chat.tsx`
- Test: `gui/src/surfaces/blocks/A2uiBlock.test.tsx`（追加流式/作用域用例）；`gui/src/surfaces/action-text.test.tsx`（已有桥测试）

**Interfaces:**
- Consumes: Task 2 `MdBlockScopeContext` / `MdBlockDraftContext`；Task 5 `createChatSurfaceHost` / `SurfaceHostProvider`；Task 8 A2uiBlock。
- Produces: 流式块 scope/draft 注入；Chat 级 `SurfaceHostProvider`；动作 → `submitText` 闭环。

- [ ] **Step 1: 在 EntryViews 注入块作用域/草稿上下文**

在 `gui/src/pages/chat/EntryViews.tsx` 导入：
```tsx
import { MdBlockDraftContext, MdBlockScopeContext } from './md-blocks';
```
把 `streamItems.map(...)` 的渲染改为（保留原有类名与 `MermaidDraftContext`）：
```tsx
{streamItems.map((item, i) => {
  const blockKey = `${entry.key}:${i}`;
  return (
    <MdBlockScopeContext.Provider key={i} value={{ entryKey: entry.key, viewScope, sessionId, blockKey }}>
      <MdBlockDraftContext.Provider value={item.isTail && streaming}>
        <MermaidDraftContext.Provider value={item.isTail ? mermaidDraft : false}>
          <div className={`entry-stream-block${item.isTail ? ' entry-stream-tail-md' : ''}`}>
            <MarkdownCached md={item.md} components={mdc} draft />
          </div>
        </MermaidDraftContext.Provider>
      </MdBlockDraftContext.Provider>
    </MdBlockScopeContext.Provider>
  );
})}
```
静态分支包装为：
```tsx
<MdBlockScopeContext.Provider value={{ entryKey: entry.key, viewScope, sessionId }}>
  <MdBlockDraftContext.Provider value={false}>
    <MarkdownCached md={accent !== null ? accent.md : entry.md} components={mdc} />
  </MdBlockDraftContext.Provider>
</MdBlockScopeContext.Provider>
```

- [ ] **Step 2: 在 Chat.tsx 注入 SurfaceHostProvider**

在 `gui/src/pages/Chat.tsx` 增加导入：
```tsx
import { SurfaceHostProvider, createChatSurfaceHost } from '../surfaces/host-bridge';
```
在 `useChatSubmit` 解构出 `submitText` 后（现有 `const { submitText, send: sendRaw, interrupt } = useChatSubmit({...})` 附近）构造：
```tsx
const surfaceHost = useMemo(
  () => createChatSurfaceHost((text) => submitText(text), onOpError),
  [submitText, onOpError],
);
```
在 JSX 返回的 Provider 层（`DirResolverContext.Provider` / `MdImageContext.Provider` 同层）包裹：
```tsx
<SurfaceHostProvider value={surfaceHost}>
  ...
</SurfaceHostProvider>
```
确保不影响现有 memo 依赖：`surfaceHost` 使用 `useMemo`，`submitText` 稳定由 `useChatSubmit` `useCallback` 提供。

- [ ] **Step 3: 追加流式与作用域测试**

在 `gui/src/surfaces/blocks/A2uiBlock.test.tsx` 追加：
```tsx
it('keeps separate state per blockKey and survives remount', async () => {
  registerA2uiBlock();
  const md = [
    '```a2ui',
    JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } }),
    JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' } }] } }),
    JSON.stringify({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/name', value: 'Ada' } }),
    '```',
  ].join('\n');
  const { unmount } = renderMd(md);
  const input = await screen.findByLabelText('Name');
  (input as HTMLInputElement).value = 'Grace';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
  unmount();
  renderMd(md);
  // 同 entryKey 重挂（store 续态）
  expect((await screen.findByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
});
```
说明：`renderMd` 的 entryKey 固定为 `e1`，blockKey 由源位置生成，重挂命中同 store key。

- [ ] **Step 4: 运行测试集合**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/blocks/A2uiBlock.test.tsx src/surfaces/action-text.test.tsx src/pages/chat/md-blocks.test.ts
```
Expected: 全 PASS；若 EntryViews 的 `sessionId`/`viewScope` 变量在作用域中未定义，按 ChatEntryView 现有 props 名（`sessionId`、`viewScope`）对齐。

- [ ] **Step 5: typecheck 并提交**

```bash
pnpm --dir gui run typecheck
git add gui/src/pages/chat/EntryViews.tsx gui/src/pages/Chat.tsx gui/src/surfaces/blocks/A2uiBlock.test.tsx
git commit -m "feat(gui): EntryViews 流式作用域与 Chat 宿主桥接线"
```

---

### Task 10: 内置 a2ui 技能与目录一致性

**Files:**
- Create: `plugins/sunshinex/skills/a2ui/SKILL.md`
- Modify: `plugins/sunshinex/plugin.json`、`AGENTS.md`、`MANUAL.md`
- Modify: `src/harness/reactor.test.ts`、`src/harness/skills.disabled.test.ts`、`src/harness/skills.merge.test.ts`、`src/harness/context/assemble.test.ts`、`src/tui/session.skill.test.ts`（更新内置技能清单）
- Test: `gui/src/surfaces/catalog-skill-parity.test.ts`

**Interfaces:**
- Consumes: Task 7 `sunshinexBasicCatalog`（测试 parity）
- Produces: 模型侧技能契约与清单更新。

- [ ] **Step 1: 创建技能文件**

创建 `plugins/sunshinex/skills/a2ui/SKILL.md`（英文单语；frontmatter 只要 name/description/version）：
```markdown
---
name: a2ui
description: >-
  Render interactive visual interfaces in the chat with A2UI v1.0: emit an a2ui fenced block
  containing JSONL A2UI messages (createSurface, updateComponents, updateDataModel, deleteSurface)
  using the standard Basic Catalog. Use for calculators, forms, configurable cards, dashboards,
  comparison panels and step-by-step interactive explanations; do not use for plain answers.
version: 1.0.0
---

# A2UI interactive surfaces

You can render an interactive UI inline in your reply by emitting a fenced code block whose info string is `a2ui`. The block body is newline-delimited JSON (one A2UI v1.0 message per line):

```a2ui
{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}
{"version":"1.0","updateComponents":{"surfaceId":"main","components":[{"id":"root","component":"Column","children":["title","name"]},{"id":"title","component":"Text","text":"Greeter"},{"id":"name","component":"TextField","label":"Name","value":{"@path":"/name"}},{"id":"greet","component":"Text","text":{"@call":"formatString","args":{"value":"Hello ${/name}"}}}]}}
{"version":"1.0","updateDataModel":{"surfaceId":"main","path":"/name","value":"Ada"}}
```

## Contract

- Use protocol `version: "1.0"` on every line. Supported agent messages: `createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`.
- Catalog id is exactly `https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`.
- Components use the standard Basic Catalog: layout `Row`, `Column`, `List`, `Card`, `Tabs`, `Modal`, `Divider`; content `Text`, `Image`, `Icon`, `Video`, `AudioPlayer`; input `Button`, `TextField`, `CheckBox`, `ChoicePicker`, `Slider`, `DateTimeInput`.
- Standard functions: `formatString`, `formatNumber`, `formatCurrency`, `formatDate`, `pluralize`, `required`, `regex`, `length`, `numeric`, `email`, `openUrl`, `and`, `or`, `not`.
- Bind data with JSON Pointer objects `{"@path": "/path"}`; call functions with `{"@call": "name", "args": {...}}`.
- Put interactive logic in the data model and component properties before/with the controls: local input edits immediately update the data model and derived bindings without calling the model.
- Use `@checks` on input components for validation (for example `{"condition":{"@call":"required","args":{"value":{"@path":"/name"}}},"message":"Required"}`).
- Buttons use `action.event`:
  - always set `"userMessage"` (the natural-language user reply to send back),
  - put bound values in `"context"` with `{"@path": "/path"}` so they are resolved at click time.
  - Use `action.functionCall` for local side effects such as `openUrl`.
- When you receive a user message containing an `a2ui-action` fenced JSON block, treat it as the user's structured response to the surface action and continue the conversation from it.
- Keep surfaces compact: at most 200 components, at most 500 JSONL messages, at most 128 KB per block; prefer composition over repetition.
- Never emit HTML, CSS classes/styles or JavaScript. The renderer is declarative; unknown components or properties are rejected.
- Customize by adding a new standard catalog through the host catalog registry, not by inventing component names.

## Example: quote calculator with local computation

```a2ui
{"version":"1.0","createSurface":{"surfaceId":"quote","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","dataModel":{"qty":2,"price":15}}}
{"version":"1.0","updateComponents":{"surfaceId":"quote","components":[{"id":"root","component":"Card","child":"col"},{"id":"col","component":"Column","children":["qty","price","total","ask"]},{"id":"qty","component":"Slider","label":"Quantity","min":1,"max":10,"value":{"@path":"/qty"}},{"id":"price","component":"TextField","label":"Unit price","variant":"number","value":{"@path":"/price"}},{"id":"total","component":"Text","text":{"@call":"formatString","args":{"value":"Total: ${/qty} x ${/price}"}}},{"id":"ask","component":"Button","variant":"primary","child":"askLabel","action":{"event":{"name":"order","userMessage":"Create an order for this quote.","context":{"qty":{"@path":"/qty"},"price":{"@path":"/price"}}}}},{"id":"askLabel","component":"Text","text":"Create order"}]}}
```
```

- [ ] **Step 2: 写 parity 测试（先失败）**

创建 `gui/src/surfaces/catalog-skill-parity.test.ts`：
```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sunshinexBasicCatalog } from './catalog-registry';

const skill = readFileSync(resolve(process.cwd(), '../plugins/sunshinex/skills/a2ui/SKILL.md'), 'utf8'); // vitest root=gui

describe('a2ui skill parity', () => {
  it('documents every registered Basic Catalog component and function', () => {
    for (const name of sunshinexBasicCatalog.components.keys()) {
      expect(skill).toContain(name);
    }
    for (const name of ['formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'required', 'regex', 'length', 'numeric', 'email', 'openUrl', 'and', 'or', 'not']) {
      expect(skill).toContain(name);
    }
  });

  it('is English-only and mentions the a2ui fence and a2ui-action response block', () => {
    expect(/[\u4e00-\u9fff]/.test(skill)).toBe(false);
    expect(skill).toContain('```a2ui');
    expect(skill).toContain('a2ui-action');
  });
});
```

- [ ] **Step 3: 运行测试确认失败**

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/catalog-skill-parity.test.ts
```
Expected: FAIL——技能文件不存在。

- [ ] **Step 4: 校验技能文件并通过测试**

确认 `SKILL.md` 的示例为合法 JSONL、组件/函数名全部出现、英文单语无中文；运行：
```bash
pnpm --dir gui exec vitest run src/surfaces/catalog-skill-parity.test.ts
```
Expected: PASS。

- [ ] **Step 5: 更新内置技能清单与文档**

1. 在 `src/harness/reactor.test.ts`、`src/harness/skills.disabled.test.ts`、`src/harness/skills.merge.test.ts`、`src/harness/context/assemble.test.ts` 的 `builtinDisabled` 数组中加入 `'a2ui'`（保持码点序或与其他项同序）。
2. 在 `src/tui/session.skill.test.ts` 的 `BUILTIN_SKILL_NAMES` 加入 `'a2ui'`，并确保数组按码点排序（`'a2ui'` 在 `'agent-creator'` 前）。相关断言数字/长度自动变化；如测试断言 options 数量，无需改数字（用数组长度推导），若有硬编码 22 则改为 23。
3. `AGENTS.md` / `MANUAL.md` 中「22 个种子技能」改为「23 个种子技能」，并在 `MANUAL.md` 的技能清单补上 `a2ui`；`AGENTS.md` 保持行数 ≤ 150（`scripts/arch-check.mjs` R6 门禁）。
4. `plugins/sunshinex/plugin.json` description 追加 a2ui 描述；version 按项目同步约定 bump patch（当前 `1.2.8` → `1.2.9`）。

Run:
```bash
pnpm --dir gui exec vitest run src/surfaces/catalog-skill-parity.test.ts
pnpm --dir gui run typecheck
pnpm build
```
Expected: 技能测试 PASS；主仓 build 成功（随后运行主仓相关测试在 Task 11 收口）。

- [ ] **Step 6: 提交**

```bash
git add plugins/sunshinex/skills/a2ui/SKILL.md plugins/sunshinex/plugin.json AGENTS.md MANUAL.md src/harness/reactor.test.ts src/harness/skills.disabled.test.ts src/harness/skills.merge.test.ts src/harness/context/assemble.test.ts src/tui/session.skill.test.ts gui/src/surfaces/catalog-skill-parity.test.ts
git commit -m "feat(skills): 内置 a2ui 生成式界面技能与清单对齐"
```

---

### Task 11: TUI 降级锚与全量验证

**Files:**
- Modify: `src/tui/markdown.test.ts`（追加 a2ui 围栏解析用例）
- Test: 全部受影响测试

**Interfaces:**
- Consumes: Task 10 技能/文档变更；Task 1–9 GUI 实现。
- Produces: 跨面降级锚 + 最终验收证据。

- [ ] **Step 1: 追加 TUI 降级测试**

在 `src/tui/markdown.test.ts` 末尾追加：
```ts
test('a2ui 围栏在 TUI 按普通围栏块解析（只读降级，不崩溃）', () => {
  const blocks = parseMarkdown('```a2ui\n{"version":"1.0","createSurface":{"surfaceId":"s"}}\n```');
  assert.deepEqual(blocks, [{ type: 'fence', lang: 'a2ui', code: '{"version":"1.0","createSurface":{"surfaceId":"s"}}' }]);
});
```
（如果 `parseMarkdown` 的 fence 返回带额外字段，按现有 fence 用例逐字段对齐断言。）

- [ ] **Step 2: 运行主仓定向测试**

Run:
```bash
pnpm build
node --test --test-force-exit dist/tui/markdown.test.js dist/harness/skills.disabled.test.js dist/harness/skills.merge.test.js dist/tui/session.skill.test.js
```
Expected: 全 PASS；如因内置技能清单更新导致数字断言差异，修正测试到实际清单长度（使用数组长度而非硬编码）。

- [ ] **Step 3: 全量验证**

Run:
```bash
pnpm --dir gui run typecheck
pnpm --dir gui run test
pnpm build
pnpm test
pnpm selfcheck
pnpm gui:build
```
Expected: 全命令 exit 0；`pnpm test` 输出无红；`selfcheck` 的 tools/ skills 清单正常（新增 a2ui 技能可见）。

- [ ] **Step 4: GUI 手动门准备（可选但推荐）**

按 `docs/VERIFY-GUI.md` 启动隔离验证环境：
```bash
pnpm build
pnpm gui:build
node scripts/gui-verify.mjs up
node scripts/gui-verify.mjs doctor
```
如已有可注入历史消息/会话的驱动器，增加 `docs/verify-gui/features/a2ui.md` + 驱动器；否则在提交说明记录 jsdom 覆盖范围与未执行手动门的原因（不伪造 PASS）。

- [ ] **Step 5: 提交并汇总验收证据**

```bash
git add src/tui/markdown.test.ts
git commit -m "test(tui): a2ui 围栏只读降级锚 + 全量验收"
```
提交说明附上 Step 2/3 的命令输出摘要（通过/失败如实记录）。

---

### 完成标准

- 所有任务提交完成；`git log` 包含各任务提交，且无未提交的本计划文件改动。
- `a2ui` 围栏在 GUI 中经懒加载 `A2uiBlock` 渲染为 Sunshinex 风格原生组件；流式逐行渐进；本地交互不调用模型；`action.event` 经 Chat 桥转为 `a2ui-action` 用户轮次并走 `submitText`；错误/超限回退源码块。
- Basic Catalog 18 组件、14 标准函数全部可用；`a2ui` 内置技能与 catalog 清单 parity 测试通过；新增技能后内置技能清单/测试同步；TUI 降级锚通过。
- 全量门禁 `pnpm build`、`pnpm test`、`pnpm selfcheck`、`pnpm --dir gui run test`、`pnpm gui:build` 全部通过。
