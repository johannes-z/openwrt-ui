// A /ubus endpoint and sessionStorage for tests, which run without a browser or router.

export type Reply = { result: [number, unknown?] } | { error: { code: number; message: string } };
export type Answer = (object: string, method: string, sid: string) => Reply;

export class MemoryStorage implements Storage {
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

export const realFetch = globalThis.fetch;

// A /ubus endpoint that answers each call of a batch with `answer`, after `before` resolves.
export function serve(answer: Answer, before: Promise<void> = Promise.resolve()) {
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
