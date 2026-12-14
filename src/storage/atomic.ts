/** 原子写原语叶（storage 底座；Q 方向收敛：自 catalog/io 下沉，使 harness/context/loader
 *  沿合法 harness→storage 方向消费，消除 harness→catalog 反向边；catalog/io 原路径再导出）。 */
import * as fs from 'node:fs';
import * as path from 'node:path';

/** 原子写文件：同目录 tmp + rename（崩溃/并发读者至多见旧或新，不见半截）。
 *  mode（可选，POSIX 位）：传 0o600 供凭据类档（Windows 忽略 POSIX 位，由 profile ACL 继承）。 */
export function writeJsonAtomic(file: string, text: string, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  // rename 同盘原子换装：目标文件的模式即 tmp 的模式，写 tmp 时落 mode 即终态
  fs.writeFileSync(tmp, text, mode !== undefined ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
