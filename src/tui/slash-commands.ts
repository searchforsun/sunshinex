import { msg, t } from '../i18n';

/** 内置斜杠命令清单唯一源：TUI 分发/补全/help 与 GUI /commands 同源消费；
 *  技能已退出命令面（agents-teams-catalog spec §4），命令面仅内置命令。
 *  App 重导出保持既有 import 路径（components/App），session 消费同一单点防双清单漂移；
 *  顺序即 Tab 循环顺序，功能性命令在前、系统性命令在后（2026-12-26 用户裁定；/help 文案相邻排布同源，
 *  实现与 /help 文案早已在场，清单缺席即三源漂移病根）。 */
export const SLASH_COMMANDS = [
  // 功能面（做事）在前：任务与工作流
  '/init', '/goal', '/plan', '/scheduler', '/agent-team', '/swarm',
  // 功能面（做事）：会话动作
  '/new', '/resume', '/rewind', '/fork', '/btw', '/side', '/skill', '/compact', '/kb-index',
  // 系统面（查看/配置/面板）在后
  '/help', '/status', '/context', '/tasks',
  '/model', '/model-tier', '/model-effort',
  '/mcp', '/agents', '/teams', '/plugins', '/providers',
  '/add-dir', '/add-host', '/terminal-setup',
  '/archive', '/unarchive', '/delete',
  '/memory', '/memory-add', '/memory-rm', '/memory-gc', '/memory-on', '/memory-off',
];

/** 内置命令描述（纵向命令面板）：键为去斜杠命令词，值为 msg 调用时求值的本地化描述（防语言装配冻结）；
 *  文案与 slashHelp 同源口径收一行为限 */
export function slashCommandDescriptions(): Record<string, string> {
  return {
    help: msg('tui.help.desc.help'),
    init: msg('tui.help.desc.init'),
    goal: msg('tui.help.desc.goal'),
    plan: msg('tui.help.desc.plan'),
    scheduler: t('create a scheduled task', '创建定时任务'),
    'agent-team': t('create an agent team', '创建智能体团队'),
    swarm: t('assemble a team and complete the task together', '组建团队协作完成任务'),
    new: msg('tui.help.desc.new'),
    resume: msg('tui.help.desc.resume'),
    rewind: msg('tui.help.desc.rewind'),
    fork: msg('tui.help.desc.fork'),
    btw: msg('tui.help.desc.btw'),
    side: msg('tui.help.desc.side'),
    skill: msg('tui.help.desc.skill'),
    compact: msg('tui.help.desc.compact'),
    'kb-index': msg('tui.help.desc.kb-index'),
    status: msg('tui.help.desc.status'),
    context: msg('tui.help.desc.context'),
    tasks: msg('tui.help.desc.tasks'),
    model: msg('tui.help.desc.model'),
    'model-tier': msg('tui.help.desc.model-tier'),
    'model-effort': msg('tui.help.desc.model-effort'),
    mcp: msg('tui.help.desc.mcp'),
    agents: msg('tui.help.desc.agents'),
    teams: msg('tui.help.desc.teams'),
    plugins: msg('tui.help.desc.plugins'),
    providers: msg('tui.help.desc.providers'),
    'add-dir': msg('tui.help.desc.add-dir'),
    'add-host': msg('tui.help.desc.add-host'),
    'terminal-setup': msg('tui.help.desc.terminal-setup'),
    archive: msg('tui.help.desc.archive'),
    unarchive: msg('tui.help.desc.unarchive'),
    delete: msg('tui.help.desc.delete'),
    memory: msg('tui.help.desc.memory'),
    'memory-add': msg('tui.help.desc.memory-add'),
    'memory-rm': msg('tui.help.desc.memory-rm'),
    'memory-gc': msg('tui.help.desc.memory-gc'),
    'memory-on': msg('tui.help.desc.memory-on'),
    'memory-off': msg('tui.help.desc.memory-off'),
  };
}
