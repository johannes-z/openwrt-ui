import { bytes } from '../../../lib/format';
import { useFeatures } from '../../../lib/features';
import { useData } from '../../../lib/hooks';
import { call, readFile } from '../../../lib/rpc';
import * as uci from '../../../lib/uci';
import { zoneColor, zoneOf } from '../../../lib/zones';
import { Badge, Card, ErrorBox, Loading } from '../../../ui/kit';
import { boardPorts, formatLink, parseLink, portNetworks, type Pse, pseSummary } from '../ports';

interface PortStatus {
  carrier?: boolean;
  speed?: string;
  pse?: Pse;
  statistics?: Record<string, number>;
}

const STATS: [string, string][] = [
  ['rx_bytes', 'Received bytes'],
  ['rx_packets', 'Received packets'],
  ['multicast', 'Received multicast'],
  ['rx_errors', 'Receive errors'],
  ['rx_dropped', 'Receive dropped'],
  ['tx_bytes', 'Transmitted bytes'],
  ['tx_packets', 'Transmitted packets'],
  ['tx_errors', 'Transmit errors'],
  ['tx_dropped', 'Transmit dropped'],
  ['collisions', 'Collisions seen'],
];

// LuCI shows this only on DSA targets; swconfig switch ports have no netdev of their own.
export function Ports() {
  const f = useFeatures();
  const swconfig = f.data?.swconfig !== false;
  const data = useData(
    async () => {
      if (swconfig) return undefined;
      const [boardRaw, status, network, firewall] = await Promise.all([
        readFile('/etc/board.json'),
        call<Record<string, PortStatus>>('network.device', 'status', {}),
        uci.load('network'),
        uci.load('firewall'),
      ]);
      const board: unknown = boardRaw ? JSON.parse(boardRaw) : {};
      return { ports: boardPorts(board), status, nets: portNetworks(network), network, firewall };
    },
    [swconfig],
    5000,
  );
  const d = data.data;
  if (swconfig || d?.ports.length === 0) return null;
  if (!d)
    return <Card title="Port status">{data.error ? <ErrorBox error={data.error} /> : <Loading lines={3} />}</Card>;

  return (
    <Card title="Port status" actions={<a href="#/network/devices">Devices</a>}>
      <ErrorBox error={data.error} />
      <div class="ports">
        {d.ports.map((p) => {
          const st = d.status[p.device];
          const link = parseLink(st?.speed);
          const up = st?.carrier === true;
          const poe = pseSummary(st?.pse);
          const nets = d.nets.get(p.device) ?? [];
          const desc = d.network.find((s) => s['.type'] === 'device' && uci.opt(s, 'name') === p.device);
          const s = st?.statistics ?? {};
          const tip = [
            ...STATS.filter(([k]) => s[k] !== undefined).map(
              ([k, l]) => `${l}: ${k.endsWith('bytes') ? bytes(s[k] ?? 0) : String(s[k])}`,
            ),
            ...(st?.pse
              ? [
                  `PoE status: ${st.pse['c33-power-status'] ?? st.pse['podl-power-status'] ?? 'unknown'}`,
                  ...(st.pse['c33-actual-power']
                    ? [`PoE power: ${(st.pse['c33-actual-power'] / 1000).toFixed(1)} W`]
                    : []),
                  ...(st.pse['c33-power-class'] ? [`PoE class: ${st.pse['c33-power-class']}`] : []),
                  ...(st.pse['c33-available-power-limit']
                    ? [`PoE limit: ${(st.pse['c33-available-power-limit'] / 1000).toFixed(1)} W`]
                    : []),
                ]
              : []),
            nets.length ? `Part of: ${nets.join(', ')}` : 'Port is not part of any network',
          ].join('\n');
          return (
            <div class={`port ${up ? 'up' : ''}`} key={p.device} title={tip}>
              <b>{p.device}</b>
              {desc && uci.opt(desc, 'description') && (
                <span class="small muted ellipsis">{uci.opt(desc, 'description')}</span>
              )}
              <span class="small">{link ? formatLink(link) : up ? 'Connected' : 'no link'}</span>
              <span class="port-zones">
                {(nets.length ? nets : ['']).map((n, i) => {
                  const z = n ? uci.opt(zoneOf(d.firewall, n), 'name') : undefined;
                  return <i key={i} style={{ background: z ? zoneColor(z) : 'var(--line)' }} />;
                })}
              </span>
              <span class="small muted nowrap">↑ {bytes(s.tx_bytes ?? 0, 1)}</span>
              <span class="small muted nowrap">↓ {bytes(s.rx_bytes ?? 0, 1)}</span>
              {poe && <Badge tone={poe.tone}>{poe.label}</Badge>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
