import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { duration } from '../../lib/format';
import { useConfigs, useData } from '../../lib/hooks';
import { call } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Badge,
  Button,
  Card,
  Check,
  Dot,
  ErrorBox,
  Loading,
  Modal,
  Page,
  Select,
  Switch,
  Table,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { SignalBars } from '../../ui/SignalBars';

interface RadioStatus {
  up: boolean;
  interfaces: { section: string; ifname?: string }[];
}

const ENCRYPTION: [string, string][] = [
  ['sae-mixed', 'WPA2/WPA3 Personal (recommended)'],
  ['sae', 'WPA3 Personal'],
  ['psk2', 'WPA2 Personal'],
  ['psk-mixed', 'WPA/WPA2 Personal'],
  ['owe', 'Enhanced Open (OWE)'],
  ['none', 'Open (no encryption)'],
];

const CHANNELS: Record<string, string[]> = {
  '2g': ['auto', ...Array.from({ length: 13 }, (_, i) => String(i + 1))],
  '5g': [
    'auto',
    '36',
    '40',
    '44',
    '48',
    '52',
    '56',
    '60',
    '64',
    '100',
    '104',
    '108',
    '112',
    '116',
    '120',
    '124',
    '128',
    '132',
    '136',
    '140',
    '149',
    '153',
    '157',
    '161',
    '165',
  ],
  '6g': [
    'auto',
    '1',
    '5',
    '9',
    '13',
    '17',
    '21',
    '25',
    '29',
    '33',
    '37',
    '41',
    '45',
    '49',
    '53',
    '57',
    '61',
    '65',
    '69',
    '73',
    '77',
    '81',
    '85',
    '89',
    '93',
  ],
};

const HTMODES: Record<string, string[]> = {
  '2g': ['HT20', 'HT40', 'HE20', 'HE40'],
  '5g': ['HT20', 'HT40', 'VHT20', 'VHT40', 'VHT80', 'VHT160', 'HE20', 'HE40', 'HE80', 'HE160'],
  '6g': ['HE20', 'HE40', 'HE80', 'HE160', 'EHT320'],
};

