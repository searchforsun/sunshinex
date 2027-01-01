import { msg, noticeKeyResolvable, renderNoticeText } from '../i18n';
import type { KernelEntry } from '../session/entry';
import type { I18nSidecar } from '../types';

/** 斜杠命令内联条目（daemon/Reactor 压缩等以 tool 名 `/xxx` 落内核条）：TUI 侧统一按系统提示呈现，
 *  不按普通工具行渲染。判据与 GUI `isCommandEntry` 同源。 */
export function isCommandToolEntry(e: KernelEntry): boolean {
  return e.kind === 'tool' && typeof e.name === 'string' && e.name.startsWith('/');
}

// 三面共用 sidecar 通道（P3 Task1）：noticeKeyResolvable(i18n) 显式判定命中 → renderNoticeText 出词库值
// （渲染器解析序单点）；否则 /compact 迷你映射兜底、其余原样（零行为变化，旧档兼容面）。

/** 命令执行中文案（静态转录/子智能体面板用完整短语） */
export function commandRunningText(name: string, i18n?: I18nSidecar): string {
  const bare = name.replace(/^\//, '');
  if (noticeKeyResolvable(i18n)) return renderNoticeText(bare, i18n);
  return name === '/compact' ? msg('notice.compact.running') : bare;
}

/** 活动行短语（Spinner 按首空格切动词，命令词保持无空格短标签） */
export function commandActivityLabel(name: string, i18n?: I18nSidecar): string {
  const bare = name.replace(/^\//, '');
  if (noticeKeyResolvable(i18n)) return renderNoticeText(bare, i18n);
  return name === '/compact' ? msg('notice.compact.activity') : bare;
}

/** 命令结果回执本地化（daemon 恒英文单语落档，TUI 展示层映射双语；仅 /compact 有固定模式）。
 *  无旁车旧事件：regex 捕获参数后查词库（与 sidecar 通道同库同值）；其余原样透传。
 *  /compact 臂=sidecar 缺席的既有固定模板回执参数重捕获（闭集模板，非 legacy 翻译表）——P5「无历史翻译重建」边界的登记例外，随旧档存续。 */
export function localizeCommandResultText(name: string, text: string, ok: boolean, i18n?: I18nSidecar): string {
  if (noticeKeyResolvable(i18n)) return renderNoticeText(text, i18n);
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
