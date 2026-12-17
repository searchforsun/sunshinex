# 遗留问题清偿计划（P0–P3 backlog 收尾批）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox syntax. 判据与范围均来自前四期的终审 backlog 裁定（本计划是执行载体，不引入新裁定面）。

**Goal:** 清偿四期遗留：①serve `--port 0` 恢复 + runner 注入记录；②arch-check 增强三项（Q 目录级互引 pairwise / cli→tui 夹具 + `import()` 进 IMPORT_RE / §15 登记册完整性测试）；③userConfigDir env 缝；④**热文件裁定史批**（71 文件/1397 宽口径行——并行 WIP 已落库，缓议条件解除）；⑤entity-chips 驱动器落地。**不执行**：规则价值消融扩任务集（需扩任务集设计+真金 token——单独批次另行规划）。

**Architecture:** 小项（①②③）一个批处理任务顺序落；热文件批沿用 P3 判据与宽口径（重跑热冷分类确认工作树净）；entity-chips 按 P1 记录的四步流程落地。

**Tech Stack:** 既有栈零新增。

**Spec:** `docs/superpowers/specs/2026-12-14-vendor-neutral-agent-rules-design.md` §5.1（热批）+ 各终审 backlog 裁定（小项）

## Global Constraints

- 小项批缺省行为零漂移：serve --port 0 属**恢复既有裁定形态**（AGENTS.md §2 原表述），非新行为；未传 --port 时行为不变
- userConfigDir 缝 = env-only（`SUNSHINEX_USER_CONFIG_DIR`，照 `SUNSHINEX_DATA_DIR` 先例不进语义键表）；env 未设 = 原路径逐字节不变；只加缝+测试，gui-verify lib 不动（HOME 钉扎已覆盖其需求）
- arch-check 增强：每条新守卫配「换回旧写法即红」夹具；FP 调查先行（pairwise 全仓跑一遍零命中才落）
- 热文件批沿用 P3 判据全セット（宽口径+块注释续行+豁免登记+uncertain→keep）；开工前重跑工作树净核验
- entity-chips：只驱 skill-chip 路径（弱门控如实标注）；读源定锚；不碰产品代码
- 提交前 `pnpm build`；中文 conventional 提交

---

### Task 1: 小项批（B2 --port 0 恢复 / B3 pairwise / B4 §15 完整性测试 / B5 夹具+import() / B7 注入记录 / B1 userConfigDir 缝）

**Files:**
- Modify: `src/cli/commands/serve.ts`（恢复 --port 0=临时端口，回执报实际端口）、`AGENTS.md` §2 联调措辞回归、`docs/RELEASE-DEPLOY.md` 联调段同步、`scripts/gui-verify/lib.mjs`（--port 0 语义恢复后 reserveFreePort 规避层退场改直传）、`docs/TECH-DEBT.md`（Q 行 pairwise 脚本化注）、`src/config/env.ts`（userConfigDir 缝）
- Modify: `scripts/arch-check.mjs` + `src/arch-check.test.ts`（R1 pairwise + import() + cli→tui 夹具）
- Modify: `src/eval/bench.test.ts`? 否——§15 完整性测试落 `src/arch-check.test.ts` 或新 `src/anchor-registry.test.ts`
- Modify: `scripts/gui-verify/lib.mjs`（B7 WEBSEARCH_ENDPOINT/BING 注入记录一行）

