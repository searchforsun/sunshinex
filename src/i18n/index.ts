/**
 * 产品语言库入口（spec 2026-12-25 §3.3 / §5.2 P0）：
 * - 语言状态：进程缺省 en（CLI main 装配前按 --language/settings 显式 setLanguage；GUI 由
 *   use-appearance-sync 覆写；勿改初值，e2e.rewind 依赖 daemon 侧 en 缺省）；
 * - msg(key, params)：唯一产品文案渲染入口，调用时求值，禁止模块加载期冻结；
 * - describe(key, params)：取当前语言下该 key 的说明文本，无说明返回 undefined；
 * - userNotice/renderNoticeText：daemon 产出侧英文规范串铸造与显示层解析序（详见 ./render）；
 * - formatList(items)：列表连接符渲染（语言相关格式规则，随当前语言求值）；
 * - t(en, zh)：迁移期兼容桥，新代码禁止新增，P5 二期清除。
 * - 仅用于界面外观；提示词与写链文案恒英文单语，不走本模块（AGENTS.md §14）。
 */
import { FALLBACK_LANGUAGE, LOCALES, MESSAGES, SUPPORTED_LANGUAGES, isLanguage, type Language, type MessageKey } from './catalog';
import type { LocaleEntry, MessageDefinition, MessageTable, PluralEntry } from './types';

export type { Language, MessageKey };
export { FALLBACK_LANGUAGE, LOCALES, MESSAGES, SUPPORTED_LANGUAGES, isLanguage };
export { defineMessages } from './define';
export { formatDate, formatNumber, pluralCategory } from './format';
export { userNotice, renderNoticeText } from './render';
export type { I18nSidecar } from '../types';
export { interpolate };
export type { LocaleEntry, MessageDefinition, MessageTable, ParamType, PluralEntry, QueryIndexEntry, Surface } from './types';

let current: Language = 'en';

export function getLanguage(): Language {
  return current;
}

const languageListeners = new Set<() => void>();

export function setLanguage(lang: Language): void {
  current = lang;
  for (const fn of languageListeners) fn();
}

/** 语言变更订阅（GUI useLanguage 响应面）；调用时求值保证热切换 */
export function subscribeLanguage(fn: () => void): () => void {
  languageListeners.add(fn);
  return () => {
    languageListeners.delete(fn);
  };
}

/** 迁移期兼容桥：旧调用点保持行为不变；新代码一律 msg(key)（P5 删除） */
export function t(en: string, zh: string): string {
  return current === 'zh' ? zh : en;
}

/**
 * 列表连接符渲染（en ', ' / zh '、'），调用时按当前语言求值（setLanguage 切换即随动）。
 * 连接符是各语言的列集格式规则（渲染期随语言定，非词库文案）——与日期/数字同属格式化域，
 * 不进词库单键（词库单键单参数集无法逐字承载双形态）；此语言分支的依据=P4b T5 先例
 * （gui/src/schedules/cycle.ts weekdayListLabel 的 getLanguage 分支同口径：格式规则豁免）。
 * 调用方只传列表本身，把返回串作为 {list} 参数交给 msg(key, { list })，前导符等模板文字留在键值。
 */
export function formatList(items: string[]): string {
  return items.join(getLanguage() === 'zh' ? '、' : ', ');
}

/**
 * CLI/settings 语言值解析：注册表内语言原样接受；未设置或未知值按产品主用户群回落 zh
 * （G14.104 行为保持）。新增语言注册进 LOCALES 即可被接受，调用点无感知。
 */
export function parseLanguage(raw: string | boolean | undefined): Language {
  if (typeof raw === 'string' && isLanguage(raw)) return raw;
  return isLanguage('zh') ? 'zh' : FALLBACK_LANGUAGE;
}

type ParamMap<K extends MessageKey> = (typeof MESSAGES)[K]['params'];

export type MsgParams<K extends MessageKey> = {
  readonly [P in keyof ParamMap<K>]: ParamMap<K>[P] extends 'number' ? number : string;
};

type MsgArgs<K extends MessageKey> = keyof MsgParams<K> extends never ? [] : [params: MsgParams<K>];

type RuntimeParams = Readonly<Record<string, string | number>>;

