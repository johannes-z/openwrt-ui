// Ships the built UI to a router over a single SSH connection: `bun run deploy root@192.168.1.1`.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type TarEntry, writeTar } from './tar.ts';

const ROOT = join(import.meta.dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}

export function bundle(root = ROOT): TarEntry[] {
  const dist = join(root, 'dist');
  const read = (p: string) => readFileSync(join(root, p));
  return [
    ...files(dist).map((f) => ({ name: `www/ui/${relative(dist, f).replaceAll('\\', '/')}`, data: readFileSync(f) })),
    { name: 'www/index.html', data: read('openwrt/files/index.html') },
    { name: 'usr/share/rpcd/acl.d/openwrt-ui.json', data: read('openwrt/files/acl.json') },
    { name: 'usr/libexec/rpcd/owui', data: read('openwrt/files/owui'), mode: 0o755 },
  ];
}

// LuCI's own /www/index.html (its redirect) is kept once as /www/luci.html before ours replaces it.
export const REMOTE = [
  'set -e',
  'if [ -f /www/index.html ] && [ ! -f /www/luci.html ]; then cp /www/index.html /www/luci.html; fi',
  'rm -rf /www/ui',
  'mkdir -p /www/ui /usr/share/rpcd/acl.d /usr/libexec/rpcd',
  'tar -xf - -C /',
  '/etc/init.d/rpcd reload',
  'echo "OpenWrt UI installed at /ui/; the router address now opens it. LuCI: /cgi-bin/luci/"',
].join('\n');

if (import.meta.main) {
  const host = process.argv[2];
  if (!host) {
    console.error('Usage: bun run deploy <user@router>, e.g. bun run deploy root@192.168.1.1');
    process.exit(1);
  }
  const proc = Bun.spawn(['ssh', host, REMOTE], {
    stdin: writeTar(bundle()),
    stdout: 'inherit',
    stderr: 'inherit',
  });
  process.exit(await proc.exited);
}
