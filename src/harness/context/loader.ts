import * as fs from 'fs';
import * as path from 'path';
import { ContextItem, ToolBackend } from '../../types';
import { userConfigDir } from '../../config/env';
import { writeJsonAtomic } from '../../catalog/io';
import { isRemoteRoot, remoteRootPathStrict } from '../../config/root-scheme';

/**
 * 分层指令装载(SUNSHINE.md 全局→项目两层,@import 递归 4 层)。
 * Task 8 远程降级面(spec 2026-11-24 远程工作区 SSH §7):
 * - **项目层通道化**:远程 root 的 `<root>/SUNSHINE.md` 是**远端机**文件,本地 fs/`path.join` 对
 *   `ssh://` 串全是垃圾语义(spec §3 禁本地 path API)——项目层读统一经 `readFileText` 缝:本地=
 *   缺省 fs 同步读(行为逐字节不变),远程=「warmRemote 预取缓存」回放。全局层恒 daemon 本地档
 *   (~/.sunshinex/SUNSHINE.md),不经通道。
 * - **同步面裁定(报告同记)**:装配链 createSessionIn→new SessionRuntime→assemble→new Harness→
 *   new ContextManager **全同步**,SFTP 天生异步装不进构造期——预取只能落在异步点。生产接线在
 *   Harness 把 warmRemote 合成进 mcpReady(每 run 入口恒 await,harness/index.ts 头注同记):
 *   首轮 run 前预热一次+快照重建,此后冻结语义与本地构造期读盘同构;attach 回种过的快照不再重建
 *   (ContextManager.snapshotRestored 门,漂移基线随回种档走=本地同款语义)。
 * - 远程 @import 展开同经通道(预热期递归读,深度≤4 与本地同规);缺档静默跳过(本地同形)。
 */

/** 全局约定文件路径：<目录>/SUNSHINE.md——目录缺省 ~/.sunshinex，SUNSHINEX_GLOBAL_SUNSHINE（语义键 globalSunshine）
 *  覆盖目录（2026-11-07 用户裁定改目录口径，与其它路径设置同形、文件名恒定；对标 ~/.claude/CLAUDE.md）。
 *  导出供 serve 面（设置页「全局规范」GET/PUT）单点取径——路径口径全库只此一处 */
export function globalSunshinePath(): string {
  const override = (process.env.SUNSHINEX_GLOBAL_SUNSHINE ?? '').trim();
  return path.join(override.length > 0 ? override : userConfigDir(), 'SUNSHINE.md');
}

/** 全局层原文（独立函数面：serve GET 复用，与 ContextLoader 实例解耦；不存在/不可读 → null） */
export function readGlobalSunshineText(file: string = globalSunshinePath()): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** 全局规范写回（2026-11-05 设置页「全局规范」PUT）：原子写（同目录 tmp+rename），目录缺省即建 */
export function writeGlobalSunshine(content: string, file: string = globalSunshinePath()): void {
  writeJsonAtomic(file, content);
}

/** 项目层 SUNSHINE.md 路径单点:本地=path.join 既有形态(逐字节不变);远程=远端 path 段 POSIX
 *  字符串拼接(禁 path.join——会把 `ssh://host/…` 解成本地相对路径产杂交串,resolveProjectPath
 *  同款纪律,spec §3)。~ 不展开/非 '/' 开头归一化中文错误(remoteRootPathStrict 严格形态) */
export function projectSunshinePath(root: string): string {
  if (isRemoteRoot(root)) return `${remoteRootPathStrict(root).replace(/\/+$/, '')}/SUNSHINE.md`;
  return path.join(root, 'SUNSHINE.md');
}

