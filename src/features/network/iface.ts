import type { IfaceStatus } from '../../lib/device';
import type { Features } from '../../lib/features';
import { ip6Bytes, isIp4, isIp6 } from '../../lib/net';
import { call } from '../../lib/rpc';
import { list, opt, type Options, type Section, type UciValue } from '../../lib/uci';
import type { Change } from '../../lib/uci-script';
import type { Roles } from '../dhcp/daemons';

// Installed netifd protocol handlers; noDevice marks protocols that create their own device (LuCI's isVirtual).
export type ProtoHandlers = Record<string, { noDevice: boolean }>;

export function parseProtoHandlers(raw: Record<string, unknown>, f: Pick<Features, 'relayd'>): ProtoHandlers {
  const out: ProtoHandlers = {};
  for (const [name, spec] of Object.entries(raw)) {
    const noDevice = typeof spec === 'object' && spec !== null && 'no_device' in spec && spec.no_device === true;
    out[name] = { noDevice };
  }
  out.none ??= { noDevice: false };
  if (f.relayd) out.relay ??= { noDevice: true };
  return out;
}

export async function protoHandlers(f: Pick<Features, 'relayd'>): Promise<ProtoHandlers> {
  return parseProtoHandlers(await call<Record<string, unknown>>('network', 'get_proto_handlers'), f);
}

const PROTO_ERRORS: Record<string, string> = {
  CONNECT_FAILED: 'Connection attempt failed',
  INVALID_ADDRESS: 'IP address is invalid',
  INVALID_GATEWAY: 'Gateway address is invalid',
  INVALID_LOCAL_ADDRESS: 'Local IP address is invalid',
  MISSING_ADDRESS: 'IP address is missing',
  MISSING_PEER_ADDRESS: 'Peer address is missing',
  NO_DEVICE: 'Network device is not present',
  NO_IFACE: 'Unable to determine device name',
  NO_IFNAME: 'Unable to determine device name',
  NO_WAN_ADDRESS: 'Unable to determine external IP address',
  NO_WAN_LINK: 'Unable to determine upstream interface',
  PEER_RESOLVE_FAIL: 'Unable to resolve peer host name',
  PIN_FAILED: 'PIN code rejected',
};

export function ifaceErrors(st: IfaceStatus | undefined): string[] {
  return (st?.errors ?? []).flatMap((e) =>
    typeof e.code === 'string' ? [PROTO_ERRORS[e.code] ?? `Unknown error (${e.code})`] : [],
  );
}

export const ip6Prefixes = (st: IfaceStatus | undefined) =>
  (st?.['ipv6-prefix'] ?? []).map((p) => `${p.address}/${p.mask}`);

// Prefix classes offered for ip6class: "local" plus every class an upstream interface currently has.
export function prefixClasses(dump: IfaceStatus[]): [string, string][] {
  const byClass = new Map<string, Set<string>>();
  for (const st of dump)
    for (const p of st['ipv6-prefix'] ?? [])
      if (typeof p.class === 'string') byClass.set(p.class, (byClass.get(p.class) ?? new Set()).add(st.interface));
  return [
    ['local', 'local (Local ULA)'],
    ...[...byClass.keys()].sort().map((c): [string, string] => {
      const nets = [...(byClass.get(c) ?? [])].sort().join(', ');
      return [c, c === nets ? c : `${c} (${nets})`];
    }),
  ];
}

// Staged changes touching an interface: its network section and a dhcp section of the same name, as LuCI counts them.
export function pendingChanges(changes: Record<string, Change[]>, iface: string) {
  return [...(changes.network ?? []), ...(changes.dhcp ?? [])].filter((c) => c[1] === iface).length;
}

// The label LuCI shows: the description option, else the descriptions of enabled "<proto>_<iface>" peer sections.
export function ifaceDescription(network: Section[], iface: Section): string | undefined {
  const own = opt(iface, 'description');
  if (own) return own;
  const peers = network
    .filter((s) => s['.type'] === `${opt(iface, 'proto') ?? ''}_${iface['.name']}` && opt(s, 'disabled') !== '1')
    .map((s) => opt(s, 'description'))
    .filter((d) => d !== undefined && d !== '');
  return peers.length ? peers.join(', ') : undefined;
}

export function parseRtTables(text: string): [id: number, name: string][] {
  return text.split('\n').flatMap((l) => {
    const m = /^(\d+)\s+(\S+)$/.exec(l.trim());
    const entry: [number, string][] = m?.[1] && m[2] && Number(m[1]) > 0 ? [[Number(m[1]), m[2]]] : [];
    return entry;
  });
}

const PEERDNS = ['dhcp', 'dhcpv6', '3g', 'ncm', 'qmi', 'ppp', 'pppoe', 'pppoa', 'pptp', 'openvpn', 'sstp'];
const SOURCEFILTER = [
  '3g',
  'dhcpv6',
  'directip',
  'mbim',
  'modemmanager',
  'ncm',
  'ppp',
  'pppoa',
  'pppoe',
  'pptp',
  'qmi',
];
// Protocols doing static IP config over an Ethernet-like link may serve RA/DHCPv6; uplinks and tunnels may not.
const NO_RA_SERVER = [
  'dhcp',
  'dhcpv6',
  '3g',
  'l2tp',
  'ppp',
  'pppoa',
  'pppoe',
  'pptp',
  'pppossh',
  'ipip',
  'gre',
  'grev6',
  'ipip6',
  'dslite',
  'map',
  '464xlat',
  '6in4',
  '6rd',
  '6to4',
];

