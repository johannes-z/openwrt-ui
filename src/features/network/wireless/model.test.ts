import { describe, expect, test } from 'bun:test';
import { parseFeatures, type WifiFeature } from '../../../lib/features';
import type { Freq } from './types';
import {
  bandOptions,
  channelOptions,
  cryptoModes,
  cryptoSupport,
  defaultEncryption,
  freqFromOptions,
  freqToOptions,
  ifaceMode,
  ifaceModeOptions,
  isR0kh,
  isR1kh,
  joinEncryption,
  joinEncryptionOf,
  joinHtmode,
  mfpDefault,
  modeOptions,
  nextWifinet,
  normalizeFreq,
  occupancy,
  parseEncryption,
  type RadioCaps,
  wepKeyError,
  wepKeyValue,
  wifiQrText,
  widthOptions,
  wpaKeyError,
} from './model';

const feat = (hostapd: WifiFeature[], sta: WifiFeature[] = hostapd) => parseFeatures({ hostapd, wpasupplicant: sta });

const f2 = (ch: number, flags: string[] = []): Freq => ({
  band: 2,
  channel: ch,
  mhz: 2407 + ch * 5,
  restricted: flags.length > 0,
  flags,
});
const f5 = (ch: number, flags: string[] = []): Freq => ({
  band: 5,
  channel: ch,
  mhz: 5000 + ch * 5,
  restricted: flags.length > 0,
  flags,
  no_outdoor: ch <= 64,
});

// Archer C7 v2: ath9k 2.4 GHz b/g/n HT40, ath10k 5 GHz a/n/ac VHT80; wpad-basic without 11ax.
const c7basic = feat(['11ac', '11r', 'acs', 'ocv', 'owe', 'sae']);
const c7_24: RadioCaps = {
  hwmodes: ['b', 'g', 'n'],
  htmodes: ['HT20', 'HT40'],
  freqs: [1, 6, 11, 13].map((c) => f2(c)),
  features: c7basic,
};
const c7_5: RadioCaps = {
  hwmodes: ['a', 'n', 'ac'],
  htmodes: ['HT20', 'HT40', 'VHT20', 'VHT40', 'VHT80'],
  freqs: [f5(36), f5(52, ['radar']), f5(149, ['no_ir', 'disabled'])],
  features: c7basic,
};
const flintFull = feat(['11ac', '11ax', '11r', 'acs', 'eap', 'owe', 'sae', 'suiteb192', 'wps', 'mesh']);
const flint_5: RadioCaps = {
  hwmodes: ['a', 'n', 'ac', 'ax'],
  htmodes: ['HT20', 'HT40', 'VHT20', 'VHT40', 'VHT80', 'VHT160', 'HE20', 'HE40', 'HE80', 'HE160'],
  freqs: [f5(36), f5(100, ['radar'])],
  features: flintFull,
};

describe('operating frequency', () => {
  test('offers only modes and widths the hardware and hostapd support', () => {
    expect(modeOptions(c7_24).map(([m]) => m)).toEqual(['', 'n']);
    expect(modeOptions(c7_5).map(([m]) => m)).toEqual(['', 'n', 'ac']);
    expect(modeOptions(flint_5).map(([m]) => m)).toEqual(['', 'n', 'ac', 'ax']);
    expect(modeOptions({ ...flint_5, features: c7basic }).map(([m]) => m)).toEqual(['', 'n', 'ac']);
    expect(widthOptions(c7_5, 'ac').map(([w]) => w)).toEqual(['VHT20', 'VHT40', 'VHT80']);
    expect(widthOptions(flint_5, 'ax').map(([w]) => w)).toEqual(['HE20', 'HE40', 'HE80', 'HE160']);
    expect(widthOptions(c7_24, '')).toEqual([['', '-']]);
  });

  test('lists channels from freqlist, hides no-IR channels and adds auto only with ACS', () => {
    expect(channelOptions(c7_5, '5g').map((c) => c.value)).toEqual(['auto', '36', '52']);
    expect(channelOptions(c7_5, '5g')[1]?.noOutdoor).toBe(true);
    expect(channelOptions({ ...c7_24, features: feat([]) }, '2g').map((c) => c.value)).toEqual(['1', '6', '11', '13']);
    expect(bandOptions(c7_24, 'n').map(([b]) => b)).toEqual(['2g']);
    expect(bandOptions(c7_5, 'ac').map(([b]) => b)).toEqual(['5g']);
  });

  test('reads legacy hwmode configs and writes them back in the same style', () => {
    const old = { hwmode: '11a', htmode: 'VHT80', channel: '36' };
    const v = freqFromOptions(old);
    expect(v).toEqual({ mode: 'ac', band: '5g', channel: '36', width: 'VHT80' });
    expect(freqToOptions(old, { ...v, mode: '', width: '' })).toEqual({ htmode: '', channel: '36', hwmode: '11a' });
    expect(freqToOptions({ band: '2g' }, { mode: 'n', band: '2g', channel: '6', width: 'HT40' })).toEqual({
      htmode: 'HT40',
      channel: '6',
      band: '2g',
    });
  });

  test('keeps a width of the same size when the mode changes', () => {
    const v = normalizeFreq(flint_5, { mode: 'ac', band: '5g', channel: '36', width: 'HE80' });
    expect(v.width).toBe('VHT80');
    expect(normalizeFreq(c7_5, { mode: 'ac', band: '5g', channel: '149', width: 'VHT160' })).toEqual({
      mode: 'ac',
      band: '5g',
      channel: 'auto',
      width: 'VHT80',
    });
  });
});

