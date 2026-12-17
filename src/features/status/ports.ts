import { list, opt, type Section } from '../../lib/uci';

export interface BoardPort {
  role: 'lan' | 'wan';
  device: string;
}

interface BoardJson {
  network?: Partial<Record<'lan' | 'wan', { ports?: unknown; device?: unknown }>>;
}

const isBoardJson = (v: unknown): v is BoardJson => typeof v === 'object' && v !== null;

export function boardPorts(boardJson: unknown): BoardPort[] {
  if (!isBoardJson(boardJson)) return [];
  const out: BoardPort[] = [];
  for (const role of ['lan', 'wan'] as const) {
    const n = boardJson.network?.[role];
    if (!n) continue;
    if (Array.isArray(n.ports)) for (const p of n.ports) if (typeof p === 'string') out.push({ role, device: p });
    if (!Array.isArray(n.ports) && typeof n.device === 'string') out.push({ role, device: n.device });
  }
  return out.sort((a, b) => a.device.localeCompare(b.device, undefined, { numeric: true }));
}

interface Bridge {
  ports: string[];
  vlans: Record<string, string[]>;
  filtering: boolean;
}

const isVid = (v: string | undefined) => v !== undefined && /^\d{1,4}$/.test(v) && Number(v) <= 4095;

// Maps logical devices (bridges, VLANs) to the devices below them, following LuCI's buildVLANMappings().
function vlanMappings(network: Section[]): Record<string, string[]> {
  const mapping: Record<string, string[]> = {};
  const bridges: Record<string, Bridge> = {};

  const resolveChain = (name: string) => {
    let ifname = name;
    while (!mapping[ifname]) {
      const m = /^(.+)\.([^.]+)$/.exec(ifname);
      if (!m?.[1] || m[2] === undefined) break;
      const br = bridges[m[1]];
      if (br) mapping[ifname] = br.filtering ? (br.vlans[m[2]] ?? []) : br.ports;
      else if (isVid(m[2])) mapping[ifname] = [m[1]];
      else break;
      ifname = m[1];
    }
  };

  for (const s of network.filter((x) => x['.type'] === 'bridge-vlan')) {
    const dev = opt(s, 'device');
    const vlan = opt(s, 'vlan');
    if (!dev || !isVid(vlan) || vlan === undefined) continue;
    const br = (bridges[dev] ??= { ports: [], vlans: {}, filtering: true });
    const ports = list(s, 'ports').map((p) => p.replace(/:[ut*]+$/, ''));
    for (const p of ports) if (!br.ports.includes(p)) br.ports.push(p);
    br.vlans[vlan] = ports;
    for (const a of list(s, 'alias')) if (a !== vlan) br.vlans[a] = ports;
  }

  for (const s of network.filter((x) => x['.type'] === 'device')) {
    const name = opt(s, 'name');
    const type = opt(s, 'type');
    if (type === 'bridge' && name) {
      const br = (bridges[name] ??= { ports: [], vlans: {}, filtering: false });
      const f = opt(s, 'vlan_filtering');
      if (f === '0') br.filtering = false;
      else if (f === '1') br.filtering = true;
      for (const p of list(s, 'ports')) if (!br.ports.includes(p)) br.ports.push(p);
      mapping[name] = br.ports;
    } else if ((type === '8021q' || type === '8021ad') && name) {
      const parent = opt(s, 'ifname');
      const vid = opt(s, 'vid');
      if (!parent || !vid) continue;
      const br = bridges[parent];
      mapping[name] = br ? (br.filtering ? (br.vlans[vid] ?? []) : br.ports) : [parent];
      resolveChain(parent);
    }
  }

  for (const br of Object.values(bridges)) {
    for (const p of br.ports) resolveChain(p);
    for (const v of Object.values(br.vlans)) for (const p of v) resolveChain(p);
  }
  for (const s of network.filter((x) => x['.type'] === 'interface')) {
    const d = opt(s, 'device');
    if (d) resolveChain(d);
  }
  return mapping;
}

function resolvePorts(name: string, mapping: Record<string, string[]>, seen = new Set<string>()): string[] {
  const below = mapping[name];
  if (!below) return [name];
  return below.flatMap((m) => {
    if (seen.has(m)) return [];
    seen.add(m);
    return resolvePorts(m, mapping, seen);
  });
}

// Port name -> logical interfaces (UCI interface sections) whose device ends up on that port.
export function portNetworks(network: Section[]): Map<string, string[]> {
  const mapping = vlanMappings(network);
  const out = new Map<string, string[]>();
  for (const s of network.filter((x) => x['.type'] === 'interface')) {
    const d = opt(s, 'device');
    if (!d) continue;
    for (const p of resolvePorts(d, mapping)) out.set(p, [...(out.get(p) ?? []), s['.name']]);
  }
  return out;
}

export interface Link {
  speed: number;
  duplex: 'full' | 'half';
}

// netifd reports link speed as e.g. "1000F"; "-1F" means unknown.
export function parseLink(speed: string | undefined): Link | undefined {
  const m = /^(\d+)([FH])$/.exec(speed ?? '');
  if (!m) return undefined;
  return { speed: Number(m[1]), duplex: m[2] === 'H' ? 'half' : 'full' };
}

export function formatLink(l: Link) {
  const d = l.duplex === 'half' ? ' (H)' : '';
  if (l.speed < 1000) return `${l.speed} M${d}`;
  if (l.speed === 1000) return `1 GbE${d}`;
  return `${l.speed / 1000} GbE${d}`;
}

export interface Pse {
  'c33-power-status'?: string;
  'podl-power-status'?: string;
  'c33-actual-power'?: number;
  'c33-power-class'?: number;
  'c33-available-power-limit'?: number;
}

export function pseSummary(
  pse: Pse | undefined,
): { status: string; tone: 'ok' | 'bad' | 'muted'; label: string } | undefined {
  if (!pse) return undefined;
  const status = pse['c33-power-status'] ?? pse['podl-power-status'];
  const power = pse['c33-actual-power'];
  if (status === 'delivering' && power) return { status, tone: 'ok', label: `PoE ${(power / 1000).toFixed(1)} W` };
  if (status === 'searching') return { status, tone: 'muted', label: 'PoE searching' };
  if (status === 'fault' || status === 'otherfault' || status === 'error')
    return { status, tone: 'bad', label: 'PoE fault' };
  if (status === 'disabled') return { status, tone: 'muted', label: 'PoE off' };
  return undefined;
}
