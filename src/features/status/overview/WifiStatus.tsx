import * as dev from '../../../lib/device';
import { useFeatures, wifiHas } from '../../../lib/features';
import { duration } from '../../../lib/format';
import { useData } from '../../../lib/hooks';
import { call } from '../../../lib/rpc';
import * as wifi from '../../../lib/wifi';
import {
  type ClientSecurity,
  formatBitrate,
  formatEncryption,
  formatFrequency,
  formatWifiRate,
  isAssociated,
  signalTitle,
} from '../../../lib/wifi';
import { Badge, Card, Dot, ErrorBox, Facts, Loading, Table } from '../../../ui/kit';
import { SignalBars } from '../../../ui/SignalBars';

interface RadioStatus {
  up: boolean;
  disabled?: boolean;
  config: Record<string, unknown>;
  interfaces: { section?: string; ifname?: string; config: Record<string, unknown> }[];
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

const WPS_LABEL: Record<string, string> = {
  Disabled: 'Disabled',
  Active: 'Active',
  'Timed-out': 'Timed out',
  Overlap: 'Overlap',
};

export function WifiStatus() {
  const f = useFeatures();
  const wpsOn = f.data ? wifiHas(f.data, 'wps', 'ap') : false;
  const data = useData(
    async () => {
      const [radios, leases] = await Promise.all([
        call<Record<string, RadioStatus>>('owui', 'wirelessStatus'),
        dev.leases(),
      ]);
      const ifaces = Object.entries(radios).flatMap(([radio, r]) =>
        r.interfaces.map((i) => ({ radio, ...i, ifname: i.ifname ?? '' })),
      );
      const live = await Promise.all(
        ifaces.map(async (i) => {
          if (!i.ifname)
            return { info: undefined, assoc: [], security: new Map<string, ClientSecurity>(), wps: undefined };
          const ap = str(i.config.mode) === 'ap';
          const [info, assoc, security, wps] = await Promise.all([
            wifi.iwinfo(i.ifname),
            wifi.assoclist(i.ifname),
            ap ? wifi.clientSecurity(i.ifname) : new Map<string, ClientSecurity>(),
            wpsOn && ap && str(i.config.wps_pushbutton) === '1' ? wifi.wpsStatus(i.ifname) : undefined,
          ]);
          return { info, assoc, security, wps };
        }),
      );
      return {
        radios: Object.entries(radios).sort(([a], [b]) => a.localeCompare(b)),
        nets: ifaces.map((i, n) => ({
          ...i,
          ...(live[n] ?? { info: undefined, assoc: [], security: new Map<string, ClientSecurity>(), wps: undefined }),
        })),
        leases,
      };
    },
    [wpsOn],
    5000,
  );
  const d = data.data;
  if (d && d.radios.length === 0) return null;
  const stations = (d?.nets ?? []).flatMap((n) => n.assoc.map((a) => ({ net: n, a, sec: n.security.get(a.mac) })));

  return (
    <>
      <Card title="Wireless" actions={<a href="#/network/wireless">Manage</a>}>
        <ErrorBox error={data.error} />
        {!d ? (
          <Loading lines={4} />
        ) : (
          <div class="stack" style={{ gap: '14px' }}>
            {d.radios.map(([name, r]) => {
              const nets = d.nets.filter((n) => n.radio === name);
              const first = nets.find((n) => n.info)?.info;
              return (
                <div key={name} class="stack" style={{ gap: '6px' }}>
                  <div class="row">
                    <Dot on={r.up} />
                    <b>{name}</b>
                    <span class="muted small">
                      {[first?.hardware?.name, first?.hwmodes_text].filter(Boolean).join(' ') ||
                        str(r.config.band) ||
                        ''}
                    </span>
                  </div>
                  {first && (
                    <Facts
                      items={[
                        !!first.bitrate && ['Bitrate', formatBitrate(first.bitrate)],
                        !!first.channel && [
                          'Channel',
                          `${first.channel}${first.frequency ? ` (${formatFrequency(first.frequency)})` : ''}`,
                        ],
                        !!first.country && ['Country', first.country],
                        !!first.noise && ['Noise', `${first.noise} dBm`],
                        first.txpower !== undefined && ['TX power', `${first.txpower} dBm`],
                      ]}
                    />
                  )}
                  {nets.map((n) => {
                    const disabled = r.disabled === true || str(n.config.disabled) === '1';
                    const assoc = isAssociated(n.info) && !disabled;
                    return (
                      <div key={n.section ?? n.ifname} class="wifi-net">
                        <div class="row">
                          {n.info?.signal !== undefined && assoc && <SignalBars dbm={n.info.signal} />}
                          <b>{n.info?.ssid || str(n.config.ssid) || '?'}</b>
                          <Badge>{n.info?.mode ?? str(n.config.mode) ?? '?'}</Badge>
                          {n.ifname && <span class="muted small">{n.ifname}</span>}
                        </div>
                        {assoc ? (
                          <Facts
                            items={[
                              ['BSSID', n.info?.bssid],
                              ['Encryption', formatEncryption(n.info?.encryption)],
                              ['Associations', n.assoc.length || '—'],
                              n.info?.signal !== undefined &&
                                n.info.signal !== 0 && [
                                  'Signal',
                                  `${n.info.signal} dBm${n.info.quality_max ? ` (${Math.round(((n.info.quality ?? 0) / n.info.quality_max) * 100)} %)` : ''}`,
                                ],
                              n.wps !== undefined && ['WPS', WPS_LABEL[n.wps] ?? n.wps],
                            ]}
                          />
                        ) : (
                          <em class="muted small">
                            {disabled ? 'Wireless is disabled' : 'Wireless is not associated'}
                          </em>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      {d && (
        <Card title="Associated stations">
          <Table
            rows={stations}
            rowKey={(s) => s.net.ifname + s.a.mac}
            initialSort="net"
            empty="No information available."
            columns={[
              {
                key: 'net',
                label: 'Network',
                sort: (s) => s.net.ifname,
                render: (s) => (
                  <span class="stack" style={{ gap: '0' }}>
                    <span>
                      {s.net.info?.ssid || str(s.net.config.ssid)} <span class="muted small">({s.net.ifname})</span>
                    </span>
                    {s.sec && (
                      <small class="muted">
                        {[s.sec.akm, s.sec.pairwise_cipher, s.sec.auth_alg === 'ft' ? 'FT roam' : undefined]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    )}
                  </span>
                ),
              },
              { key: 'mac', label: 'MAC address', render: (s) => <code>{s.a.mac}</code>, sort: (s) => s.a.mac },
              {
                key: 'host',
                label: 'Host',
                sort: (s) => d.leases.find((l) => l.mac === s.a.mac)?.hostname ?? '~',
                render: (s) => {
                  const l = d.leases.find((x) => x.mac === s.a.mac);
                  return l ? (
                    <span>
                      {l.hostname || '?'} <span class="muted small">({l.ip})</span>
                    </span>
                  ) : (
                    '?'
                  );
                },
              },
              {
                key: 'sig',
                label: 'Signal / Noise',
                sort: (s) => -s.a.signal,
                class: 'nowrap',
                render: (s) => (
                  <span class="row" title={signalTitle(s.a.signal, s.a.noise)}>
                    <SignalBars dbm={s.a.signal} />
                    {s.a.noise ? `${s.a.signal}/${s.a.noise} dBm` : `${s.a.signal} dBm`}
                  </span>
                ),
              },
              {
                key: 'rate',
                label: 'RX / TX rate',
                render: (s) => (
                  <span class="stack small" style={{ gap: '0' }}>
                    <span>↓ {formatWifiRate(s.a.rx)}</span>
                    <span>↑ {formatWifiRate(s.a.tx)}</span>
                  </span>
                ),
              },
              {
                key: 'time',
                label: 'Connected',
                class: 'nowrap',
                sort: (s) => s.a.connected_time ?? 0,
                render: (s) => (s.a.connected_time !== undefined ? duration(s.a.connected_time) : '—'),
              },
            ]}
          />
        </Card>
      )}
    </>
  );
}
