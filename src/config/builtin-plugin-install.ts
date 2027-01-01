import * as fs from 'fs';
import * as path from 'path';
import { randomUuid } from '../ids';
import { userConfigDir } from './env';
import { BUNDLED_PLUGIN_MARKER, builtinPluginsRoot } from './plugins';
export { BUNDLED_PLUGIN_MARKER };

/** 随包内置插件 id 清单：安装包/npm 首启播种到用户全局插件根（`~/.sunshinex/plugins/<id>`），
 *  安装包 resources 种子源落位后移除；三插件均为本地文件（含 MCP server 单文件束），整目录可搬 */
export const BUNDLED_PLUGIN_IDS = ['sunshinex', 'browser-use', 'computer-use'] as const;

const PACKAGED_RESOURCE_PLUGINS = /[\\/]resources[\\/]plugins$/i;

function pluginVersionOf(dir: string): string | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')) as { version?: unknown };
    return typeof raw.version === 'string' && raw.version !== '' ? raw.version : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 把随包内置插件（sunshinex / browser-use / computer-use）播种到用户全局根
 * `~/.sunshinex/plugins/<id>`（安装包与 npm 首启同一入口）：
 * - 目标缺档、版本不同或缺受管标记 → 整目录替换（先落临时目录再换位，避免半拷贝）；
 * - 安装包资源的种子源在成功落用户目录后移除（有效路径只留全局根；重装/升级由安装包重新放入种子源）；
 * - 失败静默返回（启动链不得因首启安装失败而中断）。
 */
export function ensureGlobalBuiltinPlugins(opts?: { sourceRoot?: string; userRoot?: string }): Array<{ id: string; ok: boolean; dir: string; action: 'installed' | 'unchanged' | 'missing' }> {
  const sourceRoot = opts?.sourceRoot ?? builtinPluginsRoot();
  const userRoot = opts?.userRoot ?? path.join(userConfigDir(), 'plugins');
  const results: Array<{ id: string; ok: boolean; dir: string; action: 'installed' | 'unchanged' | 'missing' }> = [];
  for (const id of BUNDLED_PLUGIN_IDS) {
    const source = path.join(sourceRoot, id);
    const target = path.join(userRoot, id);
    const srcVer = pluginVersionOf(source);
    if (srcVer === undefined) {
      results.push({ id, ok: false, dir: target, action: 'missing' });
      continue;
    }
    const dstVer = pluginVersionOf(target);
    const hasMarker = fs.existsSync(path.join(target, BUNDLED_PLUGIN_MARKER));
    let tmp: string | undefined;
    try {
      let action: 'installed' | 'unchanged' = 'unchanged';
      if (dstVer !== srcVer || !hasMarker) {
        fs.mkdirSync(userRoot, { recursive: true });
        tmp = `${target}.installing-${randomUuid()}`;
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.cpSync(source, tmp, { recursive: true });
        fs.writeFileSync(path.join(tmp, BUNDLED_PLUGIN_MARKER), `${id} ${srcVer}\n`, 'utf8');
        fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(tmp, target);
        tmp = undefined;
        action = 'installed';
      }
      // 打包态：种子源从 resources/plugins 退场（成功落用户目录后）；dev 仓内 plugins/ 保持不动
      if (PACKAGED_RESOURCE_PLUGINS.test(sourceRoot)) {
        try {
          fs.rmSync(source, { recursive: true, force: true });
        } catch {
          /* 安装目录只读等场景保留源不影响用户目录生效 */
        }
      }
      results.push({ id, ok: true, dir: target, action });
    } catch {
      results.push({ id, ok: false, dir: target, action: 'missing' });
    } finally {
      if (tmp !== undefined) {
        try {
          fs.rmSync(tmp, { recursive: true, force: true });
        } catch {
          /* 临时目录清理失败不阻断 */
        }
      }
    }
  }
  return results;
}
