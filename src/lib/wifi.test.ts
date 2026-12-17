import { describe, expect, test } from 'bun:test';
import { isUbusMissing, RpcError } from './rpc';
import { formatEncryption, formatWifiRate, isAssociated, signalTitle } from './wifi';

describe('formatWifiRate', () => {
  test('describes HE rates', () => {
    expect(formatWifiRate({ rate: 1200900, mhz: 80, he: true, mcs: 11, nss: 2, he_gi: 0 })).toBe(
      '1200.9 Mbit/s, 80 MHz, Wi-Fi 6, HE-MCS 11, HE-NSS 2',
    );
  });

  test('describes HT rates with short guard interval and legacy rates', () => {
    expect(formatWifiRate({ rate: 144400, mhz: 20, ht: true, mcs: 15, short_gi: true })).toBe(
      '144.4 Mbit/s, 20 MHz, Wi-Fi 4, MCS 15, Short GI',
    );
    expect(formatWifiRate({ rate: 54000 })).toBe('54 Mbit/s');
  });
});

describe('formatEncryption', () => {
  test('formats iwinfo encryption like LuCI', () => {
    expect(formatEncryption(undefined)).toBe('-');
    expect(formatEncryption({ enabled: false })).toBe('None');
    expect(formatEncryption({ enabled: true, wpa: [2, 3], authentication: ['psk', 'sae'], ciphers: ['ccmp'] })).toBe(
      'mixed WPA2/WPA3 PSK, SAE (CCMP)',
    );
    expect(formatEncryption({ enabled: true, wpa: [2], authentication: ['psk'], ciphers: ['ccmp'] })).toBe(
      'WPA2 PSK (CCMP)',
    );
    expect(formatEncryption({ enabled: true, wep: ['open'], ciphers: ['wep-40'] })).toBe('WEP Open System (WEP-40)');
  });
});

test('signal title and association', () => {
  expect(signalTitle(-60, -92)).toBe('Signal -60 dBm / Noise -92 dBm / SNR 32 dB');
  expect(signalTitle(-60)).toBe('Signal -60 dBm');
  expect(isAssociated({ bssid: '00:00:00:00:00:00', channel: 1 })).toBe(false);
  expect(isAssociated({ bssid: '02:00:00:00:00:01', channel: 1 })).toBe(true);
});

test('a missing ubus object or method counts as absent, other failures do not', () => {
  expect(isUbusMissing(new RpcError(-32000, 'Object not found', 'hostapd.x.get_clients'))).toBe(true);
  expect(isUbusMissing(new RpcError(4, 'Not found', 'iwinfo.info'))).toBe(true);
  expect(isUbusMissing(new RpcError(3, 'Method not found', 'hostapd.x.wps_status'))).toBe(true);
  expect(isUbusMissing(new RpcError(6, 'Permission denied', 'hostapd.x.wps_status'))).toBe(false);
  expect(isUbusMissing(new Error('network'))).toBe(false);
});
