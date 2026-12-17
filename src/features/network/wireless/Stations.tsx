import * as uci from '../../../lib/uci';
import { list, opt, type Section } from '../../../lib/uci';
import { duration } from '../../../lib/format';
import { AsyncButton, Card, Loading, Table } from '../../../ui/kit';
import { attempt } from '../../../ui/toast';
import * as api from './api';
import { type Assoc, type ClientSecurity, formatWifiRate, signalTitle } from '../../../lib/wifi';

export interface StationRow extends Assoc {
  ifname: string;
  section: Section;
  ap: boolean;
  security?: ClientSecurity;
}

export interface HostHints {
  name: Map<string, string>;
  ipv4: Map<string, string>;
  ipv6: Map<string, string>;
}

export function Stations(props: { rows?: StationRow[]; hosts: HostHints; canWrite: boolean; hostapd: boolean }) {
  const { hosts } = props;
  const disconnect = (s: StationRow) => attempt(() => api.disconnect(s.ifname, s.mac), `Disconnected ${s.mac}`);
  const addToList = (s: StationRow) =>
    attempt(async () => {
      await api.disconnect(s.ifname, s.mac);
      await uci.set('wireless', s.section['.name'], { maclist: [...list(s.section, 'maclist'), s.mac] });
    }, `${s.mac} added to the MAC filter list`);
  return (
    <Card title="Associated stations">
      {!props.rows ? (
        <Loading lines={3} />
      ) : (
        <Table
          rows={props.rows}
          rowKey={(s) => s.ifname + s.mac}
          initialSort="host"
          empty="No information available."
          columns={[
            {
              key: 'net',
              label: 'Network',
              render: (s) => (
                <span>
                  {opt(s.section, 'ssid') ?? opt(s.section, 'mesh_id') ?? s.ifname}{' '}
                  <small class="muted">({s.ifname})</small>
                  {s.security && (
                    <>
                      <br />
                      <small class="muted">
                        {s.security.akm} · {s.security.pairwise_cipher}
                        {s.security.auth_alg === 'ft' ? ' · FT roam' : ''}
                      </small>
                    </>
                  )}
                </span>
              ),
              sort: (s) => s.ifname,
            },
            { key: 'mac', label: 'MAC address', render: (s) => <code>{s.mac}</code>, sort: (s) => s.mac },
            {
              key: 'host',
              label: 'Host',
              render: (s) => {
                const ips = [hosts.ipv4.get(s.mac), hosts.ipv6.get(s.mac)].filter(Boolean).join(', ');
                const name = hosts.name.get(s.mac);
                return name ? (
                  <span>
                    {name} {ips && <small class="muted">({ips})</small>}
                  </span>
                ) : (
                  ips || <span class="muted">?</span>
                );
              },
              sort: (s) => hosts.name.get(s.mac) ?? hosts.ipv4.get(s.mac) ?? 'zzz',
            },
            {
              key: 'sig',
              label: 'Signal / Noise',
              render: (s) => (
                <span class="nowrap" title={signalTitle(s.signal, s.noise)}>
                  {s.signal}
                  {s.noise ? `/${s.noise}` : ''} dBm
                </span>
              ),
              sort: (s) => -s.signal,
            },
            {
              key: 'rate',
              label: 'RX rate / TX rate',
              render: (s) => (
                <small>
                  {formatWifiRate(s.rx)}
                  <br />
                  {formatWifiRate(s.tx)}
                </small>
              ),
            },
            {
              key: 'time',
              label: 'Connected',
              render: (s) => (s.connected_time !== undefined ? duration(s.connected_time) : '-'),
              sort: (s) => s.connected_time ?? 0,
            },
            {
              key: 'act',
              label: '',
              class: 'actions',
              render: (s) => {
                if (!props.hostapd || !s.ap || !props.canWrite) return '-';
                const filter = opt(s.section, 'macfilter');
                const listed = list(s.section, 'maclist').some((m) => m.toLowerCase() === s.mac);
                return (
                  <span class="row nowrap">
                    <AsyncButton small kind="danger" onClick={() => disconnect(s)}>
                      Disconnect
                    </AsyncButton>
                    {(filter === 'allow' || filter === 'deny') && !listed && (
                      <AsyncButton small onClick={() => addToList(s)}>
                        {filter === 'allow' ? 'Add to allow list' : 'Add to deny list'}
                      </AsyncButton>
                    )}
                  </span>
                );
              },
            },
          ]}
        />
      )}
    </Card>
  );
}
