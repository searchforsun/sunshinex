import type { ActionPayload, Catalog, ComponentApi, FunctionImplementation, SurfaceModel } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import { JsonlLineBuffer } from './jsonl';
import type { A2uiActionEnvelope, SurfaceErrorInfo, SurfaceOrigin } from './protocol';
import { createSurfaceRuntime, toActionEnvelope, type SurfaceRuntime } from './runtime';

export interface SurfaceBlockSnapshot {
  version: number;
  surfaces: readonly SurfaceModel<ReactCatalogComponent>[];
  errors: readonly SurfaceErrorInfo[];
  fatal: boolean;
  pendingAction: boolean;
  source: string;
  draft: boolean;
}

export interface SurfaceBlockBridge {
  readonly readOnly: boolean;
  submitAction(input: { origin: SurfaceOrigin; action: A2uiActionEnvelope; dataModel?: { surfaceId: string; dataModel: unknown } }): Promise<void>;
  onError?(err: unknown): void;
}

export interface SurfaceBlockControllerOptions {
  catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  origin: SurfaceOrigin;
  bridge: SurfaceBlockBridge;
}

export class SurfaceBlockController {
  private readonly catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  private origin: SurfaceOrigin;
  private bridge: SurfaceBlockBridge;
  private runtime: SurfaceRuntime;
  private readonly lines = new JsonlLineBuffer();
  private readonly listeners = new Set<() => void>();
  private snapshot: SurfaceBlockSnapshot = { version: 0, surfaces: [], errors: [], fatal: false, pendingAction: false, source: '', draft: false };

  constructor(opts: SurfaceBlockControllerOptions) {
    this.catalogs = opts.catalogs;
    this.origin = opts.origin;
    this.bridge = opts.bridge;
    this.runtime = this.createRuntime();
  }

  private createRuntime(): SurfaceRuntime {
    return createSurfaceRuntime({
      catalogs: this.catalogs,
      onAction: (action) => this.handleAction(action),
      onError: (err) => this.pushError(err),
      onSurfaceListChange: () => this.refreshSurfaces(),
    });
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private pushError(err: SurfaceErrorInfo): void {
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, errors: [...this.snapshot.errors, err] };
    this.emit();
  }

  private refreshSurfaces(): void {
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, surfaces: this.runtime.getSurfaces() };
    this.emit();
  }

  private resetRuntime(): void {
    this.runtime.dispose();
    this.runtime = this.createRuntime();
    this.lines.reset();
    this.snapshot = { version: this.snapshot.version + 1, surfaces: [], errors: [], fatal: false, pendingAction: false, source: '', draft: false };
  }

  private static isFatalCode(code: string): boolean {
    return code === 'INVALID_JSON' || code === 'UNSUPPORTED_MESSAGE' || code === 'LIMIT_EXCEEDED';
  }

  feed(nextCode: string, draft: boolean): void {
    if (this.snapshot.fatal) return;
    let added: string;
    if (nextCode.startsWith(this.snapshot.source)) {
      // 全量源码增长（流式追加或同源重放）：只消费新增尾部
      added = nextCode.slice(this.snapshot.source.length);
    } else if (this.snapshot.source.startsWith(nextCode)) {
      // 源码收缩（回退/截断）：旧状态作废，按新源码重建
      this.resetRuntime();
      added = nextCode;
    } else {
      // 非前缀增量片段：接到既有源码尾部继续解析
      added = nextCode;
    }
    const nextSource = this.snapshot.source + added;
    let fatal = false;
    if (added !== '') {
      const pushed = this.lines.push(added);
      if (pushed.error !== undefined) {
        this.pushError(pushed.error);
        fatal = true;
      }
      for (const line of pushed.lines) {
        const err = this.runtime.applyLine(line);
        if (err !== null && SurfaceBlockController.isFatalCode(err.code)) fatal = true;
      }
    }
    if (!fatal && !draft) {
      const tail = this.lines.finish();
      if (tail.error !== undefined) {
        this.pushError(tail.error);
        fatal = true;
      }
      for (const line of tail.lines) {
        const err = this.runtime.applyLine(line);
        if (err !== null && SurfaceBlockController.isFatalCode(err.code)) fatal = true;
      }
    } else if (!fatal && draft) {
      const tail = this.lines.takeParsableTail();
      if (tail.error !== undefined) {
        this.pushError(tail.error);
        fatal = true;
      }
      for (const line of tail.lines) {
        const err = this.runtime.applyLine(line);
        if (err !== null) fatal = fatal || SurfaceBlockController.isFatalCode(err.code);
      }
    }
    this.snapshot = {
      ...this.snapshot,
      version: this.snapshot.version + 1,
      source: nextSource,
      fatal: this.snapshot.fatal || fatal,
      draft,
      surfaces: this.runtime.getSurfaces(),
    };
    this.emit();
  }

  async handleAction(action: ActionPayload): Promise<void> {
    if (this.snapshot.pendingAction) return;
    if (this.bridge.readOnly) {
      this.bridge.onError?.(new Error('UI actions are unavailable in read-only view'));
      return;
    }
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, pendingAction: true };
    this.emit();
    try {
      await this.bridge.submitAction({
        origin: this.origin,
        action: toActionEnvelope(action),
        dataModel: this.runtime.getDataModel(action.surfaceId),
      });
    } catch (err) {
      this.bridge.onError?.(err);
    } finally {
      this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, pendingAction: false };
      this.emit();
    }
  }

  updateHost(origin: SurfaceOrigin, bridge: SurfaceBlockBridge): void {
    this.origin = origin;
    this.bridge = bridge;
  }

  getRuntime(): SurfaceRuntime {
    return this.runtime;
  }

  getSnapshot = (): SurfaceBlockSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  dispose(): void {
    this.runtime.dispose();
    this.listeners.clear();
  }
}
