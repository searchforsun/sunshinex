import { render } from './shared';

/** learned 提炼固定标记（测试桩据此区分提炼调用与主链调用——对齐 'handoff summary' 先例）；单点在此、learned-extract 原位再导出 */
export const LEARNED_EXTRACTION_MARKER = 'learned-extraction';

export interface LearnedExtractionInput {
  goal: string;
  reply: string;
  outcome: 'done' | 'failed' | 'stopped';
  digest: string;
  /** G14.81 跨轮合成上下文：此前各轮目标与结局（旧→新，不含当前轮） */
  recent: Array<{ goal: string; outcome: string }>;
  /** 已沉淀技能名（去重/合并判断用） */
  existing: string[];
  /** 沉淀策略正文（learned-distill 槽 call-time 解析产物）：必填（缺省必须显式）——本函数不做缺省回落
   *  （避免反向依赖 registry 引环——compaction/memory 槽同款纪律）。 */
  strategyBody: string;
}

/**
 * learned 技能提炼 prompt 壳肉分离（spec 2026-12-14-dynamic-prompt-slots Task 15：协议外壳恒内置，
 * 策略正文=learned-distill 槽 call-time 解析注入——协调器恒传 resolvePromptSlot 解析产物，本模块
 * 不反向依赖 registry）。三段=原模板行数组划分，含**裁定披露的双行重排**（取舍 (b)）：原模板策略行
 * 非连段——章节结构行/pitfall 行位于出牌契约之后（原位 31/32），为让 spec §1/§2 槽面「沉淀价值门控
 * 与章节结构」整体可覆写，两行按 Task 14 整理帽行先例披露重排入门控块之后（原措辞原序、零增删行
 * 零改写）；PROCEDURAL 行留 before 壳（程序性定义=协议身份面）。builtin 输出与拆分前的唯一差异=
 * 两行位于门控块末行之后（其余 42 行原位原序）——golden 按改后基线钉死 + 拆分前句集顺序不敏感
 * 全员在场断言（learned-extract.test.ts）。
 * 'learned-extraction' 为固定标记：测试桩据此区分提炼调用与主链调用——对齐 'handoff summary' 先例。
 * 动态占位符：{{MARKER}} / {{OUTCOME}} / {{GOAL}} / {{REPLY}} / {{DIGEST}} / {{RECENT}} / {{EXISTING}}。
 */
/** 协议外壳·前段（before）：身份行 + 程序性内存定义行（留壳——原位不在门控块连段内，不可覆写） */
const LEARNED_PROMPT_BEFORE = [
  'You are distilling a reusable skill ({{MARKER}}) from finished engineering work.',
  'A skill is PROCEDURAL memory: instructions for repeating a non-obvious class of task correctly.',
  '',
].join('\n');

/** 内置策略正文（defaultStrategy）：VALUE GATE 价值门控块 + 章节结构行 + pitfall 行（取舍 (b) 披露
 *  重排：后两行原位于出牌契约之后，按原措辞原序移入门控块末行之后——spec §1/§2「沉淀价值门控与
 *  章节结构」槽面整体可覆写）——registry learned-distill.defaultBody 单点回填源，消费面经
 *  resolvePromptSlot 解析后传入（append 叠加/replace 替换时沉淀松紧与章节契约随策略正文走）。 */
export const DEFAULT_LEARNED_STRATEGY = [
  'VALUE GATE (be very strict — most rounds must NOT produce a skill):',
  '- REJECT one-off operations: running a single command, deleting/creating a file, asking a question,',
  '  answering, status replies, introductions, summaries, trivial CRUD — anything a competent engineer',
  '  does without thinking teaches nothing.',
  '- ACCEPT only: a multi-step procedure with non-obvious ordering or caveats, an architectural flow worth',
  '  repeating, a hard-won pitfall with its mechanism, or a decision pattern likely to recur in this project.',
  '- When unsure whether it is reusable, reject.',
  '- You MAY synthesize one skill spanning several of the recent sessions when together they form one coherent procedure.',
  'The body must contain exactly these sections: ## When to Use / ## Procedure / ## Pitfalls / ## Verification.',
  'A pitfall is a generalizable rule plus one clause of why (the mechanism) — no incident narration, no PR or issue numbers, no dates, no quoted chat.',
].join('\n');

