import { onShortcut } from '../shortcuts/dispatch';

/**
 * 语音输入快捷键裁决总线(2026-12-05 快捷键轮):'composer.voice' 动作(集中分发器 bus)→
 * 各输入面语音钩子的可见性裁决——keep-alive 架构下多 composer 同时挂载(主对话/侧栏页签/
 * 欢迎页),快捷键必须只命中**一个**可见面:响应器按注册序逐个询问,第一个能接手的响应并
 * 中止遍历;其余(inert 隐藏页签/不可用面)让位。全部让位=放行不拦(无语音可用时 Alt+V 不
 * 吞键,留给浏览器原生行为)。
 * 挂起面复用集中分发器既有裁定(设置/定时任务全屏期间整体暂停)。
 */

type VoiceResponder = () => boolean;
const responders = new Set<VoiceResponder>();
let installed = false;

/** 输入面语音钩子挂载时注册(返回解绑)。fn 回 true=已接手切换;false=让位 */
export function registerVoiceResponder(fn: VoiceResponder): () => void {
  responders.add(fn);
  if (!installed) {
    installed = true;
    onShortcut('composer.voice', () => {
      for (const fn of responders) {
        if (fn() === true) return true; // 首个能接手的面响应即中止,不广播
      }
      return false;
    });
  }
  return () => {
    responders.delete(fn);
  };
}
