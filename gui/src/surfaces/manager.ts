import type { ActionPayload, Catalog, ComponentApi, FunctionImplementation, SurfaceModel } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import { LruMap } from '../lru-map';
import { randomUuid } from '../../../src/ids';
import type { SurfaceCallResult } from '../../../src/types';
import { JsonlLineBuffer } from './jsonl';
import { salvageUpdateComponents } from './draft-salvage';
import { SURFACE_LIMITS } from './limits';
import type { SurfaceErrorInfo, SurfaceOrigin } from './protocol';
import { createSurfaceRuntime, toActionEnvelope, type SurfaceAgentFunctionCall, type SurfaceRuntime } from './runtime';
import type { SurfaceBlockBridge } from './block-controller';

export interface SurfaceBlockView {
  blockKey: string;
  entryKey: string;
  source: string;
  draft: boolean;
  fatal: boolean;
  errors: readonly SurfaceErrorInfo[];
  ownedSurfaceIds: readonly string[];
  updatedSurfaceIds: readonly string[];
  deleted: boolean;
}

interface BlockFeed extends SurfaceBlockView {
  lines: JsonlLineBuffer;
  salvagePending: string;
  salvageApplied: number;
  salvageSurfaceId: string;
  salvagePartialSig: string;
  created: string[];
  updated: string[];
  updatedSet: Set<string>;
  errors: SurfaceErrorInfo[];
}

export interface SurfaceManagerOptions {
  catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  origin: Pick<SurfaceOrigin, 'sessionId' | 'viewScope'>;
  bridge: SurfaceBlockBridge;
}

const MANAGER_STORE_CAP = 8;

/** 会话级 SurfaceManager：一个会话视图共用一个 A2UI runtime/MessageProcessor。
 *  块只作为消息来源与 owner mount 登记面；同一 surfaceId 的后续更新跨块/跨轮生效，不重复挂载。 */
export class SurfaceManager {
  private readonly catalogs: Catalog<ComponentApi, FunctionImplementation>[];
  private baseOrigin: Pick<SurfaceOrigin, 'sessionId' | 'viewScope'>;
  private bridge: SurfaceBlockBridge;
  private runtime: SurfaceRuntime;
  private readonly blocks = new Map<string, BlockFeed>();
  private readonly surfaceOwners = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private pendingAction = false;
  private suppressErrors = false;
  private errorBlock: BlockFeed | undefined;
  private disposed = false;

  constructor(opts: SurfaceManagerOptions) {
    this.catalogs = opts.catalogs;
    this.baseOrigin = opts.origin;
    this.bridge = opts.bridge;
    this.runtime = this.createRuntime();
  }

  private createRuntime(): SurfaceRuntime {
    return createSurfaceRuntime({
      catalogs: this.catalogs,
      onAction: (action) => this.handleAction(action),
      onError: (err) => {
        if (this.suppressErrors || this.errorBlock === undefined) return;
        this.errorBlock.errors.push(err);
      },
      onSurfaceListChange: () => this.emit(),
      onAgentFunctionCall: (call) => this.handleAgentFunctionCall(call),
    });
  }

  /** renderer→agent 函数调用：经宿主桥 POST /session/:id/surface-agent-call，结果回灌 agentFunctionResponse。 */
  private handleAgentFunctionCall(call: SurfaceAgentFunctionCall): void {
    void (async () => {
      let result: SurfaceCallResult;
      const callAgentFunction = this.bridge.callAgentFunction;
      if (callAgentFunction === undefined) {
        result = { ok: false, error: { code: 'SURFACE_UNAVAILABLE', message: 'No GUI surface agent function host is connected' } };
      } else {
        try {
          result = await callAgentFunction({
            requestId: randomUuid(),
            surfaceId: call.surfaceId,
            callFunction: call.callFunction,
          });
        } catch (err) {
          result = { ok: false, error: { code: 'SURFACE_RPC_ERROR', message: err instanceof Error ? err.message : String(err) } };
        }
      }
      if (this.disposed) return;
      const message = {
        version: '1.0',
        agentFunctionResponse: {
          functionCallId: call.functionCallId,
          ...(result.ok ? { value: result.value } : { error: result.error }),
        },
      };
      const prevSuppress = this.suppressErrors;
      const prevBlock = this.errorBlock;
      this.suppressErrors = true;
      this.errorBlock = undefined;
      try {
        this.runtime.applyLine(JSON.stringify(message));
      } finally {
        this.suppressErrors = prevSuppress;
        this.errorBlock = prevBlock;
      }
    })();
  }

  /** agent→renderer 同步函数执行（WS surface-rpc 帧目标）。 */
  executeRendererFunction(
    surfaceId: string,
    call: { callFunction: string; catalogId?: string; args?: Record<string, unknown> },
  ): Promise<SurfaceCallResult> {
    return this.runtime.executeRendererFunction(surfaceId, call);
  }

