import { useData } from '../../../lib/hooks';
import { listDir } from './files';

export type ModemKind = 'ppp' | 'cdc-wdm' | 'ncm';

const PATTERNS: Record<ModemKind, RegExp> = {
  ppp: /^(tty[A-Z]|cdc-wdm|\d+$)/,
  'cdc-wdm': /^cdc-wdm/,
  ncm: /^(ttyUSB|cdc-wdm)/,
};

async function list(path: string, pattern: RegExp): Promise<string[]> {
  return (await listDir(path)).filter((n) => pattern.test(n)).map((n) => `${path}/${n}`);
}

// Device node suggestions as LuCI lists them; /dev/tts only exists on old devfs-style systems.
async function modemDevices(kind: ModemKind): Promise<string[]> {
  const pattern = PATTERNS[kind];
  const dev = await list('/dev', pattern);
  const tts = kind === 'ppp' ? await list('/dev/tts', pattern) : [];
  return [...dev, ...tts].sort();
}

export function useModemDevices(kind: ModemKind) {
  const r = useData(() => modemDevices(kind), [kind]);
  return { devices: r.data ?? [], error: r.error && `No device suggestions: ${r.error}` };
}
