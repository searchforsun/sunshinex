import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { ImagePlus } from 'lucide-react';
import { Select } from '../components/controls';
import { Switch } from './components';
import { t } from '../i18n';
import { applyTheme, currentTheme, readThemePref, watchSystemTheme, watchThemeChange } from '../theme';
import type { ThemePref } from '../theme';
import { applyZoom, readZoomPref } from '../ui-zoom';
import type { UiZoom } from '../ui-zoom';
import { applyFontPreset, DEFAULT_BODY_WEIGHT, DEFAULT_UI_FAMILY, presetVars, readFontPreset, visibleFontPresetChoices } from '../font-preset';
import type { FontPreset } from '../font-preset';
import { palettesFor, currentPalette, readPalettePref, setPalettePref } from '../palette';
import { applyCodeFontSize, applyUiFontSize, CODE_FONT_CHOICES, readCodeFontSize, readUiFontSize, UI_FONT_CHOICES } from '../font-size';
import { applyUiMode, useUiMode } from '../ui-mode';
import type { UiMode } from '../ui-mode';
import { applyCodeFont, codeFontPresetOf, readCodeFont, visibleCodeFontPresets } from '../code-font';
import { bubbleThemesFor, effectiveBubbleTokens, readBubbleTheme, setBubbleTheme } from '../bubble-theme';
import { codeThemesFor, codeThemeOf, readCodeTheme, setCodeTheme } from '../code-theme';
import { applyUsageStats, readUsageStats } from '../usage-stats';
import { applyArtifactCards, readArtifactCards } from '../artifact-cards';
import { applyConciseMode, readConciseMode } from '../concise-mode';
import { applyDeveloperMode, readDeveloperMode } from '../developer-mode';
import { applyChangeCards, readChangeCards } from '../change-cards';
import { applySessionInfoCards, readSessionInfoCards } from '../session-info-cards';
import { applyComposerSuggestion, readComposerSuggestion } from '../composer-suggestion';
import type { Palette } from '../palette';
import { APP_BG_EVENT, APP_BG_PRESETS, appBgImageFor, fileToBackgroundDataUrl, readAppBgCustom, readAppBgOpacity, readAppBgPreset, setAppBgCustom, setAppBgOpacity, setAppBgPreset } from '../app-background';
import { SPINNER_PRESETS, SPINNER_PRESET_EVENT, applySpinnerPreset, readSpinnerPreset, spinnerPresetOf } from '../spinner-preset';
import type { SpinnerPreset } from '../spinner-preset';
import { RunSpinner } from '../components/run-spinner';

/** 外观特例行族(SettingsForm 外提,D62 批J):外观/配色/放缩/字体预设/字号/暗色面/用量统计/
 *  简洁模式/界面模式/开发者模式十二枚行组件+配色剪影+选中勾——GUI 本地偏好行,非 settings 键;
 *  各行读偏好+生效+持久化通路自包含,主表单(SettingsForm)按组开关旗标装配。 */

