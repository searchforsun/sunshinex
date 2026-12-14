/** default 缺省锚点工作区原语叶（D90 单点 + Q 环解：自 session-lifecycle 下沉，消除
 *  session-lifecycle↔sessions-list-handlers 值环；session-lifecycle 原路径再导出）。 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/** root 缺省锚字面量单点（GUI 欢迎页非项目会话的缺省锚，serve 侧解析面同源引用） */
export const DEFAULT_ROOT_LITERAL = 'default';

/** 缺省锚点 slug（D90 收敛：路径字面量单点） */
export const DEFAULT_SCRATCH_SLUG = 'sunshinex-default';

/** 缺省锚点路径（无副作用纯函数；落盘面走 defaultScratchRoot 的 mkdir 形） */
export function defaultScratchRootPath(): string {
  return path.join(os.tmpdir(), DEFAULT_SCRATCH_SLUG);
}

/** 默认锚点工作区判定单点（D90：入参取末段——'default' 字面量或含 sunshinex-default 锚点名） */
export function isDefaultWorkspaceSlug(name: string): boolean {
  return name === DEFAULT_ROOT_LITERAL || name.includes(DEFAULT_SCRATCH_SLUG);
}

/** default 工作区锚定专用临时目录：<tmp>/sunshinex-default（缺场 mkdir recursive） */
export function defaultScratchRoot(): string {
  const dir = defaultScratchRootPath();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