export const hasPeerdns = (proto: string) => PEERDNS.includes(proto);
export const hasSourcefilter = (proto: string) => SOURCEFILTER.includes(proto);
export const raServerAllowed = (proto: string) => !NO_RA_SERVER.includes(proto);
// 3G and NCM accept custom DNS servers alongside the peer's.
export const dnsNeedsPeerdnsOff = (proto: string) => hasPeerdns(proto) && proto !== '3g' && proto !== 'ncm';

// A UCI step of the legacy config migration: add a section, or set/delete (null) options of one.
export type MigrationStep =
  | { op: 'add'; type: string; values: Options }
  | { op: 'set'; section: string; values: Record<string, UciValue | null> };

// Pre-21.02 configs: bridges declared on the interface (type bridge + ifname) and ifname instead of device/ports.
export function legacyMigration(network: Section[]): MigrationStep[] {
  const steps: MigrationStep[] = [];
  const ifaces = network.filter((s) => s['.type'] === 'interface');
  const bridged = ifaces.filter((s) => opt(s, 'type') === 'bridge' && !opt(s, 'ports') && opt(s, 'ifname'));
  for (const s of bridged) {
    const name = `br-${s['.name']}`;
    const carried = Object.fromEntries(
      ['mtu', 'macaddr', 'igmp_snooping'].flatMap((k) => {
        const v = opt(s, k);
        return v ? [[k, v]] : [];
      }),
    );
    steps.push({ op: 'add', type: 'device', values: { name, type: 'bridge', ports: list(s, 'ifname'), ...carried } });
    steps.push({
      op: 'set',
      section: s['.name'],
      values: { type: null, ifname: null, mtu: null, macaddr: null, igmp_snooping: null, device: name },
    });
  }
  for (const s of network)
    if (s['.type'] === 'device' && opt(s, 'type') === 'bridge' && !opt(s, 'ports') && opt(s, 'ifname'))
      steps.push({ op: 'set', section: s['.name'], values: { ifname: null, ports: list(s, 'ifname') } });
  for (const s of ifaces)
    if (!bridged.includes(s) && !opt(s, 'device') && opt(s, 'ifname'))
      steps.push({ op: 'set', section: s['.name'], values: { ifname: null, device: opt(s, 'ifname') ?? null } });
  return steps;
}

export const isUint = (v: string) => /^\d+$/.test(v);
export const inRange = (v: string, min: number, max: number) => isUint(v) && Number(v) >= min && Number(v) <= max;

export function isCidr6(v: string) {
  const [a = '', p, ...rest] = v.split('/');
  return rest.length === 0 && p !== undefined && isIp6(a) && inRange(p, 0, 128);
}

// LuCI's ip6addr: an IPv6 address with an optional prefix length.
export const isIp6Addr = (v: string) => (v.includes('/') ? isCidr6(v) : isIp6(v));

// LuCI's ip6hostid: eui64, random, or an interface ID whose upper 64 bits are zero, such as ::1.
export function isIp6HostId(v: string) {
  if (v === 'eui64' || v === 'random') return true;
  const bytes = ip6Bytes(v);
  return bytes !== undefined && bytes.slice(0, 8).every((x) => x === 0);
}

export const isIpAddr = (v: string) => isIp4(v) || isIp6(v);

export const isHexHint = (v: string) => /^(0x)?[0-9a-fA-F]+$/.test(v) && parseInt(v, 16) < 0xffffffff;

export const isLeaseTime = (v: string) => /^\d+[smhdw]?$/i.test(v) || v === 'infinite' || v === 'deprecated';

// Device names may be aliases (@lan) or any kernel name; whitespace would split the UCI value.
export const isDeviceName = (v: string) => /^@?[^\s/]+$/.test(v);

export type DeleteStep =
  | { config: string; op: 'remove'; section: string }
  | { config: string; op: 'set'; section: string; values: Record<string, UciValue | null> };

// LuCI's deleteNetwork(): the interface, its aliases, routes, rules, DHCP sections and Wi-Fi network references.
export function deleteInterfaceSteps(
  name: string,
  cfg: { network: Section[]; dhcp: Section[]; wireless: Section[] },
): DeleteStep[] {
  const steps: DeleteStep[] = [{ config: 'network', op: 'remove', section: name }];
  for (const s of cfg.network) {
    const t = s['.type'];
    const byIface = ['alias', 'route', 'route6'].includes(t) && opt(s, 'interface') === name;
    const byRule = ['rule', 'rule6'].includes(t) && (opt(s, 'in') === name || opt(s, 'out') === name);
    if (byIface || byRule) steps.push({ config: 'network', op: 'remove', section: s['.name'] });
  }
  for (const s of cfg.wireless) {
    if (s['.type'] !== 'wifi-iface' || !list(s, 'network').includes(name)) continue;
    const rest = list(s, 'network').filter((n) => n !== name);
    const value = Array.isArray(s.network) ? rest : rest.join(' ');
    steps.push({ config: 'wireless', op: 'set', section: s['.name'], values: { network: rest.length ? value : null } });
  }
  for (const s of cfg.dhcp)
    if (s['.type'] === 'dhcp' && opt(s, 'interface') === name)
      steps.push({ config: 'dhcp', op: 'remove', section: s['.name'] });
  return steps;
}

// What a dhcp section serves, by the daemon roles of dhcp/daemons.ts; dnsmasq ignores dhcpv4, odhcpd needs it.
export function dhcpService(s: Section | undefined, proto: string, daemons: Pick<Roles, 'v4' | 'v6'>) {
  if (!s || opt(s, 'ignore') === '1') return 'off';
  const v4 =
    proto === 'static' && (daemons.v4 === 'dnsmasq' || (daemons.v4 === 'odhcpd' && opt(s, 'dhcpv4') === 'server'));
  if (v4) return 'v4';
  return daemons.v6 && (opt(s, 'ra') || opt(s, 'dhcpv6')) ? 'v6' : 'off';
}