/** 界面字体行（下拉 + 样张预览）：流行字体族/排版节奏，常用在前 */
function FontRow(): JSX.Element {
  const [pref, setPref] = useState<FontPreset>(readFontPreset);
  useEffect(() => {
    const sync = (): void => setPref(readFontPreset());
    window.addEventListener('sunshinex:font-preset', sync);
    return () => window.removeEventListener('sunshinex:font-preset', sync);
  }, []);
  const v = presetVars(pref);
  return (
    <div className="sx-setting-row sx-theme-preview-row" data-setting-key="font">
      <div className="sx-theme-head">
        <div className="sx-setting-main">
          <div className="sx-setting-title"><span className="sx-setting-label">{t('UI font', '界面字体')}</span></div>
          <p className="sx-setting-desc">{t('Font family and typography rhythm for interface text.', '界面文字的字族与排版节奏。')}</p>
        </div>
        <div className="sx-setting-ctl">
          <Select
            ariaLabel="UI font"
            value={pref}
            options={visibleFontPresetChoices(pref).map((p) => ({ v: p.v, l: t(p.l.en, p.l.zh) }))}
            onChange={(id) => {
              const next = id as FontPreset;
              setPref(next);
              applyFontPreset(next);
            }}
          />
        </div>
      </div>
      <div
        className="sx-theme-pv sx-theme-pv-font"
        style={{ fontFamily: v['--font-ui'] ?? DEFAULT_UI_FAMILY, fontWeight: v['--fw-body'] ?? DEFAULT_BODY_WEIGHT, lineHeight: v['--f-body-lh'] ?? '1.7' }}
      >
        <div className="sx-theme-pv-font-body">
          {t('The quick brown fox jumps over the lazy dog. 0123456789', 'The quick brown fox jumps over the lazy dog. 0123456789')}
          <br />
          {t('Clear, restrained, readable. !@#$%&*()[]{}<>+-=/', '界面字体预览：清晰、克制、易读。 !@#$%&*()[]{}<>+-=/')}
        </div>
        <div
          className="sx-theme-pv-font-tool"
          style={{ fontFamily: v['--font-ui'] ?? DEFAULT_UI_FAMILY, fontWeight: v['--fw-body'] ?? DEFAULT_BODY_WEIGHT }}
        >
          run pnpm test --filter gui
        </div>
      </div>
    </div>
  );
}

/** 配色剪影:迷你应用界面(侧栏/对话主面/用户气泡/正文与链接/代码井/输入框+强调色按钮),
 *  色值直取配色表令牌——与生效界面同源,剪影即所见 */
function PaletteSilhouette({ p }: { p: Palette }): JSX.Element {
  const c = p.tokens;
  const vars = {
    '--pv-under': c.surfaceUnder,
    '--pv-surface': c.surface,
    '--pv-elev': c.surfaceElevated,
    '--pv-code': c.surfaceCode,
    '--pv-fg': c.fg,
    '--pv-accent': c.accent,
  } as CSSProperties;
  return (
    <span className="sx-pal-sil" style={vars} aria-hidden="true">
      <span className="sx-pal-side">
        <i className="on" />
        <i />
        <i />
        <i />
      </span>
      <span className="sx-pal-main">
        <span className="sx-pal-bubble" />
        <span className="sx-pal-line" />
        <span className="sx-pal-line sx-pal-line-link">
          <i />
          <b />
        </span>
        <span className="sx-pal-code">
          <i />
          <i />
        </span>
        <span className="sx-pal-composer">
          <b />
        </span>
      </span>
    </span>
  );
}

/** 配色主题行：当前亮/暗模式各一套，下拉选择 + 剪影预览；切换界面主题自动换组 */
function PaletteRow(): JSX.Element {
  const [, setTick] = useState(0);
  useEffect(() => watchThemeChange(() => setTick((n) => n + 1)), []);
  const mode = currentTheme();
  const active = readPalettePref(mode);
  const current = currentPalette();
  return (
    <div className="sx-setting-row sx-theme-preview-row" data-setting-key="palette">
      <div className="sx-theme-head">
        <div className="sx-setting-main">
          <div className="sx-setting-title"><span className="sx-setting-label">{t('Color theme', '配色主题')}</span></div>
          <p className="sx-setting-desc">
            {mode === 'light'
              ? t('Colors for light mode, following the interface theme automatically', '亮色模式下的界面配色，跟随界面主题自动切换')
              : t('Colors for dark mode, following the interface theme automatically', '暗色模式下的界面配色，跟随界面主题自动切换')}
          </p>
        </div>
        <div className="sx-setting-ctl">
          <Select
            ariaLabel="Color theme"
            value={active}
            options={palettesFor(mode).map((p) => ({ v: p.id, l: t(p.name.en, p.name.zh) }))}
            onChange={(id) => {
              setPalettePref(mode, id);
              setTick((n) => n + 1);
            }}
          />
        </div>
      </div>
      <div className="sx-theme-pv sx-theme-pv-palette">
        <PaletteSilhouette p={current} />
      </div>
    </div>
  );
}

