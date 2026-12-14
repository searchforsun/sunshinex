/** mcp.json 单文件解析与字段谓词叶（Q 环解：自 config.ts 下沉，消除 config.ts↔catalog/mcp.ts
 *  CJS 值环；config.ts 原路径再导出消费面零改动）。 */
import * as fs from 'fs';
import type { McpServerConfig } from '../types';

const VALID_TRANSPORTS = ['stdio', 'http', 'sse'] as const;

/** 字段形状谓词单点(D53②/G-4 上收:parseMcpJsonFile 装载面、serve 配置写面守卫、config/plugins
 *  装载展开三处同谓词)。值或 undefined 形——undefined 即形状非法 */
export function strArr(v: unknown): string[] | undefined {
  return Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined;
}

export function strRecord(v: unknown): Record<string, string> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string')
    ? (v as Record<string, string>)
    : undefined;
}

/** 解析单个 mcp.json 文件为 `mcpServers` 条目数组。文件缺失或 JSON 非法返回 []；非法条目（字段形态或传输与形态矛盾）跳过不抛（装配面宁可少配不可错配）。 */
export function parseMcpJsonFile(p: string): McpServerConfig[] {
  if (!fs.existsSync(p)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return [];
  }
  const entry = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { mcpServers?: unknown }).mcpServers : undefined;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
  const servers: McpServerConfig[] = [];
  for (const [name, cfg] of Object.entries(entry as Record<string, unknown>)) {
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
    const c = cfg as { command?: unknown; args?: unknown; env?: unknown; transport?: unknown; url?: unknown; headers?: unknown; enabled?: unknown; disabledTools?: unknown };
    if (c.transport !== undefined && !(VALID_TRANSPORTS as readonly string[]).includes(c.transport as string)) continue;
    const transport = VALID_TRANSPORTS.includes(c.transport as (typeof VALID_TRANSPORTS)[number])
      ? (c.transport as McpServerConfig['transport'])
      : undefined;
    // 无 scheme 容错（裸 host:port 补 http://；畸形 url 留给装配/探测面 new URL 报警）
    const normUrl = (u: string): string => (/^https?:\/\//i.test(u) ? u : `http://${u}`);
    const rawUrl = typeof c.url === 'string' && c.url.trim() !== '' ? c.url.trim() : undefined;
    const url = rawUrl !== undefined ? normUrl(rawUrl) : undefined;
    const command = typeof c.command === 'string' ? c.command : undefined;
    const env = strRecord(c.env);
    const args = strArr(c.args);
    const headers = strRecord(c.headers);
    const enabled = typeof c.enabled === 'boolean' ? c.enabled : undefined;
    const disabledTools = strArr(c.disabledTools);
    if (transport === 'http' || transport === 'sse') {
      if (!url) continue;
      servers.push({ name, url, transport, ...(env ? { env } : {}), ...(headers ? { headers } : {}), ...(enabled !== undefined ? { enabled } : {}), ...(disabledTools ? { disabledTools } : {}) });
    } else if (transport === 'stdio') {
      if (!command) continue;
      servers.push({ name, command, ...(args ? { args } : {}), ...(env ? { env } : {}), transport, ...(enabled !== undefined ? { enabled } : {}), ...(disabledTools ? { disabledTools } : {}) });
    } else if (url) {
      // 无 transport 的 url 条目：一律 http 流派（无 scheme 已补全，原 https?:// 显式前缀原样）
      servers.push({ name, url, transport: 'http', ...(env ? { env } : {}), ...(headers ? { headers } : {}), ...(enabled !== undefined ? { enabled } : {}), ...(disabledTools ? { disabledTools } : {}) });
    } else if (command) {
      servers.push({ name, command, ...(args ? { args } : {}), ...(env ? { env } : {}), ...(enabled !== undefined ? { enabled } : {}), ...(disabledTools ? { disabledTools } : {}) });
    }
  }
  return servers;
}
