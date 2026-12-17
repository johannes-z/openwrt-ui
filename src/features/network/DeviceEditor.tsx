import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import { Check, ListInput, Modal, SaveFooter, Select, Tabs, Text } from '../../ui/kit';
import { BridgeVlans } from './BridgeVlans';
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
import { bridgePortCandidates, readVlans, vidError, vlanPorts, vlanUsers } from './model';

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
  ssids: Record<string, string>;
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

  const originalVlans = readVlans(props.network, d.str('name'));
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
    vlans: vlans.map((v) => vidError(v, vlans)).find(Boolean) ?? false,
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
      <Tabs tabs={tabs.map(([k, l]) => [k, l, badTabs.has(k)])} value={tab} onChange={setTab} />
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
          <BridgeVlans
            bridge={name}
            filtering={d.flag('vlan_filtering', vlanFilteringDefault)}
            onFiltering={(v) => d.setFlag('vlan_filtering', v, vlanFilteringDefault)}
            vlans={vlans}
            onChange={setVlans}
            ports={vlanColumns}
            users={vlanUsers(props.network, name)}
            ssids={props.ssids}
          />
        )}
      </div>
    </Modal>
  );
}
