import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { RefObject } from 'react';
import { Eye, EyeOff, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { msg, t } from '../i18n';

/**
 * 设置页自绘控件（设置重构轮）：下拉 Select 与建议 Combo——弹层制（非原生 <select>），
 * 弹层样式与项目 sx-menu-pop 同语言（elevated 面+prominent 阴影+圆角+menuitem 行 hover）。
 * - Select：受控单选。trigger 按钮显当值+chevron；弹层 listbox（role=option 行，当值高亮+
 *   check 标），键面 ↑↓ 移动/Enter 选中/Esc 收、外点收；disabled（env 覆盖行）禁触发。
 *   filterable 弹层顶部带筛选输入框（输入即过滤，选中仍显 ✓，下方空间不足翻转向上）。
 * - Combo：自由文本输入+动态建议面（模型 id 等开放值集——建议自 providers 动态来，自由
 *   键入恒合法）；过滤大小写不敏感包含序，点击建议即落值，Esc/外点收。
 * - SecretInput：密钥回显输入（「密钥可回显」）——password/明文显隐切换
 *   （Eye/EyeOff），值受控上层持。布局复用 sx-setting-path（输入+右缘钮，路径行同款）。
 * 两件皆纯受控（值与 onChange 全由上层持——表单引擎统一 values 表），弹层内滚
 * （max-height+overflow）不出设置主区滚动面。
 */

export interface SelectOption {
  readonly v: string;
  readonly l: string;
  /** 行级平台/类别图标（「卡片和下拉选项选中都显示对应平台的图标」——
   *  通道平台选择消费;可选,缺席行零变化) */
  readonly icon?: LucideIcon;
  /** 行首自定义标记（任意节点——品牌 svg 内联等,leading 优先于 icon 渲染;可选） */
  readonly leading?: ReactNode;
  /** 行第二行描述（灰字小号——外置智能体执行器下拉 {图标}{名称}{描述} 形态;可选） */
  readonly desc?: string;
}

/** 弹层翻转测量单点（Select/MultiSelect 共用,原两份逐字克隆收敛;
 *  「下拉显示不全就翻转显示到上面」）:按**最近的滚动容器**(弹窗体/设置主区)量上下空间——
 *  下放不下且上空间更大即翻转(.sx-dd-pop-up)。按打开瞬间的容器位置判定,不随滚动抖动;
 *  jsdom 无布局(全 0 rect)不触发,测试面零影响 */
const DROPUP_EST_POP_MAX = 264;
const DROPUP_EST_MARGIN = 16;

export function useDropUp(open: boolean, wrapRef: RefObject<HTMLElement | null>, popRef: RefObject<HTMLElement | null>): boolean {
  const [dropUp, setDropUp] = useState(false);
  useEffect(() => {
    if (!open) return;
    setDropUp(false);
    const raf = requestAnimationFrame(() => {
      const wrap = wrapRef.current;
      const pop = popRef.current;
      if (wrap === null || pop === null) return;
      // 最近的可滚动祖先(弹窗体/设置主区)——弹层被谁裁切就对谁量空间
      let scroller: HTMLElement | null = null;
      let el: HTMLElement | null = wrap.parentElement;
      while (el !== null && el !== document.body) {
        const oy = getComputedStyle(el).overflowY;
        if (oy === 'auto' || oy === 'scroll') { scroller = el; break; }
        el = el.parentElement;
      }
      const wrapRect = wrap.getBoundingClientRect();
      // 优先按实际渲染高度判定（CSS max-height 生效后的真实占位）；无布局（jsdom）回退估算
      const popH = pop.offsetHeight > 0 ? pop.offsetHeight : Math.min(pop.scrollHeight, DROPUP_EST_POP_MAX);
      const estH = popH + DROPUP_EST_MARGIN;
      let spaceBelow: number;
      let spaceAbove: number;
      if (scroller !== null) {
        const cRect = scroller.getBoundingClientRect();
        spaceBelow = cRect.bottom - wrapRect.bottom;
        spaceAbove = wrapRect.top - cRect.top;
      } else {
        spaceBelow = window.innerHeight - wrapRect.bottom;
        spaceAbove = wrapRect.top;
      }
      setDropUp(spaceBelow < estH && spaceAbove > spaceBelow);
    });
    return () => cancelAnimationFrame(raf);
  }, [open, wrapRef, popRef]);
  return dropUp;
}

export function Select(props: {
  readonly value: string;
  readonly options: readonly SelectOption[];
  readonly disabled?: boolean;
  /** env 覆盖禁编提示（data-tip 全局单例气泡面，§13.1 规则 2） */
  readonly title?: string;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  /** 包裹层附加类(工具栏作用域/项目下拉定宽——sx-dd-fixed 150px,
   *  超长项目名 ellipsis 截断;不随内容伸缩) */
  readonly className?: string;
  /** 禁用触发器与选项的全局 data-tip 气泡（短文本完整可见时无需冗余 hover 提示） */
  readonly noTip?: boolean;
  /** 弹层顶部筛选输入框（执行器等候选多的下拉；输入即过滤，保留 ✓ 选中与翻转） */
  readonly filterable?: boolean;
  readonly filterPlaceholder?: string;
  readonly onChange: (v: string) => void;
}): JSX.Element {
  const { value, options, disabled = false, title, ariaLabel, placeholder, className, noTip = false, filterable = false, filterPlaceholder, onChange } = props;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [filter, setFilter] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  /** 弹层翻转(「下拉显示不全就翻转显示到上面」):useDropUp 单点(Select/MultiSelect 共用) */
  const dropUp = useDropUp(open, wrapRef, popRef);
  const needle = filter.trim().toLowerCase();
  const shownOptions = filterable && needle !== ''
    ? options.filter((o) => `${o.v} ${o.l} ${o.desc ?? ''}`.toLowerCase().includes(needle))
    : options;
  const closeList = (): void => {
    setOpen(false);
    setFilter('');
  };
  const openList = (): void => {
    if (filterable) setFilter('');
    setOpen(true);
  };

  /** 外点收：mousedown 在包裹外即收（trigger 点击自身由 toggle 先行，不双触发） */
  useEffect(() => {
    if (!open) return;
          // 外点收语义(与 SessionRowMenu 弹层/归档 morph 各表其面):本件=容器外 mousedown 即收,
          // 不监听滚动/resize(下拉锚定文档流内,无 fixed 裁切面)

    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current !== null && !wrapRef.current.contains(e.target as Node)) closeList();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  /** 开弹层即激活当值行并滚入视口（键盘导航起点=当前值；翻转测量在 useDropUp 单点；筛选态聚焦筛选框） */
  useEffect(() => {
    if (!open) return;
    if (filterable) {
      setActive(0);
      filterRef.current?.focus();
      return;
    }
    const idx = options.findIndex((o) => o.v === value);
    setActive(idx >= 0 ? idx : 0);
    activeRef.current?.scrollIntoView?.({ block: 'nearest' }); // jsdom 无此 API——可选调用(真实浏览器内滚动定位)
    // options/value 在场期不变（弹层开着上层不改值），只随 open 跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = (v: string): void => {
    closeList();
    onChange(v);
  };

  const onTriggerKey = (e: React.KeyboardEvent): void => {
    // Esc 收弹层：焦点在 trigger 时 list 的 onKeyDown 收不到，不能让 Esc 冒泡到
    // 页面级监听（定时任务配置页会误退回列表）
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      closeList();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openList();
    }
  };

  const moveActive = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeList();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(shownOptions.length - 1, i + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const o = shownOptions[active] ?? shownOptions[0];
      if (o !== undefined) pick(o.v);
    }
  };

  const renderOption = (o: SelectOption, i: number): JSX.Element => {
    const OptIcon = o.icon;
    return (
      <li key={o.v}>
        <button
          type="button"
          role="option"
          aria-selected={o.v === value}
          className={`sx-dd-opt${i === active ? ' active' : ''}`}
          ref={o.v === value ? activeRef : undefined}
          data-tip={noTip ? undefined : o.l} /* 长项目名省略后 hover 显全名;data-tip=
                            项目统一气泡面(全局单例层),title 原生提示与项目风格不合已退役 */
          onMouseEnter={() => setActive(i)}
          onClick={() => pick(o.v)}
        >
          {o.leading !== undefined && <span className="sx-dd-opt-leading" aria-hidden="true">{o.leading}</span>}
          {OptIcon !== undefined && <OptIcon size={14} strokeWidth={1.75} aria-hidden="true" className="sx-dd-opt-icon" />}
          <span className="sx-dd-opt-body">
            <span className="sx-dd-opt-label">{o.l}</span>
            {o.desc !== undefined && <span className="sx-dd-opt-desc">{o.desc}</span>}
          </span>
          {o.v === value && <span className="sx-dd-opt-check" aria-hidden="true">✓</span>}
        </button>
      </li>
    );
  };

  const current = options.find((o) => o.v === value);
  const listId = useId();
  const CurrentIcon = current?.icon;
  const filterLabel = filterPlaceholder ?? msg('common.action.filter');
  return (
    <div className={className === undefined ? 'sx-dd' : `sx-dd ${className}`} ref={wrapRef}>
      <button
        type="button"
        className="sx-dd-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        data-tip={noTip ? undefined : title}
        onClick={() => { if (open) closeList(); else openList(); }}
        onKeyDown={onTriggerKey}
      >
        {/* 当值平台图标(「选中显示对应平台的图标」;缺席行零变化);leading 自定义标记优先 */}
        {current?.leading !== undefined && <span className="sx-dd-opt-leading" aria-hidden="true">{current.leading}</span>}
        {CurrentIcon !== undefined && <CurrentIcon size={14} strokeWidth={1.75} aria-hidden="true" className="sx-dd-opt-icon" />}
        <span className={`sx-dd-value${current === undefined ? ' placeholder' : ''}`}>{current?.l ?? placeholder ?? ''}</span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div ref={popRef} className={`sx-dd-pop${filterable ? ' sx-dd-filter-pop' : ''}${dropUp ? ' sx-dd-pop-up' : ''}`}>
          {filterable && (
            <div className="sx-dd-filter">
              <Search size={14} strokeWidth={1.75} aria-hidden="true" />
              <input
                ref={filterRef}
                type="text"
                className="sx-dd-filter-input"
                aria-label={filterLabel}
                placeholder={filterLabel}
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setActive(0);
                }}
                onKeyDown={moveActive}
              />
            </div>
          )}
          <ul className="sx-dd-options" role="listbox" id={listId} aria-label={ariaLabel} onKeyDown={moveActive}>
            {filterable && shownOptions.length === 0 && <li className="sx-dd-empty">{msg('common.status.noMatches')}</li>}
            {shownOptions.map(renderOption)}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Combo 建议面容量（开放值集只提示不穷举——自由键入恒合法） */
const COMBO_SUGGEST_CAP = 8;

export function Combo(props: {
  readonly value: string;
  readonly suggestions: readonly string[];
  readonly disabled?: boolean;
  readonly title?: string;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly onChange: (v: string) => void;
  /** 提交回调(自动保存轮):失焦/Enter 时携带当值上抛——文本类控件不逐键保存,落焦即存 */
  readonly onCommit?: (v: string) => void;
}): JSX.Element {
  const { value, suggestions, disabled = false, title, ariaLabel, placeholder, onChange, onCommit } = props;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  /** 建议=当值非空按包含过滤，空值全量（截前 8）；当值已在集内仍显示（可改选他项） */
  const needle = value.trim().toLowerCase();
  const filtered = (needle === '' ? suggestions : suggestions.filter((s) => s.toLowerCase().includes(needle))).slice(0, COMBO_SUGGEST_CAP);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current !== null && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="sx-dd sx-combo" ref={wrapRef}>
      <input
        type="text"
        className="sx-setting-input sx-combo-input"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        data-tip={title}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          onCommit?.(value);
        }}
        onChange={(e) => {
          setOpen(true);
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); // Enter=提交(经 blur 单路径)
        }}
      />
      {open && !disabled && filtered.length > 0 && (
        <ul className="sx-dd-pop sx-combo-pop" role="listbox" aria-label={`${ariaLabel} suggestions`}>
          {filtered.map((s) => (
            <li key={s}>
              <button type="button" role="option" aria-selected={s === value} className="sx-dd-opt" onMouseDown={(e) => e.preventDefault()} onClick={() => {
                setOpen(false);
                onChange(s);
              }}>
                <span className="sx-dd-opt-label">{s}</span>
                {s === value && <span className="sx-dd-opt-check" aria-hidden="true">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** SecretInput 密钥回显输入（「密钥可回显」）：password/明文显隐切换（眼睛钮）；
 *  值受控上层持——回显已存值由上层播种。布局复用路径行 sx-setting-path（输入+右缘钮） */
export function SecretInput(props: {
  readonly value: string;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly autoComplete?: string;
  readonly onChange: (v: string) => void;
}): JSX.Element {
  const { value, ariaLabel, placeholder, disabled = false, autoComplete = 'off', onChange } = props;
  const [shown, setShown] = useState(false);
  return (
    <div className="sx-setting-path">
      <input
        type={shown ? 'text' : 'password'}
        className="sx-setting-input"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete={autoComplete}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="sx-setting-path-btn"
        aria-label={`${shown ? msg('common.action.hide') : msg('common.action.show')} ${ariaLabel}`}
        aria-pressed={shown}
        disabled={disabled}
        onClick={() => setShown((s) => !s)}
      >
        {shown ? <EyeOff size={14} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={14} strokeWidth={1.75} aria-hidden="true" />}
      </button>
    </div>
  );
}

/**
 * MultiSelect 多选下拉（「聊天命令配置——一个下拉多选（每项的命令以及
 * 说明）」）：Select 同构弹层克隆——trigger 显摘要（全选=「全部」/空=「不开启」/部分=已选名
 * 逗号连），弹层 checkbox 行（Check 图标勾选标），点击行即翻转勾选（弹层不收，连续多选）；
 * 外点收/Esc 收；翻转测量与 Select 同款（最近滚动容器上下空间,jsdom 零 rect 不触发）。纯受控。
 */
export function MultiSelect(props: {
  readonly values: readonly string[];
  readonly options: readonly SelectOption[];
  readonly ariaLabel: string;
  readonly allLabel: { en: string; zh: string };
  readonly noneLabel: { en: string; zh: string };
  readonly onChange: (next: string[]) => void;
}): JSX.Element {
  const { values, options, ariaLabel, allLabel, noneLabel, onChange } = props;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLUListElement | null>(null);
  /** 翻转测量（useDropUp 单点,与 Select 同款） */
  const dropUp = useDropUp(open, wrapRef, popRef);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current !== null && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const toggle = (v: string): void => {
    onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
  };
  /** trigger 摘要:全选=「全部」/空=「不开启」/部分=已选项名逗号连 */
  const summary =
    values.length === options.length
      ? t(allLabel.en, allLabel.zh)
      : values.length === 0
        ? t(noneLabel.en, noneLabel.zh)
        : options
            .filter((o) => values.includes(o.v))
            .map((o) => o.l)
            .join('、');
  const listId = useId();
  return (
    <div className="sx-dd" ref={wrapRef}>
      <button
        type="button"
        className="sx-dd-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="sx-dd-value">{summary}</span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul ref={popRef} className={`sx-dd-pop${dropUp ? ' sx-dd-pop-up' : ''}`} role="listbox" aria-multiselectable="true" id={listId} aria-label={ariaLabel}>
          {options.map((o) => {
            const on = values.includes(o.v);
            return (
              <li key={o.v}>
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`sx-dd-opt${on ? ' selected' : ''}`}
                  title={o.l} /* 命令+说明双段:原生 title 折行展示说明(data-tip 单例气泡不折行) */
                  onClick={() => toggle(o.v)}
                >
                  <span className={`sx-dd-multi-box${on ? ' on' : ''}`} aria-hidden="true">
                    {on && <span className="sx-dd-multi-check">✓</span>}
                  </span>
                  <span className="sx-dd-opt-label">{o.l}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
