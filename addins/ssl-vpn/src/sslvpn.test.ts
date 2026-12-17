import { expect, test } from 'bun:test';
import { isPem, sanitizeCert, vpnUri } from './sslvpn';

const CERT = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIU\nAbCd\n-----END CERTIFICATE-----';

test('accepts PEM like LuCI, including leading text, and rejects broken bodies', () => {
  expect(isPem('')).toBe(true);
  expect(isPem(CERT)).toBe(true);
  expect(isPem(`Bag Attributes\n${CERT}\n`)).toBe(true);
  expect(isPem('-----BEGIN RSA PRIVATE KEY-----\nAbCd\n-----END RSA PRIVATE KEY-----')).toBe(true);
  expect(isPem('-----BEGIN CERTIFICATE-----\nnot base64!\n-----END CERTIFICATE-----')).toBe(false);
  expect(isPem('-----BEGIN CERTIFICATE-----\nAbCd')).toBe(false);
  expect(isPem('hello')).toBe(false);
});

test('sanitizes line endings and adds the trailing newline', () => {
  expect(sanitizeCert(`  ${CERT.replace(/\n/g, '\r\n')}  `)).toBe(`${CERT}\n`);
  expect(sanitizeCert('   ')).toBe('');
});

test('validates OpenConnect server URLs', () => {
  expect(vpnUri('https://vpn.example.com:443/group')).toBeUndefined();
  expect(vpnUri('vpn.example.com')).toBeUndefined();
  expect(vpnUri('https://[2001:db8::1]:8443')).toBeUndefined();
  expect(vpnUri('ftp://vpn.example.com')).toBe('Unsupported protocol');
  expect(vpnUri('https://vpn.example.com:99999')).toBe('Invalid port');
  expect(vpnUri('https://bad_host!')).toBe('Invalid hostname or IPv4 address');
});
