# 厂商中立规则层 P3 实施计划（注释裁定史瘦身批次：冷文件先行 + 热文件缓议）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按 spec §5.1 口径清偿代码注释中的日期裁定史——**本轮只清冷文件**（并行会话未触碰），热文件（gui/chat·settings·sidebar 簇等并行在途面）缓议挂账；终态锚 = 全量门禁绿 + 冷文件日期裁定注释行归零（豁免逐条带理由）。

**Architecture:** 逐行判定纪律（唯一判据）+ 目录簇分片批处理（每片一个 subagent、一份判定准则、独立提交）；剪除的信息载体 = git 提交历史（本仓提交信息已详载裁定），不新增台账叙事。**2026-12-17 存量刷新：2119 行 / ~200 文件**（12-14 基线 902 行——并行线两天工作贡献 ~1200 行，集中在 gui chat/settings/sidebar 簇与 serve 热点），故本计划以 Task 1 热冷分类先行划界。

**Tech Stack:** 判定准则 + grep 机械锚 + 全量门禁（build/test/selfcheck）。

**Spec:** `docs/superpowers/specs/2026-12-14-vendor-neutral-agent-rules-design.md` §5.1（P3 立项：902 行基数已过时，本计划以刷新基线执行）

## Global Constraints

- **逐行判定唯一判据**（TECH-DEBT O 类 + spec §5.1）：
  - **留**：机制性 why——「删掉后有人会误改才留」的自解释检验（如「HOME 钉扎即测试条目/伪 apiKey 永不触真实配置」是机制 why）；一个 why 单点承载，多行块收敛为「一句话 why + 边界清单」
  - **剪**：任务史叙事（「G3 / Task 8 / 终审 finding 7 / M2 融合」式编号史）、决策史元数据（「2026-MM-DD 用户裁定 / 二轮裁定」日期戳）、复述逻辑的逐行说明、同一 why 的多点重复
  - **日期戳处理**：剪日期不剪 why——机制 why 保留时去掉日期前缀（判据 grep 是行级日期模式，去掉日期即出计）
  - **裁决权**：判定拿不准时保守留（漏剪可再剪，误剪伤读者）
- **热文件零触碰**：Task 1 判定为热的文件本轮不进任何切片（并行 WIP 零触碰纪律）；热文件清单进缓议挂账
- **豁免清单逐条带理由**：确需保留日期的行（如引用外部 dated spec 的必要上下文）逐条登记
- 每切片独立提交；每片后全量门禁（`pnpm build` 快门 + 片尾全量 `pnpm test`）
- 提交信息 conventional + 中文详述（含每片剪/留统计）

---

### Task 1: 热冷分类与切片清单（机械调查）

**Files:**
- Create: `.superpowers/sdd/2026-12-17-vendor-neutral-p3/slice-plan.md`（工作区文件，不入库）

**Interfaces:**
- Produces: 切片清单（每片文件列表 + 预计行数），Task 2–5 按单派发

- [ ] **Step 1: 逐文件热冷分类**

对每个含裁定史注释的文件跑 `git log -1 --format=%cs -- <file>`：最后触达 ≥ 2026-12-15（并行会话活跃窗口）= 热；更早 = 冷。产出三列清单（文件 / 裁定行数 / 冷热）。

- [ ] **Step 2: 切片**

冷文件按目录簇切 4–5 片（每片 150–400 裁定行量级）：S1 serve/daemon.ts+session-lifecycle+session-handlers+config-handlers 簇、S2 serve/ 其余+channels、S3 harness/ 簇、S4 session/+tui/+根文件、S5 gui/src 冷文件+model/cli/taskboard/delegation/storage/eval。热文件单列缓议清单（文件+行数+热点归属）。

- [ ] **Step 3: 写 slice-plan.md + 提交任务清单报告（不提交代码）**

报告热冷分布统计（冷多少行/文件、热多少行/文件、缓存议清单全文）到 `.superpowers/sdd/2026-12-17-vendor-neutral-p3/task-1-report.md`。

---

### Task 2–5: 四/五片批处理执行（每片一个 subagent、一份提交）

每片派发模板（同一准则，不同文件集）：

**Files:** 该片文件清单（Task 1 产出）

**判定准则（逐行）:** Global Constraints 三条 + 保守裁决权；`docs/TECH-DEBT.md` O 类与本 spec §5.1 为准则原文。

- [ ] **Step 1: 逐行判定并编辑**——读文件全注释块，按判据剪/留/改写；不确定即留
- [ ] **Step 2: 自检**——`pnpm build` 绿 +该片文件 grep 日期裁定行归零（或入豁免清单）+ 目测无机制 why 误剪
- [ ] **Step 3: 提交**（片级 message：范围+剪/留统计）

**每片完成门：** 控制器抽查 3 文件（机制 why 仍在？任务史真剪了？误剪率目测）→ 全片通过后下一片。

---

### Task 6（终检）: 全量验收

- [ ] **Step 1**: `pnpm build && pnpm test && pnpm selfcheck` 全绿
- [ ] **Step 2**: 冷文件日期裁定注释行 grep 归零（豁免清单在案）；热文件缓议清单核对未触碰
- [ ] **Step 3**: 提交终检统计（剪除总行数、留行数、豁免数、热文件缓议数）

---

## 验收对照（spec §5.1 → 任务）

| spec 口径 | 任务 |
|---|---|
| 逐条判定留一行机制 why / 剪任务史决策史 | Task 2–5 判定准则 |
| 冷文件日期裁定注释行归零（豁免逐条带理由） | Task 6 Step 2 |
| 热文件缓议挂账 | Task 1 缓议清单 |
| 全量 test+selfcheck 绿+功能零变化 | Task 6 Step 1 |
