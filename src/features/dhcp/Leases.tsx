import { useState } from 'preact/hooks';
import { duration, plural } from '../../lib/format';
import { inSubnet, intToIp4, ip4ToInt } from '../../lib/net';
import * as uci from '../../lib/uci';
import { AsyncButton, Badge, Button, Card, Dot, ErrorBox, Loading, Page, Search, Table } from '../../ui/kit';
import { SignalBars } from '../../ui/SignalBars';
import { attempt } from '../../ui/toast';
import { useDhcp } from './data';
import { type Client, type ClientKind, groupByPool, type Pool } from './model';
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
  const [editor, setEditor] = useState<{ client: Client }>();
  const now = Date.now() / 1000;

  const rows = x.clients.filter(
    (c) =>
      (!kind || c.kind === kind) &&
      (!onlineOnly || c.online) &&
      (!q || `${c.hostname} ${c.ip} ${c.mac}`.toLowerCase().includes(q.toLowerCase())),
  );
  const groups = groupByPool(rows, x.pools, (c) => c.ip);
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
          await uci.add('dhcp', 'host', { mac: [c.mac], ip: c.ip, ...(c.hostname ? { name: c.hostname } : {}) });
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
                          <Button small onClick={() => setEditor({ client: c })}>
                            {c.host ? 'Edit reservation' : 'Reserve IP'}
                          </Button>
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
      {x.leases6.length > 0 && (
        <Card title="DHCPv6 leases">
          <Table
            rows={x.leases6}
            rowKey={(l) => l.duid + l.device}
            columns={[
              { key: 'host', label: 'Hostname', render: (l) => l.hostname || <span class="muted">unknown</span> },
              { key: 'addr', label: 'IPv6 addresses', render: (l) => <code>{l.addresses.join(', ')}</code> },
              { key: 'duid', label: 'DUID', render: (l) => <code class="small">{l.duid}</code> },
              { key: 'dev', label: 'Device', render: (l) => l.device },
              { key: 'exp', label: 'Expires', render: (l) => duration(l.valid) },
            ]}
          />
        </Card>
      )}
      {editor && (
        <StaticLeaseEditor
          host={editor.client.host}
          prefill={{ mac: editor.client.mac, ip: editor.client.ip, hostname: editor.client.hostname }}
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
