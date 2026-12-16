# 厂商中立规则层 P0 剩余面 实施计划（瘦身外迁 + arch-check 门禁 + 锚点表）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成 AGENTS.md 瘦身外迁与指针化（≤150 行 / ≤33KB）、落地 `scripts/arch-check.mjs` 五规则机械门禁（R1–R5 + 判别力锚 + 例外标注）、新增「规则 ↔ 守卫锚点」对照表与判断性纪律六行。

**Architecture:** 低频长段外迁 `docs/` 四件（搬家零删减，正文留单行指针）；机械纪律收进零依赖 node 脚本（`--root` 参数化使其可夹具测试，薄测试文件挂进 `pnpm test` 链）；判断性纪律进 AGENTS.md（无法机检面）。AGENTS.md 章节编号全程保持稳定（外迁段保留编号 stub），外部 `§N` 引用不失效。

**Tech Stack:** TypeScript strict（主仓 CommonJS）、`scripts/*.mjs`（ESM，node 内置面零依赖）、`node:test` + `spawnSync` 夹具测试、node:test 全量链（`pnpm test` = clean-dist → tsc → run-tests.js 收集 `dist/**/*.test.js`）。

**Spec:** `docs/superpowers/specs/2026-12-14-vendor-neutral-agent-rules-design.md`（§2 P0 剩余面 + §2.5 验收 + §5.1 P3 立项不在本计划）

## Global Constraints

- Node ≥ 22.9；TypeScript strict；主仓 CommonJS，`scripts/*.mjs` 走 ESM；**零新增 npm 依赖**
- 提交前必须过 `pnpm build`（tsc strict 零报错）——纯文档任务同样过此门（AGENTS.md §7）
- 每条新守卫配「换回旧写法即红」的判别力锚夹具（TECH-DEBT L 类纪律）
- 只补空缺不建双份守卫：`prompt-language.test.ts`（提示词英文）、`icon-min.test.ts`（图标 ≥14px）、`reactor.prefix.test.ts`（前缀稳定）已锁的面，arch-check 不重复
- `CLAUDE.md` 垫片（11B `@AGENTS.md`）不动；AGENTS.md 章节编号不重排
- AGENTS.md 终态门：`wc -l` ≤ 210 且 `wc -c` ≤ 33,000（spec §2.2 经两次修正——字节门为绑定门，行数门为重校准代理指标，理由见 spec 修正注二）
- 并行工作树零触碰：本计划只动 `AGENTS.md`、`docs/`、`README.md`、`scripts/arch-check.mjs`、`src/arch-check.test.ts`、`gui/src/pages/chat/tool-entry-body.tsx`（仅当 R5 需登记例外时）
- 提交信息：conventional + 中文详述（仓内既有风格）

---

### Task 1: docs/RELEASE-DEPLOY.md 外迁（AGENTS.md §2 低频段）+ README 登记

**Files:**
- Create: `docs/RELEASE-DEPLOY.md`
- Modify: `AGENTS.md`（§2：保留 bash 核心命令块，其余外迁）
- Modify: `README.md`（docs 导航表 ~139-144 行区追加一行）

**Interfaces:**
- Consumes: 当前 `AGENTS.md` §2 的「层命令表」「联调段」「桌面端部署与重装」「发版」四块原文
- Produces: `docs/RELEASE-DEPLOY.md`（Task 7 对账引用）；AGENTS.md §2 指针行文案（后续任务不改它）

- [ ] **Step 1: 创建 docs/RELEASE-DEPLOY.md（搬家零删减）**

把 AGENTS.md §2 中以下四块**逐字**搬入（保持原文，含表格与代码块）：
1. 「| 层 | 命令 | 要点 |」测试分层表格
2. 「联调：`pnpm --dir gui run typecheck`；…」整段（serve 端口与 HTTP posture）
3. 「### 桌面端部署与重装」整节（代码块 + 三条 bullet）
4. 「### 发版」整节

新文档骨架（标题与头注为新增，其余逐字）：

```markdown
# 发布 · 部署 · 测试分层（RELEASE-DEPLOY）

> 2026-12-16 自 AGENTS.md §2 外迁（搬家零删减）；常用命令仍在 AGENTS.md §2。
> 规则与裁定的权威面在 AGENTS.md；本文只承载操作细节与参数。

## 测试分层

（§2 表格逐字搬入）

## 联调（serve / GUI dev）

（联调段逐字搬入）

## 桌面端部署与重装

（整节逐字搬入）

## 发版

（整节逐字搬入）
```

- [ ] **Step 2: AGENTS.md §2 收口为「核心命令块 + 单行指针」**

AGENTS.md §2 整节替换为（保留原 bash 块原文，补一行 test 命令，其余删除）：

