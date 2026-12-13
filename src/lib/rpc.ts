// JSON-RPC client for uhttpd-mod-ubus (POST /ubus), the same transport LuCI uses.

export const NULL_SID = '00000000000000000000000000000000';

const UBUS_STATUS = [
  'OK',
  'Invalid command',
  'Invalid argument',
  'Method not found',
  'Not found',
  'No data',
  'Permission denied',
  'Timeout',
  'Not supported',
  'Unknown error',
  'Connection failed',
];

export const UBUS_NOT_FOUND = 4;
export const UBUS_NO_DATA = 5;
export const UBUS_PERMISSION_DENIED = 6;
const JSONRPC_ACCESS_DENIED = -32002;

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly target: string,
  ) {
    super(`${target}: ${message}`);
  }
}

export class SessionExpiredError extends Error {
  constructor() {
    super('Session expired');
  }
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Params = Record<string, unknown>;

interface Pending {
  object: string;
  method: string;
  params: Params;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

interface RpcResponse {
  id: number;
  result?: [number, Json?];
  error?: { code: number; message: string };
}

let sid: string | undefined;
let queue: Pending[] = [];
let onExpired: () => void = () => {};

export const session = {
  get id() {
    return (sid ??= sessionStorage.getItem('sid') ?? NULL_SID);
  },
  set(id: string) {
    sid = id;
    if (id === NULL_SID) sessionStorage.removeItem('sid');
    else sessionStorage.setItem('sid', id);
  },
  onExpired(fn: () => void) {
    onExpired = fn;
  },
};

// Calls issued in the same tick share one HTTP request (ubus JSON-RPC accepts batches).
export function call<T = Record<string, unknown>>(object: string, method: string, params: Params = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (queue.length === 0) queueMicrotask(() => void flush());
    queue.push({ object, method, params, resolve: resolve as (v: unknown) => void, reject });
  });
}

async function flush() {
  const batch = queue;
  queue = [];
  const body = batch.map((c, id) => ({
    jsonrpc: '2.0',
    id,
    method: 'call',
    params: [session.id, c.object, c.method, c.params],
  }));
  let replies: RpcResponse[];
  try {
    const res = await fetch('/ubus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 404) {
      throw new Error(
        'No ubus endpoint at /ubus. On a router, install uhttpd-mod-ubus; in development, use `bun run mock` or set ROUTER.',
      );
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    replies = (await res.json()) as RpcResponse[];
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    for (const c of batch) c.reject(err);
    return;
  }
  let expired = false;
  for (const r of replies) {
    const c = batch[r.id];
    if (!c) continue;
    const target = `${c.object}.${c.method}`;
    if (r.error) {
      if (r.error.code === JSONRPC_ACCESS_DENIED && session.id !== NULL_SID) {
        expired = true;
        c.reject(new SessionExpiredError());
      } else c.reject(new RpcError(r.error.code, r.error.message, target));
      continue;
    }
    const [code, data] = r.result ?? [9];
    if (code === 0) c.resolve(data ?? {});
    else c.reject(new RpcError(code, UBUS_STATUS[code] ?? `Status ${code}`, target));
  }
  if (expired) onExpired();
}

export async function login(username: string, password: string) {
  session.set(NULL_SID);
  const r = await call<{ ubus_rpc_session: string }>('session', 'login', { username, password });
  session.set(r.ubus_rpc_session);
}

export async function logout() {
  try {
    await call('session', 'destroy', {});
  } finally {
    session.set(NULL_SID);
  }
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export async function exec(command: string, params: string[] = []): Promise<ExecResult> {
  const r = await call<Partial<ExecResult>>('file', 'exec', { command, params });
  return { code: r.code ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

// A missing file (e.g. no crontab yet) reads as empty, matching how the files are used.
export async function readFile(path: string): Promise<string> {
  try {
    return (await call<{ data: string }>('file', 'read', { path })).data;
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return '';
    throw e;
  }
}

export function writeFile(path: string, data: string) {
  return call('file', 'write', { path, data });
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
