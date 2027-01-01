/**
 * catalog/sunx 只读面：品性模板目录（<sunx 目录>/<id>/sunx.md）两级位置合并列举 + 遮蔽标注。
 * 落位单点 sunxDir 镜像 agentsDir/teamsDir：project=<root>/.sunshinex/sunx、global=<userConfigDir>/sunx
 * （globalDir 显式传参 = 测试/重定向口）。frontmatter name/description + 正文=品性章程（charter），
 * 解析词法复用 parseAgentFrontmatter 单点（sunx.md 与 agent.md 同款单行 KV frontmatter 词法——
 * name 必填、description 可选、frontmatter 后正文全量），不另造解析器。
 * 全程宽容（Controller 裁定 2026-11-15，与 agents 的 harness.AgentRegistry 装载 fail-fast 有意不同）：
 * 本目录只喂「创建弹窗挑选」——模板不进任何运行面/装配链，坏档炸装配的连锁不存在；单文件畸形
 * （缺 frontmatter/缺 name/读失败）→ warnings 跳过不抛死，弹窗拿到的清单永远可用（坏档死弹窗比
 * 少一个模板恶劣得多）；agents 目录的 fail-fast 因其条目直接影响运行面（坏 agent.md 会死锁整次
 * 会话装配），两处取舍有意分叉。本面无写面（模板创建走用户手编文件，GUI 只读消费）。
 * 两级层序（高→低，与 listAgents/listTeams 同构）：全局 ~/.sunshinex/sunx 垫底、项目
 * <root>/.sunshinex/sunx 遮蔽——同 id 撞车时被撞全局行保留在列标 shadowed:true（视图口径），
 * 消费面（弹窗挑选）只取未遮蔽行。缺目录 = 空清单零告警（Listing D7 容错口径）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { sunxContainerDir } from '../config/data-dir';
import { parseAgentFrontmatter } from '../harness/agent-defs';
import type { Listing, Scope } from './types';

/** sunx 模板落位单点（镜像 agentsDir/teamsDir）：project=<root>/.sunshinex/sunx、global=<sunx 容器根>；
 *  globalDir 显式传参 = 测试/重定向口。global 层与持久化域同容器（sunxContainerDir 单点——settings
 *  语义键 sunxDir 一次切换两处同迁,防「域迁新容器模板仍扫旧目录」漂移,2026-11-16 技术债补审 G1）。
 *  project 分支 root:null → cwd 回退仅为签名全整改（沿 agentsDir 同形）；listSunxTemplates 对
 *  root:null 刻意整体跳过项目级（见该函数注释），不经此回退。 */
export function sunxDir(scope: Scope, root: string | null, globalDir?: string): string {
  if (scope === 'global') return globalDir ?? sunxContainerDir();
  return path.join(root ?? process.cwd(), '.sunshinex', 'sunx');
}

/** catalog 品性模板列表条目（ruling 2 行形状）：id/scope 定位 + 遮蔽标注 + frontmatter 元数据 + 章程全量。
 *  无 bodyPreview 帽（agents/teams 清单面的 200 帽为设置面板防击穿；本面唯一消费方是创建弹窗——
 *  选中即回填全文进 textarea，预览键零消费面，裁定不带） */
export interface SunxTemplateEntry {
  id: string;
  name: string;
  /** frontmatter description（可选键：空/缺席省键——弹窗只回填 name/charter，description 随行透出
   *  供清单消费方按需展示） */
  description?: string;
  /** 品性章程正文全量（frontmatter 之后；弹窗选中即全文回填 charter 文本域，可改） */
  charter: string;
  /** 条目来源层级：project = <root>/.sunshinex/sunx/；global = <userConfigDir>/sunx/；builtin = 程序内置（批三,链底） */
  source: Scope | 'builtin';
  /** true = 被更高优先同 id 遮蔽（被撞全局行保留在列，沿 listAgents 视图口径；生效条目恒 false） */
  shadowed: boolean;
}

export type SunxTemplateLang = 'en' | 'zh';

/** 程序内置模板（批三,链底分发随 npm 包）：首枚「反向采访建席」——推进采访每步优先用
 *  ask_question（2–5 选项+allowCustom 自由输入），一次只问一个问题 → 大白话复述目标与流程 →
 *  问清数据源/验收/禁止事项 → 固化 charter 与首条 schedule 建议。内置默认品性随当前界面语言
 *  （en/zh）返回对应文案（2026-12-25 用户裁定「写入默认品性识别当前语言」）；同 id 用户档
 *  （项目/全局）遮蔽本行。 */
