// Which wifi-iface options apply, with which defaults, mirroring the depends() rules of LuCI's wireless.js.
import { type Features, wifiHas } from '../../../lib/features';
import { isHostname, isIp4, isIp6, isMac } from '../../../lib/net';
import type { Options } from '../../../lib/uci';
import {
  cryptoSupport,
  EAP,
  ehtCompatDefault,
  ENCRYPTION_MODES,
  type IfaceMode,
  ifaceMode,
  ifaceModeOptions,
  isApMode,
  isHex,
  isR0kh,
  isR1kh,
  isStaMode,
  joinEncryption,
  MFP_ENCRYPTIONS,
  mfpDefault,
  parseEncryption,
  PSK,
  radiusAttrError,
  SAE,
  ssidBytes,
  uintError,
  WEP,
  wepKeyError,
  wepKeyValue,
  wpaKeyError,
} from './model';

export interface IfaceEnv {
  features: Features;
  mac80211: boolean;
  radioHtmode: string;
}

// `exists`: LuCI creates the option on this system at all; options that do not exist are left untouched.
interface Rule {
  exists: boolean;
  active: boolean;
}

const str = (o: Options, k: string) => {
  const v = o[k];
  return Array.isArray(v) ? v.join(' ') : (v ?? '');
};
const on = (o: Options, k: string, dflt = false) => {
  const v = str(o, k);
  return v === '' ? dflt : ['1', 'on', 'true', 'yes', 'enabled'].includes(v);
};

const AUTH_CHOICES: [string, string][] = [
  ['PAP', 'PAP'],
  ['CHAP', 'CHAP'],
  ['MSCHAP', 'MSCHAP'],
  ['MSCHAPV2', 'MSCHAPv2'],
  ['EAP-GTC', 'EAP-GTC'],
  ['EAP-MD5', 'EAP-MD5'],
  ['EAP-MSCHAPV2', 'EAP-MSCHAPv2'],
  ['EAP-TLS', 'EAP-TLS'],
];

export function authChoices(eapType: string) {
  return AUTH_CHOICES.filter(
    ([a]) =>
      (eapType === 'ttls' || !['PAP', 'CHAP', 'MSCHAP'].includes(a)) &&
      (eapType === 'ttls' || eapType === 'peap' || a !== 'MSCHAPV2'),
  );
}

