import type { ChatTool } from '../../types';

/** 目标提炼（/goal 显示口径 2026-12-28 用户裁定「显示提取后的目标,不要显示原文」）：
 *  goal 循环首节点前置一次独立小调用（judge 同款 chat 桩形态），把用户原始请求提炼成
 *  结构化正式目标——submit_distilled_goal 工具协议强约束（enum/free 文本经 schema 收口），
 *  解析失败按原文回退（fail-bounded,不阻断循环）。提示词恒英文（进模型上下文）。 */

const DISTILL_PROMPT_LINES = [
  'Distill the user request below into a formal, self-contained goal statement for an autonomous execution loop.',
  'Rules: keep every concrete requirement and constraint; drop conversational filler; if the user already stated acceptance criteria, keep them verbatim; write the goal in the same language as the user request.',
  'Then submit the distilled goal via the submit_distilled_goal tool. If acceptance criteria can be enumerated, list them as short id=description pairs.',
  'User request:',
];

/** 提炼提示词：原文尾部拼接（提示词恒英文骨架 + 原文按用户语言原样保留——模型产出不译纪律） */
export function buildGoalDistillPrompt(rawGoal: string): string {
  return [...DISTILL_PROMPT_LINES, rawGoal].join('\n');
}

/** 提炼 tools 面：submit_distilled_goal 单点——goal/criteria 经 parameters schema 强约束 */
export const GOAL_DISTILL_TOOLS: ChatTool[] = [
  {
    type: 'function',
    function: {
      name: 'submit_distilled_goal',
      description: 'Submit the distilled formal goal distilled from the user request',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['goal', 'criteria'],
        properties: {
          goal: { type: 'string', description: 'the distilled formal goal statement (self-contained, same language as the user request)' },
          criteria: {
            type: ['array', 'null'],
            description: 'acceptance criteria as id=description pairs; null when the request has none',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'desc'],
              properties: {
                id: { type: 'string', description: 'short criterion id, e.g. t1' },
                desc: { type: 'string', description: 'criterion description' },
              },
            },
          },
        },
      },
    },
  },
];

/** 提炼产物形态（节点解析面）：criteria=判据基线（check 节点输入清单面直用） */
export interface DistilledGoal {
  goal: string;
  criteria: Array<{ id: string; desc: string }> | null;
}
