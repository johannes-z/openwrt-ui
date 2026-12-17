import { intToIp4 } from '../../lib/net';
import { sortedInterfaces, sortInterfaces } from '../../lib/order';
import * as uci from '../../lib/uci';
import { bool, opt, type Section } from '../../lib/uci';
import { AsyncButton, Badge, Card, ErrorBox, Loading, Page, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { useDhcp } from './data';

// The DHCP server is edited in the interface dialog's DHCP tab, as in LuCI; this page is an overview.
const editHref = (iface: string) => `#/network/interfaces?edit=${encodeURIComponent(iface)}&tab=dhcp`;

const ifaceOf = (s: Section) => opt(s, 'interface') ?? s['.name'];

export function Pools() {
  const x = useDhcp();
  const sections = sortInterfaces(
    x.dhcp.filter((s) => s['.type'] === 'dhcp'),
    ifaceOf,
    x.network,
    x.firewall,
  );
  const hasPool = (s: Section) => x.pools.some((p) => p.section === s);
  const exists = (iface: string) => x.network.some((n) => n['.type'] === 'interface' && n['.name'] === iface);
  const withoutPool = sortedInterfaces(x.network, x.firewall).filter(
    (n) => !sections.some((s) => ifaceOf(s) === n['.name']),
  );

  return (
    <Page
      title="DHCP pools"
      actions={
        withoutPool.length > 0 && (
          <select
            style={{ width: 'auto' }}
            value=""
            onChange={(e) => (location.hash = editHref(e.currentTarget.value))}
            aria-label="Set up a DHCP server for an interface"
          >
            <option value="">Set up DHCP server for…</option>
            {withoutPool.map((n) => (
              <option key={n['.name']} value={n['.name']}>
                {n['.name']}
              </option>
            ))}
          </select>
        )
      }
    >
      <ErrorBox error={x.error} />
      <Card>
        {!x.ready ? (
          <Loading lines={4} />
        ) : (
          <Table
            rows={sections}
            rowKey={(s) => s['.name']}
            columns={[
              { key: 'if', label: 'Interface', render: (s) => <b>{ifaceOf(s)}</b> },
              {
                key: 'st',
                label: 'DHCPv4',
                render: (s) =>
                  bool(s, 'ignore') ? (
                    <Badge>ignored</Badge>
                  ) : opt(s, 'dhcpv4') === 'server' ? (
                    <Badge tone="ok">server</Badge>
                  ) : (
                    <Badge>{opt(s, 'dhcpv4') ?? 'default'}</Badge>
                  ),
              },
              {
                key: 'range',
                label: 'Address range',
                render: (s) => {
                  const p = x.pools.find((pp) => pp.section === s);
                  return p ? (
                    <code>
                      {intToIp4(p.start)} – {intToIp4(p.end)}
                    </code>
                  ) : (
                    <span class="muted">no static IPv4 subnet</span>
                  );
                },
              },
              { key: 'size', label: 'Limit', render: (s) => (hasPool(s) ? (opt(s, 'limit') ?? '150') : '—') },
              { key: 'lt', label: 'Lease time', render: (s) => (hasPool(s) ? (opt(s, 'leasetime') ?? '12h') : '—') },
              {
                key: 'v6',
                label: 'RA / DHCPv6 / NDP',
                render: (s) =>
                  [opt(s, 'ra'), opt(s, 'dhcpv6'), opt(s, 'ndp')].map((m) => m ?? 'disabled').join(' / ') +
                  (bool(s, 'master') ? ' (master)' : ''),
              },
              {
                key: 'used',
                label: 'Clients',
                render: (s) => x.clients.filter((c) => c.pool?.section === s && c.kind !== 'unknown').length,
              },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (s) =>
                  exists(ifaceOf(s)) ? (
                    <a class="btn sm" href={editHref(ifaceOf(s))}>
                      Edit
                    </a>
                  ) : (
                    <AsyncButton
                      small
                      kind="danger"
                      title="The interface of this DHCP section does not exist"
                      onClick={() =>
                        confirm(`Delete the DHCP section of the missing interface "${ifaceOf(s)}"?`)
                          ? attempt(() => uci.remove('dhcp', s['.name']), 'DHCP section deleted (staged)')
                          : Promise.resolve()
                      }
                    >
                      Delete orphan
                    </AsyncButton>
                  ),
              },
            ]}
          />
        )}
      </Card>
    </Page>
  );
}