/** 代码字体行：默认 + 流行等宽字体栈（下拉 + 代码样张预览） */
function CodeFontRow(): JSX.Element {
  const [id, setId] = useState<string>(readCodeFont);
  useEffect(() => {
    const sync = (): void => setId(readCodeFont());
    window.addEventListener('sunshinex:font-preset', sync);
    return () => window.removeEventListener('sunshinex:font-preset', sync);
  }, []);
  const preset = codeFontPresetOf(id);
  return (
    <div className="sx-setting-row sx-theme-preview-row" data-setting-key="codefont">
      <div className="sx-theme-head">
        <div className="sx-setting-main">
          <div className="sx-setting-title"><span className="sx-setting-label">{t('Code font', '代码字体')}</span></div>
          <p className="sx-setting-desc">{t('Monospace font family for code blocks, file preview, diff, terminal and editors.', '代码块、文件预览、diff、终端与编辑器使用的等宽字族。')}</p>
        </div>
        <div className="sx-setting-ctl">
          <Select
            ariaLabel="Code font"
            value={preset.id}
            options={visibleCodeFontPresets(preset.id).map((p) => ({ v: p.id, l: t(p.en, p.zh) }))}
            onChange={(next) => {
              setId(next);
              applyCodeFont(next);
            }}
          />
        </div>
      </div>
      <div className="sx-theme-pv sx-theme-pv-codefont" style={{ fontFamily: preset.family }}>
        <div><span className="tok-op">const</span> answer = <span className="tok-num">42</span>; <span className="tok-cmt">// 0123456789</span></div>
        <div><span className="tok-cmd">function</span> greet(name: <span className="tok-str">string</span>) {'{ return `hi ${name}`; }'}</div>
        <div><span className="tok-cmt">{'// 0O 1lI | {}[]() <> => !== <= >= :: -> +-*/=%&^~!?@#$'}</span></div>
      </div>
    </div>
  );
}

/** 气泡主题行：颜色命名预设（下拉 + 气泡预览，跟随界面主题自动切换） */
function BubbleThemeRow(): JSX.Element {
  const [, setTick] = useState(0);
  useEffect(() => watchThemeChange(() => setTick((n) => n + 1)), []);
  const mode = currentTheme();
  const id = readBubbleTheme(mode);
  const tokens = effectiveBubbleTokens(mode, id);
  return (
    <div className="sx-setting-row sx-theme-preview-row" data-setting-key="bubbletheme">
      <div className="sx-theme-head">
        <div className="sx-setting-main">
          <div className="sx-setting-title"><span className="sx-setting-label">{t('Bubble theme', '气泡主题')}</span></div>
          <p className="sx-setting-desc">{t('User message bubble style; follows the light/dark interface theme automatically.', '用户消息气泡主题；随界面主题自动切换亮/暗变体。')}</p>
        </div>
        <div className="sx-setting-ctl">
          <Select
            ariaLabel="Bubble theme"
            value={id}
            options={bubbleThemesFor(mode).map((p) => ({ v: p.id, l: t(p.name.en, p.name.zh) }))}
            onChange={(next) => {
              setBubbleTheme(mode, next);
              setTick((n) => n + 1);
            }}
          />
        </div>
      </div>
      <div className="sx-theme-pv sx-theme-pv-bubble">
        <div
          className="sx-theme-pv-bubble-user"
          style={{ background: tokens.bg, color: tokens.fg }}
        >
          {t('Bubble theme preview: how does this reply look?', '气泡主题预览：这条消息看起来怎么样？')}
        </div>
        <div className="sx-theme-pv-bubble-bot">{t('Assistant response stays on the page surface.', '助手回复保持页面背景色。')}</div>
      </div>
    </div>
  );
}

