import { intToIp4, ip4ToInt, isPortRange, parseCidr4, prefixToMask, subnet } from '../../lib/net';
import { ifaceCidr } from '../../lib/order';
import { bool, opt, type Options, type Section } from '../../lib/uci';
import { zones } from '../../lib/zones';

// One section to create; `what` is the plain-language line shown in the wizard's summary.
export interface Op {
  config: string;
  type: string;
  name?: string;
  values: Options;
  what: string;
}

export type NetworkKind = 'guest' | 'iot';

export interface NetworkInput {
  kind: NetworkKind;
  name: string;
  cidr: string;
  leasetime: string;
  radios: string[];
  ssid: string;
  key: string;
  isolate: boolean;
  internet: boolean;
  reachableFrom: string[];
}

export const PRESETS: Record<NetworkKind, Omit<NetworkInput, 'cidr' | 'radios' | 'ssid' | 'key' | 'reachableFrom'>> = {
  guest: { kind: 'guest', name: 'guest', leasetime: '2h', isolate: true, internet: true },
  iot: { kind: 'iot', name: 'iot', leasetime: '12h', isolate: false, internet: true },
};

export const wanZones = (firewall: Section[]) => zones(firewall).filter((z) => bool(z, 'masq'));

// First 192.168.x.1/24 that overlaps no configured IPv4 subnet.
export function suggestSubnet(network: Section[]): string {
  const taken = network
    .filter((s) => s['.type'] === 'interface')
    .flatMap((s) => {
      const c = ifaceCidr(s);
      const net = c && subnet(intToIp4(c.ip), c.prefix);
      return net ? [net] : [];
    });
  for (let x = 2; x < 255; x++) {
    const n = ip4ToInt(`192.168.${x}.0`) ?? 0;
    if (!taken.some((t) => n + 255 >= t.network && n <= t.broadcast)) return `192.168.${x}.1/24`;
  }
  return '';
}

