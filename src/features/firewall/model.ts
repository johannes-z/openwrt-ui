import { inSubnet, intToIp4, ip4ToInt, subnet } from '../../lib/net';
import { ifaceCidr, sortInterfaces } from '../../lib/order';
import { list, opt, type Section } from '../../lib/uci';
import { zoneOf, zones } from '../../lib/zones';

export const POLICIES: [string, string][] = [
  ['ACCEPT', 'accept'],
  ['REJECT', 'reject'],
  ['DROP', 'drop'],
];

export const PROTOCOLS: [string, string][] = [
  ['tcp udp', 'TCP + UDP'],
  ['tcp', 'TCP'],
  ['udp', 'UDP'],
  ['icmp', 'ICMP'],
  ['all', 'Any'],
];

export function protoLabel(s: Section) {
  const p = list(s, 'proto');
  if (!p.length || p.includes('all') || p.includes('any')) return 'any traffic';
  return p.map((x) => x.toUpperCase()).join(', ');
}

const VERBS: Record<string, string> = {
  ACCEPT: 'Allow',
  REJECT: 'Reject',
  DROP: 'Drop',
  NOTRACK: "Don't track",
  MARK: 'Mark',
};

const zoneText = (z: string | undefined, fallback: string) => (z === '*' ? 'any zone' : z ? `zone ${z}` : fallback);

// With `withZones` false the zones are left out, for lists already grouped by direction.
export function describeRule(s: Section, withZones = true): string {
  const target = opt(s, 'target') ?? 'DROP';
  const verb = VERBS[target] ?? target;
  const family = opt(s, 'family');
  const parts = [`${verb} ${protoLabel(s)}${family && family !== 'any' ? ` (${family})` : ''}`];
  const icmp = list(s, 'icmp_type');
  if (icmp.length)
    parts.push(`of type ${icmp.length > 3 ? `${icmp.slice(0, 3).join(', ')} +${icmp.length - 3}` : icmp.join(', ')}`);
  const src = [
    ...(opt(s, 'src_ip') ? [list(s, 'src_ip').join(', ')] : []),
    ...(opt(s, 'src_mac') ? [`MAC ${list(s, 'src_mac').join(', ')}`] : []),
    ...(opt(s, 'src_port') ? [`port ${opt(s, 'src_port') ?? ''}`] : []),
  ];
  const dest = [
    ...(opt(s, 'dest_ip') ? [list(s, 'dest_ip').join(', ')] : []),
    ...(opt(s, 'dest_port') ? [`port ${opt(s, 'dest_port') ?? ''}`] : []),
  ];
  if (withZones) {
    parts.push(
      `from ${zoneText(opt(s, 'src'), 'this device')}`,
      ...src.map((x) => (x.startsWith('port') ? x : `(${x})`)),
    );
    parts.push(
      `to ${zoneText(opt(s, 'dest'), 'this device')}`,
      ...dest.map((x) => (x.startsWith('port') ? x : `(${x})`)),
    );
  } else {
    if (src.length) parts.push(`from ${src.join(' ')}`);
    if (dest.length) parts.push(`to ${dest.join(' ')}`);
  }
  return parts.join(' ');
}

export function describeForward(s: Section): string {
  const ext = opt(s, 'src_dport');
  const int = opt(s, 'dest_port') ?? ext;
  // fw4 DNATs to the router's own address when no dest_ip is set (e.g. DNS hijacking).
  const ip = opt(s, 'dest_ip');
  const target = ip ? `${ip}${int ? `:${int}` : ''}` : `this router${int ? ` port ${int}` : ''}`;
  return `${protoLabel(s)} on ${opt(s, 'src') ?? 'wan'}${ext ? ` port ${ext}` : ''} → ${target}`;
}

export const enabled = (s: Section) => opt(s, 'enabled') !== '0';

export interface RuleGroup {
  key: string;
  src: string;
  dest: string;
  rules: Section[];
}

// Rules grouped by direction (source zone → destination); '' means this router, '*' any zone.
export function groupRules(rules: Section[], rank: (zone: string) => number): RuleGroup[] {
  const groups = new Map<string, RuleGroup>();
  for (const r of rules) {
    const src = opt(r, 'src') ?? '';
    const dest = opt(r, 'dest') ?? '';
    const key = `${src}>${dest}`;
    const g = groups.get(key) ?? { key, src, dest, rules: [] };
    g.rules.push(r);
    groups.set(key, g);
  }
  const srcRank = (z: string) => (z === '' ? 1e6 : z === '*' ? 1e5 : rank(z));
  const destRank = (z: string) => (z === '' ? -1 : z === '*' ? 1e5 : rank(z));
  return [...groups.values()].sort((a, b) => srcRank(a.src) - srcRank(b.src) || destRank(a.dest) - destRank(b.dest));
}

export interface ForwardGroup {
  // The interface whose subnet holds the target; 'router' for redirects to the router, 'other' for unknown subnets.
  key: string;
  iface?: Section;
  forwards: Section[];
}

const firstPort = (v: string | undefined) => Number(/\d+/.exec(v ?? '')?.[0] ?? Infinity);

