import { defineMessages } from '../define';

/**
 * 工具域（P4b 批12）：工具行三态呈现面——折叠行动词（tool.name，gui/src/tool-names 键查表）、
 * 运行态标签（tool.running，斜杠命令落 tool.running.cmd.*，带名拼接落 *.named，MCP 泛称
 * tool.running.mcp）、task_op 动词片段（tool.op，带任务名拼接）、task_wait 分型头（tool.wait）、
 * 办公模式/简洁模式类别动词（tool.summary/tool.group）、展开体 chrome（tool.body）与工具图片
 * （tool.media）的用户可见文案。同文已登记键直接复用：edit/search→common.action.*、
 * 关闭标签→tabs.tabsearch.closeTab、创建定时任务→schedule.action.create、等待任务名→
 * tool.name.task-wait、复制/已复制→common.action.copy/common.status.copied 等，本域不重复登记。
 */
export const toolMessages = defineMessages({
  'tool.name.read': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the read tool',
  },
  'tool.name.write': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the write tool',
  },
  'tool.name.exec': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the exec tool',
  },
  'tool.name.grep': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the grep tool',
  },
  'tool.name.glob': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the glob tool',
  },
  'tool.name.skill': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the skill tool',
  },
  'tool.name.webfetch': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the webfetch tool',
  },
  'tool.name.memory-write': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the memory_write tool',
  },
  'tool.name.todo-write': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the todo_write tool',
  },
  'tool.name.worktree': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the worktree tool',
  },
  'tool.name.spawn': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the spawn tool, also the running label',
  },
  'tool.name.task-stop': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the task_stop tool',
  },
  'tool.name.load-subagent': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the load_subagent tool',
  },
  'tool.name.kb-search': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the kb_search tool',
  },
  'tool.name.ask-question': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the ask_question tool',
  },
  'tool.name.exit-plan': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the exit_plan tool',
  },
  'tool.name.report-artifacts': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the report_artifacts tool',
  },
  'tool.name.load-agent-teams': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the load_agent_teams tool',
  },
  'tool.name.create-agent-team-task': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the create_agent_team_task tool',
  },
  'tool.name.set-dependency': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the set_dependency tool',
  },
  'tool.name.assign': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the assign tool',
  },
  'tool.name.create-agent-team': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the create_agent_team tool',
  },
  'tool.name.create-agent-teammate': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the create_agent_teammate tool',
  },
  'tool.name.update-agent-team-task': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the update_agent_team_task tool',
  },
  'tool.name.get-agent-team-board': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the get_agent_team_board tool',
  },
  'tool.name.probe': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the probe tool',
  },
  'tool.name.send-agent-team-message': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the send_agent_team_message tool',
  },
  'tool.name.get-task': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the get_task tool',
  },
  'tool.name.agent-team-task-stop': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the agent_team_task_stop tool',
  },
  'tool.name.task-wait': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the task_wait tool, also the finished generic wait head',
  },
  'tool.name.agent-team-task-wait': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the agent_team_task_wait tool',
  },
  'tool.name.dispatch-task': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the dispatch_task tool',
  },
  'tool.name.task-status': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the task_status tool',
  },
  'tool.name.schedule-wakeup': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the schedule_wakeup tool',
  },
  'tool.name.schedule-task': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the schedule_task tool',
  },
  'tool.name.list-sunx-peers': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the list_sunx_peers tool',
  },
  'tool.name.send-sunx-messages': {
    params: {},
    surface: 'label',
    context: 'Folded-row verb of the send_sunx_messages tool',
  },
  'tool.name.screenshot': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use screenshot tool',
  },
  'tool.name.click': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use click tool',
  },
  'tool.name.type': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use type tool',
  },
  'tool.name.key': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use key tool',
  },
  'tool.name.scroll': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use scroll tool',
  },
  'tool.name.drag': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use drag tool',
  },
  'tool.name.app': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use app switch tool',
  },
  'tool.name.uia-snapshot': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use UIA snapshot tool',
  },
  'tool.name.window-list': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use window list tool',
  },
  'tool.name.wait': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use wait tool',
  },
  'tool.name.wait-for': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the computer-use wait_for tool',
  },
  'tool.name.browser-navigate': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use navigate tool',
  },
  'tool.name.browser-navigate-back': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use navigate-back tool',
  },
  'tool.name.browser-navigate-forward': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use navigate-forward tool',
  },
  'tool.name.browser-click': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use click tool',
  },
  'tool.name.browser-type': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use type tool',
  },
  'tool.name.browser-press-key': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use press-key tool',
  },
  'tool.name.browser-hover': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use hover tool',
  },
  'tool.name.browser-drag': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use drag tool',
  },
  'tool.name.browser-select': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use select tool',
  },
  'tool.name.browser-fill': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use fill tool',
  },
  'tool.name.browser-snapshot': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use snapshot tool',
  },
  'tool.name.browser-screenshot': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use screenshot tool',
  },
  'tool.name.browser-evaluate': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use evaluate tool',
  },
  'tool.name.browser-wait-for': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use wait-for tool',
  },
  'tool.name.browser-check': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use check tool',
  },
  'tool.name.browser-annotate': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use annotate tool',
  },
  'tool.name.browser-emulate-media': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use emulate-media tool',
  },
  'tool.name.browser-handle-dialog': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use handle-dialog tool',
  },
  'tool.name.browser-pdf': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use export-pdf tool',
  },
  'tool.name.browser-tab-select': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use tab-select tool',
  },
  'tool.name.browser-tab-new': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use tab-new tool',
  },
  'tool.name.browser-tab-list': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use tab-list tool',
  },
  'tool.name.browser-tab-update': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use tab-update tool',
  },
  'tool.name.browser-console-messages': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use console-messages tool',
  },
  'tool.name.browser-console-clear': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use console-clear tool',
  },
  'tool.name.browser-network-requests': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use network-requests tool',
  },
  'tool.name.browser-cookie-get': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use cookie-get tool',
  },
  'tool.name.browser-cookie-set': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use cookie-set tool',
  },
  'tool.name.browser-cookie-delete': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use cookie-delete tool',
  },
  'tool.name.browser-cookie-list': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use cookie-list tool',
  },
  'tool.name.browser-cookie-clear': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use cookie-clear tool',
  },
  'tool.name.browser-file-upload': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use file-upload tool',
  },
  'tool.name.browser-close': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use close-page tool',
  },
  'tool.name.browser-resize': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use resize tool',
  },
  'tool.name.browser-install': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use install-browser tool',
  },
  'tool.name.browser-find': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use find tool',
  },
  'tool.name.browser-tabs': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use tabs tool',
  },
  'tool.name.browser-select-option': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use select-option tool',
  },
  'tool.name.browser-generate-locator': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use generate-locator tool',
  },
  'tool.name.browser-uncheck': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use uncheck tool',
  },
  'tool.name.browser-drop': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use drop tool',
  },
  'tool.name.browser-fill-form': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use fill-form tool',
  },
  'tool.name.browser-reload': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use reload tool',
  },
  'tool.name.browser-resume': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use resume tool',
  },
  'tool.name.browser-highlight': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use highlight tool',
  },
  'tool.name.browser-hide-highlight': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use hide-highlight tool',
  },
  'tool.name.browser-get-config': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use get-config tool',
  },
  'tool.name.browser-keydown': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use keydown tool',
  },
  'tool.name.browser-keyup': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use keyup tool',
  },
  'tool.name.browser-press-sequentially': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use press-sequentially tool',
  },
  'tool.name.browser-mouse-move-xy': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use mouse-move-xy tool',
  },
  'tool.name.browser-mouse-down': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use mouse-down tool',
  },
  'tool.name.browser-mouse-up': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use mouse-up tool',
  },
  'tool.name.browser-mouse-wheel': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use mouse-wheel tool',
  },
  'tool.name.browser-mouse-click-xy': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use mouse-click-xy tool',
  },
  'tool.name.browser-mouse-drag-xy': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use mouse-drag-xy tool',
  },
  'tool.name.browser-network-request': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use network-request tool',
  },
  'tool.name.browser-network-clear': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use network-clear tool',
  },
  'tool.name.browser-network-state-set': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use network-state-set tool',
  },
  'tool.name.browser-pdf-save': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use pdf-save tool',
  },
  'tool.name.browser-start-recording': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use start-recording tool',
  },
  'tool.name.browser-stop-recording': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use stop-recording tool',
  },
  'tool.name.browser-start-video': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use start-video tool',
  },
  'tool.name.browser-stop-video': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use stop-video tool',
  },
  'tool.name.browser-video-chapter': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use video-chapter tool',
  },
  'tool.name.browser-video-show-actions': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use video-show-actions tool',
  },
  'tool.name.browser-video-hide-actions': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use video-hide-actions tool',
  },
  'tool.name.browser-start-tracing': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use start-tracing tool',
  },
  'tool.name.browser-stop-tracing': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use stop-tracing tool',
  },
  'tool.name.browser-route': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use route tool',
  },
  'tool.name.browser-route-list': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use route-list tool',
  },
  'tool.name.browser-unroute': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use unroute tool',
  },
  'tool.name.browser-run-code-unsafe': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use run-code-unsafe tool',
  },
  'tool.name.browser-storage-state': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use storage-state tool',
  },
  'tool.name.browser-set-storage-state': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use set-storage-state tool',
  },
  'tool.name.browser-verify-element-visible': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use verify-element-visible tool',
  },
  'tool.name.browser-verify-text-visible': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use verify-text-visible tool',
  },
  'tool.name.browser-verify-list-visible': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use verify-list-visible tool',
  },
  'tool.name.browser-verify-value': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use verify-value tool',
  },
  'tool.name.browser-webmcp-list': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use webmcp-list tool',
  },
  'tool.name.browser-webmcp-call': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use webmcp-call tool',
  },
  'tool.name.browser-localstorage-list': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use localstorage-list tool',
  },
  'tool.name.browser-localstorage-get': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use localstorage-get tool',
  },
  'tool.name.browser-localstorage-set': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use localstorage-set tool',
  },
  'tool.name.browser-localstorage-delete': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use localstorage-delete tool',
  },
  'tool.name.browser-localstorage-clear': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use localstorage-clear tool',
  },
  'tool.name.browser-sessionstorage-list': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use sessionStorage-list tool',
  },
  'tool.name.browser-sessionstorage-get': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use sessionStorage-get tool',
  },
  'tool.name.browser-sessionstorage-set': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use sessionStorage-set tool',
  },
  'tool.name.browser-sessionstorage-delete': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use sessionStorage-delete tool',
  },
  'tool.name.browser-sessionstorage-clear': {
    params: {},
    surface: 'label',
    context: 'Folded-row label of the browser-use sessionStorage-clear tool',
  },
  'tool.running.cmd.agent-team': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /agent-team slash command',
  },
  'tool.running.cmd.archive': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /archive slash command',
  },
  'tool.running.cmd.compact': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /compact slash command',
  },
  'tool.running.cmd.context': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /context slash command',
  },
  'tool.running.cmd.delete': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /delete slash command',
  },
  'tool.running.cmd.goal': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /goal slash command',
  },
  'tool.running.cmd.init': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /init slash command',
  },
  'tool.running.cmd.memory': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /memory slash command',
  },
  'tool.running.cmd.memory-gc': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /memory-gc slash command',
  },
  'tool.running.cmd.memory-off': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /memory-off slash command',
  },
  'tool.running.cmd.memory-on': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /memory-on slash command',
  },
  'tool.running.cmd.memory-rm': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /memory-rm slash command',
  },
  'tool.running.cmd.plan': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /plan slash command',
  },
  'tool.running.cmd.scheduler': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /scheduler slash command',
  },
  'tool.running.cmd.skills-rm': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /skills-rm slash command',
  },
  'tool.running.cmd.status': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /status slash command',
  },
  'tool.running.cmd.swarm': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /swarm slash command',
  },
  'tool.running.cmd.unarchive': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the /unarchive slash command',
  },
  'tool.running.agent-team-task-stop': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the agent_team_task_stop tool',
  },
  'tool.running.agent-team-task-wait': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the agent_team_task_wait tool',
  },
  'tool.running.ask-question': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the ask_question tool',
  },
  'tool.running.assign': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the assign tool',
  },
  'tool.running.create-agent-team': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the create_agent_team tool',
  },
  'tool.running.create-agent-team-task': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the create_agent_team_task tool',
  },
  'tool.running.create-agent-teammate': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the create_agent_teammate tool',
  },
  'tool.running.dispatch-task': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the dispatch_task tool',
  },
  'tool.running.edit': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the edit tool',
  },
  'tool.running.exec': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the exec tool',
  },
  'tool.running.exit-plan': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the exit_plan tool',
  },
  'tool.running.generic': {
    params: {},
    surface: 'label',
    context: 'Running-state fallback label for tools without a specific label',
  },
  'tool.running.get-agent-team-board': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the get_agent_team_board tool',
  },
  'tool.running.get-task': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the get_task tool',
  },
  'tool.running.glob': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the glob tool',
  },
  'tool.running.grep': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the grep tool',
  },
  'tool.running.kb-search': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the kb_search tool',
  },
  'tool.running.list-sunx-peers': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the list_sunx_peers tool',
  },
  'tool.running.memory-write': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the memory_write tool',
  },
  'tool.running.probe': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the probe tool',
  },
  'tool.running.read': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the read tool',
  },
  'tool.running.schedule-task': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the schedule_task tool',
  },
  'tool.running.schedule-wakeup': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the schedule_wakeup tool',
  },
  'tool.running.send-agent-team-message': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the send_agent_team_message tool',
  },
  'tool.running.send-sunx-messages': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the send_sunx_messages tool',
  },
  'tool.running.set-dependency': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the set_dependency tool',
  },
  'tool.running.skill': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the skill tool',
  },
  'tool.running.task-status': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the task_status tool',
  },
  'tool.running.task-stop': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the task_stop tool',
  },
  'tool.running.task-wait': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the task_wait tool waiting on all running tasks',
  },
  'tool.running.update-agent-team-task': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the update_agent_team_task tool',
  },
  'tool.running.todo-write': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the todo_write tool',
  },
  'tool.running.webfetch': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the webfetch tool',
  },
  'tool.running.websearch': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the websearch tool',
  },
  'tool.running.worktree': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the worktree tool',
  },
  'tool.running.write': {
    params: {},
    surface: 'label',
    context: 'Running-state label of the write tool',
  },
  'tool.running.spawn-named': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Running-state label of the spawn tool with the subagent name',
  },
  'tool.running.create-agent-teammate-named': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Running-state label of the create_agent_teammate tool with the member name',
  },
  'tool.running.create-agent-team-named': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Running-state label of the create_agent_team tool with the team name',
  },
  'tool.running.send-agent-team-message-named': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Running-state label of the send_agent_team_message tool with the recipient label',
  },
  'tool.running.create-agent-team-task-named': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Running-state label of the create_agent_team_task tool with the task title',
  },
  'tool.running.skill-named': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Running-state label of the skill tool with the skill id',
  },
  'tool.running.mcp': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Running-state label of an MCP tool with its localized display name',
  },
  'tool.op.task-stop': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Task-op verb with the resolved task name for task_stop and agent_team_task_stop',
  },
  'tool.op.update-agent-team-task': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Task-op verb with the resolved task name for update_agent_team_task',
  },
  'tool.op.assign': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Task-op verb with the resolved task name for assign',
  },
  'tool.op.set-dependency': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Task-op verb with the resolved dependency target name for set_dependency',
  },
  'tool.op.get-task': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Task-op verb with the resolved task name for get_task',
  },
  'tool.wait.mixed': {
    params: {},
    surface: 'label',
    context: 'Whole-row head of a task_wait whose targets mix execs and subagents',
  },
  'tool.wait.runningExec': {
    params: {},
    surface: 'label',
    context: 'Per-target wait head while running for a background command',
  },
  'tool.wait.runningAgent': {
    params: {},
    surface: 'label',
    context: 'Per-target wait head while running for a subagent',
  },
  'tool.wait.runningAny': {
    params: {},
    surface: 'label',
    context: 'Per-target wait head while running with an unresolvable kind',
  },
  'tool.wait.doneExec': {
    params: {},
    surface: 'label',
    context: 'Finished per-target wait head for a background command',
  },
  'tool.wait.doneAgent': {
    params: {},
    surface: 'label',
    context: 'Finished per-target wait head for a subagent',
  },
  'tool.wait.allBackgroundTasks': {
    params: {},
    surface: 'label',
    context: 'Task_wait row target echo when waiting on every background task',
  },
  'tool.wait.allBoardTasks': {
    params: {},
    surface: 'label',
    context: 'Agent-team task wait row target echo when waiting on every board task',
  },
  'tool.summary.searchedFiles': {
    params: {},
    surface: 'label',
    context: 'Office-mode head verb for read/grep/glob rows',
  },
  'tool.summary.ranCommand': {
    params: {},
    surface: 'label',
    context: 'Office-mode head verb for exec rows',
  },
  'tool.summary.searchedWeb': {
    params: {},
    surface: 'label',
    context: 'Office-mode and concise-fold head verb for web search/fetch rows',
  },
  'tool.summary.fetchedPage': {
    params: {},
    surface: 'label',
    context: 'Office-mode head verb for webfetch rows',
  },
  'tool.summary.waitedForTasks': {
    params: {},
    surface: 'label',
    context: 'Office-mode head verb for task_wait rows',
  },
  'tool.summary.ranMcp': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Office-mode head verb for third-party MCP tools with the raw tool name',
  },
  'tool.group.ranCommands': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for exec rows',
  },
  'tool.group.readFiles': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for read/grep/glob rows',
  },
  'tool.group.editedFiles': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for write/edit rows',
  },
  'tool.group.loadedSkills': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for skill rows',
  },
  'tool.group.searchedKb': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for kb_search rows',
  },
  'tool.group.savedMemory': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for memory_write rows',
  },
  'tool.group.updatedTodos': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for todo_write rows',
  },
  'tool.group.waitedOnTasks': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for task_wait rows',
  },
  'tool.group.switchedWorktree': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb for worktree rows',
  },
  'tool.group.usedTools': {
    params: {},
    surface: 'label',
    context: 'Concise-fold category verb fallback for tools without a category verb',
  },
  'tool.group.inspect': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Aggregated group head for read-only tool rows with the member count',
  },
  'tool.group.websearch': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Aggregated group head for web search rows with the member count',
  },
  'tool.group.wait': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Aggregated group head for wait rows with unresolvable kinds',
  },
  'tool.group.waitExec': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Aggregated group head for wait rows whose targets are all background commands',
  },
  'tool.group.waitAgent': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Aggregated group head for wait rows whose targets are all subagents',
  },
  'tool.group.waitMixed': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Aggregated group head for wait rows mixing background tasks and subagents',
  },
  'tool.body.empty': {
    params: {},
    surface: 'notice',
    context: 'Empty echo when a team message row carries no text and no receipt',
  },
  'tool.body.emptyList': {
    params: {},
    surface: 'notice',
    context: 'Empty todo list placeholder in the todo_write expanded body',
  },
  'tool.body.noResult': {
    params: {},
    surface: 'notice',
    context: 'Placeholder when a tool expanded body has no result text',
  },
  'tool.body.openChangesTab': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the write/edit diff button that opens the changes tab',
  },
  'tool.body.previewInFileTab': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the write/edit diff button that previews in the file tab',
  },
  'tool.body.targetGroup': {
    params: {},
    surface: 'label',
    context: 'Expanded body head label for a sunx message sent to a group',
  },
  'tool.body.targetSunx': {
    params: {},
    surface: 'label',
    context: 'Expanded body head label for a sunx message sent to a peer instance',
  },
  'tool.body.skipped': {
    params: {},
    surface: 'label',
    context: 'Ask answer row when the question was skipped',
  },
  'tool.body.waitingAnswer': {
    params: {},
    surface: 'label',
    context: 'Ask answer row while waiting for the answer',
  },
  'tool.body.plan': {
    params: {},
    surface: 'label',
    context: 'Fallback question head of the exit_plan expanded body when the plan has no name',
  },
  'tool.body.awaitingDecision': {
    params: {},
    surface: 'label',
    context: 'Exit_plan expanded body status while waiting for the user decision',
  },
  'tool.media.image': {
    params: {},
    surface: 'label',
    context: 'Alt text of a tool-result image thumbnail',
  },
  'tool.media.unavailable': {
    params: {},
    surface: 'notice',
    context: 'Placeholder when an expanded image failed to load',
  },
  'tool.media.loading': {
    params: {},
    surface: 'notice',
    context: 'Placeholder while an expanded image is loading',
  },
});
