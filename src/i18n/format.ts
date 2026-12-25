import type { Language } from './catalog';

export function formatNumber(value: number, lang: Language): string {
  return new Intl.NumberFormat(lang).format(value);
}

export function formatDate(
  value: Date | number,
  lang: Language,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(lang, options).format(value);
}

export function formatList(
  items: readonly string[],
  lang: Language,
  options?: Intl.ListFormatOptions,
): string {
  return new Intl.ListFormat(lang, options).format(items);
}

export function pluralCategory(count: number, lang: Language): Intl.LDMLPluralRule {
  return new Intl.PluralRules(lang).select(count);
}
