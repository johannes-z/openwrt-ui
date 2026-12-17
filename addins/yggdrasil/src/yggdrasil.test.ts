import { expect, test } from 'bun:test';
import { parseGenconf } from './yggdrasil';

test('takes the Yggdrasil public key from the second half of the generated private key', () => {
  const priv = `${'a'.repeat(64)}${'b'.repeat(64)}`;
  expect(parseGenconf(JSON.stringify({ PrivateKey: priv }))).toEqual({ priv, pub: 'b'.repeat(64) });
  expect(parseGenconf('{"PrivateKey":"short"}')).toBeUndefined();
});
