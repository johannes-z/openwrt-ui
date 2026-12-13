export interface Series {
  label: string;
  color: string;
  values: number[];
}

const W = 600;
const H = 160;

function niceMax(v: number) {
  if (v <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp;
}

// Fixed-size SVG line chart; the y-axis scales to the data and `points` sets the visible window.
export function Chart(props: {
  series: Series[];
  points: number;
  format: (v: number) => string;
  max?: number;
  stacked?: boolean;
}) {
  const { series, points } = props;
  const stacked = props.stacked ? stack(series) : series;
  const peak = Math.max(0, ...stacked.flatMap((s) => s.values));
  const max = props.max ?? niceMax(peak);
  const x = (i: number, n: number) => ((points - n + i) / (points - 1)) * W;
  const y = (v: number) => H - (Math.min(v, max) / max) * H;
  const path = (vals: number[]) =>
    vals.map((v, i) => `${i ? 'L' : 'M'}${x(i, vals.length).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <div class="chart">
      <div class="chart-plot">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={series.map((s) => s.label).join(', ')}
        >
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} class="grid" />
          ))}
          {stacked.map((s, idx) => {
            const d = path(s.values);
            if (!d) return null;
            const area = props.stacked || stacked.length === 1;
            const lower = props.stacked && idx > 0 ? stacked[idx - 1]?.values : undefined;
            const n = s.values.length;
            const fill = lower
              ? `${d}${[...lower]
                  .reverse()
                  .map((v, i) => `L${x(n - 1 - i, n).toFixed(1)},${y(v).toFixed(1)}`)
                  .join('')}Z`
              : `${d}L${x(n - 1, n).toFixed(1)},${H}L${x(0, n).toFixed(1)},${H}Z`;
            return (
              <g key={s.label}>
                {area && <path d={fill} fill={s.color} opacity="0.15" />}
                <path d={d} fill="none" stroke={s.color} stroke-width="2" vector-effect="non-scaling-stroke" />
              </g>
            );
          })}
        </svg>
        <span class="chart-max">{props.format(max)}</span>
      </div>
      <div class="legend">
        {series.map((s) => (
          <span key={s.label}>
            <i style={{ background: s.color }} />
            {s.label}: <b>{props.format(s.values[s.values.length - 1] ?? 0)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

function stack(series: Series[]): Series[] {
  const acc: number[] = [];
  return series.map((s) => ({
    ...s,
    values: s.values.map((v, i) => (acc[i] = (acc[i] ?? 0) + v)),
  }));
}

export function Sparkline(props: { values: number[]; color?: string }) {
  const max = Math.max(1, ...props.values);
  const n = props.values.length;
  const d = props.values
    .map((v, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, n - 1)) * 100).toFixed(1)},${(30 - (v / max) * 28).toFixed(1)}`)
    .join('');
  return (
    <svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke={props.color ?? 'currentColor'}
        stroke-width="1.5"
        vector-effect="non-scaling-stroke"
      />
    </svg>
  );
}
