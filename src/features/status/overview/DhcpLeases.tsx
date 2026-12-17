import { useCanWrite } from '../../../lib/access';
import { useFeatures } from '../../../lib/features';
import { duration } from '../../../lib/format';
import * as uci from '../../../lib/uci';
import { AsyncButton, Badge, Card, ErrorBox, Loading, Table } from '../../../ui/kit';
import { attempt } from '../../../ui/toast';
import type { useDhcp } from '../../dhcp/data';
import { hostForDuid, hostMacs, staticLease4, staticLease6 } from '../../dhcp/model';

function Action(props: { host?: uci.Section; canWrite?: boolean; reserve: () => Promise<unknown> }) {
  if (props.host)
    return (
      <a class="btn sm" href="#/dhcp/static">
        Edit static lease
      </a>
    );
  if (!props.canWrite) return null;
  return (
    <AsyncButton small onClick={() => attempt(props.reserve, 'Static lease staged')}>
      Reserve IP
    </AsyncButton>
  );
}

// The DHCP feature knows every lease source (all dnsmasq lease files, odhcpd), so the overview shares it.
export function DhcpLeases(props: { dhcp: ReturnType<typeof useDhcp> }) {
  const f = useFeatures();
  const canWrite = useCanWrite();
  const x = props.dhcp;
  // LuCI's hasDHCPServer(): without dnsmasq or odhcpd there are no leases to show.
  if (f.data && f.data.dnsmasq === undefined && !f.data.odhcpd_bin) return null;
  const d = x.ready ? { v4: x.leases, v6: x.leases6, hosts: x.hosts } : undefined;
  const now = Date.now() / 1000;

  return (
    <Card title="DHCP leases" actions={<a href="#/dhcp/leases">Clients &amp; leases</a>}>
      <ErrorBox error={x.error} />
      {!d ? (
        <Loading lines={4} />
      ) : (
        <div class="stack" style={{ gap: '12px' }}>
          <Table
            rows={d.v4}
            rowKey={(l) => l.mac + l.ip}
            initialSort="ip"
            empty="No active DHCPv4 leases."
            columns={[
              {
                key: 'host',
                label: 'Hostname',
                render: (l) => l.hostname || <span class="muted">—</span>,
                sort: (l) => l.hostname || '~',
              },
              { key: 'ip', label: 'IPv4 address', render: (l) => <code>{l.ip}</code>, sort: (l) => l.ip },
              { key: 'mac', label: 'MAC address', render: (l) => <code>{l.mac}</code>, sort: (l) => l.mac },
              {
                key: 'exp',
                label: 'Remaining',
                class: 'nowrap',
                render: (l) =>
                  l.expires === 0 ? (
                    <em>unlimited</em>
                  ) : l.expires <= now ? (
                    <em>expired</em>
                  ) : (
                    duration(l.expires - now)
                  ),
                sort: (l) => (l.expires === 0 ? Infinity : l.expires),
              },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (l) => (
                  <Action
                    host={d.hosts.find((h) => hostMacs(h).includes(l.mac))}
                    canWrite={canWrite}
                    reserve={() => uci.add('dhcp', 'host', staticLease4(l))}
                  />
                ),
              },
            ]}
          />
          {(d.v6.length > 0 || f.data?.odhcpd_bin) && (
            <Table
              rows={d.v6}
              rowKey={(l) => `${l.device}-${l.duid}-${l.iaid ?? ''}-${l.addresses.join()}`}
              empty="No active DHCPv6 leases."
              columns={[
                {
                  key: 'host',
                  label: 'Hostname',
                  render: (l) => l.hostname || <span class="muted">—</span>,
                  sort: (l) => l.hostname || '~',
                },
                {
                  key: 'addr',
                  label: 'IPv6 addresses',
                  render: (l) => (
                    <span class="stack" style={{ gap: '0' }}>
                      {l.addresses.map((a) => (
                        <code key={a}>{a}</code>
                      ))}
                    </span>
                  ),
                },
                { key: 'duid', label: 'DUID', render: (l) => <code class="small">{l.duid}</code> },
                { key: 'dev', label: 'Device', render: (l) => <Badge>{l.device}</Badge> },
                {
                  key: 'exp',
                  label: 'Remaining',
                  class: 'nowrap',
                  render: (l) => (l.valid === 0 ? <em>unlimited</em> : duration(l.valid)),
                  sort: (l) => (l.valid === 0 ? Infinity : l.valid),
                },
                {
                  key: 'act',
                  label: '',
                  class: 'actions',
                  render: (l) => (
                    <Action
                      host={hostForDuid(d.hosts, l.duid, l.iaid)}
                      canWrite={canWrite}
                      reserve={() => uci.add('dhcp', 'host', staticLease6(l))}
                    />
                  ),
                },
              ]}
            />
          )}
        </div>
      )}
    </Card>
  );
}
