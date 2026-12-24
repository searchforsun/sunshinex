/** 左菜单目录树展开态持久化（按项目 root 建键）：点返回后再次打开目录树恢复上次展开的目录，
 *  无需逐层重开；刷子/全部折叠清空展开态时同步清档。存储失败（隐私模式等）静默降级为空。 */
const KEY_PREFIX = 'sx-dirview:expanded:';

const validDir = (v: unknown): v is string =>
  typeof v === 'string' && v !== '' && !v.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');

export function readDirViewExpanded(root: string | undefined): ReadonlySet<string> {
  if (root === undefined || root === '') return new Set();
  try {
    const raw = localStorage.getItem(KEY_PREFIX + root);
    if (raw === null) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter(validDir) : []);
  } catch {
    return new Set();
  }
}

export function writeDirViewExpanded(root: string | undefined, expanded: ReadonlySet<string>): void {
  if (root === undefined || root === '') return;
  try {
    const dirs = [...expanded].filter(validDir).sort();
    if (dirs.length === 0) localStorage.removeItem(KEY_PREFIX + root);
    else localStorage.setItem(KEY_PREFIX + root, JSON.stringify(dirs));
  } catch {
    // 存储不可用/配额满：只影响下次恢复展开态，不阻断目录树
  }
}
