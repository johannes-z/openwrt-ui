// Ships the built UI and the named add-ins to a router over one SSH connection: `bun run deploy root@192.168.1.1 openvpn`.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type TarEntry, writeTar } from './tar.ts';

const ROOT = join(import.meta.dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}

const tree = (dir: string, prefix: string): TarEntry[] =>
  files(dir).map((f) => ({ name: `${prefix}/${relative(dir, f).replaceAll('\\', '/')}`, data: readFileSync(f) }));

// The files an add-in installs; the release archive adds its install.sh, the core bundle takes them as they are.
export function addinEntries(id: string, root = ROOT): TarEntry[] {
  const dist = join(root, 'dist-addins', id);
  if (!existsSync(join(dist, 'index.js'))) throw new Error(`Add-in "${id}" is not built: ${dist} has no index.js`);
  return [
    ...tree(dist, `www/ui/addins/${id}`),
    {
      name: `usr/share/rpcd/acl.d/openwrt-ui-addin-${id}.json`,
      data: readFileSync(join(root, 'addins', id, 'acl.json')),
    },
  ];
}

export function addinBundle(id: string, root = ROOT): TarEntry[] {
  return [
    ...addinEntries(id, root),
    { name: 'install.sh', data: readFileSync(join(root, 'openwrt/files/addin-install.sh')), mode: 0o755 },
  ];
}

export function bundle(root = ROOT, addins: string[] = []): TarEntry[] {
  const read = (p: string) => readFileSync(join(root, p));
  return [
    ...tree(join(root, 'dist'), 'www/ui'),
    { name: 'www/index.html', data: read('openwrt/files/index.html') },
    { name: 'usr/share/rpcd/acl.d/openwrt-ui.json', data: read('openwrt/files/acl.json') },
    { name: 'usr/libexec/rpcd/owui', data: read('openwrt/files/owui'), mode: 0o755 },
    { name: 'usr/libexec/openwrt-ui/addin', data: read('openwrt/files/addin'), mode: 0o755 },
    { name: 'install.sh', data: read('openwrt/files/install.sh'), mode: 0o755 },
    ...addins.flatMap((id) => addinEntries(id, root)),
  ];
}

// Unpacks the bundle to a temporary directory and runs the same install.sh as the release zip.
export const REMOTE = ['set -e', 'd=$(mktemp -d)', 'tar -xf - -C "$d"', 'sh "$d/install.sh"', 'rm -rf "$d"'].join('\n');

if (import.meta.main) {
  const [host, ...addins] = process.argv.slice(2);
  if (!host) {
    console.error(
      'Usage: bun run deploy <user@router> followed by add-in names, e.g. bun run deploy root@192.168.1.1 openvpn',
    );
    process.exit(1);
  }
  const proc = Bun.spawn(['ssh', host, REMOTE], {
    stdin: writeTar(bundle(ROOT, addins)),
    stdout: 'inherit',
    stderr: 'inherit',
  });
  process.exit(await proc.exited);
}
