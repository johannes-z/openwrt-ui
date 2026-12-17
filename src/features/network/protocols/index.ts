import { addinProtocol } from '../../../addins/registry';
import type { ProtoDef } from './types';

export type { Draft, ProtoDef, ProtoErrors, ProtoFormProps } from './types';

// One chunk per family, loaded when a form of it is first needed.
const families = {
  dhcp: () => import('./dhcp'),
  ipv6: () => import('./ipv6'),
  // "Unmanaged" has no options, so it needs no module of its own.
  none: () => Promise.resolve({ protocols: { none: { keys: [] } } }),
  ppp: () => import('./ppp'),
  wireguard: () => import('./wireguard'),
} satisfies Record<string, () => Promise<{ protocols: Record<string, ProtoDef> }>>;

export interface ProtoMeta {
  label: string;
  family: keyof typeof families;
  // Tunnels and VPNs create their own device, so the editor hides the device selector.
  virtual?: true;
}

const meta = (family: ProtoMeta['family'], label: string, virtual?: true): ProtoMeta => ({ label, family, virtual });

// Protocols with a form in the core; add-ins provide more. Any other handler the router reports gets a UCI editor link.
export const PROTOCOLS: Record<string, ProtoMeta> = {
  none: meta('none', 'Unmanaged'),
  dhcp: meta('dhcp', 'DHCP client'),
  dhcpv6: meta('ipv6', 'DHCPv6 client'),
  '6in4': meta('ipv6', 'IPv6-in-IPv4 (RFC4213)', true),
  '6rd': meta('ipv6', 'IPv6-over-IPv4 (6rd)', true),
  '6to4': meta('ipv6', 'IPv6-over-IPv4 (6to4)', true),
  dslite: meta('ipv6', 'Dual-Stack Lite (RFC6333)', true),
  ipip6: meta('ipv6', 'IPv4 over IPv6 (RFC2473-IPIPv6)', true),
  map: meta('ipv6', 'MAP / LW4over6', true),
  '464xlat': meta('ipv6', '464XLAT (CLAT)', true),
  ppp: meta('ppp', 'PPP', true),
  pppoe: meta('ppp', 'PPPoE'),
  pppoa: meta('ppp', 'PPPoATM', true),
  pptp: meta('ppp', 'PPtP', true),
  l2tp: meta('ppp', 'L2TP', true),
  pppossh: meta('ppp', 'PPPoSSH', true),
  sstp: meta('ppp', 'SSTP', true),
  wireguard: meta('wireguard', 'WireGuard VPN', true),
};

const loaded: Partial<Record<ProtoMeta['family'], Record<string, ProtoDef>>> = {};
const loadedAddin = new Map<string, ProtoDef>();

// A core protocol, or one of a loaded add-in; core names take precedence.
export function protocolInfo(name: string): Pick<ProtoMeta, 'label' | 'virtual'> | undefined {
  return Object.hasOwn(PROTOCOLS, name) ? PROTOCOLS[name] : addinProtocol(name);
}

// Looked up when called, so protocols of add-ins loaded after login count too.
export const isVirtual = (name: string) => protocolInfo(name)?.virtual === true;

// The definition if it has finished loading, so forms render without a loading frame.
export const loadedProtocol = (name: string): ProtoDef | undefined => {
  if (!Object.hasOwn(PROTOCOLS, name)) return loadedAddin.get(name);
  const m = PROTOCOLS[name];
  return m && loaded[m.family]?.[name];
};

export async function loadProtocol(name: string): Promise<ProtoDef | undefined> {
  if (!Object.hasOwn(PROTOCOLS, name)) {
    const p = addinProtocol(name);
    if (!p) return undefined;
    const [def, { mtuOption }] = await Promise.all([p.load(), import('./fields')]);
    const registered = loadedAddin.get(name) ?? mtuOption(def);
    loadedAddin.set(name, registered);
    return registered;
  }
  const m = PROTOCOLS[name];
  if (!m) return undefined;
  loaded[m.family] ??= (await families[m.family]()).protocols;
  return loaded[m.family]?.[name];
}
