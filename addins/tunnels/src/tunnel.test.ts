import { afterAll, beforeAll, expect, test } from 'bun:test';
import { setInstalled } from '../../../src/addins/registry';
import { protocolInfo } from '../../../src/features/network/protocols';
import { activate, errors } from '../../../src/features/network/protocols/test-draft';
import addin from './index';

beforeAll(() => activate(addin));
afterAll(() => setInstalled({ addins: [] }));

test('tunnel protocols hide the device selector', () => {
  for (const name of ['gre', 'gretap', 'grev6', 'grev6tap', 'ipip', 'vti', 'xfrm', 'vxlan', 'vxlan6'])
    expect(protocolInfo(name)?.virtual).toBe(true);
});

test('tunnel options follow LuCI datatypes, with the MTU option LuCI offers', async () => {
  expect(await errors('gre', { mtu: '1476' })).toEqual([]);
  expect(await errors('gre', { mtu: '60' })).toEqual(['mtu']);
  expect(await errors('xfrm', { ifid: '0' })).toEqual(['ifid']);
  expect(await errors('vxlan', { tos: '20', vid: '16777216' })).toEqual(['vid']);
  expect(await errors('vxlan', { tos: '03' })).toEqual(['tos']);
});
