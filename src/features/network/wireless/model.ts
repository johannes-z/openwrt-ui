// Option logic of LuCI's wireless view (view/network/wireless.js), kept free of UI so it can be tested.
import { type Features, wifiHas } from '../../../lib/features';
import type { Options } from '../../../lib/uci';
import type { IwEncryption } from '../../../lib/wifi';
import type { Freq, ScanResult } from './types';

export const BAND_LABEL: Record<string, string> = { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz', '60g': '60 GHz' };

export type HwMode = '' | 'n' | 'ac' | 'ax' | 'be';

export interface RadioCaps {
  hwmodes: string[];
  htmodes: string[];
  freqs: Freq[];
  features: Features;
}

const WIDTHS: Record<HwMode, string[]> = {
  '': [''],
  n: ['HT20', 'HT40'],
  ac: ['VHT20', 'VHT40', 'VHT80', 'VHT160'],
  ax: ['HE20', 'HE40', 'HE80', 'HE160'],
  be: ['EHT20', 'EHT40', 'EHT80', 'EHT160', 'EHT320'],
};

const BANDS: Record<HwMode, string[]> = {
  '': ['2g', '5g', '60g'],
  n: ['2g', '5g'],
  ac: ['5g'],
  ax: ['2g', '5g', '6g'],
  be: ['2g', '5g', '6g'],
};

function modeOfHtmode(htmode: string): HwMode {
  if (/EHT(20|40|80|160|320)/.test(htmode)) return 'be';
  if (/HE(20|40|80|160)/.test(htmode)) return 'ax';
  if (/VHT(20|40|80|160)/.test(htmode)) return 'ac';
  if (/HT(20|40)/.test(htmode)) return 'n';
  return '';
}

export function modeOptions(caps: RadioCaps): [HwMode, string][] {
  const hw = new Set(caps.hwmodes.length ? caps.hwmodes : ['b', 'g']);
  const has = (f: 'ac' | 'ax' | 'be') => caps.features.hostapd?.has(`11${f}`) === true && hw.has(f);
  const out: [HwMode, string][] = [];
  if (hw.has('a') || hw.has('b') || hw.has('g')) out.push(['', 'Legacy']);
  if (hw.has('n')) out.push(['n', 'N']);
  if (has('ac')) out.push(['ac', 'AC']);
  if (has('ax')) out.push(['ax', 'AX']);
  if (has('be')) out.push(['be', 'BE']);
  return out;
}

export function widthOptions(caps: RadioCaps, mode: HwMode): [string, string][] {
  if (mode === '') return [['', '-']];
  const hw = new Set(caps.htmodes);
  return WIDTHS[mode].filter((w) => hw.has(w)).map((w) => [w, `${w.replace(/\D/g, '')} MHz`]);
}

interface ChannelOption {
  value: string;
  label: string;
  noOutdoor: boolean;
}

export function channelOptions(caps: RadioCaps, band: string): ChannelOption[] {
  const acs = caps.features.hostapd?.has('acs') === true && band !== '60g';
  const out: ChannelOption[] = acs ? [{ value: 'auto', label: 'auto', noOutdoor: false }] : [];
  for (const f of caps.freqs) {
    if (!f.band || `${f.band}g` !== band) continue;
    if (f.restricted && f.flags?.includes('no_ir')) continue;
    out.push({ value: String(f.channel), label: `${f.channel} (${f.mhz} MHz)`, noOutdoor: f.no_outdoor === true });
  }
  return out;
}

export function bandOptions(caps: RadioCaps, mode: HwMode): [string, string][] {
  const usable = (b: string) => caps.freqs.some((f) => f.band !== undefined && `${f.band}g` === b);
  return BANDS[mode].filter((b) => mode === 'ac' || usable(b)).map((b) => [b, BAND_LABEL[b] ?? b]);
}

export interface FreqValue {
  mode: HwMode;
  band: string;
  channel: string;
  width: string;
}

export function freqFromOptions(o: Options): FreqValue {
  const s = (k: string) => {
    const v = o[k];
    return typeof v === 'string' ? v : '';
  };
  const htmode = s('htmode');
  // Configs from before OpenWrt 21.02 name the band through hwmode (11a / 11g) instead of band.
  const band = s('hwmode') ? (/a/.test(s('hwmode')) ? '5g' : '2g') : s('band');
  return { mode: modeOfHtmode(htmode), band, channel: s('channel'), width: htmode };
}

// Keeps the choices made so far when they remain valid, as LuCI's select widgets do.
export function normalizeFreq(caps: RadioCaps, v: FreqValue): FreqValue {
  const widths = widthOptions(caps, v.mode);
  const sameMhz = widths.find(([w]) => w.replace(/\D/g, '') === v.width.replace(/\D/g, ''));
  const width = widths.some(([w]) => w === v.width) ? v.width : ((sameMhz ?? widths.at(-1))?.[0] ?? '');
  const bands = bandOptions(caps, v.mode);
  const band = bands.some(([b]) => b === v.band) || bands.length === 0 ? v.band : (bands[0]?.[0] ?? v.band);
  const chans = channelOptions(caps, band);
  const channel = chans.some((c) => c.value === v.channel) ? v.channel : (chans[0]?.value ?? v.channel);
  return { mode: v.mode, band, channel, width };
}

export function freqToOptions(before: Options, v: FreqValue): Options {
  const out: Options = { htmode: v.width, channel: v.channel };
  if (typeof before.hwmode === 'string' && before.hwmode !== '') out.hwmode = v.band === '2g' ? '11g' : '11a';
  else out.band = v.band;
  return out;
}

const IFACE_MODES = ['ap', 'ap-wds', 'sta', 'sta-wds', 'adhoc', 'mesh', 'ahdemo', 'monitor', 'wds'] as const;
export type IfaceMode = (typeof IFACE_MODES)[number];

export const MODE_LABEL: Record<IfaceMode, string> = {
  ap: 'Access Point',
  'ap-wds': 'Access Point (WDS)',
  sta: 'Client',
  'sta-wds': 'Client (WDS)',
  adhoc: 'Ad-Hoc',
  mesh: '802.11s',
  ahdemo: 'Pseudo Ad-Hoc (ahdemo)',
  monitor: 'Monitor',
  wds: 'WDS',
};

export function ifaceMode(o: Options): IfaceMode {
  const mode = typeof o.mode === 'string' && o.mode ? o.mode : 'ap';
  const wds = typeof o.wds === 'string' && o.wds !== '' && o.wds !== '0';
  if (mode === 'ap' && wds) return 'ap-wds';
  if (mode === 'sta' && wds) return 'sta-wds';
  return IFACE_MODES.find((m) => m === mode) ?? 'ap';
}

export function ifaceModeOptions(mode: IfaceMode): Options {
  if (mode === 'ap-wds') return { mode: 'ap', wds: '1' };
  if (mode === 'sta-wds') return { mode: 'sta', wds: '1' };
  return { mode, wds: '' };
}

export function modeChoices(mac80211: boolean, hasMesh: boolean): IfaceMode[] {
  if (!mac80211) return ['ap', 'sta', 'adhoc'];
  return ['ap', 'sta', 'adhoc', ...(hasMesh ? (['mesh'] as const) : []), 'ahdemo', 'monitor', 'ap-wds', 'sta-wds'];
}

export const isApMode = (m: IfaceMode) => m === 'ap' || m === 'ap-wds';
export const isStaMode = (m: IfaceMode) => m === 'sta' || m === 'sta-wds';

export const PSK = ['psk', 'psk2', 'psk+psk2', 'psk-mixed'];
export const SAE = ['sae', 'sae-mixed', 'sae-compat'];
export const EAP = ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed', 'wpa3-192'];
export const WEP = ['wep-open', 'wep-shared'];
const CIPHER_BASES = ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed', 'wpa3-192', 'psk', 'sae', 'psk2', 'wpa-mixed', 'psk-mixed'];
export const CIPHERS: [string, string][] = [
  ['auto', 'auto'],
  ['ccmp', 'Force CCMP (AES)'],
  ['ccmp256', 'Force CCMP-256 (AES)'],
  ['gcmp', 'Force GCMP (AES)'],
  ['gcmp256', 'Force GCMP-256 (AES)'],
  ['tkip', 'Force TKIP'],
  ['tkip+ccmp', 'Force TKIP and CCMP (AES)'],
];

export function parseEncryption(v: string): { base: string; cipher: string } {
  if (v === '') return { base: 'none', cipher: 'auto' };
  if (v === 'wep') return { base: 'wep-open', cipher: 'auto' };
  if (v.startsWith('psk+psk2')) return { base: 'psk+psk2', cipher: 'auto' };
  const i = v.indexOf('+');
  if (i < 0) return { base: v, cipher: 'auto' };
  const c = v.slice(i + 1);
  const cipher = c === 'aes' ? 'ccmp' : ['tkip+aes', 'aes+tkip', 'ccmp+tkip'].includes(c) ? 'tkip+ccmp' : c;
  return { base: v.slice(0, i), cipher };
}

export function joinEncryption(base: string, cipher: string): string {
  return CIPHER_BASES.includes(base) && CIPHERS.some(([c]) => c === cipher && c !== 'auto')
    ? `${base}+${cipher}`
    : base;
}

interface CryptoCtx {
  mac80211: boolean;
  is6g: boolean;
  features: Features;
}

// [value, label, strength]: LuCI sorts by strength and appends a security level.
export function cryptoModes(ctx: CryptoCtx): [string, string][] {
  const f = ctx.features;
  const modes: [string, string, number][] = [];
  if (ctx.mac80211) {
    const either = (x: Parameters<typeof wifiHas>[1]) => wifiHas(f, x);
    if (f.hostapd || f.wpasupplicant) {
      if (!ctx.is6g)
        modes.push(['psk2', 'WPA2-PSK', 35], ['psk-mixed', 'WPA-PSK/WPA2-PSK Mixed Mode', 22], ['psk', 'WPA-PSK', 12]);
    }
    if (either('sae')) {
      modes.push(['sae', 'WPA3-SAE', 31]);
      if (!ctx.is6g) modes.push(['sae-mixed', 'WPA2-PSK/WPA3-SAE Mixed Mode', 30]);
    }
    if (wifiHas(f, 'sae', 'ap') && !ctx.is6g) modes.push(['sae-compat', 'WPA2-PSK/WPA3-SAE Compatibility Mode', 30]);
    if (!ctx.is6g && either('wep'))
      modes.push(['wep-open', 'WEP Open System', 11], ['wep-shared', 'WEP Shared Key', 10]);
    if (either('eap')) {
      if (either('suiteb192')) {
        modes.push(['wpa3', 'WPA3-EAP', 33]);
        if (!ctx.is6g) modes.push(['wpa3-mixed', 'WPA2-EAP/WPA3-EAP Mixed Mode', 32]);
        modes.push(['wpa3-192', 'WPA3-EAP 192-bit Mode', 36]);
      }
      if (!ctx.is6g) modes.push(['wpa2', 'WPA2-EAP', 34], ['wpa', 'WPA-EAP', 20]);
    }
    if (either('owe')) modes.push(['owe', 'OWE', 1]);
  } else {
    modes.push(
      ['psk2', 'WPA2-PSK', 33],
      ['psk+psk2', 'WPA-PSK/WPA2-PSK Mixed Mode', 22],
      ['psk', 'WPA-PSK', 12],
      ['wep-open', 'WEP Open System', 11],
      ['wep-shared', 'WEP Shared Key', 10],
    );
  }
  if (!ctx.is6g) modes.push(['none', 'No Encryption', 0]);
  return modes
    .sort((a, b) => b[2] - a[2])
    .map(([v, l, s]) => [
      v,
      `${l} (${s >= 30 ? 'strong security' : s >= 20 ? 'medium security' : s >= 10 ? 'weak security' : 'open network'})`,
    ]);
}

// New access points start secure: the strongest widely compatible mode the band, radio and hostapd allow.
export function defaultEncryption(offered: [string, string][], f: Features): string {
  const ok = (e: string) => offered.some(([v]) => v === e) && cryptoSupport(f, 'ap', e) === true;
  return ['sae-mixed', 'sae', 'psk2'].find(ok) ?? 'none';
}

// true when the daemon serving `mode` can do `enc`, else the reason it cannot (LuCI's crypto_support table).
export function cryptoSupport(f: Features, mode: IfaceMode, enc: string): true | string {
  if (enc === 'none') return true;
  const ap = (feat: Parameters<typeof wifiHas>[1], what: string) =>
    f.hostapd?.has(feat) === true || `Requires hostapd with ${what} support`;
  const sta = (feat: Parameters<typeof wifiHas>[1], what: string) =>
    f.wpasupplicant?.has(feat) === true || `Requires wpa-supplicant with ${what} support`;
  const hostapd = f.hostapd !== undefined || 'Requires hostapd';
  const supplicant = f.wpasupplicant !== undefined || 'Requires wpa-supplicant';
  const table: Partial<Record<IfaceMode, Record<string, true | string>>> = {
    ap: {
      'wep-open': ap('wep', 'WEP'),
      'wep-shared': ap('wep', 'WEP'),
      psk: hostapd,
      psk2: hostapd,
      'psk-mixed': hostapd,
      sae: ap('sae', 'SAE'),
      'sae-mixed': ap('sae', 'SAE'),
      'sae-compat': ap('sae', 'SAE'),
      wpa: ap('eap', 'EAP'),
      wpa2: ap('eap', 'EAP'),
      wpa3: ap('suiteb192', 'EAP Suite-B'),
      'wpa3-mixed': ap('suiteb192', 'EAP Suite-B'),
      'wpa3-192': ap('suiteb192', 'EAP Suite-B'),
      owe: ap('owe', 'OWE'),
    },
    sta: {
      'wep-open': sta('wep', 'WEP'),
      'wep-shared': sta('wep', 'WEP'),
      psk: supplicant,
      psk2: supplicant,
      'psk-mixed': supplicant,
      sae: sta('sae', 'SAE'),
      'sae-mixed': sta('sae', 'SAE'),
      wpa: sta('eap', 'EAP'),
      wpa2: sta('eap', 'EAP'),
      wpa3: sta('suiteb192', 'EAP Suite-B'),
      'wpa3-mixed': sta('suiteb192', 'EAP Suite-B'),
      'wpa3-192': sta('suiteb192', 'EAP Suite-B'),
      owe: sta('owe', 'OWE'),
    },
    adhoc: { 'wep-open': true, 'wep-shared': true, psk: supplicant, psk2: supplicant, 'psk-mixed': supplicant },
    mesh: { sae: sta('sae', 'SAE') },
    ahdemo: { 'wep-open': true, 'wep-shared': true },
    wds: { 'wep-open': true, 'wep-shared': true },
  };
  const key: IfaceMode = mode === 'ap-wds' ? 'ap' : mode === 'sta-wds' ? 'sta' : mode;
  const r = table[key]?.[enc];
  return r ?? `The selected ${MODE_LABEL[mode]} mode is incompatible with ${enc} encryption`;
}

export const ENCRYPTION_MODES: IfaceMode[] = ['ap', 'sta', 'adhoc', 'ahdemo', 'ap-wds', 'sta-wds', 'mesh'];

// Management frame protection default of the wifi-scripts: required for SAE/OWE/WPA3, optional for mixed modes.
export function mfpDefault(enc: string, mode: IfaceMode, radioHtmode: string): '0' | '1' | '2' {
  if (['sae', 'owe', 'wpa3'].includes(enc)) return '2';
  if (['sae-mixed', 'wpa3-mixed'].includes(enc)) return '1';
  if (/^EHT/.test(radioHtmode) && isApMode(mode) && ['psk2', 'psk-mixed', 'wpa2'].includes(enc)) return '1';
  return '0';
}

export const MFP_ENCRYPTIONS = ['owe', 'psk2', 'psk-mixed', 'sae', 'sae-mixed', 'wpa2', 'wpa3', 'wpa3-mixed'];

export function ehtCompatDefault(enc: string, radioHtmode: string) {
  return /^EHT/.test(radioHtmode) && enc === 'sae-compat';
}

export function wpaKeyError(v: string): string | undefined {
  if (v.length === 64) return /^[0-9a-f]{64}$/i.test(v) ? undefined : 'Use a 64-digit hexadecimal key';
  return v.length >= 8 && v.length <= 63 ? undefined : 'Use 8 to 63 characters, or 64 hexadecimal digits';
}

export function wepKeyError(v: string): string | undefined {
  const k = v.startsWith('s:') ? v.slice(2) : v;
  if (k.length === 10 || k.length === 26) return /^[0-9a-f]+$/i.test(k) ? undefined : 'Use hexadecimal digits';
  return k.length === 5 || k.length === 13 ? undefined : 'Use 5 or 13 characters, or 10 or 26 hexadecimal digits';
}

// ASCII WEP keys are stored with an s: prefix so the scripts do not take them for hex.
export function wepKeyValue(v: string) {
  return v.length === 5 || v.length === 13 ? `s:${v}` : v;
}

export const isHex = (v: string, len: number) => new RegExp(`^[0-9a-f]{${len}}$`, 'i').test(v);

export function uintError(v: string, min = 0, max = Number.MAX_SAFE_INTEGER): string | undefined {
  if (v === '') return undefined;
  const n = Number(v);
  return /^-?\d+$/.test(v) && n >= min && n <= max
    ? undefined
    : max === Number.MAX_SAFE_INTEGER
      ? `Use a whole number of at least ${min}`
      : `Use a whole number from ${min} to ${max}`;
}

export function radiusAttrError(v: string) {
  return /^[0-9]+(:s:.+|:d:[0-9]+|:x:([0-9a-zA-Z]{2})+)?$/.test(v);
}

const MAC = '([0-9a-f]{2}:){5}[0-9a-f]{2}';
export const isR0kh = (v: string) => new RegExp(`^${MAC},[^,\\s]+,([0-9a-f]{32}|[0-9a-f]{64})$`, 'i').test(v);
export const isR1kh = (v: string) => new RegExp(`^${MAC},${MAC},([0-9a-f]{32}|[0-9a-f]{64})$`, 'i').test(v);

export const ssidBytes = (v: string) => new TextEncoder().encode(v).length;

const ACTIVE_MODE: Record<string, string> = {
  ap: 'Master',
  sta: 'Client',
  adhoc: 'Ad-Hoc',
  mesh: 'Mesh Point',
  monitor: 'Monitor',
};

export function activeMode(iw: string | undefined, uciMode: IfaceMode) {
  const m = iw ?? uciMode;
  return ACTIVE_MODE[m] ?? m;
}

// As LuCI: only the password is escaped, and only bytes outside the spec's "printable" set (which excludes ';').
function pctEncode(s: string) {
  let out = '';
  for (const b of new TextEncoder().encode(s))
    out +=
      b >= 0x20 && b <= 0x7e && b !== 0x3b
        ? String.fromCharCode(b)
        : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  return out;
}

export function wifiQrText(ssid: string, enc: string, key: string, hidden: boolean): string {
  const trdisable = enc === 'sae' ? '0' : enc.startsWith('wpa3') ? '2' : enc === 'owe' ? '3' : '';
  return `${[
    'WIFI:',
    key ? 'T:WPA;' : '',
    trdisable ? `R:${trdisable};` : '',
    `S:${ssid};`,
    hidden ? 'H:true;' : '',
    key ? `P:${pctEncode(key)};` : '',
  ].join('')};`;
}

export function joinHtmode(bss: ScanResult, htmodes: string[], current: { htmode: string; band: string }) {
  const keep =
    /^(HE|EHT)/.test(current.htmode) &&
    (current.band === '' || bss.band === undefined || current.band === `${bss.band}g`);
  if (keep) return current.htmode;
  if (bss.vht_operation && htmodes.includes('VHT20')) {
    for (let w = bss.vht_operation.channel_width ?? 20; w >= 20; w /= 2)
      if (htmodes.includes(`VHT${w}`)) return `VHT${w}`;
    // LuCI leaves htmode alone when no width matches, e.g. an 80+80 MHz (8080) neighbour.
    return current.htmode;
  } else if (bss.ht_operation && htmodes.includes('HT20')) {
    return bss.ht_operation.secondary_channel_offset === 'no secondary' ? 'HT20' : 'HT40';
  }
  return '';
}

export function joinEncryptionOf(enc: IwEncryption | undefined): { encryption: string; kind: 'wep' | 'wpa' | 'none' } {
  if (!enc?.enabled) return { encryption: 'none', kind: 'none' };
  const auth = enc.authentication ?? [];
  if (enc.wpa && auth.includes('sae')) return { encryption: 'sae', kind: 'wpa' };
  if (enc.wpa && auth.includes('psk')) {
    const v = [...enc.wpa].reverse().find((x) => x === 1 || x === 2);
    return { encryption: v === 1 ? 'psk' : 'psk2', kind: 'wpa' };
  }
  if (enc.wep) return { encryption: 'wep-open', kind: 'wep' };
  return { encryption: 'none', kind: 'none' };
}

export function nextWifinet(existing: string[], offset: number) {
  let i = offset;
  while (existing.includes(`wifinet${i}`)) i++;
  return `wifinet${i}`;
}

interface Occupancy {
  centers: number[];
  // In units of 5 MHz channel steps on each side of a center (2 = 20 MHz).
  span: number;
  width: string;
}

export function occupancy(r: ScanResult): Occupancy {
  const centers = [r.channel];
  let span = 2;
  let width = '20 MHz';
  const ht = r.ht_operation;
  if (ht) {
    if (ht.secondary_channel_offset === 'below') {
      width = '40 MHz';
      span = 4;
      centers[0] = r.channel - 2;
    } else if (ht.secondary_channel_offset === 'above') {
      width = '40 MHz';
      span = 4;
      centers[0] = r.channel + 2;
    } else if (ht.channel_width === 2040) width = '20 MHz (40 MHz Intolerant)';
  }
  const vht = r.vht_operation;
  if (vht?.channel_width !== undefined && vht.channel_width > 40) {
    centers[0] = vht.center_freq_1 ?? r.channel;
    if (vht.channel_width === 80) {
      span = 8;
      width = '80 MHz';
      if (vht.center_freq_2) {
        const diff = Math.abs(vht.center_freq_2 - (vht.center_freq_1 ?? 0));
        if (diff === 8) {
          span = 16;
          width = '160 MHz';
          centers[0] = vht.center_freq_2;
        } else if (diff > 8) {
          width = '80+80 MHz';
          centers.push(vht.center_freq_2);
        }
      }
    } else if (vht.channel_width === 8080) {
      width = '80+80 MHz';
      span = 8;
      if (vht.center_freq_2) centers.push(vht.center_freq_2);
    } else if (vht.channel_width === 160) {
      width = '160 MHz';
      span = 16;
    }
  }
  const he = r.he_operation;
  if (he?.channel_width !== undefined && he.channel_width > 20) {
    // For 160 MHz the second center is the one of the whole block; the first is that of the primary 80 MHz.
    centers.splice(
      0,
      centers.length,
      (he.channel_width === 160 ? he.center_freq_2 : undefined) || (he.center_freq_1 ?? r.channel),
    );
    span = he.channel_width / 10;
    width = `${he.channel_width} MHz`;
  }
  if (r.eht_operation?.channel_width === 320) {
    centers.splice(0, centers.length, r.eht_operation.center_freq_2 || (r.eht_operation.center_freq_1 ?? r.channel));
    span = 32;
    width = '320 MHz';
  }
  return { centers, span, width };
}

export function htmodeMhz(htmode: string) {
  return Number(htmode.replace(/^[EV]*H[TE]/, '')) || 20;
}