  hasSurface(surfaceId: string): boolean {
    return this.runtime.getSurfaces().some((surface) => surface.id === surfaceId);
  }

  originSessionId(): string | undefined {
    return this.baseOrigin.sessionId;
  }

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  updateHost(origin: Pick<SurfaceOrigin, 'sessionId' | 'viewScope'>, bridge: SurfaceBlockBridge): void {
    this.baseOrigin = origin;
    this.bridge = bridge;
  }

  private originFor(block: BlockFeed): SurfaceOrigin {
    return {
      ...(this.baseOrigin.sessionId !== undefined ? { sessionId: this.baseOrigin.sessionId } : {}),
      ...(this.baseOrigin.viewScope !== undefined ? { viewScope: this.baseOrigin.viewScope } : {}),
      entryKey: block.entryKey,
      blockKey: block.blockKey,
    };
  }

  private blockOf(surfaceId: string): BlockFeed | undefined {
    const key = this.surfaceOwners.get(surfaceId);
    return key === undefined ? undefined : this.blocks.get(key);
  }

  private async handleAction(action: ActionPayload): Promise<void> {
    if (this.pendingAction) return;
    if (this.bridge.readOnly) {
      this.bridge.onError?.(new Error('UI actions are unavailable in read-only view'));
      return;
    }
    this.pendingAction = true;
    this.emit();
    const owner = this.blockOf(action.surfaceId);
    const origin = owner !== undefined ? this.originFor(owner) : {
      ...(this.baseOrigin.sessionId !== undefined ? { sessionId: this.baseOrigin.sessionId } : {}),
      ...(this.baseOrigin.viewScope !== undefined ? { viewScope: this.baseOrigin.viewScope } : {}),
      entryKey: '',
      blockKey: '',
    };
    try {
      await this.bridge.submitAction({
        origin,
        action: toActionEnvelope(action),
        dataModel: this.runtime.getDataModel(action.surfaceId),
      });
    } catch (err) {
      this.bridge.onError?.(err);
    } finally {
      this.pendingAction = false;
      this.emit();
    }
  }

  private resetSalvage(block: BlockFeed): void {
    block.salvagePending = '';
    block.salvageApplied = 0;
    block.salvageSurfaceId = '';
    block.salvagePartialSig = '';
  }

  private deleteSurfaceSilently(surfaceId: string): void {
    const prevSuppress = this.suppressErrors;
    const prevBlock = this.errorBlock;
    this.suppressErrors = true;
    this.errorBlock = undefined;
    try {
      this.runtime.applyLine(JSON.stringify({ version: '1.0', deleteSurface: { surfaceId } }));
    } finally {
      this.suppressErrors = prevSuppress;
      this.errorBlock = prevBlock;
    }
  }

  private resetBlockFeed(block: BlockFeed): void {
    for (const sid of block.created) {
      if (this.surfaceOwners.get(sid) === block.blockKey) {
        this.deleteSurfaceSilently(sid);
        this.surfaceOwners.delete(sid);
      }
    }
    block.created = [];
    block.updated = [];
    block.updatedSet.clear();
    block.deleted = false;
    block.errors = [];
    block.fatal = false;
    block.source = '';
    block.draft = false;
    block.lines.reset();
    this.resetSalvage(block);
  }

  private pushBlockError(block: BlockFeed, err: SurfaceErrorInfo): void {
    if (this.suppressErrors) return;
    block.errors.push(err);
  }

