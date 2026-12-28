/**
 * 工具折叠行双语名单点（原落 pages/chat/tool-entry-data.ts,Q 类 settings→pages 反向腿收敛
 * ——settings/PluginsPane 与 chat 渲染域中性直连）：纯数据+纯函数,零 JSX 零 React。
 * 工具名走词库键（P4b 批12）：toolId → tool.name.* 键查表（EFFORT_LABEL_KEYS 先例）,
 * 渲染期 msg() 求值随语言切换;未登记工具(MCP 引入等)回退原名。词条口径见各表行内裁定注。
 */
import { msg, type MessageKey } from './i18n';


export function mcpToolParts(name: string): { server: string; tool: string } | null {
  if (!name.startsWith('mcp__')) return null;
  const rest = name.slice(5);
  const i = rest.indexOf('__');
  if (i <= 0 || i >= rest.length - 2) return null;
  return { server: rest.slice(0, i), tool: rest.slice(i + 2) };
}

/** 工具折叠行动词键查表(EN 不再露原始工具名——两语都见名知意,
 *  EN 首字母大写;未登记工具回退原名)。键名=tool.name.<toolId 连字化>,
 *  同文已登记键复用通用词汇(edit/search→common.action.*、创建定时任务→schedule.action.create)。
 *  G14.216 zh 命名口径——读取/写入/执行/搜索(grep,「工具思考行文案更自然」:行动词与
 *  运行态「正在搜索」同语言)/查找/抓取/停止/取消/分派/提问 + 加载技能、保存记忆、更新待办、
 *  等待任务、检索知识库、创建任务、设置依赖、分派子智能体、加载智能体团队、加载子智能体 */
const TOOL_NAME_KEYS: Record<string, MessageKey> = {
  read: 'tool.name.read', write: 'tool.name.write', edit: 'common.action.edit',
  exec: 'tool.name.exec', grep: 'tool.name.grep', glob: 'tool.name.glob',
  skill: 'tool.name.skill', webfetch: 'tool.name.webfetch', websearch: 'common.action.search',
  memory_write: 'tool.name.memory-write',
  todo_write: 'tool.name.todo-write', worktree: 'tool.name.worktree',
  spawn: 'tool.name.spawn', // 「只显示子智能体,不再显示分派什么的」
  task_stop: 'tool.name.task-stop', // 「task_stop 没有 i18n」——原词条被上行行内注释吞成死代码,zhToolName 回退原始名
  load_subagent: 'tool.name.load-subagent', // agents-teams P0 章程卡工具(更名自 agent;子智能体域,不受智能体团队控制)
  kb_search: 'tool.name.kb-search', ask_question: 'tool.name.ask-question',
  exit_plan: 'tool.name.exit-plan',
  report_artifacts: 'tool.name.report-artifacts', // kind 化:产物声明工具(点名字开产物页签)
  load_agent_teams: 'tool.name.load-agent-teams', // 智能体团队域(与八件套同族;更名自 team)
  create_agent_team_task: 'tool.name.create-agent-team-task', set_dependency: 'tool.name.set-dependency',
  assign: 'tool.name.assign',
  create_agent_team: 'tool.name.create-agent-team',
  create_agent_teammate: 'tool.name.create-agent-teammate',
  update_agent_team_task: 'tool.name.update-agent-team-task',
  get_agent_team_board: 'tool.name.get-agent-team-board', probe: 'tool.name.probe',
  send_agent_team_message: 'tool.name.send-agent-team-message', get_task: 'tool.name.get-task',
  agent_team_task_stop: 'tool.name.agent-team-task-stop',
  task_wait: 'tool.name.task-wait', agent_team_task_wait: 'tool.name.agent-team-task-wait',
  // sunx 编排/调度域(「分派任的工具没有加上特殊的图标样式和 i18n,其他新加的
  // 图标都要这个问题,补上」——四件双语名,折叠行不再露原始工具名)
  dispatch_task: 'tool.name.dispatch-task', task_status: 'tool.name.task-status',
  schedule_wakeup: 'tool.name.schedule-wakeup', schedule_task: 'tool.name.schedule-task',
  // 跨 Sunx 对等消息两件(「两个工具实现 sunx 之间的聊天」——折叠行给双语名)
  list_sunx_peers: 'tool.name.list-sunx-peers', send_sunx_messages: 'tool.name.send-sunx-messages',
  create_scheduled_task: 'schedule.action.create', // daemon 级周期任务(「工具没有特殊图标和 i18n」)
};

