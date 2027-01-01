import type { SurfaceActionPayload } from '../types';

/** A2UI 动作结构化载荷上限（序列化后 UTF-8 字节） */
export const SURFACE_ACTION_MAX_BYTES = 64 * 1024;

const TOP_KEYS = new Set(['version', 'action', 'dataModel']);
const ACTION_KEYS = new Set(['name', 'surfaceId', 'sourceComponentId', 'timestamp', 'context', 'userMessage', 'catalogId', 'metadata']);
const ACTION_REQUIRED_STRINGS = ['name', 'surfaceId', 'sourceComponentId', 'timestamp'] as const;
const ACTION_OPTIONAL_STRINGS = ['userMessage', 'catalogId'] as const;
const ACTION_OPTIONAL_OBJECTS = ['context', 'metadata'] as const;
const DATA_MODEL_KEYS = new Set(['surfaceId', 'dataModel']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(record).every((key) => allowed.has(key));
}

function normalizeSurfaceAction(raw: unknown): SurfaceActionPayload | undefined {
  if (!isRecord(raw) || raw.version !== '1.0') return undefined;
  if (!hasOnlyKeys(raw, TOP_KEYS)) return undefined;
  if (!isRecord(raw.action) || !hasOnlyKeys(raw.action, ACTION_KEYS)) return undefined;
  const action = raw.action;
  for (const key of ACTION_REQUIRED_STRINGS) {
    if (typeof action[key] !== 'string') return undefined;
  }
  for (const key of ACTION_OPTIONAL_STRINGS) {
    if (action[key] !== undefined && typeof action[key] !== 'string') return undefined;
  }
  for (const key of ACTION_OPTIONAL_OBJECTS) {
    if (action[key] !== undefined && !isRecord(action[key])) return undefined;
  }
  let dataModel: SurfaceActionPayload['dataModel'];
  if (raw.dataModel !== undefined) {
    if (!isRecord(raw.dataModel) || !hasOnlyKeys(raw.dataModel, DATA_MODEL_KEYS)) return undefined;
    if (typeof raw.dataModel.surfaceId !== 'string' || raw.dataModel.dataModel === undefined) return undefined;
    dataModel = { surfaceId: raw.dataModel.surfaceId, dataModel: raw.dataModel.dataModel };
  }
  const normalized: SurfaceActionPayload = {
    version: '1.0',
    action: {
      name: action.name as string,
      surfaceId: action.surfaceId as string,
      sourceComponentId: action.sourceComponentId as string,
      timestamp: action.timestamp as string,
      ...(typeof action.context === 'object' && action.context !== null && !Array.isArray(action.context) ? { context: action.context as Record<string, unknown> } : {}),
      ...(typeof action.userMessage === 'string' ? { userMessage: action.userMessage } : {}),
      ...(typeof action.catalogId === 'string' ? { catalogId: action.catalogId } : {}),
      ...(typeof action.metadata === 'object' && action.metadata !== null && !Array.isArray(action.metadata) ? { metadata: action.metadata as Record<string, unknown> } : {}),
    },
    ...(dataModel !== undefined ? { dataModel } : {}),
  };
  try {
    if (Buffer.byteLength(JSON.stringify(normalized), 'utf8') > SURFACE_ACTION_MAX_BYTES) return undefined;
  } catch {
    return undefined;
  }
  return normalized;
}

/** 行/事件读侧净化：非法或缺省返回 undefined（旧档/坏载荷降级为普通用户消息）。 */
export function parseSurfaceActionPayload(raw: unknown): SurfaceActionPayload | undefined {
  return normalizeSurfaceAction(raw);
}

/** HTTP 提交面校验：缺省合法；在场必须符合闭集结构与大小上限。 */
export function checkSurfaceActionParam(raw: unknown): { ok: true; value?: SurfaceActionPayload } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true };
  const value = normalizeSurfaceAction(raw);
  if (value === undefined) {
    return { ok: false, error: `INVALID_ARG: surfaceAction must be a valid A2UI v1.0 action payload (<= ${SURFACE_ACTION_MAX_BYTES} bytes)` };
  }
  return { ok: true, value };
}
