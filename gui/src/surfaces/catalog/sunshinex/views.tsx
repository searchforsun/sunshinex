import { useId } from 'react';
import { msg } from '../../../i18n';
import { weightStyle, type BasicRenderArgs } from '../basic/helpers';

function stringOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return value === null || value === undefined ? '' : '';
}

function numberOf(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

interface NormalizedSeries {
  name: string;
  values: number[];
}

function normalizeSeries(raw: unknown): NormalizedSeries[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedSeries[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const obj = item as { name?: unknown; values?: unknown };
    const valuesRaw = Array.isArray(obj.values) ? obj.values : [];
    const values = valuesRaw.map(numberOf).filter((n): n is number => n !== null);
    if (values.length === 0) continue;
    out.push({ name: stringOf(obj.name), values });
  }
  return out;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

const SERIES_TONE_COUNT = 5;
function toneClass(kind: 'line' | 'bar' | 'dot' | 'swatch', index: number): string {
  return `sx-a2ui-chart-${kind} sx-a2ui-chart-s${index % SERIES_TONE_COUNT}`;
}

/** Chart：A2UI 标准之外的 Sunshinex 领域组件（line / bar，本地 SVG 渲染，主题令牌着色）。 */
export function ChartView({ props }: BasicRenderArgs): JSX.Element {
  const chartType = props.chartType === 'bar' ? 'bar' : 'line';
  const categories = Array.isArray(props.categories) ? props.categories.map(stringOf) : [];
  const series = normalizeSeries(props.series);
  const title = stringOf(props.title);
  const baseId = useId();

  if (categories.length === 0 || series.length === 0) {
    return (
      <figure className="sx-a2ui-chart" style={weightStyle(props.weight)}>
        <div className="sx-a2ui-chart-empty">{msg('surfaces.chart.noData')}</div>
      </figure>
    );
  }

  const W = 640;
  const H = 240;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 40;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const all = series.flatMap((s) => s.values);
  const maxValue = Math.max(1, ...all);
  const minValue = Math.min(0, ...all);
  const range = Math.max(1e-9, maxValue - minValue);
  const yOf = (value: number): number => padT + (1 - (value - minValue) / range) * plotH;
  const count = categories.length;
  const xBand = (index: number): number => padL + ((index + 0.5) / count) * plotW;
  const xLine = (index: number): number => padL + (count <= 1 ? plotW / 2 : (index / (count - 1)) * plotW);
  const barGroupWidth = Math.min(28, (plotW / count) * 0.72);
  const barWidth = Math.max(2, barGroupWidth / Math.max(1, series.length));
  const yTicks = [minValue, minValue + range / 2, maxValue];

  return (
    <figure className="sx-a2ui-chart" style={weightStyle(props.weight)}>
      {title !== '' && <figcaption className="sx-a2ui-chart-title">{title}</figcaption>}
      <div className="sx-a2ui-chart-canvas">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title !== '' ? title : msg('surfaces.chart.label')}>
          {yTicks.map((tick, i) => (
            <g key={`${baseId}-tick-${i}`}>
              <line className="sx-a2ui-chart-grid" x1={padL} x2={W - padR} y1={yOf(tick)} y2={yOf(tick)} />
              <text className="sx-a2ui-chart-axis" x={padL - 8} y={yOf(tick) + 4} textAnchor="end">
                {Number.isInteger(tick) ? String(tick) : tick.toFixed(1)}
              </text>
            </g>
          ))}
          {categories.map((category, i) => (
            <text key={`${baseId}-cat-${i}`} className="sx-a2ui-chart-axis" x={xBand(i)} y={H - 12} textAnchor="middle">
              {category.length > 14 ? `${category.slice(0, 13)}...` : category}
            </text>
          ))}
          {series.map((s, si) => {
            if (chartType === 'bar') {
              const groupLeft = xBand(0) - barGroupWidth / 2;
              return (
                <g key={`${baseId}-series-${si}`}>
                  {s.values.slice(0, count).map((value, i) => {
                    const barX = groupLeft + (xBand(i) - xBand(0)) + si * barWidth;
                    const y = yOf(value);
                    const h = Math.max(0, padT + plotH - y);
                    return <rect key={i} className={toneClass('bar', si)} x={barX} y={y} width={Math.max(1, barWidth - 2)} height={h} rx={3} />;
                  })}
                </g>
              );
            }
            const points = s.values
              .slice(0, count)
              .map((value, i) => `${xLine(i).toFixed(1)},${yOf(value).toFixed(1)}`)
              .join(' ');
            return (
              <g key={`${baseId}-series-${si}`}>
                <polyline className={toneClass('line', si)} fill="none" points={points} />
                {s.values.slice(0, count).map((value, i) => (
                  <circle key={i} className={toneClass('dot', si)} cx={xLine(i)} cy={yOf(value)} r={3.5} />
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="sx-a2ui-chart-legend">
        {series.map((s, si) => (
          <span key={`${baseId}-legend-${si}`} className="sx-a2ui-chart-legend-item">
            <span className={toneClass('swatch', si)} aria-hidden="true" />
            {s.name !== '' ? s.name : msg('surfaces.chart.series')}
          </span>
        ))}
      </div>
    </figure>
  );
}

interface ColumnDef {
  key: string;
  label: string;
}

/** Table：从绑定数据渲染只读表格（React 文本转义；横向滚动走块内 wrap）。 */
export function TableView({ props }: BasicRenderArgs): JSX.Element {
  const rawColumns = Array.isArray(props.columns) ? props.columns : [];
  const columns: ColumnDef[] = rawColumns
    .map((raw) => {
      if (typeof raw !== 'object' || raw === null) return null;
      const obj = raw as { key?: unknown; label?: unknown };
      const key = stringOf(obj.key);
      if (key === '') return null;
      const label = stringOf(obj.label);
      return { key, label: label !== '' ? label : key };
    })
    .filter((c): c is ColumnDef => c !== null);
  const rows = Array.isArray(props.rows) ? props.rows : [];
  const caption = stringOf(props.caption);
  return (
    <figure className="sx-a2ui-table" style={weightStyle(props.weight)}>
      {caption !== '' && <figcaption className="sx-a2ui-table-caption">{caption}</figcaption>}
      <div className="sx-a2ui-table-wrap">
        <table className="sx-a2ui-table-el">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const obj = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {};
              return (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key}>{cellText(obj[c.key])}</td>
                  ))}
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={Math.max(1, columns.length)} className="sx-a2ui-table-empty">{msg('surfaces.table.noRows')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
