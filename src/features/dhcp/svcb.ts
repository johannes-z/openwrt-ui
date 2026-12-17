import { ip4ToInt, ip6Bytes } from '../../lib/net';

const KEYS: Record<string, number> = {
  mandatory: 0,
  alpn: 1,
  'no-default-alpn': 2,
  port: 3,
  ipv4hint: 4,
  ech: 5,
  ipv6hint: 6,
};

export interface Svcb {
  priority: number;
  target: string;
  params: string[];
}

export type SvcbResult = { ok: true; hex: string } | { ok: false; error: string };

function keyNumber(name: string): number | undefined {
  const n = name.toLowerCase();
  if (n in KEYS) return KEYS[n];
  const m = /^key(\d{1,5})$/.exec(n);
  return m && Number(m[1]) <= 65535 ? Number(m[1]) : undefined;
}

function keyName(num: number) {
  return Object.entries(KEYS).find(([, v]) => v === num)?.[0] ?? `key${num}`;
}

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const toHex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

function ascii(s: string): number[] | undefined {
  const out = [...s].map((c) => c.charCodeAt(0));
  return out.every((c) => c <= 0x7e && c >= 0x20) ? out : undefined;
}

function compressIp6(bytes: Uint8Array): string {
  const words = Array.from({ length: 8 }, (_, i) =>
    (((bytes[i * 2] ?? 0) << 8) | (bytes[i * 2 + 1] ?? 0)).toString(16),
  );
  let best = -1;
  let bestLen = 0;
  for (let i = 0; i < 8;) {
    if (words[i] !== '0') {
      i++;
      continue;
    }
    const start = i;
    while (i < 8 && words[i] === '0') i++;
    if (i - start > bestLen) {
      best = start;
      bestLen = i - start;
    }
  }
  if (bestLen < 2) return words.join(':');
  return `${words.slice(0, best).join(':')}::${words.slice(best + bestLen).join(':')}`;
}

