import type { ActionPayload, Catalog, ComponentApi, FunctionImplementation, SurfaceModel } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import type { SurfaceCallResult } from '../../../src/types';
import { JsonlLineBuffer } from './jsonl';
import { salvageUpdateComponents } from './draft-salvage';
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
  /** renderer→agent 宿主函数调用（surface_call 反向通道；缺省=不可用） */
  callAgentFunction?(input: {
    requestId: string;
    surfaceId: string;
    callFunction: { '@call': string; catalogId: string; args: Record<string, unknown> };
  }): Promise<SurfaceCallResult>;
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
  private salvagePending = '';
  private salvageApplied = 0;
  private salvageSurfaceId = '';
  private salvagePartialSig = '';
  private suppressErrors = false;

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
    if (this.suppressErrors) return;
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, errors: [...this.snapshot.errors, err] };
    this.emit();
  }

  private refreshSurfaces(): void {
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1, surfaces: this.runtime.getSurfaces() };
    this.emit();
  }

  private resetSalvage(): void {
    this.salvagePending = '';
    this.salvageApplied = 0;
    this.salvageSurfaceId = '';
    this.salvagePartialSig = '';
  }

  private resetRuntime(): void {
    this.runtime.dispose();
    this.runtime = this.createRuntime();
    this.lines.reset();
    this.resetSalvage();
    this.snapshot = { version: this.snapshot.version + 1, surfaces: [], errors: [], fatal: false, pendingAction: false, source: '', draft: false };
  }

  /** 草稿态：模型把组件树写进单条长行时，按已完整闭合的组件对象增量喂 runtime，避免整行结束才出现界面；
   *  尾随 Table/Chart 组件另喂已闭合片段（行/数值点），让表格与图表也逐段出现。 */
  private salvageDraftLine(line: string): void {
    if (line === '') {
      this.resetSalvage();
      return;
    }
    if (!line.startsWith(this.salvagePending)) {
      this.salvageApplied = 0;
      this.salvageSurfaceId = '';
      this.salvagePartialSig = '';
    }
    this.salvagePending = line;
    const salvaged = salvageUpdateComponents(line);
    if (salvaged === null) return;
    if (salvaged.surfaceId !== this.salvageSurfaceId || salvaged.components.length < this.salvageApplied) {
      this.salvageApplied = 0;
      this.salvageSurfaceId = salvaged.surfaceId;
      this.salvagePartialSig = '';
    }
    const fresh = salvaged.components.slice(this.salvageApplied);
    const partial = salvaged.partial;
    const partialSig = partial === undefined ? '' : JSON.stringify(partial);
    if (fresh.length === 0 && partialSig === this.salvagePartialSig) return;
    this.suppressErrors = true;
    try {
      if (fresh.length > 0) {
        this.runtime.applyLine(JSON.stringify({ version: '1.0', updateComponents: { surfaceId: salvaged.surfaceId, components: fresh } }));
      }
      if (partial !== undefined && partialSig !== this.salvagePartialSig) {
        this.runtime.applyLine(JSON.stringify({ version: '1.0', updateComponents: { surfaceId: salvaged.surfaceId, components: [partial] } }));
      }
    } finally {
      this.suppressErrors = false;
    }
    this.salvageApplied = salvaged.components.length;
    this.salvagePartialSig = partialSig;
  }

  private static isFatalCode(code: string): boolean {
    return code === 'INVALID_JSON' || code === 'LIMIT_EXCEEDED';
  }

  feed(nextCode: string, draft: boolean): void {
    if (this.snapshot.fatal) return;
    if (!nextCode.startsWith(this.snapshot.source)) this.resetRuntime();
    const added = nextCode.slice(this.snapshot.source.length);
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
      if (draft && pushed.lines.length > 0) this.resetSalvage();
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
      this.resetSalvage();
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
      if (!fatal) this.salvageDraftLine(this.lines.pending());
    }
    this.snapshot = {
      ...this.snapshot,
      version: this.snapshot.version + 1,
      source: nextCode,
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
