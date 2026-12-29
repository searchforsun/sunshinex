# 对抗评审与盲测消融协议（REVIEW-PROTOCOL）

> 高风险变更与规则/提示词改动的两条实证协议；任何 agent 按需读取执行。
> 判断性纪律的锚点见 AGENTS.md §9 与 `docs/agents/RULE-ANCHORS.md`（对抗评审须复现命令、能机检不写 prose）。

## 一、对抗评审协议（interrogate）

- **范围**：默认=当前分支相对其基线的分支 diff；用户点名则按点名。
- **对抗者**：隔离 worktree 各自尝试破坏（每对抗者独立 worktree，互不可见）。
- **发现四要件**（缺一即弃）：标题 / 精确复现命令 / 实际输出 / 意图要求的正确输出。
- **丢弃面**：跑不出复现的担忧、风格/命名/结构挑刺、需要未来变更才成立的风险——一律不入报告。
- **「无发现」是合法结果**，不得为凑数软化要件。
- **同根因合并**后再报；每发现附发现它的对抗者。

## 二、盲测消融协议（ablation）

适用：AGENTS.md 规则行、系统提示词、技能正文等「进模型上下文文本」的增删改。

1. **变体准备**：变体目录携带替换版 `AGENTS.md`（或相应产物）；命名脱敏（项目形命名，目录名禁 eval/test/ablation 字样）——禁用字样约束候选可见面（目录名会进入候选上下文时）；本仓工具面的 prepared 目录落在 gitignore 审计域（如 `eval-results/`），不进候选上下文。
2. **预注册**：跑前写死判定门槛（写入本次实跑记录），例：「变体完成率 ≥ 基线 且 tokens 涨幅 ≤ 50%」；跑完不改。正式实跑建议先将带占位结果的记录 draft 入库，跑后第二次提交回填。
3. **跑**：`node scripts/eval-run.mjs [--only <id>] --replicate <k> --variant <变体目录>:<标签>`（不带 `--variant` 即基线臂；`--dry-run` 先看矩阵预览成本）。
4. **实读审计**（防自报）：缺省形态（`eval-run` 一次性 spawn）任务临时区一次性即焚、无 daemon 日志——变体在场由三件承载：脚本侧权威验盘（`task.verify` 读盘判定，不信任模型自报）+ 两臂 tokens 系统性差值 + 落档 JSON（`eval-results/`）；任务临时区残留/daemon 日志实读是 daemon 常驻形态的审计路径；§三 首次实跑即此缺省形态的示范记录。报告含每 cell (任务,臂,replicate) 的完成率/干预数/tokens。
5. **判定**：按预注册门槛输出 promote / trim / reject 三值结论；门槛未达即 trim/reject，不事后解释。
6. **先例口径**：k≥2 replicate 报离散度；单任务小样本结论只证「机器与方向」，规则价值结论需扩任务集另批。

## 三、首次实跑记录

- **日期**：2026-12-17
- **任务集**：T1-create 单任务（单文件创建）× 2 replicate × 2 臂 = 4 次真实模型调用（每 cell 超时 600s）
- **臂**：`baseline` = 空临时工作区（无 AGENTS.md）；`with-agents-md` = 按 §二.1 变体准备——变体目录仅携带仓库根 AGENTS.md（192 行，2026-12-17 时点），fixtures 后递归拷入任务临时工作区
- **命令**：`node scripts/eval-run.mjs --only T1-create --replicate 2 --variant eval-results/variant-with-agents-md:with-agents-md --timeout 600`
- **预注册门槛（跑前写死，跑完不改）**：「两臂 T1-create 完成率均 100%，且带 AGENTS.md 臂 tokens 相对基线涨幅记录如实；任一臂完成率 <100% 即记 inconclusive 并如实落档」（机器校验目的 = 证明消融机器正确与方向可观测，非规则价值结论；按 §二.6 单任务小样本只证「机器与方向」）
- **结果**（4/4，100%）——每 cell 完成/tokens/时长/干预（a=approvals，q=asks）/工具调用：
  - baseline：r1 PASS 41543 tok · 7.9s · a=1 · 工具 1(ok)；r2 PASS 41539 tok · 5.7s · a=1 · 工具 1(ok)——臂计 2/2 · 83082 tok · 13.6s
  - with-agents-md：r1 PASS 54737 tok · 10.9s · a=1 · 工具 1(ok)；r2 PASS 82131 tok · 8.2s · a=2 · 工具 2(ok)——臂计 2/2 · 136868 tok · 19.0s
  - 对照表（T1-create）：baseline 2/2 · 83082 tok · a=2/q=0 ｜ with-agents-md 2/2 · 136868 tok · a=3/q=0；全臂合计 219950 tok · 工具 5 次全 ok · 总时长 32.6s
  - tokens 涨幅（带 AGENTS.md 臂 vs 基线，如实记录）：臂计 +64.7%（+53786）；逐 replicate r1 +31.7%、r2 +97.7%
  - 报告 JSON：`eval-results/eval-2026-12-16T17-17-37.json`（UTC 时间戳命名；gitignore 不入库，关键数值已内嵌本记录）
- **判定**：**门槛达成**——两臂完成率均 100%，带 AGENTS.md 臂 tokens 涨幅已如实落档（+64.7%），inconclusive 条款未触发。按 §二.6 单任务小样本口径，本次实跑只证「消融机器正确与方向可观测」（AGENTS.md 在场 → tokens 系统性上升），规则价值结论归扩任务集另批。实读审计注记：一次性 spawn 无 daemon 日志、任务临时目录用后即清零残留——变体文件在场由脚本侧权威验盘（`task.verify` 读盘核 `greeting.txt` 内容）与 tokens 系统性差值承载，直接残留审计缺口如实标注
