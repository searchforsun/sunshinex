/** CLI 路径形态与目录参数守卫叶（D101 收敛 + Q 环解：自 cli/index 下沉，消除
 *  cli/index↔commands/{run-loop,run-pipeline,serve} 值环；cli/index 原路径再导出）。 */
import type { CliArgs } from '../entry-shared';
import { t } from '../i18n';

/** 路径形态判据（规格 §6.2）：绝对路径（POSIX `/` 前缀、Windows 盘符）、`.`/`..` 显式相对形态、或含路径分隔符 */
export function isPathForm(arg: string): boolean {
  if (!arg) return false;
  if (/^(?:[A-Za-z]:)?[\\/]/.test(arg)) return true;
  if (arg === '.' || arg === '..' || arg.startsWith('./') || arg.startsWith('../') || arg.startsWith('.\\') || arg.startsWith('..\\')) return true;
  return /[/\\]/.test(arg);
}

/** 目录来源统一单点（顶层与 run/pipeline 同判据，规格 §6.2）：--workdir flag 优先于位置路径（同传登记 ignored）；
 *  路径形态判据外的一切裸词报 unrecognized（调用方报「无法识别命令」并不启动）。 */
export function resolveDirArg(args: CliArgs): { dir?: string; ignored?: string; unrecognized?: string } {
  const positional = args.positional[0];
  const flagDir = typeof args.flags.workdir === 'string' && args.flags.workdir ? args.flags.workdir : undefined;
  if (positional && flagDir) return { dir: flagDir, ignored: positional };
  if (flagDir) return { dir: flagDir };
  if (!positional) return {};
  if (isPathForm(positional)) return { dir: positional };
  return { unrecognized: positional };
}

/** 目录前置守卫单点（D101 收敛）：unrecognized=已报错设 exitCode=1 并返回 undefined；正常返回 {dir,ignored} */
export function resolveCommandDir(args: CliArgs): { dir?: string; ignored?: string } | undefined {
  const d = resolveDirArg(args);
  if (d.unrecognized !== undefined) {
    console.error(t('Unrecognized command. Run sunshinex help for usage.', '无法识别命令，使用 sunshinex help 查看使用方法'));
    process.exitCode = 1;
    return undefined;
  }
  if (d.ignored !== undefined) console.warn(t(`--workdir takes precedence; ignoring positional dir ${d.ignored}`, `--workdir 优先，位置参数目录 ${d.ignored} 已忽略`));
  return { dir: d.dir, ignored: d.ignored };
}
