import { Catalog, type ComponentApi, type FunctionImplementation } from '@a2ui/web_core';
import { basicImpl } from '../basic/helpers';
import { SUNSHINE_BASIC_COMPONENTS, SUNSHINE_BASIC_FUNCTIONS } from '../basic';
import { A2UI_SUNSHINE_CATALOG_ID } from '../../protocol';
import catalogDocument from './catalog.json';
import { ChartView, TableView } from './views';

/** 自定义 catalog 的 schema 唯一事实源 = catalog.json（A2UI v1.0 JSON Schema 文档）；视图经标准 API 绑定。 */
const schemaCatalog = Catalog.fromJson(catalogDocument as Record<string, unknown>, '1.0', A2UI_SUNSHINE_CATALOG_ID);
const chartApi = schemaCatalog.components.get('Chart');
const tableApi = schemaCatalog.components.get('Table');
if (chartApi === undefined || tableApi === undefined) {
  throw new Error('Sunshinex catalog schema is missing Chart or Table');
}

/** Sunshinex 领域组件（Basic Catalog 之外的扩展面）。 */
export const SUNSHINE_CATALOG_COMPONENTS = [
  basicImpl(chartApi as ComponentApi, ChartView),
  basicImpl(tableApi as ComponentApi, TableView),
];

export function createSunshinexCatalog(): Catalog<ComponentApi, FunctionImplementation> {
  return new Catalog<ComponentApi, FunctionImplementation>(
    A2UI_SUNSHINE_CATALOG_ID,
    '1.0',
    [...(SUNSHINE_BASIC_COMPONENTS as unknown as ComponentApi[]), ...(SUNSHINE_CATALOG_COMPONENTS as unknown as ComponentApi[])],
    SUNSHINE_BASIC_FUNCTIONS,
    {
      schemaUri: 'https://json-schema.org/draft/2020-12/schema',
      schemaId: A2UI_SUNSHINE_CATALOG_ID,
      title: 'Sunshinex Catalog',
      description: 'A2UI Basic Catalog plus Sunshinex domain components (Chart, Table).',
      instructions: 'Use this catalog for surfaces that need the Sunshinex Chart or Table components. Chart supports line and bar series bound to data-model arrays; Table renders columns and rows from bound data.',
      commonTypesUri: 'common_types.json',
    },
  );
}
