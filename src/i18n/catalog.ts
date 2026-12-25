import { MESSAGES } from './messages';
import en from './locales/en';
import zh from './locales/zh';
import type { MessageTable } from './types';

export interface LocaleDefinition {
  readonly code: string;
  readonly messages: MessageTable;
}

export const LOCALES = {
  en: { code: 'en', messages: en },
  zh: { code: 'zh', messages: zh },
} as const satisfies Record<string, LocaleDefinition>;

export type Language = keyof typeof LOCALES;
export const FALLBACK_LANGUAGE: Language = 'en';
export const SUPPORTED_LANGUAGES: readonly Language[] = Object.keys(LOCALES) as Language[];

export function isLanguage(value: string): value is Language {
  return Object.prototype.hasOwnProperty.call(LOCALES, value);
}

export { MESSAGES };
export type { MessageKey } from './messages';
