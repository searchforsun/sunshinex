/**
 * /init 目标构造器（纯函数）：构造 Claude Code /init 同款的模型驱动分析任务——
 * 模型在主链（Reactor → 工具面）里自行 read/grep 感知代码库并 write 生成/完善 AGENTS.md，
 * 写盘经安全链（manual 模式经 asker 审批）。本模块只产出 goal 文本，不做任何 IO。
 * B-P1 命名空间（spec §9.4）：写法策略层（L4a 大纲口径 / L4b A 档 / L4c B 档 / L5 写法质量）
 * 经 `init-guide` 槽位可覆写（call-time 现读，append 叠加 / replace 替换）；任务锚 / 文件性质 /
 * 探索协议 / 新建完善分支 / 收尾为协议外壳恒由本模块承载。registry 单点引自本文件 DEFAULT
 * （壳肉同源，禁第二处拷贝）。
 */
import * as path from 'path';

/** init-guide 槽内置默认（spec §2 registry 单点回填源）：L4a–L5 策略四行，句文与拆分前逐字节一致 */
export const DEFAULT_INIT_GUIDE_STRATEGY = [
  // L4a 大纲使用口径
  'The outline below is a coverage check, not a format: it lists facts that must not be missing. Headings, order and grouping are yours to decide.',
  // L4b A 档：有证据则必写（5 类）
  'Always cover these five when evidence exists: what the project is (name, one-line purpose, stack and runtime, main subsystems); how to run it (install, build, test, single-test filter, run, static check, release — copyable commands with when to use them); how the code is laid out (meaningful paths and what each is for); how it is structured (layers and dependency direction, module boundaries and seams, data and control flow, invariants that must not break); how to write code here (language and strictness, file responsibility, error handling, shared type registration, dependency admission rules).',
  // L4c B 档：有证据才写（6 类）
  'Add these only when the project actually has them: commit-time gates; packaging and release; environment variables or config files and their precedence; extension points (plugins, skills, workflows) and how they load; platform differences and version floors; prohibitions, unwritable areas, permission limits.',
  // L5 写法与质量
  'Keep it dense: one fact per line, written for whoever works here next; give numbers where they exist and relative paths for locations. Skip general advice such as "write clean code", skip inventories that rot quickly, and leave no placeholders or TODO markers. Aim for 60-120 lines; when evidence is missing, omit rather than pad. Write the whole document in a single write when you are done — never in pieces.',
].join('\n');

/**
 * /init 任务目标组装（壳肉分离，spec §9.4）：外壳 = L1 任务落点 / L2 文件性质 / L3 探索协议 /
 * L6 新建完善分支 / L7 收尾（协议恒由 Harness 承载，不进槽位）；策略体 = init-guide 槽解析产物
 * （builtin = DEFAULT_INIT_GUIDE_STRATEGY，append 叠加 / replace 替换）。builtin 组合与拆分前
 * 七层逐字节一致（golden 锚 agents-init.test.ts）。产出语言由模型按当前项目文档风格自判。
 */
export function agentsInitGoal(root: string, exists: boolean, strategyBody: string): string {
  const p = path.join(root, 'AGENTS.md');
  return [
    // L1 任务与落点
    `Analyze the current codebase and ${exists ? 'refine' : 'generate'} the project convention file AGENTS.md (${p}).`,
    // L2 文件性质（每轮注入，每行都在花 token）
    'Every turn reads this file into the agent context, so each line costs tokens: record long-lived project facts only — never history, plans or progress notes.',
    // L3 探索与证据要求
    'Read the project before writing: dependency and script definitions, entry files, configuration, directory layout, CI setup. Every statement must be traceable to something you actually read; never fabricate modules, commands or conventions that do not exist.',
    strategyBody,
    // L6 新建 / 完善分支
    exists
      ? 'The file already exists: read it in full first, then append only what is missing. Keep every existing line as-is — its headings, wording and order included; do not rewrite it wholesale, and do not delete or reword anything already there. Write the merged result back in one go.'
      : 'The project does not have this file yet: generate it from scratch.',
    // L7 收尾
    'When done, report in one sentence which facts you added.',
  ].join('\n');
}
