import { IP_PROTOCOLS as PROTOCOLS } from '../../lib/ipproto';
import { isIp4, isMac } from '../../lib/net';

export const PROTOCOL_NAMES = [...new Set(PROTOCOLS.map(([n]) => n))];

export interface Proto {
  name: string;
  num: number;
  label: string;
}

// A protocol by name or number (decimal or 0x hex); undefined when unknown.
export function lookupProto(v: string): Proto | undefined {
  const s = v.trim().toLowerCase();
  const n = /^(0x[0-9a-f]{1,2}|\d{1,3})$/.test(s) ? Number(s) : undefined;
  const hit = PROTOCOLS.find(([name, num]) => name === s || num === n);
  if (hit) return { name: hit[0], num: hit[1], label: hit[2] };
  if (n !== undefined && n <= 255) return { name: String(n), num: n, label: String(n) };
  return undefined;
}

export const isProto = (v: string) => ['all', 'any', '*', 'tcpudp'].includes(v.toLowerCase()) || !!lookupProto(v);

// The protocols a section matches, as fw4 reads them: unset means TCP and UDP, 'all' any protocol.
export function protoValues(raw: string[], dflt: string[] = ['tcp', 'udp']): string[] {
  if (!raw.length) return dflt;
  if (raw.some((p) => ['all', 'any', '*'].includes(p.toLowerCase()))) return ['all'];
  return raw.flatMap((p) => (p.toLowerCase() === 'tcpudp' ? ['tcp', 'udp'] : [p.toLowerCase()]));
}

export const hasPorts = (protos: string[]) =>
  protos.some((p) => {
    const n = lookupProto(p)?.num;
    return n === 6 || n === 17;
  });
export const hasIcmp = (protos: string[]) =>
  protos.some((p) => {
    const n = lookupProto(p)?.num;
    return n === 1 || n === 58;
  });

// rules.js's icmp_type choices; ICMPv6-only names included.
export const ICMP_TYPES = [
  'address-mask-reply',
  'address-mask-request',
  'address-unreachable',
  'bad-header',
  'certification-path-solicitation-message',
  'certification-path-advertisement-message',
  'communication-prohibited',
  'destination-unreachable',
  'duplicate-address-request',
  'duplicate-address-confirmation',
  'echo-reply',
  'echo-request',
  'extended-echo-request',
  'extended-echo-reply',
  'fmipv6-message',
  'fragmentation-needed',
  'home-agent-address-discovery-reply-message',
  'home-agent-address-discovery-request-message',
  'host-precedence-violation',
  'host-prohibited',
  'host-redirect',
  'host-unknown',
  'host-unreachable',
  'ilnpv6-locator-update-message',
  'inverse-neighbour-discovery-advertisement-message',
  'inverse-neighbour-discovery-solicitation-message',
  'ip-header-bad',
  'mobile-prefix-advertisement',
  'mobile-prefix-solicitation',
  'mpl-control-message',
  'multicast-listener-query',
  'multicast-listener-report',
  'multicast-listener-done',
  'multicast-router-advertisement',
  'multicast-router-solicitation',
  'multicast-router-termination',
  'neighbour-advertisement',
  'neighbour-solicitation',
  'network-prohibited',
  'network-redirect',
  'network-unknown',
  'network-unreachable',
  'no-route',
  'node-info-query',
  'node-info-response',
  'packet-too-big',
  'parameter-problem',
  'port-unreachable',
  'precedence-cutoff',
  'protocol-unreachable',
  'redirect',
  'required-option-missing',
  'router-advertisement',
  'router-renumbering',
  'router-solicitation',
  'rpl-control-message',
  'source-quench',
  'source-route-failed',
  'time-exceeded',
  'timestamp-reply',
  'timestamp-request',
  'TOS-host-redirect',
  'TOS-host-unreachable',
  'TOS-network-redirect',
  'TOS-network-unreachable',
  'ttl-zero-during-reassembly',
  'ttl-zero-during-transit',
  'v2-multicast-listener-report',
  'unknown-header-type',
  'unknown-option',
];

export const DSCP_CLASSES = [
  'CS0',
  'CS1',
  'CS2',
  'CS3',
  'CS4',
  'CS5',
  'CS6',
  'CS7',
  'BE',
  'AF11',
  'AF12',
  'AF13',
  'AF21',
  'AF22',
  'AF23',
  'AF31',
  'AF32',
  'AF33',
  'AF41',
  'AF42',
  'AF43',
  'EF',
];

export const LIMIT_PRESETS = ['10/second', '!10/second', '60/minute', '3/hour', '500/day'];

export const WEEKDAYS: [string, string][] = [
  ['Sun', 'Sunday'],
  ['Mon', 'Monday'],
  ['Tue', 'Tuesday'],
  ['Wed', 'Wednesday'],
  ['Thu', 'Thursday'],
  ['Fri', 'Friday'],
  ['Sat', 'Saturday'],
];

const unneg = (v: string) => v.replace(/^!\s*/, '');

export function isPort(v: string) {
  return /^\d{1,5}$/.test(v) && Number(v) <= 65535;
}

// LuCI's portrange: a port or "low-high".
export function isPortrange(v: string) {
  const m = /^(\d+)-(\d+)$/.exec(v);
  if (m) return isPort(m[1] ?? '') && isPort(m[2] ?? '') && Number(m[1]) <= Number(m[2]);
  return isPort(v);
}

// Space-separated port list, each optionally negated with '!' (LuCI: list(neg(portrange))).
export function isPortList(v: string, opts: { list?: boolean; neg?: boolean } = {}) {
  const items = v.trim().split(/\s+/).filter(Boolean);
  if (!items.length || (!opts.list && items.length > 1)) return false;
  return items.every((p) => isPortrange(opts.neg ? unneg(p) : p));
}

