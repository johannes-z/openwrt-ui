import type { ComponentChildren } from 'preact';
import { devices, type IfaceStatus } from '../../../lib/device';
import { duration } from '../../../lib/format';
import { useData } from '../../../lib/hooks';
import { Card, Dot, ErrorBox, Facts, Loading } from '../../../ui/kit';
import { leaseRemaining, upstreamAddrs, upstreamDns, upstreamGateway, upstreams } from '../model';
import { Usage } from './Usage';

export function Upstream(props: {
  ifaces?: IfaceStatus[];
  conntrack: { count?: number; max: number; error?: string };
}) {
  const data = useData(devices, [], 5000);
  const d = props.ifaces &&
    data.data && { v4: upstreams(props.ifaces, false), v6: upstreams(props.ifaces, true), devs: data.data };
  const ct = props.conntrack;
  return (
    <Card title="Network" actions={<a href="#/network/interfaces">Interfaces</a>}>
      <ErrorBox error={data.error} />
      {d ? (
        <div class="stack" style={{ gap: '12px' }}>
          {d.v4.length + d.v6.length === 0 && <p class="muted">No upstream connection (no default route).</p>}
          {d.v4.map((i) => (
            <Box key={`4${i.interface}`} iface={i} v6={false} mac={d.devs[i.l3_device ?? '']?.macaddr} />
          ))}
          {d.v6.map((i) => (
            <Box key={`6${i.interface}`} iface={i} v6 mac={d.devs[i.l3_device ?? '']?.macaddr} />
          ))}
          {ct.error ? (
            <p class="muted small">Active connections: unavailable ({ct.error})</p>
          ) : ct.count !== undefined && ct.max > 0 ? (
            <Usage label="Active connections" used={ct.count} total={ct.max} plain />
          ) : null}
        </div>
      ) : (
        <Loading lines={4} />
      )}
    </Card>
  );
}

function Box(props: { iface: IfaceStatus; v6: boolean; mac?: string }) {
  const i = props.iface;
  const exp = leaseRemaining(i);
  const items: ([ComponentChildren, ComponentChildren] | false)[] = [
    ['Protocol', i.proto],
    ...(props.v6
      ? (i['ipv6-prefix'] ?? []).map((p): [string, string] => ['Prefix delegated', `${p.address}/${p.mask}`])
      : []),
    ...upstreamAddrs(i, props.v6).map((a): [string, string] => ['Address', a]),
    ['Gateway', upstreamGateway(i, props.v6) ?? (props.v6 ? '::' : '0.0.0.0')],
    ...upstreamDns(i, props.v6).map((a): [string, string] => ['DNS', a]),
    exp !== undefined && ['Expires', duration(exp)],
    i.uptime !== undefined && i.uptime > 0 && ['Connected', duration(i.uptime)],
    ['Device', i.l3_device ?? '—'],
    !!props.mac && ['MAC', props.mac],
  ];
  return (
    <div>
      <div class="row" style={{ marginBottom: '4px' }}>
        <Dot on={i.up} />
        <b>{props.v6 ? 'IPv6 upstream' : 'IPv4 upstream'}</b>
        <span class="muted small">{i.interface}</span>
      </div>
      <Facts items={items} />
    </div>
  );
}
