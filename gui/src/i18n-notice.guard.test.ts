import { expect, it } from 'vitest';
import { LEGACY_PATTERN_COUNT } from './i18n-notice';

/**
 * P2 守卫（表只减不增）：GUI legacy 模式表条数冻结锚。
 * 实测依据（2026-12-27 P4a Task 5 收尾）：PATTERNS.length === 0——P1 冻结点 61 起底，
 * 经 BatchA（notice 事件族 6 行撤除）、BatchB（/memory 族 12 行撤除）、P4a Task 1
 * （/compact 族 4 行撤除）、P4a Task 2（/plan 族 7 行撤除）、P4a Task 3（exit_plan 裁决
 * 回执 4 行撤除——userNotice 铸造随 ExecResult.i18n 旁车下行）、P4a Task 4（skills-rm 三行/
 * archive 八行/status 三行/命令中断泛式一行共 15 行撤除）收缩至此；P4a Task 5 尾批清零
 * （群控制回执三行改房间命令行 i18n 增量字段、远程阶段台账十行改 RemoteTestStage.i18n
 * 增量字段——daemon userNotice 铸 sidecar 词库通道）。
 * 表清零即 P4a 目标态：本守卫钉 0——任何回退式加行（绕过 daemon userNotice 铸 sidecar）即红；
 * legacy 表随锚值 0 退役（contextBlockZh 整块豁免分支非 PATTERNS 行，不受此钉管辖——P5 退役）。
 */
it('LEGACY_PATTERN_COUNT 冻结锚：模式表清零（P4a 目标态），只减不增', () => {
  expect(LEGACY_PATTERN_COUNT).toBe(0);
});