/** 代码主题行：当前亮/暗模式各一套（下拉 + 代码块预览，跟随界面主题自动切换） */
function CodeThemeRow(): JSX.Element {
  const [, setTick] = useState(0);
  useEffect(() => watchThemeChange(() => setTick((n) => n + 1)), []);
  const mode = currentTheme();
  const id = readCodeTheme(mode);
  const theme = codeThemeOf(mode, id);
  const tks = theme.tokens;
  return (
    <div className="sx-setting-row sx-theme-preview-row" data-setting-key="codetheme">
      <div className="sx-theme-head">
        <div className="sx-setting-main">
          <div className="sx-setting-title"><span className="sx-setting-label">{t('Code theme', '代码主题')}</span></div>
          <p className="sx-setting-desc">{t('Code block, file preview and diff colors; follows the light/dark interface theme automatically.', '代码块、文件预览与 diff 配色；随界面主题自动切换亮/暗变体。')}</p>
        </div>
        <div className="sx-setting-ctl">
          <Select
            ariaLabel="Code theme"
            value={id}
            options={codeThemesFor(mode).map((p) => ({ v: p.id, l: t(p.name.en, p.name.zh) }))}
            onChange={(next) => {
              setCodeTheme(mode, next);
              setTick((n) => n + 1);
            }}
          />
        </div>
      </div>
      <div
        className="sx-theme-pv sx-theme-pv-code"
        style={{ background: tks.bg, color: tks.fg }}
      >
        <div><span style={{ color: tks.keyword }}>function</span> <span style={{ color: tks.name }}>demo</span><span style={{ color: tks.fg }}>(</span><span style={{ color: tks.variable }}>value</span><span style={{ color: tks.fg }}>) {'{'}</span></div>
        <div>{'  '}<span style={{ color: tks.keyword }}>return</span> <span style={{ color: tks.string }}>&quot;code theme preview&quot;</span>;</div>
        <div>{'  '}<span style={{ color: tks.comment }}>{'// comment / number '}</span><span style={{ color: tks.literal }}>42</span></div>
        <div>{'}'}</div>
      </div>
    </div>
  );
}