```markdown
## 2. 常用命令

```bash
pnpm install    # 安装依赖（pnpm 版本由 packageManager 钉定；store 固定仓内 .pnpm-store）
pnpm build      # 清空并编译 TS 到 dist/（clean-dist → tsc -p tsconfig.json → bundle-remote-server 出远程 server 束 dist-remote/）
pnpm start      # 运行入口（node dist/cli/index.js）
pnpm cli        # CLI 执行面（内置自动构建，自动装载 settings.json）
pnpm selfcheck  # 编译并运行全链路自检（dist 可启动性；shell/isolation 决议上屏）
pnpm gui:build  # 构建 GUI 前端产物 dist-gui/
pnpm test       # 主仓全量单测（清空编译 dist/ → node --test；测试数据钉仓内 .data-test）
```

测试分层 / GUI 全量与 e2e / 桌面壳 / 真实模型 e2e / 长任务基准集 / 联调（serve 端口与 HTTP posture）/ 桌面端部署与重装 / 发版链：唯一登记 `docs/RELEASE-DEPLOY.md`。
```

- [ ] **Step 3: README docs 导航表登记**

在 `docs/PLATFORM.md` 行后按既有行格式追加：

```markdown
| `docs/RELEASE-DEPLOY.md` | 测试分层 · 联调 · 桌面端部署与重装 · 发版链 |
```

- [ ] **Step 4: 对账 + 门禁 + 提交**

```bash
# 对账：外迁四块在新文档在、旧处无
grep -c "桌面端部署与重装" docs/RELEASE-DEPLOY.md AGENTS.md   # 期望 ≥1 / 0
grep -c "shell:dist" docs/RELEASE-DEPLOY.md                   # 期望 ≥1（壳链铁律已迁）
pnpm build
git add docs/RELEASE-DEPLOY.md AGENTS.md README.md
git commit -m "docs(agents): AGENTS.md §2 低频段外迁 docs/RELEASE-DEPLOY.md——测试分层/联调/桌面部署/发版四块搬家零删减，正文收口为核心命令块+单行指针；README 导航登记（spec 2026-12-14-vendor-neutral-agent-rules P0 Task1）"
```

---

### Task 2: docs/DEPS-LEDGER.md 外迁（§5 依赖台账表）+ README 登记

**Files:**
- Create: `docs/DEPS-LEDGER.md`
- Modify: `AGENTS.md`（§5「依赖引入」bullet：准入规则留、台账表摘除）
- Modify: `README.md`（导航表追加）

**Interfaces:**
- Produces: AGENTS.md §5 中「依赖引入」bullet 的新文案（Task 6 指针化时以该形态为基础微调）

- [ ] **Step 1: 创建 docs/DEPS-LEDGER.md**

把 AGENTS.md §5 中「已引入依赖的收敛边界与回退预案：」整张表（| 依赖 | 用途与收敛边界 | 回退预案 | 全部行）与表后一句「远程 server bundle 打包件 esbuild 与 ssh2 类型件 @types/ssh2 仅 devDependencies…」**逐字**搬入：

```markdown
# 依赖台账（DEPS-LEDGER）

> 2026-12-16 自 AGENTS.md §5 外迁（搬家零删减）；依赖准入规则在 AGENTS.md §5。
> 引入/升级任一依赖：先过 §5 准入四条，再登记本表，跑全量 build/test。

## 已引入依赖的收敛边界与回退预案

（表格逐字搬入）

（esbuild/@types/ssh2 devDependencies 句逐字搬入）
```

- [ ] **Step 2: AGENTS.md §5 依赖 bullet 收口**

「- **依赖引入**：…」bullet 替换为（准入规则保留原文、表摘除）：

```markdown
- **依赖引入**：优先 node: 内置；引入第三方须解决真实问题、维护活跃、类型完善、许可证与依赖面可控；登记 `package.json` + docs/DEPS-LEDGER.md 标注，跑全量 build/test。已引入依赖的收敛边界与回退预案唯一登记 `docs/DEPS-LEDGER.md`
```

- [ ] **Step 3: README 导航表登记 + 对账 + 提交**

```markdown
| `docs/DEPS-LEDGER.md` | 依赖台账（收敛边界与回退预案） |
```

```bash
grep -c "| @modelcontextprotocol/sdk" docs/DEPS-LEDGER.md AGENTS.md   # 期望 1 / 0
pnpm build
git add docs/DEPS-LEDGER.md AGENTS.md README.md
git commit -m "docs(agents): AGENTS.md §5 依赖台账表外迁 docs/DEPS-LEDGER.md——准入规则留主文件，收敛边界与回退预案表搬家零删减；README 导航登记（spec P0 Task2）"
```

---

### Task 3: docs/GUI-STYLE.md 外迁（§12 全部）+ README 登记

**Files:**
- Create: `docs/GUI-STYLE.md`
- Modify: `AGENTS.md`（§12 → 编号 stub 单行指针；§1 概览「见 §12」引用改指外迁文档）
- Modify: `README.md`（导航表追加）

**Interfaces:**
- Produces: §12 stub 文案（外部「§12」引用继续有效——编号不删除）

- [ ] **Step 1: 创建 docs/GUI-STYLE.md**

