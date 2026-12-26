/**
 * 工具行纯数据/纯函数单点（D62 批A 外提，行为零变化）：i18n 映射表（TOOL_VERB_ZH/MCP_TOOL_LABELS/
 * RUNNING_LABELS/TASK_OP_RUNNING）、解析与拆分纯函数（mcpToolParts/zhToolName/toolTargetOf/
 * commandRunningLabel/fileLabelOf/writeStatOf/parseWebSearchOutput）与 TodoBatch 类型——
 * ToolEntry.tsx 保留渲染件（ToolIcon/ToolEntryView/图片件），本模块零 JSX 零 React 依赖。
 * 公开符号经 ToolEntry 原路径再导出（消费面零迁移，D32 纪律）。
 */
import { t } from '../../i18n';
import { MCP_TOOL_LABELS, mcpToolParts } from '../../tool-names';
import { pathBasename } from '../../ui-util';

/** 内置宿主插件 server 名单(镜像 src/harness/plugin-host HOSTED 键——purpose=宿主注入的模型自拟
 *  操作说明参数;第三方 MCP 工具自带的 purpose 字段不当标题,mcp-row.test 钉住该契约)。名单漂移由
 *  tool-entry-mirror.test 对拍钉咬住(读宿主源码比对此集合,新增宿主插件两侧必同步) */
export const PURPOSE_SERVERS: ReadonlySet<string> = new Set(['browser-use', 'computer-use']);

function isPurposeTool(name: string): boolean {
  const mcp = mcpToolParts(name);
  return mcp !== null && PURPOSE_SERVERS.has(mcp.server);
}

/** 工具行操作说明:宿主插件工具与 exec 入参 purpose——模型按对话语言自拟的
 *  本次目的;工具行以它为标题(插件=整行替换;exec=描述+命令明细)。null/缺省/空串 → undefined */
export function toolPurposeOf(name: string, input: Record<string, unknown>): string | undefined {
  const v = input.purpose;
  if (!isPurposeTool(name) && name !== 'exec') return undefined;
  if (typeof v !== 'string') return undefined;
  const flat = v.replace(/\s+/g, ' ').trim();
  return flat === '' ? undefined : flat;
}

/** 展开体/目标摘要用入参:剥掉 purpose(它已是行标题,展开内容保持插件真实收到的参数) */
export function withoutPurpose(name: string, input: Record<string, unknown>): Record<string, unknown> {
  if (!isPurposeTool(name) || !Object.prototype.hasOwnProperty.call(input, 'purpose')) return input;
  const { purpose: _purpose, ...rest } = input;
  return rest;
}

/** 待办批次（「一个待办可以跨多个轮次:给待办一个标题参数,代替用户输入信息」:
 *  title=模型自拟清单名；同标题跨轮更新=同一待办(key/ts=首写落定、updatedTs=最近更新)；
 *  用户气泡回链不在此面（历史批次留在转录工具行） */
export interface TodoBatch {
  key: string;
  ts: number;
  /** 最近一次更新时刻（跨轮归并后就地推进；缺省=ts） */
  updatedTs?: number;
  /** 模型给清单起的标题（todo_write.title；缺省=按条目签名归并,旧载荷兼容） */
  title?: string;
  items: Array<{ text: string; status: 'completed' | 'in_progress' | 'pending' }>;
}

/** 待办归并单点（「一个待办跨多轮」）：按标题把多批 todo_write 收敛成同一待办——
 *  首写 key/ts 落定（唯一 id/创建时间不漂），条目与 updatedTs 取最新；无标题批次退回条目签名
 *  归并（旧行为）。输出按 updatedTs 升序，末位=最近更新的待办（顶条/顶栏计数取它）。 */
export function mergeTodoBatches(batches: ReadonlyArray<TodoBatch>): TodoBatch[] {
  const groupOf = (b: TodoBatch): string => (b.title !== undefined ? `t:${b.title}` : `s:${b.items.map((i) => i.text).join('|')}`);
  const byGroup = new Map<string, TodoBatch>();
  for (const b of [...batches].sort((x, y) => (x.updatedTs ?? x.ts) - (y.updatedTs ?? y.ts))) {
    const g = groupOf(b);
    const prev = byGroup.get(g);
    byGroup.set(g, prev !== undefined ? { ...prev, updatedTs: b.updatedTs ?? b.ts, items: b.items } : { ...b });
  }
  return [...byGroup.values()].sort((x, y) => (x.updatedTs ?? x.ts) - (y.updatedTs ?? y.ts));
}

