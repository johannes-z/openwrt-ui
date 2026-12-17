import { expect, test } from 'bun:test';
import { foreignOptions, parseLed, staleOptions } from './ledData';

test('parses the sysfs trigger list and multicolor indexes', () => {
  expect(
    parseLed({
      name: 'rgb:status',
      trigger: 'none usbport [switch0] phy0tpt',
      brightness: 255,
      max_brightness: 255,
      multi_index: 'red green blue',
    }),
  ).toEqual({
    name: 'rgb:status',
    triggers: ['none', 'usbport', 'switch0', 'phy0tpt'],
    active: 'switch0',
    brightness: 255,
    maxBrightness: 255,
    colors: ['red', 'green', 'blue'],
  });
  expect(parseLed({ name: 'x', trigger: 'none timer' }).active).toBeUndefined();
});

test('separates options of unknown triggers from the modelled ones', () => {
  expect(
    foreignOptions({ name: 'WAN', sysfs: 'x', trigger: 'switch0', port_mask: '0x02', speed_mask: '0x0f' }, 'switch0'),
  ).toEqual([
    ['port_mask', '0x02'],
    ['speed_mask', '0x0f'],
  ]);
  expect(foreignOptions({ trigger: 'usbport', port: ['usb1-port1', 'usb2-port1'], color_red: '1' }, 'usbport')).toEqual(
    [['port', 'usb1-port1 usb2-port1']],
  );
  expect(foreignOptions({ trigger: 'netdev', dev: 'wan', mode: ['link'] }, 'netdev')).toEqual([]);
  expect(staleOptions('netdev', 'timer')).toEqual(['dev', 'mode', 'interval']);
  expect(staleOptions('usbport', 'timer')).toEqual([]);
});
