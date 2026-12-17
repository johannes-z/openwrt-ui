import { describe, expect, test } from 'bun:test';
import { parseBuildOptions, parseFeatures, wifiHas } from './features';

describe('parseBuildOptions', () => {
  test('keeps enabled options in lower case and drops "no-" ones', () => {
    expect([...(parseBuildOptions('IPv6 GNU-getopt no-DNSSEC DHCPv6 nftset') ?? [])]).toEqual([
      'ipv6',
      'gnu-getopt',
      'dhcpv6',
      'nftset',
    ]);
  });

  test('distinguishes an absent daemon from one without options', () => {
    expect(parseBuildOptions(undefined)).toBeUndefined();
    expect(parseBuildOptions('')?.size).toBe(0);
  });
});

describe('parseFeatures', () => {
  test('defaults missing flags to false and keeps absent daemons undefined', () => {
    const f = parseFeatures({ firewall4: true, hostapd: ['sae', '11r'] });
    expect(f.firewall4).toBe(true);
    expect(f.swconfig).toBe(false);
    expect(f.wpasupplicant).toBeUndefined();
    expect(f.dnsmasq).toBeUndefined();
  });
});

describe('wifiHas', () => {
  const f = parseFeatures({ hostapd: ['sae', 'wps'], wpasupplicant: ['sae', 'eap'] });

  test('checks hostapd for access points and wpa_supplicant for clients', () => {
    expect(wifiHas(f, 'wps', 'ap')).toBe(true);
    expect(wifiHas(f, 'wps', 'sta')).toBe(false);
    expect(wifiHas(f, 'eap', 'sta')).toBe(true);
  });

  test('accepts either daemon when the mode does not matter', () => {
    expect(wifiHas(f, 'eap')).toBe(true);
    expect(wifiHas(f, 'mesh')).toBe(false);
  });
});
