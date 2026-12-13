// sysupgrade backup archives (gzip'd ustar), as produced by `sysupgrade -b` and consumed by `sysupgrade -r`.
import { gunzipSync, gzipSync } from 'node:zlib';
import { readTar, writeTar } from '../scripts/tar.ts';

export function readBackup(gz: Buffer): Map<string, Buffer> {
  return readTar(gunzipSync(gz));
}

export function writeBackup(files: [string, Buffer][]): Buffer {
  return gzipSync(writeTar(files.map(([name, data]) => ({ name, data }))));
}
