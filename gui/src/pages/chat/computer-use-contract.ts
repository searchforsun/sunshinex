/**
 * computer-use 插件契约镜像单点：server 名/工具名前缀（工具行专属图标前缀共用）。
 * 权威源 = plugins/computer-use/plugin.json（跨包字面量镜像，无构建期生成）；
 * computer-use-contract.test 读真 manifest 与本文对拍——插件侧 id 变更不更新本件即测红。
 * 桌面操作悬浮指示器由桌面壳订阅 daemon 帧独立跟踪，GUI 不再渲染顶栏控制徽标。
 */
export const COMPUTER_USE_SERVER = 'computer-use';
export const COMPUTER_USE_PREFIX = `mcp__${COMPUTER_USE_SERVER}__`;
