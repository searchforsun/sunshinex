import type { AskUserRequest, AskUserSeam, Artifact, SurfaceCallSeam } from '../../types';
import { makeSurfaceCallTool } from './surface-call-tool';
import { buildDeclaredArtifact } from './artifact-collector';
import type { SnapshotEntry } from '../../session/journal';
import * as fs from 'fs';
import * as path from 'path';
import { RegisteredTool, CodedToolError, hostLocalRequested } from '../tools';
import { imageMimeOf, READ_IMAGE_MAX_BYTES } from '../../images';
import { SafetyChain } from '../security/chain';
import { ExecResult, ToolInput, TodoStatus } from '../../types';
import { Result } from '../../result';
import { KnowledgeBase } from '../knowledge/index';
import { SkillsFacade, skillHeader } from '../skills';
import { formatTeamCard, formatAgentCard, TeamsFacade } from '../teams';
import { recordSkillUsage } from '../skills/usage';
import { ReadGuard } from './read-guard';
import { resolveWebSearchProvider, WebSearchProvider } from './websearch';
import { ToolOutputArchive } from './output-archive';
import { TaskRegistry, wakeHintSuffix, type BackgroundTask } from '../tasks';
import { MemoryWriteSeam } from '../memory/writer';
import { MemoryScope } from '../memory/paths';
import { isRemoteRoot, remoteRootPathStrict } from '../../config/root-scheme';
import { userNotice } from '../../i18n';

/** 工具入参路径归一单点：绝对路径原样（信封即语义），相对路径按项目根解析——兑现 schema 声明的
 *  "relative to the project root"。缺此归一相对路径按 Node 进程 cwd 解析，从父目录启动会话时
 *  read/write 与 glob/exec（程序侧锚 root/execCwd）锚点分裂，出现「glob 看得到、read 读不到」。
 *  桩链兜底（C4 裁决·保留实现）：生产链 safePath 恒注入绝对路径使本函数恒 no-op，存活的理由是
 *  测试桩链直调 executor 时仍需相对路径归一；锚的是**装配根**而非安全链活动根（worktree 会话中
 *  与 safePath 的活动根语义有差——生产面不可达，桩面语义如此声明） */
function resolveProjectPath(root: string, p: string): string {
  if (isRemoteRoot(root)) {
    // 远程分支(审查 C-1 裁定,spec §3「daemon 禁对远程 root 跑本地 path API」):相对路径解析走
    // 字符串拼接——root 拆出远端绝对路径段后 `<path>/<rel>` POSIX '/',**禁 path.join**(会把
    // `ssh://host/...` 解成本地相对路径产杂交串)。严格形态(~ 不展开/非 '/' 开头归一化中文错误)。
    // **远端相对解析仅 POSIX 形态——Windows 远程须绝对路径**(登记演进)
    const base = remoteRootPathStrict(root);
    if (p.startsWith('/')) return p; // 远端绝对路径原样(信封即语义)
    return `${base.replace(/\/+$/, '')}/${p}`;
  }
  return path.isAbsolute(p) ? p : path.join(root, p);
}

/** host:'local' 路径校验单点（远程会话本机访问）：宿主机读取必须绝对路径——会话根
 *  归一（resolveProjectPath）是会话设备语义，宿主机没有对应根；相对路径给英文引导错误
 *  （工具结果入链=模型上下文，英文单语纪律），带目标示例防模型二次试错 */
function localAbsInput(raw: string): string {
  const p = raw.trim();
  if (!path.isAbsolute(p)) {
    throw new CodedToolError('INVALID_ARG', `host='local' reads require an absolute path on the daemon host (e.g. D:/sunshinex/... on Windows or /home/... on POSIX); got a relative path: ${raw}`);
  }
  return p;
}

/** write/edit host 入参归一（spec §4.1）：缺省/null/'session' 归会话设备，'local' 显式宿主机，其余拒绝 */
function allowedHost(v: unknown): 'session' | 'local' {
  if (v === undefined || v === null || v === 'session') return 'session';
  if (v === 'local') return 'local';
  throw new CodedToolError('INVALID_ARG', `host must be 'session', 'local', or null; got ${JSON.stringify(v)}`);
}

/** host:'local' 写路径校验单点：与 localAbsInput 同形，写族专属文案（宿主机无会话根语义） */
function localAbsInputWrite(raw: string): string {
  const p = raw.trim();
  if (!path.isAbsolute(p)) {
    throw new CodedToolError('INVALID_ARG', `host='local' writes require an absolute path on the daemon host (e.g. D:/sunshinex/... on Windows or /home/... on POSIX); got a relative path: ${raw}`);
  }
  return p;
}

/** host:'local' ReadGuard 路径规范化单点：read 的链 safePath 是原始输入（正斜杠/`..`/符号链接拼写），
 *  write/edit 的链 safePath 是 realpath 归一——两侧须归一到同一 canonical 形态；锚点爬升走真实
 *  文件系统（临时 HOME 存在），不依赖 fake 后端内容；异常回退 path.resolve 结果 */
function hostLocalGuardPath(abs: string): string {
  const resolved = path.resolve(abs);
  try {
    let anchor = resolved;
    let parent = path.dirname(anchor);
    while (!fs.existsSync(anchor) && parent !== anchor) {
      anchor = parent;
      parent = path.dirname(anchor);
    }
    if (!fs.existsSync(anchor)) return resolved;
    return fs.realpathSync(anchor) + resolved.slice(anchor.length);
  } catch {
    return resolved;
  }
}

/** ReadGuard 命名空间单点：host:'local' 读快照加 local: 前缀并规范化路径，防远端与本机同字面路径快照互覆 */
const hostReadKey = (hostLocal: boolean, abs: string): string => (hostLocal ? `local:${hostLocalGuardPath(abs)}` : abs);

/** edit 匹配/行尾自适应/唯一性校验纯函数（本地与 host-local 共用）：字面优先，跨行未命中时剥 \r 归一
 *  定位并按映射回原始字节、插入串随命中区间行尾；错误文案保留目标路径 */
function applyEdit(content: string, oldString: string, newString: string, replaceAll: boolean, target: string): string {
  let count = content.split(oldString).length - 1;
  let newContent: string | null = count > 0 ? content.split(oldString).join(newString) : null;
  // 行尾自适应匹配(autocrlf=true 工作树文件 CRLF、模型串 LF,字面匹配
  // 必然失配且重读无解):字面未命中且 old_string 跨行时剥归一定位、按映射回原始字节替换,
  // 插入串按命中区间的实际行尾形态写回——文件行尾保持原样不混杂;LF 文件归一是恒等,零行为变化
  if (newContent === null && oldString.includes('\n')) {
    const map: number[] = [];
    let norm = '';
    for (let i = 0; i < content.length; i += 1) {
      if (content[i] === '\r') continue; // \r(含 \r\n 前半)从归一形态剥离——不落映射(映射键=归一位)
      norm += content[i];
      map.push(i);
    }
    map.push(content.length); // 归一末位→原始末位(尾锚)
    const normOld = oldString.replace(/\r\n/g, '\n');
    const normNew = newString.replace(/\r\n/g, '\n');
    const starts: number[] = [];
    for (let i = norm.indexOf(normOld); i !== -1; i = norm.indexOf(normOld, i + normOld.length)) starts.push(i);
    if (starts.length > 0) {
      if (starts.length > 1 && !replaceAll) throw new CodedToolError('INVALID_ARG', `old_string matches ${starts.length} locations in ${target} (modulo line endings) — include more surrounding context to make it unique, or pass replaceAll=true`);
      count = starts.length;
      // 逐段拼接:命中区间的原始字节不动(行尾保真),插入串按区间实际行尾形态归一
      let out = '';
      let cursor = 0;
      for (const st of starts) {
        const origStart = map[st]!;
        const origEnd = map[st + normOld.length - 1]! + 1; // 末命中字符+1: 边界 CR 归文件(不进区间)
        out += content.slice(cursor, origStart);
        const region = content.slice(origStart, origEnd);
        out += region.includes('\r\n') ? normNew.replace(/\n/g, '\r\n') : normNew;
        cursor = origEnd;
      }
      out += content.slice(cursor);
      newContent = out;
    }
  }
  if (newContent === null) throw new CodedToolError('INVALID_ARG', `old_string not found in ${target} — the file content differs from what you assumed; read the file now and base old_string on its current text, do not retry from memory`);
  if (count > 1 && !replaceAll) throw new CodedToolError('INVALID_ARG', `old_string matches ${count} locations in ${target} — include more surrounding context to make it unique, or pass replaceAll=true`);
  return newContent;
}
import { createWorktree, readRegistry, isDirty, randomWorktreeName } from '../worktree';
import { writeDiffStat } from './write-diffstat';
import { resolveDataDir } from '../../config/data-dir';

/** §9.3 快照过期回执文案（写链恒英文单语——AGENTS.md §14；置于模块级避免每次 builtinTools 调用重建） */
const AGENTS_STALE_NOTICE = 'AGENTS.md rewritten — session snapshot is stale until the next refresh point';

/** write/edit host 入参描述（spec 2026-12-25-creator-skills-cli §4.1；英文单语） */
const HOST_WRITE_DESCRIPTION =
  "Which machine to write on: 'session' (default, pass null) = the session's workspace device — an SSH remote host for ssh:// workspaces; 'local' = the Sunshinex daemon host itself — the machine where this app runs (its config files live there); for a remote session, paths for 'local' must be absolute on the daemon host. Only pass 'local' when the task explicitly needs files on that machine.";

/** webfetch 网络护栏（O1，HARNESS-BACKLOG P1）：网络调用必带超时（慢端点挂死整轮）+ 下载量上限
 *  （大文件不再 res.text() 全量读入）。超时旋钮经 SUNSHINEX_WEBFETCH_TIMEOUT_MS 调用期注入（测试
 *  可达性,缺省 30s——SUNSHINEX_MODEL_TIMEOUT_MS 同款旋钮先例）;上限 2MB 恒定（流式截断,连接早断） */
const webfetchTimeoutMs = (): number => Number(process.env.SUNSHINEX_WEBFETCH_TIMEOUT_MS) || 30_000;
const WEBFETCH_MAX_BYTES = 2 * 1024 * 1024;

/** O1 下载量上限读法：流式读 body 累计字节数,超 cap 即 cancel（剩余字节不再下载）——cap 内文本与
 *  旧 res.text() 逐字等价;输出预算截断/落盘归 fitOut/archive 层,与本护栏正交 */
