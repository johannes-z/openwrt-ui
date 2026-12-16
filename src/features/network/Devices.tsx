import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { bytes } from '../../lib/format';
import { useConfigs, useData } from '../../lib/hooks';
import { isMac } from '../../lib/net';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Badge,
  Button,
  Card,
  Check,
  ErrorBox,
  Loading,
  Modal,
  Page,
  SaveFooter,
  Select,
  Table,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { bridgePortCandidates, readVlans, type Vlan, vlanPorts } from './model';

interface Row {
  name: string;
  cfg?: Section;
  st?: dev.DevStatus;
}

const isWifi = (n: string) => /^(phy\d|wlan)/.test(n);

export function Devices() {
  const cfg = useConfigs('network');
  const live = useData(dev.devices, [], 5000);
  const [editing, setEditing] = useState<{ row?: Row; type?: string }>();
  const net = cfg.data?.network ?? [];
  const status = live.data ?? {};
  const cfgDevs = net.filter((s) => s['.type'] === 'device');
  const names = [...new Set([...Object.keys(status), ...cfgDevs.map((s) => opt(s, 'name') ?? '')])]
    .filter((n) => n && n !== 'lo')
    .sort();
  const rows: Row[] = names.map((name) => ({
    name,
    cfg: cfgDevs.find((s) => opt(s, 'name') === name),
    st: status[name],
  }));
  const ports = names.filter(
    (n) =>
      !isWifi(n) &&
      status[n]?.type !== 'bridge' &&
      opt(
        cfgDevs.find((s) => opt(s, 'name') === n),
        'type',
      ) !== 'bridge',
  );
  const usedBy = (n: string) =>
    net.filter((s) => s['.type'] === 'interface' && opt(s, 'device') === n).map((s) => s['.name']);

  const remove = (r: Row) => {
    const cfgSec = r.cfg;
    if (!cfgSec || !confirm(`Remove the configuration of ${r.name}?`)) return Promise.resolve();
    return attempt(async () => {
      for (const v of net.filter((s) => s['.type'] === 'bridge-vlan' && opt(s, 'device') === r.name))
        await uci.remove('network', v['.name']);
      await uci.remove('network', cfgSec['.name']);
    }, 'Device removed (staged)');
  };

  return (
    <Page
      title="Devices & VLANs"
      actions={
        <>
          <Button onClick={() => setEditing({ type: '8021q' })}>Add VLAN device</Button>
          <Button kind="primary" onClick={() => setEditing({ type: 'bridge' })}>
            Add bridge
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error ?? live.error} />
      <Card>
        {cfg.status === 'loading' ? (
          <Loading lines={8} />
        ) : (
          <Table
            rows={rows}
            rowKey={(r) => r.name}
            columns={[
              { key: 'name', label: 'Device', render: (r) => <b>{r.name}</b>, sort: (r) => r.name },
              {
                key: 'type',
                label: 'Type',
                render: (r) => {
                  const t = opt(r.cfg, 'type') ?? r.st?.type;
                  return t === 'bridge' ? (
                    <Badge tone="info">bridge</Badge>
                  ) : t === '8021q' ? (
                    <Badge tone="info">VLAN {opt(r.cfg, 'vid')}</Badge>
                  ) : isWifi(r.name) ? (
                    <Badge>wireless</Badge>
                  ) : (
                    <Badge>ethernet</Badge>
                  );
                },
              },
              {
                key: 'link',
                label: 'Link',
                render: (r) =>
                  !r.st ? (
                    <Badge>not present</Badge>
                  ) : r.st.carrier ? (
                    <Badge tone="ok">
                      {r.st.speed && !r.st.speed.startsWith('-') ? r.st.speed.replace('F', ' Mbit/s') : 'up'}
                    </Badge>
                  ) : (
                    <Badge tone="bad">no link</Badge>
                  ),
              },
              { key: 'mac', label: 'MAC', render: (r) => <code>{opt(r.cfg, 'macaddr') ?? r.st?.macaddr ?? ''}</code> },
              { key: 'mtu', label: 'MTU', render: (r) => opt(r.cfg, 'mtu') ?? r.st?.mtu ?? '' },
              {
                key: 'members',
                label: 'Ports / used by',
                render: (r) => (
                  <span class="small">
                    {[
                      ...(list(r.cfg, 'ports').length ? list(r.cfg, 'ports') : (r.st?.['bridge-members'] ?? [])),
                      ...usedBy(r.name).map((i) => `→ ${i}`),
                    ].join(', ')}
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
                    <Button small onClick={() => setEditing({ row: r })}>
                      {r.cfg ? 'Edit' : 'Configure'}
                    </Button>{' '}
                    {r.cfg && (
                      <AsyncButton small kind="danger" onClick={() => remove(r)}>
                        Remove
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
          row={editing.row}
          type={editing.type}
          network={net}
          ports={ports}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

const MEMBERSHIP = { '': 'not a member', u: 'untagged', t: 'tagged' } as const;
const NEXT_MEMBERSHIP = { '': 'u', u: 't', t: '' } as const;

function VlanCell(props: { port: string; vlan: string; flag: string; onChange: (flag: string) => void }) {
  const mem = props.flag.startsWith('t') ? 't' : props.flag.startsWith('u') ? 'u' : '';
  const pvid = props.flag.endsWith('*');
  return (
    <div class="vcell">
      <button
        type="button"
        class="mem"
        data-v={mem}
        title={MEMBERSHIP[mem]}
        aria-label={`${props.port}, VLAN ${props.vlan}: ${MEMBERSHIP[mem]}`}
        onClick={() => {
          const next = NEXT_MEMBERSHIP[mem];
          props.onChange(next && pvid ? `${next}*` : next);
        }}
      >
        {mem ? mem.toUpperCase() : '–'}
      </button>
      <button
        type="button"
        class="pvid"
        aria-pressed={pvid}
        disabled={!mem}
        title="PVID"
        aria-label={`PVID for ${props.port}: VLAN ${props.vlan}`}
        onClick={() => props.onChange(pvid ? mem : `${mem}*`)}
      >
        P
      </button>
    </div>
  );
}

function DeviceEditor(props: { row?: Row; type?: string; network: Section[]; ports: string[]; onClose: () => void }) {
  const cfgSec = props.row?.cfg;
  const d = useDraft(
    cfgSec
      ? options(cfgSec)
      : props.row
        ? { name: props.row.name }
        : { type: props.type ?? 'bridge', name: props.type === 'bridge' ? 'br-new' : '' },
  );
  const type = d.str('type');
  const name = type === '8021q' ? `${d.str('ifname')}.${d.str('vid')}` : d.str('name');
  const originalVlans = readVlans(props.network, d.str('name'));
  const [vlans, setVlans] = useState(originalVlans);
  const isNew = !props.row;
  const candidatePorts = bridgePortCandidates(props.network, props.ports, name, d.arr('ports'));

  const vidInvalid = (v: Vlan) =>
    !(Number(v.vlan) >= 1 && Number(v.vlan) <= 4094) || vlans.filter((x) => x.vlan === v.vlan).length > 1;

  const errors = {
    name:
      isNew &&
      type === 'bridge' &&
      (!/^[\w.-]{1,15}$/.test(name)
        ? 'Invalid device name'
        : props.network.some((s) => s['.type'] === 'device' && opt(s, 'name') === name) && 'Name already in use'),
    vid: type === '8021q' && !(Number(d.str('vid')) >= 1 && Number(d.str('vid')) <= 4094) && 'VLAN ID must be 1–4094',
    ifname: type === '8021q' && !d.str('ifname') && 'Select a base device',
    mac: d.str('macaddr') !== '' && !isMac(d.str('macaddr')) && 'Invalid MAC address',
    vlans: vlans.some((v) => !(Number(v.vlan) >= 1 && Number(v.vlan) <= 4094))
      ? 'Each VLAN needs an ID 1–4094'
      : new Set(vlans.map((v) => v.vlan)).size !== vlans.length && 'VLAN IDs must be unique',
  };
  const invalid = Object.values(errors).some(Boolean);

  const save = async () => {
    const after = { ...d.draft, name };
    const sec = cfgSec?.['.name'] ?? (await uci.add('network', 'device', {}));
    await uci.saveDiff('network', sec, cfgSec ? options(cfgSec) : {}, after);
    if (type !== 'bridge') return;
    for (const o of originalVlans)
      if (!vlans.some((v) => v.section === o.section) && o.section) await uci.remove('network', o.section);
    for (const v of vlans) {
      const values = { device: name, vlan: v.vlan, ports: vlanPorts(v) };
      if (v.section) {
        const before = props.network.find((s) => s['.name'] === v.section);
        await uci.saveDiff('network', v.section, before ? options(before) : {}, values);
      } else await uci.add('network', 'bridge-vlan', values);
    }
  };

  const setFlag = (i: number, port: string, flag: string) =>
    setVlans((vs) =>
      vs.map((v, j) => {
        if (j === i) return { ...v, ports: { ...v.ports, [port]: flag } };
        // A port has a single PVID, so marking one VLAN primary clears the mark elsewhere.
        if (flag.endsWith('*') && v.ports[port]?.endsWith('*'))
          return { ...v, ports: { ...v.ports, [port]: v.ports[port]?.replace('*', '') ?? '' } };
        return v;
      }),
    );

  return (
    <Modal
      title={isNew ? `Add ${type === 'bridge' ? 'bridge' : 'VLAN device'}` : `Device ${props.row?.name ?? ''}`}
      wide
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} />}
    >
      {isNew && type === 'bridge' && (
        <Text label="Name" value={d.str('name')} onInput={(v) => d.set('name', v)} error={errors.name} />
      )}
      {type === '8021q' && (
        <>
          <Select
            label="Base device"
            value={d.str('ifname')}
            onChange={(v) => d.set('ifname', v)}
            options={[['', '— select —'], ...props.ports.map((p): [string, string] => [p, p])]}
            error={errors.ifname}
          />
          <Text
            label="VLAN ID"
            value={d.str('vid')}
            onInput={(v) => d.set('vid', v)}
            error={errors.vid}
            hint={d.str('ifname') && d.str('vid') ? `Creates device ${name}` : undefined}
          />
        </>
      )}
      {type === 'bridge' && (
        <div class="field">
          <label>Bridge ports</label>
          <div class="row">
            {candidatePorts.length === 0 && (
              <span class="muted small">No free ports: each one is in another bridge or used by an interface.</span>
            )}
            {candidatePorts.map((p) => (
              <label class="check" key={p}>
                <input
                  type="checkbox"
                  checked={d.arr('ports').includes(p)}
                  onChange={(e) =>
                    d.set(
                      'ports',
                      e.currentTarget.checked ? [...d.arr('ports'), p] : d.arr('ports').filter((x) => x !== p),
                    )
                  }
                />
                {p}
              </label>
            ))}
          </div>
        </div>
      )}
      <Text label="MTU" value={d.str('mtu')} onInput={(v) => d.set('mtu', v)} placeholder="1500" />
      <Text
        label="MAC address"
        value={d.str('macaddr')}
        onInput={(v) => d.set('macaddr', v)}
        placeholder="hardware default"
        error={errors.mac}
        mono
      />
      <Check label="Enable IPv6" checked={d.flag('ipv6', true)} onChange={(v) => d.setFlag('ipv6', v, true)} />
      {type === 'bridge' && (
        <>
          <Check label="Spanning tree (STP)" checked={d.flag('stp')} onChange={(v) => d.setFlag('stp', v)} />
          <Check
            label="IGMP snooping"
            checked={d.flag('igmp_snooping')}
            onChange={(v) => d.setFlag('igmp_snooping', v)}
          />
          <h2 style={{ margin: '18px 0 8px' }}>VLAN filtering</h2>
          {vlans.length > 0 ? (
            <>
              <p class="muted small">
                <span class="vlan-chip u">U</span> untagged · <span class="vlan-chip t">T</span> tagged ·{' '}
                <span class="vlan-chip p">P</span> PVID: the VLAN for untagged incoming traffic, one per port. Click a
                cell to cycle. Interfaces use devices like <code>{name}.10</code>.
              </p>
              <div class="table-wrap">
                <table class="vlan">
                  <thead>
                    <tr>
                      <th scope="col">VLAN ID</th>
                      {d.arr('ports').map((p) => (
                        <th scope="col" key={p} title={p}>
                          {p}
                        </th>
                      ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {vlans.map((v, i) => (
                      <tr key={v.section ?? `new-${i}`}>
                        <td>
                          <input
                            class="vid"
                            inputMode="numeric"
                            aria-label="VLAN ID"
                            aria-invalid={vidInvalid(v)}
                            value={v.vlan}
                            onInput={(e) => {
                              const val = e.currentTarget.value;
                              setVlans((vs) => vs.map((x, j) => (j === i ? { ...x, vlan: val } : x)));
                            }}
                          />
                        </td>
                        {d.arr('ports').map((p) => (
                          <td key={p}>
                            <VlanCell
                              port={p}
                              vlan={v.vlan}
                              flag={v.ports[p] ?? ''}
                              onChange={(f) => setFlag(i, p, f)}
                            />
                          </td>
                        ))}
                        <td>
                          <Button
                            small
                            kind="ghost"
                            aria-label={`Remove VLAN ${v.vlan}`}
                            title="Remove VLAN"
                            onClick={() => setVlans((vs) => vs.filter((_, j) => j !== i))}
                          >
                            ✕
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ErrorBox error={errors.vlans || undefined} />
            </>
          ) : (
            <p class="muted small">
              No VLANs: filtering is off and all ports share one untagged network. Adding a VLAN enables filtering.
            </p>
          )}
          <Button
            small
            class="vlan-add"
            onClick={() =>
              setVlans((vs) => [
                ...vs,
                { vlan: String(Math.max(0, ...vs.map((v) => Number(v.vlan) || 0)) + 1), ports: {}, original: {} },
              ])
            }
          >
            Add VLAN
          </Button>
        </>
      )}
    </Modal>
  );
}
