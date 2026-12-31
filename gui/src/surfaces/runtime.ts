import type { ActionPayload, Catalog, ComponentApi, FunctionImplementation, SurfaceModel } from '@a2ui/web_core';
import { MessageProcessor } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import { SURFACE_LIMITS } from './limits';
import type { A2uiActionEnvelope, SurfaceDataModelPayload, SurfaceErrorInfo } from './protocol';

export interface SurfaceRuntimeOptions {
  catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  onAction?: (action: ActionPayload) => void | Promise<void>;
  onError?: (err: SurfaceErrorInfo) => void;
  onSurfaceListChange?: () => void;
}

export interface SurfaceRuntime {
  readonly supportedCatalogIds: readonly string[];
  applyLine(line: string): SurfaceErrorInfo | null;
  getSurfaces(): readonly SurfaceModel<ReactCatalogComponent>[];
  subscribe(listener: () => void): () => void;
  getDataModel(surfaceId: string): SurfaceDataModelPayload | undefined;
  dispose(): void;
}

const SUPPORTED_KEYS = new Set(['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface']);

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

export function createSurfaceRuntime(opts: SurfaceRuntimeOptions): SurfaceRuntime {
  const processor = new MessageProcessor(opts.catalogs, opts.onAction, {
    version: '1.0',
    reportErrorsOnly: true,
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
