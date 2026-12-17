import { expect, test } from 'bun:test';
import { draft } from '../../../src/features/network/protocols/test-draft';
import addin from './index';
import { KEYGEN_SERVER_TMP, KEYGEN_TMP, keygenArgs, openvpn } from './openvpn';

const errors = (opts: Parameters<typeof draft>[0]) =>
  Object.entries(openvpn.validate?.(draft(opts)) ?? {})
    .filter(([, m]) => m)
    .map(([k]) => k)
    .sort();

test('registers the openvpn protocol as a virtual interface that loads its form', async () => {
  expect(addin.id).toBe('openvpn');
  const proto = addin.protocols?.openvpn;
  expect(proto).toMatchObject({ label: 'OpenVPN', virtual: true });
  expect(await proto?.load()).toBe(openvpn);
});

test('validates options with LuCI datatypes', () => {
  expect(errors({ remote: ['vpn.example.com 1194 udp'], verb: '12', server: '10.8.0.0 255.255.255.0' })).toEqual([
    'verb',
  ]);
  expect(errors({ remote: ['vpn.example.com 1194 udp tcp'] })).toEqual(['remote']);
  expect(errors({ management_external_cert: 'relative/cert' })).toEqual(['management_external_cert']);
});

test('runs openvpn keygen only with fixed temporary paths', () => {
  expect(keygenArgs('tls-crypt')).toEqual(['--genkey', 'tls-crypt', KEYGEN_TMP]);
  expect(keygenArgs('tls-crypt-v2-client')).toEqual([
    '--tls-crypt-v2',
    KEYGEN_SERVER_TMP,
    '--genkey',
    'tls-crypt-v2-client',
    KEYGEN_TMP,
  ]);
});
