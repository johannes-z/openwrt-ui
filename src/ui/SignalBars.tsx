export function SignalBars(props: { dbm: number }) {
  const level = props.dbm >= -55 ? 4 : props.dbm >= -65 ? 3 : props.dbm >= -75 ? 2 : props.dbm >= -85 ? 1 : 0;
  return (
    <span class="row nowrap" title={`${props.dbm} dBm`}>
      <span class="signal">
        {[1, 2, 3, 4].map((i) => (
          <i key={i} class={i <= level ? 'on' : ''} style={{ height: `${i * 25}%` }} />
        ))}
      </span>
      <span class="small muted">{props.dbm} dBm</span>
    </span>
  );
}
