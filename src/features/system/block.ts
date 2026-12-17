export interface BlockDevice {
  dev: string;
  uuid?: string;
  label?: string;
  type?: string;
  mount?: string;
  size?: number;
}

// "/dev/sda1: UUID="…" LABEL="…" TYPE="ext4"" lines; sizes come from /proc/partitions (1 KiB blocks).
export function parseBlockInfo(info: string, partitions: string, swaps = ''): BlockDevice[] {
  const sizes = new Map<string, number>();
  for (const line of partitions.split('\n')) {
    const m = /^\s*\d+\s+\d+\s+(\d+)\s+(\S+)\s*$/.exec(line);
    if (m?.[1] && m[2]) sizes.set(m[2], Number(m[1]) * 1024);
  }
  const out: BlockDevice[] = [];
  for (const line of info.split('\n')) {
    const name = /^\/dev\/([^:]+):/.exec(line)?.[1];
    if (!name) continue;
    const attrs = new Map([...line.matchAll(/ (\w+)="([^"]*)"/g)].map((m) => [(m[1] ?? '').toLowerCase(), m[2] ?? '']));
    out.push({
      dev: `/dev/${name}`,
      uuid: attrs.get('uuid') || undefined,
      label: attrs.get('label') || undefined,
      type: attrs.get('type') || undefined,
      mount: attrs.get('mount') || undefined,
      size: sizes.get(name),
    });
  }
  for (const line of swaps.split('\n').slice(1)) {
    const m = /^(\/\S+)\s+\S+\s+(\d+)/.exec(line);
    if (m?.[1] && m[2] && !out.some((d) => d.dev === m[1]))
      out.push({ dev: m[1], type: 'swap', size: Number(m[2]) * 1024 });
  }
  return out;
}

const isVirtual = (d: BlockDevice) => /^\/dev\/(dm-|md)/.test(d.dev);
const isFlash = (d: BlockDevice) => /^\/dev\/(mtdblock|ubi|ubiblock)\d/.test(d.dev);

// LuCI's ranking: mounted devices first, then device-mapper/RAID, then by name.
export function rankDevices(devs: BlockDevice[]): BlockDevice[] {
  return [...devs].sort(
    (a, b) =>
      Number(!!b.mount) - Number(!!a.mount) ||
      Number(isVirtual(b)) - Number(isVirtual(a)) ||
      a.dev.localeCompare(b.dev),
  );
}

export function uniqueBy(devs: BlockDevice[], key: 'uuid' | 'label', skipFlash = false): BlockDevice[] {
  const seen = new Set<string>();
  return rankDevices(devs).filter((d) => {
    const v = d[key];
    if (!v || (skipFlash && isFlash(d))) return false;
    const id = key === 'uuid' ? v.toLowerCase() : v;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export { isFlash };

interface MountPoint {
  device: string;
  mount: string;
  size: number;
  used: number;
  avail: number;
}

// `df -kP` output; 1 KiB blocks.
export function parseDf(text: string): MountPoint[] {
  return text
    .split('\n')
    .slice(1)
    .flatMap((line) => {
      const m = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$/.exec(line.trim());
      if (!m?.[1] || !m[5] || Number(m[2]) === 0) return [];
      return [
        { device: m[1], mount: m[5], size: Number(m[2]) * 1024, used: Number(m[3]) * 1024, avail: Number(m[4]) * 1024 },
      ];
    });
}

// The system's own mounts cannot be unmounted from the UI, as in LuCI.
export const canUnmount = (mount: string) => !/^\/(overlay|rom|tmp(?:\/.+)?|dev(?:\/.+)?|)$/.test(mount);

// /proc/filesystems marks virtual ones with "nodev"; /etc/filesystems lists extra probe types.
export function filesystems(proc: string, etc = ''): string[] {
  const set = new Set<string>();
  for (const l of proc.split('\n')) if (l.trim() && !l.startsWith('nodev')) set.add(l.trim());
  for (const l of etc.split('\n')) if (l.trim()) set.add(l.trim());
  return [...set].sort();
}
