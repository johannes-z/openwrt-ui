import { afterEach, beforeEach, expect, test } from 'bun:test';
import { call, login, session, SessionExpiredError } from './rpc';

type Reply = { result: [number, unknown?] } | { error: { code: number; message: string } };
type Answer = (object: string, method: string, sid: string) => Reply;

class MemoryStorage implements Storage {
  [name: string]: unknown;
  #items = new Map<string, string>();
  get length() {
    return this.#items.size;
  }
  clear() {
    this.#items.clear();
  }
  getItem(key: string) {
    return this.#items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.#items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.#items.delete(key);
  }
  setItem(key: string, value: string) {
    this.#items.set(key, value);
  }
}

const SID_A = 'a'.repeat(32);
const SID_B = 'b'.repeat(32);
const ACCESS_DENIED: Reply = { error: { code: -32002, message: 'Access denied' } };
const realFetch = globalThis.fetch;

// A /ubus endpoint that answers each call of a batch with `answer`, after `before` resolves.
function serve(answer: Answer, before: Promise<void> = Promise.resolve()) {
  globalThis.fetch = Object.assign(
    async (_: RequestInfo | URL, init?: RequestInit) => {
      await before;
      const calls = JSON.parse(typeof init?.body === 'string' ? init.body : '[]') as {
        id: number;
        params: [string, string, string];
      }[];
      return Response.json(
        calls.map((c) => ({ jsonrpc: '2.0', id: c.id, ...answer(c.params[1], c.params[2], c.params[0]) })),
      );
    },
    { preconnect: realFetch.preconnect },
  );
}

const loginAs =
  (sid: string): Answer =>
  (object, method) =>
    object === 'session' && method === 'login'
      ? { result: [0, { ubus_rpc_session: sid, timeout: 60 }] }
      : { result: [0, {}] };

beforeEach(() => {
  globalThis.sessionStorage = new MemoryStorage();
  serve(loginAs(SID_A));
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test('every answered call moves the expiry to a full timeout from now', async () => {
  await login('root', 'pw');
  expect(session.username).toBe('root');
  const first = session.expiresAt;
  await Bun.sleep(20);
  await call('system', 'board');
  expect(session.expiresAt).toBeGreaterThan(first);
  expect(session.expiresAt - Date.now()).toBeGreaterThan(59_000);
});

test('an access-denied reply reports the expired session', async () => {
  await login('root', 'pw');
  let expired = 0;
  session.onExpired(() => expired++);
  serve(() => ACCESS_DENIED);
  expect(await call('system', 'board').catch((e: unknown) => e)).toBeInstanceOf(SessionExpiredError);
  expect(expired).toBe(1);
});

test('a late reply for a replaced session does not end the new one', async () => {
  await login('root', 'pw');
  let expired = 0;
  session.onExpired(() => expired++);
  let release = () => {};
  serve(() => ACCESS_DENIED, new Promise<void>((r) => (release = r)));
  const stale = call('system', 'board').catch((e: unknown) => e);
  await Bun.sleep(0);
  serve((object, method, sid) => (sid === SID_A ? ACCESS_DENIED : loginAs(SID_B)(object, method, sid)));
  await login('root', 'pw');
  release();
  expect(await stale).toBeInstanceOf(SessionExpiredError);
  expect(expired).toBe(0);
  expect(session.id).toBe(SID_B);
});
