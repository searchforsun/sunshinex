import { ChevronRight } from 'lucide-react';
import { useNumberSetMemory, useOpenMemory } from './row-view-memory';
import { Fragment, Suspense, lazy, memo, useEffect, useState } from 'react';
import { t } from '../../i18n';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';
import { FileIcon } from '../../file-icon';
import { ImageLightbox } from '../../ImageLightbox';
import type { DiffResp } from '../../connection';
import { runningLabelOf, splitWaitReceipts, taskOpDepNameOf, taskOpNameOf, waitClassOf, toolTargetOf, toolPurposeOf, fileLabelOf, writeStatOf, parseSkillResult } from './tool-entry-data';
import { useSunxTargetName } from './use-sunx-target-name';
import { backgroundTaskIdOf } from './use-chat-derived';
import { zhToolName } from '../../tool-names';
import { stripAnsi } from '../../highlight';
import { ReadImageBody } from './tool-entry-media';
import { ToolIcon } from './tool-entry-icon';
import { ToolEntryBody } from './tool-entry-body';
import { isOfficeStandaloneTool, useUiMode } from '../../ui-mode';
import { officeSingleLabel } from './office-summary';
import { useScrollFadeRef } from '../../use-scroll-fade';

const McpAppHostLazy = lazy(() => import('../../surfaces/mcp-app/McpAppHost').then((m) => ({ default: m.McpAppHost })));

/** G6 工具条目(折叠态一行/点击展开):write/edit 两件(call 名判定——事件 text 即
 *  注册名)展开接 G7 fetchDiff(oldStr=oldContent/newStr=newContent 双列;加载期先示右列现内容
 *  +加载标,404/失败退 input 侧兜底——write=newContent/edit=oldString→newString 替换对;
 *  快照种子条/无 callId 面恒兜底列)+ path 文本按钮(G8d 起
 *  callId 在场优先 onOpenDiff 开 diff 标签,缺场回落 onOpenFile 文件标签预览);其他工具展开
 *  Input/Output 双段(G11 §2:input JSON + result 全文,各段 280px 内滚)。P11 T7 字段单源:
 *  name/input/result/status 直映 entry 字段(渲染记号与截断全是本组件职责)。折叠壳 grid 化
 *  (0fr→1fr 生长):展开面常挂 DOM,折叠仅 CSS 收起。 */
/** P1 行级 memo(Task 3):entry 身份由 chat-reducer WeakMap 视图缓存保证(未变行引用恒定),
 *  MessageList 侧回调经 ref 稳定化——token 帧重渲染时本组件 props 全等即 bail-out,
 *  行体(含 exec 高亮 highlightCode 调用)零执行。导出名不变(AgentTranscriptTab 等消费面无感) */
/** 流式 write/edit 折叠行实时行数（写入=新增行数；编辑=旧/新行数成对） */
function streamingWriteStat(toolName: string, input: Record<string, unknown>): { added?: string; removed?: string } {
  const count = (s: unknown): number | undefined => {
    if (typeof s !== 'string' || s === '') return undefined;
    const lines = s.split('\n');
    return s.endsWith('\n') ? lines.length - 1 : lines.length;
  };
  if (toolName === 'write') {
    const n = count(input.content);
    return n !== undefined ? { added: `+${n}`, removed: '-0' } : {};
  }
  const added = count(input.newString);
  const removed = count(input.oldString);
  return {
    ...(added !== undefined ? { added: `+${added}` } : {}),
    ...(removed !== undefined ? { removed: `-${removed}` } : {}),
  };
}