/** task_wait 等待类型判定(「区分等待后台命令/等待子智能体」):
 *  逐 id 经映射解析 kind(exec=后台命令;undefined kind 或 spawn=子智能体;未入映射=不可辨)。
 *  'exec'/'agent'=全类;'mixed'=显式数组混类或有可辨有不可辨;'any'=taskIds 非数组(含 null=等全部);
 *  'unknown'=显式数组但无一可辨(回落泛称「等待任务」) */
export type WaitClass = 'exec' | 'agent' | 'mixed' | 'any' | 'unknown';

/** 后台任务 id → 转录映射引用(名/提示词/类别):exec=后台命令、subagent=子智能体、undefined kind=未入映射。
 *  等待行类型动词/聚合头分型/子智能体页共用此形。id=映射键(账本 taskId=wire subagentTaskId)
 *  随引用带出——等待行链接开转录档按其寻址(同 label 异分派各开各档) */
export type TaskAgentRef = { name: string; prompt?: string; kind?: 'exec' | 'subagent'; id?: string };

export function waitClassOf(taskIds: unknown, taskAgentOf: ((id: string) => { kind?: string } | undefined) | undefined): WaitClass {
  if (!Array.isArray(taskIds) || taskIds.length === 0) return 'any';
  let execs = 0;
  let agents = 0;
  let unresolved = 0;
  for (const raw of taskIds) {
    if (typeof raw !== 'string' || raw === '') continue;
    const ref = taskAgentOf !== undefined ? taskAgentOf(raw) : undefined;
    if (ref === undefined) {
      unresolved += 1;
      continue;
    }
    if (ref.kind === 'exec') execs += 1;
    else agents += 1;
  }
  if (execs === 0 && agents === 0) return 'unknown';
  // 不可辨 id 在场即 mixed(它可能是任一类,单一类标签会说谎);全可辨同类才是纯类
  if (unresolved > 0 || (execs > 0 && agents > 0)) return 'mixed';
  return execs > 0 ? 'exec' : 'agent';
}

/** task_wait 回执逐目标拆分(「两个任务要分开展开详情」):回执文本=头行+
 *  逐任务块(task-wait.ts receiptBody——块首行恒 `<id> (<kind>) <status>...`),按行首锚 `<id> (`
 *  切块,块尾=下一锚行前(或文末)。行内输出尾可能任意,锚要求恰为请求 id 起始(误配概率可忽略);
 *  未现身的 id(旧 daemon/异常面)不入 Map——调用方据此退非展开行 */
export function splitWaitReceipts(resultText: string, ids: readonly string[]): Map<string, string> {
  const lines = resultText.split('\n');
  const anchors: Array<{ id: string; line: number }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    for (const id of ids) {
      if (lines[i]!.startsWith(`${id} (`)) {
        anchors.push({ id, line: i });
        break;
      }
    }
  }
  const map = new Map<string, string>();
  for (let a = 0; a < anchors.length; a += 1) {
    const to = a + 1 < anchors.length ? anchors[a + 1]!.line : lines.length;
    map.set(anchors[a]!.id, lines.slice(anchors[a]!.line, to).join('\n').trimEnd());
  }
  return map;
}

/** 折叠行目标字段(工具展示元数据同口径):各内置工具取其主字段;换行拍平,超长中段省略。
 *  MCP 工具无固定主字段——入参整体压单行 JSON 摘要(与 exec 命令行同级的目标信息) */
