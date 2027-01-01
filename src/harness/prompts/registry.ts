/**
 * 提示词槽位注册表（spec 2026-12-14-dynamic-prompt-slots §2）：策略正文两级文件遮蔽解析单点。
 * 文件在 = 已覆盖（append 叠加 / replace 替换），删文件 = 回内置默认；内置最优随程序内置，绝不预写磁盘。
 * 协议外壳（占位符注入区/反注入边界/出牌契约）恒由各模板模块拼装，本模块只裁「策略正文」。
 * 占位符语义：槽位正文随合成全文一并过 render（shared.ts 单遍填充）——正文内 `{{大写_TOKEN}}` 形式的
 * 已声明 token 会被运行值替换、未知键原样保留，自定义正文请避用此类写法（MANUAL「提示词策略」节同口径）。
 * 坏档宽容：warning + 回内置默认，永不抛（消费面在运行链）。恒只读、零缓存（call-time 每次现读）。
 * 槽位标题（title）是显示元数据，唯一来源为词库 prompt.slot.<id>.title（entryTexts 成对读取，
 * 与当前语言无关，不进 buildMessages/提示词正文）——daemon wire titleEn/titleZh 经 catalog/prompts 同源投影。
 */
import * as fs from 'fs';
import * as path from 'path';
import { entryTexts } from '../../i18n';
import type { MessageKey } from '../../i18n';
import { userConfigDir } from '../../config/env';
import { FRONTMATTER_RE, parseFrontmatterKV } from '../../frontmatter';
import { DEFAULT_SUMMARY_STRATEGY } from './summarizer';
import { DEFAULT_CONSOLIDATION_STRATEGY, DEFAULT_EXTRACTION_STRATEGY } from './memory';
import { DEFAULT_LEARNED_STRATEGY } from './learned';
import { DEFAULT_INIT_GUIDE_STRATEGY } from '../agents-init';
import { DEFAULT_SCHEDULER_GUIDE, DEFAULT_AGENT_TEAM_GUIDE, DEFAULT_SWARM_GUIDE } from '../task-recipes';
import { DEFAULT_PLAN_DOC_STRATEGY } from '../plan-flow';
import { DEFAULT_SUNX_STRATEGY } from './shared';

export type PromptSlotId =
  | 'memory-extraction'
  | 'memory-consolidation'
  | 'learned-distill'
  | 'compaction'
  | 'sunx-strategy'
  | 'plan-doc'
  | 'init-guide'
  | 'scheduler-guide'
  | 'agent-team-guide'
  | 'swarm-guide';
/** 接线时点三态（spec §3）：call-time=独立小调用现读；chain-tail=随 note 一次性入链；session-frozen=冻结快照段 */
export type PromptSlotTiming = 'call-time' | 'chain-tail' | 'session-frozen';
export type PromptSlotMode = 'append' | 'replace';

export interface PromptSlotDef {
  id: PromptSlotId;
  /** 双语显示元数据（daemon wire titleEn/titleZh 来源）——词库 prompt.slot.<id>.title 经 entryTexts 成对读取 */
  title: { en: string; zh: string };
  timing: PromptSlotTiming;
  defaultBody: string;
}

const SLOT_TITLE_KEYS: Partial<Record<PromptSlotId, MessageKey>> = {
  'memory-extraction': 'prompt.slot.memory-extraction.title',
  'memory-consolidation': 'prompt.slot.memory-consolidation.title',
  'learned-distill': 'prompt.slot.learned-distill.title',
  'compaction': 'prompt.slot.compaction.title',
  'init-guide': 'prompt.slot.init-guide.title',
  'plan-doc': 'prompt.slot.plan-doc.title',
  'sunx-strategy': 'prompt.slot.sunx-strategy.title',
  'scheduler-guide': 'prompt.slot.scheduler-guide.title',
  'agent-team-guide': 'prompt.slot.agent-team-guide.title',
  'swarm-guide': 'prompt.slot.swarm-guide.title',
};

/** 槽位标题双语元数据：词库为唯一来源（entryTexts 与当前语言无关地成对读取）；
 *  双语键在册由 i18n validate/messages.coverage 强制，缺失仅作防御回落 id */
function slotTitle(id: PromptSlotId): { en: string; zh: string } {
  const key = SLOT_TITLE_KEYS[id];
  if (key === undefined) return { en: id, zh: id };
  const texts = entryTexts(key);
  if (texts === undefined) return { en: id, zh: id };
  return { en: texts.text.en ?? id, zh: texts.text.zh ?? id };
}

