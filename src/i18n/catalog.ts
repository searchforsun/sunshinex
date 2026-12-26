import { MESSAGES } from './messages';
import en from './locales/en';
import zh from './locales/zh';
import type { MessageTable } from './types';

export interface LocaleDefinition {
  readonly code: string;
  /** 语言自称（self-named display label，选择器等展示面直用）：注册表驱动——新语言注册自带，不经展示面硬编码 */
  readonly label: string;
  readonly messages: MessageTable;
}

export const LOCALES = {
  en: { code: 'en', label: 'English', messages: en },
  zh: { code: 'zh', label: '简体中文', messages: zh },
} as const satisfies Record<string, LocaleDefinition>;

export type Language = keyof typeof LOCALES;
export const FALLBACK_LANGUAGE: Language = 'en';
export const SUPPORTED_LANGUAGES: readonly Language[] = Object.keys(LOCALES) as Language[];

export function isLanguage(value: string): value is Language {
  return Object.prototype.hasOwnProperty.call(LOCALES, value);
}

export { MESSAGES };
export type { MessageKey } from './messages';