export function toolTargetOf(name: string, input: Record<string, unknown>): string | undefined {
  if (mcpToolParts(name) !== null) {
    const shown = withoutPurpose(name, input);
    const keys = Object.keys(shown);
    if (keys.length === 0) return undefined;
    const flat = JSON.stringify(shown);
    if (flat.length <= 72) return flat;
    return `${flat.slice(0, 48)}...${flat.slice(-20)}`;
  }
  if (name === 'create_scheduled_task') {
    const v = input.name;
    if (typeof v !== 'string' || v === '') return undefined;
    return v.length <= 72 ? v : `${v.slice(0, 48)}...`;
  }
  if (name === 'exit_plan') {
    const v = input.name;
    if (typeof v !== 'string' || v === '') return undefined;
    const flat = (v.split('\n')[0] ?? v).trim();
    if (flat.length <= 72) return flat;
    return `${flat.slice(0, 48)}...${flat.slice(-20)}`;
  }
  // send_sunx_messages 折叠行目标=目标实例蓝色名（ToolEntry 专门分型按投递回执解析），正文进展开体
  const key =
    name === 'exec'
      ? 'command'
      : name === 'grep' || name === 'glob'
        ? 'pattern'
        : name === 'websearch'
          ? 'query'
          : name === 'webfetch'
            ? 'url'
            : name === 'skill' || name === 'load_agent_teams' || name === 'load_subagent'
              ? 'id'
              : 'path';
  const v = input[key];
  if (typeof v !== 'string' || v === '') return undefined;
  const flat = (v.split('\n')[0] ?? v).trim();
  if (flat.length <= 72) return flat;
  return `${flat.slice(0, 48)}...${flat.slice(-20)}`;
}

/** 各工具执行中标签(G14.13):「正在...」双语;未知工具回落 正在执行 */
/** 斜杠命令运行态标签外窥(系统提示行三态渲染,EntryViews CommandEntryView 消费) */
export function commandRunningLabel(name: string): string {
  const pair = RUNNING_LABELS[name] ?? ['Running', '正在执行'];
  return t(pair[0], pair[1]);
}

const RUNNING_LABELS: Record<string, [string, string]> = {
  // 斜杠命令三态行(「命令执行与工具行三态一致」):/cmd 名即工具名
  '/compact': ['Compacting context', '上下文压缩中'],
  '/status': ['Querying status', '查询状态'],
  '/context': ['Inspecting context', '检查上下文'],
  '/skills-rm': ['Removing learned skill', '删除学习技能'],
  '/memory': ['Listing memories', '查询记忆'],
  '/memory-rm': ['Removing memory', '删除记忆'],
  '/memory-gc': ['Consolidating memory', '整理记忆'],
  '/memory-on': ['Enabling memory', '开启记忆'],
  '/memory-off': ['Disabling memory', '关闭记忆'],
  '/archive': ['Archiving session', '归档会话'],
  '/unarchive': ['Unarchiving session', '取消归档'],
  '/delete': ['Deleting session', '删除会话'],
  '/plan': ['Preparing plan', '准备计划'],
  '/init': ['Writing AGENTS.md', '写入 AGENTS.md'],
  '/goal': ['Auto-verifying goal', '自动验收修正中'],
  '/scheduler': ['Creating scheduled task', '创建定时任务'],
  '/agent-team': ['Creating agent team', '创建智能体团队'],
  '/swarm': ['Assembling swarm team', '组建协作团队'],
  read: ['Reading file', '正在读取文件'],
  write: ['Writing file', '正在写入'],
  edit: ['Editing file', '正在编辑'],
  exec: ['Running command', '正在执行'],
  glob: ['Searching files', '正在搜索文件'],
  grep: ['Searching', '正在搜索'],
  skill: ['Loading skill', '正在加载技能'],
  webfetch: ['Fetching page', '正在抓取网页'],
  websearch: ['Searching the web', '正在搜索网页'],
  memory_write: ['Saving memory', '正在保存记忆'],
  spawn: ['Subagent', '子智能体'],
  create_agent_teammate: ['Creating member', '正在创建团队成员'],
  create_agent_team: ['Creating team', '正在创建智能体团队'],
  update_agent_team_task: ['Updating team task', '正在更新团队任务'], get_agent_team_board: ['Reading team board', '正在查看团队看板'], probe: ['Probing', '正在探测'],
  send_agent_team_message: ['Sending team message', '正在发送团队消息'], get_task: ['Reading task', '正在读取任务'],
  task_wait: ['Waiting for background tasks', '正在等待后台任务'], // null=等全部在跑(运行态动词分型,显式数组按目标类逐行)
  agent_team_task_wait: ['Waiting for team tasks', '正在等待团队任务'],
  task_stop: ['Stopping task', '正在停止任务'],
  agent_team_task_stop: ['Stopping team task', '正在停止团队任务'],
  todo_write: ['Updating todos', '正在更新待办'],
  worktree: ['Preparing worktree', '正在准备工作树'],
  kb_search: ['Searching knowledge base', '正在检索知识库'],
  ask_question: ['Waiting for answer', '正在等待回答'],
  exit_plan: ['Presenting plan', '正在提交计划'],
  create_agent_team_task: ['Creating team task', '正在创建团队任务'],
  set_dependency: ['Setting dependency', '正在设置依赖'],
  assign: ['Assigning task', '正在分派任务'],
  // sunx 编排/调度域运行态(i18n 补齐,与 TOOL_VERBS 同批)
  dispatch_task: ['Dispatching task', '正在分派任务'],
  task_status: ['Checking task', '正在查看任务'],
  schedule_wakeup: ['Scheduling wake-up', '正在设置定时唤醒'],
  schedule_task: ['Scheduling task', '正在设置定时分派'],
  list_sunx_peers: ['Listing Sunx peers', '正在发现 Sunx'],
  send_sunx_messages: ['Messaging Sunx', '正在发送 Sunx 消息'],
};

