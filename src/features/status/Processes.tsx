import { useState } from 'preact/hooks';
import { bytes } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { exec } from '../../lib/rpc';
import { AsyncButton, Card, ErrorBox, Loading, Page, Search, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';

interface Proc {
  pid: number;
  ppid: number;
  user: string;
  stat: string;
  vsz: number;
  cpu: number;
  command: string;
}

// Columns vary with busybox build options (e.g. the SMP "CPU" column), so map them by header name.
function parseTop(out: string): Proc[] {
  const lines = out.split('\n');
  const hi = lines.findIndex((l) => /^\s*PID\s/.test(l));
  const header = (lines[hi] ?? '').trim().split(/\s+/);
  const cmdIdx = header.indexOf('COMMAND');
  return lines
    .slice(hi + 1)
    .filter((l) => l.trim())
    .map((l) => {
      const parts = l.trim().split(/\s+/);
      const col = (name: string) => parts[header.indexOf(name)] ?? '';
      return {
        pid: Number(col('PID')),
        ppid: Number(col('PPID')),
        user: col('USER'),
        stat: col('STAT'),
        vsz: Number(col('VSZ').replace(/m$/, '000')) * 1024,
        cpu: parseFloat(col('%CPU')),
        command: parts.slice(cmdIdx).join(' '),
      };
    });
}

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
  const kill = (p: Proc, sig: 'TERM' | 'KILL') => {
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
              { key: 'cmd', label: 'Command', render: (p) => <code>{p.command}</code>, sort: (p) => p.command },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (p) => (
                  <>
                    <AsyncButton small onClick={() => kill(p, 'TERM')}>
                      Terminate
                    </AsyncButton>{' '}
                    <AsyncButton small kind="danger" onClick={() => kill(p, 'KILL')}>
                      Kill
                    </AsyncButton>
                  </>
                ),
              },
            ]}
          />
        )}
      </Card>
    </Page>
  );
}
