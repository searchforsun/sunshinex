import { describe, expect, it } from 'vitest';
import { LOCALES, SUPPORTED_LANGUAGES } from '../../i18n';
import { SETTINGS_PANES, languageOptions } from '../SettingsForm';

/**
 * 语言选项注册表化（P3 Task5）：语言选择器选项不再硬编码，由 i18n 注册表派生——
 * SUPPORTED_LANGUAGES 每个注册 locale 一项，value=locale id，label=语言自称
 * （LocaleDefinition.label）。新增语言注册即出现在选择器（§6.4），无需改设置面。
 * 值域变更：中文选项 value 由 'zh-CN' 改 'zh'（settings 语言键新写入为 'zh'；
 * 存量 'zh-CN' 经 parseLanguage 回落兼容，不再回到选项集）。
 */
describe('语言选项注册表化', () => {
  it('languageOptions：选项由注册表派生——SUPPORTED_LANGUAGES 每员恰一项，v=locale id，l=LOCALES[id].label', () => {
    const opts = languageOptions();
    expect(opts).toHaveLength(SUPPORTED_LANGUAGES.length);
    for (const id of SUPPORTED_LANGUAGES) {
      const hit = opts.filter((o) => o.v === id);
      expect(hit, `locale ${id} 缺选项`).toHaveLength(1);
      expect(hit[0].l, `locale ${id} label 须为注册表语言自称`).toBe(LOCALES[id].label);
    }
  });

  it('现役注册表快照：en→English、zh→简体中文；值域不含 zh-CN（存量值只经 parseLanguage 回落，不回选项集）', () => {
    expect(languageOptions()).toEqual([
      { v: 'en', l: 'English' },
      { v: 'zh', l: '简体中文' },
    ]);
    expect(languageOptions().some((o) => o.v === 'zh-CN')).toBe(false);
  });

  it('LocaleDefinition.label=语言自称（注册表侧契约）：en=English、zh=简体中文，新注册语言自带', () => {
    expect(LOCALES.en.label).toBe('English');
    expect(LOCALES.zh.label).toBe('简体中文');
    for (const def of Object.values(LOCALES)) {
      expect(def.label.trim().length, '语言自称不得为空白').toBeGreaterThan(0);
    }
  });

  it('通用面板 language 行真消费派生单点：options=languageOptions()（helper 非死代码）', () => {
    const general = SETTINGS_PANES.find((p) => p.id === 'general');
    expect(general).toBeDefined();
    const langField = general!.groups.flatMap((g) => g.fields).find((f) => f.key === 'language');
    expect(langField, '通用面板须有 language 行').toBeDefined();
    expect(langField!.control).toBe('select');
    expect(langField!.options).toEqual(languageOptions());
  });
});
