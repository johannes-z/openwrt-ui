import { expect, test } from 'bun:test';
import {
  actionChoices,
  actionOptions,
  forwardFamilyError,
  ipsetErrors,
  matchChoices,
  natActionText,
  natFamilyError,
  natTarget,
  natTargetOptions,
  ruleAction,
  uploadName,
} from './editing';

test('maps rule actions to target and parameters like LuCI', () => {
  expect(ruleAction({ target: 'MARK', set_mark: '0x1' })).toBe('MARK_SET');
  expect(ruleAction({ target: 'MARK', set_xmark: '0x1' })).toBe('MARK_XOR');
  expect(ruleAction({ target: 'drop' })).toBe('DROP');
  expect(ruleAction({})).toBe('COUNT');
  expect(actionOptions({ target: 'ACCEPT', set_mark: '0x1', set_xmark: '0x2', set_helper: 'ftp' }, 'MARK_XOR')).toEqual(
    {
      target: 'MARK',
      set_mark: '',
      set_xmark: '0x2',
      set_helper: '',
      set_dscp: '',
    },
  );
});

test('checks the address family against the addresses used', () => {
  expect(forwardFamilyError('', '2001:db8::5')).toBe(false);
  expect(forwardFamilyError('ipv4', '2001:db8::5')).toBeTruthy();
  expect(forwardFamilyError('ipv6', '')).toBe(false);
  expect(forwardFamilyError('any', '192.168.1.5')).toBeTruthy();
  expect(natFamilyError('', '192.168.1.0/24', '', '203.0.113.5', 'SNAT')).toBe(false);
  expect(natFamilyError('', '192.168.1.0/24', '', '2001:db8::1', 'SNAT')).toBeTruthy();
  expect(natFamilyError('ipv6', 'fd00::/64', '', '', 'MASQUERADE')).toBe(false);
});

test('validates IP sets per firewall version', () => {
  expect(matchChoices(true)).not.toContain('src_set');
  expect(matchChoices(false)).toContain('dest_set');
  const ok = (o: Record<string, string | string[]>, fw4 = true) => Object.values(ipsetErrors(o, fw4)).every((e) => !e);
  expect(ok({ name: 'blocklist', match: ['src_net'], entry: ['10.0.0.0/8', 'aa:bb:cc:dd:ee:ff'] })).toBe(true);
  expect(ok({ name: '1 bad', match: ['src_net'] })).toBe(false);
  expect(ok({ name: 'x', match: [] })).toBe(false);
  expect(ok({ name: 'x', match: ['src_set'] })).toBe(false);
  expect(ok({ external: 'other', match: ['src_set'] }, false)).toBe(true);
  expect(ok({ name: 'x', match: ['src_ip'], storage: 'bitmap', family: 'ipv6' }, false)).toBe(false);
  expect(ok({ name: 'x', match: ['src_ip'], maxelem: '70000' })).toBe(false);
});

test('a rule without target stays count-only instead of gaining ACCEPT on save', () => {
  expect(actionOptions({ target: '' }, ruleAction({})).target).toBe('');
  expect(actionChoices('COUNT').some(([a]) => a === 'COUNT')).toBe(true);
  expect(actionChoices('ACCEPT').some(([a]) => a === 'COUNT')).toBe(false);
});

test('treats a NAT rule without target as masquerade and keeps the options of unknown targets', () => {
  const nat = (o: Record<string, string>) => ({ '.type': 'nat', '.name': 'n', '.anonymous': true, '.index': 0, ...o });
  expect(natTarget(undefined)).toBe('MASQUERADE');
  expect(natTarget('snat')).toBe('SNAT');
  expect(natTargetOptions({ snat_ip: '1.2.3.4' })).toEqual({ target: 'MASQUERADE', snat_ip: '', snat_port: '' });
  expect(natTargetOptions({ target: 'snat', snat_ip: '1.2.3.4' })).toEqual({ target: 'snat', snat_ip: '1.2.3.4' });
  expect(natTargetOptions({ target: 'NPT', snat_ip: 'fd00::/64' })).toEqual({ target: 'NPT', snat_ip: 'fd00::/64' });
  expect(natActionText(nat({}))).toBe('MASQUERADE (default)');
  expect(natActionText(nat({ target: 'snat', snat_ip: '203.0.113.5', snat_port: '5000' }))).toBe(
    'SNAT to 203.0.113.5 port 5000',
  );
});

test('rejects upload names that would address the directory itself', () => {
  expect(uploadName('my hosts.txt')).toBe('my_hosts.txt');
  expect(uploadName('..')).toBeUndefined();
  expect(uploadName('.')).toBeUndefined();
  expect(uploadName('../x')).toBe('.._x');
});
