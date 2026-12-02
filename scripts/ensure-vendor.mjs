// cloudflared 内嵌件在位保障（反馈轮 2026-11-30「随安装包走,不下载」）：shell:dist 前置步——
// 仓根 vendor/cloudflared 四平台件逐个核对，缺失才从官方源钉版本下载（sha256 校验，darwin tgz
// 解出二进制）；全在位零网络直通。算法单点=scripts/lib/vendor-cloudflared.mjs（D120 批4 收敛,
// install 形=当前平台硬闸/其余平台尽力而为）。
// electron-builder.yml extraResources 据此目录落 resources/vendor/cloudflared——装机零下载。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureCloudflaredVendor } from './lib/vendor-cloudflared.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(ROOT, 'vendor', 'cloudflared');

const exposeModPath = path.join(ROOT, 'dist', 'serve', 'expose.js');
if (!fs.existsSync(exposeModPath)) {
  console.error('[vendor] dist/serve/expose.js 缺失——shell:dist 链内主仓 build 先行,不应至此');
  process.exit(1);
}
const exposeMod = await import(pathToFileURL(exposeModPath).href);
const mod = exposeMod.default ?? exposeMod;

const say = (m) => console.log(`[vendor] ${m}`);
const die = (m) => { console.error(`[vendor] ${m}`); process.exit(1); };

/** 当前平台→落位件名：本机部署链(win 安装包)只需当前平台件;其余平台尽力而为(下载失败 warn 不 die) */
const CURRENT = { win32: 'cloudflared-windows-amd64.exe', linux: 'cloudflared-linux-amd64',
  darwin: process.arch === 'arm64' ? 'cloudflared-darwin-arm64' : 'cloudflared-darwin-amd64' }[process.platform];

await ensureCloudflaredVendor({
  vendorDir: VENDOR,
  version: mod.CLOUDFLARED_VERSION,
  sha256Table: mod.CLOUDFLARED_SHA256,
  say,
  die,
  mode: 'install',
  currentPlatform: CURRENT,
});