/** 本地缺省读缝:try fs.readFileSync utf8 / 失败 null——与旧 readSunshinex 缺档 null 语义逐字节一致 */
function readLocalFile(p: string): string | null {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

/** 分层指令加载：全局 ~/.sunshinex/SUNSHINE.md → 项目 SUNSHINE.md（全局在前、项目更近模型注意力）；均支持 @path import 展开（递归 4 层） */
export class ContextLoader {
  /** 远程形态缓存(warmRemote 预取产物):远端路径串→原文;undefined=未预热(远程读恒 null),
   *  null 键不落——预热「读过但缺档」以 missing 集登记,防重复通道读 */
  private readonly remoteCache = new Map<string, string>();
  /** 远程判界基准(spec §3 同款):`ssh://` root 的远端 path 段;本地形态 undefined */
  private readonly remoteBase: string | undefined;
  /** 预热幂等阀:同一 loader 实例只走一次通道(后续 run 入口合成的 warm 调用零开销直通) */
  private warmed = false;

  constructor(
    private root: string,
    private globalFile: string = globalSunshinePath(),
    /** 读缝注入(Task 8):缺省本地 fs 读(既有调用方零改动);远程形态项目层由 warmRemote 缓存承接,
     *  本缝仅服务本地层(全局层与本地项目层)。签名 `(p) => string | null`——缺档 null 语义不变 */
    private read: (p: string) => string | null = readLocalFile,
  ) {
    this.remoteBase = isRemoteRoot(root) ? remoteRootPathStrict(root).replace(/\/+$/, '') : undefined;
  }

  load(): ContextItem[] {
    const items: ContextItem[] = [];
    if (fs.existsSync(this.globalFile)) this.collectLocal(this.globalFile, items, 0);
    const p = projectSunshinePath(this.root);
    if (this.projectText(p) !== null) this.collectProject(p, items, 0);
    return items;
  }

  /** SUNSHINE.md 原始文本（漂移检测基线与比对用；不存在或不可读返回 null——检测须永不因文件缺失而抛）
   *  远程形态回放预热缓存(未预热/缺档 null 同语义) */
  readSunshinex(): string | null {
    return this.projectText(projectSunshinePath(this.root));
  }

  /** 全局层原始文本（漂移检测基线与比对用，语义同 readSunshinex）——委托独立函数面(serve GET 同口径) */
  readGlobalSunshine(): string | null {
    return readGlobalSunshineText(this.globalFile);
  }

  /** 远程 SUNSHINE.md 通道预热(spec §7 通道化,头注裁定):backend.readFile 根档+@import 递归档
   *  (深度≤4 本地同规)逐次读入缓存。返回是否有任何档读到(缺档 false=装配照常零条目)。
   *  本地形态 no-op(装配链不经此,守门只为误用防御);已预热幂等直通 false(零二次通道读) */
  async warmRemote(backend: ToolBackend): Promise<boolean> {
    if (this.remoteBase === undefined || this.warmed) return false;
    this.warmed = true;
    const readViaChannel = async (p: string): Promise<string | null> => {
      if (this.remoteCache.has(p)) return this.remoteCache.get(p)!;
      let text: string | null;
      try {
        text = await backend.readFile(p);
      } catch {
        text = null; // 缺档/权限:null 同本地缺档语义(import 缺档静默跳过)
      }
      if (text !== null) this.remoteCache.set(p, text);
      return text;
    };
    const rootPath = projectSunshinePath(this.root);
    const rootText = await readViaChannel(rootPath);
    if (rootText === null) return false;
    // @import 递归预热(BFS,深度≤4 与本地 collect 同规):import 行格式与 collect 同一正则,
    // 目标相对**所在档**目录解析(本地 path.resolve 同语义,POSIX 字符串拼接)
    let frontier: Array<{ file: string; text: string }> = [{ file: rootPath, text: rootText }];
    for (let depth = 0; depth < 4 && frontier.length > 0; depth += 1) {
      const next: Array<{ file: string; text: string }> = [];
      for (const cur of frontier) {
        for (const line of cur.text.split(/\r?\n/)) {
          const m = /^@([\w./-]+\.md)$/.exec(line.trim());
          if (!m) continue;
          const cut = cur.file.lastIndexOf('/');
          const target = `${cut > 0 ? cur.file.slice(0, cut) : ''}/${m[1]}`;
          const t = await readViaChannel(target);
          if (t !== null) next.push({ file: target, text: t });
        }
      }
      frontier = next;
    }
    return true;
  }

  /** 项目层读缝:远程=预热缓存回放(缺=null);本地=注入读缝(缺省 fs,缺档 null) */
  private projectText(p: string): string | null {
    if (this.remoteBase !== undefined) return this.remoteCache.get(p) ?? null;
    return this.read(p);
  }

  /** 全局层绝对路径（漂移说明 read 指针用） */
  get globalPath(): string {
    return this.globalFile;
  }

  /** 本地层展开(全局档恒 daemon 本地,既有读法逐字节不变) */
  private collectLocal(file: string, items: ContextItem[], depth: number): void {
    this.collect(file, items, depth, (p) => this.read(p), (f, rel) => path.resolve(path.dirname(f), rel));
  }

  /** 项目层展开:本地走注入读缝+path.resolve;远程走预热缓存+POSIX 拼接(禁本地 path API,spec §3;
   *  import 含 `..` 不折叠——通道回放按串查缓存,缺档静默跳过,登记演进) */
  private collectProject(file: string, items: ContextItem[], depth: number): void {
    if (this.remoteBase !== undefined) {
      this.collect(file, items, depth, (p) => this.projectText(p), (f, rel) => {
        const cut = f.lastIndexOf('/');
        return `${cut > 0 ? f.slice(0, cut) : ''}/${rel}`;
      });
      return;
    }
    this.collect(file, items, depth, (p) => this.read(p), (f, rel) => path.resolve(path.dirname(f), rel));
  }

  private collect(file: string, items: ContextItem[], depth: number, text: (p: string) => string | null, resolveImport: (file: string, rel: string) => string): void {
    if (depth > 4) return;
    const raw = text(file);
    if (raw === null) return;
    for (const line of raw.split(/\r?\n/)) {
      const m = /^@([\w./-]+\.md)$/.exec(line.trim());
      if (m) {
        const target = resolveImport(file, m[1]);
        if (text(target) !== null) this.collect(target, items, depth + 1, text, resolveImport);
        continue;
      }
      if (line.trim().length > 0) items.push({ kind: 'instruction', content: line });
    }
  }
}

/** SUNSHINE.md「Compact Instructions」区提取（规格 E 项，对标 CLAUDE.md 同名区）：
 *  识别 `## Compact Instructions` / `## 压缩指令` 标题，区体在下个二级标题或文件尾终止；
 *  无区或区体为空返回 null——压缩摘要 prompt 无区时与现形态逐字节一致。 */
export function extractCompactInstructions(md: string): string | null {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+(Compact Instructions|压缩指令)\s*$/.test(l.trim()));
  if (start < 0) return null;
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i].trim())) break;
    body.push(lines[i]);
  }
  const text = body.join('\n').trim();
  return text.length > 0 ? text : null;
}
