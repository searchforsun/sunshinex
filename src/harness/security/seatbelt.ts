/**
 * Seatbelt 接缝单点（spec 路线 2）：macOS sandbox-exec 文件/网络围栏，profile 注入形（`-p` 读 stdin 语义由
 * sandbox-exec 承接）。门复用 SUNSHINEX_SANDBOX（经 landlock 的 sandboxEnabled，单向依赖 seatbelt→landlock，零环）。
 * darwin 真机不可得——profile 文本为契约，激活相容性（含 `--` 与 deny/allow 覆写语义）归 macOS 眼验项；
 * 下游接缝为 `[...wrap.args, '--', shell.file, ...shell.args, cmd]`，`--` 不适配时的 argv 修正留眼验后（本计划不预设）。
 */
import * as fs from 'fs';
import { sandboxEnabled } from './landlock';

interface SeatbeltWrap {
  file: string;
  args: string[];
}

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

const realExists = (): boolean => process.platform === 'darwin' && fs.existsSync(SANDBOX_EXEC);

let existsFn: () => boolean = realExists;

/** 测试注入口；传 null 恢复真实在场判定（darwin 且 sandbox-exec 在场） */
export function configureSeatbeltExists(custom: (() => boolean) | null): void {
  existsFn = custom ?? realExists;
}

let probeCache: Promise<boolean> | null = null;

/**
 * 探测结果缓存复位（测试隔离用）。缓存契约 landlock 同款：成功结果进程级固化（探测成本一次付清）；
 * 失败结果不缓存——下一次 exec 重新探测可恢复包装。
 */
export function resetSeatbeltProbe(): void {
  probeCache = null;
}

/** 成功探测进程级固化（Promise 常驻短路）；失败只返回不落缓存，下次调用重探（见 resetSeatbeltProbe 契约注释） */
export async function seatbeltUsable(): Promise<boolean> {
  if (probeCache !== null) return probeCache;
  const verdict = (() => {
    try {
      return existsFn();
    } catch {
      return false;
    }
  })();
  if (verdict) probeCache = Promise.resolve(true);
  return verdict;
}

/**
 * 组装 profile 文本（纯函数，string in → string out，不经 fs——跨平台可断言）。三形态契约
 * （deny 类 + 范围化 allow 覆写是 Chromium 系 profile 标准形，deny 类内 scoped allow 生效）：
 * (version 1) + (allow default) 打底；网络段随 networkMode（缺省 'deny' 保既有两形态逐字节）：
 * - 'deny'（缺省）：+ (deny network*)；proxyPort 非 null 时追加 127.0.0.1/::1 两行 loopback
 *   network-outbound 放行（null = 端口缺席 fail-closed 窗，零放行行）。
 * - 'open'：零网络段——无 deny network* 行、无 outbound 行，网络全开放（full-access 一期零削弱
 *   红线：低档反而更受限即倒挂；chain 侧 networkPolicy off 亦选此形态——网络行为与未包裹逐字节一致）；
 *   文件围栏与 landlock 对等保留（landlock 在 full-access 亦包裹文件面）。
 * 其后 (deny file-write*) + 每可写根一行 (allow file-write* (subpath "<root>"))，/dev/null 为
 * 标准运行面（stdout/stderr 丢弃通道）恒放行——两网络形态共用同一段。
 */
export function seatbeltProfile(
  writableRoots: readonly string[],
  proxyPort: number | null,
  networkMode: 'deny' | 'open' = 'deny',
): string {
  const lines: string[] = ['(version 1)', '(allow default)'];
  if (networkMode !== 'open') {
    lines.push('(deny network*)');
    if (proxyPort !== null) {
      lines.push(`(allow network-outbound (to ip * 127.0.0.1 ${proxyPort}))`);
      lines.push(`(allow network-outbound (to ip * ::1 ${proxyPort}))`);
    }
  }
  lines.push('(deny file-write*)');
  for (const root of writableRoots) lines.push(`(allow file-write* (subpath "${root}"))`);
  lines.push('(allow file-write* (subpath "/dev/null"))');
  return lines.join('\n');
}

/**
 * 组装 sandbox-exec argv 前缀；关闭/不可用/无有效可写根 → null，调用方原样 spawn（不阻断）。
 * 契约：探测为进程级，成功即固化；失败可重探（见 seatbeltUsable）。根集过滤 landlockWrap 同款：
 * trim + 长度防线 + fs.existsSync + 去重保序，每次 exec 包装都取当前根集快照。networkMode 透传
 * seatbeltProfile（chain 侧按档位分派：full-access → 'open' file-only 零削弱，见 execWrap 注）。
 */
export async function seatbeltWrap(
  writableRoots: string[],
  proxyPort: number | null,
  networkMode: 'deny' | 'open' = 'deny',
): Promise<SeatbeltWrap | null> {
  if (!sandboxEnabled()) return null;
  if (!(await seatbeltUsable())) return null;
  const roots = [...new Set(writableRoots.map((r) => r.trim()).filter((r) => r.length > 1 && fs.existsSync(r)))];
  if (roots.length === 0) return null;
  return { file: SANDBOX_EXEC, args: ['-p', seatbeltProfile(roots, proxyPort, networkMode)] };
}
