import type { JsonSchema } from '../types';
import type { SurfaceRpcResult } from './surface-rpc';

export interface SurfaceAgentFunctionContext {
  sessionId: string;
  surfaceId: string;
  catalogId: string;
  functionName: string;
  requestId: string;
  userActivated?: boolean;
}

export type SurfaceAgentFunctionHandler = (args: Record<string, unknown>, ctx: SurfaceAgentFunctionContext) => unknown | Promise<unknown>;

export interface SurfaceAgentFunctionOptions {
  /** Function argument JSON Schema (subset: type/required/properties/additionalProperties/enum/minItems/maxItems/items) */
  parameters?: JsonSchema;
  /** Caller boundary; default 'rendererOnly'. 'agentOnly' is rejected for renderer calls. */
  allowedCallers?: 'rendererOnly' | 'agentOnly' | 'rendererOrAgent';
  requiresUserActivation?: boolean;
}

interface RegisteredAgentFunction extends SurfaceAgentFunctionOptions {
  handler: SurfaceAgentFunctionHandler;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matchesType(type: string, value: unknown): boolean {
  switch (type) {
    case 'null': return value === null;
    case 'array': return Array.isArray(value);
    case 'object': return isRecord(value);
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    default: return true;
  }
}

function validateSchema(schema: JsonSchema, value: unknown, path: string): string | null {
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(t, value))) return `${path} must be ${types.join('|')}`;
  }
  if (schema.enum !== undefined && !schema.enum.some((e) => Object.is(e, value))) return `${path} must be one of the allowed values`;
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} must have at least ${schema.minItems} items`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} must have at most ${schema.maxItems} items`;
    if (schema.items !== undefined) {
      for (let i = 0; i < value.length; i += 1) {
        const err = validateSchema(schema.items, value[i], `${path}/${i}`);
        if (err !== null) return err;
      }
    }
  }
  if (isRecord(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === 'string' && !(key in value)) return `${path}/${key} is required`;
      }
    }
    const props = schema.properties ?? {};
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) return `${path}/${key} is not allowed`;
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (!(key in value)) continue;
      const err = validateSchema(propSchema, value[key], `${path}/${key}`);
      if (err !== null) return err;
    }
  }
  return null;
}

function keyOf(catalogId: string, functionName: string): string {
  return `${catalogId}\u0000${functionName}`;
}

/** daemon 侧可信 agent functions 注册表（renderer→agent 调用目标；模型不实时代理）。 */
export class SurfaceAgentFunctionRegistry {
  private readonly entries = new Map<string, RegisteredAgentFunction>();

  register(catalogId: string, functionName: string, handler: SurfaceAgentFunctionHandler, options: SurfaceAgentFunctionOptions = {}): void {
    if (catalogId === '' || functionName === '') throw new TypeError('catalogId and functionName must be non-empty');
    if (typeof handler !== 'function') throw new TypeError('handler must be callable');
    this.entries.set(keyOf(catalogId, functionName), { ...options, handler });
  }

  unregister(catalogId: string, functionName: string): boolean {
    return this.entries.delete(keyOf(catalogId, functionName));
  }

  has(catalogId: string, functionName: string): boolean {
    return this.entries.has(keyOf(catalogId, functionName));
  }

  clear(): void {
    this.entries.clear();
  }

  async call(
    catalogId: string,
    functionName: string,
    args: Record<string, unknown>,
    ctx: { sessionId: string; surfaceId: string; requestId: string; userActivated?: boolean },
  ): Promise<SurfaceRpcResult> {
    const entry = this.entries.get(keyOf(catalogId, functionName));
    if (entry === undefined) {
      return { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: `Agent function not registered: ${catalogId} / ${functionName}` } };
    }
    if (entry.allowedCallers === 'agentOnly') {
      return { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: `Function '${functionName}' cannot be called by renderer (allowedCallers is agentOnly)` } };
    }
    if (entry.requiresUserActivation === true && ctx.userActivated !== true) {
      return { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: `Function '${functionName}' requires user activation` } };
    }
    if (entry.parameters !== undefined) {
      const invalid = validateSchema(entry.parameters, args, '$');
      if (invalid !== null) return { ok: false, error: { code: 'INVALID_ARG', message: `Invalid arguments for ${functionName}: ${invalid}` } };
    }
    try {
      const value = await entry.handler(args, {
        sessionId: ctx.sessionId,
        surfaceId: ctx.surfaceId,
        catalogId,
        functionName,
        requestId: ctx.requestId,
        ...(ctx.userActivated !== undefined ? { userActivated: ctx.userActivated } : {}),
      });
      const normalized = value === undefined ? null : value;
      try {
        JSON.stringify(normalized);
      } catch {
        return { ok: false, error: { code: 'EXECUTION_ERROR', message: `Agent function '${functionName}' returned a non-serializable value` } };
      }
      return { ok: true, value: normalized };
    } catch (err) {
      const code = typeof (err as { code?: unknown })?.code === 'string' ? ((err as { code: string }).code) : 'EXECUTION_ERROR';
      return { ok: false, error: { code, message: err instanceof Error ? err.message : String(err) } };
    }
  }
}
