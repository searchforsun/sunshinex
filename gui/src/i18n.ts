import { useSyncExternalStore } from 'react';
import { getLanguage, isLanguage, setLanguage, subscribeLanguage } from '../../src/i18n';
import type { Language } from '../../src/i18n';

/** GUI 外观双语(G10-C3c):复用主仓 msg(key)/setLanguage 单点(§15 外观双语纪律)。
 *  语言源 = daemon settings `language` 键(App 装配后拉取;设置保存语言即热切换)。 */
export { setLanguage, parseLanguage, getLanguage, msg, formatList, describe, entryTexts, isLanguage, LOCALES, SUPPORTED_LANGUAGES, renderNoticeText, renderNoticeProgress } from '../../src/i18n';
export type { MessageKey, I18nSidecar } from '../../src/i18n';

/**
 * 语言订阅面(「区块头英文×快捷区中文混排」根修):memo 化组件
 * (SunxSection/ProjectsSection/RecentsSection/PinnedSection/ArchiveSection 五区块)的 props
 * 不随语言变,memo bail 把启动期 en→zh settings 同步前的标签永钉英文(msg() 无 React 响应面,
 * setLanguage 只是模块变量赋值)。语言可变面消费组件在渲染期调本 hook——语言同步即强制重
 * 渲染,标签随 msg() 调用时求值归位。非 memo 组件无需调用(父链重渲染自然带到)。
 */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
}

/** GUI 启动语言初始化（「手机 ?tk= 进入先英文后中文」根修）：主仓模块缺省
 *  en（e2e 钉死不可动——见 src/i18n/index.ts 勿留探针初值注），GUI 在渲染前自备初始值——①上次会话
 *  缓存（localStorage，本机回访零闪烁）；②无缓存按浏览器语言（zh*→zh，中文手机首访即中文）；
 *  ③都不命中留 en。真源仍是 daemon settings：配置语言到位后 use-appearance-sync 照旧覆盖。
 *  main.tsx 渲染前调用一次。 */
const LANG_CACHE_KEY = 'sx-lang';

export function initGuiLanguage(): void {
  try {
    const saved = localStorage.getItem(LANG_CACHE_KEY);
    if (saved !== null && isLanguage(saved)) {
      setLanguage(saved);
      return;
    }
  } catch {
    // 隐私档等存不进：落浏览器语言探测
  }
  if (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')) setLanguage('zh');
}

/** 语言落位统一入口（GUI 面）：缓存到 localStorage 供下次启动零闪烁，再热切换当前语言。
 *  设置页语言选择与 use-appearance-sync 的 settings 同步都走这里；主仓 setLanguage 保持原样
 *  供 CLI/测试面使用。 */
export function setGuiLanguage(lang: Language): void {
  try {
    localStorage.setItem(LANG_CACHE_KEY, lang);
  } catch {
    // 隐私档：仅弱化缓存
  }
  setLanguage(lang);
}
