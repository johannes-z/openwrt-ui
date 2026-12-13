import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, serialize } from './uci-format.ts';
import { UciStore } from './uci-store.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function store(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'uci-'));
  dirs.push(dir);
  for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, n), t);
  const applied: string[][] = [];
  return { dir, applied, uci: new UciStore(dir, (c) => applied.push(c)) };
}

test('parses and serializes the uci file format', () => {
  const text =
    "config interface 'lan'\n\toption proto 'static'\n\tlist dns '1.1.1.1'\n\tlist dns '9.9.9.9'\n\nconfig rule\n\toption name 'It'\\''s'\n";
  const parsed = parse(text);
  expect(parsed[0]?.options).toEqual({ proto: 'static', dns: ['1.1.1.1', '9.9.9.9'] });
  expect(parsed[1]?.anonymous).toBe(true);
  expect(parsed[1]?.options.name).toBe("It's");
  expect(serialize(parsed)).toBe(text);
});

test('stages changes without touching disk until commit', () => {
  const { dir, uci } = store({ network: "config interface 'lan'\n\toption ipaddr '192.168.1.1'\n" });
  uci.set('network', 'lan', { ipaddr: '10.0.0.1', dns: ['1.1.1.1'] });
  expect(uci.get('network', 'lan', 'ipaddr')).toEqual({ value: '10.0.0.1' });
  expect(uci.changes().changes.network).toEqual([
    ['set', 'lan', 'ipaddr', '10.0.0.1'],
    ['list-add', 'lan', 'dns', '1.1.1.1'],
  ]);
  expect(readFileSync(join(dir, 'network'), 'utf8')).toContain("'192.168.1.1'");
  uci.commit('network');
  expect(readFileSync(join(dir, 'network'), 'utf8')).toContain("list dns '1.1.1.1'");
  expect(uci.changes().changes).toEqual({});
});

test('rejects values that are neither scalars nor lists', () => {
  const { uci } = store({ network: "config interface 'lan'\n" });
  expect(() => uci.set('network', 'lan', { ipaddr: { bad: 1 } })).toThrow('unsupported value for ipaddr');
  expect(uci.changes().changes).toEqual({});
});

test('revert discards staged changes', () => {
  const { uci } = store({ dhcp: "config dnsmasq\n\toption domain 'lan'\n" });
  uci.add('dhcp', 'host', undefined, { name: 'nas' });
  uci.revert('dhcp');
  expect(uci.view('dhcp')).toHaveLength(1);
});

test('apply with rollback restores the previous config unless confirmed', async () => {
  const { dir, uci, applied } = store({ system: "config system\n\toption hostname 'a'\n" });
  const name = uci.view('system')[0]?.name ?? '';
  uci.set('system', name, { hostname: 'b' });
  uci.apply(true, 0.05);
  expect(readFileSync(join(dir, 'system'), 'utf8')).toContain("'b'");
  await new Promise((r) => setTimeout(r, 120));
  expect(readFileSync(join(dir, 'system'), 'utf8')).toContain("'a'");
  expect(applied).toEqual([['system'], ['system']]);

  uci.set('system', name, { hostname: 'c' });
  uci.apply(true, 0.05);
  uci.confirm();
  await new Promise((r) => setTimeout(r, 120));
  expect(readFileSync(join(dir, 'system'), 'utf8')).toContain("'c'");
});
