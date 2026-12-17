import { useEffect, useRef, useState } from 'preact/hooks';
import { errorText } from './rpc';
import * as uci from './uci';

export type AsyncState<T> =
  | { status: 'loading'; data?: undefined; error?: undefined }
  | { status: 'ready'; data: T; error?: undefined }
  | { status: 'error'; data?: T; error: string };

// Runs `fn` on mount, when `deps` change, every `interval` ms, and whenever staged UCI data changes.
// Previous data is kept while refreshing so the page never flashes back to a loading state.
export function useData<T>(fn: () => Promise<T>, deps: unknown[] = [], interval = 0) {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => uci.subscribe(() => setTick((t) => t + 1)), []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      fnRef
        .current()
        .then(
          (data) => alive && setState({ status: 'ready', data }),
          (e: unknown) => alive && setState((s) => ({ status: 'error', data: s.data, error: errorText(e) })),
        )
        .finally(() => {
          if (alive && interval > 0) timer = setTimeout(run, document.hidden ? interval * 4 : interval);
        });
    };
    run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [...deps, tick, interval]);

  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function useConfigs<const K extends string>(...names: K[]) {
  return useData(async () => {
    const loaded = await Promise.all(names.map((n) => uci.load(n)));
    return Object.fromEntries(names.map((n, i) => [n, loaded[i] ?? []])) as Record<K, uci.Section[]>;
  }, [names.join()]);
}

export function usePendingCount() {
  const [n, setN] = useState(uci.pendingCount());
  useEffect(() => uci.subscribe(() => setN(uci.pendingCount())), []);
  return n;
}

// The hash route split into path and query, e.g. #/firewall/rules?zone=lan; re-renders when either changes.
export const routePath = (hash: string) => hash.replace(/^#/, '').split('?')[0] || '/';

export function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return { path: routePath(hash), params: new URLSearchParams(hash.split('?')[1] ?? '') };
}

export function setRouteParam(name: string, value: string) {
  const [path = '', query = ''] = location.hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  if (value) params.set(name, value);
  else params.delete(name);
  const q = params.toString();
  location.hash = q ? `${path}?${q}` : path;
}
