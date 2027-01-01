import type { ActionPayload, Catalog, ComponentApi, FunctionImplementation, SurfaceModel } from '@a2ui/web_core';
import { DataContext, MessageProcessor } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import { randomUuid } from '../../../src/ids';
import type { SurfaceCallResult } from '../../../src/types';
import { SURFACE_LIMITS } from './limits';
import type { A2uiActionEnvelope, SurfaceDataModelPayload, SurfaceErrorInfo } from './protocol';

export interface SurfaceAgentFunctionCall {
  surfaceId: string;
  functionCallId: string;
  callFunction: { '@call': string; catalogId: string; args: Record<string, unknown> };
}

export interface SurfaceRendererFunctionResponse {
  functionCallId: string;
  value?: unknown;
  error?: { code: string; message: string };
}

export interface SurfaceRuntimeOptions {
  catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  onAction?: (action: ActionPayload) => void | Promise<void>;
  onError?: (err: SurfaceErrorInfo) => void;
  onSurfaceListChange?: () => void;
  /** renderer→agent 函数调用（SDK outboundListener callAgentFunction 适配） */
  onAgentFunctionCall?: (call: SurfaceAgentFunctionCall) => void | Promise<void>;
  /** agent→renderer 函数响应（SDK outboundListener rendererFunctionResponse 适配） */
  onRendererFunctionResponse?: (response: SurfaceRendererFunctionResponse) => void | Promise<void>;
}

export interface SurfaceRuntime {
  readonly supportedCatalogIds: readonly string[];
  applyLine(line: string): SurfaceErrorInfo | null;
  getSurfaces(): readonly SurfaceModel<ReactCatalogComponent>[];
  subscribe(listener: () => void): () => void;
  getDataModel(surfaceId: string): SurfaceDataModelPayload | undefined;
  /** agent→renderer 同步函数执行（surface_call 工具通路；权限/参数校验交由 SDK RpcHandler） */
  executeRendererFunction(
    surfaceId: string,
    call: { callFunction: string; catalogId?: string; args?: Record<string, unknown> },
  ): Promise<SurfaceCallResult>;
  dispose(): void;
}

const SUPPORTED_KEYS = new Set(['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface', 'callRendererFunction', 'agentFunctionResponse']);

function isSupportedEnvelope(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const msg = value as Record<string, unknown>;
  if (msg.version !== '1.0') return false;
  const keys = Object.keys(msg).filter((k) => k !== 'version');
  return keys.length === 1 && SUPPORTED_KEYS.has(keys[0]!);
}

function asError(value: unknown, fallback = 'A2UI error'): SurfaceErrorInfo {
  if (typeof value !== 'object' || value === null) return { code: 'A2UI_ERROR', message: fallback };
  const obj = value as Record<string, unknown>;
  const code = typeof obj.code === 'string' ? obj.code : 'A2UI_ERROR';
  const message = typeof obj.message === 'string' ? obj.message : fallback;
  return typeof obj.surfaceId === 'string' ? { code, message, surfaceId: obj.surfaceId } : { code, message };
}

function maxDepth(childrenOf: (id: string) => string[], rootId: string): number {
  let max = 0;
  const stack: Array<[string, number]> = [[rootId, 1]];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const [id, depth] = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    if (depth > max) max = depth;
    for (const child of childrenOf(id)) stack.push([child, depth + 1]);
  }
  return max;
}

function outboundListenerOf(opts: SurfaceRuntimeOptions): ((message: unknown) => void) | undefined {
  if (opts.onAgentFunctionCall === undefined && opts.onRendererFunctionResponse === undefined) return undefined;
  return (message: unknown) => {
    if (typeof message !== 'object' || message === null) return;
    const msg = message as { callAgentFunction?: unknown; rendererFunctionResponse?: unknown };
    if (typeof msg.callAgentFunction === 'object' && msg.callAgentFunction !== null) {
      const call = msg.callAgentFunction as { surfaceId?: unknown; functionCallId?: unknown; callFunction?: unknown };
      const fn = call.callFunction as { '@call'?: unknown; catalogId?: unknown; args?: unknown } | undefined;
      if (
        opts.onAgentFunctionCall !== undefined
        && typeof call.surfaceId === 'string'
        && typeof call.functionCallId === 'string'
        && typeof fn === 'object' && fn !== null
        && typeof fn['@call'] === 'string'
        && typeof fn.catalogId === 'string'
        && typeof fn.args === 'object' && fn.args !== null && !Array.isArray(fn.args)
      ) {
        void Promise.resolve(opts.onAgentFunctionCall({
          surfaceId: call.surfaceId,
          functionCallId: call.functionCallId,
          callFunction: { '@call': fn['@call'], catalogId: fn.catalogId, args: fn.args as Record<string, unknown> },
        })).catch(() => {});
      }
      return;
    }
    if (typeof msg.rendererFunctionResponse === 'object' && msg.rendererFunctionResponse !== null) {
      const r = msg.rendererFunctionResponse as { functionCallId?: unknown; value?: unknown; error?: unknown };
      if (opts.onRendererFunctionResponse !== undefined && typeof r.functionCallId === 'string') {
        const error = typeof r.error === 'object' && r.error !== null
          ? (() => {
              const e = r.error as { code?: unknown; message?: unknown };
              return { code: typeof e.code === 'string' ? e.code : 'EXECUTION_ERROR', message: typeof e.message === 'string' ? e.message : 'Renderer function failed' };
            })()
          : undefined;
        void Promise.resolve(opts.onRendererFunctionResponse({
          functionCallId: r.functionCallId,
          ...(r.value !== undefined ? { value: r.value } : {}),
          ...(error !== undefined ? { error } : {}),
        })).catch(() => {});
      }
    }
  };
}