export const ToolEntryView = memo(function ToolEntryView({
  entry,
  conn,
  sessionId,
  viewScope,
  callId,
  onOpenFile,
  onOpenDiff,
  onOpenAgent,
  onOpenTodos,
  onOpenArtifacts,
  root,
  onOpenTask,
  onOpenLeader,
  taskNameOf,
  teamNameOf,
  teams,
  taskAgentOf,
  onOpenSunxBubble,
  onSubmitPlain,
}: {
  entry: ChatEntry;
  conn: Connection;
  sessionId: string;
  /** MCP App ui/message 提交普通用户轮次（Chat submitPlainText 同源） */
  onSubmitPlain?: (text: string) => Promise<void>;
  /** 展开态记忆作用域(视图实例;缺省回落 sessionId) */
  viewScope?: string;
  callId?: string;
  onOpenFile?: (path: string) => void;
  onOpenDiff?: (callId: string, path: string) => void;
  /** G14.171 spawn 行子智能体名=蓝色链接,点开对应 agent 只读标签页(App 注入 openTabInSession)。
   *  activityKey=后台分派唯一 id(回执 taskId=wire subagentTaskId)——同 label 异分派各开各档 */
  onOpenAgent?: (label: string, agentTitle: string, task?: string, activityKey?: string) => void;
  /** 任务名/队名链接:`bg:` 前缀=后台任务账本行;`team:` 前缀开指定队卡;其余开板高亮(App openTaskFocus) */
  onOpenTask?: (taskRef: string) => void;
  /** 成员转录面:发给 leader 的消息行点击 leader → 主对话定位该消息气泡(缺省=开队卡) */
  onOpenLeader?: (m: { text: string }) => void;
  /** 点「待办」字样打开侧栏待办页签并定位对应卡 */
  onOpenTodos?: (todos: Array<{ text: string; status: string }>, title?: string) => void;
  onOpenArtifacts?: () => void;
  /** G14.172 task_wait 行任务名解析(App 注入:board+转录映射单点;缺省显示原 id) */
  taskNameOf?: (id: string) => string;
  root?: string;
  /** 队名解析(get_agent_team_board/create_agent_team;缺省显示原 ref) */
  teamNameOf?: (ref: string) => string;
  /** 会话团队清单(get_agent_team_board 单队回落队名) */
  teams?: readonly { teamId: string; name: string }[];
  /** 后台任务 id → 子智能体(后台 spawn 回执映射;非子智能体任务=undefined)——办公模式等待行链接转录页 */
  taskAgentOf?: (id: string) => import('./tool-entry-data').TaskAgentRef | undefined;
  /** 跨 Sunx 投递行目标名点击(「发送消息后面跟上目标 sunx 蓝色名字,点击可以跳转
   *  到指定气泡」):journalId=目标实例,text=消息正文——App 打开目标会话并定位该条气泡 */
  onOpenSunxBubble?: (journalId: string, text: string) => void;
}): JSX.Element {
  /** 行展开态跨虚拟窗重挂持久(视图作用域):展开详情后滚出窗口再回来不丢 */
  const memScope = viewScope ?? sessionId;
  const [expanded, setExpanded] = useOpenMemory(memScope, `tool:${entry.key}`);
  /** task_wait 逐目标行展开态(「两个任务要分开展开详情」):按目标序号各自开合 */
  const [waitOpen, setWaitOpen] = useNumberSetMemory(memScope, `tool-wait:${entry.key}`);
  /** 办公模式(ui-mode.ts):行不可展开(read 行整行开文件=跳转保留);文件行去 +/- 统计;非跳转行只显
   *  类动词头(「执行了命令」),命令/目标原文不显 */
  const office = useUiMode() === 'office';
  /** 三期 §4.5:快照分页剥 result.full——展开且缺 full 时按 seq 单条拉观测端点;
   *  ''=已拉且无 full(回落 text),undefined=未拉。live 帧自带 full 不触发 */
  const [fetchedFull, setFetchedFull] = useState<string | undefined>(undefined);
  /** G7 diff 拉取态:undefined=未拉/在途(null 前先示右列现内容);null=拉取失败(退单列现内容);
   *  对象=成功(diff2html 面板)。拉一次缓存——折叠再展开不重拉 */
  const [diff, setDiff] = useState<DiffResp | null | undefined>(undefined);
  /** 工具结果图片查看浮层(插件体系图片通道;组件自持——ToolEntryView 主对话/agents
   *  页签两消费面无差别直用,不依赖页级回调接线)。undefined=关;关闭即清(浮层卸载) */
  const [lightbox, setLightbox] = useState<string | undefined>(undefined);
  // P11 T7 渲染中立:字段单源(entry.name/input/result/status 直映),渲染记号与截断全是本组件职责
  const toolName = entry.name ?? '';
  const input: Record<string, unknown> = entry.input ?? {};
  const entrySeq = entry.key.startsWith('k') ? Number(entry.key.slice(1)) : NaN;
  useEffect(() => {
    if (!expanded || fetchedFull !== undefined) return;
    if (entry.result?.full !== undefined || !Number.isInteger(entrySeq) || entrySeq <= 0) return;
    if (typeof conn.fetchObservation !== 'function') return; // 测试桩/旧 daemon:优雅回落 text
    let alive = true;
    void conn.fetchObservation(sessionId, entrySeq).then(
      (o) => {
        if (alive) setFetchedFull(o.full ?? '');
      },
      () => {
        if (alive) setFetchedFull('');
      },
    );
    return () => {
      alive = false;
    };
  }, [expanded, entrySeq, fetchedFull, entry.result?.full, conn, sessionId]);
  const resultText = entry.result?.full ?? (expanded ? fetchedFull : undefined) ?? entry.result?.text ?? '';
  /** 折叠态展开体仍常挂 DOM（grid 0fr 仅视觉收起）：长观测先渲染短文本，展开后再渲染完整观测（与 agent 同长度） */
  const bodyResultText = expanded || resultText.length <= 4096 ? resultText : (entry.result?.text ?? '');
  const path = typeof input.path === 'string' && input.path !== '' ? input.path : undefined;
  const command = toolName === 'exec' && typeof input.command === 'string' && input.command !== '' ? input.command : undefined;
  const target = toolTargetOf(toolName, input);
  /** skill 回执元数据(File=实际 SKILL.md/skill.md 路径;旧档无 File 行时回落 resolveSkill/目录拼接) */
  const skillResultMeta = toolName === 'skill' ? parseSkillResult(resultText).meta : null;
  const skillId = typeof input.id === 'string' && input.id !== '' ? input.id : skillResultMeta?.id ?? target ?? '';
  const openSkillFile = (): void => {
    if (onOpenFile === undefined) return;
    if (skillResultMeta?.file !== undefined && skillResultMeta.file !== '') {
      onOpenFile(skillResultMeta.file);
      return;
    }
    const dir = skillResultMeta?.directory;
    const fallback = dir !== undefined && dir !== ''
      ? `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}SKILL.md`
      : undefined;
    if (skillId !== '' && root !== undefined && root !== '' && typeof conn.resolveSkill === 'function') {
      void conn.resolveSkill(skillId, root).then(
        (r) => {
          if (r.state === 'effective') onOpenFile(r.file);
          else if (fallback !== undefined) onOpenFile(fallback);
        },
        () => { if (fallback !== undefined) onOpenFile(fallback); },
      );
      return;
    }
    if (fallback !== undefined) onOpenFile(fallback);
  };
  /** 文件写入/编辑分型(G14):折叠=文件名+相对路径+diff stat,展开=diff 面板;read 分型:整行=打开文件标签 */
  const isWrite = (toolName === 'write' || toolName === 'edit') && path !== undefined;
  const isRead = toolName === 'read' && path !== undefined && onOpenFile !== undefined;
  /** read 图片分型:结果只是 [image] 说明——行=可折叠展开(展开体重读图片显),
   *  普通 read 文件行维持「整行=打开文件标签」既有面 */
  const isReadImage = toolName === 'read' && path !== undefined && resultText.trim().startsWith('[image]');
  const fileLabel = path !== undefined ? fileLabelOf(path, root) : undefined;
  /** G14.171 spawn 子智能体名(label 必传,无 agent_id 回退)——运行态文案与折叠行链接共用 */
  const spawnAgentName =
    toolName === 'spawn' && typeof input.label === 'string' && input.label !== '' ? input.label : '';
  /** 后台 spawn/dispatch 分派 id(回执 `<id> started in background/moved to background` 单点解析)
   *  ——折叠行链接第 4 参开档按分派级唯一键寻址(同 label 异分派各开各档);同步 spawn 无回执 id=undefined */
  const spawnActivityKey =
    toolName === 'spawn' || toolName === 'dispatch_task' ? backgroundTaskIdOf(resultText) : undefined;
  /** create_agent_teammate 成员名(name 必填)——与 spawn 同款:运行态文案+折叠行蓝色链接 */
  const teammateName =
    toolName === 'create_agent_teammate' && typeof input.name === 'string' && input.name !== '' ? input.name : '';
  /** create_agent_team 队名——折叠行「创建智能体团队 {name}」;运行态同构 */
  const teamName =
    toolName === 'create_agent_team' && typeof input.name === 'string' && input.name !== '' ? input.name : '';
  /** exit_plan 交稿行（交稿协议）：计划名+计划文件链接。path 只在回放合成链行（宿主 appendChain
   *  时入参 {name,path}）;live fork 帧入参是模型出牌原文 {name,doc} 无 path——链接降级纯文本,
   *  live 期点击入口归确认卡头链接（PlanCard） */
  const planName = toolName === 'exit_plan' && typeof input.name === 'string' && input.name !== '' ? input.name : '';
  const planFilePath = toolName === 'exit_plan' && path !== undefined && onOpenFile !== undefined ? path : undefined;
  /** send_agent_team_message 收件人与正文(展开体显示正文;折叠行只跟收件人名) */
  const messageTo =
    toolName === 'send_agent_team_message' && typeof input.to === 'string' && input.to !== '' ? input.to : '';
  const messageText =
    toolName === 'send_agent_team_message' && typeof input.text === 'string' ? input.text : '';
  /** 跨 Sunx 投递行：入参 to 是稳定 ID，目标名由程序按 ID 查会话/群清单补全，不解析回执文本 */
  const sunxSendText = toolName === 'send_sunx_messages' && typeof input.text === 'string' ? input.text : '';
  const sunxSendId = toolName === 'send_sunx_messages' && typeof input.to === 'string' ? input.to : '';
  const sunxSendName = useSunxTargetName(conn, sunxSendId) ?? '';
  const sunxSendLabel = sunxSendName !== '' ? sunxSendName : sunxSendId;
  /** 收件人=主会话 leader:点击开智能体团队定位该队(「发送团队消息两模式都可点」——
   *  成员收件人开其转录页) */
  const messageToLeader = messageTo === 'leader';
  const messageToLabel = messageToLeader ? 'leader' : messageTo;
  /** G14.172 等待行任务名(taskNameOf 单点解析)——用户裁决「等待任务显示任务名称,不要用 id」;保留 id 供链接定位。
   *  task_wait=后台账本;agent_team_task_wait=板任务——点击路由前缀分立 */
  const waitTasks = toolName === 'task_wait' || toolName === 'agent_team_task_wait'
    ? (Array.isArray(input.taskIds) ? (input.taskIds as unknown[]) : [])
        .filter((x): x is string => typeof x === 'string' && x !== '')
        .map((id) => {
          // 类型随映射走(「区分等待后台命令/等待子智能体」):exec=后台命令,
          // spawn(含未带 kind 的旧映射)=子智能体;未入映射=undefined 不可辨
          const ref = taskAgentOf !== undefined ? taskAgentOf(id) : undefined;
          const kind = ref !== undefined ? (ref.kind ?? 'subagent') : undefined;
          return { id, kind: kind as 'exec' | 'subagent' | undefined, name: taskNameOf !== undefined ? taskNameOf(id) : id };
        })
    : [];
  /** task_wait 行动词(「一行一个目标,区分后台命令/子智能体」):逐目标按类
   *  分型×运行/完成两态——运行态=正在等待后台命令/子智能体(流光),完成态=等待后台命令/子智能体;
   *  不可辨回落泛称(等待任务/正在等待任务)。office 模式沿用既有行不掺此型 */
  const waitLineVerb = toolName === 'task_wait' && !office
    ? (kind: 'exec' | 'subagent' | undefined): string => {
        if (executing) {
          if (kind === 'exec') return t('Waiting for background commands', '正在等待后台命令');
          if (kind === 'subagent') return t('Waiting for subagents', '正在等待子智能体');
          return t('Waiting for tasks', '正在等待任务');
        }
        if (kind === 'exec') return t('Waited for background commands', '等待后台命令');
        if (kind === 'subagent') return t('Waited for subagents', '等待子智能体');
        return t('Wait for task', '等待任务');
      }
    : undefined;
  /** 整行动词(null=等全部在跑,类不可辨):等待后台任务;运行态由 runningLabel 分型(正在等待后台任务) */
  const waitVerb = toolName === 'task_wait' && !office
    ? (() => {
        const c = waitClassOf(input.taskIds, taskAgentOf);
        if (c === 'mixed' || c === 'any') return t('Waiting on background tasks', '等待后台任务');
        return undefined;
      })()
    : undefined;
  /** 办公模式 task_wait:只显具名后台命令(exec purpose,链接开后台任务页签)与子智能体
   *  (链接开转录页),均在「等待任务」后列出;命令原文任务不显——全为无名时只显「等待了任务」 */
  const officeAgentWaits = office && toolName === 'task_wait' && taskAgentOf !== undefined
    ? waitTasks.flatMap((w) => {
        const a = taskAgentOf(w.id);
        return a !== undefined ? [{ ...a, id: w.id }] : [];
      })
    : [];
  /** get_agent_team_board 折叠行队名:回执 team=... 去重 → 队名解析;无 team 行且会话仅一队时回落该队 */
  const boardTeamRefs = (() => {
    if (toolName !== 'get_agent_team_board') return [] as Array<{ ref: string; name: string }>;
    const ids = [...new Set([...resultText.matchAll(/\bteam=([^\s\]]+)/g)].map((m) => m[1]!))];
    if (ids.length > 0) {
      return ids.map((id) => ({ ref: id, name: teamNameOf !== undefined ? teamNameOf(id) : id }));
    }
    if (teams !== undefined && teams.length === 1) {
      const only = teams[0]!;
      return [{ ref: only.teamId, name: only.name !== '' ? only.name : only.teamId }];
    }
    return [] as Array<{ ref: string; name: string }>;
  })();
  /** G14.214 task_* 折叠行/运行态任务名：input.taskId 经 taskNameOf 单点解析（board 直查→转录映射→短 id 兜底，
   *  与 task_wait G14.172 同口径）；set_dependency 额外解析 dependsOn（「任务 ← 依赖目标」双名）。
   *  缺 taskId/解析器（测试桩、种子条旧格式）不进该分型，回落默认动词行。
   *  「停止行显示命令原文不是任务名」：task_stop 人名优先走 taskAgentOf
   *  （后台命令 purpose/后台 spawn goal 转录映射，taskOpNameOf 内部先于回执 label） */
  const taskOpName = taskOpNameOf(toolName, input, resultText, taskNameOf, taskAgentOf);
  /** 分派回执双通道(「子智能体分派行不显示蓝链/分派任务怎么不显示超链接」):
   *  fork=「<id> started in background — <name> (output: ...)」、team=「board task <id> created (team ...)」
   *  ——两种形态各取 id(fork 支无 "task" 前缀);名=入参 label(必传,无 agent_id 回退) */
  const dispatchReceipt = toolName === 'dispatch_task' ? (/(\S+) started in background/.exec(resultText) ?? /task (\S+) created/.exec(resultText)) : null;
  const dispatchReceiptId = dispatchReceipt !== null ? (dispatchReceipt[1] ?? dispatchReceipt[2]) : undefined;
  const dispatchLabel = toolName === 'dispatch_task' && typeof input.label === 'string' && input.label !== '' ? input.label : '';
  const taskOpDepName = taskOpDepNameOf(input, taskNameOf);
  /** P11 全工具双态:executing 读三态 status(md 占位 `...` 判定退役)——pending/running=执行中
   *  (流光+「正在...」),done(缺省终态)=各型折叠行 */
  const executing = entry.status === 'pending' || entry.status === 'running';
  const resultStat = isWrite ? writeStatOf(resultText) : {};
  const stat = isWrite && executing && resultStat.added === undefined ? streamingWriteStat(toolName, input) : resultStat;
  const runningLabel = runningLabelOf({ toolName, input, spawnAgentName, teammateName, teamName, messageTo, messageToLabel, target, taskOpName, planName });


  /** 展开且可寻址(callId 在场——无 callId 面不拉)即异步拉 diff;折叠即弃在途应答
   *  (面板已不在场),重展开重拉;已缓存(diff≠undefined)不重拉 */
  useEffect(() => {
    if (!expanded || isWrite !== true || diff !== undefined) return;
    if (executing) return; // 生成/执行期直接吃 input 部分 diff 预览；结果落定后再拉冻结快照
    if (callId === undefined && path === undefined) return; // 两无:无从寻快照(理论不可达)
    if (typeof conn.fetchDiff !== 'function') return; // 测试桩/旧 daemon：回落 input 侧 diff
    // G14.4:种子回放行无 callId——占位 id + path 随参,daemon 按 journal snapshots 行回退真 pre-image
    const cid = callId ?? 'replay';
    let alive = true;
    conn.fetchDiff(sessionId, cid, path).then(
      (d) => {
        if (alive) setDiff(d);
      },
      () => {
        if (alive) setDiff(null); // 404 无快照/会话已回收等——退单列现内容
      },
    );
    return () => {
      alive = false;
    };
  }, [expanded, isWrite, executing, callId, diff, conn, sessionId]);

  /** 折叠行主体(G14 分型;运行态=流光动词标签+目标内容同行——spawn/skill/
 *  taskOp 的流光标签已含目标名故不重示):文件工具=文件名+相对路径(+stat);exec=完整命令;其余=动词+目标 */
  const createTaskTitle = toolName === 'create_agent_team_task' && typeof input.title === 'string' ? input.title : '';
  const hideTargetWhileRunning = executing && (
    toolName === 'spawn' || toolName === 'create_agent_teammate' || toolName === 'create_agent_team'
    || toolName === 'send_agent_team_message'
    || toolName === 'send_sunx_messages'
    || (toolName === 'create_agent_team_task' && createTaskTitle !== '')
    || toolName === 'skill' || taskOpName !== undefined
  );
  /** 操作说明(模型自拟,对话语言):插件工具=整行标题替换工具名+参数;exec=描述头(编程模式附命令,
   *  办公模式只显描述);无说明回落既有分型 */
  const purpose = toolPurposeOf(toolName, input);
  const purposeHead = purpose !== undefined ? (
    executing ? (
      <span className="tool-verb exec-running">
        <span className="exec-running-text">{purpose}</span>
      </span>
    ) : (
      <span className="tool-verb tool-purpose">{purpose}</span>
    )
  ) : null;
  const verbSpan = purposeHead !== null ? purposeHead : executing ? (
    // G14.88 纯流光文字(去工具图标+波纹框——双图标视感,用户裁定)
    // spawn 运行态同样带子智能体蓝链(「同步分派也要显示分派的超链接,分派成功
    // 即更新显示 分派子智能体 {}」)——名到场(分派已受理)即链,同步等待只是等待,流式照常
    <span className="tool-verb exec-running">
      <span className="exec-running-text">
        {executing && toolName === 'spawn' && spawnAgentName !== '' && onOpenAgent !== undefined ? (
          <>
            {t('Subagent', '子智能体')}
            <span
              role="button"
              tabIndex={-1}
              className="tool-file-base tool-agent-link"
              onClick={(e) => {
                e.stopPropagation();
                onOpenAgent(spawnAgentName, spawnAgentName, typeof input.prompt === 'string' ? input.prompt : undefined, spawnActivityKey);
              }}
            >
              {' '}{spawnAgentName}
            </span>
          </>
        ) : runningLabel}
      </span>
    </span>
  ) : toolName === 'ask_question' ? (
    <span className="tool-verb">{zhToolName(toolName)}</span>
  ) : toolName === 'todo_write' ? (
    <span
      className="tool-verb"
      role={onOpenTodos !== undefined ? 'button' : undefined}
      tabIndex={onOpenTodos !== undefined ? -1 : undefined}
      style={onOpenTodos !== undefined ? { cursor: 'pointer' } : undefined}
      onClick={(e) => {
        if (onOpenTodos === undefined) return;
        e.stopPropagation();
        const arr = Array.isArray(input.todos) ? (input.todos as Array<Record<string, unknown>>) : [];
        onOpenTodos(arr.map((o) => ({ text: String((o ?? {}).text ?? ''), status: String((o ?? {}).status ?? 'pending') })));
      }}
    >
      {zhToolName(toolName)}
    </span>
  ) : toolName === 'report_artifacts' ? (
    // kind 化:登记产物行——点名字开侧栏产物页签(普通名+指针,stopPropagation 防折叠行误触;非蓝链)
    <span
      className="tool-verb"
      role={onOpenArtifacts !== undefined ? 'button' : undefined}
      tabIndex={onOpenArtifacts !== undefined ? -1 : undefined}
      style={onOpenArtifacts !== undefined ? { cursor: 'pointer' } : undefined}
      onClick={(e) => {
        if (onOpenArtifacts === undefined) return;
        e.stopPropagation();
        onOpenArtifacts();
      }}
    >
      {zhToolName(toolName)}
    </span>
  ) : toolName === 'spawn' || (toolName === 'task_wait' && !office) ? (
    // 「动词在前,命名准确」:专用动词分支收敛 zhToolName 单点(EN 规范化标签,
    // 不再露原始名——ask/todo 两支保留自定义交互面,文字同源 zhToolName)。
    // task_wait 动词按等待类型分型,不可辨回落泛称
    <span className="tool-verb">{waitVerb ?? zhToolName(toolName)}</span>
  ) : office && !isOfficeStandaloneTool(toolName) && !(toolName === 'read' && path !== undefined) && officeAgentWaits.length === 0 ? (
    <span className="tool-verb">{officeSingleLabel(toolName)}</span>
  ) : (
    <span className="tool-verb">{zhToolName(toolName)}</span>
  );
  /** 办公模式非跳转行:动词头即全部(命令/目标原文不进折叠行) */
  const officeBare = office && !isOfficeStandaloneTool(toolName) && !(toolName === 'read' && path !== undefined) && officeAgentWaits.length === 0
    && toolName !== 'load_agent_teams' && toolName !== 'load_subagent' && toolName !== 'skill'; // 加载团队/子智能体/技能:保留名称
  // 只显说明:插件工具恒是;exec 仅办公模式(编程模式=说明头+命令明细,沿用下方命令分支)
  // 只显说明:插件/MCP 类恒是;exec 仅办公模式(编程=说明头+命令明细)。跳转保留集(spawn/团队/文件/
  // 计划/待办/问询/等待团队任务)不吞——行内链接是入口(「发送团队消息两模式都可点」)
  const purposeOnly = purpose !== undefined && !isOfficeStandaloneTool(toolName) && (toolName !== 'exec' || office);
  const collapsed = purposeOnly ? purposeHead : officeBare ? verbSpan : (
    <>
      {verbSpan}
      {path !== undefined && (isWrite || toolName === 'read') ? (
        <>
          {/* G14.4 行序:动词+文件图标+文件名+相对路径(+stat);结果不进折叠行 */}
          {' '}
          <FileIcon path={path} />
          {' '}
          {(isWrite || toolName === 'read') && onOpenFile !== undefined ? (
            <span
              role="button"
              tabIndex={-1}
              className="tool-file-base tool-file-link"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFile(path);
              }}
            >
              {fileLabel!.base}
              {fileLabel!.dir !== '' && <span className="tool-file-rel">{' '}{fileLabel!.dir}</span>}
            </span>
          ) : (
            <>
              <span className="tool-file-base">{fileLabel!.base}</span>
              {fileLabel!.dir !== '' && <span className="tool-file-rel">{' '}{fileLabel!.dir}</span>}
            </>
          )}
          {isWrite && !office && stat.added !== undefined && <span className="tool-stat tool-stat-add">{' '}{stat.added}</span>}
          {isWrite && !office && stat.removed !== undefined && <span className="tool-stat tool-stat-del">{' '}{stat.removed}</span>}
        </>
      ) : !hideTargetWhileRunning && toolName === 'ask_question' ? (
        /* G14.82:折叠行直接示问题文本(问询即内容,非动词+目标) */
        <span className="tool-file-base tool-cmd">{' '}{typeof input.question === 'string' ? input.question : ''}</span>
      ) : !hideTargetWhileRunning && toolName === 'todo_write' ? (
        /* 「工具显示 更新待办 {待办名称}」「能够支持蓝色跳转」:折叠行目标位
           显模型自拟清单标题(todo_write.title)为蓝链——点击开待办页签并按标题定位该待办;
           无标题(旧批次/模型未给)回落 G14.199「完成/总数」灰字,展开体不变(本地化三态清单) */
        (() => {
          const title = typeof input.title === 'string' ? input.title.trim() : '';
          const arr = Array.isArray(input.todos) ? (input.todos as Array<Record<string, unknown>>) : [];
          if (title !== '') {
            return (
              <span
                role={onOpenTodos !== undefined ? 'button' : undefined}
                tabIndex={onOpenTodos !== undefined ? -1 : undefined}
                className="tool-file-base tool-agent-link todo-title-link"
                onClick={(e) => {
                  if (onOpenTodos === undefined) return;
                  e.stopPropagation(); // 定位点击不折叠行
                  onOpenTodos(arr.map((o) => ({ text: String((o ?? {}).text ?? ''), status: String((o ?? {}).status ?? 'pending') })), title);
                }}
              >
                {' '}{title}
              </span>
            );
          }
          const done = arr.filter((o) => (o ?? {}).status === 'completed').length;
          return <span className="tool-file-base tool-cmd">{' '}{done}/{arr.length}</span>;
        })()
      ) : !hideTargetWhileRunning && toolName === 'exit_plan' ? (
        /* 交稿行：计划名蓝色链接开侧栏计划文件（planFilePath 在场=回放合成行;live fork 帧无
           path 降级纯文本,点击入口归确认卡头链接） */
        planName !== '' && planFilePath !== undefined && onOpenFile !== undefined ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenFile(planFilePath);
            }}
          >
            {' '}{planName}
          </span>
        ) : planName !== '' ? (
          /* live 帧无 path(模型出牌原文 {name,doc};path 只在回放合成行)——点击经计划清单按名寻路
             (conn.sessionPlans,修订覆盖写=同会话单份,名命中即最新计划);测试桩无此法静默零操作 */
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              if (typeof conn.sessionPlans !== 'function') return;
              // 拉取失败（会话已回收/档读失）降级无操作——本组件无 op-error 通道（fetchDiff 404 退单列同款口径）；
              // 名未命中退开最新一份兜底（修订覆盖写=同会话单份）
              void conn.sessionPlans(sessionId).then((r) => {
                const hit = r.plans.find((pl) => pl.name === planName) ?? r.plans[0];
                if (hit !== undefined && onOpenFile !== undefined) onOpenFile(hit.path);
              }).catch(() => {});
            }}
          >
            {' '}{planName}
          </span>
        ) : null
      ) : !hideTargetWhileRunning && toolName === 'create_agent_team' ? (
        /* 折叠行「创建智能体团队 {name}」——队名蓝色链接开指定队卡 */
        teamName !== '' && onOpenTask !== undefined ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              const idHit = /teamId=([^\s);,]+)/.exec(resultText);
              onOpenTask(`team:${idHit !== null ? idHit[1]! : teamName}`);
            }}
          >
            {' '}{teamName}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">{teamName !== '' ? ` ${teamName}` : ''}</span>
        )
      ) : !hideTargetWhileRunning && toolName === 'get_agent_team_board' ? (
        /* 看板后跟队名链接(回执 team= 解析);点开指定队卡;多链接均分省略 */
        boardTeamRefs.length > 0 && onOpenTask !== undefined ? (
          <span className="tool-link-list">
            {boardTeamRefs.map((team, i) => (
              <Fragment key={`${team.ref}:${i}`}>
                {i > 0 ? <span className="tool-link-sep" aria-hidden="true">, </span> : null}
                <span
                  role="button"
                  tabIndex={-1}
                  className="tool-file-base tool-agent-link tool-link-chip"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTask(`team:${team.ref}`);
                  }}
                >
                  {team.name}
                </span>
              </Fragment>
            ))}
          </span>
        ) : boardTeamRefs.length > 0 ? (
          <span className="tool-file-base tool-cmd">{' '}{boardTeamRefs.map((x) => x.name).join(', ')}</span>
        ) : null
      ) : !hideTargetWhileRunning && toolName === 'create_agent_team_task' ? (
        /* 折叠行带任务名;任务名=蓝色链接,点开智能体团队定位高亮对应卡 */
        onOpenTask !== undefined && typeof input.title === 'string' && input.title !== '' ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              // 回执名优先形态 `task "..." created (id=task-xxx)`——按 id= 取真 id,旧形态兜底
              const created = /id=(\S+)/.exec(resultText) ?? /task (\S+) created/.exec(resultText);
              const id = created !== null ? created[1]!.replace(/[);,].*$/, '') : (input.title as string);
              onOpenTask(id);
            }}
          >
            {' '}{input.title}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">
            {typeof input.title === 'string' ? ` ${input.title}` : ''}
          </span>
        )
      ) : !hideTargetWhileRunning && toolName === 'spawn' ? (
        /* G14.166 折叠行带子智能体名(G14.171:蓝色链接,点开对应 agent 只读标签页) */
        spawnAgentName !== '' && onOpenAgent !== undefined ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation(); // 不触发行展开
              // 任务说明禁止截断——开签 task 兜底仍传全量 prompt(与 harness
              // 现发的 taskBand 双通道;截断即「任务说明被拦腰砍」)
              onOpenAgent(spawnAgentName, spawnAgentName, typeof input.prompt === 'string' ? input.prompt : undefined, spawnActivityKey);
            }}
          >
            {' '}{spawnAgentName}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">{spawnAgentName !== '' ? ` ${spawnAgentName}` : ''}</span>
        )
      ) : !hideTargetWhileRunning && toolName === 'create_agent_teammate' ? (
        /* 折叠行带成员名(蓝色链接同 spawn,点开对应 agent 只读标签页) */
        teammateName !== '' && onOpenAgent !== undefined ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation(); // 不触发行展开
              onOpenAgent(teammateName, teammateName, typeof input.prompt === 'string' ? input.prompt : undefined); // 任务说明不截断(同 spawn)
            }}
          >
            {' '}{teammateName}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">{teammateName !== '' ? ` ${teammateName}` : ''}</span>
        )
      ) : !hideTargetWhileRunning && toolName === 'send_agent_team_message' ? (
        /* 折叠行带收件人名:成员名点开其转录页;leader 点开智能体团队定位该队(单队会话直达队卡);正文进展开体 */
        messageToLeader && (onOpenLeader !== undefined || onOpenTask !== undefined) ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenLeader !== undefined) onOpenLeader({ text: messageText });
              else onOpenTask?.(`team:${teams !== undefined && teams.length === 1 ? teams[0]!.teamId : ''}`);
            }}
          >
            {' '}{messageToLabel}
          </span>
        ) : messageTo !== '' && !messageToLeader && onOpenAgent !== undefined ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenAgent(messageTo, messageTo);
            }}
          >
            {' '}{messageTo}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">{messageTo !== '' ? ` ${messageToLabel}` : ''}</span>
        )
      ) : !hideTargetWhileRunning && toolName === 'send_sunx_messages' ? (
        /* 跨 Sunx 投递行：目标实例蓝色名（点击打开目标会话并定位该条气泡；正文进展开体） */
        sunxSendLabel !== '' && onOpenSunxBubble !== undefined ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenSunxBubble(sunxSendId, sunxSendText);
            }}
          >
            {' '}{sunxSendLabel}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">{sunxSendLabel !== '' ? ` ${sunxSendLabel}` : ''}</span>
        )
      ) : !hideTargetWhileRunning && officeAgentWaits.length > 0 ? (
        <span className="tool-link-list">
          {officeAgentWaits.map((a, i) => (
            <Fragment key={`${a.name}:${i}`}>
              {i > 0 ? <span className="tool-link-sep" aria-hidden="true">, </span> : null}
              {/* 具名后台命令(exec purpose)=链接开后台任务页签定位(编程模式同款);子智能体=链接开转录页 */}
              {a.kind === 'exec' && onOpenTask !== undefined ? (
                <span
                  role="button"
                  tabIndex={-1}
                  className="tool-file-base tool-agent-link tool-link-chip"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTask(`bg:${a.id}`);
                  }}
                >
                  {a.name}
                </span>
              ) : a.kind === 'exec' || onOpenAgent === undefined ? (
                <span className="tool-file-base tool-cmd">{a.name}</span>
              ) : (
              <span
                role="button"
                tabIndex={-1}
                className="tool-file-base tool-agent-link tool-link-chip"
                onClick={(e) => {
                  e.stopPropagation();
                  // a.id=账本 taskId(=wire subagentTaskId):转录档按分派级唯一键寻址
                  onOpenAgent(a.name, a.name, a.prompt, a.kind === 'subagent' ? a.id : undefined);
                }}
              >
                {a.name}
              </span>
              )}
            </Fragment>
          ))}
        </span>
      ) : !hideTargetWhileRunning && toolName === 'task_wait' ? (
        /* G14.167 null=等全部在跑(显式数组的逐目标行走 collapsed 首分支,不经此处) */
        <span className="tool-file-base tool-cmd">
          {' '}{Array.isArray(input.taskIds) ? '' : t('all background tasks', '全部后台任务')}
        </span>
      ) : !hideTargetWhileRunning && toolName === 'agent_team_task_wait' ? (
        /* 板等待:链接开智能体团队定位对应任务卡(与 task_wait 后台账本分立) */
        waitTasks.length > 0 && onOpenTask !== undefined ? (
          <span className="tool-link-list">
            {waitTasks.map((task, i) => (
              <Fragment key={`${task.id}:${i}`}>
                {i > 0 ? <span className="tool-link-sep" aria-hidden="true">, </span> : null}
                <span
                  role="button"
                  tabIndex={-1}
                  className="tool-file-base tool-agent-link tool-link-chip"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTask(task.id);
                  }}
                >
                  {task.name}
                </span>
              </Fragment>
            ))}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">
            {' '}
            {waitTasks.length > 0
              ? waitTasks.map((x) => x.name).join(', ')
              : Array.isArray(input.taskIds)
                ? ''
                : t('all board tasks', '全部团队任务')}
          </span>
        )
      ) : !hideTargetWhileRunning && toolName === 'dispatch_task' && dispatchLabel !== '' ? (
        /* 分派回执行(「分派任务要和子智能体一样显示蓝色任务名和超链接」):
           名=入参 label 蓝链——dispatch=分派一次性子智能体(harness spawnBackground 单源),
           点开子智能体页签定位(「分派任务也要跳转到子智能体页签」;
           bgsub: 前缀=openSubagentFocus;id 取自回执——入参无 taskId 面);回执全文仍在展开体 */
        onOpenTask !== undefined && dispatchReceiptId !== undefined ? (
          <span
            role="button"
            tabIndex={-1}
            className="tool-file-base tool-agent-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTask(`bgsub:${dispatchReceiptId}`);
            }}
          >
            {' '}{dispatchLabel}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">{' '}{dispatchLabel}</span>
        )
      ) : !hideTargetWhileRunning && taskOpName !== undefined ? (
        /* G14.214 task_* 折叠行带任务名(链接开板高亮;set_dependency 双名「任务 ← 依赖目标」);多链接均分省略。
         *  task_stop=后台账本(与 task_wait 同 bg: 前缀),其余板面工具开智能体团队 */
        onOpenTask !== undefined ? (
          <span className="tool-link-list">
            <span
              role="button"
              tabIndex={-1}
              className="tool-file-base tool-agent-link tool-link-chip"
              onClick={(e) => {
                e.stopPropagation();
                const id = typeof input.taskId === 'string' ? input.taskId : taskOpName;
                onOpenTask(toolName === 'task_stop' ? `bg:${id}` : id);
              }}
            >
              {taskOpName}
            </span>
            {taskOpDepName !== undefined && (
              <>
                <span className="tool-link-sep" aria-hidden="true"> ← </span>
                <span
                  role="button"
                  tabIndex={-1}
                  className="tool-file-base tool-agent-link tool-link-chip"
                  onClick={(e) => {
                    e.stopPropagation();
                    const id = typeof input.dependsOn === 'string' ? input.dependsOn : taskOpDepName;
                    onOpenTask(id);
                  }}
                >
                  {taskOpDepName}
                </span>
              </>
            )}
            {toolName === 'assign' && typeof input.assignee === 'string' && input.assignee !== '' && onOpenAgent !== undefined && (
              <>
                <span className="tool-link-sep" aria-hidden="true"> · </span>
                <span
                  role="button"
                  tabIndex={-1}
                  className="tool-file-base tool-agent-link tool-link-chip"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenAgent(input.assignee as string, input.assignee as string);
                  }}
                >
                  {input.assignee as string}
                </span>
              </>
            )}
          </span>
        ) : (
          <span className="tool-file-base tool-cmd">
            {' '}{taskOpName}
            {taskOpDepName !== undefined && ` ← ${taskOpDepName}`}
          </span>
        )
      ) : command !== undefined ? (
        /* G14.50:展开态不重复命令文本(下方 $ 行已完整示出) */
        <span className="tool-file-base tool-cmd">{' '}{command}</span>
      ) : !hideTargetWhileRunning && toolName === 'skill' ? (
        /* 技能名=蓝链:点击打开实际命中的 skill.md/skill.md 文件页签(与 read/exit_plan 同款) */
        target !== undefined ? (
          onOpenFile !== undefined ? (
            <span
              role="button"
              tabIndex={-1}
              className="tool-file-base tool-agent-link"
              onClick={(e) => {
                e.stopPropagation();
                openSkillFile();
              }}
            >
              {' '}{target}
            </span>
          ) : (
            <span className="tool-file-base tool-cmd">{' '}{target}</span>
          )
        ) : null
      ) : !hideTargetWhileRunning && target !== undefined ? (
        /* G14.168 目标字段(MCP 等未登记工具回退原名+目标) */
        <span className="tool-file-base tool-cmd">{' '}{target}</span>
      ) : null}
    </>
  );
  /** 办公模式不可展开:read 文件行整行跳转保留,其余点击无动作;ask_question 例外——展开体是
   *  问题/选项/回答(用户内容,无命令输出与 diff),办公模式同样需要回看 */
  const officeExpandable = toolName === 'ask_question';
  const expandable = (!office || officeExpandable) && (!isRead || isReadImage);
  const bodyMounted = !office || officeExpandable;

  /** task_wait 逐目标行(「chevron 贴名/两任务分开展开详情/行距和其他一样」):
   *  每目标=独立完整 .entry.entry-tool 行(行距吃条目间既有配对规则,与普通工具行同节奏),行内=
   *  图标+动词(分型×两态)+名链接+chevron(内联贴名,同普通行——此前 stack 版 chevron 被撑到行右缘);
   *  各自展开各自回执(splitWaitReceipts 按 `<id> (` 行锚切块,tool-io-pre 与通用展开体同款卡片);
   *  运行态/回执未落=不可展开(无 chevron)。null=等全部(无显式目标)不经此支维持单行 */
  if (toolName === 'task_wait' && !office && waitTasks.length > 0) {
    const receipts = splitWaitReceipts(resultText, waitTasks.map((w) => w.id));
    return (
      <>
        {waitTasks.map((task, i) => {
          const verb = waitLineVerb !== undefined ? waitLineVerb(task.kind) : zhToolName(toolName);
          const receipt = executing ? undefined : receipts.get(task.id);
          const expandableRow = receipt !== undefined && receipt !== '';
          const open = waitOpen.has(i);
          return (
            <div key={`${task.id}:${i}`} className={`entry entry-tool${open ? ' open' : ''}`} data-tool="task_wait">
              <button
                type="button"
                className="tool-summary"
                aria-expanded={expandableRow ? open : undefined}
                onClick={() => {
                  if (!expandableRow) return;
                  setWaitOpen((cur) => {
                    const next = new Set(cur);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    return next;
                  });
                  window.dispatchEvent(new Event('sx-row-toggle')); // 贴地时展开/收起→滚动跟随(use-chat-scroll)
                }}
              >
                <ToolIcon verb="task_wait" />
                {executing ? (
                  <span className="tool-verb exec-running">
                    <span className="exec-running-text">{verb}</span>
                  </span>
                ) : (
                  <span className="tool-verb">{verb}</span>
                )}
                <span
                  role="button"
                  tabIndex={-1}
                  className="tool-file-base tool-agent-link tool-link-chip"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTask?.(task.kind === 'subagent' ? `bgsub:${task.id}` : `bg:${task.id}`);
                  }}
                >
                  {task.name}
                </span>
                {expandableRow && <ChevronRight className="tool-chev" size={14} strokeWidth={1.75} aria-hidden="true" />}
              </button>
              {expandableRow && (
                <div className={`tool-body${open ? ' open' : ''}`} aria-hidden={!open}>
                  <div className="tool-body-inner">
                    <WaitReceiptPre text={receipt ?? ''} />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  }


  return (
    <div className={`entry entry-tool${expanded && bodyMounted ? ' open' : ''}`} data-tool={toolName || undefined} data-msg-to={messageToLeader ? 'leader' : messageTo !== '' ? messageTo : undefined} data-msg-text={messageText !== '' ? messageText : undefined}>
      <button
        type="button"
        className={`tool-summary${!expandable && !isRead ? ' tool-summary-static' : ''}`}
        aria-expanded={expandable ? expanded : undefined}
        onClick={() => {
          if (isRead && (!isReadImage || office)) onOpenFile?.(path!); // 办公模式读图行不可展开,整行开文件看图
          else if (!expandable) return;
          else {
            setExpanded((v) => !v);
            window.dispatchEvent(new Event('sx-row-toggle')); // 贴地时展开/收起→滚动跟随(use-chat-scroll)
          }
        }}
      >
        <ToolIcon verb={toolName} />
        {collapsed}
        {expandable && <ChevronRight className="tool-chev" size={14} strokeWidth={1.75} aria-hidden="true" />}
      </button>
      {/* 截图只在展开体回显(「去掉常驻显示的图片,保留内部的就可以」——
          折叠行不占版面;点击行展开即看) */}
      {/* 办公模式无展开体(命令/输出/diff 不入 DOM);ask 问答体例外 */}
      {bodyMounted && (
      <div className={`tool-body${expanded ? ' open' : ''}`} aria-hidden={!expanded}>
        <div className="tool-body-inner">
          {isReadImage && path !== undefined ? (
            <ReadImageBody path={path} />
          ) : (
            <ToolEntryBody
              entry={entry}
              toolName={toolName}
              input={input}
              executing={executing}
              resultText={bodyResultText}
              isWrite={isWrite}
              diff={diff}
              path={path}
              callId={callId}
              onOpenDiff={onOpenDiff}
              onOpenFile={onOpenFile}
              planName={planName}
              planFilePath={planFilePath}
              command={command}
              messageText={messageText}
              sunxTargetName={sunxSendName}
              onOpenImage={setLightbox}
            />
          )}
        </div>
      </div>
      )}
      {/* MCP Apps 交互资源独立于工具展开体（办公模式/折叠态同样可见；失败降级文本仍在工具体） */}
      {entry.ui !== undefined && (
        <Suspense fallback={<div className="sx-mcp-app-loading" role="status">{t('Loading interactive app...', '正在加载交互应用...')}</div>}>
          <McpAppHostLazy
            server={entry.ui.server}
            resourceUri={entry.ui.resourceUri}
            conn={conn}
            sessionId={sessionId}
            toolInput={input}
            toolResult={entry.result !== undefined ? { text: entry.result.full ?? entry.result.text, ok: entry.result.ok } : undefined}
            onSubmitMessage={onSubmitPlain}
          />
        </Suspense>
      )}
      {lightbox !== undefined && <ImageLightbox src={lightbox} onClose={() => setLightbox(undefined)} />}
    </div>
  );
});

/** task_wait 逐目标回执卡（多枚并存，各自挂滚动边缘渐隐） */
function WaitReceiptPre({ text }: { text: string }): JSX.Element {
  const ref = useScrollFadeRef<HTMLPreElement>();
  return <pre className="tool-io-pre" ref={ref}>{stripAnsi(text)}</pre>;
}

/** websearch stdout → 结构化条目(展开面链接化):格式=「N. 标题⏎ 空格+URL⏎ 摘要(可多行)」,
 *  记录界=下一行「N. 」;不匹配整段返回空数组(退回原文展示) */
export { type TodoBatch, toolTargetOf, commandRunningLabel, fileLabelOf, writeStatOf } from './tool-entry-data';
