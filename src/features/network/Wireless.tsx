import { useState } from 'preact/hooks';
import { useCanWrite } from '../../lib/access';
import * as dev from '../../lib/device';
import { useFeatures } from '../../lib/features';
import { useConfigs, useData } from '../../lib/hooks';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import * as wifi from '../../lib/wifi';
import { type ClientSecurity, formatBitrate, formatEncryption, formatFrequency, type IwInfo } from '../../lib/wifi';
import { AsyncButton, Badge, Button, Card, Dot, ErrorBox, Facts, Loading, Page, Switch, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import * as api from './wireless/api';
import { IfaceEditor } from './wireless/IfaceEditor';
import { activeMode, BAND_LABEL, ifaceMode, MODE_LABEL, parseEncryption } from './wireless/model';
import { RadioEditor } from './wireless/RadioEditor';
import { JoinDialog, ScanDialog } from './wireless/ScanDialog';
import { type HostHints, type StationRow, Stations } from './wireless/Stations';
import type { ScanResult } from './wireless/types';

type Edit =
  | { kind: 'radio'; radio: string }
  | { kind: 'iface'; radio: string; section?: string }
  | { kind: 'scan'; radio: string }
  | { kind: 'join'; radio: string; bss: ScanResult };

async function loadLive(wireless: uci.Section[], wps: boolean) {
  const status = await api.wirelessStatus();
  const ifaces = Object.values(status).flatMap((r) => r.interfaces.filter((i) => i.ifname));
  const radios = Object.keys(status);
  const sectionOf = (name: string) => wireless.find((s) => s['.name'] === name);
  const [radioInfo, ifaceInfo, leases, neigh4, neigh6] = await Promise.all([
    Promise.all(radios.map((r) => wifi.iwinfo(r))),
    Promise.all(
      ifaces.map(async (i) => {
        const ifname = i.ifname ?? '';
        const sec = sectionOf(i.section);
        const ap = (opt(sec, 'mode') ?? 'ap') === 'ap';
        const [info, assoc, security, wpsState] = await Promise.all([
          wifi.iwinfo(ifname),
          wifi.assoclist(ifname),
          ap ? wifi.clientSecurity(ifname) : Promise.resolve(new Map<string, ClientSecurity>()),
          wps && ap && uci.bool(sec, 'wps_pushbutton') ? wifi.wpsStatus(ifname) : Promise.resolve(undefined),
        ]);
        return { section: i.section, ifname, info, assoc, security, wps: wpsState, ap };
      }),
    ),
    dev.leases(),
    dev.neighbors(),
    api.neighbors6(),
  ]);
  return {
    status,
    radioInfo: new Map(radios.map((r, i) => [r, radioInfo[i]])),
    ifaces: ifaceInfo,
    hosts: {
      name: new Map(leases.filter((l) => l.hostname).map((l) => [l.mac, l.hostname])),
      ipv4: new Map([
        ...neigh4.map((n): [string, string] => [n.mac, n.ip]),
        ...leases.map((l): [string, string] => [l.mac, l.ip]),
      ]),
      ipv6: neigh6,
    } satisfies HostHints,
  };
}

export function Wireless() {
  const cfg = useConfigs('wireless', 'network', 'firewall', 'system');
  const feats = useFeatures();
  const canWrite = useCanWrite() === true;
  const w = cfg.data?.wireless ?? [];
  const f = feats.data;
  const wps = f?.hostapd?.has('wps') === true;
  const live = useData(() => loadLive(w, wps), [cfg.data, wps], 5000);
  const [edit, setEdit] = useState<Edit>();
  const [restarting, setRestarting] = useState<string>();

  const radios = w.filter((s) => s['.type'] === 'wifi-device');
  const ifaceLive = (sec: string) => live.data?.ifaces.find((i) => i.section === sec);
  const close = () => setEdit(undefined);

  // LuCI's network_updown: enabling a network also enables its radio; disabling the last one disables the radio.
  const toggleIface = (s: Section, on: boolean) =>
    attempt(async () => {
      const radio = opt(s, 'device') ?? '';
      if (on) {
        await uci.set('wireless', s['.name'], { disabled: null });
        await uci.set('wireless', radio, { disabled: null });
        return;
      }
      await uci.set('wireless', s['.name'], { disabled: '1' });
      const others = w.filter(
        (x) => x['.type'] === 'wifi-iface' && opt(x, 'device') === radio && x['.name'] !== s['.name'],
      );
      if (others.every((x) => uci.bool(x, 'disabled'))) await uci.set('wireless', radio, { disabled: '1' });
    });
  const toggleRadio = (r: Section, on: boolean) =>
    attempt(() => uci.set('wireless', r['.name'], { disabled: on ? null : '1' }));
  const restart = (radio: string) => {
    setRestarting(radio);
    return attempt(() => api.restartRadio(radio), `Radio ${radio} restarted`).finally(() => {
      setRestarting(undefined);
      live.reload();
    });
  };

  const stationRows: StationRow[] = (live.data?.ifaces ?? []).flatMap((i) => {
    const section = w.find((s) => s['.name'] === i.section);
    if (!section) return [];
    return i.assoc.map((a) => ({ ...a, ifname: i.ifname, section, ap: i.ap, security: i.security.get(a.mac) }));
  });
  const radioSec = (name: string) => radios.find((r) => r['.name'] === name);
  const editRadio = edit && 'radio' in edit ? radioSec(edit.radio) : undefined;

  return (
    <Page title="Wireless">
      <ErrorBox error={cfg.error ?? live.error ?? feats.error} />
      {cfg.status === 'loading' && <Loading lines={6} />}
      {radios.length === 0 && cfg.status === 'ready' && (
        <Card>
          <p class="muted">No wireless radios are configured on this device.</p>
        </Card>
      )}
      {radios.map((r) => {
        const name = r['.name'];
        const band = opt(r, 'band') ?? (/a/.test(opt(r, 'hwmode') ?? '') ? '5g' : '2g');
        const ifaces = w.filter((s) => s['.type'] === 'wifi-iface' && opt(s, 'device') === name);
        const st = live.data?.status[name];
        const info = live.data?.radioInfo.get(name);
        const first = ifaces.map((s) => ifaceLive(s['.name'])?.info).find((i): i is IwInfo => !!i?.channel);
        return (
          <Card
            key={name}
            title={
              <span class="row">
                <Dot on={!!st?.up} />
                {name} <Badge tone="info">{BAND_LABEL[band] ?? band}</Badge>
                {info?.hardware?.name && (
                  <span class="muted small">
                    {info.hardware.name} 802.11{info.hwmodes_text ?? info.hwmodes?.join('/') ?? ''}
                  </span>
                )}
              </span>
            }
            actions={
              <>
                <Switch
                  label="Radio enabled"
                  checked={!uci.bool(r, 'disabled')}
                  onChange={(v) => void toggleRadio(r, v)}
                />
                {canWrite && (
                  <AsyncButton
                    small
                    onClick={() => restart(name)}
                    disabled={restarting === name}
                    title="Restart radio interface"
                  >
                    {restarting === name ? 'Restarting…' : 'Restart'}
                  </AsyncButton>
                )}
                <Button small onClick={() => setEdit({ kind: 'scan', radio: name })} title="Find and join network">
                  Scan
                </Button>
                <Button small onClick={() => setEdit({ kind: 'radio', radio: name })}>
                  Radio settings
                </Button>
                <Button small kind="primary" onClick={() => setEdit({ kind: 'iface', radio: name })}>
                  Add network
                </Button>
              </>
            }
          >
            <div class="small muted wifi-radio-status">
              {!live.data ? (
                <Loading lines={1} />
              ) : st?.up && first ? (
                <Facts
                  items={[
                    ['Channel', `${first.channel ?? '?'} (${formatFrequency(first.frequency ?? 0)})`],
                    ['Width', opt(r, 'htmode') ?? 'legacy'],
                    ['Bitrate', formatBitrate(first.bitrate ?? 0)],
                    first.txpower !== undefined && ['Tx power', `${first.txpower} dBm`],
                    first.noise !== undefined && ['Noise', `${first.noise} dBm`],
                    ['Country', first.country ?? opt(r, 'country') ?? '?'],
                  ]}
                />
              ) : (
                <em>{restarting === name ? 'Device is restarting…' : 'Device is not active'}</em>
              )}
            </div>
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
                      checked={!uci.bool(s, 'disabled') && !uci.bool(r, 'disabled')}
                      onChange={(v) => void toggleIface(s, v)}
                    />
                  ),
                },
                {
                  key: 'ssid',
                  label: 'SSID',
                  render: (s) => (
                    <span class="row">
                      <b>{opt(s, 'mode') === 'mesh' ? opt(s, 'mesh_id') : opt(s, 'ssid')}</b>
                      {uci.bool(s, 'hidden') && <Badge>hidden</Badge>}
                    </span>
                  ),
                },
                {
                  key: 'mode',
                  label: 'Mode',
                  render: (s) => {
                    const i = ifaceLive(s['.name'])?.info;
                    return i?.mode && i.mode !== 'Unknown'
                      ? activeMode(i.mode, ifaceMode(options(s)))
                      : MODE_LABEL[ifaceMode(options(s))];
                  },
                },
                {
                  key: 'net',
                  label: 'Network',
                  render: (s) => list(s, 'network').join(', ') || <span class="muted">none</span>,
                },
                {
                  key: 'enc',
                  label: 'Security',
                  render: (s) => {
                    const i = ifaceLive(s['.name'])?.info;
                    if (i?.encryption)
                      return i.encryption.enabled ? formatEncryption(i.encryption) : <Badge tone="warn">open</Badge>;
                    const base = parseEncryption(opt(s, 'encryption') ?? 'none').base;
                    return base === 'none' ? <Badge tone="warn">open</Badge> : base;
                  },
                },
                {
                  key: 'status',
                  label: 'Status',
                  render: (s) => (
                    <IfaceStatus
                      loaded={live.data !== undefined}
                      live={ifaceLive(s['.name'])}
                      disabled={uci.bool(s, 'disabled') || uci.bool(r, 'disabled')}
                    />
                  ),
                },
                {
                  key: 'act',
                  label: '',
                  class: 'actions',
                  render: (s) => {
                    const l = ifaceLive(s['.name']);
                    return (
                      <span class="row nowrap">
                        {l?.wps !== undefined && canWrite && (
                          <AsyncButton
                            small
                            title={`WPS status: ${l.wps}`}
                            onClick={() =>
                              attempt(() =>
                                l.wps === 'Active' ? api.wpsCancel(l.ifname) : api.wpsStart(l.ifname),
                              ).then(live.reload)
                            }
                          >
                            {l.wps === 'Active' ? 'Stop WPS' : 'Start WPS'}
                          </AsyncButton>
                        )}
                        {l && (
                          <a class="btn sm" href={`#/metrics?tab=wireless&dev=${encodeURIComponent(l.ifname)}`}>
                            Graph
                          </a>
                        )}
                        <Button small onClick={() => setEdit({ kind: 'iface', radio: name, section: s['.name'] })}>
                          Edit
                        </Button>
                        <AsyncButton
                          small
                          kind="danger"
                          onClick={() =>
                            confirm(`Delete network "${opt(s, 'ssid') ?? s['.name']}"?`)
                              ? attempt(() => uci.remove('wireless', s['.name']))
                              : Promise.resolve()
                          }
                        >
                          Delete
                        </AsyncButton>
                      </span>
                    );
                  },
                },
              ]}
            />
          </Card>
        );
      })}
      <Stations
        rows={live.data && stationRows}
        hosts={live.data?.hosts ?? { name: new Map(), ipv4: new Map(), ipv6: new Map() }}
        canWrite={canWrite}
        hostapd={f?.hostapd !== undefined}
      />
      {edit?.kind === 'radio' && editRadio && f && <RadioEditor s={editRadio} features={f} onClose={close} />}
      {edit?.kind === 'iface' &&
        editRadio &&
        f &&
        cfg.data &&
        (edit.section === undefined || w.some((s) => s['.name'] === edit.section)) && (
          <IfaceEditor
            s={w.find((s) => s['.name'] === edit.section)}
            radio={editRadio}
            wireless={w}
            network={cfg.data.network}
            timezone={
              opt(
                cfg.data.system.find((s) => s['.type'] === 'system'),
                'timezone',
              ) ?? ''
            }
            features={f}
            canWrite={canWrite}
            ifname={edit.section ? ifaceLive(edit.section)?.ifname : undefined}
            hosts={[...(live.data?.hosts.name ?? new Map<string, string>())]}
            onClose={close}
          />
        )}
      {edit?.kind === 'scan' && (
        <ScanDialog
          radio={edit.radio}
          onClose={close}
          onJoin={(bss) => setEdit({ kind: 'join', radio: edit.radio, bss })}
        />
      )}
      {edit?.kind === 'join' && editRadio && cfg.data && (
        <JoinDialog
          bss={edit.bss}
          radio={editRadio}
          wireless={w}
          network={cfg.data.network}
          firewall={cfg.data.firewall}
          onJoined={(section) => setEdit({ kind: 'iface', radio: edit.radio, section })}
          onClose={close}
        />
      )}
    </Page>
  );
}

function IfaceStatus(props: {
  loaded: boolean;
  live?: { info?: IwInfo; assoc: unknown[]; ap: boolean };
  disabled: boolean;
}) {
  const i = props.live?.info;
  if (!props.loaded) return <Loading lines={2} />;
  if (props.disabled || !wifi.isAssociated(i))
    return <em class="muted small">{props.disabled ? 'Wireless is disabled' : 'Wireless is not associated'}</em>;
  return (
    <span class="small">
      <code>{i.bssid}</code>
      <br />
      {props.live?.ap
        ? `${props.live.assoc.length} client${props.live.assoc.length === 1 ? '' : 's'}`
        : `${i.signal ?? '?'}${i.noise ? `/${i.noise}` : ''} dBm`}
    </span>
  );
}