export function freeName(base: string, network: Section[], firewall: Section[], dhcp: Section[]) {
  const taken = new Set([
    ...network.map((s) => s['.name']),
    ...dhcp.map((s) => s['.name']),
    ...zones(firewall).map((z) => opt(z, 'name') ?? ''),
  ]);
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}${n}`;
    if (!taken.has(name)) return name;
  }
}

export function networkErrors(i: NetworkInput, network: Section[], firewall: Section[], dhcp: Section[]) {
  const c = parseCidr4(i.cidr);
  const mine = c && subnet(c.ip, c.prefix);
  const clash = network.find((s) => {
    const o = ifaceCidr(s);
    const net = s['.type'] === 'interface' && o && subnet(intToIp4(o.ip), o.prefix);
    return net && mine && mine.network <= net.broadcast && net.network <= mine.broadcast;
  });
  const nameTaken =
    network.some((s) => s['.name'] === i.name || opt(s, 'name') === `br-${i.name}`) ||
    dhcp.some((s) => s['.name'] === i.name) ||
    zones(firewall).some((z) => opt(z, 'name') === i.name);
  return {
    name: !/^[a-z][a-z0-9_]{0,10}$/.test(i.name)
      ? 'Up to 11 lower-case letters, digits or _'
      : nameTaken && 'An interface, zone or pool with this name exists',
    cidr:
      !c || c.prefix > 30 || c.prefix < 16
        ? 'Use the router address and size, e.g. 192.168.3.1/24'
        : clash && `Overlaps ${clash['.name']}`,
    ssid: i.radios.length > 0 && (i.ssid.length < 1 || i.ssid.length > 32) && 'Wi-Fi name must be 1–32 characters',
    key: i.radios.length > 0 && (i.key.length < 8 || i.key.length > 63) && 'Password must be 8–63 characters',
  };
}

export function planNetwork(i: NetworkInput, wanZone: string | undefined): Op[] {
  const c = parseCidr4(i.cidr);
  if (!c) return [];
  const bridge = `br-${i.name}`;
  const ops: Op[] = [
    {
      config: 'network',
      type: 'device',
      values: { name: bridge, type: 'bridge', bridge_empty: '1' },
      what: `Bridge ${bridge} for the Wi-Fi networks and any ports added later`,
    },
    {
      config: 'network',
      type: 'interface',
      name: i.name,
      values: { proto: 'static', device: bridge, ipaddr: c.ip, netmask: prefixToMask(c.prefix) },
      what: `Network ${i.name}, router address ${c.ip}/${c.prefix}`,
    },
    {
      config: 'dhcp',
      type: 'dhcp',
      name: i.name,
      values: { interface: i.name, start: '100', limit: '150', leasetime: i.leasetime },
      what: `DHCP hands out addresses for ${i.leasetime}`,
    },
    {
      config: 'firewall',
      type: 'zone',
      values: { name: i.name, network: [i.name], input: 'REJECT', output: 'ACCEPT', forward: 'REJECT' },
      what: `Firewall zone ${i.name}: devices cannot reach the router or other networks`,
    },
    {
      config: 'firewall',
      type: 'rule',
      values: {
        name: `Allow-DHCP-${i.name}`,
        src: i.name,
        proto: 'udp',
        dest_port: '67',
        target: 'ACCEPT',
        family: 'ipv4',
      },
      what: 'Exception: devices may get an address from the router (DHCP)',
    },
    {
      config: 'firewall',
      type: 'rule',
      values: { name: `Allow-DNS-${i.name}`, src: i.name, proto: ['tcp', 'udp'], dest_port: '53', target: 'ACCEPT' },
      what: 'Exception: devices may use the router for name lookups (DNS)',
    },
  ];
  if (i.internet && wanZone)
    ops.push({
      config: 'firewall',
      type: 'forwarding',
      values: { src: i.name, dest: wanZone },
      what: `Devices may go online (${i.name} → ${wanZone})`,
    });
  for (const src of i.reachableFrom)
    ops.push({
      config: 'firewall',
      type: 'forwarding',
      values: { src, dest: i.name },
      what: `Devices in ${src} may connect to ${i.name}`,
    });
  for (const radio of i.radios)
    ops.push({
      config: 'wireless',
      type: 'wifi-iface',
      values: {
        device: radio,
        mode: 'ap',
        network: i.name,
        ssid: i.ssid,
        encryption: 'sae-mixed',
        key: i.key,
        ...(i.isolate ? { isolate: '1' } : {}),
      },
      what: `Wi-Fi "${i.ssid}" on ${radio}${i.isolate ? ', clients cannot see each other' : ''}`,
    });
  return ops;
}

export const SERVICES: { id: string; label: string; proto: string; port: string }[] = [
  { id: 'https', label: 'Web server (HTTPS)', proto: 'tcp', port: '443' },
  { id: 'http', label: 'Web server (HTTP)', proto: 'tcp', port: '80' },
  { id: 'ssh', label: 'SSH', proto: 'tcp', port: '22' },
  { id: 'wireguard', label: 'WireGuard VPN', proto: 'udp', port: '51820' },
  { id: 'plex', label: 'Plex', proto: 'tcp', port: '32400' },
  { id: 'minecraft', label: 'Minecraft', proto: 'tcp', port: '25565' },
  { id: 'custom', label: 'Something else', proto: 'tcp udp', port: '' },
];

export interface ExposeInput {
  name: string;
  ip: string;
  mac: string;
  hostname: string;
  proto: string;
  externalPort: string;
  internalPort: string;
  reserve: boolean;
}

export function exposeErrors(i: ExposeInput, redirects: Section[]) {
  const clash = redirects.find(
    (r) =>
      opt(r, 'src_dport') === i.externalPort &&
      (opt(r, 'proto') ?? 'tcp udp').split(' ').some((p) => i.proto.includes(p)),
  );
  return {
    ip: !i.ip && 'Pick a device',
    externalPort: !isPortRange(i.externalPort)
      ? 'A port (e.g. 443) or range (5000-5010)'
      : clash && `Already forwarded by ${opt(clash, 'name') ?? 'another rule'}`,
    internalPort: i.internalPort !== '' && !isPortRange(i.internalPort) && 'A port or range',
    name: !/^[\w.-]{1,40}$/.test(i.name) && 'Letters, digits, dot, dash or underscore',
  };
}

export function planExpose(i: ExposeInput, wanZone: string, destZone: string | undefined): Op[] {
  const ops: Op[] = [];
  if (i.reserve)
    ops.push({
      config: 'dhcp',
      type: 'host',
      values: { mac: [i.mac], ip: i.ip, ...(i.hostname ? { name: i.hostname } : {}) },
      what: `Reserve ${i.ip} for ${i.hostname || i.mac}, so the forward keeps working`,
    });
  const internal = i.internalPort || i.externalPort;
  ops.push({
    config: 'firewall',
    type: 'redirect',
    values: {
      name: i.name,
      target: 'DNAT',
      src: wanZone,
      src_dport: i.externalPort,
      dest_ip: i.ip,
      dest_port: internal,
      proto: i.proto,
      ...(destZone ? { dest: destZone } : {}),
    },
    what: `Internet ${i.proto.toUpperCase().replace(' ', '+')} port ${i.externalPort} → ${i.hostname || i.ip} port ${internal}`,
  });
  return ops;
}
