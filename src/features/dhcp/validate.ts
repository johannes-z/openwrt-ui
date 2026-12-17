import { isIp4, isIp6 } from '../../lib/net';

export type Check = (v: string) => string | undefined;

// LuCI's "hostname" datatype: labels of letters, digits, '_' and '-', an optional trailing dot, not all numeric.
export const dnsName: Check = (v) =>
  v.length <= 253 &&
  (/^[a-z0-9_]+$/i.test(v) || (/^[a-z0-9_][a-z0-9_.-]*[a-z0-9_]\.?$/i.test(v) && /[^0-9.]/.test(v))) &&
  !v.includes('..')
    ? undefined
    : 'Expecting a valid hostname';

// dns.js validateHostname: also accepts a leading "*." or "." wildcard.
export const wildcardName: Check = (v) => {
  if (v.length > 256) return 'Expecting a valid hostname';
  const labels = v.replace(/^\*?\.?|\.$/g, '').split('.');
  return labels.every((l) => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(l))
    ? undefined
    : 'Expecting a valid hostname';
};

// "/a.example/b.example/" or a single name.
export const addressList: Check = (v) => {
  const m = /^\/(.+)\/$/.exec(v);
  for (const name of m?.[1] ? m[1].split('/') : [v]) {
    const e = wildcardName(name);
    if (e) return e;
  }
  return undefined;
};

// dnsmasq --server: [/domains/][ipaddr[%scope][#port][@source[@iface][#port]]]
export const serverSpec: Check = (v) => {
  const m = /^(\/.*\/)?(.*)$/.exec(v);
  if (!m) return 'Expecting a valid hostname';
  if (m[1] && m[1] !== '//' && m[1] !== '/#/') {
    const e = addressList(m[1]);
    if (e) return e;
  }
  const addr = m[2] ?? '';
  if (addr === '' || addr === '#') return undefined;
  const a = /^([0-9a-f:.]+)(?:%[^#@]+)?(?:#(\d+))?(?:@([0-9a-f:.]+)(?:@[^#]+)?(?:#(\d+))?)?$/i.exec(addr);
  if (!a?.[1]) return 'Expecting a valid IP address';
  if (isIp4(a[1])) {
    if (a[3] !== undefined && !isIp4(a[3])) return 'Expecting a valid IPv4 address';
  } else if (isIp6(a[1])) {
    if (a[3] !== undefined && !isIp6(a[3])) return 'Expecting a valid IPv6 address';
  } else return 'Expecting a valid IP address';
  if (Number(a[2] ?? 0) > 65535 || Number(a[4] ?? 0) > 65535) return 'Expecting a valid port value';
  return undefined;
};

export const ipAddr: Check = (v) => (isIp4(v) || isIp6(v) ? undefined : 'Expecting a valid IP address');

export const port: Check = (v) =>
  /^\d{1,5}$/.test(v) && Number(v) <= 65535 ? undefined : 'Expecting a port (0-65535)';

export const uinteger: Check = (v) => (/^\d+$/.test(v) ? undefined : 'Expecting a non-negative integer');

export const range =
  (min: number, max: number): Check =>
  (v) =>
    /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max ? undefined : `Expecting a number from ${min} to ${max}`;

export const uciName: Check = (v) => (/^[a-z0-9_]+$/i.test(v) ? undefined : 'Letters, digits and underscores only');

// dnsmasq host "mac": hex pairs with optional "*" wildcards per byte.
export const macWildcard: Check = (v) =>
  /^(([0-9a-f]{2}|\*)[:-]){5}([0-9a-f]{2}|\*)$/i.test(v)
    ? undefined
    : 'Expecting a MAC address (wildcards "*" allowed)';

// A DUID of 10 to 130 bytes in hex, optionally "%" and an IAID of 1 to 8 hex digits (LuCI's parseDUIDIAID).
export function parseDuidIaid(v: string): { duid: string; iaid?: string } | undefined {
  const m = /^((?:[0-9a-f]{2}){10,130})(?:%([0-9a-f]{1,8}))?$/.exec(v.toLowerCase());
  return m?.[1] ? { duid: m[1], iaid: m[2] } : undefined;
}

export const duidIaid: Check = (v) =>
  parseDuidIaid(v)
    ? undefined
    : 'Expecting a DUID of 20 to 260 hex digits, optionally followed by "%" and an IAID of 1 to 8 hex digits';

export const hostid: Check = (v) =>
  /^([0-9a-f]{2}){1,8}$/i.test(v) ? undefined : 'Expecting up to 16 hex digits (whole bytes)';

export const leasetime: Check = (v) =>
  /^\d+[smhdw]?$/.test(v) || v === 'infinite' || v === 'deprecated'
    ? undefined
    : 'Expecting e.g. 30m, 12h, 7d or infinite';

export const RESERVED_TAGS: [string, string][] = [
  ['known', 'known'],
  ['!known', '!known (not known)'],
  ['known-othernet', 'known-othernet (on a different subnet)'],
];

export const notReservedTag: Check = (v) => (RESERVED_TAGS.some(([t]) => t === v) ? 'Reserved tag' : undefined);

export const hexData: Check = (v) =>
  /^([0-9a-f]{2})*$/i.test(v.replace(/[\s:]/g, '')) ? undefined : 'Expecting pairs of hex digits';

// dnsmasq relays only within one address family; "server_addr" may carry "#port".
export function relayError(localAddr: string, serverAddr: string): string | undefined {
  if (!localAddr || !serverAddr) return 'Both "Relay from" and "Relay to address" must be specified';
  const [addr = '', p, ...extra] = serverAddr.split('#');
  if (extra.length || (p !== undefined && !/^\d+$/.test(p))) return 'Expected port number';
  const same = (isIp4(localAddr) && isIp4(addr)) || (isIp6(localAddr) && isIp6(addr));
  return same ? undefined : 'Address families of "Relay from" and "Relay to address" must match';
}
