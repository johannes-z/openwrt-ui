import { zoneColor } from '../lib/zones';

export function ZoneBadge(props: { name: string | undefined }) {
  if (!props.name) return <span class="muted small">no zone</span>;
  if (props.name === '*')
    return (
      <span class="zone" style={{ background: 'var(--hover)', color: 'var(--fg)' }}>
        any zone
      </span>
    );
  return (
    <span class="zone" style={{ background: zoneColor(props.name) }}>
      {props.name}
    </span>
  );
}
