import { getLanguage, renderNoticeText } from './i18n';
import type { I18nSidecar } from './i18n';

/**
 * 命令回执/系统提示行本地化（渲染层**固定头**翻译；细化口径：正文/思考/工具行之外的
 * 固定系统提示与固定告警头随 GUI 语言渲染，落档字节恒不动，纯显示面翻译）。
 * daemon 面恒规范英文单语产出；P4a 迁移完成后 PATTERNS 模式表已清空（43→0 五批迁移，
 * 撤行批注留档表内），本文件保留两件事：①contextBlock 整块豁免分支（有据豁免，
 * 见 contextBlockZh 注）；②localizeNotice/localizeNoticeProgress 对共享渲染器
 * renderNoticeText（src/i18n/render.ts）的委托面（sidecar 优先/legacy 兜底——表空后
 * legacy 臂对非 context 行恒透传）。无旁车旧行英文原样透出（未知/新增回执兜底，不丢
 * 信息）；新增固定提示一律经 daemon userNotice 铸 sidecar（词库 en 通道即唯一英文来源）。
 * 模式表与 daemon 文案人工同源的历史纪律由 sidecar 铸造面取代（词库双语逐字钉
 * src/i18n/messages.coverage.test.ts）。本文件整文件 P5 退役。
 */

/** 模式表（legacy，冻结）：正则（捕获组透传）→ 中文模板（$1..$n 引用捕获组）。顺序即匹配序（先专后泛、整块先于前缀） */
const PATTERNS: ReadonlyArray<{ re: RegExp; zh: string }> = [
  // —— exit_plan 裁决回执四行已撤（P4a Task 3：builtin.ts executor 改 userNotice 铸 sidecar 随
  //    ExecResult.i18n 平行字段下行（BatchRunner→事件→内核条目），ToolEntry 展开体 localizeNotice
  //    按 entry.i18n 词库渲染——模型可见链行英文逐字不变；无旁车旧档英文原样=既定 §5.4 取舍）——
  // —— /plan 七行已撤（P4a Task 2：回执改 daemon userNotice 铸 sidecar 词库通道——
  //    notice.plan.modeOn/already/left/not/busy/queued/interrupted；无旁车旧档英文原样=既定 §5.4 取舍）——
  // —— /compact 四行已撤（P4a Task 1：回执改 daemon userNotice 铸 sidecar 词库通道——
  //    notice.compact.compressed/done/running/interrupted；无旁车旧档英文原样=既定 §5.4 取舍）——
  // —— /skills-rm 三行/archive 八行/status 三行与命令中断泛式一行共十五行已撤（P4a Task 4：
  //    回执改 daemon userNotice 铸 sidecar 词库通道——notice.skills.learnedRemoved/learnedNone/
  //    learnedUsage、notice.archive.none/done/unarchiveNone/notArchived/unarchived/deleteNone/
  //    archiveFirst/deleteDone、notice.status.sessionRunning/sessionIdle/sessionGeneric（未知状态词
  //    status 参数原样透传）、notice.session.interrupted；无旁车旧档英文原样=既定 §5.4 取舍）——
  // —— /context：整块匹配保正文；「命令返回 i18n,不要一边英文一边中文」：
  //    明细标签也随语言（daemon 恒英文 'stable segment: ...'，此前只换头尾=中文界面露出英文标签）
  //    整块映射在 localizeNotice 的 contextBlockZh 单点（逐行标签替换+头尾回填），先于模式表分流
  // —— 群控制回执三行与远程主机连接/部署阶段台账十行已撤（P4a Task 5：回执/阶段行改
  //    daemon userNotice 铸 sidecar——群控制沿房间命令行 i18n 增量字段、远程阶段沿
  //    RemoteTestStage.i18n 增量字段下行（HTTP JSON 纯增量）；远程进行中行的省略号属
  //    进行态呈现不入键模板，显示层 localizeNoticeProgress 按原始行尾态补回；
  //    无旁车旧档英文原样=既定 §5.4 取舍）——
];

