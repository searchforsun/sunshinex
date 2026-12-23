// npm/pnpm 安装后把内置 sunshinex 技能包装到用户全局插件根 ~/.sunshinex/plugins/sunshinex
// （与运行时首启播种同语义；安装包由应用启动链的 ensureGlobalBuiltinSunshinexPlugin 承担）
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'plugins', 'sunshinex');
if (!fs.existsSync(path.join(source, 'plugin.json'))) process.exit(0);
const home = process.env.HOME && process.env.HOME !== '' ? process.env.HOME : os.homedir();
const configDir = process.env.SUNSHINEX_USER_CONFIG_DIR && process.env.SUNSHINEX_USER_CONFIG_DIR !== ''
  ? process.env.SUNSHINEX_USER_CONFIG_DIR
  : path.join(home, '.sunshinex');
const userRoot = path.join(configDir, 'plugins');
const target = path.join(userRoot, 'sunshinex');
const versionOf = (dir) => {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
    return typeof raw.version === 'string' && raw.version !== '' ? raw.version : undefined;
  } catch {
    return undefined;
  }
};
const srcVer = versionOf(source);
const dstVer = versionOf(target);
if (srcVer === undefined || srcVer === dstVer) process.exit(0);
try {
  fs.mkdirSync(userRoot, { recursive: true });
  const tmp = `${target}.installing-${process.pid}-${Date.now()}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.cpSync(source, tmp, { recursive: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(tmp, target);
} catch {
  /* 首启运行时播种兜底，安装脚本失败不阻断 npm install */
}
