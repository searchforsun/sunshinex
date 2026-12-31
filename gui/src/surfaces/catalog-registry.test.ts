import { describe, expect, it } from 'vitest';
import { A2UI_BASIC_CATALOG_ID } from './protocol';
import { sunshinexBasicCatalog, supportedCatalogIds } from './catalog-registry';

describe('Sunshinex Basic Catalog registry', () => {
  it('assembles all 18 standard components under the standard basic catalog id', () => {
    expect(sunshinexBasicCatalog.id).toBe(A2UI_BASIC_CATALOG_ID);
    expect(sunshinexBasicCatalog.protocolVersion).toBe('1.0');
    expect(sunshinexBasicCatalog.components.size).toBe(18);
    for (const name of ['Text', 'Image', 'Icon', 'Video', 'AudioPlayer', 'Row', 'Column', 'List', 'Card', 'Tabs', 'Modal', 'Divider', 'Button', 'TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput']) {
      expect(sunshinexBasicCatalog.components.has(name)).toBe(true);
    }
    for (const fn of ['formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'required', 'regex', 'length', 'numeric', 'email', 'openUrl', 'and', 'or', 'not']) {
      expect(sunshinexBasicCatalog.functions.has(fn)).toBe(true);
    }
    expect(supportedCatalogIds()).toEqual([A2UI_BASIC_CATALOG_ID]);
  });
});
