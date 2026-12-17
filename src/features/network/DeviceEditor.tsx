import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import { Button, Check, ErrorBox, ListInput, Modal, SaveFooter, Select, Tabs, Text } from '../../ui/kit';
import {
  asDevType,
  canonical,
  type Ctx,
  type DevDetail,
  deviceNameError,
  type DevType,
  dropHidden,
  type Field,
  FIELDS,
  fieldErrors,
  isWifi,
  linkSpeeds,
  type Tab,
  TYPE_LABELS,
  visible,
} from './deviceModel';
import { bridgePortCandidates, readVlans, type Vlan, vlanPorts } from './model';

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

type BridgeVlan = Vlan & { local: boolean };

export interface EditorTarget {
  // The configured section, or a device without one (LuCI's "Configure…"), or neither for a new device.
  section?: Section;
  device?: string;
}

export function DeviceEditor(props: {
  target: EditorTarget;
  network: Section[];
  status: Record<string, DevDetail>;
  types: DevType[];
  tables: [string, string][];
  onClose: () => void;
}) {
  const { section, device } = props.target;
  const isNew = !section && !device;
  const liveType = device ? props.status[device]?.type : undefined;
  const d = useDraft(
    section
      ? options(section)
      : device
        ? { name: device, ...(liveType === 'bridge' ? { type: 'bridge' } : {}) }
        : { type: '' },
  );
  const type = asDevType(d.str('type'));
  const [nameEdited, setNameEdited] = useState(!isNew);
  const [tab, setTab] = useState<Tab | 'bridgevlan'>('general');

  const configured = new Set(
    props.network.filter((s) => s['.type'] === 'device' && s !== section).map((s) => opt(s, 'name') ?? ''),
  );
  const liveNames = Object.keys(props.status)
    .filter((n) => n !== 'lo' && (!isWifi(n) || props.status[n]?.up))
    .sort();
  const autoName = () => {
    const base = d.str('ifname');
    if (type === '8021q' || type === '8021ad') return base && d.str('vid') ? `${base}.${d.str('vid')}` : '';
    if (type === 'macvlan' && base) {
      let i = 0;
      while (configured.has(`${base}mac${i}`)) i++;
      return `${base}mac${i}`;
    }
    return d.str('name');
  };
  const name = isNew && !nameEdited && type !== '' ? autoName() : d.str('name');
  const st = props.status[name];

  const bridges = props.network.filter((s) => s['.type'] === 'device' && opt(s, 'type') === 'bridge');
  const bridgePort =
    bridges.some((b) => list(b, 'ports').includes(name)) ||
    Object.values(props.status).some((s) => s['bridge-members']?.includes(name));
  const ctx: Ctx = {
    type,
    v: d.str,
    isNew,
    status: st,
    parentMtu: type === '8021q' || type === '8021ad' ? props.status[d.str('ifname')]?.mtu : undefined,
    bridgePort,
    hasPse: st?.pse !== undefined,
    speeds: linkSpeeds(st),
    tables: props.tables,
  };

  const portCandidates = bridgePortCandidates(
    props.network,
    liveNames.filter((n) => props.status[n]?.type !== 'bridge' && !isWifi(n)),
    name,
    d.arr('ports'),
  );

  const originalVlans: BridgeVlan[] = readVlans(props.network, d.str('name')).map((v) => ({
    ...v,
    local:
      opt(
        props.network.find((s) => s['.name'] === v.section),
        'local',
      ) !== '0',
  }));
  const [vlans, setVlans] = useState(originalVlans);
  // Columns: bridge ports, ports referenced by its VLANs, and Wi-Fi interfaces bridged in by the wireless config.
  const vlanColumns = [
    ...new Set([
      ...d.arr('ports'),
      ...vlans.flatMap((v) => Object.keys(v.ports)),
      ...(st?.['bridge-members'] ?? []).filter((m) => isWifi(m) && props.status[m]?.up),
    ]),
  ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const errors: Record<string, string | false> = {
    ...fieldErrors(ctx),
    name:
      isNew &&
      (type === ''
        ? !name && 'Select a device'
        : deviceNameError(name, configured.has(name) || (isNew && props.status[name] !== undefined))),
    ifname: (type === '8021q' || type === '8021ad' || type === 'macvlan') && !d.str('ifname') && 'Select a base device',
    vid:
      (type === '8021q' || type === '8021ad') &&
      !(/^\d+$/.test(d.str('vid')) && Number(d.str('vid')) >= 1 && Number(d.str('vid')) <= 4094) &&
      'VLAN ID must be 1–4094',
    vlans: vlans.some((v) => !(/^\d+$/.test(v.vlan) && Number(v.vlan) >= 1 && Number(v.vlan) <= 4094))
      ? 'Each VLAN needs an ID 1–4094'
      : new Set(vlans.map((v) => Number(v.vlan))).size !== vlans.length && 'VLAN IDs must be unique',
  };
  const tabOf = (k: string): Tab | 'bridgevlan' =>
    k === 'vlans' ? 'bridgevlan' : (FIELDS.find((f) => f.key === k)?.tab ?? 'general');
  const badTabs = new Set(
    Object.entries(errors)
      .filter(([, e]) => e)
      .map(([k]) => tabOf(k)),
  );
  const invalid = badTabs.size > 0;

  const allTabs: [Tab | 'bridgevlan', string, boolean][] = [
    ['general', 'General', true],
    ['advanced', 'Advanced', true],
    ['brport', 'Bridge port', bridgePort],
    ['bridgevlan', 'VLAN filtering', type === 'bridge'],
    ['pse', 'PoE', ctx.hasPse],
  ];
  const tabs = allTabs.filter(([, , on]) => on);

  const save = async () => {
    const original = section ? options(section) : {};
    const draft = dropHidden({ ...d.draft, name }, original, ctx);
    if (!section && type === 'macvlan' && !draft.mode) draft.mode = 'vepa';
    const sec = section?.['.name'] ?? (await uci.add('network', 'device', {}));
    await uci.saveDiff('network', sec, original, draft);
    if (type !== 'bridge') return;
    for (const o of originalVlans)
      if (o.section && !vlans.some((v) => v.section === o.section)) await uci.remove('network', o.section);
    const cols = new Set(vlanColumns);
    for (const v of vlans) {
      const values: uci.Options = {
        device: name,
        vlan: v.vlan,
        ports: vlanPorts(v).filter((p) => cols.has(p.split(':')[0] ?? '')),
        local: v.local ? '' : '0',
      };
      const before = props.network.find((s) => s['.name'] === v.section);
      if (before) await uci.saveDiff('network', before['.name'], options(before), { ...options(before), ...values });
      else
        await uci.add('network', 'bridge-vlan', Object.fromEntries(Object.entries(values).filter(([, x]) => x.length)));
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

  const renderField = (f: Field) => {
    const v = d.str(f.key);
    const err = errors[f.key];
    switch (f.kind) {
      case 'text': {
        const listId = f.suggest ? `dev-${f.key}` : undefined;
        return (
          <div key={f.key}>
            <Text
              label={f.label}
              value={v}
              onInput={(x) => d.set(f.key, x)}
              placeholder={f.placeholder?.(ctx)}
              hint={f.hint}
              error={err}
              mono={f.mono}
              list={listId}
            />
            {listId && (
              <datalist id={listId}>
                {f.suggest?.(ctx).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </datalist>
            )}
          </div>
        );
      }
      case 'list':
        return (
          <ListInput
            key={f.key}
            label={f.label}
            hint={f.hint}
            values={d.arr(f.key)}
            onChange={(x) => d.set(f.key, x)}
            placeholder={f.placeholder}
            validate={f.validate}
          />
        );
      case 'flag': {
        const dflt = f.dflt?.(ctx) ?? false;
        return (
          <Check
            key={f.key}
            label={f.label}
            hint={f.hint}
            checked={d.flag(f.key, dflt)}
            onChange={(x) => d.setFlag(f.key, x, dflt)}
          />
        );
      }
      case 'tristate': {
        const sys = f.statusKey !== undefined ? st?.[f.statusKey] : undefined;
        const auto =
          typeof sys === 'boolean' || typeof sys === 'number'
            ? `automatic (${sys ? 'enabled' : 'disabled'})`
            : 'automatic';
        return (
          <Select
            key={f.key}
            label={f.label}
            hint={f.hint}
            value={v === '1' || v === '0' ? v : ''}
            onChange={(x) => d.set(f.key, x)}
            options={[
              ['', auto],
              ['0', 'disabled'],
              ['1', 'enabled'],
            ]}
          />
        );
      }
      case 'select': {
        const shown = f.aliases ? canonical(v, f.aliases, f.dflt ?? '') : v || (f.dflt ?? '');
        return (
          <Select
            key={f.key}
            label={f.label}
            hint={f.hint}
            value={shown}
            onChange={(x) => {
              if (x !== shown) d.set(f.key, x === f.dflt && v === '' ? '' : x);
            }}
            options={f.options(ctx)}
          />
        );
      }
    }
  };
  const fieldsOf = (t: Tab) => FIELDS.filter((f) => f.tab === t && visible(f, ctx)).map(renderField);

  const portsField = (type === 'bridge' || type === 'bonding' || type === 'vrf') && (
    <div class="field">
      <label>{type === 'bridge' ? 'Bridge ports' : type === 'bonding' ? 'Aggregation ports' : 'Ports'}</label>
      <div class="row">
        {portCandidates.length === 0 && (
          <span class="muted small">No free ports: each one is in another bridge or used by an interface.</span>
        )}
        {portCandidates.map((p) => (
          <label class="check" key={p}>
            <input
              type="checkbox"
              checked={d.arr('ports').includes(p)}
              onChange={(e) =>
                d.set('ports', e.currentTarget.checked ? [...d.arr('ports'), p] : d.arr('ports').filter((x) => x !== p))
              }
            />
            {p}
          </label>
        ))}
      </div>
    </div>
  );

  const vlanFilteringDefault = vlans.length > 0;
  const title = isNew ? 'Add device configuration' : `${TYPE_LABELS[type]}: ${name}${!st ? ' (not present)' : ''}`;

  return (
    <Modal
      title={title}
      wide
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} />}
    >
      <Tabs tabs={tabs.map(([k, l]) => [k, badTabs.has(k) ? `${l} (!)` : l])} value={tab} onChange={setTab} />
      <div class="tab-body">
        {tab === 'general' && (
          <>
            {isNew ? (
              <Select
                label="Device type"
                value={type}
                onChange={(v) => d.set('type', v)}
                options={props.types.map((t): [string, string] => [t, TYPE_LABELS[t]])}
                hint={
                  !props.types.includes('bonding') || !props.types.includes('vrf')
                    ? `Install ${[!props.types.includes('bonding') && 'kmod-bonding', !props.types.includes('vrf') && 'kmod-vrf'].filter(Boolean).join(' or ')} for more device types`
                    : undefined
                }
              />
            ) : (
              <div class="field">
                <span>Device type</span>
                <span>{TYPE_LABELS[type]}</span>
              </div>
            )}
            {isNew && type === '' && (
              <Select
                label="Existing device"
                value={d.str('name')}
                onChange={(v) => d.set('name', v)}
                options={[
                  ['', '— select —'],
                  ...liveNames.filter((n) => !configured.has(n)).map((n): [string, string] => [n, n]),
                ]}
                error={errors.name}
              />
            )}
            {(type === '8021q' || type === '8021ad' || type === 'macvlan') && (
              <Select
                label="Base device"
                value={d.str('ifname')}
                onChange={(v) => d.set('ifname', v)}
                options={[
                  ['', '— select —'],
                  ...liveNames.filter((n) => n !== name).map((n): [string, string] => [n, n]),
                ]}
                error={isNew && errors.ifname}
              />
            )}
            {(type === '8021q' || type === '8021ad') && (
              <Text label="VLAN ID" value={d.str('vid')} onInput={(v) => d.set('vid', v)} error={isNew && errors.vid} />
            )}
            {type !== '' &&
              (isNew ? (
                <Text
                  label="Device name"
                  value={name}
                  onInput={(v) => {
                    setNameEdited(true);
                    d.set('name', v);
                  }}
                  error={errors.name}
                />
              ) : null)}
            {portsField}
            {type === 'bonding' && canonical(d.str('policy'), ['active-backup'], 'balance-rr') === 'active-backup' && (
              <Select
                label="Primary device"
                value={d.str('primary')}
                onChange={(v) => d.set('primary', v)}
                options={[['', '— none —'], ...d.arr('ports').map((p): [string, string] => [p, p])]}
              />
            )}
            {fieldsOf('general')}
            <Text label="Description" value={d.str('description')} onInput={(v) => d.set('description', v)} />
          </>
        )}
        {tab === 'advanced' && fieldsOf('advanced')}
        {tab === 'brport' && fieldsOf('brport')}
        {tab === 'pse' && fieldsOf('pse')}
        {tab === 'bridgevlan' && (
          <>
            <Check
              label="Enable VLAN filtering"
              checked={d.flag('vlan_filtering', vlanFilteringDefault)}
              onChange={(v) => d.setFlag('vlan_filtering', v, vlanFilteringDefault)}
            />
            {vlans.length > 0 ? (
              <>
                <p class="muted small">
                  <span class="vlan-chip u">U</span> untagged · <span class="vlan-chip t">T</span> tagged ·{' '}
                  <span class="vlan-chip p">P</span> PVID: the VLAN for untagged incoming traffic, one per port. Click a
                  cell to cycle. Local: the bridge itself is a member, so interfaces can use <code>{name}.ID</code>.
                </p>
                <div class="table-wrap">
                  <table class="vlan">
                    <thead>
                      <tr>
                        <th scope="col">VLAN ID</th>
                        <th scope="col">Local</th>
                        {vlanColumns.map((p) => (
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
                              aria-invalid={
                                !(Number(v.vlan) >= 1 && Number(v.vlan) <= 4094) ||
                                vlans.filter((x) => Number(x.vlan) === Number(v.vlan)).length > 1
                              }
                              value={v.vlan}
                              onInput={(e) => {
                                const val = e.currentTarget.value;
                                setVlans((vs) => vs.map((x, j) => (j === i ? { ...x, vlan: val } : x)));
                              }}
                            />
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`VLAN ${v.vlan} local`}
                              checked={v.local}
                              onChange={(e) => {
                                const local = e.currentTarget.checked;
                                setVlans((vs) => vs.map((x, j) => (j === i ? { ...x, local } : x)));
                              }}
                            />
                          </td>
                          {vlanColumns.map((p) => (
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
                No VLANs: all ports share one untagged network. Adding a VLAN enables filtering.
              </p>
            )}
            <Button
              small
              class="vlan-add"
              onClick={() =>
                setVlans((vs) => [
                  ...vs,
                  {
                    vlan: String(Math.max(0, ...vs.map((v) => Number(v.vlan) || 0)) + 1),
                    ports: {},
                    original: {},
                    local: true,
                  },
                ])
              }
            >
              Add VLAN
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
