import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Cpu, Search } from 'lucide-react';
import { baseModelName } from './ui-util';
import { EffortSlider } from './effort-slider';
import { t } from './i18n';
import { openSettingsPane } from './ui-util';
import { useClampedPopup } from './use-clamped-popup';

/** 模型弹层选项（会话模型面与欢迎页/定时 SettingsView choices 的公共消费形）：
 *  id=`<provider>/<model>`；supportsImages=生效视觉能力位（有则行内「视觉」提示） */
export interface ModelMenuChoice {
  id: string;
  /** 配置的模型标识（可含 /；显示名缺省回退用） */
  model?: string;
  /** 显示名称（模型弹窗配置，仅展示用；缺省回退 model → id 末段） */
  displayName?: string;
  effort?: string;
  supportsImages?: boolean;
  /** 源名（欢迎页/定时 choices 直带；会话面缺省，由 id 前缀派生） */
  provider?: string;
}

interface ModelMenuGroup {
  provider: string;
  items: ModelMenuChoice[];
}

/** provider 分组键单点：优先源字段，缺省从 id 前缀派生（会话 face 的 choices 不带 provider） */
function providerOf(c: ModelMenuChoice): string {
  if (c.provider !== undefined && c.provider !== '') return c.provider;
  const cut = c.id.lastIndexOf('/');
  return cut > 0 ? c.id.slice(0, cut) : t('Models', '模型');
}

/** 显示名单点：配置显示名优先 → model → id 末段（模型弹窗「显示名称」即用户面全量同源） */
export function modelLabelOf(c: Pick<ModelMenuChoice, 'id' | 'model' | 'displayName'>): string {
  if (c.displayName !== undefined && c.displayName !== '') return c.displayName;
  if (c.model !== undefined && c.model !== '') return c.model;
  return baseModelName(c.id);
}

/** 当前选择解析：精确 id 优先，缺省按显示名/model/id 末段回落（欢迎页 defaultModel 可能不带前缀） */
export function currentChoiceOf(choices: ReadonlyArray<ModelMenuChoice>, current: string | undefined): ModelMenuChoice | undefined {
  if (current === undefined || current === '') return undefined;
  const exact = choices.find((c) => c.id === current);
  if (exact !== undefined) return exact;
  return choices.find((c) => modelLabelOf(c) === current)
    ?? choices.find((c) => c.model !== undefined && c.model === current)
    ?? choices.find((c) => baseModelName(c.id) === baseModelName(current));
}

/**
 * 模型菜单（2026-12-11 用户裁定「顶部固定筛选框+右侧模型管理入口；下面按 provider 分组、
 * provider 作组头；展开时默认定位到选中的模型」）：
 * - 顶部固定：搜索框（全局匹配 provider / 模型 id）+ 模型管理图标（打开设置「模型与提供方」）；
 * - 单列按 provider 分段保序（源序 × 模型序），组头吸顶；
 * - 列表限高内滚，搜索框与思考强度滑块固定在弹层上下沿；
 * - 展开即把当前模型滚到列表可视区中部（瞬跳，禁平滑）；
 * - 行名=配置显示名称(displayName),缺省模型标识 model;搜索兼容显示名/模型标识/源名;
 * - 当前项 ✓+强调色（精确 id 优先，缺省回落显示名/model 比对——欢迎页 defaultModel 可能不带前缀）；
 * - 视觉能力为真的模型带「视觉」chip（样式沿用既有能力 chip 语言）。
 * 欢迎页、定时任务配置与会话输入框共用同一弹层（行为与数据面同源）。
 */
