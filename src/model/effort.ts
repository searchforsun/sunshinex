/** 思考强度（effort）档位原语：档序与解析下沉 config/effort 单点（消除 config↔model 反向依赖），
 *  本件保留模型适配面降级序列；不支持档位的端点识别归各 wire profile（wire-profile.ts 契约面），
 *  原路径再导出保既有消费方零改动 */
import type { ReasoningEffort } from '../types';
import { EFFORT_ORDER, parseEffort } from '../config/effort';

export { EFFORT_ORDER, parseEffort };

const EFFORT_LOW_INDEX = EFFORT_ORDER.indexOf('low');

/** effort 降级序列（端点不支持该参数时的逐档回退）：不高于 low 的请求向上逐档试到 max；高于 low 的向下逐档试到 low */
export function buildFallbackSequence(requested: ReasoningEffort): ReasoningEffort[] {
  const idx = EFFORT_ORDER.indexOf(requested);
  if (idx <= EFFORT_LOW_INDEX) return EFFORT_ORDER.slice(idx);
  return EFFORT_ORDER.slice(EFFORT_LOW_INDEX, idx + 1).reverse();
}
