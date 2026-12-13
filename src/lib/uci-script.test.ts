import { expect, test } from 'bun:test';
import { toCommands } from './uci-script';

test('renders rpcd changes as a runnable uci script', () => {
  expect(
    toCommands({
      dhcp: [
        ['add', 'cfg8e6827', 'host'],
        ['set', 'cfg8e6827', 'name', 'raspberrypi'],
        ['list-add', 'cfg8e6827', 'mac', 'dc:a6:32:5b:7c:10'],
      ],
      network: [
        ['set', 'lan', 'ipaddr', '10.0.0.1'],
        ['set', 'iot', 'interface'],
        ['remove', 'wan6'],
        ['remove', 'lan', 'dns'],
        ['rename', 'lan', 'ip6assign', 'ip6hint'],
        ['order', 'wan', '2'],
      ],
    }),
  ).toEqual([
    'cfg8e6827=$(uci add dhcp host)',
    "uci set dhcp.$cfg8e6827.name='raspberrypi'",
    "uci add_list dhcp.$cfg8e6827.mac='dc:a6:32:5b:7c:10'",
    'uci commit dhcp',
    "uci set network.lan.ipaddr='10.0.0.1'",
    'uci set network.iot=interface',
    'uci delete network.wan6',
    'uci delete network.lan.dns',
    "uci rename network.lan.ip6assign='ip6hint'",
    'uci reorder network.wan=2',
    'uci commit network',
  ]);
});

test('quotes values containing single quotes for the shell', () => {
  expect(toCommands({ wireless: [['set', 'default_radio0', 'ssid', "Bob's Wi-Fi"]] })[0]).toBe(
    "uci set wireless.default_radio0.ssid='Bob'\\''s Wi-Fi'",
  );
});