/** 单 taskId 工具集合（折叠行/运行态带任务名；task_wait 已单列）：入参均含 taskId 字符串，
 *  折叠行默认分型只出动词——任务名经 taskNameOf 单点解析后跟行 */
const TASK_OP_TOOLS = new Set(['task_stop', 'agent_team_task_stop', 'update_agent_team_task', 'assign', 'set_dependency', 'get_task']);

/** G14.214 运行态动词对（拼接任务名替代泛文案，仿 spawn G14.166 先例）；折叠行动词走 zhToolName 既有映射 */
const TASK_OP_RUNNING: Record<string, [string, string]> = {
  task_stop: ['Stopping', '正在停止'],
  agent_team_task_stop: ['Stopping', '正在停止'],
  update_agent_team_task: ['Updating', '正在更新'],
  assign: ['Assigning', '正在分派'],
  set_dependency: ['Setting dependency of', '正在设置依赖'],
  get_task: ['Reading task', '正在读取任务'],
};

/** 文件行拆分(G14.8):basename + 所在目录(恒显,根目录 = './')——文件名后永远看得到位置 */
export function fileLabelOf(path: string, root?: string): { base: string; dir: string } {
  let norm = path.replace(/\\/g, '/');
  // 根下绝对路径相对化(「多项目时工具行怎么显示绝对路径」:模型传绝对路径合法
  // (read/write/edit 均允许),折叠行显示归一根相对——与 @ 面包屑同语言;根外路径保持原样)
  if (root !== undefined && root !== '') {
    const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
    if (r !== '' && norm.toLowerCase().startsWith(r.toLowerCase() + '/')) norm = norm.slice(r.length + 1);
  }
  const base = pathBasename(norm);
  const dir = norm.slice(0, norm.length - base.length);
  return { base, dir }; // 根目录文件 dir = ''(名称即相对路径,不重复显示)
}

/** write/edit 结果首行 `written/edited +3 -1` → diff stat 拆分(G14 底层同源;前缀无关,认 +N -M 形);无 stat 回空 */
export function writeStatOf(result: string): { added?: string; removed?: string } {
  const m = /\+(\d+) -(\d+)/.exec(result);
  return m === null ? {} : { added: `+${m[1]}`, removed: `-${m[2]}` };
}

export function parseWebSearchOutput(text: string): Array<{ n: number; title: string; url: string; snippet: string }> {
  const out: Array<{ n: number; title: string; url: string; snippet: string }> = [];
  const re = /^(\d+)\. (.+)\n\s+(https?:\S+)\n([\s\S]*?)(?=(?:\n\d+\. )|$)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({ n: Number(m[1]), title: m[2].trim(), url: m[3], snippet: m[4].trim() });
  }
  return out;
}

/** G14.82 ask_question 结构化问答体输入面：问题+选项（label/description 归一）；非 ask 行或缺问题回 null */
export function parseAskInput(toolName: string, input: Record<string, unknown>): { question: string; options: Array<{ label: string; description?: string }> } | null {
  if (toolName !== 'ask_question' || typeof input.question !== 'string') return null;
  return {
    question: input.question,
    options: Array.isArray(input.options)
      ? input.options.map((o) => {
          const ob = (o ?? {}) as { label?: unknown; description?: unknown };
          const label = String(ob.label ?? '').trim();
          const description = typeof ob.description === 'string' && ob.description.trim() !== '' ? ob.description.trim() : undefined;
          return description !== undefined ? { label, description } : { label };
        })
      : [],
  };
}

