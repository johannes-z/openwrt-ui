import { useState } from 'preact/hooks';
import * as dev from '../../../lib/device';
import { useFeatures } from '../../../lib/features';
import { bytes } from '../../../lib/format';
import { useData } from '../../../lib/hooks';
import { call, readFile } from '../../../lib/rpc';
import { Button, Card, ErrorBox, Loading, Search, Table } from '../../../ui/kit';
import { type Conn, parseConntrack, parseServices, protocolCounts } from '../parse';
import { INTERVAL, push } from '../series';
import { StatChart } from './StatChart';

// shortcut: the list renders the 500 busiest connections (counts cover all), virtualize the table if users need every row.
const MAX_ROWS = 500;
const LOOKUP_BATCH = 100;

const counts: Record<'tcp' | 'udp' | 'other', number[]> = { tcp: [], udp: [], other: [] };
const names = new Map<string, string>();
// Addresses without a PTR record are asked again a few times, then left as they are (as LuCI does).
const tries = new Map<string, number>();
let services: Map<string, string> | undefined;

async function sample() {
  const conns = parseConntrack(await dev.proc('/proc/net/nf_conntrack')).filter(
    (c) => !((c.src === '127.0.0.1' && c.dst === '127.0.0.1') || (c.src === '::1' && c.dst === '::1')),
  );
  const n = protocolCounts(conns);
  push(counts.tcp, n.tcp);
  push(counts.udp, n.udp);
  push(counts.other, n.other);
  return conns.sort((a, b) => b.bytes - a.bytes);
}

// Names like LuCI: DHCP lease hostnames first, then reverse DNS through rpcd's rrdns plugin when installed.
async function resolve(conns: Conn[], rrdns: boolean) {
  services ??= parseServices(await readFile('/etc/services'));
  const [v4, v6] = await Promise.all([dev.leases(), dev.leases6()]);
  for (const l of v4) if (l.hostname) names.set(l.ip, l.hostname);
  for (const l of v6) if (l.hostname) for (const a of l.addresses) names.set(a.replace(/\/\d+$/, ''), l.hostname);
  const missing = [...new Set(conns.flatMap((c) => [c.src, c.dst]))]
    .filter((a) => !names.has(a) && (tries.get(a) ?? 0) < 3)
    .slice(0, LOOKUP_BATCH);
  if (rrdns && missing.length) {
    const r = await call<Record<string, string>>('network.rrdns', 'lookup', {
      addrs: missing,
      timeout: 5000,
      limit: 1000,
    });
    for (const a of missing) {
      const n = r[a];
      if (n) names.set(a, n);
      else tries.set(a, (tries.get(a) ?? 0) + 1);
    }
  }
}

export function Connections() {
  const f = useFeatures();
  const [lookups, setLookups] = useState(false);
  const [q, setQ] = useState('');
  const ct = useData(
    async () => {
      const conns = await sample();
      if (lookups) await resolve(conns, f.data?.rrdns === true);
      return conns;
    },
    [lookups, f.data?.rrdns],
    INTERVAL,
  );

  const host = (c: Conn, addr: string) => {
    const n = lookups ? names.get(addr) : undefined;
    return n ?? (c.layer3 === 'ipv6' ? `[${addr}]` : addr);
  };
  const endpoint = (c: Conn, addr: string, port: string | undefined) => {
    if (!port) return host(c, addr);
    const svc = lookups ? services?.get(`${port}/${c.layer4}`) : undefined;
    return `${host(c, addr)}:${svc ? svc.toUpperCase() : port}`;
  };
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = (ct.data ?? []).filter((c) => {
    if (!terms.length) return true;
    const hay =
      `${c.layer3} ${c.layer4} ${c.src} ${c.dst} ${endpoint(c, c.src, c.sport)} ${endpoint(c, c.dst, c.dport)}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });

  return (
    <>
      <ErrorBox error={ct.error} />
      <Card title="Connections by protocol">
        <StatChart
          format={(v) => v.toFixed(0)}
          series={[
            { label: 'UDP', color: '#2563eb', values: counts.udp },
            { label: 'TCP', color: '#16a34a', values: counts.tcp },
            { label: 'Other', color: '#dc2626', values: counts.other },
          ]}
        />
      </Card>
      <Card
        title={`Active connections${ct.data ? ` (${rows.length})` : ''}`}
        actions={
          <>
            <Search value={q} onInput={setQ} placeholder="Filter, e.g. tcp 443" />
            <Button small onClick={() => setLookups(!lookups)}>
              {lookups ? 'Disable name lookups' : 'Enable name lookups'}
            </Button>
          </>
        }
      >
        {ct.status === 'loading' ? (
          <Loading lines={8} />
        ) : (
          <>
            <Table
              rows={rows.slice(0, MAX_ROWS)}
              rowKey={(c) => `${c.layer3}${c.layer4}${c.src}${c.sport ?? ''}${c.dst}${c.dport ?? ''}`}
              empty="No information available."
              columns={[
                { key: 'net', label: 'Network', render: (c) => c.layer3.toUpperCase(), sort: (c) => c.layer3 },
                { key: 'proto', label: 'Protocol', render: (c) => c.layer4.toUpperCase(), sort: (c) => c.layer4 },
                {
                  key: 'src',
                  label: 'Source',
                  render: (c) => <code class="ellipsis">{endpoint(c, c.src, c.sport)}</code>,
                  sort: (c) => c.src,
                },
                {
                  key: 'dst',
                  label: 'Destination',
                  render: (c) => <code class="ellipsis">{endpoint(c, c.dst, c.dport)}</code>,
                  sort: (c) => c.dst,
                },
                {
                  key: 'xfer',
                  label: 'Transfer',
                  class: 'right nowrap',
                  render: (c) => `${bytes(c.bytes, 2)} (${c.packets} pkts.)`,
                  sort: (c) => -c.bytes,
                },
              ]}
            />
            {rows.length > MAX_ROWS && (
              <p class="muted small">
                Showing the {MAX_ROWS} connections with the most traffic of {rows.length}; filter to narrow down.
              </p>
            )}
          </>
        )}
      </Card>
    </>
  );
}
