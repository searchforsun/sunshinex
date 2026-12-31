import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatNumber, pluralCategory } from './format';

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

test('pluralCategory maps counts through Intl.PluralRules', () => {
  assert.equal(pluralCategory(1, 'en'), 'one');
  assert.equal(pluralCategory(2, 'en'), 'other');
  assert.equal(pluralCategory(1, 'zh'), 'other');
});
