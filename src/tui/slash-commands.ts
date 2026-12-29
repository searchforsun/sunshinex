import { msg } from '../i18n';

/** 内置斜杠命令清单唯一源：TUI 分发/补全/help 与 GUI /commands 同源消费；
 *  技能已退出命令面（agents-teams-catalog spec §4），命令面仅内置命令。
 *  App 重导出保持既有 import 路径（components/App），session 消费同一单点防双清单漂移；
 *  顺序即 Tab 循环顺序（handleSlash 分支与 /help 文案的相邻排布同源：/terminal-setup 紧随 /status，
 *  实现与 /help 文案早已在场，清单缺席即三源漂移病根）。 */
export const SLASH_COMMANDS = ['/help', '/init', '/status', '/terminal-setup', '/tasks', '/skill', '/new', '/resume', '/rewind', '/fork', '/btw', '/side', '/archive', '/unarchive', '/delete', '/compact', '/context', '/plan', '/goal', '/model', '/model-tier', '/model-effort', '/mcp', '/agents', '/teams', '/plugins', '/providers', '/add-dir', '/add-host', '/kb-index', '/memory', '/memory-add', '/memory-rm', '/memory-gc', '/memory-on', '/memory-off'];

/** 内置命令描述（纵向命令面板）：键为去斜杠命令词，值为 msg 调用时求值的本地化描述（防语言装配冻结）；
 *  文案与 slashHelp 同源口径收一行为限 */
export function slashCommandDescriptions(): Record<string, string> {
  return {
    help: msg('tui.help.desc.help'),
    init: msg('tui.help.desc.init'),
    status: msg('tui.help.desc.status'),
    'terminal-setup': msg('tui.help.desc.terminal-setup'),
    tasks: msg('tui.help.desc.tasks'),
    skill: msg('tui.help.desc.skill'),
    new: msg('tui.help.desc.new'),
    resume: msg('tui.help.desc.resume'),
    rewind: msg('tui.help.desc.rewind'),
    fork: msg('tui.help.desc.fork'),
    btw: msg('tui.help.desc.btw'),
    side: msg('tui.help.desc.side'),
    archive: msg('tui.help.desc.archive'),
    unarchive: msg('tui.help.desc.unarchive'),
    delete: msg('tui.help.desc.delete'),
    compact: msg('tui.help.desc.compact'),
    context: msg('tui.help.desc.context'),
    plan: msg('tui.help.desc.plan'),
    goal: msg('tui.help.desc.goal'),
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
    'kb-index': msg('tui.help.desc.kb-index'),
    memory: msg('tui.help.desc.memory'),
    'memory-add': msg('tui.help.desc.memory-add'),
    'memory-rm': msg('tui.help.desc.memory-rm'),
    'memory-gc': msg('tui.help.desc.memory-gc'),
    'memory-on': msg('tui.help.desc.memory-on'),
    'memory-off': msg('tui.help.desc.memory-off'),
  };
}
