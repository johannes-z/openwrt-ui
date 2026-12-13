import { list, opt, type Section } from '../../lib/uci';

export const PROTOS: [string, string][] = [
  ['static', 'Static address'],
  ['dhcp', 'DHCP client'],
  ['dhcpv6', 'DHCPv6 client'],
  ['pppoe', 'PPPoE'],
  ['none', 'Unmanaged'],
];

export function dhcpOf(dhcp: Section[], iface: string) {
  return dhcp.find((s) => s['.type'] === 'dhcp' && opt(s, 'interface') === iface);
}

export function isValidIfaceName(n: string) {
  return /^[a-zA-Z0-9_]{1,15}$/.test(n);
}

export interface Vlan {
  section?: string;
  vlan: string;
  // Port → 'u', 'u*', 't' or 't*'; '' means not a member.
  ports: Record<string, string>;
  // Port entries as written in the config, kept verbatim when a port's membership is unchanged.
  original: Record<string, string>;
}

// netifd treats a port without ':t' as untagged; '*' marks the PVID.
function portFlag(flags: string) {
  return `${flags.includes('t') ? 't' : 'u'}${flags.includes('*') ? '*' : ''}`;
}

export function readVlans(network: Section[], bridge: string): Vlan[] {
  return network
    .filter((s) => s['.type'] === 'bridge-vlan' && opt(s, 'device') === bridge)
    .map((s) => {
      const entries = list(s, 'ports').map((p) => {
        const [port = '', flags = ''] = p.split(':');
        return { port, flags, raw: p };
      });
      return {
        section: s['.name'],
        vlan: opt(s, 'vlan') ?? '',
        ports: Object.fromEntries(entries.map((e) => [e.port, portFlag(e.flags)])),
        original: Object.fromEntries(entries.map((e) => [e.port, e.raw])),
      };
    });
}

export function vlanPorts(v: Vlan): string[] {
  return Object.entries(v.ports)
    .filter(([, f]) => f)
    .map(([p, f]) => {
      const orig = v.original[p];
      return orig !== undefined && portFlag(orig.split(':')[1] ?? '') === f ? orig : `${p}:${f}`;
    });
}
