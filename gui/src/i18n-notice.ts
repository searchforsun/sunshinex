import { getLanguage } from './i18n';

/**
 * 命令回执/系统提示行本地化（渲染层**固定头**翻译；细化口径：正文/思考/工具行之外的
 * 固定系统提示与固定告警头随 GUI 语言渲染——**动态内容不经由本表**，按捕获组原样透传，工具行与
 * 思考行头此前已同口径实现）。daemon 面恒规范英文单语产出，本表即语言门：
 * GUI 中文时按模式表映射，GUI 英文时整行透传——落档字节恒不动，纯显示面翻译。未命中的行原样
 * 透出（未知/新增回执兜底，不丢信息）。模式表与 daemon 文案人工同源：新增固定提示须两处同添
 * （文案源=src/serve/session-commands.ts、src/serve/session.ts 的 notice/pump 面与
 * src/harness/tools/builtin.ts 的 exit_plan 裁决回执，恒英文）。
 */

/** 模式表：正则（捕获组透传）→ 中文模板（$1..$n 引用捕获组）。顺序即匹配序（先专后泛、整块先于前缀） */
const PATTERNS: ReadonlyArray<{ re: RegExp; zh: string }> = [
  // —— exit_plan 裁决回执（工具行包裹的固定系统提示；harness/tools/builtin.ts executor，
  //    ToolEntry 展开体经 localizeNotice 渲染）——
  { re: /^plan approved — implement via full access; maintain progress with todo_write as you go$/, zh: '计划已批准——以完全访问实施；用 todo_write 保持进度' },
  { re: /^plan approved — implement via workspace edits; maintain progress with todo_write as you go$/, zh: '计划已批准——以工作区编辑实施；用 todo_write 保持进度' },
  { re: /^re-plan requested — revise the plan per this feedback and call exit_plan again: ([\s\S]+)$/, zh: '请求重新计划——按此反馈修订计划后再次调用 exit_plan：$1' },
  { re: /^plan discarded — continue the current task normally; do not resubmit unless the user asks$/, zh: '计划已弃——继续当前任务；除非用户要求，不要重新提交' },
  // —— /plan 全族（session-commands.ts /plan 分支 + session.ts 弃卡/裁决诊断）——
  { re: /^Plan mode on — submissions will be planned first$/, zh: '已进入计划模式：提交将先规划再确认实施' },
  { re: /^Already in plan mode$/, zh: '已处于计划模式' },
  { re: /^Left plan mode$/, zh: '已退出计划模式' },
  { re: /^Not in plan mode$/, zh: '当前不在计划模式' },
  { re: /^Busy — leave plan mode when the session is idle$/, zh: '会话忙——空闲后再退出计划模式' },
  { re: /^Queued — planning will start when the current task finishes$/, zh: '已入队：当前任务收口后将先规划' },
  { re: /^Planning interrupted$/, zh: '规划已中断' },
  // —— 挂起裁决诊断行（session.ts pump：approval/ask 回执提示）——
  { re: /^approval (\S+) resolved: allow$/, zh: '审批 $1 已裁决：允许' },
  { re: /^approval (\S+) resolved: deny$/, zh: '审批 $1 已裁决：拒绝' },
  { re: /^approval (\S+) resolved: always$/, zh: '审批 $1 已裁决：总是允许' },
  { re: /^ask (\S+) answered$/, zh: '问询 $1 已作答' },
  // —— /compact ——
  { re: /^Compressed: (\d+) summary chunks re-injected \(ctx (\d+) → (\d+) tokens\)$/, zh: '已压缩：$1 个摘要块重注入（水位 $2 → $3 tokens）' },
  { re: /^Context compacted \(ctx (\d+) → (\d+) tokens\)$/, zh: '上下文已压缩（水位 $1 → $2 tokens）' },
  { re: /^Compacting context(\.\.\.)?$/, zh: '上下文压缩中' },
  { re: /^Context compaction interrupted$/, zh: '上下文压缩已中断' },
  // —— bg-wake 连续自动唤醒触顶（session.ts WakeController onLimit pump；措辞与 TUI t() 同源）——
  { re: /^auto-wake limit reached \(no user message in between\)$/, zh: '连续唤醒已达上限（期间无用户消息）' },
  // —— /context：整块匹配保正文；「命令返回 i18n,不要一边英文一边中文」：
  //    明细标签也随语言（daemon 恒英文 'stable segment: ...'，此前只换头尾=中文界面露出英文标签）
  //    整块映射在 localizeNotice 的 contextBlockZh 单点（逐行标签替换+头尾回填），先于模式表分流
  // —— /skills-rm ——
  { re: /^Learned skill removed: (.+)$/, zh: '已删除学习技能：$1' },
  { re: /^No learned skill '(.+)' in this workspace$/, zh: '本工作区没有学习技能 "$1"' },
  { re: /^Usage: (\/skills-rm <id>) — remove a learned skill from this workspace$/, zh: '用法：$1——删除本工作区的一个学习技能' },
  // —— /memory /memory-rm /memory-gc /memory-on|off ——
  { re: /^No memories yet$/, zh: '暂无记忆' },
  { re: /^Persistent memories \((\d+)\):\n([\s\S]+)$/, zh: '持久记忆（$1 条）：\n$2' },
  { re: /^No memories yet — nothing to remove$/, zh: '暂无记忆——没有可删除的内容' },
  { re: /^Usage: \/memory-rm <name or index>\. Memories:\n([\s\S]+)$/, zh: '用法：/memory-rm <名称或序号>。持久记忆：\n$1' },
  { re: /^Unknown memory: (.+)$/, zh: '没有这条记忆：$1' },
  { re: /^Memory removed: (.+)$/, zh: '已删除记忆：$1' },
  { re: /^Removal failed$/, zh: '删除失败' },
  { re: /^No memories yet — nothing to consolidate$/, zh: '暂无记忆——没有可整理的内容' },
  { re: /^Consolidation requires a real model \(current channel is stub\/scripted\)$/, zh: '整理需要真实模型（当前通道为 stub/scripted）' },
  { re: /^Memory consolidated$/, zh: '记忆整理完成' },
  { re: /^Persistent memory on for this session$/, zh: '本会话持久记忆已开启' },
  { re: /^Persistent memory off for this session$/, zh: '本会话持久记忆已关闭' },
  // —— /rewind 文件回退 + 群控制回执（/stop /clear /continue）——
  { re: /^Files rewound \((\d+) restored, (\d+) removed, (\d+) skipped\)$/, zh: '文件已回退(恢复 $1、删除 $2、跳过 $3)' },
  { re: /^Execution paused$/, zh: '已暂停执行' },
  { re: /^Cleared (\d+) queued messages?$/, zh: '已清理 $1 条排队消息' },
  { re: /^Queue resumed$/, zh: '已恢复排队' },
  // —— /init /scheduler /agent-team /swarm（提示词注入命令；session-commands.ts 四分支）——
  { re: /^Analyzing project, generating AGENTS\.md$/, zh: '正在分析项目，生成 AGENTS.md' },
  { re: /^Analyzing project, updating AGENTS\.md$/, zh: '正在分析项目，完善 AGENTS.md' },
  // —— /goal 自动验收修正环（loop 引擎：判据裁决 + deficit 修正回环）——
  { re: /^Goal started\. I will verify the result automatically\.$/, zh: '目标已开始，完成后会自动验收' },
  { re: /^Goal completed\. All checks passed\.$/, zh: '目标已完成，全部验收通过' },
  { re: /^Goal paused\. You can continue it anytime\.$/, zh: '目标已暂停，可随时继续' },
  { re: /^Goal ended$/, zh: '目标已结束' },
  { re: /^Goal not completed$/, zh: '目标未完成' },
  { re: /^Running goal verification loop$/, zh: '正在运行目标验收修正环' },
  { re: /^Usage: \/goal <goal>\. Runs the verify-fix loop[\s\S]+$/, zh: '用法：/goal <目标>：运行自动验收修正环，直至目标条件满足；目标用一句可度量的终态描述，复杂目标可内嵌多判据（验收标准：t1=...）' },
  { re: /^✻ \/goal done: (\d+) iteration\(s\) · (\d+) tokens\n?([\s\S]*)$/, zh: '✻ /goal 完成：$1 轮 · $2 tokens\n$3' },
  { re: /^✻ \/goal incomplete: ([^\n]+)\n?([\s\S]*)$/, zh: '✻ /goal 未完成：$1\n$2' },
  { re: /^Run \/goal again to continue \(the session chain keeps the context\)$/, zh: '重跑 /goal 可续走（会话链保留上下文）' },
  { re: /^Creating scheduled task$/, zh: '正在创建定时任务' },
  { re: /^Usage: \/scheduler <request> — creates a scheduled task from your natural-language request$/, zh: '用法：/scheduler <需求>——按自然语言需求创建定时任务' },
  { re: /^Creating agent team$/, zh: '正在创建智能体团队' },
  { re: /^Usage: \/agent-team <request> — creates an agent team for your request$/, zh: '用法：/agent-team <需求>——为需求创建智能体团队' },
  { re: /^Assembling team to work the task$/, zh: '正在组建团队执行任务' },
  { re: /^Usage: \/swarm <task> — assembles a team and completes the task in collaboration$/, zh: '用法：/swarm <任务>——组建团队协作完成任务' },
  // —— /archive /unarchive /delete ——
  { re: /^Nothing to archive yet$/, zh: '暂无可归档的会话档' },
  { re: /^Session archived$/, zh: '已归档' },
  { re: /^Nothing to unarchive yet$/, zh: '暂无可撤销归档的会话档' },
  { re: /^Session is not archived$/, zh: '该会话未在归档中' },
  { re: /^Session unarchived$/, zh: '已撤销归档' },
  { re: /^Nothing to delete yet$/, zh: '暂无可删除的会话档' },
  { re: /^Archive first \(\/archive\), then \/delete$/, zh: '先归档（/archive）再删除' },
  { re: /^Session deleted$/, zh: '已删除' },
  // —— 远程主机连接/部署阶段台账（serve/remote connection-pool.ts + deployer.ts；daemon 恒英文）——
  { re: /^Connecting and authenticating over SSH(\.\.\.)?$/, zh: '建立 SSH 连接与认证$1' },
  { re: /^Remote environment ready$/, zh: '远程环境就绪' },
  { re: /^Checking remote environment(\.\.\.)?$/, zh: '检测远程环境$1' },
  { re: /^Downloading Node\.js (\S+) (\S+?)(\.\.\.)?$/, zh: '下载 Node.js $1 $2 发行包$3' },
  { re: /^Uploading to remote host(\.\.\.)?$/, zh: '上传到远程机$1' },
  { re: /^Node\.js (\S+) installed$/, zh: 'Node.js $1 安装完成' },
  { re: /^Environment probe complete — node (\S+)$/, zh: '环境探测完成,node $1' },
  { re: /^Auto-installing Node\.js (\S+?)(\.\.\.)?$/, zh: '自动安装 Node.js $1$2' },
  { re: /^Remote server ready — version matches$/, zh: '远程 server 已就绪,版本一致' },
  { re: /^Deploying remote server(\.\.\.)?$/, zh: '部署远程 server$1' },
  // —— /status（状态词闭集拆分映射,未知状态词落泛式透传）与命令中断泛式（尾部兜底）——
  { re: /^session (\S+) · running · model (.+?) · mode (.+)$/, zh: '会话 $1 · 运行中 · 模型 $2 · 权限 $3' },
  { re: /^session (\S+) · idle · model (.+?) · mode (.+)$/, zh: '会话 $1 · 空闲 · 模型 $2 · 权限 $3' },
  { re: /^session (\S+) · (\S+) · model (.+?) · mode (.+)$/, zh: '会话 $1 · $2 · 模型 $3 · 权限 $4' },
  { re: /^(\/[\w-]+) interrupted$/, zh: '$1 已中断' },
];

