// pppd's "keepalive" option is "<failure threshold> <interval>"; LuCI edits the two parts as separate fields.
export interface Keepalive {
  failure: string;
  interval: string;
}

// netifd's ppp.sh uses an interval of 5 when the option holds a single number.
export function parseKeepalive(v: string): Keepalive {
  const m = /^\s*(\S+?)(?:[ ,]+(\S+))?\s*$/.exec(v);
  if (!m?.[1]) return { failure: '', interval: '' };
  return { failure: m[1], interval: m[2] ?? '5' };
}

// LuCI's write_keepalive: interval defaults to 1, failure to 5 unless both are defaults, in which case the option is removed.
export function formatKeepalive({ failure, interval }: Keepalive): string {
  const i = interval.trim() || '1';
  const f = failure.trim() || (i === '1' ? '' : '5');
  return f ? `${f} ${i}` : '';
}

export function keepaliveErrors(v: string): Partial<Record<keyof Keepalive, string>> {
  if (!v.trim()) return {};
  const { failure, interval } = parseKeepalive(v);
  return {
    failure: /^\d+$/.test(failure) ? undefined : 'Expecting a non-negative integer',
    interval: /^\d+$/.test(interval) && Number(interval) >= 1 ? undefined : 'Expecting an integer of at least 1',
  };
}
