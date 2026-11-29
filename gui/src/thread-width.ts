/**
 * 主对话区限宽阶梯（D42 自 App.tsx 外提，单一实现）：分级的是最大宽度档位，不是最小宽度
 * ——750 是常态平台档，窄端只由主区自身最小宽托底，不参与分级。区宽 ≤782 满宽（两侧 16px
 * 等宽，w−32）；至 1040 平台 750；1040→1250 坡到 960；至 1360 平台 960；1360→1520 坡到 1120 封顶。
 * 段间线性坡道，两坡斜率同为 1，全程连续无跳变。
 * 2026-10-27 用户裁定 880→820→720→750:第一档最大宽连调(降两档后回调 30px);默认窗口首开
 * 即让出刻度条余量(显隐由 ChatRail 实测余量门控,与档位解耦);第一坡道起点 1120→1040
 * 保 960 平台与斜率 1。
 */

const THREAD_FILL_MAX = 782; // 满宽上界:区宽到此处列宽恰为 750,与第一档平台接续
/** 满宽上界出口(2026-11-29 设置收图标态消费):区宽低于此值=内容列开始随区宽收窄(挤压起点),
 *  设置壳以此右区实测宽为「收菜单进图标态」锚点(用户裁定:阈值=右侧第一阶梯最小宽,非拍头窗宽) */
export const THREAD_FILL_MAX_PX = THREAD_FILL_MAX;
const THREAD_COL_BASE = 750; // 第一档最大宽度(常态档;2026-10-27 用户裁定 880→820→720→750)
const THREAD_STEP_1 = 960; // 第二档最大宽度
const THREAD_COL_MAX = 1120; // 封顶档最大宽度
const THREAD_RAMP_1_AT = 1040; // 第一坡道起点(区宽;2026-10-27 1120→1040:档距大,坡道前移保 960 平台)
const THREAD_RAMP_2_AT = 1360; // 第二坡道起点(区宽)
const THREAD_RAMP_1 = 210; // 第一坡道区宽跨度(750→960,斜率 1)
const THREAD_RAMP_2 = 160; // 第二坡道区宽跨度(960→1120 档距大,坡道等比拉宽保斜率 1)

/** 区宽 → 流列最大宽度(--chat-max 落值;档位/坡道见上文件头注释) */
export function chatMaxFor(w: number): number {
  if (w <= THREAD_FILL_MAX) return Math.max(0, w - 32);
  if (w <= THREAD_RAMP_1_AT) return THREAD_COL_BASE;
  if (w <= THREAD_RAMP_1_AT + THREAD_RAMP_1) {
    return THREAD_COL_BASE + ((w - THREAD_RAMP_1_AT) / THREAD_RAMP_1) * (THREAD_STEP_1 - THREAD_COL_BASE);
  }
  if (w <= THREAD_RAMP_2_AT) return THREAD_STEP_1;
  if (w <= THREAD_RAMP_2_AT + THREAD_RAMP_2) {
    return THREAD_STEP_1 + ((w - THREAD_RAMP_2_AT) / THREAD_RAMP_2) * (THREAD_COL_MAX - THREAD_STEP_1);
  }
  return THREAD_COL_MAX;
}

/** 主对话区最小宽(.sx-main min-width 同值)——三栏拖拽的公共约束:被拖栏可加宽的上界=
 *  视口−另两栏−此值(中栏触底即停,任何栏不越视口;无固定最大宽,用户裁定)。
 *  2026-10-24 用户裁定 440→320;2026-11-19 用户裁定「加宽主对话最小宽度,能放下终端图标」320→340
 *  (composer 底栏五件套:加附件/审批模式/终端/模型名/发送,320 时终端钮被塌缩吞掉;340 为最小够用档)。
 *  CSS 侧 .sx-main min-width 与两处 max-width calc 的减数同值联动改 */
export const MAIN_MIN_WIDTH = 340;

/** --chat-max 写入事件(2026-10-27 技术债轮 I4 根修):App 限宽 RO 在落内联值后于写入元素同步派发
 *  (冒泡至 window)——限宽变化的一手通知;消费方(ChatRail 刻度显隐/锚点)经 window 监听它,
 *  替代挂 documentElement 全树的 MutationObserver 补丁通道(观测「写入后果」改「写入本身」) */
export const CHAT_MAX_EVENT = 'sx-chat-max';