// Port forwards grouped by the interface their target lives in (interface order), then by address and external port.
export function groupForwards(forwards: Section[], network: Section[], firewall: Section[]): ForwardGroup[] {
  const ifaces = sortInterfaces(
    network.filter((s) => s['.type'] === 'interface' && s['.name'] !== 'loopback'),
    (s) => s['.name'],
    network,
    firewall,
  );
  const holder = (ip: string) =>
    ifaces.find((s) => {
      const c = ifaceCidr(s);
      const net = c && subnet(intToIp4(c.ip), c.prefix);
      return net !== undefined && inSubnet(ip, net);
    });
  const byPort = (a: Section, b: Section) =>
    (ip4ToInt(opt(a, 'dest_ip') ?? '') ?? 0) - (ip4ToInt(opt(b, 'dest_ip') ?? '') ?? 0) ||
    firstPort(opt(a, 'src_dport')) - firstPort(opt(b, 'src_dport'));
  const groups: ForwardGroup[] = [
    ...ifaces.map((iface): ForwardGroup => ({ key: iface['.name'], iface, forwards: [] })),
    { key: 'other', forwards: [] },
    { key: 'router', forwards: [] },
  ];
  for (const f of forwards) {
    const ip = opt(f, 'dest_ip');
    const key = ip ? (holder(ip)?.['.name'] ?? 'other') : 'router';
    groups.find((g) => g.key === key)?.forwards.push(f);
  }
  return groups.filter((g) => g.forwards.length).map((g) => ({ ...g, forwards: g.forwards.sort(byPort) }));
}

// Which zone an address belongs to, through the interface whose subnet holds it.
function zoneOfIp(ip: string, network: Section[], firewall: Section[]): string | undefined {
  const iface = network.find((s) => {
    if (s['.type'] !== 'interface') return false;
    const c = ifaceCidr(s);
    const net = c && subnet(intToIp4(c.ip), c.prefix);
    return net !== undefined && inSubnet(ip, net);
  });
  return iface ? opt(zoneOf(firewall, iface['.name']), 'name') : undefined;
}

export type Reach =
  | { kind: 'self'; forward: string }
  | { kind: 'yes'; except: string[] }
  | { kind: 'some'; allows: string[] }
  | { kind: 'no' };

const SERVICES: Record<string, string> = {
  '22': 'SSH',
  '53': 'DNS',
  '67': 'DHCP',
  '68': 'DHCP',
  '80': 'web',
  '123': 'NTP',
  '443': 'web',
  '546': 'DHCPv6',
  '547': 'DHCPv6',
  '1900': 'SSDP',
};

// Short names for what a set of allow rules opens, e.g. ["DHCP", "DNS", "SSH", "web"].
export function serviceLabels(rules: Section[]): string[] {
  const out = new Set<string>();
  for (const r of rules) {
    const protos = list(r, 'proto');
    const ports = list(r, 'dest_port');
    if (protos.includes('icmp')) out.add('ICMP');
    else if (protos.includes('igmp')) out.add('IGMP');
    else if (ports.length) for (const p of ports) out.add(SERVICES[p] ?? `port ${p}`);
    else if (/^2(2[4-9]|3\d)\./.test(opt(r, 'dest_ip') ?? '')) out.add('multicast');
    else out.add(opt(r, 'name') ?? 'any traffic');
  }
  return [...out];
}

const BLOCKS = ['REJECT', 'DROP'];

// '*' rules are left out so each cell stays specific; anyZoneRules lists them separately.
export function reach(firewall: Section[], network: Section[], src: string, dest: string): Reach {
  const zone = zones(firewall).find((z) => opt(z, 'name') === src);
  const rules = firewall.filter(
    (s) => s['.type'] === 'rule' && enabled(s) && opt(s, 'src') === src && (opt(s, 'dest') ?? '') === dest,
  );
  const allows = rules.filter((r) => (opt(r, 'target') ?? 'DROP') === 'ACCEPT');
  const blocks = rules
    .filter((r) => BLOCKS.includes(opt(r, 'target') ?? 'DROP'))
    .map((r) => opt(r, 'name') ?? r['.name']);
  if (dest === src) return { kind: 'self', forward: opt(zone, 'forward') ?? 'DROP' };
  if (dest === '') {
    if ((opt(zone, 'input') ?? 'DROP') === 'ACCEPT') return { kind: 'yes', except: blocks };
    return allows.length ? { kind: 'some', allows: serviceLabels(allows) } : { kind: 'no' };
  }
  if (hasForwarding(firewall, src, dest)) return { kind: 'yes', except: blocks };
  const forwards = firewall
    .filter(
      (s) =>
        s['.type'] === 'redirect' && enabled(s) && opt(s, 'src') === src && (opt(s, 'target') ?? 'DNAT') === 'DNAT',
    )
    .filter((s) => (opt(s, 'dest') ?? zoneOfIp(opt(s, 'dest_ip') ?? '', network, firewall)) === dest)
    .map((s) => `port forward ${opt(s, 'name') ?? opt(s, 'src_dport') ?? ''}`);
  const items = [...serviceLabels(allows), ...forwards];
  return items.length ? { kind: 'some', allows: items } : { kind: 'no' };
}

export function hasForwarding(firewall: Section[], src: string, dest: string) {
  return firewall.some((s) => s['.type'] === 'forwarding' && opt(s, 'src') === src && opt(s, 'dest') === dest);
}

// Enabled rules that apply to any zone ('*'), which `reach` leaves out.
export function anyZoneRules(firewall: Section[]) {
  return firewall.filter(
    (s) => s['.type'] === 'rule' && enabled(s) && (opt(s, 'src') === '*' || opt(s, 'dest') === '*'),
  );
}

// rpcd's `order` numbers from 0, so only the changed prefix of the section order is returned.
export function reorderedPrefix(all: Section[], siblings: Section[], item: Section, target: Section): string[] {
  const from = siblings.indexOf(item);
  const to = siblings.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [];
  const moved = siblings.filter((s) => s !== item);
  moved.splice(to, 0, item);
  const order = all.map((s) => s['.name']);
  const slots = all.flatMap((s, i) => (siblings.includes(s) ? [i] : []));
  let last = -1;
  slots.forEach((slot, k) => {
    const name = moved[k]?.['.name'] ?? '';
    if (order[slot] !== name) last = slot;
    order[slot] = name;
  });
  return order.slice(0, last + 1);
}