export function deriveIface(o: Options, env: IfaceEnv) {
  const f = env.features;
  const m80211 = env.mac80211;
  const mode: IfaceMode = ifaceMode(o);
  const { base, cipher } = parseEncryption(str(o, 'encryption') || 'none');
  const ap = isApMode(mode);
  const sta = isStaMode(mode);
  const psk = PSK.includes(base);
  const sae = SAE.includes(base);
  const eap = EAP.includes(base);
  const wep = WEP.includes(base);
  const hasEncryption = ENCRYPTION_MODES.includes(mode) || !m80211;
  const ppsk = ap && psk && on(o, 'ppsk');
  const mfpShown = m80211 && (ap || sta) && MFP_ENCRYPTIONS.includes(base) && hasEncryption;
  const mfpDflt = mfpDefault(base, mode, env.radioHtmode);
  const mfp = mfpShown ? str(o, 'ieee80211w') || mfpDflt : '0';
  const has11r = wifiHas(f, '11r', 'ap') || wifiHas(f, 'eap', 'ap');
  const rShown =
    m80211 &&
    ap &&
    (['wpa2', 'wpa3', 'wpa3-mixed', 'wpa3-192'].includes(base) ||
      (has11r && ['psk2', 'psk-mixed', 'sae', 'sae-mixed', 'sae-compat'].includes(base)));
  const r = rShown && on(o, 'ieee80211r');
  const apEap = ap && eap;
  const apRadius = apEap || ppsk;
  const clientEap = m80211 && sta && eap;
  const eapType = str(o, 'eap_type') || 'tls';
  const innerAuth = clientEap && ['fast', 'peap', 'ttls'].includes(eapType);
  const inner = innerAuth && str(o, 'auth') === 'EAP-TLS';
  const eapHostapd = f.hostapd?.has('eap') === true;
  const meshOk = mode === 'mesh';
  const wpsOk = f.hostapd?.has('wps') === true && f.wpasupplicant !== undefined;
  const ocvOk = wifiHas(f, 'ocv');

  const R = (active: boolean, exists = true): Rule => ({ exists, active: exists && active });
  const rules: Record<string, Rule> = {
    ssid: R(mode !== 'mesh'),
    mesh_id: R(meshOk),
    mesh_fwding: R(meshOk),
    mesh_rssi_threshold: R(meshOk),
    bssid: R(!m80211 || mode === 'sta' || mode === 'sta-wds' || mode === 'adhoc'),
    hidden: R(ap, m80211),
    wmm: R(ap, m80211),
    macfilter: R(ap, m80211),
    isolate: R(ap, m80211),
    encryption: R(hasEncryption),
    cipher: R(hasEncryption && [...EAP, 'psk', 'sae', 'psk2', 'wpa-mixed', 'psk-mixed'].includes(base)),
    key: R(hasEncryption && ((psk && !ppsk) || sae)),
    wep_slot: R(hasEncryption && wep),
    ppsk: R(ap && psk),
    auth_server: R(apRadius),
    acct_server: R(apEap),
    rsn_preauth: R(ap && ['wpa2', 'wpa3', 'wpa3-mixed'].includes(base)),
    nasid: R(apEap || r, m80211),
    eap_type: R(clientEap, m80211),
    ca_cert: R(clientEap && !on(o, 'ca_cert_usesystem'), m80211),
    eap_tls: R(clientEap && eapType === 'tls', m80211),
    auth: R(innerAuth, m80211),
    password: R(innerAuth, m80211),
    inner: R(inner, m80211),
    ca_cert2: R(inner && !on(o, 'ca_cert2_usesystem'), m80211),
    ieee80211w: R(mfpShown, m80211),
    mfp_timeouts: R(mfp === '1' || mfp === '2', m80211),
    ocv: R(mfp === '1' || mfp === '2', m80211 && ocvOk),
    wpa_disable_eapol_key_retries: R(
      ap && ['psk2', 'psk-mixed', 'sae', 'sae-mixed', 'sae-compat', 'wpa2', 'wpa3', 'wpa3-mixed'].includes(base),
      m80211,
    ),
    eht_compat: R(ap && sae, m80211),
    transition_disable: R(ap && ['sae', 'wpa3', 'wpa3-192', 'owe'].includes(base), m80211),
    wps_pushbutton: R(hasEncryption && (psk || sae) && base !== 'psk+psk2', m80211 && wpsOk),
    ieee80211r: R(rShown, m80211),
    ft: R(r, m80211),
    ft_psk_generate_local: R(r && ['psk2', 'psk-mixed'].includes(base), m80211),
    ieee80211k: R(ap, m80211 && eapHostapd),
    rrm: R(ap && on(o, 'ieee80211k'), m80211 && eapHostapd),
    wnm: R(true, m80211 && eapHostapd),
  };
  return {
    mode,
    base,
    cipher,
    rules,
    show: (k: keyof typeof rules) => rules[k]?.active === true,
    mfpDefault: mfpDflt,
    mfp,
    ehtCompatDefault: ehtCompatDefault(base, env.radioHtmode),
    eapType,
  };
}

export type IfaceState = ReturnType<typeof deriveIface>;

// Options each rule governs; cleared on save when the rule exists but does not apply, like LuCI's form does.
const GOVERNED: Record<string, string[]> = {
  ssid: ['ssid'],
  encryption: ['encryption'],
  mesh_id: ['mesh_id'],
  mesh_fwding: ['mesh_fwding'],
  mesh_rssi_threshold: ['mesh_rssi_threshold'],
  bssid: ['bssid'],
  hidden: ['hidden'],
  wmm: ['wmm'],
  macfilter: ['macfilter'],
  isolate: ['isolate'],
  ppsk: ['ppsk'],
  auth_server: [
    'auth_server',
    'auth_port',
    'auth_secret',
    'dynamic_vlan',
    'per_sta_vif',
    'vlan_naming',
    'vlan_tagged_interface',
    'vlan_bridge',
  ],
  acct_server: [
    'acct_server',
    'acct_port',
    'acct_secret',
    'radius_auth_req_attr',
    'radius_acct_req_attr',
    'dae_client',
    'dae_port',
    'dae_secret',
  ],
  rsn_preauth: ['rsn_preauth'],
  nasid: ['nasid'],
  eap_type: [
    'eap_type',
    'ca_cert_usesystem',
    'subject_match',
    'altsubject_match',
    'domain_match',
    'domain_suffix_match',
    'identity',
    'anonymous_identity',
  ],
  ca_cert: ['ca_cert'],
  eap_tls: ['client_cert', 'private_key', 'private_key_passwd'],
  auth: ['auth'],
  password: ['password'],
  inner: [
    'ca_cert2_usesystem',
    'subject_match2',
    'altsubject_match2',
    'domain_match2',
    'domain_suffix_match2',
    'client_cert2',
    'private_key2',
    'private_key2_passwd',
  ],
  ca_cert2: ['ca_cert2'],
  ieee80211w: ['ieee80211w'],
  mfp_timeouts: ['ieee80211w_max_timeout', 'ieee80211w_retry_timeout'],
  ocv: ['ocv'],
  wpa_disable_eapol_key_retries: ['wpa_disable_eapol_key_retries'],
  eht_compat: ['gcmp256', 'sae_ext_key'],
  transition_disable: ['transition_disable'],
  wps_pushbutton: ['wps_pushbutton'],
  ieee80211r: ['ieee80211r'],
  ft: [
    'mobility_domain',
    'reassociation_deadline',
    'ft_over_ds',
    'r0_key_lifetime',
    'r1_key_holder',
    'pmk_r1_push',
    'r0kh',
    'r1kh',
  ],
  ft_psk_generate_local: ['ft_psk_generate_local'],
  ieee80211k: ['ieee80211k'],
  rrm: ['rrm_neighbor_report', 'rrm_beacon_report'],
};

