import type { ManagerName } from './packages';

export const KEY_DIR: Record<ManagerName, string> = { apk: '/etc/apk/keys', opkg: '/etc/opkg/keys' };

// Not bullet-proof, but keeps the official release and snapshot keys from being deleted by accident (as LuCI).
export function isProtectedKey(file: string) {
  return file === 'd310c6f2833e97f7' || /^openwrt-([0-9]+\.[0-9]+|snapshots)/i.test(file);
}

const isPem = (key: string) => /-BEGIN ([A-Z ]+)?PUBLIC KEY-/.test(key);

// apk only verifies PEM keys, opkg (usign) only its own format.
export function keyFormatError(pm: ManagerName, key: string): string | undefined {
  if (pm === 'opkg' && isPem(key)) return 'This key is in PEM format, which opkg does not support.';
  if (pm === 'apk' && !isPem(key)) return 'This key is not in PEM format, which apk requires.';
  if (key.trim().length < 32) return 'The key is too short.';
  if (key.length > 8192) return 'The key is too long (at most 8192 bytes).';
  return undefined;
}

const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();

export const isDuplicateKey = (existing: string[], key: string) =>
  existing.some((k) => normalize(k) === normalize(key));

const SAFE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

// opkg only verifies against a key whose file name is its fingerprint, so a dropped or fetched file keeps its base name.
export function keyFileName(pm: ManagerName, source: string | undefined, now: number): string {
  const base = source
    ?.split(/[?#]/)[0]
    ?.split('/')
    .filter(Boolean)
    .pop()
    ?.replace(/\.[^.]+$/, '');
  const name = base && SAFE_NAME.test(base) ? base : `key_${now}`;
  return pm === 'apk' ? `${name}.pem` : name;
}
