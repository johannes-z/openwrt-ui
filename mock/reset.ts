import { rmSync } from 'node:fs';
import { join } from 'node:path';

rmSync(join(import.meta.dirname, '.state'), { recursive: true, force: true });
console.log('Mock state reset; the next `bun run mock` starts from mock/seed.');
