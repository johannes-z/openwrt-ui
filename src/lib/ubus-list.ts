import { list } from './rpc';

const cache = new Map<string, Promise<ReadonlySet<string>>>();

// Installed daemons change only with package installs, so the method list is fetched once per page load.
export function ubusMethods(object: string): Promise<ReadonlySet<string>> {
  let p = cache.get(object);
  if (!p) {
    p = list(object).then(
      (m) => new Set(m.keys()),
      (e: unknown) => {
        cache.delete(object);
        throw e;
      },
    );
    cache.set(object, p);
  }
  return p;
}
