import { expect, test } from 'bun:test';
import {
  inSubnet,
  intToIp4,
  ip4ToInt,
  ip6Bytes,
  isIp6,
  isPortRange,
  maskToPrefix,
  parseCidr4,
  prefixToMask,
  subnet,
} from './net';

test('converts between dotted IPv4 and integers', () => {
  expect(ip4ToInt('192.168.1.1')).toBe(3232235777);
  expect(intToIp4(3232235777)).toBe('192.168.1.1');
  expect(ip4ToInt('256.1.1.1')).toBeUndefined();
  expect(ip4ToInt('1.2.3')).toBeUndefined();
});

test('converts netmasks and prefixes', () => {
  expect(maskToPrefix('255.255.255.0')).toBe(24);
  expect(maskToPrefix('255.255.255.255')).toBe(32);
  expect(maskToPrefix('255.0.255.0')).toBeUndefined();
  expect(prefixToMask(20)).toBe('255.255.240.0');
  expect(prefixToMask(0)).toBe('0.0.0.0');
});

test('parses CIDR and computes subnet membership', () => {
  expect(parseCidr4('10.1.2.3/16')).toEqual({ ip: '10.1.2.3', prefix: 16 });
  expect(parseCidr4('10.1.2.3/33')).toBeUndefined();
  const net = subnet('192.168.1.1', 24);
  expect(net && intToIp4(net.network)).toBe('192.168.1.0');
  expect(net && inSubnet('192.168.1.254', net)).toBe(true);
  expect(net && inSubnet('192.168.2.1', net)).toBe(false);
});

test('validates ports and ranges', () => {
  expect(isPortRange('443')).toBe(true);
  expect(isPortRange('5000-5010')).toBe(true);
  expect(isPortRange('5010-5000')).toBe(false);
  expect(isPortRange('70000')).toBe(false);
});

test('expands IPv6 addresses', () => {
  expect(ip6Bytes('::')).toEqual(Array<number>(16).fill(0));
  expect(ip6Bytes('1:2:3:4:5:6:7:8')?.length).toBe(16);
  expect(ip6Bytes('1::2::3')).toBeUndefined();
  expect(ip6Bytes('1:2:3:4:5:6:7')).toBeUndefined();
  expect(ip6Bytes('::ffff:192.0.2.1')?.slice(10)).toEqual([255, 255, 192, 0, 2, 1]);
});

test('validates IPv6 addresses strictly', () => {
  expect(['::1', '2001:db8::1', 'fe80::1:2:3:4', '::ffff:192.0.2.1'].every(isIp6)).toBe(true);
  expect(['1.2.3.4', ':::', '2001:db8::1::2', '12345::', 'fe80::g'].some(isIp6)).toBe(false);
});
