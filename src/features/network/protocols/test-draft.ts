import { setInstalled } from '../../../addins/registry';
import type { Addin } from '../../../addins/types';
import type { Options, UciValue } from '../../../lib/uci';
import { loadProtocol } from './index';
import type { Draft } from './types';

// Same semantics as useDraft, without the component state.
export function draft(initial: Options): Draft {
  const data: Options = { ...initial };
  const str = (k: string) => {
    const v = data[k];
    return Array.isArray(v) ? v.join(' ') : (v ?? '');
  };
  return {
    draft: data,
    str,
    arr: (k) => {
      const v = data[k];
      return Array.isArray(v) ? v : v ? v.split(/\s+/) : [];
    },
    flag: (k, dflt = false) => (data[k] === undefined ? dflt : ['1', 'on', 'true', 'yes', 'enabled'].includes(str(k))),
    set: (k: string, v: UciValue) => {
      data[k] = v;
    },
    setFlag: (k: string, on: boolean, dflt = false) => {
      data[k] = on === dflt ? '' : on ? '1' : '0';
    },
  };
}

// Option names a protocol form flags, loaded through the registry like the editor does (MTU included).
export async function errors(proto: string, opts: Options): Promise<string[]> {
  return Object.entries((await loadProtocol(proto))?.validate?.(draft(opts)) ?? {})
    .filter(([, m]) => m)
    .map(([k]) => k)
    .sort();
}

// Marks add-ins as loaded, as loadAddins does after login.
export const activate = (...addins: Addin[]) =>
  setInstalled({ addins: addins.map((addin) => ({ id: addin.id, state: 'active' as const, addin })) });
