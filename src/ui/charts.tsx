/**
 * Small SVG chart kit. Rules followed throughout (see README "Design notes"):
 * one y-axis per chart, 2px lines, thin bars with a 4px rounded data-end, hairline solid grid,
 * text in text colours (never the series colour), a legend whenever there are 2+ series,
 * a crosshair / per-mark tooltip, and a table view behind every chart.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Table2, ChartLine } from 'lucide-react';
import { fmtDate, fmtInt } from '../data/format';
import { cx } from './kit';

export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const DEEMPH = '#c9cdd2';
/** ordinal blue ramp (light -> dark); lightest step still clears 2:1 on white */
export const ORDINAL = ['#84b9f3', '#519ced', '#257de0', '#1b64be', '#0f4a96'];

/** Colour follows the entity: a campaign keeps its hue everywhere, whatever the filter or sort. */
export function campaignColor(campaignId: string, allIds: string[]): string {
  const i = [...allIds].sort().indexOf(campaignId);
  return i >= 0 && i < SERIES.length ? SERIES[i] : DEEMPH;
}

export function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver((entries) => setW(Math.round(entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (max === min) max = min + 1;
  const span = max - min;
  const step0 = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.5; v += step) ticks.push(Number(v.toFixed(10)));
  return ticks;
}

// ---------------------------------------------------------------------------------------------
// Frame with legend + chart/table toggle
// ---------------------------------------------------------------------------------------------
export interface TableSpec {
  columns: string[];
  rows: Array<Array<string | number | null>>;
}

export function ChartFrame({ legend, table, children, note }: { legend?: Array<{ label: string; color: string; dashed?: boolean; kind?: 'line' | 'rect' }>; table?: TableSpec; children: ReactNode; note?: ReactNode }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <div>
      <div className="mb-1.5 flex min-h-[20px] items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {(legend ?? []).map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-2">
              {l.kind === 'rect' ? (
                <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: l.color }} />
              ) : (
                <svg width="16" height="8" aria-hidden>
                  <line x1="0" y1="4" x2="16" y2="4" stroke={l.color} strokeWidth="2" strokeLinecap="round" strokeDasharray={l.dashed ? '4 3' : undefined} />
                </svg>
              )}
              {l.label}
            </span>
          ))}
        </div>
        {table && (
          <button onClick={() => setShowTable((s) => !s)} className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-ink-2 hover:bg-[#eff0f2] hover:text-ink" aria-pressed={showTable}>
            {showTable ? <ChartLine size={12} /> : <Table2 size={12} />}
            {showTable ? 'Chart' : 'Table'}
          </button>
        )}
      </div>
      {showTable && table ? (
        <div className="max-h-72 overflow-auto rounded-lg border border-hair">
          <table className="w-full border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr>
                {table.columns.map((c, i) => (
                  <th key={c} className={cx('th', i > 0 && 'text-right')}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, j) => (
                    <td key={j} className={cx('td', j > 0 && 'num')}>
                      {v == null ? '—' : typeof v === 'number' ? fmtInt(v) : v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
      {note && <p className="mt-1.5 text-[11px] leading-snug text-ink-3">{note}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Line chart over dates
// ---------------------------------------------------------------------------------------------
export interface LineSeries {
  id: string;
  label: string;
  color: string;
  values: Array<number | null>;
  dashed?: boolean;
  /** step interpolation (used for goals that change on a date) */
  step?: boolean;
  /** soft area wash under the line (single-series emphasis) */
  area?: boolean;
  /** leave out of the end-label set */
  quiet?: boolean;
}

export function LineChart({
  x,
  series,
  height = 220,
  yFormat = fmtInt,
  markers = [],
  endLabels = true,
  yMax,
}: {
  x: string[];
  series: LineSeries[];
  height?: number;
  yFormat?: (n: number) => string;
  markers?: Array<{ x: string; label: string }>;
  endLabels?: boolean;
  yMax?: number;
}) {
  const [ref, width] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const labelled = endLabels ? series.filter((s) => !s.quiet) : [];
  const m = { top: 14, right: labelled.length ? 62 : 14, bottom: 24, left: 46 };
  const w = Math.max(120, width);
  const iw = w - m.left - m.right;
  const ih = height - m.top - m.bottom;
  const max = useMemo(() => {
    let mx = 0;
    for (const s of series) for (const v of s.values) if (v != null && v > mx) mx = v;
    return yMax ?? (mx || 1);
  }, [series, yMax]);
  const ticks = niceTicks(0, max, 4);
  const top = Math.max(ticks[ticks.length - 1], max);
  const xs = (i: number) => m.left + (x.length <= 1 ? iw / 2 : (i / (x.length - 1)) * iw);
  const ys = (v: number) => m.top + ih - (v / top) * ih;

  const path = (s: LineSeries): string => {
    let d = '';
    let pen = false;
    let prevY = 0;
    s.values.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      const px = xs(i);
      const py = ys(v);
      if (!pen) d += `M${px.toFixed(1)},${py.toFixed(1)}`;
      else if (s.step) d += `H${px.toFixed(1)}V${py.toFixed(1)}`;
      else d += `L${px.toFixed(1)},${py.toFixed(1)}`;
      pen = true;
      prevY = py;
    });
    void prevY;
    return d;
  };
  const areaPath = (s: LineSeries): string => {
    const pts = s.values.map((v, i) => (v == null ? null : [xs(i), ys(v)] as const)).filter(Boolean) as Array<readonly [number, number]>;
    if (pts.length < 2) return '';
    return `M${pts[0][0]},${ys(0)}` + pts.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('') + `L${pts[pts.length - 1][0]},${ys(0)}Z`;
  };
  const lastIdx = (s: LineSeries) => {
    for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i] != null) return i;
    return -1;
  };

  // x ticks: evenly spaced, as many as fit without colliding (about one per 78px)
  const xt = useMemo(() => {
    const n = Math.max(2, Math.min(6, x.length, Math.floor(iw / 78)));
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(Math.round((i * (x.length - 1)) / Math.max(1, n - 1)));
    return [...new Set(out)];
  }, [x, iw]);

  // End labels: avoid collisions by spreading labels that are closer than 13px.
  const ends = labelled
    .map((s) => ({ s, i: lastIdx(s) }))
    .filter((e) => e.i >= 0)
    .map((e) => ({ ...e, y: ys(e.s.values[e.i] as number) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = Math.round(((px - m.left) / Math.max(1, iw)) * (x.length - 1));
    setHover(Math.max(0, Math.min(x.length - 1, i)));
  };

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg width={w} height={height} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Line chart" className="block touch-none">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.left} x2={m.left + iw} y1={ys(t)} y2={ys(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
              <text x={m.left - 6} y={ys(t) + 3.5} textAnchor="end" fontSize={10.5} fill="var(--text-secondary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {yFormat(t)}
              </text>
            </g>
          ))}
          {xt.map((i) => (
            <text key={i} x={xs(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === x.length - 1 ? 'end' : 'middle'} fontSize={10.5} fill="var(--text-secondary)">
              {fmtDate(x[i], false)}
            </text>
          ))}
          {markers.map((mk, mi) => {
            const i = x.indexOf(mk.x);
            if (i < 0) return null;
            // labels sit left of their line and step down a row each, so neighbouring markers never collide
            return (
              <g key={mk.label}>
                <line x1={xs(i)} x2={xs(i)} y1={m.top} y2={m.top + ih} stroke="var(--axis)" strokeWidth={1} />
                <text x={xs(i) - 4} y={m.top + ih - 5 - mi * 12} textAnchor="end" fontSize={10} fill="var(--text-secondary)">
                  {mk.label}
                </text>
              </g>
            );
          })}
          {series.filter((s) => s.area).map((s) => (
            <path key={`a-${s.id}`} d={areaPath(s)} fill={s.color} opacity={0.1} />
          ))}
          {series.map((s) => (
            <path key={s.id} d={path(s)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '5 4' : undefined} />
          ))}
          {ends.map(({ s, i, y }) => (
            <g key={`e-${s.id}`}>
              <circle cx={xs(i)} cy={ys(s.values[i] as number)} r={4} fill={s.color} stroke="var(--surface-1)" strokeWidth={2} />
              <text x={xs(i) + 8} y={y + 3.5} fontSize={10.5} fontWeight={600} fill="var(--text-primary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {yFormat(s.values[i] as number)}
              </text>
            </g>
          ))}
          {hover != null && (
            <g pointerEvents="none">
              <line x1={xs(hover)} x2={xs(hover)} y1={m.top} y2={m.top + ih} stroke="#8a8a8a" strokeWidth={1} />
              {series.map((s) =>
                s.values[hover] == null ? null : <circle key={s.id} cx={xs(hover)} cy={ys(s.values[hover] as number)} r={4} fill={s.color} stroke="var(--surface-1)" strokeWidth={2} />,
              )}
            </g>
          )}
        </svg>
      )}
      {hover != null && width > 0 && (
        <div
          className="pointer-events-none absolute z-20 min-w-[150px] rounded-lg bg-white px-2.5 py-2 text-[11.5px] shadow-pop"
          style={{ top: 6, left: xs(hover) > w / 2 ? undefined : xs(hover) + 12, right: xs(hover) > w / 2 ? w - xs(hover) + 12 : undefined }}
        >
          <div className="mb-1 font-semibold text-ink">{fmtDate(x[hover])}</div>
          {series.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 py-px">
              <span className="inline-flex items-center gap-1.5 text-ink-2">
                <svg width="12" height="6" aria-hidden>
                  <line x1="0" y1="3" x2="12" y2="3" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? '3 2' : undefined} />
                </svg>
                {s.label}
              </span>
              <span className="font-semibold tabular-nums text-ink">{s.values[hover] == null ? '—' : yFormat(s.values[hover] as number)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Columns (one series over an ordered x; supports negative values)
// ---------------------------------------------------------------------------------------------
export function ColumnChart({ data, height = 150, color = SERIES[0], yFormat = fmtInt, xFormat = (s: string) => s, highlight }: { data: Array<{ x: string; y: number; note?: string }>; height?: number; color?: string; yFormat?: (n: number) => string; xFormat?: (x: string) => string; highlight?: (x: string) => boolean }) {
  const [ref, width] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const m = { top: 10, right: 8, bottom: 22, left: 46 };
  const w = Math.max(120, width);
  const iw = w - m.left - m.right;
  const ih = height - m.top - m.bottom;
  const max = Math.max(1, ...data.map((d) => d.y));
  const min = Math.min(0, ...data.map((d) => d.y));
  const ticks = niceTicks(min, max, 3);
  const lo = Math.min(ticks[0], min);
  const hi = Math.max(ticks[ticks.length - 1], max);
  const ys = (v: number) => m.top + ih - ((v - lo) / (hi - lo)) * ih;
  const band = iw / Math.max(1, data.length);
  const bw = Math.max(1, Math.min(24, band - 2));
  const n = Math.max(2, Math.min(6, data.length, Math.floor(iw / 78)));
  const xt = [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (data.length - 1)) / Math.max(1, n - 1))))];
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg width={w} height={height} role="img" aria-label="Column chart" className="block" onPointerLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.left} x2={m.left + iw} y1={ys(t)} y2={ys(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
              <text x={m.left - 6} y={ys(t) + 3.5} textAnchor="end" fontSize={10.5} fill="var(--text-secondary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {yFormat(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x0 = m.left + i * band + (band - bw) / 2;
            const y0 = ys(Math.max(0, d.y));
            const h = Math.abs(ys(d.y) - ys(0));
            const r = Math.min(4, bw / 2, h);
            const up = d.y >= 0;
            const fill = highlight ? (highlight(d.x) ? color : DEEMPH) : color;
            // rounded data-end, square at the baseline
            const pathD = up
              ? `M${x0},${y0 + h}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + bw - r}Q${x0 + bw},${y0} ${x0 + bw},${y0 + r}V${y0 + h}Z`
              : `M${x0},${y0}V${y0 + h - r}Q${x0},${y0 + h} ${x0 + r},${y0 + h}H${x0 + bw - r}Q${x0 + bw},${y0 + h} ${x0 + bw},${y0 + h - r}V${y0}Z`;
            return (
              <g key={d.x}>
                {h > 0 && <path d={pathD} fill={fill} opacity={hover === i ? 0.75 : 1} />}
                <rect x={m.left + i * band} y={m.top} width={band} height={ih} fill="transparent" onPointerEnter={() => setHover(i)} />
              </g>
            );
          })}
          {xt.map((i) => (
            <text key={i} x={m.left + i * band + band / 2} y={height - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize={10.5} fill="var(--text-secondary)">
              {xFormat(data[i].x)}
            </text>
          ))}
        </svg>
      )}
      {hover != null && width > 0 && data[hover] && (
        <div className="pointer-events-none absolute z-20 rounded-lg bg-white px-2.5 py-1.5 text-[11.5px] shadow-pop" style={{ top: 4, left: m.left + hover * band > w / 2 ? undefined : m.left + hover * band + band + 6, right: m.left + hover * band > w / 2 ? w - (m.left + hover * band) + 6 : undefined }}>
          <span className="font-semibold tabular-nums text-ink">{yFormat(data[hover].y)}</span> <span className="text-ink-2">{xFormat(data[hover].x)}</span>
          {data[hover].note && <div className="text-ink-2">{data[hover].note}</div>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Ranked horizontal bars
// ---------------------------------------------------------------------------------------------
export interface BarRow {
  key: string;
  label: string;
  value: number | null;
  sub?: string;
  /** emphasis colouring: accent for the rows the story is about, grey for context */
  emphasis?: 'accent' | 'bad' | 'muted';
  onClick?: () => void;
}
export function BarList({ rows, format = fmtInt, benchmark, benchmarkLabel, max, labelWidth = 150 }: { rows: BarRow[]; format?: (n: number) => string; benchmark?: number | null; benchmarkLabel?: string; max?: number; labelWidth?: number }) {
  const mx = max ?? Math.max(1e-9, ...rows.map((r) => r.value ?? 0), benchmark ?? 0);
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="relative">
      <div className="space-y-1.5">
        {rows.map((r) => {
          const pct = r.value == null ? 0 : Math.max(0, r.value / mx);
          const fill = r.emphasis === 'bad' ? '#dc3c3d' : r.emphasis === 'muted' ? DEEMPH : SERIES[0];
          return (
            <div
              key={r.key}
              className={cx('group flex items-center gap-2 rounded-md px-1 py-0.5', r.onClick && 'cursor-pointer hover:bg-[#f4f5f7]')}
              onClick={r.onClick}
              onMouseEnter={() => setHover(r.key)}
              onMouseLeave={() => setHover(null)}
              title={r.sub}
            >
              <div className="shrink-0 truncate text-[12.5px] text-ink" style={{ width: labelWidth }}>
                {r.label}
              </div>
              <div className="relative h-[14px] flex-1">
                <div className="absolute inset-y-0 left-0 rounded-r-[4px] transition-all duration-300" style={{ width: `${pct * 100}%`, background: fill, opacity: hover && hover !== r.key ? 0.55 : 1 }} />
                {benchmark != null && <div className="absolute -inset-y-1 w-px bg-ink" style={{ left: `${Math.min(1, benchmark / mx) * 100}%` }} />}
              </div>
              <div className="w-[70px] shrink-0 text-right text-[12.5px] font-semibold tabular-nums text-ink">{r.value == null ? '—' : format(r.value)}</div>
            </div>
          );
        })}
      </div>
      {benchmark != null && (
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-2">
          <span className="inline-block h-3 w-px bg-ink" /> {benchmarkLabel ?? 'Portfolio'}: {format(benchmark)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Dumbbell: two shares per row on one axis (e.g. share of spend -> share of attendees)
// ---------------------------------------------------------------------------------------------
export function Dumbbell({ rows, fromLabel, toLabel, format }: { rows: Array<{ key: string; label: string; from: number | null; to: number | null; onClick?: () => void }>; fromLabel: string; toLabel: string; format: (n: number) => string }) {
  const max = Math.max(0.01, ...rows.flatMap((r) => [r.from ?? 0, r.to ?? 0])) * 1.08;
  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-[11.5px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#9dc8f7]" /> {fromLabel}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#1b64be]" /> {toLabel}
        </span>
      </div>
      <div className="space-y-2">
        {rows.map((r) => {
          const a = (r.from ?? 0) / max;
          const b = (r.to ?? 0) / max;
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          return (
            <div key={r.key} className={cx('flex items-center gap-2 rounded-md px-1', r.onClick && 'cursor-pointer hover:bg-[#f4f5f7]')} onClick={r.onClick} title={`${fromLabel} ${r.from == null ? '—' : format(r.from)} · ${toLabel} ${r.to == null ? '—' : format(r.to)}`}>
              <div className="w-[150px] shrink-0 truncate text-[12.5px]">{r.label}</div>
              <div className="relative h-4 flex-1">
                <div className="absolute top-1/2 h-px w-full -translate-y-1/2 bg-grid" />
                <div className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#c9dcf5]" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
                {r.from != null && <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#9dc8f7]" style={{ left: `${a * 100}%` }} />}
                {r.to != null && <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#1b64be]" style={{ left: `${b * 100}%` }} />}
              </div>
              <div className="w-[104px] shrink-0 text-right text-[12px] tabular-nums text-ink-2">
                {r.from == null ? '—' : format(r.from)} → <span className="font-semibold text-ink">{r.to == null ? '—' : format(r.to)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Sparkline + diverging heat colour
// ---------------------------------------------------------------------------------------------
export function Sparkline({ values, width = 84, height = 24, color = DEEMPH }: { values: number[]; width?: number; height?: number; color?: string }) {
  if (values.length < 2) return <svg width={width} height={height} />;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (width - 6) + 3, height - 3 - ((v - min) / span) * (height - 6)] as const);
  return (
    <svg width={width} height={height} aria-hidden>
      <path d={'M' + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={2.5} fill={SERIES[0]} />
    </svg>
  );
}

/**
 * Diverging blue <-> red background for "relative to portfolio" cells. Neutral grey at parity.
 * rel = own / benchmark. `higherIsBetter` flips the poles for cost metrics.
 */
export function heatColor(rel: number | null, higherIsBetter = true): string {
  if (rel == null || !Number.isFinite(rel)) return 'transparent';
  let d = Math.max(-1, Math.min(1, (rel - 1) / 0.5)); // ±50% saturates
  if (!higherIsBetter) d = -d;
  const a = Math.abs(d);
  if (a < 0.08) return '#f1f1f1';
  const blue = [37, 125, 224];
  const red = [220, 60, 61];
  const base = d > 0 ? blue : red;
  const alpha = 0.1 + a * 0.3;
  return `rgba(${base[0]},${base[1]},${base[2]},${alpha.toFixed(3)})`;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}
