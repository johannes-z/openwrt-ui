import { useRef, useState } from 'preact/hooks';
import { useData } from '../../../lib/hooks';
import * as uci from '../../../lib/uci';
import * as wifi from '../../../lib/wifi';
import { formatEncryption } from '../../../lib/wifi';
import { list, opt, options, type Section } from '../../../lib/uci';
import { zones as zoneSections } from '../../../lib/zones';
import { Badge, Button, Check, ErrorBox, Loading, Modal, SaveFooter, Table, Text } from '../../../ui/kit';
import { SignalBars } from '../../../ui/SignalBars';
import { ZonePicker } from '../../../ui/ZonePicker';
import * as api from './api';
import { joinEncryptionOf, joinHtmode, nextWifinet, wepKeyError, wpaKeyError } from './model';
import { isUciName } from './networks';
import type { ScanResult } from './types';

type Seen = ScanResult & { stale: boolean };

// Keeps networks from earlier scans (dimmed) like LuCI, since a single scan often misses some.
export function ScanDialog(props: { radio: string; onJoin: (bss: ScanResult) => void; onClose: () => void }) {
  const [auto, setAuto] = useState(true);
  const seen = useRef(new Map<string, Seen>());
  const res = useData(
    async () => {
      const fresh = await api.scan(props.radio);
      for (const r of seen.current.values()) r.stale = true;
      for (const r of fresh) seen.current.set(r.bssid, { ...r, stale: false });
      return [...seen.current.values()];
    },
    [props.radio],
    auto ? 5000 : 0,
  );
  return (
    <Modal
      title={`Join network: wireless scan (${props.radio})`}
      wide
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={() => setAuto(!auto)}>{auto ? 'Stop refresh' : 'Start refresh'}</Button>
          <Button onClick={props.onClose}>Dismiss</Button>
        </>
      }
    >
      <ErrorBox error={res.error} />
      {res.status === 'loading' ? (
        <Loading lines={5} />
      ) : (
        <Table
          rows={res.data ?? []}
          rowKey={(r) => r.bssid}
          rowClass={(r) => (r.stale ? 'disabled' : '')}
          initialSort="signal"
          empty="No networks found."
          columns={[
            { key: 'signal', label: 'Signal', render: (r) => <SignalBars dbm={r.signal} />, sort: (r) => -r.signal },
            {
              key: 'ssid',
              label: 'SSID',
              render: (r) => r.ssid || <em class="muted">hidden</em>,
              sort: (r) => r.ssid ?? '',
            },
            { key: 'ch', label: 'Channel', render: (r) => r.channel, sort: (r) => r.channel },
            { key: 'mode', label: 'Mode', render: (r) => r.mode ?? '' },
            { key: 'bssid', label: 'BSSID', render: (r) => <code>{r.bssid}</code> },
            {
              key: 'enc',
              label: 'Encryption',
              render: (r) => (r.encryption?.enabled ? formatEncryption(r.encryption) : <Badge tone="warn">open</Badge>),
            },
            {
              key: 'act',
              label: '',
              class: 'actions',
              render: (r) => (
                <Button small kind="primary" onClick={() => props.onJoin(r)}>
                  Join network
                </Button>
              ),
            },
          ]}
        />
      )}
    </Modal>
  );
}

