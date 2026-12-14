/** 思考强度（effort）档位原语：档序与解析下沉 config/effort 单点（消除 config↔model 反向依赖），
 *  本件保留模型适配面降级序列与不支持探测，原路径再导出保既有消费方零改动 */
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

/** 端点不支持 reasoning_effort 参数的识别：仅 400/422 且错误消息指向该参数；网络/鉴权/限流/服务端错误不降级、照常抛出 */
export function isUnsupportedEffortError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : '';
  const m = /OpenAI request failed: (\d{3})/.exec(msg);
  if (!m) return false;
  const status = Number(m[1]);
  return (status === 400 || status === 422) && /reasoning[_ ]effort/i.test(msg);
}
