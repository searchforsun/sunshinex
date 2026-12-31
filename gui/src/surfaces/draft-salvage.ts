/**
 * 草稿态 JSONL 行局部抢救：处理模型把整棵组件树写进单条 updateComponents 长行时的流式体验。
 * 只提取「已完整闭合的组件对象」，不猜测未闭合字段；解析失败返回 null，最终完整行照常由 runtime 校验。
 */
export interface SalvagedUpdateComponents {
  surfaceId: string;
  components: Record<string, unknown>[];
}

function skipWs(s: string, i: number): number {
  let j = i;
  while (j < s.length && /\s/.test(s[j]!)) j += 1;
  return j;
}

function scanString(s: string, i: number): number {
  if (s[i] !== '"') return -1;
  let j = i + 1;
  while (j < s.length) {
    const c = s[j]!;
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '"') return j + 1;
    j += 1;
  }
  return -1;
}

/** 返回完整 JSON 值结束后的下标；未闭合/非法返回 -1。 */
function skipValue(s: string, i: number): number {
  let j = skipWs(s, i);
  if (j >= s.length) return -1;
  const c = s[j]!;
  if (c === '"') return scanString(s, j);
  if (c === '{' || c === '[') {
    let depth = 0;
    while (j < s.length) {
      const ch = s[j]!;
      if (ch === '"') {
        const end = scanString(s, j);
        if (end < 0) return -1;
        j = end;
        continue;
      }
      if (ch === '{' || ch === '[') depth += 1;
      else if (ch === '}' || ch === ']') {
        depth -= 1;
        if (depth === 0) return j + 1;
        if (depth < 0) return -1;
      }
      j += 1;
    }
    return -1;
  }
  const start = j;
  while (j < s.length && !/[\s,\]}]/.test(s[j]!)) j += 1;
  return j > start ? j : -1;
}

/** 在对象字面量中定位指定键的值起始下标；属性值未闭合时返回 -1。 */
function findPropertyValueStart(s: string, objStart: number, target: string): number {
  let i = skipWs(s, objStart + 1);
  while (i < s.length) {
    if (s[i] === '}') return -1;
    if (s[i] === ',') {
      i = skipWs(s, i + 1);
      continue;
    }
    if (s[i] !== '"') return -1;
    const keyEnd = scanString(s, i);
    if (keyEnd < 0) return -1;
    let key: unknown;
    try {
      key = JSON.parse(s.slice(i, keyEnd));
    } catch {
      return -1;
    }
    if (typeof key !== 'string') return -1;
    i = skipWs(s, keyEnd);
    if (s[i] !== ':') return -1;
    i = skipWs(s, i + 1);
    if (key === target) return i;
    const next = skipValue(s, i);
    if (next < 0) return -1;
    i = skipWs(s, next);
  }
  return -1;
}

function readStringProperty(s: string, objStart: number, key: string): string | null {
  const start = findPropertyValueStart(s, objStart, key);
  if (start < 0 || s[start] !== '"') return null;
  const end = scanString(s, start);
  if (end < 0) return null;
  try {
    const value: unknown = JSON.parse(s.slice(start, end));
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** 从一条未完成的 JSONL 行中提取完整闭合的 updateComponents 组件对象。 */
export function salvageUpdateComponents(line: string): SalvagedUpdateComponents | null {
  const s = line.trimStart();
  if (!s.startsWith('{')) return null;
  const updateStart = findPropertyValueStart(s, 0, 'updateComponents');
  if (updateStart < 0 || s[updateStart] !== '{') return null;
  const surfaceId = readStringProperty(s, updateStart, 'surfaceId');
  if (surfaceId === null) return null;
  const compsStart = findPropertyValueStart(s, updateStart, 'components');
  if (compsStart < 0 || s[compsStart] !== '[') return null;

  const components: Record<string, unknown>[] = [];
  let i = skipWs(s, compsStart + 1);
  while (i < s.length) {
    if (s[i] === ']') break;
    if (s[i] === ',') {
      i = skipWs(s, i + 1);
      continue;
    }
    if (s[i] !== '{') break;
    const end = skipValue(s, i);
    if (end < 0) break;
    try {
      const parsed: unknown = JSON.parse(s.slice(i, end));
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        components.push(parsed as Record<string, unknown>);
      } else {
        break;
      }
    } catch {
      break;
    }
    i = skipWs(s, end);
  }
  return components.length > 0 ? { surfaceId, components } : null;
}
