export function ip4ToInt(ip: string): number | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return undefined;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return undefined;
  return parts.reduce((acc, p) => acc * 256 + p, 0);
}

export function intToIp4(n: number): string {
  return [24, 16, 8, 0].map((s) => (Math.floor(n / 2 ** s) & 255).toString()).join('.');
}

export function isIp4(v: string) {
  return ip4ToInt(v) !== undefined;
}

// The 16 bytes of an IPv6 address, also in the embedded IPv4 form (::ffff:192.0.2.1); undefined when invalid.
export function ip6Bytes(addr: string): number[] | undefined {
  let s = addr.toLowerCase();
  let tail: number[] = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4?.[1]) {
    const n = ip4ToInt(v4[1]);
    if (n === undefined) return undefined;
    tail = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    s = s.slice(0, -v4[1].length);
    if (s.endsWith(':') && !s.endsWith('::')) s = s.slice(0, -1);
  }
  const halves = s.split('::');
  if (halves.length > 2) return undefined;
  const words = (h: string | undefined) => (h ? h.split(':') : []);
  const head = words(halves[0]);
  const rest = words(halves[1]);
  const want = 8 - tail.length / 2;
  const fill = want - head.length - rest.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return undefined;
  const all = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...rest];
  if (!all.every((w) => /^[0-9a-f]{1,4}$/.test(w))) return undefined;
  return [
    ...all.flatMap((w) => {
      const n = parseInt(w, 16);
      return [n >> 8, n & 0xff];
    }),
    ...tail,
  ];
}

export function isIp6(v: string) {
  return ip6Bytes(v) !== undefined;
}

export function maskToPrefix(mask: string): number | undefined {
  const n = ip4ToInt(mask);
  if (n === undefined) return undefined;
  const bin = n.toString(2).padStart(32, '0');
  return /^1*0*$/.test(bin) ? (bin.indexOf('0') === -1 ? 32 : bin.indexOf('0')) : undefined;
}

export function prefixToMask(prefix: number): string {
  return intToIp4(prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);
}

export interface Cidr4 {
  ip: string;
  prefix: number;
}

export function parseCidr4(v: string): Cidr4 | undefined {
  const [ip = '', p] = v.trim().split('/');
  if (!isIp4(ip)) return undefined;
  const prefix = p === undefined ? 32 : Number(p);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return undefined;
  return { ip, prefix };
}

export interface Subnet4 {
  network: number;
  broadcast: number;
  prefix: number;
}

export function subnet(ip: string, prefix: number): Subnet4 | undefined {
  const n = ip4ToInt(ip);
  if (n === undefined) return undefined;
  const size = 2 ** (32 - prefix);
  const network = Math.floor(n / size) * size;
  return { network, broadcast: network + size - 1, prefix };
}

export function inSubnet(ip: string, net: Subnet4) {
  const n = ip4ToInt(ip);
  return n !== undefined && n >= net.network && n <= net.broadcast;
}

export function isMac(v: string) {
  return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(v.trim());
}

export function normMac(v: string) {
  return v.trim().toLowerCase().replace(/-/g, ':');
}

export function isHostname(v: string) {
  return /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)*$/i.test(v);
}

export function isPortRange(v: string) {
  return v
    .split(/[\s,]+/)
    .filter(Boolean)
    .every((p) => {
      const [a, b] = p.split(/[-:]/).map(Number);
      const ok = (x: number | undefined) => x !== undefined && Number.isInteger(x) && x > 0 && x < 65536;
      return ok(a) && (b === undefined || (ok(b) && b >= (a ?? 0)));
    });
}