async function readBodyCapped(res: Response, cap: number): Promise<string> {
  if (res.body === null) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    text += decoder.decode(value, { stream: true });
    if (bytes >= cap) {
      await reader.cancel().catch(() => {}); // 超限即断:取消读流,连接早释放
      break;
    }
  }
  return text;
}

/** exec 账本业务标签单点：完整命令（拍平空白;超长中段省略——「后台任务回执/等待行
 *  显完整命令,不要只显示命令头」;id 业务段仍走 slugify ≤16 截断不受影响）——直接启动与超时转后台
 *  两条登记路径共用 */
function execLabel(cmd: string): string {
  // 「命令后面的省略号不对」:不再中截烙「…」进台账 label——详情/复制钮要全文
  // (GUI 头部行由 CSS text-overflow 截断,省略语义在显示层);id 段 slug16 封顶不受影响
  return cmd.trim().replace(/\s+/g, ' ');
}

/** §9.3 触发判据：目标是否为项目根的 AGENTS.md。两侧同基准：file 已是安全链 realpath 归一的绝对路径（safePath 注入），
 *  root 侧取安全链构造期归一的 rootReal（root 含符号链接段时字面比较会漏报）；归一异常按 false 兜底（不误报） */
function isAgentsMdTarget(safety: SafetyChain, file: string): boolean {
  try {
    return path.resolve(file) === path.resolve(safety.rootReal, 'AGENTS.md');
  } catch {
    return false;
  }
}

/** memory_write 工具的执行接缝（规格 §3.7）：装配层注入 `writeMemoryFact` 绑定 root 后的形态。
 *  工具只做入参整形/错误转译，闸门、三级去重、落盘与容量回执全在记忆侧单点（builtin 不复制任何记忆语义）。
 *  入参 `scope`（规格 §4.2 记忆隔离）由**执行期从安全链取**（`safety.memoryScope`，子智能体链为 `agents/<id>`），
 *  模型输入面不暴露该字段——模型自选的 scope 一律忽略，防越权改记忆落点。 */
type MemoryWriteTool = (input: { type: string; content: string; description?: string; action?: 'save' | 'update' | 'delete'; slug?: string; scope?: MemoryScope }) => Result<{
  slug: string;
  existed: boolean;
  notice: string | null;
}>;

/** 内置工具集：read/write/edit/grep/glob/exec/webfetch/websearch/kb_search/skill/todo_write/memory_write/ask_question/worktree；文件路径为安全链注入的 safePath（绝对路径），仅 exec 的 shell 工作目录以 root 为基准。装配接缝收敛为单一 opts 具名对象（D25/H6：原 13 位置参形态下相邻同类型接缝（如 kb/webSearch）位置错位编译期不报错，具名后错位即失配）：
 *  - kb：kb_search 知识库接缝（D18 接线），缺省不注入时 kb_search 按既有契约降级 kb_not_configured；
 *  - webSearch：websearch 桩 Provider 接缝，供测试注入，缺省按环境解析（DDG/Bing）；
 *  - archive：工具出口预算接缝（超限截断+全文落盘留 read 恢复路径），缺省不设预算（旧测试桩行为不变）；
 *  - skills：skill 工具门面接缝，缺省不注入时 skill 工具报 skill_not_configured；
 *  - memory：记忆写入接缝（原第 7 可选参，缺省不注入＝旧行为逐字节不变，工具清单零变化）；
 *  - memoryWrite：memory_write 工具接缝（原第 8 可选参，缺省不注入＝工具清单与 memory 接缝引入前逐字节一致，注入才注册 memory_write；执行期以本字段捕获的安全链 `memoryScope` 透传记忆写入 scope——**子智能体隔离要求装配面带 scope 的链**：`derive()` 共享 executor 闭包，闭包持有的是装配期那条链）；
 *  - ask：ask_question 问询接缝（原第 9 可选参）；writeSnapshot：write 影子快照接缝；activeRoot：活动根取值接缝（glob/worktree 锚点）；todos：todo_write 接缝；tasks：后台任务账本接缝。 */
