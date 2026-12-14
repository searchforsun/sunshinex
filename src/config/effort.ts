/** 思考强度（effort）配置值域原语叶（Q 方向收敛：config/providers、config/channels-schema、
 *  model/effort 同消费；仅 type-only 引用 src/types.ts，消除 config↔model 反向依赖）。 */
import type { ReasoningEffort } from '../types';

/** 思考强度（OpenAI 兼容 reasoning_effort 请求参数）：请求级字段、不进提示词，前缀缓存零影响；类型本体登记 src/types.ts */
export const EFFORT_ORDER: readonly ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** 解析思考强度档位：大小写不敏感；非法/空值回 undefined（配置缺省态，不生效） */
export function parseEffort(v: string | undefined | null): ReasoningEffort | undefined {
  const t = (v ?? '').trim().toLowerCase() as ReasoningEffort;
  return (EFFORT_ORDER as readonly string[]).includes(t) ? t : undefined;
}
