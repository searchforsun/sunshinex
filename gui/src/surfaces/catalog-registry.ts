import type { Catalog, ComponentApi, FunctionImplementation } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_BASIC_COMPONENTS, SUNSHINE_BASIC_FUNCTIONS } from './catalog/basic';
import { SUNSHINE_CATALOG_COMPONENTS, createSunshinexCatalog } from './catalog/sunshinex';

export function createSunshinexBasicCatalog(): Catalog<ComponentApi, FunctionImplementation> {
  const catalog = basicCatalog.withEntries(SUNSHINE_BASIC_COMPONENTS as never, SUNSHINE_BASIC_FUNCTIONS) as unknown as Catalog<ComponentApi, FunctionImplementation>;
  return catalog;
}

export const sunshinexBasicCatalog = createSunshinexBasicCatalog();
/** Basic Catalog + Sunshinex 领域组件（Chart/Table）的超集 catalog；模型可用它作 surface 默认 catalog 一次覆盖全部组件。 */
export const sunshinexCatalog = createSunshinexCatalog();
export const SURFACE_CATALOGS = [sunshinexBasicCatalog, sunshinexCatalog] as const;
export { SUNSHINE_CATALOG_COMPONENTS };
export function supportedCatalogIds(): readonly string[] {
  return SURFACE_CATALOGS.map((c) => c.id);
}
