/** 目标名称程序性生成（2026-12-28 用户裁定「调整和新的目标发出时程序性调用直接生成目标名称」，
 *  参考会话标题生成的程序性小调用形态——无 tools 协议、纯文本出牌）：
 *  新 goal 提交/调整目标发出时后台小 chat 调用蒸馏一行短名——显示链（目标卡标题/顶栏 tab/goal 气泡）
 *  优先显示名称，缺失/失败回退原文；提示词恒英文（进模型上下文），名称随用户语言。 */

const GOAL_NAME_PROMPT_LINES = [
  'Distill the user request below into a short goal name: one line, at most 60 characters, same language as the request.',
  'Reply with the name only — no quotes, no explanation, no trailing punctuation.',
  'User request:',
];

/** 名称生成提示词：原文尾部拼接（原文按用户语言原样保留——模型产出不译纪律） */
export function buildGoalNamePrompt(raw: string): string {
  return [...GOAL_NAME_PROMPT_LINES, raw].join('\n');
}
