import { expect, test } from 'bun:test';
import { bundle } from './deploy.ts';
import { readTar, writeTar } from './tar.ts';

test('bundles the UI, the start-page redirect, the rpcd ACL, the executable plugin and the installer', () => {
  const entries = bundle();
  const names = entries.map((e) => e.name);
  expect(names).toContain('install.sh');
  expect(names).toContain('www/ui/index.html');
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