/** 全局底层背景图行：JetBrains 风底层图片 + 透明度，预置/自定义上传 + 透明面预览 */
function AppBackgroundRow(): JSX.Element {
  const [preset, setPreset] = useState<string>(readAppBgPreset);
  const [opacity, setOpacity] = useState<number>(readAppBgOpacity);
  const [custom, setCustom] = useState<string>(readAppBgCustom);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [, setThemeTick] = useState(0);
  const fileRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const sync = (): void => {
      setPreset(readAppBgPreset());
      setOpacity(readAppBgOpacity());
      setCustom(readAppBgCustom());
    };
    window.addEventListener(APP_BG_EVENT, sync);
    // 主题切换同步预览：预置图亮/暗变体随 data-theme 切换即时换样张
    const unwatch = watchThemeChange(() => setThemeTick((v) => v + 1));
    return () => {
      window.removeEventListener(APP_BG_EVENT, sync);
      unwatch();
    };
  }, []);
  const options = [
    { v: 'none', l: t('Select image', '选择图片') },
    ...APP_BG_PRESETS.map((p) => ({ v: p.id, l: t(p.en, p.zh) })),
    ...(custom !== '' ? [{ v: 'custom', l: t('Custom image', '自定义图片') }] : []),
  ];
  const image = appBgImageFor(preset, custom);
  const onUpload = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file === undefined) return;
    setBusy(true);
    setError('');
    void fileToBackgroundDataUrl(file).then(
      (dataUrl) => {
        const stored = setAppBgCustom(dataUrl);
        setCustom(dataUrl);
        setPreset('custom');
        if (!stored) setError(t('Image is too large to persist; active for this session only.', '图片过大无法持久保存，仅本次会话生效。'));
      },
      () => setError(t('Failed to read image.', '读取图片失败。')),
    ).finally(() => setBusy(false));
  };
  return (
    <div className="sx-setting-row sx-theme-preview-row" data-setting-key="appbackground">
      <div className="sx-theme-head">
        <div className="sx-setting-main">
          <div className="sx-setting-title"><span className="sx-setting-label">{t('Background image', '背景图片')}</span></div>
          <p className="sx-setting-desc">
            {t('Global bottom background image with adjustable opacity; choose a preset or upload your own image.', '全局底层背景图片，可调节透明度；支持预置图片与上传自定义图片。')}
          </p>
        </div>
        <div className="sx-setting-ctl sx-bg-ctl">
          <Select
            ariaLabel="Background image"
            value={preset}
            options={options}
            onChange={(id) => {
              setPreset(id);
              setError('');
              setAppBgPreset(id);
            }}
          />
          <button type="button" className="sx-bg-upload" disabled={busy} onClick={() => fileRef.current?.click()}>
            <ImagePlus size={14} strokeWidth={1.75} aria-hidden="true" />
            {busy ? t('Reading...', '读取中...') : t('Upload image', '上传图片')}
          </button>
          <input ref={fileRef} type="file" accept="image/*" className="sx-bg-file-input" onChange={onUpload} aria-label="upload background image" />
        </div>
      </div>
      <div className="sx-bg-opacity-row">
        <span>{t('Opacity', '透明度')}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={opacity}
          aria-label="background opacity"
          style={{ '--sx-bg-pct': `${opacity}%` } as CSSProperties}
          onChange={(e) => {
            const v = Number(e.target.value);
            setOpacity(v);
            setAppBgOpacity(v);
          }}
        />
        <span className="sx-bg-opacity-val">{opacity}%</span>
      </div>
      {error !== '' && <p className="sx-bg-error" role="alert">{error}</p>}
      <div className="sx-theme-pv sx-theme-pv-appbg" aria-label="background preview">
        {image !== '' && (
          <div className="sx-bg-pv-layer" style={{ backgroundImage: `url("${image}")`, opacity: opacity / 100 }} aria-hidden="true" />
        )}
        <div className="sx-bg-pv-mock" aria-hidden="true">
          <div className="sx-bg-pv-side"><i /><i /><i /><i /></div>
          <div className="sx-bg-pv-main"><i /><i /><i /><i /></div>
        </div>
        {image === '' && <span className="sx-bg-pv-empty">{t('No background image', '未设置背景图片')}</span>}
      </div>
    </div>
  );
}

/** 运行中样式行：全局运行/加载指示器动画预设（下拉 + 动态样张，切换即全站生效） */
function SpinnerRow(): JSX.Element {
  const [pref, setPref] = useState<SpinnerPreset>(readSpinnerPreset);
  useEffect(() => {
    const sync = (): void => setPref(readSpinnerPreset());
    window.addEventListener(SPINNER_PRESET_EVENT, sync);
    return () => window.removeEventListener(SPINNER_PRESET_EVENT, sync);
  }, []);
  return (
    <div className="sx-setting-row sx-theme-preview-row" data-setting-key="spinner">
      <div className="sx-theme-head">
        <div className="sx-setting-main">
          <div className="sx-setting-title"><span className="sx-setting-label">{t('Running indicator', '运行中样式')}</span></div>
          <p className="sx-setting-desc">{t('Animation shown for running and loading states across the app.', '全局运行与加载状态显示的动画样式。')}</p>
        </div>
        <div className="sx-setting-ctl">
          <Select
            ariaLabel="Running indicator"
            value={pref}
            options={SPINNER_PRESETS.map((p) => ({ v: p.id, l: t(p.name.en, p.name.zh) }))}
            onChange={(id) => {
              setPref(spinnerPresetOf(id));
              applySpinnerPreset(id);
            }}
          />
        </div>
      </div>
      <div className="sx-theme-pv sx-theme-pv-spinner" aria-label="running indicator preview">
        <div className="sx-spinner-pv-line">
          <RunSpinner className="sx-spinner-pv-lg" />
          <span>{t('Running', '运行中')}</span>
        </div>
        <div className="sx-spinner-pv-line sx-spinner-pv-line-sm">
          <RunSpinner />
          <span>{t('12 steps · 1.2k tokens', '12 步 · 1.2k tokens')}</span>
        </div>
      </div>
    </div>
  );
}

