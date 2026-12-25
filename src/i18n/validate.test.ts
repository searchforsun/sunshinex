import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defineMessages } from './define';
import { validateCatalog } from './validate';
import { MESSAGES } from './messages';
import en from './locales/en';
import zh from './locales/zh';
import type { LocaleEntry, MessageDefinitions, MessageTable } from './types';

const baseDefs = (): MessageDefinitions =>
  defineMessages({
    'demo.field.name': { params: {}, surface: 'label', context: 'Demo field label', needsDescription: true },
    'demo.notice.count': { params: { count: 'number' }, surface: 'notice', context: 'Demo plural notice', plural: true },
    'demo.error.failed': { params: { name: 'string' }, surface: 'error', context: 'Demo save error' },
  });

function baseLocales(): Record<string, MessageTable> {
  return {
    en: {
      'demo.field.name': { text: 'Name', description: 'Name of the item.' },
      'demo.notice.count': { one: '{count} item', other: '{count} items' },
      'demo.error.failed': 'Could not save "{name}".',
    },
    zh: {
      'demo.field.name': { text: '名称', description: '项的名称。' },
      'demo.notice.count': { other: '{count} 项' },
      'demo.error.failed': '无法保存「{name}」。',
    },
  };
}

test('real catalog passes full validation', () => {
  assert.deepEqual(validateCatalog(MESSAGES, { en, zh }), []);
});

test('valid fixture passes (zh only needs other for plural)', () => {
  assert.deepEqual(validateCatalog(baseDefs(), baseLocales()), []);
});

test('missing and unknown locale keys are reported', () => {
  const base = baseLocales();
  const zhTable: Record<string, LocaleEntry> = { ...base.zh, 'demo.extra.unknown': '多余' };
  delete zhTable['demo.error.failed'];
  const issues = validateCatalog(baseDefs(), { ...base, zh: zhTable });
  assert.ok(issues.some((i) => i.code === 'MISSING_LOCALE_KEY' && i.locale === 'zh' && i.key === 'demo.error.failed'));
  assert.ok(issues.some((i) => i.code === 'UNKNOWN_LOCALE_KEY' && i.locale === 'zh' && i.key === 'demo.extra.unknown'));
});

test('placeholder mismatch in text and description fails', () => {
  const base = baseLocales();
  const enText: Record<string, LocaleEntry> = { ...base.en, 'demo.error.failed': 'Could not save.' };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enText }).some((i) => i.code === 'PLACEHOLDER_MISMATCH' && i.key === 'demo.error.failed'));

  const enDesc: Record<string, LocaleEntry> = { ...base.en, 'demo.field.name': { text: 'Name', description: 'Shows {missing}.' } };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enDesc }).some((i) => i.code === 'PLACEHOLDER_MISMATCH' && i.key === 'demo.field.name'));
});

test('needsDescription requires a non-empty description in every locale', () => {
  const base = baseLocales();
  const zhString: Record<string, LocaleEntry> = { ...base.zh, 'demo.field.name': '名称' };
  assert.ok(validateCatalog(baseDefs(), { ...base, zh: zhString }).some((i) => i.code === 'MISSING_DESCRIPTION' && i.locale === 'zh'));

  const enEmpty: Record<string, LocaleEntry> = { ...base.en, 'demo.field.name': { text: 'Name', description: '' } };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enEmpty }).some((i) => i.code === 'EMPTY_DESCRIPTION' && i.locale === 'en'));
});

test('plural forms follow locale plural categories and required shape', () => {
  const base = baseLocales();
  const enMissingOne: Record<string, LocaleEntry> = { ...base.en, 'demo.notice.count': { other: '{count} items' } };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enMissingOne }).some((i) => i.code === 'MISSING_PLURAL_FORM' && i.locale === 'en'));

  const zhFlat: Record<string, LocaleEntry> = { ...base.zh, 'demo.notice.count': '{count} 项' };
  assert.ok(validateCatalog(baseDefs(), { ...base, zh: zhFlat }).some((i) => i.code === 'BAD_ENTRY_SHAPE' && i.locale === 'zh'));
});

test('empty text and invalid metadata are reported', () => {
  const base = baseLocales();
  const enEmpty: Record<string, LocaleEntry> = { ...base.en, 'demo.error.failed': '  ' };
  assert.ok(validateCatalog(baseDefs(), { ...base, en: enEmpty }).some((i) => i.code === 'EMPTY_TEXT' && i.key === 'demo.error.failed'));

  const badKey = { 'Bad Key': { params: {}, surface: 'label', context: 'x' } } as unknown as MessageDefinitions;
  assert.ok(validateCatalog(badKey, {}).some((i) => i.code === 'INVALID_KEY'));
  const badSurface = { 'demo.bad.surface': { params: {}, surface: 'nope', context: 'x' } } as unknown as MessageDefinitions;
  assert.ok(validateCatalog(badSurface, {}).some((i) => i.code === 'INVALID_SURFACE'));
  const noContext = { 'demo.bad.context': { params: {}, surface: 'label', context: ' ' } } as unknown as MessageDefinitions;
  assert.ok(validateCatalog(noContext, {}).some((i) => i.code === 'MISSING_CONTEXT'));
});

test('defineMessages rejects invalid key, context, surface and plural metadata', () => {
  assert.throws(
    () => defineMessages({ 'Bad Key': { params: {}, surface: 'label', context: 'x' } }),
    /invalid message key/,
  );
  assert.throws(
    () => defineMessages({ 'demo.bad.context': { params: {}, surface: 'label', context: '  ' } }),
    /missing context/,
  );
  assert.throws(
    () => defineMessages({ 'demo.bad.plural': { params: {}, surface: 'notice', context: 'x', plural: true } }),
    /requires a number param/,
  );
});