describe('interface mode', () => {
  test('maps WDS variants to mode + wds', () => {
    expect(ifaceMode({ mode: 'ap', wds: '1' })).toBe('ap-wds');
    expect(ifaceMode({ mode: 'sta', wds: '1' })).toBe('sta-wds');
    expect(ifaceMode({})).toBe('ap');
    expect(ifaceModeOptions('sta-wds')).toEqual({ mode: 'sta', wds: '1' });
    expect(ifaceModeOptions('adhoc')).toEqual({ mode: 'adhoc', wds: '' });
  });
});

describe('encryption', () => {
  test('splits and joins the cipher suffix, normalising legacy names', () => {
    expect(parseEncryption('psk2+aes')).toEqual({ base: 'psk2', cipher: 'ccmp' });
    expect(parseEncryption('psk-mixed+tkip+aes')).toEqual({ base: 'psk-mixed', cipher: 'tkip+ccmp' });
    expect(parseEncryption('wep')).toEqual({ base: 'wep-open', cipher: 'auto' });
    expect(parseEncryption('psk+psk2')).toEqual({ base: 'psk+psk2', cipher: 'auto' });
    expect(joinEncryption('psk2', 'gcmp256')).toBe('psk2+gcmp256');
    expect(joinEncryption('psk2', 'auto')).toBe('psk2');
    expect(joinEncryption('sae-mixed', 'ccmp')).toBe('sae-mixed');
  });

  test('offers modes by installed daemon features and band', () => {
    const basic = cryptoModes({ mac80211: true, is6g: false, features: c7basic }).map(([v]) => v);
    expect(basic).toEqual(['psk2', 'sae', 'sae-mixed', 'sae-compat', 'psk-mixed', 'psk', 'owe', 'none']);
    const full = cryptoModes({ mac80211: true, is6g: false, features: flintFull }).map(([v]) => v);
    expect(full).toContain('wpa3-192');
    expect(full).toContain('wpa2');
    const six = cryptoModes({ mac80211: true, is6g: true, features: flintFull }).map(([v]) => v);
    expect(six).toEqual(['wpa3-192', 'wpa3', 'sae', 'owe']);
  });

  test('checks the mode can use the encryption', () => {
    expect(cryptoSupport(c7basic, 'mesh', 'sae')).toBe(true);
    expect(cryptoSupport(c7basic, 'mesh', 'psk2')).toContain('incompatible');
    expect(cryptoSupport(c7basic, 'ap', 'wpa2')).toBe('Requires hostapd with EAP support');
    expect(cryptoSupport(c7basic, 'sta', 'sae-compat')).toContain('incompatible');
    expect(cryptoSupport(c7basic, 'adhoc', 'wep-open')).toBe(true);
  });

  test('802.11w default follows the wifi-scripts', () => {
    expect(mfpDefault('sae', 'ap', 'HE80')).toBe('2');
    expect(mfpDefault('sae-mixed', 'sta', 'HE80')).toBe('1');
    expect(mfpDefault('psk2', 'ap', 'HE80')).toBe('0');
    expect(mfpDefault('psk2', 'ap', 'EHT160')).toBe('1');
    expect(mfpDefault('psk2', 'sta', 'EHT160')).toBe('0');
  });

  test('validates WPA and WEP keys like LuCI', () => {
    expect(wpaKeyError('short')).toBeDefined();
    expect(wpaKeyError('12345678')).toBeUndefined();
    expect(wpaKeyError('a'.repeat(64))).toBeUndefined();
    expect(wpaKeyError('g'.repeat(64))).toBeDefined();
    expect(wepKeyError('abcde')).toBeUndefined();
    expect(wepKeyError('s:abcde')).toBeUndefined();
    expect(wepKeyError('0123456789')).toBeUndefined();
    expect(wepKeyError('012345678z')).toBeDefined();
    expect(wepKeyValue('abcde')).toBe('s:abcde');
    expect(wepKeyValue('s:abcde')).toBe('s:abcde');
    expect(wepKeyValue('0123456789')).toBe('0123456789');
  });

  test('validates 802.11r key holder entries', () => {
    const key = 'a'.repeat(64);
    expect(isR0kh(`02:00:00:00:00:01,ap1.example,${key}`)).toBe(true);
    expect(isR0kh(`ff:ff:ff:ff:ff:ff,*,${key}`)).toBe(true);
    expect(isR0kh('02:00:00:00:00:01,ap1')).toBe(false);
    expect(isR1kh(`02:00:00:00:00:01,02:00:00:00:00:01,${key}`)).toBe(true);
    expect(isR1kh(`02:00:00:00:00:01,ap1,${key}`)).toBe(false);
  });
});

