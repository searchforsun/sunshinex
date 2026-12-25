import { describe, expect, it } from 'vitest';
// 真 manifest 直接导入(vite 原生 JSON 装载,相对模块文件解析——跨包读取仅测试面,生产零依赖)
import manifest from '../../../../plugins/computer-use/plugin.json';
import { COMPUTER_USE_PREFIX, COMPUTER_USE_SERVER } from './computer-use-contract';

/** computer-use 契约镜像 × 真 manifest 对拍:插件 id 变更不更新前缀常量即测红(工具行专属图标不再静默失明) */
describe('computer-use-contract × plugin.json 镜像对拍', () => {
  it('server 名 = manifest id;前缀由 server 名派生', () => {
    expect(COMPUTER_USE_SERVER).toBe((manifest as { id: string }).id);
    expect(COMPUTER_USE_PREFIX).toBe(`mcp__${(manifest as { id: string }).id}__`);
  });
});
