import { useState } from 'preact/hooks';
import { duration, plural } from '../../lib/format';
import { inSubnet, intToIp4, ip4ToInt } from '../../lib/net';
import type { Lease6 } from '../../lib/device';
import { call } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import type { Options, Section } from '../../lib/uci';
import { AsyncButton, Badge, Button, Card, Dot, ErrorBox, Loading, Page, Search, Table } from '../../ui/kit';
import { SignalBars } from '../../ui/SignalBars';
import { attempt } from '../../ui/toast';
import { useDhcp } from './data';
import { type Client, type ClientKind, groupByPool, hostForDuid, type Pool, staticLease4, staticLease6 } from './model';
import { StaticLeaseEditor } from './StaticLeaseEditor';

const KIND: Record<ClientKind, [string, 'ok' | 'info' | 'muted']> = {
  static: ['static', 'ok'],
  dynamic: ['dynamic', 'info'],
  unknown: ['no lease', 'muted'],
};

const KINDS: ClientKind[] = ['dynamic', 'static', 'unknown'];

export function Leases() {
  const x = useDhcp();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<ClientKind | ''>('');
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<{ host?: Section; prefill: Options }>();
  const now = Date.now() / 1000;

  const rows = x.clients.filter(
    (c) =>
      (!kind || c.kind === kind) &&
      (!onlineOnly || c.online) &&
      (!q || `${c.hostname} ${c.ip} ${c.mac}`.toLowerCase().includes(q.toLowerCase())),
  );
  const groups = groupByPool(rows, x.pools, (c) => c.ip);
  const odhcpd4 = x.roles?.v4 === 'odhcpd';
  const withDuid = x.clients.some((c) => c.lease?.duid);
  const editClient = (c: Client) => setEditor({ host: c.host, prefill: staticLease4(c) });
  const toggle = (macs: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const m of macs) {
        if (on) n.add(m);
        else n.delete(m);
      }
      return n;
    });

  const makeStatic = () =>
    attempt(
      async () => {
        for (const c of x.clients.filter((c) => selected.has(c.mac) && c.kind === 'dynamic')) {
          await uci.add('dhcp', 'host', staticLease4(c));
        }
        setSelected(new Set());
      },
      `${plural(selected.size, 'reservation')} staged`,
    );

  return (
    <Page
      title="Clients & leases"
      actions={
        <>
          <Search value={q} onInput={setQ} placeholder="Name, IP or MAC" />
          <select
            style={{ width: 'auto' }}
            value={kind}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setKind(KINDS.find((k) => k === v) ?? '');
            }}
            aria-label="Lease type"
          >
            <option value="">All types</option>
            <option value="dynamic">Dynamic</option>
            <option value="static">Static</option>
            <option value="unknown">Without lease</option>
          </select>
          <label class="check">
            <input type="checkbox" checked={onlineOnly} onChange={(e) => setOnlineOnly(e.currentTarget.checked)} />
            Online only
          </label>
          <AsyncButton kind="primary" disabled={selected.size === 0} onClick={makeStatic}>
            Reserve {selected.size || ''} selected
          </AsyncButton>
        </>
      }
    >
      <ErrorBox error={x.error} />
      <p class="muted small">
        {plural(x.clients.length, 'device')} · {x.clients.filter((c) => c.online).length} online
      </p>
      {!x.ready ? (
        <Loading lines={8} />
      ) : (
        <div class="stack">
          {groups.map((g) => {
            const selectable = g.items.filter((c) => c.kind === 'dynamic').map((c) => c.mac);
            return (
              <Card
                key={g.pool?.iface ?? 'other'}
                title={
                  g.pool ? (
                    <span class="group-head">
                      {g.pool.iface}
                      <code class="muted small">
                        {intToIp4(g.pool.net.network)}/{g.pool.net.prefix}
                      </code>
                      {!g.pool.enabled && <Badge tone="warn">DHCP off</Badge>}
                    </span>
                  ) : (
                    'Other networks'
                  )
                }
                actions={g.pool && <PoolUsage pool={g.pool} clients={x.clients} />}
              >
                <Table
                  rows={g.items}
                  rowKey={(c) => c.key}
                  initialSort="ip"
                  empty="No devices match the filters."
                  columns={[
                    {
                      key: 'sel',
                      label: (
                        <input
                          type="checkbox"
                          aria-label="Select all dynamic leases in this network"
                          disabled={!selectable.length}
                          checked={selectable.length > 0 && selectable.every((m) => selected.has(m))}
                          onChange={(e) => toggle(selectable, e.currentTarget.checked)}
                        />
                      ),
                      render: (c) =>
                        c.kind === 'dynamic' && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${c.hostname || c.mac}`}
                            checked={selected.has(c.mac)}
                            onChange={(e) => toggle([c.mac], e.currentTarget.checked)}
                          />
                        ),
                    },
                    { key: 'on', label: '', render: (c) => <Dot on={c.online} />, sort: (c) => (c.online ? 0 : 1) },
                    {
                      key: 'host',
                      label: 'Hostname',
                      render: (c) => (c.hostname ? <b>{c.hostname}</b> : <span class="muted">unknown</span>),
                      sort: (c) => c.hostname || '~',
                    },
                    { key: 'ip', label: 'IPv4', render: (c) => <code>{c.ip}</code>, sort: (c) => ip4ToInt(c.ip) ?? 0 },
                    { key: 'mac', label: 'MAC', render: (c) => <code>{c.mac}</code>, sort: (c) => c.mac },
                    ...(odhcpd4
                      ? [
                          {
                            key: 'iface',
                            label: 'Interface',
                            render: (c: Client) => c.lease?.device ?? '',
                            sort: (c: Client) => c.lease?.device ?? '~',
                          },
                        ]
                      : []),
                    ...(withDuid
                      ? [
                          {
                            key: 'duid',
                            label: 'DUID / IAID',
                            class: 'wrap-anywhere',
                            render: (c: Client) =>
                              c.lease?.duid && (
                                <code class="small">
                                  {c.lease.duid}
                                  {c.lease.iaid && ` / ${c.lease.iaid}`}
                                </code>
                              ),
                          },
                        ]
                      : []),
                    {
                      key: 'kind',
                      label: 'Type',
                      render: (c) => <Badge tone={KIND[c.kind][1]}>{KIND[c.kind][0]}</Badge>,
                      sort: (c) => c.kind,
                    },
                    {
                      key: 'link',
                      label: 'Connection',
                      render: (c) =>
                        c.station ? (
                          <SignalBars dbm={c.station.signal} />
                        ) : c.online ? (
                          <span class="muted small">wired</span>
                        ) : (
                          ''
                        ),
                    },
                    {
                      key: 'exp',
                      label: 'Lease expires',
                      class: 'nowrap',
                      sort: (c) => c.lease?.expires ?? Infinity,
                      render: (c) =>
                        c.lease ? (c.lease.expires === 0 ? 'never' : duration(c.lease.expires - now)) : '—',
                    },
                    {
                      key: 'act',
                      label: '',
                      class: 'actions',
                      render: (c) => (
                        <>
                          <a class="btn sm" href={`#/setup/expose?mac=${encodeURIComponent(c.mac)}`}>
                            Open port
                          </a>{' '}
                          <Button small onClick={() => editClient(c)}>
                            {c.host ? 'Edit reservation' : 'Reserve IP'}
                          </Button>
                          {c.lease?.device && x.canRemoveLease4 && (
                            <>
                              {' '}
                              <RemoveLease
                                lease={c.lease}
                                remove={(reconf) =>
                                  call('dhcp', 'remove_active_lease4', {
                                    interface: c.lease?.device,
                                    address: c.ip,
                                    mac: c.mac,
                                    reconf,
                                  })
                                }
                              />
                            </>
                          )}
                        </>
                      ),
                    },
                  ]}
                />
              </Card>
            );
          })}
          {groups.length === 0 && <p class="muted">No devices match the filters.</p>}
        </div>
      )}
      {x.ready && x.roles?.v6 && (
        <Card title="DHCPv6 leases">
          <Table
            rows={x.leases6}
            rowKey={(l) => `${l.device}-${l.duid}-${l.iaid ?? ''}-${l.addresses.join()}`}
            empty="There are no active DHCPv6 leases."
            columns={[
              ...(x.roles.v6 === 'odhcpd'
                ? [{ key: 'dev', label: 'Interface', render: (l: Lease6) => l.device, sort: (l: Lease6) => l.device }]
                : []),
              {
                key: 'host',
                label: 'Hostname',
                render: (l) => l.hostname || <span class="muted">unknown</span>,
                sort: (l) => l.hostname || '~',
              },
              {
                key: 'addr',
                label: 'IPv6 addresses',
                class: 'wrap-anywhere',
                render: (l) => (
                  <code>
                    {[...l.addresses, ...l.prefixes].map((a) => (
                      <div key={a}>{a}</div>
                    ))}
                  </code>
                ),
              },
              {
                key: 'duid',
                label: 'DUID',
                class: 'wrap-anywhere',
                render: (l) => <code class="small">{l.duid}</code>,
              },
              { key: 'iaid', label: 'IAID', render: (l) => <code class="small">{l.iaid ?? '—'}</code> },
              {
                key: 'exp',
                label: 'Expires',
                class: 'nowrap',
                render: (l) => (l.valid === 0 ? 'never' : duration(l.valid)),
                sort: (l) => (l.valid === 0 ? Infinity : l.valid),
              },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (l) => {
                  const host = hostForDuid(x.hosts, l.duid, l.iaid);
                  return (
                    <>
                      <Button
                        small
                        disabled={!l.duid}
                        onClick={() =>
                          setEditor({
                            host,
                            prefill: staticLease6(l),
                          })
                        }
                      >
                        {host ? 'Edit reservation' : 'Reserve'}
                      </Button>
                      {/* LuCI offers no removal for addresses odhcpd reports without a lease type. */}
                      {l.odhcpd && x.canRemoveLease6 && (l.type || !l.addresses.length) && (
                        <>
                          {' '}
                          <RemoveLease
                            lease={l}
                            remove={(reconf) =>
                              call('dhcp', 'remove_active_lease6', {
                                interface: l.device,
                                duid: l.duid,
                                ...(l.type ? { type: l.type } : {}),
                                ...(l.iaid ? { iaid: parseInt(l.iaid, 16) } : {}),
                                reconf,
                              })
                            }
                          />
                        </>
                      )}
                    </>
                  );
                },
              },
            ]}
          />
        </Card>
      )}
      {x.unreadableLeaseFiles.length > 0 && (
        <p class="muted small">
          Leases in {x.unreadableLeaseFiles.join(', ')} are not shown: the router denied reading{' '}
          {x.unreadableLeaseFiles.length > 1 ? 'these files' : 'this file'} (permission denied). The ACL lets read-only
          logins read only /tmp/dhcp.leases and administrators /tmp/dhcp.leases*.
        </p>
      )}
      {editor && (
        <StaticLeaseEditor
          host={editor.host}
          prefill={editor.prefill}
          ctx={{ dhcp: x.dhcp, roles: x.roles, leases6: x.leases6 }}
          hosts={x.hosts}
          pools={x.pools}
          clients={x.clients}
          onClose={() => setEditor(undefined)}
        />
      )}
    </Page>
  );
}

