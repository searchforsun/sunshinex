import { describe, it, expect, afterEach } from 'vitest';
import { setLanguage } from './i18n';
import { pluginLabelsOf } from './plugin-names';

/** 2026-12-17 用户实测「内置插件没支持 i18n」:内置两插件 manifest name/description 为中文单语,
 *  英文界面直出中文。内置 id 映射随语言双语渲染;用户插件/未登记 id 透传 manifest 原文。 */
afterEach(() => { setLanguage('en'); });

describe('pluginLabelsOf 内置插件双语展示', () => {
  const zhRow = { id: 'browser-use', name: '浏览器操作', description: '浏览器自动化', source: 'builtin' };
  it('英文界面:内置 browser-use/computer-use 展示英文名与描述', () => {
    setLanguage('en');
    expect(pluginLabelsOf(zhRow).name).toBe('Browser control');
    expect(pluginLabelsOf(zhRow).description).toContain('Browser automation');
    expect(pluginLabelsOf({ id: 'computer-use', name: '桌面操作', description: '', source: 'builtin' }).name).toBe('Desktop control');
    expect(pluginLabelsOf({ id: 'sunshinex', name: 'Sunshinex built-in skills', description: '', source: 'builtin' }).name).toBe('Sunshinex built-in skills');
  });

  it('中文界面:内置插件展示中文名与描述', () => {
    setLanguage('zh');
    expect(pluginLabelsOf({ id: 'browser-use', name: 'Browser control', description: '', source: 'builtin' }).name).toBe('浏览器操作');
    expect(pluginLabelsOf({ id: 'computer-use', name: 'Desktop control', description: '', source: 'builtin' }).name).toBe('桌面操作');
    expect(pluginLabelsOf({ id: 'sunshinex', name: 'x', description: '', source: 'builtin' }).name).toBe('Sunshinex 内置技能');
  });

  it('用户插件与未登记的内置 id 原样透传 manifest', () => {
    setLanguage('en');
    const user = { id: 'browser-use', name: 'My Plugin', description: 'My desc', source: 'user' };
    expect(pluginLabelsOf(user)).toEqual({ name: 'My Plugin', description: 'My desc' });
    const unknown = { id: 'third-party', name: '第三方', description: '描述', source: 'builtin' };
    expect(pluginLabelsOf(unknown)).toEqual({ name: '第三方', description: '描述' });
  });
});
