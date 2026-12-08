/**
 * 工具折叠行双语名单点（原落 pages/chat/tool-entry-data.ts,Q 类 settings→pages 反向腿收敛
 * 2026-12-08——settings/PluginsPane 与 chat 渲染域中性直连）：纯数据+纯函数,零 JSX 零 React。
 * 词条口径见各表行内裁定注。
 */
import { t } from './i18n';


export function mcpToolParts(name: string): { server: string; tool: string } | null {
  if (!name.startsWith('mcp__')) return null;
  const rest = name.slice(5);
  const i = rest.indexOf('__');
  if (i <= 0 || i >= rest.length - 2) return null;
  return { server: rest.slice(0, i), tool: rest.slice(i + 2) };
}

/** 工具折叠行动词双语展示单点(2026-11-05 用户裁定:EN 不再露原始工具名——两语都见名知意,
 *  EN 首字母大写;未登记工具(MCP 引入等)回退原名)。G14.216 zh 命名口径——读取/写入/执行/
 *  搜索(grep,2026-12-07 用户裁定「工具思考行文案更自然」:行动词与运行态「正在搜索」同语言)/
 *  查找/抓取/停止/取消/分派/提问 + 加载技能、保存记忆、更新待办、等待任务、
 *  检索知识库、创建任务、设置依赖、分派子智能体、加载智能体团队、加载子智能体 */
const TOOL_VERBS: Record<string, { en: string; zh: string }> = {
  read: { en: 'Read', zh: '读取' }, write: { en: 'Write', zh: '写入' }, edit: { en: 'Edit', zh: '编辑' },
  exec: { en: 'Exec', zh: '执行' }, grep: { en: 'Grep', zh: '搜索' }, glob: { en: 'Glob', zh: '查找' },
  skill: { en: 'Load skill', zh: '加载技能' }, webfetch: { en: 'Fetch', zh: '抓取' }, websearch: { en: 'Search', zh: '搜索' },
  memory_write: { en: 'Save memory', zh: '保存记忆' },
  todo_write: { en: 'Update todos', zh: '更新待办' }, worktree: { en: 'Worktree', zh: '工作树' },
  spawn: { en: 'Subagent', zh: '子智能体' }, // 2026-11-14 用户裁定「只显示子智能体,不再显示分派什么的」
  task_stop: { en: 'Stop task', zh: '停止任务' }, // 2026-11-16 用户实测「task_stop 没有 i18n」——原词条被上行行内注释吞成死代码,zhToolName 回退原始名
  load_subagent: { en: 'Load subagent', zh: '加载子智能体' }, // agents-teams P0 章程卡工具(2026-11-05 更名自 agent;子智能体域,不受智能体团队控制)
  kb_search: { en: 'Search knowledge base', zh: '检索知识库' }, ask_question: { en: 'Ask', zh: '提问' },
  exit_plan: { en: 'Submit plan', zh: '提交计划' },
  report_artifacts: { en: 'Register artifacts', zh: '登记产物' }, // 2026-11-14 kind 化:产物声明工具(点名字开产物页签)
  load_agent_teams: { en: 'Load agent teams', zh: '加载智能体团队' }, // 智能体团队域(与八件套同族;2026-11-05 更名自 team)
  create_agent_team_task: { en: 'Create team task', zh: '创建团队任务' }, set_dependency: { en: 'Set dependency', zh: '设置依赖' },
  assign: { en: 'Assign', zh: '分派' },
  create_agent_team: { en: 'Create agent team', zh: '创建智能体团队' },
  create_agent_teammate: { en: 'Create team member', zh: '创建团队成员' },
  update_agent_team_task: { en: 'Update team task', zh: '更新团队任务' },
  get_agent_team_board: { en: 'View team board', zh: '查看团队看板' }, probe: { en: 'Probe', zh: '探测' },
  send_agent_team_message: { en: 'Send team message', zh: '发送团队消息' }, get_task: { en: 'Read task', zh: '读取任务' },
  agent_team_task_stop: { en: 'Stop team task', zh: '停止团队任务' },
  task_wait: { en: 'Wait for task', zh: '等待任务' }, agent_team_task_wait: { en: 'Wait for team task', zh: '等待团队任务' },
  // sunx 编排/调度域(2026-11-15 用户实测「分派任的工具没有加上特殊的图标样式和 i18n,其他新加的
  // 图标都要这个问题,补上」——四件双语名,折叠行不再露原始工具名)
  dispatch_task: { en: 'Dispatch task', zh: '分派任务' }, task_status: { en: 'Task status', zh: '任务状态' },
  schedule_wakeup: { en: 'Schedule wake-up', zh: '定时唤醒' }, schedule_task: { en: 'Schedule task', zh: '定时分派' },
  // 跨 Sunx 对等消息两件(2026-11-26 用户裁定「两个工具实现 sunx 之间的聊天」——折叠行给双语名)
  list_sunx_peers: { en: 'List Sunx peers', zh: '发现 Sunx' }, send_sunx_messages: { en: 'Message Sunx', zh: '发送 Sunx 消息' },
  create_scheduled_task: { en: 'Create scheduled task', zh: '创建定时任务' }, // daemon 级周期任务(2026-11-21 用户实测「工具没有特殊图标和 i18n」)
};

