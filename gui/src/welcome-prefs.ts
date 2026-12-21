/** 欢迎页全局选择面持久键（模型/思考强度）——会话内显式切模型/强度时同步写入，
 *  新建对话/欢迎页默认沿用最近一次选择；仅用户显式切换调用，不随旧会话恢复回写。 */
export function rememberWelcomeModel(model: string | undefined): void {
  if (model === undefined || model === '') return;
  try {
    localStorage.setItem('sx-welcome:model', model);
  } catch { /* 隐私模式写失败静默 */ }
}

export function rememberWelcomeEffort(effort: string | undefined): void {
  if (effort === undefined || effort === '') return;
  try {
    localStorage.setItem('sx-welcome:effort', effort);
  } catch { /* 隐私模式写失败静默 */ }
}