/** 外观主题行(GUI 本地偏好,非 settings 键;G9 三态持久,system 跟随系统) */
function ThemeRow(): JSX.Element {
  const [pref, setPref] = useState<ThemePref>(readThemePref);
  useEffect(() => watchSystemTheme(pref), [pref]);
  return (
    <div className="sx-setting-row" data-setting-key="theme">
      <div className="sx-setting-main">
        <div className="sx-setting-title">
          <span className="sx-setting-label">{t('Interface theme', '界面主题')}</span>
        </div>
        <p className="sx-setting-desc">{t('App theme color scheme: follow system / light / dark', '应用界面的主题配色')}</p>
      </div>
      <div className="sx-setting-ctl">
      <Select
        ariaLabel="theme"
        value={pref}
        options={[
          { v: 'system', l: t('System', '跟随系统') },
          { v: 'light', l: t('Light theme', '浅色主题') },
          { v: 'dark', l: t('Dark theme', '深色主题') },
        ]}
        onChange={(v) => {
          setPref(v as ThemePref);
          applyTheme(v as ThemePref);
        }}
      />
      </div>
    </div>
  );
}

/** 界面放缩行(GUI 本地偏好;根 zoom 全域等比——字体/图标/布局一体,见 ui-zoom.ts) */
function ZoomRow(): JSX.Element {
  const [pref, setPref] = useState<UiZoom>(readZoomPref);
  return (
    <div className="sx-setting-row" data-setting-key="zoom">
      <div className="sx-setting-main">
        <div className="sx-setting-title">
          <span className="sx-setting-label">{t('UI zoom', '界面放缩')}</span>
        </div>
        <p className="sx-setting-desc">{t('Global zoom for fonts / icons / layout', '全局放缩字体/图标/布局')}</p>
      </div>
      <div className="sx-setting-ctl">
        <Select
          ariaLabel="ui zoom"
          value={pref}
          options={[
            { v: '0.9', l: '90%' },
            { v: '1', l: '100%' },
            { v: '1.1', l: '110%' },
            { v: '1.25', l: '125%' },
            { v: '1.5', l: '150%' },
          ]}
          onChange={(v) => {
            setPref(v as UiZoom);
            applyZoom(v as UiZoom);
          }}
        />
      </div>
    </div>
  );
}

/** 字号行(外观两项,对标 Codex):界面字号只缩文字(图标/布局不动)、代码字号管
 *  代码块/文件预览/差异视图;GUI 本地偏好,非 settings 键(font-size.ts 落根) */
function FontSizeRow({ label, desc, aria, choices, read, apply }: {
  label: string;
  desc: string;
  aria: string;
  choices: readonly number[];
  read: () => number;
  apply: (n: number) => void;
}): JSX.Element {
  const [v, setV] = useState<number>(read);
  return (
    <div className="sx-setting-row">
      <div className="sx-setting-main">
        <div className="sx-setting-title">
          <span className="sx-setting-label">{label}</span>
        </div>
        <p className="sx-setting-desc">{desc}</p>
      </div>
      <div className="sx-setting-ctl">
        <Select
          ariaLabel={aria}
          value={String(v)}
          options={choices.map((n) => ({ v: String(n), l: `${n}px` }))}
          onChange={(s) => {
            const n = Number(s);
            setV(n);
            apply(n);
          }}
        />
      </div>
    </div>
  );
}

/** 暗色面开关行(「暗色气泡/暗色代码」; 「布尔行换胶囊
 *  开关,与下拉框左对齐」):开/关 select 退役→Switch 统一开关(sx-switch 令牌);控件列左对齐
 *  (sx-setting-ctl 左缘=下拉框同位);dark-surfaces.ts 落根 data 属性,UI 偏好双写通路 */
