import * as fs from 'fs';
import * as path from 'path';
import { loadAgentsDoc } from '../config';
import { ProjectContext } from '../types';
import { isRemoteRoot } from '../config/root-scheme';

interface Perceived {
  files: string[];
  dependencies: string[];
  project: ProjectContext | null;
  gitBranch: string | null;
}

/** 感知扫描跳过目录（单一事实源）：依赖/构建产物/包管理器 store/运行时数据/过程物料/长任务演示目标不入感知；与仓库 .gitignore 的目录条目由 perception.test.ts 绑定测试锚定——.gitignore 新增目录须同步此处，否则绑定测试红 */
/** 打包产物目录前缀(.gitignore shell/r* 通配同源:release/rel/r 临时打包目录全族) */
const SCAN_SKIP_PREFIXES = ['shell/r'];

export const SCAN_SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-remote', '.git', '.pnpm-store', '.npm-cache', '.data', '.data-test', '.sunshinex', '.zcode', '.cursor', '.codex', '.claude', '.agents', '.superpowers', '.longtask', '.corepack', '.corepack-home', '.worktrees', '.shots', '.audit', 'default', 'dist-gui', 'gui-dist', 'vendor', 'shell/out', 'shell/build', 'shell/release', 'shell/release-fresh', 'shell/release-u2', 'shell/release-*', 'shell/r*', 'shell/rel*', 'shell/release-v190200', 'shell/release-w194207', 'shell/release-x200910', 'shell/release-y213844', 'gui/sessions', 'eval-results', '.data-visual', '.data-visual2', 'plugins/browser-use/.playwright-mcp', '.playwright-mcp']);

/** 项目感知引擎：目录扫描 + 依赖解析 + AGENTS.md + Git 分支（降级不抛）。
 *  Task 8 远程降级(spec §7「显式降级」,报告同记):远程 root 的深扫描(readdirSync 递归/package.json
 *  /.git HEAD)全是本地 fs 面——对 `ssh://` 串是垃圾本地探测(spec §3 禁;现状核证:scanFiles 的
 *  readdirSync 产 ENOENT,selfcheck 直构即崩)。显式早退确定形状「远程无本地探测,按不存在处理」:
 *  files/deps/project/gitBranch 全空。远端真实感知(通道 stat/readdir 探 .git·package.json)归
 *  通道化演进,本任务不接(登记)。 */
export class PerceptionEngine {
  constructor(private root: string) {}

  scan(): Perceived {
    if (isRemoteRoot(this.root)) return { files: [], dependencies: [], project: null, gitBranch: null };
    return {
      files: this.scanFiles(),
      dependencies: this.readDeps(),
      project: loadAgentsDoc(this.root),
      gitBranch: this.readGitBranch(),
    };
  }

  private scanFiles(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (SCAN_SKIP_DIRS.has(e.name) || SCAN_SKIP_PREFIXES.some((p) => e.name.startsWith(p))) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else out.push(path.relative(this.root, full));
      }
    };
    walk(this.root);
    return out;
  }

  private readDeps(): string[] {
    try {
      const p = path.join(this.root, 'package.json');
      if (!fs.existsSync(p)) return [];
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      return Object.keys({ ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) });
    } catch {
      return []; // 依赖解析失败降级为「依赖未知」
    }
  }

  private readGitBranch(): string | null {
    try {
      const head = fs.readFileSync(path.join(this.root, '.git', 'HEAD'), 'utf8').trim();
      const m = /refs\/heads\/(.+)$/.exec(head);
      return m ? m[1] : head;
    } catch {
      return null;
    }
  }
}
