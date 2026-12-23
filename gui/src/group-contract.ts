/** Sunx 群组 id 契约单点（daemon 域 id 形态的 GUI 侧唯一登记处）：群聊页/侧栏/定时任务/欢迎页/
 *  工具行目标标注共用。id 形态与默认群常量的权威在 src/serve/sunx-groups.ts（跨进程不导入，
 *  改动双侧同步） */

/** 默认群 id（daemon 存量实例无 meta.groupId 的读取兜底；不可删除，可改名） */
export const DEFAULT_GROUP_ID = 'grp_default';

/** 群聊级成员私信限流缺省（条/分钟）——权威在 src/rate-guard.ts DEFAULT_RATE_LIMIT（跨进程镜像） */
export const DEFAULT_PEER_RATE_LIMIT_PER_MINUTE = 5;

/** 群聊级回环次数缺省（连续对等触发轮数）——权威在 src/serve/sunx-peers.ts DEFAULT_PEER_LOOP_DEPTH_CAP */
export const DEFAULT_PEER_LOOP_DEPTH_CAP = 8;

/** Sunx 群聊右侧双面板停靠态最小宽：须容纳面板头标题/X + 顶栏右缘三图标簇（3×32+2×8，
 *  右距 116）与窗控让位后的剩余空间；与 CSS .sx-group-page --group-side-min 同值 */
export const GROUP_SIDE_MIN_WIDTH = 380;

/** 群 id 前缀（daemon `grp_` + 12 位 hex；与 journalId/sessionId 不撞前缀） */
const GROUP_ID_PREFIX = 'grp_';

/** 该 journalId 是否群聊域 id（App 定位分诊/工具行目标标注/群页判定） */
export function isGroupChatId(journalId: string): boolean {
  return journalId.startsWith(GROUP_ID_PREFIX);
}

/** 行归群：groupId 缺席/空串落默认群（daemon effectiveGroupIdOf 读取兜底同口径） */
export function groupIdOf(groupId: string | undefined): string {
  return groupId !== undefined && groupId !== '' ? groupId : DEFAULT_GROUP_ID;
}
