#!/usr/bin/env node
/**
 * 远程 server bundle 脚本(spec 2026-11-24 远程工作区 SSH §5):esbuild 把
 * src/serve/remote/server/main.ts 打成纯 JS 单文件 dist-remote/server.cjs
 * (--bundle --platform=node --format=cjs,零外部依赖——protocol.ts 一并打平),并产出同目录
 * remote-server.version 档 `{version, sha256, protocol}`——deployer(src/serve/remote/deployer.ts)
 * 以本档为「期望版本/期望 sha256」做远程比对与部署复核。
 * 裁定:
 * - 产物目录 dist-remote/ 不入 git(.gitignore 对齐 dist/ 惯例),但随 npm 包分发
 *   (package.json files 增列——files 面压过 gitignore,vendor/cloudflared 同款先例):daemon
 *   运行时(含 npm 装机形态)要靠本地这份 server.cjs 做部署上传,产物不入库只入包。
 * - version 取 package.json 的 version(与发版链 version:sync 同源),sha256 对 server.cjs 落盘
 *   字节计(deployer 远端读回复核同口径);protocol 恒 1(PROTOCOL_VERSION)。
 * - minify 关(百 KB 级可读产物,远端排障看得到栈);sourcemap 关(单文件分发面);banner 落
 *   生成标记防手改误解。esbuild 输出恒 \n 行尾,协议 JSON-lines 对 CRLF 零容忍,上传面安全。
 * - 零 shell 语法(node 直跑,跨平台);package.json scripts `bundle:remote` 挂 `build` 后置步。
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(repoRoot, 'dist-remote', 'server.cjs');
const versionFile = path.join(repoRoot, 'dist-remote', 'remote-server.version');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

fs.mkdirSync(path.dirname(outFile), { recursive: true });
await esbuild.build({
  entryPoints: [path.join(repoRoot, 'src', 'serve', 'remote', 'server', 'main.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  banner: {
    js: `/* sunshinex remote server bundle v${pkg.version} — 由 scripts/bundle-remote-server.mjs 生成,勿手改;协议 spec 2026-11-24 远程工作区 SSH §6 */\n`,
  },
  logLevel: 'warning',
});

const content = fs.readFileSync(outFile);
const sha256 = crypto.createHash('sha256').update(content).digest('hex');
const manifest = { version: pkg.version, sha256, protocol: 1 };
fs.writeFileSync(versionFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
process.stdout.write(`bundle:remote → ${path.relative(repoRoot, outFile)} (${content.length} bytes, sha256 ${sha256.slice(0, 12)}…, v${pkg.version}, protocol 1)\n`);
