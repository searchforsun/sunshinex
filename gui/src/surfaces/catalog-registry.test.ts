import { describe, expect, it } from 'vitest';
import { A2UI_BASIC_CATALOG_ID, A2UI_SUNSHINE_CATALOG_ID, A2UI_SUPPORTED_CATALOG_IDS } from './protocol';
import { sunshinexBasicCatalog, sunshinexCatalog, supportedCatalogIds } from './catalog-registry';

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
  });

  it('assembles the Sunshinex domain catalog as the superset with Chart and Table', () => {
    expect(sunshinexCatalog.id).toBe(A2UI_SUNSHINE_CATALOG_ID);
    expect(sunshinexCatalog.protocolVersion).toBe('1.0');
    expect(sunshinexCatalog.components.size).toBe(20);
    expect(sunshinexCatalog.components.has('Chart')).toBe(true);
    expect(sunshinexCatalog.components.has('Table')).toBe(true);
    expect(sunshinexCatalog.components.has('Text')).toBe(true);
    expect(sunshinexCatalog.components.has('Button')).toBe(true);
    expect(sunshinexCatalog.functions.has('formatString')).toBe(true);
    expect(sunshinexCatalog.functions.has('openUrl')).toBe(true);
    expect(supportedCatalogIds()).toEqual(A2UI_SUPPORTED_CATALOG_IDS);
  });
});
