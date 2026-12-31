import { useEffect, useMemo, useSyncExternalStore, useContext } from 'react';
import { MdBlockDraftContext, MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { CodeBlock } from '../../pages/chat/md-render';
import { t } from '../../i18n';
import { useSurfaceHost } from '../host-bridge';
import { acquireSurfaceBlock } from '../runtime-store';
import { acquireSurfaceManager, surfaceManagerStoreKey } from '../manager';
import { SURFACE_CATALOGS } from '../catalog-registry';
import { SurfaceHost } from '../render/SurfaceHost';
import { SurfaceLoading } from '../render/SurfaceLoading';
import type { SurfaceErrorInfo, SurfaceOrigin } from '../protocol';

/** 会话内定位 owner 块：已挂载则直接滚入视野；虚拟列表未挂载时发事件由 MessageList 扩窗定位。 */
function locateSurfaceOwner(manager: ReturnType<typeof acquireSurfaceManager>, surfaceId: string): void {
  const blockKey = manager.ownerBlockKeyOf(surfaceId);
  if (blockKey !== undefined) {
    for (const node of document.querySelectorAll<HTMLElement>('[data-a2ui-block-key]')) {
      if (node.dataset.a2uiBlockKey === blockKey) {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
    }
  }
  const entryKey = manager.ownerEntryKeyOf(surfaceId);
  if (entryKey !== undefined) window.dispatchEvent(new CustomEvent('sunshinex:surface-locate', { detail: { entryKey } }));
}

function ErrorFallback({ info, lastError, blockKey }: { info: MdBlockRenderProps['info']; lastError?: SurfaceErrorInfo; blockKey: string }): JSX.Element {
  return (
    <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}>
      <div className="sx-a2ui-error" role="alert">{lastError?.message ?? t('Unable to render this interface.', '无法渲染此界面。')}</div>
      <CodeBlock code={info.code} lang="a2ui" />
    </div>
  );
}

function BlockScopedA2uiBlock({ info, blockKey }: MdBlockRenderProps): JSX.Element {
  const scope = useContext(MdBlockScopeContext);
  const draft = useContext(MdBlockDraftContext);
  const bridge = useSurfaceHost();
  const origin = useMemo(
    () => ({ sessionId: scope.sessionId, viewScope: scope.viewScope, entryKey: scope.entryKey, blockKey }),
    [scope.sessionId, scope.viewScope, scope.entryKey, blockKey],
  );
  const controller = useMemo(
    () => acquireSurfaceBlock(`${scope.viewScope ?? ''}\u0000${scope.entryKey}\u0000${blockKey}`, { catalogs: [...SURFACE_CATALOGS], origin, bridge }),
    [scope.viewScope, scope.entryKey, blockKey, origin, bridge],
  );
  useEffect(() => {
    controller.updateHost(origin, bridge);
  }, [controller, origin, bridge]);
  useEffect(() => {
    controller.feed(info.code, draft);
  }, [controller, info.code, draft]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const lastError = snapshot.errors[snapshot.errors.length - 1];
  if (snapshot.fatal) {
    return <ErrorFallback info={info} lastError={lastError} blockKey={blockKey} />;
  }
  const hasRoot = snapshot.surfaces.some((surface) => surface.componentsModel.has(surface.rootId));
  if (draft && !hasRoot) {
    return (
      <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}>
        <SurfaceLoading />
      </div>
    );
  }
  if (snapshot.surfaces.length === 0 || !hasRoot) {
    return <ErrorFallback info={info} lastError={lastError} blockKey={blockKey} />;
  }
  return (
    <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}>
      {snapshot.errors.length > 0 && !draft && <div className="sx-a2ui-error" role="alert">{lastError?.message ?? ''}</div>}
      <SurfaceHost runtime={controller.getRuntime()} pending={snapshot.pendingAction} source={info.code} draft={draft} />
    </div>
  );
}

