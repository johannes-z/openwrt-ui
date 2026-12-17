import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { useData } from '../../lib/hooks';
import { exec } from '../../lib/rpc';
import { Badge, Card, ErrorBox, Loading, Page, Table, Tabs } from '../../ui/kit';
import { interfaceFor, parseNeighbours, parseRoutes, parseRules } from './iproute';
import type { Family } from './Routes';

async function ip(args: string[]) {
  const r = await exec('/sbin/ip', args);
  if (r.code !== 0) throw new Error(r.stderr || `ip ${args.join(' ')} failed`);
  return r.stdout;
}

export function RoutingStatus() {
  const [family, setFamily] = useState<Family>('4');
  const v6 = family === '6';
  const ifaces = useData(dev.interfaces, [], 10000);
  // Each table polls on its own, so one failing command only blanks its own table.
  const f = `-${family}`;
  const activeRoutes = useData(
    async () => parseRoutes(await ip([f, 'route', 'show', 'table', 'all']), v6),
    [family],
    10000,
  );
  const activeRules = useData(async () => parseRules(await ip([f, 'rule', 'show'])), [family], 10000);
  const neighbours = useData(async () => parseNeighbours(await ip([f, 'neigh', 'show'])), [family], 10000);
  const dump = ifaces.data ?? [];
  const iface = (devName: string | undefined, target: string) => {
    const [a = '', bits] = target.split('/');
    return interfaceFor(dump, devName, a, bits === undefined ? (v6 ? 128 : 32) : Number(bits), v6);
  };

  return (
    <Page title="Routing">
      <Tabs
        tabs={[
          ['4', 'IPv4'],
          ['6', 'IPv6'],
        ]}
        value={family}
        onChange={setFamily}
      />
      <ErrorBox error={ifaces.error} />
      <Card title={`Active IPv${family} routes`}>
        <ErrorBox error={activeRoutes.error} />
        {activeRoutes.status === 'loading' ? (
          <Loading lines={5} />
        ) : (
          <Table
            rows={activeRoutes.data ?? []}
            rowKey={(r) => `${r.table}-${r.target}-${r.dev ?? ''}-${r.via ?? ''}-${r.src ?? ''}-${r.metric}`}
            empty="No entries available."
            columns={[
              {
                key: 'dev',
                label: 'Interface',
                render: (r) => iface(r.dev, r.target) ?? <span class="muted">({r.dev})</span>,
                sort: (r) => r.dev ?? '',
              },
              { key: 't', label: 'Target', render: (r) => <code>{r.target}</code>, sort: (r) => r.target },
              { key: 'via', label: 'Gateway', render: (r) => <code>{r.via ?? '—'}</code> },
              { key: 'src', label: 'Source', render: (r) => <code>{r.src ?? '—'}</code> },
              { key: 'm', label: 'Metric', render: (r) => r.metric, sort: (r) => Number(r.metric) },
              { key: 'tbl', label: 'Table', render: (r) => r.table, sort: (r) => r.table },
              { key: 'proto', label: 'Protocol', render: (r) => r.proto ?? '' },
            ]}
          />
        )}
      </Card>
      <div class="grid-2">
        <Card title={`Active IPv${family} rules`}>
          <ErrorBox error={activeRules.error} />
          <Table
            rows={activeRules.data ?? []}
            rowKey={(r) => `${r.priority}-${r.rule}`}
            empty="No entries available."
            columns={[
              { key: 'p', label: 'Priority', render: (r) => r.priority },
              { key: 'r', label: 'Rule', render: (r) => <code>{r.rule}</code> },
            ]}
          />
        </Card>
        <Card title={`IPv${family} neighbours`}>
          <ErrorBox error={neighbours.error} />
          <Table
            rows={neighbours.data ?? []}
            rowKey={(n) => `${n.ip}-${n.dev}`}
            empty="No entries available."
            columns={[
              { key: 'ip', label: 'IP address', render: (n) => <code>{n.ip}</code>, sort: (n) => n.ip },
              { key: 'mac', label: 'MAC address', render: (n) => <code>{n.mac}</code> },
              {
                key: 'if',
                label: 'Interface',
                render: (n) => iface(n.dev, n.ip) ?? <span class="muted">({n.dev})</span>,
              },
              {
                key: 'st',
                label: 'State',
                render: (n) => (
                  <Badge tone={n.state === 'REACHABLE' ? 'ok' : 'muted'}>
                    {n.state.toLowerCase()}
                    {n.router ? ', router' : ''}
                  </Badge>
                ),
              },
            ]}
          />
        </Card>
      </div>
    </Page>
  );
}
