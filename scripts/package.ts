// Writes release/openwrt-ui and release/openwrt-ui-addin-<id> for CI to archive: `bun scripts/package.ts release`.
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addinIds } from './build-addins.ts';
import { addinBundle, bundle } from './deploy.ts';
import type { TarEntry } from './tar.ts';

const out = process.argv[2];
if (!out) {
  console.error('Usage: bun scripts/package.ts <output directory>');
  process.exit(1);
}

function write(dir: string, entries: TarEntry[]) {
  rmSync(dir, { recursive: true, force: true });
  for (const entry of entries) {
    const path = join(dir, entry.name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, entry.data);
    chmodSync(path, entry.mode ?? 0o644);
  }
  copyFileSync(join(import.meta.dirname, '..', 'LICENSE'), join(dir, 'LICENSE'));
  console.log(`Packaged ${dir}`);
}

write(join(out, 'openwrt-ui'), bundle());
for (const id of addinIds()) write(join(out, `openwrt-ui-addin-${id}`), addinBundle(id));
