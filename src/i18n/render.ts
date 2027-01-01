/**
 * daemon 产出侧通知渲染器（spec 2026-12-25 §5.3 / AGENTS.md §14 外观线）：
 * - userNotice：daemon 语言无关地铸出「英文规范串 + 结构化 sidecar」——正文恒取词库 en 通道
 *   （en locale 值即唯一英文来源，与写链文本零漂移），显示层经 renderNoticeText 按当前语言本地化；
 * - renderNoticeText：解析序单点——sidecar 命中词库→msg(key, params)（当前语言，调用时求值）；
 *   key 不在词库或无 sidecar→英文原文 text 兜底（运行时安全网，spec §5.3）；
 * - renderNoticeProgress：进行中行渲染——sidecar 渲染后按原始行尾态补回省略号。
 * 仅用于界面外观；提示词与写链文案恒英文单语，不走本模块（AGENTS.md §14）。
 */
import type { I18nSidecar } from '../types';
import { MESSAGES, entryTexts, interpolate, msg } from './index';
import type { MessageKey } from './index';

export function userNotice(
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
): { text: string; i18n: I18nSidecar } {
  // 复数键铸造裁定：恒取 other 形态 en=daemon 固定不变形模板的字节保真（daemon 不按计数屈折英文，
  // n=1 也发 `Cleared 3 queued messages` 同形串）；en 屈折属 P5 打磨（需改 daemon 组合串），非缺陷。
  const en = entryTexts(key)?.text.en;
  // en 缺失理论不可达（locale 覆盖由 messages.coverage.test 强制）；防御性回退 raw key 且 sidecar 照附
  const text = en === undefined ? key : interpolate(en, params ?? {});
  return { text, i18n: params === undefined ? { key } : { key, params } };
}

/** wire 形态受控宽化（type-only 别名，R1 可读性；运行时守卫后的窄口）：key 已先经 MESSAGES 成员校验；
 *  sidecar.params 为 wire 形态（string|number 记录），编译期参数校验在 userNotice 铸造侧由 MessageKey 键入承担 */
type WireMsgFn = (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;

/** sidecar 的 key 是否已登记词库：显式可解析判定（渲染器解析序与命令面旁车命中共用单点） */
export function noticeKeyResolvable(i18n: I18nSidecar | undefined): i18n is I18nSidecar {
  return i18n !== undefined && Object.prototype.hasOwnProperty.call(MESSAGES, i18n.key);
}

export function renderNoticeText(text: string, i18n: I18nSidecar | undefined): string {
  if (!noticeKeyResolvable(i18n)) return text;
  return (msg as WireMsgFn)(i18n.key as MessageKey, i18n.params);
}

/** 远程阶段行渲染（RemoteHostsPane 台账单点消费）：sidecar 本地化 + 进行中省略号按原始行尾态补回。
 *  词库模板不含省略号（键=进行/收口两态共用一键，daemon 推进收口时对原始行原地剥尾），省略号属
 *  进行态呈现不入键——原始行尾带 '...' 且本地化结果未带时补回（en 透传形态已带省略号则不重复）。 */
export function renderNoticeProgress(text: string, i18n?: I18nSidecar): string {
  const out = renderNoticeText(text, i18n);
  return text.endsWith('...') && !out.endsWith('...') ? `${out}...` : out;
}

// msg 于调用点就地取引用（勿提为模块级 const）：本模块与 ./index 循环依赖（index 转出
// 本模块面），模块级捕获在按源序初始化的装载序（vite SSR 等）下取到未初始化值
