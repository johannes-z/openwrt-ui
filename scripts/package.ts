// Writes the release folder that CI zips: `bun scripts/package.ts release/openwrt-ui`.
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bundle } from './deploy.ts';

const out = process.argv[2];
if (!out) {
  console.error('Usage: bun scripts/package.ts <output directory>');
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
for (const entry of bundle()) {
  const path = join(out, entry.name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, entry.data);
  chmodSync(path, entry.mode ?? 0o644);
}
copyFileSync(join(import.meta.dirname, '..', 'LICENSE'), join(out, 'LICENSE'));
console.log(`Packaged ${out}`);
