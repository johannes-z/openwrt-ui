// One display order for interfaces and zones everywhere: internal networks by address (CIDR), uplinks last.
import { inSubnet, intToIp4, ip4ToInt, maskToPrefix, subnet } from './net';
import { bool, list, opt, type Section } from './uci';
import { zoneOf, zones } from './zones';

const UPLINK_PROTOS = ['dhcp', 'dhcpv6', 'pppoe', '3g', 'qmi', 'ncm', 'wireguard'];

type Key = [external: number, network: number, prefix: number, name: string];

// Two unaddressed interfaces give Infinity - Infinity = NaN, which is falsy and falls through to the next field.
function compareKeys(a: Key, b: Key) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3].localeCompare(b[3], undefined, { numeric: true });
}

// An interface is external when its zone masquerades, or, without a zone, when it is an uplink protocol.
export function isExternal(iface: Section | undefined, firewall: Section[]) {
  if (!iface) return false;
  const zone = zoneOf(firewall, iface['.name']);
  return zone ? bool(zone, 'masq') : UPLINK_PROTOS.includes(opt(iface, 'proto') ?? '');
}

// The interface's first configured IPv4 address in CIDR notation, e.g. 192.168.1.1/24.
export function ifaceCidr(iface: Section | undefined): { ip: number; prefix: number; text: string } | undefined {
  const [addr = '', bits] = (list(iface, 'ipaddr')[0] ?? '').split('/');
  const ip = ip4ToInt(addr);
  if (ip === undefined) return undefined;
  const prefix = bits !== undefined ? Number(bits) : (maskToPrefix(opt(iface, 'netmask') ?? '') ?? 32);
  return { ip, prefix, text: `${addr}/${prefix}` };
}

function ifaceKey(name: string, network: Section[], firewall: Section[]): Key {
  const s = network.find((x) => x['.type'] === 'interface' && x['.name'] === name);
  const c = ifaceCidr(s);
  const network4 = c ? c.ip - (c.ip % 2 ** (32 - c.prefix)) : Infinity;
  return [isExternal(s, firewall) ? 1 : 0, network4, c?.prefix ?? 32, name];
}

function sortBy<T>(items: T[], key: (t: T) => Key): T[] {
  return items
    .map((item) => ({ item, key: key(item) }))
    .sort((a, b) => compareKeys(a.key, b.key))
    .map((x) => x.item);
}

export function sortInterfaces<T>(items: T[], name: (t: T) => string, network: Section[], firewall: Section[]): T[] {
  return sortBy(items, (t) => ifaceKey(name(t), network, firewall));
}

export function sortedInterfaces(network: Section[], firewall: Section[]): Section[] {
  const ifaces = network.filter((s) => s['.type'] === 'interface' && s['.name'] !== 'loopback');
  return sortInterfaces(ifaces, (s) => s['.name'], network, firewall);
}

function zoneKey(z: Section, network: Section[], firewall: Section[]): Key {
  const own = list(z, 'network').map((n) => ifaceKey(n, network, firewall));
  const [first] = own.sort(compareKeys);
  return [bool(z, 'masq') ? 1 : 0, first?.[1] ?? Infinity, first?.[2] ?? 32, opt(z, 'name') ?? ''];
}

export function sortedZones(network: Section[], firewall: Section[]): Section[] {
  return sortBy(zones(firewall), (z) => zoneKey(z, network, firewall));
}

// Ranks zone names for grouping; unknown names sort after all zones.
export function zoneRank(network: Section[], firewall: Section[]) {
  const names = sortedZones(network, firewall).map((z) => opt(z, 'name') ?? '');
  return (name: string) => {
    const i = names.indexOf(name);
    return i === -1 ? names.length : i;
  };
}

// Which zone an address belongs to, through the interface whose subnet holds it.
export function zoneOfIp(ip: string, network: Section[], firewall: Section[]): string | undefined {
  const iface = network.find((s) => {
    if (s['.type'] !== 'interface') return false;
    const c = ifaceCidr(s);
    const net = c && subnet(intToIp4(c.ip), c.prefix);
    return net !== undefined && inSubnet(ip, net);
  });
  return iface ? opt(zoneOf(firewall, iface['.name']), 'name') : undefined;
}
