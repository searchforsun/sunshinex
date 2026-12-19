import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { ModelMenu, currentChoiceOf, modelLabelOf } from '../model-menu';
import type { ModelMenuChoice } from '../model-menu';
import { EffortChip } from '../effort-slider';
import { FIXED_MENU_POP_Z, baseModelName } from '../ui-util';
import { zoomScale } from '../ui-zoom';

/**
 * 子智能体模型/思考强度选择器（设置·上下文与限额·子智能体与团队）：
 * 触发钮展示「跟随主对话」或所选模型（有强度覆写时带 EffortChip）；弹层复用主对话同款 ModelMenu
 * （provider 分组/搜索/模型管理/底部强度滑条），置顶「跟随主对话」= 同时清除两个覆写键。
 * 设置页滚动容器（.sx-settings-viewport）overflow-y:auto 会裁切就地绝对定位弹层，
 * 故弹层 createPortal 到 body + fixed 坐标（坐标按 zoomScale 归一，与 SessionRowMenu 同契约）。
 */
export function SubagentModelControl(props: {
  readonly value: string;
  readonly effort: string;
  readonly choices: readonly ModelMenuChoice[];
  readonly disabled?: boolean;
  readonly title?: string;
  /** 触发钮无障碍名（多实例同屏时区分——预设智能体行按「Model <名>」命名；缺省子智能体页语义名） */
  readonly ariaLabel?: string;
  readonly onPickModel: (id: string) => void;
  readonly onPickEffort: (effort: string) => void;
  readonly onFollow: () => void;
}): JSX.Element {
  const { value, effort, choices, disabled = false, title, ariaLabel, onPickModel, onPickEffort, onFollow } = props;
  const [open, setOpen] = useState(false);
  /** 点击触发器时定格坐标（本地 px）：top=下开位（触发器底缘+4），above=上开位（触发器顶缘−4） */
  const [pos, setPos] = useState<{ left: number; top: number; above: number } | null>(null);
  const triggerWrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popWrapRef = useRef<HTMLDivElement | null>(null);

  const openMenu = (): void => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (r === undefined || r === null) return;
    const z = zoomScale();
    setPos({ left: Math.round(r.left / z), top: Math.round((r.bottom + 4) / z), above: Math.round((r.top - 4) / z) });
    setOpen(true);
  };

  /** 下开放不下且上方空间够 → 翻到触发器上方（量高后才落定，绘制前生效无闪跳） */
  useLayoutEffect(() => {
    if (!open || pos === null) return;
    const wrap = popWrapRef.current;
    if (wrap === null) return;
    const h = wrap.offsetHeight;
    if (h <= 0) return;
    const viewportH = window.innerHeight / zoomScale();
    const belowFits = pos.top + h <= viewportH - 8;
    const aboveFits = pos.above - h >= 8;
    const nextTop = !belowFits && aboveFits ? pos.above - h : pos.top;
    if (nextTop !== pos.top) setPos({ ...pos, top: nextTop });
  }, [open, pos]);

  /** 外点/Esc/滚动/缩放收口：Esc 捕获截断（设置壳 Esc=返回会话态，不能误关设置页） */
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node | null;
      if (triggerWrapRef.current?.contains(target) || popWrapRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    const close = (): void => setOpen(false);
    const scroller = triggerRef.current?.closest('.sx-settings-viewport');
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    scroller?.addEventListener('scroll', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      scroller?.removeEventListener('scroll', close);
    };
  }, [open]);

  const current = currentChoiceOf(choices, value);
  const label = value === '' ? t('Follow main conversation', '跟随主对话') : current !== undefined ? modelLabelOf(current) : baseModelName(value);

  return (
    <div className="sx-dd sx-setting-model-picker" ref={triggerWrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="sx-dd-trigger sx-setting-model-trigger"
        aria-label={ariaLabel ?? 'subagentModel'}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        data-tip={title}
        onClick={() => {
          if (open) setOpen(false);
          else openMenu();
        }}
      >
        <span className="sx-dd-main">
          <span className="sx-dd-value">{label}</span>
          {effort !== '' && <EffortChip effort={effort} />}
        </span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open &&
        pos !== null &&
        createPortal(
          <div ref={popWrapRef} className="sx-setting-model-pop" style={{ left: pos.left, top: pos.top, zIndex: FIXED_MENU_POP_Z }}>
            <ModelMenu
              className="sx-settings-model-menu"
              choices={choices}
              current={value === '' ? undefined : value}
              effort={effort === '' ? 'medium' : effort}
              ariaLabel={t('Subagent model', '子智能体模型')}
              onPick={(id) => onPickModel(id)}
              onEffort={onPickEffort}
              onManage={() => setOpen(false)}
              leading={{ label: t('Follow main conversation', '跟随主对话'), active: value === '' && effort === '', onPick: onFollow }}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
