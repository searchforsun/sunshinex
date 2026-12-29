import type { ModelAdapter } from '../model/adapter';
import { buildGoalNamePrompt } from '../harness/prompts/goal-distill';

/** 目标名称程序性生成（2026-12-28 用户裁定「调整和新的目标发出时程序性调用直接生成目标名称」，
 *  参考会话标题生成的程序性小调用形态——无 tools 协议、纯文本出牌、后台异步不阻断执行）：
 *  小 chat 调用把原始请求蒸馏成一行短名——显示链（目标卡标题/顶栏 tab/goal 气泡）优先显示，
 *  缺失回退原文；调用失败/空出牌/与原文同文返回 null（fail-bounded）。 */

/** 名称出牌清洗：剥引号/取首行/截 15 字帽（2026-12-28 用户裁定「目标名称小于 15 汉字」） */
function cleanGoalName(content: string): string {
  const first = content.split('\n')[0] ?? '';
  const stripped = first.trim().replace(/^["'「『]+/, '').replace(/["'」』]+$/, '').trim();
  return [...stripped].length > 15 ? [...stripped].slice(0, 15).join('') : stripped;
}

/** 程序性名称生成：模型无 chat 面/失败/空出牌/与原文同文 → null（调用方保持原文回退） */
export async function distillGoalNameViaModel(model: ModelAdapter, raw: string): Promise<string | null> {
  const chat = model.chat;
  if (chat === undefined) return null;
  try {
    const res = await chat.call(model, { messages: [{ role: 'user', content: buildGoalNamePrompt(raw) }] });
    const name = cleanGoalName(res.content);
    if (name === '' || name === raw.trim()) return null;
    return name;
  } catch {
    return null;
  }
}
