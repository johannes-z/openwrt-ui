import { expect, test } from 'bun:test';
import {
  command,
  compareVersion,
  index,
  parseApkDb,
  parseApkJson,
  parseControl,
  parseDep,
  resolve,
  upgradable,
} from './packages';

const STATUS = `Package: tcpdump
Version: 4.99.4-r1
Depends: libc, libpcap1
Status: install user installed
Architecture: mips_24kc
Installed-Size: 360000

Package: libpcap1
Version: 1.10.4-r1
Depends: libc
Status: install ok installed
Installed-Size: 200000
`;

const LISTS = `Package: tcpdump
Version: 4.99.5-r1
Depends: libc, libpcap1 (>= 1.10.5)
Size: 380000
Description: Network monitoring
 and data acquisition tool

Package: libpcap1
Version: 1.10.5-r1
Depends: libc
Size: 120000

Package: nano
Version: 8.2-r1
Depends: libc, libncurses6
Status: unknown ok not-installed
Size: 70000
Installed-Size: 210000
`;

test('parses opkg control blocks with continuation lines and status', () => {
  const [tcpdump, libpcap] = parseControl(STATUS);
  expect(tcpdump).toMatchObject({
    name: 'tcpdump',
    installed: true,
    installedSize: 360000,
    depends: ['libc', 'libpcap1'],
  });
  expect(libpcap?.installed).toBe(true);
  const avail = parseControl(LISTS);
  expect(avail[0]?.description).toBe('Network monitoring\nand data acquisition tool');
  expect(avail[2]?.installed).toBe(false);
});

test('parses apk query json', () => {
  const pkgs = parseApkJson(
    JSON.stringify([
      {
        name: 'curl',
        version: '8.11.1-r1',
        'file-size': 4000,
        'installed-size': 9000,
        depends: ['libcurl4'],
        'provider-priority': 10,
      },
      { version: 'nameless' },
    ]),
    false,
  );
  expect(pkgs).toEqual([
    {
      name: 'curl',
      version: '8.11.1-r1',
      description: '',
      size: 4000,
      installedSize: 9000,
      depends: ['libcurl4'],
      provides: [],
      installed: false,
      priority: 10,
    },
  ]);
  expect(parseApkJson('', true)).toEqual([]);
});

test('compares versions numerically like LuCI', () => {
  expect(compareVersion('1.10-r1', '1.9-r5')).toBe(1);
  expect(compareVersion('2024.10.16~38eccbb1-r1', '2024.10.16~38eccbb1-r1')).toBe(0);
  expect(compareVersion('1.0', '1.0.1')).toBe(-1);
});

test('parses dependency constraints in opkg and apk notation', () => {
  expect(parseDep('libpcap1 (>= 1.10.5)')).toEqual({ name: 'libpcap1', op: '>=', ver: '1.10.5' });
  expect(parseDep('so:libc.so>=1')).toEqual({ name: 'so:libc.so', op: '>=', ver: '1' });
  expect(parseDep('!conflicting')).toBeUndefined();
});

test('resolves dependencies, upgrades for version constraints and missing packages', () => {
  const installed = index(parseControl(STATUS));
  const available = index(parseControl(LISTS));
  const r = resolve(['libc', 'libpcap1 (>= 1.10.5)', 'nano', 'ghost'], installed, available);
  expect(r.tree.map((n) => [n.name, n.status])).toEqual([
    ['libpcap1', 'upgrade'],
    ['nano', 'install'],
    ['ghost', 'missing'],
  ]);
  expect(r.tree[1]?.children.map((n) => n.status)).toEqual(['missing']);
  expect(r.install.map((p) => p.name)).toEqual(['libpcap1', 'nano']);
  expect(r.errors).toHaveLength(2);
  expect(
    upgradable(installed, available)
      .map((u) => u.name)
      .sort(),
  ).toEqual(['libpcap1', 'tcpdump']);
});

test('maps package actions to the flags each manager understands', () => {
  expect(command('opkg', 'remove', ['nano'], { autoremove: true })).toEqual([
    '--autoremove',
    '--force-removal-of-dependent-packages',
    'remove',
    'nano',
  ]);
  expect(command('apk', 'remove', ['nano'], { autoremove: true })).toEqual(['-r', 'del', 'nano']);
  expect(command('apk', 'install', ['nano'], { overwrite: true })).toEqual(['--force-overwrite', 'add', 'nano']);
  expect(command('opkg', 'update')).toEqual(['update']);
});

test('parses the apk installed database', () => {
  const db =
    'C:Q1abc=\nP:curl\nV:8.11.1-r1\nA:aarch64_cortex-a53\nS:4000\nI:9000\nT:URL tool\nD:libc libcurl4\np:cmd:curl=8.11.1-r1\n\nP:libc\nV:1.2.5-r4\n';
  expect(parseApkDb(db)).toEqual([
    {
      name: 'curl',
      version: '8.11.1-r1',
      description: 'URL tool',
      size: 4000,
      installedSize: 9000,
      depends: ['libc', 'libcurl4'],
      provides: ['cmd:curl=8.11.1-r1'],
      installed: true,
      priority: 0,
    },
    {
      name: 'libc',
      version: '1.2.5-r4',
      description: '',
      size: undefined,
      installedSize: undefined,
      depends: [],
      provides: [],
      installed: true,
      priority: 0,
    },
  ]);
});
