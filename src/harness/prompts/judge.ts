import type { ChatTool } from '../../types';

/**
 * 判据裁决 prompt 模板：准则描述 + goal + 执行证据 → submit_verdict 三值出牌。
 * 动态占位符：{{GOAL}} / {{AGENT_REPLY}} / {{CRITERION_ID}} / {{CRITERION_DESC}}。
 */
const JUDGE_PROMPT_LINES = [
  'You are the acceptance judge. Goal: {{GOAL}}',
  'Execution reply (evidence): {{AGENT_REPLY}}',
  'Acceptance criterion {{CRITERION_ID}}: {{CRITERION_DESC}}',
  'Call submit_verdict exactly once with your verdict.',
];

/** 判据 prompt（恒英文单语；批三 Judge 证据接缝,spec 2026-12-14-dynamic-prompt-slots §6）：
 *  evidence 在场（非空白）时在 reply 行与准则行之间插一节 `Objective execution evidence
 *  (system-derived):`（本轮 exec 命令与关键输出摘要,Reactor 步记录确定性派生,调用方派生）；
 *  缺席/空白=不插节,输出与既有四行逐字节相同（两态快照锚）。 */
export function buildJudgePrompt(criterion: { id: string; desc: string }, goal: string, agentReply: string, evidence?: string): string {
  const ev = evidence?.trim() ?? '';
  const lines = [
    JUDGE_PROMPT_LINES[0].replace('{{GOAL}}', goal),
    JUDGE_PROMPT_LINES[1].replace('{{AGENT_REPLY}}', agentReply),
    ...(ev !== '' ? ['Objective execution evidence (system-derived):', ev] : []),
    JUDGE_PROMPT_LINES[2].replace('{{CRITERION_ID}}', criterion.id).replace('{{CRITERION_DESC}}', criterion.desc),
    JUDGE_PROMPT_LINES[3],
  ];
  return lines.join('\n');
}

/** 判据 tools 面：submit_verdict 单点——三值裁决经 parameters enum 强约束 */
export const JUDGE_TOOLS: ChatTool[] = [
  {
    type: 'function',
    function: {
      name: 'submit_verdict',
      description: 'Submit the acceptance verdict for the criterion under evaluation',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['passed', 'verdict', 'evidence'],
        properties: {
          passed: { type: 'boolean', description: 'whether the criterion is satisfied' },
          verdict: { type: 'string', enum: ['met', 'not-yet', 'impossible'], description: 'met=satisfied; not-yet=fixable, keep looping; impossible=unsatisfiable, terminate' },
          evidence: { type: ['string', 'null'], description: 'evidence from the execution reply backing the verdict' },
        },
      },
    },
  },
];