function encodeValue(key: string, num: number, value: string): number[] | string {
  switch (key) {
    case 'mandatory': {
      const names = value.split(',').map((k) => k.trim());
      if (new Set(names).size !== names.length) return 'mandatory lists a key twice';
      const nums: number[] = [];
      for (const k of names) {
        const n = keyNumber(k);
        if (n === undefined) return 'mandatory lists an unknown key';
        if (n === 0) return 'mandatory must not list itself';
        nums.push(n);
      }
      return nums.sort((a, b) => a - b).flatMap(u16);
    }
    case 'alpn': {
      const ids = value.split(',');
      const bytes: number[] = [];
      for (const id of ids) {
        const b = ascii(id);
        if (!b || !b.length || b.length > 255) return `invalid alpn id "${id}"`;
        bytes.push(b.length, ...b);
      }
      return bytes;
    }
    case 'no-default-alpn':
      return value === '' ? [] : 'no-default-alpn takes no value';
    case 'port':
      return /^\d{1,5}$/.test(value) && Number(value) <= 65535 ? u16(Number(value)) : 'port must be 0 to 65535';
    case 'ipv4hint': {
      const bytes: number[] = [];
      for (const ip of value.split(',')) {
        const n = ip4ToInt(ip);
        if (n === undefined) return `invalid IPv4 address "${ip}"`;
        bytes.push(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
      }
      return bytes;
    }
    case 'ipv6hint': {
      const bytes: number[] = [];
      for (const ip of value.split(',')) {
        const b = ip6Bytes(ip.trim());
        if (!b) return `invalid IPv6 address "${ip}"`;
        bytes.push(...b);
      }
      return bytes;
    }
    case 'ech':
      try {
        return [...atob(value)].map((c) => c.charCodeAt(0));
      } catch {
        return 'ech must be base64';
      }
    default:
      return ascii(value) ?? `key${num} must be printable ASCII`;
  }
}

// One "key=value" per line, e.g. "alpn=h2,h3"; values may be quoted.
export function buildSvcbHex(priority: number, target: string, params: string[]): SvcbResult {
  const fail = (error: string): SvcbResult => ({ ok: false, error });
  if (!Number.isInteger(priority) || priority < 0 || priority > 65535) return fail('Priority must be 0 to 65535');
  const bytes = u16(priority);
  if (target !== '.') {
    for (const label of target.replace(/\.$/, '').split('.')) {
      const b = ascii(label);
      if (!b || !b.length || b.length > 63) return fail(`Invalid target "${target}"`);
      bytes.push(b.length, ...b);
    }
  }
  bytes.push(0);
  const lines = params.map((l) => l.trim()).filter(Boolean);
  if (priority === 0) {
    if (target === '.') return fail('AliasMode (priority 0) needs a target name');
    if (lines.length) return fail('AliasMode (priority 0) takes no parameters');
    return { ok: true, hex: toHex(bytes) };
  }
  const list: { num: number; key: string; value: number[] }[] = [];
  let mandatory: string[] = [];
  for (const line of lines) {
    const eq = line.indexOf('=');
    const key = (eq < 0 ? line : line.slice(0, eq))
      .trim()
      .replace(/^"(.*)"$/, '$1')
      .toLowerCase();
    const value = (eq < 0 ? '' : line.slice(eq + 1)).trim().replace(/^"(.*)"$/, '$1');
    const num = keyNumber(key);
    if (num === undefined) return fail(`Unknown parameter "${key}"`);
    const name = keyName(num);
    if (list.some((p) => p.num === num)) return fail(`Parameter "${name}" appears twice`);
    if (num !== 2 && value === '') return fail(`Parameter "${name}" needs a value`);
    const enc = encodeValue(name, num, value);
    if (typeof enc === 'string') return fail(enc);
    if (num === 0) mandatory = value.split(',').map((k) => keyName(keyNumber(k.trim()) ?? -1));
    list.push({ num, key: name, value: enc });
  }
  if (list.some((p) => p.num === 2) && !list.some((p) => p.num === 1)) return fail('no-default-alpn requires alpn');
  const missing = mandatory.find((k) => !list.some((p) => p.key === k));
  if (missing) return fail(`Mandatory parameter "${missing}" is missing`);
  for (const p of list.sort((a, b) => a.num - b.num)) bytes.push(...u16(p.num), ...u16(p.value.length), ...p.value);
  return { ok: true, hex: toHex(bytes) };
}

function hexBytes(hex: string): Uint8Array | undefined {
  const s = hex.replace(/[\s:]/g, '');
  if (!/^([0-9a-f]{2})*$/i.test(s)) return undefined;
  return new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
}

function decodeValue(key: string, b: Uint8Array): string {
  const str = () => String.fromCharCode(...b);
  switch (key) {
    case 'mandatory':
      return Array.from({ length: b.length >> 1 }, (_, i) =>
        keyName(((b[i * 2] ?? 0) << 8) | (b[i * 2 + 1] ?? 0)),
      ).join(',');
    case 'alpn': {
      const ids: string[] = [];
      for (let i = 0; i < b.length;) {
        const len = b[i] ?? 0;
        ids.push(String.fromCharCode(...b.slice(i + 1, i + 1 + len)));
        i += len + 1;
      }
      return ids.join(',');
    }
    case 'port':
      return String(((b[0] ?? 0) << 8) | (b[1] ?? 0));
    case 'ipv4hint':
      return Array.from({ length: b.length >> 2 }, (_, i) => [...b.slice(i * 4, i * 4 + 4)].join('.')).join(',');
    case 'ipv6hint':
      return Array.from({ length: b.length >> 4 }, (_, i) => compressIp6(b.slice(i * 16, i * 16 + 16))).join(',');
    case 'ech':
      return btoa(str());
    default:
      return str();
  }
}

export function parseSvcbHex(hex: string): Svcb | undefined {
  const b = hexBytes(hex);
  if (!b || b.length < 3) return undefined;
  const priority = ((b[0] ?? 0) << 8) | (b[1] ?? 0);
  let i = 2;
  const labels: string[] = [];
  for (;;) {
    const len = b[i++];
    if (len === undefined || i + len > b.length) return undefined;
    if (len === 0) break;
    labels.push(String.fromCharCode(...b.slice(i, i + len)));
    i += len;
  }
  const params: string[] = [];
  while (i < b.length) {
    if (i + 4 > b.length) return undefined;
    const num = ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
    const len = ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0);
    i += 4;
    if (i + len > b.length) return undefined;
    const key = keyName(num);
    const v = b.slice(i, i + len);
    params.push(key === 'no-default-alpn' && !len ? key : `${key}=${decodeValue(key, v)}`);
    i += len;
  }
  return { priority, target: labels.length ? `${labels.join('.')}.` : '.', params };
}

export const textToHex = (s: string) => toHex([...new TextEncoder().encode(s)]);

export function hexToText(hex: string): string | undefined {
  const b = hexBytes(hex);
  if (!b) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return undefined;
  }
}