/** ask_question 回执文本 → 回答态（daemon 回执前缀协议：answers:/answer:/custom:；空或 `...`=等待；其余=跳过） */
export function parseAskAnswer(result: string):
  | { kind: 'pending' }
  | { kind: 'answers'; labels: string[] }
  | { kind: 'answer'; labels: string[] }
  | { kind: 'custom'; text: string }
  | { kind: 'dismissed' } {
  const r = result.trim();
  if (r === '' || r === '...') return { kind: 'pending' };
  if (r.startsWith('answers: ')) return { kind: 'answers', labels: r.slice(9).split('; ').map((x) => x.trim()) };
  if (r.startsWith('answer: ')) return { kind: 'answer', labels: [r.slice(8).trim()] };
  if (r.startsWith('custom: ')) return { kind: 'custom', text: r.slice(8).trim() };
  return { kind: 'dismissed' };
}

/** skill 工具回执头元数据（skillHeader 同源）：首行 `[Skill] name (id=... v=...)` +
 *  Description / Directory / File / Metadata(JSON 余下全量元数据) 行；正文自元数据块后空行起。
 *  旧档缺 Description/File/Metadata 行时仍可解析首行+Directory，正文原样保留。 */
export interface SkillResultMeta {
  readonly name?: string;
  readonly id?: string;
  readonly version?: string;
  readonly description?: string;
  readonly directory?: string;
  readonly file?: string;
  /** 全量 frontmatter 元数据其余键（kind/params/自定义键——JSON 编码行解码） */
  readonly metadata?: Record<string, unknown>;
}
export function parseSkillResult(resultText: string): { meta: SkillResultMeta | null; body: string } {
  const lines = resultText.split(/\r?\n/);
  const head = /^\[Skill\] (.*) \(id=([^ ]*) v=([^)]*)\)$/.exec(lines[0] ?? '');
  if (head === null) return { meta: null, body: resultText };
  const meta: { name?: string; id?: string; version?: string; description?: string; directory?: string; file?: string; metadata?: Record<string, unknown> } = {
    name: head[1],
    id: head[2],
    version: head[3],
  };
  let i = 1;
  for (; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line === '') {
      i += 1;
      break;
    }
    if (line.startsWith('Description: ')) {
      meta.description = line.slice('Description: '.length);
    } else if (line.startsWith('Directory: ')) {
      meta.directory = line.slice('Directory: '.length);
    } else if (line.startsWith('File: ')) {
      meta.file = line.slice('File: '.length);
    } else if (line.startsWith('Metadata: ')) {
      try {
        const parsed: unknown = JSON.parse(line.slice('Metadata: '.length));
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) meta.metadata = parsed as Record<string, unknown>;
      } catch {
        /* 坏 Metadata 行忽略：其余头字段照常 */
      }
    } else {
      break;
    }
  }
  return { meta, body: lines.slice(i).join('\n') };
}

/** task_* 折叠行/运行态任务名解析单点（D62 批G 外提）：input.taskId 经 taskNameOf 链
 *  （board 直查→转录映射→短 id 兜底,G14.214/task_wait G14.172 同口径）；task_stop 完成态回执
 *  label 兜底。「停止行显示命令原文,不是后台任务名称」：
 *  - taskId 先剥「task 」前缀归一（exec 转后台回执原文带 task 前缀,模型照抄传入——与 resolveId
 *    容错同拍,剥后任务名映射/回执正则都能命中）；
 *  - 人名优先：taskAgentOf 转录映射（后台命令 purpose 名/后台 spawn goal 名）命中即用,命令原文
 *    （回执 label=exec 台账 label=命令行）只作无名 exec 的兜底 */
export function taskOpNameOf(toolName: string, input: Record<string, unknown>, resultText: string, taskNameOf: ((id: string) => string | undefined) | undefined, taskAgentOf?: (id: string) => TaskAgentRef | undefined): string | undefined {
  if (!TASK_OP_TOOLS.has(toolName)) return undefined;
  const id = typeof input.taskId === 'string' && input.taskId !== '' ? input.taskId : undefined;
  if (id === undefined) return undefined;
  const bare = /^task\s+(.+)$/.exec(id.trim());
  const nid = bare !== null ? bare[1]! : id;
  if (toolName === 'task_stop') {
    const ref = taskAgentOf !== undefined ? taskAgentOf(nid) : undefined;
    if (ref !== undefined && ref.name !== '') return ref.name;
    // 回执格式:「<id> stopped — <任务名>」
    const m = new RegExp(`${nid} stopped — (.*)`).exec(resultText);
    if (m !== null && m[1] !== '') return m[1]!;
  }
  return taskNameOf !== undefined ? taskNameOf(nid) : nid;
}

