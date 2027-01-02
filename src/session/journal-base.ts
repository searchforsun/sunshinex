/** 会话日志路径与 id 原语（journal 域共享中性叶）：journal/journal-writer 两面同源消费——
 *  域内值原语先行单点叶，使写面出叶零值回边（写面经本叶取原语，journal.ts 经本叶再导出） */
import * as path from 'path';
import { newId } from '../ids';

/** 会话 id（「所有随机 id 统一 前缀_UUIDv4」）：`sess_` + UUID v4（ids.ts 单点,
 *  文件名安全）。列表排序走 updatedAt（破坏性更新:旧档不迁移不删除,字符集仍过 validSessionId） */
export function newSessionId(): string {
  return newId('sess');
}

/** 会话日志目录：<dataDir>/sessions */
export function sessionsDir(dataDir: string): string {
  return path.join(dataDir, 'sessions');
}
