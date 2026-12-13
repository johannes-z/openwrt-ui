import { zoneColor } from '../lib/zones';

// Picks one zone; `extra` adds non-zone endpoints such as '' (this router) or '*' (any zone).
export function ZonePicker(props: {
  label: string;
  value: string;
  zones: string[];
  extra: [value: string, label: string][];
  onChange: (v: string) => void;
}) {
  const choices: [string, string, string][] = [
    ...props.extra.map(([v, l]): [string, string, string] => [v, l, 'var(--hover)']),
    ...props.zones.map((z): [string, string, string] => [z, z, zoneColor(z)]),
  ];
  return (
    <div class="zone-pick" role="radiogroup" aria-label={props.label}>
      {choices.map(([v, l, bg]) => (
        <button
          type="button"
          key={v}
          role="radio"
          aria-checked={props.value === v}
          style={{ background: bg, color: bg === 'var(--hover)' ? 'var(--fg)' : undefined }}
          onClick={() => props.onChange(v)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
