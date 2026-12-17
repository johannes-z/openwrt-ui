import { expect, test } from 'bun:test';
import {
  addressList,
  dnsName,
  duidIaid,
  hostid,
  leasetime,
  macWildcard,
  notReservedTag,
  parseDuidIaid,
  port,
  range,
  relayError,
  serverSpec,
  wildcardName,
} from './validate';

const ok = (e: string | undefined) => e === undefined;

test('accepts dnsmasq server specs like LuCI', () => {
  for (const v of [
    '1.1.1.1',
    '/example.org/10.1.2.3',
    '/*.example.org/10.1.2.3#5353',
    '/a.lan/b.lan/',
    '//1.1.1.1',
    '/#/',
    '2001:db8::1%eth0#53@2001:db8::2@wan#1053',
    '10.0.0.1@192.168.1.1',
  ])
    expect([v, ok(serverSpec(v))]).toEqual([v, true]);
  for (const v of ['example', '1.1.1.1#70000', '10.0.0.1@2001:db8::1', '/bad_label-/1.1.1.1', '300.1.1.1'])
    expect([v, ok(serverSpec(v))]).toEqual([v, false]);
});

test('validates names and address lists', () => {
  expect(ok(dnsName('_sip._tcp.example.com.'))).toBe(true);
  expect(ok(dnsName('a..b'))).toBe(false);
  expect(ok(dnsName('123'))).toBe(true);
  expect(ok(dnsName('1.2.3.4'))).toBe(false);
  expect(ok(wildcardName('*.example.com'))).toBe(true);
  expect(ok(addressList('/a.example/b.example/'))).toBe(true);
  expect(ok(addressList('/a.example/-bad/'))).toBe(false);
});

test('validates DUID%IAID like LuCI', () => {
  const duid = '000100012a3b4c5d001122334455';
  expect(parseDuidIaid(`${duid.toUpperCase()}%3E8`)).toEqual({ duid, iaid: '3e8' });
  expect(parseDuidIaid(duid)).toEqual({ duid, iaid: undefined });
  expect(ok(duidIaid('0001'))).toBe(false);
  expect(ok(duidIaid(`${duid}%123456789`))).toBe(false);
  expect(ok(duidIaid(`${duid}0`))).toBe(false);
});

test('validates host options', () => {
  expect(ok(macWildcard('00:11:22:*:*:*'))).toBe(true);
  expect(ok(macWildcard('00:11:22:33:44'))).toBe(false);
  expect(ok(hostid('0a10'))).toBe(true);
  expect(ok(hostid('a10'))).toBe(false);
  expect(ok(hostid('00112233445566778'))).toBe(false);
  expect(['12h', '30', 'infinite', 'deprecated'].every((v) => ok(leasetime(v)))).toBe(true);
  expect(ok(leasetime('12 hours'))).toBe(false);
  expect(ok(notReservedTag('!known'))).toBe(false);
  expect(ok(notReservedTag('pxe'))).toBe(true);
});

test('validates numbers', () => {
  expect(ok(port('65535'))).toBe(true);
  expect(ok(port('65536'))).toBe(false);
  expect(ok(range(0, 10000)('10001'))).toBe(false);
});

test('requires matching relay address families', () => {
  expect(relayError('192.168.1.1', '10.0.0.1#535')).toBeUndefined();
  expect(relayError('192.168.1.1', '2001:db8::1')).toContain('families');
  expect(relayError('192.168.1.1', '10.0.0.1#x')).toBe('Expected port number');
  expect(relayError('', '10.0.0.1')).toContain('must be specified');
});
