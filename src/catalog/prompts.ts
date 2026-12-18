/**
 * catalog/prompts 只读面：提示词槽位状态列举（spec 2026-12-14-dynamic-prompt-slots §3——daemon/GUI
 * 槽位菜单与覆盖编辑入口数据源）。行=槽位定义（PROMPT_SLOTS 单点，七槽全列，无覆盖也列），
 * 行内 overrides=两级覆盖档视图：路径与生效判定均走 registry 单点（promptOverridePath /
 * inspectPromptOverride）；两级同 id 并存都列（视图口径不裁遮蔽——遮蔽/append/replace 解析序归
 * harness/prompts/registry 单点，本面只答「哪里有覆盖档、什么 mode」）。
 * 容错沿 Listing（D7）：缺目录/缺档=合法缺席零告警；坏档（读失败/缺 frontmatter/空正文）→ warnings
 * 跳过不抛——列举面宁可少列不可抛死（消费面 daemon GET 清单永不 500）。root=null 只列全局。
 */
import { userConfigDir } from '../config/env';
import { PROMPT_SLOTS, inspectPromptOverride, promptOverridePath } from '../harness/prompts/registry';
import type { PromptSlotId, PromptSlotMode, PromptSlotTiming } from '../harness/prompts/registry';
import type { Listing, Scope } from './types';

/** 一条两级覆盖档视图：scope 定位层级 + path 透出（GUI 编辑入口）+ mode=frontmatter 生效口径 */
export interface PromptSlotOverride {
  scope: Scope;
  path: string;
  mode: PromptSlotMode;
}

/** 槽位状态条目（daemon 消费形状）：id/title/timing 随注册表定义，overrides=两级覆盖视图 */
export interface PromptSlotEntry {
  id: PromptSlotId;
  titleEn: string;
  titleZh: string;
  timing: PromptSlotTiming;
  overrides: PromptSlotOverride[];
}

/**
 * 全槽位状态列举（行序=PROMPT_SLOTS 注册表序；行内 overrides 层序=装载序 global→project）。
 * globalDir 显式传参 = 测试/重定向口（沿 listAgents/listSunxTemplates 先例），缺省 userConfigDir()。
 */
export function listPromptSlots(root: string | null, globalDir?: string): Listing<PromptSlotEntry> {
  const warnings: string[] = [];
  const gdir = globalDir ?? userConfigDir();
  const probe = (file: string, scope: Scope): PromptSlotOverride | null => {
    const inspected = inspectPromptOverride(file);
    warnings.push(...inspected.warnings);
    return inspected.override !== null ? { scope, path: file, mode: inspected.override.mode } : null;
  };
  return {
    entries: PROMPT_SLOTS.map((def) => {
      const overrides: PromptSlotOverride[] = [];
      const global = probe(promptOverridePath(def.id, 'global', '', gdir), 'global');
      if (global) overrides.push(global);
      const project = root !== null ? probe(promptOverridePath(def.id, 'project', root, gdir), 'project') : null;
      if (project) overrides.push(project);
      return { id: def.id, titleEn: def.title.en, titleZh: def.title.zh, timing: def.timing, overrides };
    }),
    warnings,
  };
}
