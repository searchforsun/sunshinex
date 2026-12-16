# browser-tabs · 内嵌浏览器页签

驱动器：无（架构性门控——纯浏览器 CDP 不可达，本页承载归属面）。

## 是什么

内嵌浏览器页签（`gui/src/tabs/WebTab.tsx` / `WebTabPool.tsx`）：Electron `<webview>` 标签渲染真实网页、
页签常驻池（座位+会话复合键 poolKey 常挂）、登录态按会话持久分区（`persist:sx-<键>`）。

## 如何到达（用户 POV）

1. GUI 页签栏「+」→ 选网页签 → 地址栏输入 URL → 真实页面在页签内渲染（可与会话页签并存）。
2. 登录态按会话持久分区：同一浏览器键的登录状态跨会话保留（Electron session 分区 `persist:sx-<键>`）。
3. 桌面壳（Electron）内才有此面；浏览器形态的 GUI 无页签能力。

## 怎么驱动（门控说明与人工准备路径）

**状态：架构性门控**——不是数据门控，是面本身在 headless 浏览器里不存在。

- **为何不可驱**：`<webview>` 只存在于 Electron 渲染进程（壳侧 `webviewTag:true` + `will-attach-webview`
  安全纪律）；gui-verify 的 headless Edge/Chrome 没有 webview 实现——本面在纯浏览器 CDP 验证会话中
  恒缺位，这是架构事实而非待修缺口。
- **归属面**：
  1. 壳面「webview 标签能挂、壳能起能退」归 `pnpm shell:smoke`（真 Electron 启动 → 加载 → 有序退，
     退出码判过）；
  2. 池逻辑（座位/复合键/回收）归 jsdom 测试（`gui/src/tabs/WebTabPool.test.tsx` 测试族）；
  3. 真实页面渲染与登录态分区归桌面端人工目视（安装版壳内开网页签、登录、重开验证分区保留）。

## 陷阱（Gotchas）

- 勿在 gui-verify 里造 webview 替身（iframe 等）：没有任何浏览器内 polyfill 能兑现 `<webview>` 方法面
  与 session 分区语义，替身验证出的结论无效。
- 壳面回归的第一信号是 `pnpm shell:smoke` 退出码；冒烟过而页签黑屏属渲染层问题，走桌面端人工目视分诊。
- 浏览器形态 GUI（daemon 服务的 dist-gui）页签栏不出现「网页签」入口属预期——能力面只在壳内。