const warnedMissing = new Set<string>();

function lookupLocale(key: string, lang: Language): LocaleEntry | undefined {
  // LOCALES 经 as const satisfies 保留字面量形态（Language = keyof typeof LOCALES 所必需），
  // 无字符串索引签名；查表统一按 MessageTable 查询口径访问
  const table: MessageTable = LOCALES[lang].messages;
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

function resolveEntry(key: string, lang: Language): LocaleEntry | undefined {
  const own = lookupLocale(key, lang);
  if (own !== undefined) return own;
  return lang === FALLBACK_LANGUAGE ? undefined : lookupLocale(key, FALLBACK_LANGUAGE);
}

function interpolate(template: string, params: RuntimeParams): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

function pluralForm(entry: PluralEntry, category: string): string | undefined {
  switch (category) {
    case 'zero': return entry.zero;
    case 'one': return entry.one;
    case 'two': return entry.two;
    case 'few': return entry.few;
    case 'many': return entry.many;
    default: return entry.other;
  }
}

function pluralParamName(def: MessageDefinition): string | undefined {
  if (def.pluralParam !== undefined) return def.pluralParam;
  for (const [name, type] of Object.entries(def.params)) {
    if (type === 'number') return name;
  }
  return undefined;
}

function renderRawEntry(raw: LocaleEntry, def: MessageDefinition, params: RuntimeParams, lang: Language): string {
  if (typeof raw === 'string') return raw;
  if ('other' in raw) {
    const paramName = pluralParamName(def);
    const rawCount = paramName === undefined ? 0 : params[paramName];
    const count = typeof rawCount === 'number' ? rawCount : Number(rawCount ?? 0);
    const category = new Intl.PluralRules(lang).select(Number.isFinite(count) ? count : 0);
    return pluralForm(raw, category) ?? raw.other;
  }
  return raw.text;
}

function warnMissing(key: string, locale: Language): void {
  const tag = `${locale}:${key}`;
  if (warnedMissing.has(tag)) return;
  warnedMissing.add(tag);
  console.warn(`[i18n] missing ${locale} message: ${key}`);
}

/** 渲染产品文案：语义 key + 参数，调用时按当前语言求值；locale 缺条目回退 en，en 也缺显示 key */
export function msg<K extends MessageKey>(key: K, ...args: MsgArgs<K>): string {
  const params = ((args as readonly unknown[])[0] ?? {}) as RuntimeParams;
  const raw = resolveEntry(key, current);
  if (raw === undefined) {
    warnMissing(key, current);
    return key;
  }
  const def = MESSAGES[key] as unknown as MessageDefinition;
  return interpolate(renderRawEntry(raw, def, params, current), params);
}

/** 取当前语言下该 key 的用户说明文本；未提供 description 时返回 undefined */
export function describe<K extends MessageKey>(key: K, ...args: MsgArgs<K>): string | undefined {
  const params = ((args as readonly unknown[])[0] ?? {}) as RuntimeParams;
  const raw = resolveEntry(key, current);
  if (raw === undefined) {
    warnMissing(key, current);
    return undefined;
  }
  if (typeof raw === 'string' || !('text' in raw)) return undefined;
  if (raw.description === undefined || raw.description === '') return undefined;
  return interpolate(raw.description, params);
}

export interface EntryTexts {
  readonly text: Readonly<Record<string, string>>;
  readonly description: Readonly<Record<string, string>>;
}

/** 双语取文（设置页搜索索引等需要不受当前语言影响的成对文本）：从 LOCALES 注册表直读，plural 取 other，description 仅非空收录 */
export function entryTexts(key: MessageKey): EntryTexts | undefined {
  const text: Record<string, string> = {};
  const description: Record<string, string> = {};
  for (const lang of SUPPORTED_LANGUAGES) {
    const raw = lookupLocale(key, lang);
    if (raw === undefined) continue;
    if (typeof raw === 'string') {
      text[lang] = raw;
    } else if ('other' in raw) {
      text[lang] = raw.other;
    } else {
      text[lang] = raw.text;
      if (raw.description !== undefined && raw.description !== '') description[lang] = raw.description;
    }
  }
  if (Object.keys(text).length === 0) return undefined;
  return { text, description };
}