describe('Wi-Fi QR code', () => {
  test('builds the Wi-Fi QR text like LuCI: raw SSID, password escaped outside the printable set', () => {
    expect(wifiQrText('Home', 'sae', 'pa;ss%20é', false)).toBe('WIFI:T:WPA;R:0;S:Home;P:pa%3Bss%20%C3%A9;;');
    expect(wifiQrText('Café', 'owe', '', true)).toBe('WIFI:R:3;S:Café;H:true;;');
    expect(wifiQrText('Net', 'psk2', '12345678', false)).toBe('WIFI:T:WPA;S:Net;P:12345678;;');
  });
});

describe('joining a scanned network', () => {
  test('derives width from the neighbour, keeping HE/EHT on the same band', () => {
    const vht = { bssid: 'x', channel: 36, signal: -60, band: 5, vht_operation: { channel_width: 80 } };
    expect(joinHtmode(vht, c7_5.htmodes, { htmode: 'HT20', band: '5g' })).toBe('VHT80');
    expect(joinHtmode(vht, flint_5.htmodes, { htmode: 'HE80', band: '5g' })).toBe('HE80');
    const ht = { bssid: 'x', channel: 1, signal: -60, ht_operation: { secondary_channel_offset: 'no secondary' } };
    expect(joinHtmode(ht, c7_24.htmodes, { htmode: '', band: '2g' })).toBe('HT20');
    expect(joinHtmode({ bssid: 'x', channel: 1, signal: -60 }, c7_24.htmodes, { htmode: 'HT40', band: '2g' })).toBe('');
    const vht8080 = { ...vht, vht_operation: { channel_width: 8080 } };
    expect(joinHtmode(vht8080, c7_5.htmodes, { htmode: 'VHT40', band: '5g' })).toBe('VHT40');
  });

  test('derives encryption from the scan result', () => {
    expect(joinEncryptionOf({ enabled: true, wpa: [2, 3], authentication: ['psk', 'sae'] })).toEqual({
      encryption: 'sae',
      kind: 'wpa',
    });
    expect(joinEncryptionOf({ enabled: true, wpa: [1, 2], authentication: ['psk'] }).encryption).toBe('psk2');
    expect(joinEncryptionOf({ enabled: true, wep: ['open'] }).kind).toBe('wep');
    expect(joinEncryptionOf({ enabled: false }).encryption).toBe('none');
    expect(nextWifinet(['wifinet2', 'wifinet3'], 2)).toBe('wifinet4');
  });
});

describe('channel occupancy', () => {
  test('derives width and centre from HT/VHT/HE operation', () => {
    expect(occupancy({ bssid: 'x', channel: 6, signal: -50 })).toEqual({ centers: [6], span: 2, width: '20 MHz' });
    expect(
      occupancy({ bssid: 'x', channel: 1, signal: -50, ht_operation: { secondary_channel_offset: 'above' } }),
    ).toEqual({ centers: [3], span: 4, width: '40 MHz' });
    expect(
      occupancy({
        bssid: 'x',
        channel: 36,
        signal: -50,
        ht_operation: { secondary_channel_offset: 'above' },
        vht_operation: { channel_width: 80, center_freq_1: 42, center_freq_2: 50 },
      }),
    ).toEqual({ centers: [50], span: 16, width: '160 MHz' });
    expect(
      occupancy({
        bssid: 'x',
        channel: 100,
        signal: -50,
        he_operation: { channel_width: 160, center_freq_1: 106, center_freq_2: 114 },
      }),
    ).toEqual({ centers: [114], span: 16, width: '160 MHz' });
  });
});

describe('defaultEncryption', () => {
  test('picks a secure mode the band and daemons allow', () => {
    const offered = (f: ReturnType<typeof feat>, is6g = false) => cryptoModes({ mac80211: true, is6g, features: f });
    expect(defaultEncryption(offered(c7basic), c7basic)).toBe('sae-mixed');
    expect(defaultEncryption(offered(flintFull, true), flintFull)).toBe('sae');
    const noSae = feat(['11ac']);
    expect(defaultEncryption(offered(noSae), noSae)).toBe('psk2');
    expect(defaultEncryption(offered(parseFeatures({})), parseFeatures({}))).toBe('none');
  });
});
