/** YAML frontmatter 词法单点（skills/subagent/agent-defs 共用）：标准 YAML 走 `yaml` 解析器，
 *  非规范旧档（如未加引号的值内含 `: `）回退行级宽容解析，保证既有资产描述不丢。 */

import { parse as parseYaml } from 'yaml';

export const FRONTMATTER_RE = /^---\s*\n([\s\S]*?)\n---/;

/** frontmatter 值：标量（含 `>`/`|` 块标量结果）、递归列表、递归映射——任意嵌套元数据全量保留 */
export type FrontmatterValue = string | FrontmatterValue[] | { [key: string]: FrontmatterValue };

function unquote(s: string): string {
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' || first === "'") && last === first) {
      const inner = s.slice(1, -1);
      if (first === '"') {
        try {
          return JSON.parse(s) as string;
        } catch {
          return inner;
        }
      }
      return inner.replace(/''/g, "'");
    }
  }
  return s;
}

function indentOf(line: string): number {
  return /^(\s*)/.exec(line)![1]!.length;
}

function isBlank(line: string): boolean {
  return line.trim() === '';
}

function isComment(line: string): boolean {
  return line.trimStart().startsWith('#');
}

/** 折行标量：相邻非空行以空格连接，空行保留为段落分隔（尾空行已由调用方修剪） */
function foldBlock(lines: readonly string[]): string {
  const out: string[] = [];
  let buf: string[] = [];
  const flush = (): void => {
    if (buf.length > 0) {
      out.push(buf.join(' '));
      buf = [];
    }
  };
  for (const line of lines) {
    if (line.trim() === '') {
      flush();
      out.push('');
    } else {
      buf.push(line.trim());
    }
  }
  flush();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 流式集合 `[a, b]` / `{a: b}` 递归解析；解析失败原样保留字符串（信息不丢） */
function parseFlow(rest: string): FrontmatterValue {
  const s = rest.trim();
  if (s.length >= 2 && s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (inner === '') return [];
    const parts = splitFlow(inner, ',');
    if (parts === null) return unquote(rest);
    return parts.map((p) => parseFlow(p));
  }
  if (s.length >= 2 && s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    if (inner === '') return {};
    const parts = splitFlow(inner, ',');
    if (parts === null) return unquote(rest);
    const out: Record<string, FrontmatterValue> = {};
    for (const part of parts) {
      const idx = topLevelColon(part);
      if (idx < 0) return unquote(rest);
      const k = unquote(part.slice(0, idx).trim());
      const v = part.slice(idx + 1).trim();
      if (k === '') return unquote(rest);
      out[k] = parseFlow(v);
    }
    return out;
  }
  return unquote(rest);
}

/** 顶层分隔切分（尊重引号与括号嵌套）；未闭合返回 null */
function splitFlow(s: string, sep: string): string[] | null {
  const out: string[] = [];
  let buf = '';
  let quote = '';
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (quote !== '') {
      buf += ch;
      if (ch === quote && (quote === "'" || s[i - 1] !== '\\')) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
    } else if (ch === '[' || ch === '{') {
      depth += 1;
      buf += ch;
    } else if (ch === ']' || ch === '}') {
      depth -= 1;
      if (depth < 0) return null;
      buf += ch;
    } else if (ch === sep && depth === 0) {
      out.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (quote !== '' || depth !== 0) return null;
  out.push(buf.trim());
  return out;
}

function topLevelColon(s: string): number {
  let quote = '';
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (quote !== '') {
      if (ch === quote && (quote === "'" || s[i - 1] !== '\\')) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') depth += 1;
    else if (ch === ']' || ch === '}') depth -= 1;
    else if (ch === ':' && depth === 0) return i;
  }
  return -1;
}

/** 行是否为 mapping 键行（顶层；宽容键名：允许点/中文/引号键，冒号后任意值） */
function matchKeyLine(line: string): { key: string; rest: string } | null {
  if (isBlank(line) || isComment(line)) return null;
  const trimmed = line.trimStart();
  if (trimmed.startsWith('-')) return null;
  const idx = topLevelColon(line);
  if (idx < 0) return null;
  const key = unquote(line.slice(0, idx).trim());
  if (key === '') return null;
  return { key, rest: line.slice(idx + 1).trim() };
}

/** 收集缩进子块（空行随行；遇顶层非空行止），尾空行修剪 */
function collectChild(lines: readonly string[], start: number): { block: string[]; next: number } {
  const block: string[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      block.push('');
      i += 1;
      continue;
    }
    if (indentOf(line) === 0) break;
    block.push(line);
    i += 1;
  }
  while (block.length > 0 && isBlank(block[block.length - 1]!)) block.pop();
  return { block, next: i };
}

function dedentBlock(lines: readonly string[]): string[] {
  const nonEmpty = lines.filter((l) => !isBlank(l));
  if (nonEmpty.length === 0) return lines.map(() => '');
  const base = Math.min(...nonEmpty.map(indentOf));
  return lines.map((l) => (isBlank(l) ? '' : l.slice(base)));
}

/** 缩进子块分派：列表 / 映射 / 原样文本（无法结构化时保留全部原文） */
function parseChildBlock(child: readonly string[]): FrontmatterValue {
  const nonEmpty = child.filter((l) => !isBlank(l) && !isComment(l));
  if (nonEmpty.length === 0) return '';
  const dedented = dedentBlock(child);
  const ne = dedented.filter((l) => !isBlank(l) && !isComment(l));
  const baseLines = ne.filter((l) => indentOf(l) === 0);
  if (baseLines.length > 0) {
    if (baseLines.every((l) => /^-\s*/.test(l) || l === '-')) return parseList(dedented);
    if (baseLines.some((l) => matchKeyLine(l) !== null)) return parseMapping(dedented);
  }
  return dedented.join('\n').trim();
}

function parseList(lines: readonly string[]): FrontmatterValue[] {
  const out: FrontmatterValue[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line) || isComment(line)) {
      i += 1;
      continue;
    }
    if (indentOf(line) > 0) {
      // 列表项续行在下方按项收集;游离缩进行保留给上一标量
      if (typeof out[out.length - 1] === 'string') {
        out[out.length - 1] = `${out[out.length - 1] as string} ${line.trim()}`;
      } else {
        out[out.length - 1] = `${stringifyValue(out[out.length - 1] ?? '')}\n${line}`;
      }
      i += 1;
      continue;
    }
    const m = /^-\s*(.*)$/.exec(line);
    if (m === null) {
      i += 1;
      continue;
    }
    const content = m[1]!.trim();
    i += 1;
    const cont: string[] = [];
    while (i < lines.length) {
      const l = lines[i]!;
      if (isBlank(l)) {
        cont.push('');
        i += 1;
        continue;
      }
      if (indentOf(l) === 0) break;
      cont.push(l);
      i += 1;
    }
    while (cont.length > 0 && isBlank(cont[cont.length - 1]!)) cont.pop();
    if (content === '') {
      out.push(cont.length > 0 ? parseChildBlock(cont) : '');
      continue;
    }
    if (matchKeyLine(content) !== null) {
      const restIndent = cont.filter((l) => !isBlank(l)).map(indentOf);
      const shift = restIndent.length > 0 ? Math.min(...restIndent) : 0;
      const itemLines = [content, ...cont.map((l) => (isBlank(l) || shift === 0 ? l : l.slice(shift)))];
      out.push(parseMapping(dedentBlock(itemLines)));
      continue;
    }
    if (/^-\s*/.test(content)) {
      const restIndent = cont.filter((l) => !isBlank(l)).map(indentOf);
      const shift = restIndent.length > 0 ? Math.min(...restIndent) : 0;
      const itemLines = [content, ...cont.map((l) => (isBlank(l) || shift === 0 ? l : l.slice(shift)))];
      out.push(parseList(dedentBlock(itemLines)));
      continue;
    }
    const flow = parseFlow(content);
    if (typeof flow !== 'string' || cont.length === 0) {
      out.push(flow);
      continue;
    }
    const tail = cont.filter((l) => l.trim() !== '').map((l) => l.trim());
    out.push(foldBlock([flow, ...tail]));
  }
  return out;
}

