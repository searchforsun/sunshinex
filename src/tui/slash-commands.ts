import { t } from '../i18n';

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

/** 内置命令描述（纵向命令面板）：键为去斜杠命令词，值为运行期求值的本地化描述——
 *  t() 运行期求值防语言装配冻结（先例：approvalSelectorOptions）；文案与 slashHelp 同源口径收一行为限 */
export function slashCommandDescriptions(): Record<string, string> {
  return {
    help: t('show available commands', '查看可用命令'),
    init: t('analyze the project and write AGENTS.md', '分析项目，生成或完善 AGENTS.md'),
    goal: t('set a goal and auto-verify until it is met', '设定目标，自动验收直到达成'),
    plan: t('plan first, execute after approval', '先规划，确认后再执行'),
    scheduler: t('create a scheduled task', '创建定时任务'),
    'agent-team': t('create an agent team', '创建智能体团队'),
    swarm: t('assemble a team and complete the task together', '组建团队协作完成任务'),
    new: t('start a new session', '开始新会话'),
    resume: t('resume a saved session', '恢复已保存会话'),
    rewind: t('rewind to an earlier turn', '回退到更早轮次'),
    fork: t('fork a parallel session', '分叉平行会话'),
    btw: t('quick questions in a side session', '辅助会话快速提问'),
    side: t('side questions, alias of btw', '辅助会话提问，btw 的别名'),
    skill: t('insert a skill reference', '插入技能引用'),
    compact: t('compress the context', '压缩上下文'),
    'kb-index': t('build the knowledge-base index', '构建知识库索引'),
    status: t('session and ledger summary', '查看会话摘要'),
    context: t('context usage breakdown', '查看上下文占比'),
    tasks: t('list background tasks', '查看后台任务'),
    model: t('switch model', '切换模型'),
    'model-tier': t('switch model tier', '切换模型档位'),
    'model-effort': t('switch reasoning effort', '切换思考强度'),
    mcp: t('MCP servers panel', 'MCP 服务器面板'),
    agents: t('subagents panel', '子智能体面板'),
    teams: t('agent teams panel', '智能体团队面板'),
    plugins: t('plugins panel', '插件面板'),
    providers: t('model providers list', '模型提供方清单'),
    'add-dir': t('extend trusted directories', '扩展信任目录'),
    'add-host': t('allow a network host', '放行网络域名'),
    'terminal-setup': t('configure terminal keys', '配置终端键位'),
    archive: t('archive this session', '归档当前会话'),
    unarchive: t('unarchive a session', '撤销归档'),
    delete: t('delete this session', '删除当前会话'),
    memory: t('list persistent memories', '查看持久记忆'),
    'memory-add': t('add a memory', '添加持久记忆'),
    'memory-rm': t('delete memories', '删除持久记忆'),
    'memory-gc': t('consolidate memories now', '整理持久记忆'),
    'memory-on': t('enable memory for this session', '本会话开启持久记忆'),
    'memory-off': t('disable memory for this session', '本会话关闭持久记忆'),
  };
}