const isSlot = (v: string) => /^[1-4]$/.test(v);

export function finalizeIface(o: Options, env: IfaceEnv, before: Options = {}): Options {
  const s = deriveIface(o, env);
  const out: Options = { ...o, ...ifaceModeOptions(s.mode) };
  for (const [rule, keys] of Object.entries(GOVERNED)) {
    const r = s.rules[rule];
    if (r?.exists && !r.active) for (const k of keys) out[k] = '';
  }
  if (s.rules.encryption?.active) out.encryption = joinEncryption(s.base, s.rules.cipher?.active ? s.cipher : 'auto');
  const key = str(o, 'key');
  if (s.show('wep_slot')) {
    out.key = isSlot(key) ? key : '1';
    for (const k of ['key1', 'key2', 'key3', 'key4'])
      if (str(o, k) !== str(before, k) && str(o, k) !== '') out[k] = wepKeyValue(str(o, k));
  } else {
    for (const k of ['key1', 'key2', 'key3', 'key4']) out[k] = '';
    // LuCI deletes the passphrase only for enterprise modes, so toggling e.g. PPSK or OWE keeps it.
    if (s.rules.encryption?.active && EAP.includes(s.base)) out.key = '';
  }
  if (s.show('ieee80211w') && str(o, 'ieee80211w') === s.mfpDefault) out.ieee80211w = '';
  if (s.show('mesh_fwding') && str(o, 'mesh_fwding') === '') out.mesh_fwding = '1';
  if (s.show('mesh_rssi_threshold') && str(o, 'mesh_rssi_threshold') === '') out.mesh_rssi_threshold = '0';
  if (s.show('ft_psk_generate_local') && str(o, 'ft_psk_generate_local') === '') out.ft_psk_generate_local = '1';
  if (s.show('ft') && str(o, 'ft_over_ds') === '') out.ft_over_ds = '0';
  if (s.show('eap_type') && str(o, 'eap_type') === '') out.eap_type = 'tls';
  if (s.show('auth') && str(o, 'auth') === '') out.auth = authChoices(s.eapType)[0]?.[0] ?? '';
  if (str(o, 'dynamic_vlan') === '0') out.dynamic_vlan = '';
  if (s.rules.wnm?.exists && str(o, 'time_advertisement') !== '2') out.time_advertisement = '';
  return out;
}

export type IfaceTab = 'general' | 'security' | 'macfilter' | 'advanced' | 'roaming';

const TAB_OF: Record<string, IfaceTab> = {
  mesh_rssi_threshold: 'advanced',
  macaddr: 'advanced',
  ifname: 'advanced',
  dtim_period: 'advanced',
  wpa_group_rekey: 'advanced',
  max_inactivity: 'advanced',
  max_listen_interval: 'advanced',
  maclist: 'macfilter',
  mobility_domain: 'roaming',
  reassociation_deadline: 'roaming',
  r0_key_lifetime: 'roaming',
  r1_key_holder: 'roaming',
  r0kh: 'roaming',
  r1kh: 'roaming',
  ssid: 'general',
  mesh_id: 'general',
  bssid: 'general',
};

export const tabOf = (field: string): IfaceTab => TAB_OF[field] ?? 'security';

const isPort = (v: string) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 65535;
const isHost = (v: string) => isHostname(v) || isIp4(v) || isIp6(v);

