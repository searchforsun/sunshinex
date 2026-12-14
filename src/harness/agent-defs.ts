/** 子智能体静态定义/落位/解析叶（Q 环解：自 subagent.ts 与 catalog/agents.ts 抽出纯定义与
 *  目录落位单点——消除 catalog/agents↔harness/subagent 及 subagent↔reactor↔context/index 环，
 *  原路径再导出保消费面零改动）。 */
import * as fs from 'fs';
import * as path from 'path';
import type { AgentRole } from '../types';
import { userConfigDir } from '../config/env';
import { FRONTMATTER_RE, parseFrontmatterKV } from '../frontmatter';

/** 四角色任务框定（多角色子智能体预设：只做框定与档位建议，不新增模型通道）；label/framing 恒英文单语（角色行直接进 fork 提示词） */
export const ROLE_PRESETS: Record<AgentRole, { label: string; framing: string }> = {
  planner: { label: 'Planner', framing: 'requirement breakdown, solution and plan' },
  developer: { label: 'Developer', framing: 'code implementation, refactoring' },
  tester: { label: 'Tester', framing: 'test case generation, execution and reporting' },
  reviewer: { label: 'Reviewer', framing: 'convention, logic and security review' },
};

/** 解析 agent.md 的简易 frontmatter（词法单点 frontmatter.parseFrontmatterKV；严格策略：
 *  无 frontmatter 块或缺 name 即 fail-fast）。enabled 缺省 true，仅字面 'false' 为 false。 */
export function parseAgentFrontmatter(md: string): {
  name: string;
  description: string;
  version: string;
  body: string;
  memory: boolean;
  enabled: boolean;
  isolation?: 'worktree';
  executor?: 'internal-team' | 'external-cli';
} {
  const m = FRONTMATTER_RE.exec(md);
  if (!m) throw new Error('agent.md missing frontmatter');
  const out: Record<string, string> = { name: '', description: '', version: '0.1.0', ...parseFrontmatterKV(md) };
  if (!out.name) throw new Error('agent.md frontmatter missing name');
  const executor = out.executor === 'internal-team' || out.executor === 'external-cli' ? out.executor : undefined;
  return {
    name: out.name,
    description: out.description,
    version: out.version,
    body: md.slice(m[0].length).trim(),
    memory: out.memory === 'true',
    enabled: out.enabled !== 'false',
    ...(out.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
    ...(executor !== undefined ? { executor } : {}),
  };
}

/** agents 落位单点：global=<userConfigDir>/agents；project=<root>/.sunshinex/agents */
export function agentsDir(scope: 'global' | 'project', root: string | null, globalDir?: string): string {
  if (scope === 'global') return path.join(globalDir ?? userConfigDir(), 'agents');
  return path.join(root ?? process.cwd(), '.sunshinex', 'agents');
}

/** 旧位置一次性自动迁移：<root>/agents/ 在场时把历史条目搬入标准新家 <root>/.sunshinex/agents/，
 *  搬空后删除旧目录；legacy 目录不存在 = 快路径零开销。 */
export function migrateLegacyAgentsOnce(root: string): string[] {
  const warnings: string[] = [];
  const legacyDir = path.join(root, 'agents');
  if (!fs.existsSync(legacyDir)) return warnings;
  const newHome = agentsDir('project', root);
  for (const entry of fs.readdirSync(legacyDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      warnings.push(`agents 迁移：非目录条目留在原地 ${path.join(legacyDir, entry.name)}`);
      continue;
    }
    const src = path.join(legacyDir, entry.name);
    const dest = path.join(newHome, entry.name);
    try {
      if (fs.existsSync(dest)) {
        fs.rmSync(src, { recursive: true }); // 新家已有同 id = 陈旧重复：删旧副本、新家不动
        continue;
      }
      fs.mkdirSync(newHome, { recursive: true });
      try {
        fs.renameSync(src, dest); // 同卷 rename 原子搬移
      } catch {
        fs.cpSync(src, dest, { recursive: true }); // rename 异常回退拷贝+删源
        fs.rmSync(src, { recursive: true });
      }
    } catch (e) {
      warnings.push(`agents 迁移失败（条目留在原地）${src}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  try {
    if (fs.readdirSync(legacyDir).length === 0) fs.rmdirSync(legacyDir);
  } catch {
    // 旧目录删除失败不致命：内容已空/已迁，留待用户手清
  }
  return warnings;
}

/** 生效子智能体清单（ContextManager 冻结快照与 DriftDetector 漂移比对同源单点）：
 *  内建四角色 + 两级目录（全局垫底、项目就近遮蔽），enabled:false 剔除；内建 id 不可被目录条目遮蔽。 */
export function listAgentDefs(root: string, globalDir?: string): Array<{ id: string; name: string; description: string; framing: string }> {
  const out = new Map<string, { id: string; name: string; description: string; framing: string }>();
  for (const role of Object.keys(ROLE_PRESETS) as AgentRole[]) {
    const p = ROLE_PRESETS[role];
    out.set(role, { id: role, name: p.label, description: p.framing, framing: p.framing });
  }
  const dirs = [agentsDir('global', root, globalDir), agentsDir('project', root, globalDir)];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      // 内建 id 保护（hasOwnProperty 防原型链误伤：'constructor' 等非内建条目照走装载面）
      if (Object.prototype.hasOwnProperty.call(ROLE_PRESETS, entry.name)) continue;
      const file = path.join(dir, entry.name, 'agent.md');
      if (!fs.existsSync(file)) continue;
      try {
        const meta = parseAgentFrontmatter(fs.readFileSync(file, 'utf8'));
        if (!meta.enabled) continue;
        out.set(entry.name, { id: entry.name, name: meta.name, description: meta.description, framing: meta.body });
      } catch {
        // 单条目坏档：跳过（快照装配面宽容语义）
      }
    }
  }
  return [...out.values()];
}
