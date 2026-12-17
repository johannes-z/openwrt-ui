import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADDIN_HELPER, CATALOG } from '../src/addins/catalog';
import { addinIds } from './build-addins.ts';

type Scope = { file?: Record<string, string[]>; ubus?: Record<string, string[]>; 'cgi-io'?: string[]; uci?: string[] };
type Group = { read?: Scope; write?: Scope };
type Acl = Record<string, Group>;
const ROOT = join(import.meta.dirname, '..');
const readAcl = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Acl;
const core = readAcl('openwrt/files/acl.json');
const addinAcls = Object.fromEntries(addinIds().map((id) => [id, readAcl(`addins/${id}/acl.json`)]));

// rpcd reads every ACL file separately and grants each group's entries to logins of that group, so they add up.
const acl: Acl = {};
for (const file of [core, ...Object.values(addinAcls)])
  for (const [name, group] of Object.entries(file))
    for (const scope of ['read', 'write'] as const) {
      const from = group[scope];
      if (!from) continue;
      const into = ((acl[name] ??= {})[scope] ??= {});
      into.file = { ...into.file, ...from.file };
      into.ubus = { ...into.ubus, ...from.ubus };
      if (from.uci) into.uci = [...(into.uci ?? []), ...from.uci];
      if (from['cgi-io']) into['cgi-io'] = [...(into['cgi-io'] ?? []), ...from['cgi-io']];
    }

