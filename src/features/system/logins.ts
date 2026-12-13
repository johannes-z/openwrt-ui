import { list, opt, type Section } from '../../lib/uci';

export type Role = 'admin' | 'viewer';

// ACL groups from /usr/share/rpcd/acl.d/openwrt-ui.json; '*' also covers groups of other installed packages (LuCI).
export const ROLES: Record<Role, { label: string; hint: string; read: string[]; write: string[] }> = {
  admin: { label: 'Administrator', hint: 'Can view and change everything.', read: ['*'], write: ['*'] },
  viewer: {
    label: 'Read-only',
    hint: 'Can view status and all settings, including Wi-Fi and PPPoE passwords, but change nothing.',
    read: ['openwrt-ui-view'],
    write: [],
  },
};

export function roleOf(login: Section): Role | 'custom' {
  const read = list(login, 'read');
  const write = list(login, 'write');
  if (write.includes('*') || write.includes('openwrt-ui')) return 'admin';
  if (write.length === 0 && (read.includes('*') || read.includes('openwrt-ui-view'))) return 'viewer';
  return 'custom';
}

// `$p$<user>` makes rpcd check the system account's password (/etc/shadow) instead of a stored hash.
export const usesSystemPassword = (login: Section) => (opt(login, 'password') ?? '').startsWith('$p$');

export const isValidUsername = (v: string) => /^[a-z_][a-z0-9_.-]{0,31}$/i.test(v);

export function isLastAdmin(logins: Section[], login: Section) {
  return roleOf(login) === 'admin' && logins.filter((l) => roleOf(l) === 'admin').length === 1;
}