const BAND_LABEL: Record<string, string> = { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz', '60g': '60 GHz' };

export function Wireless() {
  const cfg = useConfigs('wireless', 'network');
  const live = useData(
    async () => {
      const [status, stations, leases] = await Promise.all([
        call<Record<string, RadioStatus>>('network.wireless', 'status'),
        dev.stations(),
        dev.leases(),
      ]);
      return { status, stations, leases };
    },
    [],
    5000,
  );
  const [edit, setEdit] = useState<{ kind: 'radio'; s: Section } | { kind: 'iface'; s?: Section; radio: string }>();
  const [scan, setScan] = useState<string>();

  const w = cfg.data?.wireless ?? [];
  const radios = w.filter((s) => s['.type'] === 'wifi-device');
  const ifname = (sec: string) =>
    Object.values(live.data?.status ?? {})
      .flatMap((r) => r.interfaces)
      .find((i) => i.section === sec)?.ifname;
  const hostOf = new Map(live.data?.leases.map((l) => [l.mac, l.hostname]));
  const toggle = (s: Section, on: boolean) =>
    attempt(() => uci.set('wireless', s['.name'], { disabled: on ? null : '1' }));

  return (
    <Page title="Wireless">
      <ErrorBox error={cfg.error ?? live.error} />
      {cfg.status === 'loading' && <Loading lines={6} />}
      {radios.length === 0 && cfg.status === 'ready' && (
        <Card>
          <p class="muted">No wireless radios are configured on this device.</p>
        </Card>
      )}
      {radios.map((r) => {
        const band = opt(r, 'band') ?? '2g';
        const ifaces = w.filter((s) => s['.type'] === 'wifi-iface' && opt(s, 'device') === r['.name']);
        const st = live.data?.status[r['.name']];
        return (
          <Card
            key={r['.name']}
            title={
              <span class="row">
                <Dot on={!!st?.up} />
                {r['.name']} <Badge tone="info">{BAND_LABEL[band] ?? band}</Badge>
              </span>
            }
            actions={
              <>
                <span class="muted small">
                  ch {opt(r, 'channel') ?? 'auto'} · {opt(r, 'htmode') ?? ''} ·{' '}
                  {opt(r, 'txpower') ? `${opt(r, 'txpower')} dBm` : 'default power'} · {opt(r, 'country') ?? '00'}
                </span>
                <Switch label="Radio enabled" checked={!uci.bool(r, 'disabled')} onChange={(v) => void toggle(r, v)} />
                <Button
                  small
                  onClick={() => setScan(ifaces.map((i) => ifname(i['.name'])).find(Boolean))}
                  disabled={!st?.up}
                >
                  Scan
                </Button>
                <Button small onClick={() => setEdit({ kind: 'radio', s: r })}>
                  Radio settings
                </Button>
                <Button small kind="primary" onClick={() => setEdit({ kind: 'iface', radio: r['.name'] })}>
                  Add network
                </Button>
              </>
            }
          >
            <Table
              rows={ifaces}
              rowKey={(s) => s['.name']}
              rowClass={(s) => (uci.bool(s, 'disabled') ? 'disabled' : '')}
              empty="No wireless networks on this radio."
              columns={[
                {
                  key: 'on',
                  label: '',
                  render: (s) => (
                    <Switch
                      label="Network enabled"
                      checked={!uci.bool(s, 'disabled')}
                      onChange={(v) => void toggle(s, v)}
                    />
                  ),
                },
                {
                  key: 'ssid',
                  label: 'SSID',
                  render: (s) => (
                    <span class="row">
                      <b>{opt(s, 'ssid')}</b>
                      {uci.bool(s, 'hidden') && <Badge>hidden</Badge>}
                    </span>
                  ),
                },
                {
                  key: 'mode',
                  label: 'Mode',
                  render: (s) =>
                    ({ ap: 'Access point', sta: 'Client', mesh: 'Mesh' })[opt(s, 'mode') ?? 'ap'] ?? opt(s, 'mode'),
                },
                {
                  key: 'net',
                  label: 'Network',
                  render: (s) => list(s, 'network').join(', ') || <span class="muted">none</span>,
                },
                {
                  key: 'enc',
                  label: 'Security',
                  render: (s) =>
                    opt(s, 'encryption') === 'none' ? (
                      <Badge tone="warn">open</Badge>
                    ) : (
                      <Badge tone="ok">
                        {ENCRYPTION.find(([e]) => e === opt(s, 'encryption'))?.[1] ?? opt(s, 'encryption')}
                      </Badge>
                    ),
                },
                {
                  key: 'cl',
                  label: 'Clients',
                  render: (s) => live.data?.stations.filter((x) => x.ifname === ifname(s['.name'])).length ?? '—',
                },
                {
                  key: 'act',
                  label: '',
                  class: 'actions',
                  render: (s) => (
                    <>
                      <Button small onClick={() => setEdit({ kind: 'iface', s, radio: r['.name'] })}>
                        Edit
                      </Button>{' '}
                      <AsyncButton
                        small
                        kind="danger"
                        onClick={() =>
                          confirm(`Delete network "${opt(s, 'ssid') ?? ''}"?`)
                            ? attempt(() => uci.remove('wireless', s['.name']))
                            : Promise.resolve()
                        }
                      >
                        Delete
                      </AsyncButton>
                    </>
                  ),
                },
              ]}
            />
          </Card>
        );
      })}
      <Card title="Connected clients">
        <Table
          rows={live.data?.stations ?? []}
          rowKey={(s) => s.ifname + s.mac}
          initialSort="host"
          empty="No clients connected."
          columns={[
            {
              key: 'host',
              label: 'Host',
              render: (s) => hostOf.get(s.mac) || <span class="muted">unknown</span>,
              sort: (s) => hostOf.get(s.mac) || 'zzz',
            },
            { key: 'mac', label: 'MAC', render: (s) => <code>{s.mac}</code> },
            {
              key: 'ssid',
              label: 'Network',
              render: (s) =>
                opt(
                  w.find((x) => ifname(x['.name']) === s.ifname),
                  'ssid',
                ) ?? s.ifname,
            },
            { key: 'sig', label: 'Signal', render: (s) => <SignalBars dbm={s.signal} />, sort: (s) => -s.signal },
            {
              key: 'rate',
              label: 'Rate ↓/↑',
              render: (s) => `${(s.rx.rate / 1000).toFixed(0)} / ${(s.tx.rate / 1000).toFixed(0)} Mbit/s`,
            },
            {
              key: 'time',
              label: 'Connected',
              render: (s) => (s.connected_time !== undefined ? duration(s.connected_time) : '—'),
              sort: (s) => s.connected_time ?? 0,
            },
          ]}
        />
      </Card>
      {edit?.kind === 'radio' && <RadioEditor s={edit.s} onClose={() => setEdit(undefined)} />}
      {edit?.kind === 'iface' && cfg.data && (
        <IfaceEditor
          s={edit.s}
          radio={edit.radio}
          networks={cfg.data.network
            .filter((s) => s['.type'] === 'interface' && s['.name'] !== 'loopback')
            .map((s) => s['.name'])}
          onClose={() => setEdit(undefined)}
        />
      )}
      {scan && <ScanDialog device={scan} onClose={() => setScan(undefined)} />}
    </Page>
  );
}

function RadioEditor(props: { s: Section; onClose: () => void }) {
  const d = useDraft(options(props.s));
  const band = d.str('band') || '2g';
  return (
    <Modal
      title={`Radio ${props.s['.name']}`}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="primary"
            onClick={() =>
              attempt(async () => {
                await uci.saveDiff('wireless', props.s['.name'], options(props.s), d.draft);
                props.onClose();
              }, 'Changes staged')
            }
          >
            Save
          </AsyncButton>
        </>
      }
    >
      <Select
        label="Band"
        value={band}
        onChange={(v) => {
          d.set('band', v);
          d.set('channel', 'auto');
          d.set('htmode', HTMODES[v]?.at(-1) ?? '');
        }}
        options={Object.keys(CHANNELS).map((b) => [b, BAND_LABEL[b] ?? b])}
      />
      <Select
        label="Channel"
        value={d.str('channel') || 'auto'}
        onChange={(v) => d.set('channel', v)}
        options={(CHANNELS[band] ?? []).map((c) => [c, c])}
      />
      <Select
        label="Width / mode"
        value={d.str('htmode')}
        onChange={(v) => d.set('htmode', v)}
        options={(HTMODES[band] ?? []).map((m) => [m, `${m} (${m.replace(/\D/g, '')} MHz)`])}
      />
      <Text
        label="Transmit power (dBm)"
        value={d.str('txpower')}
        onInput={(v) => d.set('txpower', v)}
        placeholder="driver default"
      />
      <Text
        label="Country code"
        value={d.str('country')}
        onInput={(v) => d.set('country', v.toUpperCase())}
        placeholder="e.g. US, DE"
        hint="Determines legal channels and power limits."
      />
      <Select
        label="Cell density"
        value={d.str('cell_density') || '0'}
        onChange={(v) => d.set('cell_density', v)}
        options={[
          ['0', 'Disabled'],
          ['1', 'Normal'],
          ['2', 'High'],
          ['3', 'Very high'],
        ]}
      />
    </Modal>
  );
}

