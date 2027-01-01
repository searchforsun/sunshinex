/**
 * 草稿态 JSONL 行局部抢救：处理模型把整棵组件树写进单条 updateComponents 长行时的流式体验。
 * ①完整闭合的组件对象（任意组件）立即提取；
 * ②尾随未闭合的 Table / Chart 组件按已闭合片段构造可用部分组件：
 *    Table 的 columns/已闭合行、Chart 的 categories/已完成数值点——让表格行与图线也能渐进上屏。
 * 不猜测未闭合字符串/字段；解析失败返回 null，最终完整行照常由 runtime 校验。
 */
export interface SalvagedUpdateComponents {
  surfaceId: string;
  components: Record<string, unknown>[];
  partial?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  const value = readValueProperty(s, objStart, key);
  return typeof value === 'string' ? value : null;
}

/** 读取已完整闭合的属性值（JSON 已解析）；未闭合/非法返回 undefined。 */
function readValueProperty(s: string, objStart: number, key: string): unknown {
  const start = findPropertyValueStart(s, objStart, key);
  if (start < 0) return undefined;
  const end = skipValue(s, start);
  if (end < 0) return undefined;
  try {
    return JSON.parse(s.slice(start, end));
  } catch {
    return undefined;
  }
}

/** 收集数组内已完整闭合的元素；遇到未闭合元素即停。 */
function collectCompleteArrayItems(s: string, arrStart: number): unknown[] {
  const items: unknown[] = [];
  let i = skipWs(s, arrStart + 1);
  while (i < s.length) {
    if (s[i] === ']') break;
    if (s[i] === ',') {
      i = skipWs(s, i + 1);
      continue;
    }
    const end = skipValue(s, i);
    if (end < 0) break;
    try {
      items.push(JSON.parse(s.slice(i, end)));
    } catch {
      break;
    }
    i = skipWs(s, end);
  }
  return items;
}

/** 收集字符串数组内已闭合的字符串（Chart categories 流式渐进）。 */
function collectCompleteStrings(s: string, arrStart: number): string[] {
  const out: string[] = [];
  let i = skipWs(s, arrStart + 1);
  while (i < s.length) {
    if (s[i] === ']') break;
    if (s[i] === ',') {
      i = skipWs(s, i + 1);
      continue;
    }
    if (s[i] !== '"') break;
    const end = scanString(s, i);
    if (end < 0) break;
    try {
      const value: unknown = JSON.parse(s.slice(i, end));
      if (typeof value === 'string') out.push(value);
    } catch {
      break;
    }
    i = skipWs(s, end);
  }
  return out;
}

/** 收集数值数组内已完整结束的数字（Chart series values 流式渐进）。
 *  末位数字后缺分隔符时可能还会续写（如 1 → 12），先不入列，等 , 或 ] 到场。 */
function collectPartialNumbers(s: string, arrStart: number): number[] {
  const out: number[] = [];
  let i = skipWs(s, arrStart + 1);
  while (i < s.length) {
    if (s[i] === ']') break;
    if (s[i] === ',') {
      i = skipWs(s, i + 1);
      continue;
    }
    if (s[i] === '"') {
      const end = scanString(s, i);
      if (end < 0) break;
      try {
        const n = Number(JSON.parse(s.slice(i, end)));
        if (Number.isFinite(n)) out.push(n);
      } catch {
        break;
      }
      i = skipWs(s, end);
      continue;
    }
    if (s[i] === '{' || s[i] === '[') {
      const end = skipValue(s, i);
      if (end < 0) break;
      i = skipWs(s, end);
      continue;
    }
    let j = i;
    while (j < s.length && !/[\s,\]]/.test(s[j]!)) j += 1;
    if (j >= s.length) break;
    const token = s.slice(i, j);
    if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(token)) out.push(Number(token));
    i = skipWs(s, j);
  }
  return out;
}

function isDynamicStringValue(value: unknown): boolean {
  return typeof value === 'string' || isRecord(value);
}

function normalizeColumns(raw: unknown[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.key !== 'string' || item.key === '') continue;
    const column: Record<string, unknown> = { key: item.key };
    if (isDynamicStringValue(item.label)) column.label = item.label;
    out.push(column);
  }
  return out;
}

function normalizeSeriesItems(raw: unknown[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const item of raw) {
    if (!isRecord(item) || !isDynamicStringValue(item.name)) continue;
    const values = Array.isArray(item.values)
      ? item.values
      : isRecord(item.values) ? item.values : undefined;
    if (values === undefined) continue;
    out.push({ name: item.name, values });
  }
  return out;
}

