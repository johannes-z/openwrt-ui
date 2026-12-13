import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBackup, writeBackup } from './backup.ts';
import { UciStore } from './uci-store.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

test('round-trips files through a sysupgrade-style archive', () => {
  const archive = writeBackup([
    ['etc/config/network', Buffer.from("config interface 'lan'\n")],
    ['etc/rc.local', Buffer.from('exit 0\n')],
  ]);
  const files = readBackup(archive);
  expect([...files.keys()]).toEqual(['etc/config/network', 'etc/rc.local']);
  expect(files.get('etc/rc.local')?.toString()).toBe('exit 0\n');
});

test('restore replaces config files and drops staged changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uci-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'system'), "config system 'main'\n\toption hostname 'mock'\n");
  const applied: string[][] = [];
  const uci = new UciStore(dir, (c) => applied.push(c));
  uci.set('system', 'main', { hostname: 'staged' });

  uci.restore(new Map([['system', "config system 'main'\n\toption hostname 'Flint2'\n"]]));

  expect(uci.get('system', 'main', 'hostname')).toEqual({ value: 'Flint2' });
  expect(uci.changes().changes).toEqual({});
  expect(readFileSync(join(dir, 'system'), 'utf8')).toContain('Flint2');
  expect(applied).toEqual([['system']]);
});
