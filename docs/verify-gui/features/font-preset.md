# font-preset · 界面/代码字体预设

驱动器：`scripts/gui-verify/features/font-preset.mjs`（本文与其同源镜像）。

## 是什么

设置·通用「外观」的界面字体与代码字体两行（下拉选择 + 预览框）。字体预设清单内全部拉丁字族
随包内置（`gui/src/assets/fonts/` 的 latin 子集 woff2 + `app.css` @font-face，font-preset.ts /
code-font.ts 单点），点选即真实加载、不依赖本机安装；纯 CJK/平台专属族（苹方/雅黑/思源/MiSans/
霞鹜文楷/SF Mono/Menlo/Consolas）不打包，经 `font-availability.ts` 画布测宽探测本机安装，
缺失则从下拉隐藏（避免「选了回退默认、看起来没作用」）。界面预览样张含英文 pangram + 数字 +
符号 + 中文；代码预览含数字与 0O/1lI 等易混字形及符号。

## 如何到达（用户 POV）

1. 侧栏底栏齿轮钮（`aria-label="open settings"`）打开设置壳。
2. 「通用」导航项 →「外观」卡组：`[data-setting-key="font"]`（界面字体）与
   `[data-setting-key="codefont"]`（代码字体）。
3. 点下拉选任一字族即全局生效并持久化；预览框即时换字族。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive font-preset
```

驱动步骤（镜像驱动器代码）：

1. 视口回读 dpr 钉 1440×900；幂等开设置；点「General/通用」导航项；等字体两行就绪。
2. **预览数字/符号断言**：界面字体预览含 `0123456789` 与 `!@#$%&*()[]{}<>+-=/`；
   代码字体预览含 `0123456789`、`0O 1lI`、`{}[]()`、`!?@#$`。
3. **界面字体下拉断言**：内置字族（Default/Inter/Geist/Roboto/Source Sans/IBM Plex Sans/
   Mona Sans/Atkinson Hyperlegible/Lora）恒在；系统字族（Microsoft YaHei / PingFang SC）选项
   在场与否=本机画布探测已装与否（缺失即隐藏）。
4. **点选 Mona Sans**：根 `--font-ui` 与预览内联字族更新为 Mona Sans；
   `document.fonts.load("14px 'Mona Sans'")` 返回已加载 face（woff2 实际可用）。截图 `font-ui-mona-sans`。
5. **代码字体下拉断言**：内置字族（Default/Geist Mono/JetBrains Mono/Fira Code/Google Sans Code/
   Ubuntu Mono/Hack/Maple Mono/Monaspace）恒在。
6. **点选 Ubuntu Mono**：根 `--font-mono` 与预览内联字族更新；`document.fonts.load("12px 'Ubuntu Mono'")`
   返回已加载 face。截图 `font-code-ubuntu-mono`。

## 陷阱

- 字体行不在首屏：截图前必须 `scrollIntoView` 定位到对应行，否则截图拍在视口外。
- 系统字族选项随宿主 OS 字体安装变化，断言只能校验「与画布探测一致」，不能硬编码某平台必在/必缺。
- 预设态持久在 localStorage+公共档双写：隔离实例首驱默认卡选中，重驱残留上次选中；
  内置/加载断言与当前选中无关，点选后等 React 重渲再回读。
