import { describe, expect, it } from 'vitest';
import { KEY_DESCRIPTIONS, SETTINGS_PANES } from '../SettingsForm';
import { SETTINGS_DEFAULTS } from '../settings-defaults';

/** 设置页默认值单点覆盖：所有字段都有默认值映射；描述不再写默认值说明或特殊括号符号 */
const SPECIAL_SYMBOLS = /[（）()\[\]—–]/;
const DEFAULT_WORDS = /\bdefault\b|默认|缺省/i;

const fields = SETTINGS_PANES.flatMap((pane) => pane.groups.flatMap((g) => g.fields));

describe('设置页默认值与描述规范', () => {
  it('当前设置页每个字段及附加键都在 SETTINGS_DEFAULTS 登记默认值', () => {
    for (const fd of fields) {
      expect(SETTINGS_DEFAULTS[fd.key], `缺少默认值 ${fd.key}`).toBeDefined();
      for (const extra of fd.extraKeys ?? []) {
        expect(SETTINGS_DEFAULTS[extra], `缺少附加键默认值 ${extra}`).toBeDefined();
      }
    }
    expect(SETTINGS_DEFAULTS.archiveRetentionDays).toBeDefined();
  });

  it('select/switch 默认值落在选项/极性闭集', () => {
    for (const fd of fields) {
      const def = SETTINGS_DEFAULTS[fd.key]!;
      if (fd.control === 'select' && typeof fd.options !== 'function') {
        expect(fd.options?.some((o) => o.v === def.value), `${fd.key} 默认选项 ${String(def.value)} 不在选项中`).toBe(true);
      }
      if (fd.control === 'switch') expect(['on', 'off']).toContain(def.value);
    }
  });

  it('显示中的设置项描述不含默认值说明或特殊括号破折号符号', () => {
    const keys = new Set([...fields.map((f) => f.key), ...fields.flatMap((f) => f.extraKeys ?? []), 'archiveRetentionDays']);
    for (const key of keys) {
      const desc = KEY_DESCRIPTIONS[key];
      if (desc === undefined) continue;
      expect(DEFAULT_WORDS.test(desc.en), `${key} en 描述含默认值说明: ${desc.en}`).toBe(false);
      expect(DEFAULT_WORDS.test(desc.zh), `${key} zh 描述含默认值说明: ${desc.zh}`).toBe(false);
      expect(SPECIAL_SYMBOLS.test(desc.en), `${key} en 描述含特殊符号: ${desc.en}`).toBe(false);
      expect(SPECIAL_SYMBOLS.test(desc.zh), `${key} zh 描述含特殊符号: ${desc.zh}`).toBe(false);
      const def = SETTINGS_DEFAULTS[key];
      if (def !== undefined) {
        expect(SPECIAL_SYMBOLS.test(def.en), `${key} 默认值 en 含特殊符号: ${def.en}`).toBe(false);
        expect(SPECIAL_SYMBOLS.test(def.zh), `${key} 默认值 zh 含特殊符号: ${def.zh}`).toBe(false);
      }
    }
  });
});
