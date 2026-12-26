import type { MessageDefinition, ParamType, Surface } from './types';

const SURFACES: readonly Surface[] = ['label', 'description', 'button', 'error', 'notice', 'cli', 'tui', 'shell'];
const PARAM_TYPES: readonly ParamType[] = ['string', 'number'];

/**
 * 定义消息元数据并做定义期校验；返回原对象保留字面量 key/params 类型，
 * 供 MessageKey 联合与 msg(key, params) 参数类型推导（测试/构建期失败口径）。
 */
export function defineMessages<const T extends Readonly<Record<string, MessageDefinition>>>(defs: T): T {
  for (const [key, def] of Object.entries(defs)) {
    // key 语法：≥3 段点分标识符，每段小写字母开头、段内允许驼峰与连字子段（settings.agent.crossSessionMemory、
    // settings.nav.external-agents——连字子段镜像 settings-groups 等 id 方言，子段间单连字、无首尾连字）；
    // 扫描/校验面（后续任务的调用点扫描 KEY_RE）须与本语法同源
    if (!/^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)*){2,}$/.test(key)) throw new Error(`invalid message key: ${key}`);
    if (!SURFACES.includes(def.surface)) throw new Error(`invalid surface for ${key}: ${String(def.surface)}`);
    if (typeof def.context !== 'string' || def.context.trim() === '') throw new Error(`missing context for ${key}`);
    for (const [param, type] of Object.entries(def.params)) {
      if (!PARAM_TYPES.includes(type)) throw new Error(`invalid param type for ${key}.${param}: ${String(type)}`);
    }
    if (def.plural === true) {
      const numbers = Object.entries(def.params)
        .filter(([, type]) => type === 'number')
        .map(([name]) => name);
      if (numbers.length === 0) throw new Error(`plural message ${key} requires a number param`);
      if (def.pluralParam !== undefined && !numbers.includes(def.pluralParam)) {
        throw new Error(`pluralParam ${def.pluralParam} is not a number param of ${key}`);
      }
    }
  }
  return defs;
}
