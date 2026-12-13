import { useState } from 'preact/hooks';
import type { Options, UciValue } from './uci';

const TRUE = ['1', 'on', 'true', 'yes', 'enabled'];

// Local edit buffer for one UCI section; nothing is staged until the caller saves it with uci.saveDiff.
export function useDraft(initial: Options) {
  const [draft, setDraft] = useState(initial);
  const str = (k: string) => {
    const v = draft[k];
    return Array.isArray(v) ? v.join(' ') : (v ?? '');
  };
  const arr = (k: string) => {
    const v = draft[k];
    return Array.isArray(v) ? v : v ? v.split(/\s+/) : [];
  };
  const flag = (k: string, dflt = false) => (draft[k] === undefined ? dflt : TRUE.includes(str(k)));
  const set = (k: string, v: UciValue) => setDraft((d) => ({ ...d, [k]: v }));
  // Writes '1'/'0', or clears the option when the new value equals the default, keeping configs minimal.
  const setFlag = (k: string, on: boolean, dflt = false) => set(k, on === dflt ? '' : on ? '1' : '0');
  return { draft, str, arr, flag, set, setFlag };
}
