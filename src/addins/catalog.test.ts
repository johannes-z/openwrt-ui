import { expect, test } from 'bun:test';
import { PROTOCOLS } from '../features/network/protocols';
import { CATALOG } from './catalog';
import { verifyAddin } from './registry';
import { ADDIN_API } from './types';

test('the catalog lists exactly the protocols and labels each add-in provides, none of them a core protocol', async () => {
  for (const entry of CATALOG) {
    const mod: unknown = await import(`../../addins/${entry.id}/src/index.ts`);
    const status = verifyAddin(entry.id, mod, { api: ADDIN_API, version: __OWUI_VERSION__, groups: [] });
    if (status.state !== 'active') throw new Error(`${entry.id}: ${status.error}`);
    const protocols = Object.entries(status.addin.protocols ?? {});
    expect({ id: entry.id, protocols: Object.fromEntries(protocols.map(([n, p]) => [n, p.label])) }).toEqual({
      id: entry.id,
      protocols: entry.protocols,
    });
    for (const [name, p] of protocols) {
      expect(Object.hasOwn(PROTOCOLS, name)).toBe(false);
      expect(Array.isArray((await p.load()).keys)).toBe(true);
    }
  }
});
