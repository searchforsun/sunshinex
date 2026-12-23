// npm/pnpm 安装后把内置插件（sunshinex / browser-use / computer-use）拷到用户全局插件根
// ~/.sunshinex/plugins/<id>（与运行时首启播种同语义；安装包由启动链的 ensureGlobalBuiltinPlugins 承担）
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const IDS = ['sunshinex', 'browser-use', 'computer-use'];
const MARKER = '.sunshinex-builtin';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = process.env.HOME && process.env.HOME !== '' ? process.env.HOME : os.homedir();
const configDir = process.env.SUNSHINEX_USER_CONFIG_DIR && process.env.SUNSHINEX_USER_CONFIG_DIR !== ''
  ? process.env.SUNSHINEX_USER_CONFIG_DIR
  : path.join(home, '.sunshinex');
const userRoot = path.join(configDir, 'plugins');
const versionOf = (dir) => {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
    return typeof raw.version === 'string' && raw.version !== '' ? raw.version : undefined;
  } catch {
    return undefined;
  }
};
for (const id of IDS) {
  const source = path.join(root, 'plugins', id);
  const srcVer = versionOf(source);
  if (srcVer === undefined) continue;
  const target = path.join(userRoot, id);
  const dstVer = versionOf(target);
  if (srcVer === dstVer && fs.existsSync(path.join(target, MARKER))) continue;
  try {
    fs.mkdirSync(userRoot, { recursive: true });
    const tmp = `${target}.installing-${process.pid}-${Date.now()}`;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.cpSync(source, tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, MARKER), `${id} ${srcVer}\n`, 'utf8');
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(tmp, target);
  } catch {
    /* 首启运行时播种兜底，安装脚本失败不阻断 npm install */
  }
}
