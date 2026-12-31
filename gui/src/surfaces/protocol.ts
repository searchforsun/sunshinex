import type { SurfaceActionPayload } from '../../../src/types';

export type { SurfaceActionPayload };
export const A2UI_PROTOCOL_VERSION = '1.0' as const;
export const A2UI_BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
export const A2UI_SUNSHINE_CATALOG_ID = 'urn:sunshinex:catalog:sunshinex:v1';
export const A2UI_SUPPORTED_CATALOG_IDS = [A2UI_BASIC_CATALOG_ID, A2UI_SUNSHINE_CATALOG_ID] as const;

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

export type A2uiActionEnvelope = SurfaceActionPayload;

export interface SurfaceDataModelPayload {
  surfaceId: string;
  dataModel: unknown;
}