  private trackSurfaceMessage(block: BlockFeed, line: string, err: SurfaceErrorInfo | null, suppressed: boolean): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
    const msg = parsed as Record<string, unknown>;
    const create = msg.createSurface;
    if (typeof create === 'object' && create !== null && !Array.isArray(create)) {
      const sid = (create as { surfaceId?: unknown }).surfaceId;
      if (typeof sid !== 'string' || sid === '') return;
      const owner = this.surfaceOwners.get(sid);
      if (owner !== undefined) {
        if (err === null && !suppressed) this.pushBlockError(block, { code: 'INTEGRITY_ERROR', message: `Surface ${sid} already exists` });
        return;
      }
      const exists = this.runtime.getSurfaces().some((s) => s.id === sid);
      if (exists) {
        const otherCount = this.runtime.getSurfaces().filter((s) => s.id !== sid).length;
        if (otherCount >= SURFACE_LIMITS.maxSurfacesPerSession) {
          this.deleteSurfaceSilently(sid);
          this.pushBlockError(block, { code: 'LIMIT_EXCEEDED', message: `More than ${SURFACE_LIMITS.maxSurfacesPerSession} surfaces in one session` });
          return;
        }
        this.surfaceOwners.set(sid, block.blockKey);
        if (!block.created.includes(sid)) block.created.push(sid);
      }
      return;
    }
    const update = msg.updateComponents;
    const data = msg.updateDataModel;
    const del = msg.deleteSurface;
    const sidOf = (value: unknown): string | undefined => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
      const sid = (value as { surfaceId?: unknown }).surfaceId;
      return typeof sid === 'string' && sid !== '' ? sid : undefined;
    };
    if (update !== undefined || data !== undefined) {
      const sid = sidOf(update ?? data);
      if (sid === undefined) return;
      const owner = this.surfaceOwners.get(sid);
      if (owner !== undefined && owner !== block.blockKey && !block.updatedSet.has(sid)) {
        block.updatedSet.add(sid);
        block.updated.push(sid);
      }
      return;
    }
    if (del !== undefined) {
      const sid = sidOf(del);
      if (sid === undefined) return;
      const ownerKey = this.surfaceOwners.get(sid);
      if (ownerKey !== undefined) {
        this.surfaceOwners.delete(sid);
        const owner = this.blocks.get(ownerKey);
        if (owner !== undefined) {
          owner.created = owner.created.filter((id) => id !== sid);
          owner.deleted = true;
        }
      }
      block.deleted = true;
    }
  }

  private applyLineForBlock(block: BlockFeed, line: string, suppressed = false): SurfaceErrorInfo | null {
    const prevSuppress = this.suppressErrors;
    const prevBlock = this.errorBlock;
    if (suppressed) this.suppressErrors = true;
    this.errorBlock = block;
    let err: SurfaceErrorInfo | null = null;
    try {
      err = this.runtime.applyLine(line);
    } finally {
      this.suppressErrors = prevSuppress;
      this.errorBlock = prevBlock;
    }
    this.trackSurfaceMessage(block, line, err, suppressed);
    return err;
  }

  private static isFatalCode(code: string): boolean {
    return code === 'INVALID_JSON' || code === 'LIMIT_EXCEEDED';
  }

  private salvageDraftLine(block: BlockFeed, line: string): void {
    if (line === '') {
      this.resetSalvage(block);
      return;
    }
    if (!line.startsWith(block.salvagePending)) {
      block.salvageApplied = 0;
      block.salvageSurfaceId = '';
      block.salvagePartialSig = '';
    }
    block.salvagePending = line;
    const salvaged = salvageUpdateComponents(line);
    if (salvaged === null) return;
    if (salvaged.surfaceId !== block.salvageSurfaceId || salvaged.components.length < block.salvageApplied) {
      block.salvageApplied = 0;
      block.salvageSurfaceId = salvaged.surfaceId;
      block.salvagePartialSig = '';
    }
    const fresh = salvaged.components.slice(block.salvageApplied);
    const partial = salvaged.partial;
    const partialSig = partial === undefined ? '' : JSON.stringify(partial);
    if (fresh.length === 0 && partialSig === block.salvagePartialSig) return;
    if (fresh.length > 0) {
      this.applyLineForBlock(block, JSON.stringify({ version: '1.0', updateComponents: { surfaceId: salvaged.surfaceId, components: fresh } }), true);
    }
    if (partial !== undefined && partialSig !== block.salvagePartialSig) {
      this.applyLineForBlock(block, JSON.stringify({ version: '1.0', updateComponents: { surfaceId: salvaged.surfaceId, components: [partial] } }), true);
    }
    block.salvageApplied = salvaged.components.length;
    block.salvagePartialSig = partialSig;
  }

  private ensureBlock(blockKey: string, entryKey: string): BlockFeed {
    const existing = this.blocks.get(blockKey);
    if (existing !== undefined) {
      existing.entryKey = entryKey;
      return existing;
    }
    const block: BlockFeed = {
      blockKey,
      entryKey,
      source: '',
      draft: false,
      fatal: false,
      errors: [],
      ownedSurfaceIds: [],
      updatedSurfaceIds: [],
      deleted: false,
      lines: new JsonlLineBuffer(),
      salvagePending: '',
      salvageApplied: 0,
      salvageSurfaceId: '',
      salvagePartialSig: '',
      created: [],
      updated: [],
      updatedSet: new Set(),
    };
    this.blocks.set(blockKey, block);
    return block;
  }

  feedBlock(blockKey: string, entryKey: string, nextCode: string, draft: boolean): void {
    const block = this.ensureBlock(blockKey, entryKey);
    if (block.fatal) return;
    if (nextCode === block.source && draft === block.draft) return;
    if (!nextCode.startsWith(block.source)) this.resetBlockFeed(block);
    const added = nextCode.slice(block.source.length);
    let fatal = false;
    if (added !== '') {
      const pushed = block.lines.push(added);
      if (pushed.error !== undefined) {
        this.pushBlockError(block, pushed.error);
        fatal = true;
      }
      for (const line of pushed.lines) {
        const err = this.applyLineForBlock(block, line);
        if (err !== null && SurfaceManager.isFatalCode(err.code)) fatal = true;
      }
      if (draft && pushed.lines.length > 0) this.resetSalvage(block);
    }
    if (!fatal && !draft) {
      const tail = block.lines.finish();
      if (tail.error !== undefined) {
        this.pushBlockError(block, tail.error);
        fatal = true;
      }
      for (const line of tail.lines) {
        const err = this.applyLineForBlock(block, line);
        if (err !== null && SurfaceManager.isFatalCode(err.code)) fatal = true;
      }
      this.resetSalvage(block);
    } else if (!fatal && draft) {
      const tail = block.lines.takeParsableTail();
      if (tail.error !== undefined) {
        this.pushBlockError(block, tail.error);
        fatal = true;
      }
      for (const line of tail.lines) {
        const err = this.applyLineForBlock(block, line);
        if (err !== null) fatal = fatal || SurfaceManager.isFatalCode(err.code);
      }
      if (!fatal) this.salvageDraftLine(block, block.lines.pending());
    }
    block.source = nextCode;
    block.draft = draft;
    block.fatal = block.fatal || fatal;
    this.emit();
  }

  getBlock(blockKey: string): SurfaceBlockView | undefined {
    const block = this.blocks.get(blockKey);
    if (block === undefined) return undefined;
    return {
      blockKey: block.blockKey,
      entryKey: block.entryKey,
      source: block.source,
      draft: block.draft,
      fatal: block.fatal,
      errors: [...block.errors],
      ownedSurfaceIds: [...block.created],
      updatedSurfaceIds: [...block.updated],
      deleted: block.deleted,
    };
  }

  surfacesForBlock(blockKey: string): readonly SurfaceModel<ReactCatalogComponent>[] {
    const block = this.blocks.get(blockKey);
    if (block === undefined || block.created.length === 0) return [];
    const byId = new Map(this.runtime.getSurfaces().map((surface) => [surface.id, surface] as const));
    const out: SurfaceModel<ReactCatalogComponent>[] = [];
    for (const id of block.created) {
      const surface = byId.get(id);
      if (surface !== undefined) out.push(surface);
    }
    return out;
  }

  ownerEntryKeyOf(surfaceId: string): string | undefined {
    return this.surfaceOwners.get(surfaceId) === undefined ? undefined : this.blockOf(surfaceId)?.entryKey;
  }

  ownerBlockKeyOf(surfaceId: string): string | undefined {
    return this.surfaceOwners.get(surfaceId);
  }

  isPendingAction(): boolean {
    return this.pendingAction;
  }

  getRuntime(): SurfaceRuntime {
    return this.runtime;
  }

  getVersion = (): number => this.version;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  dispose(): void {
    this.disposed = true;
    this.runtime.dispose();
    this.listeners.clear();
    this.blocks.clear();
    this.surfaceOwners.clear();
  }
}

