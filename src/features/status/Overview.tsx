import * as dev from '../../lib/device';
import { duration, pct, rate } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { sortInterfaces } from '../../lib/order';
import * as uci from '../../lib/uci';
import { Sparkline } from '../../ui/Chart';
import { Card, Dot, ErrorBox, KV, Loading, Page } from '../../ui/kit';
import { useDhcp } from '../dhcp/data';
import { DhcpLeases } from './overview/DhcpLeases';
import { Ports } from './overview/Ports';
import { Memory, Storage } from './overview/Storage';
import { Upstream } from './overview/Upstream';
import { WifiStatus } from './overview/WifiStatus';
import { useSampler } from './sampler';

export function Overview() {
  const s = useSampler();
  const dhcp = useDhcp();
  const data = useData(
    async () => {
      const [board, status, stations, network, firewall] = await Promise.all([
        dev.board(),
        dev.interfaces(),
        dev.stations(),
        uci.load('network'),
        uci.load('firewall'),
      ]);
      const ifaces = sortInterfaces(
        status.filter((i) => i.interface !== 'loopback'),
        (i) => i.interface,
        network,
        firewall,
      );
      return { board, status, ifaces, stations };
    },
    [],
    5000,
  );
  const info = s.info;
  const d = data.data;
  const mem = info?.memory;
  const wan = d?.ifaces.find((i) => i.interface === 'wan');
  const wanDev = wan?.l3_device ?? 'wan';
  const lastRate = (k: 'rx' | 'tx') => s.rates[wanDev]?.[k].at(-1) ?? 0;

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
        <Stat label="WAN download" value={rate(lastRate('rx'))} spark={s.rates[wanDev]?.rx ?? []} />
        <Stat label="WAN upload" value={rate(lastRate('tx'))} spark={s.rates[wanDev]?.tx ?? []} />
        <Stat label="Connections" value={String(s.conntrack.count.at(-1) ?? '—')} spark={s.conntrack.count} />
        <a href="#/dhcp/leases" class="stat">
          <b>{dhcp.ready ? dhcp.leases.length : '—'}</b>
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
                ['Target platform', d.board.release.target],
                ['Firmware', d.board.release.description],
                ['Kernel', d.board.kernel],
                ['Local time', new Date(info.localtime * 1000).toISOString().replace('T', ' ').slice(0, 19)],
                ['Uptime', duration(info.uptime)],
                ['Load average', info.load.map((l) => (l / 65536).toFixed(2)).join(', ')],
              ]}
            />
          ) : (
            <Loading lines={9} />
          )}
        </Card>
        <Memory info={info} />
        <Storage info={info} />
        <Upstream
          ifaces={d?.status}
          conntrack={{ count: s.conntrack.count.at(-1), max: s.conntrack.max, error: s.conntrack.error }}
        />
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
            </div>
          ) : (
            <Loading lines={4} />
          )}
        </Card>
      </div>
      <div class="stack">
        <Ports />
        <WifiStatus />
        <DhcpLeases dhcp={dhcp} />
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
