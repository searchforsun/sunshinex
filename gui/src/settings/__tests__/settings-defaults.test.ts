import { describe, expect, it } from 'vitest';
import { entryTexts } from '../../i18n';
import { KEY_DESCRIPTIONS, SETTINGS_PANES } from '../SettingsForm';

/**
 * 设置页描述规范（词库迁移轮）：说明句全部收进 settings.key.* 双语词库，断言改经
 * entryTexts 取双语（en+zh 同审，语言无关）；规则不变——描述不写默认值说明或特殊括号
 * 破折号符号；数字字段必须有显式下限（防 -1）；文字/数字输入项须有合适 placeholder 提示
 * （placeholder=词库键+参数，P4b 批1 起键化；另测渲染值）。
 */
const SPECIAL_SYMBOLS = /[（）()\[\]—–]/;
const DEFAULT_WORDS = /default|默认|缺省/i;

const fields = SETTINGS_PANES.flatMap((pane) => pane.groups.flatMap((g) => g.fields));

/** 展示中的设置键 → settings.key.<id> 词库 key（KEY_DESCRIPTIONS 单点映射；缺映射即失败） */
const catalogKeyOf = (key: string): Parameters<typeof entryTexts>[0] => {
  const catalogKey = KEY_DESCRIPTIONS[key];
  expect(catalogKey, `${key} 缺少 settings.key 词库映射`).toBeDefined();
  return catalogKey;
};

describe('设置页描述与数字下限规范', () => {
  it('显示中的设置项描述不含默认值说明或特殊括号破折号符号（en+zh 双语同审）', () => {
    const keys = new Set([...fields.map((f) => f.key), ...fields.flatMap((f) => f.extraKeys ?? []), 'archiveRetentionDays']);
    for (const key of keys) {
      const texts = entryTexts(catalogKeyOf(key));
      expect(texts, `${key} 词库条目缺失`).toBeDefined();
      const enDesc = texts!.description.en ?? '';
      const zhDesc = texts!.description.zh ?? '';
      expect(enDesc.length, `${key} en 描述为空`).toBeGreaterThan(0);
      expect(zhDesc.length, `${key} zh 描述为空`).toBeGreaterThan(0);
      expect(DEFAULT_WORDS.test(enDesc), `${key} en 描述含默认值说明: ${enDesc}`).toBe(false);
      expect(DEFAULT_WORDS.test(zhDesc), `${key} zh 描述含默认值说明: ${zhDesc}`).toBe(false);
      expect(SPECIAL_SYMBOLS.test(enDesc), `${key} en 描述含特殊符号: ${enDesc}`).toBe(false);
      expect(SPECIAL_SYMBOLS.test(zhDesc), `${key} zh 描述含特殊符号: ${zhDesc}`).toBe(false);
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
      const texts = entryTexts(ph.key);
      expect(texts, `${fd.key} placeholder 词库条目缺失: ${ph.key}`).toBeDefined();
      const enPh = texts!.text.en ?? '';
      const zhPh = texts!.text.zh ?? '';
      expect(enPh.trim().length, `${fd.key} en placeholder 为空`).toBeGreaterThan(0);
      expect(zhPh.trim().length, `${fd.key} zh placeholder 为空`).toBeGreaterThan(0);
      expect(DEFAULT_WORDS.test(enPh), `${fd.key} en placeholder 含默认值措辞: ${enPh}`).toBe(false);
      expect(DEFAULT_WORDS.test(zhPh), `${fd.key} zh placeholder 含默认值措辞: ${zhPh}`).toBe(false);
    }
  });
});
