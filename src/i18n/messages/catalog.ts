import { defineMessages } from '../define';

/**
 * catalog 读写守卫域（P4c 批G）：catalog/*.ts 写面 CatalogWriteError（INVALID/COMMENTS）与
 * readJsoncDoc 宽容读 warnings 的用户可见文案。输出通道=CLI 错误行/错误信封与 daemon HTTP 409
 * error 信封（sendCatalogWriteError 单点）及列举面 warnings 字段——显示面零写链。
 * 值逐字自 src/catalog/{providers,permissions,io}.ts 迁入；{file}/{label}/{list} 等为原模板插值参数化。
 */
export const catalogMessages = defineMessages({
  'catalog.permissions.emptyValue': {
    params: { list: 'string' },
    surface: 'error',
    context: 'Catalog permissions write guard: the given value is empty; list is the permissions list key (deny/allow/additionalDirs/additionalHosts)',
  },
  'catalog.permissions.ruleNotFound': {
    params: { list: 'string', rule: 'string' },
    surface: 'error',
    context: 'Catalog permissions remove guard: the rule is not present in the list; list is the permissions list key, rule is the requested value',
  },
  'catalog.providers.baseUrlEmpty': {
    params: { label: 'string' },
    surface: 'error',
    context: 'Providers catalog write guard: baseUrl is empty after trim; label is the provider name',
  },
  'catalog.providers.modelEntryEmpty': {
    params: { label: 'string' },
    surface: 'error',
    context: 'Providers catalog write guard: a models entry has an empty model field; label is the provider name',
  },
  'catalog.providers.modelNameEmpty': {
    params: {},
    surface: 'error',
    context: 'Providers catalog write guard (model add/remove/move): the model name positional argument is empty',
  },
  'catalog.providers.nameEmpty': {
    params: {},
    surface: 'error',
    context: 'Providers catalog write guard: the provider name argument is empty after trim',
  },
  'catalog.providers.patchNameEmpty': {
    params: {},
    surface: 'error',
    context: 'Providers catalog write guard: patch.name is present but empty after trim',
  },
  'catalog.read.parseFailed': {
    params: { detail: 'string', file: 'string' },
    surface: 'notice',
    context: 'Catalog tolerant read warning: the file is malformed JSON and is treated as an empty doc; detail is the parser error message',
  },
  'catalog.read.rootNotObject': {
    params: { file: 'string' },
    surface: 'notice',
    context: 'Catalog tolerant read warning: the file root is not a JSON object and is treated as an empty doc',
  },
  'catalog.write.commentsRejected': {
    params: { file: 'string' },
    surface: 'error',
    context: 'Catalog write guard (COMMENTS): a structured write would destroy JSONC comments; the user is redirected to the raw editor',
  },
  'catalog.write.requiresProjectRoot': {
    params: { resource: 'string' },
    surface: 'error',
    context: 'Catalog project-scope write guard: the project root (--root) is missing; resource names the resource face',
  },
});
