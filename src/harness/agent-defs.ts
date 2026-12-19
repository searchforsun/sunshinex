/** 子智能体静态定义/落位/解析叶（Q 环解：自 subagent.ts 与 catalog/agents.ts 抽出纯定义与
 *  目录落位单点——消除 catalog/agents↔harness/subagent 及 subagent↔reactor↔context/index 环，
 *  原路径再导出保消费面零改动）。 */
import * as fs from 'fs';
import * as path from 'path';
import type { AgentRole } from '../types';
import { userConfigDir } from '../config/env';
import { parseEffort } from '../config/effort';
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
export function parseAgentFrontmatter(md: string, label = 'agent.md'): {
  name: string;
  description: string;
  version: string;
  body: string;
  memory: boolean;
  enabled: boolean;
  isolation?: 'worktree';
  /** 执行器声明（2026-12-19 用户裁定语义重定义）：`internal-team`/`external-cli` 沿旧形保留（解析兼容），
   *  新形 `external:<id>` = 该角色派发路由到外置智能体（id = externalAgents 条目 id，spec §4.3） */
  executor?: string;
  /** 角色专属模型覆写（2026-12-19 用户裁定「预设智能体选模型」）：model id，缺省=跟随主对话 */
  model?: string;
  /** 角色专属思考强度覆写（七档闭集，非法值静默丢弃=配置缺省态；缺省=跟随主对话档） */
  effort?: string;
} {
  const m = FRONTMATTER_RE.exec(md);
  if (!m) throw new Error(`${label} missing frontmatter`);
  const out: Record<string, string> = { name: '', description: '', version: '0.1.0', ...parseFrontmatterKV(md) };
  if (!out.name) throw new Error(`${label} frontmatter missing name`);
  const executor = out.executor === 'internal-team' || out.executor === 'external-cli' || /^external:.+/.test(out.executor) ? out.executor : undefined;
  const model = out.model?.trim();
  const effort = parseEffort(out.effort);
  return {
    name: out.name,
    description: out.description,
    version: out.version,
    body: md.slice(m[0].length).trim(),
    memory: out.memory === 'true',
    enabled: out.enabled !== 'false',
    ...(out.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
    ...(executor !== undefined ? { executor } : {}),
    ...(model !== undefined && model !== '' ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
  };
}

/** agents 落位单点：global=<userConfigDir>/agents；project=<root>/.sunshinex/agents */
export function agentsDir(scope: 'global' | 'project', root: string | null, globalDir?: string): string {
  if (scope === 'global') return path.join(globalDir ?? userConfigDir(), 'agents');
  return path.join(root ?? process.cwd(), '.sunshinex', 'agents');
}

/** 生效子智能体清单（ContextManager 冻结快照与 DriftDetector 漂移比对同源单点）：
 *  层序 = 内建四角色（链底兜底）→ 全局目录 → 项目目录（就近遮蔽，后到 set 覆盖先到）；
 *  同名 agent.md 可覆盖内建角色或 `enabled: false` 停用（B-P1 批二 spec §5.5——内建保护行删，
 *  预设角色降为兜底而非不可触顶）。enabled:false 剔除。 */
export function listAgentDefs(root: string, globalDir?: string): Array<{ id: string; name: string; description: string; framing: string; model?: string; effort?: string }> {
  const out = new Map<string, { id: string; name: string; description: string; framing: string; model?: string; effort?: string }>();
  for (const role of Object.keys(ROLE_PRESETS) as AgentRole[]) {
    const p = ROLE_PRESETS[role];
    out.set(role, { id: role, name: p.label, description: p.framing, framing: p.framing });
  }
  const dirs = [agentsDir('global', root, globalDir), agentsDir('project', root, globalDir)];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, 'agent.md');
      if (!fs.existsSync(file)) continue;
      try {
        const meta = parseAgentFrontmatter(fs.readFileSync(file, 'utf8'));
        if (!meta.enabled) continue;
        out.set(entry.name, { id: entry.name, name: meta.name, description: meta.description, framing: meta.body, ...(meta.model !== undefined ? { model: meta.model } : {}), ...(meta.effort !== undefined ? { effort: meta.effort } : {}) });
      } catch {
        // 单条目坏档：跳过（快照装配面宽容语义）
      }
    }
  }
  return [...out.values()];
}
