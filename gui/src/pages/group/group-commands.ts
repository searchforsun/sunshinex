/** 群聊专用控制命令常量（D114 批4 自 GroupChatPage 拔边为叶件——页面与输入面板 hook 双消费，
 *  常量落叶防 hook↔page 循环依赖）：
 *  · SUNX_GROUP_COMMANDS（2026-11-27）：/stop 暂停对应 Sunx、/clear 清其排队、/continue 恢复队列。
 *    不并进普通会话 supported；群页 supported 取 daemon 列表后再并这三条。
 *  · SUNX_EXCLUDED_COMMANDS：Sunx 无计划模式闭环（2026-11-27 用户裁定），/plan 不进群命令/面板。
 *  · DESTRUCTIVE：破坏性命令集——send 侧单成员强制（不能 @全体/多选）判定源。 */
export const SUNX_GROUP_COMMANDS = ['/stop', '/clear', '/continue'] as const;
export const DESTRUCTIVE = new Set(['/delete', '/skills-rm', '/memory-rm', '/memory-gc']);
export const SUNX_EXCLUDED_COMMANDS = ['/plan'] as const;