// rpcd matches ACL entries with fnmatch(), where '*' and '?' also match '/' and spaces.
const glob = (pattern: string) =>
  new RegExp(
    `^${pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
  );

function fileEntries(groups: string[]) {
  return groups.flatMap((g) =>
    ['read', 'write'].flatMap((s) => Object.entries(acl[g]?.[s as 'read' | 'write']?.file ?? {})),
  );
}

// Same order as rpcd's rpc_file_exec_run: the program alone first, then program plus arguments.
function mayExec(groups: string[], cmd: string, args: string[] = []) {
  const allowed = (target: string) =>
    fileEntries(groups).some(([p, perms]) => perms.includes('exec') && glob(p).test(target));
  return allowed(cmd) || allowed([cmd, ...args].join(' '));
}

const VIEW = ['openwrt-ui-view'];
const ADMIN = ['openwrt-ui-view', 'openwrt-ui'];

test('read-only role can run every command the status pages use', () => {
  expect(mayExec(VIEW, '/bin/cat', ['/proc/stat'])).toBe(true);
  expect(mayExec(VIEW, '/bin/cat', ['/proc/net/arp'])).toBe(true);
  expect(
    mayExec(VIEW, '/bin/cat', [
      '/proc/sys/net/netfilter/nf_conntrack_count',
      '/proc/sys/net/netfilter/nf_conntrack_max',
    ]),
  ).toBe(true);
  expect(acl['openwrt-ui-view']?.read?.ubus?.log).toContain('read');
  expect(mayExec(VIEW, '/bin/busybox', ['top', '-bn1'])).toBe(true);
  expect(mayExec(VIEW, '/sbin/ip', ['-6', 'route', 'show'])).toBe(true);
  expect(mayExec(VIEW, '/bin/ping', ['-4', '-c', '4', '-W', '2', 'openwrt.org'])).toBe(true);
});

// rpcd's file.stat and file.list check a path's "list" permission; there is no "stat" permission.
test('every path the pages stat is granted with the permission rpcd checks', () => {
  const view = Object.fromEntries(fileEntries(VIEW));
  expect(view['/usr/bin/apk']).toContain('list');
  expect(view['/sys/firmware/efi']).toContain('list');
  expect(fileEntries(ADMIN).filter(([, perms]) => perms.includes('stat'))).toEqual([]);
});

test('read-only role reads radio status through the plugin, which works on 25.12', () => {
  expect(acl['openwrt-ui-view']?.read?.ubus?.owui).toContain('wirelessStatus');
  expect(acl['openwrt-ui-view']?.read?.ubus?.['network.wireless']).toBeUndefined();
});

test('read-only role cannot read secrets, get a shell or change anything', () => {
  expect(mayExec(VIEW, '/bin/cat', ['/etc/shadow'])).toBe(false);
  expect(mayExec(VIEW, '/bin/busybox', ['sh', '-c', 'id'])).toBe(false);
  expect(mayExec(VIEW, '/sbin/sysupgrade', ['-n', '/tmp/firmware.bin'])).toBe(false);
  expect(mayExec(VIEW, '/bin/kill', ['-9', '1'])).toBe(false);
  expect(acl['openwrt-ui-view']?.read?.ubus?.uci).not.toContain('set');
  expect(JSON.stringify(acl['openwrt-ui-view'])).not.toContain('backup');
});

// fnmatch's '*' also matches '/', '..' and spaces, so a trailing glob would open other files or extra arguments.
test('read-only role has no glob that reaches other files or arguments', () => {
  expect(mayExec(VIEW, '/bin/cat', ['/proc/sys/net/ipv6/conf/x', '/etc/shadow'])).toBe(false);
  expect(mayExec(VIEW, '/sbin/logread', ['-F', '/etc/passwd'])).toBe(false);
  expect(mayExec(VIEW, '/sbin/swconfig', ['dev', 'switch0', 'vlan', '1', 'set', 'ports', '0', 'help'])).toBe(false);
  expect(mayExec(VIEW, '/usr/sbin/iptables', ['--line-numbers', '-w', '-nvxL', '-t', 'filter', '-F'])).toBe(false);
  expect(mayExec(VIEW, '/usr/bin/arp-scan', ['-W', '/etc/passwd'])).toBe(false);
  expect(mayExec(VIEW, '/bin/dmesg', ['-c'])).toBe(false);
  expect(mayExec(VIEW, '/bin/dmesg', ['-r'])).toBe(true);
  expect(mayExec(VIEW, '/bin/df', ['-kP'])).toBe(true);
  expect(mayExec(VIEW, '/bin/df', ['-kP', '/etc'])).toBe(false);
  expect(mayExec(VIEW, '/bin/cat', ['/proc/net/nf_conntrack'])).toBe(true);
  const readable = fileEntries(VIEW).filter(([, perms]) => perms.includes('read'));
  expect(readable.some(([p]) => glob(p).test('/etc/apk/keys/../../shadow'))).toBe(false);
});

test('read-only role can run the status commands of the new pages', () => {
  expect(mayExec(VIEW, '/sbin/swconfig', ['dev', 'switch0', 'show'])).toBe(true);
  expect(mayExec(VIEW, '/usr/sbin/nft', ['--terse', '--json', 'list', 'ruleset'])).toBe(true);
  expect(mayExec(VIEW, '/usr/sbin/iptables', ['--line-numbers', '-w', '-nvxL', '-t', 'nat'])).toBe(true);
  expect(mayExec(VIEW, '/sbin/ip', ['-6', 'neigh', 'show'])).toBe(true);
});

test('administrators keep maintenance commands', () => {
  expect(mayExec(ADMIN, '/sbin/sysupgrade', ['-T', '/tmp/firmware.bin'])).toBe(true);
  expect(mayExec(ADMIN, '/usr/bin/apk', ['add', 'tcpdump'])).toBe(true);
  expect(mayExec(ADMIN, '/bin/date', ['-u', '-s', '2026-12-13 20:00:00'])).toBe(true);
});

// A literal '*' argument cannot be pinned in rpcd's fnmatch, so package listings with options are admin-only.
test('read-only role cannot run package listings that accept extra options', () => {
  expect(acl['openwrt-ui-view']?.read?.['cgi-io']).toBeUndefined();
  expect(mayExec(VIEW, '/usr/bin/apk', ['query', '--available', '-U', '*'])).toBe(false);
  expect(mayExec(VIEW, '/bin/opkg', ['info', '--conf', '/etc/shadow', 'x'])).toBe(false);
  expect(mayExec(ADMIN, '/usr/bin/apk', ['query', '--fields', 'all', '--format', 'json', '--available', '*'])).toBe(
    true,
  );
  expect(mayExec(ADMIN, '/bin/opkg', ['info', '*'])).toBe(true);
  expect(acl['openwrt-ui']?.read?.['cgi-io']).toContain('exec');
});

test('firewall pages: helpers readable by all, legacy rule dumps and uploads only for administrators', () => {
  const view = Object.fromEntries(fileEntries(VIEW));
  expect(view['/usr/share/firewall4/helpers']).toContain('read');
  expect(view['/usr/share/fw3/helpers.conf']).toContain('read');
  expect(view['/usr/sbin/ip6tables']).toContain('list');
  // iptables-save accepts -M <modprobe program>, so the bare program must stay out of the read-only role.
  expect(mayExec(VIEW, '/usr/sbin/iptables-save')).toBe(false);
  expect(mayExec(VIEW, '/usr/sbin/iptables-legacy-save', ['-M', '/tmp/x'])).toBe(false);
  expect(mayExec(ADMIN, '/usr/sbin/ip6tables-legacy-save')).toBe(true);
  expect(mayExec(VIEW, '/usr/sbin/iptables', ['-Z'])).toBe(false);
  expect(Object.fromEntries(fileEntries(ADMIN))['/etc/luci-uploads']).toContain('list');
});

// /etc/config/rpcd holds the login password hashes; a viewer must not be able to fetch and crack them.
test('read-only role cannot read the rpcd config with login hashes', () => {
  const uciRead = acl['openwrt-ui-view']?.read?.uci ?? [];
  expect(uciRead.some((p) => glob(p).test('rpcd'))).toBe(false);
  expect(uciRead).toContain('network');
  expect(acl['openwrt-ui']?.read?.uci).toContain('*');
});

test('modem, OpenVPN, SSL VPN and Yggdrasil grants allow only the exact commands the protocol forms run', () => {
  expect(mayExec(VIEW, '/usr/bin/mmcli', ['-L', '-J'])).toBe(true);
  expect(mayExec(VIEW, '/usr/bin/mmcli', ['-m', '0', '-J'])).toBe(false);
  expect(mayExec(ADMIN, '/usr/bin/mmcli', ['-m', '12', '-J'])).toBe(true);
  expect(mayExec(ADMIN, '/usr/sbin/openvpn', ['--genkey', 'secret', '/tmp/owui-openvpn.key'])).toBe(true);
  expect(mayExec(ADMIN, '/usr/sbin/openvpn', ['--genkey', 'secret', '/etc/shadow'])).toBe(false);
  expect(mayExec(ADMIN, '/usr/sbin/openvpn', ['--config', 'x', '--up', '/bin/sh'])).toBe(false);
  expect(mayExec(ADMIN, '/bin/mkdir', ['-p', '/etc/openvpn'])).toBe(true);
  expect(mayExec(ADMIN, '/bin/mkdir', ['-p', '/etc/openvpn/../x'])).toBe(false);
  expect(mayExec(ADMIN, '/usr/sbin/yggdrasil', ['-genconf', '-json'])).toBe(true);
  expect(mayExec(ADMIN, '/bin/mkdir', ['-p', '/etc/openconnect'])).toBe(true);
  expect(mayExec(ADMIN, '/bin/mkdir', ['-p', '/etc/openfortivpn/../x'])).toBe(false);
});

test('grants of add-in forms come only with their add-in', () => {
  const coreEntries = Object.values(core).flatMap((g) =>
    [g.read, g.write].flatMap((sc) => [...Object.keys(sc?.file ?? {}), ...(sc?.uci ?? [])]),
  );
  const owned = { openvpn: 'openvpn', modems: 'mmcli', yggdrasil: 'yggdrasil', 'ssl-vpn': '/etc/openconnect' };
  for (const [id, needle] of Object.entries(owned)) {
    expect(coreEntries.filter((e) => e.includes(needle) && !e.startsWith(ADDIN_HELPER))).toEqual([]);
    expect(JSON.stringify(addinAcls[id])).toContain(needle);
  }
  expect(coreEntries.filter((e) => e.includes('openfortivpn'))).toEqual([]);
  expect(JSON.stringify(addinAcls.openvpn)).toContain('/usr/sbin/openvpn --genkey secret');
});

// The core PPP form suggests serial devices too, so /dev stays in the core ACL.
test('every login can list modem device nodes', () => {
  const view = Object.fromEntries(fileEntries(VIEW));
  expect(view['/dev']).toEqual(['list']);
  expect(view['/dev/tts']).toEqual(['list']);
});

test('add-in ACL files extend the existing groups and give the read-only role exact entries only', () => {
  for (const [id, file] of Object.entries(addinAcls)) {
    expect({ id, groups: Object.keys(file).filter((g) => g !== 'openwrt-ui-view' && g !== 'openwrt-ui') }).toEqual({
      id,
      groups: [],
    });
    const view = file['openwrt-ui-view'];
    expect(view?.write).toBeUndefined();
    expect(Object.keys(view?.read?.file ?? {}).filter((p) => /[*?[]/.test(p))).toEqual([]);
    expect(view?.read?.ubus).toBeUndefined();
  }
});

test('every catalog add-in exists in addins/ and can be installed and removed with exact command lines only', () => {
  expect(CATALOG.map((c) => c.id).sort()).toEqual(addinIds());
  for (const { id } of CATALOG) {
    expect(existsSync(join(ROOT, 'addins', id, 'src', 'index.ts'))).toBe(true);
    expect(mayExec(ADMIN, ADDIN_HELPER, ['install', id])).toBe(true);
    expect(mayExec(ADMIN, ADDIN_HELPER, ['remove', id])).toBe(true);
    expect(mayExec(VIEW, ADDIN_HELPER, ['install', id])).toBe(false);
  }
  expect(mayExec(ADMIN, ADDIN_HELPER)).toBe(false);
  expect(mayExec(ADMIN, ADDIN_HELPER, ['install', 'openvpn', 'x'])).toBe(false);
  expect(mayExec(ADMIN, ADDIN_HELPER, ['install', '../x'])).toBe(false);
  const helperEntries = fileEntries(ADMIN).filter(([p]) => p.startsWith(ADDIN_HELPER));
  expect(helperEntries.filter(([p]) => /[*?[]/.test(p))).toEqual([]);
  expect(helperEntries).toHaveLength(CATALOG.length * 2);
});

test('every login can list the installed add-ins, and nothing else under /www', () => {
  const view = Object.fromEntries(fileEntries(VIEW));
  expect(view['/www/ui/addins']).toEqual(['list']);
  expect(fileEntries(ADMIN).filter(([p]) => p.startsWith('/www'))).toEqual([['/www/ui/addins', ['list']]]);
});
