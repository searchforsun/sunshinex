import * as fs from 'fs';
import * as path from 'path';
import { userConfigDir } from './config/env';
import { listMcpServers } from './catalog/mcp';
import { McpServerConfig, ProjectContext } from './types';

interface SunshinexDoc {
  sections: Record<string, string[]>;
  raw: string;
}

/** 解析 SUNSHINE.md：以 # 标题为分区，正文按行收集（跳过空行） */
export function parseSunshinex(md: string): SunshinexDoc {
  const sections: Record<string, string[]> = {};
  let current = '(preamble)';
  sections[current] = [];
  for (const line of md.split(/\r?\n/)) {
    const m = /^#{1,3}\s+(.+)$/.exec(line.trim());
    if (m) {
      current = m[1];
      sections[current] = [];
    } else if (line.trim().length > 0) {
      sections[current].push(line.trim());
    }
  }
  return { sections, raw: md };
}

/** 从根目录加载 SUNSHINE.md，提炼规则/架构原则/项目名 */
export function loadSunshinex(root: string): ProjectContext | null {
  const p = path.join(root, 'SUNSHINE.md');
  if (!fs.existsSync(p)) return null;
  const doc = parseSunshinex(fs.readFileSync(p, 'utf8'));

  const rules: string[] = [];
  for (const [title, lines] of Object.entries(doc.sections)) {
    if (/规则|规范|rule|convention|编码|安全/i.test(title)) {
      for (const l of lines) {
        if (l.startsWith('-') || l.startsWith('*')) {
          rules.push(l.replace(/^[-*]\s*/, ''));
        }
      }
    }
  }

  const name = doc.sections['项目名称']?.[0] ?? 'sunshinex';
  const architecture = doc.sections['架构原则'] ?? [];
  return { name, rules, architecture };
}

export { strArr, strRecord, parseMcpJsonFile } from './config/mcp-parse';

/**
 * 两级装载 MCP 服务器配置（2026-10-28 裁定反转 2026-10-27「应用级」——spec §1 决策 1「项目遮蔽全局 +
 * 项目 MCP 首次启用需一次确认」/§4 批准阀；项目 mcp.json 复活装载）。收口 catalog 单一事实源
 * （listMcpServers 两级合并 + 审批标注），本函数是其上的「装载口径」过滤链，与视图面分工：
 * 视图保留被遮蔽条目标 shadowed:true，装载面只出实际拉起进程的集合——
 * ① enabled !== false（缺省语义）：全局或项目停用均不装载（不拉起进程）；
 * ② 项目条目过批准阀（approvalState 读全局 settings mcpApprovals/mcpDenied）：仅 approved 装载，
 *    pending/denied 一律不拉起进程（项目 mcp.json 随仓库分发，未审先启等于仓库供给方拿到本机执行权）；
 *    全局条目用户手配不过阀（catalog 恒标 'none'）；
 * ③ 同名遮蔽以「实际装载」计：被 ①② 过滤掉的项目条目不遮蔽全局同名（未批准/停用不吃掉全局同款）。
 * 输出序沿 catalog（全局先、项目后，各作用域内 name 字典序）。
 * 结构：`{ "mcpServers": { "<name>": { command, args?, env?, transport?, url? } } }`（与主流 MCP 客户端 mcpServers 键位兼容）。
 */
export function loadMcpServers(projectRoot: string, globalDir: string = userConfigDir()): McpServerConfig[] {
  const { entries } = listMcpServers(projectRoot, globalDir);
  const loadable = entries
    .filter((e) => e.server.enabled !== false)
    .filter((e) => e.scope !== 'project' || e.approval === 'approved');
  const loadedProjectNames = new Set(loadable.filter((e) => e.scope === 'project').map((e) => e.name));
  return loadable.filter((e) => e.scope !== 'global' || !loadedProjectNames.has(e.name)).map((e) => e.server);
}

