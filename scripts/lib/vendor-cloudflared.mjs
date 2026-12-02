/**
 * cloudflared vendor 四件保障单点（D120 批4：ensure-vendor.mjs 与 release.mjs vendor 段同一算法
 * 两份实现收敛——下载通道此前已漂移（curl 无统一重试 vs 原生 fetch+TRANSIENT 瞬断 3 次退避），
 * 钉表读取/下载/验 hash/tgz 解包落位/收尾复验一处承载，行为差异经 mode 注入）：
 * - install（shell:dist 部署链）：当前平台件失败 die、其余平台 warn 略过（尽力而为）；收尾只验
 *   当前平台件在位。
 * - release（发版链）：任一件失败即 die；收尾全量复验——win/linux 验 vendor 内原件 hash，
 *   darwin 验本次下载的 tgz 源件 hash（已在位跳过下载的 darwin 件无源件可验，信任链在其
 *   首次入包时已闭合）。
 * 钉表单源=dist/serve/expose.js 的 CLOUDFLARED_VERSION/CLOUDFLARED_SHA256（调用方读入传入，
 * 本模块不触 dist）。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const TRANSIENT = /ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|EPIPE|UND_ERR_(HEADERS_TIMEOUT|BODY_TIMEOUT|CONNECT_TIMEOUT|SOCKET)|socket hang up/i;

const sha256Of = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** 官方 release 直下（Node 内置 fetch；TRANSIENT 瞬断族重试 3 次 5s/15s 退避）——失败 throw，
 *  容错口径由调用侧 mode 决定（install 非当前平台 warn 略/release 恒 die） */
async function downloadAsset(url, file, say) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return;
    } catch (e) {
      const cause = e?.cause?.code || e?.cause?.message || e?.message || String(e);
      if (attempt >= 3 || !TRANSIENT.test(cause)) throw new Error(`下载 ${url} 失败：${cause}`);
      const wait = attempt === 1 ? 5_000 : 15_000;
      say(`网络瞬断 ${cause}，${wait / 1000}s 后重试 ${attempt}/3`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** 目标件（vendor 落位名）→ 官方 release asset 名；darwin 从 tgz 解出裸二进制后落位（命名去 .tgz） */
const ASSETS = [
  { name: 'cloudflared-windows-amd64.exe', tgz: '' },
  { name: 'cloudflared-linux-amd64', tgz: '' },
  { name: 'cloudflared-darwin-amd64', tgz: 'cloudflared-darwin-amd64.tgz' },
  { name: 'cloudflared-darwin-arm64', tgz: 'cloudflared-darwin-arm64.tgz' },
];

export async function ensureCloudflaredVendor({ vendorDir, version, sha256Table, say, die, mode, currentPlatform = '' }) {
  fs.mkdirSync(vendorDir, { recursive: true });
  const dl = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sx-vendor-'));
  const downloaded = new Set(); // 本次运行实际下载的 asset（release 收尾复验 darwin tgz 源件用）
  for (const a of ASSETS) {
    const dest = path.join(vendorDir, a.name);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { say(`已在位，跳过下载：${a.name}`); continue; }
    const asset = a.tgz || a.name;
    if (!sha256Table[asset]) die(`钉表缺条目：${asset}（src/serve/expose.ts CLOUDFLARED_SHA256）——拒绝放行未校验件`);
    const src = path.join(dl, asset);
    say(`缺失，下载官方 release：${asset}@${version}`);
    try {
      fs.rmSync(dest, { force: true });
      await downloadAsset(`https://github.com/cloudflare/cloudflared/releases/download/${version}/${asset}`, src, say);
    } catch (e) {
      if (mode === 'release' || a.name === currentPlatform) die(e instanceof Error ? e.message : String(e));
      say(`warn：${a.name} 下载失败（非当前平台，略）——${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const got = sha256Of(src);
    // 容错口径与下载失败路径（上 catch）同规：release/当前平台=硬闸 die；install 非当前平台=warn 略
    // （2026-12-02 实测：GitHub release 资产断流时 darwin 件解压/验 hash 失败曾把 win 部署链整条 die 死）
    const fatal = (msg) => {
      if (mode === 'release' || a.name === currentPlatform) die(msg);
      say(`warn：${a.name} 非当前平台校验/解压失败（略）——${msg}`);
    };
    if (got !== sha256Table[asset].toLowerCase()) { fatal(`sha256 不符：${asset}（期望 ${sha256Table[asset]}，实得 ${got}）`); continue; }
    downloaded.add(asset);
    if (a.tgz) {
      // tgz 顶层即单二进制 cloudflared——解出后改名落位（运行时不复解，信任链=tgz hash 此处单次闭合）
      const ex = path.join(dl, `extract-${a.name}`);
      fs.mkdirSync(ex, { recursive: true });
      const tar = spawnSync('tar', ['-xzf', src, '-C', ex], { stdio: 'inherit' });
      if (tar.status !== 0) { fatal(`tgz 解压失败：${asset}`); continue; }
      const bin = path.join(ex, 'cloudflared');
      if (!fs.existsSync(bin)) { fatal(`tgz 解压后未找到 cloudflared 二进制：${asset}`); continue; }
      fs.copyFileSync(bin, dest);
    } else {
      fs.copyFileSync(src, dest);
    }
    say(`就位：${a.name}`);
  }
  if (mode === 'release') {
    // 收尾全量复验（发版硬闸）：win/linux 验 vendor 内原件；darwin 验本次下载的 tgz 源件
    for (const a of ASSETS) {
      if (a.tgz) {
        if (!downloaded.has(a.tgz)) continue; // 已在位跳过下载的 darwin 件：无 tgz 源件可验，信任链在首次入包时闭合
        if (sha256Of(path.join(dl, a.tgz)) !== sha256Table[a.tgz].toLowerCase()) die(`vendor 复验 sha256 不符（tgz 源件）：${a.tgz}`);
      } else if (sha256Of(path.join(vendorDir, a.name)) !== sha256Table[a.name].toLowerCase()) {
        die(`vendor 复验 sha256 不符：${a.name}（发版包搬运/解压损坏）`);
      }
    }
  } else {
    // 收尾复验（install）：当前平台件必在位（fail 部署链）；其余尽力而为
    if (currentPlatform !== '') {
      const out = path.join(vendorDir, currentPlatform);
      if (!fs.existsSync(out) || fs.statSync(out).size === 0) die(`当前平台件缺失：${currentPlatform}`);
    }
  }
  say(`vendor 就绪 @ ${version}（${vendorDir}）`);
}