function IfaceEditor(props: { s?: Section; radio: string; networks: string[]; onClose: () => void }) {
  const d = useDraft(
    props.s
      ? options(props.s)
      : { device: props.radio, mode: 'ap', network: 'lan', encryption: 'sae-mixed', ssid: 'OpenWrt' },
  );
  const enc = d.str('encryption') || 'none';
  const needsKey = !['none', 'owe'].includes(enc);
  const errors = {
    ssid: !d.str('ssid') || d.str('ssid').length > 32 ? 'SSID must be 1–32 characters' : undefined,
    key: needsKey && (d.str('key').length < 8 || d.str('key').length > 63) && 'Password must be 8–63 characters',
  };
  const invalid = Object.values(errors).some(Boolean);
  const save = async () => {
    const after = { ...d.draft, key: needsKey ? d.str('key') : '' };
    const sec = props.s?.['.name'] ?? (await uci.add('wireless', 'wifi-iface', {}));
    await uci.saveDiff('wireless', sec, props.s ? options(props.s) : {}, after);
    props.onClose();
  };
  return (
    <Modal
      title={props.s ? `Wireless network ${opt(props.s, 'ssid') ?? ''}` : 'Add wireless network'}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton kind="primary" disabled={invalid} onClick={() => attempt(save, 'Changes staged')}>
            Save
          </AsyncButton>
        </>
      }
    >
      <Text label="SSID" value={d.str('ssid')} onInput={(v) => d.set('ssid', v)} error={errors.ssid} />
      <Select
        label="Mode"
        value={d.str('mode') || 'ap'}
        onChange={(v) => d.set('mode', v)}
        options={[
          ['ap', 'Access point'],
          ['sta', 'Client (connect to another network)'],
          ['mesh', '802.11s mesh'],
        ]}
      />
      <Select
        label="Network"
        value={d.arr('network')[0] ?? ''}
        onChange={(v) => d.set('network', v)}
        options={[['', '— none —'], ...props.networks.map((n): [string, string] => [n, n])]}
        hint="The interface this Wi-Fi network bridges into."
      />
      <Select label="Security" value={enc} onChange={(v) => d.set('encryption', v)} options={ENCRYPTION} />
      {needsKey && (
        <Text label="Password" password value={d.str('key')} onInput={(v) => d.set('key', v)} error={errors.key} />
      )}
      {enc === 'none' && <div class="warnbox">Anyone nearby can join and read unencrypted traffic.</div>}
      {d.str('mode') !== 'sta' && (
        <>
          <Check label="Hide SSID" checked={d.flag('hidden')} onChange={(v) => d.setFlag('hidden', v)} />
          <Check
            label="Isolate clients"
            checked={d.flag('isolate')}
            onChange={(v) => d.setFlag('isolate', v)}
            hint="Clients on this network cannot reach each other."
          />
          <Check
            label="Fast roaming (802.11r)"
            checked={d.flag('ieee80211r')}
            onChange={(v) => d.setFlag('ieee80211r', v)}
          />
        </>
      )}
    </Modal>
  );
}

