# 厂商中立规则层 P2 实施计划（对抗评审协议 + 盲测消融评测增补）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 `docs/REVIEW-PROTOCOL.md`（对抗评审协议 + 盲测消融协议）与 `scripts/eval-run.mjs` 消融增补（`--variant`/`--label`/`--replicate`/`--dry-run` 多臂对照），并以一次真实双臂 replicate 实跑完成 spec §4.4 验收。

**Architecture:** 判断性纪律六行已随 P0 落 AGENTS.md §9（本计划零 AGENTS.md 改动）；评测机器在既有手动门 runner 上做**加法改造**——臂（arm）= 基线或一个变体目录（其 `AGENTS.md` 等指令产物注入任务临时工作区），`--replicate` 臂内重复；对照汇总表按 任务×臂×replicate 输出并单 JSON 落档。`--dry-run` 是参数解析面的可测接缝（wiring 断言零 token）。

**Tech Stack:** node 内置；ESM `.mjs`；`node:test` + `spawnSync`（真实 CLI 行为断言，零 token）；真模型实跑走手动门（机器已配 glm-5.3-flash 先例）。

**Spec:** `docs/superpowers/specs/2026-12-14-vendor-neutral-agent-rules-design.md` §4（P2）+ §4.4 验收

## Global Constraints

- 零新增 npm 依赖；**缺省行为零漂移**（不带新参数 = 现行为逐字节不变——这是硬验收项）
- eval-run 仍是手动门（真金 token），不进 `pnpm test`；wiring 断言走 `--dry-run` 零 token 接缝
- `--variant` 注入是**复制非引用**（变体目录内容拷入任务临时工作区），临时目录用后即清——主机零残留
- REVIEW-PROTOCOL 是活文档规则（正向表述，无存在史叙事）
- 提交前 `pnpm build`；提交信息 conventional + 中文详述

---

### Task 1: docs/REVIEW-PROTOCOL.md（双协议）

**Files:**
- Create: `docs/REVIEW-PROTOCOL.md`

**Interfaces:**
- Produces: 两份协议文本（Task 2 的 `--dry-run` 用法说明与 Task 3 实跑记录引用本文件）

- [ ] **Step 1: 写双协议文档**

结构（中文、活文档规则口吻、命令可逐字执行）：

```markdown
# 对抗评审与盲测消融协议（REVIEW-PROTOCOL）

> 高风险变更与规则/提示词改动的两条实证协议；任何 agent 按需读取执行。
> 判断性纪律的锚点见 AGENTS.md §9 与 §15（对抗评审须复现命令、能机检不写 prose）。

## 一、对抗评审协议（interrogate）

- **范围**：默认=当前分支相对其基线的分支 diff；用户点名则按点名。
- **对抗者**：隔离 worktree 各自尝试破坏（每对抗者独立 worktree，互不可见）。
- **发现四要件**（缺一即弃）：标题 / 精确复现命令 / 实际输出 / 意图要求的正确输出。
- **丢弃面**：跑不出复现的担忧、风格/命名/结构挑刺、需要未来变更才成立的风险——一律不入报告。
- **「无发现」是合法结果**，不得为凑数软化要件。
- **同根因合并**后再报；每发现附发现它的对抗者。

## 二、盲测消融协议（ablation）

适用：AGENTS.md 规则行、系统提示词、技能正文等「进模型上下文文本」的增删改。

1. **变体准备**：变体目录携带替换版 `AGENTS.md`（或相应产物）；命名脱敏（项目形命名，目录名禁 eval/test/ablation 字样——候选面不可见元信息）。
2. **预注册**：跑前写死判定门槛（写入本次实跑记录），例：「变体完成率 ≥ 基线 且 tokens 涨幅 ≤ 50%」；跑完不改。
3. **跑**：`node scripts/eval-run.mjs [--only <id>] --replicate <k> --variant <变体目录>:<标签>`（不带 `--variant` 即基线臂；`--dry-run` 先看矩阵预览成本）。
4. **实读审计**：读任务临时工作区残留或 daemon 日志确认变体文件真被读取（防自报）；报告含每 cell (任务,臂,replicate) 的完成率/干预数/tokens。
5. **判定**：按预注册门槛输出 promote / trim / reject 三值结论；门槛未达即 trim/reject，不事后解释。
6. **先例口径**：k≥2 replicate 报离散度；单任务小样本结论只证「机器与方向」，规则价值结论需扩任务集另批。

## 三、首次实跑记录

（Task 3 实跑后回填：日期、任务集、臂、门槛、结果、判定）
```

