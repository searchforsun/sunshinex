/**
 * catalog/prompts 只读面：提示词槽位状态列举（spec 2026-12-14-dynamic-prompt-slots §3——daemon/GUI
 * 的 4 槽菜单与覆盖编辑入口数据源）。行=槽位定义（PROMPT_SLOTS 单点，恒列满 4 员，无覆盖也列——
 * daemon 需要完整槽位菜单），行内 overrides=两级覆盖档视图：global=<userConfigDir>/prompts/<id>.md、
 * project=<root>/.sunshinex/prompts/<id>.md，两级同 id 并存都列（视图口径不裁遮蔽——槽位文件的
 * 遮蔽/append/replace 解析序归 harness/prompts/registry 单点，本面只答「哪里有覆盖档、什么 mode」）。
 * 覆盖行=「生效覆盖」口径：档存在且 frontmatter 在场且正文非空（与 registry readOverride 生效判定
 * 同判——不生效的档不入列）；mode 词法复用 frontmatter 词法叶单点（FRONTMATTER_RE/parseFrontmatterKV，
 * registry 同源），缺 mode 缺省 append、非法 mode 告警按 append 生效（registry 同口径）。
 * 容错沿 Listing（D7）：缺目录/缺档=合法缺席零告警；坏档（读失败/缺 frontmatter/空正文）→ warnings
 * 跳过不抛——列举面宁可少列不可抛死（消费面 daemon GET 清单永不 500）。root=null 只列全局
 * （沿 listSunxTemplates/listAgents 口径：无项目上下文凭空落 cwd 只会伪扫）。本面无写面
 * （覆盖档走用户手编文件，GUI 编辑入口=文件路径透出，Task 18/19 接线）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { userConfigDir } from '../config/env';
import { PROMPT_SLOTS } from '../harness/prompts/registry';
import type { PromptSlotId, PromptSlotMode, PromptSlotTiming } from '../harness/prompts/registry';
import { FRONTMATTER_RE, parseFrontmatterKV } from '../frontmatter';
import type { Listing, Scope } from './types';

/** 一条两级覆盖档视图：scope 定位层级 + path 透出（GUI 编辑入口）+ mode=frontmatter 生效口径 */
export interface PromptSlotOverride {
  scope: Scope;
  path: string;
  mode: PromptSlotMode;
}

/** 槽位状态条目（Task 18 daemon 消费形状）：id/title/timing 随注册表定义，overrides=两级覆盖视图 */
export interface PromptSlotEntry {
  id: PromptSlotId;
  titleEn: string;
  titleZh: string;
  timing: PromptSlotTiming;
  overrides: PromptSlotOverride[];
}

/**
 * 全 4 槽状态列举（行序=PROMPT_SLOTS 注册表序；行内 overrides 层序=装载序 global→project）。
 * globalDir 显式传参 = 测试/重定向口（沿 listAgents/listSunxTemplates 先例），缺省 userConfigDir()。
 */
export function listPromptSlots(root: string | null, globalDir?: string): Listing<PromptSlotEntry> {
  const warnings: string[] = [];
  const globalPrompts = path.join(globalDir ?? userConfigDir(), 'prompts');
  const projectPrompts = root !== null ? path.join(root, '.sunshinex', 'prompts') : null;
  /** 单档探测：缺档=合法缺席 null；坏档 warnings 跳过；非法 mode 告警按 append 生效（registry 同口径） */
  const probe = (file: string, scope: Scope): PromptSlotOverride | null => {
    if (!fs.existsSync(file)) return null; // 缺档=合法缺席零告警
    let md: string;
    try {
      md = fs.readFileSync(file, 'utf8');
    } catch (e) {
      warnings.push(`${file}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
    const m = FRONTMATTER_RE.exec(md);
    if (!m) {
      warnings.push(`${file}: override file has no frontmatter, builtin default applies`);
      return null;
    }
    const kv = parseFrontmatterKV(md);
    const mode: PromptSlotMode = kv.mode === 'replace' ? 'replace' : 'append';
    if (kv.mode !== undefined && kv.mode !== 'append' && kv.mode !== 'replace') {
      warnings.push(`${file}: override mode "${kv.mode}" is not append|replace, append applies`);
    }
    const body = md.slice(m[0].length).trim();
    if (body.length === 0) {
      warnings.push(`${file}: override body is empty, builtin default applies`);
      return null;
    }
    return { scope, path: file, mode };
  };
  return {
    entries: PROMPT_SLOTS.map((def) => {
      const overrides: PromptSlotOverride[] = [];
      const global = probe(path.join(globalPrompts, `${def.id}.md`), 'global');
      if (global) overrides.push(global);
      const project = projectPrompts !== null ? probe(path.join(projectPrompts, `${def.id}.md`), 'project') : null;
      if (project) overrides.push(project);
      return { id: def.id, titleEn: def.title.en, titleZh: def.title.zh, timing: def.timing, overrides };
    }),
    warnings,
  };
}