/** 尾随未闭合 Chart series 对象：取已闭合 name + 已结束数值点。 */
function extractPartialSeries(s: string, seriesStart: number): Record<string, unknown>[] | undefined {
  if (s[seriesStart] === '{') {
    const end = skipValue(s, seriesStart);
    if (end < 0) return undefined;
    try {
      const value: unknown = JSON.parse(s.slice(seriesStart, end));
      return Array.isArray(value) ? normalizeSeriesItems(value) : undefined;
    } catch {
      return undefined;
    }
  }
  if (s[seriesStart] !== '[') return undefined;
  const out: Record<string, unknown>[] = [];
  let i = skipWs(s, seriesStart + 1);
  while (i < s.length) {
    if (s[i] === ']') break;
    if (s[i] === ',') {
      i = skipWs(s, i + 1);
      continue;
    }
    if (s[i] !== '{') break;
    const end = skipValue(s, i);
    if (end >= 0) {
      try {
        const parsed: unknown = JSON.parse(s.slice(i, end));
        if (isRecord(parsed)) out.push(...normalizeSeriesItems([parsed]));
      } catch {
        break;
      }
      i = skipWs(s, end);
      continue;
    }
    // 尾随未闭合 series 项：name 已闭合 + values 已有结束数值点/完整绑定
    const name = readValueProperty(s, i, 'name');
    const valuesStart = findPropertyValueStart(s, i, 'values');
    if (isDynamicStringValue(name) && valuesStart >= 0) {
      if (s[valuesStart] === '[') {
        const values = collectPartialNumbers(s, valuesStart);
        if (values.length > 0) out.push({ name, values });
      } else if (s[valuesStart] === '{') {
        const valuesEnd = skipValue(s, valuesStart);
        if (valuesEnd >= 0) {
          try {
            const values: unknown = JSON.parse(s.slice(valuesStart, valuesEnd));
            if (isRecord(values)) out.push({ name, values });
          } catch {
            /* 忽略非法绑定对象 */
          }
        }
      }
    }
    break;
  }
  return out.length > 0 ? out : undefined;
}

function partialTableComponent(s: string, objStart: number, id: string): Record<string, unknown> | undefined {
  const columnsStart = findPropertyValueStart(s, objStart, 'columns');
  if (columnsStart < 0 || s[columnsStart] !== '[') return undefined;
  const columns = normalizeColumns(collectCompleteArrayItems(s, columnsStart));
  if (columns.length === 0) return undefined;
  const rowsStart = findPropertyValueStart(s, objStart, 'rows');
  if (rowsStart < 0) return undefined;
  let rows: unknown;
  if (s[rowsStart] === '[') {
    rows = collectCompleteArrayItems(s, rowsStart);
  } else if (s[rowsStart] === '{') {
    const end = skipValue(s, rowsStart);
    if (end < 0) return undefined;
    try {
      rows = JSON.parse(s.slice(rowsStart, end));
    } catch {
      return undefined;
    }
    if (!isRecord(rows)) return undefined;
  } else {
    return undefined;
  }
  const out: Record<string, unknown> = { id, component: 'Table', columns, rows };
  const caption = readValueProperty(s, objStart, 'caption');
  if (isDynamicStringValue(caption)) out.caption = caption;
  const weight = readValueProperty(s, objStart, 'weight');
  if (typeof weight === 'number' && Number.isFinite(weight)) out.weight = weight;
  return out;
}

function partialChartComponent(s: string, objStart: number, id: string): Record<string, unknown> | undefined {
  const categoriesStart = findPropertyValueStart(s, objStart, 'categories');
  if (categoriesStart < 0) return undefined;
  let categories: unknown;
  if (s[categoriesStart] === '[') {
    categories = collectCompleteStrings(s, categoriesStart);
    if ((categories as string[]).length === 0) return undefined;
  } else if (s[categoriesStart] === '{') {
    const end = skipValue(s, categoriesStart);
    if (end < 0) return undefined;
    try {
      const value: unknown = JSON.parse(s.slice(categoriesStart, end));
      if (!isRecord(value)) return undefined;
      categories = value;
    } catch {
      return undefined;
    }
  } else {
    return undefined;
  }
  const seriesStart = findPropertyValueStart(s, objStart, 'series');
  if (seriesStart < 0) return undefined;
  const series = extractPartialSeries(s, seriesStart);
  if (series === undefined || series.length === 0) return undefined;
  const out: Record<string, unknown> = { id, component: 'Chart', categories, series };
  const title = readValueProperty(s, objStart, 'title');
  if (isDynamicStringValue(title)) out.title = title;
  const chartType = readStringProperty(s, objStart, 'chartType');
  if (chartType === 'line' || chartType === 'bar') out.chartType = chartType;
  const weight = readValueProperty(s, objStart, 'weight');
  if (typeof weight === 'number' && Number.isFinite(weight)) out.weight = weight;
  return out;
}

function buildPartialComponent(s: string, objStart: number): Record<string, unknown> | undefined {
  const id = readStringProperty(s, objStart, 'id');
  const component = readStringProperty(s, objStart, 'component');
  if (id === null || component === null) return undefined;
  if (component === 'Table') return partialTableComponent(s, objStart, id);
  if (component === 'Chart') return partialChartComponent(s, objStart, id);
  return undefined;
}

/** 从一条未完成的 JSONL 行中提取完整闭合组件与可用的尾随 Table/Chart 部分组件。 */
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
  let partial: Record<string, unknown> | undefined;
  let i = skipWs(s, compsStart + 1);
  while (i < s.length) {
    if (s[i] === ']') break;
    if (s[i] === ',') {
      i = skipWs(s, i + 1);
      continue;
    }
    if (s[i] !== '{') break;
    const end = skipValue(s, i);
    if (end < 0) {
      partial = buildPartialComponent(s, i);
      break;
    }
    try {
      const parsed: unknown = JSON.parse(s.slice(i, end));
      if (isRecord(parsed)) {
        components.push(parsed);
      } else {
        break;
      }
    } catch {
      break;
    }
    i = skipWs(s, end);
  }
  if (partial === undefined && components.length === 0) return null;
  return partial === undefined ? { surfaceId, components } : { surfaceId, components, partial };
}