把 AGENTS.md §12 **整节**（质量基线段 / 组件选型登记表 / 架构边界 / 持久化分层三档 / 体验基线 / 引入流程 / 「### GUI 风格铁律」九条）**逐字**搬入：

```markdown
# 交互面构建规范与 GUI 风格铁律（GUI-STYLE）

> 2026-12-16 自 AGENTS.md §12 外迁（搬家零删减）；AGENTS.md §12 保留编号指针。
> TUI 对标 Claude Code、GUI 对标 Codex 工作台；组件选型唯一登记处在本表，引入时同步 AGENTS.md §5 依赖准入与 docs/DEPS-LEDGER.md。

（§12 全文逐字搬入，小节层级原样保留）
```

- [ ] **Step 2: AGENTS.md §12 替换为编号 stub**

```markdown
## 12. 交互面构建规范（TUI / GUI）

构建规范、组件选型登记与 GUI 风格铁律九条唯一登记 `docs/GUI-STYLE.md`；交互面只做参数解析与呈现，共用 `src/runtime.ts` 装配根，只消费 SessionEvents 与 asker 契约。
```

同轮把 §1 概览末条 bullet 的「构建规范见 §12」改为「构建规范与风格铁律见 docs/GUI-STYLE.md」。

- [ ] **Step 3: README 导航表登记 + 对账 + 提交**

```markdown
| `docs/GUI-STYLE.md` | 交互面构建规范 · 组件选型登记 · GUI 风格铁律九条 |
```

```bash
grep -c "GUI 风格铁律" docs/GUI-STYLE.md AGENTS.md   # 期望 ≥1 / 1（stub 指针行）
grep -c "corner-shape: superellipse" docs/GUI-STYLE.md   # 期望 1（铁律5 已迁）
pnpm build
git add docs/GUI-STYLE.md AGENTS.md README.md
git commit -m "docs(agents): AGENTS.md §12 全节外迁 docs/GUI-STYLE.md——组件选型表/持久化分层/九条风格铁律搬家零删减，主文件留编号 stub 指针（外部 §N 引用不失效）；§1 引用同步改指；README 导航登记（spec P0 Task3）"
```

---

### Task 4: docs/REPO-MAP.md（§3 全树）+ AGENTS.md §3 主干压缩 + README 登记

**Files:**
- Create: `docs/REPO-MAP.md`
- Modify: `AGENTS.md`（§3 → 主干分层树 + 指针）
- Modify: `README.md`（导航表追加）

**Interfaces:**
- Produces: 主干树文案（REPO-MAP.md 承载全树，主文件不再有完整目录树）

- [ ] **Step 1: 创建 docs/REPO-MAP.md**

把 AGENTS.md §3 的完整目录树代码块**逐字**搬入：

```markdown
# 仓库目录地图（REPO-MAP）

> 2026-12-16 自 AGENTS.md §3 外迁（搬家零删减）；主干分层在 AGENTS.md §3。
> 新增/删除目录与文件按 TECH-DEBT E 类登记本图。

（完整目录树逐字搬入）
```

- [ ] **Step 2: AGENTS.md §3 替换为主干树 + 指针**

```markdown
## 3. 目录结构

```text
src/                 # 主仓 TS 源：cli/ 入口面 · tui/ 呈现面 · harness/ 底座（prompts/context/tools/memory/security/skills/mcp/subagent） · loop·graph/ 编排 · session/ 内核 · serve/ GUI daemon（channels/remote/schedules/expose） · model·storage·taskboard·delegation·eval
gui/                 # 浏览器 GUI 前端（React 18 + Vite 工作区包；直接 import 主仓 TS 源保类型同源）
shell/               # Electron 桌面壳工作区包（托盘/全局快捷键/无边框窗控/NSIS 打包；与主仓零编译期耦合）
plugins/             # 插件工作区根（内置插件 plugin.json + schema 校验；用户级根 ~/.sunshinex/plugins/；指南 docs/PLUGIN-DEV.md）
.sunshinex/          # 项目级目录：skills/（技能，五根兼容见 §6）· teams/ · agents/ · prompts/（提示词槽位覆盖，两级遮蔽）
AGENTS.md            # 项目指令文件（/init 生成与维护）
CLAUDE.md            # 一行垫片（@AGENTS.md——兼容仅认 CLAUDE.md 的环境）
```

完整目录树（逐目录职责注记）唯一登记 `docs/REPO-MAP.md`。
```

- [ ] **Step 3: README 导航表登记 + 对账 + 提交**

```markdown
| `docs/REPO-MAP.md` | 仓库目录地图（全树逐目录职责） |
```

```bash
grep -c "taskboard/          # 智能体团队域模型与协调器" docs/REPO-MAP.md AGENTS.md   # 期望 1 / 0
pnpm build
git add docs/REPO-MAP.md AGENTS.md README.md
git commit -m "docs(agents): AGENTS.md §3 全树外迁 docs/REPO-MAP.md——主文件压缩为主干分层树+指针，全树逐目录职责注记搬家零删减；README 导航登记（spec P0 Task4）"
```