export const PROMPT_SLOTS: readonly PromptSlotDef[] = [
  // memory-extraction/memory-consolidation defaultBody 回填（Task 14）：内置策略正文单点引自 memory 模板
  // （壳肉同源，禁第二处拷贝）；提取 builtin 输出与拆分前逐字节一致、整理帽行移入尾段（裁定 3）——
  // golden 锚钉于 extractor.test.ts / consolidate.test.ts
  { id: 'memory-extraction', title: slotTitle('memory-extraction'), timing: 'call-time', defaultBody: DEFAULT_EXTRACTION_STRATEGY },
  { id: 'memory-consolidation', title: slotTitle('memory-consolidation'), timing: 'call-time', defaultBody: DEFAULT_CONSOLIDATION_STRATEGY },
  // learned-distill.defaultBody 回填（Task 15）：内置 VALUE GATE 门控块+章节结构行+pitfall 行单点引自
  // learned 模板（壳肉同源，禁第二处拷贝）；取舍 (b) 披露双行重排（Task 14 整理帽行先例）——spec §1/§2
  // 槽面「沉淀价值门控与章节结构」整体可覆写（golden 改后基线+句集保全锚钉于 learned-extract.test.ts）
  { id: 'learned-distill', title: slotTitle('learned-distill'), timing: 'call-time', defaultBody: DEFAULT_LEARNED_STRATEGY },
  // compaction.defaultBody 回填（Task 13）：内置策略三行单点引自 summarizer（壳肉同源，禁第二处拷贝）；
  // builtin 输出与拆分前逐字节一致（summarizer.test.ts golden 锚钉死）
  { id: 'compaction', title: slotTitle('compaction'), timing: 'call-time', defaultBody: DEFAULT_SUMMARY_STRATEGY },
  // 批二三槽（spec §1.1/§3）：defaultBody 单点引自各自模块（壳肉同源禁二拷贝）
  { id: 'init-guide', title: slotTitle('init-guide'), timing: 'call-time', defaultBody: DEFAULT_INIT_GUIDE_STRATEGY },
  // 任务配方三槽（提示词注入命令 2026-12-26）：defaultBody 单点引自 task-recipes（壳肉同源禁二拷贝）
  // title 经词库键 prompt.slot.<id>.title（slotTitle 直读，dev1 合并补迁已登记）
  { id: 'scheduler-guide', title: slotTitle('scheduler-guide'), timing: 'call-time', defaultBody: DEFAULT_SCHEDULER_GUIDE },
  { id: 'agent-team-guide', title: slotTitle('agent-team-guide'), timing: 'call-time', defaultBody: DEFAULT_AGENT_TEAM_GUIDE },
  { id: 'swarm-guide', title: slotTitle('swarm-guide'), timing: 'call-time', defaultBody: DEFAULT_SWARM_GUIDE },
  { id: 'plan-doc', title: slotTitle('plan-doc'), timing: 'chain-tail', defaultBody: DEFAULT_PLAN_DOC_STRATEGY },
  { id: 'sunx-strategy', title: slotTitle('sunx-strategy'), timing: 'session-frozen', defaultBody: DEFAULT_SUNX_STRATEGY },
];

export interface ResolvedPromptSlot { body: string; source: 'builtin' | 'global-append' | 'global-replace' | 'project-append' | 'project-replace' }

export interface PromptOverrideView { mode: PromptSlotMode; body: string }
export interface PromptOverrideInspection { override: PromptOverrideView | null; warnings: string[] }

function slotDef(id: PromptSlotId): PromptSlotDef {
  const def = PROMPT_SLOTS.find((s) => s.id === id);
  if (def === undefined) throw new Error(`unknown prompt slot: ${id}`);
  return def;
}

/** 槽位覆盖档落位单点：project=<root>/.sunshinex/prompts/<id>.md；global=<globalDir>/prompts/<id>.md */
export function promptOverridePath(
  id: PromptSlotId,
  scope: 'project' | 'global',
  root: string,
  globalDir: string = userConfigDir(),
): string {
  return scope === 'global'
    ? path.join(globalDir, 'prompts', `${id}.md`)
    : path.join(root, '.sunshinex', 'prompts', `${id}.md`);
}

/** 单档读取/校验单点（registry/catalog/端点共用）：缺档=合法缺席零警告；读失败/无 frontmatter/空正文
 *  告警并回内置默认；非法 mode 告警按 append 生效。 */
export function inspectPromptOverride(file: string): PromptOverrideInspection {
  const warnings: string[] = [];
  let md: string;
  try {
    md = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      warnings.push(`${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { override: null, warnings };
  }
  const m = FRONTMATTER_RE.exec(md);
  if (!m) {
    warnings.push(`${file}: override file has no frontmatter, builtin default applies`);
    return { override: null, warnings };
  }
  const kv = parseFrontmatterKV(md);
  const mode: PromptSlotMode = kv.mode === 'replace' ? 'replace' : 'append';
  if (kv.mode !== undefined && kv.mode !== 'append' && kv.mode !== 'replace') {
    warnings.push(`${file}: override mode "${String(kv.mode)}" is not append|replace, append applies`);
  }
  const body = md.slice(m[0].length).trim();
  if (body.length === 0) {
    warnings.push(`${file}: override body is empty, builtin default applies`);
    return { override: null, warnings };
  }
  return { override: { mode, body }, warnings };
}

/** 解析单点：项目级遮蔽全局遮蔽内置；append = 默认正文 + '\n\n' + 用户正文；replace = 仅用户正文 */
export function resolvePromptSlot(id: PromptSlotId, root: string, globalDir: string = userConfigDir()): ResolvedPromptSlot {
  const def = slotDef(id);
  const project = inspectPromptOverride(promptOverridePath(id, 'project', root, globalDir));
  for (const w of project.warnings) console.warn(`[prompts] ${w}`);
  if (project.override !== null) {
    return project.override.mode === 'replace'
      ? { body: project.override.body, source: 'project-replace' }
      : { body: `${def.defaultBody}\n\n${project.override.body}`, source: 'project-append' };
  }
  const global = inspectPromptOverride(promptOverridePath(id, 'global', root, globalDir));
  for (const w of global.warnings) console.warn(`[prompts] ${w}`);
  if (global.override !== null) {
    return global.override.mode === 'replace'
      ? { body: global.override.body, source: 'global-replace' }
      : { body: `${def.defaultBody}\n\n${global.override.body}`, source: 'global-append' };
  }
  return { body: def.defaultBody, source: 'builtin' };
}