function parseMapping(lines: readonly string[]): Record<string, FrontmatterValue> {
  const out: Record<string, FrontmatterValue> = {};
  let lastKey: string | undefined;
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i]!;
    if (isBlank(raw) || isComment(raw)) {
      i += 1;
      continue;
    }
    if (indentOf(raw) > 0) {
      // 未被子块收集的续行（畸形/非标准 YAML）：并入上一标量，保证信息不丢
      if (lastKey !== undefined) {
        const prev = out[lastKey];
        out[lastKey] = typeof prev === 'string' ? `${prev} ${raw.trim()}` : `${stringifyValue(prev ?? '')} ${raw.trim()}`;
      }
      i += 1;
      continue;
    }
    const keyed = matchKeyLine(raw);
    if (keyed === null) {
      // 顶层非键行（前一行标量的续写）：并入上一标量
      if (lastKey !== undefined) {
        const prev = out[lastKey];
        out[lastKey] = typeof prev === 'string' ? `${prev} ${raw.trim()}` : `${stringifyValue(prev ?? '')} ${raw.trim()}`;
      }
      i += 1;
      continue;
    }
    const { key, rest } = keyed;
    lastKey = key;
    i += 1;
    const blockHeader = /^([|>])([+-]?)(\d*)$/.exec(rest);
    if (blockHeader !== null) {
      const style = blockHeader[1]!;
      const chomp = blockHeader[2] ?? '';
      const explicitIndent = blockHeader[3] !== '' ? Number(blockHeader[3]) : -1;
      const { block, next } = collectChild(lines, i);
      i = next;
      let indent = explicitIndent;
      const nonEmpty = block.filter((l) => !isBlank(l));
      if (indent < 0 && nonEmpty.length > 0) indent = Math.min(...nonEmpty.map(indentOf));
      if (indent < 0) indent = 0;
      const dedented = block.map((l) => (isBlank(l) ? '' : l.slice(Math.min(indent, indentOf(l)))));
      let value = style === '|' ? dedented.join('\n') : foldBlock(dedented);
      if (chomp === '-') value = value.replace(/\n+$/, '');
      else if (chomp !== '+') value = value.replace(/\n+$/, '');
      out[key] = value;
      continue;
    }
    if (rest === '') {
      const { block, next } = collectChild(lines, i);
      i = next;
      out[key] = parseChildBlock(block);
      continue;
    }
    const flow = parseFlow(rest);
    // 普通标量续行（YAML plain multiline）：缩进行并入同一标量值
    if (typeof flow === 'string') {
      const { block, next } = collectChild(lines, i);
      i = next;
      const tail = block.filter((l) => !isBlank(l) && !isComment(l)).map((l) => l.trim());
      out[key] = tail.length > 0 ? foldBlock([flow, ...tail]) : flow;
    } else {
      out[key] = flow;
    }
  }
  return out;
}