---

### Task 5: scripts/arch-check.mjs 五规则门禁 + src/arch-check.test.ts 判别力锚

**Files:**
- Create: `scripts/arch-check.mjs`
- Test: `src/arch-check.test.ts`

**Interfaces:**
- Consumes: 无（独立脚本）
- Produces: `node scripts/arch-check.mjs [--root <dir>]`（退出码 0=过 / 1=违规）；规则 id `R1`–`R5`（Task 6 锚点表与 §4 文案引用这些 id）；例外标注语法 `arch-check-allow(<规则id>): <理由>`（违规行前 2 行内生效，无理由标注本身判违规）

**规则矩阵（与 spec §2.3 一致）：**

| id | 规则 | 扫描面 | 判定 |
|---|---|---|---|
| R1 | 分层反向边（Q 类机械化） | `src/**/*.ts` 非测试 | 上游层（serve/harness/session/loop/graph/model/taskboard/delegation/storage/config/catalog/eval）import `src/tui/` 禁；`tui↔cli` 互引禁（共享走 `entry-shared.ts`） |
| R2 | ID 方言（§4） | `src` + `gui/src` 非测试，`src/ids.ts` 豁免 | `Math.random().toString(` / `Date.now().toString(` 即违规 |
| R3 | 提示词面动态源（§10） | `src/harness/prompts/**` 非测试 | `new Date(` / `Date.now(` / `Math.random(` / `toISOString(` 即违规 |
| R4 | spawn 平台约束（§13） | `src` + `gui/src` 非测试 | 文件含 `spawn(`（含 spawnSync）且代码行含 `shell: true` |
| R5 | GUI 静态铁律子集（GUI-STYLE 铁律 2/9） | `gui/src/**/*.tsx,ts` 非测试 | `title=`（无障碍名走 aria-label）；`style={{ }}` 内 hex 色值（`var(--x, #hex)` 回退豁免） |

存量命中实测（2026-12-16 调查）：R2/R3/R5a 零命中；R4 唯一命中在注释行（扫描器剔纯注释行）；R5b 三处 hex 属合法形态（xterm 调色板/QR SVG 均不在 `style={{ }}` 内、`var()` 回退豁免）——**规则落库即干净，无需存量例外登记**。

- [ ] **Step 1: 写判别力锚失败测试（先红）**

创建 `src/arch-check.test.ts`：

```ts
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/** 被测脚本：scripts/arch-check.mjs（--root 参数化使夹具可注入；缺省 root=仓库根） */
const SCRIPT = path.join(__dirname, '..', 'scripts', 'arch-check.mjs');

function run(root?: string): { status: number | null; out: string } {
  const args = root ? [SCRIPT, '--root', root] : [SCRIPT];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60_000 });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** 夹具工作区：按相对路径写文件，测毕清理（判别力锚=「换回旧写法它变红」的旧写法本体） */
function fixture(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-check-'));
  for (const [p, body] of Object.entries(files)) {
    const full = path.join(dir, p);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return dir;
}

function withFixture(files: Record<string, string>, fn: (root: string) => void): void {
  const dir = fixture(files);
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('wiring: 干净仓库根全绿退出 0', () => {
  const r = run();
  assert.equal(r.status, 0, `预期 0，实得输出：${r.out}`);
  assert.match(r.out, /0 违规/);
});

test('R1 判别力锚: 上游层 import tui 即红', () => {
  withFixture({ 'src/harness/x.ts': "import { a } from '../tui/session';\nexport const b = a;\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R1\]/);
  });
});

test('R1 判别力锚: tui→cli 互引即红', () => {
  withFixture({ 'src/tui/x.ts': "import { a } from '../cli/run';\nexport const b = a;\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R1\]/);
  });
});

test('R2 判别力锚: Math.random 拼接旧方言即红', () => {
  withFixture({ 'src/a.ts': 'export const id = Math.random().toString(36).slice(2);\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R2\]/);
  });
});

test('R2 例外标注带理由即豁免', () => {
  withFixture(
    { 'src/a.ts': '// arch-check-allow(R2): 判别力锚自证豁免通道\nexport const id = Math.random().toString(36).slice(2);\n' },
    (root) => {
      const r = run(root);
      assert.equal(r.status, 0, `预期豁免，实得输出：${r.out}`);
    },
  );
});

test('R2 例外标注缺理由仍红', () => {
  withFixture({ 'src/a.ts': '// arch-check-allow(R2):\nexport const id = Math.random().toString(36).slice(2);\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /缺理由/);
  });
});

test('R3 判别力锚: 提示词面动态源即红', () => {
  withFixture({ 'src/harness/prompts/t.ts': 'export const x = (): string => new Date().toISOString();\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R3\]/);
  });
});

test('R4 判别力锚: spawn shell:true 即红', () => {
  withFixture(
    { 'src/a.ts': "import { spawn } from 'node:child_process';\nspawn('cmd', ['x'], { shell: true });\n" },
    (root) => {
      const r = run(root);
      assert.notEqual(r.status, 0);
      assert.match(r.out, /\[R4\]/);
    },
  );
});

test('R5 判别力锚: title= 即红', () => {
  withFixture({ 'gui/src/a.tsx': 'export const A = (): JSX.Element => <div title="提示">x</div>;\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R5\]/);
  });
});

test('R5 判别力锚: style 内联 hex 即红', () => {
  withFixture({ 'gui/src/a.tsx': "export const s = <div style={{ color: '#123456' }}>x</div>;\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R5\]/);
  });
});

test('R5 var() 回退 hex 豁免', () => {
  withFixture({ 'gui/src/a.tsx': "export const s = <div style={{ color: 'var(--accent, #6ea8fe)' }}>x</div>;\n" }, (root) => {
    const r = run(root);
    assert.equal(r.status, 0, `预期豁免，实得输出：${r.out}`);
  });
});
```

