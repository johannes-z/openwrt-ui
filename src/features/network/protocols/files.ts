import { call, exec, readFile, RpcError, UBUS_NOT_FOUND, UBUS_PERMISSION_DENIED } from '../../../lib/rpc';

// rpcd only says "Permission denied"; naming the path or command tells the admin which ACL grant is missing.
export async function granted<T>(what: string, p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_PERMISSION_DENIED)
      throw new Error(`Permission denied for ${what}: the router's ACL does not grant it`, { cause: e });
    throw e;
  }
}

export async function run(command: string, args: string[]) {
  const line = [command, ...args].join(' ');
  const r = await granted(line, exec(command, args));
  if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || `${line} exited with code ${r.code}`);
  return r.stdout;
}

export const read = (path: string) => granted(path, readFile(path));

// Mode 0600 because these hold keys and certificates.
export const writeSecret = (path: string, data: string) =>
  granted(path, call('file', 'write', { path, data, mode: 0o600 }));

export async function removeFile(path: string) {
  try {
    await granted(path, call('file', 'remove', { path }));
  } catch (e) {
    if (!(e instanceof RpcError && e.code === UBUS_NOT_FOUND)) throw e;
  }
}

export async function listDir(path: string): Promise<string[]> {
  try {
    const r = await granted(path, call<{ entries?: { name: string }[] }>('file', 'list', { path }));
    return (r.entries ?? []).map((x) => x.name);
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
    throw e;
  }
}

const IFACE = /^[A-Za-z0-9_]{1,15}$/;

// Interface names cannot hold '.' or '/', and file names lose both, so every path stays directly inside `dir`.
export function fileIn(dir: string, iface: string, name: string): string {
  if (!IFACE.test(iface)) throw new Error(`Invalid interface name "${iface}"`);
  const clean = name.replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^\.+/, '');
  if (!clean) throw new Error('Invalid file name');
  return `${dir}/${iface}_${clean}`;
}
