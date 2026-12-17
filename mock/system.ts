import { createHash } from 'node:crypto';
import { readBackup } from './backup.ts';
import { available, packages, type Runtime } from './runtime.ts';
import type { UciStore } from './uci-store.ts';

const out = (stdout: string, code = 0, stderr = '') => ({ code, stdout, stderr });

interface CatalogEntry {
  version: string;
  depends: string[];
  description: string;
}

// Dependencies and newer versions for a few packages, so the install dialog and the updates tab have content.
const DETAILS: Record<string, Partial<CatalogEntry>> = {
  tcpdump: { depends: ['libc', 'libpcap1'], description: 'Network monitoring and data acquisition tool' },
  curl: { depends: ['libc', 'libcurl4'], description: 'A client-side URL transfer utility' },
  nano: { depends: ['libc', 'libncurses6'], description: 'An enhanced clone of the Pico text editor' },
  htop: { depends: ['libc', 'libncurses6'], description: 'Interactive process viewer' },
  'wireguard-tools': { depends: ['libc', 'kmod-wireguard'], description: 'WireGuard userspace control program' },
  'luci-app-sqm': { depends: ['libc', 'sqm-scripts', 'luci-base'], description: 'LuCI support for SQM' },
  'sqm-scripts': { depends: ['tc', 'kmod-sched-cake'], description: 'Smart Queue Management scripts' },
  libpcap1: { description: 'Low-level packet capture library' },
  libcurl4: { depends: ['libc', 'libmbedtls21'], description: 'A client-side URL transfer library' },
  libncurses6: { description: 'Terminal handling library' },
  tc: { depends: ['libc', 'kmod-sched-core'], description: 'Traffic control utility' },
  'kmod-sched-cake': { description: 'CAKE queue discipline' },
  'kmod-sched-core': { description: 'Traffic schedulers' },
  libmbedtls21: { description: 'Embedded TLS library' },
  dnsmasq: { version: '2.90-r5', description: 'DNS and DHCP server' },
  'ca-bundle': { version: '20250419-r1', description: 'System CA certificates' },
};

function catalog(): Map<string, CatalogEntry> {
  const all = new Map<string, CatalogEntry>();
  for (const [name, version] of packages) all.set(name, { version, depends: ['libc'], description: `${name} package` });
  for (const name of [...available, ...Object.keys(DETAILS)]) {
    const d = DETAILS[name] ?? {};
    const prev = all.get(name);
    all.set(name, {
      version: d.version ?? prev?.version ?? '1.0.0-r1',
      depends: d.depends ?? prev?.depends ?? ['libc'],
      description: d.description ?? prev?.description ?? `${name} package`,
    });
  }
  all.delete('luci-base');
  return all;
}

const size = (name: string) => 8000 + ((name.length * 7919) % 90000);

function installedStatus(): string {
  return [...packages]
    .map(
      ([name, version]) =>
        `Package: ${name}\nVersion: ${version}\nDepends: libc\nStatus: install user installed\nArchitecture: mips_24kc\nInstalled-Size: ${size(name) * 2}\nInstalled-Time: 1735689600\n`,
    )
    .join('\n');
}

function opkgInfo(): string {
  return [...catalog()]
    .map(([name, p]) => {
      const inst = packages.get(name) === p.version;
      return `Package: ${name}\nVersion: ${p.version}\nDepends: ${p.depends.join(', ')}\nStatus: ${inst ? 'install user installed' : 'unknown ok not-installed'}\nSection: utils\nArchitecture: mips_24kc\nSize: ${size(name)}\nInstalled-Size: ${size(name) * 2}\nDescription: ${p.description}\n`;
    })
    .join('\n');
}

function apkQuery(installedOnly: boolean): string {
  const entries = installedOnly
    ? [...packages].map(([name, version]): [string, CatalogEntry] => [
        name,
        { version, depends: ['libc'], description: `${name} package` },
      ])
    : [...catalog()];
  return JSON.stringify(
    entries.map(([name, p]) => ({
      name,
      version: p.version,
      description: p.description,
      'file-size': size(name),
      'installed-size': size(name) * 2,
      depends: p.depends,
      provides: [],
    })),
  );
}

