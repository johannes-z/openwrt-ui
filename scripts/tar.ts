// Minimal ustar archives: enough for sysupgrade backups and for shipping the UI to a router's busybox tar.

export interface TarEntry {
  name: string;
  data: Buffer;
  mode?: number;
}

const octal = (b: Buffer, start: number, len: number) =>
  parseInt(
    b
      .toString('latin1', start, start + len)
      .replace(/\0.*$/s, '')
      .trim() || '0',
    8,
  );
const text = (b: Buffer, start: number, len: number) => b.toString('utf8', start, start + len).replace(/\0.*$/s, '');
const field = (n: number, width: number) => `${n.toString(8).padStart(width - 1, '0')}\0`;

export function readTar(tar: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let longName: string | undefined;
  for (let off = 0; off + 512 <= tar.length;) {
    const h = tar.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    const size = octal(h, 124, 12);
    const type = String.fromCharCode(h[156] ?? 48);
    const data = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    // GNU tar stores paths over 100 bytes in a preceding 'L' entry.
    if (type === 'L') {
      longName = text(data, 0, data.length);
      continue;
    }
    const prefix = text(h, 345, 155);
    const name = (longName ?? (prefix ? `${prefix}/${text(h, 0, 100)}` : text(h, 0, 100))).replace(/^\.?\//, '');
    longName = undefined;
    if (type === '0' || type === '\0') files.set(name, Buffer.from(data));
  }
  return files;
}

export function writeTar(entries: TarEntry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const { name, data, mode = 0o644 } of entries) {
    if (Buffer.byteLength(name) > 100) throw new Error(`Path too long for a ustar header: ${name}`);
    const h = Buffer.alloc(512);
    h.write(name, 0, 100);
    h.write(field(mode, 8), 100);
    h.write(field(0, 8), 108);
    h.write(field(0, 8), 116);
    h.write(field(data.length, 12), 124);
    h.write(field(Math.floor(Date.now() / 1000), 12), 136);
    h.write('        ', 148);
    h.write('0', 156);
    h.write('ustar\0' + '00', 257);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}
