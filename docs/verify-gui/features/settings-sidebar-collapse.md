# settings-sidebar-collapse · 设置侧栏折叠断点带

驱动器：`scripts/gui-verify/features/settings-sidebar-collapse.mjs`（本文与其同源镜像）。

## 是什么

设置壳侧栏随视口宽度的折叠行为：收起断点 1002px、滞回回展 1122px、中间带 `[1002,1122)` 保持现态——
判据源 `gui/src/settings/SettingsShell.tsx`（`COLLAPSE_AT = THREAD_FILL_MAX_PX + 220 = 1002`；滞回 +120；
RO 锚 = `document.documentElement` contentRect × zoomScale）。

## 如何到达（用户 POV）

1. 侧栏底栏齿轮钮（`aria-label="open settings"`）打开设置壳。
2. 壳根侧栏即 `nav.sx-settings-menu`（收起态挂 `sx-settings-collapsed` 类，导航收成 48px 图标栏）。
3. 拖窄窗口宽度过 1002px 侧栏收起；拖回 ≥1122px 才翻回展开——中间带拖动保持现态（滞回防抖）。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive settings-sidebar-collapse
```

驱动步骤（镜像驱动器代码）：

1. 回读 `devicePixelRatio`，视口钉 1440×900 起始。
2. 幂等开设置：判 `ul.sx-settings-nav` 在场（壳根类名本身含待测的 collapsed，不能当就绪信号）；等
   `nav.sx-settings-menu` 在场，断言 1440 宽下展开态落定（不展开即判据已坏）。
3. **宽度阶跃扫描 17 档**（先降后升，覆盖滞回带双向穿越）：
   `[1203,1150,1122,1090,1040,1002,990,980,950,900,980,1040,1090,1122,1150,1203,1400]`。
   每档 `Emulation.setDeviceMetricsOverride` 置宽后按期望分派：`≥1122` 期望展开、`<1002` 期望收起——
   轮询折叠态落定（3s 超时，超时 throw 带末采样）；带内档停留 300ms 只记录不判（滞回按设计保持现态）。
   每档采样 `{iw, collapsed, navW}` 上屏，任一样本越带即 throw。
4. 三态截图：`expanded`（首个展开样本，宽侧栏全貌）/ `collapsed`（首个收起样本，navW 220→48 图标态
   全貌）/ `re-expanded`（上行穿越 1122 滞回翻回展开——滞回正确性证据）。
5. 序列级守卫：全程无收起样本 / 上行无滞回翻回展开 → throw（断点带整体失效不得静默 PASS）。
6. 复位视口 1440×900（覆盖扫描尾档，留给后续 drive 一个确定的宽视口态）。

证据产物（`.audit/gui-verify/`）：`*-settings-sidebar-collapse-expanded.png` / `-collapsed.png` /
`-re-expanded.png` 三态各一张；17 档逐档 `OK` 上屏 + `drive settings-sidebar-collapse: PASS`。

## 陷阱（Gotchas）

- **shipped 驱动器只断言落定态**：每档轮询至 `collapsed` 稳定后再判——自发翻转（同一宽度下类名来回
  抖）若恰好停在期望态会漏检。**flap 回归的人工配方**（密集时间序列采样， retired cdp-flap 脚本的迁移
  形态）：定宽后用 `ctx.evalJs` 页内 `setInterval` 以 100ms 步进采样 30 次（每次记 `{iw, collapsed,
  navW}` 落 `window.__log`），采样窗结束后整读——任何窗口内自发翻转即回归。
- **折叠判定本身回归时的深诊配方**（判据时序三步，retired cdp-trace/trace2/trace3 的迁移落点）——shipped
  驱动器失败（类名不翻/翻错时机）时取「判据输入→类名翻转」时间轴定位根因：
  1. `Page.enable` + `Page.addScriptToEvaluateOnNewDocument` 预埋 RO 包装类：继承原生 `ResizeObserver`，
     记录 `document.documentElement` 的 `contentRect.width` × `documentElement.style.zoom` 与
     observe/disconnect 时戳——截获判据 RO 的真实 entry 值与重挂载瞬间；观测点打 HTML/MAIN 标签过滤噪声。
  2. 预埋后 `Page.reload`（等约 4s）→ 点 `[aria-label="open settings"]` 开设置。
  3. 阶跃宽度每档停 500-600ms；类名翻转监视**必须 document 级委托**
     （`observe(document.body, {subtree:true, attributes:true, attributeFilter:['class']})`）——nav 实例
     随重挂载更换，直挂 nav 的观察者会失联；最后 `window.__log` 整读。
- **收起态几何复查配方**（retired cdp-gear/divider/collapse-geom 的迁移形态）：`Emulation` 置 900 收起态
  ——齿轮/返回钮图标圆心（`.sx-settings-menu .sx-menu-foot .sx-iconbtn svg`）与导航项图标圆心
  （`.sx-settings-nav-item svg`）同轴；组头 `.sx-settings-group::before` 落 48px 栏内
  （`getComputedStyle` 的 `left ∈ [0,24]` 且 `left+24 ≤ 48`）；双态对拍（900 收起 ↔ 1400 展开）
  `items[].iconCx` 同轴、`heads[].y` 等距。
- 截图时机：DOM 断言过 ≠ 合成器已出帧——`captureScreenshot` 取最近呈现帧，起手可能拍到启动中间帧；
  截图前先等一个稳定态信号（本驱动器靠 waitCollapsed 落定 + 序列推进自然 settle，必要时补双 rAF）。