- [ ] **Step 2: 跑测试确认失败（脚本未建）**

Run: `pnpm test 2>&1 | grep arch-check | head -5`
Expected: FAIL（`node:assert` 报脚本不存在/非零退出）——先红确认判别力锚真实。

- [ ] **Step 3: 实现 scripts/arch-check.mjs（最小实现过全部夹具）**

```js
#!/usr/bin/env node
/**
 * arch-check：AGENTS.md 机械纪律门禁（R1–R5 静态扫描；锚点表=AGENTS.md §15）
 * 零依赖 node 内置。用法：node scripts/arch-check.mjs [--root <dir>]（缺省仓库根）
 * 退出码 0=全部通过，1=存在违规。
 * 例外标注：违规行或其前 2 行内含 `arch-check-allow(<规则id>): <非空理由>` 即豁免该行；
 * 有标注无理由本身判违规（无豁免纪律）。测试文件 *.test.ts/*.test.tsx 全跳过。
 * 判别力锚：src/arch-check.test.ts（每规则一个「旧写法即红」夹具）。
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const rootIdx = argv.indexOf('--root');
const ROOT = rootIdx >= 0 ? path.resolve(argv[rootIdx + 1]) : path.resolve(import.meta.dirname, '..');

/** @type {string[]} */
const violations = [];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const isTestFile = (p) => /\.test\.tsx?$/.test(p);
/** 代码行判定：剔除纯注释行（本仓注释风格为 // 与块注释 * 前缀行）——R4 注释内提及 shell:true 不误报 */
const isCodeLine = (line) => {
  const t = line.trim();
  return t.length > 0 && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
};

/** 例外豁免判定：该行或前 2 行含 `arch-check-allow(<rule>): <非空理由>` */
function allowed(lines, idx, rule) {
  for (const k of [idx, idx - 1, idx - 2]) {
    if (k < 0 || k >= lines.length) continue;
    if (new RegExp(`arch-check-allow\\(${rule}\\)\\s*:\\s*\\S`).test(lines[k])) return true;
  }
  return false;
}

const UPSTREAM = /^src\/(serve|harness|session|loop|graph|model|taskboard|delegation|storage|config|catalog|eval)\//;

function srcFiles() {
  const base = path.join(ROOT, 'src');
  return fs.existsSync(base) ? walk(base).filter((f) => /\.(ts|tsx)$/.test(f) && !isTestFile(f)) : [];
}
function guiFiles() {
  const base = path.join(ROOT, 'gui', 'src');
  return fs.existsSync(base) ? walk(base).filter((f) => /\.(ts|tsx)$/.test(f) && !isTestFile(f)) : [];
}

// —— R1 分层反向边（TECH-DEBT Q 类机械化；共享中性叶 entry-shared.ts 不在禁向内）——
const IMPORT_RE = /(?:from\s+|require\(\s*)['"](\.\.?\/[^'"]+)['"]/g;
for (const file of srcFiles()) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const from = rel(file);
  lines.forEach((line, i) => {
    if (!isCodeLine(line)) return;
    for (const m of line.matchAll(IMPORT_RE)) {
      const target = rel(path.resolve(path.dirname(file), m[1]));
      const report = () => {
        if (!allowed(lines, i, 'R1')) violations.push(`${from}:${i + 1}  [R1] 分层反向边 ${from} → ${target}（AGENTS.md §4：graph→loop→harness→model/storage；呈现/入口面只被消费）`);
      };
      if (UPSTREAM.test(from) && target.startsWith('src/tui/')) report();
      if (from.startsWith('src/tui/') && target.startsWith('src/cli/')) report();
      if (from.startsWith('src/cli/') && target.startsWith('src/tui/')) report();
    }
  });
}

// —— R2 ID 方言（§4：一切 id 走 src/ids.ts newId(prefix)；ids.ts 本体豁免）——
const R2_PATTERNS = [/Math\.random\(\)\.toString\(/, /Date\.now\(\)\.toString\(/];
for (const file of [...srcFiles(), ...guiFiles()]) {
  if (rel(file) === 'src/ids.ts') continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!isCodeLine(line)) return;
    if (R2_PATTERNS.some((re) => re.test(line)) && !allowed(lines, i, 'R2')) {
      violations.push(`${rel(file)}:${i + 1}  [R2] 散写随机 id 旧方言——一律走 src/ids.ts 的 newId(prefix)（前缀方言全表见该文件头注与 AGENTS.md §4）`);
    }
  });
}

// —— R3 提示词面动态源（§10：前置段字节冻结，动态值由消费点调用时注入）——
const R3_PATTERNS = [/new Date\(/, /Date\.now\(/, /Math\.random\(/, /toISOString\(/];
for (const file of srcFiles()) {
  if (!rel(file).startsWith('src/harness/prompts/')) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!isCodeLine(line)) return;
    if (R3_PATTERNS.some((re) => re.test(line)) && !allowed(lines, i, 'R3')) {
      violations.push(`${rel(file)}:${i + 1}  [R3] 提示词模板面禁时变字段——动态值由消费点调用时注入（AGENTS.md §10）`);
    }
  });
}

// —— R4 spawn 平台约束（§13：子进程统一 spawn(ComSpec, ['/c', ...])；平台分支收敛 ProcessSandbox 单点）——
for (const file of [...srcFiles(), ...guiFiles()]) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const hasSpawn = lines.some((l) => isCodeLine(l) && /\bspawn(?:Sync)?\s*\(/.test(l));
  if (!hasSpawn) continue;
  lines.forEach((line, i) => {
    if (!isCodeLine(line) || !/shell:\s*true/.test(line)) return;
    if (!allowed(lines, i, 'R4')) {
      violations.push(`${rel(file)}:${i + 1}  [R4] spawn 禁 shell:true 与 args 并用（DEP0190；平台分支收敛 ProcessSandbox 单点，AGENTS.md §13）`);
    }
  });
}

// —— R5 GUI 静态铁律子集（铁律 2 禁原生 title 提示；铁律 9 禁自造色值；var() 回退豁免）——
for (const file of guiFiles()) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const isCode = isCodeLine(line);
    if (isCode && /(^|[^\w-])title\s*=\s*["'{]/.test(line) && !allowed(lines, i, 'R5')) {
      violations.push(`${rel(file)}:${i + 1}  [R5] 禁原生 title 提示（悬浮提示走 data-tip；无障碍名走 aria-label）——docs/GUI-STYLE.md 铁律 2`);
    }
    if (!isCode) return;
    for (const block of line.matchAll(/style=\{\{([^}]*)\}\}/g)) {
      const seg = block[1];
      for (const hex of seg.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        const before = seg.slice(Math.max(0, hex.index - 40), hex.index);
        if (before.includes('var(')) continue;
        if (!allowed(lines, i, 'R5')) {
          violations.push(`${rel(file)}:${i + 1}  [R5] 内联样式禁硬编码色值——走语义 CSS 变量（--err/--warn/--fg/--ok 等，docs/GUI-STYLE.md 铁律 9）`);
          break;
        }
      }
    }
  });
}

// —— 例外标注缺理由（无豁免纪律：标注必须带理由）——
for (const file of [...srcFiles(), ...guiFiles()]) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/arch-check-allow\(R\d\)\s*:\s*(\/\/\s*)?$/.test(line)) {
      violations.push(`${rel(file)}:${i + 1}  [例外] arch-check-allow 标注缺理由（标注后必须写豁免理由）`);
    }
  });
}

if (violations.length > 0) {
  console.error(`arch-check: ${violations.length} 处违规`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`arch-check: 0 违规（R1–R5 全过）`);
```

