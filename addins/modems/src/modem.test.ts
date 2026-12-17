import { afterAll, beforeAll, expect, test } from 'bun:test';
import { setInstalled } from '../../../src/addins/registry';
import { protocolInfo } from '../../../src/features/network/protocols';
import { activate, errors } from '../../../src/features/network/protocols/test-draft';
import addin from './index';
import { modemIndexes, parseModem } from './mmcli';
import { epsBearer } from './modem';

beforeAll(() => activate(addin));
afterAll(() => setInstalled({ addins: [] }));

test('modem protocols hide the device selector', () => {
  for (const name of ['3g', 'qmi', 'mbim', 'ncm', 'modemmanager']) expect(protocolInfo(name)?.virtual).toBe(true);
});

test('QMI options follow LuCI datatypes', async () => {
  expect(await errors('qmi', { device: '/dev/cdc-wdm0', apn: 'internet.', pincode: '12' })).toEqual(['apn', 'pincode']);
  expect(await errors('qmi', { device: '/dev/cdc-wdm0', apn: 'internet', pincode: '1234' })).toEqual([]);
});

test('reads ModemManager modem indexes and device descriptions from mmcli JSON', () => {
  expect(
    modemIndexes({
      'modem-list': ['/org/freedesktop/ModemManager1/Modem/0', '/org/freedesktop/ModemManager1/Modem/3'],
    }),
  ).toEqual(['0', '3']);
  expect(modemIndexes({})).toEqual([]);
  expect(
    parseModem({
      modem: { generic: { device: '/sys/devices/platform/usb/1-1', manufacturer: 'Quectel', model: 'EC25' } },
    }),
  ).toEqual({ device: '/sys/devices/platform/usb/1-1', label: 'Quectel - EC25' });
  expect(parseModem({ modem: {} })).toBeUndefined();
});

test('maps legacy initial EPS bearer values like LuCI', () => {
  expect(epsBearer('')).toBe('modem');
  expect(epsBearer('none')).toBe('modem');
  expect(epsBearer('default')).toBe('connection');
  expect(epsBearer('custom')).toBe('custom');
});
