import { expect, it } from 'vitest';
import { LEGACY_PATTERN_COUNT } from './i18n-notice';

/**
 * P2 守卫（表只减不增）：GUI legacy 模式表条数冻结锚。
 * 实测依据（2026-12-27 P4a Task 4 收尾）：PATTERNS.length === 13——P1 冻结点 61 起底，
 * 经 BatchA（notice 事件族 6 行撤除）、BatchB（/memory 族 12 行撤除）、P4a Task 1
 * （/compact 族 4 行撤除——done/compressed/running/interrupted 四回执改 daemon sidecar 词库通道）、
 * P4a Task 2（/plan 族 7 行撤除——modeOn/already/left/not/busy/queued/interrupted 七回执改
 * daemon sidecar 词库通道）、P4a Task 3（exit_plan 裁决回执 4 行撤除——approvedFullAccess/
 * approvedWorkspaceEdits/replan/discarded 四回执改 userNotice 铸造随 ExecResult.i18n 旁车下行）
 * 与 P4a Task 4（skills-rm 三行/archive 八行/status 三行/命令中断泛式一行共 15 行撤除——
 * notice.skills.*、notice.archive.*、notice.status.session*、notice.session.interrupted 改
 * daemon userNotice 铸 sidecar 词库通道）收缩至此。
 * 任何新增行（绕过 daemon userNotice 铸 sidecar 的回退式加行）即红；后续批次迁移减行时
 * 同步下调本锚值——表只允许缩小（P5 清表方向：legacy 随迁移清空后本守卫随锚值 0 退役）。
 */
it('LEGACY_PATTERN_COUNT 冻结锚：模式表 13 条，只减不增', () => {
  expect(LEGACY_PATTERN_COUNT).toBe(13);
});
