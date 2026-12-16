import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Scope = { file?: Record<string, string[]>; ubus?: Record<string, string[]> };
type Group = { read?: Scope; write?: Scope };
const acl = JSON.parse(readFileSync(join(import.meta.dirname, '../openwrt/files/acl.json'), 'utf8')) as Record<
  string,
  Group
>;

// rpcd matches ACL entries with fnmatch(), where '*' also spans '/' and spaces.
const glob = (pattern: string) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);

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
  expect(mayExec(VIEW, '/sbin/logread')).toBe(true);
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

test('administrators keep maintenance commands', () => {
  expect(mayExec(ADMIN, '/sbin/sysupgrade', ['-T', '/tmp/firmware.bin'])).toBe(true);
  expect(mayExec(ADMIN, '/usr/bin/apk', ['add', 'tcpdump'])).toBe(true);
  expect(mayExec(ADMIN, '/bin/date', ['-u', '-s', '2026-12-13 20:00:00'])).toBe(true);
});
