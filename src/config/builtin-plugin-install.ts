import * as fs from 'fs';
import * as path from 'path';
import { userConfigDir } from './env';
import { builtinPluginsRoot } from './plugins';

/** 受管内置插件 id（随包分发但落用户全局目录：安装器/npm 首启播种，不再以 resources 路径为有效落点） */
const MANAGED_BUILTIN_PLUGIN_ID = 'sunshinex';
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
 * 把随包内置 sunshinex 插件播种到用户全局根 `~/.sunshinex/plugins/sunshinex`（安装包与 npm 首启同一入口）：
 * - 目标缺档或版本不同 → 整目录替换（先落临时目录再换位，避免半拷贝）；
 * - 安装包资源的种子源在成功落用户目录后移除（有效路径只留全局根；重装/升级由安装包重新放入种子源）；
 * - 失败静默返回（启动链不得因首启安装失败而中断），返回落点供调用面诊断。
 */
export function ensureGlobalBuiltinSunshinexPlugin(opts?: { sourceRoot?: string; userRoot?: string }): { ok: boolean; dir: string; action: 'installed' | 'unchanged' | 'missing' } {
  const sourceRoot = opts?.sourceRoot ?? builtinPluginsRoot();
  const source = path.join(sourceRoot, MANAGED_BUILTIN_PLUGIN_ID);
  const userRoot = opts?.userRoot ?? path.join(userConfigDir(), 'plugins');
  const target = path.join(userRoot, MANAGED_BUILTIN_PLUGIN_ID);
  const srcVer = pluginVersionOf(source);
  if (srcVer === undefined) return { ok: false, dir: target, action: 'missing' };
  const dstVer = pluginVersionOf(target);
  let tmp: string | undefined;
  try {
    let action: 'installed' | 'unchanged' = 'unchanged';
    if (dstVer !== srcVer) {
      fs.mkdirSync(userRoot, { recursive: true });
      tmp = `${target}.installing-${process.pid}-${Date.now()}`;
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.cpSync(source, tmp, { recursive: true });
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
    return { ok: true, dir: target, action };
  } catch {
    return { ok: false, dir: target, action: 'missing' };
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