function ManagedA2uiBlock({ info, blockKey }: MdBlockRenderProps): JSX.Element {
  const scope = useContext(MdBlockScopeContext);
  const draft = useContext(MdBlockDraftContext);
  const bridge = useSurfaceHost();
  const sessionKey = scope.sessionKey ?? scope.sessionId ?? '';
  const baseOrigin = useMemo<Pick<SurfaceOrigin, 'sessionId' | 'viewScope'>>(
    () => ({
      ...(scope.sessionId !== undefined ? { sessionId: scope.sessionId } : {}),
      ...(scope.viewScope !== undefined ? { viewScope: scope.viewScope } : {}),
    }),
    [scope.sessionId, scope.viewScope],
  );
  const manager = useMemo(
    () => acquireSurfaceManager(surfaceManagerStoreKey(sessionKey, scope.viewScope), { catalogs: [...SURFACE_CATALOGS], origin: baseOrigin, bridge }),
    [sessionKey, scope.viewScope, baseOrigin, bridge],
  );
  useEffect(() => {
    manager.updateHost(baseOrigin, bridge);
  }, [manager, baseOrigin, bridge]);
  useEffect(() => {
    manager.feedBlock(blockKey, scope.entryKey, info.code, draft);
  }, [manager, blockKey, scope.entryKey, info.code, draft]);
  useSyncExternalStore(manager.subscribe, manager.getVersion);

  const block = manager.getBlock(blockKey);
  if (block === undefined) {
    return draft ? <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}><SurfaceLoading /></div> : <div className="sx-a2ui-block" data-a2ui-block-key={blockKey} />;
  }
  const lastError = block.errors[block.errors.length - 1];
  if (block.fatal) {
    return <ErrorFallback info={info} lastError={lastError} blockKey={blockKey} />;
  }
  const owned = manager.surfacesForBlock(blockKey);
  if (owned.length > 0) {
    const hasRoot = owned.some((surface) => surface.componentsModel.has(surface.rootId));
    if (draft && !hasRoot) {
      return (
        <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}>
          <SurfaceLoading />
        </div>
      );
    }
    if (!hasRoot) {
      return <ErrorFallback info={info} lastError={lastError} blockKey={blockKey} />;
    }
    return (
      <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}>
        {block.errors.length > 0 && !draft && <div className="sx-a2ui-error" role="alert">{lastError?.message ?? ''}</div>}
        <SurfaceHost
          runtime={manager.getRuntime()}
          pending={manager.isPendingAction()}
          source={info.code}
          draft={draft}
          surfaceIds={block.ownedSurfaceIds}
        />
      </div>
    );
  }
  if (block.updatedSurfaceIds.length > 0) {
    const first = block.updatedSurfaceIds[0]!;
    return (
      <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}>
        {block.errors.length > 0 && <div className="sx-a2ui-error" role="alert">{lastError?.message ?? ''}</div>}
        <div className="sx-a2ui-updated">
          <span>{t('Interface updated', '界面已更新')}</span>
          <button type="button" className="sx-a2ui-updated-btn" onClick={() => locateSurfaceOwner(manager, first)}>
            {t('Show', '查看')}
          </button>
        </div>
      </div>
    );
  }
  if (block.deleted) {
    return <div className="sx-a2ui-block" data-a2ui-block-key={blockKey} />;
  }
  if (draft) {
    return (
      <div className="sx-a2ui-block" data-a2ui-block-key={blockKey}>
        <SurfaceLoading />
      </div>
    );
  }
  return <ErrorFallback info={info} lastError={lastError} blockKey={blockKey} />;
}

export function A2uiBlock(props: MdBlockRenderProps): JSX.Element {
  const scope = useContext(MdBlockScopeContext);
  return scope.sessionId !== undefined && scope.sessionId !== ''
    ? <ManagedA2uiBlock {...props} />
    : <BlockScopedA2uiBlock {...props} />;
}