function DarkSurfaceRow({ label, desc, aria, read, apply }: {
  label: string;
  desc: string;
  aria: string;
  read: () => boolean;
  apply: (on: boolean) => void;
}): JSX.Element {
  const [on, setOn] = useState<boolean>(read);
  return (
    <div className="sx-setting-row">
      <div className="sx-setting-main">
        <div className="sx-setting-title">
          <span className="sx-setting-label">{label}</span>
        </div>
        <p className="sx-setting-desc">{desc}</p>
      </div>
      <div className="sx-setting-ctl">
        <Switch
          on={on}
          onToggle={() => {
            setOn(!on);
            apply(!on);
          }}
          ariaLabel={aria}
        />
      </div>
    </div>
  );
}

/** 用量统计行(「设置页加开关,gui 控制显示步数轮次和 tokens」):
 *  关=上下文弹层只留百分比(首行总量恒显,轮次/步数行隐)、轮尾与运行状态行隐步数+tokens
 *  (时刻保留)、会话悬停卡/tooltip 隐轮次步数;主对话与子智能体面同口径 */
const UsageStatsRow = (): JSX.Element => (
  <DarkSurfaceRow
    label={t('Usage stats', '用量统计')}
    desc={t('Show steps, turns, and token counts in the context popover, run footers, and session cards.', '显示上下文弹层、轮尾与会话卡中的步数、轮次和 tokens 数量。')}
    aria="usage stats"
    read={readUsageStats}
    apply={applyUsageStats}
  />
);

/** 产物卡显隐行(「设置页可以控制产物显隐开关」):关=正文轮末产物卡区整块
 *  不渲染;产物仍登记在 runmeta(产物库页签/回放不受影响,只收渲染层)。持久经 artifact-cards.ts */
const ArtifactCardsRow = (): JSX.Element => (
  <DarkSurfaceRow
    label={t('Artifact cards', '产物卡')}
    desc={t('Show the artifact cards at the end of each turn in the chat. Artifacts stay registered and visible in the Artifacts tab.', '在对话每轮末尾展示产物卡片。产物仍会登记，可在产物页签查看。')}
    aria="artifact cards"
    read={readArtifactCards}
    apply={applyArtifactCards}
  />
);


/** 改动卡显隐行(「产物卡下面显示一个改动卡,普通模式下不显示,开发者模式默认是打开的,
 *  显示 diff 卡条」):关=正文轮末改动卡条整块不渲染;改动仍登记在 runmeta(审查页不受影响) */
const ChangeCardsRow = (): JSX.Element => (
  <DarkSurfaceRow
    label={t('Change cards', '改动卡')}
    desc={t('Show the change cards at the end of each turn in the chat. Changes stay registered and visible in review.', '在对话每轮末尾展示改动卡条。改动仍会登记，可在审查页查看。')}
    aria="change cards"
    read={readChangeCards}
    apply={applyChangeCards}
  />
);

/** 会话信息卡显隐行(「会话信息卡,也在普通模式下不显示,开发者默认开,同样放到 diff 下」):
 *  关=侧栏会话行悬浮信息卡不渲染 */
const SessionInfoCardsRow = (): JSX.Element => (
  <DarkSurfaceRow
    label={t('Session info card', '会话信息卡')}
    desc={t('Show the hover card with the session path, branch, turns, and creation time in the sidebar.', '在侧栏会话行悬停时展示路径、分支、轮次与建档时刻卡片。')}
    aria="session info card"
    read={readSessionInfoCards}
    apply={applySessionInfoCards}
  />
);
/** 输入框上下文建议行(设置页功能组):关=不请求、不显示空输入建议 ghost 与 Tab 提示 */
const ComposerSuggestionRow = (): JSX.Element => (
  <DarkSurfaceRow
    label={t('Input suggestions', '输入建议')}
    desc={t('Suggest a follow-up in the empty composer after a reply ends. Press Tab to accept.', '回复结束后输入框为空时，根据上下文流式提示下一句；按 Tab 接受。')}
    aria="input suggestions"
    read={readComposerSuggestion}
    apply={applyComposerSuggestion}
  />
);
/** 开发者模式行(「一个开关控制」):关=C 端简洁界面
 *  (隐藏终端/高级设置/工程详情类入口);开=完整工程能力。持久经 developer-mode.ts */