function PoolUsage(props: { pool: Pool; clients: Client[] }) {
  const p = props.pool;
  const size = p.end - p.start + 1;
  const inRange = (c: Client) => {
    const n = ip4ToInt(c.ip);
    return n !== undefined && n >= p.start && n <= p.end;
  };
  const inNet = props.clients.filter((c) => inSubnet(c.ip, p.net));
  const dynamic = inNet.filter((c) => c.kind === 'dynamic' && inRange(c)).length;
  const reservedIn = inNet.filter((c) => c.kind === 'static' && inRange(c)).length;
  const reserved = inNet.filter((c) => c.kind === 'static').length;
  const free = Math.max(0, size - dynamic - reservedIn);
  const w = (n: number) => `${(n / Math.max(1, size)) * 100}%`;
  return (
    <span
      class="row small muted"
      title={`Pool ${intToIp4(p.start)} – ${intToIp4(p.end)}: ${dynamic} dynamic, ${reservedIn} reserved, ${free} free`}
    >
      <span class="pool" style={{ width: '140px', height: '10px' }}>
        <span style={{ width: w(dynamic), background: 'var(--info)' }} />
        <span style={{ width: w(reservedIn), background: 'var(--ok)' }} />
      </span>
      {dynamic} dynamic · {reserved} reserved · {free} of {size} free
    </span>
  );
}