export function builtinTools(
  safety: SafetyChain,
  root: string,
  opts: {
    kb?: KnowledgeBase;
    webSearch?: WebSearchProvider;
    archive?: ToolOutputArchive;
    skills?: SkillsFacade;
    memory?: MemoryWriteSeam;
    memoryWrite?: MemoryWriteTool;
    ask?: AskUserSeam;
    writeSnapshot?: { capture(p: string): void; captureAfter(p: string, content: string): void; drain(): SnapshotEntry[] };
    /** 产物接缝（spec §3.3;kind 化）：record=write/edit 落盘自动声明（白名单门,
     *  commitFileWrite 单点调钩）;declare=report_artifacts 模型显式声明（任意 kind 不限白名单）。
     *  缺省不注入＝无产物、零工具面变化 */
    artifacts?: { declare(entries: Artifact[]): void }; // 只留声明面(report_artifacts)
    activeRoot?: () => string | null;
    todos?: { set(items: { text: string; status: TodoStatus }[]): void };
    tasks?: TaskRegistry;
    readGuard?: ReadGuard;
    /** exit_plan 出牌接缝（无感化,ask_question 同构;泛化）：awaitDecision
     *  弹卡阻塞等裁决——审批面=计划卡本体（按钮集按当前档自适应,宿主侧承载）。接缝不在场不注册 */
    plan?: {
      awaitDecision(name: string, doc: string): Promise<{ approved: boolean; mode?: string; feedback?: string }>;
    };
    /** team 工具接缝（spec §3.3）：teams 门面（live——每次 resolve 现读两级目录链）；
     *  接缝不在场不注册（ask/memoryWrite 先例——graph/fork 等无接缝装配清单零变化） */
    teams?: TeamsFacade;
    /** agent 工具接缝（spec §3.3）：agents 清单窄视图 get（缺 id 回 undefined）——装配层以
     *  AgentRegistry.resolve 包 try/catch 适配（throw 语义 → 三态 undefined），目录条目不暴露装配面其余字段 */
    agents?: { get(id: string): { id: string; name: string; description: string; framing: string } | undefined };
    /** send_channel_message 接缝（spec §6;「补上 send_channel_message」）：
     *  通道绑定会话的主动推送出口（daemon lifecycleIo channelSendFor 注入）——接缝在场才注册
     *  工具（ask/memoryWrite 先例：TUI/CLI/子智能体零工具面变化）；send=false=会话未绑定 */
    channelSend?: { send(text: string): Promise<boolean> };
    /** surface_call 接缝（A2UI agent→renderer 同步 RPC）：daemon 会话按 sessionId 注入；缺席=工具不注册 */
    surfaceCall?: SurfaceCallSeam;
  } = {},
): RegisteredTool[] {
  // 接缝解构为同名 const：函数体沿用原参数名零改动（H6 机械迁移）；缺省 {} 使两参调用形态不变
  const { kb, webSearch, archive, skills, memory, memoryWrite, ask, writeSnapshot, artifacts, activeRoot, todos, tasks, readGuard, plan, teams, agents, channelSend, surfaceCall } = opts;
  // 出口预算统一管线：注册了 archive 的工具出口过 fit；未注册保持现行行为（逐字节不变）
  const fitOut = (tool: string, out: string): string => (archive ? archive.fit(tool, out) : out);
  /** 出口预算说明后缀：阈值可配置（设置·上下文与限额展示默认值），工具描述只保留语义不重复数字；
   *  agent 仍可据此口径首轮规划「读大文件用行区间 / 长输出转 grep 收窄」 */
  const budgetNote = 'oversized output is truncated to a preview and the full text is saved to disk (path shown in the result)';
  const backend = safety.backend;

  /** 写族落盘共用尾段（D41 留座清偿：write/edit 两执行器同构序列收敛）：记忆闸门 → 影子快照
   *  捕获 → 落盘 → diff 统计 → 快照过期回执。oldContent=调用方已持有的 pre-image（edit 读原文
   *  做替换后直传）；缺省=现场试读（write 面无先读，读失败按无 pre-image 计全增）。verb=回执动词。
   *  async 化（ToolBackend 文件三面异步化）：backend.readFile/writeFile 返 Promise，
   *  此处 await——本地实现已决 Promise 即续，行为零变化 */
  const commitFileWrite = async (absPath: string, finalContent: string, oldContent: string | undefined, verb: 'written' | 'edited'): Promise<ExecResult> => {
    if (memory) {
      // 记忆写入接缝（规格 §4.4）：命中记忆路径走接缝（校验/规范化/索引/容量回执）；scope 只接
      // safety.memoryScope（undefined | agents/<id>），显式 'main' 由调用面收窄（生产链写窄口先拒）
      const scope = safety.memoryScope;
      const r = memory({ root, absPath, content: finalContent, ...(scope !== undefined && scope !== 'main' ? { scope } : {}) });
      if (!r.ok) throw new CodedToolError(r.error.code, r.error.message);
      if (r.value !== 'pass') return execOut(r.value.observation);
    }
    const target = resolveProjectPath(root, absPath);
    // write 影子快照（rewind/fork 规格 §6.1）：落盘前捕获 pre-image；记忆接缝路径不经过此处（上文已 return）
    writeSnapshot?.capture(target);
    let pre = oldContent;
    if (pre === undefined) {
      try {
        pre = await backend.readFile(target);
      } catch {
        pre = undefined;
      }
    }
    await backend.writeFile(target, finalContent);
    // 每次改动的后像快照（「不兼容旧会话，就是读快照」）：紧跟 capture 落库
    // 写入的新内容——/diff 查询面读冻结前后像 blob（before→after），不再读现盘（多刀写同文件
    // 时逐刀快照互不漂移）
    writeSnapshot?.captureAfter(target, finalContent);
    // 产物只认模型显式声明（「完全去掉自己去解析,交给 agent 自己判断哪些是产物」）：
    // write/edit 落盘不再自动登记产物——三条自动网（写盘钩/轮末 git 差集/mtime 扫描）全部退役，
    // 产物面唯一来源=report_artifacts（artifacts.declare）；此处零产物副作用
    // diff stat（G14 工具行改版）：统计随结果串同源下发——GUI 折叠行与 TUI ⎿ 行同一 `+A -D`，无 second fetch
    const stat = writeDiffStat(pre, finalContent);
    const receipt = stat !== undefined ? `${verb} ${stat}` : verb;
    // §9.3 快照过期回执：写项目根 AGENTS.md 时观察行补一句（快照仍冻结到下一刷新点，§9.2 漂移检测下轮起点统一尾追全文）
    return execOut(isAgentsMdTarget(safety, absPath) ? `${receipt}\n${AGENTS_STALE_NOTICE}` : receipt);
  };

  const tools: RegisteredTool[] = [
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['purpose', 'command', 'background', 'kind', 'host'],
        properties: {
          // 操作说明:GUI 工具行以它为标题(编程模式附命令明细,办公模式只显说明);
          // 选填——一眼可读的命令传 null 省 token,长命令/管道串写一句
          purpose: {
            type: ['string', 'null'],
            description:
              "Short phrase stating what this command is for, written in the language the user is currently using (e.g. 'Find commits touching session switching', 'start the dev server', 'stop the Gradle migration process'). Shown to the user as the title of this step and as the background task name. REQUIRED when background is true; otherwise pass null only for genuinely self-explanatory commands (ls, git status) — when the command stops/kills/rechecks something, still name the concrete target (never a bare verb like 'stop'); write one for long, piped or non-obvious commands.",
          },
          command: { type: 'string', description: 'Shell command to run (runs from the project root; follow the command shell declared in the context)' },
          kind: {
            type: 'string',
            enum: ['inspect', 'execute'],
            description:
              "Declare what this command does — the UI groups consecutive same-kind steps (2026-11-13). 'inspect' = read-only observation with no side effects (ls/cat/head/grep/find/git status/git log/which/echo into the transcript, listing dirs, reading logs): consecutive inspect steps collapse into one 'Inspected ×N' line. 'execute' = anything that writes, installs, builds, starts, stops, commits, pushes or otherwise changes state — such steps always stay individually visible because their effect matters. When unsure, use 'execute'.",
          },
          background: { type: ['boolean', 'null'], description: 'Run in the background: returns immediately with a task id and an output file path' },
          host: {
            type: ['string', 'null'],
            description:
              "Where to run: 'session' (default, pass null) runs on the session's workspace device — an SSH remote host for ssh:// workspaces. 'local' runs on the Sunshinex daemon host itself — the machine where this app runs; its session journals, skills and config files live there, and the working directory is the daemon user's home (use absolute paths). Only pass 'local' when the task explicitly needs files or commands on that machine; never use it for normal project work on a remote workspace.",
          },
        },
      },
      name: 'exec',
      description: `Execute a shell command inside the project sandbox; always pass \`kind\` to declare whether the command only inspects (read-only, folded in the UI) or executes (side effects, always shown individually); commands running longer than 120 seconds are automatically moved to the background (the process keeps running); ${budgetNote} — pipe through head/tail/grep to keep large outputs focused`,
      category: 'bash',
      display: { verb: 'EXEC', targetFields: ['command'] },
      executor: async (input: ToolInput, runtimeSafety) => {
        const cmd = String(input.command ?? '');
        /** 任务名(purpose):后台任务页签/等待行显它而非命令原文 */
        const title = typeof input.purpose === 'string' ? input.purpose.replace(/\s+/g, ' ').trim() : '';
        // host:'local' 显式宿主机路由（远程会话本机访问）：仅远程会话分叉——直调后端
        // 的分支（后台/收割句柄）换本机实例；前台 run 与 cwd 经 runtimeSafety 视图切换（tools.ts），
        // 本地形态该参数等价缺省。显式参数不静默回退：不加 host 的调用严格走会话后端
        const hostLocal = hostLocalRequested(input, safety.isRemote);
        const runBackend = hostLocal ? safety.localBackend : backend;
        // 执行期安全缝（规格 D6）：cwd 锚定与命令判界取运行期链视图（fork 子链 withRoot 换根克隆注入即生效；
        // 缺省回落装配链），前台/后台共用同一闸门——后台分支直调 backend，闸门须在分流前
        const gateView = runtimeSafety ?? safety;
        const gate = gateView.execCommandAllowed(cmd);
        if (!gate.allowed) return { exitCode: 127, stdout: '', stderr: gate.reason, timedOut: false };
        if (input.background === true) {
          // 后台命令必须命名:后台任务页签与等待行以 purpose 为任务名
          if (title === '') throw new CodedToolError('INVALID_ARG', 'background exec requires a non-empty purpose (it names the background task shown to the user); retry with purpose set');
          if (tasks === undefined) throw new CodedToolError('NOT_SUPPORTED', 'background execution requires a task registry (not wired in this assembly)');
          if (runBackend.execBackground === undefined) throw new CodedToolError('NOT_SUPPORTED', 'background exec requires a backend with execBackground');
          const wrap = gateView.execWrap !== undefined ? await gateView.execWrap(cmd) : null;
          // execEnv 取自视图参数而非 gateView（链本体不携 execEnv，gateView 并集访问无此成员）：缺省无剥离——
          // 直调桩无视图回落即旧行为（同 promote 取面）
          const execEnv = runtimeSafety?.execEnv !== undefined ? runtimeSafety.execEnv() : undefined;
          const task = tasks.submit({ kind: 'exec', label: execLabel(cmd), title, ownerRun: tasks.currentOwner() });
          const started = await runBackend.execBackground(cmd, {
            cwd: gateView.execCwd(),
            ...(wrap !== null ? { wrap } : {}),
            ...(execEnv !== undefined ? { envAll: execEnv } : {}),
            onData: (chunk) => tasks.append(task.id, chunk),
            onExit: (code) => tasks.finish(task.id, code === 0 ? 'done' : 'failed', { exitCode: code }),
          });
          if (started.ok) {
            task.stop = () => runBackend.killBackground?.(started.value.pid);
          }
          // 轮询法在回执点下发（触发才付费）：参数描述只留输入输出契约，后台工作法随两张启动回执走（本行与下方超时转后台行）；
          // 尾段唤醒提示（bg-wake §4.2）：宿主闸①+harness 账本 × 闸②主链归属合成，缺省空串零变化
          // 回执格式(「为什么加了 task 前缀,为什么没有直接获取到任务名」根治):
          //   裸 id 起头(不冠 task 名词——模型照抄「task <id>」当 taskId 曾致 INVALID_ARG 误报重试),
          //   随行携任务名(title=purpose,缺省回落 label=命令原文)
          return execOut(`${task.id} started in background — ${task.title ?? task.label} (output: ${task.outputFilePath}; ends with [exit N]); poll the output file or call task_wait${wakeHintSuffix(tasks)}`);
        }
        // 前台超时转后台（规格 D5，对标 CC）：账本在场且非 sleep 开头时带 timeoutToBackground，到点不杀进程、登记转后台
        const wantsBg = tasks !== undefined && !/^\s*sleep(?=\s|$)/.test(cmd.trim());
        // 插入发送让路面（front 置首转后台）：session 作用域才下传；有账本才可转（无账本无法接管后台生命周期）
        const promoteGate = tasks !== undefined ? runtimeSafety?.promote : undefined;
        // 前台执行走运行期链视图（D19-a）：run 内联判界+landlock 包装——fork 子链（withRoot 克隆）的写围栏
        // 随执行期链锚专属树；旧形态走闭包装配链（其可写根恒主根）架空隔离承诺。视图缺 run（直调桩）回落装配链，行为不变。
        // 两分支都是成员调用（this 绑定）——不可提取 gateView.run 函数引用（链实例成员解绑即 this 丢失）
          // 前台窗口 120s(「exec 超过 120s 就转后台」):窗口值收敛进
        // sandbox 缺省(测试 QuickTimeoutSandbox 靠 opts 缺省注入小窗,此处不得硬传 timeoutMs 顶掉)
        const fgOpts = {
          cwd: gateView.execCwd(),
          ...(wantsBg ? { timeoutToBackground: true } : {}),
          ...(promoteGate !== undefined ? { promote: promoteGate } : {}),
        };
        const r = await (gateView.run !== undefined ? gateView.run(cmd, fgOpts) : safety.run(cmd, fgOpts));
        if (r.ok && r.value.timedOut && r.value.child) {
          const child = r.value.child;
          const ledger = tasks!;
          const task = ledger.submit({ kind: 'exec', label: execLabel(cmd), ...(title !== '' ? { title } : {}), ownerRun: ledger.currentOwner() });
          if (r.value.stdout !== '') ledger.append(task.id, r.value.stdout);
          if (r.value.stderr !== '') ledger.append(task.id, r.value.stderr);
          child.stdout?.on('data', (c: Buffer) => ledger.append(task.id, c.toString('utf8')));
          child.stderr?.on('data', (c: Buffer) => ledger.append(task.id, c.toString('utf8')));
          child.on('close', (code) => ledger.finish(task.id, code === 0 ? 'done' : 'failed', { exitCode: code ?? -1 }));
          // 收割收敛 killBackground 单点（§14）：按进程树/进程组同步收割（win32 taskkill /T /F，POSIX kill(-pid)）
          task.stop = () => runBackend.killBackground?.(child.pid ?? 0);
          return backgroundMovedOut(ledger, task, r.value.backgroundedBy === 'insert');
        }
        if (r.ok && r.value.timedOut && r.value.execId) {
          // 远程后台分支（Task 5/6）：ExecResult.execId 承载存活远程进程（child↔execId
          // 互斥单出）——账本结构沿用现行形态（submit/append/finish + stop 句柄,零新面）;收流/收口经
          // backend.waitBackground(execId)（通道 execWait 直通）,收割 task_stop 经 backend.killExec
          // (通道 execKill)。通道断链→waitBackground reject→任务落 failed（远程进程随连接死,如实终态）
          const ledger = tasks!;
          const task = ledger.submit({ kind: 'exec', label: execLabel(cmd), ...(title !== '' ? { title } : {}), ownerRun: ledger.currentOwner() });
          if (r.value.stdout !== '') ledger.append(task.id, r.value.stdout);
          if (r.value.stderr !== '') ledger.append(task.id, r.value.stderr);
          const execId = r.value.execId;
          const wait = backend.waitBackground;
          if (wait !== undefined) {
            void wait
              .call(backend, execId, (_stream, chunk) => ledger.append(task.id, chunk))
              .then(
                (res) => ledger.finish(task.id, res.exitCode === 0 ? 'done' : 'failed', { exitCode: res.exitCode }),
                () => {
                  ledger.append(task.id, '[remote connection lost — the process dies with the connection]\n');
                  ledger.finish(task.id, 'failed');
                },
              );
          } else {
            ledger.finish(task.id, 'failed');
          }
          task.stop = () => backend.killExec?.(execId);
          return backgroundMovedOut(ledger, task, r.value.backgroundedBy === 'insert');
        }
        if (r.ok) return { ...r.value, stdout: fitOut('exec', r.value.stdout) };
        // CodedToolError 保码过界（§4 错误分域）：EXEC_TIMEOUT/EXEC_FAILED 以原码交 registry——
        // 旧形态裸 throw 字符串化即被洗成 EXEC_FAILED（双前缀 message 靠下游 startsWith 消化的病根）
        throw new CodedToolError(r.error.code, r.error.message);
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'range', 'host'],
        properties: {
          path: { type: 'string', description: 'File path — absolute preferred; relative paths resolve from the project root (the UI displays it relative to the workspace automatically)' },
          range: { type: ['string', 'null'], description: 'Optional line range, 1-based inclusive: "L100-125" lines 100-125; "L100" or "L100-" from line 100 to EOF; "L-20" first 20 lines; null reads the whole file' },
          host: {
            type: ['string', 'null'],
            description:
              "Which machine to read from: 'session' (default, pass null) = the session's workspace device — an SSH remote host for ssh:// workspaces (path is on that host). 'local' = the Sunshinex daemon host itself — the machine where this app runs; its session journals, skills and config files live there, and path must be an absolute path on that machine. Only pass 'local' when the task explicitly needs daemon-host files.",
          },
        },
      },
      name: 'read',
      description:
        `Read file content (preferred over exec cat/head/tail for any file lookup); ${budgetNote} — for files that may be large, pass the line range on the first call instead of reading whole then re-reading. Optional range selects lines, 1-based inclusive: "L100-125" lines 100-125; "L100" or "L100-" from line 100 to EOF; "L-20" first 20 lines; output prefixed with line numbers. Image files (png/jpg/jpeg/webp/gif) are returned as attached images you can see directly — use this tool to visually inspect screenshots and pictures instead of claiming you cannot view images`,
      category: 'read',
      display: { verb: 'READ', targetFields: ['path'] },
      executor: async (input: ToolInput) => {
        // host:'local' 宿主机读取（远程会话本机访问）：路径走宿主机绝对路径校验——
        // resolveProjectPath 是会话设备语义（ssh:// 根会产杂交串），宿主机没有对应根；相对路径给
        // 英文引导错误（工具结果入链=模型上下文，英文单语纪律）。后端换本机实例；仅远程会话分叉，
        // 本地形态该参数等价缺省（显式不静默回退：不加 host 的读取严格走会话后端）
        const hostLocal = hostLocalRequested(input, safety.isRemote);
        const be = hostLocal ? safety.localBackend : backend;
        const abs = hostLocal ? localAbsInput(String(input.path)) : resolveProjectPath(root, String(input.path));
        // 空语义归一单点：undefined / JSON null / "null"·"undefined" 字符串字面量（模型把可空联合当字符串传的形态）均按整文件处理
        // （归一在图片分支之前——图片观察行的 range ignored 提示与文本路径同一口径）
        const range = input.range === undefined || input.range === null || input.range === 'null' || input.range === 'undefined' ? '' : String(input.range).trim();
        // 图片文件分支：扩展名识别 → dataURL 随 ExecResult.images 下发——
        // 模型视觉（批后伴随 user 帧入 wire）与 GUI 工具行缩略图（tool-result 事件 payload.images）
        // 共用既有通道；文本通道读二进制只会出 mojibake，故图片扩展名在此截流。
        // 缺档/读失败落文本路径继承 backend 原错误语义；超帽出文本指引不内联（journal 行也免巨型 base64）
        // Task 8 通道化(spec §7,报告裁定同记):原本地 fs readFileSync 直读对远程 root 全是
        // 杂交路径探测——改经 backend.readFileBuffer(Buffer 面,readFile utf8 装不下二进制);
        // ProcessSandbox=fs.readFileSync 无编码逐字节等价,SshBackend=通道 sftpRead。
        // 「帽走在读前」的 statSync OOM 预剪按审查 I-3 补回**本地分支**(超帽早退不全量分配);
        // 远程形态无本地 stat 面(statSync 对远端 POSIX 串是垃圾探测,spec §3 禁),统一读后验帽
        // (观察行为逐字节同——超帽同文案不内联;SFTP 侧 sftpRead 本就整量传输,早退在本面无从承载)。
        // 缺席 readFileBuffer 的旧假件回落本地 fs 直读(仅测试桩可达,生产两后端均已实现)。
        const imageMime = imageMimeOf(abs);
        if (imageMime !== undefined) {
          if (!isRemoteRoot(root) || hostLocal) {
            // 本地 OOM 预剪(审查 I-3):帽走在读前——readFileSync/readFileBuffer 对巨型「.png」
            // (如 4GB)会先整量分配 Buffer 再返回;statSync 失败(缺档等)按 -1 跳过预剪,
            // 读失败由下方 catch 落文本路径继承 backend 原错误语义
            let size = -1;
            try {
              size = fs.statSync(abs).size;
            } catch {
              /* 缺档/权限:跳过预剪,读路径如实报错 */
            }
            if (size > READ_IMAGE_MAX_BYTES) {
              return execOut(`[image] ${path.basename(abs)} (${imageMime}, ${(size / 1048576).toFixed(1)} MB) exceeds the ${Math.round(READ_IMAGE_MAX_BYTES / 1048576)} MB inline cap — crop it or convert to a smaller format, then re-read`);
            }
          }
          let buf: Buffer | null = null;
          try {
            buf = be.readFileBuffer !== undefined ? await be.readFileBuffer(abs) : fs.readFileSync(abs);
          } catch {
            /* 缺档/权限：null 落文本路径，backend.readFile 抛原始错误 */
          }
          if (buf !== null) {
            if (buf.length > READ_IMAGE_MAX_BYTES) {
              return execOut(`[image] ${path.basename(abs)} (${imageMime}, ${(buf.length / 1048576).toFixed(1)} MB) exceeds the ${Math.round(READ_IMAGE_MAX_BYTES / 1048576)} MB inline cap — crop it or convert to a smaller format, then re-read`);
            }
            const rangeNote = range !== '' ? '; range ignored for image files' : '';
            return {
              ...execOut(`[image] ${path.basename(abs)} (${imageMime}, ${Math.max(1, Math.round(buf.length / 1024))} KB) — content attached as image for visual inspection${rangeNote}`),
              images: [`data:${imageMime};base64,${buf.toString('base64')}`],
            };
          }
        }
        const content = await be.readFile(abs);
        readGuard?.record(hostReadKey(hostLocal, abs), content); // 先读守卫:读成功即记快照(edit 校验基准;图片分支无文本读不记)
        if (range === '') return execOut(fitOut('read', content));
        // 形态语义：L<a>-<b> 闭区间；L<a> 与 L<a>- 同义（a 行到尾）；L-<b>（前 b 行）；越界钳制到文件实际范围
        const m = /^L(?<a>\d+)?(?:-(?<b>\d+)?)?$/.exec(range);
        const a = m?.groups?.a === undefined ? NaN : parseInt(m.groups.a, 10);
        const b = m?.groups?.b === undefined ? NaN : parseInt(m.groups.b, 10);
        if (!m || (Number.isNaN(a) && Number.isNaN(b))) throw new CodedToolError('INVALID_ARG', `Invalid range "${range}"; expected L<start>-<end> like L100-125`);
        const lines = content.split('\n');
        const start = Math.max(1, Number.isNaN(a) ? 1 : a);
        const end = Math.min(lines.length, Number.isNaN(b) ? lines.length : b);
        if (!Number.isNaN(b) && b < start) throw new CodedToolError('INVALID_ARG', `Range end before start: ${range}`);
        const slice = lines.slice(start - 1, end);
        // 完全越界（start 超文件行数）钳制为空：附 EOF 提示行，避免「ok 但静默空」被误判为通道故障
        if (slice.length === 0) return execOut(fitOut('read', `[EOF] file has ${lines.length} lines; requested range "${range}" is past end of file`));
        return execOut(fitOut('read', slice.map((l, i) => `${start + i}: ${l}`).join('\n')));
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'params'],
        properties: {
          id: { type: 'string', description: 'Skill id from the available skills list' },
          params: { type: 'object', additionalProperties: true, description: 'Optional name→value substitution for skill template placeholders (free-form)' },
        },
      },
      name: 'skill',
      description:
        'Load a skill\'s full instructions by id when the task matches an entry in the available skills list; use only ids that appear in the available skills list — never guess or invent a name; plugin skills are listed with plugin-prefixed ids <plugin-id>:<skill-id> and live under ~/.sunshinex/plugins/<plugin-id>/; the body is returned verbatim and never truncated, so load it only when the task matches. Skills are live: one you create (or one announced by a later [skills] notice in this conversation) is usable by its id immediately — no new session needed',
      category: 'read',
      fullObservation: true,
      executor: async (input: ToolInput) => {
        if (!skills) throw new CodedToolError('skill_not_configured', 'Skill facade is not wired in this run');
        const id = String(input.id ?? '').trim();
        if (id === '') throw new CodedToolError('INVALID_ARG', 'Missing skill id');
        const raw = input.params;
        if (raw !== undefined && (typeof raw !== 'object' || raw === null)) throw new CodedToolError('INVALID_ARG', 'params must be a name→value object');
        const r = skills.resolve(id, raw as Record<string, string> | undefined);
        if (!r.ok) throw new CodedToolError(r.error.code, `${r.error.code}: ${r.error.message}`);
        recordSkillUsage(root, id); // 最近使用排序源：硬载退役后唯一记账点（spec §4.3）
        // 正文整读（fullObservation）：SKILL.md 是策划物料、按需装载即全读——不走 fitOut 归档（恢复指针式
        // 二跳破坏「加载指令」语义）；超限上下文由反应式压缩兜底（§12）
        return execOut(`${skillHeader(r.value.manifest, r.value.file)}\n\n${r.value.body}`);
      },
    },
    // team/agent 工具（spec §3.3）：接缝在场才注册（缺省不注册——graph/fork 等无接缝装配零变化）；
    // 注册顺位在 skill 条目之后（模型面清单按名排序下发，注册序不影响 prompt 字节布局）
    ...(teams !== undefined ? [makeTeamTool(teams, agents)] : []),
    ...(agents !== undefined ? [makeAgentTool(agents)] : []),
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'content', 'host'],
        properties: {
          path: { type: 'string', description: 'File path — absolute preferred; relative paths resolve from the project root (the UI displays it relative to the workspace automatically)' },
          content: { type: 'string', description: 'Full file content to write' },
          host: { type: ['string', 'null'], description: HOST_WRITE_DESCRIPTION },
        },
      },
      name: 'write',
      description:
        "Write a file's full content — creates the file when it does not exist and replaces it entirely when it does, so pass the complete final content (not a diff or partial change); targeted modification of an existing file belongs to edit; read the file first when preserving unchanged regions matters; relative paths are anchored at the project root; writes outside the trusted roots go through permission checks (approval or rejection); in a remote workspace, pass host='local' to write an absolute path on the Sunshinex daemon host itself",
      category: 'write',
      display: { verb: 'WRITE', targetFields: ['path'] },
      executor: async (input: ToolInput) => {
        const host = allowedHost(input.host);
        const hostLocal = hostLocalRequested({ ...input, host }, safety.isRemote);
        const p = String(input.path);
        const content = String(input.content ?? '');
        if (hostLocal) {
          // host:'local' 写 daemon 主机（远程会话本机访问）：绝对路径校验 + localBackend 落盘；
          // 不写会话快照、不走记忆接缝、不触发 AGENTS 过期回执（本机文件不属于会话工作区）
          const abs = localAbsInputWrite(p);
          let pre: string | undefined;
          try {
            pre = await safety.localBackend.readFile(abs);
          } catch {
            pre = undefined;
          }
          await safety.localBackend.writeFile(abs, content);
          const stat = writeDiffStat(pre, content);
          return execOut(stat !== undefined ? `written ${stat}` : 'written');
        }
        return commitFileWrite(p, content, undefined, 'written');
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'oldString', 'newString', 'replaceAll', 'host'],
        properties: {
          path: { type: 'string', description: 'File path — absolute preferred; relative paths resolve from the project root (the UI displays it relative to the workspace automatically)' },
          oldString: { type: 'string', description: 'Exact current text to replace, matched literally (no regex, no fuzzy matching); it must appear exactly once in the file unless replaceAll is true' },
          newString: { type: 'string', description: 'Exact replacement text; empty string deletes the matched text' },
          replaceAll: { type: ['boolean', 'null'], description: 'Replace every occurrence instead of requiring a unique match' },
          host: { type: ['string', 'null'], description: HOST_WRITE_DESCRIPTION },
        },
      },
      name: 'edit',
      description:
        'Edit an existing file by exact string replacement — modify file content in place (token cost scales with the change, not the file size); old_string is matched literally against the CURRENT file content and must appear exactly once in the file unless replaceAll is true; new_string is the replacement text (empty string deletes the match); read the file with the read tool BEFORE editing — always when editing a file for the first time in this run or when editing many files in one batch (read each target first, then edit), and again whenever the file may have changed since your last read; this is enforced: editing a file you have not read, or that changed since your last read, is rejected (NOT_READ / STALE_READ); file creation and whole-content replacement belong to write; line endings are handled transparently: matching tolerates CRLF vs LF differences and replacements preserve the existing line endings of the file (CRLF files stay CRLF); edits outside the trusted roots go through permission checks (approval or rejection); in a remote workspace, pass host=\'local\' to edit an absolute path on the Sunshinex daemon host itself',
      category: 'write',
      display: { verb: 'EDIT', targetFields: ['path'] },
      executor: async (input: ToolInput) => {
        const host = allowedHost(input.host);
        const hostLocal = hostLocalRequested({ ...input, host }, safety.isRemote);
        const p = String(input.path);
        const oldString = String(input.oldString ?? '');
        const newString = String(input.newString ?? '');
        const replaceAll = input.replaceAll === true;
        if (oldString.length === 0) throw new CodedToolError('INVALID_ARG', 'old_string is empty — pass the exact current text to replace');
        if (oldString === newString) throw new CodedToolError('INVALID_ARG', 'old_string and new_string are identical — nothing to change');
        if (hostLocal) {
          // host:'local' 编辑 daemon 主机（远程会话本机访问）：localBackend 读写；ReadGuard 走 local: 命名空间；
          // 不写会话快照/记忆接缝/AGENTS 回执
          const abs = localAbsInputWrite(p);
          let content: string;
          try {
            content = await safety.localBackend.readFile(abs);
          } catch (err) {
            if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err;
            throw new CodedToolError('INVALID_ARG', `file not found: ${abs} — edit modifies an existing file; use write to create one`);
          }
          const key = hostReadKey(true, abs);
          readGuard?.ensureRead(key, content);
          const newContent = applyEdit(content, oldString, newString, replaceAll, abs);
          await safety.localBackend.writeFile(abs, newContent);
          readGuard?.record(key, newContent); // 守卫快照随编辑前进（host-local 命名空间）
          const stat = writeDiffStat(content, newContent);
          return execOut(stat !== undefined ? `edited ${stat}` : 'edited');
        }
        const target = resolveProjectPath(root, p);
        let content: string;
        try {
          content = await backend.readFile(target);
        } catch (err) {
          // 仅缺失(ENOENT)引导去 write;权限/目录等如实上抛——误报 file not found 会把模型引去覆写真实存在的目标
          if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err;
          throw new CodedToolError('INVALID_ARG', `file not found: ${target} — edit modifies an existing file; use write to create one`);
        }
        readGuard?.ensureRead(hostReadKey(false, target), content); // 先读守卫:NOT_READ/STALE_READ 硬闸——匹配失败前先拦「凭记忆编辑」
        const newContent = applyEdit(content, oldString, newString, replaceAll, target);
        readGuard?.record(hostReadKey(false, target), newContent); // 守卫快照随编辑前进:连环编辑基于上一次编辑后的态,无需重读
        // 记忆写入接缝/影子快照/diff 统计同 write 一份实现（commitFileWrite 单点；edit 已读原文直传 pre-image）
        return commitFileWrite(p, newContent, content, 'edited');
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['pattern', 'glob', 'path'],
        properties: {
          pattern: { type: 'string', description: 'JavaScript regular expression to match' },
          glob: { type: ['string', 'null'], description: 'Optional filename glob filter for directory search (e.g. **/*.ts); null for no filter' },
          path: { type: ['string', 'null'], description: 'File or directory to search; null defaults to the project root' },
        },
      },
      name: 'grep',
      description: 'Regex search (preferred over exec grep for any search); for a file path emit raw matching lines; for a directory search recursively and emit relativePath:line:line; directory searches skip node_modules, .git, and dist and stop after 200 matching lines',
      category: 'read',
      display: { verb: 'GREP', targetFields: ['pattern'] },
      executor: async (input: ToolInput) => {
        const { pattern, glob: globFilter } = input as { pattern: string; glob?: string };
        // 与 read/write 同一锚点语义：缺省项目根、相对路径按项目根解析（绝对路径原样）——缺省落 '.' 会按进程 cwd 解析，从父目录启动会话时与 glob 锚点分裂
        const target = resolveProjectPath(root, String(input.path ?? '.'));
        if (!fs.statSync(target).isDirectory()) {
          const content = await backend.readFile(target);
          const lines = content.split('\n').filter((l) => new RegExp(pattern).test(l));
          // 零命中附提示行：避免「ok 但静默空」被误判为通道故障
          if (lines.length === 0) return execOut(fitOut('grep', `no matches for pattern "${pattern}" in ${target}; try a shorter substring of the expected text`));
          return execOut(fitOut('grep', lines.join('\n')));
        }
        // 目录模式复用后端遍历：与 glob 工具同一跳过集（node_modules/.git/dist），glob 过滤与遍历匹配口径一致
        const files = await backend.listFiles(target, globFilter ?? '**/*');
        const re = new RegExp(pattern);
        const out: string[] = [];
        for (const rel of files) {
          let content: string;
          try {
            content = await backend.readFile(path.join(target, rel));
          } catch {
            continue; // 不可读文件（权限/二进制）跳过，不中断整体检索
          }
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            if (!re.test(lines[i])) continue;
            if (out.length >= 200) return execOut(fitOut('grep', out.join('\n') + '\ntruncated: true'));
            out.push(`${rel}:${i + 1}:${lines[i]}`);
          }
        }
        // 零命中附提示行：避免「ok 但静默空」被误判为通道故障
        if (out.length === 0) return execOut(fitOut('grep', `no matches for pattern "${pattern}" in ${target}; try a shorter substring${globFilter ? ' or drop the glob filter' : ''}`));
        return execOut(fitOut('grep', out.join('\n')));
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['pattern'],
        properties: {
          pattern: { type: 'string', description: 'Glob pattern matched against project-root-relative paths (e.g. src/**/*.ts)' },
        },
      },
      name: 'glob',
      description: `List files under the project root matching a glob pattern (preferred over exec ls/find for directory listing; skips node_modules, .git, and dist); returned paths are relative to the project root (feed them back with the project root prepended for absolute access); ${budgetNote} — narrow the pattern rather than listing a whole tree`,
      category: 'read',
      display: { verb: 'GLOB', targetFields: ['pattern'] },
      executor: async (input: ToolInput) => {
        // glob 锚活动根（D19-b）：worktree 会话中与 read/grep/exec 同树（chain PATH_TOOLS 无 Glob、无 safePath
        // 注入——锚点须在此自取活动根），缺省回装配根；防「glob 看得到、read 读不到」的锚点分裂变体
        const files = await backend.listFiles(activeRoot?.() ?? root, String(input.pattern ?? '*'));
        // 零命中附提示行：避免「ok 但静默空」被误判为通道故障
        if (files.length === 0) return execOut(`no files match pattern "${String(input.pattern ?? '*')}" under project root; try a wildcard such as **/*fragment*`);
        return execOut(fitOut('glob', files.join('\n')));
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['url'],
        properties: {
          url: { type: 'string', description: 'http/https URL to fetch' },
        },
      },
      name: 'webfetch',
      description:
        `Fetch a URL and return the raw response body (HTML pages come back as raw HTML markup, not extracted text — extract from the returned markup; if truncated, read the saved-file path shown in the result); input { url }, http/https only (protocol floor enforced by the security guard); request times out after 30s and the download is hard-capped at 2 MB; non-2xx responses fail with WEBFETCH_HTTP_<status>; ${budgetNote}`,
      category: 'network',
      display: { verb: 'FETCH', targetFields: ['url'] },
      executor: async (input: ToolInput) => {
        // O1:超时（AbortSignal 定时弃单）+ 下载量流式截断（readBodyCapped）——护栏面,预算截断/落盘仍归 fitOut/archive
        const res = await fetch(String(input.url ?? ''), { signal: AbortSignal.timeout(webfetchTimeoutMs()) });
        if (!res.ok) throw new Error(`WEBFETCH_HTTP_${res.status}`);
        const text = await readBodyCapped(res, WEBFETCH_MAX_BYTES);
        return execOut(fitOut('webfetch', text));
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['query', 'count'],
        properties: {
          query: { type: 'string', description: 'Search query text' },
          count: { type: ['integer', 'null'], description: 'Result count, clamped to 1-10; null defaults to 5' },
        },
      },
      name: 'websearch',
      description: 'Web search: input { query, count? } (count default 5, max 10); stdout is title/URL/snippet lines; engine endpoint allows http/https only',
      category: 'network',
      display: { verb: 'WEBSEARCH', targetFields: ['query'] },
      executor: async (input: ToolInput) => {
        const provider = webSearch ?? resolveWebSearchProvider();
        const n = Number(input.count ?? 5);
        const count = Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 1), 10) : 5;
        const hits = await provider.search(String(input.query ?? ''), count);
        if (hits.length === 0) return execOut('(no results)');
        return execOut(hits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`).join('\n'));
      },
    },
    {
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['query', 'topK'],
        properties: {
          query: { type: 'string', description: 'Search query text' },
          topK: { type: ['integer', 'null'], description: 'Max hits to return; null defaults to 5' },
        },
      },
      name: 'kb_search',
      description: 'Local vector knowledge-base search: input { query, topK? }, stdout is KbHit[] JSON (id/text/score plus file = source relative path when indexed); degrades to kb_not_configured when not configured (build the index with `sunshinex kb-index <dir>` or the /kb-index command; never blocks other tools)',
      category: 'read',
      display: { verb: 'SEARCH', targetFields: ['query'] },
      executor: async (input: ToolInput) => {
        if (!kb) throw new CodedToolError('kb_not_configured', 'Knowledge base not configured: set the SUNSHINEX_EMBEDDING_* env (see MANUAL section 2) and build the index with kb-index');
        const hits = await kb.search(String(input.query ?? ''), Number(input.topK ?? 5));
        return execOut(JSON.stringify(hits));
      },
    },
  ];
  // todo_write 模型工具（todo_write 规格 D3/D4/D10）：会话待办清单全量替换写点；恒注册沿 skill 先例
  // （未装配 facade 执行报 todo_not_configured，Task 3 Harness 接线注入）；零 IO 副作用的进程内状态写：
  // 免审批由 guard 三模式放行承载，单发独占由 reactor 并行闸门判定键 category:'todo' 承载
  tools.push({
    parameters: {
      type: 'object',
      additionalProperties: false,
      // title 可空(null=未命名,旧行为)但必须显式声明进 required——strict 兼容纪律
      // (optionals 以 null 联合表达,builtin.schema.test 游走校验)
      required: ['title', 'todos'],
      properties: {
        // 待办标题(「给待办一个标题参数,代替用户输入信息」):GUI 按标题归并
        // 跨轮更新为同一待办(同标题=同一份清单,进度推进就地更新不裂卡),卡头/会话顶条/工具行显示
        title: {
          type: ['string', 'null'],
          description:
            'Short title naming this todo list (e.g. "Offline Flink instances", "Ship release 2.3"). Reuse the exact same title on every update of the same list so all turns merge into one todo; use a new title only when starting an unrelated list.',
        },
        todos: {
          type: 'array',
          description: 'Full replacement todo list (empty array clears the list; max 50 items)',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['text', 'status'],
            properties: {
              text: { type: 'string', description: 'Task description' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            },
          },
        },
      },
    },
    name: 'todo_write',
    description:
      'Write the current todo list (full replacement) together with its title. Always pass the title — keep it identical across turns for the same list (it is how updates stay one todo instead of splitting), and change it only for a genuinely different list. Keep the list live: update it at status transitions. The panel shows this list to the user in real time, so a stale list reads as stalled work. Task boundaries do not reset the list — append new tasks instead of starting from scratch.',
    category: 'todo',
    display: { verb: 'TODO' },
    executor: async (input: ToolInput) => {
      if (!todos) throw new CodedToolError('todo_not_configured', 'todo list is not wired in this runtime');
      const arr = input.todos;
      if (!Array.isArray(arr)) throw new CodedToolError('INVALID_ARG', 'todos must be an array');
      if (arr.length > 50) throw new CodedToolError('INVALID_ARG', `todos exceeds the limit of 50 items (got ${arr.length})`);
      const items = arr.map((raw) => {
        const o = (raw ?? {}) as { text?: unknown; status?: TodoStatus };
        if (typeof o.text !== 'string' || o.text.trim() === '') throw new CodedToolError('INVALID_ARG', 'each todo needs a non-empty text');
        if (o.status !== 'pending' && o.status !== 'in_progress' && o.status !== 'completed')
          throw new CodedToolError('INVALID_ARG', `status must be pending | in_progress | completed (got ${String(o.status)})`);
        return { text: o.text, status: o.status };
      });
      todos.set(items);
      const done = items.filter((it) => it.status === 'completed').length;
      const wip = items.filter((it) => it.status === 'in_progress').length;
      return execOut(`todo list updated: ${items.length} items (${done} completed, ${wip} in progress)`);
    },
  });
  // memoryWrite 接缝（规格 §3.7 memory_write，原第 8 可选参）：缺省不注入＝清单与 memory 接缝引入前逐字节一致（对齐既有「可选接缝两态不变」不变式）；
  // 注入才注册——接缝必在（无「未配置」分支），错误一律经 CodedToolError 走 Result 错误通道，永不炸任务
  // 记忆 scope 透传要求（Task 6 接线）：executor 闭包持有的是**装配期**那条链的 memoryScope，而子智能体 fork 的收窄链
  // 只在执行期经 registry.execute(safety) 注入（executor 不接收运行期链）——故子智能体隔离须以带 scope 的链装配子注册表
  // （与 memory-write.test.ts 的 scoped 用例同形态），或另行为 executor 打开运行期链通道；derive() 共享 executor 不够。
  if (memoryWrite !== undefined) {
    const memoryWriter: MemoryWriteTool = memoryWrite; // 窄化取别名（历史形态保留）：opts 解构为 const 后 TS 已能跨回调保留窄化，别名仅为最小扰动保留
    tools.push({
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'slug', 'type', 'content', 'description'],
        properties: {
          action: { type: ['string', 'null'], description: 'save=new fact (default when null), update=revise the record at slug in place, delete=retire the record at slug (obsolete/wrong/superseded)' },
          slug: { type: ['string', 'null'], description: 'existing record slug — required for update/delete, null for save' },
          type: { type: 'string', enum: ['user', 'feedback', 'project', 'reference'], description: 'Memory type: user preference / corrective feedback / project fact / external reference' },
          content: { type: ['string', 'null'], description: 'ONE atomic durable fact (absolute dates; no session-relative wording). Required for save/update; null for delete' },
          description: { type: ['string', 'null'], description: 'Short description used for the memory index; null omits it (update keeps the existing one)' },
        },
      },
      name: 'memory_write',
      description:
        'Maintain long-term memory: save ONE durable fact when it is worth remembering across sessions — a user preference, corrective feedback, or a non-obvious project fact. Also maintains the store: action=update revises an existing record by slug (no near-duplicate copies), action=delete retires an obsolete/wrong record by slug. Be conservative: it is fine to save nothing. Do NOT save anything derivable from the repo or code (file contents, git history, code structure) or transient task state (current todo, in-progress step, plan progress). Duplicates return the existing entry. Fails when memory is disabled.',
      category: 'write',
      executor: async (input: ToolInput) => {
        const rawAction = input.action === undefined || input.action === null ? 'save' : String(input.action);
        if (rawAction !== 'save' && rawAction !== 'update' && rawAction !== 'delete') {
          throw new CodedToolError('INVALID_ARG', `action must be save|update|delete, got "${rawAction}"`);
        }
        const action = rawAction as 'save' | 'update' | 'delete';
        const type = String(input.type ?? '');
        const slug = input.slug === undefined || input.slug === null ? undefined : String(input.slug);
        if ((action === 'update' || action === 'delete') && (slug === undefined || slug.trim() === '')) {
          throw new CodedToolError('INVALID_ARG', `${action} requires the slug of an existing record`);
        }
        const content = input.content === undefined || input.content === null ? '' : String(input.content).trim();
        if (action !== 'delete' && content === '') throw new CodedToolError('INVALID_ARG', 'content must not be empty');
        const rawDescription = input.description;
        const description = rawDescription === undefined ? undefined : String(rawDescription);
        // scope 只从安全链取（模型输入面的 scope 一律忽略）：子智能体链 = agents/<id>，主链 = 主记忆目录
        const scope = safety.memoryScope;
        const payload = {
          type,
          content,
          ...(slug !== undefined ? { slug } : {}),
          ...(action !== 'save' ? { action } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(scope !== undefined ? { scope } : {}),
        };
        const r = memoryWriter(payload);
        if (!r.ok) throw new CodedToolError(r.error.code, r.error.message);
        // 观察行单行契约（链渲染 `${step}: ${action} -> ${observation}`）：近满提醒以 ` | ` 拼接，不得换行
        const verb = action === 'delete' ? 'Deleted memory' : action === 'update' ? 'Updated memory' : 'Saved memory';
        const suffix = action === 'save' && r.value.existed ? ' (already exists)' : '';
        const notice = r.value.notice !== null ? ` | ${r.value.notice}` : '';
        return execOut(`${verb}: ${r.value.slug}${suffix}${notice}`);
      },
    });
  }

  if (ask !== undefined) tools.push(makeAskQuestionTool(ask));
  if (surfaceCall !== undefined) tools.push(makeSurfaceCallTool(surfaceCall));

/** ask_question 工具工厂(AskQuestion 线 T2;子智能体路由抽出单点):问询即用户交互通道本身
 *  (规格 D1:零 IO 副作用,manual/plan 免审批沿安全链 ask_question 分支);入参钳制与观察文案单点在此,
 *  挂起/渲染/CLI 回落全部在 seam 消费方(Harness 装配层)。主链与 fork 子面(spawn 路由,见 subagent
 *  deriveChildRegistry)共用此工厂——子面 seam 由 Runner 包装归因(askedBy)后直通父接缝 */

  // worktree 模型工具（规格 §8/D7）：create/exit/list 三动作；create=建树+Harness 活动根切换单点，
  // exit=回主工作区（未激活显式拒绝），list=登记表摘要（name/branch/dirty，数据面只读）。
  // 注册在 builtin 尾部沿 memoryWrite/ask seam 先例；类别 worktree=单发独占（reactor 并行闸门判定键）
  tools.push({
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'name'],
      properties: {
        action: { type: 'string', enum: ['create', 'exit', 'list'], description: 'create: fork a worktree from HEAD and switch the active root; exit: return to the main workspace; list: show registered worktrees' },
        name: { type: ['string', 'null'], description: 'Worktree name for create (lowercase letters, digits, hyphens; max 64); omitted or null auto-generates wt-xxxx; ignored for exit/list' },
      },
    },
    name: 'worktree',
    description:
      'Manage the session worktree: create forks an isolated git worktree from the current HEAD and switches the session working root to it (original workspace files stay untouched); while a worktree is active, file writes are confined to the worktree root and writing to the original workspace root is rejected - call exit first to edit the main workspace; list shows registered worktrees with branch and dirty status. Runs exclusively on its own (never batched with other tools).',
    category: 'worktree',
    display: { verb: 'WORKTREE', targetFields: ['name'] },
    executor: async (input) => {
      const action = String(input.action ?? '');
      if (action === 'create') {
        const raw = input.name;
        const name = typeof raw === 'string' && raw.length > 0 ? raw : randomWorktreeName();
        const treeRoot = activeRoot?.() ?? root;
        const r = createWorktree(treeRoot, resolveDataDir(treeRoot), name);
        if (!r.ok) throw new CodedToolError(r.error.code, r.error.message);
        safety.enterWorktree(r.value.path);
        const line = `worktree created: ${r.value.path} (branch ${r.value.branch}${r.value.copiedSettings ? ', .sunshinex/settings.json copied' : ''}); the session working root is now this worktree`;
        return { ...execOut(line), stdout: fitOut('worktree', line) };
      }
      if (action === 'exit') {
        if (safety.activeRoot === null) throw new CodedToolError('WORKTREE_NOT_ACTIVE', 'not in a worktree session; exit is not applicable');
        const left = safety.activeRoot;
        safety.exitWorktree();
        const line = `exited worktree session (was ${left}); the session working root is back to the main workspace`;
        return { ...execOut(line), stdout: fitOut('worktree', line) };
      }
      if (action === 'list') {
        const treeRoot = activeRoot?.() ?? root;
        const registry = readRegistry(resolveDataDir(treeRoot));
        if (registry.length === 0) return execOut('no registered worktrees');
        const rows = registry.map((e) => `- ${e.name} | branch ${e.branch} | ${isDirty(e.path) ? 'dirty' : 'clean'}${e.keptReason ? ` | kept (${e.keptReason})` : ''} | ${e.path}`);
        const text = ['registered worktrees:', ...rows].join('\n');
        return { ...execOut(text), stdout: fitOut('worktree', text) };
      }
      throw new CodedToolError('INVALID_ARG', `unknown worktree action: ${action} (expect create|exit|list)`);
    },
  });

  // exit_plan（无感化,ask_question 同构;泛化为通用提案工具）：挂起型出牌工具
  // ——模型调研完显式出牌,executor 弹卡阻塞等裁决（run 不收口,界面保持运行中）,裁决作为工具结果回喂,
  // 模型同 run 无感继续。**任何权限档可调**（非计划模式专属）——审批面=计划卡本体,按钮集按当前档
  // 自适应（只读域=选落档三键;可写域=维持当前档两键）。接缝不在场不注册（ask 先例）
  if (plan) {
    const planSeam = plan;
    tools.push({
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'doc'],
        properties: {
          name: { type: ['string', 'null'], description: 'Short plan title (a few words, shown to the user as the plan name; e.g. "Refactor auth module"). Omit or null to derive it from the goal.' },
          doc: { type: 'string', description: 'The full plan document in markdown (include numbered steps — lines starting "1. ..."; the host seeds todos from them). This exact text is what the user reviews and approves.' },
        },
      },
      name: 'exit_plan',
      description:
        'Present your plan for user approval before implementing it. Research first (read the relevant code), then call this with the complete plan document. Blocks until the user decides on the plan card: approval returns the go-ahead to implement in this same session; a re-plan request returns feedback to revise with (call again with the revised plan).',
      category: 'plan',
      display: { verb: 'PLAN', targetFields: ['name'] },
      executor: async (input: ToolInput) => {
        // name 可空(glm 出牌漏 name→INVALID_ARG 硬失败→交稿不达;缺省交由
        // 宿主 derivePlanName(goal) 兜底);doc 缺失仍是硬错误(无计划书即无交稿)
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        const doc = typeof input.doc === 'string' ? input.doc : '';
        if (doc.trim() === '') throw new CodedToolError('INVALID_ARG', 'doc must be the full plan document in markdown (non-empty)');
        const decision = await planSeam.awaitDecision(name, doc);
        // 裁决回执=userNotice 铸造（链行英文=en 词库通道逐字，steering 内容模型可见零变化）；
        // i18n 旁车只随 ExecResult 平行字段下行（tool-result 事件/内核条目/快照），观察文本零接触
        if (decision.approved) {
          const receipt = userNotice(decision.mode === 'full-access' ? 'notice.plan.approvedFullAccess' : 'notice.plan.approvedWorkspaceEdits');
          return { ...execOut(receipt.text), i18n: receipt.i18n };
        }
        if (decision.feedback !== undefined && decision.feedback.trim() !== '') {
          const receipt = userNotice('notice.plan.replan', { feedback: decision.feedback });
          return { ...execOut(receipt.text), i18n: receipt.i18n };
        }
        const receipt = userNotice('notice.plan.discarded');
        return { ...execOut(receipt.text), i18n: receipt.i18n };
      },
    });
  }

  // report_artifacts 模型显式声明产物（kind 化,「文件锚定狭隘——网址/
  // 启动命令/入口类产物非文件可表达」）：模型收尾前登记本轮主交付物,任意 kind 不限白名单;
  // file 落盘存在性校验(防虚报),url http(s) 形态,command 非空;声明条遮蔽同键自动网条,
  // title/desc 上卡。category 'read'=纯内存登记零 IO 副作用
  tools.push({
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['artifacts'],
      properties: {
        artifacts: {
          type: 'array',
          description: '1-16 items; all fields required (null = not applicable for this kind)',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'path', 'url', 'command', 'title', 'desc'],
            properties: {
              kind: { type: 'string', enum: ['file', 'url', 'command'], description: 'Artifact kind' },
              path: { type: ['string', 'null'], description: 'kind=file (required, others null): project-root-relative path; the file must already exist on disk' },
              url: { type: ['string', 'null'], description: 'kind=url (required, others null): http(s) URL of the running service / deployed page' },
              command: { type: ['string', 'null'], description: 'kind=command (required, others null): the command a user can run to launch / reproduce' },
              title: { type: ['string', 'null'], description: "Human-facing artifact name shown on the card (user's language)" },
              desc: { type: ['string', 'null'], description: 'One-line description, AT MOST 40 characters — it renders on a single card line and is hard-truncated beyond that; put details in the file itself, not here' },
            },
          },
        },
      },
    },
    name: 'report_artifacts',
    description:
      "Declare the artifacts (deliverables) of this turn so they surface as cards for the user. Call once near the end of the turn, after the deliverables exist. Register ANY kind — files (code included when it is the main deliverable, e.g. the module you built), running service URLs, launch commands / entry points. kind=file requires path (must already exist on disk); kind=url requires an http(s) URL that is actually live; kind=command requires the runnable command. Set title/desc in the user's language. Do NOT declare incidental files you merely read or touched; declare only each turn's own outputs.",
    category: 'read',
    display: { verb: 'ARTIFACT', targetFields: [] },
    executor: async (input: ToolInput) => {
      if (artifacts === undefined) throw new CodedToolError('artifacts_not_configured', 'Artifact registry not wired in this runtime');
      const raw = Array.isArray(input.artifacts) ? input.artifacts : [];
      if (raw.length === 0) throw new CodedToolError('INVALID_ARG', 'artifacts must be a non-empty array (1-16 items)');
      if (raw.length > 16) throw new CodedToolError('INVALID_ARG', 'artifacts accepts at most 16 items');
      const entries: Artifact[] = [];
      const lines: string[] = [];
      let n = 0;
      for (const item of raw) {
        const o = (item ?? {}) as Record<string, unknown>;
        const title = typeof o.title === 'string' ? o.title : undefined;
        // desc 卡面单行硬钳(「描述一点过要严格限制长度」):总长恒 40(37+ASCII 三点省略号),
        // 模型超长也落卡不破版;细节归文件本身
        const descRaw = typeof o.desc === 'string' ? o.desc : undefined;
        const desc = descRaw !== undefined && [...descRaw].length > 40 ? [...descRaw].slice(0, 37).join('') + '...' : descRaw;
        if (o.kind === 'file') {
          const p = typeof o.path === 'string' ? o.path.trim() : '';
          if (p === '') throw new CodedToolError('INVALID_ARG', 'kind=file requires path');
          const abs = resolveProjectPath(root, p);
          try {
            await backend.readFile(abs);
          } catch {
            throw new CodedToolError('INVALID_ARG', `declared file does not exist on disk: ${p} — create it first, then declare`);
          }
          entries.push(buildDeclaredArtifact({ kind: 'file', path: path.relative(root, abs).replaceAll('\\', '/'), title, desc }));
          n += 1;
          lines.push(`file ${p}`);
          continue;
        }
        if (o.kind === 'url') {
          const u = typeof o.url === 'string' ? o.url.trim() : '';
          if (!/^https?:\/\//i.test(u)) throw new CodedToolError('INVALID_ARG', `kind=url requires an http(s) URL, got: ${u === '' ? '(empty)' : u}`);
          entries.push(buildDeclaredArtifact({ kind: 'url', url: u, title, desc }));
          n += 1;
          lines.push(`url ${u}`);
          continue;
        }
        if (o.kind === 'command') {
          const cmd = typeof o.command === 'string' ? o.command.trim() : '';
          if (cmd === '') throw new CodedToolError('INVALID_ARG', 'kind=command requires a non-empty command');
          entries.push(buildDeclaredArtifact({ kind: 'command', command: cmd, title, desc }));
          n += 1;
          lines.push(`command ${cmd}`);
          continue;
        }
        throw new CodedToolError('INVALID_ARG', `artifacts[${n}].kind must be 'file' | 'url' | 'command'`);
      }
      artifacts.declare(entries);
      return execOut(`registered ${n} artifact(s):\n${lines.join('\n')}`);
    },
  });


  // send_channel_message 主动推送工具（spec §6;「补上 send_channel_message」）：
  // 通道绑定会话的 IM 出口——任务中主动触达用户(进度/完成/非阻塞提问);回复当前对话不需要调用
  // (回复自动送达)。接缝缺席不注册(TUI/CLI/子智能体零工具面变化);未绑定执行报 not_bound
  if (channelSend !== undefined) {
    tools.push({
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: {
          text: { type: 'string', description: 'Message body to push to the bound IM chat (plain text; newlines allowed)' },
        },
      },
      name: 'send_channel_message',
      description:
        'Push a proactive message to the IM chat this session is bound to (Feishu/Telegram etc). Use it to reach the user without being prompted: progress notes, finished-work notices, or non-blocking questions. Replying to the current conversation happens automatically - do not call this for that. Fails with not_bound when the session has no bound chat.',
      category: 'network',
      display: { verb: 'SEND', targetFields: ['text'] },
      executor: async (input: ToolInput) => {
        const text = String(input.text ?? '').trim();
        if (text === '') throw new CodedToolError('INVALID_ARG', 'text is required');
        const ok = await channelSend.send(text);
        if (!ok) throw new CodedToolError('not_bound', 'This session is not bound to an IM chat - send_channel_message is unavailable');
        return execOut('Message pushed to the chat.');
      },
    });
  }

  return tools;
}

/** 回执单点（全工具共用：builtinTools 体与 team/agent 两工厂同参同形——此前同名双份，收敛为一条代码路径） */
function execOut(stdout: string, stderr = ''): ExecResult {
  return { exitCode: 0, stdout, stderr, timedOut: false };
}

/** 转后台回执单点（exec 本地 child 与远程 execId 两分支共用——文案漂移即两路观察不一致）：
 *  落原因行 + 出「继续在跑」指引（轮询输出文件或 task_wait 阻塞） */
function backgroundMovedOut(ledger: TaskRegistry, task: BackgroundTask, viaInsert: boolean): ExecResult {
  ledger.append(task.id, viaInsert ? '[moved to background: user inserted a message]\n' : '[moved to background after timeout]\n');
  const lead = viaInsert ? `${task.id} moved to background (user inserted a message)` : `${task.id} moved to background after timeout`;
  return execOut(`${lead} — ${task.title ?? task.label} (output: ${task.outputFilePath}); still running (not killed), ends with [exit N] — poll the output file or call task_wait${wakeHintSuffix(ledger)}`);
}

/** ask_question 工具工厂(AskQuestion 线 T2;子智能体路由抽出单点):问询即用户交互通道本身
 *  (规格 D1:零 IO 副作用,manual/plan 免审批沿安全链 ask_question 分支);入参钳制与观察文案单点在此,
 *  挂起/渲染/CLI 回落全部在 seam 消费方(Harness 装配层)。主链与 fork 子面(spawn 路由,见 subagent
 *  deriveChildRegistry)共用此工厂——子面 seam 由 Runner 包装归因(askedBy)后直通父接缝 */
export function makeAskQuestionTool(askSeam: AskUserSeam): RegisteredTool {
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['question', 'options', 'multiple', 'allowCustom'],
      properties: {
        question: { type: 'string', description: 'A concise question for the user — do not put analysis, context, or proposals here' },
        options: {
          type: 'array',
          minItems: 2,
          maxItems: 8,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['label', 'description'],
            properties: {
              label: { type: 'string', description: 'Short option label shown to the user (put details in description)' },
              description: { type: ['string', 'null'], description: 'Optional detail explaining the option or its consequence; null omits it' },
            },
          },
        },
        multiple: { type: ['boolean', 'null'], description: 'true enables multi-select; null = single-select' },
        allowCustom: { type: ['boolean', 'null'], description: 'true adds a free-text "Other" option; null disables it' },
      },
    },
    name: 'ask_question',
    description:
      'Ask the user a question with selectable options and wait for their answer. Use when you need the user to choose between alternatives, confirm an approach, or provide free-form input. Keep the question concise — put any explanation, analysis or proposal in the message content before calling this tool, or in option descriptions. Supports single-select (default), multi-select (multiple) and a free-text "Other" answer (allowCustom). Returns the user\'s selection, their custom answer, or a dismissal notice if they skipped the question.',
    category: 'ask',
    display: { verb: 'ASK', targetFields: ['question'] },
    executor: async (input: ToolInput) => {
      const question = String(input.question ?? '').trim();
      const rawOptions = Array.isArray(input.options) ? input.options : [];
      if (question === '') throw new CodedToolError('INVALID_ARG', 'question must not be empty');
      if (rawOptions.length < 2 || rawOptions.length > 8) throw new CodedToolError('INVALID_ARG', `options must contain 2 to 8 items (got ${rawOptions.length})`);
      const options = rawOptions.map((o) => {
        const obj = (o ?? {}) as { label?: unknown; description?: unknown };
        const label = String(obj.label ?? '').trim();
        if (label === '') throw new CodedToolError('INVALID_ARG', 'every option needs a non-empty label');
        const description = typeof obj.description === 'string' && obj.description.trim() !== '' ? obj.description.trim() : undefined;
        return description !== undefined ? { label, description } : { label };
      });
      const multiple = input.multiple === true;
      const allowCustom = input.allowCustom === true;
      const req: AskUserRequest = {
        question,
        options: allowCustom ? [...options, { label: 'Other...' }] : options,
        ...(multiple ? { multiple: true } : {}),
        ...(allowCustom ? { customIndex: options.length } : {}),
      };
      const answer = await askSeam(req);
      if (answer.type === 'custom') {
        const text = answer.text.trim();
        if (text === '') return execOut('user dismissed the question (no selection)');
        return execOut(`custom: ${text}`);
      }
      if (answer.type === 'dismissed') return execOut('user dismissed the question (no selection)');
      if (answer.labels.length === 0) return execOut('user dismissed the question (no selection)');
      return execOut(answer.labels.length > 1 || multiple ? `answers: ${answer.labels.join('; ')}` : `answer: ${answer.labels[0]}`);
    },

  };
}

/** load_agent_teams 工具（spec §3.3，镜像 skill 工具，更名自 team——命名准确不省略）：清单内 id 才可用、teams 是 live 的；
 *  观察原文=章程卡整读不截断（fullObservation） */
export function makeTeamTool(teams: { resolve(id: string): { ok: true; value: import('../../types').TeamManifest } | { ok: false; error: { code: string; message: string } } }, agents?: { get(id: string): { id: string; name: string; description: string; framing: string } | undefined }) {
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: { id: { type: 'string', description: 'Team id from the available agent teams list' } },
    },
    name: 'load_agent_teams',
    description:
      "Load a team's charter card by id. When the user message references a team like \"#team-id\" or a Markdown link whose target is team:<team_id> that matches an entry in the available agent teams list, load that team's charter with this tool first and follow it before proceeding. Teams come from two sources: the catalog (predefined team.md entries listed in the available agent teams section) and this session (created by create_agent_team, or announced by a [teams] notice). A session team's charter is already part of this conversation, so loading it again returns nothing new — loading is what surfaces a catalog team's charter. The charter is returned verbatim and never truncated. Instantiate per the charter with create_agent_team + create_agent_teammate + create_agent_team_task",
    category: 'read' as const,
    fullObservation: true,
    executor: async (input: ToolInput) => {
      const id = String(input.id ?? '').trim();
      if (id === '') throw new CodedToolError('INVALID_ARG', 'Missing team id');
      const r = teams.resolve(id);
      if (!r.ok) throw new CodedToolError(r.error.code, `${r.error.code}: ${r.error.message}`);
      const m = r.value as import('../../types').TeamManifest;
      // 成员行现算（调用方自 agents 清单组装，teams.ts §3.3）：在册出名/描述，缺册显式注记 missing
      const members = m.members.map((mid) => {
        const a = agents?.get(mid);
        return a !== undefined ? { id: mid, name: a.name, description: a.description } : { id: mid, name: '', description: '', missing: true };
      });
      // 章程正文自 sourceDir/team.md 整读（frontmatter 剥离）；缺档/读败回落行——卡骨架恒完整，不炸工具
      let body = '';
      try {
        body = fs.readFileSync(path.join(m.sourceDir, 'team.md'), 'utf8').replace(/^---\s*\n([\s\S]*?)\n---/, '').trim();
      } catch {
        body = '(charter body unavailable)';
      }
      return execOut(formatTeamCard(m, members, body));
    },
  };
}

/** load_subagent 工具（spec §3.3，更名自 agent——命名准确不省略）：清单内 id 出卡（角色框定原文随卡）、不在册 NOT_IN_CATALOG */
export function makeAgentTool(agents: { get(id: string): { id: string; name: string; description: string; framing: string } | undefined }) {
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: { id: { type: 'string', description: 'Agent id from the available agents list' } },
    },
    name: 'load_subagent',
    description:
      "Load a registered agent's card (role framing) by id from the available agents catalog, then delegate via spawn with that agent_id — the role belongs to the delegate, not to you. Agents are live: one you create (or one announced by a later [agents] notice in this conversation) is loadable immediately — no new session needed. Live teammates from create_agent_teammate already carry their framing in this session, so their cards need no loading",
    category: 'read' as const,
    fullObservation: true,
    executor: async (input: ToolInput) => {
      const id = String(input.id ?? '').trim();
      if (id === '') throw new CodedToolError('INVALID_ARG', 'Missing agent id');
      const a = agents.get(id);
      if (a === undefined) throw new CodedToolError('NOT_IN_CATALOG', `NOT_IN_CATALOG: agent not registered: ${id}`);
      return execOut(formatAgentCard(a));
    },
  };
}