export function validateIface(o: Options, env: IfaceEnv): Record<string, string> {
  const s = deriveIface(o, env);
  const v = (k: string) => str(o, k);
  const arr = (k: string) => {
    const x = o[k];
    return Array.isArray(x) ? x : x ? x.split(/\s+/) : [];
  };
  const e: Record<string, string | undefined> = {};
  const ap = isApMode(s.mode);
  if (s.show('ssid')) {
    if (ssidBytes(v('ssid')) > 32) e.ssid = 'At most 32 bytes';
    else if (v('ssid') === '' && (ap || s.mode === 'adhoc')) e.ssid = 'Enter the network name';
  }
  if (s.show('mesh_id') && v('mesh_id') === '') e.mesh_id = 'Enter the mesh ID';
  if (s.show('bssid') && v('bssid') !== '' && !isMac(v('bssid'))) e.bssid = 'Invalid MAC address';
  if (s.show('encryption') && env.mac80211) {
    const ok = cryptoSupport(env.features, s.mode, s.base);
    if (ok !== true) e.encryption = ok;
  }
  const key = isSlot(v('key')) ? '' : v('key');
  if (s.show('key')) e.key = wpaKeyError(key);
  if (s.show('wep_slot')) {
    for (const k of ['key1', 'key2', 'key3', 'key4']) if (v(k) !== '') e[k] = wepKeyError(v(k));
    const slot = isSlot(v('key')) ? v('key') : '1';
    if (v(`key${slot}`) === '') e[`key${slot}`] = 'Enter the key of the selected slot';
  }
  if (s.show('auth_server')) {
    if (v('auth_server') !== '' && !isHost(v('auth_server'))) e.auth_server = 'Invalid host';
    if (v('auth_port') !== '' && !isPort(v('auth_port'))) e.auth_port = 'Invalid port';
  }
  if (s.show('acct_server')) {
    if (v('acct_server') !== '' && !isHost(v('acct_server'))) e.acct_server = 'Invalid host';
    if (v('acct_port') !== '' && !isPort(v('acct_port'))) e.acct_port = 'Invalid port';
    if (v('dae_client') !== '' && !isHost(v('dae_client'))) e.dae_client = 'Invalid host';
    if (v('dae_port') !== '' && !isPort(v('dae_port'))) e.dae_port = 'Invalid port';
    for (const k of ['radius_auth_req_attr', 'radius_acct_req_attr'])
      if (arr(k).some((a) => !radiusAttrError(a))) e[k] = 'Use <attr_id>[:<syntax:value>]';
  }
  if (s.show('auth') && !authChoices(s.eapType).some(([a]) => a === (v('auth') || authChoices(s.eapType)[0]?.[0])))
    e.auth = 'This authentication type is not applicable to the selected EAP method';
  const caOff = 'This option cannot be used because the ca-bundle package is not installed';
  if (s.show('eap_type') && on(o, 'ca_cert_usesystem') && !env.features.cabundle) e.ca_cert_usesystem = caOff;
  if (s.show('inner') && on(o, 'ca_cert2_usesystem') && !env.features.cabundle) e.ca_cert2_usesystem = caOff;
  if (s.show('mfp_timeouts')) {
    e.ieee80211w_max_timeout = uintError(v('ieee80211w_max_timeout'));
    e.ieee80211w_retry_timeout = uintError(v('ieee80211w_retry_timeout'));
  }
  if (s.show('ocv') && v('ocv') === '2' && isStaMode(s.mode))
    e.ocv = 'Workaround mode can only be used when acting as an access point';
  if (s.show('mesh_rssi_threshold')) e.mesh_rssi_threshold = uintError(v('mesh_rssi_threshold'), -255, 1);
  if (s.show('macfilter') && v('macfilter') !== '' && arr('maclist').some((m) => !isMac(m)))
    e.maclist = 'Invalid MAC address in the list';
  if (env.mac80211) {
    const mac = v('macaddr');
    if (mac !== '' && mac !== 'random' && !isMac(mac)) e.macaddr = 'Use a MAC address or "random"';
    const ifn = v('ifname');
    if (ifn !== '' && (!/^[^:/%\s]{1,15}$/.test(ifn) || ifn === '.' || ifn === '..'))
      e.ifname = 'Use 1 to 15 characters without spaces, ":", "/" or "%"';
    e.dtim_period = uintError(v('dtim_period'), 1, 255);
    e.wpa_group_rekey = uintError(v('wpa_group_rekey'));
    e.max_inactivity = uintError(v('max_inactivity'));
    e.max_listen_interval = uintError(v('max_listen_interval'));
  }
  if (s.show('ft')) {
    if (v('mobility_domain') !== '' && !isHex(v('mobility_domain'), 4)) e.mobility_domain = 'Use 4 hexadecimal digits';
    e.reassociation_deadline = uintError(v('reassociation_deadline'), 1000, 65535);
    e.r0_key_lifetime = uintError(v('r0_key_lifetime'));
    if (v('r1_key_holder') !== '' && !isHex(v('r1_key_holder'), 12))
      e.r1_key_holder = 'Use 12 hexadecimal digits without colons';
    if (arr('r0kh').some((x) => !isR0kh(x))) e.r0kh = 'Use MAC address,NAS identifier,key (64 hexadecimal digits)';
    if (arr('r1kh').some((x) => !isR1kh(x)))
      e.r1kh = 'Use MAC address,R1KH-ID (MAC address),key (64 hexadecimal digits)';
  }
  return Object.fromEntries(Object.entries(e).filter((x): x is [string, string] => x[1] !== undefined));
}