// As LuCI: only clients that accept reconfigure messages and are not already renewing can be asked to renew.
function RemoveLease(props: {
  lease: { acceptReconf?: boolean; reconfiguring?: boolean; type?: string };
  remove: (reconf: boolean) => Promise<unknown>;
}) {
  const l = props.lease;
  const selfGenerated = l.type === 'self-generated';
  const forget = selfGenerated || l.reconfiguring === true || l.acceptReconf !== true;
  const title = selfGenerated
    ? 'Forget the addresses the device has registered; it registers them again if it still uses them'
    : l.reconfiguring
      ? 'The device has been asked to renew its lease; forget the lease without waiting for it'
      : forget
        ? 'The device does not support being asked to renew; forget the lease'
        : 'Ask the device to renew its lease now; the lease is forgotten if it does not respond';
  return (
    <AsyncButton
      small
      kind="danger"
      title={title}
      onClick={() => {
        if (
          forget &&
          !selfGenerated &&
          !confirm(
            'Forget this lease? Its address may go to another device at once, while this device keeps using it until it renews, which can cause address conflicts. Only forget leases of devices that are gone.',
          )
        )
          return Promise.resolve();
        return attempt(() => props.remove(!forget), forget ? 'Lease forgotten' : 'Renewal requested');
      }}
    >
      {selfGenerated ? 'Forget addresses' : forget ? 'Forget lease' : 'Renew lease'}
    </AsyncButton>
  );
}
