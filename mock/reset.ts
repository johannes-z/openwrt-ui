import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

for (const d of readdirSync(import.meta.dirname).filter((n) => n.startsWith('.state')))
  rmSync(join(import.meta.dirname, d), { recursive: true, force: true });
console.log(
  'Mock state reset; the next `bun run mock` starts from the profile seed (mock/seed or mock/seed-<profile>).',
);
