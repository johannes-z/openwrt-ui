import { useState } from 'preact/hooks';
import { plural } from '../../lib/format';
import { intToIp4, ip4ToInt, isHostname, isIp4, isMac, normMac } from '../../lib/net';
import * as uci from '../../lib/uci';
import { bool, opt, type Section } from '../../lib/uci';
import { AsyncButton, Badge, Button, Card, Dot, ErrorBox, Loading, Modal, Page, Search, Table } from '../../ui/kit';
import { attempt, notify } from '../../ui/toast';
import { useDhcp } from './data';
import { groupByPool, hostIssues, hostMacs, inDynamicRange, poolFor } from './model';
import { StaticLeaseEditor } from './StaticLeaseEditor';

export function StaticLeases() {
  const x = useDhcp();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Section | 'new'>();
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const rows = x.hosts.filter(
    (h) =>
      !q ||
      `${opt(h, 'name') ?? ''} ${opt(h, 'ip') ?? ''} ${hostMacs(h).join(' ')}`.toLowerCase().includes(q.toLowerCase()),
  );
  const issues = new Map(x.hosts.map((h) => [h['.name'], hostIssues(h, x.hosts, x.leases, x.pools)]));
  const conflicts = [...issues.values()].filter((i) => i.some((e) => e.level === 'bad')).length;
  const groups = groupByPool(rows, x.pools, (h) => opt(h, 'ip') ?? '');
  const online = (h: Section) => x.clients.some((c) => c.online && hostMacs(h).includes(c.mac));

  const removeSelected = () => {
    if (!confirm(`Delete ${plural(selected.size, 'static lease')}?`)) return Promise.resolve();
    return attempt(async () => {
      for (const s of selected) await uci.remove('dhcp', s);
      setSelected(new Set());
    }, 'Static leases removed (staged)');
  };

  const exportCsv = () => {
    const csv = [
      'mac,ip,name',
      ...x.hosts.map((h) => `${hostMacs(h).join(' ')},${opt(h, 'ip') ?? ''},${opt(h, 'name') ?? ''}`),
    ].join('\n');
    navigator.clipboard.writeText(csv).then(() => notify.ok('CSV copied to clipboard'), notify.error);
  };

  return (
    <Page
      title="Static leases"
      actions={
        <>
          <Search value={q} onInput={setQ} placeholder="Name, IP or MAC" />
          <Button onClick={exportCsv}>Copy CSV</Button>
          <Button onClick={() => setImporting(true)}>Import</Button>
          <AsyncButton kind="danger" disabled={!selected.size} onClick={removeSelected}>
            Delete {selected.size || ''} selected
          </AsyncButton>
          <Button kind="primary" onClick={() => setEditing('new')}>
            Add static lease
          </Button>
        </>
      }
    >
      <ErrorBox error={x.error} />
      {conflicts > 0 && (
        <div class="error-box">
          {plural(conflicts, 'reservation')} with conflicts. Hover the issue badges for details.
        </div>
      )}
      <p class="muted small">{plural(x.hosts.length, 'reservation')}</p>
      {!x.ready ? (
        <Loading lines={6} />
      ) : (
        <div class="stack">
          {groups.length === 0 && (
            <Card>
              <p class="muted">
                No static leases yet. Reserve addresses from <a href="#/dhcp/leases">Clients &amp; leases</a> or add one
                manually.
              </p>
            </Card>
          )}
          {groups.map((g) => (
            <Card
              key={g.pool?.iface ?? 'other'}
              title={
                g.pool ? (
                  <span class="group-head">
                    {g.pool.iface}
                    <code class="muted small">
                      {intToIp4(g.pool.net.network)}/{g.pool.net.prefix}
                    </code>
                  </span>
                ) : (
                  'Outside every DHCP network'
                )
              }
              actions={<span class="muted small">{plural(g.items.length, 'reservation')}</span>}
            >
              <Table
                rows={g.items}
                rowKey={(h) => h['.name']}
                initialSort="ip"
                rowClass={(h) => (issues.get(h['.name'])?.some((i) => i.level === 'bad') ? 'conflict' : '')}
                columns={[
                  {
                    key: 'sel',
                    label: (
                      <input
                        type="checkbox"
                        aria-label="Select all in this network"
                        checked={g.items.every((h) => selected.has(h['.name']))}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          setSelected((s) => {
                            const n = new Set(s);
                            for (const h of g.items) {
                              if (on) n.add(h['.name']);
                              else n.delete(h['.name']);
                            }
                            return n;
                          });
                        }}
                      />
                    ),
                    render: (h) => (
                      <input
                        type="checkbox"
                        aria-label={`Select ${opt(h, 'name') ?? h['.name']}`}
                        checked={selected.has(h['.name'])}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          setSelected((s) => {
                            const n = new Set(s);
                            if (on) n.add(h['.name']);
                            else n.delete(h['.name']);
                            return n;
                          });
                        }}
                      />
                    ),
                  },
                  { key: 'on', label: '', render: (h) => <Dot on={online(h)} />, sort: (h) => (online(h) ? 0 : 1) },
                  {
                    key: 'name',
                    label: 'Hostname',
                    render: (h) => <b>{opt(h, 'name') ?? <span class="muted">—</span>}</b>,
                    sort: (h) => opt(h, 'name') ?? '~',
                  },
                  {
                    key: 'ip',
                    label: 'IPv4',
                    render: (h) => <code>{opt(h, 'ip') ?? 'any'}</code>,
                    sort: (h) => ip4ToInt(opt(h, 'ip') ?? '') ?? 0,
                  },
                  { key: 'mac', label: 'MAC', render: (h) => <code>{hostMacs(h).join(', ')}</code> },
                  {
                    key: 'opts',
                    label: 'Options',
                    render: (h) => (
                      <span class="row">
                        {opt(h, 'leasetime') && <Badge>{opt(h, 'leasetime')}</Badge>}
                        {bool(h, 'dns') && <Badge tone="info">DNS</Badge>}
                        {opt(h, 'duid') && <Badge tone="info">IPv6</Badge>}
                        {inDynamicRange(poolFor(x.pools, opt(h, 'ip') ?? ''), opt(h, 'ip') ?? '') && (
                          <Badge title="Inside the dynamic pool">in pool</Badge>
                        )}
                      </span>
                    ),
                  },
                  {
                    key: 'issues',
                    label: 'Status',
                    render: (h) => {
                      const list = issues.get(h['.name']) ?? [];
                      if (!list.length) return <Badge tone="ok">OK</Badge>;
                      return (
                        <span class="row">
                          {list.map((i) => (
                            <Badge key={i.text} tone={i.level} title={i.text}>
                              {i.level === 'bad' ? 'conflict' : 'warning'}
                            </Badge>
                          ))}
                        </span>
                      );
                    },
                    sort: (h) => -(issues.get(h['.name'])?.length ?? 0),
                  },
                  {
                    key: 'act',
                    label: '',
                    class: 'actions',
                    render: (h) => (
                      <>
                        <Button small onClick={() => setEditing(h)}>
                          Edit
                        </Button>{' '}
                        <AsyncButton
                          small
                          kind="danger"
                          onClick={() => attempt(() => uci.remove('dhcp', h['.name']), 'Static lease removed (staged)')}
                        >
                          Delete
                        </AsyncButton>
                      </>
                    ),
                  },
                ]}
              />
            </Card>
          ))}
        </div>
      )}
      {[...issues.entries()].filter(([, l]) => l.length).length > 0 && (
        <Card title="Issues">
          <ul style={{ margin: 0, paddingLeft: '18px' }}>
            {x.hosts.flatMap((h) =>
              (issues.get(h['.name']) ?? []).map((i) => (
                <li key={h['.name'] + i.text} class={i.level === 'bad' ? 'log-err' : 'log-warn'}>
                  <b>{opt(h, 'name') ?? hostMacs(h)[0] ?? h['.name']}</b>: {i.text}
                </li>
              )),
            )}
          </ul>
        </Card>
      )}
      {editing && (
        <StaticLeaseEditor
          host={editing === 'new' ? undefined : editing}
          hosts={x.hosts}
          pools={x.pools}
          clients={x.clients}
          onClose={() => setEditing(undefined)}
        />
      )}
      {importing && <ImportDialog hosts={x.hosts} onClose={() => setImporting(false)} />}
    </Page>
  );
}

