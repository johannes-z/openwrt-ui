import { host, ipaddr, ipNomask, port } from './datatypes';
import { isWgKey } from './wgkeys';

export interface WgPeerConf {
  publicKey?: string;
  presharedKey?: string;
  allowedIps: string[];
  endpoint?: { host: string; port: string };
  keepalive?: string;
}

export interface WgConf {
  privateKey: string;
  listenPort?: string;
  addresses?: string[];
  dns?: string[];
  peers: WgPeerConf[];
}

type Raw = Record<string, string>;

const split = (v: string) => v.split(/[, ]+/).filter(Boolean);

// Returns the parsed configuration, or an error message.
export function parseWgConfig(text: string): WgConf | string {
  let iface: Raw | undefined;
  const peers: Raw[] = [];
  let current: Raw | undefined;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const section = /^\[(\w+)\]$/.exec(line)?.[1]?.toLowerCase();
    if (section) {
      current = {};
      if (section === 'peer') peers.push(current);
      else iface = current;
      continue;
    }
    const kv = /^(\w+)\s*=\s*(.+)$/.exec(line);
    if (!current || !kv?.[1] || !kv[2]) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim();
    // List directives may be repeated.
    current[key] = /^(address|dns|allowedips)$/.test(key) && current[key] ? `${current[key]},${val}` : val;
  }
  const i = iface ?? {};
  const addresses = i.address ? split(i.address) : undefined;
  if (addresses?.some((a) => ipaddr(a))) return 'Address setting is invalid';
  const dns = i.dns ? split(i.dns) : undefined;
  if (dns?.some((a) => ipNomask(a))) return 'DNS setting is invalid';
  if (!i.privatekey || !isWgKey(i.privatekey)) return 'PrivateKey setting is missing or invalid';
  if (port(i.listenport ?? '0')) return 'ListenPort setting is invalid';
  const out: WgPeerConf[] = [];
  for (const p of peers) {
    if (p.publickey !== undefined && !isWgKey(p.publickey)) return 'PublicKey setting is invalid';
    if (p.presharedkey !== undefined && !isWgKey(p.presharedkey)) return 'PresharedKey setting is invalid';
    const allowedIps = p.allowedips ? split(p.allowedips) : ['0.0.0.0/0', '::/0'];
    if (allowedIps.some((a) => ipaddr(a))) return 'AllowedIPs setting is invalid';
    let endpoint: WgPeerConf['endpoint'];
    if (p.endpoint) {
      const m = /^\[([a-fA-F0-9:]+)\]:(\d+)$/.exec(p.endpoint) ?? /^(.+):(\d+)$/.exec(p.endpoint);
      if (!m?.[1] || !m[2] || host(m[1]) || port(m[2])) return 'Endpoint setting is invalid';
      endpoint = { host: m[1], port: m[2] };
    }
    const keepalive =
      p.persistentkeepalive === 'off' || p.persistentkeepalive === '0' ? undefined : p.persistentkeepalive;
    if (port(keepalive ?? '0')) return 'PersistentKeepAlive setting is invalid';
    out.push({ publicKey: p.publickey, presharedKey: p.presharedkey, allowedIps, endpoint, keepalive });
  }
  return { privateKey: i.privatekey, listenPort: i.listenport, addresses, dns, peers: out };
}

export interface PeerExport {
  // The peer's own keys and settings from its UCI section.
  privateKey: string;
  presharedKey: string;
  endpointPort: string;
  keepalive: string;
  // This router's interface.
  publicKey: string;
  listenPort: string;
  // Chosen in the export dialog.
  endpoint: string;
  allowedIps: string[];
  addresses: string[];
  dns: string[];
}

export function buildPeerConfig(x: PeerExport): string {
  const endpoint = x.endpoint.includes(':') ? `[${x.endpoint}]` : x.endpoint;
  return [
    '[Interface]',
    `PrivateKey = ${x.privateKey}`,
    x.addresses.length ? `Address = ${x.addresses.join(', ')}` : '# Address not defined',
    x.endpointPort ? `ListenPort = ${x.endpointPort}` : '# ListenPort not defined',
    x.dns.length ? `DNS = ${x.dns.join(', ')}` : '# DNS not defined',
    '',
    '[Peer]',
    `PublicKey = ${x.publicKey}`,
    x.presharedKey ? `PresharedKey = ${x.presharedKey}` : '# PresharedKey not used',
    x.allowedIps.length ? `AllowedIPs = ${x.allowedIps.join(', ')}` : '# AllowedIPs not defined',
    endpoint ? `Endpoint = ${endpoint}:${x.listenPort || '51820'}` : '# Endpoint not defined',
    x.keepalive ? `PersistentKeepAlive = ${x.keepalive}` : '# PersistentKeepAlive not defined',
  ].join('\n');
}

// A peer may use the addresses of the imported remote interface as single-host allowed IPs.
export const hostRoutes = (addresses: string[]) =>
  addresses.map((a) => {
    const ip = a.split('/')[0] ?? a;
    return `${ip}/${ip.includes(':') ? 128 : 32}`;
  });
