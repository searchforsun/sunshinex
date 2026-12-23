import { t } from '../i18n';
import type { KernelEntry } from '../session/entry';

/** 斜杠命令内联条目（daemon/Reactor 压缩等以 tool 名 `/xxx` 落内核条）：TUI 侧统一按系统提示呈现，
 *  不按普通工具行渲染。判据与 GUI `isCommandEntry` 同源。 */
export function isCommandToolEntry(e: KernelEntry): boolean {
  return e.kind === 'tool' && typeof e.name === 'string' && e.name.startsWith('/');
}

/** 命令执行中文案（静态转录/子智能体面板用完整短语） */
export function commandRunningText(name: string): string {
  if (name === '/compact') return t('Compacting context', '上下文压缩中');
  return name.replace(/^\//, '');
}

/** 活动行短语（Spinner 按首空格切动词，命令词保持无空格短标签） */
export function commandActivityLabel(name: string): string {
  if (name === '/compact') return t('Compacting', '压缩中');
  return name.replace(/^\//, '');
}

/** 命令结果回执本地化（daemon 恒英文单语落档，TUI 展示层映射双语；仅 /compact 有固定模式） */
export function localizeCommandResultText(name: string, text: string, ok: boolean): string {
  if (name === '/compact') {
    if (!ok) return t(`Context compaction failed: ${text}`, `上下文压缩失败：${text}`);
    const m = /^Context compacted \(ctx (\d+) → (\d+) tokens\)$/.exec(text);
    if (m !== null) {
      const before = m[1]!;
      const after = m[2]!;
      return t(`Context compacted (ctx ${before} → ${after} tokens)`, `上下文已压缩（水位 ${before} → ${after} tokens）`);
    }
  }
  return text;
}

/** 结果文案是否携带压缩回执特征（子面板结果事件不带工具名时的归属判据） */
export function looksLikeCompactResult(text: string): boolean {
  return /^Context compacted \(ctx \d+ → \d+ tokens\)$/.test(text) || /^Context compaction failed:/.test(text);
}
