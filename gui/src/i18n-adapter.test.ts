import { describe, expect, it } from 'vitest';
import { setLanguage, msg, describe as describeText, isLanguage, SUPPORTED_LANGUAGES } from './i18n';

describe('gui i18n adapter re-exports the product language API', () => {
  it('exposes msg/describe/isLanguage/SUPPORTED_LANGUAGES from src/i18n', () => {
    setLanguage('zh');
    expect(msg('common.action.save')).toBe('保存');
    expect(describeText('settings.agent.crossSessionMemory')).toBe('让这个智能体跨会话保留自己的记忆。');
    expect(isLanguage('zh')).toBe(true);
    expect(SUPPORTED_LANGUAGES).toContain('zh');
    setLanguage('en');
  });
});