- [ ] **Step 4: 跑测试确认全绿 + 干净仓库根实跑确认零违规**

```bash
pnpm test 2>&1 | grep -E "arch-check|tests? " | head -8   # 期望 arch-check 12 例全绿
node scripts/arch-check.mjs   # 期望：arch-check: 0 违规（R1–R5 全过），退出码 0
```

若干净根实跑出现存量命中：逐条核实——合法形态（如 R5b 的 `var()` 回退已在实现内豁免）修扫描器；确属违规的登记 `arch-check-allow(<规则>): <理由>` 行内标注（预期为零命中）。

- [ ] **Step 5: 提交**

```bash
pnpm build
git add scripts/arch-check.mjs src/arch-check.test.ts
git commit -m "feat(scripts): arch-check.mjs 机械纪律门禁 R1-R5——分层反向边/ID 方言/提示词面动态源/spawn 平台约束/GUI title+内联 hex（var() 回退豁免，注释行剔除防误报）+arch-check-allow 例外标注（无理由标注判违规）；--root 参数化使夹具可注入，src/arch-check.test.ts 12 例判别力锚挂进 pnpm test 链（spec 2026-12-14-vendor-neutral-agent-rules P0 Task5；TECH-DEBT Q 类自此脚本化）"
```

---

### Task 6: AGENTS.md 指针化三件 + 判断性纪律六行 + §15 规则↔守卫锚点表

