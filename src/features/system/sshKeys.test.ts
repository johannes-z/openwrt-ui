import { expect, test } from 'bun:test';
import { invalidKeyLines } from './sshKeys';

test('accepts plain keys, comments and keys with quoted options', () => {
  const text = [
    '# backup key',
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample user@host',
    'command="sysupgrade --create-backup -",no-pty,no-port-forwarding ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample backup',
    '',
  ].join('\n');
  expect(invalidKeyLines(text)).toEqual([]);
});

test('reports lines that are not public keys', () => {
  expect(invalidKeyLines('ssh-ed25519\nnot a key')).toEqual(['ssh-ed25519', 'not a key']);
});
