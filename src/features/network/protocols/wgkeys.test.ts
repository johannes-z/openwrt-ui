import { expect, test } from 'bun:test';
import { generateKeyPair, generatePsk, isWgKey, publicKey, toBase64, x25519 } from './wgkeys';

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => Number.parseInt(b, 16));
const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

test('x25519 matches the RFC 7748 test vectors', () => {
  expect(
    toHex(
      x25519(
        hex('a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4'),
        hex('e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c'),
      ),
    ),
  ).toBe('c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552');
  const base = hex(`09${'00'.repeat(31)}`);
  const alice = hex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
  const bob = hex('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
  const alicePub = x25519(alice, base);
  const bobPub = x25519(bob, base);
  expect(toHex(alicePub)).toBe('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a');
  expect(toHex(bobPub)).toBe('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
  expect(toHex(x25519(alice, bobPub))).toBe('4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742');
});

test('publicKey derives the same key as `wg pubkey`', () => {
  const priv = toBase64(hex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a'));
  expect(publicKey(priv)).toBe(toBase64(hex('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a')));
  expect(publicKey('not a key')).toBeUndefined();
});

test('generated keys are valid, clamped and consistent', () => {
  const { priv, pub } = generateKeyPair();
  expect(isWgKey(priv)).toBe(true);
  expect(isWgKey(pub)).toBe(true);
  expect(publicKey(priv)).toBe(pub);
  const raw = Uint8Array.from(atob(priv), (c) => c.charCodeAt(0));
  expect((raw[0] ?? 0) & 7).toBe(0);
  expect((raw[31] ?? 0) & 0xc0).toBe(0x40);
  expect(isWgKey(generatePsk())).toBe(true);
  expect(generatePsk()).not.toBe(generatePsk());
});

test('isWgKey accepts only 32-byte base64 keys like LuCI', () => {
  expect(isWgKey('YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=')).toBe(true);
  expect(isWgKey('YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk')).toBe(false);
  expect(isWgKey('YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBm==')).toBe(false);
  expect(isWgKey('')).toBe(false);
});