// Installs the packages with their (available) dependencies; returns the missing ones.
function install(names: string[], uploads: Map<string, Buffer>, log: string[]): string[] {
  const cat = catalog();
  const missing: string[] = [];
  const add = (name: string) => {
    if (name === 'libc' || packages.has(name)) return;
    const p = cat.get(name);
    if (!p) {
      missing.push(name);
      return;
    }
    p.depends.forEach(add);
    packages.set(name, p.version);
    log.push(`Installing ${name} (${p.version})`);
  };
  for (const n of names) {
    // Uploaded files and URLs install as a package named after the file.
    if (n.startsWith('/') || /^https?:/.test(n)) {
      if (n.startsWith('/') && !uploads.has(n)) {
        missing.push(n);
        continue;
      }
      const name = (n.split('/').pop() ?? 'package')
        .replace(/(_.*)?\.(ipk|apk)$/, '')
        .replace(/^upload$/, 'uploaded-package');
      packages.set(name, '1.0.0-r1');
      log.push(`Installing ${name} (1.0.0-r1)`);
    } else add(n);
  }
  return missing;
}

function upgrade(names: string[], log: string[]) {
  const cat = catalog();
  for (const n of names.length ? names : [...packages.keys()]) {
    const p = cat.get(n);
    if (p && packages.get(n) !== p.version) {
      log.push(`Upgrading ${n} from ${packages.get(n) ?? ''} to ${p.version}`);
      packages.set(n, p.version);
    }
  }
}

export function opkgExec(params: string[], uploads: Map<string, Buffer>) {
  const args = params.filter((p) => !p.startsWith('-'));
  const [sub, ...rest] = args;
  const log: string[] = [];
  switch (sub) {
    case 'update':
      return out(
        ['core', 'base', 'luci', 'packages', 'routing', 'telephony']
          .map(
            (f) =>
              `Downloading https://downloads.openwrt.org/releases/24.10.0/packages/mips_24kc/${f}/Packages.gz\nUpdated list of available packages in /var/opkg-lists/openwrt_${f}\n`,
          )
          .join(''),
      );
    case 'info':
      return out(opkgInfo());
    case 'list':
      return out([...catalog()].map(([n, p]) => `${n} - ${p.version} - ${p.description}`).join('\n') + '\n');
    case 'install': {
      const missing = install(rest, uploads, log);
      if (missing.length)
        return out('', 255, missing.map((m) => `Unknown package '${m}'.`).join('\n') + '\nCollected errors:\n');
      return out(`${log.join('\n')}\nConfiguring ${rest.join(', ')}.\n`);
    }
    case 'upgrade':
      upgrade(rest, log);
      return out(`${log.join('\n')}\n`);
    case 'remove':
      for (const n of rest) packages.delete(n);
      return out(rest.map((n) => `Removing package ${n} from root...`).join('\n') + '\n');
  }
  return out('', 1, `opkg: unknown sub-command ${sub ?? ''}`);
}

export function apkExec(params: string[], uploads: Map<string, Buffer>) {
  const [sub, ...rest] = params.filter((p) => !p.startsWith('-'));
  const log: string[] = [];
  switch (sub) {
    case 'update':
      return out(
        'fetch https://downloads.openwrt.org/releases/25.12.0/packages/aarch64_cortex-a53/base/packages.adb\nOK: 6382 distinct packages available\n',
      );
    case 'query':
      return out(apkQuery(params.includes('--installed')));
    case 'search':
      return out(
        [...catalog().keys()]
          .filter((p) => p.includes(rest[0] ?? ''))
          .map((p) => `${p}-1.0.0-r1`)
          .join('\n') + '\n',
      );
    case 'add': {
      const missing = install(rest, uploads, log);
      if (missing.length)
        return out('', 1, `ERROR: unable to select packages:\n  ${missing.join('\n  ')} (no such package)`);
      return out(`${log.map((l, i) => `(${i + 1}/${log.length}) ${l}`).join('\n')}\nOK: 18 MiB in 42 packages\n`);
    }
    case 'upgrade':
      upgrade(rest, log);
      return out(`${log.map((l, i) => `(${i + 1}/${log.length}) ${l}`).join('\n')}\nOK\n`);
    case 'del':
      for (const n of rest) packages.delete(n);
      return out(rest.map((p, i) => `(${i + 1}/${rest.length}) Purging ${p}`).join('\n') + '\nOK\n');
  }
  return out('', 1, 'apk: unknown command');
}