/** set_dependency 依赖目标名解析单点（D62 批G 外提,行为零变化）：dependsOn 经 taskNameOf 链 */
export function taskOpDepNameOf(input: Record<string, unknown>, taskNameOf: ((id: string) => string | undefined) | undefined): string | undefined {
  if (typeof input.dependsOn !== 'string' || input.dependsOn === '') return undefined;
  return taskNameOf !== undefined ? taskNameOf(input.dependsOn) : input.dependsOn;
}

/** 运行态标签装配单点（D62 批G 外提,行为零变化）：ToolEntryView runningLabel IIFE 平移——分型
 *  优先级 spawn/teammate/team/消息/板任务/skill/task 系/exit_plan/MCP/兜底 RUNNING_LABELS；
 *  taskOpName 由调用方先经 taskOpNameOf 解出（本函数只装配文案） */
export function runningLabelOf(deps: {
  toolName: string;
  input: Record<string, unknown>;
  spawnAgentName: string;
  teammateName: string;
  teamName: string;
  messageTo: string;
  messageToLabel: string;
  target: string | undefined;
  taskOpName: string | undefined;
  planName: string;
}): string {
  const { toolName, input } = deps;
  // G14.166 spawn 运行态带子智能体名(label 必传);「只显示子智能体 {}」(不再分派/正在字样)
  if (toolName === 'spawn' && deps.spawnAgentName !== '') return t(`Subagent ${deps.spawnAgentName}`, `子智能体 ${deps.spawnAgentName}`);
  if (toolName === 'create_agent_teammate' && deps.teammateName !== '') return t(`Creating member ${deps.teammateName}`, `正在创建团队成员 ${deps.teammateName}`);
  if (toolName === 'create_agent_team' && deps.teamName !== '') return t(`Creating team ${deps.teamName}`, `正在创建智能体团队 ${deps.teamName}`);
  if (toolName === 'send_agent_team_message' && deps.messageTo !== '') return t(`Sending team message to ${deps.messageToLabel}`, `正在发送团队消息给 ${deps.messageToLabel}`);
  // create_agent_team_task 运行态带任务标题——「正在创建团队任务 ...」,id 不进折叠行
  if (toolName === 'create_agent_team_task' && typeof input.title === 'string' && input.title !== '') {
    return t(`Creating team task ${input.title}`, `正在创建团队任务 ${input.title}`);
  }
  // G14.2xx skill 运行态带技能名(与完成态「加载技能 xxx」同构,回溯前后显示一致)
  if (toolName === 'skill' && deps.target !== undefined) return t(`Loading skill ${deps.target}`, `正在加载技能 ${deps.target}`);
  // task_* 运行态带任务名——「正在更新 架构评审」替代泛文案（taskOpName 已在场即有值）
  const opPair = deps.taskOpName !== undefined ? TASK_OP_RUNNING[toolName] : undefined;
  if (opPair !== undefined && deps.taskOpName !== undefined) return t(`${opPair[0]} ${deps.taskOpName}`, `${opPair[1]} ${deps.taskOpName}`);
  // exit_plan 运行态带计划名——「正在提交计划 重构认证模块」
  if (toolName === 'exit_plan' && deps.planName !== '') return t('Presenting plan', '正在提交计划'); // 计划名归蓝链(「只显示蓝色」——折叠行名+链双显退役)
  // MCP 工具运行态带本地化工具名(双语对渲染期求值)
  const mcp = mcpToolParts(toolName);
  if (mcp !== null) {
    const pair = MCP_TOOL_LABELS[mcp.tool];
    return pair !== undefined
      ? t(`Calling ${pair.en}`, `正在调用 ${pair.zh}`)
      : t(`Calling ${mcp.tool}`, `正在调用 ${mcp.tool}`);
  }
  const pair = RUNNING_LABELS[toolName] ?? ['Running', '正在执行'];
  return t(pair[0], pair[1]);
}
