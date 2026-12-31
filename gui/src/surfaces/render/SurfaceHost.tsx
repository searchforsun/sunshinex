import { Component, useEffect, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react';
import type { SurfaceModel } from '@a2ui/web_core';
import { t } from '../../i18n';
import { SurfaceInteractionProvider, registerSurfaceHost, useSurfaceHost } from '../host-bridge';
import type { SurfaceRuntime } from '../runtime';

class SurfaceErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidCatch(_err: unknown, _info: ErrorInfo): void {
    // 渲染异常由边界卡片承载；不向控制台泄露模型内容
  }
  render(): ReactNode {
    if (this.state.failed) {
      return <div className="sx-a2ui-error" role="alert">{t('Unable to render this interface.', '无法渲染此界面。')}</div>;
    }
    return this.props.children;
  }
}

function SurfaceEntry({ surface, pending }: { surface: SurfaceModel<ReactCatalogComponent>; pending: boolean }): JSX.Element {
  const bridge = useSurfaceHost();
  useEffect(() => registerSurfaceHost(surface, bridge), [surface, bridge]);
  return (
    <SurfaceErrorBoundary>
      <SurfaceInteractionProvider value={{ pending, readOnly: bridge.readOnly }}>
        <div className="sx-a2ui-surface" data-surface-id={surface.id}>
          <A2uiSurface surface={surface} />
        </div>
      </SurfaceInteractionProvider>
    </SurfaceErrorBoundary>
  );
}

export function SurfaceHost({ runtime, pending }: { runtime: SurfaceRuntime; pending: boolean }): JSX.Element {
  const surfaces = useSyncExternalStore(runtime.subscribe, runtime.getSurfaces);
  if (surfaces.length === 0) return <></>;
  return (
    <div className="sx-surface">
      {surfaces.map((surface) => (
        <SurfaceEntry key={surface.id} surface={surface} pending={pending} />
      ))}
    </div>
  );
}