function blockDetect(rt: Runtime) {
  const devs = [...rt.hw.blockInfo.matchAll(/^\/dev\/(\S+): (.*)$/gm)].filter(
    (m) => !/MOUNT="\/(rom|overlay)"/.test(m[2] ?? ''),
  );
  const sections = devs.map((m) => {
    const uuid = /UUID="([^"]+)"/.exec(m[2] ?? '')?.[1] ?? '';
    return /TYPE="swap"/.test(m[2] ?? '')
      ? `config 'swap'\n\toption\tuuid\t'${uuid}'\n\toption\tenabled\t'0'\n`
      : `config 'mount'\n\toption\ttarget\t'/mnt/${m[1] ?? ''}'\n\toption\tuuid\t'${uuid}'\n\toption\tenabled\t'0'\n`;
  });
  return out(
    `config 'global'\n\toption\tanon_swap\t'0'\n\toption\tanon_mount\t'0'\n\toption\tauto_swap\t'1'\n\toption\tauto_mount\t'1'\n\toption\tdelay_root\t'5'\n\toption\tcheck_fs\t'0'\n\n${sections.join('\n')}`,
  );
}

function blockMount(rt: Runtime, uci: UciStore) {
  for (const s of uci.live('fstab').filter((x) => x.type === 'mount' && x.options.enabled !== '0')) {
    const uuid = String(s.options.uuid ?? '');
    const target = String(s.options.target ?? '');
    const dev = [...rt.hw.blockInfo.matchAll(/^(\/dev\/\S+): .*UUID="([^"]+)".*TYPE="([^"]+)"/gm)].find(
      (m) => m[2] === uuid,
    );
    if (!dev?.[1] || !target || rt.hw.mounts.includes(` ${target} `)) continue;
    rt.hw.mounts += `${dev[1]} ${target} ${dev[3] ?? 'auto'} rw,relatime 0 0\n`;
    rt.log('daemon.info', 'block', `mounting ${dev[1]} on ${target}`);
  }
  return out('');
}

export function blockExec(params: string[], rt: Runtime, uci: UciStore) {
  switch (params[0]) {
    case 'info': {
      // block info reports the current mount point of each device.
      const mounted = new Map(
        rt.hw.mounts
          .split('\n')
          .map((l) => l.split(' '))
          .map(([d = '', m = '']) => [d, m]),
      );
      return out(
        rt.hw.blockInfo.replace(/^(\/dev\/\S+): (.*)$/gm, (_, dev: string, attrs: string) => {
          const rest = attrs.replace(/ ?MOUNT="[^"]*"/, '');
          const m = mounted.get(dev);
          return `${dev}: ${m ? rest.replace(/( TYPE=)/, ` MOUNT="${m}"$1`) : rest}`;
        }),
      );
    }
    case 'detect':
      return blockDetect(rt);
    case 'mount':
      return blockMount(rt, uci);
  }
  return out('', 1, 'Usage: block <info|mount|umount|detect>');
}

export function umount(path: string, rt: Runtime) {
  const lines = rt.hw.mounts.split('\n');
  const keep = lines.filter((l) => l.split(' ')[1] !== path);
  if (keep.length === lines.length) return out('', 1, `umount: can't unmount ${path}: Invalid argument`);
  rt.hw.mounts = keep.join('\n');
  return out('');
}

export function catFile(path: string, rt: Runtime) {
  if (path === '/proc/filesystems')
    return out(
      'nodev\tsysfs\nnodev\ttmpfs\nnodev\tproc\nnodev\toverlay\n\tsquashfs\n\text4\n\tvfat\n\tf2fs\nnodev\tjffs2\n\texfat\n',
    );
  if (path === '/proc/swaps') return out('Filename\t\t\t\tType\t\tSize\t\tUsed\t\tPriority\n');
  if (path === '/sys/devices/virtual/block/zram0/comp_algorithm' && rt.hw.features.zram === true)
    return out('lzo lzo-rle [lz4] zstd\n');
  return undefined;
}

