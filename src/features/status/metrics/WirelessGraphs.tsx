import { setRouteParam, useData, useRoute } from '../../../lib/hooks';
import { call, isUbusMissing } from '../../../lib/rpc';
import { iwinfo } from '../../../lib/wifi';
import { Card, ErrorBox, Loading } from '../../../ui/kit';
import { INTERVAL, push } from '../series';
import { StatChart } from './StatChart';

// Chart plots from 0 upward, so dBm values are shifted by this offset (0 dBm at the top).
const DBM_OFFSET = 110;

// History survives tab switches; like the other graphs it only covers the time the page was open.
const history = new Map<string, { signal: number[]; noise: number[]; rate: number[]; ssid?: string }>();

async function sample() {
  const { devices = [] } = await call<{ devices?: string[] }>('iwinfo', 'devices').catch((e: unknown) => {
    if (isUbusMissing(e)) return { devices: [] };
    throw e;
  });
  const infos = await Promise.all(devices.map((d) => iwinfo(d)));
  devices.forEach((d, i) => {
    const info = infos[i];
    if (!info) return;
    const h = history.get(d) ?? { signal: [], noise: [], rate: [] };
    h.ssid = info.ssid;
    push(h.signal, (info.signal ?? -DBM_OFFSET) + DBM_OFFSET);
    push(h.noise, (info.noise ?? -DBM_OFFSET) + DBM_OFFSET);
    push(h.rate, (info.bitrate ?? 0) / 1000);
    history.set(d, h);
  });
  return devices;
}

const dbm = (v: number) => `${Math.round(v - DBM_OFFSET)} dBm`;
const mbit = (v: number) => `${v.toFixed(1)} Mbit/s`;

export function WirelessGraphs() {
  const devs = useData(sample, [], INTERVAL);
  const list = devs.data ?? [];
  // The interface is in the URL so the wireless page can link to one network's graphs.
  const sel = useRoute().params.get('dev') ?? '';
  const dev = list.includes(sel) ? sel : (list[0] ?? '');
  const h = history.get(dev);

  if (devs.status === 'loading') return <Loading lines={6} />;
  return (
    <>
      <ErrorBox error={devs.error} />
      {list.length === 0 ? (
        <p class="muted">No active wireless interfaces.</p>
      ) : (
        <div class="grid-2">
          <Card
            title="Signal and noise"
            actions={
              <select
                aria-label="Wireless interface"
                value={dev}
                onChange={(e) => setRouteParam('dev', e.currentTarget.value)}
              >
                {list.map((d) => (
                  <option key={d} value={d}>
                    {d}
                    {history.get(d)?.ssid ? ` (${history.get(d)?.ssid ?? ''})` : ''}
                  </option>
                ))}
              </select>
            }
          >
            <StatChart
              max={DBM_OFFSET}
              format={dbm}
              series={[
                { label: 'Signal', color: '#2563eb', values: h?.signal ?? [] },
                { label: 'Noise', color: '#dc2626', values: h?.noise ?? [] },
              ]}
            />
          </Card>
          <Card title={`PHY rate · ${dev}`}>
            <StatChart format={mbit} series={[{ label: 'PHY rate', color: '#16a34a', values: h?.rate ?? [] }]} />
          </Card>
        </div>
      )}
    </>
  );
}
