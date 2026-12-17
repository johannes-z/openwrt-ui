import { isIp4, isIp6 } from '../../../lib/net';
import type { Draft, ProtoErrors } from './types';

export type Rule = (v: string) => string | undefined;

const isInt = (v: string) => /^-?\d+$/.test(v);
const isUint = (v: string) => /^\d+$/.test(v);
const num = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : Number.NaN);

export const uinteger: Rule = (v) => (isUint(v) ? undefined : 'Expecting a non-negative integer');
export const integer: Rule = (v) => (isInt(v) ? undefined : 'Expecting an integer');
export const min =
  (n: number): Rule =>
  (v) =>
    num(v) >= n ? undefined : `Expecting a value of at least ${n}`;
export const max =
  (n: number): Rule =>
  (v) =>
    num(v) <= n ? undefined : `Expecting a value of at most ${n}`;
export const range =
  (a: number, b: number): Rule =>
  (v) =>
    num(v) >= a && num(v) <= b ? undefined : `Expecting a value between ${a} and ${b}`;
export const urange =
  (a: number, b: number): Rule =>
  (v) =>
    isUint(v) && Number(v) >= a && Number(v) <= b ? undefined : `Expecting an integer between ${a} and ${b}`;

export const port: Rule = (v) => (isUint(v) && Number(v) <= 65535 ? undefined : 'Expecting a port number (0–65535)');

export const hexstring: Rule = (v) =>
  /^([0-9a-f]{2})+$/i.test(v) ? undefined : 'Expecting hexadecimal digits in pairs';

export const macaddr: Rule = (v) =>
  /^([0-9a-f]{1,2}[:-]){5}[0-9a-f]{1,2}$/i.test(v) ? undefined : 'Expecting a MAC address';

// LuCI's hostname: up to 253 characters, labels of letters, digits, '_', '-' and '.', not all digits.
export function isLuciHostname(v: string) {
  return (
    v.length <= 253 && (/^[a-z0-9_]+$/i.test(v) || (/^[a-z0-9_][a-z0-9_\-.]*[a-z0-9]$/i.test(v) && /[^0-9.]/.test(v)))
  );
}

function withPrefix(v: string, ip: (a: string) => boolean, bits: number, required: boolean) {
  const [addr = '', len, extra] = v.split('/');
  if (extra !== undefined || !ip(addr)) return false;
  if (len === undefined) return !required;
  return isUint(len) && Number(len) <= bits;
}

export const ip4: Rule = (v) => (isIp4(v) ? undefined : 'Expecting an IPv4 address');
export const ip6: Rule = (v) => (isIp6(v) ? undefined : 'Expecting an IPv6 address');
export const ip4cidr: Rule = (v) =>
  withPrefix(v, isIp4, 32, false) ? undefined : 'Expecting an IPv4 address with optional prefix length';
export const ip6cidr: Rule = (v) =>
  withPrefix(v, isIp6, 128, false) ? undefined : 'Expecting an IPv6 address with optional prefix length';
export const cidr6: Rule = (v) =>
  withPrefix(v, isIp6, 128, true) ? undefined : 'Expecting an IPv6 prefix, e.g. 2001:db8::/48';
export const ipaddr: Rule = (v) =>
  withPrefix(v, isIp4, 32, false) || withPrefix(v, isIp6, 128, false)
    ? undefined
    : 'Expecting an IP address with optional prefix length';
export const ipNomask: Rule = (v) => (isIp4(v) || isIp6(v) ? undefined : 'Expecting an IP address');

export const hostname: Rule = (v) => (isLuciHostname(v) ? undefined : 'Expecting a hostname');
export const host: Rule = (v) =>
  isLuciHostname(v) || isIp4(v) || isIp6(v) ? undefined : 'Expecting a hostname or IP address';
export const host4: Rule = (v) => (isLuciHostname(v) || isIp4(v) ? undefined : 'Expecting a hostname or IPv4 address');
export const host6: Rule = (v) => (isLuciHostname(v) || isIp6(v) ? undefined : 'Expecting a hostname or IPv6 address');

export const apn: Rule = (v) => (/^[a-zA-Z0-9\-.]*[a-zA-Z0-9]$/.test(v) ? undefined : 'Invalid APN provided');
export const pin: Rule = (v) => (/^\d{4,8}$/.test(v) ? undefined : 'Expecting 4 to 8 digits');

export const tos: Rule = (v) =>
  /^[a-f0-9]{1,2}$/i.test(v) || /^inherit$/i.test(v) ? undefined : 'Expecting 00..FF or inherit';

export const both =
  (...rules: Rule[]): Rule =>
  (v) => {
    for (const r of rules) {
      const e = r(v);
      if (e) return e;
    }
    return undefined;
  };

export const either =
  (msg: string, ...rules: Rule[]): Rule =>
  (v) =>
    rules.some((r) => r(v) === undefined) ? undefined : msg;

// Checks each set option (every entry of a list) against its rule; `required` options must not be empty.
export function check(d: Draft, rules: Record<string, Rule>, required: readonly string[] = []): ProtoErrors {
  const out: ProtoErrors = {};
  for (const k of required) if (d.str(k).trim() === '') out[k] = 'Required';
  for (const [k, rule] of Object.entries(rules)) {
    if (out[k]) continue;
    const raw = d.draft[k];
    const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const v of values) {
      const e = rule(v);
      if (e) {
        out[k] = Array.isArray(raw) ? `${v}: ${e}` : e;
        break;
      }
    }
  }
  return out;
}
