import { useEffect, useState } from 'react';
import type { Connection } from './connection';
import { parseLanguage, setGuiLanguage } from './i18n';
import { applyFontPreset, type FontPreset } from './font-preset';
import { applyTheme, type ThemePref } from './theme';
import { applyCodeFont } from './code-font';
import { applyBubbleTheme } from './bubble-theme';
import { applyCodeTheme } from './code-theme';
import { syncPalette } from './palette';
import { applyAppBackground } from './app-background';
import { applySpinnerPreset } from './spinner-preset';
import { applyCodeFontSize, applyUiFontSize, CODE_FONT_CHOICES, UI_FONT_CHOICES } from './font-size';
import { applyUiMode } from './ui-mode';
import { applyDeveloperMode } from './developer-mode';
import { applyZoom, type UiZoom } from './ui-zoom';
import { initUiPrefSync } from './ui-pref-sync';
import { booleanPrefAppliers } from './ui-pref-boolean';
import { applyShortcutOverridesRemote } from './shortcuts/store';
import { swrSet } from './swr-cache';

/**
 * 外观偏好同步 hook(技术债 D53 批E 自 App.tsx 外提,行为零变化):
 * 连接装配后两件一次性同步——①GUI chrome 双语语言源(daemon settings language 键,t 为
 * 模块级非响应式,tick 驱动宿主重渲染使静止页面即时翻语言);②公共持久化偏好上收(
 * 「能放到公共持久化的务必放」:连接就绪即拉 /app/gui-state 公共档覆盖本地
 * ui-zoom/theme/font-preset,此后变更经 notifyUiPref 去抖双写)。
 * @param authTick 鉴权重拉计数(手机端设置不生效根修):手机档 ?tk= 进入时本 hook
 * 的挂载首拉抢在 exchange cookie 落定前 401 且无人重试——语言/主题钉死缺省。宿主在 exchange
 * 成功与门内同步步各 +1 计数,两 effect 以此入 deps 整组重拉(本机直连恒 0 零变化;initUiPrefSync
 * 幂等可重入——重复 init 只是重拉覆盖,无监听堆积)。
 */
export function useAppearanceSync(connInstance: Connection | null, authTick = 0): void {
  /** G14.104 语言切换重渲染触发(t 为模块级非响应式) */
  const [, setLangTick] = useState(0);
  /** GUI chrome 双语(G10-C3c):语言源 = daemon settings language 键,连接装配即同步 */
  useEffect(() => {
    if (connInstance === null) return;
    connInstance.settings().then(
      (view) => {
        swrSet(connInstance, 'settings:view:', view); // 预热全局设置缓存：首次打开设置页/提供方页零加载闪烁
        const raw = view.keys.find((k) => k.key === 'language')?.value ?? undefined;
        if (raw !== undefined) setGuiLanguage(parseLanguage(raw)); // 未设置不覆盖;GUI 面落 localStorage 供下次启动零闪烁(见 i18n.ts)
        setLangTick((v) => v + 1); // G14.104 语言是模块级非响应式——补一次重渲染,静止页面即时翻语言
      },
      () => {},
    );
  }, [connInstance, authTick]);

  /** 公共持久化偏好上收(「能放到公共持久化的务必放」):连接就绪即拉
   *  /app/gui-state 公共档覆盖本地(ui-zoom/theme),此后变更经 notifyUiPref 去抖双写。
   *  布尔族段自工厂注册表展开(D84:新增布尔偏好宿主零新增) */
  useEffect(() => {
    if (connInstance === null) return;
    initUiPrefSync(connInstance, {
      zoom: (v) => applyZoom(v as UiZoom),
      theme: (v) => applyTheme(v as ThemePref),
      fontPreset: (v) => applyFontPreset(v as FontPreset),
      palette: syncPalette,
      uiFontSize: (v) => {
        if (UI_FONT_CHOICES.includes(Number(v))) applyUiFontSize(Number(v));
      },
      codeFontSize: (v) => {
        if (CODE_FONT_CHOICES.includes(Number(v))) applyCodeFontSize(Number(v));
      },
      uiMode: (v) => {
        if (v === 'code' || v === 'office') applyUiMode(v);
      },
      developerMode: (v) => applyDeveloperMode(v === '1'),
      shortcuts: applyShortcutOverridesRemote, // 快捷键注册表:公共档权威整表回灌
      codeFont: (v) => applyCodeFont(v),
      bubbleThemeLight: applyBubbleTheme,
      bubbleThemeDark: applyBubbleTheme,
      codeThemeLight: applyCodeTheme,
      codeThemeDark: applyCodeTheme,
      appBgPreset: applyAppBackground,
      appBgOpacity: applyAppBackground,
      spinnerPreset: applySpinnerPreset,
      ...booleanPrefAppliers(),
    });
  }, [connInstance, authTick]);
}