/** 中文工具名映射(「操作电脑和浏览器的工具行显中文工具名」):电脑操作
 *  11 工具 + 浏览器操作常用族;未收录回退短名(server 面在展开体/工具清单承载,折叠行不重复) */
/** MCP 工具键查表(「档位/强度/工具名走 i18n,不是改成中文」):电脑操作
 *  11 工具 + 浏览器操作常用族;键名=tool.name.<toolId 连字化>,browser_tab_close 同文复用
 *  tabs.tabsearch.closeTab;未收录回退短名(server 面在展开体/工具清单承载,折叠行不重复) */
export const MCP_TOOL_NAME_KEYS: Record<string, MessageKey> = {
  screenshot: 'tool.name.screenshot', click: 'tool.name.click', type: 'tool.name.type', key: 'tool.name.key',
  scroll: 'tool.name.scroll', drag: 'tool.name.drag', app: 'tool.name.app',
  uia_snapshot: 'tool.name.uia-snapshot', window_list: 'tool.name.window-list',
  wait: 'tool.name.wait', wait_for: 'tool.name.wait-for',
  browser_navigate: 'tool.name.browser-navigate', browser_navigate_back: 'tool.name.browser-navigate-back', browser_navigate_forward: 'tool.name.browser-navigate-forward',
  browser_click: 'tool.name.browser-click', browser_type: 'tool.name.browser-type', browser_press_key: 'tool.name.browser-press-key', browser_hover: 'tool.name.browser-hover',
  browser_drag: 'tool.name.browser-drag', browser_select: 'tool.name.browser-select', browser_fill: 'tool.name.browser-fill', browser_snapshot: 'tool.name.browser-snapshot',
  browser_take_screenshot: 'tool.name.browser-take-screenshot', browser_screenshot: 'tool.name.browser-screenshot', browser_evaluate: 'tool.name.browser-evaluate',
  browser_wait_for: 'tool.name.browser-wait-for', browser_check: 'tool.name.browser-check', browser_annotate: 'tool.name.browser-annotate',
  browser_emulate_media: 'tool.name.browser-emulate-media', browser_handle_dialog: 'tool.name.browser-handle-dialog', browser_pdf: 'tool.name.browser-pdf',
  browser_tab_select: 'tool.name.browser-tab-select', browser_tab_new: 'tool.name.browser-tab-new', browser_tab_close: 'tabs.tabsearch.closeTab',
  browser_tab_list: 'tool.name.browser-tab-list', browser_tab_update: 'tool.name.browser-tab-update',
  browser_console_messages: 'tool.name.browser-console-messages', browser_console_clear: 'tool.name.browser-console-clear', browser_network_requests: 'tool.name.browser-network-requests',
  browser_cookie_get: 'tool.name.browser-cookie-get', browser_cookie_set: 'tool.name.browser-cookie-set', browser_cookie_delete: 'tool.name.browser-cookie-delete',
  browser_cookie_list: 'tool.name.browser-cookie-list', browser_cookie_clear: 'tool.name.browser-cookie-clear', browser_file_upload: 'tool.name.browser-file-upload',
  browser_close: 'tool.name.browser-close', browser_resize: 'tool.name.browser-resize', browser_install: 'tool.name.browser-install',
  // browser-use 全族补全(「浏览器操作的方法没有完全 i18n」;清单=插件 server 注册面 84 工具)
  browser_find: 'tool.name.browser-find', browser_tabs: 'tool.name.browser-tabs', browser_select_option: 'tool.name.browser-select-option',
  browser_generate_locator: 'tool.name.browser-generate-locator', browser_uncheck: 'tool.name.browser-uncheck', browser_drop: 'tool.name.browser-drop',
  browser_fill_form: 'tool.name.browser-fill-form', browser_reload: 'tool.name.browser-reload', browser_resume: 'tool.name.browser-resume',
  browser_highlight: 'tool.name.browser-highlight', browser_hide_highlight: 'tool.name.browser-hide-highlight',
  browser_get_config: 'tool.name.browser-get-config',
  browser_keydown: 'tool.name.browser-keydown', browser_keyup: 'tool.name.browser-keyup', browser_press_sequentially: 'tool.name.browser-press-sequentially',
  browser_mouse_move_xy: 'tool.name.browser-mouse-move-xy', browser_mouse_down: 'tool.name.browser-mouse-down', browser_mouse_up: 'tool.name.browser-mouse-up',
  browser_mouse_wheel: 'tool.name.browser-mouse-wheel', browser_mouse_click_xy: 'tool.name.browser-mouse-click-xy', browser_mouse_drag_xy: 'tool.name.browser-mouse-drag-xy',
  browser_network_request: 'tool.name.browser-network-request', browser_network_clear: 'tool.name.browser-network-clear', browser_network_state_set: 'tool.name.browser-network-state-set',
  browser_pdf_save: 'tool.name.browser-pdf-save',
  browser_start_recording: 'tool.name.browser-start-recording', browser_stop_recording: 'tool.name.browser-stop-recording',
  browser_start_video: 'tool.name.browser-start-video', browser_stop_video: 'tool.name.browser-stop-video',
  browser_video_chapter: 'tool.name.browser-video-chapter', browser_video_show_actions: 'tool.name.browser-video-show-actions', browser_video_hide_actions: 'tool.name.browser-video-hide-actions',
  browser_start_tracing: 'tool.name.browser-start-tracing', browser_stop_tracing: 'tool.name.browser-stop-tracing',
  browser_route: 'tool.name.browser-route', browser_route_list: 'tool.name.browser-route-list', browser_unroute: 'tool.name.browser-unroute',
  browser_run_code_unsafe: 'tool.name.browser-run-code-unsafe',
  browser_storage_state: 'tool.name.browser-storage-state', browser_set_storage_state: 'tool.name.browser-set-storage-state',
  browser_verify_element_visible: 'tool.name.browser-verify-element-visible', browser_verify_text_visible: 'tool.name.browser-verify-text-visible',
  browser_verify_list_visible: 'tool.name.browser-verify-list-visible', browser_verify_value: 'tool.name.browser-verify-value',
  browser_webmcp_list: 'tool.name.browser-webmcp-list', browser_webmcp_call: 'tool.name.browser-webmcp-call',
  browser_localstorage_list: 'tool.name.browser-localstorage-list', browser_localstorage_get: 'tool.name.browser-localstorage-get',
  browser_localstorage_set: 'tool.name.browser-localstorage-set', browser_localstorage_delete: 'tool.name.browser-localstorage-delete', browser_localstorage_clear: 'tool.name.browser-localstorage-clear',
  browser_sessionstorage_list: 'tool.name.browser-sessionstorage-list', browser_sessionstorage_get: 'tool.name.browser-sessionstorage-get',
  browser_sessionstorage_set: 'tool.name.browser-sessionstorage-set', browser_sessionstorage_delete: 'tool.name.browser-sessionstorage-delete', browser_sessionstorage_clear: 'tool.name.browser-sessionstorage-clear',
};

export function zhToolName(name: string): string {
  // MCP 工具显本地化名(msg() 渲染期求值随语言切换;未收录回退短名;server 面在展开体/工具清单承载)
  const mcp = mcpToolParts(name);
  if (mcp !== null) {
    const key = MCP_TOOL_NAME_KEYS[mcp.tool];
    return key !== undefined ? msg(key) : mcp.tool;
  }
  const key = TOOL_NAME_KEYS[name];
  return key === undefined ? name : msg(key);
}