/** /context 明细标签中英对照：daemon 恒英文、整块本地化时逐行替换行首标签，
 *  数字/占比原样（行格式 `label: tokens (pct)`）。 */
const CTX_LABELS: ReadonlyArray<[string, string]> = [
  ['stable segment', '稳定段'], ['instructions', '指令'], ['skills', '技能'],
  ['subagents', '子智能体'], ['teams', '团队'], ['memory', '记忆'],
  ['compacted', '压缩块'], ['chain', '主链'],
];

/** /context 整块中文渲染（头+逐行标签+尾总量）：未命中 total 行=原样接尾不丢内容 */
function contextBlockZh(md: string): string {
  const body = md.slice('Context breakdown:'.length).replace(/^\n/, '');
  const totalM = /\ntotal (\d+) \/ (\d+)\s*$/.exec(`\n${body}`);
  const detailRaw = (totalM === null ? body : body.slice(0, body.length - (totalM[0].length - 1))).replace(/\n+$/, '');
  const detail = detailRaw.split('\n').map((line) => {
    const hit = CTX_LABELS.find(([en]) => line.startsWith(`${en}:`));
    return hit === undefined ? line : `${hit[1]}${line.slice(hit[0].length)}`;
  }).join('\n');
  return totalM === null
    ? `上下文构成：\n${detail}`
    : `上下文构成：\n${detail}\n合计 ${totalM[1]} / ${totalM[2]}`;
}

/** 命令回执本地化单点：GUI 英文整行透传（en 用户看 en——强翻中文即 e2e 'resolved: allow' 断言
 *  撕裂的根因）；中文时逐一试模式，命中按捕获组回填中文模板，未命中原样返回 */
export function localizeNotice(md: string): string {
  if (getLanguage() !== 'zh') return md;
  if (md.startsWith('Context breakdown:')) return contextBlockZh(md); // 整块单点(标签逐行)
  for (const { re, zh } of PATTERNS) {
    const m = re.exec(md);
    if (m === null) continue;
    return zh.replace(/\$(\d)/g, (_, d) => m[Number(d)] ?? '');
  }
  return md;
}
