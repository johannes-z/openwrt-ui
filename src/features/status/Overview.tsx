import * as dev from '../../lib/device';
import { bytes, duration, pct, rate } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { sortInterfaces } from '../../lib/order';
import { call } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { Sparkline } from '../../ui/Chart';
import { Badge, Card, Dot, ErrorBox, KV, Loading, Meter, Page } from '../../ui/kit';
import { useSampler } from './sampler';

interface Radio {
  up: boolean;
  config: { band?: string; channel?: string };
  interfaces: { ifname?: string; config: { ssid?: string; mode?: string } }[];
}

export function Overview() {
  const s = useSampler();
  const data = useData(
    async () => {
      const [board, status, leases, stations, radios, network, firewall] = await Promise.all([
        dev.board(),
        dev.interfaces(),
        dev.leases(),
        dev.stations(),
        call<Record<string, Radio>>('network.wireless', 'status'),
        uci.load('network'),
        uci.load('firewall'),
      ]);
      const ifaces = sortInterfaces(
        status.filter((i) => i.interface !== 'loopback'),
        (i) => i.interface,
        network,
        firewall,
      );
      return { board, ifaces, leases, stations, radios };
    },
    [],
    5000,
  );
  const info = s.info;
  const d = data.data;
  const mem = info?.memory;
  const wan = d?.ifaces.find((i) => i.interface === 'wan');
  const lastRate = (n: string, k: 'rx' | 'tx') => s.rates[n]?.[k].at(-1) ?? 0;

  return (
    <Page title="Overview">
      <ErrorBox error={data.error ?? s.error} />
      <div class="stats">
        <Stat label="CPU" value={`${(s.cpu.at(-1) ?? 0).toFixed(0)} %`} spark={s.cpu} />
        <Stat
          label="Memory used"
          value={mem ? `${pct(mem.total - mem.free - (mem.cached ?? 0) - mem.buffered, mem.total)} %` : '—'}
          spark={s.mem.used}
        />
        <Stat
          label="WAN download"
          value={rate(lastRate(wan?.l3_device ?? 'wan', 'rx'))}
          spark={s.rates[wan?.l3_device ?? 'wan']?.rx ?? []}
        />
        <Stat
          label="WAN upload"
          value={rate(lastRate(wan?.l3_device ?? 'wan', 'tx'))}
          spark={s.rates[wan?.l3_device ?? 'wan']?.tx ?? []}
        />
        <Stat label="Connections" value={String(s.conntrack.count.at(-1) ?? '—')} spark={s.conntrack.count} />
        <a href="#/dhcp/leases" class="stat">
          <b>{d ? d.leases.length : '—'}</b>
          <span>DHCP clients · {d ? d.stations.length : '—'} on Wi-Fi</span>
        </a>
      </div>
      <div class="grid">
        <Card title="System">
          {d && info ? (
            <KV
              rows={[
                ['Hostname', d.board.hostname],
                ['Model', d.board.model],
                ['Architecture', d.board.system],
                ['Firmware', d.board.release.description],
                ['Kernel', d.board.kernel],
                ['Local time', new Date(info.localtime * 1000).toISOString().replace('T', ' ').slice(0, 19)],
                ['Uptime', duration(info.uptime)],
                ['Load', info.load.map((l) => (l / 65536).toFixed(2)).join(' · ')],
              ]}
            />
          ) : (
            <Loading lines={8} />
          )}
        </Card>
        <Card title="Memory & storage">
          {info && mem ? (
            <div class="stack">
              <Usage
                label="RAM used"
                used={mem.total - mem.free - (mem.cached ?? 0) - mem.buffered}
                total={mem.total}
              />
              <Usage label="RAM cached" used={(mem.cached ?? 0) + mem.buffered} total={mem.total} />
              {info.root && (
                <Usage label="Flash (overlay)" used={info.root.used * 1024} total={info.root.total * 1024} />
              )}
              {info.tmp && <Usage label="Temp (RAM disk)" used={info.tmp.used * 1024} total={info.tmp.total * 1024} />}
              {info.swap && info.swap.total > 0 && (
                <Usage label="Swap" used={info.swap.total - info.swap.free} total={info.swap.total} />
              )}
            </div>
          ) : (
            <Loading lines={4} />
          )}
        </Card>
        <Card title="Interfaces" actions={<a href="#/network/interfaces">Manage</a>}>
          {d ? (
            <div class="stack" style={{ gap: '8px' }}>
              {d.ifaces.map((i) => (
                <div class="row" style={{ flexWrap: 'nowrap' }} key={i.interface}>
                  <Dot on={i.up} />
                  <b style={{ minWidth: '60px' }}>{i.interface}</b>
                  <span class="muted small">{i.proto}</span>
                  <span class="grow mono small ellipsis">{dev.ipv4(i)[0] ?? dev.ipv6(i)[0] ?? ''}</span>
                  <span class="muted small nowrap">{i.up && i.uptime !== undefined ? duration(i.uptime) : 'down'}</span>
                </div>
              ))}
              {wan && (
                <div class="muted small">
                  WAN gateway {dev.gateway(wan) ?? '—'} · DNS {(wan['dns-server'] ?? []).join(', ') || '—'}
                </div>
              )}
            </div>
          ) : (
            <Loading lines={4} />
          )}
        </Card>
        <Card title="Wireless" actions={<a href="#/network/wireless">Manage</a>}>
          {d ? (
            <div class="stack" style={{ gap: '8px' }}>
              {Object.entries(d.radios).map(([name, r]) => (
                <div key={name}>
                  <div class="row">
                    <Dot on={r.up} />
                    <b>{name}</b>
                    <Badge>{r.config.band ?? '?'}</Badge>
                    <span class="muted small">channel {r.config.channel ?? 'auto'}</span>
                  </div>
                  {r.interfaces.map((i) => (
                    <div class="row small" style={{ marginLeft: '16px' }} key={i.ifname}>
                      <span class="grow">{i.config.ssid}</span>
                      <span class="muted">{d.stations.filter((st) => st.ifname === i.ifname).length} clients</span>
                    </div>
                  ))}
                </div>
              ))}
              {Object.keys(d.radios).length === 0 && <span class="muted">No wireless hardware.</span>}
            </div>
          ) : (
            <Loading lines={4} />
          )}
        </Card>
      </div>
    </Page>
  );
}

function Stat(props: { label: string; value: string; spark: number[] }) {
  return (
    <div class="stat">
      <b>{props.value}</b>
      <span>{props.label}</span>
      <Sparkline values={props.spark} />
    </div>
  );
}

function Usage(props: { label: string; used: number; total: number }) {
  return (
    <div>
      <div class="row small">
        <span class="grow">{props.label}</span>
        <span class="muted">
          {bytes(props.used)} / {bytes(props.total)} ({pct(props.used, props.total)} %)
        </span>
      </div>
      <Meter value={props.used} max={props.total} />
    </div>
  );
}
