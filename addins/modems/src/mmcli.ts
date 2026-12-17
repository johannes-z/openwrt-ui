import { run } from '@openwrt-ui/sdk';

interface MmModem {
  device: string;
  label: string;
}

const MMCLI = '/usr/bin/mmcli';

async function mmcli(args: string[]): Promise<unknown> {
  return JSON.parse(await run(MMCLI, args));
}

const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v)) : {};
const text = (v: unknown) => (typeof v === 'string' ? v : '');

// modemmanager_helper.getModems: `mmcli -L -J` lists D-Bus paths, `mmcli -m <index> -J` describes each modem.
export function parseModem(json: unknown): MmModem | undefined {
  const generic = record(record(record(json).modem).generic);
  const device = text(generic.device);
  return device ? { device, label: `${text(generic.manufacturer)} - ${text(generic.model)}` } : undefined;
}

export function modemIndexes(json: unknown): string[] {
  const list = record(json)['modem-list'];
  return (Array.isArray(list) ? list : []).map((p) => text(p).split('/').pop() ?? '').filter((i) => /^\d+$/.test(i));
}

export async function mmModems(): Promise<MmModem[]> {
  const indexes = modemIndexes(await mmcli(['-L', '-J']));
  const modems = await Promise.all(indexes.map(async (i) => parseModem(await mmcli(['-m', i, '-J']))));
  return modems.filter((m) => m !== undefined);
}
