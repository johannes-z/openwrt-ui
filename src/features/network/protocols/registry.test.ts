import { expect, test } from 'bun:test';
import { setInstalled } from '../../../addins/registry';
import { loadedProtocol, loadProtocol, PROTOCOLS, protocolInfo } from './index';
import { errors } from './test-draft';

test('every core protocol form is registered with a label and loads its definition', async () => {
  expect(loadedProtocol('wireguard')).toBeUndefined();
  const names = Object.keys(PROTOCOLS);
  expect(names).toHaveLength(18);
  for (const name of names) {
    expect(PROTOCOLS[name]?.label).toBeTruthy();
    const def = await loadProtocol(name);
    expect(def).toBeDefined();
    expect(loadedProtocol(name)).toBe(def);
  }
  expect(await loadProtocol('static')).toBeUndefined();
});

test('tunnel and VPN protocols hide the device selector, pppoe and DHCP keep it', () => {
  expect(PROTOCOLS.wireguard?.virtual).toBe(true);
  expect(PROTOCOLS.pppoe?.virtual).toBeFalsy();
  expect(PROTOCOLS.dhcp?.virtual).toBeFalsy();
});

test('protocols with an MTU option in LuCI validate its range and clear it on protocol change', async () => {
  expect((await loadProtocol('wireguard'))?.keys).toContain('mtu');
  expect(
    await errors('wireguard', { private_key: 'YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=', mtu: '9000' }),
  ).toEqual(['mtu']);
  expect((await loadProtocol('dhcp'))?.keys).not.toContain('mtu');
});

test('required options and datatypes follow LuCI', async () => {
  expect(await errors('wireguard', {})).toEqual(['private_key']);
  expect(await errors('wireguard', { private_key: 'short' })).toEqual(['private_key']);
  expect(await errors('6in4', { peeraddr: '' })).toEqual(['peeraddr']);
  expect(await errors('6in4', { peeraddr: '216.66.80.26', ip6prefix: ['2001:db8:1::/48', 'nope'] })).toEqual([
    'ip6prefix',
  ]);
  expect(await errors('6in4', { peeraddr: '216.66.80.26', username: '0123456789abcdef0123456789abcdef' })).toEqual([
    'username',
  ]);
  expect(await errors('pppoe', { ac_mac: 'zz', host_uniq: 'abc' })).toEqual(['ac_mac', 'host_uniq']);
  expect(await errors('pppoe', { keepalive: '5 0' })).toEqual(['keepalive']);
  expect(await errors('dhcp', { hostname: '*', clientid: '01aabb' })).toEqual([]);
  expect(await errors('dhcp', { hostname: 'bad host', clientid: '1' })).toEqual(['clientid', 'hostname']);
  expect(await errors('l2tp', { server: 'vpn.example.com:1701' })).toEqual([]);
});

test('protocols of loaded add-ins register like core ones, core names take precedence', async () => {
  const fake = { keys: ['secret'], mtu: { placeholder: '1420', min: 68, max: 1500 } };
  setInstalled({
    addins: [
      {
        id: 'fake',
        state: 'active',
        addin: {
          id: 'fake',
          api: 1,
          version: '0.0.0',
          protocols: {
            fakevpn: { label: 'Fake VPN', virtual: true, load: () => Promise.resolve(fake) },
            dhcp: { label: 'Not the core DHCP', load: () => Promise.resolve(fake) },
          },
        },
      },
    ],
  });
  expect(protocolInfo('fakevpn')).toMatchObject({ label: 'Fake VPN', virtual: true });
  expect(protocolInfo('dhcp')?.label).toBe('DHCP client');
  expect(protocolInfo('constructor')).toBeUndefined();
  expect(loadedProtocol('fakevpn')).toBeUndefined();
  const def = await loadProtocol('fakevpn');
  expect(def?.keys).toEqual(['secret', 'mtu']);
  expect(loadedProtocol('fakevpn')).toBe(def);
  expect(await errors('fakevpn', { mtu: '9000' })).toEqual(['mtu']);
  setInstalled({ addins: [] });
  expect(protocolInfo('fakevpn')).toBeUndefined();
});
