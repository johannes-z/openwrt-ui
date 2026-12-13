import { afterAll, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundle } from './deploy.ts';
import { readTar, writeTar } from './tar.ts';

// A stand-in build output, so the test runs before (and without) `bun run build`, as in CI.
const root = mkdtempSync(join(tmpdir(), 'owui-bundle-'));
cpSync(join(import.meta.dirname, '..', 'openwrt', 'files'), join(root, 'openwrt', 'files'), { recursive: true });
mkdirSync(join(root, 'dist', 'assets'), { recursive: true });
writeFileSync(join(root, 'dist', 'index.html'), '<!doctype html>');
writeFileSync(join(root, 'dist', 'assets', 'app.js'), '');

afterAll(() => rmSync(root, { recursive: true, force: true }));

test('bundles the UI, the start-page redirect, the rpcd ACL, the executable plugin and the installer', () => {
  const entries = bundle(root);
  const names = entries.map((e) => e.name);
  expect(names).toContain('install.sh');
  expect(names).toContain('www/ui/index.html');
  expect(names).toContain('www/ui/assets/app.js');
  expect(names).toContain('www/index.html');
  expect(names).toContain('usr/share/rpcd/acl.d/openwrt-ui.json');
  expect(names.every((n) => !n.includes('\\'))).toBe(true);

  const tar = writeTar(entries);
  expect(readTar(tar).get('usr/libexec/rpcd/owui')?.toString()).toContain('setPassword');
  const pluginHeader = entries.findIndex((e) => e.name === 'usr/libexec/rpcd/owui');
  let off = 0;
  for (let i = 0; i < pluginHeader; i++) off += 512 + Math.ceil((entries[i]?.data.length ?? 0) / 512) * 512;
  expect(tar.toString('latin1', off + 100, off + 107)).toBe('0000755');
});
