# font-preset · 字体预设卡字格样本

驱动器：`scripts/gui-verify/features/font-preset.mjs`（本文与其同源镜像）。

## 是什么

设置·通用「界面与外观」的字体预设行：四卡（默认/衬线阅读/终端等宽/宽松）各内嵌字格样本
（正文两行样张 + 工具行 + 代码行）。判据源 `gui/src/font-preset.ts`（四预设差异轴：default=
Codex 实际字栈——系统界面字 + 代码等宽 Geist Mono、serif=Georgia/思源宋体+`--fw-body: '500'`+
书卷行距、mono=全界面 JetBrains Mono 等宽脸+紧凑节奏、roomy=内置 Inter 界面字+疏朗行距段距）
+ `gui/src/settings/settings-rows.tsx` FontRow（正文样张与工具行内联字族/字重钉本卡标本）
+ `gui/src/app.css` 字格样本注释（槽高包络钉死=四卡横向成行）。内置字族（Geist Mono / Inter /
JetBrains Mono）为 SIL OFL latin 子集可变字重（`gui/src/assets/fonts/`），跨机器观感确定。

## 如何到达（用户 POV）

1. 侧栏底栏齿轮钮（`aria-label="open settings"`）打开设置壳。
2. 「通用」导航项 →「界面与外观」卡组「字体预设」行（`[data-setting-key="font"]`）即四卡网格
   （`repeat(auto-fit, minmax(230px, 1fr))`，列数随容器宽自适应）。
3. 点任一卡即全局生效并持久化（aria-pressed 翻 true）。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive font-preset
```

驱动步骤（镜像驱动器代码）：

1. 视口回读 dpr 钉 1440×900；幂等开设置；点「General/通用」导航项。
2. 等四卡就绪（`.sx-font-preset-card` 计数=4）→ `scrollIntoView` 居中并可视落定
   （滚动先于采样——滚动早于面板渲染是静默 no-op）。
3. **字体管线断言**：四卡代码行 computed `font-family` 逐卡相等且含 Geist Mono（`--font-mono` :root 单源）；四卡工具行字族/字重=各自正文预设（标本不吃当前激活全局继承）。
4. **字格成行断言**：卡片按 rect.top 分组（20px 容差组键），共享一行的卡组内工具行/代码行
   `rect.top` 差 ≤1px。
5. **预设个性断言**（初始采样即可判——标本不吃全局继承）：默认卡=系统字栈（`-apple-system`/`Segoe UI`，不含 Inter）且字重 400、
   终端卡正文族含 JetBrains Mono 且行高 < default、宽松卡正文族含 Inter 且行高 > 衬线 > default、
   衬线卡族含 Georgia 且字重 500。
6. 点选衬线卡 → aria-pressed 翻 true（交互真生效）。
7. 截图 `grid-serif-active` 证据落 `.audit/gui-verify/`。

## 陷阱

- 字体行不在首屏：断言与截图前必须 `scrollIntoView` 且等可视落定，否则 rect 在视口外、截图拍空。
- 预设态持久在 localStorage+公共档双写：隔离实例首驱默认卡选中，重驱残留上次选中——
  标本断言用「初始采样」（卡片内联样式不吃全局继承，激活态无关），选中态断言只验 aria-pressed。
- `waitFontRow` 复用两次（首等 + 点选后重采样）：clickAria 后 React 重渲异步，必须重采样再断言。
- 窄容器列数会变（auto-fit）：成行判据按行动态分组，不假设两列/三列。
