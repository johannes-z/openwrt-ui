import { expect, test } from 'bun:test';
import { type CoreInfo, verifyAddin } from './registry';

const core: CoreInfo = { api: 1, version: '1.2.0', groups: ['Network', 'System'] };
const load = () => Promise.resolve({ keys: [] });
const mod = (addin: Record<string, unknown>) => ({
  default: { id: 'vpn', api: 1, version: '1.2.0', ...addin },
});
const error = (m: unknown, id = 'vpn') => {
  const s = verifyAddin(id, m, core);
  return s.state === 'failed' ? s.error : undefined;
};

test('loads an add-in built for exactly this core and API', () => {
  const s = verifyAddin(
    'vpn',
    mod({
      protocols: { vpn: { label: 'VPN', virtual: true, load } },
      routes: [{ group: 'Network', path: '/network/vpn', title: 'VPN', load }],
    }),
    core,
  );
  expect(s.state).toBe('active');
});

test('skips add-ins built for another core version or API and says which', () => {
  expect(error(mod({ version: '1.1.0' }))).toContain('built for OpenWrt UI 1.1.0, the installed version is 1.2.0');
  expect(verifyAddin('vpn', mod({ version: '1.1.0' }), core)).toMatchObject({ state: 'failed', version: '1.1.0' });
  expect(error(mod({ api: 2 }))).toContain('add-in API 2');
});

test('rejects modules that are not add-ins or do not match their directory', () => {
  expect(error({})).toContain('no valid default export');
  expect(error(undefined)).toContain('no valid default export');
  expect(error({ default: 'x' })).toContain('no valid default export');
  expect(error(mod({ protocols: { vpn: { label: 'VPN' } } }))).toContain('no valid default export');
  expect(error(mod({ routes: [{ group: 'Network', path: 'vpn', title: 'VPN', load }] }))).toContain(
    'no valid default export',
  );
  expect(error(mod({}), 'other')).toContain('declares the id "vpn"');
  expect(error(mod({ routes: [{ group: 'Tools', path: '/tools/vpn', title: 'VPN', load }] }))).toContain(
    'unknown menu group "Tools"',
  );
});
