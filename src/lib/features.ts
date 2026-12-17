// What the router's installed software supports, so pages offer only options that work there (as LuCI does).
import { call } from './rpc';
import { useData } from './hooks';

export type WifiFeature =
  '11ac' | '11ax' | '11be' | '11r' | 'acs' | 'eap' | 'mesh' | 'ocv' | 'owe' | 'sae' | 'suiteb192' | 'wep' | 'wps';

const FLAGS = [
  'firewall',
  'firewall4',
  'opkg',
  'apk',
  'bonding',
  'swconfig',
  'zram',
  'ipv6',
  'dropbear',
  'cabundle',
  'relayd',
  'wifi',
  'vrf',
  'mptcp',
  'odhcpd_bin',
  'block',
  'leds',
  'sysupgrade',
  'arpscan',
  'br2684ctl',
  'ufpd',
  'nft',
  'iptables',
  'ping6',
  'traceroute6',
  'rrdns',
  'offloading',
] as const;
type Flag = (typeof FLAGS)[number];

interface RawFeatures extends Partial<Record<Flag, boolean>> {
  hostapd?: WifiFeature[];
  wpasupplicant?: WifiFeature[];
  dnsmasq?: string;
  odhcpd?: string;
}

export interface Features extends Record<Flag, boolean> {
  // undefined: the daemon is not installed.
  hostapd?: ReadonlySet<WifiFeature>;
  wpasupplicant?: ReadonlySet<WifiFeature>;
  // Compile-time options in lower case, e.g. 'dhcpv6', 'dnssec', 'nftset'; undefined when dnsmasq is absent.
  dnsmasq?: ReadonlySet<string>;
  odhcpd?: ReadonlySet<string>;
}

// "IPv6 GNU-getopt no-DNSSEC" -> { ipv6, gnu-getopt }: "no-" marks options built without.
export function parseBuildOptions(s: string | undefined): ReadonlySet<string> | undefined {
  if (s === undefined) return undefined;
  return new Set(
    s
      .split(/\s+/)
      .filter((o) => o && !o.startsWith('no-'))
      .map((o) => o.toLowerCase()),
  );
}

export function parseFeatures(raw: RawFeatures): Features {
  const flags = Object.fromEntries(FLAGS.map((f) => [f, raw[f] === true])) as Record<Flag, boolean>;
  return {
    ...flags,
    hostapd: raw.hostapd && new Set(raw.hostapd),
    wpasupplicant: raw.wpasupplicant && new Set(raw.wpasupplicant),
    dnsmasq: parseBuildOptions(raw.dnsmasq),
    odhcpd: parseBuildOptions(raw.odhcpd),
  };
}

let cached: Promise<Features> | undefined;

// Installed software changes only through package installs, which call invalidateFeatures().
export function features(): Promise<Features> {
  cached ??= call<RawFeatures>('owui', 'features').then(parseFeatures, (e: unknown) => {
    cached = undefined;
    throw e;
  });
  return cached;
}

export function invalidateFeatures() {
  cached = undefined;
}

export function useFeatures() {
  return useData(features);
}

// LuCI's rule: a Wi-Fi feature counts when the daemon for that mode has it (hostapd for AP, wpa_supplicant otherwise).
export function wifiHas(f: Features, feature: WifiFeature, mode: 'ap' | 'sta' | 'any' = 'any') {
  const ap = f.hostapd?.has(feature) === true;
  const sta = f.wpasupplicant?.has(feature) === true;
  return mode === 'ap' ? ap : mode === 'sta' ? sta : ap || sta;
}
