import { inSubnet, intToIp4, ip4ToInt, normMac, parseCidr4, subnet } from '../../lib/net';
import { ifaceCidr, sortedInterfaces, zoneOfIp } from '../../lib/order';
import { list, opt, options, type Options, type Section, type UciValue } from '../../lib/uci';
import { zones } from '../../lib/zones';
import { lookupProto, normFamily, protoValues } from './fields';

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

// Unset means TCP and UDP for rules and forwards, but any protocol for NAT rules.
export function protoLabel(s: Section, dflt = ['tcp', 'udp']) {
  const p = protoValues(list(s, 'proto'), dflt);
  if (p.includes('all')) return 'any traffic';
  return p.map((x) => lookupProto(x)?.label ?? x.toUpperCase()).join(', ');
}

const VERBS: Record<string, string> = {
  ACCEPT: 'Allow',
  REJECT: 'Reject',
  DROP: 'Drop',
  NOTRACK: "Don't track",
  MARK: 'Mark',
  HELPER: 'Assign helper to',
  DSCP: 'Classify',
  '': 'Count',
};

// What a non-filtering target applies, e.g. "with mark 0x10"; empty for ACCEPT/REJECT/DROP/NOTRACK.
function targetDetail(s: Section, target: string) {
  if (target === 'HELPER') return opt(s, 'set_helper') ? ` (helper ${opt(s, 'set_helper') ?? ''})` : '';
  if (target === 'DSCP') return opt(s, 'set_dscp') ? ` (DSCP ${opt(s, 'set_dscp') ?? ''})` : '';
  if (target === 'MARK') {
    const xor = opt(s, 'set_xmark');
    const set = opt(s, 'set_mark');
    return set ? ` (set mark ${set})` : xor ? ` (XOR mark ${xor})` : '';
  }
  return '';
}

// Further match conditions and time limits, e.g. "only Mon Tue 08:00:00-17:00:00".
export function describeExtras(s: Section): string {
  const out: string[] = [];
  const dir = opt(s, 'direction');
  const device = opt(s, 'device');
  if (device) out.push(`${dir === 'out' || dir === 'egress' ? 'out via' : dir ? 'in via' : 'device'} ${device}`);
  for (const [k, label] of [
    ['ipset', 'ipset'],
    ['helper', 'helper'],
    ['mark', 'mark'],
    ['dscp', 'DSCP'],
  ] as const)
    if (opt(s, k)) out.push(`${label} ${opt(s, k) ?? ''}`);
  const limit = opt(s, 'limit');
  if (limit) out.push(`limit ${limit}${opt(s, 'limit_burst') ? ` burst ${opt(s, 'limit_burst') ?? ''}` : ''}`);
  const days = [opt(s, 'weekdays'), opt(s, 'monthdays') && `day ${opt(s, 'monthdays') ?? ''}`].filter(Boolean);
  const time = [opt(s, 'start_time'), opt(s, 'stop_time')].some(Boolean)
    ? `${opt(s, 'start_time') ?? '00:00:00'}-${opt(s, 'stop_time') ?? '23:59:59'}`
    : '';
  const dates = [opt(s, 'start_date'), opt(s, 'stop_date')].some(Boolean)
    ? `${opt(s, 'start_date') ?? '…'} to ${opt(s, 'stop_date') ?? '…'}`
    : '';
  const when = [...days, time, dates].filter(Boolean);
  if (when.length) out.push(`only ${when.join(' ')}${opt(s, 'utc_time') === '1' ? ' UTC' : ''}`);
  return out.join(', ');
}

const zoneText = (z: string | undefined, fallback: string) => (z === '*' ? 'any zone' : z ? `zone ${z}` : fallback);