- [ ] **Step 2: 提交**

```bash
pnpm build
git add docs/REVIEW-PROTOCOL.md
git commit -m "docs(review): 对抗评审与盲测消融双协议——对抗者隔离 worktree/发现四要件（缺一即弃）/无发现合法/同根因合并；盲测=变体脱敏+预注册门槛+eval-run 多臂跑+实读审计+promote/trim/reject 三值判定；首次实跑记录占位由 Task 3 回填（spec 2026-12-14-vendor-neutral-agent-rules P2 Task1）"
```

---

### Task 2: eval-run.mjs 多臂消融增补 + wiring 断言

**Files:**
- Modify: `scripts/eval-run.mjs`
- Test: `src/eval/bench.test.ts`（追加 `--dry-run` spawnSync 断言）

**Interfaces:**
- Produces:
  - `node scripts/eval-run.mjs [--model <id>] [--timeout <秒>] [--only <id>] [--variant <目录>:<标签>]… [--replicate <n>] [--dry-run]`
  - 多臂语义：臂序 = 基线（无 `--variant` 时自动含）+ 每个 `--variant` 按出现序；每臂×每任务×每 replicate 独立临时目录跑
  - 报告 JSON 增形态：`{ arms: [{ label, tasks: <既有 aggregate 形态> }], … }`；单臂无 `--variant` 时保持既有单报告形态**逐字节不变**（零漂移锚）
  - `--dry-run`：打印臂×任务×replicate 矩阵与「预计真实模型调用次数」后 exit 0，零 spawn

- [ ] **Step 1: 写 wiring 失败测试**

`src/eval/bench.test.ts` 追加：

```ts
test('eval-run wiring: --dry-run 打印臂×任务×replicate 矩阵且零 spawn（零 token）', () => {
  const { spawnSync } = require('node:child_process');
  const path = require('path');
  const script = path.join(__dirname, '..', '..', 'scripts', 'eval-run.mjs');
  const r = spawnSync(process.execPath, [script, '--dry-run', '--only', 'T1-create', '--replicate', '2'], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(r.status, 0);
  const out = `${r.stdout}${r.stderr}`;
  assert.match(out, /T1-create/);
  assert.match(out, /replicate=2/);
  assert.match(out, /真实模型调用.*2/); // 1 臂 × 1 任务 × 2 replicate
});

test('eval-run wiring: --variant 注入矩阵与标签显示', () => {
  const { spawnSync } = require('node:child_process');
  const path = require('path');
  const fs = require('fs');
  const os = require('os');
  const script = path.join(__dirname, '..', '..', 'scripts', 'eval-run.mjs');
  const vdir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-variant-'));
  fs.writeFileSync(path.join(vdir, 'AGENTS.md'), '# test variant\n');
  const r = spawnSync(process.execPath, [script, '--dry-run', '--only', 'T1-create', '--variant', `${vdir}:testv`], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /baseline/);
  assert.match(r.stdout, /testv/);
  assert.match(r.stdout, /真实模型调用.*4/); // 2 臂 × 1 任务 × 1 replicate
});
```

