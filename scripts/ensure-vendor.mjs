// cloudflared 内嵌件在位保障（反馈轮 2026-11-30「随安装包走,不下载」）：shell:dist 前置步——
// 仓根 vendor/cloudflared 四平台件逐个核对，缺失才从官方源钉版本下载（sha256 校验，darwin tgz
// 解出二进制）；全在位零网络直通。钉表单源=dist/serve/expose.js（CJS interop,release.mjs 同款）。
// electron-builder.yml extraResources 据此目录落 resources/vendor/cloudflared——装机零下载。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(ROOT, 'vendor', 'cloudflared');
const DL = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'vendor-dl-'));

const exposeModPath = path.join(ROOT, 'dist', 'serve', 'expose.js');
if (!fs.existsSync(exposeModPath)) {
  console.error('[vendor] dist/serve/expose.js 缺失——shell:dist 链内主仓 build 先行,不应至此');
  process.exit(1);
}
const exposeMod = await import(pathToFileURL(exposeModPath).href);
const mod = exposeMod.default ?? exposeMod;
const VERSION = mod.CLOUDFLARED_VERSION;
const CF_SHA256 = mod.CLOUDFLARED_SHA256;
const BASE = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}`;

/** 目标件（打包落位名）→ 下载 asset 名；darwin 从 tgz 解出后改名落位 */
const TARGETS = [
  { out: 'cloudflared-windows-amd64.exe', asset: 'cloudflared-windows-amd64.exe' },
  { out: 'cloudflared-linux-amd64', asset: 'cloudflared-linux-amd64' },
  { out: 'cloudflared-darwin-amd64', asset: 'cloudflared-darwin-amd64.tgz' },
  { out: 'cloudflared-darwin-arm64', asset: 'cloudflared-darwin-arm64.tgz' },
];

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const say = (m) => console.log(`[vendor] ${m}`);
const die = (m) => { console.error(`[vendor] ${m}`); process.exit(1); };

fs.mkdirSync(VENDOR, { recursive: true });

/** 当前平台→落位件名：本机部署链(win 安装包)只需当前平台件;其余平台尽力而为(下载失败 warn 不 die) */
const CURRENT = { win32: 'cloudflared-windows-amd64.exe', linux: 'cloudflared-linux-amd64',
  darwin: process.arch === 'arm64' ? 'cloudflared-darwin-arm64' : 'cloudflared-darwin-amd64' }[process.platform];

for (const t of TARGETS) {
  const out = path.join(VENDOR, t.out);
  if (fs.existsSync(out) && fs.statSync(out).size > 0) continue; // 在位:跳过(增量)
  const asset = t.asset;
  if (!CF_SHA256[asset]) die(`钉表缺条目:${asset}`);
  const src = path.join(DL, asset);
  say(`下载 ${asset}@${VERSION}`);
  try {
    fs.rmSync(out, { force: true });
    execFileSync('curl', ['-fSL', '--retry', '2', '-o', src, `${BASE}/${asset}`], { stdio: 'pipe' });
    const got = sha256(src);
    if (got !== CF_SHA256[asset]) die(`sha256 不符:${asset} 期望 ${CF_SHA256[asset]} 实得 ${got}`);
    if (asset.endsWith('.tgz')) {
      // tgz 顶层即单二进制 cloudflared——解出后改名落位(运行时不复解,信任链=tgz hash 此处单次闭合)
      execFileSync('tar', ['-xzf', src, '-C', DL], { stdio: 'inherit' });
      const bin = path.join(DL, 'cloudflared');
      if (!fs.existsSync(bin)) die('tgz 解压后未找到 cloudflared 二进制');
      fs.copyFileSync(bin, out);
    } else {
      fs.copyFileSync(src, out);
    }
  } catch (e) {
    if (t.out === CURRENT) die(`当前平台件下载失败:${e instanceof Error ? e.message : String(e)}`);
    say(`warn: ${t.out} 下载失败(非当前平台,略)`);
  }
}

// 收尾复验:当前平台件必在位(fail 发版);其余尽力而为
{
  const out = path.join(VENDOR, CURRENT);
  if (!fs.existsSync(out) || fs.statSync(out).size === 0) die(`当前平台件缺失:${CURRENT}`);
}
say(`vendor 在位(当前平台 ${CURRENT}) ${VENDOR}`);
