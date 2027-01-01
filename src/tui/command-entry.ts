import { msg, renderNoticeText } from '../i18n';
import type { KernelEntry } from '../session/entry';
import type { I18nSidecar } from '../types';

/** 斜杠命令内联条目（daemon/Reactor 压缩等以 tool 名 `/xxx` 落内核条）：TUI 侧统一按系统提示呈现，
 *  不按普通工具行渲染。判据与 GUI `isCommandEntry` 同源。 */
export function isCommandToolEntry(e: KernelEntry): boolean {
  return e.kind === 'tool' && typeof e.name === 'string' && e.name.startsWith('/');
}

// 三面共用 sidecar 通道（P3 Task1）：条目 i18n 旁车在场且 key 已登记词库 → renderNoticeText 出词库值
// （渲染器解析序单点）；无旁车/key 未登记 → /compact 迷你映射兜底，其余原样（零行为变化，旧档兼容面）。

/** 命令执行中文案（静态转录/子智能体面板用完整短语） */
export function commandRunningText(name: string, i18n?: I18nSidecar): string {
  const bare = name.replace(/^\//, '');
  const out = renderNoticeText(bare, i18n);
  if (out !== bare) return out;
  return name === '/compact' ? msg('notice.compact.running') : bare;
}

/** 活动行短语（Spinner 按首空格切动词，命令词保持无空格短标签） */
export function commandActivityLabel(name: string, i18n?: I18nSidecar): string {
  const bare = name.replace(/^\//, '');
  const out = renderNoticeText(bare, i18n);
  if (out !== bare) return out;
  return name === '/compact' ? msg('notice.compact.activity') : bare;
}

/** 命令结果回执本地化（daemon 恒英文单语落档，TUI 展示层映射双语；仅 /compact 有固定模式）。
 *  无旁车旧事件：regex 捕获参数后查词库（与 sidecar 通道同库同值）；其余原样透传。 */
export function localizeCommandResultText(name: string, text: string, ok: boolean, i18n?: I18nSidecar): string {
  const out = renderNoticeText(text, i18n);
  if (out !== text) return out;
  if (name === '/compact') {
    if (!ok) return msg('notice.compact.failed', { text });
    const m = /^Context compacted \(ctx (\d+) → (\d+) tokens\)$/.exec(text);
    if (m !== null) return msg('notice.compact.done', { before: Number(m[1]), after: Number(m[2]) });
  }
  return text;
}

/** 结果文案是否携带压缩回执特征（子面板结果事件不带工具名时的归属判据） */
export function looksLikeCompactResult(text: string): boolean {
  return /^Context compacted \(ctx \d+ → \d+ tokens\)$/.test(text) || /^Context compaction failed:/.test(text);
}
