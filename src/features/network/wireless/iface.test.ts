import { describe, expect, test } from 'bun:test';
import { parseFeatures, type WifiFeature } from '../../../lib/features';
import { deriveIface, finalizeIface, type IfaceEnv, validateIface } from './iface';

const env = (feats: WifiFeature[], extra: Partial<IfaceEnv> = {}): IfaceEnv => ({
  features: parseFeatures({ hostapd: feats, wpasupplicant: feats, cabundle: true }),
  mac80211: true,
  radioHtmode: 'HE80',
  ...extra,
});
const basic = env(['11ac', '11r', 'acs', 'ocv', 'owe', 'sae']);
const full = env(['11ac', '11ax', '11r', 'acs', 'eap', 'mesh', 'ocv', 'owe', 'sae', 'suiteb192', 'wps']);

describe('deriveIface', () => {
  test('shows AP RADIUS options only for enterprise or PPSK access points', () => {
    expect(deriveIface({ mode: 'ap', encryption: 'wpa2' }, full).show('auth_server')).toBe(true);
    expect(deriveIface({ mode: 'ap', encryption: 'psk2' }, full).show('auth_server')).toBe(false);
    expect(deriveIface({ mode: 'ap', encryption: 'psk2', ppsk: '1' }, full).show('auth_server')).toBe(true);
    expect(deriveIface({ mode: 'ap', encryption: 'psk2', ppsk: '1' }, full).show('key')).toBe(false);
    expect(deriveIface({ mode: 'sta', encryption: 'wpa2' }, full).show('eap_type')).toBe(true);
  });

  test('gates 802.11r for PSK/SAE on hostapd 11r or EAP support, and 11k/v on EAP', () => {
    expect(deriveIface({ mode: 'ap', encryption: 'sae' }, basic).show('ieee80211r')).toBe(true);
    expect(deriveIface({ mode: 'ap', encryption: 'sae' }, env(['sae'])).show('ieee80211r')).toBe(false);
    expect(deriveIface({ mode: 'ap', encryption: 'sae' }, basic).rules.ieee80211k?.exists).toBe(false);
    expect(deriveIface({ mode: 'ap', encryption: 'sae' }, full).show('ieee80211k')).toBe(true);
  });

  test('802.11w timeouts and OCV follow the effective protection level', () => {
    const s = deriveIface({ mode: 'ap', encryption: 'sae' }, basic);
    expect(s.mfp).toBe('2');
    expect(s.show('ocv')).toBe(true);
    expect(deriveIface({ mode: 'ap', encryption: 'psk2' }, basic).show('mfp_timeouts')).toBe(false);
    expect(deriveIface({ mode: 'adhoc', encryption: 'psk2' }, basic).show('ieee80211w')).toBe(false);
  });
});

describe('finalizeIface', () => {
  test('folds WDS and cipher into mode/encryption and drops options that no longer apply', () => {
    const out = finalizeIface(
      {
        mode: 'ap-wds',
        encryption: 'psk2+ccmp',
        key: 'secret123',
        auth_server: '10.0.0.1',
        ieee80211w: '0',
        key1: 's:abcde',
        bssid: '02:00:00:00:00:01',
      },
      full,
    );
    expect(out.mode).toBe('ap');
    expect(out.wds).toBe('1');
    expect(out.encryption).toBe('psk2+ccmp');
    expect(out.auth_server).toBe('');
    expect(out.key1).toBe('');
    expect(out.bssid).toBe('');
    expect(out.ieee80211w).toBe('');
    expect(out.key).toBe('secret123');
  });

  test('NAS ID is only managed on mac80211 radios', () => {
    expect(deriveIface({ mode: 'ap', encryption: 'wpa2' }, { ...full, mac80211: false }).rules.nasid?.exists).toBe(
      false,
    );
  });

  test('keeps options of features this system lacks untouched', () => {
    const out = finalizeIface(
      { mode: 'ap', encryption: 'psk2', key: 'secret123', bss_transition: '1', ieee80211k: '1' },
      basic,
    );
    expect(out.ieee80211k).toBe('1');
    expect(out.bss_transition).toBe('1');
  });

  test('removes the key for enterprise and stores WEP slots and ASCII keys', () => {
    expect(finalizeIface({ mode: 'sta', encryption: 'wpa2', key: 'old-passphrase' }, full).key).toBe('');
    expect(finalizeIface({ mode: 'ap', encryption: 'psk2', ppsk: '1', key: 'kept-passphrase' }, full).key).toBe(
      'kept-passphrase',
    );
    expect(finalizeIface({ mode: 'ap', encryption: 'owe', key: 'kept-passphrase' }, full).key).toBe('kept-passphrase');
    const wep = finalizeIface({ mode: 'adhoc', encryption: 'wep-open', key: 'old-passphrase', key2: 'abcde' }, full);
    expect(wep.key).toBe('1');
    expect(wep.key2).toBe('s:abcde');
  });

  test('writes the values LuCI always writes', () => {
    const mesh = finalizeIface({ mode: 'mesh', mesh_id: 'm', encryption: 'sae', key: 'secret123' }, full);
    expect(mesh.mesh_fwding).toBe('1');
    expect(mesh.mesh_rssi_threshold).toBe('0');
    const ft = finalizeIface({ mode: 'ap', encryption: 'psk2', key: 'secret123', ieee80211r: '1' }, full);
    expect(ft.ft_psk_generate_local).toBe('1');
    expect(ft.ft_over_ds).toBe('0');
    const eap = finalizeIface({ mode: 'sta', encryption: 'wpa2', eap_type: 'peap' }, full);
    expect(eap.auth).toBe('MSCHAPV2');
  });
});

describe('validateIface', () => {
  test('checks keys, encryption support and enterprise fields', () => {
    expect(validateIface({ mode: 'ap', ssid: 'x', encryption: 'psk2', key: 'short' }, basic).key).toBeDefined();
    expect(
      validateIface({ mode: 'ap', ssid: 'x', encryption: 'psk2', key: 'a'.repeat(64) }, basic).key,
    ).toBeUndefined();
    expect(validateIface({ mode: 'ap', ssid: 'x', encryption: 'wpa2' }, basic).encryption).toContain('EAP');
    expect(
      validateIface({ mode: 'sta', ssid: 'x', encryption: 'wpa2', eap_type: 'peap', auth: 'PAP' }, full).auth,
    ).toBeDefined();
    expect(
      validateIface({ mode: 'sta', ssid: 'x', encryption: 'sae', key: 'secret123', ieee80211w: '2', ocv: '2' }, basic)
        .ocv,
    ).toBeDefined();
    expect(validateIface({ mode: 'ap', ssid: 'é'.repeat(17), encryption: 'none' }, basic).ssid).toBeDefined();
  });
});