**Files:**
- Modify: `AGENTS.md`（§4 / §5 / §6 指针化；§9 追加纪律块；新增 §15）

**Interfaces:**
- Consumes: Task 5 的规则 id `R1`–`R5` 与脚本路径 `scripts/arch-check.mjs`
- Produces: §15 锚点表（后续任何规则/守卫变更的登记处）；§4 ID 文案引用 R2 报错

- [ ] **Step 1: §4 统一随机标识 bullet 压缩**

把 §4 中「**统一随机标识（2026-12-08 用户裁定，破坏性更新）**」整条 bullet（方言全枚举段）替换为：

```markdown
- **统一随机标识（2026-12-08 用户裁定）**：一切随机生成的 id 一律走 `src/ids.ts` 单点——`newId(prefix)` 产出 `前缀_UUIDv4`，`randomUuid()` 取裸 v4；**禁止**新代码散写 `Math.random()`/`randomBytes`/`Date.now` 拼接式 id（凭据类与 slug 名字类例外；排序走时间戳列、归属走 meta）。实体前缀方言全表由 `scripts/arch-check.mjs` R2 违规报错自带，不在此重复
```

- [ ] **Step 2: §5 工具面清单指针化**

把 §5 中「- **主链工具面**（装配期一次性登记…」整块（含全部子 bullet：builtin 清单/另册/Sunx face/Sunx 对等两件/团队八件套/插件贡献工具，含内嵌裁定叙事）替换为：

```markdown
- **主链工具面**：全量清单唯一登记处 = 装配期一次性登记 + `pnpm selfcheck` 的 `tools :` 行同源上屏（builtin / 另册 / Sunx face / Sunx 对等 / 团队八件套 / 插件 `mcp__<server>__<tool>` 前缀各面的注册条件与降级语义以装配代码为准，正文不复述）。新增工具即一次全量前缀断点（§10）——须论证并经用户裁决；原始操作能靠既有原子工具+既有参数完成的一律不新增专属工具
- **工具参数声明化**：每工具必须 JSON Schema 声明 `parameters`（function calling strict 口径——`additionalProperties` 显式闭合、可选项 null 联合进 `required`；自由入参属例外须显式登记宽松点），无 schema 不得入清单
```

- [ ] **Step 3: §6 装载优先级链指针化**

把 §6 的「- 装载优先级（…）」bullet 及其后的优先级代码块替换为：

```markdown
- 装载优先级（右遮左，id 撞名就近遮蔽；resolve 仅 SKILL_NOT_FOUND 逐级回退、SKILL_PARAM_MISSING 就近不回退）：项目五根 `.sunshinex > .agents > .claude > .codex > .cursor` > 全局 `~/.sunshinex/skills/`（`SUNSHINEX_USER_SKILLS_DIR` 覆盖）> 学习级 > 插件链尾——根清单常量单点见 `src/harness/skills.ts`（`PROJECT_SKILL_ROOTS_ASC` / `USER_SKILL_ROOTS_ASC`），不在正文重复
```

- [ ] **Step 4: §9 追加判断性纪律块（spec §4.1 六行）**

在 §9 末尾追加：

```markdown
### 实证验收纪律（判断性规则，无法机检面）

1. 动手前用大白话复述目标与最小改动面；复述有误即纠——一消息成本换一轮错误实现。
2. 验收 = 运行真产物的证据（命令输出 / 截图 / 前后数值）；「编译过」「测试绿」不构成行为证据。
3. 同一问题 2–3 轮未解：写出共同前提并直接实验检验前提，再写下一个修复。
4. 对抗评审发现必须附可复现命令与实际输出；跑不出证据的担忧与风格挑刺一律丢弃。
5. 纠错优先级：改架构/数据结构 > 类型/Lint（报错指明替代写法）> 行为测试 > 文字规则；能机检的不写 prose。
6. 新增规则先查 §15 锚点表：有锚点改锚点，无锚点同步评估能否立锚。
```

- [ ] **Step 5: 新增 §15 规则↔守卫锚点表**

在 §14 之后追加（文件末节）：

