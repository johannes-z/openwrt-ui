// shortcut: BigInt X25519 because Web Crypto needs HTTPS and is not constant-time, switch to Web Crypto once the UI is always served over HTTPS
const P = 2n ** 255n - 19n;
const A24 = 121665n;

const mod = (a: bigint) => ((a % P) + P) % P;

function pow(b: bigint, e: bigint) {
  let r = 1n;
  let x = mod(b);
  for (let n = e; n > 0n; n >>= 1n) {
    if (n & 1n) r = mod(r * x);
    x = mod(x * x);
  }
  return r;
}

const toLE = (n: bigint) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * i)) & 255n));
const fromLE = (b: Uint8Array) => b.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

function clamp(k: Uint8Array) {
  const c = Uint8Array.from(k);
  c[0] = (c[0] ?? 0) & 248;
  c[31] = ((c[31] ?? 0) & 127) | 64;
  return c;
}

// RFC 7748 section 5 Montgomery ladder.
export function x25519(scalar: Uint8Array, u: Uint8Array) {
  const k = fromLE(clamp(scalar));
  const uBytes = Uint8Array.from(u);
  uBytes[31] = (uBytes[31] ?? 0) & 127;
  const x1 = fromLE(uBytes) % P;
  let [x2, z2, x3, z3] = [1n, 0n, x1, 1n];
  let swap = 0n;
  for (let t = 254n; t >= 0n; t--) {
    const bit = (k >> t) & 1n;
    if (swap ^ bit) [x2, x3, z2, z3] = [x3, x2, z3, z2];
    swap = bit;
    const a = mod(x2 + z2);
    const aa = mod(a * a);
    const b = mod(x2 - z2);
    const bb = mod(b * b);
    const e = mod(aa - bb);
    const c = mod(x3 + z3);
    const d = mod(x3 - z3);
    const da = mod(d * a);
    const cb = mod(c * b);
    x3 = mod((da + cb) ** 2n);
    z3 = mod(x1 * mod((da - cb) ** 2n));
    x2 = mod(aa * bb);
    z2 = mod(e * (aa + A24 * e));
  }
  if (swap) [x2, z2] = [x3, z3];
  return toLE(mod(x2 * pow(z2, P - 2n)));
}

const BASE = toLE(9n);

export const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

function fromBase64(s: string) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

// LuCI's validateBase64: 44 characters of padded base64 encoding exactly 32 bytes.
export function isWgKey(v: string) {
  return v.length === 44 && v[43] === '=' && /^[A-Za-z0-9+/]{43}=$/.test(v);
}

export function publicKey(privateKey: string): string | undefined {
  if (!isWgKey(privateKey)) return undefined;
  return toBase64(x25519(fromBase64(privateKey), BASE));
}

const random32 = () => crypto.getRandomValues(new Uint8Array(32));

// Same as `wg genkey`: random bytes, clamped.
export function generateKeyPair() {
  const priv = toBase64(clamp(random32()));
  return { priv, pub: publicKey(priv) ?? '' };
}

export const generatePsk = () => toBase64(random32());
