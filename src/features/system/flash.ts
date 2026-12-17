interface MtdPartition {
  index: number;
  name: string;
  size: number;
}

// /proc/mtd: `mtd5: 00010000 00010000 "art"`.
export function parseMtd(text: string): MtdPartition[] {
  return text.split('\n').flatMap((l) => {
    const m = /^mtd(\d+): ([0-9a-f]+) [0-9a-f]+ "(.+)"$/.exec(l.trim());
    return m?.[1] && m[2] && m[3] ? [{ index: Number(m[1]), size: parseInt(m[2], 16), name: m[3] }] : [];
  });
}

// LuCI's findStorageSize: the space a sysupgrade image may occupy, 0 when unknown.
export function storageSize(mtd: string, partitions: string, mounts: string): number {
  let whole = 0;
  let kernel = 0;
  let rootfs = 0;
  for (const p of parseMtd(mtd)) {
    if (['linux', 'firmware'].includes(p.name)) whole = Math.max(whole, p.size);
    else if (['kernel', 'kernel0'].includes(p.name)) kernel = p.size;
    else if (['rootfs', 'rootfs0', 'ubi', 'ubi0'].includes(p.name)) rootfs = p.size;
  }
  if (whole > 0) return whole;
  if (kernel > 0 && rootfs > kernel) return kernel + rootfs;
  // x86 and bcm27xx mount the first partition of the disk sysupgrade writes to on /boot.
  const bootpart = /^\/dev\/(\S+) \/boot /m.exec(mounts)?.[1];
  let bootdisk = '';
  let bootsize = 0;
  for (const l of partitions.split('\n')) {
    const m = /^\s*\d+\s+\d+\s+(\d+)\s+(\S+)$/.exec(l);
    if (!m?.[1] || !m[2]) continue;
    const size = Number(m[1]);
    const name = m[2];
    if (
      bootpart?.startsWith(name) &&
      /^p?\d+$/.test(bootpart.slice(name.length)) &&
      (!bootdisk || name.length < bootdisk.length)
    ) {
      bootdisk = name;
      bootsize = size;
    }
    if (!/\d/.test(name) && size > 2048 && whole === 0) whole = size;
  }
  if (bootsize > 0) whole = bootsize;
  // Sizes are 1 KiB blocks rounded down: a disk with an odd number of sectors holds 512 bytes more.
  return whole > 0 ? whole * 1024 + 512 : 0;
}

// Factory reset (firstboot) needs an overlay to wipe, as on squashfs images.
export const hasRootfsData = (mtd: string, mounts: string) =>
  mtd.includes('"rootfs_data"') || mounts.includes('overlayfs:/overlay / ');