function isIp6Addr(v: string) {
  if (!/^[0-9a-f:.]+$/i.test(v) || !v.includes(':')) return false;
  const halves = v.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap((h) => (h ? h.split(':') : []));
  const last = groups.at(-1) ?? '';
  const v4tail = last.includes('.') ? (isIp4(last) ? 2 : -100) : 0;
  const hex = v4tail ? groups.slice(0, -1) : groups;
  if (!hex.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return false;
  const count = hex.length + v4tail;
  return halves.length === 2 ? count < 8 : count === 8;
}

export const isAddr = (v: string, family: 4 | 6) => (family === 4 ? isIp4(v) : isIp6Addr(v));

// LuCI's ipmask4/ipmask6: address, address/prefix (or /-prefix when negative), or address/netmask.
export function isIpmask(v: string, family: 4 | 6 | 0 = 0, negative = false): boolean {
  if (family === 0) return isIpmask(v, 4, negative) || isIpmask(v, 6, negative);
  const [addr = '', mask, ...rest] = v.split('/');
  if (rest.length || !isAddr(addr, family)) return false;
  if (mask === undefined) return true;
  const m = /^(-)?(\d{1,3})$/.exec(mask);
  if (m) return (negative || !m[1]) && Number(m[2]) <= (family === 4 ? 32 : 128);
  return isAddr(mask, family);
}

function cmpAddr(a: string, b: string): number {
  const parts = (x: string) =>
    isIp4(x)
      ? x.split('.').map(Number)
      : (() => {
          const [h = '', t = ''] = x.split('::');
          const head = h ? h.split(':') : [];
          const tail = t ? t.split(':') : [];
          const fill = x.includes('::') ? Array<string>(8 - head.length - tail.length).fill('0') : [];
          return [...head, ...fill, ...tail].map((g) => parseInt(g, 16));
        })();
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// LuCI's iprange: "first-last" of one family, first <= last.
export function isIprange(v: string, family: 4 | 6 | 0 = 0) {
  const [a = '', b, ...rest] = v.split('-');
  if (b === undefined || rest.length) return false;
  const fams: (4 | 6)[] = family ? [family] : [4, 6];
  return fams.some((f) => isAddr(a, f) && isAddr(b, f) && cmpAddr(a, b) <= 0);
}

// An address match value: optional '!', then a network (fw3 IPv4 only) or, on fw4, also a range.
export function isMatchAddr(v: string, fw4: boolean, family: 4 | 6 | 0 = 0) {
  const x = unneg(v);
  const fam = fw4 ? family : 4;
  return isIpmask(x, fam, true) || (fw4 && isIprange(x, fam));
}

// LuCI's macaddr / macrange (fw4 only), optionally negated.
export function isMatchMac(v: string, fw4: boolean) {
  const x = unneg(v);
  if (isMac(x)) return true;
  const m = /^([0-9a-f:]+)-([0-9a-f:]+)$/i.exec(x);
  return (
    fw4 && !!m && isMac(m[1] ?? '') && isMac(m[2] ?? '') && (m[1] ?? '').toLowerCase() <= (m[2] ?? '').toLowerCase()
  );
}

// tools/firewall.js addMarkOption: value[/mask], 32 bit, '!' allowed on matches.
export function isMark(v: string, negatable: boolean) {
  const m = /^(0x[0-9a-f]{1,8}|\d{1,10})(?:\/(0x[0-9a-f]{1,8}|\d{1,10}))?$/i.exec(negatable ? unneg(v) : v);
  return !!m && Number(m[1]) <= 0xffffffff && (m[2] === undefined || Number(m[2]) <= 0xffffffff);
}

export function isDscp(v: string, negatable: boolean) {
  const m = /^(?:CS[0-7]|BE|AF[1234][123]|EF|(0x[0-9a-f]{1,2}|\d{1,2}))$/i.exec(negatable ? unneg(v) : v);
  return !!m && (m[1] === undefined || Number(m[1]) <= 0x3f);
}

// tools/firewall.js addLimitOption: "[!]n/unit" with a unit prefix of second, minute, hour or day.
export function isLimit(v: string) {
  const m = /^(\d{1,10})\/([a-z]+)$/.exec(v.replace(/^[ \t]*!/, '').trim());
  return !!m && Number(m[1]) > 0 && ['second', 'minute', 'hour', 'day'].some((u) => u.startsWith(m[2] ?? ''));
}

export const isUinteger = (v: string) => /^\d+$/.test(v);

export const isTime = (v: string) => /^(?:[01]\d|2[0-3]):[0-5]\d:(?:[0-5]\d|60)$/.test(v);

export function isDate(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  // LuCI rejects dates before 2015: rules in the past make no sense.
  return y >= 2015 && days !== undefined && d >= 1 && d <= days;
}

// LuCI's ucifw4zonename, plus fw3's 11 character limit (iptables chain names).
export function zoneNameError(name: string, fw4: boolean): string | undefined {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]+$/.test(name))
    return 'At least 2 letters, digits or underscores, not starting with a digit';
  if (!fw4 && name.length > 11) return 'firewall3 allows at most 11 characters';
  return undefined;
}

// fw4's family option as the editors show it: '', 'any', 'ipv4' or 'ipv6'.
export function normFamily(v: string | undefined): string {
  if (!v) return '';
  if (['any', 'all', '*'].includes(v)) return 'any';
  if (v === 'inet' || v.includes('4')) return 'ipv4';
  if (v.includes('6')) return 'ipv6';
  return v;
}
