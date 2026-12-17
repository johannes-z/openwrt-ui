import type { IfaceStatus } from '../../lib/device';
import { ip4ToInt, ip6Bytes } from '../../lib/net';

export interface RtTable {
  id: number;
  name: string;
}

// Table 0 (unspec) is not selectable, as in LuCI.
export function parseRtTables(text: string): RtTable[] {
  return text.split('\n').flatMap((l) => {
    const m = /^(\d+)\s+(\S+)$/.exec(l.trim());
    return m?.[1] && m[2] && Number(m[1]) > 0 ? [{ id: Number(m[1]), name: m[2] }] : [];
  });
}

const pairs = (words: string[]) => {
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < words.length; i += 2) {
    const k = words[i];
    const v = words[i + 1];
    if (k !== undefined && v !== undefined && !(k in out)) out[k] = v;
  }
  return out;
};

export interface ActiveRoute {
  type: string;
  target: string;
  dev?: string;
  via?: string;
  src?: string;
  metric: string;
  table: string;
  proto?: string;
}

// Like LuCI's status view: unicast routes only, link-local and multicast prefixes left out.
export function parseRoutes(text: string, v6: boolean): ActiveRoute[] {
  return text.split('\n').flatMap((line) => {
    const m = /^(?:([a-z_]+|\d+) )?(default|[0-9a-f:./]+) (.+)$/.exec(line.trim());
    if (!m?.[2] || !m[3]) return [];
    const type = m[1] ?? 'unicast';
    const target = m[2] === 'default' ? (v6 ? '::/0' : '0.0.0.0/0') : m[2];
    if (type !== 'unicast' || target === 'fe80::/64' || target === 'ff00::/8') return [];
    // Flags without values (onlink, linkdown) would shift key/value pairs, so they are dropped first.
    const f = pairs(m[3].split(/\s+/).filter((w) => !['onlink', 'linkdown', 'pervasive', 'offload'].includes(w)));
    return [
      {
        type,
        target,
        dev: f.dev,
        via: f.via,
        src: f.src ?? f.from,
        metric: f.metric ?? '0',
        table: f.table ?? 'main',
        proto: f.proto,
      },
    ];
  });
}

export interface Neighbour {
  ip: string;
  mac: string;
  dev: string;
  state: string;
  router: boolean;
}

// Entries without a link-layer address (FAILED, INCOMPLETE) and IPv6 link-local ones are skipped, as in LuCI.
export function parseNeighbours(text: string): Neighbour[] {
  return text.split('\n').flatMap((line) => {
    const m = /^([0-9a-f:.]+) (.+) (\S+) *$/i.exec(line.trim());
    if (!m?.[1] || !m[2] || !m[3] || /^fe[89a-f][0-9a-f]:/i.test(m[1])) return [];
    const words = m[2].trim().split(/\s+/);
    const router = words.includes('router');
    const f = pairs(words.filter((w) => w !== 'router' && w !== 'proxy'));
    if (!f.lladdr) return [];
    return [{ ip: m[1], mac: f.lladdr.toLowerCase(), dev: f.dev ?? '', state: m[3], router }];
  });
}

export interface ActiveRule {
  priority: string;
  rule: string;
}

export function parseRules(text: string): ActiveRule[] {
  return text.split('\n').flatMap((l) => {
    const m = /^(\d+):\s+(.+)$/.exec(l.trim());
    return m?.[1] && m[2] ? [{ priority: m[1], rule: m[2] }] : [];
  });
}

function ipBits(addr: string, v6: boolean): bigint | undefined {
  if (!v6) {
    const n = ip4ToInt(addr);
    return n === undefined ? undefined : BigInt(n);
  }
  return ip6Bytes(addr)?.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
}

function sameNet(a: string, b: string, mask: number, v6: boolean) {
  const width = v6 ? 128 : 32;
  const x = ipBits(a, v6);
  const y = ipBits(b, v6);
  if (x === undefined || y === undefined || mask < 0 || mask > width) return false;
  const shift = BigInt(width - mask);
  return x >> shift === y >> shift;
}

// The logical interface owning a device and address: the most specific matching address, prefix or route.
export function interfaceFor(ifaces: IfaceStatus[], dev: string | undefined, addr: string, mask: number, v6: boolean) {
  let best: string | undefined;
  let bestMask = -1;
  for (const i of ifaces) {
    if (!dev || (i.l3_device !== dev && i.device !== dev)) continue;
    const entries = [
      ...(i['ipv4-address'] ?? []),
      ...(i['ipv6-address'] ?? []),
      ...(i['ipv6-prefix'] ?? []),
      ...(i['ipv6-prefix-assignment'] ?? []),
      ...(i.route ?? []).map((r) => ({ address: r.target, mask: r.mask })),
    ];
    for (const e of entries) {
      if (!sameNet(e.address, addr, e.mask, v6) || mask < e.mask) continue;
      if (e.mask > bestMask) {
        best = i.interface;
        bestMask = e.mask;
      }
    }
  }
  return best;
}