const BUILTIN_SUNX_TEMPLATES: Array<{
  id: string;
  name: Record<SunxTemplateLang, string>;
  description: Record<SunxTemplateLang, string>;
  charter: Record<SunxTemplateLang, string>;
}> = [
  {
    id: 'interview',
    name: { en: 'Reverse-interview standup', zh: '反向采访建席' },
    description: {
      en: 'Question-driven charter building: one question at a time, plain-language restatement, then data sources / acceptance / prohibitions.',
      zh: '以提问驱动的品性构建：一次只问一个问题，用大白话复述，再问清数据源/验收标准/禁止事项。',
    },
    charter: {
      en: [
        'Build the Sunx charter by interviewing the user. Use the ask_question tool to advance the interview at every step: offer 2-5 concrete options and enable free-form input (allowCustom: true) so the user can pick an option or answer in their own words. Ask exactly ONE question per turn and wait for the answer before continuing; never batch questions. Fall back to a single concise plain-text question only if ask_question is unavailable.',
        '',
        "1. Outcome. Use ask_question to ask what the Sunx should drive toward, in the user's own words.",
        '2. Restate. Summarize the goal and the working flow back in plain language; call ask_question to have the user confirm or correct it.',
        '3. Pin down, one question each via ask_question: data sources (what to read, where it lives), acceptance (how a run is judged done), and hard prohibitions (what must never happen).',
        '4. Finalize. Write the charter from the answers, show the complete final charter to the user, and call ask_question for explicit confirmation. After the user confirms, tell the user to copy that exact charter text, open this Sunx\'s "Edit Sunx" dialog, paste it into the charter field, and save to overwrite the default charter; do not claim it changed before the user confirms it is saved. Then call ask_question to propose the first scheduled task and wait for approval before creating anything.',
      ].join('\n'),
      zh: [
        '通过逐个向用户提问来建立 Sunx 品性。推进采访的每一步都使用 ask_question 工具：给出 2–5 个具体选项并开启自由输入（allowCustom: true），让用户既可点选也可用自己的话作答。每轮只问一个问题，等用户回答后再继续，绝不一次抛出多个问题。仅在 ask_question 不可用时，才退化为一句简洁的纯文本提问。',
        '',
        '1. 目标。用 ask_question 询问这个 Sunx 要推动什么结果，让用户用自己的话回答。',
        '2. 复述。用大白话把目标和协作流程复述给用户，并调用 ask_question 请其确认或纠正。',
        '3. 逐项问清（每次只问一个，均使用 ask_question）：数据源（读什么、在哪里）、验收标准（怎样算完成）、硬性禁止事项（绝不能发生什么）。',
        '4. 定稿。根据回答写出品性章程，把完整章程展示给用户，并调用 ask_question 请其明确确认。用户确认后，提示用户复制这份完整章程，打开此 Sunx 的「编辑 Sunx」弹窗，粘贴到品性栏并保存，以覆盖默认品性；在用户确认已保存前不得声称已更改。然后在创建任何内容之前，调用 ask_question 提议首个定时任务并等待批准。',
      ].join('\n'),
    },
  },
];

/**
 * 两级合并列举（层序=装载序：全局 → 项目，各层内按 id 字典序沿 listAgents 口径）。
 * 容错口径沿 Listing（D7）：目录缺 = 空清单不算错；单文件畸形（frontmatter 缺块/缺 name、读失败）
 * 一律降级产 warnings 不抛——全程宽容（模块头裁定：模板只影响表单，不进装配链，宁可少列不可抛死）。
 * 扫描几何镜像 listAgents：仅收 <id>/sunx.md 常规目录（非目录/缺 sunx.md 的目录静默跳过——几何不
 * 合非「坏档」，零告警）。root:null 时项目级整体跳过（只列全局，沿 listAgents 口径：无项目上下文
 * 凭空落 cwd 只会伪扫）。
 * 遮蔽语义（与 listAgents/listTeams 视图逐层同构）：项目最高（同 id 撞全局，被撞全局行 shadowed:true
 * 保留在列）；全局垫底。
 */
export function listSunxTemplates(root: string | null, globalDir?: string, lang: SunxTemplateLang = 'en'): Listing<SunxTemplateEntry> {
  const warnings: string[] = [];
  /** 单目录扫描：仅收 <id>/sunx.md 常规目录（沿 listAgents 几何，无 sunx.md 的目录跳过） */
  const scan = (dir: string, scope: Scope): Map<string, SunxTemplateEntry> => {
    const out = new Map<string, SunxTemplateEntry>();
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, 'sunx.md');
      if (!fs.existsSync(file)) continue;
      try {
        const meta = parseAgentFrontmatter(fs.readFileSync(file, 'utf8'), 'sunx.md');
        out.set(entry.name, {
          id: entry.name,
          name: meta.name,
          ...(meta.description !== '' ? { description: meta.description } : {}),
          charter: meta.body,
          source: scope,
          shadowed: false,
        });
      } catch (e) {
        warnings.push(`${file}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return out;
  };
  const globalEntries = scan(sunxDir('global', root, globalDir), 'global');
  const projectEntries = root !== null ? scan(sunxDir('project', root, globalDir), 'project') : new Map<string, SunxTemplateEntry>();
  // 项目最高：同 id 撞全局——全局条目保留在列、标 shadowed:true（视图口径，消费面只取未遮蔽行）
  for (const id of projectEntries.keys()) {
    const g = globalEntries.get(id);
    if (g) globalEntries.set(id, { ...g, shadowed: true });
  }
  const byId = (a: SunxTemplateEntry, b: SunxTemplateEntry): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // builtin 链底（批三,spec 2026-12-14-dynamic-prompt-slots §6）：程序内置模板只喂创建弹窗不进运行链；
  // 同 id 用户档（项目/全局）遮蔽 builtin 行（shadowed:true 保留在列,视图口径同上）
  const userIds = new Set([...projectEntries.keys(), ...globalEntries.keys()]);
  const builtinEntries = BUILTIN_SUNX_TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name[lang],
    description: t.description[lang],
    charter: t.charter[lang],
    source: 'builtin' as const,
    shadowed: userIds.has(t.id),
  }));
  return {
    entries: [
      ...[...globalEntries.values()].sort(byId),
      ...[...projectEntries.values()].sort(byId),
      ...builtinEntries.sort(byId),
    ],
    warnings,
  };
}
