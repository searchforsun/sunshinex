import { describe, expect, it } from 'vitest';
import { KEY_DESCRIPTIONS, SETTINGS_PANES } from '../SettingsForm';

/** 设置页描述规范：描述不写默认值说明或特殊括号破折号符号；数字字段必须有显式下限（防 -1）；文字/数字输入项须有合适 placeholder 提示 */
const SPECIAL_SYMBOLS = /[（）()\[\]—–]/;
const DEFAULT_WORDS = /default|默认|缺省/i;

const fields = SETTINGS_PANES.flatMap((pane) => pane.groups.flatMap((g) => g.fields));

describe('设置页描述与数字下限规范', () => {
  it('显示中的设置项描述不含默认值说明或特殊括号破折号符号', () => {
    const keys = new Set([...fields.map((f) => f.key), ...fields.flatMap((f) => f.extraKeys ?? []), 'archiveRetentionDays']);
    for (const key of keys) {
      const desc = KEY_DESCRIPTIONS[key];
      if (desc === undefined) continue;
      expect(DEFAULT_WORDS.test(desc.en), `${key} en 描述含默认值说明: ${desc.en}`).toBe(false);
      expect(DEFAULT_WORDS.test(desc.zh), `${key} zh 描述含默认值说明: ${desc.zh}`).toBe(false);
      expect(SPECIAL_SYMBOLS.test(desc.en), `${key} en 描述含特殊符号: ${desc.en}`).toBe(false);
      expect(SPECIAL_SYMBOLS.test(desc.zh), `${key} zh 描述含特殊符号: ${desc.zh}`).toBe(false);
    }
  });

  it('所有数字设置项都有显式 min 且不为负（阻止数字选择出现 -1）', () => {
    for (const fd of fields.filter((f) => f.control === 'number')) {
      expect(typeof fd.min, `${fd.key} 缺少 min`).toBe('number');
      expect(fd.min, `${fd.key} min 不为负`).toBeGreaterThanOrEqual(0);
    }
  });

  it('文字、数字、路径与模型组合输入项都有双语 placeholder，且不把默认值写进 placeholder', () => {
    for (const fd of fields.filter((f) => f.control === 'text' || f.control === 'number' || f.control === 'path' || f.control === 'combo')) {
      expect(fd.placeholder, `${fd.key} 缺少 placeholder`).toBeDefined();
      const ph = fd.placeholder!;
      expect(ph.en.trim().length, `${fd.key} en placeholder 为空`).toBeGreaterThan(0);
      expect(ph.zh.trim().length, `${fd.key} zh placeholder 为空`).toBeGreaterThan(0);
      expect(DEFAULT_WORDS.test(ph.en), `${fd.key} en placeholder 含默认值措辞: ${ph.en}`).toBe(false);
      expect(DEFAULT_WORDS.test(ph.zh), `${fd.key} zh placeholder 含默认值措辞: ${ph.zh}`).toBe(false);
    }
  });
});