export function ModelMenu({
  choices,
  current,
  effort,
  onPick,
  onEffort,
  onManage,
  leading,
  className,
  ariaLabel = 'model menu',
}: {
  choices: ReadonlyArray<ModelMenuChoice>;
  /** 当前生效模型（selModel ?? defaultModel；undefined=全走缺省兜底显示面） */
  current: string | undefined;
  effort: string;
  onPick: (id: string, effort?: string) => void;
  onEffort: (e: string) => void;
  /** 管理模型入口点击后的宿主收口（关弹层等；设置跳转由组件内窗口事件单点触发） */
  onManage?: () => void;
  /** 筛选框下侧固定行（2026-12-11 用户裁定「sunx 群聊的模型框换成分组的，只不过筛选框下侧
   *  固定一个跟随成员的选项」）：不参与搜索过滤、不随列表滚动，恒显；active=当前生效（✓） */
  leading?: { label: string; active: boolean; onPick: () => void };
  /** 附加类（定时任务配置页用独立选择器做外点收） */
  className?: string;
  ariaLabel?: string;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const popRef = useRef<HTMLDivElement | null>(null);
  const currentRef = useRef<HTMLButtonElement | null>(null);
  /** 弹层展开期按主区/定时层边界动态收口宽度与左右位置（底部三弹层同一 hook/同一首选宽） */
  useClampedPopup(true, popRef);
  const currentId = useMemo(() => currentChoiceOf(choices, current)?.id, [choices, current]);
  /** 展开时定位到选中模型（滚到列表可视区中部；瞬跳,禁平滑——全局定位纪律） */
  useLayoutEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'center' });
  }, []);
  const groups = useMemo<ModelMenuGroup[]>(() => {
    const q = query.trim().toLowerCase();
    const byProvider = new Map<string, ModelMenuChoice[]>();
    for (const c of choices) {
      const provider = providerOf(c);
      const shownName = modelLabelOf(c);
      const hit = q === '' || provider.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || shownName.toLowerCase().includes(q);
      if (!hit) continue;
      const cur = byProvider.get(provider);
      if (cur === undefined) byProvider.set(provider, [c]);
      else cur.push(c);
    }
    return [...byProvider].map(([provider, items]) => ({ provider, items }));
  }, [choices, query]);
  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <div ref={popRef} className={`sx-menu-pop pill-pop pill-pop-right pill-pop-tall model-menu${className !== undefined ? ` ${className}` : ''}`} role="menu" aria-label={ariaLabel} onKeyDown={(e) => e.stopPropagation()}>
      <div className="model-menu-top">
        <div className="model-menu-search">
          <Search size={14} strokeWidth={1.75} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('Search models', '搜索模型')}
            placeholder={t('Search models…', '搜索模型…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') e.preventDefault(); // 弹层在 composer 表单内:回车只筛选,不触发发送
            }}
            spellCheck={false}
          />
        </div>
        <button
          type="button"
          className="sx-iconbtn model-menu-manage"
          aria-label={t('Manage models', '管理模型')}
          data-tip={t('Manage models', '管理模型')}
          onClick={() => {
            openSettingsPane('providers');
            onManage?.();
          }}
        >
          <Cpu size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {leading !== undefined && (
        <div className="model-menu-leading">
          <button type="button" role="menuitem" className={`sx-menuitem${leading.active ? ' current' : ''}`} onClick={leading.onPick}>
            {leading.label}
          </button>
        </div>
      )}
      <div className="model-menu-scroll">
        {groups.map((g) => (
          <div className="model-menu-group" key={g.provider} role="group" aria-label={g.provider}>
            <div className="model-menu-group-head">{g.provider}</div>
            {g.items.map((c) => (
              <button
                key={c.id}
                type="button"
                role="menuitem"
                className={`sx-menuitem${currentId !== undefined && c.id === currentId ? ' current' : ''}`}
                ref={currentId !== undefined && c.id === currentId ? currentRef : undefined}
                data-tip={c.id}
                onClick={() => onPick(c.id, c.effort)}
              >
                <span className="model-menu-name">{modelLabelOf(c)}</span>
                {c.supportsImages === true && <span className="sx-provider-chip model-menu-vision">{t('Vision', '视觉')}</span>}
              </button>
            ))}
          </div>
        ))}
        {shown === 0 && <div className="model-menu-empty">{t('No matching models', '无匹配模型')}</div>}
      </div>
      <EffortSlider value={effort} onChange={onEffort} />
    </div>
  );
}
