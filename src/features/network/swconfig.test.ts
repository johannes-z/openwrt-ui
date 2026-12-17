import { describe, expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import {
  deviceRenames,
  formatPorts,
  parsePorts,
  parseSwconfigHelp,
  parseSwconfigShow,
  renameReferences,
  switchTopologies,
  type SwitchVlan,
  vlanErrors,
} from './swconfig';

const AR8327_HELP = `switch0: switch0(Atheros AR8327), ports: 7 (cpu @ 0), vlans: 128
     --switch
	Attribute 1 (int): enable_jumbo (Enable Jumbo frames)
	Attribute 2 (int): max_length (Maximum packet length)
	Attribute 3 (int): enable_vlan (Enable VLAN mode)
	Attribute 4 (int): enable_mirror_rx (Enable mirroring of RX packets)
     --vlan
	Attribute 1 (int): vid (VLAN ID (0-4094))
	Attribute 2 (ports): ports (VLAN port mapping)
     --port
	Attribute 7 (int): pvid (Primary VLAN ID)
	Attribute 8 (string): link (Get port link information)
`;

describe('parseSwconfigHelp', () => {
  test('reads the switch model, VLAN count and supported options', () => {
    expect(parseSwconfigHelp(AR8327_HELP)).toEqual({
      title: 'Atheros AR8327',
      numVlans: 128,
      minVid: 1,
      vidOption: 'vid',
      vlanOption: 'enable_vlan',
      mirrorOption: 'enable_mirror_rx',
      jumboOption: 'max_length',
    });
  });

  test('ignores the port pvid attribute and detects vlan4k and learning', () => {
    const f = parseSwconfigHelp(
      'switch0: rtl8366rb(RTL8366RB), ports: 6 (cpu @ 5), vlans: 4096\n\tAttribute 1 (int): enable_vlan4k (x)\n\tAttribute 2 (int): enable_learning (x)\n     --port\n\tAttribute 1 (int): pvid (x)\n',
    );
    expect(f?.vidOption).toBeUndefined();
    expect(f?.vlan4kOption).toBe('enable_vlan4k');
    expect(f?.vlanOption).toBeUndefined();
    expect(f?.learningOption).toBe('enable_learning');
  });

  test('returns undefined for an unknown switch', () => {
    expect(parseSwconfigHelp('')).toBeUndefined();
  });
});

describe('parseSwconfigShow', () => {
  test('parses link state per port and stops at the VLAN list', () => {
    const ports = parseSwconfigShow(
      'Global attributes:\n\tenable_vlan: 1\nPort 0:\n\tpvid: 1\n\tlink: port:0 link:up speed:1000baseT full-duplex auto\nPort 4:\n\tlink: port:4 link:down\nPort 5:\n\tlink: port:5 link:up speed:100baseT half-duplex txflow rxflow auto\nVLAN 1:\n\tports: 0t 2\n',
    );
    expect(ports).toEqual([
      { port: 0, link: true, speed: 1000, duplex: true, auto: true, rxflow: false, txflow: false },
      { port: 4, link: false, speed: 0, duplex: false, auto: false, rxflow: false, txflow: false },
      { port: 5, link: true, speed: 100, duplex: false, auto: true, rxflow: true, txflow: true },
    ]);
  });
});

describe('parseSwconfigShow with AR8327 MIB blocks', () => {
  test('reads every port despite the blank line after each MIB block', () => {
    const port = (n: number, link: string) =>
      `Port ${n}:\n\tmib: Port ${n} MIB counters\nRxBroad     : 12\nTxByte      : 1024\n\n\tpvid: 1\n\tlink: port:${n} ${link}\n`;
    const ports = parseSwconfigShow(
      `Global attributes:\n\tenable_vlan: 1\n${port(0, 'link:up speed:1000baseT full-duplex auto')}${port(1, 'link:down')}${port(2, 'link:up speed:100baseT half-duplex auto')}VLAN 1:\n\tports: 0t 2\n`,
    );
    expect(ports.map((p) => [p.port, p.link, p.speed, p.duplex])).toEqual([
      [0, true, 1000, true],
      [1, false, 0, false],
      [2, true, 100, false],
    ]);
  });
});

describe('switchTopologies', () => {
  test('labels ports like LuCI, CPU ports first', () => {
    const topo = switchTopologies({
      switch: {
        switch0: {
          ports: [
            { num: 0, device: 'eth0', need_tag: false },
            { num: 2, role: 'lan', index: 1 },
            { num: 3, role: 'lan', index: 2 },
            { num: 6, device: 'eth1', need_tag: true },
            { num: 1, role: 'wan' },
          ],
        },
      },
    });
    expect(topo.switch0?.map((p) => [p.num, p.label, p.needTag])).toEqual([
      [0, 'CPU (eth0)', false],
      [6, 'CPU (eth1)', true],
      [2, 'LAN 1', false],
      [3, 'LAN 2', false],
      [1, 'WAN', false],
    ]);
  });

  test('is empty without a switch (DSA boards)', () => {
    expect(switchTopologies({ network: {} })).toEqual({});
  });
});

describe('port lists', () => {
  test('round-trips and keeps the original text when unchanged', () => {
    const p = parsePorts('2 3 4 5 0t');
    expect(p).toEqual({ 0: 't', 2: 'u', 3: 'u', 4: 'u', 5: 'u' });
    expect(formatPorts(p, '2 3 4 5 0t')).toBe('2 3 4 5 0t');
    expect(formatPorts({ ...p, 5: '' }, '2 3 4 5 0t')).toBe('0t 2 3 4');
  });
});

const vlan = (section: string, vid: string, ports: SwitchVlan['ports']): SwitchVlan => ({
  section,
  vlan: vid,
  vid,
  description: '',
  ports,
});

describe('vlanErrors', () => {
  const ports = [
    { num: 0, label: 'CPU (eth0)', device: 'eth0', needTag: true },
    { num: 2, label: 'LAN 1', needTag: false },
  ];
  const f = { numVlans: 16, minVid: 1, vidOption: 'vid' };
  test('flags untagged use of need_tag ports, double untagged ports and duplicate IDs', () => {
    expect(vlanErrors([vlan('a', '1', { 0: 'u', 2: 'u' }), vlan('b', '1', { 2: 'u' })], ports, f)).toEqual([
      'VLAN ID 1 is used more than once.',
      'CPU (eth0) only supports tagged VLANs.',
      'LAN 1 is untagged in multiple VLANs.',
    ]);
  });
  test('limits IDs to the VLAN table size without a vid attribute', () => {
    expect(vlanErrors([vlan('a', '16', {})], ports, { numVlans: 16, minVid: 1 })).toEqual([
      'Invalid VLAN ID "16": only IDs between 1 and 15 are allowed.',
    ]);
  });
});

describe('device renames', () => {
  const ports = [{ num: 0, label: 'CPU (eth0)', device: 'eth0', needTag: false }];
  test('migrates eth0.1 users when the VLAN ID changes', () => {
    const renames = deviceRenames([vlan('v1', '1', { 0: 't' })], [vlan('v1', '10', { 0: 't' })], ports);
    expect([...renames]).toEqual([['eth0.1', 'eth0.10']]);
    const sec = (name: string, type: string, o: Record<string, string | string[]>): Section => ({
      '.name': name,
      '.type': type,
      '.anonymous': false,
      '.index': 0,
      ...o,
    });
    expect(
      renameReferences(
        [
          sec('lan', 'interface', { device: 'br-lan' }),
          sec('iot', 'interface', { device: 'eth0.1' }),
          sec('br', 'device', { name: 'br-lan', ports: ['eth0.1', 'eth0.3'] }),
        ],
        renames,
      ),
    ).toEqual([
      { section: 'iot', before: { device: 'eth0.1' }, after: { device: 'eth0.10' }, label: 'interface iot' },
      {
        section: 'br',
        before: { ports: ['eth0.1', 'eth0.3'] },
        after: { ports: ['eth0.10', 'eth0.3'] },
        label: 'device br-lan',
      },
    ]);
  });
  test('ignores new VLANs and ports that were not members', () => {
    expect(
      deviceRenames([vlan('v1', '1', {})], [vlan('v1', '5', { 0: 't' }), vlan('', '7', { 0: 't' })], ports).size,
    ).toBe(0);
  });
});
