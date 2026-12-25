import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatList, formatNumber, pluralCategory } from './format';

test('formatNumber uses Intl grouping for registered locales', () => {
  assert.equal(formatNumber(1234567, 'en'), '1,234,567');
  assert.equal(formatNumber(1234567, 'zh'), '1,234,567');
});

test('formatDate uses Intl locale formatting', () => {
  const d = new Date('2026-01-15T00:00:00Z');
  const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' };
  assert.equal(formatDate(d, 'en', opts), 'Jan 15, 2026');
  assert.match(formatDate(d, 'zh', opts), /2026.*1.*15/);
});

test('formatList joins items with locale list rules', () => {
  assert.equal(formatList(['a', 'b'], 'en'), 'a and b');
  assert.equal(formatList(['a', 'b', 'c'], 'en', { type: 'disjunction' }), 'a, b, or c');
  assert.match(formatList(['a', 'b'], 'zh'), /a.*b/);
});

test('pluralCategory maps counts through Intl.PluralRules', () => {
  assert.equal(pluralCategory(1, 'en'), 'one');
  assert.equal(pluralCategory(2, 'en'), 'other');
  assert.equal(pluralCategory(1, 'zh'), 'other');
});
