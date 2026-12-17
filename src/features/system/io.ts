import { call, exec, RpcError, session, UBUS_NOT_FOUND } from '../../lib/rpc';
import * as uci from '../../lib/uci';

interface DirEntry {
  name: string;
  type: string;
  size: number;
}

// A missing directory lists as empty, like a missing file reads as empty in readFile.
export async function listDir(path: string): Promise<DirEntry[]> {
  try {
    return (await call<{ entries?: DirEntry[] }>('file', 'list', { path })).entries ?? [];
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
    throw e;
  }
}

// Optional procfs or config files (e.g. /proc/mtd on eMMC devices) read as empty; any other failure is an error.
export async function catOptional(path: string): Promise<string> {
  const r = await exec('/bin/cat', [path]);
  if (r.code === 0) return r.stdout;
  if (/No such file or directory/.test(r.stderr)) return '';
  throw new Error(r.stderr || `cat ${path} failed with code ${r.code}`);
}

export function removeFile(path: string) {
  return call('file', 'remove', { path });
}

// rpcd's file.write passes `mode` to open(2) with umask 0, so it applies when the file is created.
export function writeFileMode(path: string, data: string, mode: number) {
  return call('file', 'write', { path, data, mode });
}

async function cgi(endpoint: string, body: URLSearchParams | FormData): Promise<Response> {
  const res = await fetch(`/cgi-bin/${endpoint}`, { method: 'POST', body });
  if (res.status === 403) throw new Error(`${endpoint}: permission denied`);
  if (!res.ok) throw new Error(`${endpoint}: HTTP ${res.status} ${res.statusText}`);
  return res;
}

const form = (fields: Record<string, string>) => new URLSearchParams({ sessionid: session.id, ...fields });

// cgi-io streams the output, so neither ubus' 1 MiB message limit nor rpcd's 120 s exec timeout applies; it reports no exit code.
export async function execDirect(command: string, params: string[], withStderr = false): Promise<string> {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/(\s)/g, '\\$1');
  const res = await cgi(
    'cgi-exec',
    form({ command: [command, ...params].map(esc).join(' '), stderr: withStderr ? '1' : '0' }),
  );
  return res.text();
}

export async function downloadFile(path: string, filename: string) {
  const res = await cgi('cgi-download', form({ path, filename }));
  saveBlob(await res.blob(), filename);
}

export async function downloadBackup() {
  const res = await cgi('cgi-backup', form({}));
  saveBlob(await res.blob(), `backup-${new Date().toISOString().slice(0, 10)}.tar.gz`);
}

export interface Uploaded {
  size?: number;
  checksum?: string;
  sha256sum: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

// cgi-io reports failures with HTTP 200 and {"message": …, "failure": […]}.
export async function upload(path: string, file: Blob): Promise<Uploaded> {
  const body = new FormData();
  body.append('sessionid', session.id);
  body.append('filename', path);
  body.append('filedata', file);
  const reply: unknown = await (await cgi('cgi-upload', body)).json();
  if (!isRecord(reply)) throw new Error('Upload failed: unexpected reply');
  if ('failure' in reply)
    throw new Error(`Upload failed: ${typeof reply.message === 'string' ? reply.message : 'unknown error'}`);
  if (typeof reply.sha256sum !== 'string') throw new Error('Upload failed: no checksum in the reply');
  return {
    sha256sum: reply.sha256sum,
    size: typeof reply.size === 'number' ? reply.size : undefined,
    checksum: typeof reply.checksum === 'string' ? reply.checksum : undefined,
  };
}

export function saveBlob(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// A config file that only exists once its package created it, e.g. attendedsysupgrade or fstab.
export async function optionalConfig(name: string): Promise<uci.Section[]> {
  try {
    return await uci.load(name);
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
    throw e;
  }
}