```markdown
## 15. 规则 ↔ 守卫锚点对照表

改规则先看锚点、加守卫先登记本表；规则被脚本或测试锁死后，正文删除重复表述只留本表行（/no-prose 纪律）。

| 规则 | 锚点 | 备注 |
|---|---|---|
| 提示词恒英文单语（§14 写链面） | `src/harness/prompt-language.test.ts` | 外观双语 `t()` 面另见 `src/i18n.test.ts` |
| 前缀缓存相邻帧稳定 / 动态面尾追（§10） | `src/harness/reactor.prefix.test.ts` | 组装面用例随改动强制项（§10 验证与回归） |
| 稳定段 golden / Sunx 章程 / 共享行钉长（§10） | `src/harness/prompts/*.test.ts`（sunx-charter / entity-ref-line 等） | |
| daemon 回执 ↔ GUI 模式表同源（§14） | `gui/src/i18n-notice.test.ts` | 防脱节锚 |
| GUI 图标 ≥14px（GUI-STYLE 铁律 7） | `gui/src/icon-min.test.ts` | |
| R1 分层反向边（§4） | `scripts/arch-check.mjs` + `src/arch-check.test.ts` | TECH-DEBT Q 类自此脚本化 |
| R2 ID 方言（§4） | 同上 | 前缀方言全表由 R2 报错自带 |
| R3 提示词面动态源（§10） | 同上 | |
| R4 spawn 平台约束（§13） | 同上 | |
| R5 title= / 内联硬编码色值（GUI-STYLE 铁律 2/9） | 同上 | 图标尺寸归 icon-min.test，不双份 |
| §2 低频操作段 / §5 依赖台账 / §12 构建规范与铁律 / §3 全树 | `docs/RELEASE-DEPLOY.md` / `docs/DEPS-LEDGER.md` / `docs/GUI-STYLE.md` / `docs/REPO-MAP.md` | 正文只留指针，搬家零删减 |
| 实证验收纪律六条（§9） | 无法机检 | 本节承载 |
```

- [ ] **Step 6: 行数/字节门 + 提交**

```bash
wc -l AGENTS.md   # 期望 ≤210（行数门为重校准代理指标）
wc -c AGENTS.md   # 期望 ≤33000（绑定门）
pnpm build
git add AGENTS.md
git commit -m "docs(agents): AGENTS.md 指针化三件+实证验收纪律六行+§15 规则↔守卫锚点表——§4 ID 方言枚举/§5 工具清单枚举（selfcheck tools: 行同源指针）/§6 装载链（skills.ts 常量单点指针）三面复述代码 prose 收口；§9 增判断性纪律（复述先行/实证验收/前提直测/对抗评审须复现/纠错倒金字塔/新增规则查锚点表）；§15 十二行锚点表=规则与守卫唯一对照登记处（spec P0 Task6）"
```

---

### Task 7: 全量验收（spec §2.5 对账）

**Files:** 无新改动（只验收；如有拾遗修补，修补随本任务提交）

- [ ] **Step 1: 全量门禁**

```bash
pnpm build && pnpm test        # 期望：全量绿（arch-check 12 例在链内）
pnpm selfcheck                 # 期望：EXIT=0
node scripts/arch-check.mjs    # 期望：0 违规
```

- [ ] **Step 2: spec §2.5 验收逐条对账**

```bash
# 验收 2（CLAUDE.md 字面量活文档抽查——拓扑迁移已由并行线落地，此处复核残留）
grep -rn "CLAUDE.md" README.md MANUAL.md MANUAL-GUI.md docs/GOAL.md docs/ROADMAP.md docs/ARCH-Plan.md docs/PLUGIN-DEV.md docs/PLATFORM.md 2>/dev/null
# 期望：零命中（docs/superpowers/ 存档除外，不在扫描面）

# 验收 3（外迁四件逐字对账——每件抽一个原文锚点串）
grep -c "DEP0190" docs/RELEASE-DEPLOY.md AGENTS.md        # 期望 ≥1 / 0
grep -c "@larksuiteoapi" docs/DEPS-LEDGER.md AGENTS.md    # 期望 ≥1 / 0
grep -c "superellipse" docs/GUI-STYLE.md AGENTS.md        # 期望 1 / 0
grep -c "workspace-registry" docs/REPO-MAP.md AGENTS.md   # 期望 ≥1 / 0

# 终态门
wc -l AGENTS.md && wc -c AGENTS.md   # ≤210 行 / ≤33,000B（字节门绑定）
grep -c "arch-check-allow" scripts/arch-check.mjs src/arch-check.test.ts   # 例外机制锚在
```

- [ ] **Step 3: 改动集对账 + 提交（如有拾遗）**

```bash
git status --short   # 改动集与 Task 1–6 声明一一对应，无悬空引用
# 若有拾遗修补：
git add -A && git commit -m "docs(agents): P0 全量验收拾遗——<具体项>（spec §2.5 对账）"
```

---

## 验收对照（spec §2.5 → 任务）

| spec 验收项 | 任务 |
|---|---|
| 1. build + 全量 + selfcheck 绿（arch-check 及判别力锚在链内） | Task 5 Step 4 / Task 7 Step 1 |
| 2. 活文档正文 `CLAUDE.md` 字面量归零（存档除外） | Task 7 Step 2（复核性，拓扑已由并行线落地） |
| 3. 外迁四件内容与原段落逐字对账（搬家零删减） | Task 1–4 各对账步 + Task 7 Step 2 |
| 4.（复核退役：随并行线 AGENTS.md 硬切完成） | — |
| 终态门 ≤150 行 / ≤33KB | Task 6 Step 6 / Task 7 Step 2 |
