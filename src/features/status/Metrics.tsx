import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { bytes, rate } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { Chart } from '../../ui/Chart';
import { Badge, Card, ErrorBox, Page, Table } from '../../ui/kit';
import { SignalBars } from '../../ui/SignalBars';
import { INTERVAL, POINTS, useSampler } from './sampler';

const C = { a: '#2563eb', b: '#16a34a', c: '#f59e0b', d: '#9333ea', e: '#94a3b8' };

export function Metrics() {
  const s = useSampler();
  const devs = Object.keys(s.rates).sort();
  const [sel, setSel] = useState('');
  const device = sel || (devs.includes('wan') ? 'wan' : (devs[0] ?? ''));
  const r = s.rates[device];
  const live = useData(
    async () => {
      const [devices, stations, leases] = await Promise.all([dev.devices(), dev.stations(), dev.leases()]);
      return { devices, stations, leases };
    },
    [],
    5000,
  );
  const names = new Map(live.data?.leases.map((l) => [l.mac, l.hostname]));

  return (
    <Page
      title="Metrics"
      actions={
        <span class="muted small">
          Live, sampled every {INTERVAL / 1000}s · last {Math.round((POINTS * INTERVAL) / 60000)} min
        </span>
      }
    >
      <ErrorBox error={s.error ?? live.error} />
      <div class="grid-2">
        <Card
          title="Traffic"
          actions={
            <select
              aria-label="Device"
              style={{ width: '140px' }}
              value={device}
              onChange={(e) => setSel(e.currentTarget.value)}
            >
              {devs.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          }
        >
          <Chart
            points={POINTS}
            format={rate}
            series={[
              { label: 'Download (rx)', color: C.a, values: r?.rx ?? [] },
              { label: 'Upload (tx)', color: C.b, values: r?.tx ?? [] },
            ]}
          />
        </Card>
        <Card title="CPU usage">
          <Chart
            points={POINTS}
            max={100}
            format={(v) => `${v.toFixed(0)} %`}
            series={[{ label: 'CPU', color: C.d, values: s.cpu }]}
          />
        </Card>
        <Card title="Load average">
          <Chart
            points={POINTS}
            format={(v) => v.toFixed(2)}
            series={[
              { label: '1 min', color: C.a, values: s.load[0] },
              { label: '5 min', color: C.c, values: s.load[1] },
              { label: '15 min', color: C.e, values: s.load[2] },
            ]}
          />
        </Card>
        <Card title="Memory">
          <Chart
            points={POINTS}
            stacked
            max={s.mem.total || undefined}
            format={(v) => bytes(v, 0)}
            series={[
              { label: 'Used', color: C.d, values: s.mem.used },
              { label: 'Cache/buffers', color: C.c, values: s.mem.cached },
              { label: 'Free', color: C.b, values: s.mem.free },
            ]}
          />
        </Card>
        <Card
          title="Active connections"
          actions={s.conntrack.max > 0 && <span class="muted small">limit {s.conntrack.max}</span>}
        >
          {s.conntrack.error ? (
            <p class="muted">Connection tracking unavailable: {s.conntrack.error}</p>
          ) : (
            <Chart
              points={POINTS}
              format={(v) => v.toFixed(0)}
              series={[{ label: 'Tracked', color: C.a, values: s.conntrack.count }]}
            />
          )}
        </Card>
        <Card title="Wi-Fi signal">
          <Table
            rows={live.data?.stations ?? []}
            rowKey={(st) => st.ifname + st.mac}
            initialSort="signal"
            empty="No wireless clients associated."
            columns={[
              {
                key: 'host',
                label: 'Client',
                render: (st) => names.get(st.mac) || <code>{st.mac}</code>,
                sort: (st) => names.get(st.mac) ?? st.mac,
              },
              { key: 'if', label: 'Interface', render: (st) => st.ifname },
              {
                key: 'signal',
                label: 'Signal',
                render: (st) => <SignalBars dbm={st.signal} />,
                sort: (st) => -st.signal,
              },
              {
                key: 'rate',
                label: 'Rate ↓/↑',
                render: (st) => `${(st.rx.rate / 1000).toFixed(0)} / ${(st.tx.rate / 1000).toFixed(0)} Mbit/s`,
                class: 'nowrap',
              },
            ]}
          />
        </Card>
      </div>
      <Card title="Network devices">
        <Table
          rows={Object.entries(live.data?.devices ?? {}).filter(([, d]) => d.statistics)}
          rowKey={([n]) => n}
          initialSort="name"
          columns={[
            {
              key: 'name',
              label: 'Device',
              render: ([n, d]) => (
                <span class="row">
                  <b>{n}</b>
                  {d.type === 'bridge' && <Badge>bridge</Badge>}
                </span>
              ),
              sort: ([n]) => n,
            },
            {
              key: 'link',
              label: 'Link',
              render: ([, d]) =>
                d.carrier ? (
                  <Badge tone="ok">{d.speed && d.speed !== '-1F' ? d.speed.replace('F', ' Mbit/s FD') : 'up'}</Badge>
                ) : (
                  <Badge tone="bad">no link</Badge>
                ),
            },
            {
              key: 'rxr',
              label: 'Rx rate',
              render: ([n]) => rate(s.rates[n]?.rx.at(-1) ?? 0),
              sort: ([n]) => s.rates[n]?.rx.at(-1) ?? 0,
              class: 'right',
            },
            {
              key: 'txr',
              label: 'Tx rate',
              render: ([n]) => rate(s.rates[n]?.tx.at(-1) ?? 0),
              sort: ([n]) => s.rates[n]?.tx.at(-1) ?? 0,
              class: 'right',
            },
            {
              key: 'rx',
              label: 'Received',
              render: ([, d]) => bytes(d.statistics?.rx_bytes ?? 0),
              sort: ([, d]) => d.statistics?.rx_bytes ?? 0,
              class: 'right',
            },
            {
              key: 'tx',
              label: 'Sent',
              render: ([, d]) => bytes(d.statistics?.tx_bytes ?? 0),
              sort: ([, d]) => d.statistics?.tx_bytes ?? 0,
              class: 'right',
            },
            {
              key: 'err',
              label: 'Errors / drops',
              render: ([, d]) => {
                const st = d.statistics;
                const n = st ? st.rx_errors + st.tx_errors + st.rx_dropped + st.tx_dropped : 0;
                return <Badge tone={n ? 'warn' : 'muted'}>{n}</Badge>;
              },
              sort: ([, d]) => (d.statistics?.rx_dropped ?? 0) + (d.statistics?.rx_errors ?? 0),
              class: 'right',
            },
          ]}
        />
      </Card>
    </Page>
  );
}
