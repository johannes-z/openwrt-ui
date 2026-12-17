// Offset of an IANA zone from UTC at a given instant, in seconds; 0 for zones the browser does not know.
function zoneOffset(zone: string, epoch: number): number {
  try {
    const name =
      new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
        .formatToParts(epoch * 1000)
        .find((p) => p.type === 'timeZoneName')?.value ?? '';
    const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
    return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60) : 0;
  } catch {
    return 0;
  }
}

// system.info reports local wall-clock seconds; the UTC instant is found by subtracting the zone's offset at that time.
export function localToEpoch(localtime: number, zone: string): number {
  const guess = localtime - zoneOffset(zone, localtime);
  return localtime - zoneOffset(zone, guess);
}

// LuCI's clock display: full zone name or GMT offset (clock_timestyle), browser default or forced hour cycle.
export function formatRouterTime(
  localtime: number,
  zonename: string | undefined,
  fullZone: boolean,
  hourCycle: string,
) {
  const zone = (zonename || 'UTC').replace(/ /g, '_');
  const opts: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: fullZone ? 'full' : 'long',
    hourCycle: hourCycle === 'h12' || hourCycle === 'h23' ? hourCycle : undefined,
  };
  try {
    return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: zone }).format(localToEpoch(localtime, zone) * 1000);
  } catch {
    return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' }).format(localtime * 1000);
  }
}