- [ ] **Step 1: B3 FP 调查先行**——pairwise 检测（src 下目录对 A→B 与 B→A 并存，无模块级环亦算）在全仓试跑，确认真零命中（TECH-DEBT 批七已收敛）再落规则；有命中则逐条核（真边→报；误报→收窄判据）
- [ ] **Step 2: B5**——IMPORT_RE 增 `import\(\s*['\"](\.\.?\/[^'\"]+)['\"]` 形态；补 cli→tui 方向专属夹具
- [ ] **Step 3: B4**——新测试：解析 AGENTS.md §15 豁免登记行的 6 处文件清单，断言与全仓 `arch-check-allow(R1)` 源标注一一对应（登记册防腐锚，终审建议 2）
- [ ] **Step 4: B2**——serve.ts 端口解析恢复 0（listen(0)，回执已报实际端口）；`serve.ts:10` 注释与 AGENTS.md §2/RELEASE-DEPLOY 联调段措辞回归「--port=0 临时」；gui-verify lib.mjs 的 reserveFreePort 规避层改为直传 0（保留回执解析）；回归形态测试（spawn serve --port 0 → 回执含实际端口 → 杀）
- [ ] **Step 5: B1**——env.ts `userConfigDir()` 首读 `SUNSHINEX_USER_CONFIG_DIR`（照 homeDir() 读 HOME 同款形态）；单测（注入→派生路径变；未注入→原路径）；不进语义键表（env-only，头注登记对齐 DATA_DIR 先例）
- [ ] **Step 6: B7**——gui-verify lib.mjs env 注释补一行：「SUNSHINEX_WEBSEARCH_ENDPOINT / SUNSHINEX_BING_API_KEY 为 runner 主动注入面（非意外继承），未剥离——前者重定向搜索流量、后者休眠至 websearch 工具被真回合触发」
- [ ] **Step 7: 全门**——`pnpm build && pnpm test && pnpm selfcheck && node scripts/arch-check.mjs`；AGENTS.md 门 ≤210/≤33,000
- [ ] **Step 8: 提交**（一笔，message 概六项）

---

### Task 2: 热文件裁定史批（71 文件 / 1397 宽口径行）

**Files:** Task 1 调查（P3 workspace 已删——重建热清单：终检报告口径 71 文件；重跑分类核工作树净）

- [ ] **Step 1: 重验**——工作树净 + 71 文件清单重导（裸日期 grep 排除豁免 41 行所在位）
- [ ] **Step 2–4: 按簇三片执行**（P3 同判据全套：宽口径+块注释续行+豁免登记+uncertain→keep+逐片独立提交+全量门禁）：
  - 片 A：serve/daemon.ts(112)+serve/session.ts(100)+session-handlers+journal(42) 簇
  - 片 B：harness/index(70)+security+context+其余 src 热文件
  - 片 C：gui/src 热文件（connection-types 63/connection-api 60/Chat 52/ChannelsPane 42 等）——**编辑时二次核验工作树净**（并行线若复活即停片报告）
- [ ] **Step 5: 终检**——裸日期 grep 全仓 = 豁免 41+2 代码字面量类 + 新豁免（如有）；全门绿

---

### Task 3: entity-chips 驱动器落地（P1 缓议项）

- [ ] **Step 1**: 读 `gui/src` entity-ref/skill-cmd 面定锚（P1 报告记录的弱门控：需非空工作区做 @file chips；skill-chip 路径可驱）
- [ ] **Step 2**: 写 `scripts/gui-verify/features/chat-entity-chips.mjs`（驱动：建会话→@ 引用→芯片断言→shot；弱门控如实标注于 description）
- [ ] **Step 3**: 实跑证据链（up→doctor→drive→down）+ 更新 docs/verify-gui/features/chat-entity-chips.md（门控记录改「已落地」）+ VERIFY-GUI 索引行同步
- [ ] **Step 4: 提交**

---

### Task 4: 全量验收 + 收尾

- [ ] **Step 1**: 全门（build/test/selfcheck/arch-check/gui typecheck）
- [ ] **Step 2**: backlog 清点汇报（已清/未清及原因）
- [ ] **Step 3**: 终审（subagent）→ 收尾

---

## 不执行（另行规划）

- **规则价值消融扩任务集**：需扩任务集设计（现 6 任务偏短，§二.6 限制只证机器与方向）+ 真金 token 预算——建议单独批次规划后再跑