export function createSurfaceRuntime(opts: SurfaceRuntimeOptions): SurfaceRuntime {
  const outboundListener = outboundListenerOf(opts);
  const processor = new MessageProcessor(opts.catalogs, opts.onAction, {
    version: '1.0',
    reportErrorsOnly: true,
    ...(outboundListener !== undefined ? { outboundListener } : {}),
  });
  let surfaces: readonly SurfaceModel<ReactCatalogComponent>[] = [];
  const listeners = new Set<() => void>();
  let disposed = false;
  const refresh = (): void => {
    if (disposed) return;
    surfaces = Array.from(processor.getSurfaces().values()) as unknown as SurfaceModel<ReactCatalogComponent>[];
    for (const listener of listeners) listener();
    opts.onSurfaceListChange?.();
  };
  processor.onSurfaceCreated(() => refresh());
  processor.onSurfaceDeleted(() => refresh());
  return {
    supportedCatalogIds: opts.catalogs.map((c) => c.id),
    applyLine(line) {
      const trimmed = line.trim();
      if (trimmed === '') return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        const err: SurfaceErrorInfo = { code: 'INVALID_JSON', message: 'A2UI message line is not valid JSON' };
        opts.onError?.(err);
        return err;
      }
      if (!isSupportedEnvelope(parsed)) {
        const err: SurfaceErrorInfo = { code: 'UNSUPPORTED_MESSAGE', message: 'Unsupported A2UI message envelope' };
        opts.onError?.(err);
        return err;
      }
      let errors: SurfaceErrorInfo[] = [];
      try {
        const result = processor.processMessagesWithErrors(parsed as never);
        errors = result.map((e) => asError((e as unknown as { error?: unknown }).error));
      } catch (e) {
        errors = [asError(e)];
      }
      for (const surface of processor.getSurfaces().values()) {
        const tooMany = surface.componentsModel.size > SURFACE_LIMITS.maxComponentsPerSurface;
        const tooDeep = maxDepth((id) => surface.componentsModel.getChildIds(id), surface.rootId) > SURFACE_LIMITS.maxRenderDepth;
        if (tooMany || tooDeep) {
          const err: SurfaceErrorInfo = {
            code: 'LIMIT_EXCEEDED',
            message: tooMany
              ? `Surface exceeds ${SURFACE_LIMITS.maxComponentsPerSurface} components`
              : `Surface exceeds ${SURFACE_LIMITS.maxRenderDepth} render depth`,
            surfaceId: surface.id,
          };
          errors = [...errors, err];
          processor.model.deleteSurface(surface.id);
        }
      }
      for (const err of errors) opts.onError?.(err);
      refresh();
      return errors[0] ?? null;
    },
    getSurfaces: () => surfaces,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getDataModel(surfaceId) {
      const surface = processor.getSurface(surfaceId);
      if (surface === undefined || !surface.sendDataModel) return undefined;
      return { surfaceId, dataModel: surface.dataModel.get('/') };
    },
    async executeRendererFunction(surfaceId, call) {
      if (disposed) return { ok: false, error: { code: 'DISPOSED', message: 'Surface runtime is disposed' } };
      const surface = processor.getSurface(surfaceId);
      if (surface === undefined) {
        return { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: `Surface not found: ${surfaceId}` } };
      }
      const catalogId = call.catalogId ?? surface.defaultCatalog?.id;
      if (catalogId === undefined || catalogId === '') {
        return { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: 'No catalog available for function resolution.' } };
      }
      const functionCallId = randomUuid();
      const message = {
        version: '1.0',
        callRendererFunction: {
          surfaceId,
          functionCallId,
          callFunction: {
            '@call': call.callFunction,
            catalogId,
            args: call.args ?? {},
          },
        },
      };
      try {
        const context = new DataContext(surface, '/');
        const response = await processor.rpc.handleCallRendererFunction(message as never, context, false);
        const result = response.rendererFunctionResponse;
        if (result?.error !== undefined && result.error !== null) {
          return { ok: false, error: { code: result.error.code ?? 'EXECUTION_ERROR', message: result.error.message ?? 'Renderer function failed' } };
        }
        return { ok: true, value: result?.value ?? null };
      } catch (err) {
        return { ok: false, error: { code: 'EXECUTION_ERROR', message: err instanceof Error ? err.message : String(err) } };
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      processor.dispose();
    },
  };
}

export function toActionEnvelope(action: ActionPayload): A2uiActionEnvelope {
  const { name, surfaceId, sourceComponentId, timestamp, context, userMessage, catalogId, metadata } = action;
  return {
    version: '1.0',
    action: {
      name,
      surfaceId,
      sourceComponentId,
      timestamp,
      ...(context !== undefined ? { context } : {}),
      ...(userMessage !== undefined ? { userMessage } : {}),
      ...(catalogId !== undefined ? { catalogId } : {}),
      ...(metadata !== undefined ? { metadata: metadata as Record<string, unknown> } : {}),
    },
  };
}