interface Parsed {
  line: string;
  mac?: string;
  ip?: string;
  name?: string;
  error?: string;
}

function parseImport(text: string, hosts: Section[]): Parsed[] {
  const taken = new Set(hosts.flatMap(hostMacs));
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^mac\b/i.test(l))
    .map((line) => {
      const parts = line.split(/[\s,;]+/);
      const mac = parts.find((p) => isMac(p));
      const ip = parts.find((p) => isIp4(p));
      const name = parts.find((p) => p !== mac && p !== ip && isHostname(p));
      if (!mac) return { line, error: 'no valid MAC' };
      if (taken.has(normMac(mac))) return { line, error: 'MAC already reserved' };
      return { line, mac: normMac(mac), ip, name };
    });
}

function ImportDialog(props: { hosts: Section[]; onClose: () => void }) {
  const [text, setText] = useState('');
  const parsed = parseImport(text, props.hosts);
  const ok = parsed.filter((p) => !p.error);
  return (
    <Modal
      title="Import static leases"
      wide
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="primary"
            disabled={!ok.length}
            onClick={() =>
              attempt(
                async () => {
                  for (const p of ok)
                    await uci.add('dhcp', 'host', {
                      mac: [p.mac ?? ''],
                      ...(p.ip ? { ip: p.ip } : {}),
                      ...(p.name ? { name: p.name } : {}),
                    });
                  props.onClose();
                },
                `${plural(ok.length, 'static lease')} staged`,
              )
            }
          >
            Import {ok.length || ''}
          </AsyncButton>
        </>
      }
    >
      <p class="muted">
        One device per line: MAC, IP and hostname in any order, separated by commas or spaces (for example an exported
        CSV or a /etc/ethers file).
      </p>
      <textarea
        value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        placeholder={'aa:bb:cc:dd:ee:ff,192.168.1.50,laptop\n11:22:33:44:55:66 192.168.1.51 tv'}
        style={{ minHeight: '140px' }}
      />
      {parsed.length > 0 && (
        <Table
          rows={parsed}
          rowKey={(p) => p.line}
          columns={[
            { key: 'line', label: 'Line', render: (p) => <code>{p.line}</code> },
            {
              key: 'r',
              label: 'Result',
              render: (p) =>
                p.error ? (
                  <Badge tone="bad">{p.error}</Badge>
                ) : (
                  <Badge tone="ok">{[p.name, p.mac, p.ip].filter(Boolean).join(' · ')}</Badge>
                ),
            },
          ]}
        />
      )}
    </Modal>
  );
}