// With `withZones` false the zones are left out, for lists already grouped by direction.
export function describeRule(s: Section, withZones = true): string {
  // fw4 emits no verdict for a rule without target: matching packets are only counted.
  const target = opt(s, 'target')?.toUpperCase() ?? '';
  const verb = VERBS[target] ?? target;
  const family = opt(s, 'family');
  const parts = [
    `${verb} ${protoLabel(s)}${family && family !== 'any' ? ` (${family})` : ''}${targetDetail(s, target)}`,
  ];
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
  const extras = describeExtras(s);
  return extras ? `${parts.join(' ')}; ${extras}` : parts.join(' ');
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

const TERMINAL = ['ACCEPT', 'REJECT', 'DROP'];
// A covering rule may only use these options; anything else (time limits, ipsets, marks, …) narrows it in ways not modelled.
const MODELLED = new Set([
  'name',
  'enabled',
  'target',
  'src',
  'dest',
  'family',
  'proto',
  'icmp_type',
  'src_ip',
  'dest_ip',
  'src_mac',
  'src_port',
  'dest_port',
  'log',
  'log_limit',
  'counter',
  // Without their own conditions these change nothing about which packets match.
  'utc_time',
  'limit_burst',
  'set_helper',
  'set_mark',
  'set_xmark',
  'set_dscp',
]);

const terminal = (s: Section) => TERMINAL.includes((opt(s, 'target') ?? '').toUpperCase());

// fw4's chain for a rule; the zone-independent chains ('*' or no zone) run before the jumps into per-zone chains.
function placement(s: Section) {
  const src = opt(s, 'src') ?? '';
  const dest = opt(s, 'dest') ?? '';
  if (src) {
    const hook = dest ? 'forward' : 'input';
    return { src, dest, hook, chain: src === '*' ? hook : `${hook}_${src}`, base: src === '*' };
  }
  const base = dest === '' || dest === '*';
  return { src, dest, hook: 'output', chain: base ? 'output' : `output_${dest}`, base };
}

const zoneCovers = (a: string, b: string) => a === b || (a === '*' && b !== '');

function family(s: Section): 0 | 4 | 6 {
  const f = normFamily(opt(s, 'family'));
  if (f === 'ipv4') return 4;
  if (f === 'ipv6') return 6;
  // fw4 infers the family from the addresses.
  const addrs = [...list(s, 'src_ip'), ...list(s, 'dest_ip')].map((a) => a.replace(/^!/, '').split('-')[0] ?? '');
  if (addrs.some((a) => parseCidr4(a))) return 4;
  if (addrs.some((a) => a.includes(':'))) return 6;
  return 0;
}

// fw4's default protocol is TCP plus UDP; 'all' stands for any protocol.
function protocols(s: Section): string[] {
  return protoValues(list(s, 'proto')).map((p) => (p === 'all' ? p : (lookupProto(p)?.num.toString() ?? p)));
}

function addressContains(outer: string, inner: string) {
  if (outer.startsWith('!') || inner.startsWith('!')) return false;
  const o = parseCidr4(outer);
  const i = parseCidr4(inner);
  if (!o || !i) return outer.toLowerCase() === inner.toLowerCase();
  const on = subnet(o.ip, o.prefix);
  const inn = subnet(i.ip, i.prefix);
  return on !== undefined && inn !== undefined && on.network <= inn.network && inn.broadcast <= on.broadcast;
}

// Like addressContains: negated MACs never count as covering.
const macContains = (outer: string, inner: string) =>
  !outer.startsWith('!') && !inner.startsWith('!') && normMac(outer) === normMac(inner);

function portRanges(s: Section, key: string): [number, number][] | undefined {
  const out: [number, number][] = [];
  for (const v of list(s, key).flatMap((x) => x.split(','))) {
    const m = /^(\d+)(?:[-:](\d+))?$/.exec(v);
    if (!m) return undefined;
    out.push([Number(m[1]), Number(m[2] ?? m[1])]);
  }
  return out;
}

// Empty means "any"; every value of `b` must lie inside a value of `a`.
function valuesCover(a: string[], b: string[], contains: (outer: string, inner: string) => boolean) {
  return !a.length || (b.length > 0 && b.every((x) => a.some((y) => contains(y, x))));
}

function portsCover(a: Section, b: Section, key: string) {
  const ra = portRanges(a, key);
  const rb = portRanges(b, key);
  if (!ra || !rb) return false;
  return !ra.length || (rb.length > 0 && rb.every(([lo, hi]) => ra.some(([alo, ahi]) => alo <= lo && hi <= ahi)));
}

// Whether `a` matches every packet `b` matches, on the options both rules can carry.
function matchCovers(a: Section, b: Section) {
  const fa = family(a);
  const pa = protocols(a);
  const pb = protocols(b);
  return (
    Object.keys(options(a)).every((k) => MODELLED.has(k)) &&
    (fa === 0 || fa === family(b)) &&
    (pa.includes('all') || (!pb.includes('all') && pb.every((p) => pa.includes(p)))) &&
    valuesCover(list(a, 'icmp_type'), list(b, 'icmp_type'), (x, y) => x === y) &&
    valuesCover(list(a, 'src_ip'), list(b, 'src_ip'), addressContains) &&
    valuesCover(list(a, 'dest_ip'), list(b, 'dest_ip'), addressContains) &&
    valuesCover(list(a, 'src_mac'), list(b, 'src_mac'), macContains) &&
    portsCover(a, b, 'src_port') &&
    portsCover(a, b, 'dest_port')
  );
}

// For each rule that can never take effect, the enabled rule fw4 evaluates earlier that already decides all its traffic.
export function shadowedRules(firewall: Section[]): Map<string, Section> {
  const rules = firewall.filter((s) => s['.type'] === 'rule' && terminal(s));
  const out = new Map<string, Section>();
  rules.forEach((b, ib) => {
    const pb = placement(b);
    const by = rules.find((a, ia) => {
      if (a === b || !enabled(a)) return false;
      const pa = placement(a);
      const first = pa.chain === pb.chain ? ia < ib : pa.base && !pb.base;
      return (
        first &&
        pa.hook === pb.hook &&
        zoneCovers(pa.src, pb.src) &&
        (zoneCovers(pa.dest, pb.dest) || (pa.hook === 'output' && pa.dest === '')) &&
        matchCovers(a, b)
      );
    });
    if (by) out.set(b['.name'], by);
  });
  return out;
}

const endpoint = (z: string) => (z === '*' ? 'any zone' : z || 'this router');

// The explanation shown under a rule that `shadowedRules` found unreachable.
export function describeShadow(rule: Section, by: Section): string {
  const name = `"${opt(by, 'name') ?? by['.name']}"`;
  const verb = VERBS[(opt(by, 'target') ?? '').toUpperCase()] ?? opt(by, 'target') ?? '';
  const pr = placement(rule);
  const pb = placement(by);
  if (pr.src !== pb.src || pr.dest !== pb.dest)
    return `Never matches: ${name} (${verb}, ${endpoint(pb.src)} → ${endpoint(pb.dest)}) is checked first and catches all of this traffic. Narrow ${name}, or delete this rule.`;
  if (opt(rule, 'target')?.toUpperCase() === opt(by, 'target')?.toUpperCase())
    return `Redundant: ${name} above (${verb}) already does the same for all of this traffic. Delete this rule, or narrow ${name}.`;
  return `Never matches: ${name} above (${verb}) catches all of this traffic first. Move this rule above it, narrow ${name}, or delete this rule.`;
}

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
  const ifaces = sortedInterfaces(network, firewall);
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

// fw4 uses the defaults section's policy for zones without their own, and DROP without either.
export function zonePolicy(firewall: Section[], zone: Section | undefined, key: 'input' | 'output' | 'forward') {
  const defaults = firewall.find((s) => s['.type'] === 'defaults');
  return (opt(zone, key) ?? opt(defaults, key) ?? 'DROP').toUpperCase();
}

// '*' rules are left out so each cell stays specific; anyZoneRules lists them separately.
export function reach(firewall: Section[], network: Section[], src: string, dest: string): Reach {
  const zone = zones(firewall).find((z) => opt(z, 'name') === src);
  const rules = firewall.filter(
    (s) => s['.type'] === 'rule' && enabled(s) && opt(s, 'src') === src && (opt(s, 'dest') ?? '') === dest,
  );
  const target = (r: Section) => opt(r, 'target')?.toUpperCase() ?? '';
  const allows = rules.filter((r) => target(r) === 'ACCEPT');
  const blocks = rules.filter((r) => BLOCKS.includes(target(r))).map((r) => opt(r, 'name') ?? r['.name']);
  if (dest === src) return { kind: 'self', forward: zonePolicy(firewall, zone, 'forward') };
  if (dest === '') {
    if (zonePolicy(firewall, zone, 'input') === 'ACCEPT') return { kind: 'yes', except: blocks };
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

const ZONE_REF_TYPES = ['rule', 'redirect', 'forwarding', 'nat'];

// Sections LuCI deletes together with a zone: rules, forwards, forwardings and NAT rules using it as src or dest.
export function zoneRefs(firewall: Section[], name: string): Section[] {
  return firewall.filter(
    (s) => ZONE_REF_TYPES.includes(s['.type']) && (opt(s, 'src') === name || opt(s, 'dest') === name),
  );
}

// The option changes that rename a zone everywhere it is referenced (LuCI's renameZone, plus reflection zones).
export function zoneRenameChanges(firewall: Section[], from: string, to: string): [string, Record<string, UciValue>][] {
  const out: [string, Record<string, UciValue>][] = [];
  for (const s of firewall) {
    const values: Record<string, UciValue> = {};
    if (s['.type'] === 'zone' && opt(s, 'name') === from) values.name = to;
    if (ZONE_REF_TYPES.includes(s['.type'])) {
      if (opt(s, 'src') === from) values.src = to;
      if (opt(s, 'dest') === from) values.dest = to;
    }
    const refl = list(s, 'reflection_zone');
    if (s['.type'] === 'redirect' && refl.includes(from))
      values.reflection_zone = refl.map((z) => (z === from ? to : z));
    if (Object.keys(values).length) out.push([s['.name'], values]);
  }
  return out;
}

// Old configs used redirect sections with target SNAT; fw4 and LuCI expect nat sections instead.
export const legacySnat = (firewall: Section[]) =>
  firewall.filter((s) => s['.type'] === 'redirect' && (opt(s, 'target') ?? '').toLowerCase() === 'snat');

// tools/firewall.js handleMigration's option mapping from a SNAT redirect to a nat section.
export function snatToNat(s: Section): Options {
  const rename: Record<string, string | null> = {
    dest: 'src',
    reflection: null,
    reflection_src: null,
    src_dip: 'snat_ip',
    src_dport: 'snat_port',
    src: null,
  };
  const out: Options = {};
  for (const [k, v] of Object.entries(options(s))) {
    const to = k in rename ? rename[k] : k;
    if (to) out[to] = v;
  }
  return out;
}

// A zone's log option is a bitfield: 1 logs in the filter table, 2 in the mangle table.
export const LOG_TABLES: [string, number][] = [
  ['filter', 1],
  ['mangle', 2],
];

export function logTables(v: string | undefined): string[] {
  const n = Number(v ?? 0) || 0;
  return LOG_TABLES.filter(([, bit]) => n & bit).map(([t]) => t);
}

export function logValue(tables: string[]): string {
  const n = LOG_TABLES.filter(([t]) => tables.includes(t)).reduce((a, [, bit]) => a | bit, 0);
  return n ? String(n) : '';
}

export type OffloadType = '0' | '1' | '2';

export function offloadType(defaults: Options): OffloadType {
  const v = (k: string) => (typeof defaults[k] === 'string' ? defaults[k] : '');
  return v('flow_offloading') === '1' ? (v('flow_offloading_hw') === '1' ? '2' : '1') : '0';
}

export function withOffload(defaults: Options, type: OffloadType): Options {
  return { ...defaults, flow_offloading: type === '0' ? '' : '1', flow_offloading_hw: type === '2' ? '1' : '' };
}

// SYN-flood protection lives in synflood_protect; fw3 configs may still carry the old syn_flood name.
export function synflood(defaults: Options): boolean {
  const v = defaults.synflood_protect ?? defaults.syn_flood;
  return typeof v === 'string' && ['1', 'on', 'true', 'yes', 'enabled'].includes(v);
}

export function withSynflood(defaults: Options, on: boolean): Options {
  return { ...defaults, syn_flood: '', synflood_protect: on ? '1' : '' };
}
