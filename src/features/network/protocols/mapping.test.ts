import { expect, test } from 'bun:test';
import { fileIn } from './files';

test('keeps uploaded and generated files directly inside their directory', () => {
  expect(fileIn('/etc/openvpn', 'vpn0', 'client.crt')).toBe('/etc/openvpn/vpn0_client.crt');
  expect(fileIn('/etc/openvpn', 'vpn0', '../../etc/shadow')).toBe('/etc/openvpn/vpn0__.._etc_shadow');
  expect(fileIn('/etc/openvpn', 'vpn0', '.hidden')).toBe('/etc/openvpn/vpn0_hidden');
  expect(() => fileIn('/etc/openvpn', '../x', 'a')).toThrow();
  expect(() => fileIn('/etc/openvpn', 'vpn0', '...')).toThrow();
});
