import { createContext, useContext } from 'react';
import { t } from '../i18n';
import { openExternalUrl } from '../ui-util';
import { actionToUserMessage } from './action-text';
import type { SurfaceCallResult } from '../../../src/types';
import { A2UI_SUPPORTED_CATALOG_IDS, type A2uiActionEnvelope, type SurfaceActionPayload, type SurfaceDataModelPayload, type SurfaceOrigin } from './protocol';

export interface SurfaceAgentFunctionCallInput {
  requestId: string;
  surfaceId: string;
  callFunction: { '@call': string; catalogId: string; args: Record<string, unknown> };
}

export interface SurfaceHostBridge {
  readonly readOnly: boolean;
  readonly supportedCatalogIds: readonly string[];
  submitAction(input: { origin: SurfaceOrigin; action: A2uiActionEnvelope; dataModel?: SurfaceDataModelPayload }): Promise<void>;
  openUrl(url: string): void;
  /** renderer→agent 宿主函数调用（daemon surface-agent-call 代理；缺省=不可用） */
  callAgentFunction?(input: SurfaceAgentFunctionCallInput): Promise<SurfaceCallResult>;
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

/** 构造随用户提交的结构化 A2UI 动作载荷（闭集字段；正文仍走 actionToUserMessage）。 */
export function surfaceActionPayloadOf(action: A2uiActionEnvelope, dataModel?: SurfaceDataModelPayload): SurfaceActionPayload {
  return {
    version: '1.0',
    action: {
      name: action.action.name,
      surfaceId: action.action.surfaceId,
      sourceComponentId: action.action.sourceComponentId,
      timestamp: action.action.timestamp,
      ...(action.action.context !== undefined ? { context: action.action.context } : {}),
      ...(action.action.userMessage !== undefined ? { userMessage: action.action.userMessage } : {}),
      ...(action.action.catalogId !== undefined ? { catalogId: action.action.catalogId } : {}),
      ...(action.action.metadata !== undefined ? { metadata: action.action.metadata } : {}),
    },
    ...(dataModel !== undefined ? { dataModel: { surfaceId: dataModel.surfaceId, dataModel: dataModel.dataModel } } : {}),
  };
}

export function createChatSurfaceHost(
  submitText: (text: string, images?: string[], surfaceAction?: SurfaceActionPayload) => Promise<void>,
  onError?: (err: unknown) => void,
  rpc?: { callAgentFunction?: (input: SurfaceAgentFunctionCallInput) => Promise<SurfaceCallResult> },
): SurfaceHostBridge {
  return {
    readOnly: false,
    supportedCatalogIds: A2UI_SUPPORTED_CATALOG_IDS,
    async submitAction({ action, dataModel }) {
      await submitText(actionToUserMessage(action, dataModel), undefined, surfaceActionPayloadOf(action, dataModel));
    },
    openUrl(url) {
      if (isHttpUrl(url)) openExternalUrl(url);
    },
    ...(rpc?.callAgentFunction !== undefined ? { callAgentFunction: rpc.callAgentFunction } : {}),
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
