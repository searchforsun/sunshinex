/** 工具输出截断配置解析单点（settings 语义键 toolOutputLimit / toolOutputPreview）：
 *  阈值作用于模型观察行与工具出口归档，GUI 同源消费同一观察串；非法值 fail-fast 带槽名。 */
import { currentSettingsEnv } from './settings';
import { TOOL_OUTPUT_LIMIT_DEFAULT, TOOL_OUTPUT_PREVIEW_DEFAULT } from './tool-output-limits';

function positiveInt(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid ${key}: ${raw} (expect positive integer)`);
  }
  return n;
}

/** 单次工具输出字符上限（缺省 30,000）：超出时截断为预览并将全文落盘 */
export function toolOutputLimit(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveInt(env, 'SUNSHINEX_TOOL_OUTPUT_LIMIT', TOOL_OUTPUT_LIMIT_DEFAULT);
}

/** 截断时保留在上下文中的预览字符数（缺省 6,000）；消费点（归档截断）按上限钳制 */
export function toolOutputPreview(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveInt(env, 'SUNSHINEX_TOOL_OUTPUT_PREVIEW', TOOL_OUTPUT_PREVIEW_DEFAULT);
}