export function JoinDialog(props: {
  bss: ScanResult;
  radio: Section;
  wireless: Section[];
  network: Section[];
  firewall: Section[];
  onJoined: (section: string) => void;
  onClose: () => void;
}) {
  const { bss } = props;
  const enc = joinEncryptionOf(bss.encryption);
  const hidden = !bss.ssid;
  const nameUsed = (n: string) => {
    const s = props.network.find((x) => x['.name'] === n);
    if (!s) return false;
    if (s['.type'] !== 'interface') return true;
    return (
      Boolean(opt(s, 'device') ?? opt(s, 'ifname')) ||
      props.wireless.some((w) => w['.type'] === 'wifi-iface' && list(w, 'network').includes(n))
    );
  };
  const [name, setName] = useState(() => {
    let n = 'wwan';
    for (let i = 2; nameUsed(n); i++) n = `wwan${i}`;
    return n;
  });
  const [ssid, setSsid] = useState('');
  const [replace, setReplace] = useState(false);
  const [pass, setPass] = useState('');
  const [lock, setLock] = useState(false);
  const joined = useRef<string | undefined>(undefined);
  const [zone, setZone] = useState('wan');
  const zoneNames = zoneSections(props.firewall).map((z) => opt(z, 'name') ?? '');
  const errors = {
    ssid: hidden && ssid === '' && 'The SSID of a hidden network must be entered',
    name: !isUciName(name) ? 'Use letters, digits and _' : nameUsed(name) && 'The network name is already used',
    pass: enc.kind === 'wep' ? wepKeyError(pass) : enc.kind === 'wpa' ? wpaKeyError(pass) : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);

  const save = async () => {
    const radio = props.radio['.name'];
    const ifaces = props.wireless.filter((s) => s['.type'] === 'wifi-iface' && opt(s, 'device') === radio);
    if (replace) for (const s of ifaces) await uci.remove('wireless', s['.name']);
    if (uci.bool(props.radio, 'disabled')) {
      if (!replace) for (const s of ifaces) await uci.set('wireless', s['.name'], { disabled: '1' });
      await uci.set('wireless', radio, { disabled: null });
    }
    const htmode = joinHtmode(bss, (await wifi.iwinfo(radio))?.htmodes ?? [], {
      htmode: opt(props.radio, 'htmode') ?? '',
      band: opt(props.radio, 'band') ?? '',
    });
    await uci.saveDiff('wireless', radio, options(props.radio), {
      ...options(props.radio),
      htmode,
      channel: String(bss.channel),
    });
    const values: Record<string, string> = {
      device: radio,
      mode: bss.mode === 'Ad-Hoc' ? 'adhoc' : 'sta',
      network: name,
      encryption: enc.encryption,
    };
    if (bss.ssid) {
      values.ssid = bss.ssid;
      if (lock) values.bssid = bss.bssid;
    } else {
      values.bssid = bss.bssid;
      values.ssid = ssid;
    }
    if (enc.kind === 'wep') Object.assign(values, { key: '1', key1: pass });
    else if (enc.kind === 'wpa') values.key = pass;
    const sid = nextWifinet(
      props.wireless.map((s) => s['.name']),
      props.wireless.filter((s) => s['.type'] === 'wifi-iface').length,
    );
    await uci.add('wireless', 'wifi-iface', values, sid);
    const existing = props.network.find((s) => s['.name'] === name);
    if (existing) await uci.set('network', name, { proto: 'dhcp' });
    else await uci.add('network', 'interface', { proto: 'dhcp' }, name);
    await joinZone(props.firewall, name, zone);
    joined.current = sid;
  };

  return (
    <Modal
      title={`Joining network: "${bss.ssid ?? bss.bssid}"`}
      onClose={props.onClose}
      footer={
        <SaveFooter
          // SaveFooter closes after saving; a successful join continues in the new network's editor instead.
          onClose={() => (joined.current ? props.onJoined(joined.current) : props.onClose())}
          invalid={invalid}
          save={save}
          done="Network joined; review the new settings"
        />
      }
    >
      {hidden && (
        <Text
          label="Network SSID"
          value={ssid}
          onInput={setSsid}
          error={errors.ssid}
          hint="The SSID must be entered when joining a hidden network."
        />
      )}
      <Check
        label="Replace wireless configuration"
        checked={replace}
        onChange={setReplace}
        hint="Deletes the existing networks of this radio."
      />
      <Text
        label="Name of the new network"
        mono
        value={name}
        onInput={setName}
        error={errors.name}
        hint="Name of the OpenWrt interface (not the SSID). Allowed: A-Z, a-z, 0-9 and _."
      />
      {enc.kind !== 'none' && (
        <Text
          label={enc.kind === 'wep' ? 'WEP passphrase' : 'WPA passphrase'}
          password
          value={pass}
          onInput={setPass}
          error={pass !== '' && errors.pass}
        />
      )}
      {bss.ssid && (
        <Check
          label="Lock to BSSID"
          checked={lock}
          onChange={setLock}
          hint={`Only connect to ${bss.bssid} instead of any access point with this SSID.`}
        />
      )}
      <div class="field">
        <span>Firewall zone</span>
        <ZonePicker
          label="Firewall zone"
          value={zone}
          zones={zoneNames.includes('wan') ? zoneNames : [...zoneNames, 'wan']}
          extra={[['', 'unspecified']]}
          onChange={setZone}
        />
      </div>
    </Modal>
  );
}

// LuCI removes the interface from every zone, then adds it to the chosen one, creating that zone if needed.
async function joinZone(firewall: Section[], iface: string, zone: string) {
  for (const z of zoneSections(firewall)) {
    const nets = list(z, 'network');
    if (nets.includes(iface) && opt(z, 'name') !== zone)
      await uci.set('firewall', z['.name'], { network: nets.filter((n) => n !== iface) });
  }
  if (!zone) return;
  const target = zoneSections(firewall).find((z) => opt(z, 'name') === zone);
  if (target) {
    const nets = list(target, 'network');
    if (!nets.includes(iface)) await uci.set('firewall', target['.name'], { network: [...nets, iface] });
    return;
  }
  const defaults = firewall.find((s) => s['.type'] === 'defaults');
  await uci.add('firewall', 'zone', {
    name: zone,
    input: opt(defaults, 'input') ?? 'DROP',
    output: opt(defaults, 'output') ?? 'DROP',
    forward: opt(defaults, 'forward') ?? 'DROP',
    network: [iface],
  });
}
