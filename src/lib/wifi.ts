import { normMac } from './net';
import { call, isUbusMissing } from './rpc';

export interface IwEncryption {
  enabled: boolean;
  wpa?: number[];
  authentication?: string[];
  ciphers?: string[];
  wep?: string[];
}

export interface IwInfo {
  phy?: string;
  ssid?: string;
  bssid?: string;
  country?: string;
  mode?: string;
  channel?: number;
  center_chan1?: number;
  center_chan2?: number;
  frequency?: number;
  txpower?: number;
  txpower_offset?: number;
  quality?: number;
  quality_max?: number;
  signal?: number;
  noise?: number;
  bitrate?: number;
  encryption?: IwEncryption;
  htmodes?: string[];
  hwmodes?: string[];
  hwmodes_text?: string;
  hardware?: { name?: string };
  htmode?: string;
}

export interface WifiRate {
  rate: number;
  mhz?: number;
  mcs?: number;
  nss?: number;
  ht?: boolean;
  vht?: boolean;
  he?: boolean;
  eht?: boolean;
  short_gi?: boolean;
  he_gi?: number;
  he_dcm?: number;
  eht_gi?: number;
}

export interface Assoc {
  mac: string;
  signal: number;
  noise?: number;
  inactive?: number;
  connected_time?: number;
  rx: WifiRate;
  tx: WifiRate;
}

export interface ClientSecurity {
  akm?: string;
  pairwise_cipher?: string;
  auth_alg?: string;
}

// LuCI's wifirate(): rate, width, generation, then the MCS/NSS/GI details of the PHY in use.
export function formatWifiRate(r: WifiRate): string {
  const parts = [`${r.rate / 1000} Mbit/s`];
  if (r.mhz) parts.push(`${r.mhz} MHz`);
  const gen = r.eht ? 7 : r.he ? 6 : r.vht ? 5 : r.ht ? 4 : undefined;
  if (gen) parts.push(`Wi-Fi ${gen}`);
  const has = (v: number | undefined): v is number => v !== undefined && v !== 0;
  if (r.eht) {
    parts.push(`EHT-MCS ${r.mcs ?? 0}`);
    if (has(r.nss)) parts.push(`EHT-NSS ${r.nss}`);
    if (has(r.eht_gi)) parts.push(`EHT-GI ${r.eht_gi}`);
  } else if (r.he) {
    parts.push(`HE-MCS ${r.mcs ?? 0}`);
    if (has(r.nss)) parts.push(`HE-NSS ${r.nss}`);
    if (has(r.he_gi)) parts.push(`HE-GI ${r.he_gi}`);
    if (has(r.he_dcm)) parts.push(`HE-DCM ${r.he_dcm}`);
  } else if (r.vht) {
    parts.push(`VHT-MCS ${r.mcs ?? 0}`);
    if (has(r.nss)) parts.push(`VHT-NSS ${r.nss}`);
    if (r.short_gi) parts.push('Short GI');
  } else if (r.ht) {
    parts.push(`MCS ${r.mcs ?? 0}`);
    if (r.short_gi) parts.push('Short GI');
  }
  return parts.join(', ');
}

export function formatEncryption(enc: IwEncryption | undefined): string {
  if (!enc) return '-';
  if (!enc.enabled) return 'None';
  const ciphers = (enc.ciphers ?? ['none']).map((c) => c.toUpperCase()).join(', ');
  if (enc.wep) {
    const open = enc.wep.includes('open');
    const shared = enc.wep.includes('shared');
    if (open && shared) return `WEP Open/Shared (${ciphers})`;
    if (open) return `WEP Open System (${ciphers})`;
    if (shared) return `WEP Shared Auth (${ciphers})`;
    return 'WEP';
  }
  if (enc.wpa) {
    const versions = enc.wpa.map((v) => (v === 1 ? 'WPA' : `WPA${v}`));
    const suites = (enc.authentication ?? ['none']).map((a) => a.toUpperCase()).join(', ');
    return versions.length > 1
      ? `mixed ${versions.join('/')} ${suites} (${ciphers})`
      : `${versions[0] ?? ''} ${suites} (${ciphers})`;
  }
  return 'Unknown';
}

export function signalTitle(signal: number, noise?: number) {
  return noise ? `Signal ${signal} dBm / Noise ${noise} dBm / SNR ${signal - noise} dB` : `Signal ${signal} dBm`;
}

// iwinfo reports MHz and kbit/s.
export const formatFrequency = (mhz: number) => `${(mhz / 1000).toFixed(3)} GHz`;
export const formatBitrate = (kbit: number) => `${(kbit / 1000).toFixed(1)} Mbit/s`;

export function isAssociated(i: IwInfo | undefined): i is IwInfo {
  return !!i?.bssid && i.bssid !== '00:00:00:00:00:00' && !!i.channel;
}

// Missing objects mean the radio or daemon is not there, which pages show as "no data" rather than an error.
async function optional<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    return await p;
  } catch (e) {
    if (isUbusMissing(e)) return undefined;
    throw e;
  }
}

// iwinfo accepts a radio section name (radio0) as well as an interface name.
export const iwinfo = (device: string) => optional(call<IwInfo>('iwinfo', 'info', { device }));

export async function assoclist(device: string): Promise<Assoc[]> {
  const r = await optional(call<{ results?: Assoc[] }>('iwinfo', 'assoclist', { device }));
  return (r?.results ?? []).map((a) => ({ ...a, mac: normMac(a.mac) }));
}

// Multi-link (MLO) clients are associated under their link addresses too.
export async function clientSecurity(ifname: string): Promise<Map<string, ClientSecurity>> {
  const r = await optional(
    call<{ clients?: Record<string, { security?: ClientSecurity; links?: { address: string }[] }> }>(
      `hostapd.${ifname}`,
      'get_clients',
    ),
  );
  const out = new Map<string, ClientSecurity>();
  for (const [mac, c] of Object.entries(r?.clients ?? {})) {
    if (!c.security) continue;
    out.set(normMac(mac), c.security);
    for (const l of c.links ?? []) out.set(normMac(l.address), c.security);
  }
  return out;
}

// hostapd's push button state (Disabled, Active, Timed-out, Overlap); undefined when hostapd has no such object.
export async function wpsStatus(ifname: string): Promise<string | undefined> {
  const r = await optional(call<{ pbc_status?: string }>(`hostapd.${ifname}`, 'wps_status'));
  return r && (r.pbc_status ?? 'Unknown');
}
