import { bytes, pct } from '../../../lib/format';
import { Meter } from '../../../ui/kit';

export function Usage(props: { label: string; used: number; total: number; detail?: string; plain?: boolean }) {
  const fmt = (n: number) => (props.plain ? String(n) : bytes(n));
  return (
    <div>
      <div class="row small" style={{ flexWrap: 'nowrap' }}>
        <span class="grow ellipsis" title={props.detail ?? props.label}>
          {props.label}
          {props.detail && <span class="muted"> {props.detail}</span>}
        </span>
        <span class="muted nowrap">
          {fmt(props.used)} / {fmt(props.total)} ({pct(props.used, props.total)} %)
        </span>
      </div>
      <Meter value={props.used} max={props.total} />
    </div>
  );
}
