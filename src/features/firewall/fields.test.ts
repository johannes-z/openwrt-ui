import { expect, test } from 'bun:test';
import {
  hasIcmp,
  hasPorts,
  isDate,
  isDscp,
  isLimit,
  isMark,
  isMatchAddr,
  isMatchMac,
  isPortList,
  isProto,
  isTime,
  lookupProto,
  normFamily,
  protoValues,
  zoneNameError,
} from './fields';

test('looks up protocols by name or number like LuCI', () => {
  expect(lookupProto('47')).toEqual({ name: 'gre', num: 47, label: 'GRE' });
  expect(lookupProto('0x11')?.name).toBe('udp');
  expect(lookupProto('ipv6-icmp')).toEqual({ name: 'ipv6-icmp', num: 58, label: 'IPv6-ICMP' });
  expect(lookupProto('253')).toEqual({ name: '253', num: 253, label: '253' });
  expect(lookupProto('256')).toBeUndefined();
  expect(isProto('bogus')).toBe(false);
  expect(isProto('all')).toBe(true);
  expect(protoValues([])).toEqual(['tcp', 'udp']);
  expect(protoValues(['tcpudp', 'icmp'])).toEqual(['tcp', 'udp', 'icmp']);
  expect(protoValues(['tcp', 'any'])).toEqual(['all']);
  expect(hasIcmp(['58'])).toBe(true);
  expect(hasPorts(['6'])).toBe(true);
  expect(hasPorts(['0x11'])).toBe(true);
  expect(hasPorts(['icmp', 'gre'])).toBe(false);
});

test('validates negatable port lists', () => {
  expect(isPortList('22 80 !443 1000-2000', { list: true, neg: true })).toBe(true);
  expect(isPortList('22 80', { neg: true })).toBe(false);
  expect(isPortList('!8080', {})).toBe(false);
  expect(isPortList('2000-1000', { list: true })).toBe(false);
  expect(isPortList('65536', { list: true })).toBe(false);
});

test('validates addresses, ranges and MACs per firewall version', () => {
  expect(isMatchAddr('!192.168.1.0/24', true)).toBe(true);
  expect(isMatchAddr('192.168.1.10-192.168.1.20', true)).toBe(true);
  expect(isMatchAddr('192.168.1.20-192.168.1.10', true)).toBe(false);
  expect(isMatchAddr('192.168.1.10-192.168.1.20', false)).toBe(false);
  expect(isMatchAddr('2001:db8::/64', true)).toBe(true);
  expect(isMatchAddr('2001:db8::/64', false)).toBe(false);
  expect(isMatchAddr('2001:db8::1', true, 4)).toBe(false);
  expect(isMatchAddr('10.0.0.0/255.0.0.0', false)).toBe(true);
  expect(isMatchAddr('10.0.0.0/-8', true)).toBe(true);
  expect(isMatchMac('aa:bb:cc:00:00:01-aa:bb:cc:00:00:ff', true)).toBe(true);
  expect(isMatchMac('aa:bb:cc:00:00:01-aa:bb:cc:00:00:ff', false)).toBe(false);
  expect(isMatchMac('!aa:bb:cc:00:00:01', false)).toBe(true);
});

test('validates marks, DSCP, limits, times and dates', () => {
  expect(isMark('0xff/0xff', false)).toBe(true);
  expect(isMark('!0x10', true)).toBe(true);
  expect(isMark('!0x10', false)).toBe(false);
  expect(isMark('4294967296', false)).toBe(false);
  expect(isDscp('AF41', false)).toBe(true);
  expect(isDscp('0x40', false)).toBe(false);
  expect(isDscp('!EF', true)).toBe(true);
  expect(isLimit('10/sec')).toBe(true);
  expect(isLimit('!3/hour')).toBe(true);
  expect(isLimit('0/second')).toBe(false);
  expect(isLimit('5/fortnight')).toBe(false);
  expect(isTime('23:59:59')).toBe(true);
  expect(isTime('24:00:00')).toBe(false);
  expect(isTime('08:00')).toBe(false);
  expect(isDate('2024-02-29')).toBe(true);
  expect(isDate('2023-02-29')).toBe(false);
  expect(isDate('2014-01-01')).toBe(false);
});

test('limits zone names to 11 characters on firewall3 only', () => {
  expect(zoneNameError('iot_devices_2', true)).toBeUndefined();
  expect(zoneNameError('iot_devices_2', false)).toBe('firewall3 allows at most 11 characters');
  expect(zoneNameError('1lan', true)).toBeDefined();
  expect(zoneNameError('a', true)).toBeDefined();
  expect(normFamily('inet')).toBe('ipv4');
  expect(normFamily('*')).toBe('any');
  expect(normFamily('ipv6')).toBe('ipv6');
});