/** 协议外壳·尾段（after）：职责划界/去重更新/命名纪律/出牌契约/反注入卫生行 + 数据节（占位符注入区）
 *  ——章节结构行与 pitfall 行已随取舍 (b) 重排入策略正文（spec 槽面），此处不再留壳副本 */
const LEARNED_PROMPT_AFTER = [
  '',
  'RESPONSIBILITY SPLIT (do not double-record):',
  '- Skills = HOW to do things (procedures). Facts, events, user preferences, what happened — those belong to',
  '  episodic memory (a separate channel); never encode them as a skill.',
  '',
  'DEDUP / UPDATE (avoid skill-library pollution at the source):',
  '- Check ALREADY-LEARNED SKILLS first. If one covers the same ground, set "action":"update" with that exact id',
  '  and a MERGED body (keep still-valid points, fold in the new lesson) — never a near-duplicate.',
  '- Only truly new ground gets "action":"create". The create name must NOT equal or nearly equal any existing id:',
  '  name collisions are folded into the existing skill (in-place update) by the harness — a -2 style copy never exists.',
  '',
  'NAMING (mandatory for create; id decides the target for update):',
  '- name = short English kebab-case reflecting the BUSINESS capability or lesson, e.g. "auth-login-strategy".',
  '- MUST contain letters and be at least 3 characters; NEVER generic ("learned", "task", "session"), never bare',
  '  numbers, never non-English words. A failing name is rejected by the harness and retried with the error attached.',
  '',
  'Output strict JSON only, no prose:',
  '  accept:   {"action":"create","skill":{"name":"kebab-case-name","description":"at most 60 chars","body":"markdown"}}',
  '  update:   {"action":"update","id":"existing-skill-id","skill":{"name":"...","description":"...","body":"..."}}',
  '  reject:   {"action":"skip"}',
  'Do not restate what AGENTS.md or the always-loaded context already covers.',
  '',
  'Session outcome: {{OUTCOME}}',
  'Goal: {{GOAL}}',
  'Final reply: {{REPLY}}',
  'Step digest:',
  '{{DIGEST}}',
  '',
  'Recent sessions (older → newer, for cross-round synthesis):',
  '{{RECENT}}',
  'Already-learned skills (id list — update target must be one of these): {{EXISTING}}',
].join('\n');

/** 提炼 prompt（恒英文单语） */
export function buildLearnedExtractionPrompt(input: LearnedExtractionInput): string {
  return render([LEARNED_PROMPT_BEFORE, input.strategyBody, LEARNED_PROMPT_AFTER].join('\n'), {
    MARKER: LEARNED_EXTRACTION_MARKER,
    OUTCOME: input.outcome,
    GOAL: input.goal,
    REPLY: input.reply,
    DIGEST: input.digest,
    RECENT: input.recent.length > 0 ? input.recent.map((r2) => `- (${r2.outcome}) ${r2.goal}`).join('\n') : '(none)',
    EXISTING: input.existing.length > 0 ? input.existing.join(', ') : '(none)',
  });
}

/** 提炼 tools 面：submit_refined_skill 结构化出牌（G14.92 三态 create/update/skip） */
export const LEARNED_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'submit_refined_skill',
      description: 'Submit the distillation verdict: create a new skill, update an existing one, or skip',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['create', 'update', 'skip'], description: 'create=new skill, update=merge into existing id, skip=nothing reusable' },
          id: { type: 'string', description: 'existing skill id to update (required when action=update, must be one of ALREADY-LEARNED SKILLS)' },
          skill: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'description', 'body'],
            properties: {
              name: { type: 'string', description: 'short English kebab-case name reflecting the business capability; must contain letters, never generic like learned/task/numbers' },
              description: { type: 'string', description: 'what it does, at most 60 chars' },
              body: { type: 'string', description: 'markdown with ## When to Use / ## Procedure / ## Pitfalls / ## Verification sections' },
            },
          },
        },
      },
    },
  },
];
