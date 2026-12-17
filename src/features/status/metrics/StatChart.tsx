import { Chart, type Series } from '../../../ui/Chart';
import { POINTS, seriesStats } from '../series';

// A realtime chart with LuCI's per-series average and peak figures below it.
export function StatChart(props: { series: Series[]; format: (v: number) => string; max?: number; stacked?: boolean }) {
  return (
    <>
      <Chart points={POINTS} {...props} />
      <table class="series-stats small">
        <thead>
          <tr>
            <th />
            <th>Average</th>
            <th>Peak</th>
          </tr>
        </thead>
        <tbody>
          {props.series.map((s) => {
            const st = seriesStats(s.values);
            return (
              <tr key={s.label}>
                <th>
                  <i style={{ background: s.color }} />
                  {s.label}
                </th>
                <td>{st ? props.format(st.average) : '—'}</td>
                <td>{st ? props.format(st.peak) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
