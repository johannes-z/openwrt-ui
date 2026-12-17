import { normMac } from '../../../lib/net';
import { call, exec, isUbusMissing, session } from '../../../lib/rpc';
import { parseNeighbours } from '../iproute';
import type { Country, Freq, RadioStatus, ScanResult, TxPower } from './types';

// A radio whose phy is gone answers "not found"; that shows as no options instead of breaking the page.
async function results<T>(method: string, device: string): Promise<T[]> {
  try {
    return (await call<{ results?: T[] }>('iwinfo', method, { device })).results ?? [];
  } catch (e) {
    if (isUbusMissing(e)) return [];
    throw e;
  }
}

export const freqlist = (device: string) => results<Freq>('freqlist', device);
export const txpowerlist = (device: string) => results<TxPower>('txpowerlist', device);
export const countrylist = (device: string) => results<Country>('countrylist', device);
export const scan = (device: string) => results<ScanResult>('scan', device);

export const wirelessStatus = () => call<Record<string, RadioStatus>>('owui', 'wirelessStatus');

// Same arguments as LuCI's Disconnect: deauthenticate, reason 5 (AP busy), ban for 60 s.
export const disconnect = (ifname: string, mac: string) =>
  call(`hostapd.${ifname}`, 'del_client', { addr: mac, deauth: true, reason: 5, ban_time: 60000 });

export const wpsStart = (ifname: string) => call(`hostapd.${ifname}`, 'wps_start');
export const wpsCancel = (ifname: string) => call(`hostapd.${ifname}`, 'wps_cancel');

export async function restartRadio(radio: string) {
  const r = await exec('/sbin/wifi', ['up', radio]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `wifi up ${radio} failed with code ${r.code}`);
}

// LuCI's FileUpload widget stores certificates and keys below /etc/luci-uploads.
export async function uploadCert(file: File): Promise<string> {
  const path = `/etc/luci-uploads/${file.name.replace(/[^\w.-]/g, '_')}`;
  const form = new FormData();
  form.append('sessionid', session.id);
  form.append('filename', path);
  form.append('filedata', file);
  const res = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Upload failed: HTTP ${res.status} ${await res.text()}`);
  return path;
}

export async function neighbors6(): Promise<Map<string, string>> {
  const r = await exec('/sbin/ip', ['-6', 'neigh', 'show']);
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'ip -6 neigh show failed');
  return new Map(parseNeighbours(r.stdout).map((n) => [normMac(n.mac), n.ip]));
}
