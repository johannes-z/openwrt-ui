import { useData } from './hooks';
import { call } from './rpc';

// Whether this session may stage and apply changes; read-only logins lack write access to uci.
export function useCanWrite() {
  const r = useData(() =>
    call<{ access: boolean }>('session', 'access', { scope: 'ubus', object: 'uci', function: 'set' }),
  );
  return r.data?.access;
}
