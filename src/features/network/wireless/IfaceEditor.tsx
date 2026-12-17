import { useState } from 'preact/hooks';
import * as dev from '../../../lib/device';
import { useDraft } from '../../../lib/draft';
import type { Features } from '../../../lib/features';
import { useData } from '../../../lib/hooks';
import * as uci from '../../../lib/uci';
import { list, opt, options, type Section } from '../../../lib/uci';
import * as wifi from '../../../lib/wifi';
import { formatBitrate, formatEncryption, formatFrequency, isAssociated } from '../../../lib/wifi';
import { ErrorBox, Facts, Loading, Modal, SaveFooter, Select, Tabs } from '../../../ui/kit';
import { NetworkSelect } from './fields';
import { bind } from './form';
import { deriveIface, finalizeIface, type IfaceEnv, type IfaceTab, tabOf, validateIface } from './iface';
import {
  activeMode,
  cryptoModes,
  defaultEncryption,
  type IfaceMode,
  ifaceModeOptions,
  MODE_LABEL,
  modeChoices,
  nextWifinet,
} from './model';
import { applyNetworkChanges, isUciName } from './networks';
import { QrDialog } from './QrDialog';
import { RoamingTab } from './RoamingTab';
import { SecurityTab } from './SecurityTab';

interface IfaceEditorProps {
  s?: Section;
  radio: Section;
  wireless: Section[];
  network: Section[];
  timezone: string;
  features: Features;
  canWrite: boolean;
  ifname?: string;
  hosts: [mac: string, name: string][];
  onClose: () => void;
}

const TABS: [IfaceTab, string][] = [
  ['general', 'General'],
  ['security', 'Security'],
  ['macfilter', 'MAC filter'],
  ['advanced', 'Advanced'],
  ['roaming', 'Roaming'],
];

