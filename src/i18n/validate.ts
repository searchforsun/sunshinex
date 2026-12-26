import type { MessageDefinitions, MessageTable, MessageTextEntry, PluralEntry } from './types';

export type ValidationIssueCode =
  | 'INVALID_KEY'
  | 'INVALID_SURFACE'
  | 'MISSING_CONTEXT'
  | 'BAD_PARAMS'
  | 'MISSING_LOCALE_KEY'
  | 'UNKNOWN_LOCALE_KEY'
  | 'EMPTY_TEXT'
  | 'BAD_ENTRY_SHAPE'
  | 'PLACEHOLDER_MISMATCH'
  | 'MISSING_PLURAL_FORM'
  | 'MISSING_DESCRIPTION'
  | 'EMPTY_DESCRIPTION';

export interface ValidationIssue {
  readonly code: ValidationIssueCode;
  readonly key: string;
  readonly locale?: string;
  readonly detail: string;
}

// key 语法与 define.ts 定义期校验同源：段内允许驼峰与连字子段（settings.agent.crossSessionMemory、settings.nav.external-agents）
const KEY_RE = /^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)*){2,}$/;
const SURFACES = new Set(['label', 'description', 'button', 'error', 'notice', 'cli', 'tui', 'shell']);
const PARAM_TYPES = new Set(['string', 'number']);
const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;

function placeholders(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER_RE)) found.add(match[1]!);
  return [...found].sort();
}

function samePlaceholders(actual: string[], declared: Readonly<Record<string, unknown>>): boolean {
  const expected = Object.keys(declared).sort();
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

function pluralFormOf(entry: PluralEntry, category: string): string | undefined {
  switch (category) {
    case 'zero': return entry.zero;
    case 'one': return entry.one;
    case 'two': return entry.two;
    case 'few': return entry.few;
    case 'many': return entry.many;
    default: return entry.other;
  }
}

export function validateCatalog(
  messages: MessageDefinitions,
  locales: Readonly<Record<string, MessageTable>>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (code: ValidationIssueCode, key: string, detail: string, locale?: string): void => {
    issues.push({ code, key, detail, ...(locale !== undefined ? { locale } : {}) });
  };

  for (const [key, def] of Object.entries(messages)) {
    if (!KEY_RE.test(key)) add('INVALID_KEY', key, 'key must be lowercase dot segments in <namespace>.<subject>.<part> form');
    if (!SURFACES.has(def.surface)) add('INVALID_SURFACE', key, `unknown surface: ${String(def.surface)}`);
    if (typeof def.context !== 'string' || def.context.trim() === '') add('MISSING_CONTEXT', key, 'context is required');
    for (const [param, type] of Object.entries(def.params)) {
      if (!PARAM_TYPES.has(type)) add('BAD_PARAMS', key, `param ${param} has invalid type ${String(type)}`);
    }
    if (def.plural === true) {
      const numberParams = Object.entries(def.params)
        .filter(([, type]) => type === 'number')
        .map(([name]) => name);
      if (numberParams.length === 0) add('BAD_PARAMS', key, 'plural message requires at least one number param');
      if (def.pluralParam !== undefined && !numberParams.includes(def.pluralParam)) {
        add('BAD_PARAMS', key, `pluralParam ${def.pluralParam} must be a number param`);
      }
    }
  }

  for (const [locale, table] of Object.entries(locales)) {
    for (const key of Object.keys(table)) {
      if (!Object.prototype.hasOwnProperty.call(messages, key)) {
        add('UNKNOWN_LOCALE_KEY', key, `locale ${locale} defines a key that is not declared in messages`, locale);
      }
    }
    for (const [key, def] of Object.entries(messages)) {
      if (!Object.prototype.hasOwnProperty.call(table, key)) {
        add('MISSING_LOCALE_KEY', key, `locale ${locale} is missing a translation`, locale);
        continue;
      }
      const entry = table[key];
      if (def.plural === true) {
        if (typeof entry === 'string' || !('other' in entry)) {
          add('BAD_ENTRY_SHAPE', key, 'plural message must provide plural forms', locale);
          continue;
        }
        const forms = entry as PluralEntry;
        const required = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
        for (const category of required) {
          const text = pluralFormOf(forms, category);
          if (typeof text !== 'string' || text.trim() === '') {
            add('MISSING_PLURAL_FORM', key, `missing plural form ${category}`, locale);
          }
        }
        for (const [form, text] of Object.entries(forms)) {
          if (typeof text !== 'string') continue;
          if (text.trim() !== '' && !samePlaceholders(placeholders(text), def.params)) {
            add('PLACEHOLDER_MISMATCH', key, `plural form ${form} placeholders must match declared params`, locale);
          }
          if (text.trim() === '' && !(required as readonly string[]).includes(form)) {
            add('EMPTY_TEXT', key, `plural form ${form} must not be empty`, locale);
          }
        }
        continue;
      }
      if (typeof entry === 'string') {
        if (entry.trim() === '') add('EMPTY_TEXT', key, 'text must not be empty', locale);
        else if (!samePlaceholders(placeholders(entry), def.params)) add('PLACEHOLDER_MISMATCH', key, 'placeholders must match declared params', locale);
        if (def.needsDescription === true) add('MISSING_DESCRIPTION', key, 'needsDescription requires { text, description } in every locale', locale);
        continue;
      }
      if ('other' in entry) {
        add('BAD_ENTRY_SHAPE', key, 'non-plural message must not use plural forms', locale);
        continue;
      }
      const textEntry = entry as MessageTextEntry;
      if (textEntry.text.trim() === '') add('EMPTY_TEXT', key, 'text must not be empty', locale);
      else if (!samePlaceholders(placeholders(textEntry.text), def.params)) add('PLACEHOLDER_MISMATCH', key, 'placeholders must match declared params', locale);
      if (textEntry.description !== undefined) {
        if (textEntry.description.trim() === '') add('EMPTY_DESCRIPTION', key, 'description must not be empty', locale);
        else if (!samePlaceholders(placeholders(textEntry.description), def.params)) {
          add('PLACEHOLDER_MISMATCH', key, 'description placeholders must match declared params', locale);
        }
      }
      if (def.needsDescription === true && (textEntry.description === undefined || textEntry.description.trim() === '')) {
        add('MISSING_DESCRIPTION', key, 'needsDescription requires a non-empty description in every locale', locale);
      }
    }
  }
  return issues;
}
