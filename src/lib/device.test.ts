import { afterEach, expect, test } from 'bun:test';
import { clientIdDuid, leases6, parseLeaseFile, parseLeases4, parseLeases6, stations } from './device';
import { RpcError } from './rpc';
import { MemoryStorage, realFetch, type Reply, serve } from './ubus-stub';

afterEach(() => {
  globalThis.fetch = realFetch;
});

const ubusAnswers = (reply: Reply) => {
  globalThis.sessionStorage = new MemoryStorage();
  serve(() => reply);
};

test('parses IPv4 and IPv6 entries of a dnsmasq lease file', () => {
  const text = [
    '1700000600 AA:BB:CC:DD:EE:01 192.168.1.20 nas 01:aa:bb:cc:dd:ee:01',
    '0 aa:bb:cc:dd:ee:02 192.168.1.21 * ff:00:00:03:e8:00:01:00:01:2a:3b:4c:5d:aa:bb:cc:dd:ee:02',
    'duid 00:01:00:01:2a:3b:4c:5d:00:11:22:33:44:55',
    '1700000900 1000 2001:db8::10 laptop 00:03:00:01:aa:bb:cc:dd:ee:03',
    '0 T7 2001:db8::99 * 00:03:00:01:aa:bb:cc:dd:ee:03',
    '',
  ].join('\n');
  const r = parseLeaseFile(text, 1700000000);
  expect(r.v4).toEqual([
    { expires: 1700000600, mac: 'aa:bb:cc:dd:ee:01', ip: '192.168.1.20', hostname: 'nas' },
    {
      expires: 0,
      mac: 'aa:bb:cc:dd:ee:02',
      ip: '192.168.1.21',
      hostname: '',
      iaid: '3e8',
      duid: '000100012a3b4c5daabbccddee02',
    },
  ]);
  expect(r.v6).toEqual([
    {
      hostname: 'laptop',
      duid: '00030001aabbccddee03',
      iaid: '3e8',
      addresses: ['2001:db8::10'],
      prefixes: [],
      valid: 900,
      device: '',
      odhcpd: false,
    },
    {
      hostname: '',
      duid: '00030001aabbccddee03',
      iaid: '7',
      addresses: ['2001:db8::99'],
      prefixes: [],
      valid: 0,
      device: '',
      odhcpd: false,
    },
  ]);
});

test('reads RFC 4361 client identifiers only', () => {
  expect(clientIdDuid('01:aa:bb:cc:dd:ee:ff')).toBeUndefined();
});

test('parses odhcpd leases, bare-hex MACs and prefixes', () => {
  const v4 = parseLeases4(
    { device: { 'br-lan': { leases: [{ mac: 'aabbccddee01', address: '192.168.1.5', valid: 60, hostname: 'x' }] } } },
    100,
  );
  expect(v4[0]).toMatchObject({ mac: 'aa:bb:cc:dd:ee:01', ip: '192.168.1.5', expires: 160, device: 'br-lan' });
  const v6 = parseLeases6({
    device: {
      'br-lan': {
        leases: [
          {
            duid: '0001',
            iaid: 255,
            valid: 0xffffffff,
            'accept-reconf': true,
            'ipv6-prefix': [{ address: '2001:db8:ff00::', 'prefix-length': 60 }],
          },
        ],
      },
    },
  });
  expect(v6[0]).toMatchObject({ iaid: 'ff', valid: 0, prefixes: ['2001:db8:ff00::/60'], acceptReconf: true });
});

test('no odhcpd leases when uhttpd reports the dhcp object missing', async () => {
  ubusAnswers({ error: { code: -32000, message: 'Object not found' } });
  expect(await leases6()).toEqual([]);
});

test('other odhcpd errors still surface', async () => {
  ubusAnswers({ result: [6] });
  const e = await leases6().catch((err: unknown) => err);
  expect(e).toBeInstanceOf(RpcError);
  expect(e).toHaveProperty('code', 6);
});

test('no stations when uhttpd reports the iwinfo object missing', async () => {
  ubusAnswers({ error: { code: -32000, message: 'Object not found' } });
  expect(await stations()).toEqual([]);
});