function normalizeYamlValue(value: unknown): FrontmatterValue {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (Array.isArray(value)) return value.map(normalizeYamlValue);
  if (typeof value === 'object') {
    const out: Record<string, FrontmatterValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = normalizeYamlValue(v);
    return out;
  }
  return String(value);
}

/** `---` 块内 frontmatter 全量解析：标准 YAML 交 `yaml` 解析（锚点/块标量/嵌套映射/列表/流式集合
 *  全量保留）；解析失败（非规范未引号 `: ` 值等旧档）回退行级宽容解析，保证既有技能描述可用 */
export function parseFrontmatterFields(md: string): Record<string, FrontmatterValue> {
  const m = FRONTMATTER_RE.exec(md);
  if (!m) return {};
  const raw = m[1]!;
  try {
    const parsed: unknown = parseYaml(raw, { uniqueKeys: false });
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return normalizeYamlValue(parsed) as Record<string, FrontmatterValue>;
  } catch {
    return parseMapping(raw.split(/\r?\n/));
  }
}

function stringifyValue(value: FrontmatterValue): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((v) => stringifyValue(v)).join(' ');
  return Object.entries(value).map(([k, v]) => `${k}: ${stringifyValue(v)}`).join('\n');
}

/** `---` 块内 `key: value` 行抽取（扁平字符串形，兼容既有 subagent/team/prompt 单行消费面）。
 *  嵌套结构以 `key: value` 换行串保留；需要完整结构/块标量请用 parseFrontmatterFields */
export function parseFrontmatterKV(md: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parseFrontmatterFields(md))) out[key] = stringifyValue(value);
  return out;
}