// Files that exist on a fresh image of the profile's release.
function defaultFiles(rt: Runtime): Record<string, string> {
  const apk = rt.hw.features.apk === true;
  const usign =
    'untrusted comment: Public usign key for 24.10 release builds\nRWTTEPbChh2Kw9mRbXLzO7bN6g3RrxGkp1fp0fKKFkSDoA4rh6ED4yqZ\n';
  const pem = (n: string) =>
    `-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE${createHash('sha256').update(n).digest('base64').slice(0, 40)}\n-----END PUBLIC KEY-----\n`;
  return {
    '/etc/sysupgrade.conf':
      '## This file contains files and directories that should\n## be preserved during an upgrade.\n\n# /etc/example.conf\n# /etc/openvpn/\n',
    ...(apk
      ? {
          '/etc/apk/keys/openwrt-25.12.pem': pem('25.12'),
          '/etc/apk/keys/openwrt-snapshots.pem': pem('snapshots'),
          '/etc/apk/repositories.d/distfeeds.list':
            'https://downloads.openwrt.org/releases/25.12.0/targets/mediatek/filogic/packages/packages.adb\nhttps://downloads.openwrt.org/releases/25.12.0/packages/aarch64_cortex-a53/base/packages.adb\n',
          '/etc/apk/repositories.d/customfeeds.list': '# add your custom package feeds here\n',
        }
      : {
          '/etc/opkg/keys/d310c6f2833e97f7': usign,
          '/etc/opkg.conf':
            'dest root /\ndest ram /tmp\nlists_dir ext /var/opkg-lists\noption overlay_root /overlay\noption check_signature\n',
          '/etc/opkg/distfeeds.conf':
            'src/gz openwrt_core https://downloads.openwrt.org/releases/24.10.0/targets/ath79/generic/packages\nsrc/gz openwrt_base https://downloads.openwrt.org/releases/24.10.0/packages/mips_24kc/base\n',
          '/etc/opkg/customfeeds.conf':
            '# add your custom package feeds here\n#\n# src/gz example_feed_name http://www.example.com/path/to/files\n',
        }),
  };
}

const SEEDED = '/.mock-system-files';

export function seedFiles(rt: Runtime) {
  if (rt.readFile(SEEDED) !== undefined) return;
  for (const [p, d] of Object.entries(defaultFiles(rt))) if (rt.readFile(p) === undefined) rt.writeFile(p, d);
  rt.writeFile(SEEDED, '');
}

// Generated files that change with the simulated state.
export function systemFile(path: string): string | undefined {
  if (path === '/usr/lib/opkg/status') return installedStatus();
  return undefined;
}

// rpcd's file.list for the directories the pages browse.
export function listDir(path: string, files: string[]) {
  const dir = path.replace(/\/+$/, '');
  const names = new Map<string, string>();
  for (const f of files) {
    if (!f.startsWith(`${dir}/`)) continue;
    const [name = '', ...deeper] = f.slice(dir.length + 1).split('/');
    names.set(name, deeper.length ? 'directory' : 'file');
  }
  return [...names].map(([name, type]) => ({ name, type, size: 0, mode: type === 'file' ? 0o600 : 0o755, mtime: 0 }));
}

export function tarList(data: Buffer | undefined) {
  if (!data) return out('', 1, "tar: can't open '/tmp/backup.tar.gz': No such file or directory");
  try {
    return out([...readBackup(data).keys()].join('\n') + '\n');
  } catch (e) {
    return out('', 1, `tar: invalid tar magic (${e instanceof Error ? e.message : String(e)})`);
  }
}

export function listBackup(uci: UciStore) {
  return out(
    [
      ...uci.configs().map((c) => `/etc/config/${c}`),
      '/etc/dropbear/authorized_keys',
      '/etc/group',
      '/etc/passwd',
      '/etc/shadow',
      '/etc/sysupgrade.conf',
      '/etc/rc.local',
      '/etc/crontabs/root',
    ]
      .sort()
      .join('\n') + '\n',
  );
}

// procd's validate_firmware_image; a file starting with "BAD" simulates an image for another device.
export function validateImage(data: Buffer | undefined) {
  const valid = !!data && data.length > 0 && !data.subarray(0, 3).equals(Buffer.from('BAD'));
  return {
    tests: { fwtool_signature: valid, fwtool_device_match: valid },
    valid,
    forceable: true,
    allow_backup: true,
  };
}

export function sysupgradeTest(data: Buffer | undefined) {
  return validateImage(data).valid
    ? out('', 0, 'Image metadata not present\n')
    : out(
        '',
        1,
        'Device mock,mr-1 not supported by this image\nSupported devices: other,device\nImage check failed.\n',
      );
}

// Raw contents of /dev/mtdblockN, sized like the partition in /proc/mtd.
export function mtdBlock(path: string, rt: Runtime): Buffer | undefined {
  const n = /^\/dev\/mtdblock(\d+)$/.exec(path)?.[1];
  const m = n === undefined ? undefined : new RegExp(`^mtd${n}: ([0-9a-f]+) `, 'm').exec(rt.hw.mtd);
  return m?.[1] ? Buffer.alloc(parseInt(m[1], 16), 0xff) : undefined;
}
