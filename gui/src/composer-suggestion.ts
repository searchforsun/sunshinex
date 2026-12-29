/**
 * 输入框上下文建议开关(设置页功能组):关=不发起建议请求、不渲染 ghost 与 Tab 提示。
 * 纯 store 形(不落根属性),持久与其余外观偏好同通路(ui-pref-sync 双写);缺省「开」。
 * 状态机制在 ui-pref-boolean 工厂单点。
 */
import { booleanPref } from './ui-pref-boolean';

const pref = booleanPref('composerSuggestion');

export const readComposerSuggestion = pref.readEffective;
export const applyComposerSuggestion = pref.apply;
export const useComposerSuggestionEnabled = pref.usePref;