/** /context 明细标签中英对照：daemon 恒英文、整块本地化时逐行替换行首标签，
 *  数字/占比原样（行格式 `label: tokens (pct)`）。zh 值与词库「上下文构成族」显示名一字不差
 *  （chat.ctx.system/instructions/skills/compacted/chain/memory/teams=chat.ctx.*，subagents=
 *  composer.plus.subagents——GUI 圆环弹层与 /context 回执同物同名，P4d 批D 术语统一；
 *  en 键=daemon 规范英文产出，随 src/serve/session-commands.ts contextBreakdownNotice 逐字）。 */
const CTX_LABELS: ReadonlyArray<[string, string]> = [
  ['stable segment', '系统提示'], ['instructions', '指令正文'], ['skills', '技能注入'],
  ['subagents', '子智能体'], ['teams', '智能体团队'], ['memory', '记忆'],
  ['compacted', '压缩摘要'], ['chain', '历史对话'],
];

/** /context 整块中文渲染（头+逐行标签+尾总量）：未命中 total 行=原样接尾不丢内容。
 *  有据豁免（P4a Task 6 登记，spec §4.9/§6.3 精神）：结构化动态块=逐行标签+纯数字参数，
 *  逐行铸键参数化收益低、正则逐行捕获整块易碎——整块映射保留此单点分支（非 PATTERNS 行，
 *  不受 LEGACY_PATTERN_COUNT 锚管辖）。P5 legacy 退役时本分支随整文件退役、落英文原文
 *  （spec §5.4）。
 *
 *  已知显示边清单（display-only，模型面零触碰；集中登记处）：
 *  ① describe() 截断边（en 面）——观测行超 toolOutputLimit（缺省 30k，src/config/tool-output-limits.ts）
 *     截断时 en 帧显示截断文，zh sidecar 参数携全文渲染（极端长参数下两面显示分歧）；
 *  ② masking 不对称边——maskResult 统一掩码 stdout/stderr 链文（src/harness/tools.ts 唯一脱敏
 *     出口→security/chain.ts），zh sidecar 参数原样回填不二次掩码：极端情形链文已掩码而旁车
 *     feedback 原样（display-only 极端边，P4a Task 3 评审并入本清单）。 */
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

/** 表冻结锚（Task 6 守卫消费）：模式表条数——P2 起表只减不增，变化即守卫红 */
export const LEGACY_PATTERN_COUNT = PATTERNS.length;

/** legacy 匹配函数（原 localizeNotice 正文原样提取，表内容与顺序零变化）：GUI 英文整行透传
 *  （en 用户看 en——强翻中文即 e2e 'resolved: allow' 断言撕裂的根因）；中文时 /context 整块
 *  单点先行，逐一试模式，命中按捕获组回填中文模板，未命中原样返回 */
function legacyLocalize(md: string): string {
  if (getLanguage() !== 'zh') return md;
  if (md.startsWith('Context breakdown:')) return contextBlockZh(md); // 整块单点(标签逐行)——有据豁免见 contextBlockZh 注
  for (const { re, zh } of PATTERNS) {
    const m = re.exec(md);
    if (m === null) continue;
    return zh.replace(/\$(\d)/g, (_, d) => m[Number(d)] ?? '');
  }
  return md;
}

/** 命令回执本地化单点：一行委托共享渲染器（sidecar 优先/legacy 兜底，解析序单点
 *  src/i18n/render.ts）——无旁车调用点旧行为逐字节不变 */
export function localizeNotice(md: string, i18n?: I18nSidecar): string {
  return renderNoticeText(md, i18n, legacyLocalize);
}

/** 远程阶段行渲染（RemoteHostsPane 台账单点消费）：sidecar 本地化 + 进行中省略号按原始行尾态补回。
 *  词库模板不含省略号（键=进行/收口两态共用一键，daemon 推进收口时对原始行原地剥尾），省略号属
 *  进行态呈现不入键——原始行尾带 '...' 且本地化结果未带时补回（en 透传形态已带省略号则不重复），
 *  zh 词库值与 legacy 正则时代逐字节同形（如「建立 SSH 连接与认证...」/「建立 SSH 连接与认证」）。 */
export function localizeNoticeProgress(md: string, i18n?: I18nSidecar): string {
  const out = localizeNotice(md, i18n);
  return md.endsWith('...') && !out.endsWith('...') ? `${out}...` : out;
}
