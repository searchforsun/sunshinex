/** 主对话区唤起桥(2026-12-10 用户裁定「侧栏中文件/浏览器/终端添加到主对话时自动打开主对话,
 *  左侧需要打开主对话的操作都加上这个动作」):[|] 覆盖态(mainHidden,状态在 App 壳)下,
 *  侧栏/页签深处的「添加到当前任务」「新对话」「打开会话」类动作经此单点唤起主区——
 *  主区被覆盖时,插入静默落进看不见的输入框、会话开在看不见的栏里=用户视角「点了没反应」。
 *  App 注册真身(setMainHidden(false));可见态调用=setState 同值短路零重渲染,动作面零依赖调用。 */
let reveal: (() => void) | null = null;

export function setMainRevealHandler(fn: (() => void) | null): void {
  reveal = fn;
}

export function revealMain(): void {
  reveal?.();
}
