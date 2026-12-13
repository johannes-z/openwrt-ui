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

// LuCI's session lifetime; rpcd's own default of 300 s ends sessions while someone is still filling in a form.
const SESSION_TIMEOUT = 3600;

let sid: string | undefined;
let queue: Pending[] = [];
let onExpired: () => void = () => {};
// rpcd restarts a session's idle timer on every call made with it, so the last answered call marks activity.
let lastActive = Date.now();

export const session = {
  get id() {
    return (sid ??= sessionStorage.getItem('sid') ?? NULL_SID);
  },
  get username() {
    return sessionStorage.getItem('user') ?? '';
  },
  // When rpcd drops the session unless another call is made before.
  get expiresAt() {
    return lastActive + Number(sessionStorage.getItem('timeout') ?? SESSION_TIMEOUT) * 1000;
  },
  start(id: string, username: string, timeout: number) {
    sid = id;
    lastActive = Date.now();
    sessionStorage.setItem('sid', id);
    sessionStorage.setItem('user', username);
    sessionStorage.setItem('timeout', String(timeout));
  },
  clear() {
    sid = NULL_SID;
    sessionStorage.removeItem('sid');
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
  const used = session.id;
  const body = batch.map((c, id) => ({
    jsonrpc: '2.0',
    id,
    method: 'call',
    params: [used, c.object, c.method, c.params],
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
      if (r.error.code === JSONRPC_ACCESS_DENIED && used !== NULL_SID) {
        expired = true;
        c.reject(new SessionExpiredError());
      } else c.reject(new RpcError(r.error.code, r.error.message, target));
      continue;
    }
    const [code, data] = r.result ?? [9];
    if (code === 0) c.resolve(data ?? {});
    else c.reject(new RpcError(code, UBUS_STATUS[code] ?? `Status ${code}`, target));
  }
  // Replies for a session replaced in the meantime (e.g. by logging in again) say nothing about the current one.
  if (used !== session.id) return;
  if (expired) onExpired();
  else lastActive = Date.now();
}

export async function login(username: string, password: string) {
  session.clear();
  const r = await call<{ ubus_rpc_session: string; timeout: number }>('session', 'login', {
    username,
    password,
    timeout: SESSION_TIMEOUT,
  });
  session.start(r.ubus_rpc_session, username, r.timeout);
}

export async function logout() {
  try {
    await call('session', 'destroy', {});
  } finally {
    session.clear();
  }
}

// Any call restarts rpcd's idle timer; session.access is the cheapest one every login may make.
export function keepAlive() {
  return call('session', 'access', { scope: 'ubus', object: 'session', function: 'access' });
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
