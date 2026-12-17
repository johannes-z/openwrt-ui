import { expect, test } from 'bun:test';
import { isDuplicateKey, isProtectedKey, keyFileName, keyFormatError } from './repoKeyRules';

const PEM = '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEexample\n-----END PUBLIC KEY-----\n';
const USIGN =
  'untrusted comment: Public usign key for 24.10 release builds\nRWTTEPbChh2Kw9mRbXLzO7bN6g3RrxGkp1fp0fKKFkSDoA4rh6ED4yqZ\n';

test('protects official keys', () => {
  expect(['d310c6f2833e97f7', 'openwrt-24.10.pem', 'openwrt-snapshots.pem'].map(isProtectedKey)).toEqual([
    true,
    true,
    true,
  ]);
  expect(isProtectedKey('my-feed.pem')).toBe(false);
});

test('checks the key format the package manager needs', () => {
  expect(keyFormatError('apk', PEM)).toBeUndefined();
  expect(keyFormatError('apk', USIGN)).toContain('PEM');
  expect(keyFormatError('opkg', USIGN)).toBeUndefined();
  expect(keyFormatError('opkg', PEM)).toContain('PEM');
  expect(keyFormatError('opkg', 'short')).toContain('short');
});

test('detects duplicates regardless of whitespace', () => {
  expect(isDuplicateKey([PEM], PEM.replace(/\n/g, '\r\n  '))).toBe(true);
  expect(isDuplicateKey([PEM], USIGN)).toBe(false);
});

test('names key files after their source, with the extension each manager expects', () => {
  expect(keyFileName('opkg', 'https://example.org/keys/0123abcd.pub?raw=1', 5)).toBe('0123abcd');
  expect(keyFileName('apk', 'feed.pem', 5)).toBe('feed.pem');
  expect(keyFileName('apk', undefined, 5)).toBe('key_5.pem');
  expect(keyFileName('opkg', '../../etc/x y', 5)).toBe('key_5');
  expect(keyFileName('opkg', 'a/..', 5)).toBe('key_5');
});
