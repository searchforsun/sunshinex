import type { Catalog, ComponentApi, FunctionImplementation } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_BASIC_COMPONENTS, SUNSHINE_BASIC_FUNCTIONS } from './catalog/basic';

export function createSunshinexBasicCatalog(): Catalog<ComponentApi, FunctionImplementation> {
  const catalog = basicCatalog.withEntries(SUNSHINE_BASIC_COMPONENTS as never, SUNSHINE_BASIC_FUNCTIONS) as unknown as Catalog<ComponentApi, FunctionImplementation>;
  return catalog;
}

export const sunshinexBasicCatalog = createSunshinexBasicCatalog();
export const SURFACE_CATALOGS = [sunshinexBasicCatalog] as const;
export function supportedCatalogIds(): readonly string[] {
  return SURFACE_CATALOGS.map((c) => c.id);
}