/** 中文工具名映射(2026-10-30 用户裁定「操作电脑和浏览器的工具行显中文工具名」):电脑操作
 *  11 工具 + 浏览器操作常用族;未收录回退短名(server 面在展开体/工具清单承载,折叠行不重复) */
/** MCP 工具双语名映射(2026-10-30 用户裁定「档位/强度/工具名走 i18n,不是改成中文」):电脑操作
 *  11 工具 + 浏览器操作常用族;渲染期 t(en, zh) 求值随语言切换;未收录回退短名(server 面在
 *  展开体/工具清单承载,折叠行不重复) */
export const MCP_TOOL_LABELS: Record<string, { en: string; zh: string }> = {
  screenshot: { en: 'Screenshot', zh: '截屏' }, click: { en: 'Click', zh: '点击' }, type: { en: 'Type', zh: '输入' }, key: { en: 'Key', zh: '按键' },
  scroll: { en: 'Scroll', zh: '滚动' }, drag: { en: 'Drag', zh: '拖拽' }, app: { en: 'Switch app', zh: '切换应用' },
  uia_snapshot: { en: 'UI snapshot', zh: '界面快照' }, window_list: { en: 'Window list', zh: '窗口列表' },
  wait: { en: 'Wait', zh: '等待' }, wait_for: { en: 'Wait for', zh: '等待至' },
  browser_navigate: { en: 'Open page', zh: '打开网页' }, browser_navigate_back: { en: 'Back', zh: '网页后退' }, browser_navigate_forward: { en: 'Forward', zh: '网页前进' },
  browser_click: { en: 'Click', zh: '点击' }, browser_type: { en: 'Type', zh: '输入' }, browser_press_key: { en: 'Press key', zh: '按键' }, browser_hover: { en: 'Hover', zh: '悬停' },
  browser_drag: { en: 'Drag', zh: '拖拽' }, browser_select: { en: 'Select', zh: '选择' }, browser_fill: { en: 'Fill', zh: '填充' }, browser_snapshot: { en: 'Snapshot', zh: '页面快照' },
  browser_take_screenshot: { en: 'Screenshot', zh: '网页截图' }, browser_screenshot: { en: 'Screenshot', zh: '网页截图' }, browser_evaluate: { en: 'Evaluate', zh: '执行脚本' },
  browser_wait_for: { en: 'Wait for', zh: '等待至' }, browser_check: { en: 'Check', zh: '勾选' }, browser_annotate: { en: 'Annotate', zh: '页面标注' },
  browser_emulate_media: { en: 'Emulate media', zh: '模拟媒体' }, browser_handle_dialog: { en: 'Handle dialog', zh: '处理对话框' }, browser_pdf: { en: 'Export PDF', zh: '导出 PDF' },
  browser_tab_select: { en: 'Select tab', zh: '切换标签' }, browser_tab_new: { en: 'New tab', zh: '新建标签' }, browser_tab_close: { en: 'Close tab', zh: '关闭标签' },
  browser_tab_list: { en: 'Tab list', zh: '标签列表' }, browser_tab_update: { en: 'Update tab', zh: '更新标签' },
  browser_console_messages: { en: 'Console', zh: '读控制台' }, browser_console_clear: { en: 'Clear console', zh: '清控制台' }, browser_network_requests: { en: 'Network requests', zh: '网络请求' },
  browser_cookie_get: { en: 'Get cookie', zh: '读 Cookie' }, browser_cookie_set: { en: 'Set cookie', zh: '设 Cookie' }, browser_cookie_delete: { en: 'Delete cookie', zh: '删 Cookie' },
  browser_cookie_list: { en: 'Cookie list', zh: 'Cookie 列表' }, browser_cookie_clear: { en: 'Clear cookies', zh: '清 Cookie' }, browser_file_upload: { en: 'Upload file', zh: '上传文件' },
  browser_close: { en: 'Close page', zh: '关闭页面' }, browser_resize: { en: 'Resize', zh: '调整窗口' }, browser_install: { en: 'Install browser', zh: '安装浏览器' },
  // browser-use 全族补全(2026-10-31 用户报障「浏览器操作的方法没有完全 i18n」;清单=插件 server 注册面 84 工具)
  browser_find: { en: 'Find', zh: '查找' }, browser_tabs: { en: 'Tabs', zh: '标签管理' }, browser_select_option: { en: 'Select option', zh: '选下拉项' },
  browser_generate_locator: { en: 'Locator', zh: '生成定位器' }, browser_uncheck: { en: 'Uncheck', zh: '取消勾选' }, browser_drop: { en: 'Drop', zh: '拖放' },
  browser_fill_form: { en: 'Fill form', zh: '填表单' }, browser_reload: { en: 'Reload', zh: '刷新页面' }, browser_resume: { en: 'Resume', zh: '恢复执行' },
  browser_highlight: { en: 'Highlight', zh: '高亮元素' }, browser_hide_highlight: { en: 'Clear highlight', zh: '清高亮' },
  browser_get_config: { en: 'Browser config', zh: '读浏览器配置' },
  browser_keydown: { en: 'Key down', zh: '按下' }, browser_keyup: { en: 'Key up', zh: '松开' }, browser_press_sequentially: { en: 'Type keys', zh: '逐键输入' },
  browser_mouse_move_xy: { en: 'Move mouse', zh: '移动鼠标' }, browser_mouse_down: { en: 'Mouse down', zh: '按下鼠标' }, browser_mouse_up: { en: 'Mouse up', zh: '松开鼠标' },
  browser_mouse_wheel: { en: 'Wheel', zh: '滚轮' }, browser_mouse_click_xy: { en: 'Click at', zh: '坐标点击' }, browser_mouse_drag_xy: { en: 'Drag at', zh: '坐标拖拽' },
  browser_network_request: { en: 'Request detail', zh: '看网络请求' }, browser_network_clear: { en: 'Clear network', zh: '清网络记录' }, browser_network_state_set: { en: 'Set network state', zh: '设网络状态' },
  browser_pdf_save: { en: 'Save PDF', zh: '存为 PDF' },
  browser_start_recording: { en: 'Start recording', zh: '开始录制' }, browser_stop_recording: { en: 'Stop recording', zh: '停止录制' },
  browser_start_video: { en: 'Start video', zh: '开始录屏' }, browser_stop_video: { en: 'Stop video', zh: '停止录屏' },
  browser_video_chapter: { en: 'Video chapter', zh: '视频章节' }, browser_video_show_actions: { en: 'Show actions', zh: '显示操作标注' }, browser_video_hide_actions: { en: 'Hide actions', zh: '隐藏操作标注' },
  browser_start_tracing: { en: 'Start tracing', zh: '开始追踪' }, browser_stop_tracing: { en: 'Stop tracing', zh: '停止追踪' },
  browser_route: { en: 'Set route', zh: '设路由拦截' }, browser_route_list: { en: 'Route list', zh: '路由列表' }, browser_unroute: { en: 'Remove route', zh: '撤路由' },
  browser_run_code_unsafe: { en: 'Run code', zh: '运行代码' },
  browser_storage_state: { en: 'Storage state', zh: '读存储状态' }, browser_set_storage_state: { en: 'Set storage state', zh: '设存储状态' },
  browser_verify_element_visible: { en: 'Verify element', zh: '验证元素可见' }, browser_verify_text_visible: { en: 'Verify text', zh: '验证文本可见' },
  browser_verify_list_visible: { en: 'Verify list', zh: '验证列表可见' }, browser_verify_value: { en: 'Verify value', zh: '验证取值' },
  browser_webmcp_list: { en: 'Page MCP list', zh: '列页面 MCP' }, browser_webmcp_call: { en: 'Call page MCP', zh: '调页面 MCP' },
  browser_localstorage_list: { en: 'Local storage list', zh: '列本地存储' }, browser_localstorage_get: { en: 'Get local storage', zh: '读本地存储' },
  browser_localstorage_set: { en: 'Set local storage', zh: '写本地存储' }, browser_localstorage_delete: { en: 'Delete local storage', zh: '删本地存储' }, browser_localstorage_clear: { en: 'Clear local storage', zh: '清本地存储' },
  browser_sessionstorage_list: { en: 'Session storage list', zh: '列会话存储' }, browser_sessionstorage_get: { en: 'Get session storage', zh: '读会话存储' },
  browser_sessionstorage_set: { en: 'Set session storage', zh: '写会话存储' }, browser_sessionstorage_delete: { en: 'Delete session storage', zh: '删会话存储' }, browser_sessionstorage_clear: { en: 'Clear session storage', zh: '清会话存储' },
};

export function zhToolName(name: string): string {
  // MCP 工具显本地化名(t(en, zh) 渲染期求值随语言切换;未收录回退短名;server 面在展开体/工具清单承载)
  const mcp = mcpToolParts(name);
  if (mcp !== null) {
    const pair = MCP_TOOL_LABELS[mcp.tool];
    return pair !== undefined ? t(pair.en, pair.zh) : mcp.tool;
  }
  const pair = TOOL_VERBS[name];
  return pair === undefined ? name : t(pair.en, pair.zh);
}
