import { createContext, useContext } from 'react';
import { t } from '../i18n';
import { openExternalUrl } from '../ui-util';
import { actionToUserMessage } from './action-text';
import { A2UI_SUPPORTED_CATALOG_IDS, type A2uiActionEnvelope, type SurfaceDataModelPayload, type SurfaceOrigin } from './protocol';

export interface SurfaceHostBridge {
  readonly readOnly: boolean;
  readonly supportedCatalogIds: readonly string[];
  submitAction(input: { origin: SurfaceOrigin; action: A2uiActionEnvelope; dataModel?: SurfaceDataModelPayload }): Promise<void>;
  openUrl(url: string): void;
  onError?(err: unknown): void;
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export const SURFACE_HOST_DEFAULT: SurfaceHostBridge = {
  readOnly: true,
  supportedCatalogIds: A2UI_SUPPORTED_CATALOG_IDS,
  submitAction: async () => {
    throw new Error(t('Interactive actions are unavailable here', '此处不可执行交互动作'));
  },
  openUrl(url) {
    if (isHttpUrl(url)) openExternalUrl(url);
  },
};

export function createChatSurfaceHost(submitText: (text: string) => Promise<void>, onError?: (err: unknown) => void): SurfaceHostBridge {
  return {
    readOnly: false,
    supportedCatalogIds: A2UI_SUPPORTED_CATALOG_IDS,
    async submitAction({ action, dataModel }) {
      await submitText(actionToUserMessage(action, dataModel));
    },
    openUrl(url) {
      if (isHttpUrl(url)) openExternalUrl(url);
    },
    ...(onError !== undefined ? { onError } : {}),
  };
}

const SurfaceHostContext = createContext<SurfaceHostBridge>(SURFACE_HOST_DEFAULT);
export const SurfaceHostProvider = SurfaceHostContext.Provider;
export function useSurfaceHost(): SurfaceHostBridge {
  return useContext(SurfaceHostContext);
}

export interface SurfaceInteractionState {
  pending: boolean;
  readOnly: boolean;
}
const SurfaceInteractionContext = createContext<SurfaceInteractionState>({ pending: false, readOnly: true });
export const SurfaceInteractionProvider = SurfaceInteractionContext.Provider;
export function useSurfaceInteraction(): SurfaceInteractionState {
  return useContext(SurfaceInteractionContext);
}

const surfaceHosts = new WeakMap<object, SurfaceHostBridge>();
export function registerSurfaceHost(surface: object, bridge: SurfaceHostBridge): () => void {
  surfaceHosts.set(surface, bridge);
  return () => {
    if (surfaceHosts.get(surface) === bridge) surfaceHosts.delete(surface);
  };
}
export function hostOfSurface(surface: unknown): SurfaceHostBridge | undefined {
  return typeof surface === 'object' && surface !== null ? surfaceHosts.get(surface) : undefined;
}
