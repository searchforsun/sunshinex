/**
 * catalog/prompts：提示词槽位读面与覆盖档写面（spec 2026-12-14-dynamic-prompt-slots §3——daemon/GUI
 * 槽位菜单与覆盖编辑入口数据源；creator CLI prompts 写面同源单点）。行=槽位定义（PROMPT_SLOTS 单点，
 * 七槽全列，无覆盖也列），行内 overrides=两级覆盖档视图：路径与生效判定均走 registry 单点
 * （promptOverridePath / inspectPromptOverride）；两级同 id 并存都列（视图口径不裁遮蔽——遮蔽/
 * append/replace 解析序归 harness/prompts/registry 单点，本面只答「哪里有覆盖档、什么 mode」）。
 * 容错沿 Listing（D7）：缺目录/缺档=合法缺席零告警；坏档（读失败/缺 frontmatter/空正文）→ warnings
 * 跳过不抛——列举面宁可少列不可抛死（消费面 daemon GET 清单永不 500）。root=null 只列全局。
 * 写面（CLI 与 serve handler 共用）：composePromptOverride=frontmatter 组装单点；writePromptOverrideLocal
 * /deletePromptOverrideLocal=本地覆盖档落盘/删档+notify；remote write-through 留在 serve 层。
 */
import * as fs from 'node:fs';
import { userConfigDir } from '../config/env';
import { PROMPT_SLOTS, inspectPromptOverride, promptOverridePath } from '../harness/prompts/registry';
import type { PromptSlotId, PromptSlotMode, PromptSlotTiming } from '../harness/prompts/registry';
import { CatalogWriteError, notifyCatalogWrite, writeJsonAtomic } from './io';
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

/** 覆盖档 frontmatter 组装单点（serve PUT 与 CLI set 共用）：已带 frontmatter（trim 后以 `---` 开头）
 *  原样直写（raw 回环保真，mode 以文件内 frontmatter 为准）；裸正文按 mode 组装。 */
export function composePromptOverride(content: string, mode: PromptSlotMode): string {
  const trimmed = content.trim();
  if (trimmed.startsWith('---')) return content;
  return `---\nmode: ${mode}\n---\n\n${trimmed}\n`;
}

/** 本地覆盖档原子写（CLI/本地 scope 单点）：校验槽位成员/项目 root/非空正文 → 组装 → 原子写
 *  （缺目录递归建）→ 写通知；返回写入文件路径。远程 write-through 归 serve 层（先远端后镜像）。 */
export function writePromptOverrideLocal(
  slot: PromptSlotId,
  scope: Scope,
  root: string | null,
  mode: PromptSlotMode,
  content: string,
): string {
  if (!PROMPT_SLOTS.some((s) => s.id === slot)) {
    throw new CatalogWriteError('INVALID', `unknown prompt slot: ${slot}`);
  }
  if (scope === 'project' && (root === null || root === '')) {
    throw new CatalogWriteError('INVALID', 'project scope requires root');
  }
  if (content.trim() === '') {
    throw new CatalogWriteError('INVALID', 'prompt content must be non-empty');
  }
  const file = promptOverridePath(slot, scope, scope === 'project' ? (root as string) : '');
  writeJsonAtomic(file, composePromptOverride(content, mode));
  notifyCatalogWrite('prompts', scope, root);
  return file;
}

/** 本地覆盖档删除（恢复内置默认）：缺档返回 false（调用方按 NOT_FOUND/404 呈现）；删档成功发写通知。 */
export function deletePromptOverrideLocal(slot: PromptSlotId, scope: Scope, root: string | null): boolean {
  if (!PROMPT_SLOTS.some((s) => s.id === slot)) {
    throw new CatalogWriteError('INVALID', `unknown prompt slot: ${slot}`);
  }
  if (scope === 'project' && (root === null || root === '')) {
    throw new CatalogWriteError('INVALID', 'project scope requires root');
  }
  const file = promptOverridePath(slot, scope, scope === 'project' ? (root as string) : '');
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  notifyCatalogWrite('prompts', scope, root);
  return true;
}