export function surfaceManagerStoreKey(sessionKey: string, viewScope?: string): string {
  return `${sessionKey}\u0000${viewScope ?? ''}`;
}

const managers = new LruMap<string, SurfaceManager>(MANAGER_STORE_CAP, (_key, manager) => manager.dispose());

export function acquireSurfaceManager(key: string, opts: SurfaceManagerOptions): SurfaceManager {
  const existing = managers.get(key);
  if (existing !== undefined) {
    existing.updateHost(opts.origin, opts.bridge);
    return existing;
  }
  const created = new SurfaceManager(opts);
  managers.set(key, created);
  return created;
}

export function disposeSurfaceManagersForSession(sessionKey: string): void {
  const prefix = `${sessionKey}\u0000`;
  for (const key of [...managers.keys()]) {
    if (key.startsWith(prefix)) {
      const manager = managers.get(key);
      managers.delete(key);
      manager?.dispose();
    }
  }
}

export function surfaceManagerStoreSize(): number {
  return managers.size;
}

export function resetSurfaceManagerStoreForTest(): void {
  for (const [, manager] of managers.entries()) manager.dispose();
  managers.clear();
}

/** WS surface-rpc 帧路由：按 sessionId + surfaceId 找活跃会话管理器（优先含目标 surface 者）。 */
export function findSurfaceManagerForRpc(sessionId: string, surfaceId: string): SurfaceManager | undefined {
  let fallback: SurfaceManager | undefined;
  for (const [, manager] of managers.entries()) {
    if (manager.originSessionId() !== sessionId) continue;
    if (manager.hasSurface(surfaceId)) return manager;
    fallback ??= manager;
  }
  return fallback;
}
