import type { Lease, Neighbor, Station } from '../../lib/device';
import { inSubnet, intToIp4, ip4ToInt, maskToPrefix, normMac, parseCidr4, subnet, type Subnet4 } from '../../lib/net';
import { bool, list, opt, type Section } from '../../lib/uci';

export interface Pool {
  iface: string;
  section: Section;
  net: Subnet4;
  routerIp: string;
  start: number;
  end: number;
  enabled: boolean;
}

export function ifaceSubnet(iface: Section | undefined): { ip: string; net: Subnet4 } | undefined {
  const first = list(iface, 'ipaddr')[0];
  if (!first) return undefined;
  const mask = opt(iface, 'netmask');
  const c = parseCidr4(first.includes('/') || !mask ? first : `${first}/${maskToPrefix(mask) ?? 24}`);
  const net = c && subnet(c.ip, c.prefix);
  return c && net ? { ip: c.ip, net } : undefined;
}

export function pools(network: Section[], dhcp: Section[]): Pool[] {
  return dhcp
    .filter((s) => s['.type'] === 'dhcp')
    .flatMap((s) => {
      const name = opt(s, 'interface') ?? s['.name'];
      const iface = network.find((n) => n['.type'] === 'interface' && n['.name'] === name);
      const sn = opt(iface, 'proto') === 'static' ? ifaceSubnet(iface) : undefined;
      if (!sn) return [];
      const start = sn.net.network + Number(opt(s, 'start') ?? 100);
      const end = Math.min(start + Number(opt(s, 'limit') ?? 150) - 1, sn.net.broadcast - 1);
      return [{ iface: name, section: s, net: sn.net, routerIp: sn.ip, start, end, enabled: !bool(s, 'ignore') }];
    });
}

export function poolFor(all: Pool[], ip: string) {
  return all.find((p) => inSubnet(ip, p.net));
}

// Groups items by the DHCP network their address belongs to, in pool order; items outside every pool come last.
export function groupByPool<T>(items: T[], all: Pool[], ip: (t: T) => string): { pool?: Pool; items: T[] }[] {
  const groups: { pool?: Pool; items: T[] }[] = all.map((pool) => ({ pool, items: [] }));
  const other: T[] = [];
  for (const item of items) {
    const p = poolFor(all, ip(item));
    (groups.find((g) => g.pool === p)?.items ?? other).push(item);
  }
  return [...groups, { items: other }].filter((g) => g.items.length > 0);
}

export type ClientKind = 'static' | 'dynamic' | 'unknown';

export interface Client {
  key: string;
  mac: string;
  ip: string;
  hostname: string;
  kind: ClientKind;
  host?: Section;
  lease?: Lease;
  online: boolean;
  station?: Station;
  pool?: Pool;
}

export const hostMacs = (h: Section) => list(h, 'mac').map(normMac);

// One row per device, merging dnsmasq leases, static host entries, the ARP table and Wi-Fi associations.
export function mergeClients(
  leases: Lease[],
  hosts: Section[],
  arp: Neighbor[],
  stations: Station[],
  all: Pool[],
): Client[] {
  const macs = new Set([...leases.map((l) => l.mac), ...hosts.flatMap(hostMacs), ...arp.map((a) => a.mac)]);
  const online = new Set([...arp.map((a) => a.mac), ...stations.map((s) => s.mac)]);
  const out: Client[] = [];
  for (const mac of macs) {
    const lease = leases.find((l) => l.mac === mac);
    const host = hosts.find((h) => hostMacs(h).includes(mac));
    const n = arp.find((a) => a.mac === mac);
    if (!lease && !host && n && !poolFor(all, n.ip)) continue;
    const ip = (host && opt(host, 'ip')) || lease?.ip || n?.ip || '';
    out.push({
      key: mac,
      mac,
      ip,
      hostname: (host && opt(host, 'name')) || lease?.hostname || '',
      kind: host ? 'static' : lease ? 'dynamic' : 'unknown',
      host,
      lease,
      online: online.has(mac),
      station: stations.find((s) => s.mac === mac),
      pool: poolFor(all, ip),
    });
  }
  return out;
}

export interface Issue {
  level: 'bad' | 'warn';
  text: string;
}

export function hostIssues(h: Section, hosts: Section[], leases: Lease[], all: Pool[]): Issue[] {
  const issues: Issue[] = [];
  const ip = opt(h, 'ip');
  const macs = hostMacs(h);
  const others = hosts.filter((x) => x !== h);
  if (ip && ip !== 'ignore') {
    const dup = others.find((x) => opt(x, 'ip') === ip);
    if (dup) issues.push({ level: 'bad', text: `IP also assigned to ${opt(dup, 'name') ?? hostMacs(dup).join(', ')}` });
    const p = poolFor(all, ip);
    if (!p) issues.push({ level: 'warn', text: 'IP is outside every DHCP subnet' });
    else if (ip === p.routerIp) issues.push({ level: 'bad', text: 'IP is the router address' });
    const holder = leases.find((l) => l.ip === ip && !macs.includes(l.mac));
    if (holder)
      issues.push({
        level: 'warn',
        text: `Currently leased to ${holder.hostname || holder.mac}; it moves after lease renewal`,
      });
  }
  for (const m of macs) {
    const dup = others.find((x) => hostMacs(x).includes(m));
    if (dup) issues.push({ level: 'bad', text: `MAC ${m} also used by ${opt(dup, 'name') ?? 'another entry'}` });
  }
  // dnsmasq can also match a reservation by the hostname the client sends.
  if (!macs.length && !opt(h, 'duid') && !opt(h, 'name')) {
    issues.push({ level: 'bad', text: 'No MAC address, DUID or hostname to match the client' });
  }
  return issues;
}

// Prefers addresses outside the dynamic range so a reservation never collides with a future dynamic lease.
export function suggestIp(pool: Pool, used: Set<string>): string | undefined {
  const free = (n: number) => !used.has(intToIp4(n)) && intToIp4(n) !== pool.routerIp;
  for (let n = pool.net.network + 2; n < pool.start; n++) if (free(n)) return intToIp4(n);
  for (let n = pool.end + 1; n < pool.net.broadcast; n++) if (free(n)) return intToIp4(n);
  for (let n = pool.start; n <= pool.end; n++) if (free(n)) return intToIp4(n);
  return undefined;
}

export function inDynamicRange(pool: Pool | undefined, ip: string) {
  const n = ip4ToInt(ip);
  return !!pool && n !== undefined && n >= pool.start && n <= pool.end;
}
