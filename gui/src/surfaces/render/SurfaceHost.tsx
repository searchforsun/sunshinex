import { Component, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react';
import type { SurfaceModel } from '@a2ui/web_core';
import { t } from '../../i18n';
import { CodeBlock } from '../../pages/chat/md-render';
import { SurfaceInteractionProvider, registerSurfaceHost, useSurfaceHost } from '../host-bridge';
import { SurfaceLoading } from './SurfaceLoading';
import type { SurfaceRuntime } from '../runtime';

interface SurfaceErrorBoundaryProps {
  children: ReactNode;
  source: string;
  identity: string;
}

interface SurfaceErrorBoundaryState {
  failed: boolean;
  identity: string;
}

class SurfaceErrorBoundary extends Component<SurfaceErrorBoundaryProps, SurfaceErrorBoundaryState> {
  state: SurfaceErrorBoundaryState = { failed: false, identity: '' };
  static getDerivedStateFromError(): Partial<SurfaceErrorBoundaryState> {
    return { failed: true };
  }
  static getDerivedStateFromProps(props: SurfaceErrorBoundaryProps, state: SurfaceErrorBoundaryState): Partial<SurfaceErrorBoundaryState> | null {
    if (props.identity !== state.identity) return { identity: props.identity, failed: false };
    return null;
  }
  componentDidCatch(_err: unknown, _info: unknown): void {
    // 渲染异常由边界卡片承载；不向控制台泄露模型内容
  }
  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="sx-a2ui-block">
          <div className="sx-a2ui-error" role="alert">{t('Unable to render this interface.', '无法渲染此界面。')}</div>
          <CodeBlock code={this.props.source} lang="a2ui" />
        </div>
      );
    }
    return this.props.children;
  }
}

function SurfaceEntry({ surface, pending, source, draft }: { surface: SurfaceModel<ReactCatalogComponent>; pending: boolean; source: string; draft: boolean }): JSX.Element {
  const bridge = useSurfaceHost();
  useEffect(() => registerSurfaceHost(surface, bridge), [surface, bridge]);
  if (!surface.componentsModel.has(surface.rootId)) {
    return draft ? <SurfaceLoading /> : <></>;
  }
  return (
    <SurfaceErrorBoundary source={source} identity={`${surface.id}\u0000${source}`}>
      <SurfaceInteractionProvider value={{ pending, readOnly: bridge.readOnly }}>
        <div className="sx-a2ui-surface" data-surface-id={surface.id}>
          <A2uiSurface surface={surface} />
        </div>
      </SurfaceInteractionProvider>
    </SurfaceErrorBoundary>
  );
}

export function SurfaceHost({ runtime, pending, source, draft = false, surfaceIds }: { runtime: SurfaceRuntime; pending: boolean; source: string; draft?: boolean; surfaceIds?: readonly string[] }): JSX.Element {
  const all = useSyncExternalStore(runtime.subscribe, runtime.getSurfaces);
  const surfaces = surfaceIds === undefined
    ? all
    : (() => {
        const byId = new Map(all.map((surface) => [surface.id, surface] as const));
        const out: SurfaceModel<ReactCatalogComponent>[] = [];
        for (const id of surfaceIds) {
          const surface = byId.get(id);
          if (surface !== undefined) out.push(surface);
        }
        return out;
      })();
  if (surfaces.length === 0) return <></>;
  return (
    <div className="sx-surface">
      {surfaces.map((surface) => (
        <SurfaceEntry key={surface.id} surface={surface} pending={pending} source={source} draft={draft} />
      ))}
    </div>
  );
}
