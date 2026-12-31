import { useEffect, useMemo, useSyncExternalStore, useContext } from 'react';
import { MdBlockDraftContext, MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { CodeBlock } from '../../pages/chat/md-render';
import { t } from '../../i18n';
import { useSurfaceHost } from '../host-bridge';
import { acquireSurfaceBlock } from '../runtime-store';
import { SURFACE_CATALOGS } from '../catalog-registry';
import { SurfaceHost } from '../render/SurfaceHost';
import { SurfaceLoading } from '../render/SurfaceLoading';

export function A2uiBlock({ info, blockKey }: MdBlockRenderProps): JSX.Element {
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
    return (
      <div className="sx-a2ui-block">
        <div className="sx-a2ui-error" role="alert">{lastError?.message ?? t('Unable to render this interface.', '无法渲染此界面。')}</div>
        <CodeBlock code={info.code} lang="a2ui" />
      </div>
    );
  }
  const hasRoot = snapshot.surfaces.some((surface) => surface.componentsModel.has(surface.rootId));
  if (draft && !hasRoot) {
    return (
      <div className="sx-a2ui-block">
        <SurfaceLoading />
      </div>
    );
  }
  if (snapshot.surfaces.length === 0 || !hasRoot) {
    return (
      <div className="sx-a2ui-block">
        <div className="sx-a2ui-error" role="alert">{lastError?.message ?? t('Unable to render this interface.', '无法渲染此界面。')}</div>
        <CodeBlock code={info.code} lang="a2ui" />
      </div>
    );
  }
  return (
    <div className="sx-a2ui-block">
      {snapshot.errors.length > 0 && !draft && <div className="sx-a2ui-error" role="alert">{lastError?.message ?? ''}</div>}
      <SurfaceHost runtime={controller.getRuntime()} pending={snapshot.pendingAction} source={info.code} draft={draft} />
    </div>
  );
}