interface ScanResult {
  ssid?: string;
  bssid: string;
  channel: number;
  signal: number;
  encryption?: { enabled: boolean; description?: string };
}

function ScanDialog(props: { device: string; onClose: () => void }) {
  const res = useData(() => call<{ results: ScanResult[] }>('iwinfo', 'scan', { device: props.device }));
  return (
    <Modal
      title={`Nearby networks (${props.device})`}
      wide
      onClose={props.onClose}
      footer={<Button onClick={res.reload}>Rescan</Button>}
    >
      <ErrorBox error={res.error} />
      {res.status === 'loading' ? (
        <Loading lines={5} />
      ) : (
        <Table
          rows={res.data?.results ?? []}
          rowKey={(r) => r.bssid}
          initialSort="signal"
          columns={[
            {
              key: 'ssid',
              label: 'SSID',
              render: (r) => r.ssid || <span class="muted">hidden</span>,
              sort: (r) => r.ssid ?? '',
            },
            { key: 'bssid', label: 'BSSID', render: (r) => <code>{r.bssid}</code> },
            { key: 'ch', label: 'Channel', render: (r) => r.channel, sort: (r) => r.channel },
            { key: 'signal', label: 'Signal', render: (r) => <SignalBars dbm={r.signal} />, sort: (r) => -r.signal },
            {
              key: 'enc',
              label: 'Security',
              render: (r) =>
                r.encryption?.enabled ? (r.encryption.description ?? 'encrypted') : <Badge tone="warn">open</Badge>,
            },
          ]}
        />
      )}
    </Modal>
  );
}
