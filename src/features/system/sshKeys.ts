export interface PublicKey {
  type: string;
  strength: string;
  comment: string;
  options: string[];
  fingerprint: string;
  src: string;
}

const LINE =
  /^((?:(?:^|,)[^ =,]+(?:=(?:[^ ",]+|"(?:[^"\\]|\\.)*"))?)+ +)?(ssh-dss|ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp[0-9]+|sk-ecdsa-sha2-nistp256@openssh\.com|sk-ssh-ed25519@openssh\.com) +([^ ]+)( +.*)?$/;

// Reads one length-prefixed field of the SSH wire format; -1 when it overruns the blob.
function field(blob: string, off: number): number {
  if (off + 4 > blob.length) return -1;
  const len =
    ((blob.charCodeAt(off) << 24) |
      (blob.charCodeAt(off + 1) << 16) |
      (blob.charCodeAt(off + 2) << 8) |
      blob.charCodeAt(off + 3)) >>>
    0;
  return off + 4 + len > blob.length ? -1 : len;
}

// Port of LuCI's SSHPubkeyDecoder: validates the key blob, not only the line syntax.
export function decodeKey(line: string): PublicKey | undefined {
  const src = line.trim();
  const m = LINE.exec(src);
  const declared = m?.[2];
  const b64 = m?.[3];
  if (!m || !declared || !b64) return undefined;
  let blob: string;
  try {
    blob = atob(b64);
  } catch {
    return undefined;
  }
  let off = 0;
  const len = field(blob, off);
  if (len <= 0 || blob.slice(off + 4, off + 4 + len) !== declared) return undefined;
  off += 4 + len;
  let len1 = field(blob, off);
  if (len1 <= 0) return undefined;
  let strength = '';
  let type = declared;
  if (declared.startsWith('ecdsa-sha2-')) {
    const curve = blob.slice(off + 4, off + 4 + len1);
    if (declared.slice(11) !== curve) return undefined;
    type = 'ecdsa-sha2';
    strength = curve.replace(/^nistp(\d+)$/, 'NIST P-$1');
  }
  off += 4 + len1;
  let len2 = off < blob.length ? field(blob, off) : 0;
  if (len2 < 0) return undefined;
  // A leading zero byte keeps big integers positive; it does not count towards the key size.
  if (len1 & 1) len1--;
  if (len2 & 1) len2--;
  const options = [
    ...new Set(
      [...(m[1] ?? '').trim().matchAll(/(?:^|,)([^ =,]+)(?:=(?:[^ ",]+|"(?:[^"\\]|\\.)*"))?/g)].map((x) => x[1] ?? ''),
    ),
  ].sort();
  const base = {
    comment: (m[4] ?? '').trim(),
    options,
    fingerprint: b64.length > 68 ? `${b64.slice(0, 33)}…${b64.slice(-34)}` : b64,
    src,
  };
  switch (type) {
    case 'ssh-rsa':
      return { ...base, type: 'RSA', strength: `${len2 * 8} bit` };
    case 'ssh-dss':
      return { ...base, type: 'DSA', strength: `${len1 * 8} bit` };
    case 'ssh-ed25519':
      return { ...base, type: 'EdDSA', strength: 'Curve25519' };
    case 'ecdsa-sha2':
      return { ...base, type: 'ECDSA', strength };
    case 'sk-ecdsa-sha2-nistp256@openssh.com':
      return { ...base, type: 'ECDSA-SK', strength: 'NIST P-256' };
    case 'sk-ssh-ed25519@openssh.com':
      return { ...base, type: 'EdDSA-SK', strength: 'Curve25519' };
  }
  return undefined;
}

// Keys plus every other line (comments, unparsable entries) in file order, so rewriting the file loses nothing.
export type KeyLine = PublicKey | string;

export const keysOf = (lines: KeyLine[]) => lines.filter((l): l is PublicKey => typeof l !== 'string');

export function parseKeyFile(text: string): KeyLine[] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => (l.trim().startsWith('#') ? l : (decodeKey(l) ?? l)));
}

export function serializeKeyFile(lines: KeyLine[]): string {
  return lines.length ? `${lines.map((l) => (typeof l === 'string' ? l : l.src)).join('\n')}\n` : '';
}

type AddResult = { ok: true; lines: KeyLine[] } | { ok: false; error: string };

export function addKey(lines: KeyLine[], text: string): AddResult {
  const key = decodeKey(text);
  if (!key) return { ok: false, error: 'Not a valid public key. Paste an OpenSSH RSA, ED25519 or ECDSA public key.' };
  if (keysOf(lines).some((k) => k.src === key.src)) return { ok: false, error: 'This key has already been added.' };
  return { ok: true, lines: [...lines, key] };
}
