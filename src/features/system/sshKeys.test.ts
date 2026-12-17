import { expect, test } from 'bun:test';
import { addKey, decodeKey, keysOf, parseKeyFile, serializeKeyFile } from './sshKeys';

const field = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, (b.length >> 8) & 255, b.length & 255]), b]);
const blob = (...parts: Buffer[]) => Buffer.concat(parts.map(field)).toString('base64');

const ED = `ssh-ed25519 ${blob(Buffer.from('ssh-ed25519'), Buffer.alloc(32, 7))} anna@laptop`;
const RSA = `ssh-rsa ${blob(Buffer.from('ssh-rsa'), Buffer.from([1, 0, 1]), Buffer.concat([Buffer.from([0]), Buffer.alloc(256, 9)]))}`;
const ECDSA = `ecdsa-sha2-nistp256 ${blob(Buffer.from('ecdsa-sha2-nistp256'), Buffer.from('nistp256'), Buffer.alloc(65, 4))} x`;

test('decodes type, size, comment and options from the key blob', () => {
  expect(decodeKey(ED)).toMatchObject({ type: 'EdDSA', strength: 'Curve25519', comment: 'anna@laptop', options: [] });
  expect(decodeKey(RSA)).toMatchObject({ type: 'RSA', strength: '2048 bit', comment: '' });
  expect(decodeKey(ECDSA)).toMatchObject({ type: 'ECDSA', strength: 'NIST P-256' });
  expect(decodeKey(`command="sysupgrade --create-backup -",no-pty ${ED}`)?.options).toEqual(['command', 'no-pty']);
});

test('rejects keys whose blob does not match the declared type', () => {
  expect(decodeKey(ED.replace('ssh-ed25519 ', 'ssh-rsa '))).toBeUndefined();
  expect(decodeKey('ssh-ed25519 AAAA user')).toBeUndefined();
  expect(decodeKey('not a key')).toBeUndefined();
});

test('keeps comments and unknown lines in place and refuses duplicates', () => {
  const lines = parseKeyFile(`# backup\n${ED}\n\ngarbage\n`);
  expect(keysOf(lines)).toHaveLength(1);
  const dup = addKey(lines, ED);
  expect(dup.ok).toBe(false);
  const added = addKey(lines, RSA);
  if (!added.ok) throw new Error(added.error);
  expect(serializeKeyFile(added.lines)).toBe(`# backup\n${ED}\ngarbage\n${RSA}\n`);
  expect(serializeKeyFile([])).toBe('');
});
