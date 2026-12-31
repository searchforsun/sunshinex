export const A2UI_PROTOCOL_VERSION = '1.0' as const;
export const A2UI_BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

export interface SurfaceErrorInfo {
  code: string;
  message: string;
  surfaceId?: string;
}

export interface SurfaceOrigin {
  sessionId?: string;
  viewScope?: string;
  entryKey: string;
  blockKey: string;
}

export interface A2uiActionEnvelope {
  version: '1.0';
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context?: Record<string, unknown>;
    userMessage?: string;
    catalogId?: string;
    metadata?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

export interface SurfaceDataModelPayload {
  surfaceId: string;
  dataModel: unknown;
}