export function IfaceEditor(props: IfaceEditorProps) {
  const radio = props.radio['.name'];
  const lan = props.network.some((s) => s['.type'] === 'interface' && s['.name'] === 'lan');
  const before = props.s ? options(props.s) : {};
  const mac80211 = (opt(props.radio, 'type') ?? 'mac80211') === 'mac80211';
  const is6g = opt(props.radio, 'band') === '6g';
  const crypto = cryptoModes({ mac80211, is6g, features: props.features });
  const d = useDraft(
    props.s
      ? before
      : {
          device: radio,
          mode: 'ap',
          ssid: 'OpenWrt',
          encryption: defaultEncryption(crypto, props.features),
          network: lan ? ['lan'] : [],
        },
  );
  const [tab, setTab] = useState<IfaceTab>('general');
  const [newNet, setNewNet] = useState('');
  const [qr, setQr] = useState(false);
  const netdevs = useData(dev.devices);
  const env: IfaceEnv = {
    features: props.features,
    mac80211,
    radioHtmode: opt(props.radio, 'htmode') ?? '',
  };
  const st = deriveIface(d.draft, env);
  const interfaces = props.network.filter((s) => s['.type'] === 'interface' && s['.name'] !== 'loopback');
  const newNetError =
    newNet === ''
      ? undefined
      : !isUciName(newNet)
        ? 'Use letters, digits and _'
        : props.network.some((s) => s['.name'] === newNet)
          ? 'This name is already used'
          : undefined;
  const errors = validateIface(d.draft, env);
  const badTabs = new Set(Object.keys(errors).map(tabOf));
  if (newNetError) badTabs.add('general');
  const invalid = badTabs.size > 0;
  const hasMesh = props.features.hostapd?.has('mesh') === true || props.features.wpasupplicant?.has('mesh') === true;
  const modes = modeChoices(env.mac80211, hasMesh);
  const b = bind(d, errors);
  const tabs = TABS.filter(([t]) => (t !== 'macfilter' && t !== 'roaming') || env.mac80211).map(
    ([t, l]): [IfaceTab, string] => [t, badTabs.has(t) ? `${l} (!)` : l],
  );

  const save = async () => {
    const nets = [...d.arr('network'), ...(newNet ? [newNet] : [])];
    // A single network stays a plain option when it was one, so an unchanged choice stages nothing.
    const network = nets.length === 1 && typeof before.network === 'string' ? (nets[0] ?? '') : nets;
    const after = finalizeIface({ ...d.draft, network }, env, before);
    const sec =
      props.s?.['.name'] ??
      (await uci.add(
        'wireless',
        'wifi-iface',
        {},
        nextWifinet(
          props.wireless.map((s) => s['.name']),
          props.wireless.filter((s) => s['.type'] === 'wifi-iface').length,
        ),
      ));
    await uci.saveDiff('wireless', sec, before, after);
    // A new network on a disabled radio would never come up, so LuCI enables the radio with it.
    if (!props.s && uci.bool(props.radio, 'disabled')) await uci.set('wireless', radio, { disabled: null });
    const old = props.s ? list(props.s, 'network') : [];
    await applyNetworkChanges(
      props.network,
      nets.filter((n) => !old.includes(n)),
    );
  };

  return (
    <Modal
      title={
        props.s ? `Wireless network ${opt(props.s, 'ssid') ?? opt(props.s, 'mesh_id') ?? ''}` : 'Add wireless network'
      }
      wide
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} />}
    >
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {invalid && !badTabs.has(tab) && (
        <ErrorBox
          error={`Fix the marked fields on: ${tabs
            .filter(([t]) => badTabs.has(t))
            .map(([, l]) => l.replace(' (!)', ''))
            .join(', ')}`}
        />
      )}
      {tab === 'general' && (
        <>
          {props.ifname && <LiveStatus ifname={props.ifname} mode={st.mode} />}
          <Select
            label="Mode"
            value={st.mode}
            onChange={(v) => {
              const m = modes.find((x) => x === v);
              if (!m) return;
              const o = ifaceModeOptions(m);
              d.set('mode', o.mode ?? 'ap');
              d.set('wds', o.wds ?? '');
            }}
            options={modes.map((m): [string, string] => [m, MODE_LABEL[m]])}
            hint={
              env.mac80211 && !hasMesh
                ? '802.11s mesh needs a wpad variant with mesh support (e.g. wpad-mesh-mbedtls).'
                : undefined
            }
          />
          {st.show('mesh_id') && b.text('mesh_id', 'Mesh ID')}
          {st.show('ssid') && b.text('ssid', 'SSID (ESSID)')}
          {st.show('bssid') &&
            b.text('bssid', 'BSSID', {
              mono: true,
              placeholder: 'any',
              hint: 'Only connect to the access point with this MAC address.',
            })}
          <NetworkSelect
            value={d.arr('network')}
            networks={interfaces.map((s) => s['.name'])}
            onChange={(v) => d.set('network', v)}
            newName={newNet}
            onNewName={setNewNet}
            newError={newNetError}
          />
          {st.show('hidden') &&
            b.flag('hidden', 'Hide SSID', {
              hint: 'Where the SSID is hidden, clients may fail to roam and airtime efficiency may be reduced.',
            })}
          {st.show('wmm') &&
            b.flag('wmm', 'WMM mode', {
              dflt: true,
              hint: 'Without Wi-Fi Multimedia QoS, clients may be limited to 802.11a/g rates.',
            })}
        </>
      )}
      {tab === 'security' && (
        <SecurityTab
          d={d}
          b={b}
          st={st}
          errors={errors}
          modes={crypto}
          devices={[
            ...new Set([
              ...props.network.filter((s) => s['.type'] === 'device').map((s) => opt(s, 'name') ?? ''),
              ...Object.keys(netdevs.data ?? {}),
            ]),
          ]
            .filter(Boolean)
            .sort()}
          canWrite={props.canWrite}
          onQr={() => setQr(true)}
        />
      )}
      {tab === 'macfilter' &&
        (st.show('macfilter') ? (
          <>
            {b.select('macfilter', 'MAC address filter', [
              ['', 'Disabled'],
              ['allow', 'Allow listed only'],
              ['deny', 'Allow all except listed'],
            ])}
            {d.str('macfilter') !== '' && (
              <>
                <datalist id="wifi-hosts">
                  {props.hosts.map(([mac, name]) => (
                    <option key={mac} value={mac} label={name ? `${mac} (${name})` : mac} />
                  ))}
                </datalist>
                {b.list('maclist', 'MAC addresses', { placeholder: 'aa:bb:cc:dd:ee:ff', datalist: 'wifi-hosts' })}
              </>
            )}
          </>
        ) : (
          <p class="muted">The MAC filter applies to access points only.</p>
        ))}
      {tab === 'advanced' && (
        <>
          {st.show('mesh_fwding') && b.flag('mesh_fwding', 'Forward mesh peer traffic', { dflt: true })}
          {st.show('mesh_rssi_threshold') &&
            b.text('mesh_rssi_threshold', 'RSSI threshold for joining mesh', {
              placeholder: '0',
              hint: '0 = no threshold, 1 = driver default; in dBm from -255 (weakest) to -10 (strong).',
            })}
          {env.mac80211 && (
            <>
              {b.flag('multicast_to_unicast_all', 'Multicast to unicast', {
                hint: 'ARP, IPv4 and IPv6 multicast is sent as unicast to each client; may break client multicast expectations.',
              })}
              {st.show('isolate') &&
                b.flag('isolate', 'Isolate clients', { hint: 'Clients on this network cannot reach each other.' })}
              {b.flag('bridge_isolate', 'Isolate bridge port', {
                hint: 'Prevents communication with other isolated bridge ports, including clients of this access point.',
              })}
              {b.text('ifname', 'Interface name', { mono: true, placeholder: props.ifname ?? 'automatic' })}
              <datalist id="wifi-macaddr">
                <option value="random" label="randomly generated" />
              </datalist>
              {b.text('macaddr', 'MAC address', {
                mono: true,
                list: 'wifi-macaddr',
                placeholder: 'driver default',
                hint: 'A MAC address or "random"; the usable range may be limited by the driver.',
              })}
              {b.flag('short_preamble', 'Short preamble', { dflt: true })}
              {b.text('dtim_period', 'DTIM interval', {
                placeholder: '2',
                hint: 'Delivery Traffic Indication Message interval; higher saves client battery.',
              })}
              {b.text('wpa_group_rekey', 'Group key rekey interval (s)', { placeholder: '600' })}
              {b.flag('skip_inactivity_poll', 'Disable inactivity polling')}
              {b.text('max_inactivity', 'Station inactivity limit (s)', {
                placeholder: '300',
                hint: '802.11v BSS max idle.',
              })}
              {b.text('max_listen_interval', 'Maximum allowed listen interval', { placeholder: '65535' })}
              {b.flag('disassoc_low_ack', 'Disassociate on low acknowledgement', {
                dflt: true,
                hint: 'Lets the access point disconnect clients with excessive packet loss.',
              })}
            </>
          )}
        </>
      )}
      {tab === 'roaming' && <RoamingTab b={b} st={st} timezone={props.timezone} />}
      {qr && (
        <QrDialog
          ssid={d.str('ssid')}
          encryption={st.base}
          password={st.show('key') && !/^[1-4]$/.test(d.str('key')) ? d.str('key') : ''}
          hidden={d.flag('hidden')}
          onClose={() => setQr(false)}
        />
      )}
    </Modal>
  );
}

function LiveStatus(props: { ifname: string; mode: IfaceMode }) {
  const r = useData(() => wifi.iwinfo(props.ifname), [props.ifname], 5000);
  const i = r.data;
  return (
    <div class="field">
      <span>Status</span>
      <div>
        {r.status === 'loading' ? (
          <Loading lines={2} />
        ) : !isAssociated(i) ? (
          <em class="muted">Wireless is not associated</em>
        ) : (
          <Facts
            items={[
              ['Mode', activeMode(i.mode, props.mode)],
              ['SSID', i.ssid ?? '?'],
              ['BSSID', <code key="b">{i.bssid}</code>],
              ['Encryption', formatEncryption(i.encryption)],
              ['Channel', `${i.channel ?? '?'} (${formatFrequency(i.frequency ?? 0)})`],
              i.txpower !== undefined && ['Tx power', `${i.txpower} dBm`],
              i.signal !== undefined && ['Signal', `${i.signal} dBm`],
              i.noise !== undefined && ['Noise', `${i.noise} dBm`],
              ['Bitrate', formatBitrate(i.bitrate ?? 0)],
              ['Country', i.country ?? '?'],
            ]}
          />
        )}
      </div>
    </div>
  );
}