（`require` 在 node:test 编译产物内可用；两例均零 token——`--dry-run` 不 spawn 模型。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm test 2>&1 | grep -E "dry-run|variant" | head -6`
Expected: FAIL（--dry-run 未实现，脚本按既有路径真跑或报错）

- [ ] **Step 3: 实现增补（最小改）**

eval-run.mjs 改造点（保持既有行文风格）：
1. 参数面：`--variant <目录>:<标签>` 可重复（argOf 改 collect 形态）；`--replicate <n>`（缺省 1）；`--dry-run` 旗标。变体目录不存在 → 报错 exit 1。
2. 臂构造：`arms = [{ label: 'baseline', dir: null }, ...variants]`；无 `--variant` 时 arms 只有 baseline（此时走**既有单报告形态**，输出逐字节不变）。
3. `--dry-run`：打印 `arm=<label> task=<id> replicate=<i>` 矩阵行 + `[eval] 真实模型调用 <arms×tasks×n> 次（--dry-run 未执行）` → exit 0。
4. 跑循环：臂外层 × 任务中层 × replicate 内层；每次独立 mkdtemp；`--variant` 臂在 fixtures 后把变体目录内容**递归拷入**任务临时目录。
5. 汇总：多臂时 `report = { arms: [...每臂 aggregate 附 label], passed/total 为全臂合计 }`；对照汇总表打印「任务 × 臂 → 完成率/tokens/干预」；单臂零 `--variant` 时输出与现状一致（含 JSON 形态）。

- [ ] **Step 4: 跑测试确认全绿 + 零漂移核对**

```bash
pnpm test 2>&1 | grep -E "eval|dry-run" | head -8   # 期望新 2 例绿 + 既有全绿
node scripts/eval-run.mjs --dry-run                  # 期望：全任务矩阵 + 调用次数 = 6（1 臂×6 任务×1）
```

- [ ] **Step 5: 提交**

```bash
git add scripts/eval-run.mjs src/eval/bench.test.ts
git commit -m "feat(eval): eval-run 多臂消融增补——--variant <目录>:<标签> 可重复（变体内容递归拷入任务临时工作区）/--replicate 臂内重复/--dry-run 零 token 矩阵预览（wiring 可测接缝）/多臂对照汇总表+arms 形态报告；单臂缺省输出逐字节零漂移；wiring 断言 2 例挂 bench.test（spec 2026-12-14-vendor-neutral-agent-rules P2 Task2）"
```

---

### Task 3: 首次真实双臂消融实跑（spec §4.4 验收）

**Files:**
- Modify: `docs/REVIEW-PROTOCOL.md`（「三、首次实跑记录」回填）

**Interfaces:**
- Consumes: Task 2 的多臂 CLI；本机已配 providers（glm-5.3-flash 先例）
- Produces: eval-results/ 双臂 JSON 报告（真金 token 手动门）+ 协议文档回填

- [ ] **Step 1: 预注册门槛（写进实跑记录草稿，先于任何跑）**

门槛（机器校验目的=证明消融机器正确与方向可观测，非规则价值结论）：「两臂 T1-create 完成率均 100%，且带 AGENTS.md 臂 tokens 相对基线涨幅记录如实；任一臂完成率 <100% 即记 inconclusive 并如实落档」。

- [ ] **Step 2: 实跑**

```bash
node scripts/eval-run.mjs --only T1-create --replicate 2 --variant .:with-agents-md --timeout 600
```

（变体目录=仓库根 `.`：其 AGENTS.md 即当前 192 行指令文件——「带 AGENTS.md」臂；基线臂=无 AGENTS.md 空工作区。真金 token：4 次小任务调用。）

- [ ] **Step 3: 回填 + 提交**

按实跑输出回填 REVIEW-PROTOCOL「三、首次实跑记录」（日期/臂/每 cell 结果/对照表/判定）；变体 JSON 报告已在 eval-results/（gitignore 不入库——记录内嵌关键数值即可）。

```bash
pnpm build
git add docs/REVIEW-PROTOCOL.md
git commit -m "docs(review): 首次双臂消融实跑记录回填——T1-create×2replicate×2 臂（基线空工作区 vs 带 192 行 AGENTS.md）；预注册门槛在案、判定= machinery 实证（spec §4.4 验收 3 闭环；规则价值结论归扩任务集另批）"
```

---

## 验收对照（spec §4.4 → 任务）

| spec 验收项 | 任务 |
|---|---|
| 1. 首次实跑在档（双臂 replicate + 预注册门槛 + 判定） | Task 3 |
| 2. eval-run 缺省路径回归零漂移 | Task 2 Step 4（单臂形态逐字节不变锚） |