const DeveloperModeRow = (): JSX.Element => (
  <DarkSurfaceRow
    label={t('Developer mode', '开发者模式')}
    desc={t('Show terminal, advanced settings, and other tools for developers.', '显示终端、高级设置等面向开发者的能力。')}
    aria="developer mode"
    read={readDeveloperMode}
    apply={applyDeveloperMode}
  />
);

/** 简洁模式行(「设置页提供简洁模式」):两阶段正文之间的工具/思考段外面
 *  再加一层段级折叠——折叠头=交织双方形图标+类别动词总结(查阅了文件 · 运行了命令...,不带数量);
 *  运行中只显既有聚合行+当前运行行,跑完平滑并入;逃逸面=spawn/团队全家/ask/exit_plan/task_stop */
const ConciseModeRow = (): JSX.Element => (
  <DarkSurfaceRow
    label={t('Concise mode', '简洁模式')}
    desc={t('Fold tool and thinking rows into one summary line.', '工具与思考行折叠为一条总结，跑完即并入。')}
    aria="concise mode"
    read={readConciseMode}
    apply={applyConciseMode}
  />
);

/** 界面模式行(ui-mode.ts):编程(缺省)/办公 */
function UiModeRow(): JSX.Element {  const mode = useUiMode();
  return (
    <div className="sx-setting-row">
      <div className="sx-setting-main">
        <div className="sx-setting-title">
          <span className="sx-setting-label">{t('Interface mode', '界面模式')}</span>
        </div>
        <p className="sx-setting-desc">
          {t('Office mode focuses on action summaries and results; coding mode shows commands, output, and code change details.', '办公模式侧重操作摘要与结果；编程模式显示命令、输出和代码变更详情。')}
        </p>
      </div>
      <div className="sx-setting-ctl">
        <Select
          ariaLabel="interface mode"
          value={mode}
          options={[
            { v: 'code', l: t('Coding', '编程模式') },
            { v: 'office', l: t('Office', '办公模式') },
          ]}
          onChange={(v) => applyUiMode(v as UiMode)}
        />
      </div>
    </div>
  );
}

const UiFontRow = (): JSX.Element => (
  <FontSizeRow
    label={t('UI font size', '界面字号')}
    desc={t('Adjust the text size of the app interface; icons and layout are not affected.', '调整应用界面的文字大小，图标和布局尺寸不受影响。')}
    aria="ui font size"
    choices={UI_FONT_CHOICES}
    read={readUiFontSize}
    apply={applyUiFontSize}
  />
);

const CodeFontSizeRow = (): JSX.Element => (
  <FontSizeRow
    label={t('Code font size', '代码字号')}
    desc={t('Adjust the size of code blocks, file previews, and diff views.', '调整代码块、文件预览和差异视图的字号。')}
    aria="code font size"
    choices={CODE_FONT_CHOICES}
    read={readCodeFontSize}
    apply={applyCodeFontSize}
  />
);

export {
  ArtifactCardsRow,
  ChangeCardsRow,
  SessionInfoCardsRow,
  ComposerSuggestionRow,
  CodeFontRow,
  CodeFontSizeRow,
  BubbleThemeRow,
  CodeThemeRow,
  AppBackgroundRow,
  ConciseModeRow,
  DeveloperModeRow,
  FontRow,
  FontSizeRow,
  PaletteRow,
  PaletteSilhouette,
  SpinnerRow,
  ThemeRow,
  UiFontRow,
  UiModeRow,
  UsageStatsRow,
  ZoomRow,
};
