import { expect, test } from 'bun:test';
import { buildPeerConfig, hostRoutes, parseWgConfig } from './wgconfig';

const PRIV = 'YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=';
const PUB = 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=';

test('parses a provider configuration with repeated list directives', () => {
  const conf = parseWgConfig(`
# exported by provider
[Interface]
PrivateKey = ${PRIV}
Address = 10.2.0.2/32
Address = fd00::2/128
DNS = 10.2.0.1, fd00::1
ListenPort = 51820

[Peer]
PublicKey = ${PUB}
AllowedIPs = 0.0.0.0/0
AllowedIPs = ::/0
Endpoint = [2001:db8::1]:51820
PersistentKeepalive = 25
`);
  expect(conf).toEqual({
    privateKey: PRIV,
    listenPort: '51820',
    addresses: ['10.2.0.2/32', 'fd00::2/128'],
    dns: ['10.2.0.1', 'fd00::1'],
    peers: [
      {
        publicKey: PUB,
        presharedKey: undefined,
        allowedIps: ['0.0.0.0/0', '::/0'],
        endpoint: { host: '2001:db8::1', port: '51820' },
        keepalive: '25',
      },
    ],
  });
});

test('defaults allowed IPs to everything and drops a disabled keepalive', () => {
  const conf = parseWgConfig(
    `[Interface]\nPrivateKey=${PRIV}\n[Peer]\nPublicKey=${PUB}\nEndpoint=vpn.example.com:443\nPersistentKeepalive=off`,
  );
  expect(typeof conf).toBe('object');
  if (typeof conf === 'string') return;
  expect(conf.peers[0]?.allowedIps).toEqual(['0.0.0.0/0', '::/0']);
  expect(conf.peers[0]?.endpoint).toEqual({ host: 'vpn.example.com', port: '443' });
  expect(conf.peers[0]?.keepalive).toBeUndefined();
});

test('reports the first invalid setting like LuCI', () => {
  expect(parseWgConfig('[Interface]\nAddress = 10.0.0.1/24')).toBe('PrivateKey setting is missing or invalid');
  expect(parseWgConfig(`[Interface]\nPrivateKey=${PRIV}\nAddress = nope`)).toBe('Address setting is invalid');
  expect(parseWgConfig(`[Interface]\nPrivateKey=${PRIV}\nListenPort = 70000`)).toBe('ListenPort setting is invalid');
  expect(parseWgConfig(`[Interface]\nPrivateKey=${PRIV}\n[Peer]\nPublicKey = short`)).toBe(
    'PublicKey setting is invalid',
  );
  expect(parseWgConfig(`[Interface]\nPrivateKey=${PRIV}\n[Peer]\nEndpoint = host-without-port`)).toBe(
    'Endpoint setting is invalid',
  );
});

test('builds a peer configuration with bracketed IPv6 endpoint and default port', () => {
  const text = buildPeerConfig({
    privateKey: PRIV,
    presharedKey: '',
    endpointPort: '',
    keepalive: '25',
    publicKey: PUB,
    listenPort: '',
    endpoint: '2001:db8::1',
    allowedIps: ['0.0.0.0/0', '::/0'],
    addresses: ['10.0.0.2/32'],
    dns: ['192.168.1.1'],
  });
  expect(text).toBe(
    [
      '[Interface]',
      `PrivateKey = ${PRIV}`,
      'Address = 10.0.0.2/32',
      '# ListenPort not defined',
      'DNS = 192.168.1.1',
      '',
      '[Peer]',
      `PublicKey = ${PUB}`,
      '# PresharedKey not used',
      'AllowedIPs = 0.0.0.0/0, ::/0',
      'Endpoint = [2001:db8::1]:51820',
      'PersistentKeepAlive = 25',
    ].join('\n'),
  );
});

test('host routes for imported interface addresses', () => {
  expect(hostRoutes(['10.0.0.2/24', 'fd00::2/64'])).toEqual(['10.0.0.2/32', 'fd00::2/128']);
});
