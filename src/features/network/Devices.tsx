import { useState } from 'preact/hooks';
import { useFeatures } from '../../lib/features';
import { bytes } from '../../lib/format';
import { useConfigs, useData } from '../../lib/hooks';
import { call, readFile } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { list, opt, type Section } from '../../lib/uci';
import { AsyncButton, Badge, Button, Card, ErrorBox, Loading, Page, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { DeviceEditor, type EditorTarget } from './DeviceEditor';
import { asDevType, availableTypes, type DevDetail, formatSpeed, isWifi, TYPE_LABELS } from './deviceModel';
import { parseRtTables } from './iproute';
import { wirelessStatus } from './wireless/api';

interface Row {
  name: string;
  cfg?: Section;
  st?: DevDetail;
}

function typeLabel(r: Row) {
  if (r.cfg) {
    const t = asDevType(opt(r.cfg, 'type'));
    return t === '8021q' || t === '8021ad' ? `${TYPE_LABELS[t]} ${opt(r.cfg, 'vid') ?? ''}` : TYPE_LABELS[t];
  }
  if (r.st?.type === 'bridge') return TYPE_LABELS.bridge;
  if (r.st?.type === 'VLAN') return TYPE_LABELS['8021q'];
  return isWifi(r.name) ? 'Wireless' : TYPE_LABELS[''];
}

function Speed(props: { st?: DevDetail }) {
  const st = props.st;
  if (!st) return <Badge>not present</Badge>;
  if (!st.carrier) return <Badge tone="bad">no link</Badge>;
  const m = /^(\d+)([FH])$/.exec(st.speed ?? '');
  const supported = [...new Set((st['link-supported'] ?? []).map((s) => Number(/^(\d+)base/.exec(s)?.[1])))]
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  return (
    <Badge tone="ok" title={supported.length ? `Supported: ${supported.map(formatSpeed).join(', ')}` : undefined}>
      {m?.[1] ? `${formatSpeed(Number(m[1]))} ${m[2] === 'F' ? 'full' : 'half'}` : 'up'}
    </Badge>
  );
}

export function Devices() {
  const cfg = useConfigs('network');
  const wireless = useConfigs('wireless');
  const radios = useData(wirelessStatus);
  const live = useData(() => call<Record<string, DevDetail>>('network.device', 'status', {}), [], 5000);
  const features = useFeatures();
  const tables = useData(async () => parseRtTables(await readFile('/etc/iproute2/rt_tables')));
  const [editing, setEditing] = useState<EditorTarget>();
  const net = cfg.data?.network ?? [];
  const status = live.data ?? {};
  const wifi = wireless.data?.wireless ?? [];
  const ssids = Object.fromEntries(
    Object.values(radios.data ?? {}).flatMap((r) =>
      r.interfaces.flatMap((i) => {
        const ssid = opt(
          wifi.find((s) => s['.name'] === i.section),
          'ssid',
        );
        return i.ifname && ssid ? [[i.ifname, ssid]] : [];
      }),
    ),
  );
  const cfgDevs = net.filter((s) => s['.type'] === 'device');
  const configuredNames = new Set(cfgDevs.map((s) => opt(s, 'name') ?? ''));
  const rows: Row[] = [
    ...cfgDevs
      .map((s) => ({ name: opt(s, 'name') ?? '?', cfg: s, st: status[opt(s, 'name') ?? ''] }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    ...Object.entries(status)
      .filter(([n, s]) => n !== 'lo' && !configuredNames.has(n) && (!isWifi(n) || s.up))
      .map(([name, st]) => ({ name, st }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  ];
  const usedBy = (n: string) =>
    net
      .filter((s) => s['.type'] === 'interface' && (opt(s, 'device') === n || opt(s, 'device') === `@${n}`))
      .map((s) => s['.name']);

  const unconfigure = (r: Row) => {
    const sec = r.cfg;
    if (!sec || !confirm(`Remove the configuration of ${r.name}?`)) return Promise.resolve();
    return attempt(async () => {
      if (opt(sec, 'type') === 'bridge')
        for (const v of net.filter((s) => s['.type'] === 'bridge-vlan' && opt(s, 'device') === r.name))
          await uci.remove('network', v['.name']);
      await uci.remove('network', sec['.name']);
    }, 'Device configuration removed (staged)');
  };

  return (
    <Page
      title="Devices & VLANs"
      actions={
        <Button kind="primary" onClick={() => setEditing({})}>
          Add device configuration
        </Button>
      }
    >
      <ErrorBox error={cfg.error ?? live.error ?? features.error} />
      <Card>
        {cfg.status === 'loading' ? (
          <Loading lines={8} />
        ) : (
          <Table
            rows={rows}
            rowKey={(r) => r.cfg?.['.name'] ?? `dev:${r.name}`}
            columns={[
              {
                key: 'name',
                label: 'Device',
                render: (r) => (r.cfg ? <b>{r.name}</b> : <span class="muted">{r.name}</span>),
                sort: (r) => r.name,
              },
              {
                key: 'type',
                label: 'Type',
                render: (r) => <Badge tone={r.cfg ? 'info' : 'muted'}>{typeLabel(r)}</Badge>,
              },
              { key: 'link', label: 'Link speed', render: (r) => <Speed st={r.st} /> },
              {
                key: 'mac',
                label: 'MAC',
                render: (r) =>
                  opt(r.cfg, 'macaddr') ? (
                    <code title="Set by configuration">
                      <b>{opt(r.cfg, 'macaddr')}</b>
                    </code>
                  ) : (
                    <code>{r.st?.macaddr ?? '—'}</code>
                  ),
              },
              {
                key: 'mtu',
                label: 'MTU',
                render: (r) =>
                  opt(r.cfg, 'mtu') ? <b title="Set by configuration">{opt(r.cfg, 'mtu')}</b> : (r.st?.mtu ?? '—'),
              },
              {
                key: 'members',
                label: 'Description / ports',
                render: (r) => (
                  <span class="small">
                    {[
                      opt(r.cfg, 'description'),
                      ...(list(r.cfg, 'ports').length ? list(r.cfg, 'ports') : (r.st?.['bridge-members'] ?? [])),
                      ...usedBy(r.name).map((i) => `→ ${i}`),
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                ),
              },
              {
                key: 'traffic',
                label: 'Rx / Tx',
                class: 'nowrap',
                render: (r) =>
                  r.st?.statistics ? `${bytes(r.st.statistics.rx_bytes)} / ${bytes(r.st.statistics.tx_bytes)}` : '',
              },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (r) => (
                  <>
                    <Button small onClick={() => setEditing(r.cfg ? { section: r.cfg } : { device: r.name })}>
                      Configure
                    </Button>{' '}
                    {r.cfg && (
                      <AsyncButton
                        small
                        kind="danger"
                        title="Remove the device settings from the configuration"
                        onClick={() => unconfigure(r)}
                      >
                        Unconfigure
                      </AsyncButton>
                    )}
                  </>
                ),
              },
            ]}
          />
        )}
      </Card>
      {editing && (
        <DeviceEditor
          target={editing}
          network={net}
          status={status}
          types={availableTypes({ bonding: features.data?.bonding ?? false, vrf: features.data?.vrf ?? false })}
          tables={(tables.data ?? []).map((t): [string, string] => [t.name, `${t.name} (${t.id})`])}
          ssids={ssids}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}
