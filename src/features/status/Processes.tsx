import { useState } from 'preact/hooks';
import { bytes } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { exec } from '../../lib/rpc';
import { AsyncButton, Card, ErrorBox, Loading, Page, Search, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { type Proc, parseTop } from './parse';

type Signal = 'HUP' | 'TERM' | 'KILL';
const SIGNALS: [Signal, string][] = [
  ['HUP', 'Hang up'],
  ['TERM', 'Terminate'],
  ['KILL', 'Kill'],
];

export function Processes() {
  const [q, setQ] = useState('');
  const ps = useData(
    async () => {
      const r = await exec('/bin/busybox', ['top', '-bn1']);
      if (r.code !== 0) throw new Error(r.stderr || 'top failed');
      return parseTop(r.stdout);
    },
    [],
    5000,
  );
  const rows = (ps.data ?? []).filter(
    (p) => !q || p.command.toLowerCase().includes(q.toLowerCase()) || String(p.pid) === q,
  );
  const kill = (p: Proc, sig: Signal) => {
    if (!confirm(`Send SIG${sig} to ${p.pid} (${p.command})?`)) return Promise.resolve();
    return attempt(async () => {
      const r = await exec('/bin/kill', [`-${sig}`, String(p.pid)]);
      if (r.code !== 0) throw new Error(r.stderr || 'kill failed');
      ps.reload();
    }, `Signal sent to ${p.pid}`);
  };

  return (
    <Page title="Processes" actions={<Search value={q} onInput={setQ} placeholder="Filter by command or PID" />}>
      <ErrorBox error={ps.error} />
      <Card>
        {ps.status === 'loading' ? (
          <Loading lines={10} />
        ) : (
          <Table
            rows={rows}
            rowKey={(p) => String(p.pid)}
            initialSort="pid"
            columns={[
              { key: 'pid', label: 'PID', render: (p) => p.pid, sort: (p) => p.pid },
              { key: 'user', label: 'Owner', render: (p) => p.user, sort: (p) => p.user },
              { key: 'cpu', label: 'CPU', render: (p) => `${p.cpu}%`, sort: (p) => -p.cpu, class: 'right' },
              { key: 'vsz', label: 'Memory', render: (p) => bytes(p.vsz, 0), sort: (p) => -p.vsz, class: 'right' },
              { key: 'vszp', label: '%VSZ', render: (p) => `${p.vszPct}%`, sort: (p) => -p.vszPct, class: 'right' },
              { key: 'cmd', label: 'Command', render: (p) => <code>{p.command}</code>, sort: (p) => p.command },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (p) => (
                  <span class="row" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                    {SIGNALS.map(([sig, label]) => (
                      <AsyncButton
                        key={sig}
                        small
                        kind={sig === 'KILL' ? 'danger' : undefined}
                        onClick={() => kill(p, sig)}
                      >
                        {label}
                      </AsyncButton>
                    ))}
                  </span>
                ),
              },
            ]}
          />
        )}
      </Card>
    </Page>
  );
}
